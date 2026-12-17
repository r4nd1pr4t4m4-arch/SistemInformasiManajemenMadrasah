// =============================================================================
// Shared Types & Domain Constants for DB-6 Layanan Publik
// (Modul Buku Tamu & Modul Pengumuman Kelulusan)
// =============================================================================

export type BukuTamuVisitType = 'INDIVIDU' | 'ROMBONGAN';
export type BukuTamuVisitSource = 'PUBLIK' | 'MANUAL';
export type BukuTamuVisitStatus =
  | 'MENUNGGU_VERIFIKASI'
  | 'SEDANG_BERKUNJUNG'
  | 'SELESAI'
  | 'DITOLAK';

export interface ServiceDaySchedule {
  enabled: boolean;
  open: string; // HH:MM (WIB)
  close: string; // HH:MM (WIB)
}

/** Key '1' = Senin .. '7' = Minggu */
export type ServiceHoursMap = Record<string, ServiceDaySchedule>;

export interface BukuTamuSettings {
  id: number;
  service_hours_json: ServiceHoursMap;
  service_info_text: string;
  guest_rules_text: string;
  show_public_feedback: boolean;
  updated_by: string | null;
  updated_at: string;
}

export interface BukuTamuClosedDate {
  id: string;
  start_date: string; // YYYY-MM-DD
  end_date: string; // YYYY-MM-DD
  reason: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
}

export interface BukuTamuMasterOption {
  id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  usage_count?: number;
}

export interface BukuTamuVisitMember {
  id?: string;
  visit_id?: string;
  full_name: string;
  role_or_note?: string | null;
  phone_number?: string | null;
  same_institution_as_leader: boolean;
  institution_name?: string | null;
  sort_order?: number;
}

export interface BukuTamuVisit {
  id: string;
  visit_code: string;
  visit_date: string;
  visit_type: BukuTamuVisitType;
  source: BukuTamuVisitSource;
  guest_name: string;
  institution_name: string;
  phone_number: string;
  total_guests: number;
  category_id: string | null;
  category_name_snapshot: string;
  unit_id: string | null;
  unit_name_snapshot: string;
  target_gtk_profile_id: string | null;
  target_gtk_name_snapshot: string | null;
  purpose: string;
  signature_r2_key: string | null;
  status: BukuTamuVisitStatus;
  submitted_at: string;
  verified_at: string | null;
  verified_by: string | null;
  verified_by_name: string | null;
  rejection_reason: string | null;
  checked_out_at: string | null;
  checked_out_by_type: 'PETUGAS' | 'TAMU' | null;
  checked_out_by_name: string | null;
  rating: number | null;
  feedback_text: string | null;
  feedback_is_anonymous: boolean;
  feedback_submitted_at: string | null;
  updated_by: string | null;
  updated_at: string;
  members?: BukuTamuVisitMember[];
}

export const BUKU_TAMU_MAX_TOTAL_GUESTS = 25;
export const BUKU_TAMU_MIN_ROMBONGAN_TOTAL = 2;

export const DEFAULT_SERVICE_HOURS: ServiceHoursMap = {
  '1': { enabled: true, open: '07:00', close: '15:00' },
  '2': { enabled: true, open: '07:00', close: '15:00' },
  '3': { enabled: true, open: '07:00', close: '15:00' },
  '4': { enabled: true, open: '07:00', close: '15:00' },
  '5': { enabled: true, open: '07:00', close: '11:30' },
  '6': { enabled: true, open: '07:00', close: '13:00' },
  '7': { enabled: false, open: '07:00', close: '12:00' },
};

export const DAY_LABELS_ID: Record<string, string> = {
  '1': 'Senin',
  '2': 'Selasa',
  '3': 'Rabu',
  '4': 'Kamis',
  '5': 'Jumat',
  '6': 'Sabtu',
  '7': 'Minggu',
};

// -----------------------------------------------------------------------------
// Pengumuman Kelulusan
// -----------------------------------------------------------------------------

export type KelulusanStatus = 'LULUS' | 'TIDAK_LULUS' | 'DITUNDA';

export interface PredicateRule {
  label: string;
  min: number;
  max: number;
}

export const DEFAULT_PREDICATE_RULES: PredicateRule[] = [
  { label: 'Sangat Baik', min: 90, max: 100 },
  { label: 'Baik', min: 80, max: 89.99 },
  { label: 'Cukup', min: 70, max: 79.99 },
  { label: 'Kurang', min: 0, max: 69.99 },
];

export interface KelulusanPeriod {
  id: string;
  title: string;
  academic_year_label: string;
  is_active: boolean;
  is_archived: boolean;
  open_at: string;
  close_at: string | null;
  welcome_message: string;
  announcement_notice: string;
  pass_message: string;
  fail_message: string;
  pending_intro_message: string;
  predicate_rules_json: PredicateRule[];
  created_by: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface KelulusanStudent {
  id: string;
  period_id: string;
  verification_code: string;
  source_student_id: string | null;
  nisn: string;
  nis: string | null;
  exam_number: string | null;
  full_name: string;
  photo_url: string | null;
  class_id: string | null;
  class_name: string;
  status: KelulusanStatus;
  pending_reason: string | null;
  average_score: number | null;
  predicate: string | null;
  student_note: string | null;
  first_checked_at: string | null;
  last_checked_at: string | null;
  check_count: number;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export type KelulusanPublicPhase = 'NO_PERIOD' | 'COUNTDOWN' | 'OPEN' | 'CLOSED';
