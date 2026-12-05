-- Migration 0062: Pengayaan Modul CMS (Berita & Artikel Jurnalistik) & Alumni / Tracer Study Multi-Jenjang

-- 1. Tambah jenjang lembaga pada institution_settings
ALTER TABLE public.institution_settings
  ADD COLUMN IF NOT EXISTS education_level TEXT NOT NULL DEFAULT 'MA';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'institution_settings_education_level_check'
  ) THEN
    ALTER TABLE public.institution_settings
      ADD CONSTRAINT institution_settings_education_level_check
      CHECK (education_level IN ('MI', 'SD', 'MTS', 'SMP', 'MA', 'SMA', 'SMK', 'MAK'));
  END IF;
END $$;

-- 2. Penanda khusus Ekstrakurikuler Jurnalistik
ALTER TABLE public.extracurriculars
  ADD COLUMN IF NOT EXISTS is_journalism BOOLEAN NOT NULL DEFAULT false;

-- 3. Tim Tetap Redaksi Ekstrakurikuler
CREATE TABLE IF NOT EXISTS public.extracurricular_teams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  extracurricular_id UUID NOT NULL REFERENCES public.extracurriculars(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  leader_student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.extracurricular_team_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  team_id UUID NOT NULL REFERENCES public.extracurricular_teams(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('LEADER', 'MEMBER')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (team_id, student_id)
);

-- 4. Perluasan tabel alumni_tracers (multi-jenjang, moderasi publik, jalur masuk, feedback EDM)
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.alumni_tracers'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%current_activity%'
  ) LOOP
    EXECUTE format('ALTER TABLE public.alumni_tracers DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.alumni_tracers
  ADD CONSTRAINT alumni_tracers_current_activity_check
  CHECK (current_activity IN (
    'LANJUT_MTS', 'LANJUT_SMP', 'LANJUT_MA', 'LANJUT_SMA', 'LANJUT_SMK_MAK',
    'KESETARAAN', 'TIDAK_LANJUT',
    'KULIAH', 'BEKERJA', 'WIRAUSAHA', 'PESANTREN', 'MENCARI_KERJA', 'LAINNYA'
  ));

ALTER TABLE public.alumni_tracers
  ADD COLUMN IF NOT EXISTS nisn TEXT,
  ADD COLUMN IF NOT EXISTS entry_pathway TEXT,
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verification_notes TEXT,
  ADD COLUMN IF NOT EXISTS is_public_consent BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS feedback_rating SMALLINT,
  ADD COLUMN IF NOT EXISTS feedback_notes TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alumni_tracers_entry_pathway_check') THEN
    ALTER TABLE public.alumni_tracers
      ADD CONSTRAINT alumni_tracers_entry_pathway_check
      CHECK (entry_pathway IS NULL OR entry_pathway IN ('PRESTASI', 'ZONASI_DOMISILI', 'AFIRMASI', 'TES_MANDIRI', 'BEASISWA', 'LAINNYA'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alumni_tracers_verification_status_check') THEN
    ALTER TABLE public.alumni_tracers
      ADD CONSTRAINT alumni_tracers_verification_status_check
      CHECK (verification_status IN ('PENDING_VERIFICATION', 'APPROVED', 'REJECTED'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'alumni_tracers_feedback_rating_check') THEN
    ALTER TABLE public.alumni_tracers
      ADD CONSTRAINT alumni_tracers_feedback_rating_check
      CHECK (feedback_rating IS NULL OR (feedback_rating >= 1 AND feedback_rating <= 5));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_alumni_tracers_verification_status
  ON public.alumni_tracers (verification_status, graduation_year DESC);

-- 5. Riwayat multi-tahap alumni
CREATE TABLE IF NOT EXISTS public.alumni_histories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alumni_tracer_id UUID NOT NULL REFERENCES public.alumni_tracers(id) ON DELETE CASCADE,
  stage_label TEXT NOT NULL,
  activity_type TEXT NOT NULL,
  institution_or_company TEXT,
  major_or_position TEXT,
  entry_pathway TEXT,
  city TEXT,
  start_year INT,
  end_year INT,
  is_current BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 6. Perluasan tabel posts untuk alur redaksi berlapis Jurnalistik
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.posts'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%status%'
  ) LOOP
    EXECUTE format('ALTER TABLE public.posts DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.posts
  ADD CONSTRAINT posts_status_check
  CHECK (status IN (
    'DRAFT',
    'PENDING_COACH_REVIEW',
    'PENDING_HUMAS_REVIEW',
    'REVISION_REQUESTED',
    'PUBLISHED',
    'PENDING_COACH_ARCHIVE',
    'PENDING_HUMAS_ARCHIVE',
    'ARCHIVED'
  ));

ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS author_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS extracurricular_id UUID REFERENCES public.extracurriculars(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS team_id UUID REFERENCES public.extracurricular_teams(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS coach_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS coach_reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS humas_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS humas_reviewed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS review_notes TEXT,
  ADD COLUMN IF NOT EXISTS archive_reason TEXT,
  ADD COLUMN IF NOT EXISTS archive_requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS archive_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS featured_alumni_id UUID REFERENCES public.alumni_tracers(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_posts_status_created_at
  ON public.posts (status, created_at DESC);

-- 7. Kolaborator artikel (tim penulis per artikel)
CREATE TABLE IF NOT EXISTS public.post_collaborators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  user_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  student_id UUID REFERENCES public.students(id) ON DELETE CASCADE,
  display_name TEXT,
  role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('LEADER', 'MEMBER')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_post_collaborators_post_id ON public.post_collaborators (post_id);
CREATE INDEX IF NOT EXISTS idx_post_collaborators_user_id ON public.post_collaborators (user_id);

-- 8. Log riwayat kurasi & status redaksi
CREATE TABLE IF NOT EXISTS public.post_review_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id UUID NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name TEXT,
  actor_role_label TEXT,
  from_status TEXT,
  to_status TEXT NOT NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_post_review_logs_post_id ON public.post_review_logs (post_id, created_at DESC);

-- 9. Grants untuk service_role & authenticated
GRANT ALL ON public.extracurricular_teams TO service_role;
GRANT ALL ON public.extracurricular_team_members TO service_role;
GRANT ALL ON public.alumni_histories TO service_role;
GRANT ALL ON public.post_collaborators TO service_role;
GRANT ALL ON public.post_review_logs TO service_role;
