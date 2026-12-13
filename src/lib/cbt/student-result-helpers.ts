import { CBT_QUESTION_TYPE_LABELS, type CbtQuestionType } from '@/lib/cbt/types';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import { resolveSafeCbtRedirectPath } from '@/lib/cbt/login-helpers';
import { stripHtmlToPlainText } from '@/lib/security/rich-text';

export interface StudentResultItem {
  no: number;
  question_id: string;
  question_type: CbtQuestionType;
  content_html: string;
  options_json?: unknown;
  media_url?: string | null;
  weight: number;
  student_answer?: Record<string, unknown> | null;
  essay_canvas_url?: string | null;
  answer_key?: Record<string, unknown> | null;
  essay_rubric?: string | null;
  is_correct: boolean | null;
  score_awarded: number;
  grader_note: string | null;
}

export interface StudentResultExam {
  id?: string;
  title: string;
  subject_name: string;
  passing_grade: number;
}

export interface StudentResultAttempt {
  id: string;
  status: string;
  final_score: number;
  auto_score: number;
  essay_score: number;
  max_possible_score: number;
  submitted_at: string | null;
  essay_pending: boolean;
}

export interface StudentResultResponse {
  ok: boolean;
  policyHidden: boolean;
  canShowReview?: boolean;
  examTitle?: string;
  student?: {
    studentId?: string;
    fullName: string;
    classroomName: string | null;
    avatarUrl?: string | null;
    participantNumber?: string | null;
  };
  exam?: StudentResultExam;
  attempt?: StudentResultAttempt;
  items?: StudentResultItem[];
}

export type ResultItemStatusFilter = 'ALL' | 'CORRECT' | 'WRONG' | 'PENDING';
export type ResultQuestionTypeFilter = 'ALL' | CbtQuestionType;

export type StudentResultErrorKind =
  | 'UNAUTHORIZED'
  | 'IN_PROGRESS'
  | 'LOCKED'
  | 'DISQUALIFIED'
  | 'NOT_FOUND'
  | 'INVALID_ID'
  | 'RETRYABLE'
  | 'ERROR';

export interface StudentResultErrorResolution {
  kind: StudentResultErrorKind;
  message: string;
  examId?: string | null;
}

export interface ResultOutcomeBadge {
  kind: 'SEMENTARA' | 'TUNTAS' | 'BELUM_TUNTAS';
  label: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Membangun URL redirect ke `/cbt/login` dengan parameter `next` yang tervalidasi aman.
 */
export function buildResultLoginRedirectUrl(
  attemptId: string | null | undefined,
  expired: boolean
): string {
  const trimmed = typeof attemptId === 'string' ? attemptId.trim() : '';
  const candidate = isValidUuid(trimmed) ? `/cbt/hasil/${trimmed}` : '/cbt';
  const safeNext = resolveSafeCbtRedirectPath(candidate);
  const encodedNext = encodeURIComponent(safeNext);
  return expired
    ? `/cbt/login?reason=expired&next=${encodedNext}`
    : `/cbt/login?next=${encodedNext}`;
}

/**
 * Mengklasifikasikan respons error API hasil ujian siswa secara aman dan terstruktur.
 */
export function resolveStudentResultApiError(
  status: number,
  payload?: { error?: string; code?: string; examId?: string | null } | null,
  fallback = 'Gagal memuat hasil ujian CBT.'
): StudentResultErrorResolution {
  const serverMsg = typeof payload?.error === 'string' ? payload.error.trim() : '';
  const safeExamId =
    typeof payload?.examId === 'string' && isValidUuid(payload.examId)
      ? payload.examId.trim()
      : null;

  if (status === 401) {
    return {
      kind: 'UNAUTHORIZED',
      message: serverMsg || 'Sesi CBT Anda telah berakhir. Silakan login kembali.',
    };
  }

  if (payload?.code === 'ATTEMPT_IN_PROGRESS') {
    return {
      kind: 'IN_PROGRESS',
      message:
        serverMsg ||
        'Ujian masih berlangsung. Selesaikan dan kumpulkan ujian terlebih dahulu untuk melihat hasil.',
      examId: safeExamId,
    };
  }

  if (payload?.code === 'ATTEMPT_LOCKED') {
    return {
      kind: 'LOCKED',
      message:
        serverMsg ||
        'Sesi ujian Anda sedang terkunci. Hubungi Pengawas Ruang untuk membuka kunci dan menyelesaikan ujian.',
      examId: safeExamId,
    };
  }

  if (payload?.code === 'ATTEMPT_DISQUALIFIED') {
    return {
      kind: 'DISQUALIFIED',
      message:
        serverMsg ||
        'Sesi ujian ini telah didiskualifikasi. Hasil tidak tersedia untuk ditampilkan.',
    };
  }

  if (status === 400) {
    return {
      kind: 'INVALID_ID',
      message: serverMsg || 'ID hasil ujian tidak valid.',
    };
  }

  if (status === 404) {
    return {
      kind: 'NOT_FOUND',
      message: serverMsg || 'Data hasil ujian tidak ditemukan.',
    };
  }

  if (status === 429 || status >= 500) {
    return {
      kind: 'RETRYABLE',
      message: serverMsg || 'Server sedang mengalami gangguan sementara. Silakan coba lagi.',
    };
  }

  return {
    kind: 'ERROR',
    message: serverMsg || fallback,
  };
}

/**
 * Mengurutkan soal hasil ujian sesuai snapshot `question_order_json` saat pengerjaan,
 * lalu menambahkan soal lain yang belum tercatat di akhir urutan agar tidak ada yang hilang.
 */
export function orderQuestionsForAttempt<T extends { id: string }>(
  questions: readonly T[],
  questionOrderJson: unknown
): T[] {
  if (!Array.isArray(questionOrderJson) || questionOrderJson.length === 0) {
    return [...questions];
  }

  const byId = new Map(questions.map((q) => [q.id, q]));
  const ordered: T[] = [];
  const seen = new Set<string>();

  for (const rawId of questionOrderJson) {
    if (typeof rawId !== 'string') continue;
    const item = byId.get(rawId);
    if (item && !seen.has(item.id)) {
      ordered.push(item);
      seen.add(item.id);
    }
  }

  for (const q of questions) {
    if (!seen.has(q.id)) {
      ordered.push(q);
      seen.add(q.id);
    }
  }

  return ordered;
}

/**
 * Memformat kunci jawaban menjadi teks polos aman (karakter matematika seperti `<` / `>` tetap utuh).
 */
export function formatReviewKeyPlain(
  type: CbtQuestionType,
  key: Record<string, unknown> | null | undefined
): string {
  if (!isPlainRecord(key)) return '-';

  if (type === 'PG') {
    const id = typeof key.correctOptionId === 'string' ? key.correctOptionId.trim() : '';
    return id ? `Opsi ${id}` : '-';
  }

  if (type === 'PG_KOMPLEKS') {
    const ids = Array.isArray(key.correctOptionIds)
      ? key.correctOptionIds
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
      : [];
    return ids.length > 0 ? `Opsi ${ids.join(', ')}` : '-';
  }

  if (type === 'BENAR_SALAH') {
    if (!isPlainRecord(key.statements)) return '-';
    const entries = Object.entries(key.statements);
    if (entries.length === 0) return '-';
    return entries
      .map(([k, v]) => `${k}: ${v === true ? 'Benar' : v === false ? 'Salah' : '-'}`)
      .join(' · ');
  }

  if (type === 'MENJODOHKAN') {
    if (!isPlainRecord(key.pairs)) return '-';
    const entries = Object.entries(key.pairs);
    if (entries.length === 0) return '-';
    return entries
      .map(([k, v]) => {
        const rightText = typeof v === 'string' ? stripHtmlToPlainText(v).trim() : '';
        return `${k} → ${rightText || '-'}`;
      })
      .join(' · ');
  }

  if (type === 'ISIAN_SINGKAT') {
    if (Array.isArray(key.blanks) && key.blanks.length > 0) {
      const parts = key.blanks
        .map((rawBlank, idx) => {
          if (!isPlainRecord(rawBlank)) return '';
          const label =
            typeof rawBlank.label === 'string' && rawBlank.label.trim()
              ? rawBlank.label.trim()
              : `Isian ${idx + 1}`;
          const accepted = Array.isArray(rawBlank.acceptedAnswers)
            ? rawBlank.acceptedAnswers
                .map((x) => (typeof x === 'string' ? x.trim() : String(x ?? '').trim()))
                .filter(Boolean)
            : [];
          return `${label}: ${accepted.length > 0 ? accepted.join(' / ') : '-'}`;
        })
        .filter(Boolean);
      return parts.length > 0 ? parts.join(' | ') : '-';
    }

    const acc = Array.isArray(key.acceptedAnswers)
      ? key.acceptedAnswers
          .map((x) => (typeof x === 'string' ? x.trim() : String(x ?? '').trim()))
          .filter(Boolean)
      : [];
    return acc.length > 0 ? acc.join(' / ') : '-';
  }

  return '-';
}

/**
 * Memformat jawaban peserta menjadi teks polos aman untuk panel pembahasan.
 */
export function formatStudentAnswerPlain(
  type: CbtQuestionType,
  answer: Record<string, unknown> | null | undefined
): string {
  if (!isPlainRecord(answer)) return 'Tidak dijawab';

  if (type === 'PG') {
    const selectedId =
      typeof answer.selectedOptionId === 'string' ? answer.selectedOptionId.trim() : '';
    return selectedId ? `Opsi ${selectedId}` : 'Tidak dijawab';
  }

  if (type === 'PG_KOMPLEKS') {
    const ids = Array.isArray(answer.selectedOptionIds)
      ? answer.selectedOptionIds
          .map((item) => (typeof item === 'string' ? item.trim() : ''))
          .filter(Boolean)
      : [];
    return ids.length > 0 ? `Opsi ${ids.join(', ')}` : 'Tidak dijawab';
  }

  if (type === 'BENAR_SALAH') {
    if (!isPlainRecord(answer.statements)) return 'Tidak dijawab';
    const entries = Object.entries(answer.statements);
    if (entries.length === 0) return 'Tidak dijawab';
    return entries
      .map(([k, v]) => `${k}: ${v === true ? 'Benar' : v === false ? 'Salah' : '-'}`)
      .join(' · ');
  }

  if (type === 'MENJODOHKAN') {
    if (!isPlainRecord(answer.pairs)) return 'Tidak dijawab';
    const entries = Object.entries(answer.pairs);
    if (entries.length === 0) return 'Tidak dijawab';
    return entries
      .map(([k, v]) => {
        const rightText = typeof v === 'string' ? stripHtmlToPlainText(v).trim() : '';
        return `${k} → ${rightText || '-'}`;
      })
      .join(' · ');
  }

  if (type === 'ISIAN_SINGKAT') {
    if (isPlainRecord(answer.blanks)) {
      const entries = Object.entries(answer.blanks);
      if (entries.length > 0) {
        const parts = entries.map(
          ([k, v], idx) =>
            `Isian ${idx + 1} (${k}): ${String(v ?? '').trim() || '(Kosong)'}`
        );
        return parts.join(' | ');
      }
    }
    const text = typeof answer.text === 'string' ? answer.text.trim() : '';
    return text || 'Tidak dijawab';
  }

  if (type === 'ESAI') {
    const text = typeof answer.text === 'string' ? answer.text.trim() : '';
    return text || 'Tidak dijawab';
  }

  return 'Tidak dijawab';
}

export function getResultOutcomeBadge(
  attempt: Pick<StudentResultAttempt, 'final_score' | 'essay_pending'>,
  passingGrade: number
): ResultOutcomeBadge {
  if (attempt.essay_pending) {
    return {
      kind: 'SEMENTARA',
      label: 'Nilai Sementara (Esai Diproses)',
    };
  }
  const safeScore = Number.isFinite(attempt.final_score) ? attempt.final_score : 0;
  const safeKkm = Number.isFinite(passingGrade) ? passingGrade : 0;
  if (safeScore >= safeKkm) {
    return {
      kind: 'TUNTAS',
      label: 'Lulus / Tuntas KKM',
    };
  }
  return {
    kind: 'BELUM_TUNTAS',
    label: 'Belum Tuntas KKM',
  };
}

export function computeResultItemsSummary(items: readonly StudentResultItem[]): {
  total: number;
  correct: number;
  wrong: number;
  pending: number;
  totalWeight: number;
  totalAwarded: number;
  availableTypes: CbtQuestionType[];
} {
  let correct = 0;
  let wrong = 0;
  let pending = 0;
  let totalWeight = 0;
  let totalAwarded = 0;
  const typeSet = new Set<CbtQuestionType>();

  for (const item of items) {
    if (item.is_correct === true) correct += 1;
    else if (item.is_correct === false) wrong += 1;
    else pending += 1;

    totalWeight += Number(item.weight || 0);
    totalAwarded += Number(item.score_awarded || 0);
    typeSet.add(item.question_type);
  }

  return {
    total: items.length,
    correct,
    wrong,
    pending,
    totalWeight: Math.round(totalWeight * 100) / 100,
    totalAwarded: Math.round(totalAwarded * 100) / 100,
    availableTypes: Array.from(typeSet),
  };
}

export function filterResultItems(
  items: readonly StudentResultItem[],
  options: {
    statusFilter: ResultItemStatusFilter;
    typeFilter: ResultQuestionTypeFilter;
    searchQuery: string;
  }
): StudentResultItem[] {
  const q = options.searchQuery.trim().toLowerCase();

  return items.filter((item) => {
    if (options.statusFilter === 'CORRECT' && item.is_correct !== true) return false;
    if (options.statusFilter === 'WRONG' && item.is_correct !== false) return false;
    if (options.statusFilter === 'PENDING' && item.is_correct !== null) return false;

    if (options.typeFilter !== 'ALL' && item.question_type !== options.typeFilter) {
      return false;
    }

    if (!q) return true;

    const noText = `#${item.no}`;
    const stemPlain = stripHtmlToPlainText(item.content_html).toLowerCase();
    const notePlain = (item.grader_note || '').toLowerCase();
    const typeLabel = (CBT_QUESTION_TYPE_LABELS[item.question_type] || '').toLowerCase();

    return (
      noText.includes(q) ||
      String(item.no) === q ||
      stemPlain.includes(q) ||
      notePlain.includes(q) ||
      typeLabel.includes(q)
    );
  });
}

export function paginateResultItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number
): {
  items: T[];
  currentPage: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
} {
  const safePageSize = Math.max(1, Math.floor(Number.isFinite(pageSize) ? pageSize : 10));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.min(
    totalPages,
    Math.max(1, Math.floor(Number.isFinite(page) ? page : 1))
  );
  const start = (currentPage - 1) * safePageSize;
  const sliced = items.slice(start, start + safePageSize);
  return {
    items: sliced,
    currentPage,
    totalPages,
    totalItems,
    startIndex: totalItems === 0 ? 0 : start + 1,
    endIndex: totalItems === 0 ? 0 : start + sliced.length,
  };
}
