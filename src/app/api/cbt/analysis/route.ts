import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import { stripHtmlToPlainText } from '@/lib/security/rich-text';
import { formatClozePlainTextForDisplay } from '@/lib/domain/cbt';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { assertCanAccessCbtExam } from '@/lib/cbt/access';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import {
  classifyDifficultyLabel,
  classifyItemRecommendation,
  computeDistractorEffectiveness,
} from '@/lib/cbt/analisis-helpers';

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

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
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
        : 'Database CBT belum dikonfigurasi. Hubungi administrator.',
    });
  }
  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama belum dikonfigurasi.' }, 503);
  }

  try {
    const { searchParams } = new URL(request.url);
    const examId = (searchParams.get('exam_id') || '').trim();
    if (!examId) {
      return jsonNoStore({ ok: true, configured: true, analysis: null });
    }
    if (!isValidUuid(examId)) {
      return jsonNoStore({ error: 'ID ujian tidak valid.' }, 400);
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!access.exam) {
      return jsonNoStore({ error: 'Ujian tidak ditemukan.' }, 404);
    }
    if (!access.allowed) {
      return jsonNoStore({ error: access.reason }, 403);
    }

    const exam = access.exam;
    const mainDb = createSupabaseAdminClient();

    const [questionsRes, attemptsRes, kkmCtx] = await Promise.all([
      cbtDb.from('cbt_questions').select('*').eq('exam_id', examId).order('order_no'),
      cbtDb
        .from('cbt_attempts')
        .select('*')
        .eq('exam_id', examId)
        .in('status', ['SUBMITTED', 'GRADED'])
        .order('final_score', { ascending: false }),
      loadCbtKkmContext(mainDb),
    ]);

    if (questionsRes.error) throw questionsRes.error;
    if (attemptsRes.error) throw attemptsRes.error;

    const questions = questionsRes.data || [];
    const attempts = attemptsRes.data || [];

    const attemptIds = attempts.map((a) => String(a.id));
    const studentIds = Array.from(
      new Set(attempts.map((a) => String(a.student_id || '')).filter(Boolean))
    );
    const classroomIds = Array.from(
      new Set(attempts.map((a) => String(a.classroom_id || '')).filter(Boolean))
    );

    const [answersRes, studentsRes, classroomsRes] = await Promise.all([
      attemptIds.length > 0
        ? cbtDb.from('cbt_attempt_answers').select('*').in('attempt_id', attemptIds)
        : Promise.resolve({ data: [], error: null }),
      studentIds.length > 0
        ? mainDb.from('students').select('id, full_name').in('id', studentIds)
        : Promise.resolve({ data: [], error: null }),
      classroomIds.length > 0
        ? mainDb.from('classrooms').select('id, name').in('id', classroomIds)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (answersRes.error) throw answersRes.error;
    if (studentsRes.error) throw studentsRes.error;
    if (classroomsRes.error) throw classroomsRes.error;

    const answers = answersRes.data || [];
    const students = studentsRes.data || [];
    const classrooms = classroomsRes.data || [];

    const studentMap = new Map(students.map((s) => [String(s.id), String(s.full_name || 'Siswa')]));
    const clsMap = new Map(classrooms.map((c) => [String(c.id), String(c.name || '-')]));

    // Upper 27% & Lower 27% for Discrimination Index (D)
    const totalN = attempts.length;
    const groupSize = Math.max(1, Math.round(totalN * 0.27));
    const upperIds = new Set(attempts.slice(0, groupSize).map((a) => String(a.id)));
    const lowerIds = new Set(attempts.slice(Math.max(0, totalN - groupSize)).map((a) => String(a.id)));

    const ansByQuestion = new Map<string, Array<Record<string, unknown>>>();
    const ansByAttempt = new Map<string, Array<Record<string, unknown>>>();
    for (const a of answers as Array<Record<string, unknown>>) {
      const qId = String(a.question_id || '');
      const aId = String(a.attempt_id || '');
      const qList = ansByQuestion.get(qId) || [];
      qList.push(a);
      ansByQuestion.set(qId, qList);

      const aList = ansByAttempt.get(aId) || [];
      aList.push(a);
      ansByAttempt.set(aId, aList);
    }

    const attemptStudentMap = new Map(
      attempts.map((a) => [
        String(a.id),
        {
          student_id: String(a.student_id || ''),
          name: studentMap.get(String(a.student_id || '')) || 'Siswa',
          classroom: a.classroom_id ? clsMap.get(String(a.classroom_id)) || '-' : '-',
        },
      ])
    );

    const getWrongStudentNames = (qAnswers: Array<Record<string, unknown>>): string[] => {
      const correctAttemptIds = new Set(
        qAnswers.filter((a) => a.is_correct === true).map((a) => String(a.attempt_id || ''))
      );
      return attempts
        .filter((att) => !correctAttemptIds.has(String(att.id)))
        .map((att) => attemptStudentMap.get(String(att.id))?.name || 'Siswa')
        .sort((a, b) => a.localeCompare(b, 'id'));
    };

    const pgItems: Array<Record<string, unknown>> = [];
    const pgkItems: Array<Record<string, unknown>> = [];
    const bsItems: Array<Record<string, unknown>> = [];
    const jodohItems: Array<Record<string, unknown>> = [];
    const isianItems: Array<Record<string, unknown>> = [];
    const esaiItems: Array<Record<string, unknown>> = [];

    questions.forEach((q, idx) => {
      const qAnswers = ansByQuestion.get(String(q.id)) || [];
      const correctCount = qAnswers.filter((a) => a.is_correct === true).length;
      const pIndex = totalN > 0 ? Number((correctCount / totalN).toFixed(2)) : 0;

      const upperCorrect = qAnswers.filter(
        (a) => upperIds.has(String(a.attempt_id)) && a.is_correct === true
      ).length;
      const lowerCorrect = qAnswers.filter(
        (a) => lowerIds.has(String(a.attempt_id)) && a.is_correct === true
      ).length;
      const dIndex =
        totalN >= 4 ? Number(((upperCorrect - lowerCorrect) / groupSize).toFixed(2)) : 0;

      const difficultyLabel = classifyDifficultyLabel(pIndex);
      const recommendation = classifyItemRecommendation(totalN, dIndex);
      const stemPreview =
        formatClozePlainTextForDisplay(
          stripHtmlToPlainText(String(q.content_html || '')),
          String(q.question_type || ''),
          q.options_json
        ).slice(0, 140) || '(Soal media / tanpa teks)';

      if (q.question_type === 'PG') {
        const dist: Record<string, number> = {};
        for (const a of qAnswers) {
          const rawSel = String(
            (a.answer_json as Record<string, unknown>)?.selectedOptionId || ''
          ).trim();
          const sel = rawSel ? rawSel.toUpperCase() : '-';
          dist[sel] = (dist[sel] || 0) + 1;
        }
        const correctKey =
          String((q.answer_key_json as Record<string, unknown>)?.correctOptionId || '-')
            .trim()
            .toUpperCase() || '-';
        const optionIds = Array.isArray(q.options_json)
          ? (q.options_json as Array<{ id?: string }>)
              .map((o) => String(o?.id || '').trim().toUpperCase())
              .filter(Boolean)
          : Object.keys(dist).map((k) => k.toUpperCase());
        const distractorStatus = computeDistractorEffectiveness(
          totalN,
          correctKey,
          optionIds,
          dist
        );

        pgItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          correctKey,
          correctCount,
          totalN,
          pIndex,
          dIndex,
          difficultyLabel,
          distractorStatus,
          recommendation,
          distribution: dist,
        });
      } else if (q.question_type === 'PG_KOMPLEKS') {
        pgkItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          correctCount,
          totalN,
          pIndex,
          difficultyLabel,
        });
      } else if (q.question_type === 'BENAR_SALAH') {
        bsItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          correctCount,
          totalN,
          pIndex,
          wrongStudents: getWrongStudentNames(qAnswers),
        });
      } else if (q.question_type === 'MENJODOHKAN') {
        jodohItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          correctCount,
          totalN,
          pIndex,
          wrongStudents: getWrongStudentNames(qAnswers),
        });
      } else if (q.question_type === 'ISIAN_SINGKAT') {
        isianItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          correctCount,
          totalN,
          pIndex,
          dIndex,
          difficultyLabel,
          wrongStudents: getWrongStudentNames(qAnswers),
        });
      } else if (q.question_type === 'ESAI') {
        const avgScore =
          qAnswers.length > 0
            ? Number(
                (
                  qAnswers.reduce((s, a) => s + Number(a.score_awarded || 0), 0) / qAnswers.length
                ).toFixed(2)
              )
            : 0;
        const ungraded = qAnswers.filter((a) => !a.graded_at).length;
        esaiItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          weight: Number(q.weight) || 5,
          avgScore,
          responsesCount: qAnswers.length,
          ungradedCount: ungraded,
        });
      }
    });

    // Laporan Siswa (KKM otomatis dari DB-1)
    const kkm = resolveKkmFromContext(kkmCtx, {
      subjectId: (exam.subject_id as string | undefined) ?? null,
      classroomIds: Array.isArray(exam.classroom_ids) ? (exam.classroom_ids as string[]) : [],
      fallback: Number(exam.passing_grade ?? 75),
    });
    const studentReports = attempts.map((a) => {
      const aAns = ansByAttempt.get(String(a.id)) || [];
      const correct = aAns.filter((x) => x.is_correct === true).length;
      const wrong = aAns.filter((x) => x.is_correct === false).length;
      const score = Number(a.final_score ?? 0);
      return {
        attempt_id: a.id,
        student_name: studentMap.get(String(a.student_id || '')) || 'Siswa',
        classroom_name: a.classroom_id ? clsMap.get(String(a.classroom_id)) || '-' : '-',
        final_score: score,
        correct,
        wrong,
        passed: score >= kkm,
      };
    });

    // Rekap Kelas (terurut alami)
    const byClass = new Map<string, number[]>();
    for (const sr of studentReports) {
      const list = byClass.get(sr.classroom_name) || [];
      list.push(sr.final_score);
      byClass.set(sr.classroom_name, list);
    }
    const classRecaps = Array.from(byClass.entries())
      .map(([classroom, scores]) => {
        const avg = Number((scores.reduce((x, y) => x + y, 0) / scores.length).toFixed(2));
        const passed = scores.filter((s) => s >= kkm).length;
        return {
          classroom,
          count: scores.length,
          avg,
          highest: Math.max(...scores),
          lowest: Math.min(...scores),
          passed,
          passRate: Math.round((passed / scores.length) * 100),
        };
      })
      .sort((a, b) => a.classroom.localeCompare(b.classroom, 'id', { numeric: true }));

    return jsonNoStore({
      ok: true,
      configured: true,
      exam: { id: exam.id, title: exam.title, passing_grade: kkm },
      totalParticipants: totalN,
      pgItems,
      pgkItems,
      bsItems,
      jodohItems,
      isianItems,
      esaiItems,
      studentReports,
      classRecaps,
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal menghitung analisis butir soal.', 500, 'GET /api/cbt/analysis')
    );
  }
}
