-- ============================================================================
-- SIMMS CBT Module — Database Migration 0006
-- Pembatasan Ujian CBT via Aplikasi Android (UjianGuard)
-- Target: DB-3 (supabase-cbt) — Additive-only & Idempotent
-- ============================================================================

-- 1. Konfigurasi Global Aplikasi Ujian (cbt_config)
ALTER TABLE public.cbt_config
  ADD COLUMN IF NOT EXISTS require_exam_app BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS exam_app_min_version TEXT NOT NULL DEFAULT '1.0',
  ADD COLUMN IF NOT EXISTS exam_app_download_url TEXT,
  ADD COLUMN IF NOT EXISTS exam_app_download_object_key TEXT,
  ADD COLUMN IF NOT EXISTS exam_app_mirror_url TEXT;

-- 2. Kebijakan Override per Ujian (cbt_exams)
ALTER TABLE public.cbt_exams
  ADD COLUMN IF NOT EXISTS exam_app_policy TEXT NOT NULL DEFAULT 'INHERIT';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.cbt_exams'::regclass
      AND conname = 'cbt_exams_exam_app_policy_check'
  ) THEN
    ALTER TABLE public.cbt_exams
      ADD CONSTRAINT cbt_exams_exam_app_policy_check
      CHECK (exam_app_policy IN ('INHERIT', 'REQUIRED', 'OPTIONAL'));
  END IF;
END $$;

-- 3. Pelacakan Perangkat/Aplikasi Siswa di Monitoring (cbt_attempts)
ALTER TABLE public.cbt_attempts
  ADD COLUMN IF NOT EXISTS client_app_name TEXT,
  ADD COLUMN IF NOT EXISTS client_app_version TEXT;
