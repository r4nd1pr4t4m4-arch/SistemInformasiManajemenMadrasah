import { NextRequest, NextResponse } from 'next/server';
import mammoth from 'mammoth';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import {
  normalizeCbtTypeQuotas,
  parseBatchQuestionsText,
  validateQuestionAgainstQuotas,
} from '@/lib/domain/cbt';
import type { CbtQuestionType } from '@/lib/cbt/types';

/**
 * POST /api/cbt/questions/import-docx
 * Mengimpor soal multi-tipe dari dokumen Microsoft Word (.docx).
 * Format soal di dalam Word mengikuti sintaks Batch Multi-Tipe ([PG], [PGK], [BS], [JODOH], [ISIAN], [ESAI] dipisah `---`).
 */
export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) return NextResponse.json({ error: diag.message }, { status: 503 });

  try {
    const formData = await request.formData();
    const examId = String(formData.get('exam_id') || '').trim();
    const file = formData.get('file');

    if (!examId) {
      return NextResponse.json({ error: 'Parameter exam_id wajib disertakan.' }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'File Word (.docx) wajib diunggah.' }, { status: 400 });
    }
    if (!file.name.toLowerCase().endsWith('.docx')) {
      return NextResponse.json({ error: 'Format file harus .docx (Microsoft Word).' }, { status: 400 });
    }
    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json({ error: 'Ukuran file .docx maksimal 10 MB.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!access.allowed) {
      return NextResponse.json({ error: access.reason }, { status: 403 });
    }

    const arrayBuf = await file.arrayBuffer();
    const extracted = await mammoth.extractRawText({ buffer: Buffer.from(arrayBuf) });
    const rawText = (extracted.value || '').trim();
    if (!rawText) {
      return NextResponse.json(
        { error: 'Dokumen Word kosong atau tidak mengandung teks soal yang dapat dibaca.' },
        { status: 400 }
      );
    }

    const parsed = parseBatchQuestionsText(rawText);
    if (parsed.valid.length === 0) {
      return NextResponse.json(
        {
          error:
            parsed.errors[0]?.message ||
            'Tidak ada blok soal valid ditemukan. Pastikan format tag ([PG], [PGK], [BS], [JODOH], [ISIAN], [ESAI]) & pemisah `---` sesuai.',
          parseErrors: parsed.errors,
        },
        { status: 400 }
      );
    }

    const [{ data: examRow }, { data: existingRows }] = await Promise.all([
      cbtDb.from('cbt_exams').select('subject_id, type_quotas').eq('id', examId).maybeSingle(),
      cbtDb.from('cbt_questions').select('question_type').eq('exam_id', examId),
    ]);

    const existingCountByType: Record<string, number> = {};
    for (const r of existingRows || []) {
      const qt = String(r.question_type || 'PG');
      existingCountByType[qt] = (existingCountByType[qt] || 0) + 1;
    }

    for (let i = 0; i < parsed.valid.length; i += 1) {
      const item = parsed.valid[i];
      const qt = item.question_type as CbtQuestionType;
      const errMsg = validateQuestionAgainstQuotas({
        questionType: qt,
        optionsJson: item.options_json,
        typeQuotas: examRow?.type_quotas,
        existingCountForType: existingCountByType[qt] || 0,
        addingCount: 1,
      });
      if (errMsg) {
        return NextResponse.json(
          { error: `Impor Word dibatalkan pada soal ke-${i + 1}: ${errMsg}` },
          { status: 400 }
        );
      }
      existingCountByType[qt] = (existingCountByType[qt] || 0) + 1;
    }

    const normalizedQuotas = normalizeCbtTypeQuotas(examRow?.type_quotas);
    const baseOrder = existingRows?.length ?? 0;
    const rows = parsed.valid.map((q, idx) => ({
      exam_id: examId,
      subject_id: examRow?.subject_id ?? null,
      question_type: q.question_type,
      order_no: baseOrder + idx + 1,
      content_html: q.content_html,
      media_url: q.media_url || null,
      audio_url: q.audio_url || null,
      options_json: q.options_json ?? [],
      answer_key_json: q.answer_key_json ?? {},
      essay_rubric: q.essay_rubric || null,
      essay_min_chars: q.essay_min_chars ?? 0,
      weight: q.weight ?? normalizedQuotas[q.question_type as CbtQuestionType]?.defaultWeight ?? 2,
      is_required: q.is_required ?? true,
      created_by: session.userId,
    }));

    const { error } = await cbtDb.from('cbt_questions').insert(rows);
    if (error) {
      return apiErrorResponse(error, 'Gagal menyimpan soal hasil impor Word.', 500, 'POST /api/cbt/questions/import-docx');
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'SAVE_QUESTIONS',
      targetType: 'cbt_exams',
      targetId: examId,
      summary: `Mengimpor ${rows.length} soal dari Word (${file.name})`,
    });

    return NextResponse.json(
      {
        ok: true,
        insertedCount: rows.length,
        skippedErrors: parsed.errors.length,
      },
      { status: 201 }
    );
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memproses file Word (.docx).', 500, 'POST /api/cbt/questions/import-docx');
  }
}
