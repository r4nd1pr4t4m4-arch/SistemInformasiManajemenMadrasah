import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { finalizeAndGradeAttempt } from '@/lib/cbt/grading';
import {
  CBT_CRON_TIMEOUT_GRACE_SECONDS,
  CBT_UNLOCK_WAIT_GRACE_SECONDS,
  evaluateExamQuotaCompleteness,
} from '@/lib/domain/cbt';
import { notifyTeachersForIncompleteExam } from '@/lib/cbt/teacher-reminder';
import type { CbtQuestionType } from '@/lib/cbt/types';

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = process.env.CBT_CRON_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  if (!expected) return false;
  const hdr = request.headers.get('x-cbt-cron-secret')?.trim();
  const auth = request.headers.get('authorization')?.trim();
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined;
  const provided = hdr || bearer;
  if (!provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * GET /api/cron/cbt
 * Otomatisasi:
 * - Auto-Activate jadwal ujian (hanya jika seluruh kuota tipe soal aktif sudah lengkap; bila belum -> kirim notif In-App & Email ke guru).
 * - Auto-Close ujian saat jendela masuk `end_at` terlewati.
 * - Auto-Timeout sesi siswa `IN_PROGRESS` (dengan grace period 2 menit setelah `ends_at`, dan mengabaikan attempt terkunci / dalam masa tunggu unlock 2 menit).
 * - Pengingat berkala H-72 jam & H-24 jam sebelum `start_at` untuk soal yang belum memenuhi kuota.
 */
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized cron request.' }, { status: 401 });
  }

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({ ok: false, skipped: true, reason: diag.message });
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = isSupabaseAdminConfigured() ? createSupabaseAdminClient() : null;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const { data: config } = await cbtDb
      .from('cbt_config')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    let activatedCount = 0;
    let blockedActivationCount = 0;
    let closedCount = 0;
    let timedOutCount = 0;
    let remindedTeachersCount = 0;

    // Cache nama mapel dari DB-1 jika dibutuhkan untuk notifikasi
    let subjectMap: Map<string, string> | null = null;
    const getSubjectMap = async () => {
      if (subjectMap) return subjectMap;
      subjectMap = new Map<string, string>();
      if (mainDb) {
        const { data: subjects } = await mainDb.from('subjects').select('id, name');
        for (const s of subjects || []) {
          if (s.id && s.name) subjectMap.set(String(s.id), String(s.name));
        }
      }
      return subjectMap;
    };

    if (config?.auto_activate_exams !== false) {
      const { data: dueDrafts } = await cbtDb
        .from('cbt_exams')
        .select('id, title, subject_id, academic_year_id, classroom_ids, start_at, type_quotas, created_by')
        .eq('status', 'DRAFT')
        .lte('start_at', nowIso)
        .gte('end_at', nowIso)
        .limit(100);

      if (dueDrafts && dueDrafts.length > 0) {
        const dueIds = dueDrafts.map((e) => e.id as string);
        const { data: qRows } = await cbtDb
          .from('cbt_questions')
          .select('exam_id, question_type')
          .in('exam_id', dueIds);

        const qByExam = new Map<string, Array<{ question_type: CbtQuestionType }>>();
        for (const q of qRows || []) {
          const eid = q.exam_id as string;
          const list = qByExam.get(eid) || [];
          list.push({ question_type: q.question_type as CbtQuestionType });
          qByExam.set(eid, list);
        }

        const readyToActivateIds: string[] = [];
        const sMap = await getSubjectMap();

        for (const ex of dueDrafts) {
          const check = evaluateExamQuotaCompleteness({
            questions: qByExam.get(ex.id as string) || [],
            typeQuotas: ex.type_quotas,
          });
          if (check.isComplete) {
            readyToActivateIds.push(ex.id as string);
          } else {
            blockedActivationCount += 1;
            if (mainDb) {
              const res = await notifyTeachersForIncompleteExam({
                cbtDb,
                mainDb,
                exam: {
                  id: ex.id as string,
                  title: String(ex.title || 'Ujian CBT'),
                  subject_id: String(ex.subject_id || ''),
                  academic_year_id: (ex.academic_year_id as string | null) ?? null,
                  classroom_ids: Array.isArray(ex.classroom_ids)
                    ? (ex.classroom_ids as string[])
                    : [],
                  start_at: (ex.start_at as string | null) ?? null,
                  created_by: (ex.created_by as string | null) ?? null,
                },
                shortages: check.shortages,
                stage: 'ACTIVATION_BLOCKED',
                subjectName: sMap.get(String(ex.subject_id || '')) ?? null,
              });
              remindedTeachersCount += res.notifiedCount;
            }
          }
        }

        if (readyToActivateIds.length > 0) {
          const { data: activated } = await cbtDb
            .from('cbt_exams')
            .update({ status: 'ACTIVE' })
            .in('id', readyToActivateIds)
            .eq('status', 'DRAFT')
            .select('id');
          activatedCount = activated?.length ?? 0;
        }
      }
    }

    const { data: closed } = await cbtDb
      .from('cbt_exams')
      .update({ status: 'CLOSED' })
      .eq('status', 'ACTIVE')
      .lt('end_at', nowIso)
      .select('id');
    closedCount = closed?.length ?? 0;

    if (config?.auto_timeout_attempts !== false) {
      const graceCutoffIso = new Date(
        nowMs - CBT_CRON_TIMEOUT_GRACE_SECONDS * 1000
      ).toISOString();
      const { data: expiredAttempts } = await cbtDb
        .from('cbt_attempts')
        .select('id, unlocked_at, resumed_at')
        .eq('status', 'IN_PROGRESS')
        .lt('ends_at', graceCutoffIso)
        .limit(100);

      for (const att of expiredAttempts || []) {
        // Jangan auto-timeout jika masih dalam masa tunggu 2 menit setelah di-unlock pengawas
        if (att.unlocked_at && !att.resumed_at) {
          const unlockDeadlineMs =
            new Date(att.unlocked_at as string).getTime() +
            CBT_UNLOCK_WAIT_GRACE_SECONDS * 1000;
          if (nowMs < unlockDeadlineMs) continue;
        }

        const res = await finalizeAndGradeAttempt(cbtDb, att.id as string, 'FORCE_SUBMIT', {
          name: 'Sistem (Auto-Timeout)',
        });
        if (res && !res.alreadyFinalized) {
          timedOutCount += 1;
        }
      }
    }

    if ((config as Record<string, unknown> | null)?.enable_teacher_reminder === true && mainDb) {
      const in72hIso = new Date(nowMs + 72 * 60 * 60 * 1000).toISOString();
      const { data: upcomingExams } = await cbtDb
        .from('cbt_exams')
        .select('id, title, subject_id, academic_year_id, classroom_ids, start_at, type_quotas, created_by')
        .eq('status', 'DRAFT')
        .gt('start_at', nowIso)
        .lte('start_at', in72hIso)
        .limit(100);

      if (upcomingExams && upcomingExams.length > 0) {
        const examIds = upcomingExams.map((e) => e.id as string);
        const { data: questionRows } = await cbtDb
          .from('cbt_questions')
          .select('exam_id, question_type')
          .in('exam_id', examIds);

        const qByExam = new Map<string, Array<{ question_type: CbtQuestionType }>>();
        for (const q of questionRows || []) {
          const eid = q.exam_id as string;
          const list = qByExam.get(eid) || [];
          list.push({ question_type: q.question_type as CbtQuestionType });
          qByExam.set(eid, list);
        }

        const sMap = await getSubjectMap();

        for (const ex of upcomingExams) {
          const check = evaluateExamQuotaCompleteness({
            questions: qByExam.get(ex.id as string) || [],
            typeQuotas: ex.type_quotas,
          });
          if (check.isComplete) continue;

          const startMs = ex.start_at ? new Date(ex.start_at as string).getTime() : nowMs;
          const hoursLeft = (startMs - nowMs) / (60 * 60 * 1000);
          const stage = hoursLeft <= 24 ? 'H24' : 'H72';

          const res = await notifyTeachersForIncompleteExam({
            cbtDb,
            mainDb,
            exam: {
              id: ex.id as string,
              title: String(ex.title || 'Ujian CBT'),
              subject_id: String(ex.subject_id || ''),
              academic_year_id: (ex.academic_year_id as string | null) ?? null,
              classroom_ids: Array.isArray(ex.classroom_ids)
                ? (ex.classroom_ids as string[])
                : [],
              start_at: (ex.start_at as string | null) ?? null,
              created_by: (ex.created_by as string | null) ?? null,
            },
            shortages: check.shortages,
            stage,
            subjectName: sMap.get(String(ex.subject_id || '')) ?? null,
          });
          remindedTeachersCount += res.notifiedCount;
        }
      }
    }

    return NextResponse.json({
      ok: true,
      ranAt: nowIso,
      activatedCount,
      blockedActivationCount,
      closedCount,
      timedOutCount,
      remindedTeachersCount,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menjalankan cron CBT.', 500, 'GET /api/cron/cbt');
  }
}
