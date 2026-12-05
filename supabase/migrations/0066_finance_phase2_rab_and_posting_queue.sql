-- Migration 0066: Pengayaan Modul Keuangan Fase 2
-- 1. Tabel Pengajuan RAB & Pencairan Dana Internal 2-Tahap (budget_requests)
-- 2. Tabel Antrean Posting Semi-Otomatis ke BKU (finance_posting_queue)

-- ============================================================================
-- 1. TABEL PENGAJUAN RAB & PENCAIRAN DANA INTERNAL (budget_requests)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.budget_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_number TEXT UNIQUE NOT NULL,
  fiscal_year INT NOT NULL CHECK (fiscal_year BETWEEN 2020 AND 2100),
  funding_source TEXT NOT NULL DEFAULT 'BOS' CHECK (funding_source IN (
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
  )),
  budget_plan_id UUID REFERENCES public.budget_plans(id) ON DELETE SET NULL,
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requester_name TEXT NOT NULL,
  unit_label TEXT NOT NULL DEFAULT 'Unit Kegiatan',
  title TEXT NOT NULL,
  description TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  requested_amount NUMERIC(14, 2) NOT NULL CHECK (requested_amount > 0),
  approved_amount NUMERIC(14, 2),
  planned_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'PENDING_TREASURER' CHECK (status IN (
    'DRAFT',
    'PENDING_TREASURER',
    'REVISION_REQUESTED',
    'PENDING_HEADMASTER',
    'APPROVED',
    'REJECTED',
    'DISBURSED',
    'LPJ_SUBMITTED',
    'CLOSED_POSTED'
  )),
  treasurer_notes TEXT,
  treasurer_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  treasurer_reviewed_at TIMESTAMPTZ,
  headmaster_notes TEXT,
  headmaster_reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  headmaster_reviewed_at TIMESTAMPTZ,
  disbursed_at TIMESTAMPTZ,
  disbursed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  disbursement_channel TEXT DEFAULT 'TUNAI' CHECK (disbursement_channel IN ('TUNAI', 'BANK', 'NON_TUNAI')),
  lpj_actual_amount NUMERIC(14, 2),
  lpj_receipt_url TEXT,
  lpj_notes TEXT,
  lpj_submitted_at TIMESTAMPTZ,
  posted_cashbook_id UUID REFERENCES public.cashbook_entries(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_budget_requests_status
  ON public.budget_requests (status, fiscal_year DESC);

CREATE INDEX IF NOT EXISTS idx_budget_requests_requester
  ON public.budget_requests (requester_id, created_at DESC);

-- ============================================================================
-- 2. TABEL ANTREAN POSTING SEMI-OTOMATIS KE BKU (finance_posting_queue)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.finance_posting_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_module TEXT NOT NULL CHECK (source_module IN (
    'SPP_PAYMENT',
    'KOMITE_PAYMENT',
    'TABUNGAN_FEE',
    'HONORARIUM',
    'RAB_LPJ'
  )),
  source_ref_id TEXT NOT NULL,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('MASUK', 'KELUAR')),
  suggested_funding_source TEXT NOT NULL DEFAULT 'LAINNYA',
  suggested_category TEXT NOT NULL,
  budget_plan_id UUID REFERENCES public.budget_plans(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  payment_channel TEXT NOT NULL DEFAULT 'TUNAI' CHECK (payment_channel IN ('TUNAI', 'BANK', 'NON_TUNAI')),
  reference_no TEXT,
  receipt_url TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'POSTED', 'REJECTED')),
  posted_cashbook_id UUID REFERENCES public.cashbook_entries(id) ON DELETE SET NULL,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_module, source_ref_id)
);

CREATE INDEX IF NOT EXISTS idx_finance_posting_queue_status
  ON public.finance_posting_queue (status, entry_date DESC);

-- ============================================================================
-- 3. RLS POLICIES (Pola Konsisten SIMMS)
-- ============================================================================

ALTER TABLE public.budget_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_posting_queue ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['budget_requests', 'finance_posting_queue'] LOOP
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
