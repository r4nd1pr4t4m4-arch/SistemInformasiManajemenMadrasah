-- ============================================================================
-- MIGRATION 0001: MODUL SURVEI EVALUASI AKHIR SEMESTER 360° (DB SURVEI)
-- Jalankan file ini pada SQL Editor di Project Supabase Survei (DB-2).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper trigger updated_at
CREATE OR REPLACE FUNCTION public.set_survey_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- 1. Periode Survei Semester
CREATE TABLE IF NOT EXISTS public.survey_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year_id UUID NOT NULL,
  academic_year_label TEXT NOT NULL,
  semester TEXT NOT NULL CHECK (semester IN ('GANJIL', 'GENAP')),
  title TEXT NOT NULL,
  public_parent_slug TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'OPEN', 'CLOSED', 'ARCHIVED')),
  starts_at TIMESTAMPTZ,
  ends_at TIMESTAMPTZ,
  subject_sampling_rounding TEXT NOT NULL DEFAULT 'FLOOR'
    CHECK (subject_sampling_rounding IN ('FLOOR', 'CEIL')),
  require_student_completion_for_report BOOLEAN NOT NULL DEFAULT TRUE,
  min_respondents_k_anonymity INTEGER NOT NULL DEFAULT 5
    CHECK (min_respondents_k_anonymity >= 1),
  created_by_user_id UUID,
  created_by_name_snapshot TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (academic_year_id, semester)
);

DROP TRIGGER IF EXISTS trg_survey_periods_updated_at ON public.survey_periods;
CREATE TRIGGER trg_survey_periods_updated_at
  BEFORE UPDATE ON public.survey_periods
  FOR EACH ROW EXECUTE FUNCTION public.set_survey_updated_at();

-- 2. Bank Instrumen Baku 360° (99 Butir: Siswa 45, GTK 35, Orang Tua 19)
CREATE TABLE IF NOT EXISTS public.survey_question_bank (
  code TEXT PRIMARY KEY,
  respondent_group TEXT NOT NULL
    CHECK (respondent_group IN ('SISWA', 'GTK', 'ORANG_TUA')),
  module_code TEXT NOT NULL CHECK (module_code IN (
    'SISWA_UMUM', 'SISWA_MAPEL', 'SISWA_RUTIN', 'SISWA_REFLEKSI',
    'GTK_UMUM', 'GTK_SEJAWAT', 'GTK_REFLEKSI',
    'ORTU_UMUM', 'ORTU_REFLEKSI'
  )),
  dimension TEXT NOT NULL,
  sub_group TEXT,
  question_type TEXT NOT NULL CHECK (question_type IN ('LIKERT_4', 'TEXT')),
  prompt TEXT NOT NULL,
  is_required BOOLEAN NOT NULL DEFAULT TRUE,
  min_chars INTEGER NOT NULL DEFAULT 0 CHECK (min_chars >= 0),
  guru_only BOOLEAN NOT NULL DEFAULT FALSE,
  exclude_for_headmaster BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_sqb_group_module_order
  ON public.survey_question_bank (respondent_group, module_code, sort_order);

-- 3. Persistent Assignment Mapel Siswa (Balanced Sampling 50% + 1)
CREATE TABLE IF NOT EXISTS public.survey_student_subject_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES public.survey_periods(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  classroom_id UUID NOT NULL,
  classroom_name_snapshot TEXT NOT NULL,
  subject_id UUID NOT NULL,
  subject_name_snapshot TEXT NOT NULL,
  teacher_id UUID NOT NULL,
  teacher_name_snapshot TEXT NOT NULL,
  assigned_order SMALLINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (period_id, student_id, subject_id, teacher_id)
);

CREATE INDEX IF NOT EXISTS idx_sssa_period_classroom
  ON public.survey_student_subject_assignments (period_id, classroom_id, subject_id);
CREATE INDEX IF NOT EXISTS idx_sssa_period_student
  ON public.survey_student_subject_assignments (period_id, student_id);

-- 4. Status Ketuntasan Operasional (Terpisah total dari jawaban anonim)
CREATE TABLE IF NOT EXISTS public.survey_completion_status (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES public.survey_periods(id) ON DELETE CASCADE,
  respondent_group TEXT NOT NULL CHECK (respondent_group IN ('SISWA', 'GTK', 'ORANG_TUA')),
  entity_id UUID NOT NULL,
  entity_name_snapshot TEXT NOT NULL,
  classroom_id UUID,
  classroom_name_snapshot TEXT,
  gtk_category_snapshot TEXT
    CHECK (gtk_category_snapshot IS NULL OR gtk_category_snapshot IN ('GURU', 'TENDIK', 'KEPALA_LEMBAGA')),
  total_required_items SMALLINT NOT NULL CHECK (total_required_items >= 1),
  completed_items_count SMALLINT NOT NULL DEFAULT 0 CHECK (completed_items_count >= 0),
  status TEXT NOT NULL DEFAULT 'PROGRES' CHECK (status IN ('PROGRES', 'TUNTAS')),
  completed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (period_id, respondent_group, entity_id)
);

DROP TRIGGER IF EXISTS trg_survey_completion_status_updated_at ON public.survey_completion_status;
CREATE TRIGGER trg_survey_completion_status_updated_at
  BEFORE UPDATE ON public.survey_completion_status
  FOR EACH ROW EXECUTE FUNCTION public.set_survey_updated_at();

CREATE INDEX IF NOT EXISTS idx_scs_period_group_status
  ON public.survey_completion_status (period_id, respondent_group, status);
CREATE INDEX IF NOT EXISTS idx_scs_period_classroom
  ON public.survey_completion_status (period_id, classroom_id);

-- 5. Penanda Item Selesai (Per-Item Submit & Anti Double-Submit berbasis HMAC)
CREATE TABLE IF NOT EXISTS public.survey_item_completions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES public.survey_periods(id) ON DELETE CASCADE,
  respondent_token TEXT NOT NULL,
  module_code TEXT NOT NULL,
  target_key TEXT NOT NULL DEFAULT 'GENERAL',
  completed_date DATE NOT NULL DEFAULT CURRENT_DATE,
  UNIQUE (period_id, respondent_token, module_code, target_key)
);

CREATE INDEX IF NOT EXISTS idx_sic_period_token
  ON public.survey_item_completions (period_id, respondent_token);

-- 6. Jawaban Survei (100% ANONIM — Tanpa User/Student/GTK Penilai, Tanpa Timestamp Milidetik)
CREATE TABLE IF NOT EXISTS public.survey_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES public.survey_periods(id) ON DELETE CASCADE,
  respondent_group TEXT NOT NULL CHECK (respondent_group IN ('SISWA', 'GTK', 'ORANG_TUA')),
  module_code TEXT NOT NULL,
  classroom_id UUID,
  classroom_name_snapshot TEXT,
  gtk_category_snapshot TEXT
    CHECK (gtk_category_snapshot IS NULL OR gtk_category_snapshot IN ('GURU', 'TENDIK', 'KEPALA_LEMBAGA')),
  target_subject_id UUID,
  target_subject_name_snapshot TEXT,
  target_gtk_id UUID,
  target_gtk_name_snapshot TEXT,
  answers JSONB NOT NULL,
  numeric_avg NUMERIC(3,2),
  submitted_date DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE INDEX IF NOT EXISTS idx_sr_period_module
  ON public.survey_responses (period_id, respondent_group, module_code);
CREATE INDEX IF NOT EXISTS idx_sr_period_target_gtk
  ON public.survey_responses (period_id, target_gtk_id)
  WHERE target_gtk_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sr_period_target_subject
  ON public.survey_responses (period_id, target_subject_id)
  WHERE target_subject_id IS NOT NULL;

-- 7. Pemetaan Tema Kualitatif (3-5 Tema Besar untuk Bahan Rapat EDS/EDM)
CREATE TABLE IF NOT EXISTS public.survey_qualitative_tags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  period_id UUID NOT NULL REFERENCES public.survey_periods(id) ON DELETE CASCADE,
  response_id UUID NOT NULL REFERENCES public.survey_responses(id) ON DELETE CASCADE,
  question_code TEXT NOT NULL,
  theme_label TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (response_id, question_code, theme_label)
);

CREATE INDEX IF NOT EXISTS idx_sqt_period_theme
  ON public.survey_qualitative_tags (period_id, theme_label);

-- ============================================================================
-- LOCKDOWN RLS (Zero Public Policy -> 100% Hanya Service Role via Next.js BFF)
-- ============================================================================
ALTER TABLE public.survey_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_question_bank ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_student_subject_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_completion_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_item_completions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_qualitative_tags ENABLE ROW LEVEL SECURITY;
