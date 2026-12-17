import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole, type AuthenticatedSession } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { finalizeAndGradeAttempt } from '@/lib/cbt/grading';
import { canExposeCbtExamPin, isValidUuid } from '@/lib/cbt/dashboard-helpers';
import {
  canBroadcastToAllExams,
  canExecuteMonitoringActions,
  type MonitorExamOption,
} from '@/lib/cbt/monitoring-helpers';
import {
  CBT_MAX_UNLOCK_COUNT,
  computeUnlockExtensionMs,
  shiftSectionStateDeadlines,
} from '@/lib/domain/cbt';
import type { CbtAttemptSectionState } from '@/lib/cbt/types';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' };

function jsonNoStore(data: unknown, init?: ResponseInit) {
  return NextResponse.json(data, {
    ...init,
    headers: {
      ...NO_STORE_HEADERS,
      ...(init?.headers || {}),
    },
  });
}

const MonitoringActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('UNLOCK_ATTEMPT'),
    exam_id: z.string().uuid(),
    student_ids: z.array(z.string().uuid()).min(1).max(200),
  }),
  z.object({
    action: z.literal('RESET_ATTEMPT'),
    exam_id: z.string().uuid(),
    student_ids: z.array(z.string().uuid()).min(1).max(200),
  }),
  z.object({
    action: z.literal('FORCE_SUBMIT'),
    exam_id: z.string().uuid(),
    student_ids: z.array(z.string().uuid()).min(1).max(200),
  }),
  z.object({
    action: z.literal('RESET_LOGIN'),
    exam_id: z.string().uuid(),
    student_ids: z.array(z.string().uuid()).min(1).max(200),
  }),
  z.object({
    action: z.literal('BROADCAST_NOTIF'),
    exam_id: z.string().uuid().nullable().optional(),
    target_scope: z.enum(['ALL', 'EXAM', 'STUDENTS']),
    target_student_ids: z.array(z.string().uuid()).max(200).optional(),
    message: z.string().trim().min(2).max(500),
  }),
]);

async function listMonitorExams(
  cbtDb: ReturnType<typeof createCbtSupabaseAdminClient>,
  mainDb: ReturnType<typeof createSupabaseAdminClient> | null,
  session: AuthenticatedSession
): Promise<MonitorExamOption[]> {
  const [{ data: examsData }, { data: schedulesData }, { data: subjectsData }] = await Promise.all([
    cbtDb
      .from('cbt_exams')
      .select('id, schedule_id, title, subject_id, created_by, exam_pin, require_pin, status, start_at')
      .order('start_at', { ascending: false })
      .limit(200),
    cbtDb.from('cbt_schedules').select('id, name'),
    mainDb ? mainDb.from('subjects').select('id, name') : Promise.resolve({ data: [] }),
  ]);

  const canViewAll =
    hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE) ||
    hasAnyRole(session, ['KEPALA_LEMBAGA']) ||
    Boolean(session.teacherAssignments?.isExamSupervisor) ||
    Boolean(session.teacherAssignments?.isExamCommittee);

  const taughtSubjectIds = new Set(session.teacherAssignments?.taughtSubjectIds || []);
  const canManageExam = canExecuteMonitoringActions(session.roles);

  const scheduleMap = new Map(
    (schedulesData || []).map((s) => [String(s.id), String(s.name || '')])
  );
  const subjectMap = new Map(
    (subjectsData || []).map((s) => [String(s.id), String(s.name || '')])
  );

  const visibleExams = (examsData || []).filter((ex) => {
    if (canViewAll) return true;
    return ex.created_by === session.userId || taughtSubjectIds.has(String(ex.subject_id || ''));
  });

  return visibleExams.map((ex) => ({
    id: String(ex.id),
    title: String(ex.title || 'Ujian CBT'),
    subject_name: ex.subject_id ? subjectMap.get(String(ex.subject_id)) || null : null,
    schedule_name: ex.schedule_id ? scheduleMap.get(String(ex.schedule_id)) || null : null,
    exam_pin: canExposeCbtExamPin({
      requirePin: Boolean(ex.require_pin),
      examPin: (ex.exam_pin as string | null) ?? null,
      status: String(ex.status || 'DRAFT'),
      canManageExam,
    }),
    status: String(ex.status || 'DRAFT'),
  }));
}

async function resolveScopedExamStudentIds(params: {
  cbtDb: ReturnType<typeof createCbtSupabaseAdminClient>;
  mainDb: ReturnType<typeof createSupabaseAdminClient>;
  examId: string;
  classroomIds: string[];
  candidateStudentIds: string[];
}): Promise<string[]> {
  const { cbtDb, mainDb, examId, classroomIds, candidateStudentIds } = params;
  const candidateSet = new Set(candidateStudentIds);
  if (candidateSet.size === 0) return [];

  const [{ data: activeYear }, { data: attemptRows }] = await Promise.all([
    mainDb.from('academic_years').select('id').eq('is_active', true).limit(1).maybeSingle(),
    cbtDb
      .from('cbt_attempts')
      .select('student_id')
      .eq('exam_id', examId)
      .in('student_id', candidateStudentIds),
  ]);

  const allowed = new Set<string>((attemptRows || []).map((a) => String(a.student_id)));

  if (classroomIds.length > 0) {
    let enrollQuery = mainDb
      .from('student_enrollments')
      .select('student_id')
      .in('classroom_id', classroomIds)
      .in('student_id', candidateStudentIds);
    if (activeYear?.id) {
      enrollQuery = enrollQuery.eq('academic_year_id', activeYear.id);
    }
    const { data: enrolled } = await enrollQuery;
    for (const row of enrolled || []) {
      allowed.add(String(row.student_id));
    }
  }

  return candidateStudentIds.filter((id) => allowed.has(id));
}

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_MONITOR_VIEW);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    const canViewDiag = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
    return jsonNoStore({
      ok: false,
      configured: false,
      message: canViewDiag
        ? diag.message
        : 'Database CBT belum siap digunakan. Hubungi admin atau operator sekolah.',
      exams: [],
      rows: [],
      exam: null,
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const examId = (searchParams.get('exam_id') || '').trim();
    const includeExams = searchParams.get('include_exams') === '1';

    if (examId && !isValidUuid(examId)) {
      return jsonNoStore({ error: 'Format parameter exam_id tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();
    const examsList =
      includeExams || !examId
        ? await listMonitorExams(
            cbtDb,
            isSupabaseAdminConfigured() ? mainDb : null,
            session
          )
        : undefined;

    if (!examId) {
      return jsonNoStore({
        ok: true,
        configured: true,
        exams: examsList || [],
        exam: null,
        rows: [],
      });
    }

    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MONITOR');
    if (!access.allowed) {
      return jsonNoStore(
        { error: access.reason },
        { status: access.exam === null ? 404 : 403 }
      );
    }

    const { data: exam } = await cbtDb
      .from('cbt_exams')
      .select(
        'id, title, subject_id, classroom_ids, exam_period_id, exam_pin, require_pin, timing_mode, duration_minutes, status'
      )
      .eq('id', examId)
      .maybeSingle();

    if (!exam) {
      return jsonNoStore({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
    }

    const clsIds = Array.isArray(exam.classroom_ids) ? (exam.classroom_ids as string[]) : [];
    const [{ data: activeYear }, { data: instRow }, { data: subjectRow }, { data: periodRow }] =
      await Promise.all([
        mainDb
          .from('academic_years')
          .select('id, name, semester')
          .eq('is_active', true)
          .limit(1)
          .maybeSingle(),
        mainDb
          .from('institution_settings')
          .select('name, address, headmaster_name, head_title_label')
          .limit(1)
          .maybeSingle(),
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
      .in(
        'classroom_id',
        clsIds.length > 0 ? clsIds : ['00000000-0000-0000-0000-000000000000']
      );
    if (activeYear?.id) {
      enrollQuery = enrollQuery.eq('academic_year_id', activeYear.id);
    }

    const [
      { data: enrollments },
      { data: accounts },
      { data: attempts },
      { count: totalQuestions },
      { data: logs },
      { data: roomRows },
    ] = await Promise.all([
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

      let monitorStatus: 'BELUM_LOGIN' | 'LOGIN' | 'MENGERJAKAN' | 'SELESAI' | 'CURANG' =
        'BELUM_LOGIN';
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
        client_app_name:
          ((att as Record<string, unknown> | null)?.client_app_name as string | null) ?? null,
        client_app_version:
          ((att as Record<string, unknown> | null)?.client_app_version as string | null) ?? null,
        logs: (logsByStudent.get(st.id as string) || []).slice(0, 20),
      });
    }

    rows.sort((a, b) => String(a.full_name).localeCompare(String(b.full_name), 'id'));

    const safePin = canExposeCbtExamPin({
      requirePin: Boolean(exam.require_pin),
      examPin: (exam.exam_pin as string | null) ?? null,
      status: String(exam.status || 'DRAFT'),
      canManageExam: canExecuteMonitoringActions(session.roles),
    });

    return jsonNoStore({
      ok: true,
      configured: true,
      ...(examsList ? { exams: examsList } : {}),
      exam: {
        ...exam,
        exam_pin: safePin,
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
  if (!diag.ok) {
    const canViewDiag = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
    return jsonNoStore(
      {
        error: canViewDiag
          ? diag.message
          : 'Database CBT belum siap digunakan. Hubungi admin atau operator sekolah.',
      },
      { status: 503 }
    );
  }

  if (!canExecuteMonitoringActions(session.roles)) {
    return jsonNoStore(
      {
        error:
          'Peran akun Anda hanya memiliki akses pantau (read-only) dan tidak dapat menjalankan aksi pengawas.',
      },
      { status: 403 }
    );
  }

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonNoStore({ error: 'Payload JSON tidak valid.' }, { status: 400 });
    }

    const parsed = MonitoringActionSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore({ error: 'Aksi monitoring tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();
    const v = parsed.data;

    if (v.action === 'BROADCAST_NOTIF') {
      const uniqueTargets = Array.from(new Set(v.target_student_ids || []));
      if (
        v.target_scope === 'ALL' &&
        !canBroadcastToAllExams(session.roles, session.teacherAssignments?.isExamCommittee)
      ) {
        return jsonNoStore(
          {
            error:
              'Hanya Admin CBT atau Panitia Ujian resmi yang dapat mengirim siaran ke seluruh ujian aktif.',
          },
          { status: 403 }
        );
      }

      if (v.target_scope === 'EXAM' || v.target_scope === 'STUDENTS') {
        if (!v.exam_id) {
          return jsonNoStore(
            { error: 'Parameter exam_id wajib disertakan untuk siaran ujian ini.' },
            { status: 400 }
          );
        }
        const access = await assertCanAccessCbtExam(cbtDb, session, v.exam_id, 'MONITOR');
        if (!access.allowed) {
          return jsonNoStore(
            { error: access.reason },
            { status: access.exam === null ? 404 : 403 }
          );
        }
        if (v.target_scope === 'STUDENTS' && uniqueTargets.length === 0) {
          return jsonNoStore(
            { error: 'Pilih minimal 1 peserta ujian untuk siaran target siswa.' },
            { status: 400 }
          );
        }
      }

      const { error } = await cbtDb.from('cbt_notifications').insert({
        exam_id: v.target_scope === 'ALL' ? null : v.exam_id || null,
        target_scope: v.target_scope,
        target_student_ids: v.target_scope === 'STUDENTS' ? uniqueTargets : [],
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
        targetId: v.target_scope === 'ALL' ? null : v.exam_id || null,
        summary: `Mengirim pesan siaran (${v.target_scope}): "${v.message.slice(0, 60)}"`,
      });

      return jsonNoStore({ ok: true, message: 'Pesan siaran berhasil dikirim ke peserta.' });
    }

    const access = await assertCanAccessCbtExam(cbtDb, session, v.exam_id, 'MONITOR');
    if (!access.allowed) {
      return jsonNoStore(
        { error: access.reason },
        { status: access.exam === null ? 404 : 403 }
      );
    }

    const uniqueStudentIds = Array.from(new Set(v.student_ids));
    const examClsIds = Array.isArray(access.exam?.classroom_ids)
      ? (access.exam.classroom_ids as string[])
      : [];

    if (v.action === 'UNLOCK_ATTEMPT') {
      const { data: lockedAttempts } = await cbtDb
        .from('cbt_attempts')
        .select(
          'id, student_id, status, ends_at, locked_at, unlock_count, section_state_json, paused_total_seconds'
        )
        .eq('exam_id', v.exam_id)
        .in('student_id', uniqueStudentIds);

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
        const prevEndsMs = att.ends_at ? new Date(att.ends_at as string).getTime() : Number.NaN;
        const baseEndsMs = Number.isFinite(prevEndsMs) ? prevEndsMs : nowMs;
        const nextEndsAt = new Date(baseEndsMs + extMs).toISOString();
        const nextSectionState = att.section_state_json
          ? shiftSectionStateDeadlines(att.section_state_json as CbtAttemptSectionState, extMs)
          : null;
        const nextPausedTotal = Number(att.paused_total_seconds || 0) + Math.round(extMs / 1000);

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
        return jsonNoStore(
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

      return jsonNoStore({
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
      const scopedStudentIds = await resolveScopedExamStudentIds({
        cbtDb,
        mainDb,
        examId: v.exam_id,
        classroomIds: examClsIds,
        candidateStudentIds: uniqueStudentIds,
      });
      if (scopedStudentIds.length === 0) {
        return jsonNoStore(
          { error: 'Peserta yang dipilih tidak terdaftar pada jadwal ujian ini.' },
          { status: 403 }
        );
      }

      await Promise.all([
        cbtDb
          .from('cbt_attempts')
          .delete()
          .eq('exam_id', v.exam_id)
          .in('student_id', scopedStudentIds),
        cbtDb
          .from('cbt_student_accounts')
          .update({ active_session_token: null })
          .in('student_id', scopedStudentIds),
      ]);

      await cbtDb.from('cbt_proctoring_logs').insert(
        scopedStudentIds.map((sid) => ({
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
        summary: `Mereset sesi ujian untuk ${scopedStudentIds.length} peserta`,
      });

      return jsonNoStore({
        ok: true,
        message: `Ujian ${scopedStudentIds.length} peserta berhasil direset.`,
      });
    }

    if (v.action === 'FORCE_SUBMIT') {
      const { data: activeAttempts } = await cbtDb
        .from('cbt_attempts')
        .select('id')
        .eq('exam_id', v.exam_id)
        .in('student_id', uniqueStudentIds)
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

      return jsonNoStore({
        ok: true,
        message: `${forcedCount} peserta dipaksa selesai dan jawaban objektifnya telah dikoreksi otomatis.`,
      });
    }

    // RESET_LOGIN
    const scopedLoginStudentIds = await resolveScopedExamStudentIds({
      cbtDb,
      mainDb,
      examId: v.exam_id,
      classroomIds: examClsIds,
      candidateStudentIds: uniqueStudentIds,
    });
    if (scopedLoginStudentIds.length === 0) {
      return jsonNoStore(
        { error: 'Peserta yang dipilih tidak terdaftar pada jadwal ujian ini.' },
        { status: 403 }
      );
    }

    await cbtDb
      .from('cbt_student_accounts')
      .update({ active_session_token: null })
      .in('student_id', scopedLoginStudentIds);

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'RESET_LOGIN',
      targetType: 'cbt_exams',
      targetId: v.exam_id,
      summary: `Mereset sesi login perangkat untuk ${scopedLoginStudentIds.length} peserta`,
    });

    return jsonNoStore({
      ok: true,
      message: `Sesi login ${scopedLoginStudentIds.length} peserta direset.`,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menjalankan aksi monitoring.', 500, 'POST /api/cbt/monitoring');
  }
}
