-- ============================================================================
-- MIGRATION 0001: INISIALISASI DATABASE CBT SIMMS (DB-3)
-- Jalankan pada SQL Editor Project Supabase CBT (DB-3).
-- Seluruh tabel menerapkan Zero-Public-Policy RLS dan hanya diakses server
-- melalui service_role (Next.js Route Handlers).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper trigger updated_at
CREATE OR REPLACE FUNCTION public.cbt_set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 1. cbt_config (Single-row konfigurasi perilaku & otomatisasi CBT)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  app_title TEXT NOT NULL DEFAULT 'CBT SiM-M',
  app_subtitle TEXT NOT NULL DEFAULT 'Sistem Ujian Berbasis Komputer',
  max_violations INTEGER NOT NULL DEFAULT 3 CHECK (max_violations >= 1 AND max_violations <= 50),
  show_exam_result BOOLEAN NOT NULL DEFAULT TRUE,
  enable_essay_canvas BOOLEAN NOT NULL DEFAULT TRUE,
  enable_portrait_lock BOOLEAN NOT NULL DEFAULT FALSE,
  portrait_grace_seconds INTEGER NOT NULL DEFAULT 20 CHECK (portrait_grace_seconds >= 5 AND portrait_grace_seconds <= 120),
  question_input_start_at TIMESTAMPTZ,
  question_input_end_at TIMESTAMPTZ,
  enable_teacher_reminder BOOLEAN NOT NULL DEFAULT FALSE,
  auto_activate_exams BOOLEAN NOT NULL DEFAULT TRUE,
  auto_timeout_attempts BOOLEAN NOT NULL DEFAULT TRUE,
  ai_provider TEXT NOT NULL DEFAULT 'NONE' CHECK (ai_provider IN ('NONE', 'ANTHROPIC', 'GEMINI')),
  ai_model TEXT,
  ai_api_key_encrypted TEXT,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.cbt_config (id)
VALUES ('default')
ON CONFLICT (id) DO NOTHING;

-- ----------------------------------------------------------------------------
-- 2. cbt_student_accounts (Akun login khusus siswa CBT, terhubung ke student_id DB-1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_student_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE,
  participant_number TEXT,
  password_hash TEXT NOT NULL,
  password_encrypted TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_blocked BOOLEAN NOT NULL DEFAULT FALSE,
  block_reason TEXT,
  active_session_token TEXT,
  last_login_at TIMESTAMPTZ,
  last_login_ip TEXT,
  last_user_agent TEXT,
  created_by UUID,
  updated_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_student_accounts_username
  ON public.cbt_student_accounts (LOWER(username));
CREATE INDEX IF NOT EXISTS idx_cbt_student_accounts_active
  ON public.cbt_student_accounts (is_active, is_blocked);

-- ----------------------------------------------------------------------------
-- 3. cbt_media_assets (Indeks Galeri Gambar & Audio di Cloudflare R2)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_media_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_type TEXT NOT NULL CHECK (asset_type IN ('IMAGE', 'AUDIO')),
  title TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  file_url TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size BIGINT NOT NULL DEFAULT 0,
  subject_id UUID,
  uploaded_by UUID,
  uploaded_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_media_assets_type
  ON public.cbt_media_assets (asset_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cbt_media_assets_subject
  ON public.cbt_media_assets (subject_id);

-- ----------------------------------------------------------------------------
-- 4. cbt_exams (Jadwal Ujian Resmi & Kuis Harian)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'KUIS_HARIAN'
    CHECK (category IN ('KUIS_HARIAN', 'PH', 'PTS_STS', 'PAS_SAS', 'UJIAN_MADRASAH', 'TRYOUT')),
  academic_year_id UUID,
  exam_period_id UUID,
  subject_id UUID NOT NULL,
  classroom_ids UUID[] NOT NULL DEFAULT '{}',
  theme_color TEXT NOT NULL DEFAULT 'emerald',
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes >= 5 AND duration_minutes <= 360),
  passing_grade NUMERIC(5, 2) NOT NULL DEFAULT 75,
  require_pin BOOLEAN NOT NULL DEFAULT TRUE,
  exam_pin TEXT,
  pin_updated_at TIMESTAMPTZ,
  shuffle_config JSONB NOT NULL DEFAULT '{"shuffleQuestions": true, "shuffleOptions": true, "byType": {}}'::jsonb,
  type_quotas JSONB NOT NULL DEFAULT '{"PG": {"enabled": true, "max": 40, "optionCount": 4, "defaultWeight": 2}, "PG_KOMPLEKS": {"enabled": false, "max": 0, "defaultWeight": 3}, "BENAR_SALAH": {"enabled": false, "max": 0, "defaultWeight": 2}, "MENJODOHKAN": {"enabled": false, "max": 0, "defaultWeight": 3}, "ISIAN_SINGKAT": {"enabled": false, "max": 0, "defaultWeight": 2}, "ESAI": {"enabled": false, "max": 0, "defaultWeight": 5}}'::jsonb,
  anti_cheat_config JSONB NOT NULL DEFAULT '{"detectTabSwitch": true, "maxViolations": 3, "requireFullscreen": false, "enablePortraitLock": false, "blockCopyPaste": true}'::jsonb,
  show_result_to_student BOOLEAN NOT NULL DEFAULT TRUE,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'CLOSED', 'ARCHIVED')),
  created_by UUID,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_exams_status_dates
  ON public.cbt_exams (status, start_at, end_at);
CREATE INDEX IF NOT EXISTS idx_cbt_exams_subject
  ON public.cbt_exams (subject_id);
CREATE INDEX IF NOT EXISTS idx_cbt_exams_period
  ON public.cbt_exams (exam_period_id);
CREATE INDEX IF NOT EXISTS idx_cbt_exams_classrooms
  ON public.cbt_exams USING GIN (classroom_ids);

-- ----------------------------------------------------------------------------
-- 5. cbt_questions (Bank Soal Multi-Tipe)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.cbt_exams(id) ON DELETE CASCADE,
  subject_id UUID,
  question_type TEXT NOT NULL
    CHECK (question_type IN ('PG', 'PG_KOMPLEKS', 'BENAR_SALAH', 'MENJODOHKAN', 'ISIAN_SINGKAT', 'ESAI')),
  order_no INTEGER NOT NULL DEFAULT 1,
  content_html TEXT NOT NULL,
  media_url TEXT,
  audio_url TEXT,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  answer_key_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  essay_rubric TEXT,
  essay_min_chars INTEGER NOT NULL DEFAULT 0,
  weight NUMERIC(6, 2) NOT NULL DEFAULT 1,
  is_required BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_questions_exam_order
  ON public.cbt_questions (exam_id, order_no);
CREATE INDEX IF NOT EXISTS idx_cbt_questions_type
  ON public.cbt_questions (exam_id, question_type);

-- ----------------------------------------------------------------------------
-- 6. cbt_attempts (Sesi Pengerjaan Siswa per Ujian)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.cbt_exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  classroom_id UUID,
  exam_room_id UUID,
  status TEXT NOT NULL DEFAULT 'IN_PROGRESS'
    CHECK (status IN ('IN_PROGRESS', 'LOCKED', 'DISQUALIFIED', 'SUBMITTED', 'GRADED')),
  question_order_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  option_orders_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ends_at TIMESTAMPTZ NOT NULL,
  extra_minutes INTEGER NOT NULL DEFAULT 0,
  submitted_at TIMESTAMPTZ,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  violation_count INTEGER NOT NULL DEFAULT 0,
  auto_score NUMERIC(6, 2) NOT NULL DEFAULT 0,
  essay_score NUMERIC(6, 2) NOT NULL DEFAULT 0,
  final_score NUMERIC(6, 2) NOT NULL DEFAULT 0,
  max_possible_score NUMERIC(6, 2) NOT NULL DEFAULT 100,
  essay_graded_at TIMESTAMPTZ,
  essay_graded_by UUID,
  synced_to_assessment_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (exam_id, student_id)
);

CREATE INDEX IF NOT EXISTS idx_cbt_attempts_exam_status
  ON public.cbt_attempts (exam_id, status);
CREATE INDEX IF NOT EXISTS idx_cbt_attempts_student
  ON public.cbt_attempts (student_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 7. cbt_attempt_answers (Autosave Jawaban per Soal)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_attempt_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID NOT NULL REFERENCES public.cbt_attempts(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.cbt_questions(id) ON DELETE CASCADE,
  answer_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  essay_canvas_url TEXT,
  is_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  is_correct BOOLEAN,
  score_awarded NUMERIC(6, 2) NOT NULL DEFAULT 0,
  ai_suggested_score NUMERIC(6, 2),
  ai_feedback TEXT,
  grader_note TEXT,
  graded_by UUID,
  graded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (attempt_id, question_id)
);

CREATE INDEX IF NOT EXISTS idx_cbt_attempt_answers_attempt
  ON public.cbt_attempt_answers (attempt_id);
CREATE INDEX IF NOT EXISTS idx_cbt_attempt_answers_question
  ON public.cbt_attempt_answers (question_id);

-- ----------------------------------------------------------------------------
-- 8. cbt_proctoring_logs (Riwayat Pelanggaran & Aksi Pengawas)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_proctoring_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attempt_id UUID REFERENCES public.cbt_attempts(id) ON DELETE CASCADE,
  exam_id UUID NOT NULL REFERENCES public.cbt_exams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL,
  event_type TEXT NOT NULL
    CHECK (event_type IN (
      'LOGIN', 'START', 'TAB_SWITCH', 'FULLSCREEN_EXIT', 'PORTRAIT_VIOLATION',
      'LOCKED', 'DISQUALIFIED', 'UNLOCKED', 'RESET', 'ADD_TIME', 'FORCE_SUBMIT', 'SUBMIT'
    )),
  detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id UUID,
  actor_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_proctoring_logs_exam_student
  ON public.cbt_proctoring_logs (exam_id, student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cbt_proctoring_logs_attempt
  ON public.cbt_proctoring_logs (attempt_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 9. cbt_notifications (Pesan Siaran Real-Time ke Siswa)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID REFERENCES public.cbt_exams(id) ON DELETE CASCADE,
  target_scope TEXT NOT NULL DEFAULT 'EXAM' CHECK (target_scope IN ('ALL', 'EXAM', 'STUDENTS')),
  target_student_ids UUID[] NOT NULL DEFAULT '{}',
  message TEXT NOT NULL,
  sender_user_id UUID,
  sender_name TEXT NOT NULL DEFAULT 'Pengawas',
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '6 hours'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_notifications_active
  ON public.cbt_notifications (exam_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 10. cbt_admin_logs (Audit Trail Aktivitas Admin/Guru/Pengawas CBT)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cbt_admin_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT,
  summary TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cbt_admin_logs_created
  ON public.cbt_admin_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cbt_admin_logs_action
  ON public.cbt_admin_logs (action, created_at DESC);

-- ----------------------------------------------------------------------------
-- Triggers updated_at
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_cbt_config_updated_at ON public.cbt_config;
CREATE TRIGGER trg_cbt_config_updated_at
  BEFORE UPDATE ON public.cbt_config
  FOR EACH ROW EXECUTE FUNCTION public.cbt_set_updated_at();

DROP TRIGGER IF EXISTS trg_cbt_student_accounts_updated_at ON public.cbt_student_accounts;
CREATE TRIGGER trg_cbt_student_accounts_updated_at
  BEFORE UPDATE ON public.cbt_student_accounts
  FOR EACH ROW EXECUTE FUNCTION public.cbt_set_updated_at();

DROP TRIGGER IF EXISTS trg_cbt_exams_updated_at ON public.cbt_exams;
CREATE TRIGGER trg_cbt_exams_updated_at
  BEFORE UPDATE ON public.cbt_exams
  FOR EACH ROW EXECUTE FUNCTION public.cbt_set_updated_at();

DROP TRIGGER IF EXISTS trg_cbt_questions_updated_at ON public.cbt_questions;
CREATE TRIGGER trg_cbt_questions_updated_at
  BEFORE UPDATE ON public.cbt_questions
  FOR EACH ROW EXECUTE FUNCTION public.cbt_set_updated_at();

DROP TRIGGER IF EXISTS trg_cbt_attempts_updated_at ON public.cbt_attempts;
CREATE TRIGGER trg_cbt_attempts_updated_at
  BEFORE UPDATE ON public.cbt_attempts
  FOR EACH ROW EXECUTE FUNCTION public.cbt_set_updated_at();

DROP TRIGGER IF EXISTS trg_cbt_attempt_answers_updated_at ON public.cbt_attempt_answers;
CREATE TRIGGER trg_cbt_attempt_answers_updated_at
  BEFORE UPDATE ON public.cbt_attempt_answers
  FOR EACH ROW EXECUTE FUNCTION public.cbt_set_updated_at();

-- ----------------------------------------------------------------------------
-- Lockdown RLS (Zero Public Policy) + Explicit GRANT service_role
-- ----------------------------------------------------------------------------
ALTER TABLE public.cbt_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_student_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_attempt_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_proctoring_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cbt_admin_logs ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.cbt_config,
  public.cbt_student_accounts,
  public.cbt_media_assets,
  public.cbt_exams,
  public.cbt_questions,
  public.cbt_attempts,
  public.cbt_attempt_answers,
  public.cbt_proctoring_logs,
  public.cbt_notifications,
  public.cbt_admin_logs
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE
  public.cbt_config,
  public.cbt_student_accounts,
  public.cbt_media_assets,
  public.cbt_exams,
  public.cbt_questions,
  public.cbt_attempts,
  public.cbt_attempt_answers,
  public.cbt_proctoring_logs,
  public.cbt_notifications,
  public.cbt_admin_logs
FROM anon, authenticated;
