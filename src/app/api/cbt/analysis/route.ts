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

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({ ok: false, configured: false, message: diag.message });
  }

  try {
    const { searchParams } = new URL(request.url);
    const examId = searchParams.get('exam_id') || '';
    if (!examId) {
      return NextResponse.json({ ok: true, configured: true, analysis: null });
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const access = await assertCanAccessCbtExam(cbtDb, session, examId, 'MANAGE');
    if (!access.allowed) {
      return NextResponse.json({ error: access.reason }, { status: 403 });
    }
    const mainDb = createSupabaseAdminClient();

    const [{ data: exam }, { data: questions }, { data: attempts }, { data: students }, { data: classrooms }, kkmCtx] =
      await Promise.all([
        cbtDb.from('cbt_exams').select('*').eq('id', examId).maybeSingle(),
        cbtDb.from('cbt_questions').select('*').eq('exam_id', examId).order('order_no'),
        cbtDb
          .from('cbt_attempts')
          .select('*')
          .eq('exam_id', examId)
          .in('status', ['SUBMITTED', 'GRADED'])
          .order('final_score', { ascending: false }),
        mainDb.from('students').select('id, full_name, nis'),
        mainDb.from('classrooms').select('id, name'),
        loadCbtKkmContext(mainDb),
      ]);

    if (!exam) return NextResponse.json({ error: 'Ujian tidak ditemukan.' }, { status: 404 });

    const attemptIds = (attempts || []).map((a) => a.id as string);
    const { data: answers } =
      attemptIds.length > 0
        ? await cbtDb.from('cbt_attempt_answers').select('*').in('attempt_id', attemptIds)
        : { data: [] };

    const studentMap = new Map((students || []).map((s) => [s.id as string, s.full_name as string]));
    const clsMap = new Map((classrooms || []).map((c) => [c.id as string, c.name as string]));

    // Upper 27% & Lower 27% for Discrimination Index (D)
    const totalN = (attempts || []).length;
    const groupSize = Math.max(1, Math.round(totalN * 0.27));
    const upperIds = new Set((attempts || []).slice(0, groupSize).map((a) => a.id as string));
    const lowerIds = new Set(
      (attempts || []).slice(Math.max(0, totalN - groupSize)).map((a) => a.id as string)
    );

    const ansByQuestion = new Map<string, Array<Record<string, unknown>>>();
    const ansByAttempt = new Map<string, Array<Record<string, unknown>>>();
    for (const a of (answers || []) as Array<Record<string, unknown>>) {
      const qList = ansByQuestion.get(a.question_id as string) || [];
      qList.push(a);
      ansByQuestion.set(a.question_id as string, qList);

      const aList = ansByAttempt.get(a.attempt_id as string) || [];
      aList.push(a);
      ansByAttempt.set(a.attempt_id as string, aList);
    }

    const attemptStudentMap = new Map(
      (attempts || []).map((a) => [
        a.id as string,
        {
          student_id: a.student_id as string,
          name: studentMap.get(a.student_id as string) || 'Siswa',
          classroom: a.classroom_id ? clsMap.get(a.classroom_id as string) || '-' : '-',
        },
      ])
    );

    const pgItems: Array<Record<string, unknown>> = [];
    const pgkItems: Array<Record<string, unknown>> = [];
    const bsItems: Array<Record<string, unknown>> = [];
    const jodohItems: Array<Record<string, unknown>> = [];
    const isianItems: Array<Record<string, unknown>> = [];
    const esaiItems: Array<Record<string, unknown>> = [];

    (questions || []).forEach((q, idx) => {
      const qAnswers = ansByQuestion.get(q.id as string) || [];
      const correctCount = qAnswers.filter((a) => a.is_correct === true).length;
      const pIndex = totalN > 0 ? Number((correctCount / totalN).toFixed(2)) : 0;

      const upperCorrect = qAnswers.filter(
        (a) => upperIds.has(a.attempt_id as string) && a.is_correct === true
      ).length;
      const lowerCorrect = qAnswers.filter(
        (a) => lowerIds.has(a.attempt_id as string) && a.is_correct === true
      ).length;
      const dIndex =
        totalN >= 4 ? Number(((upperCorrect - lowerCorrect) / groupSize).toFixed(2)) : 0;

      const difficultyLabel =
        pIndex > 0.7 ? 'Mudah' : pIndex >= 0.3 ? 'Sedang' : 'Sulit';
      const recommendation =
        totalN < 4
          ? 'Sampel Kurang'
          : dIndex >= 0.3
          ? 'Baik (Pertahankan)'
          : dIndex >= 0.2
          ? 'Cukup (Revisi Ringan)'
          : 'Revisi / Ganti';

      const stemPreview = String(q.content_html || '').replace(/<[^>]+>/g, ' ').trim().slice(0, 100);

      if (q.question_type === 'PG') {
        const dist: Record<string, number> = {};
        for (const a of qAnswers) {
          const sel = String((a.answer_json as Record<string, unknown>)?.selectedOptionId || '-');
          dist[sel] = (dist[sel] || 0) + 1;
        }
        const correctKey = String((q.answer_key_json as Record<string, unknown>)?.correctOptionId || '-').toUpperCase();
        const optionIds = Array.isArray(q.options_json)
          ? (q.options_json as Array<{ id?: string }>)
              .map((o) => String(o?.id || '').toUpperCase())
              .filter(Boolean)
          : Object.keys(dist).map((k) => k.toUpperCase());
        const distractorIds = optionIds.filter((id) => id !== correctKey && id !== '-');
        const effectiveDistractors =
          totalN > 0
            ? distractorIds.filter((id) => (dist[id] || 0) / totalN >= 0.05).length
            : 0;
        const distractorStatus =
          totalN < 4
            ? 'Sampel Kurang'
            : distractorIds.length === 0
            ? '-'
            : effectiveDistractors === distractorIds.length
            ? `Efektif (${effectiveDistractors}/${distractorIds.length})`
            : `Revisi Pengecoh (${effectiveDistractors}/${distractorIds.length})`;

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
        const wrongStudents = qAnswers
          .filter((a) => a.is_correct === false)
          .map((a) => attemptStudentMap.get(a.attempt_id as string)?.name || 'Siswa');
        bsItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          correctCount,
          totalN,
          pIndex,
          wrongStudents,
        });
      } else if (q.question_type === 'MENJODOHKAN') {
        const wrongStudents = qAnswers
          .filter((a) => a.is_correct === false)
          .map((a) => attemptStudentMap.get(a.attempt_id as string)?.name || 'Siswa');
        jodohItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          correctCount,
          totalN,
          pIndex,
          wrongStudents,
        });
      } else if (q.question_type === 'ISIAN_SINGKAT') {
        const wrongStudents = qAnswers
          .filter((a) => a.is_correct === false)
          .map((a) => attemptStudentMap.get(a.attempt_id as string)?.name || 'Siswa');
        isianItems.push({
          no: idx + 1,
          question_id: q.id,
          stem: stemPreview,
          correctCount,
          totalN,
          pIndex,
          dIndex,
          difficultyLabel,
          wrongStudents,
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
    const studentReports = (attempts || []).map((a) => {
      const aAns = ansByAttempt.get(a.id as string) || [];
      const correct = aAns.filter((x) => x.is_correct === true).length;
      const wrong = aAns.filter((x) => x.is_correct === false).length;
      const score = Number(a.final_score ?? 0);
      return {
        attempt_id: a.id,
        student_name: studentMap.get(a.student_id as string) || 'Siswa',
        classroom_name: a.classroom_id ? clsMap.get(a.classroom_id as string) || '-' : '-',
        final_score: score,
        correct,
        wrong,
        passed: score >= kkm,
      };
    });

    // Rekap Kelas
    const byClass = new Map<string, number[]>();
    for (const sr of studentReports) {
      const list = byClass.get(sr.classroom_name) || [];
      list.push(sr.final_score);
      byClass.set(sr.classroom_name, list);
    }
    const classRecaps = Array.from(byClass.entries()).map(([classroom, scores]) => {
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
    });

    return NextResponse.json({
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
    return apiErrorResponse(err, 'Gagal menghitung analisis butir soal.', 500, 'GET /api/cbt/analysis');
  }
}
