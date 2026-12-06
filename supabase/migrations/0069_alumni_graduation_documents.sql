-- ============================================================================
-- Migration 0069: Dokumen Kelulusan Alumni (SKL, Ijazah, Transkrip Nilai)
--                 & Kontrol Izin Akses Per Alumni
-- ============================================================================

-- 1. Perluas CHECK constraint student_documents.document_type untuk mendukung
--    3 dokumen kelulusan alumni: SKL, IJAZAH, TRANSKRIP_NILAI.
--    Catatan: unique partial index idx_student_documents_unique_type
--    (student_id, document_type) WHERE document_type <> 'LAINNYA' otomatis
--    menjaga maksimal 1 file aktif per jenis dokumen per alumni.
ALTER TABLE student_documents
  DROP CONSTRAINT IF EXISTS student_documents_document_type_check;

ALTER TABLE student_documents
  ADD CONSTRAINT student_documents_document_type_check CHECK (
    document_type IN (
      'KK',
      'AKTA_KELAHIRAN',
      'IJAZAH_MI_SD',
      'IJAZAH_RA_TK',
      'KTP_AYAH',
      'KTP_IBU',
      'KTP_WALI',
      'KIP',
      'BPJS_KIS',
      'KKS',
      'PKH',
      'SKL',
      'IJAZAH',
      'TRANSKRIP_NILAI',
      'LAINNYA'
    )
  );

-- 2. Tambah kontrol izin akses dokumen kelulusan per alumni (default terkunci / opt-in).
--    Berlaku seragam untuk Portal Peran Alumni maupun Halaman Publik (/alumni).
ALTER TABLE students
  ADD COLUMN IF NOT EXISTS can_access_graduation_docs BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_students_alumni_doc_access
  ON students (status, graduation_year, can_access_graduation_docs)
  WHERE status = 'LULUS';
