-- =============================================================================
-- Migration 0060: Multi-Signer TTE Support (Parallel Approval per Document)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.tte_document_signers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tte_document_id UUID NOT NULL REFERENCES public.tte_documents(id) ON DELETE CASCADE,
  signer_order INTEGER NOT NULL DEFAULT 1,
  signatory_scope TEXT NOT NULL
    CHECK (signatory_scope IN ('KEPALA_LEMBAGA', 'KEPALA_TU', 'PEJABAT_LAIN')),
  signatory_teacher_id UUID REFERENCES public.teachers_staff(id) ON DELETE SET NULL,
  signatory_name TEXT NOT NULL,
  signatory_title TEXT NOT NULL,
  signatory_nip TEXT,

  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),

  approved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_by_name TEXT,
  approved_by_email TEXT,
  approved_at TIMESTAMPTZ,
  approval_method TEXT
    CHECK (approval_method IS NULL OR approval_method IN ('PASSWORD', 'OTP', 'MFA', 'PASSPHRASE')),
  approval_notes TEXT,

  rejected_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  rejected_by_name TEXT,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tte_doc_signers_doc_order
  ON public.tte_document_signers (tte_document_id, signer_order ASC);
CREATE INDEX IF NOT EXISTS idx_tte_doc_signers_status
  ON public.tte_document_signers (tte_document_id, status);

ALTER TABLE public.tte_document_signers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tte_document_signers_service_all" ON public.tte_document_signers;
CREATE POLICY "tte_document_signers_service_all"
  ON public.tte_document_signers
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');
