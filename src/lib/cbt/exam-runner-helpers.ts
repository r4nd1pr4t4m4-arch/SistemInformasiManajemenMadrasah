import type { CbtAttemptSectionState, CbtQuestionType, CbtTimingMode } from '@/lib/cbt/types';
import { extractClozeBlanksFromOptions } from '@/lib/domain/cbt';
import { validatePgkSelection, validateStudentTextQuality } from '@/lib/cbt/answer-quality';
import { resolveSafeCbtRedirectPath } from '@/lib/cbt/login-helpers';

export interface ExamQuestion {
  id: string;
  question_type: CbtQuestionType;
  order_no: number;
  content_html: string;
  media_url: string | null;
  audio_url: string | null;
  options_json: unknown;
  right_order?: string[] | null;
  essay_min_chars: number;
  weight: number;
  max_audio_plays?: number;
}

export interface BroadcastNotif {
  id: string;
  message: string;
  sender_name: string;
  created_at: string;
}

export type OfflineQueueItem = {
  answer_json: Record<string, unknown>;
  is_flagged: boolean;
  essay_canvas_url: string | null;
  client_answered_at?: string;
};

export type NavigatorFilter = 'ALL' | 'UNANSWERED' | 'FLAGGED';

export type ExamDialogState =
  | null
  | { kind: 'SUBMIT_TOO_EARLY' }
  | { kind: 'ADVANCE_TOO_EARLY' }
  | { kind: 'PGK_INVALID'; items: Array<{ idx: number; no: number; reason: string }> }
  | { kind: 'TEXT_INVALID'; items: Array<{ idx: number; no: number; reason: string }> }
  | {
      kind: 'PARTIAL_ANSWER_CONFIRM';
      items: Array<{ idx: number; no: number; reason: string }>;
      nextAction: 'ADVANCE_SECTION' | 'SUBMIT';
    }
  | {
      kind: 'SHORT_ESSAY_CONFIRM';
      items: Array<{ idx: number; no: number }>;
      nextAction: 'ADVANCE_SECTION' | 'SUBMIT';
    }
  | { kind: 'ADVANCE_SECTION_CONFIRM'; nextSectionType: CbtQuestionType | null }
  | { kind: 'SUBMIT_CONFIRM' };

export type AttemptApiErrorResolution = {
  kind: 'UNAUTHORIZED' | 'DISQUALIFIED' | 'LOCKED' | 'SUBMITTED' | 'RETRYABLE' | 'ERROR';
  message: string;
  attemptId?: string;
};

export const MATH_SYMBOLS = [
  '²',
  '³',
  '√',
  'π',
  '±',
  '×',
  '÷',
  '≠',
  '≤',
  '≥',
  '≈',
  '∞',
  '°',
  'α',
  'β',
  'θ',
  '∑',
  '∫',
  '½',
  '¼',
  '¾',
] as const;

export const FONT_SIZE_KEY = 'simms_cbt_exam_font_level';
export const SEPIA_MODE_KEY = 'simms_cbt_exam_sepia_mode';
export const FONT_SIZE_CLASSES = [
  'text-xs sm:text-sm',
  'text-sm sm:text-base',
  'text-base sm:text-lg',
  'text-lg sm:text-xl',
] as const;

export const RICH_TEXT_SAFE_CLASSES =
  'rich-text-content min-w-0 break-words [overflow-wrap:anywhere] [&_.katex-display]:overflow-x-auto [&_.katex-display]:max-w-full [&_.katex-display]:py-1 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_img]:max-w-full [&_img]:h-auto';

export const MAX_CANVAS_DATA_URL_LENGTH = 1_800_000;

function getBrowserLocalStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null) {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readOfflineQueue(
  attemptId: string,
  storage?: Pick<Storage, 'getItem'> | null
): Record<string, OfflineQueueItem> {
  if (!attemptId) return {};
  try {
    const store = getBrowserLocalStorage(
      storage as Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined
    );
    if (!store) return {};
    const raw = store.getItem(`simms_cbt_offline_queue_${attemptId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, OfflineQueueItem> = {};
    for (const [qid, item] of Object.entries(parsed as Record<string, unknown>)) {
      if (!qid || !item || typeof item !== 'object' || Array.isArray(item)) continue;
      const obj = item as Record<string, unknown>;
      if (!obj.answer_json || typeof obj.answer_json !== 'object' || Array.isArray(obj.answer_json)) {
        continue;
      }
      clean[qid] = {
        answer_json: obj.answer_json as Record<string, unknown>,
        is_flagged: Boolean(obj.is_flagged),
        essay_canvas_url: typeof obj.essay_canvas_url === 'string' ? obj.essay_canvas_url : null,
        client_answered_at:
          typeof obj.client_answered_at === 'string' ? obj.client_answered_at : undefined,
      };
    }
    return clean;
  } catch {
    return {};
  }
}

export function writeOfflineQueue(
  attemptId: string,
  queue: Record<string, OfflineQueueItem>,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  if (!attemptId) return;
  try {
    const store = getBrowserLocalStorage(
      storage as Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined
    );
    if (!store) return;
    const key = `simms_cbt_offline_queue_${attemptId}`;
    if (Object.keys(queue).length === 0) {
      store.removeItem(key);
    } else {
      store.setItem(key, JSON.stringify(queue));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function readExamDisplayPrefs(
  storage?: Pick<Storage, 'getItem'> | null
): { fontLevel: number; sepiaMode: boolean } {
  try {
    const store = getBrowserLocalStorage(
      storage as Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined
    );
    if (!store) return { fontLevel: 1, sepiaMode: false };
    const rawFont = store.getItem(FONT_SIZE_KEY);
    const savedFont = rawFont === null ? NaN : Number(rawFont);
    const fontLevel =
      Number.isFinite(savedFont) && savedFont >= 0 && savedFont < FONT_SIZE_CLASSES.length
        ? Math.floor(savedFont)
        : 1;
    const sepiaMode = store.getItem(SEPIA_MODE_KEY) === '1';
    return { fontLevel, sepiaMode };
  } catch {
    return { fontLevel: 1, sepiaMode: false };
  }
}

export function writeExamFontLevel(
  level: number,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = getBrowserLocalStorage(
      storage as Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined
    );
    if (!store) return;
    const clamped = Math.max(0, Math.min(FONT_SIZE_CLASSES.length - 1, Math.floor(level)));
    store.setItem(FONT_SIZE_KEY, String(clamped));
  } catch {
    // ignore
  }
}

export function writeExamSepiaMode(
  enabled: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store = getBrowserLocalStorage(
      storage as Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined
    );
    if (!store) return;
    store.setItem(SEPIA_MODE_KEY, enabled ? '1' : '0');
  } catch {
    // ignore
  }
}

export function buildExamLoginRedirectUrl(nextPath: string, expired: boolean): string {
  const safeNext = resolveSafeCbtRedirectPath(nextPath);
  const encodedNext = encodeURIComponent(safeNext);
  return expired
    ? `/cbt/login?reason=expired&next=${encodedNext}`
    : `/cbt/login?next=${encodedNext}`;
}

export function isValidCanvasDataUrl(value: string | null | undefined): boolean {
  if (value === null || value === undefined || value === '') return true;
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (trimmed.length > MAX_CANVAS_DATA_URL_LENGTH) return false;
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('/api/cbt/media/proxy?')) {
    return true;
  }
  if (trimmed.startsWith('cbt-images/') && !trimmed.includes('..')) {
    return true;
  }
  return false;
}

export function formatTimer(sec: number): string {
  const s = Number.isFinite(sec) ? Math.max(0, Math.floor(sec)) : 0;
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

export function shouldTriggerFiveMinuteWarning(params: {
  effectiveRemainingSec: number;
  timingMode: CbtTimingMode;
  activeSectionBaseSec?: number | null;
  examDurationMinutes?: number | null;
  alreadyWarned5m: boolean;
}): boolean {
  if (params.alreadyWarned5m) return false;
  if (params.effectiveRemainingSec > 300 || params.effectiveRemainingSec <= 60) {
    return false;
  }
  const activeBaseSec =
    params.timingMode === 'PER_TYPE' &&
    typeof params.activeSectionBaseSec === 'number' &&
    Number.isFinite(params.activeSectionBaseSec) &&
    params.activeSectionBaseSec > 0
      ? params.activeSectionBaseSec
      : typeof params.examDurationMinutes === 'number' &&
        Number.isFinite(params.examDurationMinutes) &&
        params.examDurationMinutes > 0
      ? params.examDurationMinutes * 60
      : 3600;
  return activeBaseSec > 360;
}

export function isQuestionAnswered(
  q: ExamQuestion,
  answers: Record<string, Record<string, unknown>>,
  canvasDataUrls: Record<string, string>
): boolean {
  const a = answers[q.id];
  if (!a) {
    return q.question_type === 'ESAI' && Boolean(canvasDataUrls[q.id]);
  }
  if (q.question_type === 'PG') return Boolean(a.selectedOptionId);
  if (q.question_type === 'PG_KOMPLEKS') {
    return Array.isArray(a.selectedOptionIds) && a.selectedOptionIds.length > 0;
  }
  if (q.question_type === 'BENAR_SALAH') {
    return Boolean(a.statements && Object.keys(a.statements as Record<string, unknown>).length > 0);
  }
  if (q.question_type === 'MENJODOHKAN') {
    return Boolean(a.pairs && Object.keys(a.pairs as Record<string, unknown>).length > 0);
  }
  if (q.question_type === 'ISIAN_SINGKAT') {
    const blanks = extractClozeBlanksFromOptions(q.options_json);
    if (blanks.length > 0) {
      const bMap = (a.blanks || {}) as Record<string, unknown>;
      return Object.values(bMap).some((v) => Boolean(String(v || '').trim()));
    }
    return Boolean(String(a.text || '').trim());
  }
  if (q.question_type === 'ESAI') {
    return Boolean(String(a.text || '').trim()) || Boolean(canvasDataUrls[q.id]);
  }
  return false;
}

export function getQuestionTextQualityIssue(
  q: ExamQuestion,
  answers: Record<string, Record<string, unknown>>,
  examSubjectName: string | null
): string | null {
  const a = answers[q.id];
  if (!a) return null;
  if (q.question_type === 'ISIAN_SINGKAT') {
    const blanks = extractClozeBlanksFromOptions(q.options_json);
    if (blanks.length > 0) {
      const bMap = (a.blanks || {}) as Record<string, string>;
      for (let i = 0; i < blanks.length; i += 1) {
        const b = blanks[i];
        const val = String(bMap[b.id] || '').trim();
        if (!val) continue;
        const res = validateStudentTextQuality({
          text: val,
          questionType: 'ISIAN_SINGKAT',
          subjectName: examSubjectName,
        });
        if (!res.valid) {
          return `${b.label || `Isian ${i + 1}`}: ${res.reason}`;
        }
      }
      return null;
    }
    const txt = String(a.text || '').trim();
    if (!txt) return null;
    const res = validateStudentTextQuality({
      text: txt,
      questionType: 'ISIAN_SINGKAT',
      subjectName: examSubjectName,
    });
    return res.valid ? null : res.reason;
  }
  if (q.question_type === 'ESAI') {
    const txt = String(a.text || '').trim();
    if (!txt) return null;
    const res = validateStudentTextQuality({
      text: txt,
      questionType: 'ESAI',
      subjectName: examSubjectName,
    });
    return res.valid ? null : res.reason;
  }
  return null;
}

export function getQuestionPgkIssue(
  q: ExamQuestion,
  answers: Record<string, Record<string, unknown>>
): string | null {
  if (q.question_type !== 'PG_KOMPLEKS' || !Array.isArray(q.options_json)) return null;
  const a = answers[q.id];
  const selectedIds = Array.isArray(a?.selectedOptionIds)
    ? (a.selectedOptionIds as string[])
    : [];
  const res = validatePgkSelection(selectedIds, q.options_json.length);
  return res.valid ? null : res.reason;
}

export function getPartialAnswerIssue(
  q: ExamQuestion,
  answers: Record<string, Record<string, unknown>>
): string | null {
  const a = answers[q.id];
  if (!a) return null;

  if (q.question_type === 'BENAR_SALAH' && Array.isArray(q.options_json)) {
    const statements = q.options_json as Array<{ id: string }>;
    const total = statements.length;
    if (total <= 1) return null;
    const stmts = (a.statements || {}) as Record<string, unknown>;
    const filled = statements.filter((s) => typeof stmts[s.id] === 'boolean').length;
    if (filled > 0 && filled < total) {
      return `Baru ${filled} dari ${total} pernyataan diisi.`;
    }
    return null;
  }

  if (q.question_type === 'MENJODOHKAN' && Array.isArray(q.options_json)) {
    const leftItems = (q.options_json as Array<{ id: string; isDistractor?: boolean }>).filter(
      (item) => !item.isDistractor
    );
    const total = leftItems.length;
    if (total <= 1) return null;
    const pairs = (a.pairs || {}) as Record<string, string>;
    const matched = leftItems.filter((item) => Boolean(pairs[item.id])).length;
    if (matched > 0 && matched < total) {
      return `Baru ${matched} dari ${total} pasangan dijodohkan.`;
    }
    return null;
  }

  if (q.question_type === 'ISIAN_SINGKAT') {
    const blanks = extractClozeBlanksFromOptions(q.options_json);
    if (blanks.length > 1) {
      const bMap = (a.blanks || {}) as Record<string, string>;
      const filled = blanks.filter((b) => Boolean(String(bMap[b.id] || '').trim())).length;
      if (filled > 0 && filled < blanks.length) {
        return `Baru ${filled} dari ${blanks.length} kotak isian diisi.`;
      }
    }
  }

  return null;
}

export function getScopedQuestionsWithIndices(
  questions: readonly ExamQuestion[],
  timingMode: CbtTimingMode,
  activeSectionType: CbtQuestionType | null
): Array<{ q: ExamQuestion; idx: number; no: number }> {
  return questions
    .map((q, idx) => ({ q, idx, no: idx + 1 }))
    .filter(({ q }) =>
      timingMode === 'PER_TYPE' && activeSectionType ? q.question_type === activeSectionType : true
    );
}

export function getShortEssaysInScope(
  scopedQuestions: ReadonlyArray<{ q: ExamQuestion; idx: number; no: number }>,
  answers: Record<string, Record<string, unknown>>,
  canvasDataUrls: Record<string, string>
): Array<{ idx: number; no: number }> {
  return scopedQuestions
    .filter(({ q }) => {
      if (q.question_type !== 'ESAI' || q.essay_min_chars <= 0) return false;
      if (canvasDataUrls[q.id]) return false;
      const len = String(answers[q.id]?.text || '').trim().length;
      return len < q.essay_min_chars;
    })
    .map(({ idx, no }) => ({ idx, no }));
}

export function computeExamProgress(
  questions: readonly ExamQuestion[],
  answers: Record<string, Record<string, unknown>>,
  flags: Record<string, boolean>,
  canvasDataUrls: Record<string, string>
): { total: number; answered: number; unanswered: number; flagged: number; percent: number } {
  const total = questions.length;
  let answered = 0;
  let flagged = 0;
  for (const q of questions) {
    if (isQuestionAnswered(q, answers, canvasDataUrls)) answered += 1;
    if (flags[q.id]) flagged += 1;
  }
  const unanswered = Math.max(0, total - answered);
  const percent = total > 0 ? Math.round((answered / total) * 100) : 0;
  return { total, answered, unanswered, flagged, percent };
}

export function filterNavigatorIndices<T extends { q: ExamQuestion; idx: number }>(
  items: readonly T[],
  filter: NavigatorFilter,
  answers: Record<string, Record<string, unknown>>,
  flags: Record<string, boolean>,
  canvasDataUrls: Record<string, string>
): T[] {
  if (filter === 'ALL') return [...items];
  if (filter === 'FLAGGED') {
    return items.filter(({ q }) => Boolean(flags[q.id]));
  }
  return items.filter(({ q }) => !isQuestionAnswered(q, answers, canvasDataUrls));
}

export function shouldDropOfflineQueueItem(
  status: number,
  body?: { ok?: boolean; status?: string; error?: string } | null
): boolean {
  if (status >= 200 && status < 300) {
    return body?.ok !== false;
  }
  if (status === 400 || status === 404 || status === 409) {
    return true;
  }
  // Pertahankan antrean untuk 401 (sesi habis / perlu login ulang), 403, 429, dan 5xx
  return false;
}

export function resolveAttemptApiError(
  status: number,
  payload?: {
    error?: string;
    locked?: boolean;
    disqualified?: boolean;
    submitted?: boolean;
    attemptId?: string;
    status?: string;
  } | null,
  fallback = 'Terjadi kesalahan pada sesi ujian.'
): AttemptApiErrorResolution {
  const serverMsg = typeof payload?.error === 'string' ? payload.error.trim() : '';

  if (status === 401) {
    return {
      kind: 'UNAUTHORIZED',
      message: serverMsg || 'Sesi CBT Anda telah berakhir atau digantikan. Silakan login ulang.',
    };
  }

  if (payload?.disqualified || payload?.status === 'DISQUALIFIED') {
    return {
      kind: 'DISQUALIFIED',
      message:
        serverMsg ||
        'Anda telah didiskualifikasi karena melebihi batas maksimal buka kunci (Unlock 3x). Hubungi Pengawas.',
    };
  }

  if (payload?.locked || payload?.status === 'LOCKED') {
    return {
      kind: 'LOCKED',
      message:
        serverMsg ||
        'Akses ujian Anda terkunci karena pelanggaran. Silakan lapor kepada Pengawas Ruang untuk membuka kunci (Unlock).',
    };
  }

  if (payload?.submitted || payload?.status === 'SUBMITTED' || payload?.status === 'GRADED') {
    return {
      kind: 'SUBMITTED',
      message: serverMsg || 'Ujian ini sudah dikumpulkan.',
      attemptId: payload?.attemptId,
    };
  }

  if (status === 429 || status >= 500) {
    return {
      kind: 'RETRYABLE',
      message: serverMsg || 'Server sedang sibuk atau gangguan sementara. Silakan coba lagi.',
    };
  }

  return {
    kind: 'ERROR',
    message: serverMsg || fallback,
  };
}

export function resolveActiveSectionEntry(
  timingMode: CbtTimingMode,
  sectionState: CbtAttemptSectionState | null
) {
  if (timingMode !== 'PER_TYPE' || !sectionState) return null;
  return sectionState.sections[sectionState.current_index] || null;
}
