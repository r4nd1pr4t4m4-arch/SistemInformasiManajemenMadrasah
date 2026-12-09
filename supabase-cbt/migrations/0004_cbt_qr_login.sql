-- ============================================================================
-- SIMMS CBT Module — Database Migration 0004
-- Sakelar Global Login Cepat via QR Code Kartu Peserta Ujian
-- Target: DB-3 (supabase-cbt) — Additive-only & Idempotent
-- ============================================================================

ALTER TABLE public.cbt_config
  ADD COLUMN IF NOT EXISTS allow_qr_login BOOLEAN NOT NULL DEFAULT FALSE;
