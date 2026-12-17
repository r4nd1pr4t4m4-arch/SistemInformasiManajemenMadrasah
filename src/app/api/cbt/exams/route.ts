import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { generateExamPin } from '@/lib/cbt/crypto';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import {
  loadCbtKkmContext,
  resolveKkmFromContext,
  resolveSingleExamKkm,
} from '@/lib/cbt/kkm';
import {
  calculatePerTypeTotalDurationMinutes,
  CBT_MAX_DURATION_MINUTES,
  CBT_MIN_DURATION_MINUTES,
  evaluateExamQuotaCompleteness,
  normalizeCbtTypeQuotas,
  validatePerTypeDurations,
} from '@/lib/domain/cbt';
import {
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
  type CbtQuestionType,
} from '@/lib/cbt/types';
import { canExposeCbtExamPin, isValidUuid } from '@/lib/cbt/dashboard-helpers';
import { toWibDateString } from '@/lib/cbt/exams-helpers';
import {
  isMissingExamAppColumnError,
  normalizeExamAppPolicy,
} from '@/lib/cbt/exam-app-guard';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
};

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

const ExamPayloadSchema = z.object({
  id: z.string().uuid().optional(),
  schedule_id: z.string().uuid('Pilih Jadwal Ujian Induk terlebih dahulu.'),
  grade_level: z.string().trim().min(1, 'Pilih tingkat kelas.').max(30),
  title: z.string().trim().min(3).max(160),
  subject_id: z.string().uuid(),
  classroom_ids: z.array(z.string().uuid()).optional().default([]),
  theme_color: z.string().trim().max(30).default('emerald'),
  start_at: z.string(),
  end_at: z.string(),
  timing_mode: z.enum(['GLOBAL', 'PER_TYPE']).default('GLOBAL'),
  duration_minutes: z
    .number()
    .int()
    .min(CBT_MIN_DURATION_MINUTES)
    .max(CBT_MAX_DURATION_MINUTES),
  require_pin: z.boolean().default(true),
  exam_pin: z
    .string()
    .trim()
    .refine((val) => val === '' || /^\d{6}$/.test(val), {
      message: 'PIN ujian harus berupa 6 digit angka.',
    })
    .nullable()
    .optional(),
  shuffle_config: z.record(z.string(), z.unknown()).optional(),
  type_quotas: z.record(z.string(), z.unknown()).optional(),
  anti_cheat_config: z.record(z.string(), z.unknown()).optional(),
  show_result_to_student: z.boolean().default(true),
  show_review_after_closed: z.boolean().optional(),
  exam_app_policy: z.enum(['INHERIT', 'REQUIRED', 'OPTIONAL']).optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'CLOSED', 'ARCHIVED']).default('DRAFT'),
});

const QuickPatchSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(['TOGGLE_STATUS', 'REGENERATE_PIN', 'CREATE_REMEDIAL']),
  status: z.enum(['DRAFT', 'ACTIVE', 'CLOSED', 'ARCHIVED']).optional(),
  remedial_mode: z.enum(['SUSULAN', 'REMEDIAL', 'BOTH']).optional(),
  start_at: z.string().optional(),
  end_at: z.string().optional(),
});

const CBT_EXAMS_GET_ROLES = Array.from(
  new Set([...PERMISSIONS.CBT_TEACHER_MANAGE, ...PERMISSIONS.CBT_ADMIN_MANAGE])
);

export async function GET() {
  const { session, errorResponse } = await requireApiRoles(CBT_EXAMS_GET_ROLES);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore({
      ok: false,
      configured: false,
      message: canManageConfig
        ? diag.message
        : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      exams: [],
      schedules: [],
      subjects: [],
      classrooms: [],
      gradeLevels: [],
      examPeriods: [],
    });
  }
  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama belum dikonfigurasi.' }, 503);
  }

  try {
    const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
    const mainDb = createSupabaseAdminClient();
    const cbtDb = createCbtSupabaseAdminClient();

    const [{ data: activeYear }, { data: allYears }] = await Promise.all([
      mainDb
        .from('academic_years')
        .select('id, name, semester')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle(),
      mainDb.from('academic_years').select('id, name, semester'),
    ]);

    let classroomsQuery = mainDb
      .from('classrooms')
      .select('id, name, grade_level')
      .order('grade_level')
      .order('name');
    if (activeYear?.id) {
      classroomsQuery = classroomsQuery.eq('academic_year_id', activeYear.id);
    }

    const [
      { data: subjects },
      { data: classrooms },
      { data: examPeriods },
      { data: schedules },
      { data: exams, error: examErr },
      { data: questions },
      { data: cbtConfigRow },
      kkmCtx,
    ] = await Promise.all([
      mainDb.from('subjects').select('id, code, name').order('name'),
      classroomsQuery,
      mainDb
        .from('exam_periods')
        .select('id, name, start_date, end_date')
        .order('start_date', { ascending: false })
        .limit(20),
      cbtDb
        .from('cbt_exam_schedules')
        .select('*')
        .order('start_date', { ascending: false })
        .order('created_at', { ascending: false }),
      cbtDb.from('cbt_exams').select('*').order('start_at', { ascending: false }),
      cbtDb.from('cbt_questions').select('exam_id, question_type'),
      cbtDb.from('cbt_config').select('require_exam_app').eq('id', 'default').maybeSingle(),
      loadCbtKkmContext(mainDb, activeYear?.id ?? null),
    ]);

    if (examErr) {
      return withNoStore(
        apiErrorResponse(examErr, 'Gagal memuat jadwal ujian CBT.', 500, 'GET /api/cbt/exams')
      );
    }

    const subjectMap = new Map((subjects || []).map((s) => [s.id as string, s.name as string]));
    const classroomMap = new Map((classrooms || []).map((c) => [c.id as string, c.name as string]));
    const periodMap = new Map((examPeriods || []).map((p) => [p.id as string, p.name as string]));
    const scheduleMap = new Map((schedules || []).map((sc) => [sc.id as string, sc]));
    const yearMap = new Map(
      (allYears || []).map((y) => [
        y.id as string,
        { name: (y.name as string) || null, semester: (y.semester as string) || null },
      ])
    );

    const creatorIds = Array.from(
      new Set(
        (exams || [])
          .map((e) => (typeof e.created_by === 'string' ? e.created_by.trim() : ''))
          .filter(Boolean)
      )
    );
    const authorMap = new Map<string, string>();
    if (creatorIds.length > 0) {
      const { data: creatorProfiles } = await mainDb
        .from('profiles')
        .select('id, full_name')
        .in('id', creatorIds);
      for (const p of creatorProfiles || []) {
        if (p.id && p.full_name) {
          authorMap.set(p.id as string, String(p.full_name));
        }
      }
    }

    const countsByExam = new Map<
      string,
      {
        total: number;
        byType: Record<string, number>;
        items: Array<{ question_type: CbtQuestionType }>;
      }
    >();
    for (const q of questions || []) {
      const eid = q.exam_id as string;
      const entry = countsByExam.get(eid) || { total: 0, byType: {}, items: [] };
      entry.total += 1;
      const t = String(q.question_type || 'PG') as CbtQuestionType;
      entry.byType[t] = (entry.byType[t] || 0) + 1;
      entry.items.push({ question_type: t });
      countsByExam.set(eid, entry);
    }

    const taughtSubjectIds = new Set(session.teacherAssignments?.taughtSubjectIds || []);
    const scopedExams = (exams || [])
      .filter((e) => {
        if (isAdmin) return true;
        return taughtSubjectIds.has(e.subject_id as string) || e.created_by === session.userId;
      })
      .map((e) => {
        const clsIds = Array.isArray(e.classroom_ids) ? (e.classroom_ids as string[]) : [];
        const qInfo = countsByExam.get(e.id as string) || { total: 0, byType: {}, items: [] };
        const effectiveKkm = resolveKkmFromContext(kkmCtx, {
          subjectId: e.subject_id as string,
          classroomIds: clsIds,
          fallback: Number(e.passing_grade ?? 75),
        });
        const yearMeta = e.academic_year_id ? yearMap.get(e.academic_year_id as string) : null;
        const sc = e.schedule_id ? scheduleMap.get(e.schedule_id as string) : null;
        const quotaCompleteness = evaluateExamQuotaCompleteness({
          questions: qInfo.items,
          typeQuotas: e.type_quotas,
        });

        return {
          ...e,
          exam_pin: canExposeCbtExamPin({
            requirePin: Boolean(e.require_pin),
            examPin: (e.exam_pin as string | null) ?? null,
            status: String(e.status || ''),
            canManageExam: isAdmin,
          }),
          timing_mode: (e.timing_mode as string | null) || 'GLOBAL',
          grade_level: (e.grade_level as string | null) || null,
          schedule_id: (e.schedule_id as string | null) || null,
          schedule_name: (sc?.name as string | null) || null,
          schedule_start_date: (sc?.start_date as string | null) || null,
          schedule_end_date: (sc?.end_date as string | null) || null,
          parent_schedule_id: (sc?.parent_schedule_id as string | null) || null,
          remedial_mode: (sc?.remedial_mode as string | null) || null,
          passing_grade: effectiveKkm,
          subject_name: subjectMap.get(e.subject_id as string) || 'Mapel',
          classroom_names: clsIds.map((id) => classroomMap.get(id) || id),
          exam_period_name: e.exam_period_id ? periodMap.get(e.exam_period_id as string) || null : null,
          academic_year_name:
            (sc?.academic_year_name as string | null) ||
            yearMeta?.name ||
            (activeYear?.name as string | null) ||
            null,
          semester:
            (sc?.semester as string | null) ||
            yearMeta?.semester ||
            (activeYear?.semester as string | null) ||
            null,
          author_name: (e.created_by ? authorMap.get(e.created_by as string) : null) || null,
          question_count: qInfo.total,
          question_counts_by_type: qInfo.byType,
          quota_completeness: quotaCompleteness,
          exam_app_policy: normalizeExamAppPolicy(
            (e as { exam_app_policy?: string | null }).exam_app_policy
          ),
        };
      });

    const gradeLevels = Array.from(
      new Set(
        (classrooms || [])
          .map((c) => String(c.grade_level || '').trim())
          .filter(Boolean)
      )
    ).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));

    const allowedSubjects = isAdmin
      ? subjects || []
      : (subjects || []).filter((s) => taughtSubjectIds.has(s.id as string));

    const visibleScheduleIds = new Set(
      scopedExams
        .map((ex) => ex.schedule_id)
        .filter((sid): sid is string => Boolean(sid))
    );
    const scopedSchedules = isAdmin
      ? schedules || []
      : (schedules || []).filter((sc) => visibleScheduleIds.has(sc.id as string));

    return jsonNoStore({
      ok: true,
      configured: true,
      isAdmin,
      canManageExamAppPolicy: canManageConfig,
      globalRequireExamApp: Boolean(
        (cbtConfigRow as { require_exam_app?: boolean | null } | null)?.require_exam_app
      ),
      activeYear: activeYear ?? null,
      exams: scopedExams,
      schedules: scopedSchedules,
      subjects: allowedSubjects,
      classrooms: classrooms || [],
      gradeLevels,
      examPeriods: examPeriods || [],
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memuat jadwal ujian CBT.', 500, 'GET /api/cbt/exams')
    );
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_ADMIN_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        error: canManageConfig
          ? diag.message
          : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      },
      503
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama belum dikonfigurasi.' }, 503);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Format body JSON tidak valid.' }, 400);
  }

  return withNoStore(
    await (async () => {
      try {
        const parsed = ExamPayloadSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data jadwal ujian tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const v = parsed.data;
    if (new Date(v.end_at).getTime() <= new Date(v.start_at).getTime()) {
      return NextResponse.json(
        { error: 'Waktu selesai ujian harus lebih besar dari waktu mulai.' },
        { status: 400 }
      );
    }

    if (v.status === 'ACTIVE') {
      return NextResponse.json(
        {
          error:
            'Ujian baru belum memiliki butir soal. Simpan sebagai DRAFT terlebih dahulu hingga semua tipe soal aktif memenuhi kuota maksimalnya.',
        },
        { status: 400 }
      );
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data: schedule } = await cbtDb
      .from('cbt_exam_schedules')
      .select('*')
      .eq('id', v.schedule_id)
      .maybeSingle();

    if (!schedule) {
      return NextResponse.json({ error: 'Jadwal ujian induk tidak ditemukan.' }, { status: 404 });
    }

    const startWib = toWibDateString(v.start_at);
    const endWib = toWibDateString(v.end_at);
    if (
      !startWib ||
      !endWib ||
      startWib < String(schedule.start_date) ||
      endWib > String(schedule.end_date)
    ) {
      return NextResponse.json(
        {
          error: `Waktu mulai dan selesai ujian (${startWib} s.d. ${endWib}) wajib berada dalam rentang tanggal Jadwal Ujian Induk (${schedule.start_date} s.d. ${schedule.end_date}).`,
        },
        { status: 400 }
      );
    }

    const { data: duplicate } = await cbtDb
      .from('cbt_exams')
      .select('id')
      .eq('schedule_id', v.schedule_id)
      .eq('subject_id', v.subject_id)
      .eq('grade_level', v.grade_level)
      .maybeSingle();

    if (duplicate) {
      return NextResponse.json(
        {
          error: `Mata pelajaran dan tingkat kelas ${v.grade_level} sudah terdaftar pada jadwal ujian induk ini.`,
        },
        { status: 409 }
      );
    }

    const normalizedQuotas = normalizeCbtTypeQuotas(v.type_quotas);
    let effectiveDuration = v.duration_minutes;
    if (v.timing_mode === 'PER_TYPE') {
      const durErr = validatePerTypeDurations(v.type_quotas ?? normalizedQuotas);
      if (durErr) {
        return NextResponse.json({ error: durErr }, { status: 400 });
      }
      effectiveDuration = calculatePerTypeTotalDurationMinutes(normalizedQuotas);
    }

    const mainDb = createSupabaseAdminClient();
    let finalClassroomIds = v.classroom_ids;
    if (finalClassroomIds.length === 0) {
      const { data: gradeRooms } = await mainDb
        .from('classrooms')
        .select('id')
        .eq('academic_year_id', schedule.academic_year_id)
        .eq('grade_level', v.grade_level);
      finalClassroomIds = (gradeRooms || []).map((r) => r.id as string);
    }
    if (finalClassroomIds.length === 0) {
      return NextResponse.json(
        { error: `Tidak ada rombel aktif ditemukan untuk tingkat kelas ${v.grade_level}.` },
        { status: 400 }
      );
    }

    const rawPin = v.exam_pin?.trim() || '';
    const pin = v.require_pin ? (/^\d{6}$/.test(rawPin) ? rawPin : generateExamPin(6)) : null;
    const effectiveKkm = await resolveSingleExamKkm(mainDb, {
      academicYearId: (schedule.academic_year_id as string | null) ?? null,
      subjectId: v.subject_id,
      classroomIds: finalClassroomIds,
    });

    const { data, error } = await cbtDb
      .from('cbt_exams')
      .insert({
        schedule_id: schedule.id,
        grade_level: v.grade_level,
        title: v.title,
        category: schedule.category,
        academic_year_id: schedule.academic_year_id,
        exam_period_id: schedule.exam_period_id || null,
        subject_id: v.subject_id,
        classroom_ids: finalClassroomIds,
        theme_color: v.theme_color,
        start_at: v.start_at,
        end_at: v.end_at,
        timing_mode: v.timing_mode,
        duration_minutes: effectiveDuration,
        passing_grade: effectiveKkm,
        require_pin: v.require_pin,
        exam_pin: pin,
        pin_updated_at: pin ? new Date().toISOString() : null,
        shuffle_config: v.shuffle_config ?? { shuffleQuestions: true, shuffleOptions: true },
        type_quotas: normalizedQuotas,
        anti_cheat_config: v.anti_cheat_config ?? {
          detectTabSwitch: true,
          maxViolations: 3,
          requireFullscreen: false,
          enablePortraitLock: false,
          blockCopyPaste: true,
        },
        show_result_to_student: v.show_result_to_student,
        ...(v.show_review_after_closed !== undefined
          ? { show_review_after_closed: v.show_review_after_closed }
          : {}),
        ...(hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE) &&
        v.exam_app_policy !== undefined &&
        v.exam_app_policy !== 'INHERIT'
          ? { exam_app_policy: v.exam_app_policy }
          : {}),
        status: v.status,
        created_by: session.userId,
        created_by_name: session.fullName || session.email || 'Admin',
      })
      .select('*')
      .single();

    if (error) {
      if (isMissingExamAppColumnError(error)) {
        return jsonNoStore(
          {
            error:
              'Kolom exam_app_policy belum tersedia di database CBT. Jalankan migrasi supabase-cbt/migrations/0006_cbt_exam_app_guard.sql terlebih dahulu.',
          },
          400
        );
      }
      return apiErrorResponse(error, 'Gagal membuat jadwal ujian CBT.', 500, 'POST /api/cbt/exams');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'CREATE_EXAM',
      targetType: 'cbt_exams',
      targetId: data.id as string,
      summary: `Menambahkan ujian "${v.title}" (Tingkat ${v.grade_level}, mode ${v.timing_mode}, ${effectiveDuration} menit)`,
    });

        return jsonNoStore({ ok: true, exam: data }, 201);
      } catch (err) {
        return apiErrorResponse(err, 'Gagal membuat jadwal ujian CBT.', 500, 'POST /api/cbt/exams');
      }
    })()
  );
}

export async function PUT(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_ADMIN_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        error: canManageConfig
          ? diag.message
          : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      },
      503
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama belum dikonfigurasi.' }, 503);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Format body JSON tidak valid.' }, 400);
  }

  return withNoStore(
    await (async () => {
      try {
        const cbtDb = createCbtSupabaseAdminClient();

    const quick = QuickPatchSchema.safeParse(body);
    if (quick.success) {
      if (quick.data.action === 'REGENERATE_PIN') {
        const { data: targetExam, error: findErr } = await cbtDb
          .from('cbt_exams')
          .select('id, title, require_pin, status')
          .eq('id', quick.data.id)
          .maybeSingle();
        if (findErr) {
          return apiErrorResponse(findErr, 'Gagal memeriksa data ujian.', 500, 'PUT /api/cbt/exams');
        }
        if (!targetExam) {
          return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
        }
        if (!targetExam.require_pin) {
          return NextResponse.json(
            { error: 'Ujian ini tidak menggunakan PIN sesi.' },
            { status: 400 }
          );
        }
        if (targetExam.status === 'CLOSED' || targetExam.status === 'ARCHIVED') {
          return NextResponse.json(
            { error: 'Tidak dapat mengacak PIN pada ujian yang sudah ditutup atau diarsipkan.' },
            { status: 400 }
          );
        }

        const newPin = generateExamPin(6);
        const { data, error } = await cbtDb
          .from('cbt_exams')
          .update({ exam_pin: newPin, pin_updated_at: new Date().toISOString() })
          .eq('id', quick.data.id)
          .select('*')
          .single();
        if (error) return apiErrorResponse(error, 'Gagal memperbarui PIN ujian.', 500, 'PUT /api/cbt/exams');
        await logCbtAdminActivity(cbtDb, {
          session,
          action: 'REGENERATE_PIN',
          targetType: 'cbt_exams',
          targetId: quick.data.id,
          summary: `Memperbarui PIN sesi ujian "${data.title}"`,
        });
        return NextResponse.json({ ok: true, exam: data });
      }

      if (quick.data.action === 'TOGGLE_STATUS' && quick.data.status) {
        if (quick.data.status === 'ACTIVE') {
          const [{ data: targetExam }, { data: targetQuestions }] = await Promise.all([
            cbtDb.from('cbt_exams').select('id, title, type_quotas').eq('id', quick.data.id).maybeSingle(),
            cbtDb.from('cbt_questions').select('question_type').eq('exam_id', quick.data.id),
          ]);
          if (!targetExam) {
            return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
          }
          const check = evaluateExamQuotaCompleteness({
            questions: (targetQuestions || []) as Array<{ question_type: CbtQuestionType }>,
            typeQuotas: targetExam.type_quotas,
          });
          if (!check.isComplete) {
            const shortageText = check.shortages
              .map((s) => `${s.label} (${s.actual}/${s.target})`)
              .join(', ');
            return NextResponse.json(
              {
                error: `Ujian "${targetExam.title}" belum dapat diaktifkan karena kuota tipe soal aktif belum lengkap: ${shortageText}.`,
                shortages: check.shortages,
              },
              { status: 400 }
            );
          }
        }

        const { data, error } = await cbtDb
          .from('cbt_exams')
          .update({ status: quick.data.status })
          .eq('id', quick.data.id)
          .select('*')
          .single();
        if (error) return apiErrorResponse(error, 'Gagal mengubah status ujian.', 500, 'PUT /api/cbt/exams');
        await logCbtAdminActivity(cbtDb, {
          session,
          action: 'UPDATE_EXAM_STATUS',
          targetType: 'cbt_exams',
          targetId: quick.data.id,
          summary: `Mengubah status ujian "${data.title}" menjadi ${quick.data.status}`,
        });
        return NextResponse.json({ ok: true, exam: data });
      }

      if (quick.data.action === 'CREATE_REMEDIAL') {
        const mode = quick.data.remedial_mode || 'BOTH';
        const [{ data: parent }, { data: parentQuestions }, { data: parentAttempts }] =
          await Promise.all([
            cbtDb.from('cbt_exams').select('*').eq('id', quick.data.id).maybeSingle(),
            cbtDb.from('cbt_questions').select('*').eq('exam_id', quick.data.id).order('order_no'),
            cbtDb
              .from('cbt_attempts')
              .select('student_id, status, final_score')
              .eq('exam_id', quick.data.id),
          ]);

        if (!parent) {
          return NextResponse.json({ error: 'Ujian induk tidak ditemukan.' }, { status: 404 });
        }

        if (parent.parent_exam_id) {
          return NextResponse.json(
            { error: 'Ujian ini sudah merupakan sesi susulan/remedial; tidak ada ujian susulan/remedial kedua.' },
            { status: 400 }
          );
        }

        let parentSchedule: Record<string, unknown> | null = null;
        if (parent.schedule_id) {
          const { data: pSched } = await cbtDb
            .from('cbt_exam_schedules')
            .select('*')
            .eq('id', parent.schedule_id)
            .maybeSingle();
          parentSchedule = pSched;
        }

        const now = new Date();
        const minAllowedDate = parentSchedule?.end_date
          ? String(parentSchedule.end_date)
          : toWibDateString(String(parent.end_at || now.toISOString()));

        let startAtIso = quick.data.start_at?.trim() || '';
        let endAtIso = quick.data.end_at?.trim() || '';
        if (!startAtIso || !endAtIso) {
          const baseStartMs = Math.max(
            now.getTime() + 24 * 60 * 60 * 1000,
            new Date(`${minAllowedDate}T07:30:00+07:00`).getTime()
          );
          startAtIso = new Date(baseStartMs).toISOString();
          endAtIso = new Date(baseStartMs + 2 * 60 * 60 * 1000).toISOString();
        }

        if (new Date(endAtIso).getTime() <= new Date(startAtIso).getTime()) {
          return NextResponse.json(
            { error: 'Waktu selesai susulan/remedial harus lebih besar dari waktu mulai.' },
            { status: 400 }
          );
        }

        const startDateWib = toWibDateString(startAtIso);
        const endDateWib = toWibDateString(endAtIso);
        if (startDateWib < minAllowedDate) {
          return NextResponse.json(
            {
              error: `Tanggal mulai susulan/remedial (${startDateWib}) tidak boleh sebelum hari terakhir jadwal ujian induk asalnya (${minAllowedDate}).`,
            },
            { status: 400 }
          );
        }

        const clsIds = Array.isArray(parent.classroom_ids) ? (parent.classroom_ids as string[]) : [];
        const mainDb = createSupabaseAdminClient();
        const [{ data: students }, effectiveKkm] = await Promise.all([
          clsIds.length > 0
            ? mainDb
                .from('students')
                .select('id')
                .in('classroom_id', clsIds)
                .eq('status', 'AKTIF')
            : Promise.resolve({ data: [] }),
          resolveSingleExamKkm(mainDb, {
            academicYearId: (parent.academic_year_id as string | null) ?? null,
            subjectId: parent.subject_id as string,
            classroomIds: clsIds,
          }),
        ]);

        const attMap = new Map(
          (parentAttempts || []).map((a) => [
            a.student_id as string,
            { status: String(a.status || ''), score: Number(a.final_score ?? 0) },
          ])
        );

        const targetIds: string[] = [];
        for (const st of students || []) {
          const sid = st.id as string;
          const att = attMap.get(sid);
          const isAbsent = !att || (att.status !== 'SUBMITTED' && att.status !== 'GRADED');
          const isBelowKkm =
            att && (att.status === 'SUBMITTED' || att.status === 'GRADED') && att.score < effectiveKkm;

          if (
            (mode === 'SUSULAN' && isAbsent) ||
            (mode === 'REMEDIAL' && isBelowKkm) ||
            (mode === 'BOTH' && (isAbsent || isBelowKkm))
          ) {
            targetIds.push(sid);
          }
        }

        if (targetIds.length === 0) {
          return NextResponse.json(
            { error: 'Tidak ada peserta yang memenuhi kriteria susulan/remedial untuk ujian ini.' },
            { status: 400 }
          );
        }

        const prefix =
          mode === 'SUSULAN' ? '[Susulan]' : mode === 'REMEDIAL' ? '[Remedial]' : '[Susulan/Remedial]';

        // Kelompokkan ke 1 Jadwal Induk turunan per (parent_schedule_id, remedial_mode)
        let remedialScheduleId: string | null = null;
        if (parentSchedule) {
          const { data: existingRemSched } = await cbtDb
            .from('cbt_exam_schedules')
            .select('*')
            .eq('parent_schedule_id', parentSchedule.id as string)
            .eq('remedial_mode', mode)
            .maybeSingle();

          if (existingRemSched) {
            remedialScheduleId = existingRemSched.id as string;
            if (parent.grade_level) {
              const { data: dupRem } = await cbtDb
                .from('cbt_exams')
                .select('id')
                .eq('schedule_id', remedialScheduleId)
                .eq('subject_id', parent.subject_id)
                .eq('grade_level', parent.grade_level)
                .maybeSingle();
              if (dupRem) {
                return NextResponse.json(
                  {
                    error: `Sesi ${prefix} untuk mata pelajaran dan tingkat kelas ${parent.grade_level} sudah pernah dibuat.`,
                  },
                  { status: 409 }
                );
              }
            }

            const nextStart =
              startDateWib < String(existingRemSched.start_date)
                ? startDateWib
                : String(existingRemSched.start_date);
            const nextEnd =
              endDateWib > String(existingRemSched.end_date)
                ? endDateWib
                : String(existingRemSched.end_date);
            if (
              nextStart !== existingRemSched.start_date ||
              nextEnd !== existingRemSched.end_date
            ) {
              await cbtDb
                .from('cbt_exam_schedules')
                .update({ start_date: nextStart, end_date: nextEnd })
                .eq('id', remedialScheduleId);
            }
          } else {
            const { data: newRemSched, error: remSchedErr } = await cbtDb
              .from('cbt_exam_schedules')
              .insert({
                name: `${prefix} ${String(parentSchedule.name)}`,
                category: parentSchedule.category,
                academic_year_id: parentSchedule.academic_year_id,
                academic_year_name: parentSchedule.academic_year_name,
                semester: parentSchedule.semester,
                start_date: startDateWib,
                end_date: endDateWib,
                exam_period_id: parentSchedule.exam_period_id || null,
                parent_schedule_id: parentSchedule.id,
                remedial_mode: mode,
                created_by: session.userId,
                created_by_name: session.fullName || session.email || 'Admin',
              })
              .select('id')
              .single();

            if (remSchedErr || !newRemSched) {
              return apiErrorResponse(
                remSchedErr,
                'Gagal membuat jadwal induk susulan/remedial.',
                500,
                'PUT /api/cbt/exams (CREATE_REMEDIAL schedule)'
              );
            }
            remedialScheduleId = newRemSched.id as string;
          }
        }

        const newPin = parent.require_pin ? generateExamPin(6) : null;

        const { data: created, error: createErr } = await cbtDb
          .from('cbt_exams')
          .insert({
            schedule_id: remedialScheduleId,
            grade_level: parent.grade_level ?? null,
            title: `${prefix} ${parent.title}`,
            category: parent.category,
            academic_year_id: parent.academic_year_id,
            exam_period_id: parent.exam_period_id,
            subject_id: parent.subject_id,
            classroom_ids: parent.classroom_ids,
            theme_color: parent.theme_color,
            start_at: startAtIso,
            end_at: endAtIso,
            timing_mode: parent.timing_mode ?? 'GLOBAL',
            duration_minutes: parent.duration_minutes,
            passing_grade: effectiveKkm,
            require_pin: parent.require_pin,
            exam_pin: newPin,
            pin_updated_at: newPin ? now.toISOString() : null,
            shuffle_config: parent.shuffle_config,
            type_quotas: parent.type_quotas,
            anti_cheat_config: parent.anti_cheat_config,
            show_result_to_student: parent.show_result_to_student,
            show_review_after_closed: Boolean(parent.show_review_after_closed),
            ...(parent.exam_app_policy
              ? { exam_app_policy: normalizeExamAppPolicy(parent.exam_app_policy) }
              : {}),
            parent_exam_id: parent.id,
            target_student_ids: targetIds,
            status: 'DRAFT',
            created_by: session.userId,
            created_by_name: session.fullName || session.email || 'Admin',
          })
          .select('*')
          .single();

        if (createErr) {
          if ((createErr as { code?: string }).code === '23505') {
            return NextResponse.json(
              {
                error: `Sesi ${prefix} untuk mata pelajaran dan tingkat kelas ini sudah pernah dibuat.`,
              },
              { status: 409 }
            );
          }
          return apiErrorResponse(
            createErr,
            'Gagal membuat sesi susulan/remedial. Pastikan migrasi 0002 & 0003 sudah dijalankan.',
            500,
            'PUT /api/cbt/exams (CREATE_REMEDIAL)'
          );
        }

        if (parentQuestions && parentQuestions.length > 0) {
          const clones = parentQuestions.map((q) => ({
            exam_id: created.id,
            subject_id: q.subject_id,
            question_type: q.question_type,
            order_no: q.order_no,
            content_html: q.content_html,
            media_url: q.media_url,
            audio_url: q.audio_url,
            options_json: q.options_json,
            answer_key_json: q.answer_key_json,
            essay_rubric: q.essay_rubric,
            essay_min_chars: q.essay_min_chars,
            weight: q.weight,
            is_required: q.is_required,
            source_master_id: q.source_master_id ?? null,
            is_imported_bank: Boolean(q.is_imported_bank),
            kd_tp: q.kd_tp ?? null,
            cognitive_level: q.cognitive_level ?? null,
            max_audio_plays: Number(q.max_audio_plays ?? 0),
            created_by: session.userId,
          }));
          await cbtDb.from('cbt_questions').insert(clones);
        }

        await logCbtAdminActivity(cbtDb, {
          session,
          action: 'CREATE_EXAM',
          targetType: 'cbt_exams',
          targetId: created.id as string,
          summary: `Membuat sesi ${prefix} untuk ${targetIds.length} peserta dari "${parent.title}"`,
        });

        return NextResponse.json({
          ok: true,
          exam: created,
          remedialScheduleId,
          targetCount: targetIds.length,
        });
      }
    }

    const parsed = ExamPayloadSchema.safeParse(body);
    if (!parsed.success || !parsed.data.id) {
      return NextResponse.json(
        { error: 'Data pembaruan jadwal ujian tidak valid.', details: parsed.error?.flatten() },
        { status: 400 }
      );
    }

    const v = parsed.data;
    const examId = v.id!;
    if (new Date(v.end_at).getTime() <= new Date(v.start_at).getTime()) {
      return NextResponse.json(
        { error: 'Waktu selesai ujian harus lebih besar dari waktu mulai.' },
        { status: 400 }
      );
    }

    const [{ data: existingExam }, { data: schedule }] = await Promise.all([
      cbtDb.from('cbt_exams').select('*').eq('id', examId).maybeSingle(),
      cbtDb.from('cbt_exam_schedules').select('*').eq('id', v.schedule_id).maybeSingle(),
    ]);

    if (!existingExam) {
      return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });
    }
    if (!schedule) {
      return NextResponse.json({ error: 'Jadwal ujian induk tidak ditemukan.' }, { status: 404 });
    }

    const startWib = toWibDateString(v.start_at);
    const endWib = toWibDateString(v.end_at);
    if (
      !startWib ||
      !endWib ||
      startWib < String(schedule.start_date) ||
      endWib > String(schedule.end_date)
    ) {
      return NextResponse.json(
        {
          error: `Waktu mulai dan selesai ujian (${startWib} s.d. ${endWib}) wajib berada dalam rentang tanggal Jadwal Ujian Induk (${schedule.start_date} s.d. ${schedule.end_date}).`,
        },
        { status: 400 }
      );
    }

    const { data: duplicate } = await cbtDb
      .from('cbt_exams')
      .select('id')
      .eq('schedule_id', v.schedule_id)
      .eq('subject_id', v.subject_id)
      .eq('grade_level', v.grade_level)
      .neq('id', examId)
      .maybeSingle();

    if (duplicate) {
      return NextResponse.json(
        {
          error: `Mata pelajaran dan tingkat kelas ${v.grade_level} sudah terdaftar pada jadwal ujian induk ini.`,
        },
        { status: 409 }
      );
    }

    const normalizedQuotas = normalizeCbtTypeQuotas(v.type_quotas);
    let effectiveDuration = v.duration_minutes;
    if (v.timing_mode === 'PER_TYPE') {
      const durErr = validatePerTypeDurations(v.type_quotas ?? normalizedQuotas);
      if (durErr) {
        return NextResponse.json({ error: durErr }, { status: 400 });
      }
      effectiveDuration = calculatePerTypeTotalDurationMinutes(normalizedQuotas);
    }

    if (v.status === 'ACTIVE') {
      const { data: qRows } = await cbtDb
        .from('cbt_questions')
        .select('question_type')
        .eq('exam_id', examId);
      const qList = (qRows || []) as Array<{ question_type: CbtQuestionType }>;

      if (existingExam.status === 'ACTIVE') {
        const prevQuotas = normalizeCbtTypeQuotas(existingExam.type_quotas);
        const countsByType: Partial<Record<CbtQuestionType, number>> = {};
        for (const q of qList) {
          countsByType[q.question_type] = (countsByType[q.question_type] || 0) + 1;
        }
        for (const t of CBT_QUESTION_TYPE_ORDER) {
          const prevRule = prevQuotas[t];
          const nextRule = normalizedQuotas[t];
          const existingCount = countsByType[t] || 0;
          if (!nextRule.enabled && existingCount > 0) {
            return NextResponse.json(
              {
                error: `Tidak dapat menonaktifkan tipe ${CBT_QUESTION_TYPE_LABELS[t]} pada ujian ACTIVE karena sudah memiliki ${existingCount} butir soal.`,
              },
              { status: 400 }
            );
          }
          if (nextRule.enabled && prevRule.enabled && nextRule.max > prevRule.max) {
            return NextResponse.json(
              {
                error: `Tidak dapat meningkatkan kuota maksimal tipe ${CBT_QUESTION_TYPE_LABELS[t]} saat ujian berstatus ACTIVE.`,
              },
              { status: 400 }
            );
          }
        }
      }

      const check = evaluateExamQuotaCompleteness({
        questions: qList,
        typeQuotas: normalizedQuotas,
      });
      if (!check.isComplete) {
        const shortageText = check.shortages
          .map((s) => `${s.label} (${s.actual}/${s.target})`)
          .join(', ');
        return NextResponse.json(
          {
            error: `Status ACTIVE ditolak karena kuota tipe soal aktif belum terpenuhi semua: ${shortageText}.`,
            shortages: check.shortages,
          },
          { status: 400 }
        );
      }
    }

    const mainDb = createSupabaseAdminClient();
    let finalClassroomIds = v.classroom_ids;
    if (finalClassroomIds.length === 0) {
      const { data: gradeRooms } = await mainDb
        .from('classrooms')
        .select('id')
        .eq('academic_year_id', schedule.academic_year_id)
        .eq('grade_level', v.grade_level);
      finalClassroomIds = (gradeRooms || []).map((r) => r.id as string);
    }
    if (finalClassroomIds.length === 0) {
      return NextResponse.json(
        { error: `Tidak ada rombel aktif ditemukan untuk tingkat kelas ${v.grade_level}.` },
        { status: 400 }
      );
    }

    const rawPin = v.exam_pin?.trim() || '';
    const existingPin =
      typeof existingExam.exam_pin === 'string' ? existingExam.exam_pin.trim() : '';
    const pin = v.require_pin
      ? /^\d{6}$/.test(rawPin)
        ? rawPin
        : /^\d{6}$/.test(existingPin)
          ? existingPin
          : generateExamPin(6)
      : null;
    const pinChanged = pin !== (existingExam.exam_pin ?? null);
    const effectiveKkm = await resolveSingleExamKkm(mainDb, {
      academicYearId: (schedule.academic_year_id as string | null) ?? null,
      subjectId: v.subject_id,
      classroomIds: finalClassroomIds,
    });

    const updateExamPayload: Record<string, unknown> = {
      schedule_id: schedule.id,
      grade_level: v.grade_level,
      title: v.title,
      category: schedule.category,
      academic_year_id: schedule.academic_year_id,
      exam_period_id: schedule.exam_period_id || null,
      subject_id: v.subject_id,
      classroom_ids: finalClassroomIds,
      theme_color: v.theme_color,
      start_at: v.start_at,
      end_at: v.end_at,
      timing_mode: v.timing_mode,
      duration_minutes: effectiveDuration,
      passing_grade: effectiveKkm,
      require_pin: v.require_pin,
      exam_pin: pin,
      ...(pinChanged ? { pin_updated_at: pin ? new Date().toISOString() : null } : {}),
      shuffle_config: v.shuffle_config,
      type_quotas: normalizedQuotas,
      anti_cheat_config: v.anti_cheat_config,
      show_result_to_student: v.show_result_to_student,
      ...(v.show_review_after_closed !== undefined
        ? { show_review_after_closed: v.show_review_after_closed }
        : {}),
      ...(hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE) &&
      v.exam_app_policy !== undefined
        ? { exam_app_policy: v.exam_app_policy }
        : {}),
      status: v.status,
    };

    let { data, error } = await cbtDb
      .from('cbt_exams')
      .update(updateExamPayload)
      .eq('id', examId)
      .select('*')
      .single();

    if (error && isMissingExamAppColumnError(error)) {
      if (v.exam_app_policy === 'INHERIT' || v.exam_app_policy === undefined) {
        delete updateExamPayload.exam_app_policy;
        const retry = await cbtDb
          .from('cbt_exams')
          .update(updateExamPayload)
          .eq('id', examId)
          .select('*')
          .single();
        data = retry.data;
        error = retry.error;
      } else {
        return jsonNoStore(
          {
            error:
              'Kolom exam_app_policy belum tersedia di database CBT. Jalankan migrasi supabase-cbt/migrations/0006_cbt_exam_app_guard.sql terlebih dahulu.',
          },
          400
        );
      }
    }

    if (error) {
      return apiErrorResponse(error, 'Gagal memperbarui jadwal ujian CBT.', 500, 'PUT /api/cbt/exams');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'UPDATE_EXAM',
      targetType: 'cbt_exams',
      targetId: examId,
      summary: `Memperbarui jadwal ujian "${v.title}" (Tingkat ${v.grade_level}, mode ${v.timing_mode})`,
    });

        return jsonNoStore({ ok: true, exam: data });
      } catch (err) {
        return apiErrorResponse(err, 'Gagal memperbarui jadwal ujian CBT.', 500, 'PUT /api/cbt/exams');
      }
    })()
  );
}

export async function DELETE(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_ADMIN_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        error: canManageConfig
          ? diag.message
          : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      },
      503
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const idsParam = searchParams.get('ids') || searchParams.get('id') || '';
    const rawIds = idsParam.split(',').map((s) => s.trim()).filter(Boolean);
    if (rawIds.length === 0) {
      return jsonNoStore({ error: 'ID jadwal ujian wajib disertakan.' }, 400);
    }
    if (rawIds.some((id) => !isValidUuid(id))) {
      return jsonNoStore({ error: 'Format ID jadwal ujian tidak valid.' }, 400);
    }

    const ids = Array.from(new Set(rawIds));
    if (ids.length > 50) {
      return jsonNoStore({ error: 'Maksimal 50 jadwal ujian dapat dihapus sekaligus.' }, 400);
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { count: attemptCount, error: attemptErr } = await cbtDb
      .from('cbt_attempts')
      .select('id', { count: 'exact', head: true })
      .in('exam_id', ids);

    if (attemptErr) {
      return withNoStore(
        apiErrorResponse(attemptErr, 'Gagal memeriksa riwayat pengerjaan ujian.', 500, 'DELETE /api/cbt/exams')
      );
    }
    if ((attemptCount ?? 0) > 0) {
      return jsonNoStore(
        {
          error:
            'Jadwal ujian tidak dapat dihapus karena sudah ada peserta yang mengerjakan ujian ini. Tutup atau arsipkan ujian sebagai gantinya.',
        },
        400
      );
    }

    const { data: deletedRows, error } = await cbtDb
      .from('cbt_exams')
      .delete()
      .in('id', ids)
      .select('id');
    if (error) {
      return withNoStore(
        apiErrorResponse(error, 'Gagal menghapus jadwal ujian.', 500, 'DELETE /api/cbt/exams')
      );
    }

    const deletedCount = deletedRows?.length ?? 0;
    if (deletedCount === 0) {
      return jsonNoStore({ error: 'Jadwal ujian tidak ditemukan.' }, 404);
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'DELETE_EXAM',
      targetType: 'cbt_exams',
      summary: `Menghapus ${deletedCount} jadwal ujian CBT`,
      metadata: { ids },
    });

    return jsonNoStore({ ok: true, deletedCount });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal menghapus jadwal ujian.', 500, 'DELETE /api/cbt/exams')
    );
  }
}
