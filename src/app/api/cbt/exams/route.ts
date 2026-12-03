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
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import {
  loadCbtKkmContext,
  resolveKkmFromContext,
  resolveSingleExamKkm,
} from '@/lib/cbt/kkm';

const ExamPayloadSchema = z.object({
  id: z.string().uuid().optional(),
  title: z.string().trim().min(3).max(160),
  category: z.enum(['KUIS_HARIAN', 'PH', 'PTS_STS', 'PAS_SAS', 'UJIAN_MADRASAH', 'TRYOUT']),
  exam_period_id: z.string().uuid().nullable().optional(),
  subject_id: z.string().uuid(),
  classroom_ids: z.array(z.string().uuid()).min(1, 'Pilih minimal 1 rombel.'),
  theme_color: z.string().trim().max(30).default('emerald'),
  start_at: z.string(),
  end_at: z.string(),
  duration_minutes: z.number().int().min(5).max(360),
  passing_grade: z.number().min(0).max(100).optional(),
  require_pin: z.boolean().default(true),
  exam_pin: z.string().trim().max(12).nullable().optional(),
  shuffle_config: z.record(z.string(), z.unknown()).optional(),
  type_quotas: z.record(z.string(), z.unknown()).optional(),
  anti_cheat_config: z.record(z.string(), z.unknown()).optional(),
  show_result_to_student: z.boolean().default(true),
  show_review_after_closed: z.boolean().optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'CLOSED', 'ARCHIVED']).default('DRAFT'),
});

const QuickPatchSchema = z.object({
  id: z.string().uuid(),
  action: z.enum(['TOGGLE_STATUS', 'REGENERATE_PIN', 'CREATE_REMEDIAL']),
  status: z.enum(['DRAFT', 'ACTIVE', 'CLOSED', 'ARCHIVED']).optional(),
  remedial_mode: z.enum(['SUSULAN', 'REMEDIAL', 'BOTH']).optional(),
});

export async function GET() {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({
      ok: false,
      configured: false,
      message: diag.message,
      exams: [],
      subjects: [],
      classrooms: [],
      examPeriods: [],
    });
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database utama belum dikonfigurasi.' }, { status: 503 });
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

    const [{ data: subjects }, { data: classrooms }, { data: examPeriods }, { data: exams, error: examErr }, { data: questions }, kkmCtx] =
      await Promise.all([
        mainDb.from('subjects').select('id, code, name').order('name'),
        classroomsQuery,
        mainDb.from('exam_periods').select('id, name, start_date, end_date').order('start_date', { ascending: false }).limit(20),
        cbtDb.from('cbt_exams').select('*').order('start_at', { ascending: false }),
        cbtDb.from('cbt_questions').select('exam_id, question_type'),
        loadCbtKkmContext(mainDb, activeYear?.id ?? null),
      ]);

    if (examErr) {
      return apiErrorResponse(examErr, 'Gagal memuat jadwal ujian CBT.', 500, 'GET /api/cbt/exams');
    }

    const subjectMap = new Map((subjects || []).map((s) => [s.id as string, s.name as string]));
    const classroomMap = new Map((classrooms || []).map((c) => [c.id as string, c.name as string]));
    const periodMap = new Map((examPeriods || []).map((p) => [p.id as string, p.name as string]));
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

    const countsByExam = new Map<string, { total: number; byType: Record<string, number> }>();
    for (const q of questions || []) {
      const eid = q.exam_id as string;
      const entry = countsByExam.get(eid) || { total: 0, byType: {} };
      entry.total += 1;
      const t = String(q.question_type || 'PG');
      entry.byType[t] = (entry.byType[t] || 0) + 1;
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
        const qInfo = countsByExam.get(e.id as string) || { total: 0, byType: {} };
        const effectiveKkm = resolveKkmFromContext(kkmCtx, {
          subjectId: e.subject_id as string,
          classroomIds: clsIds,
          fallback: Number(e.passing_grade ?? 75),
        });
        const yearMeta = e.academic_year_id ? yearMap.get(e.academic_year_id as string) : null;
        return {
          ...e,
          passing_grade: effectiveKkm,
          subject_name: subjectMap.get(e.subject_id as string) || 'Mapel',
          classroom_names: clsIds.map((id) => classroomMap.get(id) || id),
          exam_period_name: e.exam_period_id ? periodMap.get(e.exam_period_id as string) || null : null,
          academic_year_name: yearMeta?.name || (activeYear?.name as string | null) || null,
          semester: (e.semester as string | null) || yearMeta?.semester || (activeYear?.semester as string | null) || null,
          author_name: (e.created_by ? authorMap.get(e.created_by as string) : null) || null,
          question_count: qInfo.total,
          question_counts_by_type: qInfo.byType,
        };
      });

    // Untuk guru non-admin, batasi opsi mapel & rombel sesuai jadwal mengajar DB-1
    const taughtClassroomIds = new Set(session.teacherAssignments?.taughtClassroomIds || []);
    const allowedSubjects = isAdmin
      ? subjects || []
      : (subjects || []).filter((s) => taughtSubjectIds.has(s.id as string));
    const allowedClassrooms = isAdmin
      ? classrooms || []
      : taughtClassroomIds.size > 0
      ? (classrooms || []).filter((c) => taughtClassroomIds.has(c.id as string))
      : classrooms || [];

    return NextResponse.json({
      ok: true,
      configured: true,
      isAdmin,
      exams: scopedExams,
      subjects: allowedSubjects,
      classrooms: allowedClassrooms,
      examPeriods: examPeriods || [],
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat jadwal ujian CBT.', 500, 'GET /api/cbt/exams');
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) return NextResponse.json({ error: diag.message }, { status: 503 });

  try {
    const body = await request.json();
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
    const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
    const taughtSubjectIds = new Set(session.teacherAssignments?.taughtSubjectIds || []);
    if (!isAdmin && !taughtSubjectIds.has(v.subject_id)) {
      return NextResponse.json(
        { error: 'Anda hanya dapat membuat ujian/kuis untuk mata pelajaran yang Anda ampu.' },
        { status: 403 }
      );
    }

    const mainDb = createSupabaseAdminClient();
    const { data: activeYear } = await mainDb
      .from('academic_years')
      .select('id')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    const pin = v.require_pin ? (v.exam_pin?.trim() || generateExamPin(6)) : null;
    const effectiveKkm = await resolveSingleExamKkm(mainDb, {
      academicYearId: activeYear?.id ?? null,
      subjectId: v.subject_id,
      classroomIds: v.classroom_ids,
    });

    const cbtDb = createCbtSupabaseAdminClient();
    const { data, error } = await cbtDb
      .from('cbt_exams')
      .insert({
        title: v.title,
        category: v.category,
        academic_year_id: activeYear?.id ?? null,
        exam_period_id: v.exam_period_id || null,
        subject_id: v.subject_id,
        classroom_ids: v.classroom_ids,
        theme_color: v.theme_color,
        start_at: v.start_at,
        end_at: v.end_at,
        duration_minutes: v.duration_minutes,
        passing_grade: effectiveKkm,
        require_pin: v.require_pin,
        exam_pin: pin,
        pin_updated_at: pin ? new Date().toISOString() : null,
        shuffle_config: v.shuffle_config ?? { shuffleQuestions: true, shuffleOptions: true },
        type_quotas: v.type_quotas ?? undefined,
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
        status: v.status,
        created_by: session.userId,
        created_by_name: session.fullName || session.email || 'Pengguna',
      })
      .select('*')
      .single();

    if (error) {
      return apiErrorResponse(error, 'Gagal membuat jadwal ujian CBT.', 500, 'POST /api/cbt/exams');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'CREATE_EXAM',
      targetType: 'cbt_exams',
      targetId: data.id as string,
      summary: `Membuat jadwal ${v.category} "${v.title}" (${v.duration_minutes} menit)`,
    });

    return NextResponse.json({ ok: true, exam: data }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal membuat jadwal ujian CBT.', 500, 'POST /api/cbt/exams');
  }
}

export async function PUT(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) return NextResponse.json({ error: diag.message }, { status: 503 });

  try {
    const body = await request.json();
    const cbtDb = createCbtSupabaseAdminClient();

    // Quick actions (toggle status / regenerate PIN)
    const quick = QuickPatchSchema.safeParse(body);
    if (quick.success) {
      const access = await assertCanAccessCbtExam(cbtDb, session, quick.data.id, 'MANAGE');
      if (!access.allowed) {
        return NextResponse.json({ error: access.reason }, { status: 403 });
      }
      if (quick.data.action === 'REGENERATE_PIN') {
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

        const clsIds = Array.isArray(parent.classroom_ids) ? (parent.classroom_ids as string[]) : [];
        const mainDb = createSupabaseAdminClient();
        const [{ data: students }, effectiveKkm] = await Promise.all([
          clsIds.length > 0
            ? mainDb
                .from('students')
                .select('id')
                .in('classroom_id', clsIds)
                .eq('status', 'ACTIVE')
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

        const now = new Date();
        const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
        const endTomorrow = new Date(tomorrow.getTime() + 2 * 60 * 60 * 1000);
        const prefix =
          mode === 'SUSULAN' ? '[Susulan]' : mode === 'REMEDIAL' ? '[Remedial]' : '[Susulan/Remedial]';
        const newPin = parent.require_pin ? generateExamPin(6) : null;

        const { data: created, error: createErr } = await cbtDb
          .from('cbt_exams')
          .insert({
            title: `${prefix} ${parent.title}`,
            category: parent.category,
            academic_year_id: parent.academic_year_id,
            exam_period_id: parent.exam_period_id,
            subject_id: parent.subject_id,
            classroom_ids: parent.classroom_ids,
            theme_color: parent.theme_color,
            start_at: tomorrow.toISOString(),
            end_at: endTomorrow.toISOString(),
            duration_minutes: parent.duration_minutes,
            passing_grade: effectiveKkm,
            require_pin: parent.require_pin,
            exam_pin: newPin,
            pin_updated_at: newPin ? now.toISOString() : null,
            shuffle_config: parent.shuffle_config,
            type_quotas: parent.type_quotas,
            anti_cheat_config: parent.anti_cheat_config,
            show_result_to_student: parent.show_result_to_student,
            parent_exam_id: parent.id,
            target_student_ids: targetIds,
            status: 'DRAFT',
            created_by: session.userId,
            created_by_name: session.fullName || session.email || 'Pengguna',
          })
          .select('*')
          .single();

        if (createErr) {
          return apiErrorResponse(
            createErr,
            'Gagal membuat sesi susulan/remedial. Pastikan migrasi 0002_cbt_enrichment.sql sudah dijalankan.',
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
          targetCount: targetIds.length,
        });
      }
    }

    const parsed = ExamPayloadSchema.safeParse(body);
    if (!parsed.success || !parsed.data.id) {
      return NextResponse.json(
        { error: 'Data pembaruan jadwal ujian tidak valid.' },
        { status: 400 }
      );
    }

    const v = parsed.data;
    const examId = v.id!;
    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!access.allowed) {
      return NextResponse.json({ error: access.reason }, { status: 403 });
    }
    if (new Date(v.end_at).getTime() <= new Date(v.start_at).getTime()) {
      return NextResponse.json(
        { error: 'Waktu selesai ujian harus lebih besar dari waktu mulai.' },
        { status: 400 }
      );
    }
    const pin = v.require_pin ? (v.exam_pin?.trim() || generateExamPin(6)) : null;
    const mainDb = createSupabaseAdminClient();
    const effectiveKkm = await resolveSingleExamKkm(mainDb, {
      subjectId: v.subject_id,
      classroomIds: v.classroom_ids,
    });

    const { data, error } = await cbtDb
      .from('cbt_exams')
      .update({
        title: v.title,
        category: v.category,
        exam_period_id: v.exam_period_id || null,
        subject_id: v.subject_id,
        classroom_ids: v.classroom_ids,
        theme_color: v.theme_color,
        start_at: v.start_at,
        end_at: v.end_at,
        duration_minutes: v.duration_minutes,
        passing_grade: effectiveKkm,
        require_pin: v.require_pin,
        exam_pin: pin,
        shuffle_config: v.shuffle_config,
        type_quotas: v.type_quotas,
        anti_cheat_config: v.anti_cheat_config,
        show_result_to_student: v.show_result_to_student,
        ...(v.show_review_after_closed !== undefined
          ? { show_review_after_closed: v.show_review_after_closed }
          : {}),
        status: v.status,
      })
      .eq('id', v.id)
      .select('*')
      .single();

    if (error) {
      return apiErrorResponse(error, 'Gagal memperbarui jadwal ujian CBT.', 500, 'PUT /api/cbt/exams');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'UPDATE_EXAM',
      targetType: 'cbt_exams',
      targetId: v.id,
      summary: `Memperbarui jadwal ujian "${v.title}"`,
    });

    return NextResponse.json({ ok: true, exam: data });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memperbarui jadwal ujian CBT.', 500, 'PUT /api/cbt/exams');
  }
}

export async function DELETE(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) return NextResponse.json({ error: diag.message }, { status: 503 });

  try {
    const { searchParams } = new URL(request.url);
    const idsParam = searchParams.get('ids') || searchParams.get('id') || '';
    const ids = idsParam.split(',').map((s) => s.trim()).filter(Boolean);
    if (ids.length === 0) {
      return NextResponse.json({ error: 'ID jadwal ujian wajib disertakan.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    for (const examId of ids) {
      const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
      if (!access.allowed) {
        return NextResponse.json({ error: access.reason }, { status: 403 });
      }
    }
    const { error } = await cbtDb.from('cbt_exams').delete().in('id', ids);
    if (error) {
      return apiErrorResponse(error, 'Gagal menghapus jadwal ujian.', 500, 'DELETE /api/cbt/exams');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'DELETE_EXAM',
      targetType: 'cbt_exams',
      summary: `Menghapus ${ids.length} jadwal ujian CBT`,
      metadata: { ids },
    });

    return NextResponse.json({ ok: true, deletedCount: ids.length });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menghapus jadwal ujian.', 500, 'DELETE /api/cbt/exams');
  }
}
