-- ============================================================================
-- SIMMS — Modul Koperasi Madrasah (Database 5 / DB-5)
-- Migrasi 002: Dukungan Multi-Foto Produk (maks. 8 foto per produk)
-- Jalankan di SQL Editor Supabase Project DB-5 (Koperasi)
-- ============================================================================

ALTER TABLE public.koperasi_products
  ADD COLUMN IF NOT EXISTS image_keys JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Backfill produk lama yang sudah memiliki image_key tunggal
UPDATE public.koperasi_products
SET image_keys = jsonb_build_array(btrim(image_key))
WHERE image_key IS NOT NULL
  AND btrim(image_key) <> ''
  AND jsonb_typeof(image_keys) = 'array'
  AND jsonb_array_length(image_keys) = 0;

-- Pastikan image_keys selalu array JSON dengan maksimal 8 foto
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_koperasi_products_image_keys_array'
      AND conrelid = 'public.koperasi_products'::regclass
  ) THEN
    ALTER TABLE public.koperasi_products
      ADD CONSTRAINT chk_koperasi_products_image_keys_array
      CHECK (
        jsonb_typeof(image_keys) = 'array'
        AND jsonb_array_length(image_keys) <= 8
      );
  END IF;
END $$;
