export interface AnalisisExamOption {
  id: string;
  title: string;
  schedule_name?: string | null;
  grade_level?: string | null;
  subject_name?: string;
  status?: string;
}

export interface PgAnalysisItem {
  no: number;
  question_id: string;
  stem: string;
  correctKey: string;
  correctCount: number;
  totalN: number;
  pIndex: number;
  dIndex: number;
  difficultyLabel: string;
  distractorStatus: string;
  recommendation: string;
  distribution: Record<string, number>;
}

export interface PgkAnalysisItem {
  no: number;
  question_id: string;
  stem: string;
  correctCount: number;
  totalN: number;
  pIndex: number;
  difficultyLabel: string;
}

export interface SimpleWrongItem {
  no: number;
  question_id: string;
  stem: string;
  correctCount: number;
  totalN: number;
  pIndex: number;
  wrongStudents: string[];
}

export interface IsianAnalysisItem {
  no: number;
  question_id: string;
  stem: string;
  correctCount: number;
  totalN: number;
  pIndex: number;
  dIndex: number;
  difficultyLabel: string;
  wrongStudents: string[];
}

export interface EsaiAnalysisItem {
  no: number;
  question_id: string;
  stem: string;
  weight: number;
  avgScore: number;
  responsesCount: number;
  ungradedCount: number;
}

export interface StudentReportItem {
  attempt_id: string;
  student_name: string;
  classroom_name: string;
  final_score: number;
  correct: number;
  wrong: number;
  passed: boolean;
}

export interface ClassRecapItem {
  classroom: string;
  count: number;
  avg: number;
  highest: number;
  lowest: number;
  passed: number;
  passRate: number;
}

export interface AnalysisData {
  exam: { id: string; title: string; passing_grade: number };
  totalParticipants: number;
  pgItems: PgAnalysisItem[];
  pgkItems: PgkAnalysisItem[];
  bsItems: SimpleWrongItem[];
  jodohItems: SimpleWrongItem[];
  isianItems: IsianAnalysisItem[];
  esaiItems: EsaiAnalysisItem[];
  studentReports: StudentReportItem[];
  classRecaps: ClassRecapItem[];
}

export type AnalysisTab = 'PG' | 'PGK' | 'BS' | 'JODOH' | 'ISIAN' | 'ESAI' | 'SISWA' | 'KELAS';

export type StudentPassFilter = 'ALL' | 'PASSED' | 'FAILED';

export interface AnalysisOverviewStats {
  totalParticipants: number;
  kkm: number;
  avgScore: number;
  passRate: number;
  passedCount: number;
  needsRevisionCount: number;
  ungradedEssayTotal: number;
  totalQuestions: number;
}

/**
 * Klasifikasi tingkat kesukaran butir soal berdasarkan indeks proporsi benar (P).
 */
export function classifyDifficultyLabel(pIndex: number): 'Mudah' | 'Sedang' | 'Sulit' {
  if (pIndex > 0.7) return 'Mudah';
  if (pIndex >= 0.3) return 'Sedang';
  return 'Sulit';
}

/**
 * Klasifikasi rekomendasi tindak lanjut butir soal berdasarkan daya beda (D)
 * serta kecukupan ukuran sampel peserta.
 */
export function classifyItemRecommendation(
  totalN: number,
  dIndex: number
): 'Sampel Kurang' | 'Baik (Pertahankan)' | 'Cukup (Revisi Ringan)' | 'Revisi / Ganti' {
  if (totalN < 4) return 'Sampel Kurang';
  if (dIndex >= 0.3) return 'Baik (Pertahankan)';
  if (dIndex >= 0.2) return 'Cukup (Revisi Ringan)';
  return 'Revisi / Ganti';
}

/**
 * Menghitung efektivitas pengecoh (distractor) opsi PG yang dipilih minimal 5% peserta.
 */
export function computeDistractorEffectiveness(
  totalN: number,
  correctKey: string,
  optionIds: readonly string[],
  distribution: Record<string, number>
): string {
  const normalizedCorrect = correctKey.trim().toUpperCase();
  const normalizedDist: Record<string, number> = {};
  for (const [key, count] of Object.entries(distribution)) {
    const normKey = key.trim().toUpperCase();
    if (!normKey) continue;
    normalizedDist[normKey] = (normalizedDist[normKey] || 0) + Number(count || 0);
  }

  const seenOptions = new Set<string>();
  const distractorIds: string[] = [];
  for (const rawId of optionIds) {
    const id = rawId.trim().toUpperCase();
    if (!id || id === '-' || id === normalizedCorrect || seenOptions.has(id)) continue;
    seenOptions.add(id);
    distractorIds.push(id);
  }

  if (totalN < 4) return 'Sampel Kurang';
  if (distractorIds.length === 0) return '-';

  const effectiveDistractors = distractorIds.filter(
    (id) => (normalizedDist[id] || 0) / totalN >= 0.05
  ).length;

  if (effectiveDistractors === distractorIds.length) {
    return `Efektif (${effectiveDistractors}/${distractorIds.length})`;
  }
  return `Revisi Pengecoh (${effectiveDistractors}/${distractorIds.length})`;
}

/**
 * Menghitung metrik ringkasan eksekutif dari payload analisis ujian CBT.
 */
export function computeAnalysisOverview(data: AnalysisData | null): AnalysisOverviewStats {
  if (!data) {
    return {
      totalParticipants: 0,
      kkm: 0,
      avgScore: 0,
      passRate: 0,
      passedCount: 0,
      needsRevisionCount: 0,
      ungradedEssayTotal: 0,
      totalQuestions: 0,
    };
  }

  const reports = data.studentReports || [];
  const totalParticipants = data.totalParticipants ?? reports.length;
  const kkm = Number(data.exam?.passing_grade ?? 75);
  const passedCount = reports.filter((r) => r.passed).length;
  const avgScore =
    reports.length > 0
      ? Number((reports.reduce((acc, r) => acc + Number(r.final_score || 0), 0) / reports.length).toFixed(1))
      : 0;
  const passRate = reports.length > 0 ? Math.round((passedCount / reports.length) * 100) : 0;

  const pgRevisionCount = (data.pgItems || []).filter(
    (item) => item.recommendation === 'Revisi / Ganti'
  ).length;
  const isianRevisionCount = (data.isianItems || []).filter(
    (item) => totalParticipants >= 4 && item.dIndex < 0.2
  ).length;

  const ungradedEssayTotal = (data.esaiItems || []).reduce(
    (acc, item) => acc + Number(item.ungradedCount || 0),
    0
  );

  const totalQuestions =
    (data.pgItems?.length || 0) +
    (data.pgkItems?.length || 0) +
    (data.bsItems?.length || 0) +
    (data.jodohItems?.length || 0) +
    (data.isianItems?.length || 0) +
    (data.esaiItems?.length || 0);

  return {
    totalParticipants,
    kkm,
    avgScore,
    passRate,
    passedCount,
    needsRevisionCount: pgRevisionCount + isianRevisionCount,
    ungradedEssayTotal,
    totalQuestions,
  };
}

/**
 * Memfilter laporan peserta berdasarkan status ketuntasan KKM dan kata kunci nama/kelas.
 */
export function filterStudentReports(
  reports: readonly StudentReportItem[],
  search: string,
  status: StudentPassFilter
): StudentReportItem[] {
  const q = search.trim().toLowerCase();
  return reports.filter((item) => {
    if (status === 'PASSED' && !item.passed) return false;
    if (status === 'FAILED' && item.passed) return false;
    if (!q) return true;
    const nameMatch = item.student_name.toLowerCase().includes(q);
    const clsMatch = item.classroom_name.toLowerCase().includes(q);
    return nameMatch || clsMatch;
  });
}

/**
 * Memfilter item analisis soal berdasarkan nomor soal (`#3` / `3`) atau cuplikan teks soal.
 */
export function filterAnalysisQuestionItems<T extends { no: number; stem: string }>(
  items: readonly T[],
  search: string
): T[] {
  const q = search.trim().toLowerCase();
  if (!q) return [...items];
  const numericQuery = q.startsWith('#') ? q.slice(1) : q;
  return items.filter((item) => {
    if (`#${item.no}` === q || String(item.no) === numericQuery) return true;
    return item.stem.toLowerCase().includes(q);
  });
}
