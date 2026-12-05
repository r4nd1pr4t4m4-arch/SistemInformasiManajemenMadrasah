-- Migration 0068: Pengayaan Modul Keuangan Fase 4 (Tabungan Multi-Segmen)
-- 1. Target Tabungan (savings_goals)
-- 2. Setoran Kolektif per Rombel oleh Wali Kelas (savings_batch_deposits, savings_batch_deposit_items)
-- 3. Pengajuan Penarikan Terencana (savings_withdrawal_requests)
-- 4. Tutup Kas Harian Teller (savings_daily_closings)
-- 5. Opsi Potong Sukarela Honorarium GTK & Penutupan Rekening pada savings_accounts

-- ============================================================================
-- 1. PERLUASAN savings_accounts
-- ============================================================================

ALTER TABLE public.savings_accounts
  ADD COLUMN IF NOT EXISTS auto_save_from_honorarium BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_save_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS closed_reason TEXT;

-- ============================================================================
-- 2. TARGET TABUNGAN (savings_goals)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.savings_goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.savings_accounts(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  target_amount NUMERIC(14, 2) NOT NULL CHECK (target_amount > 0),
  target_date DATE,
  is_completed BOOLEAN NOT NULL DEFAULT false,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_savings_goals_account
  ON public.savings_goals (account_id, created_at DESC);

-- ============================================================================
-- 3. SETORAN KOLEKTIF WALI KELAS (savings_batch_deposits)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.savings_batch_deposits (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_code TEXT UNIQUE NOT NULL,
  classroom_id UUID REFERENCES public.classrooms(id) ON DELETE SET NULL,
  classroom_name TEXT NOT NULL,
  submitted_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  submitted_by_name TEXT NOT NULL,
  deposit_date DATE NOT NULL DEFAULT CURRENT_DATE,
  total_amount NUMERIC(14, 2) NOT NULL CHECK (total_amount > 0),
  item_count INT NOT NULL CHECK (item_count > 0),
  status TEXT NOT NULL DEFAULT 'MENUNGGU_SETOR_TELLER' CHECK (status IN (
    'MENUNGGU_SETOR_TELLER',
    'DIVERIFIKASI',
    'DITOLAK'
  )),
  notes TEXT,
  verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.savings_batch_deposit_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES public.savings_batch_deposits(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.savings_accounts(id) ON DELETE CASCADE,
  student_id UUID REFERENCES public.students(id) ON DELETE SET NULL,
  owner_name TEXT NOT NULL,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount >= 1000),
  transaction_id UUID REFERENCES public.savings_transactions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_savings_batch_deposits_status
  ON public.savings_batch_deposits (status, deposit_date DESC);

-- ============================================================================
-- 4. PENGAJUAN PENARIKAN TERENCANA (savings_withdrawal_requests)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.savings_withdrawal_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES public.savings_accounts(id) ON DELETE CASCADE,
  owner_name TEXT NOT NULL,
  requested_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requested_amount NUMERIC(14, 2) NOT NULL CHECK (requested_amount >= 1000),
  planned_date DATE NOT NULL DEFAULT CURRENT_DATE,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'MENUNGGU' CHECK (status IN ('MENUNGGU', 'DICAIRKAN', 'DITOLAK')),
  reviewer_notes TEXT,
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  transaction_id UUID REFERENCES public.savings_transactions(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_savings_withdrawal_requests_status
  ON public.savings_withdrawal_requests (status, planned_date ASC);

-- ============================================================================
-- 5. TUTUP KAS HARIAN TELLER (savings_daily_closings)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.savings_daily_closings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  closing_date DATE UNIQUE NOT NULL,
  total_deposit NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_withdrawal NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_fee NUMERIC(14, 2) NOT NULL DEFAULT 0,
  net_cash_flow NUMERIC(14, 2) NOT NULL DEFAULT 0,
  physical_cash_counted NUMERIC(14, 2) NOT NULL DEFAULT 0,
  cash_discrepancy NUMERIC(14, 2) NOT NULL DEFAULT 0,
  notes TEXT,
  closed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  closed_by_name TEXT,
  closed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================================
-- 6. RLS POLICIES
-- ============================================================================

ALTER TABLE public.savings_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_batch_deposits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_batch_deposit_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_withdrawal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_daily_closings ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'savings_goals',
    'savings_batch_deposits',
    'savings_batch_deposit_items',
    'savings_withdrawal_requests',
    'savings_daily_closings'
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
