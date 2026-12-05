-- Migration 0065: Pengayaan Modul Keuangan Fase 1
-- 1. Dinamisasi RKAM (Madrasah) / RKAS (Sekolah), 8 SNP, Komponen BOS/BOSP, Jadwal Triwulan/Tahap
-- 2. Buku Pembantu Kas Tunai, Bank, & Pajak + Checklist Kelengkapan SPJ pada cashbook_entries
-- 3. Tutup Buku Bulanan (Monthly Closing) + Berita Acara Pemeriksaan Kas ber-QR Verifikasi

-- ============================================================================
-- 1. PERLUASAN TABEL budget_plans (RKAM / RKAS)
-- ============================================================================

ALTER TABLE public.budget_plans
  ADD COLUMN IF NOT EXISTS snp_standard TEXT,
  ADD COLUMN IF NOT EXISTS bos_component TEXT,
  ADD COLUMN IF NOT EXISTS q1_plan NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS q2_plan NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS q3_plan NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS q4_plan NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Perluas daftar funding_source pada budget_plans untuk mendukung Madrasah & Sekolah Umum
DO $$
DECLARE
  con_name TEXT;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  WHERE c.conrelid = 'public.budget_plans'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%funding_source%';
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.budget_plans DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE public.budget_plans
  ADD CONSTRAINT budget_plans_funding_source_check
  CHECK (funding_source IN (
    'BOS',
    'BOSP_REGULER',
    'BOSP_KINERJA',
    'BOSDA',
    'KOMITE',
    'YAYASAN',
    'ZIS_WAKAF',
    'UNIT_PRODUKSI',
    'HIBAH',
    'LAINNYA'
  ));

-- ============================================================================
-- 2. PERLUASAN TABEL cashbook_entries (BKU, Buku Pembantu Kas/Bank/Pajak & SPJ)
-- ============================================================================

ALTER TABLE public.cashbook_entries
  ADD COLUMN IF NOT EXISTS payment_channel TEXT NOT NULL DEFAULT 'TUNAI',
  ADD COLUMN IF NOT EXISTS tax_type TEXT NOT NULL DEFAULT 'NONE',
  ADD COLUMN IF NOT EXISTS tax_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_status TEXT NOT NULL DEFAULT 'TIDAK_ADA',
  ADD COLUMN IF NOT EXISTS tax_ntpn TEXT,
  ADD COLUMN IF NOT EXISTS tax_paid_date DATE,
  ADD COLUMN IF NOT EXISTS spj_checklist JSONB NOT NULL DEFAULT '{"kuitansi":false,"nota_faktur":false,"bukti_pajak":false,"dokumentasi_foto":false,"bast":false}'::jsonb,
  ADD COLUMN IF NOT EXISTS source_module TEXT NOT NULL DEFAULT 'MANUAL',
  ADD COLUMN IF NOT EXISTS source_ref_id UUID,
  ADD COLUMN IF NOT EXISTS linked_facility_id UUID REFERENCES public.facilities(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

DO $$
DECLARE
  con_name TEXT;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  WHERE c.conrelid = 'public.cashbook_entries'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%funding_source%';
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.cashbook_entries DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE public.cashbook_entries
  ADD CONSTRAINT cashbook_entries_funding_source_check
  CHECK (funding_source IN (
    'BOS',
    'BOSP_REGULER',
    'BOSP_KINERJA',
    'BOSDA',
    'KOMITE',
    'YAYASAN',
    'ZIS_WAKAF',
    'UNIT_PRODUKSI',
    'HIBAH',
    'LAINNYA'
  ));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cashbook_entries_payment_channel_check'
  ) THEN
    ALTER TABLE public.cashbook_entries
      ADD CONSTRAINT cashbook_entries_payment_channel_check
      CHECK (payment_channel IN ('TUNAI', 'BANK', 'NON_TUNAI'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cashbook_entries_tax_type_check'
  ) THEN
    ALTER TABLE public.cashbook_entries
      ADD CONSTRAINT cashbook_entries_tax_type_check
      CHECK (tax_type IN ('NONE', 'PPN', 'PPH_21', 'PPH_22', 'PPH_23', 'PAJAK_DAERAH'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'cashbook_entries_tax_status_check'
  ) THEN
    ALTER TABLE public.cashbook_entries
      ADD CONSTRAINT cashbook_entries_tax_status_check
      CHECK (tax_status IN ('TIDAK_ADA', 'BELUM_SETOR', 'SUDAH_SETOR'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_cashbook_entries_date_source
  ON public.cashbook_entries (entry_date DESC, funding_source);

CREATE INDEX IF NOT EXISTS idx_cashbook_entries_tax_status
  ON public.cashbook_entries (tax_status)
  WHERE tax_type <> 'NONE';

-- ============================================================================
-- 3. TABEL TUTUP BUKU BULANAN (cashbook_monthly_closings)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.cashbook_monthly_closings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fiscal_year INT NOT NULL CHECK (fiscal_year BETWEEN 2020 AND 2100),
  month INT NOT NULL CHECK (month BETWEEN 1 AND 12),
  funding_source TEXT NOT NULL DEFAULT 'ALL',
  opening_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_in NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_out NUMERIC(14, 2) NOT NULL DEFAULT 0,
  closing_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  cash_on_hand NUMERIC(14, 2) NOT NULL DEFAULT 0,
  bank_balance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tax_unpaid_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'CLOSED' CHECK (status IN ('OPEN', 'CLOSED')),
  notes TEXT,
  verification_code TEXT UNIQUE,
  closed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  closed_by_name TEXT,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reopen_count INT NOT NULL DEFAULT 0,
  last_reopen_reason TEXT,
  last_reopen_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_reopen_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (fiscal_year, month, funding_source)
);

ALTER TABLE public.cashbook_monthly_closings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'cashbook_monthly_closings'
      AND policyname = 'service_role_full_access_cashbook_monthly_closings'
  ) THEN
    CREATE POLICY service_role_full_access_cashbook_monthly_closings
      ON public.cashbook_monthly_closings
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_cashbook_monthly_closings_year
  ON public.cashbook_monthly_closings (fiscal_year DESC, month DESC);
