import type { CbtQuestionType } from '@/lib/cbt/types';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';

export interface NilaiExamOption {
  id: string;
  title: string;
  schedule_name?: string | null;
  grade_level?: string | null;
  subject_name?: string;
}

export interface AttemptResultRow {
  id: string;
  student_id: string;
  student_name: string;
  student_nis: string | null;
  classroom_name: string;
  status: string;
  auto_score: number;
  essay_score: number;
  final_score: number;
  essay_pending: boolean;
  synced_to_assessment_at: string | null;
  submitted_at: string | null;
}

export interface ResultSummary {
  totalAttempts: number;
  gradedCount: number;
  avg: number;
  highest: number;
  lowest: number;
  kkm: number;
  passedCount: number;
  passRate: number;
  pendingEssayCount: number;
}

export interface AnswerDetailRow {
  no: number;
  question_id: string;
  question_type: CbtQuestionType;
  content_html: string;
  options_json?: unknown;
  weight: number;
  essay_rubric: string | null;
  answer_json: Record<string, unknown> | null;
  essay_canvas_url: string | null;
  is_correct: boolean | null;
  score_awarded: number;
  ai_suggested_score?: number | null;
  ai_feedback?: string | null;
  grader_note: string | null;
}

export interface EssayByQuestionResponseRow {
  attempt_id: string;
  blind_code: string;
  student_name: string;
  classroom_name: string;
  answer_text: string;
  essay_canvas_url: string | null;
  score_awarded: number;
  grader_note: string;
}

export interface EssayByQuestionItem {
  no: number;
  question_id: string;
  order_no: number;
  content_html: string;
  weight: number;
  essay_rubric: string | null;
  responses: EssayByQuestionResponseRow[];
}

export interface EssayScoreDraft {
  score: number;
  note: string;
}

export type NilaiFilterStatus = 'ALL' | 'ESSAY_PENDING' | 'PASSED' | 'FAILED' | 'UNSYNCED';

/**
 * Memformat JSON jawaban siswa menjadi ringkasan teks yang bersih dan mudah dibaca guru.
 */
export function formatStudentAnswerSummary(
  questionType: CbtQuestionType,
  answerJson: Record<string, unknown> | null
): string {
  if (!answerJson) return '(Kosong)';

  if (questionType === 'PG') {
    const selectedId = String(answerJson.selectedOptionId || '').trim();
    return selectedId ? `Opsi ${selectedId}` : '(Belum menjawab)';
  }

  if (questionType === 'PG_KOMPLEKS') {
    const ids = Array.isArray(answerJson.selectedOptionIds)
      ? (answerJson.selectedOptionIds as unknown[]).map((x) => String(x).trim()).filter(Boolean)
      : [];
    return ids.length > 0 ? `Opsi ${ids.join(', ')}` : '(Belum menjawab)';
  }

  if (questionType === 'BENAR_SALAH') {
    const stMap =
      answerJson.statements && typeof answerJson.statements === 'object'
        ? (answerJson.statements as Record<string, unknown>)
        : {};
    const entries = Object.entries(stMap);
    if (entries.length === 0) return '(Belum menjawab)';
    return entries
      .map(
        ([k, v], idx) =>
          `#${idx + 1} (${k}): ${v === true ? 'Benar' : v === false ? 'Salah' : '—'}`
      )
      .join(' · ');
  }

  if (questionType === 'MENJODOHKAN') {
    const pairs =
      answerJson.pairs && typeof answerJson.pairs === 'object'
        ? (answerJson.pairs as Record<string, unknown>)
        : {};
    const entries = Object.entries(pairs);
    if (entries.length === 0) return '(Belum menjawab)';
    return entries.map(([left, right]) => `${left} → ${String(right || '—')}`).join(' · ');
  }

  if (questionType === 'ISIAN_SINGKAT') {
    const blanks =
      answerJson.blanks && typeof answerJson.blanks === 'object'
        ? (answerJson.blanks as Record<string, unknown>)
        : null;
    if (blanks && Object.keys(blanks).length > 0) {
      return Object.entries(blanks)
        .map(([k, v], idx) => `Isian #${idx + 1} (${k}): ${String(v ?? '').trim() || '(Kosong)'}`)
        .join(' · ');
    }
    const text = String(answerJson.text || '').trim();
    return text || '(Kosong)';
  }

  // ESAI
  const essayText = String(answerJson.text || '').trim();
  return essayText || '(Kosong)';
}

/**
 * Mengizinkan URL kanvas aman: Data URL gambar raster atau URL tervalidasi R2/Google Drive proxy.
 */
export function isSafeCanvasImageUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[a-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  const resolved = resolveCbtMediaUrl(trimmed, 'IMAGE');
  return resolved || null;
}

export function validateEssayScoreEntry(score: number, maxWeight: number): string | null {
  if (!Number.isFinite(score) || score < 0) {
    return 'Skor esai tidak boleh bernilai negatif atau tidak valid.';
  }
  if (score > maxWeight) {
    return `Skor esai (${score}) melebihi bobot maksimal soal (${maxWeight} poin).`;
  }
  return null;
}

export function filterAttemptResults(
  attempts: readonly AttemptResultRow[],
  filterStatus: NilaiFilterStatus,
  search: string,
  kkm: number
): AttemptResultRow[] {
  const q = search.trim().toLowerCase();
  return attempts.filter((a) => {
    if (filterStatus === 'ESSAY_PENDING' && !a.essay_pending) return false;
    if (filterStatus === 'PASSED' && a.final_score < kkm) return false;
    if (filterStatus === 'FAILED' && a.final_score >= kkm) return false;
    if (filterStatus === 'UNSYNCED' && Boolean(a.synced_to_assessment_at)) return false;
    if (!q) return true;
    return (
      a.student_name.toLowerCase().includes(q) ||
      (a.student_nis || '').toLowerCase().includes(q) ||
      a.classroom_name.toLowerCase().includes(q)
    );
  });
}

/**
 * Memastikan attempt hanya berstatus GRADED apabila seluruh soal esai pada ujian sudah dikoreksi.
 */
export function areAllEssayQuestionsGraded(
  essayQuestionIds: readonly string[],
  gradedQuestionIds: ReadonlySet<string>
): boolean {
  if (essayQuestionIds.length === 0) return true;
  return essayQuestionIds.every((id) => gradedQuestionIds.has(id));
}
