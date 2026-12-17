import type { CbtAiProvider, CbtConfigRow } from '@/lib/cbt/types';
import {
  CBT_EXAM_APP_DEFAULT_MIN_VERSION,
  isSafeExamAppDownloadUrl,
  isValidExamAppVersion,
  normalizeExamAppMinVersion,
} from '@/lib/cbt/exam-app-guard';

export interface CbtCryptoStatus {
  sessionSecretOk: boolean;
  encryptionKeyOk: boolean;
}

export interface CbtConfigFormState {
  appTitle: string;
  appSubtitle: string;
  maxViolations: number;
  showExamResult: boolean;
  enableEssayCanvas: boolean;
  enablePortraitLock: boolean;
  portraitGraceSeconds: number;
  questionInputStart: string;
  questionInputEnd: string;
  enableTeacherReminder: boolean;
  autoActivateExams: boolean;
  autoTimeoutAttempts: boolean;
  allowStudentExamCard: boolean;
  allowQrLogin: boolean;
  requireExamApp: boolean;
  examAppMinVersion: string;
  examAppDownloadUrl: string;
  examAppDownloadObjectKey: string | null;
  examAppMirrorUrl: string;
  aiProvider: CbtAiProvider;
  aiModel: string;
  aiApiKey: string;
  clearAiKey: boolean;
}

export const DEFAULT_CBT_CONFIG_FORM: CbtConfigFormState = {
  appTitle: 'CBT SiM-M',
  appSubtitle: 'Sistem Ujian Berbasis Komputer',
  maxViolations: 3,
  showExamResult: true,
  enableEssayCanvas: true,
  enablePortraitLock: false,
  portraitGraceSeconds: 20,
  questionInputStart: '',
  questionInputEnd: '',
  enableTeacherReminder: false,
  autoActivateExams: true,
  autoTimeoutAttempts: true,
  allowStudentExamCard: false,
  allowQrLogin: false,
  requireExamApp: false,
  examAppMinVersion: CBT_EXAM_APP_DEFAULT_MIN_VERSION,
  examAppDownloadUrl: '',
  examAppDownloadObjectKey: null,
  examAppMirrorUrl: '',
  aiProvider: 'NONE',
  aiModel: '',
  aiApiKey: '',
  clearAiKey: false,
};

export interface AuditActionOption {
  value: string;
  label: string;
}

export const CBT_AUDIT_ACTION_OPTIONS: readonly AuditActionOption[] = [
  { value: 'UPDATE_CONFIG', label: 'UPDATE_CONFIG — Ubah Konfigurasi' },
  { value: 'CREATE_SCHEDULE', label: 'CREATE_SCHEDULE — Buat Jadwal Induk' },
  { value: 'UPDATE_SCHEDULE', label: 'UPDATE_SCHEDULE — Ubah Jadwal Induk' },
  { value: 'DELETE_SCHEDULE', label: 'DELETE_SCHEDULE — Hapus Jadwal Induk' },
  { value: 'CREATE_EXAM', label: 'CREATE_EXAM — Buat Sesi Ujian' },
  { value: 'UPDATE_EXAM', label: 'UPDATE_EXAM — Ubah Sesi Ujian' },
  { value: 'UPDATE_EXAM_STATUS', label: 'UPDATE_EXAM_STATUS — Ubah Status Ujian' },
  { value: 'DELETE_EXAM', label: 'DELETE_EXAM — Hapus Sesi Ujian' },
  { value: 'REGENERATE_PIN', label: 'REGENERATE_PIN — Terbitkan PIN Baru' },
  { value: 'SAVE_QUESTIONS', label: 'SAVE_QUESTIONS — Simpan Butir Soal' },
  { value: 'DELETE_QUESTIONS', label: 'DELETE_QUESTIONS — Hapus Butir Soal' },
  { value: 'UPLOAD_MEDIA', label: 'UPLOAD_MEDIA — Unggah Media R2' },
  { value: 'DELETE_MEDIA', label: 'DELETE_MEDIA — Hapus Media R2' },
  { value: 'UPLOAD_EXAM_APP_APK', label: 'UPLOAD_EXAM_APP_APK — Unggah APK UjianGuard' },
  { value: 'DELETE_EXAM_APP_APK', label: 'DELETE_EXAM_APP_APK — Hapus APK UjianGuard' },
  { value: 'GENERATE_ACCOUNTS', label: 'GENERATE_ACCOUNTS — Generate Akun Peserta' },
  { value: 'UPSERT_ACCOUNT', label: 'UPSERT_ACCOUNT — Tambah/Ubah Akun Peserta' },
  { value: 'RESET_PASSWORD', label: 'RESET_PASSWORD — Reset Password Peserta' },
  { value: 'RESET_LOGIN', label: 'RESET_LOGIN — Reset Sesi Login Peserta' },
  { value: 'PRINT_CARDS', label: 'PRINT_CARDS — Cetak Kartu Peserta' },
  { value: 'TOGGLE_EXAM_CARD_GLOBAL', label: 'TOGGLE_EXAM_CARD_GLOBAL — Akses Kartu Global' },
  { value: 'TOGGLE_EXAM_CARD_STUDENTS', label: 'TOGGLE_EXAM_CARD_STUDENTS — Akses Kartu Siswa' },
  { value: 'UNLOCK_ATTEMPT', label: 'UNLOCK_ATTEMPT — Buka Kunci Sesi Siswa' },
  { value: 'RESET_ATTEMPT', label: 'RESET_ATTEMPT — Reset Pengerjaan Siswa' },
  { value: 'FORCE_SUBMIT', label: 'FORCE_SUBMIT — Paksa Kumpulkan Sesi' },
  { value: 'BROADCAST_NOTIF', label: 'BROADCAST_NOTIF — Kirim Pengumuman' },
  { value: 'GRADE_ESSAY', label: 'GRADE_ESSAY — Koreksi Nilai Esai' },
  { value: 'SYNC_GRADES', label: 'SYNC_GRADES — Sinkron ke Penilaian' },
] as const;

const AUDIT_ACTION_LABEL_MAP = new Map<string, string>(
  CBT_AUDIT_ACTION_OPTIONS.map((item) => [item.value, item.label])
);

/**
 * Mengonversi ISO timestamp menjadi format input `datetime-local` (`YYYY-MM-DDTHH:mm`).
 */
export function toLocalDatetimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

/**
 * Mengonversi baris konfigurasi dari API menjadi state form yang terstruktur.
 */
export function mapConfigRowToFormState(config: CbtConfigRow): CbtConfigFormState {
  return {
    appTitle: config.app_title,
    appSubtitle: config.app_subtitle,
    maxViolations: config.max_violations,
    showExamResult: config.show_exam_result,
    enableEssayCanvas: config.enable_essay_canvas,
    enablePortraitLock: config.enable_portrait_lock,
    portraitGraceSeconds: config.portrait_grace_seconds,
    questionInputStart: toLocalDatetimeInput(config.question_input_start_at),
    questionInputEnd: toLocalDatetimeInput(config.question_input_end_at),
    enableTeacherReminder: config.enable_teacher_reminder,
    autoActivateExams: config.auto_activate_exams,
    autoTimeoutAttempts: config.auto_timeout_attempts,
    allowStudentExamCard: Boolean(config.allow_student_exam_card),
    allowQrLogin: Boolean(config.allow_qr_login),
    requireExamApp: Boolean(config.require_exam_app),
    examAppMinVersion: normalizeExamAppMinVersion(config.exam_app_min_version),
    examAppDownloadUrl: config.exam_app_download_url || '',
    examAppDownloadObjectKey: config.exam_app_download_object_key || null,
    examAppMirrorUrl: config.exam_app_mirror_url || '',
    aiProvider: config.ai_provider,
    aiModel: config.ai_model || '',
    aiApiKey: '',
    clearAiKey: false,
  };
}

/**
 * Memvalidasi & menormalisasi input tanggal opsional ke string ISO 8601.
 */
export function parseOptionalIsoDate(
  raw: string | null | undefined
): { valid: boolean; iso: string | null } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed) {
    return { valid: true, iso: null };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return { valid: false, iso: null };
  }
  return { valid: true, iso: parsed.toISOString() };
}

/**
 * Validasi penuh form konfigurasi CBT sebelum dikirim ke `PUT /api/cbt/config`.
 */
export function validateCbtConfigFormInput(
  input: CbtConfigFormState
): { ok: true; startIso: string | null; endIso: string | null } | { ok: false; error: string } {
  const title = input.appTitle.trim();
  if (title.length < 2 || title.length > 100) {
    return { ok: false, error: 'Nama aplikasi CBT harus berisi 2 hingga 100 karakter.' };
  }

  const subtitle = input.appSubtitle.trim();
  if (subtitle.length < 2 || subtitle.length > 180) {
    return { ok: false, error: 'Subjudul halaman CBT harus berisi 2 hingga 180 karakter.' };
  }

  const maxViol = Number(input.maxViolations);
  if (!Number.isInteger(maxViol) || maxViol < 1 || maxViol > 50) {
    return { ok: false, error: 'Batas maksimal pelanggaran harus bilangan bulat 1 hingga 50.' };
  }

  const grace = Number(input.portraitGraceSeconds);
  if (!Number.isInteger(grace) || grace < 5 || grace > 120) {
    return { ok: false, error: 'Toleransi kunci orientasi harus bilangan bulat 5 hingga 120 detik.' };
  }

  const parsedStart = parseOptionalIsoDate(input.questionInputStart);
  if (!parsedStart.valid) {
    return { ok: false, error: 'Format tanggal mulai periode input soal tidak valid.' };
  }

  const parsedEnd = parseOptionalIsoDate(input.questionInputEnd);
  if (!parsedEnd.valid) {
    return { ok: false, error: 'Format tanggal akhir periode input soal tidak valid.' };
  }

  if (parsedStart.iso && parsedEnd.iso) {
    if (new Date(parsedEnd.iso).getTime() <= new Date(parsedStart.iso).getTime()) {
      return {
        ok: false,
        error: 'Batas akhir input soal harus lebih lambat daripada waktu mulai periode.',
      };
    }
  }

  if (input.aiModel.trim().length > 100) {
    return { ok: false, error: 'Nama model AI maksimal 100 karakter.' };
  }

  const trimmedKey = input.aiApiKey.trim();
  if (trimmedKey.length > 300) {
    return { ok: false, error: 'API Key AI maksimal 300 karakter.' };
  }

  if (input.clearAiKey && trimmedKey.length > 0) {
    return {
      ok: false,
      error: 'Tidak dapat mengisi API Key baru sekaligus mencentang hapus API Key.',
    };
  }

  if (!isValidExamAppVersion(input.examAppMinVersion)) {
    return {
      ok: false,
      error: 'Format Versi Minimal Aplikasi UjianGuard tidak valid (contoh: 1.0 atau 1.2.1).',
    };
  }

  if (!isSafeExamAppDownloadUrl(input.examAppDownloadUrl)) {
    return {
      ok: false,
      error:
        'URL Unduh Utama APK tidak valid. Gunakan tautan HTTPS (https://...) atau path internal (/...).',
    };
  }

  if (!isSafeExamAppDownloadUrl(input.examAppMirrorUrl)) {
    return {
      ok: false,
      error:
        'URL Alternatif/Mirror APK tidak valid. Gunakan tautan HTTPS (https://...) atau path internal (/...).',
    };
  }

  return { ok: true, startIso: parsedStart.iso, endIso: parsedEnd.iso };
}

/**
 * Membersihkan query pencarian log sebelum disisipkan ke filter PostgREST `.or(...)`
 * agar bebas dari filter-injection dan syntax error.
 */
export function sanitizeLogsSearchQuery(raw: string): string {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/[%_,().*\\"']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
}

/**
 * Menjaga parameter pagination log agar aman dari `NaN`, angka negatif, atau rentang ekstrem.
 */
export function parseLogsPaginationParams(
  rawPage: string | null,
  rawPageSize: string | null
): { page: number; pageSize: number; from: number; to: number } {
  const parsedPage = Number.parseInt(rawPage || '1', 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? Math.min(10_000, parsedPage) : 1;

  const parsedSize = Number.parseInt(rawPageSize || '25', 10);
  const pageSize = Number.isFinite(parsedSize)
    ? Math.min(100, Math.max(10, parsedSize))
    : 25;

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  return { page, pageSize, from, to };
}

/**
 * Menetralkan formula injection (`=`, `+`, `-`, `@`, tab, CR) saat mengekspor CSV untuk Excel.
 */
export function escapeCsvCellSafe(value: unknown): string {
  const raw = String(value ?? '');
  const trimmedLeading = raw.replace(/^[\s\u00A0]+/, '');
  const needsFormulaGuard = /^[=+\-@\t\r]/.test(raw) || /^[=+\-@]/.test(trimmedLeading);
  const neutralized = needsFormulaGuard ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

/**
 * Mengembalikan label ramah pengguna untuk kode aksi log aktivitas CBT.
 */
export function formatAuditActionLabel(action: string): string {
  return AUDIT_ACTION_LABEL_MAP.get(action) || action;
}
