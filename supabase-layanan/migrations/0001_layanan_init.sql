-- =============================================================================
-- SIMMS DB-6: Layanan Publik (Buku Tamu & Pengumuman Kelulusan)
-- Jalankan di SQL Editor project Supabase DB-6 (supabase-layanan).
-- Semua tabel mengaktifkan RLS tanpa policy publik (zero public access);
-- seluruh akses dilakukan server-only melalui service_role.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. MODUL BUKU TAMU (buku_tamu_*)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.buku_tamu_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  service_hours_json JSONB NOT NULL DEFAULT '{
    "1": {"enabled": true, "open": "07:00", "close": "15:00"},
    "2": {"enabled": true, "open": "07:00", "close": "15:00"},
    "3": {"enabled": true, "open": "07:00", "close": "15:00"},
    "4": {"enabled": true, "open": "07:00", "close": "15:00"},
    "5": {"enabled": true, "open": "07:00", "close": "11:30"},
    "6": {"enabled": true, "open": "07:00", "close": "13:00"},
    "7": {"enabled": false, "open": "07:00", "close": "12:00"}
  }'::jsonb,
  service_info_text TEXT NOT NULL DEFAULT 'Layanan penerimaan tamu madrasah dibuka sesuai jam operasional. Silakan isi buku tamu digital ini sebelum menemui petugas atau GTK tujuan.',
  guest_rules_text TEXT NOT NULL DEFAULT E'1. Berpakaian rapi, sopan, dan menjaga ketertiban lingkungan madrasah.\n2. Mengisi Buku Tamu Digital dengan data yang benar serta membubuhkan tanda tangan.\n3. Menunggu konfirmasi dari Guru Piket sebelum menuju ruangan tujuan.\n4. Melakukan Check-Out setelah selesai berkunjung.',
  show_public_feedback BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.buku_tamu_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.buku_tamu_closed_dates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  reason TEXT NOT NULL DEFAULT 'Layanan buku tamu ditutup',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_buku_tamu_closed_dates_range CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_buku_tamu_closed_dates_active
  ON public.buku_tamu_closed_dates (is_active, start_date, end_date);

CREATE TABLE IF NOT EXISTS public.buku_tamu_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.buku_tamu_categories (name, sort_order) VALUES
  ('Orang Tua / Wali Murid', 1),
  ('Instansi Pemerintah / Kemenag', 2),
  ('Tamu Sekolah / Madrasah Lain', 3),
  ('Alumni', 4),
  ('Mitra / Media / Vendor', 5),
  ('Umum', 6)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.buku_tamu_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.buku_tamu_units (name, sort_order) VALUES
  ('Kepala Madrasah', 1),
  ('Tata Usaha (TU)', 2),
  ('Waka Kurikulum', 3),
  ('Waka Kesiswaan', 4),
  ('Waka Sarpras & Humas', 5),
  ('Bimbingan Konseling (BK)', 6),
  ('Perpustakaan / Layanan Umum', 7)
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.buku_tamu_visits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_code TEXT NOT NULL UNIQUE,
  visit_date DATE NOT NULL,
  visit_type TEXT NOT NULL CHECK (visit_type IN ('INDIVIDU', 'ROMBONGAN')),
  source TEXT NOT NULL DEFAULT 'PUBLIK' CHECK (source IN ('PUBLIK', 'MANUAL')),
  guest_name TEXT NOT NULL,
  institution_name TEXT NOT NULL,
  phone_number TEXT NOT NULL,
  total_guests INT NOT NULL DEFAULT 1 CHECK (total_guests >= 1 AND total_guests <= 25),
  category_id UUID REFERENCES public.buku_tamu_categories(id) ON DELETE SET NULL,
  category_name_snapshot TEXT NOT NULL,
  unit_id UUID REFERENCES public.buku_tamu_units(id) ON DELETE SET NULL,
  unit_name_snapshot TEXT NOT NULL,
  target_gtk_profile_id TEXT,
  target_gtk_name_snapshot TEXT,
  purpose TEXT NOT NULL,
  signature_r2_key TEXT,
  status TEXT NOT NULL DEFAULT 'MENUNGGU_VERIFIKASI'
    CHECK (status IN ('MENUNGGU_VERIFIKASI', 'SEDANG_BERKUNJUNG', 'SELESAI', 'DITOLAK')),
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  verified_at TIMESTAMPTZ,
  verified_by TEXT,
  verified_by_name TEXT,
  rejection_reason TEXT,
  checked_out_at TIMESTAMPTZ,
  checked_out_by_type TEXT CHECK (checked_out_by_type IS NULL OR checked_out_by_type IN ('PETUGAS', 'TAMU')),
  checked_out_by_name TEXT,
  rating SMALLINT CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
  feedback_text TEXT,
  feedback_is_anonymous BOOLEAN NOT NULL DEFAULT FALSE,
  feedback_submitted_at TIMESTAMPTZ,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_buku_tamu_visits_date_status
  ON public.buku_tamu_visits (visit_date DESC, status);
CREATE INDEX IF NOT EXISTS idx_buku_tamu_visits_submitted_at
  ON public.buku_tamu_visits (submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_buku_tamu_visits_dup_check
  ON public.buku_tamu_visits (phone_number, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_buku_tamu_visits_feedback
  ON public.buku_tamu_visits (feedback_submitted_at DESC)
  WHERE rating IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.buku_tamu_visit_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id UUID NOT NULL REFERENCES public.buku_tamu_visits(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  role_or_note TEXT,
  phone_number TEXT,
  same_institution_as_leader BOOLEAN NOT NULL DEFAULT TRUE,
  institution_name TEXT,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_buku_tamu_visit_members_visit_id
  ON public.buku_tamu_visit_members (visit_id, sort_order);

CREATE TABLE IF NOT EXISTS public.buku_tamu_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id UUID REFERENCES public.buku_tamu_visits(id) ON DELETE SET NULL,
  visit_code_snapshot TEXT,
  action TEXT NOT NULL,
  actor_user_id TEXT,
  actor_name TEXT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_buku_tamu_audit_logs_visit_id
  ON public.buku_tamu_audit_logs (visit_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 2. MODUL PENGUMUMAN KELULUSAN (kelulusan_*)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.kelulusan_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  academic_year_label TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  open_at TIMESTAMPTZ NOT NULL,
  close_at TIMESTAMPTZ,
  welcome_message TEXT NOT NULL DEFAULT 'Selamat datang di laman resmi Pengumuman Kelulusan. Masukkan NISN Anda untuk melihat hasil kelulusan.',
  announcement_notice TEXT NOT NULL DEFAULT 'Dihimbau kepada seluruh peserta didik untuk merayakan kelulusan dengan penuh rasa syukur, tertib, serta tidak melakukan aksi konvoi maupun corat-coret seragam.',
  pass_message TEXT NOT NULL DEFAULT 'Selamat atas kelulusan Anda! Semoga ilmu yang diperoleh menjadi berkah dan pembuka jalan menuju masa depan yang gemilang.',
  fail_message TEXT NOT NULL DEFAULT 'Tetap semangat dan jangan berkecil hati. Silakan menghubungi Wali Kelas atau bagian Kurikulum madrasah untuk informasi pendampingan lebih lanjut.',
  pending_intro_message TEXT NOT NULL DEFAULT 'Pengumuman kelulusan Anda saat ini masih berstatus DITUNDA. Mohon segera menindaklanjuti keterangan berikut ini.',
  predicate_rules_json JSONB NOT NULL DEFAULT '[
    {"label": "Sangat Baik", "min": 90, "max": 100},
    {"label": "Baik", "min": 80, "max": 89.99},
    {"label": "Cukup", "min": 70, "max": 79.99},
    {"label": "Kurang", "min": 0, "max": 69.99}
  ]'::jsonb,
  created_by TEXT,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_kelulusan_period_window CHECK (close_at IS NULL OR close_at > open_at)
);

-- Maksimal 1 periode yang aktif pada satu waktu
CREATE UNIQUE INDEX IF NOT EXISTS idx_kelulusan_single_active_period
  ON public.kelulusan_periods (is_active)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_kelulusan_periods_created
  ON public.kelulusan_periods (created_at DESC);

CREATE TABLE IF NOT EXISTS public.kelulusan_students (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES public.kelulusan_periods(id) ON DELETE CASCADE,
  verification_code TEXT NOT NULL UNIQUE,
  source_student_id TEXT,
  nisn TEXT NOT NULL,
  nis TEXT,
  exam_number TEXT,
  full_name TEXT NOT NULL,
  photo_url TEXT,
  class_id TEXT,
  class_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'LULUS'
    CHECK (status IN ('LULUS', 'TIDAK_LULUS', 'DITUNDA')),
  pending_reason TEXT,
  average_score NUMERIC(5, 2),
  predicate TEXT,
  student_note TEXT,
  first_checked_at TIMESTAMPTZ,
  last_checked_at TIMESTAMPTZ,
  check_count INT NOT NULL DEFAULT 0,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_kelulusan_period_nisn UNIQUE (period_id, nisn)
);

CREATE INDEX IF NOT EXISTS idx_kelulusan_students_period_class
  ON public.kelulusan_students (period_id, class_id, full_name);
CREATE INDEX IF NOT EXISTS idx_kelulusan_students_period_nisn
  ON public.kelulusan_students (period_id, nisn);

CREATE TABLE IF NOT EXISTS public.kelulusan_check_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES public.kelulusan_periods(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.kelulusan_students(id) ON DELETE CASCADE,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ip_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_kelulusan_check_logs_student
  ON public.kelulusan_check_logs (student_id, checked_at DESC);

CREATE TABLE IF NOT EXISTS public.kelulusan_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID REFERENCES public.kelulusan_periods(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  actor_user_id TEXT,
  actor_name TEXT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kelulusan_audit_logs_period
  ON public.kelulusan_audit_logs (period_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. KEAMANAN RLS & GRANT SERVICE_ROLE (ZERO PUBLIC ACCESS)
-- -----------------------------------------------------------------------------

ALTER TABLE public.buku_tamu_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buku_tamu_closed_dates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buku_tamu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buku_tamu_units ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buku_tamu_visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buku_tamu_visit_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.buku_tamu_audit_logs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.kelulusan_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kelulusan_students ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kelulusan_check_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kelulusan_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;
