import crypto from 'node:crypto';
import type { AppRole } from '@/types/database';

export type SurveyRespondentGroup = 'SISWA' | 'GTK' | 'ORANG_TUA';

export type SurveyModuleCode =
  | 'SISWA_UMUM'
  | 'SISWA_MAPEL'
  | 'SISWA_RUTIN'
  | 'SISWA_REFLEKSI'
  | 'GTK_UMUM'
  | 'GTK_SEJAWAT'
  | 'GTK_REFLEKSI'
  | 'ORTU_UMUM'
  | 'ORTU_REFLEKSI';

export type SurveyGtkCategory = 'GURU' | 'TENDIK' | 'KEPALA_LEMBAGA';

export type SurveyPeriodStatus = 'DRAFT' | 'OPEN' | 'CLOSED' | 'ARCHIVED';

export type SurveySamplingRounding = 'FLOOR' | 'CEIL';

export type SurveyQuestionType = 'LIKERT_4' | 'TEXT';

export type SurveyQuestionRole = 'STANDARD' | 'ATTENTION_CHECK' | 'REVERSE_CODED';

export type SurveyQualityCategory =
  | 'SANGAT_BAIK'
  | 'BAIK'
  | 'PERLU_PERBAIKAN'
  | 'KRITIS';

export type SurveyQualityStatus = 'VALID' | 'SUSPECT' | 'EXCLUDED';

export type SurveyQcFlag =
  | 'FAILED_ATTENTION_CHECK'
  | 'SPEEDING'
  | 'PATTERNED_RESPONSE'
  | 'INCONSISTENT_PAIR'
  | 'STRAIGHT_LINING'
  | 'TEXT_DUPLICATE'
  | 'TEXT_GIBBERISH'
  | 'TEXT_LOW_ENTROPY'
  | 'GLOBAL_EXCLUSION';

export interface SurveyQuestionItem {
  code: string;
  respondent_group: SurveyRespondentGroup;
  module_code: SurveyModuleCode;
  dimension: string;
  sub_group: string | null;
  question_type: SurveyQuestionType;
  prompt: string;
  is_required: boolean;
  min_chars: number;
  guru_only: boolean;
  exclude_for_headmaster: boolean;
  item_role?: SurveyQuestionRole;
  expected_answer?: number | null;
  reverse_pair_code?: string | null;
  sort_order: number;
  is_active: boolean;
}

export interface SurveySubjectCandidate {
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
}

export interface SurveyQualityMeta {
  category: SurveyQualityCategory;
  label: string;
  recommendation: string;
}

export const SURVEY_LIKERT_LABELS: Readonly<Record<1 | 2 | 3 | 4, string>> = {
  1: 'Sangat Tidak Setuju (Sangat Kurang)',
  2: 'Tidak Setuju (Kurang)',
  3: 'Setuju (Baik)',
  4: 'Sangat Setuju (Sangat Baik)',
};

export const SURVEY_DEFAULT_QUALITATIVE_THEMES: readonly string[] = [
  'Metode Belajar',
  'Fasilitas',
  'Kedisiplinan',
  'Kegiatan Kesiswaan',
  'Dukungan Manajemen',
];

export const SURVEY_PERIOD_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const SURVEY_EXPECTED_QUESTION_BANK_COUNT = 108;

export const SURVEY_SPEEDING_THRESHOLDS_SECONDS: Readonly<
  Record<SurveyModuleCode, number>
> = {
  SISWA_UMUM: 35,
  SISWA_MAPEL: 9,
  SISWA_RUTIN: 20,
  SISWA_REFLEKSI: 25,
  GTK_UMUM: 45,
  GTK_SEJAWAT: 8,
  GTK_REFLEKSI: 30,
  ORTU_UMUM: 30,
  ORTU_REFLEKSI: 15,
};

export const SURVEY_QC_PENALTY_WEIGHTS: Readonly<Record<SurveyQcFlag, number>> = {
  FAILED_ATTENTION_CHECK: 100,
  SPEEDING: 50,
  PATTERNED_RESPONSE: 50,
  INCONSISTENT_PAIR: 50,
  STRAIGHT_LINING: 40,
  TEXT_DUPLICATE: 30,
  TEXT_GIBBERISH: 30,
  TEXT_LOW_ENTROPY: 30,
  GLOBAL_EXCLUSION: 0,
};

const SHORT_SUBMODULE_CODES = new Set<SurveyModuleCode>([
  'SISWA_MAPEL',
  'GTK_SEJAWAT',
]);

/**
 * Menghasilkan token anonim deterministik per periode + kelompok + entitas
 * untuk pelacakan item selesai (survey_item_completions).
 */
export function buildSurveyRespondentToken(
  periodId: string,
  respondentGroup: SurveyRespondentGroup,
  entityId: string,
  pepper: string
): string {
  if (!pepper || pepper.trim().length < 16) {
    throw new Error('Pepper anonimitas survei tidak valid.');
  }

  return crypto
    .createHmac('sha256', pepper.trim())
    .update(`${periodId}:${respondentGroup}:${entityId}`)
    .digest('hex');
}

/**
 * Menghasilkan anonymous_group_id (domain HMAC terpisah dari respondent_token)
 * untuk mengelompokkan modul milik responden anonim yang sama di survey_responses
 * guna mendukung Cross-Item Straight-Lining & Eksklusi Global tanpa menyimpan user_id.
 */
export function buildSurveyAnonymousGroupId(
  periodId: string,
  respondentGroup: SurveyRespondentGroup,
  entityId: string,
  pepper: string
): string {
  if (!pepper || pepper.trim().length < 16) {
    throw new Error('Pepper anonimitas survei tidak valid.');
  }

  return crypto
    .createHmac('sha256', pepper.trim())
    .update(`qc-group:${periodId}:${respondentGroup}:${entityId}`)
    .digest('hex');
}

/**
 * Menerbitkan token waktu mulai bertanda tangan HMAC (server-side timestamp)
 * agar durasi pengisian tidak bisa dimanipulasi lewat jam perangkat pengguna
 * tanpa perlu menulis baris sementara ke DB-2.
 */
export function createSurveyQcStartToken(params: {
  periodId: string;
  moduleCode: SurveyModuleCode;
  targetKey: string;
  startedAtMs?: number;
  pepper: string;
}): string {
  if (!params.pepper || params.pepper.trim().length < 16) {
    throw new Error('Pepper anonimitas survei tidak valid.');
  }

  const startedAtMs = Math.floor(params.startedAtMs ?? Date.now());
  const payload = Buffer.from(
    JSON.stringify({
      p: params.periodId,
      m: params.moduleCode,
      t: params.targetKey,
      s: startedAtMs,
    }),
    'utf8'
  ).toString('base64url');

  const sig = crypto
    .createHmac('sha256', params.pepper.trim())
    .update(`qc-start:${payload}`)
    .digest('base64url');

  return `${payload}.${sig}`;
}

/**
 * Memverifikasi qc_start_token dan menghitung durasi efektif (detik) berbasis jam server.
 * Mengembalikan null jika token tidak valid, tidak cocok konteks, atau kedaluwarsa (> 24 jam).
 */
export function verifySurveyQcStartToken(
  token: string | null | undefined,
  params: {
    periodId: string;
    moduleCode: SurveyModuleCode;
    targetKey: string;
    pepper: string;
    nowMs?: number;
    maxAgeSeconds?: number;
  }
): { valid: boolean; durationSeconds: number | null } {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return { valid: false, durationSeconds: null };
  }

  const [payload, providedSig] = token.split('.');
  if (!payload || !providedSig) {
    return { valid: false, durationSeconds: null };
  }

  const expectedSig = crypto
    .createHmac('sha256', params.pepper.trim())
    .update(`qc-start:${payload}`)
    .digest('base64url');

  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, durationSeconds: null };
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8')
    ) as { p?: string; m?: string; t?: string; s?: number };

    if (
      decoded.p !== params.periodId ||
      decoded.m !== params.moduleCode ||
      decoded.t !== params.targetKey ||
      typeof decoded.s !== 'number' ||
      !Number.isFinite(decoded.s)
    ) {
      return { valid: false, durationSeconds: null };
    }

    const nowMs = params.nowMs ?? Date.now();
    const maxAgeSeconds = params.maxAgeSeconds ?? 86_400; // 24 jam
    const diffSeconds = Math.floor((nowMs - decoded.s) / 1000);

    if (diffSeconds < 0 || diffSeconds > maxAgeSeconds) {
      return { valid: false, durationSeconds: null };
    }

    return { valid: true, durationSeconds: diffSeconds };
  } catch {
    return { valid: false, durationSeconds: null };
  }
}

/**
 * Kunci target untuk tabel survey_item_completions.
 */
export function buildSurveySubjectTargetKey(
  subjectId: string,
  teacherId: string
): string {
  return `${subjectId}:${teacherId}`;
}

/**
 * Rumus penentuan kuota mapel siswa (50% + 1):
 * - FLOOR (default): floor(M / 2) + 1
 * - CEIL: ceil(M / 2) + 1
 * Dibatasi maksimal M agar tidak melebihi jumlah mapel rombel.
 */
export function calculateSubjectSamplingQuota(
  totalSubjects: number,
  rounding: SurveySamplingRounding = 'FLOOR'
): number {
  if (!Number.isFinite(totalSubjects) || totalSubjects <= 0) {
    return 0;
  }
  const normalized = Math.floor(totalSubjects);
  const rawQuota =
    rounding === 'CEIL'
      ? Math.ceil(normalized / 2) + 1
      : Math.floor(normalized / 2) + 1;

  return Math.min(rawQuota, normalized);
}

/**
 * Memilih daftar mapel secara seimbang (Balanced Sampling) untuk seorang siswa:
 * 1. Memprioritaskan pasangan (mapel, guru) dengan jumlah penilai paling sedikit di rombel.
 * 2. Tie-breaker deterministik berbasis SHA-256(periodId:studentId:subjectId:teacherId)
 *    agar distribusi acak merata antar siswa namun tetap stabil.
 */
export function selectBalancedSubjectsForStudent(params: {
  periodId: string;
  studentId: string;
  candidates: readonly SurveySubjectCandidate[];
  existingCounts: Readonly<Record<string, number>>;
  rounding?: SurveySamplingRounding;
}): SurveySubjectCandidate[] {
  const {
    periodId,
    studentId,
    candidates,
    existingCounts,
    rounding = 'FLOOR',
  } = params;

  const uniqueMap = new Map<string, SurveySubjectCandidate>();
  for (const item of candidates) {
    const key = buildSurveySubjectTargetKey(item.subjectId, item.teacherId);
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, item);
    }
  }

  const uniqueCandidates = Array.from(uniqueMap.values());
  const quota = calculateSubjectSamplingQuota(uniqueCandidates.length, rounding);
  if (quota === 0) return [];

  const ranked = uniqueCandidates
    .map((candidate) => {
      const key = buildSurveySubjectTargetKey(
        candidate.subjectId,
        candidate.teacherId
      );
      const count = existingCounts[key] ?? 0;
      const tieBreakHash = crypto
        .createHash('sha256')
        .update(`${periodId}:${studentId}:${key}`)
        .digest('hex');

      return { candidate, count, tieBreakHash };
    })
    .sort((a, b) => {
      if (a.count !== b.count) return a.count - b.count;
      return a.tieBreakHash.localeCompare(b.tieBreakHash);
    });

  return ranked.slice(0, quota).map((entry) => entry.candidate);
}

/**
 * Klasifikasi kategori GTK sesuai aturan peran rangkap SIMMS:
 * 1. Jika memiliki role KEPALA_LEMBAGA -> 'KEPALA_LEMBAGA' (Opsi A)
 * 2. Jika staff_type === 'GURU' atau memiliki jadwal mengajar aktif -> 'GURU'
 *    (Guru + tugas tambahan Tendik tetap dihitung GURU)
 * 3. Selain itu -> 'TENDIK' (hanya mengisi Modul 1 tanpa [Guru] & Modul 3)
 */
export function classifySurveyGtkCategory(params: {
  staffType: string | null | undefined;
  roles: readonly AppRole[];
  hasActiveTeachingSchedule: boolean;
}): SurveyGtkCategory {
  if (params.roles.includes('KEPALA_LEMBAGA')) {
    return 'KEPALA_LEMBAGA';
  }

  const normalizedStaffType = (params.staffType ?? '').trim().toUpperCase();
  if (normalizedStaffType === 'GURU' || params.hasActiveTeachingSchedule) {
    return 'GURU';
  }

  return 'TENDIK';
}

/**
 * Menentukan apakah seorang GTK masuk sebagai target yang dinilai pada Modul 2 (Sejawat Guru).
 * Hanya GURU aktif (bukan TENDIK dan bukan KEPALA_LEMBAGA).
 */
export function isEligiblePeerReviewTarget(
  gtkCategory: SurveyGtkCategory
): boolean {
  return gtkCategory === 'GURU';
}

/**
 * Menyaring butir instrumen sesuai kategori GTK:
 * - TENDIK: menyembunyikan butir guru_only (G-U02, G-U03, G-U04)
 * - KEPALA_LEMBAGA: menyembunyikan butir exclude_for_headmaster (G-U21..G-U25, G-R03)
 */
export function filterSurveyQuestionsForRespondent<
  T extends Pick<
    SurveyQuestionItem,
    'guru_only' | 'exclude_for_headmaster' | 'is_active'
  >,
>(
  questions: readonly T[],
  options: {
    respondentGroup: SurveyRespondentGroup;
    gtkCategory?: SurveyGtkCategory | null;
  }
): T[] {
  return questions.filter((q) => {
    if (!q.is_active) return false;
    if (options.respondentGroup === 'GTK') {
      if (options.gtkCategory === 'TENDIK' && q.guru_only) {
        return false;
      }
      if (
        options.gtkCategory === 'KEPALA_LEMBAGA' &&
        q.exclude_for_headmaster
      ) {
        return false;
      }
    }
    return true;
  });
}

/**
 * Menghitung jumlah total item/modul wajib agar status berubah menjadi TUNTAS.
 */
export function calculateRequiredSurveyItemCount(params: {
  respondentGroup: SurveyRespondentGroup;
  gtkCategory?: SurveyGtkCategory | null;
  assignedSubjectCount?: number;
  targetPeerTeacherCount?: number;
}): number {
  if (params.respondentGroup === 'SISWA') {
    const subjectCount = Math.max(0, Math.floor(params.assignedSubjectCount ?? 0));
    return 3 + subjectCount;
  }

  if (params.respondentGroup === 'ORANG_TUA') {
    return 2;
  }

  if (params.gtkCategory === 'TENDIK') {
    return 2;
  }

  const peerCount = Math.max(0, Math.floor(params.targetPeerTeacherCount ?? 0));
  return 2 + peerCount;
}

/**
 * Menghitung rasio karakter non-alfabet (angka/simbol dibanding total karakter non-spasi).
 * Rasio > 0.40 memicu silent flag TEXT_GIBBERISH.
 */
export function computeTextNonAlphaRatio(text: string): number {
  const nonSpace = text.replace(/\s+/g, '');
  if (nonSpace.length === 0) return 1;
  const alphaCount = (nonSpace.match(/[a-zA-Z\u00C0-\u024F]/g) ?? []).length;
  return Number(((nonSpace.length - alphaCount) / nonSpace.length).toFixed(4));
}

/**
 * Mengecek teks jawaban acak/spam sesuai Lapis 4 Quality Control:
 * - Pengulangan karakter identik berturut-turut >= 4 kali: /(.)\1{3,}/
 * - Jumlah huruf alfabet unik < 6 karakter
 * - Jumlah kata terpisah spasi < 3 kata
 */
export function checkSurveyTextClientQuality(text: string): {
  ok: boolean;
  reason: string | null;
  flag: 'TEXT_GIBBERISH' | 'TEXT_LOW_ENTROPY' | null;
} {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'Isian teks ini wajib diisi.', flag: null };
  }

  if (/(.)\1{3,}/.test(trimmed.toLowerCase())) {
    return {
      ok: false,
      reason: 'Hindari pengulangan karakter yang sama secara berulang-ulang.',
      flag: 'TEXT_GIBBERISH',
    };
  }

  const words = trimmed.split(/\s+/).filter((w) => w.length > 0);
  const uniqueLetters = new Set(
    (trimmed.toLowerCase().match(/[a-z\u00C0-\u024F]/g) ?? [])
  ).size;

  if (words.length < 3 || uniqueLetters < 6) {
    return {
      ok: false,
      reason:
        'Mohon tuliskan masukan minimal 3 kata yang jelas dan bermakna.',
      flag: 'TEXT_LOW_ENTROPY',
    };
  }

  return { ok: true, reason: null, flag: null };
}

/**
 * Helper ringkas backward-compatible untuk mengecek teks gibberish / low-entropy.
 */
export function isGibberishSurveyText(text: string): boolean {
  return !checkSurveyTextClientQuality(text).ok;
}

/**
 * Menghitung kemiripan dua teks (Dice coefficient berbasis bigram) pada rentang 0..1.
 * Kemiripan >= 0.90 antar kolom teks dalam 1 modul memicu silent flag TEXT_DUPLICATE.
 */
export function computeTextSimilarity(a: string, b: string): number {
  const normA = a.trim().toLowerCase().replace(/\s+/g, ' ');
  const normB = b.trim().toLowerCase().replace(/\s+/g, ' ');
  if (normA.length === 0 || normB.length === 0) return 0;
  if (normA === normB) return 1;
  if (normA.length < 2 || normB.length < 2) return 0;

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < normA.length - 1; i++) {
    const bg = normA.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < normB.length - 1; i++) {
    const bg = normB.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection++;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (normA.length - 1 + (normB.length - 1));
}

export interface SurveyAnswerValidationResult {
  valid: boolean;
  sanitizedAnswers: Record<string, number | string>;
  numericAvg: number | null;
  errors: Record<string, string>;
}

/**
 * Memvalidasi payload jawaban terhadap daftar pertanyaan modul yang diharapkan
 * sekaligus menghitung numeric_avg HANYA dari butir Likert ber-role STANDARD
 * (tidak menghitung ATTENTION_CHECK maupun REVERSE_CODED agar bobot dimensi murni).
 */
export function validateSurveyModuleAnswers(
  expectedQuestions: readonly Pick<
    SurveyQuestionItem,
    'code' | 'question_type' | 'is_required' | 'min_chars' | 'item_role'
  >[],
  rawAnswers: Record<string, unknown>
): SurveyAnswerValidationResult {
  const sanitizedAnswers: Record<string, number | string> = {};
  const errors: Record<string, string> = {};
  const standardNumericValues: number[] = [];

  for (const question of expectedQuestions) {
    const rawValue = rawAnswers[question.code];

    if (question.question_type === 'LIKERT_4') {
      const numeric =
        typeof rawValue === 'number'
          ? rawValue
          : typeof rawValue === 'string' && rawValue.trim() !== ''
          ? Number(rawValue)
          : NaN;

      if (!Number.isInteger(numeric) || numeric < 1 || numeric > 4) {
        if (question.is_required) {
          errors[question.code] =
            'Wajib memilih skala penilaian antara 1 sampai 4.';
        }
        continue;
      }

      sanitizedAnswers[question.code] = numeric;
      const role = question.item_role ?? 'STANDARD';
      if (role === 'STANDARD') {
        standardNumericValues.push(numeric);
      }
    } else {
      const text = typeof rawValue === 'string' ? rawValue.trim() : '';

      if (question.is_required && text.length === 0) {
        errors[question.code] = 'Isian teks ini wajib diisi.';
        continue;
      }

      if (text.length > 0) {
        if (question.min_chars > 0 && text.length < question.min_chars) {
          errors[question.code] =
            `Jawaban minimal ${question.min_chars} karakter (saat ini ${text.length} karakter).`;
          continue;
        }
        if (text.length > 2000) {
          errors[question.code] = 'Jawaban maksimal 2.000 karakter.';
          continue;
        }
        const textCheck = checkSurveyTextClientQuality(text);
        if (!textCheck.ok) {
          errors[question.code] =
            textCheck.reason ??
            'Mohon isi masukan yang bermakna, bukan karakter berulang acak.';
          continue;
        }
        sanitizedAnswers[question.code] = text;
      }
    }
  }

  const numericAvg =
    standardNumericValues.length > 0
      ? Number(
          (
            standardNumericValues.reduce((sum, val) => sum + val, 0) /
            standardNumericValues.length
          ).toFixed(2)
        )
      : null;

  return {
    valid: Object.keys(errors).length === 0,
    sanitizedAnswers,
    numericAvg,
    errors,
  };
}

// ============================================================================
// QUALITY CONTROL ENGINE (4-LAPIS — SILENT FLAGGING)
// ============================================================================

/**
 * Konversi skor pernyataan terbalik (Reverse-Coded) pada skala 1-4: S_konversi = 5 - S_asli.
 */
export function convertReverseCodedScore(rawScore: number): number {
  return 5 - rawScore;
}

/**
 * Menghitung statistik dasar barisan skor Likert (min, max, simpangan baku populasi).
 */
export function computeScoreStats(scores: readonly number[]): {
  min: number | null;
  max: number | null;
  stdDev: number | null;
} {
  if (scores.length === 0) {
    return { min: null, max: null, stdDev: null };
  }
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const mean = scores.reduce((sum, v) => sum + v, 0) / scores.length;
  const variance =
    scores.reduce((sum, v) => sum + (v - mean) ** 2, 0) / scores.length;
  const stdDev = Number(Math.sqrt(variance).toFixed(3));
  return { min, max, stdDev };
}

/**
 * Lapis 2A: Deteksi jawaban seragam (min === max / simpangan baku === 0).
 */
export function detectStraightLining(scores: readonly number[]): boolean {
  if (scores.length < 2) return false;
  const first = scores[0];
  return scores.every((v) => v === first);
}

/**
 * Lapis 2B: Deteksi pola mekanis berulang pada modul panjang (minimal 12 butir),
 * seperti zig-zag ketat (3-4-3-4-...) atau siklus naik/turun (1-2-3-4-1-2-3-4-...).
 */
export function detectPatternedResponse(scores: readonly number[]): boolean {
  if (scores.length < 12) return false;
  if (detectStraightLining(scores)) return false;

  // Cek periodisitas ketat untuk periode 2, 3, atau 4
  for (const period of [2, 3, 4]) {
    let matches = true;
    for (let i = period; i < scores.length; i++) {
      if (scores[i] !== scores[i % period]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      // Pastikan pola tidak datar (minimal 2 nilai berbeda dalam 1 siklus)
      const cycleUnique = new Set(scores.slice(0, period)).size;
      if (cycleUnique >= 2) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Lapis 2 Anti-False Positive: Evaluasi Straight-Lining lintas seluruh mapel terpilih
 * (SISWA_MAPEL) atau seluruh rekan sejawat Guru (GTK_SEJAWAT) milik satu responden.
 */
export function evaluateCrossItemStraightLining(
  itemScoreArrays: readonly (readonly number[])[]
): boolean {
  if (itemScoreArrays.length < 2) return false;
  const flattened = itemScoreArrays.flat();
  return detectStraightLining(flattened);
}

/**
 * Menentukan status analitik berdasarkan total poin penalti P:
 * - P < 50        -> VALID
 * - 50 <= P < 90  -> SUSPECT
 * - P >= 90       -> EXCLUDED
 */
export function classifySurveyQualityStatus(
  penaltyScore: number
): SurveyQualityStatus {
  if (penaltyScore >= 90) return 'EXCLUDED';
  if (penaltyScore >= 50) return 'SUSPECT';
  return 'VALID';
}

export interface ModuleQualityEvaluationResult {
  durationSeconds: number | null;
  scoreMin: number | null;
  scoreMax: number | null;
  scoreStdDev: number | null;
  attentionCheckPassed: boolean | null;
  flags: SurveyQcFlag[];
  penaltyScore: number;
  qualityStatus: SurveyQualityStatus;
}

/**
 * Mengevaluasi seluruh 4 Lapis Quality Control secara senyap (Silent Flagging)
 * pada saat sebuah modul/item disubmit ke server.
 */
export function evaluateModuleQualityControl(params: {
  moduleCode: SurveyModuleCode;
  questions: readonly Pick<
    SurveyQuestionItem,
    'code' | 'question_type' | 'item_role' | 'expected_answer' | 'reverse_pair_code'
  >[];
  sanitizedAnswers: Readonly<Record<string, number | string>>;
  durationSeconds: number | null;
}): ModuleQualityEvaluationResult {
  const flags = new Set<SurveyQcFlag>();

  // 1. Lapis 1: Speeding
  const minSeconds = SURVEY_SPEEDING_THRESHOLDS_SECONDS[params.moduleCode];
  if (
    params.durationSeconds !== null &&
    params.durationSeconds < minSeconds
  ) {
    flags.add('SPEEDING');
  }

  // Kumpulkan skor skala STANDARD (terurut sesuai urutan pertanyaan modul)
  const standardScores: number[] = [];
  let attentionCheckPassed: boolean | null = null;
  const reversePairDiffs: number[] = [];
  const textValues: string[] = [];

  for (const q of params.questions) {
    const val = params.sanitizedAnswers[q.code];
    const role = q.item_role ?? 'STANDARD';

    if (q.question_type === 'LIKERT_4' && typeof val === 'number') {
      if (role === 'STANDARD') {
        standardScores.push(val);
      } else if (role === 'ATTENTION_CHECK') {
        const passed =
          typeof q.expected_answer === 'number' && val === q.expected_answer;
        attentionCheckPassed =
          attentionCheckPassed === null ? passed : attentionCheckPassed && passed;
        if (!passed) {
          flags.add('FAILED_ATTENTION_CHECK');
        }
      } else if (role === 'REVERSE_CODED' && q.reverse_pair_code) {
        const pairVal = params.sanitizedAnswers[q.reverse_pair_code];
        if (typeof pairVal === 'number') {
          const converted = convertReverseCodedScore(val);
          reversePairDiffs.push(Math.abs(pairVal - converted));
        }
      }
    } else if (q.question_type === 'TEXT' && typeof val === 'string') {
      textValues.push(val);
      if (computeTextNonAlphaRatio(val) > 0.4) {
        flags.add('TEXT_GIBBERISH');
      }
    }
  }

  // 2. Lapis 2: Straight-lining (skip pada sub-modul pendek; dicek lintas item) & Patterned Response
  const stats = computeScoreStats(standardScores);
  const isShortSubmodule = SHORT_SUBMODULE_CODES.has(params.moduleCode);
  if (!isShortSubmodule && detectStraightLining(standardScores)) {
    flags.add('STRAIGHT_LINING');
  }
  if (detectPatternedResponse(standardScores)) {
    flags.add('PATTERNED_RESPONSE');
  }

  // 3. Lapis 3B: Reverse-Coded Inconsistent Pair (selisih >= 3 pada seluruh pasangan terbalik)
  if (
    reversePairDiffs.length > 0 &&
    reversePairDiffs.every((diff) => diff >= 3)
  ) {
    flags.add('INCONSISTENT_PAIR');
  }

  // 4. Lapis 4: Text Duplicate antar kolom refleksi/teks (kemiripan >= 90%)
  if (textValues.length >= 2) {
    let foundDuplicate = false;
    for (let i = 0; i < textValues.length && !foundDuplicate; i++) {
      for (let j = i + 1; j < textValues.length; j++) {
        if (computeTextSimilarity(textValues[i], textValues[j]) >= 0.9) {
          foundDuplicate = true;
          break;
        }
      }
    }
    if (foundDuplicate) {
      flags.add('TEXT_DUPLICATE');
    }
  }

  const flagList = Array.from(flags);
  const penaltyScore = flagList.reduce(
    (total, flag) => total + SURVEY_QC_PENALTY_WEIGHTS[flag],
    0
  );

  return {
    durationSeconds: params.durationSeconds,
    scoreMin: stats.min,
    scoreMax: stats.max,
    scoreStdDev: stats.stdDev,
    attentionCheckPassed,
    flags: flagList,
    penaltyScore,
    qualityStatus: classifySurveyQualityStatus(penaltyScore),
  };
}

/**
 * Mengevaluasi apakah Eksklusi Global (Respondent-Level) harus dipicu untuk satu anonymous_group_id:
 * Aktif jika responden GAGAL Attention Check sekaligus SPEEDING pada > 50% modul yang disubmit.
 */
export function shouldTriggerGlobalExclusion(
  submittedModuleFlags: readonly (readonly SurveyQcFlag[])[]
): boolean {
  if (submittedModuleFlags.length === 0) return false;
  const hasFailedAttentionCheck = submittedModuleFlags.some((flags) =>
    flags.includes('FAILED_ATTENTION_CHECK')
  );
  if (!hasFailedAttentionCheck) return false;

  const speedingCount = submittedModuleFlags.filter((flags) =>
    flags.includes('SPEEDING')
  ).length;

  return speedingCount / submittedModuleFlags.length > 0.5;
}

/**
 * Konversi skor rata-rata skala 1-4 sesuai Bagian 6A dokumen rancangan.
 */
export function classifySurveyQualityScore(avgScore: number): SurveyQualityMeta {
  if (avgScore >= 3.26) {
    return {
      category: 'SANGAT_BAIK',
      label: 'Sangat Baik',
      recommendation:
        'Pertahankan praktik baik; jadikan standar mutu dan berikan apresiasi kepada unit/GTK terkait.',
    };
  }
  if (avgScore >= 2.51) {
    return {
      category: 'BAIK',
      label: 'Baik',
      recommendation:
        'Sudah memadai; lakukan optimalisasi ringan pada indikator yang nilainya mendekati batas bawah.',
    };
  }
  if (avgScore >= 1.76) {
    return {
      category: 'PERLU_PERBAIKAN',
      label: 'Perlu Perbaikan',
      recommendation:
        'Masuk agenda prioritas pembenahan semester depan; tetapkan penanggung jawab (PIC) dan target waktu.',
    };
  }
  return {
    category: 'KRITIS',
    label: 'Kritis / Mendesak',
    recommendation:
      'Wajib ditangani segera sebelum semester baru dimulai melalui rapat khusus pimpinan atau pembinaan personal.',
  };
}

/**
 * Evaluasi K-Anonymity: mencegah kebocoran identitas pada segmen sampel terlalu kecil.
 */
export function canShowAggregatedSegment(
  respondentCount: number,
  minRespondentsThreshold = 5
): boolean {
  const safeThreshold = Math.max(1, Math.floor(minRespondentsThreshold));
  return respondentCount >= safeThreshold;
}

export interface SurveyReportGateResult {
  blocked: boolean;
  missingStudentSurvey: boolean;
  missingParentSurvey: boolean;
  message: string | null;
}

/**
 * Aturan gerbang blokir sementara halaman nilai/rapor saat periode survei OPEN:
 * - Portal Siswa: terbuka jika siswa TUNTAS.
 * - Portal Orang Tua: terbuka jika siswa TUNTAS DAN orang tua TUNTAS.
 * (Tetap terbuka meskipun quality_status SUSPECT/EXCLUDED sesuai prinsip Silent Flagging.)
 */
export function evaluateSurveyReportAccessGate(params: {
  isPeriodOpen: boolean;
  requireCompletionForReport: boolean;
  viewerGroup: 'SISWA' | 'ORANG_TUA';
  isStudentCompleted: boolean;
  isParentCompleted: boolean;
}): SurveyReportGateResult {
  if (!params.isPeriodOpen || !params.requireCompletionForReport) {
    return {
      blocked: false,
      missingStudentSurvey: false,
      missingParentSurvey: false,
      message: null,
    };
  }

  if (params.viewerGroup === 'SISWA') {
    if (params.isStudentCompleted) {
      return {
        blocked: false,
        missingStudentSurvey: false,
        missingParentSurvey: false,
        message: null,
      };
    }
    return {
      blocked: true,
      missingStudentSurvey: true,
      missingParentSurvey: false,
      message:
        'Selesaikan Survei Evaluasi Akhir Semester hingga berstatus TUNTAS terlebih dahulu untuk membuka halaman nilai/rapor.',
    };
  }

  const missingStudent = !params.isStudentCompleted;
  const missingParent = !params.isParentCompleted;
  if (!missingStudent && !missingParent) {
    return {
      blocked: false,
      missingStudentSurvey: false,
      missingParentSurvey: false,
      message: null,
    };
  }

  const message =
    missingStudent && missingParent
      ? 'Akses nilai/rapor sementara dibatasi. Mohon selesaikan Survei Orang Tua dan pastikan putra/putri Anda telah menuntaskan Survei Siswa.'
      : missingParent
      ? 'Akses nilai/rapor sementara dibatasi. Putra/putri Anda sudah TUNTAS, mohon selesaikan Survei Orang Tua terlebih dahulu.'
      : 'Akses nilai/rapor sementara dibatasi. Survei Orang Tua sudah TUNTAS, namun putra/putri Anda belum menuntaskan Survei Siswa.';

  return {
    blocked: true,
    missingStudentSurvey: missingStudent,
    missingParentSurvey: missingParent,
    message,
  };
}

/**
 * Mengevaluasi transisi status otomatis periode survei berdasarkan jadwal starts_at & ends_at:
 * - OPEN -> CLOSED otomatis saat waktu sekarang >= ends_at.
 * - DRAFT -> OPEN otomatis saat waktu sekarang >= starts_at, belum melewati ends_at,
 *   dan tidak ada periode lain yang sedang OPEN.
 * - CLOSED & ARCHIVED tidak pernah dibuka kembali secara otomatis (menghormati kontrol manual).
 */
export function evaluateSurveyPeriodScheduleTransition(params: {
  status: SurveyPeriodStatus;
  startsAt: string | null;
  endsAt: string | null;
  nowMs?: number;
  hasOtherOpenPeriod?: boolean;
}): SurveyPeriodStatus | null {
  const now = params.nowMs ?? Date.now();
  const startMs = params.startsAt ? Date.parse(params.startsAt) : Number.NaN;
  const endMs = params.endsAt ? Date.parse(params.endsAt) : Number.NaN;
  const hasValidStart = Number.isFinite(startMs);
  const hasValidEnd = Number.isFinite(endMs);

  if (params.status === 'OPEN') {
    if (hasValidEnd && now >= endMs) {
      return 'CLOSED';
    }
    return null;
  }

  if (params.status === 'DRAFT') {
    if (!hasValidStart || now < startMs) {
      return null;
    }
    if (hasValidEnd && now >= endMs) {
      // Sudah melewati batas akhir sebelum sempat dibuka -> jangan dibuka
      return null;
    }
    if (params.hasOtherOpenPeriod) {
      return null;
    }
    return 'OPEN';
  }

  return null;
}

/**
 * Memvalidasi aturan transisi status periode survei:
 * - ARCHIVED bersifat permanen (tidak dapat diubah kembali).
 * - OPEN tidak boleh langsung diarsipkan sebelum ditutup (CLOSED).
 * - Periode yang sudah memiliki jawaban tidak dapat dikembalikan ke DRAFT.
 * - Transisi ke OPEN ditolak jika Jadwal Selesai (ends_at) sudah terlewati.
 */
export function validateSurveyPeriodStatusTransition(params: {
  currentStatus: SurveyPeriodStatus;
  nextStatus: SurveyPeriodStatus;
  effectiveEndsAt: string | null;
  hasResponses?: boolean;
  nowMs?: number;
}): { ok: true } | { ok: false; status: number; error: string } {
  if (params.nextStatus === params.currentStatus) {
    return { ok: true };
  }

  if (params.currentStatus === 'ARCHIVED') {
    return {
      ok: false,
      status: 409,
      error:
        'Periode yang sudah diarsipkan bersifat permanen dan tidak dapat diubah statusnya kembali.',
    };
  }

  if (params.nextStatus === 'ARCHIVED' && params.currentStatus === 'OPEN') {
    return {
      ok: false,
      status: 409,
      error:
        'Tutup periode survei terlebih dahulu sebelum mengarsipkannya.',
    };
  }

  if (params.nextStatus === 'DRAFT' && params.hasResponses) {
    return {
      ok: false,
      status: 409,
      error:
        'Periode yang sudah memiliki jawaban masuk tidak dapat dikembalikan ke status DRAFT.',
    };
  }

  if (params.nextStatus === 'OPEN' && params.effectiveEndsAt) {
    const endMs = Date.parse(params.effectiveEndsAt);
    if (Number.isFinite(endMs) && endMs <= (params.nowMs ?? Date.now())) {
      return {
        ok: false,
        status: 400,
        error:
          'Jadwal selesai periode sudah terlewati. Perbarui atau kosongkan Jadwal Selesai sebelum membuka survei.',
      };
    }
  }

  return { ok: true };
}
