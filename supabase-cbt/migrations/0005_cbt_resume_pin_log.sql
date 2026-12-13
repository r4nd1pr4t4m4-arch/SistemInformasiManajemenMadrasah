-- ============================================================================
-- MIGRATION 0005: Tambah event_type 'RESUME' pada cbt_proctoring_logs
-- Tujuan: Mencatat riwayat verifikasi ulang PIN ujian saat siswa melanjutkan
--         sesi ujian (baik dari halaman /cbt maupun akses langsung /cbt/ujian/[id]).
-- ============================================================================

DO $$
DECLARE
  v_constraint_name TEXT;
BEGIN
  SELECT conname
  INTO v_constraint_name
  FROM pg_constraint
  WHERE conrelid = 'public.cbt_proctoring_logs'::regclass
    AND contype = 'c'
    AND pg_get_constraintdef(oid) ILIKE '%event_type%';

  IF v_constraint_name IS NOT NULL THEN
    EXECUTE format(
      'ALTER TABLE public.cbt_proctoring_logs DROP CONSTRAINT %I',
      v_constraint_name
    );
  END IF;
END $$;

ALTER TABLE public.cbt_proctoring_logs
  ADD CONSTRAINT cbt_proctoring_logs_event_type_check
  CHECK (event_type IN (
    'LOGIN',
    'START',
    'RESUME',
    'TAB_SWITCH',
    'FULLSCREEN_EXIT',
    'PORTRAIT_VIOLATION',
    'LOCKED',
    'DISQUALIFIED',
    'UNLOCKED',
    'RESET',
    'ADD_TIME',
    'FORCE_SUBMIT',
    'SUBMIT'
  ));
