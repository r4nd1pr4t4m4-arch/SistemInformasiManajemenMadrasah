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
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import {
  getMasterBankImportLimit,
  normalizeCbtTypeQuotas,
  validateMasterBankImportQuota,
  validateQuestionAgainstQuotas,
} from '@/lib/domain/cbt';
import { CBT_QUESTION_TYPE_ORDER, type CbtQuestionType } from '@/lib/cbt/types';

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

const PublishFromExamSchema = z.object({
  action: z.literal('PUBLISH_FROM_EXAM'),
  exam_id: z.string().uuid(),
  question_ids: z.array(z.string().uuid()).min(1).max(200),
  grade_level: z.string().trim().min(1).max(20).optional(),
  semester: z.enum(['GANJIL', 'GENAP', 'UMUM']).default('UMUM'),
});

const ImportToExamSchema = z.object({
  action: z.literal('IMPORT_TO_EXAM'),
  target_exam_id: z.string().uuid(),
  master_question_ids: z.array(z.string().uuid()).min(1).max(200),
});

const PostSchema = z.discriminatedUnion('action', [PublishFromExamSchema, ImportToExamSchema]);

function isMissingMasterTableError(err: unknown): boolean {
  const msg = String((err as { message?: string } | null)?.message || err || '').toLowerCase();
  return msg.includes('cbt_master_questions') && (msg.includes('does not exist') || msg.includes('schema cache'));
}

/**
 * GET /api/cbt/master-bank
 * Mengambil daftar Bank Soal Induk terfilter otomatis sesuai:
 * - Admin/Operator/Waka: seluruh mapel & tingkat kelas
 * - Guru non-admin: hanya mapel & tingkat kelas yang sedang diampu pada DB-1 `teacher_assignments`
 *   (sehingga pergantian guru antar semester otomatis mewariskan akses baca & impor).
 */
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
      items: [],
    });
  }

  try {
    const { searchParams } = new URL(request.url);
    const examId = (searchParams.get('exam_id') || '').trim();
    const filterType = searchParams.get('question_type') || '';
    const filterGrade = searchParams.get('grade_level') || '';
    const search = (searchParams.get('q') || '').trim().toLowerCase();

    if (examId && !UUID_RE.test(examId)) {
      return jsonNoStore({ error: 'Format parameter exam_id tidak valid.' }, { status: 400 });
    }

    const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = isSupabaseAdminConfigured() ? createSupabaseAdminClient() : null;

    type QuotaSummaryMap = Record<
      CbtQuestionType,
      { importedCount: number; maxImport: number | null; totalCount: number; maxTotal: number }
    >;
    let targetSubjectId = (searchParams.get('subject_id') || '').trim();
    if (!examId && targetSubjectId && !UUID_RE.test(targetSubjectId)) {
      return jsonNoStore({ error: 'Format parameter subject_id tidak valid.' }, { status: 400 });
    }
    let targetGradeLevels: string[] = [];
    let quotaSummary: QuotaSummaryMap | null = null;

    if (examId) {
      const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
      if (!access.allowed) {
        return jsonNoStore(
          { error: access.reason },
          { status: access.exam === null ? 404 : 403 }
        );
      }
      const [{ data: examRow }, { data: examQuestions }] = await Promise.all([
        cbtDb
          .from('cbt_exams')
          .select('subject_id, classroom_ids, type_quotas')
          .eq('id', examId)
          .maybeSingle(),
        cbtDb
          .from('cbt_questions')
          .select('question_type, is_imported_bank')
          .eq('exam_id', examId),
      ]);

      if (examRow) {
        // Kunci ketat mata pelajaran mengikuti jadwal ujian tujuan (anti lintas mapel)
        targetSubjectId = examRow.subject_id ? String(examRow.subject_id) : '';
        const clsIds = Array.isArray(examRow.classroom_ids) ? (examRow.classroom_ids as string[]) : [];
        if (mainDb && clsIds.length > 0) {
          const { data: clsRows } = await mainDb
            .from('classrooms')
            .select('grade_level')
            .in('id', clsIds);
          targetGradeLevels = Array.from(
            new Set(
              (clsRows || [])
                .map((c) => String(c.grade_level || '').trim())
                .filter(Boolean)
            )
          );
        }

        const normalizedQuotas = normalizeCbtTypeQuotas(examRow.type_quotas);
        const summaryObj = {} as QuotaSummaryMap;
        for (const qt of CBT_QUESTION_TYPE_ORDER) {
          const sameType = (examQuestions || []).filter((q) => q.question_type === qt);
          const importedCount = sameType.filter((q) => Boolean(q.is_imported_bank)).length;
          const maxImport = getMasterBankImportLimit(qt, examRow.type_quotas);
          const rule = normalizedQuotas[qt];
          summaryObj[qt] = {
            importedCount,
            maxImport,
            totalCount: sameType.length,
            maxTotal: rule?.enabled ? rule.max : 0,
          };
        }
        quotaSummary = summaryObj;

        // Jika jadwal ujian tujuan belum memiliki mata pelajaran atau tingkat kelas, jangan tampilkan soal lintas mapel/kelas
        if (!targetSubjectId || targetGradeLevels.length === 0) {
          return jsonNoStore({
            ok: true,
            items: [],
            targetGradeLevels,
            quotaSummary,
            message:
              'Jadwal ujian ini belum memiliki mata pelajaran atau rombel/tingkat kelas yang valid untuk mencocokkan Bank Soal Induk.',
          });
        }
      }
    }

    // Untuk guru non-admin, batasi hanya mapel yang diampu aktif di DB-1
    const taughtSubjectIds = session.teacherAssignments?.taughtSubjectIds || [];
    if (!isAdmin && targetSubjectId && !taughtSubjectIds.includes(targetSubjectId)) {
      return jsonNoStore(
        { error: 'Anda hanya dapat mengakses Bank Soal Induk untuk mata pelajaran yang Anda ampu.' },
        { status: 403 }
      );
    }

    let query = cbtDb
      .from('cbt_master_questions')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(200);

    if (targetSubjectId) {
      query = query.eq('subject_id', targetSubjectId);
    } else if (!isAdmin) {
      if (taughtSubjectIds.length === 0) {
        return jsonNoStore({
          ok: true,
          items: [],
          targetGradeLevels,
          quotaSummary,
        });
      }
      query = query.in('subject_id', taughtSubjectIds);
    }

    if (filterType && CBT_QUESTION_TYPE_ORDER.includes(filterType as CbtQuestionType)) {
      query = query.eq('question_type', filterType);
    }
    if (examId) {
      // Ketika dibuka untuk jadwal ujian tertentu, WAJIB hanya tingkat kelas yang sama
      query = query.in('grade_level', targetGradeLevels);
    } else if (filterGrade) {
      query = query.eq('grade_level', filterGrade);
    }

    const { data, error } = await query;
    if (error) {
      if (isMissingMasterTableError(error)) {
        return jsonNoStore({
          ok: false,
          migrationRequired: true,
          message:
            'Tabel Bank Soal Induk belum tersedia di DB-3. Jalankan migrasi supabase-cbt/migrations/0002_cbt_enrichment.sql terlebih dahulu.',
          items: [],
          targetGradeLevels,
          quotaSummary,
        });
      }
      return apiErrorResponse(error, 'Gagal memuat Bank Soal Induk.', 500, 'GET /api/cbt/master-bank');
    }

    const filteredItems = (data || []).filter((row) => {
      if (!search) return true;
      const hay = `${row.content_html || ''} ${row.kd_tp || ''} ${row.created_by_name || ''} ${row.grade_level || ''}`.toLowerCase();
      return hay.includes(search);
    });

    return jsonNoStore({
      ok: true,
      migrationRequired: false,
      items: filteredItems,
      targetGradeLevels,
      quotaSummary,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat Bank Soal Induk.', 500, 'GET /api/cbt/master-bank');
  }
}

/**
 * POST /api/cbt/master-bank
 * - PUBLISH_FROM_EXAM: menyetor butir soal terpilih dari ujian ke Bank Soal Induk institusional
 * - IMPORT_TO_EXAM: mengimpor (clone) butir dari Bank Soal Induk ke ujian target dengan validasi KETAT maks 50% per tipe
 */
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
    const parsed = PostSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        { error: 'Payload Bank Soal Induk tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = isSupabaseAdminConfigured() ? createSupabaseAdminClient() : null;
    const v = parsed.data;

    if (v.action === 'PUBLISH_FROM_EXAM') {
      const access = await assertCanAccessCbtExam(cbtDb, session, v.exam_id, 'MANAGE');
      if (!access.allowed) {
        return jsonNoStore(
          { error: access.reason },
          { status: access.exam === null ? 404 : 403 }
        );
      }

      const uniqueQuestionIds = Array.from(new Set(v.question_ids));
      const [{ data: examRow }, { data: qRows }] = await Promise.all([
        cbtDb
          .from('cbt_exams')
          .select('subject_id, classroom_ids')
          .eq('id', v.exam_id)
          .maybeSingle(),
        cbtDb
          .from('cbt_questions')
          .select('*')
          .eq('exam_id', v.exam_id)
          .in('id', uniqueQuestionIds),
      ]);

      if (!examRow || !qRows || qRows.length === 0) {
        return jsonNoStore({ error: 'Soal ujian yang dipilih tidak ditemukan.' }, { status: 404 });
      }

      let resolvedGrade = v.grade_level || '';
      if (!resolvedGrade && mainDb && Array.isArray(examRow.classroom_ids) && examRow.classroom_ids.length > 0) {
        const { data: cls } = await mainDb
          .from('classrooms')
          .select('grade_level')
          .in('id', examRow.classroom_ids as string[])
          .limit(1)
          .maybeSingle();
        resolvedGrade = String(cls?.grade_level || '').trim();
      }
      if (!resolvedGrade) resolvedGrade = 'UMUM';

      const inserts = qRows.map((q) => ({
        subject_id: examRow.subject_id,
        grade_level: resolvedGrade,
        semester: v.semester,
        question_type: q.question_type,
        content_html: q.content_html,
        media_url: q.media_url || null,
        audio_url: q.audio_url || null,
        options_json: q.options_json ?? [],
        answer_key_json: q.answer_key_json ?? {},
        essay_rubric: q.essay_rubric || null,
        essay_min_chars: q.essay_min_chars ?? 0,
        default_weight: Number(q.weight) || 2,
        kd_tp: q.kd_tp || null,
        cognitive_level: q.cognitive_level || null,
        created_by: session.userId,
        created_by_name: session.fullName || session.email || 'Guru',
        is_active: true,
      }));

      const { error: insErr } = await cbtDb.from('cbt_master_questions').insert(inserts);
      if (insErr) {
        if (isMissingMasterTableError(insErr)) {
          return jsonNoStore(
            { error: 'Jalankan migrasi 0002_cbt_enrichment.sql terlebih dahulu di DB-3.' },
            { status: 503 }
          );
        }
        return apiErrorResponse(insErr, 'Gagal menyetor soal ke Bank Induk.', 500, 'POST /api/cbt/master-bank');
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'SAVE_QUESTIONS',
        targetType: 'cbt_master_questions',
        targetId: v.exam_id,
        summary: `Menyetor ${inserts.length} soal ke Bank Soal Induk (Tingkat ${resolvedGrade})`,
      });

      return jsonNoStore({ ok: true, publishedCount: inserts.length }, { status: 201 });
    }

    // IMPORT_TO_EXAM (Validasi ketat batas 50% per tipe soal)
    const targetAccess = await assertCanAccessCbtExam(cbtDb, session, v.target_exam_id, 'MANAGE');
    if (!targetAccess.allowed) {
      return jsonNoStore(
        { error: targetAccess.reason },
        { status: targetAccess.exam === null ? 404 : 403 }
      );
    }

    const uniqueMasterIds = Array.from(new Set(v.master_question_ids));
    const [{ data: targetExam }, { data: existingRows }, { data: masterRows, error: mErr }] =
      await Promise.all([
        cbtDb
          .from('cbt_exams')
          .select('subject_id, classroom_ids, type_quotas')
          .eq('id', v.target_exam_id)
          .maybeSingle(),
        cbtDb
          .from('cbt_questions')
          .select('question_type, is_imported_bank')
          .eq('exam_id', v.target_exam_id),
        cbtDb
          .from('cbt_master_questions')
          .select('*')
          .in('id', uniqueMasterIds)
          .eq('is_active', true),
      ]);

    if (mErr) {
      if (isMissingMasterTableError(mErr)) {
        return jsonNoStore(
          { error: 'Jalankan migrasi 0002_cbt_enrichment.sql terlebih dahulu di DB-3.' },
          { status: 503 }
        );
      }
      return apiErrorResponse(mErr, 'Gagal membaca Bank Soal Induk.', 500, 'POST /api/cbt/master-bank');
    }
    if (!targetExam || !masterRows || masterRows.length === 0) {
      return jsonNoStore({ error: 'Butir Bank Soal Induk tidak ditemukan.' }, { status: 404 });
    }

    // Validasi KETAT: hanya boleh impor dari mata pelajaran dan tingkat kelas yang SAMA
    const targetSubjectId = targetExam.subject_id ? String(targetExam.subject_id) : '';
    const targetClsIds = Array.isArray(targetExam.classroom_ids)
      ? (targetExam.classroom_ids as string[])
      : [];
    let targetGradeLevels: string[] = [];
    if (mainDb && targetClsIds.length > 0) {
      const { data: clsRows } = await mainDb
        .from('classrooms')
        .select('grade_level')
        .in('id', targetClsIds);
      targetGradeLevels = Array.from(
        new Set(
          (clsRows || [])
            .map((c) => String(c.grade_level || '').trim())
            .filter(Boolean)
        )
      );
    }

    if (!targetSubjectId || targetGradeLevels.length === 0) {
      return jsonNoStore(
        {
          error:
            'Jadwal ujian tujuan harus memiliki mata pelajaran dan rombel/tingkat kelas yang valid sebelum mengimpor dari Bank Soal Induk.',
        },
        { status: 400 }
      );
    }

    for (const m of masterRows) {
      const masterSubjectId = m.subject_id ? String(m.subject_id) : '';
      const masterGradeLevel = String(m.grade_level || '').trim();
      if (masterSubjectId !== targetSubjectId) {
        return jsonNoStore(
          {
            error:
              'Impor ditolak: hanya soal dari Bank Soal Induk dengan mata pelajaran yang sama yang diperbolehkan.',
          },
          { status: 400 }
        );
      }
      if (!masterGradeLevel || !targetGradeLevels.includes(masterGradeLevel)) {
        return jsonNoStore(
          {
            error: `Impor ditolak: hanya soal dari Bank Soal Induk dengan tingkat kelas yang sama (${targetGradeLevels.join(', ')}) yang diperbolehkan.`,
          },
          { status: 400 }
        );
      }
    }

    const totalCountByType: Record<string, number> = {};
    const importedCountByType: Record<string, number> = {};
    for (const r of existingRows || []) {
      const qt = String(r.question_type || 'PG');
      totalCountByType[qt] = (totalCountByType[qt] || 0) + 1;
      if (r.is_imported_bank) {
        importedCountByType[qt] = (importedCountByType[qt] || 0) + 1;
      }
    }

    for (let i = 0; i < masterRows.length; i += 1) {
      const m = masterRows[i];
      const qt = m.question_type as CbtQuestionType;

      // 1. Cek batas ketat 50% impor Bank Induk per tipe
      const importErr = validateMasterBankImportQuota({
        questionType: qt,
        typeQuotas: targetExam.type_quotas,
        existingImportedForType: importedCountByType[qt] || 0,
        addingImportedCount: 1,
      });
      if (importErr) {
        return jsonNoStore({ error: importErr }, { status: 400 });
      }

      // 2. Cek batas kuota & struktur tipe soal (opsi/pernyataan/pasangan/pengecoh)
      const structErr = validateQuestionAgainstQuotas({
        questionType: qt,
        optionsJson: m.options_json,
        typeQuotas: targetExam.type_quotas,
        existingCountForType: totalCountByType[qt] || 0,
        addingCount: 1,
      });
      if (structErr) {
        return jsonNoStore(
          { error: `Impor dibatalkan (Butir #${i + 1}): ${structErr}` },
          { status: 400 }
        );
      }

      totalCountByType[qt] = (totalCountByType[qt] || 0) + 1;
      importedCountByType[qt] = (importedCountByType[qt] || 0) + 1;
    }

    const baseOrder = existingRows?.length ?? 0;
    const clones = masterRows.map((m, idx) => ({
      exam_id: v.target_exam_id,
      subject_id: targetExam.subject_id ?? m.subject_id,
      question_type: m.question_type,
      order_no: baseOrder + idx + 1,
      content_html: m.content_html,
      media_url: m.media_url || null,
      audio_url: m.audio_url || null,
      options_json: m.options_json ?? [],
      answer_key_json: m.answer_key_json ?? {},
      essay_rubric: m.essay_rubric || null,
      essay_min_chars: m.essay_min_chars ?? 0,
      weight: Number(m.default_weight) || 2,
      is_required: true,
      source_master_id: m.id,
      is_imported_bank: true,
      kd_tp: m.kd_tp || null,
      cognitive_level: m.cognitive_level || null,
      created_by: session.userId,
    }));

    const { error: cloneErr } = await cbtDb.from('cbt_questions').insert(clones);
    if (cloneErr) {
      return apiErrorResponse(cloneErr, 'Gagal mengimpor soal dari Bank Induk.', 500, 'POST /api/cbt/master-bank');
    }

    // Increment usage_count secara asinkron (best-effort)
    await Promise.all(
      masterRows.map((m) =>
        cbtDb
          .from('cbt_master_questions')
          .update({ usage_count: (Number(m.usage_count) || 0) + 1 })
          .eq('id', m.id)
      )
    );

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'SAVE_QUESTIONS',
      targetType: 'cbt_exams',
      targetId: v.target_exam_id,
      summary: `Mengimpor ${clones.length} soal dari Bank Soal Induk (maks 50%/tipe)`,
    });

    return jsonNoStore({ ok: true, importedCount: clones.length }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memproses Bank Soal Induk.', 500, 'POST /api/cbt/master-bank');
  }
}

/**
 * DELETE /api/cbt/master-bank?id=...
 * Hanya Admin/Operator/Waka atau pembuat asli soal yang masih aktif mengampu mapel tersebut.
 */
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
    const id = (searchParams.get('id') || '').trim();
    if (!id) return jsonNoStore({ error: 'ID butir Bank Induk wajib disertakan.' }, { status: 400 });
    if (!UUID_RE.test(id)) {
      return jsonNoStore({ error: 'Format ID butir Bank Induk tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data: row } = await cbtDb
      .from('cbt_master_questions')
      .select('id, subject_id, created_by, is_active')
      .eq('id', id)
      .maybeSingle();

    if (!row || row.is_active === false) {
      return jsonNoStore({ error: 'Butir Bank Induk tidak ditemukan atau sudah diarsipkan.' }, { status: 404 });
    }

    const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
    const taughtSubjects = session.teacherAssignments?.taughtSubjectIds || [];
    const canDelete =
      isAdmin ||
      (row.created_by === session.userId && taughtSubjects.includes(String(row.subject_id || '')));

    if (!canDelete) {
      return jsonNoStore(
        { error: 'Hanya Admin/Waka atau pembuat soal asli yang masih aktif mengampu mapel ini yang dapat mengarsipkan butir Bank Induk.' },
        { status: 403 }
      );
    }

    const { error } = await cbtDb
      .from('cbt_master_questions')
      .update({ is_active: false })
      .eq('id', id);
    if (error) {
      return apiErrorResponse(error, 'Gagal mengarsipkan butir Bank Induk.', 500, 'DELETE /api/cbt/master-bank');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'DELETE_QUESTIONS',
      targetType: 'cbt_master_questions',
      targetId: id,
      summary: 'Mengarsipkan 1 butir Bank Soal Induk',
    });

    return jsonNoStore({ ok: true });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal mengarsipkan butir Bank Induk.', 500, 'DELETE /api/cbt/master-bank');
  }
}
