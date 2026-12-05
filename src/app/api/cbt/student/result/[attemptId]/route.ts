import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createCbtSupabaseAdminClient } from '@/lib/supabase/cbt-admin';
import { getCurrentCbtStudent } from '@/lib/cbt/session';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ attemptId: string }> }
) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    return NextResponse.json({ error: 'Sesi siswa CBT tidak valid.' }, { status: 401 });
  }

  try {
    const { attemptId } = await context.params;
    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();

    const [{ data: config }, { data: attempt }] = await Promise.all([
      cbtDb.from('cbt_config').select('show_exam_result').eq('id', 'default').maybeSingle(),
      cbtDb
        .from('cbt_attempts')
        .select('*')
        .eq('id', attemptId)
        .eq('student_id', student.studentId)
        .maybeSingle(),
    ]);

    if (!attempt) {
      return NextResponse.json({ error: 'Hasil ujian tidak ditemukan.' }, { status: 404 });
    }

    const [{ data: exam }, { count: activeOthersCount }] = await Promise.all([
      cbtDb
        .from('cbt_exams')
        .select('*')
        .eq('id', attempt.exam_id)
        .maybeSingle(),
      cbtDb
        .from('cbt_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('exam_id', attempt.exam_id)
        .in('status', ['IN_PROGRESS', 'LOCKED']),
    ]);

    const allowed = Boolean(config?.show_exam_result ?? true) && Boolean(exam?.show_result_to_student ?? true);
    const canShowReview =
      Boolean((exam as Record<string, unknown> | null)?.show_review_after_closed) &&
      exam?.status === 'CLOSED' &&
      (activeOthersCount ?? 0) === 0;
    if (!allowed) {
      return NextResponse.json({
        ok: true,
        policyHidden: true,
        examTitle: exam?.title || 'Ujian CBT',
        student,
      });
    }

    const [{ data: questions }, { data: answers }, { data: subject }, kkmCtx] = await Promise.all([
      cbtDb.from('cbt_questions').select('*').eq('exam_id', attempt.exam_id).order('order_no'),
      cbtDb.from('cbt_attempt_answers').select('*').eq('attempt_id', attempt.id),
      exam?.subject_id
        ? mainDb.from('subjects').select('name').eq('id', exam.subject_id).maybeSingle()
        : Promise.resolve({ data: null }),
      loadCbtKkmContext(mainDb),
    ]);

    const effectiveKkm = resolveKkmFromContext(kkmCtx, {
      subjectId: (exam?.subject_id as string | undefined) ?? null,
      gradeLevel: student.gradeLevel,
      classroomIds: student.classroomId ? [student.classroomId] : [],
      fallback: Number(exam?.passing_grade ?? 75),
    });

    const ansMap = new Map((answers || []).map((a) => [a.question_id as string, a]));
    const items = (questions || []).map((q, idx) => {
      const a = ansMap.get(q.id as string);
      return {
        no: idx + 1,
        question_id: q.id,
        question_type: q.question_type,
        content_html: q.content_html,
        media_url: q.media_url,
        weight: q.weight,
        student_answer: canShowReview ? a?.answer_json ?? null : null,
        answer_key: canShowReview ? q.answer_key_json : null,
        essay_rubric: canShowReview ? q.essay_rubric ?? null : null,
        is_correct: a?.is_correct ?? null,
        score_awarded: a?.score_awarded ?? 0,
        grader_note: a?.grader_note ?? null,
      };
    });

    return NextResponse.json({
      ok: true,
      policyHidden: false,
      canShowReview,
      student,
      exam: {
        id: exam?.id,
        title: exam?.title || 'Ujian CBT',
        subject_name: subject?.name || 'Mata Pelajaran',
        passing_grade: effectiveKkm,
      },
      attempt: {
        id: attempt.id,
        status: attempt.status,
        final_score: Number(attempt.final_score ?? 0),
        auto_score: Number(attempt.auto_score ?? 0),
        essay_score: Number(attempt.essay_score ?? 0),
        max_possible_score: Number(attempt.max_possible_score ?? 100),
        submitted_at: attempt.submitted_at,
        essay_pending: attempt.status === 'SUBMITTED' && !attempt.essay_graded_at,
      },
      items,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat hasil ujian.', 500, 'GET /api/cbt/student/result');
  }
}
