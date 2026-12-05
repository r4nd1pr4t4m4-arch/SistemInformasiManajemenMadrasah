-- Migration 0067: Pengayaan Modul Keuangan Fase 3 (SPP & Iuran Komite)
-- 1. Beasiswa, Keringanan & Subsidi Silang Stackable (scholarship_schemes, student_scholarships)
-- 2. Rincian potongan pada student_bills & dukungan metode TABUNGAN pada bill_payments
-- 3. Pengajuan Dispensasi / Cicilan / Penangguhan Orang Tua (spp_dispensation_requests)
-- 4. Pengaturan Kanal Pembayaran Resmi (Portal Personal) & Toggle Transparansi Publik pada institution_settings

-- ============================================================================
-- 1. PERLUASAN fee_types, student_bills, DAN bill_payments
-- ============================================================================

ALTER TABLE public.fee_types
  ADD COLUMN IF NOT EXISTS is_public_visible BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS description TEXT;

ALTER TABLE public.student_bills
  ADD COLUMN IF NOT EXISTS base_amount NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS sibling_discount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS scholarship_discount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_notes TEXT;

ALTER TABLE public.bill_payments
  ADD COLUMN IF NOT EXISTS verification_code TEXT;

-- Perluas payment_method pada bill_payments agar mendukung pembayaran dari saldo TABUNGAN
DO $$
DECLARE
  con_name TEXT;
BEGIN
  SELECT c.conname INTO con_name
  FROM pg_constraint c
  WHERE c.conrelid = 'public.bill_payments'::regclass
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%payment_method%';
  IF con_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.bill_payments DROP CONSTRAINT %I', con_name);
  END IF;
END $$;

ALTER TABLE public.bill_payments
  ADD CONSTRAINT bill_payments_payment_method_check
  CHECK (payment_method IN ('TUNAI', 'TRANSFER', 'QRIS', 'TABUNGAN'));

-- ============================================================================
-- 2. SKEMA BEASISWA, KERINGANAN & SUBSIDI SILANG
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.scholarship_schemes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  scheme_type TEXT NOT NULL DEFAULT 'BEASISWA' CHECK (scheme_type IN (
    'BEASISWA',
    'KERINGANAN',
    'SUBSIDI_ORANG_TUA_ASUH',
    'PIP_KIP'
  )),
  discount_type TEXT NOT NULL DEFAULT 'PERCENT' CHECK (discount_type IN ('PERCENT', 'FIXED')),
  discount_value NUMERIC(14, 2) NOT NULL CHECK (discount_value >= 0),
  applies_to_categories TEXT[] NOT NULL DEFAULT ARRAY['SPP', 'KOMITE']::TEXT[],
  description TEXT,
  is_public_visible BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.student_scholarships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  scheme_id UUID NOT NULL REFERENCES public.scholarship_schemes(id) ON DELETE CASCADE,
  valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
  valid_until DATE,
  custom_discount_value NUMERIC(14, 2),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'AKTIF' CHECK (status IN ('AKTIF', 'SELESAI', 'DICABUT')),
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_student_scholarships_student_active
  ON public.student_scholarships (student_id, status);

-- ============================================================================
-- 3. PENGAJUAN DISPENSASI / CICILAN / PENANGGUHAN ORANG TUA
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.spp_dispensation_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bill_id UUID NOT NULL REFERENCES public.student_bills(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  submitted_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  request_type TEXT NOT NULL DEFAULT 'PENANGGUHAN_JATUH_TEMPO' CHECK (request_type IN (
    'PENANGGUHAN_JATUH_TEMPO',
    'RENCANA_CICILAN',
    'PERMOHONAN_KERINGANAN'
  )),
  requested_due_date DATE,
  proposed_installment_count INT CHECK (proposed_installment_count IS NULL OR proposed_installment_count BETWEEN 2 AND 12),
  reason TEXT NOT NULL,
  attachment_url TEXT,
  status TEXT NOT NULL DEFAULT 'MENUNGGU' CHECK (status IN ('MENUNGGU', 'DISETUJUI', 'DITOLAK')),
  reviewer_notes TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_spp_dispensation_status
  ON public.spp_dispensation_requests (status, created_at DESC);

-- ============================================================================
-- 4. PENGATURAN KANAL PEMBAYARAN (PORTAL PERSONAL) & TOGGLE TRANSPARANSI PUBLIK
-- ============================================================================

ALTER TABLE public.institution_settings
  ADD COLUMN IF NOT EXISTS finance_payment_channels JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS finance_transparency_config JSONB NOT NULL DEFAULT '{
    "enabled": false,
    "show_rkam_rkas": true,
    "show_komite_spp": true,
    "show_savings_stats": true,
    "show_savings_aum": false,
    "show_philanthropy_summary": false,
    "public_note": ""
  }'::jsonb;

-- ============================================================================
-- 5. RLS POLICIES
-- ============================================================================

ALTER TABLE public.scholarship_schemes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_scholarships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spp_dispensation_requests ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'scholarship_schemes',
    'student_scholarships',
    'spp_dispensation_requests'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = tbl
        AND policyname = 'service_role_full_access_' || tbl
    ) THEN
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR ALL TO service_role USING (true) WITH CHECK (true)',
        'service_role_full_access_' || tbl,
        tbl
      );
    END IF;
  END LOOP;
END $$;
