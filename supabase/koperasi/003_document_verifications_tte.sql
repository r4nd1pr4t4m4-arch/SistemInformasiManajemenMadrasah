-- ============================================================================
-- SIMMS — Modul Koperasi Madrasah (Database 5 / DB-5)
-- Migrasi 003: Ledger Verifikasi QR & TTE Langsung Dokumen Koperasi
-- Jalankan di SQL Editor Supabase Project DB-5 (Koperasi)
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.koperasi_document_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code TEXT NOT NULL UNIQUE,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('KOPERASI_PERJANJIAN', 'KOPERASI_LAPORAN')),
  sub_type TEXT,
  source_id UUID,
  title TEXT NOT NULL,
  period_label TEXT,
  status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'SIGNED', 'REVOKED')),
  pdf_key TEXT,
  pdf_sha256 TEXT,
  signatory_name TEXT,
  signatory_title TEXT,
  signatory_nip TEXT,
  signed_by_user_id UUID,
  signed_by_name TEXT,
  signed_at TIMESTAMPTZ,
  approval_method TEXT CHECK (approval_method IS NULL OR approval_method IN ('PASSPHRASE', 'PASSWORD')),
  revoked_by_user_id UUID,
  revoked_by_name TEXT,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by_user_id UUID,
  created_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_doc_verif_type_status
  ON public.koperasi_document_verifications (doc_type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_kop_doc_verif_source
  ON public.koperasi_document_verifications (source_id)
  WHERE source_id IS NOT NULL;

ALTER TABLE public.koperasi_document_verifications ENABLE ROW LEVEL SECURITY;

GRANT ALL ON TABLE public.koperasi_document_verifications TO service_role;
