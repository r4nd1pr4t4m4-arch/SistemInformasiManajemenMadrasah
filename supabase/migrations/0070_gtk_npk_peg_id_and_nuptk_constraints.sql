-- SiM-M Migration 0070: Kolom NPK & PegID serta validasi unik dan format angka murni untuk NPK (13 digit), PegID (14 digit), dan NUPTK (16 digit)

ALTER TABLE public.teachers_staff
  ADD COLUMN IF NOT EXISTS npk TEXT,
  ADD COLUMN IF NOT EXISTS peg_id TEXT;

-- Normalisasi string kosong/spasi menjadi NULL sebelum constraint diterapkan
UPDATE public.teachers_staff
SET
  nuptk = NULLIF(regexp_replace(COALESCE(nuptk, ''), '\s+', '', 'g'), ''),
  npk = NULLIF(regexp_replace(COALESCE(npk, ''), '\s+', '', 'g'), ''),
  peg_id = NULLIF(regexp_replace(COALESCE(peg_id, ''), '\s+', '', 'g'), '');

-- Hapus constraint lama bila ada agar idempoten
ALTER TABLE public.teachers_staff
  DROP CONSTRAINT IF EXISTS teachers_staff_nuptk_format_chk,
  DROP CONSTRAINT IF EXISTS teachers_staff_npk_format_chk,
  DROP CONSTRAINT IF EXISTS teachers_staff_peg_id_format_chk;

-- Pasang CHECK constraint penuh untuk format angka murni
ALTER TABLE public.teachers_staff
  ADD CONSTRAINT teachers_staff_nuptk_format_chk CHECK (nuptk IS NULL OR nuptk ~ '^[0-9]{16}$'),
  ADD CONSTRAINT teachers_staff_npk_format_chk CHECK (npk IS NULL OR npk ~ '^[0-9]{13}$'),
  ADD CONSTRAINT teachers_staff_peg_id_format_chk CHECK (peg_id IS NULL OR peg_id ~ '^[0-9]{14}$');

-- Indeks unik parsial (hanya berlaku untuk nilai non-null)
CREATE UNIQUE INDEX IF NOT EXISTS idx_teachers_staff_nuptk_unique
  ON public.teachers_staff (nuptk)
  WHERE nuptk IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_teachers_staff_npk_unique
  ON public.teachers_staff (npk)
  WHERE npk IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_teachers_staff_peg_id_unique
  ON public.teachers_staff (peg_id)
  WHERE peg_id IS NOT NULL;
