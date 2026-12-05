import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ examId: string }> }
) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({ error: diag.message }, { status: 503 });
  }

  try {
    const { examId } = await context.params;
    if (!examId) {
      return NextResponse.json({ error: 'ID ujian tidak valid.' }, { status: 400 });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!access.allowed) {
      return NextResponse.json({ error: access.reason }, { status: 403 });
    }

    const mainDb = createSupabaseAdminClient();
    const [{ data: exam, error: examErr }, { data: questions, error: qErr }, { data: cfg }] =
      await Promise.all([
        cbtDb.from('cbt_exams').select('*').eq('id', examId).maybeSingle(),
        cbtDb
          .from('cbt_questions')
          .select(
            'id, question_type, order_no, content_html, media_url, audio_url, options_json, answer_key_json, essay_rubric, essay_min_chars, weight, is_required'
          )
          .eq('exam_id', examId)
          .order('order_no', { ascending: true })
          .order('created_at', { ascending: true }),
        cbtDb.from('cbt_config').select('enable_essay_canvas').eq('id', 'default').maybeSingle(),
      ]);

    if (examErr) {
      return apiErrorResponse(examErr, 'Gagal memuat data ujian.', 500, 'GET /api/cbt/exams/[examId]/preview');
    }
    if (!exam) {
      return NextResponse.json({ error: 'Jadwal ujian tidak ditemukan.' }, { status: 404 });
    }
    if (qErr) {
      return apiErrorResponse(qErr, 'Gagal memuat butir soal ujian.', 500, 'GET /api/cbt/exams/[examId]/preview');
    }

    const [{ data: subject }, kkmCtx] = await Promise.all([
      exam.subject_id
        ? mainDb.from('subjects').select('name').eq('id', exam.subject_id).maybeSingle()
        : Promise.resolve({ data: null }),
      loadCbtKkmContext(mainDb, (exam.academic_year_id as string | null) ?? null),
    ]);

    const effectiveKkm = resolveKkmFromContext(kkmCtx, {
      subjectId: (exam.subject_id as string | null) ?? null,
      classroomIds: Array.isArray(exam.classroom_ids)
        ? (exam.classroom_ids as string[])
        : [],
      fallback: Number(exam.passing_grade ?? 75),
    });

    return NextResponse.json({
      ok: true,
      exam: {
        id: exam.id,
        title: exam.title,
        subject_name: (subject?.name as string | undefined) || null,
        duration_minutes: Number(exam.duration_minutes) || 60,
        kkm: effectiveKkm,
        status: exam.status,
      },
      config: {
        enable_essay_canvas: cfg?.enable_essay_canvas ?? true,
      },
      questions: questions || [],
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat pratinjau ujian.', 500, 'GET /api/cbt/exams/[examId]/preview');
  }
}
