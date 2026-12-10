import { CBT_EXAM_CATEGORY_LABELS } from '@/lib/cbt/types';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import type { CbtStudentExamItem } from '@/lib/cbt/student-dashboard-helpers';

export type CbtStudentGradeClassification =
  | 'TUNTAS'
  | 'BELUM_TUNTAS'
  | 'MENUNGGU'
  | 'DISEMBUNYIKAN';

export type CbtStudentGradeFilter = 'ALL' | CbtStudentGradeClassification;

export type CbtStudentGradeSort =
  | 'TERBARU'
  | 'NILAI_TERTINGGI'
  | 'NILAI_TERENDAH'
  | 'JUDUL';

export interface CbtStudentGradesSummary {
  total: number;
  tuntas: number;
  belumTuntas: number;
  menunggu: number;
  disembunyikan: number;
  visibleScoreCount: number;
  averageScore: number | null;
  highestScore: number | null;
}

export const CBT_STUDENT_GRADE_FILTERS: ReadonlyArray<{
  id: CbtStudentGradeFilter;
  label: string;
}> = [
  { id: 'ALL', label: 'Semua' },
  { id: 'TUNTAS', label: 'Tuntas KKM' },
  { id: 'BELUM_TUNTAS', label: 'Belum Tuntas' },
  { id: 'MENUNGGU', label: 'Menunggu Nilai' },
  { id: 'DISEMBUNYIKAN', label: 'Disembunyikan' },
] as const;

export const CBT_STUDENT_GRADE_SORT_OPTIONS: ReadonlyArray<{
  id: CbtStudentGradeSort;
  label: string;
}> = [
  { id: 'TERBARU', label: 'Terbaru Dikumpulkan' },
  { id: 'NILAI_TERTINGGI', label: 'Nilai Tertinggi' },
  { id: 'NILAI_TERENDAH', label: 'Nilai Terendah' },
  { id: 'JUDUL', label: 'Judul Ujian (A–Z)' },
] as const;

export function extractFinishedStudentExams<T extends CbtStudentExamItem>(
  exams: readonly T[]
): T[] {
  return exams.filter((ex) => ex.student_status === 'SELESAI');
}

export function classifyStudentGrade(
  exam: Pick<CbtStudentExamItem, 'can_view_result' | 'passing_grade' | 'attempt'>
): CbtStudentGradeClassification {
  if (!exam.can_view_result) {
    return 'DISEMBUNYIKAN';
  }
  const score = exam.attempt?.final_score;
  if (typeof score !== 'number' || !Number.isFinite(score)) {
    return 'MENUNGGU';
  }
  return score >= Number(exam.passing_grade ?? 0) ? 'TUNTAS' : 'BELUM_TUNTAS';
}

export function isEssayGradingPending(
  exam: Pick<CbtStudentExamItem, 'attempt'>
): boolean {
  if (!exam.attempt) return false;
  return exam.attempt.status === 'SUBMITTED' && !exam.attempt.essay_graded_at;
}

export function formatStudentScore(score: number | null | undefined): string {
  if (typeof score !== 'number' || !Number.isFinite(score)) return '-';
  const rounded = Math.round(score * 100) / 100;
  return Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(2).replace(/\.?0+$/, '');
}

export function formatSubmittedTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'Waktu kumpul belum tercatat';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Waktu kumpul tidak valid';
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function computeStudentGradesSummary(
  finishedExams: ReadonlyArray<
    Pick<CbtStudentExamItem, 'can_view_result' | 'passing_grade' | 'attempt'>
  >
): CbtStudentGradesSummary {
  let tuntas = 0;
  let belumTuntas = 0;
  let menunggu = 0;
  let disembunyikan = 0;
  let visibleSum = 0;
  let visibleScoreCount = 0;
  let highestScore: number | null = null;

  for (const ex of finishedExams) {
    const cls = classifyStudentGrade(ex);
    if (cls === 'TUNTAS') tuntas += 1;
    else if (cls === 'BELUM_TUNTAS') belumTuntas += 1;
    else if (cls === 'MENUNGGU') menunggu += 1;
    else disembunyikan += 1;

    if (cls === 'TUNTAS' || cls === 'BELUM_TUNTAS') {
      const score = ex.attempt?.final_score;
      if (typeof score === 'number' && Number.isFinite(score)) {
        visibleSum += score;
        visibleScoreCount += 1;
        highestScore =
          highestScore === null ? score : Math.max(highestScore, score);
      }
    }
  }

  return {
    total: finishedExams.length,
    tuntas,
    belumTuntas,
    menunggu,
    disembunyikan,
    visibleScoreCount,
    averageScore:
      visibleScoreCount > 0
        ? Math.round((visibleSum / visibleScoreCount) * 10) / 10
        : null,
    highestScore,
  };
}

function getSubmittedTimeMs(exam: CbtStudentExamItem): number {
  const iso = exam.attempt?.submitted_at || exam.end_at || exam.start_at;
  if (!iso) return 0;
  const ms = new Date(iso).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function getSortableScore(exam: CbtStudentExamItem): number | null {
  if (!exam.can_view_result) return null;
  const score = exam.attempt?.final_score;
  return typeof score === 'number' && Number.isFinite(score) ? score : null;
}

export function filterAndSortStudentGrades<T extends CbtStudentExamItem>(
  finishedExams: readonly T[],
  options: {
    filter: CbtStudentGradeFilter;
    searchQuery: string;
    sort: CbtStudentGradeSort;
  }
): T[] {
  const q = options.searchQuery.trim().toLowerCase();
  const filtered = finishedExams.filter((ex) => {
    if (
      options.filter !== 'ALL' &&
      classifyStudentGrade(ex) !== options.filter
    ) {
      return false;
    }
    if (!q) return true;
    const categoryLabel = (
      CBT_EXAM_CATEGORY_LABELS[ex.category] || ''
    ).toLowerCase();
    const title = (ex.title || '').toLowerCase();
    const subject = (ex.subject_name || '').toLowerCase();
    const scheduleName = (ex.schedule?.name || '').toLowerCase();
    return (
      title.includes(q) ||
      subject.includes(q) ||
      scheduleName.includes(q) ||
      categoryLabel.includes(q)
    );
  });

  return [...filtered].sort((a, b) => {
    if (options.sort === 'JUDUL') {
      return a.title.localeCompare(b.title, 'id-ID');
    }
    if (
      options.sort === 'NILAI_TERTINGGI' ||
      options.sort === 'NILAI_TERENDAH'
    ) {
      const scoreA = getSortableScore(a);
      const scoreB = getSortableScore(b);
      if (scoreA !== null && scoreB !== null && scoreA !== scoreB) {
        return options.sort === 'NILAI_TERTINGGI'
          ? scoreB - scoreA
          : scoreA - scoreB;
      }
      if (scoreA !== null && scoreB === null) return -1;
      if (scoreA === null && scoreB !== null) return 1;
    } else {
      const diff = getSubmittedTimeMs(b) - getSubmittedTimeMs(a);
      if (diff !== 0) return diff;
    }
    return a.title.localeCompare(b.title, 'id-ID');
  });
}

export function paginateGradeItems<T>(
  items: readonly T[],
  page: number,
  pageSize: number
): {
  items: T[];
  currentPage: number;
  totalPages: number;
  totalItems: number;
} {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.min(
    totalPages,
    Math.max(1, Math.floor(Number.isFinite(page) ? page : 1))
  );
  const start = (currentPage - 1) * safePageSize;
  return {
    items: items.slice(start, start + safePageSize),
    currentPage,
    totalPages,
    totalItems,
  };
}

export function buildSafeAttemptResultHref(
  attemptId: string | null | undefined
): string | null {
  if (!attemptId || !isValidUuid(attemptId)) return null;
  return `/cbt/hasil/${attemptId.trim()}`;
}
