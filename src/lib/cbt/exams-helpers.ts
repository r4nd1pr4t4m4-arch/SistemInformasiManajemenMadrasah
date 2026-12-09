import {
  CBT_QUESTION_TYPE_ORDER,
  type CbtExamStatus,
  type CbtTimingMode,
  type CbtTypeQuotas,
} from '@/lib/cbt/types';
import {
  CBT_MAX_DURATION_MINUTES,
  CBT_MIN_DURATION_MINUTES,
  validatePerTypeDurations,
} from '@/lib/domain/cbt';

const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function toWibDateString(isoOrDate: string): string {
  const ms = new Date(isoOrDate).getTime();
  if (!Number.isFinite(ms)) return '';
  return new Date(ms + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function matchesExamStatusFilter(
  status: CbtExamStatus,
  filter: 'ALL' | CbtExamStatus
): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'CLOSED') return status === 'CLOSED' || status === 'ARCHIVED';
  return status === filter;
}

export function validateScheduleFormInput(params: {
  name: string;
  startDate: string;
  endDate: string;
}): string | null {
  const trimmedName = params.name.trim();
  if (trimmedName.length < 3 || trimmedName.length > 160) {
    return 'Nama jadwal ujian wajib diisi (3–160 karakter).';
  }
  if (!YMD_REGEX.test(params.startDate) || !YMD_REGEX.test(params.endDate)) {
    return 'Tanggal mulai dan selesai wajib diisi dengan format YYYY-MM-DD.';
  }
  if (params.endDate < params.startDate) {
    return 'Tanggal selesai harus sama atau lebih besar dari tanggal mulai.';
  }
  return null;
}

export function validateExamItemFormInput(params: {
  scheduleId: string;
  scheduleStartDate?: string | null;
  scheduleEndDate?: string | null;
  subjectId: string;
  gradeLevel: string;
  title: string;
  classroomIds: readonly string[];
  startAt: string;
  endAt: string;
  timingMode: CbtTimingMode;
  durationMinutes: number;
  maxViolations: number;
  typeQuotas: CbtTypeQuotas;
  isEditing: boolean;
  status: CbtExamStatus;
}): string | null {
  if (!params.scheduleId) {
    return 'Jadwal ujian induk wajib dipilih.';
  }
  if (!params.subjectId) {
    return 'Mata pelajaran wajib dipilih.';
  }
  if (!params.gradeLevel) {
    return 'Pilih tingkat kelas terlebih dahulu.';
  }
  const trimmedTitle = params.title.trim();
  if (trimmedTitle.length < 3 || trimmedTitle.length > 160) {
    return 'Judul item ujian wajib diisi (3–160 karakter).';
  }
  if (!params.isEditing && params.status === 'ACTIVE') {
    return 'Ujian baru belum memiliki butir soal. Simpan sebagai DRAFT terlebih dahulu hingga kuota soal terpenuhi.';
  }
  if (params.classroomIds.length === 0) {
    return 'Pilih minimal 1 rombel peserta ujian.';
  }

  const startMs = new Date(params.startAt).getTime();
  const endMs = new Date(params.endAt).getTime();
  if (!params.startAt || !params.endAt || Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return 'Jendela mulai masuk dan batas akhir masuk wajib diisi dengan format valid.';
  }
  if (endMs <= startMs) {
    return 'Batas akhir masuk harus lebih besar dari jendela mulai masuk.';
  }

  if (params.scheduleStartDate && params.scheduleEndDate) {
    const startWib = toWibDateString(params.startAt);
    const endWib = toWibDateString(params.endAt);
    if (
      !startWib ||
      !endWib ||
      startWib < params.scheduleStartDate ||
      endWib > params.scheduleEndDate
    ) {
      return `Waktu ujian (${startWib || '?'} s.d. ${endWib || '?'}) wajib berada dalam rentang Jadwal Induk (${params.scheduleStartDate} s.d. ${params.scheduleEndDate}).`;
    }
  }

  const hasEnabledQuota = CBT_QUESTION_TYPE_ORDER.some((qt) => Boolean(params.typeQuotas[qt]?.enabled));
  if (!hasEnabledQuota) {
    return 'Minimal 1 tipe soal harus diaktifkan pada aturan kuota soal.';
  }

  if (params.timingMode === 'GLOBAL') {
    if (
      !Number.isInteger(params.durationMinutes) ||
      params.durationMinutes < CBT_MIN_DURATION_MINUTES ||
      params.durationMinutes > CBT_MAX_DURATION_MINUTES
    ) {
      return `Durasi global harus bilangan bulat antara ${CBT_MIN_DURATION_MINUTES} sampai ${CBT_MAX_DURATION_MINUTES} menit.`;
    }
  } else {
    const perTypeErr = validatePerTypeDurations(params.typeQuotas);
    if (perTypeErr) {
      return perTypeErr;
    }
  }

  if (
    !Number.isInteger(params.maxViolations) ||
    params.maxViolations < 1 ||
    params.maxViolations > 50
  ) {
    return 'Batas pelanggaran harus antara 1 sampai 50.';
  }

  return null;
}

export function validateRemedialFormInput(params: {
  startAt: string;
  endAt: string;
  parentEndDate?: string | null;
}): string | null {
  if (!params.startAt || !params.endAt) {
    return 'Waktu mulai dan batas akhir masuk susulan wajib diisi.';
  }
  const startMs = new Date(params.startAt).getTime();
  const endMs = new Date(params.endAt).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return 'Format tanggal/waktu susulan tidak valid.';
  }
  if (endMs <= startMs) {
    return 'Batas akhir masuk harus lebih besar dari waktu mulai susulan.';
  }
  if (params.parentEndDate) {
    const startWib = toWibDateString(params.startAt);
    if (!startWib || startWib < params.parentEndDate) {
      return `Tanggal mulai susulan tidak boleh sebelum hari terakhir jadwal induk asal (${params.parentEndDate}).`;
    }
  }
  return null;
}
