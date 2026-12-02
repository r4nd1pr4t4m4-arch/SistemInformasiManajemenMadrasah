-- ============================================================================
-- SIMMS CBT Module — Database Migration 0002 (Enrichment & Master Question Bank)
-- Target: DB-3 (supabase-cbt) — Additive-only & Idempotent
-- ============================================================================

-- 1. Tabel Bank Soal Induk Institusional (per Mapel & Tingkat Kelas)
-- Kepemilikan bersifat institusional (subject_id + grade_level), bukan personal guru,
-- sehingga pergantian guru mapel antar semester/tahun pelajaran berjalan mulus.
CREATE TABLE IF NOT EXISTS public.cbt_master_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id UUID NOT NULL,
  grade_level TEXT NOT NULL,
  semester TEXT NOT NULL DEFAULT 'UMUM'
    CHECK (semester IN ('GANJIL', 'GENAP', 'UMUM')),
  question_type TEXT NOT NULL
    CHECK (question_type IN ('PG', 'PG_KOMPLEKS', 'BENAR_SALAH', 'MENJODOHKAN', 'ISIAN_SINGKAT', 'ESAI')),
  content_html TEXT NOT NULL,
  media_url TEXT,
  audio_url TEXT,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer_key_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  essay_rubric TEXT,
  essay_min_chars INTEGER NOT NULL DEFAULT 0,
  default_weight NUMERIC(6, 2) NOT NULL DEFAULT 2,
  kd_tp TEXT,
  cognitive_level TEXT CHECK (cognitive_level IS NULL OR cognitive_level IN ('L1', 'L2', 'L3')),
  difficulty TEXT CHECK (difficulty IS NULL OR difficulty IN ('MUDAH', 'SEDANG', 'SULIT')),
  tags TEXT[] NOT NULL DEFAULT '{}',
  usage_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID,
  created_by_name TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_master_questions_scope
  ON public.cbt_master_questions (subject_id, grade_level, question_type)
  WHERE is_active = TRUE;

CREATE INDEX IF NOT EXISTS idx_cbt_master_questions_created_by
  ON public.cbt_master_questions (created_by);

-- 2. Kolom tambahan pada cbt_questions (pelacakan impor 50%, kisi-kisi, & batas putar audio)
ALTER TABLE public.cbt_questions
  ADD COLUMN IF NOT EXISTS source_master_id UUID REFERENCES public.cbt_master_questions(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_imported_bank BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS kd_tp TEXT,
  ADD COLUMN IF NOT EXISTS cognitive_level TEXT CHECK (cognitive_level IS NULL OR cognitive_level IN ('L1', 'L2', 'L3')),
  ADD COLUMN IF NOT EXISTS max_audio_plays INTEGER NOT NULL DEFAULT 0 CHECK (max_audio_plays >= 0 AND max_audio_plays <= 20);

CREATE INDEX IF NOT EXISTS idx_cbt_questions_imported
  ON public.cbt_questions (exam_id, question_type, is_imported_bank);

-- 3. Kolom tambahan pada cbt_exams (susulan/remedial, pembahasan pasca-tutup, & sinkronisasi nilai)
ALTER TABLE public.cbt_exams
  ADD COLUMN IF NOT EXISTS parent_exam_id UUID REFERENCES public.cbt_exams(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_student_ids UUID[] DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS show_review_after_closed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS synced_to_grades_at TIMESTAMPTZ;

-- 4. Kolom tambahan pada cbt_attempt_answers (pelacakan jumlah putar audio listening)
ALTER TABLE public.cbt_attempt_answers
  ADD COLUMN IF NOT EXISTS audio_play_count INTEGER NOT NULL DEFAULT 0;
