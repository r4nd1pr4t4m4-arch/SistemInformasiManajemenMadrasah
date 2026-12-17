import {
  CBT_EXAM_CATEGORY_LABELS,
  type CbtExamCategory,
  type CbtQuestionType,
  type CbtTimingMode,
} from '@/lib/cbt/types';
import { hasControlChars } from '@/lib/cbt/login-helpers';

export type CbtStudentExamStatus =
  | 'BELUM_DIMULAI'
  | 'AKTIF'
  | 'SEDANG'
  | 'SELESAI'
  | 'DISKUALIFIKASI'
  | 'BERAKHIR';

export type CbtStudentExamFilter = 'ALL' | CbtStudentExamStatus;

export interface CbtStudentExamSectionDuration {
  type: CbtQuestionType;
  label: string;
  duration_minutes: number;
  question_count: number;
}

export interface CbtStudentExamScheduleInfo {
  id: string;
  name: string;
  category: CbtExamCategory;
  start_date?: string;
  end_date?: string;
  academic_year_name?: string;
  semester?: string;
}

export interface CbtStudentExamAttemptSummary {
  id: string;
  exam_id?: string;
  status: string;
  started_at?: string | null;
  ends_at?: string | null;
  submitted_at?: string | null;
  final_score: number | null;
  essay_graded_at?: string | null;
  violation_count?: number;
}

export interface CbtStudentExamItem {
  id: string;
  title: string;
  category: CbtExamCategory;
  status?: string;
  subject_name: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  timing_mode?: CbtTimingMode;
  require_landscape?: boolean;
  require_exam_app?: boolean;
  exam_app_policy?: 'INHERIT' | 'REQUIRED' | 'OPTIONAL';
  schedule?: CbtStudentExamScheduleInfo | null;
  section_durations?: CbtStudentExamSectionDuration[];
  passing_grade: number;
  require_pin: boolean;
  student_status: CbtStudentExamStatus;
  can_view_result: boolean;
  attempt: CbtStudentExamAttemptSummary | null;
}

export type CbtStudentStatusCounts = Record<CbtStudentExamFilter, number>;

export const CBT_STUDENT_FILTER_ITEMS: ReadonlyArray<{
  id: CbtStudentExamFilter;
  label: string;
}> = [
  { id: 'ALL', label: 'Semua' },
  { id: 'AKTIF', label: 'Aktif' },
  { id: 'SEDANG', label: 'Sedang Dikerjakan' },
  { id: 'BELUM_DIMULAI', label: 'Belum Dimulai' },
  { id: 'SELESAI', label: 'Selesai' },
  { id: 'DISKUALIFIKASI', label: 'Terkunci' },
  { id: 'BERAKHIR', label: 'Waktu Berakhir' },
] as const;

export const CBT_STUDENT_STATUS_META: Record<
  CbtStudentExamStatus,
  { label: string; cls: string }
> = {
  AKTIF: {
    label: 'Siap Dikerjakan',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  SEDANG: {
    label: 'Sedang Dikerjakan',
    cls: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  BELUM_DIMULAI: {
    label: 'Belum Dimulai',
    cls: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  SELESAI: {
    label: 'Selesai',
    cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  DISKUALIFIKASI: {
    label: 'Terkunci / Diskualifikasi',
    cls: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  BERAKHIR: {
    label: 'Waktu Berakhir',
    cls: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

const FALLBACK_STATUS_META = {
  label: 'Tidak Diketahui',
  cls: 'bg-slate-100 text-slate-600 border-slate-200',
};

export function getCbtStudentStatusMeta(
  status: string | null | undefined
): { label: string; cls: string } {
  if (!status) return FALLBACK_STATUS_META;
  return (
    CBT_STUDENT_STATUS_META[status as CbtStudentExamStatus] ??
    FALLBACK_STATUS_META
  );
}

/**
 * Menghitung status efektif ujian siswa berdasarkan waktu acuan (server-synced)
 * tanpa mengubah status terminal/berjalan dari attempt (SEDANG, SELESAI, DISKUALIFIKASI).
 */
export function resolveEffectiveStudentExamStatus(
  exam: Pick<CbtStudentExamItem, 'student_status' | 'status' | 'start_at' | 'end_at' | 'attempt'>,
  referenceNowMs: number
): CbtStudentExamStatus {
  const attemptStatus = exam.attempt?.status;
  if (
    exam.student_status === 'DISKUALIFIKASI' ||
    attemptStatus === 'DISQUALIFIED' ||
    attemptStatus === 'LOCKED'
  ) {
    return 'DISKUALIFIKASI';
  }
  if (
    exam.student_status === 'SELESAI' ||
    attemptStatus === 'SUBMITTED' ||
    attemptStatus === 'GRADED'
  ) {
    return 'SELESAI';
  }
  if (exam.student_status === 'SEDANG' || attemptStatus === 'IN_PROGRESS') {
    return 'SEDANG';
  }
  if (exam.status === 'CLOSED') {
    return 'BERAKHIR';
  }

  const startMs = new Date(exam.start_at).getTime();
  const endMs = new Date(exam.end_at).getTime();
  if (Number.isFinite(endMs) && referenceNowMs > endMs) {
    return 'BERAKHIR';
  }
  if (Number.isFinite(startMs) && referenceNowMs < startMs) {
    return 'BELUM_DIMULAI';
  }
  if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
    return 'AKTIF';
  }
  return exam.student_status;
}

export type CbtExamActionKind = 'START' | 'RESUME' | 'RESULT' | 'NONE';

/**
 * Penjaga status (allowlist) sebelum memicu aksi buka/mulai/lanjut/lihat hasil ujian.
 */
export function canStudentOpenExamAction(
  status: CbtStudentExamStatus,
  hasAttemptId: boolean
): CbtExamActionKind {
  if (status === 'SEDANG') return 'RESUME';
  if (status === 'SELESAI') return hasAttemptId ? 'RESULT' : 'NONE';
  if (status === 'AKTIF') return 'START';
  return 'NONE';
}

export function shouldRequireMobileLandscapeGate(params: {
  requireLandscape?: boolean;
  viewportWidth: number;
  viewportHeight: number;
}): boolean {
  if (!params.requireLandscape) return false;
  if (!Number.isFinite(params.viewportWidth) || !Number.isFinite(params.viewportHeight)) {
    return false;
  }
  const shortSide = Math.min(params.viewportWidth, params.viewportHeight);
  return shortSide < 768 && params.viewportHeight > params.viewportWidth;
}

export const CBT_EXAM_PIN_LENGTH = 6;

export function validateExamPinInput(rawPin: string | null | undefined): {
  valid: boolean;
  normalizedPin: string;
  error: string | null;
} {
  const raw = String(rawPin ?? '');
  if (hasControlChars(raw)) {
    return {
      valid: false,
      normalizedPin: '',
      error: 'PIN ujian mengandung karakter yang tidak valid.',
    };
  }
  const normalizedPin = raw.trim();
  if (!normalizedPin) {
    return {
      valid: false,
      normalizedPin: '',
      error: 'PIN sesi ujian wajib diisi.',
    };
  }
  if (!/^\d{6}$/.test(normalizedPin)) {
    return {
      valid: false,
      normalizedPin: '',
      error: `PIN ujian harus berupa tepat ${CBT_EXAM_PIN_LENGTH} digit angka.`,
    };
  }
  return {
    valid: true,
    normalizedPin,
    error: null,
  };
}

export function computeStudentExamCounts(
  exams: ReadonlyArray<Pick<CbtStudentExamItem, 'student_status'>>
): CbtStudentStatusCounts {
  const counts: CbtStudentStatusCounts = {
    ALL: exams.length,
    AKTIF: 0,
    SEDANG: 0,
    BELUM_DIMULAI: 0,
    SELESAI: 0,
    DISKUALIFIKASI: 0,
    BERAKHIR: 0,
  };
  for (const ex of exams) {
    if (ex.student_status in counts) {
      counts[ex.student_status] += 1;
    }
  }
  return counts;
}

export function filterStudentExams<T extends CbtStudentExamItem>(
  exams: readonly T[],
  filterStatus: CbtStudentExamFilter,
  searchQuery: string
): T[] {
  const q = searchQuery.trim().toLowerCase();
  return exams.filter((ex) => {
    if (filterStatus !== 'ALL' && ex.student_status !== filterStatus) {
      return false;
    }
    if (!q) return true;
    const categoryLabel = (CBT_EXAM_CATEGORY_LABELS[ex.category] || '').toLowerCase();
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
}

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

/**
 * Memformat rentang waktu ujian secara akurat:
 * jika tanggal selesai berbeda hari dari tanggal mulai, tampilkan tanggal lengkap pada waktu selesai.
 */
export function formatStudentExamWindow(
  startIso: string | null | undefined,
  endIso: string | null | undefined
): string {
  if (!startIso || !endIso) return 'Jadwal belum ditetapkan';
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 'Jadwal tidak valid';
  }

  const startText = start.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const endText = isSameCalendarDay(start, end)
    ? end.toLocaleTimeString('id-ID', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : end.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });

  return `${startText} – ${endText}`;
}

export function formatStudentHeaderSubtitle(
  classroomName: string | null | undefined,
  username: string | null | undefined,
  participantNumber?: string | null | undefined
): string {
  const parts = [
    classroomName?.trim() || '',
    participantNumber?.trim() ? `No. ${participantNumber.trim()}` : '',
    username?.trim() || '',
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : 'Peserta Ujian CBT';
}

export function resolveCbtDashboardErrorMessage(
  status: number,
  payload?: { error?: string } | null,
  fallback = 'Terjadi kesalahan saat memproses permintaan CBT.'
): string {
  const serverMessage = typeof payload?.error === 'string' ? payload.error.trim() : '';
  if (serverMessage) return serverMessage;
  if (status === 401) {
    return 'Sesi CBT Anda telah berakhir atau tidak valid. Silakan masuk kembali.';
  }
  if (status === 403) {
    return 'Anda tidak memiliki izin untuk mengakses ujian ini.';
  }
  if (status === 404) {
    return 'Data ujian atau sesi CBT tidak ditemukan.';
  }
  if (status === 409) {
    return 'Status ujian telah berubah atau sudah diselesaikan sebelumnya.';
  }
  if (status === 429) {
    return 'Terlalu banyak permintaan dalam waktu singkat. Silakan tunggu sebentar.';
  }
  if (status >= 500) {
    return 'Layanan CBT sedang mengalami gangguan sementara. Silakan coba lagi.';
  }
  return fallback;
}
