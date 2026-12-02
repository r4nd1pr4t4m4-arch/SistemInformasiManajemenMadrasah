import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { finalizeAndGradeAttempt } from '@/lib/cbt/grading';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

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
 * Otomatisasi: Auto-Activate jadwal ujian, Auto-Close ujian berakhir, & Auto-Timeout sesi siswa.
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
    const nowIso = new Date().toISOString();

    const { data: config } = await cbtDb
      .from('cbt_config')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    let activatedCount = 0;
    let closedCount = 0;
    let timedOutCount = 0;
    let remindedTeachersCount = 0;

    if (config?.auto_activate_exams !== false) {
      const { data: activated } = await cbtDb
        .from('cbt_exams')
        .update({ status: 'ACTIVE' })
        .eq('status', 'DRAFT')
        .lte('start_at', nowIso)
        .gte('end_at', nowIso)
        .select('id');
      activatedCount = activated?.length ?? 0;

      const { data: closed } = await cbtDb
        .from('cbt_exams')
        .update({ status: 'CLOSED' })
        .eq('status', 'ACTIVE')
        .lt('end_at', nowIso)
        .select('id');
      closedCount = closed?.length ?? 0;
    }

    if (config?.auto_timeout_attempts !== false) {
      const { data: expiredAttempts } = await cbtDb
        .from('cbt_attempts')
        .select('id')
        .eq('status', 'IN_PROGRESS')
        .lt('ends_at', nowIso)
        .limit(100);

      for (const att of expiredAttempts || []) {
        const res = await finalizeAndGradeAttempt(cbtDb, att.id as string, 'FORCE_SUBMIT', {
          name: 'Sistem (Auto-Timeout)',
        });
        if (res && !res.alreadyFinalized) {
          timedOutCount += 1;
        }
      }
    }

    if (
      (config as Record<string, unknown> | null)?.enable_teacher_reminder === true &&
      isGmailSmtpConfigured() &&
      isSupabaseAdminConfigured()
    ) {
      const in72hIso = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
      const { data: upcomingExams } = await cbtDb
        .from('cbt_exams')
        .select('id, title, subject_name, start_at, created_by')
        .in('status', ['DRAFT', 'ACTIVE'])
        .gte('start_at', nowIso)
        .lte('start_at', in72hIso)
        .limit(100);

      if (upcomingExams && upcomingExams.length > 0) {
        const examIds = upcomingExams.map((e) => e.id as string);
        const { data: questionRows } = await cbtDb
          .from('cbt_questions')
          .select('exam_id')
          .in('exam_id', examIds);

        const countByExam = new Map<string, number>();
        for (const q of questionRows || []) {
          const eid = q.exam_id as string;
          countByExam.set(eid, (countByExam.get(eid) || 0) + 1);
        }

        const emptyByTeacher = new Map<
          string,
          Array<{ title: string; subject_name: string | null; start_at: string | null }>
        >();
        for (const ex of upcomingExams) {
          const teacherId = typeof ex.created_by === 'string' ? ex.created_by.trim() : '';
          if (!teacherId) continue;
          if ((countByExam.get(ex.id as string) || 0) > 0) continue;
          const list = emptyByTeacher.get(teacherId) || [];
          list.push({
            title: String(ex.title || 'Ujian CBT'),
            subject_name: (ex.subject_name as string | null) ?? null,
            start_at: (ex.start_at as string | null) ?? null,
          });
          emptyByTeacher.set(teacherId, list);
        }

        const teacherIds = [...emptyByTeacher.keys()];
        if (teacherIds.length > 0) {
          const mainDb = createSupabaseAdminClient();
          const { data: profiles } = await mainDb
            .from('profiles')
            .select('id, email, full_name')
            .in('id', teacherIds);

          for (const prof of profiles || []) {
            const email = typeof prof.email === 'string' ? prof.email.trim() : '';
            if (!email) continue;
            const teacherExams = emptyByTeacher.get(prof.id as string);
            if (!teacherExams || teacherExams.length === 0) continue;

            const teacherName = (prof.full_name as string | null) || 'Bapak/Ibu Guru';
            const listHtml = teacherExams
              .map((ex) => {
                const startText = ex.start_at
                  ? formatWibDateTime(new Date(ex.start_at))
                  : 'Jadwal belum ditentukan';
                return `<li><strong>${escapeHtml(ex.title)}</strong>${ex.subject_name ? ` (${escapeHtml(ex.subject_name)})` : ''} — Mulai: ${escapeHtml(startText)}</li>`;
              })
              .join('');
            const listText = teacherExams
              .map((ex) => {
                const startText = ex.start_at
                  ? formatWibDateTime(new Date(ex.start_at))
                  : 'Jadwal belum ditentukan';
                return `- ${ex.title}${ex.subject_name ? ` (${ex.subject_name})` : ''} — Mulai: ${startText}`;
              })
              .join('\n');

            try {
              await sendInstitutionalEmail({
                senderLabel: 'SIMMS CBT — Pengingat Soal',
                to: email,
                subject: `[Pengingat CBT] ${teacherExams.length} Jadwal Ujian Belum Memiliki Butir Soal`,
                html: `<p>Assalamu'alaikum ${escapeHtml(teacherName)},</p><p>Jadwal ujian CBT berikut akan dimulai dalam kurang dari 72 jam namun saat ini belum memiliki butir soal:</p><ul>${listHtml}</ul><p>Silakan lengkapi butir soal melalui menu <strong>Portal → CBT → Bank Soal</strong> sebelum jadwal ujian dimulai.</p>`,
                text: `Assalamu'alaikum ${teacherName},\n\nJadwal ujian CBT berikut akan dimulai dalam kurang dari 72 jam namun belum memiliki butir soal:\n${listText}\n\nSilakan lengkapi butir soal melalui Portal -> CBT -> Bank Soal.`,
              });
              remindedTeachersCount += 1;
            } catch (mailErr) {
              console.error('[GET /api/cron/cbt] Gagal kirim email pengingat guru:', mailErr);
            }
          }
        }
      }
    }

    return NextResponse.json({
      ok: true,
      ranAt: nowIso,
      activatedCount,
      closedCount,
      timedOutCount,
      remindedTeachersCount,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menjalankan cron CBT.', 500, 'GET /api/cron/cbt');
  }
}
