import {
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
  type CbtAttemptSectionEntry,
  type CbtAttemptSectionState,
  type CbtQuestionType,
  type CbtShuffleConfig,
  type CbtTypeQuotas,
} from '@/lib/cbt/types';

export const CBT_MIN_DURATION_MINUTES = 2;
export const CBT_MAX_DURATION_MINUTES = 360;
export const CBT_MAX_UNLOCK_COUNT = 3;
export const CBT_UNLOCK_WAIT_GRACE_SECONDS = 120;
export const CBT_CRON_TIMEOUT_GRACE_SECONDS = 120;

export interface CbtOptionItem {
  id: string;
  label: string;
  text: string;
  imageUrl?: string | null;
  audioUrl?: string | null;
}

export interface CbtStatementItem {
  id: string;
  text: string;
  correct: boolean;
  imageUrl?: string | null;
  audioUrl?: string | null;
}

export interface CbtMatchingPair {
  id: string;
  left: string;
  right: string;
  /** True jika item ini adalah pilihan pengecoh (distractor) di sisi kanan tanpa pasangan kiri. */
  isDistractor?: boolean;
  leftImageUrl?: string | null;
  leftAudioUrl?: string | null;
  rightImageUrl?: string | null;
  rightAudioUrl?: string | null;
}

/**
 * Mengambil daftar kolom isian (Multiple Fill-in-the-Blanks / Cloze Test) dari `options_json`.
 * Mengembalikan array kosong jika soal adalah isian singkat tunggal (legacy / 1 kolom).
 */
export function extractClozeBlanksFromOptions(
  optionsJson: unknown
): Array<{ id: string; label: string }> {
  if (!Array.isArray(optionsJson) || optionsJson.length === 0) return [];
  return optionsJson
    .map((item, idx) => {
      if (!item || typeof item !== 'object') return null;
      const rec = item as Record<string, unknown>;
      const id = String(rec.id || `B${idx + 1}`).trim();
      if (!id) return null;
      const label = String(rec.label || `Isian ${idx + 1}`).trim();
      return { id, label };
    })
    .filter((x): x is { id: string; label: string } => Boolean(x));
}

const CLOZE_MARKER_GLOBAL_REGEX = /\{\{\s*([1-9]\d*)\s*\}\}/g;
const CLOZE_MARKER_TEST_REGEX = /\{\{\s*[1-9]\d*\s*\}\}/;
const LATEX_PROTECTED_REGEX =
  /(\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$(?:\\.|[^$\\])+\$)/g;
const HTML_SKIP_TAG_OPEN_REGEX = /^<(math|annotation|code|pre|script|style)(?:\s|>|\/)/i;
const HTML_SKIP_TAG_CLOSE_REGEX = /^<\/(math|annotation|code|pre|script|style)\s*>/i;

export type ClozeHtmlSegment =
  | { type: 'html'; content: string }
  | { type: 'marker'; num: number; raw: string };

/**
 * Memecah HTML yang sudah disanitasi menjadi segmen HTML dan penanda Cloze `{{n}}`,
 * dengan melewati tag/atribut HTML serta isi `<math>`, `<annotation>`, `<code>`, `<pre>`,
 * `<script>`, dan `<style>` agar rumus KaTeX/MathML (mis. `\frac{{1}}{{2}}`) tidak rusak.
 */
export function splitClozeHtmlSegments(html: string): ClozeHtmlSegment[] {
  if (!html) return [];
  if (!CLOZE_MARKER_TEST_REGEX.test(html)) {
    return [{ type: 'html', content: html }];
  }

  const tokens = html.split(/(<[^>]+>)/g);
  const segments: ClozeHtmlSegment[] = [];
  let htmlBuffer = '';
  let skipDepth = 0;

  const flushBuffer = () => {
    if (htmlBuffer) {
      segments.push({ type: 'html', content: htmlBuffer });
      htmlBuffer = '';
    }
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) continue;

    if (i % 2 === 1) {
      if (HTML_SKIP_TAG_OPEN_REGEX.test(token) && !/\/>\s*$/.test(token)) {
        skipDepth += 1;
      } else if (HTML_SKIP_TAG_CLOSE_REGEX.test(token) && skipDepth > 0) {
        skipDepth -= 1;
      }
      htmlBuffer += token;
      continue;
    }

    if (skipDepth > 0 || !CLOZE_MARKER_TEST_REGEX.test(token)) {
      htmlBuffer += token;
      continue;
    }

    const parts = token.split(/(\{\{\s*[1-9]\d*\s*\}\})/g);
    for (const part of parts) {
      if (!part) continue;
      const m = part.match(/^\{\{\s*([1-9]\d*)\s*\}\}$/);
      if (m) {
        flushBuffer();
        segments.push({ type: 'marker', num: Number(m[1]), raw: part });
      } else {
        htmlBuffer += part;
      }
    }
  }

  flushBuffer();
  return segments;
}

/**
 * Menentukan apakah penanda rumpang `{{n}}` perlu diberi nomor (`..... (1)`) saat ditampilkan.
 * Bernomor jika jumlah blank pada `options_json` > 1, atau terdapat lebih dari 1 nomor penanda
 * `{{n}}` unik pada teks soal (di luar segmen LaTeX).
 */
export function shouldNumberClozeMarkers(text: string, optionsJson?: unknown): boolean {
  if (extractClozeBlanksFromOptions(optionsJson).length > 1) {
    return true;
  }
  const uniqueNumbers = new Set<string>();
  const chunks = text.split(LATEX_PROTECTED_REGEX);
  for (let i = 0; i < chunks.length; i += 1) {
    if (i % 2 === 1 || !chunks[i]) continue;
    const re = new RegExp(CLOZE_MARKER_GLOBAL_REGEX.source, 'g');
    let match: RegExpExecArray | null;
    while ((match = re.exec(chunks[i])) !== null) {
      uniqueNumbers.add(match[1]);
      if (uniqueNumbers.size > 1) return true;
    }
  }
  return false;
}

/**
 * Mengubah penanda Cloze Test (`{{1}}`, `{{2}}`, ...) pada teks polos menjadi `.....`
 * (atau `..... (n)` bila jumlah rumpang > 1), sambil melindungi ekspresi LaTeX (`$...$`, `$$...$$`,
 * `\(...\)`, `\[...\]`). Hanya aktif untuk soal bertipe `ISIAN_SINGKAT`.
 */
export function formatClozePlainTextForDisplay(
  text: string,
  questionType?: string | null,
  optionsJson?: unknown
): string {
  if (!text || questionType !== 'ISIAN_SINGKAT' || !CLOZE_MARKER_TEST_REGEX.test(text)) {
    return text;
  }
  const numbered = shouldNumberClozeMarkers(text, optionsJson);
  const chunks = text.split(LATEX_PROTECTED_REGEX);
  return chunks
    .map((chunk, idx) => {
      if (idx % 2 === 1 || !CLOZE_MARKER_TEST_REGEX.test(chunk)) return chunk;
      return chunk.replace(CLOZE_MARKER_GLOBAL_REGEX, (_, num: string) =>
        numbered ? `..... (${num})` : '.....'
      );
    })
    .join('');
}

/**
 * Mengubah penanda Cloze Test (`{{1}}`, `{{2}}`, ...) pada HTML yang sudah disanitasi
 * (`prepareRichTextHtmlForRender`) menjadi elemen visual `.....` / `..... (n)`.
 * Aman terhadap atribut tag HTML, KaTeX/MathML (`<math>`, `<annotation>`), `<code>`/`<pre>`,
 * sintaks LaTeX pada tipe soal lain, serta arah teks Arab (RTL).
 */
export function formatClozeHtmlForDisplay(
  renderedHtml: string,
  questionType?: string | null,
  optionsJson?: unknown
): string {
  if (
    !renderedHtml ||
    questionType !== 'ISIAN_SINGKAT' ||
    !CLOZE_MARKER_TEST_REGEX.test(renderedHtml)
  ) {
    return renderedHtml;
  }
  const segments = splitClozeHtmlSegments(renderedHtml);
  const markerNums = new Set<number>();
  for (const seg of segments) {
    if (seg.type === 'marker') markerNums.add(seg.num);
  }
  if (markerNums.size === 0) return renderedHtml;

  const numbered =
    extractClozeBlanksFromOptions(optionsJson).length > 1 || markerNums.size > 1;

  return segments
    .map((seg) => {
      if (seg.type === 'html') return seg.content;
      const label = numbered ? `.....&nbsp;(${seg.num})` : '.....';
      return `<span dir="ltr" class="font-semibold text-slate-600 whitespace-nowrap">${label}</span>`;
    })
    .join('');
}

export const DEFAULT_CBT_TYPE_QUOTAS: CbtTypeQuotas = {
  PG: { enabled: true, max: 40, durationMinutes: 30, optionCount: 5, defaultWeight: 2 },
  PG_KOMPLEKS: { enabled: true, max: 15, durationMinutes: 15, optionCount: 5, defaultWeight: 3 },
  BENAR_SALAH: {
    enabled: true,
    max: 15,
    durationMinutes: 10,
    minStatements: 2,
    maxStatements: 5,
    defaultWeight: 2,
  },
  MENJODOHKAN: {
    enabled: true,
    max: 10,
    durationMinutes: 10,
    minPairs: 2,
    maxPairs: 6,
    minDistractors: 0,
    defaultWeight: 3,
  },
  ISIAN_SINGKAT: { enabled: true, max: 15, durationMinutes: 10, defaultWeight: 2 },
  ESAI: { enabled: true, max: 10, durationMinutes: 15, defaultWeight: 5 },
};

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/**
 * Menormalkan JSONB `type_quotas` dari DB menjadi struktur lengkap yang aman dipakai UI & validator.
 * Untuk tipe yang diaktifkan (`enabled: true`), kuota `max` wajib >= 1 dan `durationMinutes` >= 2.
 */
export function normalizeCbtTypeQuotas(raw: unknown): CbtTypeQuotas {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const result = {} as CbtTypeQuotas;

  for (const t of CBT_QUESTION_TYPE_ORDER) {
    const def = DEFAULT_CBT_TYPE_QUOTAS[t];
    const item = obj[t] && typeof obj[t] === 'object' ? (obj[t] as Record<string, unknown>) : {};
    const enabled = typeof item.enabled === 'boolean' ? item.enabled : true;
    const rawMax = Number(item.max);
    const max = enabled
      ? clampInt(Number.isFinite(rawMax) && rawMax >= 1 ? rawMax : def.max, def.max, 1, 200)
      : clampInt(item.max, 0, 0, 200);
    const durationMinutes = clampInt(
      item.durationMinutes,
      def.durationMinutes ?? 10,
      CBT_MIN_DURATION_MINUTES,
      CBT_MAX_DURATION_MINUTES
    );
    const defaultWeight =
      Number.isFinite(Number(item.defaultWeight)) && Number(item.defaultWeight) > 0
        ? Number(item.defaultWeight)
        : def.defaultWeight;

    if (t === 'PG' || t === 'PG_KOMPLEKS') {
      result[t] = {
        enabled,
        max,
        durationMinutes,
        optionCount: clampInt(item.optionCount, def.optionCount ?? 5, 2, 6),
        defaultWeight,
      };
    } else if (t === 'BENAR_SALAH') {
      const minSt = clampInt(item.minStatements, def.minStatements ?? 2, 1, 15);
      const maxSt = Math.max(minSt, clampInt(item.maxStatements, def.maxStatements ?? 5, 1, 15));
      result[t] = {
        enabled,
        max,
        durationMinutes,
        minStatements: minSt,
        maxStatements: maxSt,
        defaultWeight,
      };
    } else if (t === 'MENJODOHKAN') {
      const minP = clampInt(item.minPairs, def.minPairs ?? 2, 1, 15);
      const maxP = Math.max(minP, clampInt(item.maxPairs, def.maxPairs ?? 6, 1, 15));
      const minD = clampInt(item.minDistractors, def.minDistractors ?? 0, 0, 10);
      result[t] = {
        enabled,
        max,
        durationMinutes,
        minPairs: minP,
        maxPairs: maxP,
        minDistractors: minD,
        defaultWeight,
      };
    } else {
      result[t] = {
        enabled,
        max,
        durationMinutes,
        defaultWeight,
      };
    }
  }

  return result;
}

/**
 * Validasi ketat 1 soal terhadap aturan `type_quotas` jadwal ujian.
 * Mengembalikan pesan error (Bahasa Indonesia) jika melanggar, atau `null` jika valid.
 */
export function validateQuestionAgainstQuotas(params: {
  questionType: CbtQuestionType;
  optionsJson: unknown;
  typeQuotas: unknown;
  /** Jumlah soal tipe ini yang sudah ada (sebelum penambahan baru). */
  existingCountForType?: number;
  /** Jumlah soal baru yang akan ditambahkan untuk tipe ini (default 0 jika edit soal bertipe sama). */
  addingCount?: number;
}): string | null {
  const quotas = normalizeCbtTypeQuotas(params.typeQuotas);
  const rule = quotas[params.questionType];
  const label = CBT_QUESTION_TYPE_LABELS[params.questionType];

  if (!rule.enabled) {
    return `Tipe soal ${label} tidak diaktifkan pada jadwal ujian ini oleh Admin.`;
  }

  const adding = params.addingCount ?? 0;
  if (adding > 0) {
    const existing = params.existingCountForType ?? 0;
    if (existing + adding > rule.max) {
      return `Kuota maksimal soal tipe ${label} adalah ${rule.max} butir (saat ini sudah ${existing} butir).`;
    }
  }

  const opts = Array.isArray(params.optionsJson) ? params.optionsJson : [];

  if (params.questionType === 'PG' || params.questionType === 'PG_KOMPLEKS') {
    const maxOpt = rule.optionCount ?? 5;
    if (opts.length < 2) {
      return `Soal ${label} minimal memiliki 2 opsi jawaban.`;
    }
    if (opts.length > maxOpt) {
      return `Soal ${label} maksimal memiliki ${maxOpt} opsi jawaban sesuai aturan ujian (ditemukan ${opts.length} opsi).`;
    }
  } else if (params.questionType === 'BENAR_SALAH') {
    const minSt = rule.minStatements ?? 2;
    const maxSt = rule.maxStatements ?? 5;
    if (opts.length < minSt) {
      return `Soal ${label} minimal memiliki ${minSt} pernyataan (ditemukan ${opts.length}).`;
    }
    if (opts.length > maxSt) {
      return `Soal ${label} maksimal memiliki ${maxSt} pernyataan (ditemukan ${opts.length}).`;
    }
  } else if (params.questionType === 'MENJODOHKAN') {
    const items = opts as Array<{ isDistractor?: boolean }>;
    const realPairs = items.filter((p) => !p?.isDistractor);
    const distractors = items.filter((p) => Boolean(p?.isDistractor));
    const minP = rule.minPairs ?? 2;
    const maxP = rule.maxPairs ?? 6;
    const minD = rule.minDistractors ?? 0;

    if (realPairs.length < minP) {
      return `Soal ${label} minimal memiliki ${minP} pasangan (ditemukan ${realPairs.length}).`;
    }
    if (realPairs.length > maxP) {
      return `Soal ${label} maksimal memiliki ${maxP} pasangan (ditemukan ${realPairs.length}).`;
    }
    if (distractors.length < minD) {
      return `Soal ${label} wajib memiliki minimal ${minD} pilihan pengecoh di sisi kanan (ditemukan ${distractors.length}).`;
    }
  }

  return null;
}

/**
 * Menghitung batas maksimal soal per tipe yang boleh diimpor dari Bank Soal Induk (50% dari maks kuota tipe).
 * Mengembalikan `null` jika kuota maksimal tipe = 0 (tidak dibatasi di pengaturan jadwal ujian).
 */
export function getMasterBankImportLimit(
  questionType: CbtQuestionType,
  typeQuotas: unknown
): number | null {
  const quotas = normalizeCbtTypeQuotas(typeQuotas);
  const maxForType = quotas[questionType]?.max ?? 0;
  if (maxForType <= 0) return null;
  return Math.floor(maxForType * 0.5);
}

/**
 * Validasi ketat batas impor 50% dari Bank Soal Induk (atau salin lintas semester/tahun pelajaran) per tipe soal.
 */
export function validateMasterBankImportQuota(params: {
  questionType: CbtQuestionType;
  typeQuotas: unknown;
  existingImportedForType: number;
  addingImportedCount: number;
}): string | null {
  if (params.addingImportedCount <= 0) return null;
  const limit = getMasterBankImportLimit(params.questionType, params.typeQuotas);
  if (limit === null) return null;

  const label = CBT_QUESTION_TYPE_LABELS[params.questionType];
  if (params.existingImportedForType + params.addingImportedCount > limit) {
    return `Batas impor dari Bank Soal Induk untuk tipe ${label} maksimal 50% (${limit} butir). Saat ini sudah terpakai ${params.existingImportedForType} butir; sisanya wajib dibuat soal baru.`;
  }
  return null;
}

/**
 * Menentukan apakah salin soal antar ujian (`COPY_FROM_EXAM`) berada pada lingkup paralel yang sama
 * (tahun pelajaran, semester, mata pelajaran, dan tingkat kelas yang sama -> diizinkan hingga 100%).
 */
export function isSameScopeParallelExamCopy(params: {
  sourceAcademicYearId: string | null;
  targetAcademicYearId: string | null;
  sourceSemester: string | null;
  targetSemester: string | null;
  sourceSubjectId: string | null;
  targetSubjectId: string | null;
  sourceGradeLevels: readonly string[];
  targetGradeLevels: readonly string[];
}): boolean {
  if (!params.sourceAcademicYearId || !params.targetAcademicYearId) return false;
  if (params.sourceAcademicYearId !== params.targetAcademicYearId) return false;
  if (
    params.sourceSemester &&
    params.targetSemester &&
    params.sourceSemester.toUpperCase() !== params.targetSemester.toUpperCase()
  ) {
    return false;
  }
  if (!params.sourceSubjectId || params.sourceSubjectId !== params.targetSubjectId) return false;
  if (params.sourceGradeLevels.length === 0 || params.targetGradeLevels.length === 0) return false;

  const srcSet = new Set(params.sourceGradeLevels.map((g) => g.trim().toUpperCase()));
  return params.targetGradeLevels.some((g) => srcSet.has(g.trim().toUpperCase()));
}

export interface ParsedBatchQuestion {
  index: number;
  question_type: CbtQuestionType;
  content_html: string;
  media_url: string | null;
  audio_url: string | null;
  options_json: unknown;
  answer_key_json: Record<string, unknown>;
  essay_rubric: string | null;
  essay_min_chars: number;
  weight: number;
  is_required: boolean;
}

export interface BatchParseError {
  blockIndex: number;
  message: string;
  rawPreview: string;
}

export interface BatchParseResult {
  valid: ParsedBatchQuestion[];
  errors: BatchParseError[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Parser Batch Multi-Tipe Soal (mengadopsi fitur favorit aplikasi CBT GAS).
 * Blok dipisahkan oleh baris `---` atau tag tipe `[PG]`, `[PGK]`, `[BS]`, `[JODOH]`, `[ISIAN]`, `[ESAI]`.
 */
export function parseBatchQuestionsText(rawText: string): BatchParseResult {
  const valid: ParsedBatchQuestion[] = [];
  const errors: BatchParseError[] = [];

  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return { valid, errors };

  const blocks = normalized
    .split(/\n\s*---+\s*\n/g)
    .map((b) => b.trim())
    .filter(Boolean);

  blocks.forEach((block, idx) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) return;

    let qType: CbtQuestionType = 'PG';
    let startLine = 0;

    const firstHeader = lines[0].match(/^\[(PG|PGK|PG_KOMPLEKS|BS|BENAR_SALAH|JODOH|MENJODOHKAN|ISIAN|ISIAN_SINGKAT|ESAI)\]$/i);
    if (firstHeader) {
      const tag = firstHeader[1].toUpperCase();
      if (tag === 'PGK' || tag === 'PG_KOMPLEKS') qType = 'PG_KOMPLEKS';
      else if (tag === 'BS' || tag === 'BENAR_SALAH') qType = 'BENAR_SALAH';
      else if (tag === 'JODOH' || tag === 'MENJODOHKAN') qType = 'MENJODOHKAN';
      else if (tag === 'ISIAN' || tag === 'ISIAN_SINGKAT') qType = 'ISIAN_SINGKAT';
      else if (tag === 'ESAI') qType = 'ESAI';
      else qType = 'PG';
      startLine = 1;
    }

    const questionLines: string[] = [];
    const options: CbtOptionItem[] = [];
    const statements: CbtStatementItem[] = [];
    const pairs: CbtMatchingPair[] = [];
    const distractors: CbtMatchingPair[] = [];
    const numberedKeys: Array<{ num: number; val: string }> = [];
    let kunciRaw = '';
    let weight = qType === 'ESAI' ? 5 : 2;
    let rubric: string | null = null;
    let minChars = 0;
    let mediaUrl: string | null = null;
    let audioUrl: string | null = null;

    for (let i = startLine; i < lines.length; i += 1) {
      const line = lines[i];
      const numberedKeyMatch = line.match(/^(?:KUNCI|JAWABAN)\s*([1-9]\d*)\s*:\s*(.+)$/i);
      if (numberedKeyMatch) {
        numberedKeys.push({
          num: Number(numberedKeyMatch[1]),
          val: numberedKeyMatch[2].trim(),
        });
        continue;
      }
      const metaMatch = line.match(/^(KUNCI|JAWABAN|PENGECOH|BOBOT|RUBRIK|MINCHAR|GAMBAR|AUDIO)\s*:\s*(.*)$/i);
      if (metaMatch) {
        const key = metaMatch[1].toUpperCase();
        const val = metaMatch[2].trim();
        if (key === 'KUNCI' || key === 'JAWABAN') kunciRaw = val;
        else if (key === 'PENGECOH') {
          const items = val
            .split('|')
            .map((s) => s.trim())
            .filter(Boolean);
          for (const dText of items) {
            distractors.push({
              id: `D${distractors.length + 1}`,
              left: '',
              right: dText,
              isDistractor: true,
            });
          }
        } else if (key === 'BOBOT') {
          const n = Number(val);
          if (Number.isFinite(n) && n > 0) weight = n;
        } else if (key === 'RUBRIK') rubric = val || null;
        else if (key === 'MINCHAR') {
          const n = Number(val);
          if (Number.isFinite(n) && n >= 0) minChars = Math.floor(n);
        } else if (key === 'GAMBAR') mediaUrl = val || null;
        else if (key === 'AUDIO') audioUrl = val || null;
        continue;
      }

      if (qType === 'PG' || qType === 'PG_KOMPLEKS') {
        const optMatch = line.match(/^([A-F])[.)]\s+(.+)$/i);
        if (optMatch) {
          const lbl = optMatch[1].toUpperCase();
          options.push({ id: lbl, label: lbl, text: optMatch[2].trim() });
          continue;
        }
      } else if (qType === 'BENAR_SALAH') {
        const bsMatch = line.match(/^[-*\d.)]+\s*(.+?)\s*\|\s*(B|BENAR|TRUE|S|SALAH|FALSE)$/i);
        if (bsMatch) {
          const flag = bsMatch[2].toUpperCase();
          statements.push({
            id: `S${statements.length + 1}`,
            text: bsMatch[1].trim(),
            correct: flag === 'B' || flag === 'BENAR' || flag === 'TRUE',
          });
          continue;
        }
      } else if (qType === 'MENJODOHKAN') {
        const distMatch = line.match(/^[-*\d.)]*\s*~\s*(.+)$/);
        if (distMatch) {
          distractors.push({
            id: `D${distractors.length + 1}`,
            left: '',
            right: distMatch[1].trim(),
            isDistractor: true,
          });
          continue;
        }
        const pairMatch = line.match(/^[-*\d.)]*\s*(.+?)\s*(?:=>|<->|\|)\s*(.+)$/);
        if (pairMatch) {
          pairs.push({
            id: `P${pairs.length + 1}`,
            left: pairMatch[1].trim(),
            right: pairMatch[2].trim(),
          });
          continue;
        }
      }

      questionLines.push(line.replace(/^\d+[.)]\s+/, ''));
    }

    const questionText = questionLines.join('\n').trim();
    const preview = block.slice(0, 90);

    if (!questionText) {
      errors.push({ blockIndex: idx + 1, message: 'Teks pertanyaan kosong.', rawPreview: preview });
      return;
    }

    const contentHtml = `<p>${escapeHtml(questionText).replace(/\n/g, '<br/>')}</p>`;

    if (qType === 'PG') {
      if (options.length < 2) {
        errors.push({ blockIndex: idx + 1, message: 'Soal PG minimal memiliki 2 opsi (A, B, ...).', rawPreview: preview });
        return;
      }
      const key = kunciRaw.toUpperCase().replace(/[^A-F]/g, '').slice(0, 1);
      if (!key || !options.some((o) => o.id === key)) {
        errors.push({ blockIndex: idx + 1, message: 'KUNCI PG tidak valid atau tidak sesuai opsi.', rawPreview: preview });
        return;
      }
      valid.push({
        index: idx + 1,
        question_type: 'PG',
        content_html: contentHtml,
        media_url: mediaUrl,
        audio_url: audioUrl,
        options_json: options,
        answer_key_json: { correctOptionId: key },
        essay_rubric: null,
        essay_min_chars: 0,
        weight,
        is_required: true,
      });
      return;
    }

    if (qType === 'PG_KOMPLEKS') {
      if (options.length < 2) {
        errors.push({ blockIndex: idx + 1, message: 'PG Kompleks minimal memiliki 2 opsi.', rawPreview: preview });
        return;
      }
      const keys = kunciRaw
        .toUpperCase()
        .split(/[,\s;]+/)
        .map((k) => k.trim())
        .filter((k) => options.some((o) => o.id === k));
      const uniqueKeys = Array.from(new Set(keys));
      if (uniqueKeys.length === 0) {
        errors.push({ blockIndex: idx + 1, message: 'KUNCI PG Kompleks harus berisi minimal 1 huruf opsi (contoh: A, C).', rawPreview: preview });
        return;
      }
      valid.push({
        index: idx + 1,
        question_type: 'PG_KOMPLEKS',
        content_html: contentHtml,
        media_url: mediaUrl,
        audio_url: audioUrl,
        options_json: options,
        answer_key_json: { correctOptionIds: uniqueKeys },
        essay_rubric: null,
        essay_min_chars: 0,
        weight,
        is_required: true,
      });
      return;
    }

    if (qType === 'BENAR_SALAH') {
      if (statements.length < 1) {
        errors.push({ blockIndex: idx + 1, message: 'Benar/Salah butuh minimal 1 pernyataan format: `- Pernyataan | B` atau `| S`.', rawPreview: preview });
        return;
      }
      const keyMap: Record<string, boolean> = {};
      for (const s of statements) keyMap[s.id] = s.correct;
      valid.push({
        index: idx + 1,
        question_type: 'BENAR_SALAH',
        content_html: contentHtml,
        media_url: mediaUrl,
        audio_url: audioUrl,
        options_json: statements.map((s) => ({ id: s.id, text: s.text })),
        answer_key_json: { statements: keyMap },
        essay_rubric: null,
        essay_min_chars: 0,
        weight,
        is_required: true,
      });
      return;
    }

    if (qType === 'MENJODOHKAN') {
      if (pairs.length < 2) {
        errors.push({ blockIndex: idx + 1, message: 'Menjodohkan butuh minimal 2 pasangan format: `Kiri => Kanan`.', rawPreview: preview });
        return;
      }
      const keyMap: Record<string, string> = {};
      for (const p of pairs) keyMap[p.id] = p.right;
      valid.push({
        index: idx + 1,
        question_type: 'MENJODOHKAN',
        content_html: contentHtml,
        media_url: mediaUrl,
        audio_url: audioUrl,
        options_json: [...pairs, ...distractors],
        answer_key_json: { pairs: keyMap },
        essay_rubric: null,
        essay_min_chars: 0,
        weight,
        is_required: true,
      });
      return;
    }

    if (qType === 'ISIAN_SINGKAT') {
      // Mode Multiple Fill-in-the-Blanks / Cloze Test:
      // 1) Mendukung baris KUNCI1:, KUNCI2:, ... atau 2) KUNCI: jwb1a | jwb1b ;; jwb2a | jwb2b
      let blankGroups: Array<{ id: string; label: string; acceptedAnswers: string[] }> = [];
      if (numberedKeys.length > 0) {
        const sorted = [...numberedKeys].sort((a, b) => a.num - b.num);
        blankGroups = sorted
          .map((entry, bi) => {
            const sep = entry.val.includes('|') ? '|' : ';';
            const acc = entry.val
              .split(sep)
              .map((k) => k.trim())
              .filter(Boolean);
            return {
              id: `B${bi + 1}`,
              label: `Isian ${bi + 1}`,
              acceptedAnswers: acc,
            };
          })
          .filter((b) => b.acceptedAnswers.length > 0);
      } else if (kunciRaw.includes(';;')) {
        blankGroups = kunciRaw
          .split(';;')
          .map((part, bi) => {
            const acc = part
              .split('|')
              .map((k) => k.trim())
              .filter(Boolean);
            return {
              id: `B${bi + 1}`,
              label: `Isian ${bi + 1}`,
              acceptedAnswers: acc,
            };
          })
          .filter((b) => b.acceptedAnswers.length > 0);
      }

      if (blankGroups.length >= 2) {
        // Jika belum ada penanda {{1}}, ubah otomatis titik-titik (.....) atau garis bawah (___) menjadi {{1}}, {{2}}, ...
        let clozeText = questionText;
        if (!/\{\{\d+\}\}/.test(clozeText)) {
          let blankCounter = 0;
          clozeText = clozeText.replace(/\.{3,}|_{3,}/g, (match) => {
            if (blankCounter < blankGroups.length) {
              blankCounter += 1;
              return `{{${blankCounter}}}`;
            }
            return match;
          });
        }
        const clozeHtml = `<p>${escapeHtml(clozeText).replace(/\n/g, '<br/>')}</p>`;
        valid.push({
          index: idx + 1,
          question_type: 'ISIAN_SINGKAT',
          content_html: clozeHtml,
          media_url: mediaUrl,
          audio_url: audioUrl,
          options_json: blankGroups.map((b) => ({ id: b.id, label: b.label })),
          answer_key_json: {
            blanks: blankGroups.map((b) => ({
              id: b.id,
              label: b.label,
              acceptedAnswers: b.acceptedAnswers,
            })),
          },
          essay_rubric: null,
          essay_min_chars: 0,
          weight,
          is_required: true,
        });
        return;
      }

      // Single-blank Isian Singkat
      const rawSingle = blankGroups.length === 1 ? blankGroups[0].acceptedAnswers.join('|') : kunciRaw;
      const separator = rawSingle.includes('|') ? '|' : ';';
      const accepted = rawSingle
        .split(separator)
        .map((k) => k.trim())
        .filter(Boolean);
      if (accepted.length === 0) {
        errors.push({
          blockIndex: idx + 1,
          message: 'Isian Singkat wajib memiliki KUNCI (atau KUNCI1:, KUNCI2: untuk multi-isian).',
          rawPreview: preview,
        });
        return;
      }
      valid.push({
        index: idx + 1,
        question_type: 'ISIAN_SINGKAT',
        content_html: contentHtml,
        media_url: mediaUrl,
        audio_url: audioUrl,
        options_json: [],
        answer_key_json: { acceptedAnswers: accepted },
        essay_rubric: null,
        essay_min_chars: 0,
        weight,
        is_required: true,
      });
      return;
    }

    // ESAI
    valid.push({
      index: idx + 1,
      question_type: 'ESAI',
      content_html: contentHtml,
      media_url: mediaUrl,
      audio_url: audioUrl,
      options_json: [],
      answer_key_json: {},
      essay_rubric: rubric,
      essay_min_chars: minChars,
      weight,
      is_required: true,
    });
  });

  return { valid, errors };
}

/**
 * Penilaian otomatis untuk 5 tipe soal objektif (PG, PG_KOMPLEKS, BENAR_SALAH, MENJODOHKAN, ISIAN_SINGKAT).
 * Untuk ESAI mengembalikan { isCorrect: null, scoreAwarded: 0, needsManualGrading: true }.
 */
export function gradeQuestionAnswer(params: {
  questionType: CbtQuestionType;
  weight: number;
  answerKey: Record<string, unknown>;
  studentAnswer: Record<string, unknown> | null | undefined;
}): { isCorrect: boolean | null; scoreAwarded: number; needsManualGrading: boolean } {
  const { questionType, weight, answerKey, studentAnswer } = params;
  const maxW = Number(weight) || 1;

  if (questionType === 'ESAI') {
    return { isCorrect: null, scoreAwarded: 0, needsManualGrading: true };
  }

  if (!studentAnswer || typeof studentAnswer !== 'object') {
    return { isCorrect: false, scoreAwarded: 0, needsManualGrading: false };
  }

  if (questionType === 'PG') {
    const expected = String(answerKey.correctOptionId || '').trim().toUpperCase();
    const chosen = String(studentAnswer.selectedOptionId || '').trim().toUpperCase();
    const ok = Boolean(expected) && chosen === expected;
    return { isCorrect: ok, scoreAwarded: ok ? maxW : 0, needsManualGrading: false };
  }

  if (questionType === 'PG_KOMPLEKS') {
    const expected = Array.isArray(answerKey.correctOptionIds)
      ? Array.from(new Set(answerKey.correctOptionIds.map((x) => String(x).toUpperCase())))
      : [];
    const chosen = Array.isArray(studentAnswer.selectedOptionIds)
      ? Array.from(new Set(studentAnswer.selectedOptionIds.map((x) => String(x).toUpperCase())))
      : [];
    if (expected.length === 0 || chosen.length === 0) {
      return { isCorrect: false, scoreAwarded: 0, needsManualGrading: false };
    }
    const rightHits = chosen.filter((c) => expected.includes(c)).length;
    const wrongHits = chosen.filter((c) => !expected.includes(c)).length;
    const ratio = Math.max(0, (rightHits - wrongHits) / expected.length);
    const score = Number((ratio * maxW).toFixed(2));
    const exact = rightHits === expected.length && wrongHits === 0;
    return { isCorrect: exact, scoreAwarded: score, needsManualGrading: false };
  }

  if (questionType === 'BENAR_SALAH') {
    const expectedMap = (answerKey.statements || {}) as Record<string, boolean>;
    const chosenMap = (studentAnswer.statements || {}) as Record<string, boolean>;
    const keys = Object.keys(expectedMap);
    if (keys.length === 0) return { isCorrect: false, scoreAwarded: 0, needsManualGrading: false };
    let correctCount = 0;
    for (const k of keys) {
      if (typeof chosenMap[k] === 'boolean' && chosenMap[k] === expectedMap[k]) {
        correctCount += 1;
      }
    }
    const score = Number(((correctCount / keys.length) * maxW).toFixed(2));
    return {
      isCorrect: correctCount === keys.length,
      scoreAwarded: score,
      needsManualGrading: false,
    };
  }

  if (questionType === 'MENJODOHKAN') {
    const expectedMap = (answerKey.pairs || {}) as Record<string, string>;
    const chosenMap = (studentAnswer.pairs || {}) as Record<string, string>;
    const keys = Object.keys(expectedMap);
    if (keys.length === 0) return { isCorrect: false, scoreAwarded: 0, needsManualGrading: false };
    const strip = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
    let correctCount = 0;
    for (const k of keys) {
      const exp = strip(String(expectedMap[k] || ''));
      const got = strip(String(chosenMap[k] || ''));
      if (exp && got === exp) correctCount += 1;
    }
    const score = Number(((correctCount / keys.length) * maxW).toFixed(2));
    return {
      isCorrect: correctCount === keys.length,
      scoreAwarded: score,
      needsManualGrading: false,
    };
  }

  if (questionType === 'ISIAN_SINGKAT') {
    const strip = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();

    // Multiple Fill-in-the-Blanks / Cloze Test (Skor Parsial Proporsional)
    if (Array.isArray(answerKey.blanks) && answerKey.blanks.length > 0) {
      const blanks = answerKey.blanks as Array<{ id?: string; acceptedAnswers?: unknown[] }>;
      const studentBlanks =
        studentAnswer.blanks && typeof studentAnswer.blanks === 'object'
          ? (studentAnswer.blanks as Record<string, unknown>)
          : {};
      let correctCount = 0;
      for (let i = 0; i < blanks.length; i += 1) {
        const b = blanks[i];
        const bid = String(b?.id || `B${i + 1}`);
        const accepted = Array.isArray(b?.acceptedAnswers)
          ? b.acceptedAnswers.map((a) => strip(String(a))).filter(Boolean)
          : [];
        const given = strip(String(studentBlanks[bid] || ''));
        if (given && accepted.includes(given)) {
          correctCount += 1;
        }
      }
      const score = Number(((correctCount / blanks.length) * maxW).toFixed(2));
      return {
        isCorrect: correctCount === blanks.length,
        scoreAwarded: score,
        needsManualGrading: false,
      };
    }

    // Single-blank Isian Singkat
    const accepted = Array.isArray(answerKey.acceptedAnswers)
      ? answerKey.acceptedAnswers.map((a) => strip(String(a))).filter(Boolean)
      : [];
    const text = strip(String(studentAnswer.text || ''));
    const ok = Boolean(text) && accepted.includes(text);
    return { isCorrect: ok, scoreAwarded: ok ? maxW : 0, needsManualGrading: false };
  }

  return { isCorrect: false, scoreAwarded: 0, needsManualGrading: false };
}

function fisherYates<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Menghasilkan snapshot urutan soal & urutan opsi per siswa saat mulai ujian.
 * Pengacakan urutan soal selalu menghormati urutan kelompok tipe soal:
 * PG -> PG_KOMPLEKS -> BENAR_SALAH -> MENJODOHKAN -> ISIAN_SINGKAT -> ESAI,
 * dan hanya mengacak soal di dalam masing-masing kelompok tipe.
 */
export function buildAttemptSnapshot(
  questions: Array<{ id: string; question_type: CbtQuestionType; options_json: unknown }>,
  shuffleConfig: CbtShuffleConfig
): { questionOrder: string[]; optionOrders: Record<string, string[]> } {
  const byTypeMap = new Map<CbtQuestionType, typeof questions>();
  for (const t of CBT_QUESTION_TYPE_ORDER) {
    byTypeMap.set(t, []);
  }
  for (const q of questions) {
    const bucket = byTypeMap.get(q.question_type);
    if (bucket) bucket.push(q);
  }

  const ordered: typeof questions = [];
  for (const t of CBT_QUESTION_TYPE_ORDER) {
    const group = byTypeMap.get(t) || [];
    if (group.length === 0) continue;
    const shouldShuffleGroup =
      Boolean(shuffleConfig?.shuffleQuestions) && shuffleConfig?.byType?.[t] !== false;
    ordered.push(...(shouldShuffleGroup ? fisherYates(group) : group));
  }

  const questionOrder = ordered.map((q) => q.id);
  const optionOrders: Record<string, string[]> = {};

  for (const q of ordered) {
    if (!Array.isArray(q.options_json)) continue;

    // 1. Acak opsi PG & PG Kompleks
    if (
      shuffleConfig?.shuffleOptions &&
      (q.question_type === 'PG' || q.question_type === 'PG_KOMPLEKS')
    ) {
      const ids = (q.options_json as Array<{ id?: string }>)
        .map((o) => String(o?.id || ''))
        .filter(Boolean);
      if (ids.length > 1) {
        optionOrders[q.id] = fisherYates(ids);
      }
    }

    // 2. Acak urutan pernyataan Benar/Salah (persisten per attempt siswa)
    if (shuffleConfig?.shuffleTrueFalseStatements && q.question_type === 'BENAR_SALAH') {
      const ids = (q.options_json as Array<{ id?: string }>)
        .map((o) => String(o?.id || ''))
        .filter(Boolean);
      if (ids.length > 1) {
        optionOrders[q.id] = fisherYates(ids);
      }
    }

    // 3. Acak urutan pasangan kiri & pilihan kanan Menjodohkan (persisten per attempt siswa)
    if (shuffleConfig?.shuffleMatchingPairs && q.question_type === 'MENJODOHKAN') {
      const rawItems = q.options_json as Array<{ id?: string; isDistractor?: boolean }>;
      const leftIds = rawItems
        .filter((o) => !o?.isDistractor)
        .map((o) => String(o?.id || ''))
        .filter(Boolean);
      const distractorIds = rawItems
        .filter((o) => Boolean(o?.isDistractor))
        .map((o) => String(o?.id || ''))
        .filter(Boolean);
      const allIds = rawItems.map((o) => String(o?.id || '')).filter(Boolean);

      if (leftIds.length > 1) {
        optionOrders[q.id] = [...fisherYates(leftIds), ...distractorIds];
      }
      if (allIds.length > 1) {
        optionOrders[`${q.id}__right`] = fisherYates(allIds);
      }
    }
  }

  return { questionOrder, optionOrders };
}

/**
 * Menghitung total durasi (menit) dari seluruh tipe soal yang diaktifkan pada mode PER_TYPE.
 */
export function calculatePerTypeTotalDurationMinutes(typeQuotas: unknown): number {
  const quotas = normalizeCbtTypeQuotas(typeQuotas);
  let total = 0;
  for (const t of CBT_QUESTION_TYPE_ORDER) {
    const rule = quotas[t];
    if (!rule.enabled) continue;
    total += rule.durationMinutes ?? 10;
  }
  return total;
}

/**
 * Memvalidasi konfigurasi durasi mode PER_TYPE (tiap tipe aktif min 2 menit, total 2..360 menit).
 */
export function validatePerTypeDurations(typeQuotas: unknown): string | null {
  const rawObj =
    typeQuotas && typeof typeQuotas === 'object'
      ? (typeQuotas as Record<string, Record<string, unknown> | undefined>)
      : {};
  const quotas = normalizeCbtTypeQuotas(typeQuotas);
  let enabledCount = 0;
  let total = 0;

  for (const t of CBT_QUESTION_TYPE_ORDER) {
    const rule = quotas[t];
    if (!rule.enabled) continue;
    enabledCount += 1;
    const rawDur = rawObj[t]?.durationMinutes;
    if (rawDur !== undefined) {
      const parsedDur = Number(rawDur);
      if (!Number.isFinite(parsedDur) || parsedDur < CBT_MIN_DURATION_MINUTES) {
        return `Durasi tipe soal ${CBT_QUESTION_TYPE_LABELS[t]} minimal ${CBT_MIN_DURATION_MINUTES} menit.`;
      }
      if (parsedDur > CBT_MAX_DURATION_MINUTES) {
        return `Durasi tipe soal ${CBT_QUESTION_TYPE_LABELS[t]} maksimal ${CBT_MAX_DURATION_MINUTES} menit.`;
      }
    }
    total += rule.durationMinutes ?? 10;
  }

  if (enabledCount === 0) {
    return 'Pilih minimal 1 tipe soal yang diaktifkan.';
  }
  if (total < CBT_MIN_DURATION_MINUTES || total > CBT_MAX_DURATION_MINUTES) {
    return `Total durasi seluruh tipe soal aktif (${total} menit) harus antara ${CBT_MIN_DURATION_MINUTES} hingga ${CBT_MAX_DURATION_MINUTES} menit.`;
  }
  return null;
}

export interface ExamQuotaShortage {
  type: CbtQuestionType;
  label: string;
  actual: number;
  target: number;
}

export interface ExamQuotaCompletenessResult {
  isComplete: boolean;
  totalActual: number;
  totalTarget: number;
  shortages: ExamQuotaShortage[];
}

/**
 * Memeriksa apakah seluruh tipe soal yang diaktifkan (`enabled: true`) sudah memenuhi kuota maksimalnya.
 */
export function evaluateExamQuotaCompleteness(params: {
  questions: Array<{ question_type: CbtQuestionType }>;
  typeQuotas: unknown;
}): ExamQuotaCompletenessResult {
  const quotas = normalizeCbtTypeQuotas(params.typeQuotas);
  const counts = new Map<CbtQuestionType, number>();
  for (const q of params.questions) {
    counts.set(q.question_type, (counts.get(q.question_type) || 0) + 1);
  }

  let enabledCount = 0;
  let totalActual = 0;
  let totalTarget = 0;
  const shortages: ExamQuotaShortage[] = [];

  for (const t of CBT_QUESTION_TYPE_ORDER) {
    const rule = quotas[t];
    if (!rule.enabled) continue;
    enabledCount += 1;
    const actual = counts.get(t) || 0;
    const target = Math.max(1, rule.max);
    totalActual += actual;
    totalTarget += target;
    if (actual < target) {
      shortages.push({
        type: t,
        label: CBT_QUESTION_TYPE_LABELS[t],
        actual,
        target,
      });
    }
  }

  return {
    isComplete: enabledCount > 0 && shortages.length === 0,
    totalActual,
    totalTarget,
    shortages,
  };
}

/**
 * Menghitung ambang batas sisa waktu (detik) sebelum siswa boleh klik Lanjut Bagian / Kumpul Ujian:
 * Rumus: (1 + 10% * D_dasar) menit, dalam presisi detik.
 */
export function getEarlyActionThresholdSeconds(baseDurationMinutes: number): number {
  const safeBase = Math.max(0, Number.isFinite(baseDurationMinutes) ? baseDurationMinutes : 0);
  return Math.floor(60 + safeBase * 6 + 1e-9);
}

/**
 * Menentukan apakah siswa sudah boleh melanjutkan ke bagian berikutnya atau mengumpulkan ujian.
 */
export function canPerformEarlyAction(
  remainingSeconds: number,
  baseDurationMinutes: number
): boolean {
  return remainingSeconds < getEarlyActionThresholdSeconds(baseDurationMinutes);
}

/**
 * Menginisialisasi state bagian soal berurutan untuk attempt mode PER_TYPE.
 * Tipe soal yang memiliki 0 butir soal otomatis dilewati.
 */
export function buildInitialSectionState(params: {
  questions: Array<{ question_type: CbtQuestionType }>;
  typeQuotas: unknown;
  startedAtMs: number;
}): {
  state: CbtAttemptSectionState;
  totalDurationSeconds: number;
  examEndsAtIso: string;
} {
  const quotas = normalizeCbtTypeQuotas(params.typeQuotas);
  const counts = new Map<CbtQuestionType, number>();
  for (const q of params.questions) {
    counts.set(q.question_type, (counts.get(q.question_type) || 0) + 1);
  }

  const sections: CbtAttemptSectionEntry[] = [];
  let totalDurationSeconds = 0;

  for (const t of CBT_QUESTION_TYPE_ORDER) {
    if ((counts.get(t) || 0) === 0) continue;
    const rule = quotas[t];
    const baseSec =
      Math.max(CBT_MIN_DURATION_MINUTES, rule.durationMinutes ?? 10) * 60;
    totalDurationSeconds += baseSec;
    sections.push({
      type: t,
      base_duration_seconds: baseSec,
      carry_over_seconds: 0,
      effective_duration_seconds: baseSec,
      started_at: null,
      ends_at: null,
      completed_at: null,
      locked: false,
    });
  }

  if (sections.length > 0) {
    sections[0].started_at = new Date(params.startedAtMs).toISOString();
    sections[0].ends_at = new Date(
      params.startedAtMs + sections[0].effective_duration_seconds * 1000
    ).toISOString();
  }

  return {
    state: {
      sections,
      current_index: 0,
    },
    totalDurationSeconds,
    examEndsAtIso: new Date(params.startedAtMs + totalDurationSeconds * 1000).toISOString(),
  };
}

function cloneSectionState(state: CbtAttemptSectionState): CbtAttemptSectionState {
  return {
    current_index: state.current_index,
    sections: state.sections.map((s) => ({ ...s })),
  };
}

/**
 * Menyinkronkan state bagian mode PER_TYPE terhadap waktu server (wall-clock).
 * Jika waktu bagian aktif sudah habis, bagian dikunci tanpa carry-over dan otomatis berlanjut.
 */
export function syncSectionStateWithWallClock(
  state: CbtAttemptSectionState,
  nowMs: number
): {
  state: CbtAttemptSectionState;
  advanced: boolean;
  allFinished: boolean;
} {
  const nextState = cloneSectionState(state);
  let advanced = false;

  if (nextState.sections.length === 0) {
    return { state: nextState, advanced: false, allFinished: true };
  }

  while (nextState.current_index < nextState.sections.length) {
    const cur = nextState.sections[nextState.current_index];
    if (!cur.started_at || !cur.ends_at) {
      cur.started_at = new Date(nowMs).toISOString();
      cur.ends_at = new Date(nowMs + cur.effective_duration_seconds * 1000).toISOString();
      advanced = true;
    }

    const curEndsMs = new Date(cur.ends_at).getTime();
    if (nowMs < curEndsMs) {
      return { state: nextState, advanced, allFinished: false };
    }

    cur.locked = true;
    cur.completed_at = cur.ends_at;
    nextState.current_index += 1;
    advanced = true;

    if (nextState.current_index < nextState.sections.length) {
      const nextSec = nextState.sections[nextState.current_index];
      nextSec.carry_over_seconds = 0;
      nextSec.effective_duration_seconds = nextSec.base_duration_seconds;
      nextSec.started_at = cur.ends_at;
      nextSec.ends_at = new Date(curEndsMs + nextSec.base_duration_seconds * 1000).toISOString();
    }
  }

  return { state: nextState, advanced, allFinished: true };
}

/**
 * Memindahkan siswa lebih cepat ke bagian berikutnya (mode PER_TYPE) jika sisa waktu
 * memenuhi syarat < (1 + 10% * durasi_dasar). Sisa detik ditambahkan ke bagian berikutnya
 * tanpa mengubah durasi dasar untuk ambang batas lanjut pada bagian berikutnya.
 */
export function advanceSectionEarly(
  state: CbtAttemptSectionState,
  nowMs: number
):
  | {
      ok: true;
      state: CbtAttemptSectionState;
      carryOverSeconds: number;
      examEndsAtIso: string;
    }
  | { ok: false; error: string } {
  const synced = syncSectionStateWithWallClock(state, nowMs);
  if (synced.allFinished || synced.state.current_index >= synced.state.sections.length) {
    return { ok: false, error: 'Seluruh bagian ujian telah selesai.' };
  }

  const nextState = synced.state;
  if (synced.advanced) {
    const activeSec = nextState.sections[nextState.current_index];
    const activeEndsMs = activeSec?.ends_at ? new Date(activeSec.ends_at).getTime() : nowMs;
    let remainingAfterActiveMs = 0;
    for (let i = nextState.current_index + 1; i < nextState.sections.length; i += 1) {
      remainingAfterActiveMs += nextState.sections[i].base_duration_seconds * 1000;
    }
    return {
      ok: true,
      state: nextState,
      carryOverSeconds: 0,
      examEndsAtIso: new Date(activeEndsMs + remainingAfterActiveMs).toISOString(),
    };
  }

  if (nextState.current_index >= nextState.sections.length - 1) {
    return { ok: false, error: 'Anda sudah berada pada bagian soal terakhir.' };
  }

  const cur = nextState.sections[nextState.current_index];
  const curEndsMs = new Date(cur.ends_at as string).getTime();
  const remainingSeconds = Math.max(0, Math.floor((curEndsMs - nowMs) / 1000));
  const baseMinutes = cur.base_duration_seconds / 60;

  if (!canPerformEarlyAction(remainingSeconds, baseMinutes)) {
    const threshSec = getEarlyActionThresholdSeconds(baseMinutes);
    const minStr = (threshSec / 60).toFixed(1).replace(/\.0$/, '');
    return {
      ok: false,
      error: `Anda baru dapat melanjutkan ke bagian berikutnya ketika sisa waktu kurang dari ${minStr} menit.`,
    };
  }

  cur.locked = true;
  cur.completed_at = new Date(nowMs).toISOString();

  const nextIdx = nextState.current_index + 1;
  nextState.current_index = nextIdx;
  const nextSec = nextState.sections[nextIdx];
  nextSec.carry_over_seconds = remainingSeconds;
  nextSec.effective_duration_seconds = nextSec.base_duration_seconds + remainingSeconds;
  nextSec.started_at = new Date(nowMs).toISOString();
  nextSec.ends_at = new Date(nowMs + nextSec.effective_duration_seconds * 1000).toISOString();

  let remainingAllMs = nextSec.effective_duration_seconds * 1000;
  for (let i = nextIdx + 1; i < nextState.sections.length; i += 1) {
    remainingAllMs += nextState.sections[i].base_duration_seconds * 1000;
  }

  return {
    ok: true,
    state: nextState,
    carryOverSeconds: remainingSeconds,
    examEndsAtIso: new Date(nowMs + remainingAllMs).toISOString(),
  };
}

/**
 * Menghitung tambahan waktu (ms) saat pengawas melakukan UNLOCK:
 * durasi selama LOCKED + masa tunggu login ulang (default 120 detik).
 */
export function computeUnlockExtensionMs(params: {
  lockedAtIso: string | null | undefined;
  unlockedAtMs: number;
  graceSeconds?: number;
}): number {
  const graceSec = params.graceSeconds ?? CBT_UNLOCK_WAIT_GRACE_SECONDS;
  const lockedMs = params.lockedAtIso ? new Date(params.lockedAtIso).getTime() : params.unlockedAtMs;
  const pausedMs = Number.isFinite(lockedMs) ? Math.max(0, params.unlockedAtMs - lockedMs) : 0;
  return pausedMs + Math.max(0, graceSec) * 1000;
}

/**
 * Menghitung sisa masa tunggu pasca-UNLOCK yang belum terpakai (ms) untuk dipangkas kembali
 * ketika siswa benar-benar membuka ujian sebelum batas waktu tunggu 2 menit berakhir.
 */
export function computeResumeTrimMs(params: {
  unlockedAtIso: string | null | undefined;
  resumedAtMs: number;
  graceSeconds?: number;
}): number {
  if (!params.unlockedAtIso) return 0;
  const unlockedMs = new Date(params.unlockedAtIso).getTime();
  if (!Number.isFinite(unlockedMs)) return 0;
  const graceSec = params.graceSeconds ?? CBT_UNLOCK_WAIT_GRACE_SECONDS;
  const graceMs = Math.max(0, graceSec) * 1000;
  const deadlineMs = unlockedMs + graceMs;
  return Math.min(graceMs, Math.max(0, deadlineMs - params.resumedAtMs));
}

/**
 * Menggeser deadline `ends_at` pada bagian aktif (dan bagian berikutnya jika sudah bertanggal) sebesar `deltaMs`.
 */
export function shiftSectionStateDeadlines(
  state: CbtAttemptSectionState,
  deltaMs: number
): CbtAttemptSectionState {
  const nextState = cloneSectionState(state);
  if (deltaMs === 0) return nextState;

  for (let i = nextState.current_index; i < nextState.sections.length; i += 1) {
    const sec = nextState.sections[i];
    if (sec.ends_at) {
      sec.ends_at = new Date(new Date(sec.ends_at).getTime() + deltaMs).toISOString();
    }
    if (i > nextState.current_index && sec.started_at) {
      sec.started_at = new Date(new Date(sec.started_at).getTime() + deltaMs).toISOString();
    }
  }
  return nextState;
}
