import type {
  CbtCognitiveLevel,
  CbtQuestionType,
  CbtTypeQuotas,
} from '@/lib/cbt/types';
import {
  sanitizeRichTextHtml,
  stripHtmlToPlainText,
} from '@/lib/security/rich-text';

export interface ExamOption {
  id: string;
  title: string;
  schedule_name?: string | null;
  grade_level?: string | null;
  subject_name?: string;
  classroom_names?: string[];
  question_count?: number;
  question_counts_by_type?: Record<string, number>;
  type_quotas?: CbtTypeQuotas;
  duration_minutes?: number;
  start_at?: string | null;
  semester?: string | null;
  academic_year_name?: string | null;
  author_name?: string | null;
  status?: string;
}

export interface BankSoalQuestionRow {
  id: string;
  exam_id: string;
  question_type: CbtQuestionType;
  order_no: number;
  content_html: string;
  media_url: string | null;
  audio_url: string | null;
  options_json: unknown;
  answer_key_json: Record<string, unknown>;
  essay_rubric: string | null;
  essay_min_chars: number;
  weight: number;
  is_required: boolean;
  is_imported_bank?: boolean;
  kd_tp?: string | null;
  cognitive_level?: CbtCognitiveLevel | null;
  max_audio_plays?: number;
}

export interface MasterQuestionRow {
  id: string;
  subject_id: string;
  grade_level: string;
  semester: string;
  question_type: CbtQuestionType;
  content_html: string;
  options_json?: unknown;
  default_weight: number;
  kd_tp?: string | null;
  cognitive_level?: CbtCognitiveLevel | null;
  usage_count: number;
  created_by_name?: string | null;
}

export type MasterQuotaSummary = Record<
  CbtQuestionType,
  { importedCount: number; maxImport: number | null; totalCount: number; maxTotal: number }
>;

export interface MediaAssetRow {
  id: string;
  asset_type: 'IMAGE' | 'AUDIO';
  title: string;
  file_url: string;
}

export interface PgOptionDraft {
  id: string;
  label: string;
  text: string;
  imageUrl?: string | null;
  audioUrl?: string | null;
}

export interface BsStatementDraft {
  id: string;
  text: string;
  correct: boolean;
  imageUrl?: string | null;
  audioUrl?: string | null;
}

export interface JodohPairDraft {
  id: string;
  left: string;
  right: string;
  isDistractor?: boolean;
  leftImageUrl?: string | null;
  leftAudioUrl?: string | null;
  rightImageUrl?: string | null;
  rightAudioUrl?: string | null;
}

export interface JodohDistractorDraft {
  id: string;
  right: string;
  rightImageUrl?: string | null;
  rightAudioUrl?: string | null;
}

export interface IsianBlankDraft {
  id: string;
  label: string;
  keys: string;
}

export interface ParsedExcelQuestionItem {
  question_type: 'PG' | 'PG_KOMPLEKS' | 'ISIAN_SINGKAT' | 'ESAI';
  content_html: string;
  options_json: unknown;
  answer_key_json: Record<string, unknown>;
  essay_rubric: string | null;
  essay_min_chars: number;
  weight: number;
  is_required: boolean;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidBankSoalUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

/**
 * Menyesuaikan kunci jawaban PG & PG_KOMPLEKS ketika opsi terakhir dihapus
 * agar tidak meninggalkan kunci jawaban yatim (orphaned key).
 */
export function sanitizePgKeysAfterOptionRemoval(
  remainingOptionIds: readonly string[],
  pgCorrect: string,
  pgkCorrect: readonly string[]
): { pgCorrect: string; pgkCorrect: string[] } {
  const validSet = new Set(remainingOptionIds.map((id) => id.toUpperCase()));
  const nextPg = validSet.has(pgCorrect.toUpperCase())
    ? remainingOptionIds.find((id) => id.toUpperCase() === pgCorrect.toUpperCase()) ||
      remainingOptionIds[0] ||
      'A'
    : remainingOptionIds[0] || 'A';

  const seen = new Set<string>();
  const nextPgk: string[] = [];
  for (const key of pgkCorrect) {
    const matched = remainingOptionIds.find((id) => id.toUpperCase() === key.toUpperCase());
    if (matched && !seen.has(matched.toUpperCase())) {
      seen.add(matched.toUpperCase());
      nextPgk.push(matched);
    }
  }
  if (nextPgk.length === 0 && remainingOptionIds.length > 0) {
    nextPgk.push(remainingOptionIds[0]);
  }
  return { pgCorrect: nextPg, pgkCorrect: nextPgk };
}

export type ManualQuestionValidationResult =
  | {
      ok: true;
      optionsJson: unknown;
      answerKeyJson: Record<string, unknown>;
      weight: number;
      essayMinChars: number;
      maxAudioPlays: number;
    }
  | { ok: false; error: string };

/**
 * Validasi payload soal manual untuk keenam tipe soal sebelum dikirim ke /api/cbt/questions.
 * Memastikan kunci jawaban PG/PG_KOMPLEKS menunjuk ke opsi yang benar-benar terisi.
 */
export function validateManualQuestionPayload(params: {
  qType: CbtQuestionType;
  weight: number;
  essayMinChars: number;
  maxAudioPlays: number;
  pgOptions: readonly PgOptionDraft[];
  pgCorrect: string;
  pgkCorrect: readonly string[];
  bsStatements: readonly BsStatementDraft[];
  jodohPairs: readonly JodohPairDraft[];
  jodohDistractors: readonly JodohDistractorDraft[];
  isianBlanks: readonly IsianBlankDraft[];
  cleanStemHtml: string;
}): ManualQuestionValidationResult {
  const parsedWeight = Number(params.weight);
  if (!Number.isFinite(parsedWeight) || parsedWeight < 0.1 || parsedWeight > 100) {
    return { ok: false, error: 'Bobot poin harus bernilai antara 0,1 hingga 100.' };
  }

  const parsedMinChars = Number(params.essayMinChars);
  if (!Number.isFinite(parsedMinChars) || parsedMinChars < 0) {
    return { ok: false, error: 'Minimal karakter esai tidak boleh bernilai negatif.' };
  }

  const normalizedAudioPlays = Number.isFinite(Number(params.maxAudioPlays))
    ? Math.max(0, Math.min(20, Math.floor(Number(params.maxAudioPlays))))
    : 0;

  if (params.qType === 'PG') {
    const cleanOpts = params.pgOptions
      .map((o) => ({
        id: o.id,
        label: o.label,
        text: sanitizeRichTextHtml(o.text, 'inline'),
        imageUrl: o.imageUrl || null,
        audioUrl: o.audioUrl || null,
      }))
      .filter((o) => Boolean(stripHtmlToPlainText(o.text) || o.imageUrl || o.audioUrl));

    if (cleanOpts.length < 2) {
      return {
        ok: false,
        error: 'Minimal 2 opsi jawaban (teks/gambar/audio) harus diisi.',
      };
    }

    const matchedKey = cleanOpts.find(
      (o) => o.id.toUpperCase() === params.pgCorrect.trim().toUpperCase()
    );
    if (!matchedKey) {
      return {
        ok: false,
        error: 'Kunci jawaban Pilihan Ganda harus menunjuk ke salah satu opsi yang terisi.',
      };
    }

    return {
      ok: true,
      optionsJson: cleanOpts,
      answerKeyJson: { correctOptionId: matchedKey.id },
      weight: parsedWeight,
      essayMinChars: Math.floor(parsedMinChars),
      maxAudioPlays: normalizedAudioPlays,
    };
  }

  if (params.qType === 'PG_KOMPLEKS') {
    const cleanOpts = params.pgOptions
      .map((o) => ({
        id: o.id,
        label: o.label,
        text: sanitizeRichTextHtml(o.text, 'inline'),
        imageUrl: o.imageUrl || null,
        audioUrl: o.audioUrl || null,
      }))
      .filter((o) => Boolean(stripHtmlToPlainText(o.text) || o.imageUrl || o.audioUrl));

    if (cleanOpts.length < 2) {
      return {
        ok: false,
        error: 'Minimal 2 opsi jawaban (teks/gambar/audio) harus diisi.',
      };
    }

    const validIds = new Set(cleanOpts.map((o) => o.id.toUpperCase()));
    const dedupKeys: string[] = [];
    const seenKeys = new Set<string>();
    for (const rawId of params.pgkCorrect) {
      const upper = rawId.trim().toUpperCase();
      if (!validIds.has(upper) || seenKeys.has(upper)) continue;
      seenKeys.add(upper);
      const matched = cleanOpts.find((o) => o.id.toUpperCase() === upper);
      if (matched) dedupKeys.push(matched.id);
    }

    if (dedupKeys.length === 0) {
      return {
        ok: false,
        error: 'Pilih minimal 1 kunci jawaban dari opsi yang terisi.',
      };
    }

    return {
      ok: true,
      optionsJson: cleanOpts,
      answerKeyJson: { correctOptionIds: dedupKeys },
      weight: parsedWeight,
      essayMinChars: Math.floor(parsedMinChars),
      maxAudioPlays: normalizedAudioPlays,
    };
  }

  if (params.qType === 'BENAR_SALAH') {
    const cleanSt = params.bsStatements
      .map((s) => ({
        id: s.id,
        text: sanitizeRichTextHtml(s.text, 'inline'),
        correct: s.correct,
        imageUrl: s.imageUrl || null,
        audioUrl: s.audioUrl || null,
      }))
      .filter((s) => Boolean(stripHtmlToPlainText(s.text) || s.imageUrl || s.audioUrl));

    if (cleanSt.length === 0) {
      return {
        ok: false,
        error: 'Minimal 1 pernyataan Benar/Salah harus diisi.',
      };
    }

    const keyMap: Record<string, boolean> = {};
    for (const s of cleanSt) keyMap[s.id] = s.correct;

    return {
      ok: true,
      optionsJson: cleanSt.map((s) => ({
        id: s.id,
        text: s.text,
        imageUrl: s.imageUrl,
        audioUrl: s.audioUrl,
      })),
      answerKeyJson: { statements: keyMap },
      weight: parsedWeight,
      essayMinChars: Math.floor(parsedMinChars),
      maxAudioPlays: normalizedAudioPlays,
    };
  }

  if (params.qType === 'MENJODOHKAN') {
    const cleanPairs = params.jodohPairs
      .map((p) => ({
        id: p.id,
        left: sanitizeRichTextHtml(p.left, 'inline'),
        right: sanitizeRichTextHtml(p.right, 'inline'),
        isDistractor: false,
        leftImageUrl: p.leftImageUrl || null,
        leftAudioUrl: p.leftAudioUrl || null,
        rightImageUrl: p.rightImageUrl || null,
        rightAudioUrl: p.rightAudioUrl || null,
      }))
      .filter(
        (p) =>
          Boolean(stripHtmlToPlainText(p.left) || p.leftImageUrl || p.leftAudioUrl) &&
          Boolean(stripHtmlToPlainText(p.right) || p.rightImageUrl || p.rightAudioUrl)
      );

    if (cleanPairs.length === 0) {
      return {
        ok: false,
        error: 'Minimal 1 pasangan Menjodohkan (sisi kiri dan kanan) wajib diisi.',
      };
    }

    const cleanDistractors = params.jodohDistractors
      .map((d, idx) => ({
        id: d.id || `D${idx + 1}`,
        left: '',
        right: sanitizeRichTextHtml(d.right, 'inline'),
        isDistractor: true,
        leftImageUrl: null,
        leftAudioUrl: null,
        rightImageUrl: d.rightImageUrl || null,
        rightAudioUrl: d.rightAudioUrl || null,
      }))
      .filter((d) => Boolean(stripHtmlToPlainText(d.right) || d.rightImageUrl || d.rightAudioUrl));

    const keyMap: Record<string, string> = {};
    for (const p of cleanPairs) {
      keyMap[p.id] = stripHtmlToPlainText(p.right) || p.id;
    }

    return {
      ok: true,
      optionsJson: [...cleanPairs, ...cleanDistractors],
      answerKeyJson: { pairs: keyMap },
      weight: parsedWeight,
      essayMinChars: Math.floor(parsedMinChars),
      maxAudioPlays: normalizedAudioPlays,
    };
  }

  if (params.qType === 'ISIAN_SINGKAT') {
    const parsedBlanks = params.isianBlanks
      .map((b, idx) => {
        const plainRaw = stripHtmlToPlainText(b.keys);
        const sep = plainRaw.includes('|') ? '|' : ';';
        const acc = plainRaw
          .split(sep)
          .map((s) => s.trim())
          .filter(Boolean);
        return {
          id: b.id || `B${idx + 1}`,
          label: b.label.trim() || `Isian ${idx + 1}`,
          acceptedAnswers: acc,
          acceptedAnswersHtml: sanitizeRichTextHtml(b.keys, 'inline'),
        };
      })
      .filter((b) => b.acceptedAnswers.length > 0);

    if (parsedBlanks.length === 0) {
      return {
        ok: false,
        error: 'Isi minimal 1 kunci jawaban isian singkat.',
      };
    }

    const usesClozeMarkers = /\{\{\s*[1-9]\d*\s*\}\}/.test(params.cleanStemHtml);
    if (parsedBlanks.length >= 2 || usesClozeMarkers) {
      return {
        ok: true,
        optionsJson: parsedBlanks.map((b) => ({ id: b.id, label: b.label })),
        answerKeyJson: { blanks: parsedBlanks },
        weight: parsedWeight,
        essayMinChars: Math.floor(parsedMinChars),
        maxAudioPlays: normalizedAudioPlays,
      };
    }

    return {
      ok: true,
      optionsJson: [],
      answerKeyJson: {
        acceptedAnswers: parsedBlanks[0].acceptedAnswers,
        acceptedAnswersHtml: parsedBlanks[0].acceptedAnswersHtml,
      },
      weight: parsedWeight,
      essayMinChars: Math.floor(parsedMinChars),
      maxAudioPlays: normalizedAudioPlays,
    };
  }

  // ESAI
  return {
    ok: true,
    optionsJson: [],
    answerKeyJson: {},
    weight: parsedWeight,
    essayMinChars: Math.floor(parsedMinChars),
    maxAudioPlays: normalizedAudioPlays,
  };
}

function escapePlainHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Mengonversi baris Excel (template Soal_CBT) menjadi item soal valid untuk BULK_INSERT.
 * Baris dengan tipe/opsi/kunci tidak valid akan dilewati dan dihitung pada `skippedCount`.
 */
export function parseExcelQuestionRows(rows: readonly Record<string, unknown>[]): {
  valid: ParsedExcelQuestionItem[];
  skippedCount: number;
} {
  const valid: ParsedExcelQuestionItem[] = [];
  let skippedCount = 0;

  for (const r of rows) {
    const tipeRaw = String(r.TIPE || 'PG').trim().toUpperCase();
    const qText = String(r.PERTANYAAN || '').trim();
    if (!qText) {
      skippedCount += 1;
      continue;
    }

    const rawWeight = Number(r.BOBOT);
    const defaultWeight = tipeRaw === 'ESAI' ? 5 : 2;
    const weightVal =
      Number.isFinite(rawWeight) && rawWeight >= 0.1
        ? Math.min(100, rawWeight)
        : defaultWeight;
    const contentHtml = `<p>${escapePlainHtml(qText)}</p>`;

    if (tipeRaw === 'ESAI') {
      const rubricRaw = String(r.RUBRIK || '').trim();
      valid.push({
        question_type: 'ESAI',
        content_html: contentHtml,
        options_json: [],
        answer_key_json: {},
        essay_rubric: rubricRaw ? `<p>${escapePlainHtml(rubricRaw)}</p>` : null,
        essay_min_chars: 0,
        weight: weightVal,
        is_required: true,
      });
      continue;
    }

    if (tipeRaw === 'ISIAN' || tipeRaw === 'ISIAN_SINGKAT') {
      const keys = String(r.KUNCI || '')
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      if (keys.length === 0) {
        skippedCount += 1;
        continue;
      }
      valid.push({
        question_type: 'ISIAN_SINGKAT',
        content_html: contentHtml,
        options_json: [],
        answer_key_json: { acceptedAnswers: keys },
        essay_rubric: null,
        essay_min_chars: 0,
        weight: weightVal,
        is_required: true,
      });
      continue;
    }

    const opts = ['A', 'B', 'C', 'D', 'E']
      .map((lbl) => {
        const rawOpt = String(r[`OPSI_${lbl}`] || '').trim();
        return {
          id: lbl,
          label: lbl,
          text: rawOpt ? escapePlainHtml(rawOpt) : '',
        };
      })
      .filter((o) => Boolean(o.text));

    if (opts.length < 2) {
      skippedCount += 1;
      continue;
    }

    const validOptIds = new Set(opts.map((o) => o.id));
    const kunci = String(r.KUNCI || '').trim().toUpperCase();

    if (tipeRaw === 'PGK' || tipeRaw === 'PG_KOMPLEKS') {
      const correctOptionIds = Array.from(
        new Set(kunci.split(/[,\s;]+/).map((k) => k.trim()).filter((k) => validOptIds.has(k)))
      );
      if (correctOptionIds.length === 0) {
        skippedCount += 1;
        continue;
      }
      valid.push({
        question_type: 'PG_KOMPLEKS',
        content_html: contentHtml,
        options_json: opts,
        answer_key_json: { correctOptionIds },
        essay_rubric: null,
        essay_min_chars: 0,
        weight: weightVal,
        is_required: true,
      });
      continue;
    }

    const singleKey = (kunci || opts[0]?.id || 'A').slice(0, 1);
    if (!validOptIds.has(singleKey)) {
      skippedCount += 1;
      continue;
    }

    valid.push({
      question_type: 'PG',
      content_html: contentHtml,
      options_json: opts,
      answer_key_json: { correctOptionId: singleKey },
      essay_rubric: null,
      essay_min_chars: 0,
      weight: weightVal,
      is_required: true,
    });
  }

  return { valid, skippedCount };
}

export function filterBankSoalQuestions(
  questions: readonly BankSoalQuestionRow[],
  filterType: 'ALL' | CbtQuestionType,
  search: string
): BankSoalQuestionRow[] {
  const q = search.trim().toLowerCase();
  return questions.filter((item) => {
    if (filterType !== 'ALL' && item.question_type !== filterType) return false;
    if (!q) return true;
    const stem = stripHtmlToPlainText(item.content_html).toLowerCase();
    const kd = (item.kd_tp || '').toLowerCase();
    return stem.includes(q) || kd.includes(q);
  });
}

export function paginateItems<T>(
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
  const safeSize = Math.max(1, Math.floor(pageSize));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
  const currentPage = Math.min(Math.max(1, Math.floor(page)), totalPages);
  const startIndex = (currentPage - 1) * safeSize;
  const endIndex = Math.min(startIndex + safeSize, totalItems);
  return {
    items: items.slice(startIndex, endIndex),
    currentPage,
    totalPages,
    totalItems,
    startIndex,
    endIndex,
  };
}
