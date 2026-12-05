-- Migration 0064: Fase 3 — Scheduled Publish, Featured/Headline, Tag/Rubrik CMS, dan Papan Info Reuni/Beasiswa Alumni

-- 1. Perluas status & kolom pada tabel posts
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
    'SCHEDULED',
    'PUBLISHED',
    'PENDING_COACH_ARCHIVE',
    'PENDING_HUMAS_ARCHIVE',
    'ARCHIVED'
  ));

ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS scheduled_publish_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_posts_scheduled_publish
  ON public.posts (status, scheduled_publish_at)
  WHERE status = 'SCHEDULED';

CREATE INDEX IF NOT EXISTS idx_posts_featured
  ON public.posts (is_featured, published_at DESC)
  WHERE status = 'PUBLISHED' AND is_featured = true;

CREATE INDEX IF NOT EXISTS idx_posts_tags_gin
  ON public.posts USING GIN (tags);

-- 2. Tabel Papan Info Reuni, Beasiswa, & Jejaring Alumni Terkurasi
CREATE TABLE IF NOT EXISTS public.alumni_board_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('BEASISWA', 'REUNI', 'LOWONGAN', 'MENTORING', 'INFO_ALUMNI')),
  content TEXT NOT NULL,
  event_date DATE,
  location_or_url TEXT,
  target_audience TEXT NOT NULL DEFAULT 'UMUM' CHECK (target_audience IN ('UMUM', 'ALUMNI', 'SISWA_KELAS_AKHIR')),
  status TEXT NOT NULL DEFAULT 'PENDING_REVIEW' CHECK (status IN ('PENDING_REVIEW', 'PUBLISHED', 'ARCHIVED')),
  submitted_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  submitted_by_name TEXT,
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_alumni_board_posts_status_created
  ON public.alumni_board_posts (status, created_at DESC);

GRANT ALL ON public.alumni_board_posts TO service_role;
