-- Migration 0063: Pengikatan Pembina, Anggota, dan Tim Ekstrakurikuler ke Tahun Pelajaran & Semester Aktif + Dukungan Klaim Mandiri Alumni (Fase 2)

-- 1. Tabel penugasan Pembina Ekstrakurikuler per Tahun Pelajaran & Semester
CREATE TABLE IF NOT EXISTS public.extracurricular_coaches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  extracurricular_id UUID NOT NULL REFERENCES public.extracurriculars(id) ON DELETE CASCADE,
  academic_year_id UUID NOT NULL REFERENCES public.academic_years(id) ON DELETE CASCADE,
  coach_teacher_id UUID NOT NULL REFERENCES public.teachers_staff(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (extracurricular_id, academic_year_id)
);

CREATE INDEX IF NOT EXISTS idx_extracurricular_coaches_term
  ON public.extracurricular_coaches (academic_year_id, coach_teacher_id);

-- Backfill pembina eksisting ke tahun pelajaran & semester aktif (jika ada)
DO $$
DECLARE
  v_active_year_id UUID;
BEGIN
  SELECT id INTO v_active_year_id
  FROM public.academic_years
  WHERE is_active = true
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_active_year_id IS NOT NULL THEN
    INSERT INTO public.extracurricular_coaches (extracurricular_id, academic_year_id, coach_teacher_id)
    SELECT id, v_active_year_id, coach_teacher_id
    FROM public.extracurriculars
    WHERE coach_teacher_id IS NOT NULL
    ON CONFLICT (extracurricular_id, academic_year_id) DO NOTHING;

    UPDATE public.extracurricular_members
    SET academic_year_id = v_active_year_id
    WHERE academic_year_id IS NULL;
  END IF;
END $$;

-- 2. Perbarui constraint unik extracurricular_members agar terikat pada academic_year_id (TA + Semester)
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN (
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.extracurricular_members'::regclass
      AND contype = 'u'
      AND pg_get_constraintdef(oid) ILIKE '%extracurricular_id, student_id%'
      AND pg_get_constraintdef(oid) NOT ILIKE '%academic_year_id%'
  ) LOOP
    EXECUTE format('ALTER TABLE public.extracurricular_members DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'extracurricular_members_ekskul_student_term_unique'
  ) THEN
    ALTER TABLE public.extracurricular_members
      ADD CONSTRAINT extracurricular_members_ekskul_student_term_unique
      UNIQUE (extracurricular_id, student_id, academic_year_id);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_extracurricular_members_term
  ON public.extracurricular_members (academic_year_id, extracurricular_id);

-- 3. Ikat Tim Tetap Ekstrakurikuler pada academic_year_id (TA + Semester)
ALTER TABLE public.extracurricular_teams
  ADD COLUMN IF NOT EXISTS academic_year_id UUID REFERENCES public.academic_years(id) ON DELETE CASCADE;

DO $$
DECLARE
  v_active_year_id UUID;
BEGIN
  SELECT id INTO v_active_year_id
  FROM public.academic_years
  WHERE is_active = true
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_active_year_id IS NOT NULL THEN
    UPDATE public.extracurricular_teams
    SET academic_year_id = v_active_year_id
    WHERE academic_year_id IS NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_extracurricular_teams_term
  ON public.extracurricular_teams (academic_year_id, extracurricular_id);

-- 4. Dukungan klaim mandiri profil alumni oleh akun role ALUMNI
ALTER TABLE public.alumni_tracers
  ADD COLUMN IF NOT EXISTS claimed_by_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_alumni_tracers_claimed_by
  ON public.alumni_tracers (claimed_by_user_id);

-- 5. Grants
GRANT ALL ON public.extracurricular_coaches TO service_role;
