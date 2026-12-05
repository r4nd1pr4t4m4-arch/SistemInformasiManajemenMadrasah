import type { SupabaseClient } from '@supabase/supabase-js';
import { gradeQuestionAnswer } from '@/lib/domain/cbt';
import type { CbtQuestionType } from '@/lib/cbt/types';

export interface FinalizeAttemptResult {
  ok: boolean;
  attemptId: string;
  status: 'SUBMITTED' | 'GRADED';
  autoScore: number;
  finalScore: number;
  hasEssay: boolean;
  alreadyFinalized: boolean;
}

/**
 * Mengunci, mengoreksi seluruh soal objektif (PG, PGK, BS, Menjodohkan, Isian),
 * menghitung nilai akhir, dan menandai sesi ujian selesai.
 * Dipakai bersama oleh: Submit Siswa, Force-Submit Pengawas, & Auto-Timeout Cron.
 */
export async function finalizeAndGradeAttempt(
  cbtDb: SupabaseClient,
  attemptId: string,
  eventType: 'SUBMIT' | 'FORCE_SUBMIT' = 'SUBMIT',
  actor?: { userId?: string | null; name?: string | null }
): Promise<FinalizeAttemptResult | null> {
  const { data: attempt } = await cbtDb
    .from('cbt_attempts')
    .select('*')
    .eq('id', attemptId)
    .maybeSingle();

  if (!attempt) return null;

  if (attempt.status === 'DISQUALIFIED') {
    return null;
  }
  if (attempt.status === 'LOCKED' && eventType === 'SUBMIT') {
    return null;
  }

  if (attempt.status === 'SUBMITTED' || attempt.status === 'GRADED') {
    return {
      ok: true,
      attemptId: attempt.id as string,
      status: attempt.status as 'SUBMITTED' | 'GRADED',
      autoScore: Number(attempt.auto_score ?? 0),
      finalScore: Number(attempt.final_score ?? 0),
      hasEssay: attempt.status === 'SUBMITTED' && !attempt.essay_graded_at,
      alreadyFinalized: true,
    };
  }

  const [{ data: questions }, { data: answers }] = await Promise.all([
    cbtDb.from('cbt_questions').select('*').eq('exam_id', attempt.exam_id),
    cbtDb.from('cbt_attempt_answers').select('*').eq('attempt_id', attempt.id),
  ]);

  const answerMap = new Map((answers || []).map((a) => [a.question_id as string, a]));
  let autoScore = 0;
  let maxPossible = 0;
  let hasEssay = false;

  const updates: Array<Record<string, unknown>> = [];
  for (const q of questions || []) {
    const w = Number(q.weight) || 1;
    maxPossible += w;
    const ans = answerMap.get(q.id as string);
    const graded = gradeQuestionAnswer({
      questionType: q.question_type as CbtQuestionType,
      weight: w,
      answerKey: (q.answer_key_json || {}) as Record<string, unknown>,
      studentAnswer: (ans?.answer_json || null) as Record<string, unknown> | null,
    });

    if (graded.needsManualGrading) {
      hasEssay = true;
    } else {
      autoScore += graded.scoreAwarded;
    }

    if (ans) {
      updates.push({
        id: ans.id,
        attempt_id: attempt.id,
        question_id: q.id,
        answer_json: ans.answer_json,
        essay_canvas_url: ans.essay_canvas_url ?? null,
        is_flagged: Boolean(ans.is_flagged),
        is_correct: graded.isCorrect,
        score_awarded: graded.scoreAwarded,
      });
    }
  }

  if (updates.length > 0) {
    await cbtDb
      .from('cbt_attempt_answers')
      .upsert(updates, { onConflict: 'attempt_id,question_id' });
  }

  const scaledFinal =
    maxPossible > 0 ? Number(Math.min(100, (autoScore / maxPossible) * 100).toFixed(2)) : 0;
  const finalStatus: 'SUBMITTED' | 'GRADED' = hasEssay ? 'SUBMITTED' : 'GRADED';
  const nowIso = new Date().toISOString();

  await Promise.all([
    cbtDb
      .from('cbt_attempts')
      .update({
        status: finalStatus,
        submitted_at: nowIso,
        auto_score: Number(autoScore.toFixed(2)),
        max_possible_score: Number(maxPossible.toFixed(2)),
        final_score: scaledFinal,
        essay_graded_at: hasEssay ? null : nowIso,
      })
      .eq('id', attempt.id),
    cbtDb.from('cbt_proctoring_logs').insert({
      attempt_id: attempt.id,
      exam_id: attempt.exam_id,
      student_id: attempt.student_id,
      event_type: eventType,
      actor_user_id: actor?.userId ?? null,
      actor_name: actor?.name ?? null,
      detail_json: { auto_score: autoScore, final_score: scaledFinal, has_essay: hasEssay },
    }),
  ]);

  return {
    ok: true,
    attemptId: attempt.id as string,
    status: finalStatus,
    autoScore: Number(autoScore.toFixed(2)),
    finalScore: scaledFinal,
    hasEssay,
    alreadyFinalized: false,
  };
}
