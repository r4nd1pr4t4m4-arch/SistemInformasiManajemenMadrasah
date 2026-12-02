-- =============================================================================
-- Migration 0059: TTE QR Code PDF Documents, Passphrases & Activity Audit Logs
-- =============================================================================

-- 1. Tabel Dokumen TTE PDF
CREATE TABLE IF NOT EXISTS public.tte_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference_code TEXT NOT NULL UNIQUE,
  letter_id UUID REFERENCES public.letters(id) ON DELETE SET NULL,
  source_mode TEXT NOT NULL DEFAULT 'UPLOAD'
    CHECK (source_mode IN ('UPLOAD', 'ARCHIVE')),
  sync_to_letters BOOLEAN NOT NULL DEFAULT true,

  -- Metadata Surat
  letter_number TEXT NOT NULL,
  letter_date DATE NOT NULL,
  subject TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'LAINNYA',
  counterparty TEXT,
  summary TEXT,

  -- Pejabat Penandatangan
  signatory_scope TEXT NOT NULL
    CHECK (signatory_scope IN ('KEPALA_LEMBAGA', 'KEPALA_TU', 'PEJABAT_LAIN')),
  signatory_teacher_id UUID REFERENCES public.teachers_staff(id) ON DELETE SET NULL,
  signatory_name TEXT NOT NULL,
  signatory_title TEXT NOT NULL,
  signatory_nip TEXT,

  -- Berkas PDF Asli
  source_pdf_url TEXT NOT NULL,
  source_pdf_key TEXT,
  source_pdf_name TEXT NOT NULL,
  source_pdf_size INTEGER,
  source_pdf_sha256 TEXT NOT NULL,
  page_count INTEGER NOT NULL DEFAULT 1,

  -- Konfigurasi Stempel & Privasi Publik
  stamp_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  allow_public_pdf_download BOOLEAN NOT NULL DEFAULT false,

  -- Status & Berkas PDF Hasil TTE
  status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL'
    CHECK (status IN ('PENDING_APPROVAL', 'SIGNED', 'REJECTED', 'REVOKED')),
  signed_pdf_url TEXT,
  signed_pdf_key TEXT,
  signed_pdf_sha256 TEXT,

  -- Jejak Pengajuan
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  requested_by_name TEXT,
  requested_by_email TEXT,
  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  request_notes TEXT,

  -- Jejak Persetujuan
  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by_name TEXT,
  approved_by_email TEXT,
  approved_at TIMESTAMPTZ,
  approval_method TEXT
    CHECK (approval_method IS NULL OR approval_method IN ('PASSWORD', 'OTP', 'MFA', 'PASSPHRASE')),
  approval_notes TEXT,

  -- Jejak Penolakan
  rejected_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  rejected_by_name TEXT,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,

  -- Jejak Pencabutan
  revoked_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoked_by_name TEXT,
  revoked_at TIMESTAMPTZ,
  revocation_reason TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tte_documents_status_created
  ON public.tte_documents (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tte_documents_signatory_scope
  ON public.tte_documents (signatory_scope, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tte_documents_ref_upper
  ON public.tte_documents (upper(reference_code));
CREATE INDEX IF NOT EXISTS idx_tte_documents_letter_id
  ON public.tte_documents (letter_id)
  WHERE letter_id IS NOT NULL;

ALTER TABLE public.tte_documents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tte_documents_service_all" ON public.tte_documents;
CREATE POLICY "tte_documents_service_all"
  ON public.tte_documents
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- 2. Tabel Log Aktivitas & Audit TTE (Immutable)
CREATE TABLE IF NOT EXISTS public.tte_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tte_document_id UUID REFERENCES public.tte_documents(id) ON DELETE CASCADE,
  reference_code TEXT,
  action TEXT NOT NULL,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_name TEXT,
  actor_email TEXT,
  actor_roles TEXT[] NOT NULL DEFAULT '{}'::text[],
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address TEXT,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tte_activity_logs_doc_created
  ON public.tte_activity_logs (tte_document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tte_activity_logs_created
  ON public.tte_activity_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tte_activity_logs_action
  ON public.tte_activity_logs (action, created_at DESC);

ALTER TABLE public.tte_activity_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tte_activity_logs_service_all" ON public.tte_activity_logs;
CREATE POLICY "tte_activity_logs_service_all"
  ON public.tte_activity_logs
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- 3. Tabel Passphrase TTE per Pejabat Berwenang
CREATE TABLE IF NOT EXISTS public.user_tte_passphrases (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  passphrase_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_tte_passphrases ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_tte_passphrases_service_all" ON public.user_tte_passphrases;
CREATE POLICY "user_tte_passphrases_service_all"
  ON public.user_tte_passphrases
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');
