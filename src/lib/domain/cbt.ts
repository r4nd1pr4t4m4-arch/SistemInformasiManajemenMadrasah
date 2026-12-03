import {
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
  type CbtQuestionType,
  type CbtShuffleConfig,
  type CbtTypeQuotas,
} from '@/lib/cbt/types';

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

export interface CbtClozeBlankKey {
  id: string;
  label?: string;
  acceptedAnswers: string[];
  acceptedAnswersHtml?: string;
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

export const DEFAULT_CBT_TYPE_QUOTAS: CbtTypeQuotas = {
  PG: { enabled: true, max: 40, optionCount: 5, defaultWeight: 2 },
  PG_KOMPLEKS: { enabled: true, max: 15, optionCount: 5, defaultWeight: 3 },
  BENAR_SALAH: {
    enabled: true,
    max: 15,
    minStatements: 2,
    maxStatements: 5,
    defaultWeight: 2,
  },
  MENJODOHKAN: {
    enabled: true,
    max: 10,
    minPairs: 2,
    maxPairs: 6,
    minDistractors: 0,
    defaultWeight: 3,
  },
  ISIAN_SINGKAT: { enabled: true, max: 15, defaultWeight: 2 },
  ESAI: { enabled: true, max: 10, defaultWeight: 5 },
};

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/**
 * Menormalkan JSONB `type_quotas` dari DB menjadi struktur lengkap yang aman dipakai UI & validator.
 */
export function normalizeCbtTypeQuotas(raw: unknown): CbtTypeQuotas {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const result = {} as CbtTypeQuotas;

  for (const t of CBT_QUESTION_TYPE_ORDER) {
    const def = DEFAULT_CBT_TYPE_QUOTAS[t];
    const item = obj[t] && typeof obj[t] === 'object' ? (obj[t] as Record<string, unknown>) : {};
    const max = clampInt(item.max, def.max, 0, 200);
    const defaultWeight = Number.isFinite(Number(item.defaultWeight)) && Number(item.defaultWeight) > 0
      ? Number(item.defaultWeight)
      : def.defaultWeight;
    const enabled = typeof item.enabled === 'boolean' ? item.enabled : true;

    if (t === 'PG' || t === 'PG_KOMPLEKS') {
      result[t] = {
        enabled,
        max,
        optionCount: clampInt(item.optionCount, def.optionCount ?? 5, 2, 6),
        defaultWeight,
      };
    } else if (t === 'BENAR_SALAH') {
      const minSt = clampInt(item.minStatements, def.minStatements ?? 2, 1, 15);
      const maxSt = Math.max(minSt, clampInt(item.maxStatements, def.maxStatements ?? 5, 1, 15));
      result[t] = {
        enabled,
        max,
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
        minPairs: minP,
        maxPairs: maxP,
        minDistractors: minD,
        defaultWeight,
      };
    } else {
      result[t] = {
        enabled,
        max,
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
  if (adding > 0 && rule.max > 0) {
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
