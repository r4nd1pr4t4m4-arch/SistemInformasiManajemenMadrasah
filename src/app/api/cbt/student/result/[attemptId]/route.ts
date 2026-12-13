import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createCbtSupabaseAdminClient } from '@/lib/supabase/cbt-admin';
import {
  CBT_SESSION_COOKIE,
  getCurrentCbtStudent,
  toPublicCbtStudent,
} from '@/lib/cbt/session';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import { orderQuestionsForAttempt } from '@/lib/cbt/student-result-helpers';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
  Pragma: 'no-cache',
};

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  res.headers.set('Pragma', 'no-cache');
  return res;
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ attemptId: string }> }
) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    const res = jsonNoStore(
      { error: 'Sesi siswa CBT tidak valid.' },
      401
    );
    res.cookies.set(CBT_SESSION_COOKIE, '', {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 0,
    });
    return res;
  }

  try {
    const { attemptId } = await context.params;
    if (!isValidUuid(attemptId)) {
      return jsonNoStore({ error: 'ID hasil ujian tidak valid.' }, 400);
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();
    const publicStudent = toPublicCbtStudent(student);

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
      return jsonNoStore({ error: 'Hasil ujian tidak ditemukan.' }, 404);
    }

    if (attempt.status === 'IN_PROGRESS') {
      return jsonNoStore(
        {
          error:
            'Ujian masih berlangsung. Selesaikan dan kumpulkan ujian terlebih dahulu untuk melihat hasil.',
          code: 'ATTEMPT_IN_PROGRESS',
          examId: attempt.exam_id,
        },
        409
      );
    }

    if (attempt.status === 'LOCKED') {
      return jsonNoStore(
        {
          error:
            'Sesi ujian Anda sedang terkunci. Hubungi Pengawas Ruang untuk membuka kunci dan menyelesaikan ujian.',
          code: 'ATTEMPT_LOCKED',
          examId: attempt.exam_id,
        },
        403
      );
    }

    if (attempt.status === 'DISQUALIFIED') {
      return jsonNoStore(
        {
          error:
            'Sesi ujian ini telah didiskualifikasi. Hasil tidak tersedia untuk ditampilkan.',
          code: 'ATTEMPT_DISQUALIFIED',
        },
        403
      );
    }

    if (attempt.status !== 'SUBMITTED' && attempt.status !== 'GRADED') {
      return jsonNoStore(
        {
          error: 'Hasil ujian belum tersedia untuk status sesi saat ini.',
          code: 'ATTEMPT_NOT_FINALIZED',
        },
        403
      );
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

    if (!exam) {
      return jsonNoStore({ error: 'Data ujian untuk hasil ini tidak ditemukan.' }, 404);
    }

    const allowed =
      Boolean(config?.show_exam_result ?? true) &&
      Boolean(exam?.show_result_to_student ?? true);
    const canShowReview =
      Boolean((exam as Record<string, unknown> | null)?.show_review_after_closed) &&
      exam?.status === 'CLOSED' &&
      (activeOthersCount ?? 0) === 0;

    if (!allowed) {
      return jsonNoStore({
        ok: true,
        policyHidden: true,
        examTitle: exam?.title || 'Ujian CBT',
        student: publicStudent,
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

    const orderedQuestions = orderQuestionsForAttempt(
      (questions || []) as Array<Record<string, unknown> & { id: string }>,
      attempt.question_order_json
    );
    const ansMap = new Map((answers || []).map((a) => [a.question_id as string, a]));
    const items = orderedQuestions.map((q, idx) => {
      const a = ansMap.get(q.id);
      return {
        no: idx + 1,
        question_id: q.id,
        question_type: q.question_type,
        content_html: q.content_html,
        options_json: q.question_type === 'ISIAN_SINGKAT' ? q.options_json ?? null : null,
        media_url: q.media_url,
        weight: q.weight,
        student_answer: canShowReview ? a?.answer_json ?? null : null,
        essay_canvas_url: canShowReview ? a?.essay_canvas_url ?? null : null,
        answer_key: canShowReview ? q.answer_key_json : null,
        essay_rubric: canShowReview ? q.essay_rubric ?? null : null,
        is_correct: a?.is_correct ?? null,
        score_awarded: a?.score_awarded ?? 0,
        grader_note: a?.grader_note ?? null,
      };
    });

    return jsonNoStore({
      ok: true,
      policyHidden: false,
      canShowReview,
      student: publicStudent,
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
    return withNoStore(
      apiErrorResponse(err, 'Gagal memuat hasil ujian.', 500, 'GET /api/cbt/student/result')
    );
  }
}
