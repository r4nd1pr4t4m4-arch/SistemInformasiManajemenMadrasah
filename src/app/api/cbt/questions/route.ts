import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  isSameScopeParallelExamCopy,
  validateMasterBankImportQuota,
  validateQuestionAgainstQuotas,
} from '@/lib/domain/cbt';
import type { CbtQuestionType } from '@/lib/cbt/types';
import { isValidCbtMediaInput } from '@/lib/cbt/media-url';
import { DRIVE_ONLY_URL_ERROR } from '@/lib/storage/r2-url-helper';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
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

const optionalMediaUrlSchema = z
  .string()
  .nullable()
  .optional()
  .refine((val) => !val || !val.trim() || isValidCbtMediaInput(val), {
    message: DRIVE_ONLY_URL_ERROR,
  });

const SingleQuestionSchema = z.object({
  id: z.string().uuid().optional(),
  exam_id: z.string().uuid(),
  question_type: z.enum(['PG', 'PG_KOMPLEKS', 'BENAR_SALAH', 'MENJODOHKAN', 'ISIAN_SINGKAT', 'ESAI']),
  order_no: z.number().int().min(1).optional(),
  content_html: z.string().min(1).max(100_000),
  media_url: optionalMediaUrlSchema,
  audio_url: optionalMediaUrlSchema,
  options_json: z.unknown().default([]),
  answer_key_json: z.record(z.string(), z.unknown()).default({}),
  essay_rubric: z.string().max(50_000).nullable().optional(),
  essay_min_chars: z.number().int().min(0).default(0),
  weight: z.number().min(0.1).max(100).default(2),
  is_required: z.boolean().default(true),
  kd_tp: z.string().trim().max(240).nullable().optional(),
  cognitive_level: z.enum(['L1', 'L2', 'L3']).nullable().optional(),
  max_audio_plays: z.number().int().min(0).max(20).optional(),
});

const BulkInsertSchema = z.object({
  action: z.literal('BULK_INSERT'),
  exam_id: z.string().uuid(),
  questions: z.array(SingleQuestionSchema.omit({ exam_id: true, id: true })).min(1).max(200),
});

const CopyQuestionsSchema = z.object({
  action: z.literal('COPY_FROM_EXAM'),
  source_exam_id: z.string().uuid(),
  target_exam_id: z.string().uuid(),
});

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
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
      questions: [],
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const examId = (searchParams.get('exam_id') || '').trim();
    if (!examId) {
      return jsonNoStore({ error: 'Parameter exam_id wajib disertakan.' }, { status: 400 });
    }
    if (!UUID_RE.test(examId)) {
      return jsonNoStore({ error: 'Format parameter exam_id tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!access.allowed) {
      return jsonNoStore(
        { error: access.reason },
        { status: access.exam === null ? 404 : 403 }
      );
    }
    const { data, error } = await cbtDb
      .from('cbt_questions')
      .select('*')
      .eq('exam_id', examId)
      .order('order_no', { ascending: true })
      .order('created_at', { ascending: true });

    if (error) {
      return apiErrorResponse(error, 'Gagal memuat daftar soal.', 500, 'GET /api/cbt/questions');
    }

    return jsonNoStore({ ok: true, configured: true, questions: data || [] });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat daftar soal.', 500, 'GET /api/cbt/questions');
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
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

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonNoStore({ error: 'Payload JSON tidak valid.' }, { status: 400 });
    }
    const cbtDb = createCbtSupabaseAdminClient();

    // 1. Copy from another exam
    const copyParsed = CopyQuestionsSchema.safeParse(body);
    if (copyParsed.success) {
      const { source_exam_id, target_exam_id } = copyParsed.data;
      if (source_exam_id === target_exam_id) {
        return jsonNoStore(
          { error: 'Ujian sumber dan ujian tujuan tidak boleh sama.' },
          { status: 400 }
        );
      }
      const [targetAccess, sourceAccess] = await Promise.all([
        assertCanAccessCbtExam(cbtDb, session, target_exam_id, 'MANAGE'),
        assertCanAccessCbtExam(cbtDb, session, source_exam_id, 'MANAGE'),
      ]);
      if (!targetAccess.allowed) {
        return jsonNoStore(
          { error: targetAccess.reason },
          { status: targetAccess.exam === null ? 404 : 403 }
        );
      }
      if (!sourceAccess.allowed) {
        return jsonNoStore(
          { error: sourceAccess.reason || 'Anda tidak memiliki akses untuk menyalin soal dari ujian sumber tersebut.' },
          { status: sourceAccess.exam === null ? 404 : 403 }
        );
      }
      const [
        { data: srcQuestions, error: srcErr },
        { data: sourceExam },
        { data: targetExam },
        { data: existingRows },
      ] = await Promise.all([
        cbtDb.from('cbt_questions').select('*').eq('exam_id', source_exam_id).order('order_no'),
        cbtDb
          .from('cbt_exams')
          .select('academic_year_id, subject_id, classroom_ids')
          .eq('id', source_exam_id)
          .maybeSingle(),
        cbtDb
          .from('cbt_exams')
          .select('academic_year_id, subject_id, classroom_ids, type_quotas')
          .eq('id', target_exam_id)
          .maybeSingle(),
        cbtDb
          .from('cbt_questions')
          .select('question_type, is_imported_bank')
          .eq('exam_id', target_exam_id),
      ]);
      if (srcErr) return apiErrorResponse(srcErr, 'Gagal membaca soal sumber.', 500, 'POST /api/cbt/questions');
      if (!srcQuestions || srcQuestions.length === 0) {
        return jsonNoStore({ error: 'Ujian sumber tidak memiliki soal.' }, { status: 400 });
      }

      // Cek apakah salin paralel (tahun pelajaran, semester, mapel, & tingkat kelas SAMA -> boleh 100%)
      let sameScopeParallel = false;
      if (sourceExam && targetExam && isSupabaseAdminConfigured()) {
        const mainDb = createSupabaseAdminClient();
        const yearIds = Array.from(
          new Set([sourceExam.academic_year_id, targetExam.academic_year_id].filter(Boolean))
        ) as string[];
        const srcClsIds = Array.isArray(sourceExam.classroom_ids)
          ? (sourceExam.classroom_ids as string[])
          : [];
        const tgtClsIds = Array.isArray(targetExam.classroom_ids)
          ? (targetExam.classroom_ids as string[])
          : [];
        const allClsIds = Array.from(new Set([...srcClsIds, ...tgtClsIds]));

        const [{ data: years }, { data: classrooms }] = await Promise.all([
          yearIds.length > 0
            ? mainDb.from('academic_years').select('id, semester').in('id', yearIds)
            : Promise.resolve({ data: [] }),
          allClsIds.length > 0
            ? mainDb.from('classrooms').select('id, grade_level').in('id', allClsIds)
            : Promise.resolve({ data: [] }),
        ]);

        const yearSemMap = new Map(
          (years || []).map((y) => [y.id as string, String(y.semester || '')])
        );
        const clsGradeMap = new Map(
          (classrooms || []).map((c) => [c.id as string, String(c.grade_level || '')])
        );

        sameScopeParallel = isSameScopeParallelExamCopy({
          sourceAcademicYearId: (sourceExam.academic_year_id as string | null) ?? null,
          targetAcademicYearId: (targetExam.academic_year_id as string | null) ?? null,
          sourceSemester: sourceExam.academic_year_id
            ? yearSemMap.get(sourceExam.academic_year_id as string) || null
            : null,
          targetSemester: targetExam.academic_year_id
            ? yearSemMap.get(targetExam.academic_year_id as string) || null
            : null,
          sourceSubjectId: (sourceExam.subject_id as string | null) ?? null,
          targetSubjectId: (targetExam.subject_id as string | null) ?? null,
          sourceGradeLevels: srcClsIds.map((id) => clsGradeMap.get(id) || '').filter(Boolean),
          targetGradeLevels: tgtClsIds.map((id) => clsGradeMap.get(id) || '').filter(Boolean),
        });
      }

      const existingCountByType: Record<string, number> = {};
      const existingImportedByType: Record<string, number> = {};
      for (const r of existingRows || []) {
        const qt = String(r.question_type || 'PG');
        existingCountByType[qt] = (existingCountByType[qt] || 0) + 1;
        if (r.is_imported_bank) {
          existingImportedByType[qt] = (existingImportedByType[qt] || 0) + 1;
        }
      }

      for (let i = 0; i < srcQuestions.length; i += 1) {
        const sq = srcQuestions[i];
        const qt = sq.question_type as CbtQuestionType;
        // Jika lintas semester/tahun pelajaran, seluruh soal salinan dianggap impor bank (batas 50%);
        // Jika paralel (semester, tahun pelajaran, tingkat, & mapel sama), warisi status is_imported_bank dari soal sumber.
        const countsAsImported = sameScopeParallel ? Boolean(sq.is_imported_bank) : true;
        if (countsAsImported) {
          const impErr = validateMasterBankImportQuota({
            questionType: qt,
            typeQuotas: targetExam?.type_quotas,
            existingImportedForType: existingImportedByType[qt] || 0,
            addingImportedCount: 1,
          });
          if (impErr) {
            return jsonNoStore(
              {
                error: sameScopeParallel
                  ? `Salin soal dibatalkan (Soal #${i + 1}): ${impErr}`
                  : `Salin lintas semester/tahun dibatasi maksimal 50% per tipe (Soal #${i + 1}): ${impErr}`,
              },
              { status: 400 }
            );
          }
          existingImportedByType[qt] = (existingImportedByType[qt] || 0) + 1;
        }

        const errMsg = validateQuestionAgainstQuotas({
          questionType: qt,
          optionsJson: sq.options_json,
          typeQuotas: targetExam?.type_quotas,
          existingCountForType: existingCountByType[qt] || 0,
          addingCount: 1,
        });
        if (errMsg) {
          return jsonNoStore(
            { error: `Salin soal dibatalkan (Soal #${i + 1}): ${errMsg}` },
            { status: 400 }
          );
        }
        existingCountByType[qt] = (existingCountByType[qt] || 0) + 1;
      }

      const baseOrder = existingRows?.length ?? 0;
      const clones = srcQuestions.map((q, idx) => ({
        exam_id: target_exam_id,
        subject_id: q.subject_id,
        question_type: q.question_type,
        order_no: baseOrder + idx + 1,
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
        is_imported_bank: sameScopeParallel ? Boolean(q.is_imported_bank) : true,
        kd_tp: q.kd_tp ?? null,
        cognitive_level: q.cognitive_level ?? null,
        max_audio_plays: Number(q.max_audio_plays ?? 0),
        created_by: session.userId,
      }));

      const { error: insErr } = await cbtDb.from('cbt_questions').insert(clones);
      if (insErr) return apiErrorResponse(insErr, 'Gagal menyalin soal.', 500, 'POST /api/cbt/questions');

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'SAVE_QUESTIONS',
        targetType: 'cbt_exams',
        targetId: target_exam_id,
        summary: `Menyalin ${clones.length} soal dari ujian lain`,
      });

      return jsonNoStore({ ok: true, insertedCount: clones.length });
    }

    // 2. Bulk insert (Batch Parser / Excel Import)
    const bulkParsed = BulkInsertSchema.safeParse(body);
    if (bulkParsed.success) {
      const { exam_id, questions } = bulkParsed.data;
      const bulkAccess = await assertCanAccessCbtExam(cbtDb, session, exam_id, 'MANAGE');
      if (!bulkAccess.allowed) {
        return jsonNoStore(
          { error: bulkAccess.reason },
          { status: bulkAccess.exam === null ? 404 : 403 }
        );
      }
      const [{ data: examRow }, { data: existingRows }] = await Promise.all([
        cbtDb.from('cbt_exams').select('subject_id, type_quotas').eq('id', exam_id).maybeSingle(),
        cbtDb.from('cbt_questions').select('question_type').eq('exam_id', exam_id),
      ]);

      const existingCountByType: Record<string, number> = {};
      for (const r of existingRows || []) {
        const qt = String(r.question_type || 'PG');
        existingCountByType[qt] = (existingCountByType[qt] || 0) + 1;
      }
      for (let i = 0; i < questions.length; i += 1) {
        const item = questions[i];
        const qt = item.question_type as CbtQuestionType;
        const errMsg = validateQuestionAgainstQuotas({
          questionType: qt,
          optionsJson: item.options_json,
          typeQuotas: examRow?.type_quotas,
          existingCountForType: existingCountByType[qt] || 0,
          addingCount: 1,
        });
        if (errMsg) {
          return jsonNoStore(
            { error: `Validasi ketat gagal pada soal ke-${i + 1}: ${errMsg}` },
            { status: 400 }
          );
        }
        existingCountByType[qt] = (existingCountByType[qt] || 0) + 1;
      }

      const baseOrder = existingRows?.length ?? 0;
      const rows = questions.map((q, idx) => ({
        exam_id,
        subject_id: examRow?.subject_id ?? null,
        question_type: q.question_type,
        order_no: q.order_no ?? baseOrder + idx + 1,
        content_html: q.content_html,
        media_url: q.media_url || null,
        audio_url: q.audio_url || null,
        options_json: q.options_json ?? [],
        answer_key_json: q.answer_key_json ?? {},
        essay_rubric: q.essay_rubric || null,
        essay_min_chars: q.essay_min_chars ?? 0,
        weight: q.weight ?? 2,
        is_required: q.is_required ?? true,
        kd_tp: q.kd_tp || null,
        cognitive_level: q.cognitive_level || null,
        max_audio_plays: q.max_audio_plays ?? 0,
        created_by: session.userId,
      }));

      const { error } = await cbtDb.from('cbt_questions').insert(rows);
      if (error) return apiErrorResponse(error, 'Gagal menyimpan soal batch.', 500, 'POST /api/cbt/questions');

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'SAVE_QUESTIONS',
        targetType: 'cbt_exams',
        targetId: exam_id,
        summary: `Menambahkan ${rows.length} soal secara batch/impor`,
      });

      return jsonNoStore({ ok: true, insertedCount: rows.length }, { status: 201 });
    }

    // 3. Single question insert
    const singleParsed = SingleQuestionSchema.safeParse(body);
    if (!singleParsed.success) {
      return jsonNoStore(
        { error: 'Format soal tidak valid.', details: singleParsed.error.flatten() },
        { status: 400 }
      );
    }

    const q = singleParsed.data;
    const singleAccess = await assertCanAccessCbtExam(cbtDb, session, q.exam_id, 'MANAGE');
    if (!singleAccess.allowed) {
      return jsonNoStore(
        { error: singleAccess.reason },
        { status: singleAccess.exam === null ? 404 : 403 }
      );
    }
    const [{ data: examRow }, { data: existingRows }] = await Promise.all([
      cbtDb.from('cbt_exams').select('subject_id, type_quotas').eq('id', q.exam_id).maybeSingle(),
      cbtDb.from('cbt_questions').select('question_type').eq('exam_id', q.exam_id),
    ]);
    const existingForType = (existingRows || []).filter((r) => r.question_type === q.question_type).length;
    const quotaErr = validateQuestionAgainstQuotas({
      questionType: q.question_type as CbtQuestionType,
      optionsJson: q.options_json,
      typeQuotas: examRow?.type_quotas,
      existingCountForType: existingForType,
      addingCount: 1,
    });
    if (quotaErr) {
      return jsonNoStore({ error: quotaErr }, { status: 400 });
    }
    const existingCount = existingRows?.length ?? 0;

    const { data, error } = await cbtDb
      .from('cbt_questions')
      .insert({
        exam_id: q.exam_id,
        subject_id: examRow?.subject_id ?? null,
        question_type: q.question_type,
        order_no: q.order_no ?? existingCount + 1,
        content_html: q.content_html,
        media_url: q.media_url || null,
        audio_url: q.audio_url || null,
        options_json: q.options_json ?? [],
        answer_key_json: q.answer_key_json ?? {},
        essay_rubric: q.essay_rubric || null,
        essay_min_chars: q.essay_min_chars ?? 0,
        weight: q.weight,
        is_required: q.is_required,
        ...(q.kd_tp !== undefined ? { kd_tp: q.kd_tp || null } : {}),
        ...(q.cognitive_level !== undefined ? { cognitive_level: q.cognitive_level || null } : {}),
        ...(q.max_audio_plays !== undefined ? { max_audio_plays: q.max_audio_plays } : {}),
        created_by: session.userId,
      })
      .select('*')
      .single();

    if (error) return apiErrorResponse(error, 'Gagal menyimpan soal.', 500, 'POST /api/cbt/questions');

    return jsonNoStore({ ok: true, question: data }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menyimpan soal CBT.', 500, 'POST /api/cbt/questions');
  }
}

export async function PUT(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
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

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonNoStore({ error: 'Payload JSON tidak valid.' }, { status: 400 });
    }
    const parsed = SingleQuestionSchema.safeParse(body);
    if (!parsed.success || !parsed.data.id) {
      return jsonNoStore({ error: 'Data pembaruan soal tidak valid.' }, { status: 400 });
    }

    const q = parsed.data;
    const cbtDb = createCbtSupabaseAdminClient();
    const access = await assertCanAccessCbtExam(cbtDb, session, q.exam_id, 'MANAGE');
    if (!access.allowed) {
      return jsonNoStore(
        { error: access.reason },
        { status: access.exam === null ? 404 : 403 }
      );
    }
    const [{ data: examRow }, { data: existingRows }] = await Promise.all([
      cbtDb.from('cbt_exams').select('status, type_quotas').eq('id', q.exam_id).maybeSingle(),
      cbtDb.from('cbt_questions').select('id, question_type').eq('exam_id', q.exam_id),
    ]);
    const prevQuestion = (existingRows || []).find((r) => r.id === q.id);
    if (!prevQuestion) {
      return jsonNoStore(
        { error: 'Butir soal tidak ditemukan pada jadwal ujian ini.' },
        { status: 404 }
      );
    }
    if (
      examRow?.status === 'ACTIVE' &&
      prevQuestion.question_type !== q.question_type
    ) {
      return jsonNoStore(
        {
          error:
            'Ujian sedang berstatus ACTIVE; tipe soal tidak dapat diubah karena akan memengaruhi kelengkapan kuota. Ubah status ujian ke DRAFT terlebih dahulu.',
        },
        { status: 400 }
      );
    }
    const existingOtherSameType = (existingRows || []).filter(
      (r) => r.id !== q.id && r.question_type === q.question_type
    ).length;
    const quotaErr = validateQuestionAgainstQuotas({
      questionType: q.question_type as CbtQuestionType,
      optionsJson: q.options_json,
      typeQuotas: examRow?.type_quotas,
      existingCountForType: existingOtherSameType,
      addingCount: 1,
    });
    if (quotaErr) {
      return jsonNoStore({ error: quotaErr }, { status: 400 });
    }
    const { data, error } = await cbtDb
      .from('cbt_questions')
      .update({
        question_type: q.question_type,
        ...(q.order_no !== undefined ? { order_no: q.order_no } : {}),
        content_html: q.content_html,
        media_url: q.media_url || null,
        audio_url: q.audio_url || null,
        options_json: q.options_json ?? [],
        answer_key_json: q.answer_key_json ?? {},
        essay_rubric: q.essay_rubric || null,
        essay_min_chars: q.essay_min_chars ?? 0,
        weight: q.weight,
        is_required: q.is_required,
        ...(q.kd_tp !== undefined ? { kd_tp: q.kd_tp || null } : {}),
        ...(q.cognitive_level !== undefined ? { cognitive_level: q.cognitive_level || null } : {}),
        ...(q.max_audio_plays !== undefined ? { max_audio_plays: q.max_audio_plays } : {}),
      })
      .eq('id', q.id)
      .eq('exam_id', q.exam_id)
      .select('*')
      .single();

    if (error) return apiErrorResponse(error, 'Gagal memperbarui soal.', 500, 'PUT /api/cbt/questions');

    return jsonNoStore({ ok: true, question: data });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memperbarui soal.', 500, 'PUT /api/cbt/questions');
  }
}

export async function DELETE(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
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

  try {
    const { searchParams } = new URL(request.url);
    const idsParam = searchParams.get('ids') || searchParams.get('id') || '';
    const ids = Array.from(new Set(idsParam.split(',').map((s) => s.trim()).filter(Boolean)));
    if (ids.length === 0) {
      return jsonNoStore({ error: 'ID soal wajib disertakan.' }, { status: 400 });
    }
    if (ids.length > 200) {
      return jsonNoStore({ error: 'Maksimal 200 butir soal per penghapusan batch.' }, { status: 400 });
    }
    if (ids.some((id) => !UUID_RE.test(id))) {
      return jsonNoStore({ error: 'Terdapat ID soal dengan format tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data: qRows } = await cbtDb.from('cbt_questions').select('id, exam_id').in('id', ids);
    if (!qRows || qRows.length === 0) {
      return jsonNoStore({ error: 'Soal yang dipilih tidak ditemukan.' }, { status: 404 });
    }

    const uniqueExamIds = Array.from(new Set(qRows.map((r) => String(r.exam_id || '')).filter(Boolean)));
    for (const eid of uniqueExamIds) {
      const access = await assertCanAccessCbtExam(cbtDb, session, eid, 'MANAGE');
      if (!access.allowed) {
        return jsonNoStore(
          { error: access.reason },
          { status: access.exam === null ? 404 : 403 }
        );
      }
    }
    if (uniqueExamIds.length > 0) {
      const { data: examStatuses } = await cbtDb
        .from('cbt_exams')
        .select('id, title, status')
        .in('id', uniqueExamIds);
      const activeExam = (examStatuses || []).find((e) => e.status === 'ACTIVE');
      if (activeExam) {
        return jsonNoStore(
          {
            error: `Soal pada ujian "${activeExam.title}" yang berstatus ACTIVE tidak dapat dihapus. Ubah status ujian ke DRAFT terlebih dahulu.`,
          },
          { status: 400 }
        );
      }
    }

    const existingIds = qRows.map((r) => String(r.id));
    const { data: deletedRows, error } = await cbtDb
      .from('cbt_questions')
      .delete()
      .in('id', existingIds)
      .select('id');
    if (error) return apiErrorResponse(error, 'Gagal menghapus soal.', 500, 'DELETE /api/cbt/questions');

    const deletedCount = deletedRows?.length ?? 0;

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'DELETE_QUESTIONS',
      targetType: 'cbt_questions',
      summary: `Menghapus ${deletedCount} butir soal CBT`,
    });

    return jsonNoStore({ ok: true, deletedCount });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal menghapus soal.', 500, 'DELETE /api/cbt/questions');
  }
}
