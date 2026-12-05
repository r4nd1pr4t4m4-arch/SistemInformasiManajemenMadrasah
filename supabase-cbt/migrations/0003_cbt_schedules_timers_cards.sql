-- ============================================================================
-- SIMMS CBT Module — Database Migration 0003
-- Jadwal Ujian 2-Level, Durasi Per Tipe Soal, Jeda LOCKED/UNLOCK,
-- Akses Kartu Ujian Semester Aktif, & Log Notifikasi Guru
-- Target: DB-3 (supabase-cbt) — Additive-only & Idempotent
-- ============================================================================

-- 1. Tabel Jadwal Ujian Induk (Level 1: dibuat khusus oleh Admin/Kurikulum)
CREATE TABLE IF NOT EXISTS public.cbt_exam_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'KUIS_HARIAN'
    CHECK (category IN ('KUIS_HARIAN', 'PH', 'PTS_STS', 'PAS_SAS', 'UJIAN_MADRASAH', 'TRYOUT')),
  academic_year_id UUID NOT NULL,
  academic_year_name TEXT NOT NULL,
  semester TEXT NOT NULL CHECK (semester IN ('GANJIL', 'GENAP')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  exam_period_id UUID,
  parent_schedule_id UUID REFERENCES public.cbt_exam_schedules(id) ON DELETE SET NULL,
  remedial_mode TEXT CHECK (remedial_mode IS NULL OR remedial_mode IN ('SUSULAN', 'REMEDIAL', 'BOTH')),
  created_by UUID,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date >= start_date)
);

CREATE INDEX IF NOT EXISTS idx_cbt_exam_schedules_term
  ON public.cbt_exam_schedules (academic_year_id, semester);

CREATE INDEX IF NOT EXISTS idx_cbt_exam_schedules_dates
  ON public.cbt_exam_schedules (start_date, end_date);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cbt_exam_schedules_parent_mode
  ON public.cbt_exam_schedules (parent_schedule_id, remedial_mode)
  WHERE parent_schedule_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_cbt_exam_schedules_updated_at ON public.cbt_exam_schedules;
CREATE TRIGGER trg_cbt_exam_schedules_updated_at
  BEFORE UPDATE ON public.cbt_exam_schedules
  FOR EACH ROW EXECUTE FUNCTION public.cbt_set_updated_at();

-- 2. Pembaruan cbt_exams (Level 2: Mapel per Tingkat Kelas & Mode Waktu)
ALTER TABLE public.cbt_exams
  ADD COLUMN IF NOT EXISTS schedule_id UUID REFERENCES public.cbt_exam_schedules(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS grade_level TEXT,
  ADD COLUMN IF NOT EXISTS timing_mode TEXT NOT NULL DEFAULT 'GLOBAL';

ALTER TABLE public.cbt_exams
  DROP CONSTRAINT IF EXISTS cbt_exams_timing_mode_check;
ALTER TABLE public.cbt_exams
  ADD CONSTRAINT cbt_exams_timing_mode_check
  CHECK (timing_mode IN ('GLOBAL', 'PER_TYPE'));

ALTER TABLE public.cbt_exams
  DROP CONSTRAINT IF EXISTS cbt_exams_duration_minutes_check;
ALTER TABLE public.cbt_exams
  ADD CONSTRAINT cbt_exams_duration_minutes_check
  CHECK (duration_minutes >= 2 AND duration_minutes <= 360);

CREATE INDEX IF NOT EXISTS idx_cbt_exams_schedule
  ON public.cbt_exams (schedule_id, grade_level);

CREATE UNIQUE INDEX IF NOT EXISTS idx_cbt_exams_unique_schedule_subject_grade
  ON public.cbt_exams (schedule_id, subject_id, grade_level)
  WHERE schedule_id IS NOT NULL;

-- 3. Pembaruan cbt_attempts (State Durasi Per Tipe & Jeda LOCKED/UNLOCK)
ALTER TABLE public.cbt_attempts
  ADD COLUMN IF NOT EXISTS section_state_json JSONB,
  ADD COLUMN IF NOT EXISTS locked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS unlocked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resumed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS unlock_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS paused_total_seconds INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.cbt_attempts
  DROP CONSTRAINT IF EXISTS cbt_attempts_unlock_count_check;
ALTER TABLE public.cbt_attempts
  ADD CONSTRAINT cbt_attempts_unlock_count_check
  CHECK (unlock_count >= 0 AND unlock_count <= 10);

ALTER TABLE public.cbt_attempts
  DROP CONSTRAINT IF EXISTS cbt_attempts_paused_total_seconds_check;
ALTER TABLE public.cbt_attempts
  ADD CONSTRAINT cbt_attempts_paused_total_seconds_check
  CHECK (paused_total_seconds >= 0);

-- 4. Pembaruan cbt_config (Sakelar Global Kartu Ujian Terikat TA & Semester Aktif)
ALTER TABLE public.cbt_config
  ADD COLUMN IF NOT EXISTS allow_student_exam_card BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS exam_card_academic_year_id UUID,
  ADD COLUMN IF NOT EXISTS exam_card_semester TEXT;

ALTER TABLE public.cbt_config
  DROP CONSTRAINT IF EXISTS cbt_config_exam_card_semester_check;
ALTER TABLE public.cbt_config
  ADD CONSTRAINT cbt_config_exam_card_semester_check
  CHECK (exam_card_semester IS NULL OR exam_card_semester IN ('GANJIL', 'GENAP'));

-- 5. Pembaruan cbt_student_accounts (Pengikatan TA/Semester & Izin Lihat Kartu per Siswa)
ALTER TABLE public.cbt_student_accounts
  ADD COLUMN IF NOT EXISTS academic_year_id UUID,
  ADD COLUMN IF NOT EXISTS semester TEXT,
  ADD COLUMN IF NOT EXISTS can_view_exam_card BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.cbt_student_accounts
  DROP CONSTRAINT IF EXISTS cbt_student_accounts_semester_check;
ALTER TABLE public.cbt_student_accounts
  ADD CONSTRAINT cbt_student_accounts_semester_check
  CHECK (semester IS NULL OR semester IN ('GANJIL', 'GENAP'));

CREATE INDEX IF NOT EXISTS idx_cbt_student_accounts_term
  ON public.cbt_student_accounts (academic_year_id, semester);

-- 6. Tabel Deduplikasi Log Notifikasi Guru (Kelengkapan Soal)
CREATE TABLE IF NOT EXISTS public.cbt_teacher_notifications_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.cbt_exams(id) ON DELETE CASCADE,
  teacher_user_id UUID NOT NULL,
  reminder_stage TEXT NOT NULL CHECK (reminder_stage IN ('H72', 'H24', 'ACTIVATION_BLOCKED')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (exam_id, teacher_user_id, reminder_stage)
);

-- 7. Lockdown RLS & Explicit GRANT untuk tabel baru (+ pelengkapan cbt_master_questions dari migrasi 0002)
ALTER TABLE public.cbt_exam_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_teacher_notifications_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_master_questions ENABLE ROW LEVEL SECURITY;

DROP TRIGGER IF EXISTS trg_cbt_master_questions_updated_at ON public.cbt_master_questions;
CREATE TRIGGER trg_cbt_master_questions_updated_at
  BEFORE UPDATE ON public.cbt_master_questions
  FOR EACH ROW EXECUTE FUNCTION public.cbt_set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.cbt_exam_schedules,
  public.cbt_teacher_notifications_log,
  public.cbt_master_questions
TO service_role;

REVOKE ALL ON TABLE
  public.cbt_exam_schedules,
  public.cbt_teacher_notifications_log,
  public.cbt_master_questions
FROM anon, authenticated;
