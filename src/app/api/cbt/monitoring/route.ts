import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { finalizeAndGradeAttempt } from '@/lib/cbt/grading';
import {
  CBT_MAX_UNLOCK_COUNT,
  computeUnlockExtensionMs,
  shiftSectionStateDeadlines,
} from '@/lib/domain/cbt';
import type { CbtAttemptSectionState } from '@/lib/cbt/types';

const MonitoringActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('UNLOCK_ATTEMPT'),
    exam_id: z.string().uuid(),
    student_ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal('RESET_ATTEMPT'),
    exam_id: z.string().uuid(),
    student_ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal('FORCE_SUBMIT'),
    exam_id: z.string().uuid(),
    student_ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal('RESET_LOGIN'),
    exam_id: z.string().uuid(),
    student_ids: z.array(z.string().uuid()).min(1),
  }),
  z.object({
    action: z.literal('BROADCAST_NOTIF'),
    exam_id: z.string().uuid().nullable().optional(),
    target_scope: z.enum(['ALL', 'EXAM', 'STUDENTS']),
    target_student_ids: z.array(z.string().uuid()).optional(),
    message: z.string().trim().min(2).max(500),
  }),
]);

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_MONITOR_VIEW);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({
      ok: false,
      configured: false,
      message: diag.message,
      rows: [],
      exam: null,
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const examId = searchParams.get('exam_id') || '';
    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();

    if (!examId) {
      return NextResponse.json({ ok: true, configured: true, exam: null, rows: [] });
    }

    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MONITOR');
    if (!access.allowed) {
      return NextResponse.json({ error: access.reason }, { status: 403 });
    }

    const { data: exam } = await cbtDb
      .from('cbt_exams')
      .select('id, title, subject_id, classroom_ids, exam_period_id, exam_pin, require_pin, timing_mode, duration_minutes, status')
      .eq('id', examId)
      .maybeSingle();

    if (!exam) {
      return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
    }

    const clsIds = Array.isArray(exam.classroom_ids) ? (exam.classroom_ids as string[]) : [];
    const [{ data: activeYear }, { data: instRow }, { data: subjectRow }, { data: periodRow }] =
      await Promise.all([
        mainDb.from('academic_years').select('id, name, semester').eq('is_active', true).limit(1).maybeSingle(),
        mainDb.from('institution_settings').select('name, address, headmaster_name, head_title_label').limit(1).maybeSingle(),
        exam.subject_id
          ? mainDb.from('subjects').select('name').eq('id', exam.subject_id).maybeSingle()
          : Promise.resolve({ data: null }),
        exam.exam_period_id
          ? mainDb.from('exam_periods').select('name').eq('id', exam.exam_period_id).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);

    let enrollQuery = mainDb
      .from('student_enrollments')
      .select('student_id, classroom:classrooms(name), student:students(id, full_name, nis, status)')
      .in('classroom_id', clsIds.length > 0 ? clsIds : ['00000000-0000-0000-0000-000000000000']);
    if (activeYear?.id) {
      enrollQuery = enrollQuery.eq('academic_year_id', activeYear.id);
    }

    const [{ data: enrollments }, { data: accounts }, { data: attempts }, { count: totalQuestions }, { data: logs }, { data: roomRows }] =
      await Promise.all([
        enrollQuery,
        cbtDb
          .from('cbt_student_accounts')
          .select('student_id, username, active_session_token, is_blocked, last_login_at'),
        cbtDb.from('cbt_attempts').select('*').eq('exam_id', examId),
        cbtDb.from('cbt_questions').select('id', { count: 'exact', head: true }).eq('exam_id', examId),
        cbtDb
          .from('cbt_proctoring_logs')
          .select('*')
          .eq('exam_id', examId)
          .order('created_at', { ascending: false })
          .limit(300),
        exam.exam_period_id
          ? mainDb
              .from('exam_room_students')
              .select('student_id, seat_number, room:exam_rooms(room_name)')
              .eq('exam_period_id', exam.exam_period_id)
          : Promise.resolve({ data: [] }),
      ]);

    const roomByStudent = new Map<string, { roomName: string; seatNumber: string | null }>();
    for (const r of (roomRows || []) as Array<Record<string, unknown>>) {
      const roomObj = Array.isArray(r.room) ? r.room[0] : r.room;
      roomByStudent.set(String(r.student_id), {
        roomName: String((roomObj as { room_name?: string } | null)?.room_name || 'Ruang Ujian'),
        seatNumber: (r.seat_number as string | null) ?? null,
      });
    }

    const attemptIds = (attempts || []).map((a) => a.id as string);
    const { data: answerCountsRaw } =
      attemptIds.length > 0
        ? await cbtDb.from('cbt_attempt_answers').select('attempt_id').in('attempt_id', attemptIds)
        : { data: [] };

    const answeredByAttempt = new Map<string, number>();
    for (const a of answerCountsRaw || []) {
      const aid = a.attempt_id as string;
      answeredByAttempt.set(aid, (answeredByAttempt.get(aid) || 0) + 1);
    }

    const accMap = new Map((accounts || []).map((a) => [a.student_id as string, a]));
    const attMap = new Map((attempts || []).map((a) => [a.student_id as string, a]));
    const logsByStudent = new Map<string, Array<Record<string, unknown>>>();
    for (const l of logs || []) {
      const sid = l.student_id as string;
      const arr = logsByStudent.get(sid) || [];
      arr.push(l);
      logsByStudent.set(sid, arr);
    }

    const seen = new Set<string>();
    const rows: Array<Record<string, unknown>> = [];

    for (const row of enrollments || []) {
      const st = Array.isArray(row.student) ? row.student[0] : row.student;
      if (!st?.id || seen.has(st.id as string)) continue;
      if (st.status && st.status !== 'AKTIF') continue;
      seen.add(st.id as string);

      const cls = Array.isArray(row.classroom) ? row.classroom[0] : row.classroom;
      const acc = accMap.get(st.id as string);
      const att = attMap.get(st.id as string);
      const roomInfo = roomByStudent.get(st.id as string);

      let monitorStatus: 'BELUM_LOGIN' | 'LOGIN' | 'MENGERJAKAN' | 'SELESAI' | 'CURANG' = 'BELUM_LOGIN';
      if (att?.status === 'LOCKED' || att?.status === 'DISQUALIFIED') {
        monitorStatus = 'CURANG';
      } else if (att?.status === 'SUBMITTED' || att?.status === 'GRADED') {
        monitorStatus = 'SELESAI';
      } else if (att?.status === 'IN_PROGRESS') {
        monitorStatus = 'MENGERJAKAN';
      } else if (acc?.active_session_token) {
        monitorStatus = 'LOGIN';
      }

      rows.push({
        student_id: st.id,
        full_name: st.full_name,
        nis: st.nis ?? null,
        classroom_name: cls?.name ?? '-',
        exam_room_name: roomInfo?.roomName ?? null,
        seat_number: roomInfo?.seatNumber ?? null,
        username: acc?.username ?? null,
        is_logged_in: Boolean(acc?.active_session_token),
        last_login_at: acc?.last_login_at ?? null,
        monitor_status: monitorStatus,
        attempt_id: att?.id ?? null,
        attempt_status: att?.status ?? null,
        answered_count: att ? answeredByAttempt.get(att.id as string) || 0 : 0,
        total_questions: totalQuestions ?? 0,
        violation_count: att?.violation_count ?? 0,
        unlock_count: Number(att?.unlock_count ?? 0),
        locked_at: att?.locked_at ?? null,
        unlocked_at: att?.unlocked_at ?? null,
        resumed_at: att?.resumed_at ?? null,
        section_state_json: att?.section_state_json ?? null,
        final_score: att?.final_score ?? null,
        ends_at: att?.ends_at ?? null,
        logs: (logsByStudent.get(st.id as string) || []).slice(0, 20),
      });
    }

    rows.sort((a, b) => String(a.full_name).localeCompare(String(b.full_name), 'id'));

    return NextResponse.json({
      ok: true,
      configured: true,
      exam: {
        ...exam,
        subject_name: subjectRow?.name ?? null,
        exam_period_name: periodRow?.name ?? null,
      },
      institution: instRow ?? null,
      activeYear: activeYear ?? null,
      rows,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat live monitoring CBT.', 500, 'GET /api/cbt/monitoring');
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_MONITOR_VIEW);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) return NextResponse.json({ error: diag.message }, { status: 503 });

  try {
    const body = await request.json();
    const parsed = MonitoringActionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Aksi monitoring tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const v = parsed.data;

    if ('exam_id' in v && v.exam_id) {
      const access = await assertCanAccessCbtExam(cbtDb, session, v.exam_id, 'MONITOR');
      if (!access.allowed) {
        return NextResponse.json({ error: access.reason }, { status: 403 });
      }
    }

    if (v.action === 'UNLOCK_ATTEMPT') {
      const { data: lockedAttempts } = await cbtDb
        .from('cbt_attempts')
        .select('id, student_id, status, ends_at, locked_at, unlock_count, section_state_json, paused_total_seconds')
        .eq('exam_id', v.exam_id)
        .in('student_id', v.student_ids);

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const unlockedStudentIds: string[] = [];
      let skippedLimitCount = 0;

      for (const att of lockedAttempts || []) {
        if (att.status !== 'LOCKED') continue;
        const currentUnlocks = Number(att.unlock_count || 0);
        if (currentUnlocks >= CBT_MAX_UNLOCK_COUNT) {
          skippedLimitCount += 1;
          continue;
        }

        const extMs = computeUnlockExtensionMs({
          lockedAtIso: (att.locked_at as string | null) ?? null,
          unlockedAtMs: nowMs,
        });
        const nextEndsAt = new Date(
          new Date(att.ends_at as string).getTime() + extMs
        ).toISOString();
        const nextSectionState = att.section_state_json
          ? shiftSectionStateDeadlines(
              att.section_state_json as CbtAttemptSectionState,
              extMs
            )
          : null;
        const nextPausedTotal =
          Number(att.paused_total_seconds || 0) + Math.round(extMs / 1000);

        await cbtDb
          .from('cbt_attempts')
          .update({
            status: 'IN_PROGRESS',
            violation_count: 0,
            unlock_count: currentUnlocks + 1,
            locked_at: null,
            unlocked_at: nowIso,
            resumed_at: null,
            ends_at: nextEndsAt,
            paused_total_seconds: nextPausedTotal,
            ...(nextSectionState ? { section_state_json: nextSectionState } : {}),
          })
          .eq('id', att.id as string);

        unlockedStudentIds.push(att.student_id as string);
      }

      if (unlockedStudentIds.length === 0) {
        return NextResponse.json(
          {
            error:
              skippedLimitCount > 0
                ? `Peserta yang dipilih telah mencapai batas maksimal ${CBT_MAX_UNLOCK_COUNT}x buka kunci (Unlock).`
                : 'Tidak ada peserta berstatus terkunci (LOCKED) pada pilihan ini.',
          },
          { status: 400 }
        );
      }

      await cbtDb.from('cbt_proctoring_logs').insert(
        unlockedStudentIds.map((sid) => ({
          exam_id: v.exam_id,
          student_id: sid,
          event_type: 'UNLOCKED',
          actor_user_id: session.userId,
          actor_name: session.fullName || 'Pengawas',
        }))
      );

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'UNLOCK_ATTEMPT',
        targetType: 'cbt_exams',
        targetId: v.exam_id,
        summary: `Membuka kunci (Unlock) ${unlockedStudentIds.length} peserta ujian (timer dijeda maks 2 menit hingga login kembali)`,
      });

      return NextResponse.json({
        ok: true,
        unlockedCount: unlockedStudentIds.length,
        skippedLimitCount,
        message:
          skippedLimitCount > 0
            ? `${unlockedStudentIds.length} peserta dibuka kuncinya; ${skippedLimitCount} peserta dilewati karena sudah mencapai batas ${CBT_MAX_UNLOCK_COUNT}x unlock.`
            : `${unlockedStudentIds.length} peserta berhasil dibuka kuncinya (timer dijeda hingga siswa login kembali, maks 2 menit).`,
      });
    }

    if (v.action === 'RESET_ATTEMPT') {
      await Promise.all([
        cbtDb
          .from('cbt_attempts')
          .delete()
          .eq('exam_id', v.exam_id)
          .in('student_id', v.student_ids),
        cbtDb
          .from('cbt_student_accounts')
          .update({ active_session_token: null })
          .in('student_id', v.student_ids),
      ]);

      await cbtDb.from('cbt_proctoring_logs').insert(
        v.student_ids.map((sid) => ({
          exam_id: v.exam_id,
          student_id: sid,
          event_type: 'RESET',
          actor_user_id: session.userId,
          actor_name: session.fullName || 'Pengawas',
        }))
      );

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'RESET_ATTEMPT',
        targetType: 'cbt_exams',
        targetId: v.exam_id,
        summary: `Mereset sesi ujian untuk ${v.student_ids.length} peserta`,
      });

      return NextResponse.json({ ok: true, message: `Ujian ${v.student_ids.length} peserta berhasil direset.` });
    }

    if (v.action === 'FORCE_SUBMIT') {
      const { data: activeAttempts } = await cbtDb
        .from('cbt_attempts')
        .select('id')
        .eq('exam_id', v.exam_id)
        .in('student_id', v.student_ids)
        .eq('status', 'IN_PROGRESS');

      let forcedCount = 0;
      for (const att of activeAttempts || []) {
        const res = await finalizeAndGradeAttempt(cbtDb, att.id as string, 'FORCE_SUBMIT', {
          userId: session.userId,
          name: session.fullName || 'Pengawas',
        });
        if (res && !res.alreadyFinalized) forcedCount += 1;
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'FORCE_SUBMIT',
        targetType: 'cbt_exams',
        targetId: v.exam_id,
        summary: `Memaksa selesai & mengoreksi otomatis ${forcedCount} peserta ujian`,
      });

      return NextResponse.json({
        ok: true,
        message: `${forcedCount} peserta dipaksa selesai dan jawaban objektifnya telah dikoreksi otomatis.`,
      });
    }

    if (v.action === 'RESET_LOGIN') {
      await cbtDb
        .from('cbt_student_accounts')
        .update({ active_session_token: null })
        .in('student_id', v.student_ids);
      return NextResponse.json({ ok: true, message: `Sesi login ${v.student_ids.length} peserta direset.` });
    }

    if (v.action === 'BROADCAST_NOTIF') {
      const { error } = await cbtDb.from('cbt_notifications').insert({
        exam_id: v.exam_id || null,
        target_scope: v.target_scope,
        target_student_ids: v.target_student_ids || [],
        message: v.message,
        sender_user_id: session.userId,
        sender_name: session.fullName || 'Pengawas',
      });
      if (error) {
        return apiErrorResponse(error, 'Gagal mengirim pesan siaran.', 500, 'POST /api/cbt/monitoring');
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'BROADCAST_NOTIF',
        targetType: 'cbt_notifications',
        targetId: v.exam_id || null,
        summary: `Mengirim pesan siaran (${v.target_scope}): "${v.message.slice(0, 60)}"`,
      });

      return NextResponse.json({ ok: true, message: 'Pesan siaran berhasil dikirim ke peserta.' });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menjalankan aksi monitoring.', 500, 'POST /api/cbt/monitoring');
  }
}
