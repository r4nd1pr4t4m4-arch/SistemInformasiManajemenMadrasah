import { gradeQuestionAnswer } from '@/lib/domain/cbt';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import {
  getQuestionPgkIssue,
  getQuestionTextQualityIssue,
  isQuestionAnswered,
  type ExamQuestion,
} from '@/lib/cbt/exam-runner-helpers';

export interface PreviewQuestion extends ExamQuestion {
  answer_key_json: Record<string, unknown>;
  essay_rubric: string | null;
  is_required?: boolean;
}

export type PreviewApiErrorKind =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'INVALID_ID'
  | 'RETRYABLE'
  | 'ERROR';

export interface PreviewApiErrorResolution {
  kind: PreviewApiErrorKind;
  message: string;
}

export interface PreviewSimulationSummary {
  earnedWeight: number;
  totalObjWeight: number;
  totalAllWeight: number;
  correctObjCount: number;
  totalObjCount: number;
  essayCount: number;
  scaledScore: number;
  answeredCount: number;
  unansweredCount: number;
  flaggedCount: number;
  invalidPgkItems: Array<{ idx: number; no: number; reason: string }>;
  invalidTextItems: Array<{ idx: number; no: number; reason: string }>;
}

/**
 * Membangun URL redirect ke `/login` portal staf dengan `next` internal yang tervalidasi aman.
 */
export function buildPreviewPortalLoginRedirectUrl(examId: string | null | undefined): string {
  const trimmed = typeof examId === 'string' ? examId.trim() : '';
  const nextPath = isValidUuid(trimmed)
    ? `/cbt/preview/${trimmed}`
    : '/portal/cbt/bank-soal';
  return `/login?next=${encodeURIComponent(nextPath)}`;
}

/**
 * Membangun URL kembali ke halaman Bank Soal CBT di portal staf secara aman.
 */
export function buildPreviewBackHref(examId: string | null | undefined): string {
  const trimmed = typeof examId === 'string' ? examId.trim() : '';
  if (isValidUuid(trimmed)) {
    return `/portal/cbt/bank-soal?exam_id=${encodeURIComponent(trimmed)}`;
  }
  return '/portal/cbt/bank-soal';
}

/**
 * Mengklasifikasikan respons error dari endpoint pratinjau ujian staf.
 */
export function resolvePreviewApiError(
  status: number,
  payload?: { error?: string } | null,
  fallback = 'Tidak dapat memuat pratinjau ujian. Pastikan Anda login sebagai Guru/Admin.'
): PreviewApiErrorResolution {
  const serverMsg = typeof payload?.error === 'string' ? payload.error.trim() : '';

  if (status === 401) {
    return {
      kind: 'UNAUTHORIZED',
      message: serverMsg || 'Sesi portal Anda telah berakhir. Silakan login kembali.',
    };
  }
  if (status === 403) {
    return {
      kind: 'FORBIDDEN',
      message:
        serverMsg || 'Anda tidak memiliki hak akses untuk mempratinjau jadwal ujian ini.',
    };
  }
  if (status === 400) {
    return {
      kind: 'INVALID_ID',
      message: serverMsg || 'ID ujian tidak valid.',
    };
  }
  if (status === 404) {
    return {
      kind: 'NOT_FOUND',
      message: serverMsg || 'Jadwal ujian tidak ditemukan.',
    };
  }
  if (status === 429 || status >= 500) {
    return {
      kind: 'RETRYABLE',
      message: serverMsg || 'Server sedang sibuk atau mengalami gangguan sementara. Silakan coba lagi.',
    };
  }
  return {
    kind: 'ERROR',
    message: serverMsg || fallback,
  };
}

/**
 * Menghitung ringkasan nilai simulasi lokal beserta diagnostik kualitas jawaban & progres.
 */
export function computePreviewSimulationSummary(
  questions: readonly PreviewQuestion[],
  answers: Record<string, Record<string, unknown>>,
  flags: Record<string, boolean>,
  canvasDataUrls: Record<string, string>,
  subjectName: string | null
): PreviewSimulationSummary {
  let earnedWeight = 0;
  let totalObjWeight = 0;
  let totalAllWeight = 0;
  let correctObjCount = 0;
  let totalObjCount = 0;
  let essayCount = 0;
  let answeredCount = 0;
  let flaggedCount = 0;
  const invalidPgkItems: Array<{ idx: number; no: number; reason: string }> = [];
  const invalidTextItems: Array<{ idx: number; no: number; reason: string }> = [];

  for (let idx = 0; idx < questions.length; idx += 1) {
    const q = questions[idx];
    const no = idx + 1;
    const w = Number(q.weight) || 1;
    totalAllWeight += w;

    if (isQuestionAnswered(q, answers, canvasDataUrls)) {
      answeredCount += 1;
    }
    if (flags[q.id]) {
      flaggedCount += 1;
    }

    const pgkReason = getQuestionPgkIssue(q, answers);
    if (pgkReason) {
      invalidPgkItems.push({ idx, no, reason: pgkReason });
    }

    const textReason = getQuestionTextQualityIssue(q, answers, subjectName);
    if (textReason) {
      invalidTextItems.push({ idx, no, reason: textReason });
    }

    const res = gradeQuestionAnswer({
      questionType: q.question_type,
      weight: w,
      answerKey: q.answer_key_json || {},
      studentAnswer: answers[q.id] || null,
    });
    if (res.needsManualGrading) {
      essayCount += 1;
    } else {
      totalObjCount += 1;
      totalObjWeight += w;
      earnedWeight += res.scoreAwarded;
      if (res.isCorrect) correctObjCount += 1;
    }
  }

  const scaledScore =
    totalAllWeight > 0
      ? Number(Math.min(100, (earnedWeight / totalAllWeight) * 100).toFixed(2))
      : 0;

  return {
    earnedWeight: Number(earnedWeight.toFixed(2)),
    totalObjWeight: Number(totalObjWeight.toFixed(2)),
    totalAllWeight: Number(totalAllWeight.toFixed(2)),
    correctObjCount,
    totalObjCount,
    essayCount,
    scaledScore,
    answeredCount,
    unansweredCount: Math.max(0, questions.length - answeredCount),
    flaggedCount,
    invalidPgkItems,
    invalidTextItems,
  };
}
