-- =============================================================================
-- SIMMS — Modul eVoting (Database Keempat / DB-4)
-- Migrasi 0001: Skema Inti 11 Tabel, Index, RLS (Zero Public Access), & 3 RPC Atomik
-- =============================================================================
-- Jalankan file ini di SQL Editor proyek Supabase eVoting (DB-4).
-- Seluruh akses dilakukan secara server-only melalui EVOTING_SUPABASE_SERVICE_ROLE_KEY.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- -----------------------------------------------------------------------------
-- 1. evoting_config — Konfigurasi Global Modul eVoting
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  description TEXT,
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.evoting_config (key, value, description)
VALUES
  ('APP_TITLE', 'eVoting Madrasah', 'Judul utama modul eVoting pada halaman publik dan bilik suara'),
  ('APP_SUBTITLE', 'Pemilihan Ketua OSIM & Pemilihan Resmi Madrasah', 'Subjudul modul eVoting'),
  ('VOTER_LOGIN_FIELDS', '["birthPlace","birthDate"]', 'Daftar field verifikasi tambahan saat login pemilih (JSON array: birthPlace, birthDate)'),
  ('ALLOW_PUBLIC_RESULT', 'false', 'Izin global menampilkan halaman hasil pemilihan publik (/evoting/hasil)'),
  ('MAINTENANCE_MODE', 'false', 'Mode maintenance khusus bilik suara & halaman publik eVoting (tidak mengunci panel admin)'),
  ('MAX_LOGIN_ATTEMPTS', '5', 'Batas percobaan gagal login sebelum pemblokiran sementara 5 menit')
ON CONFLICT (key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 2. evoting_elections — Jadwal & Konfigurasi Per Pemilihan
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_elections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  start_date TIMESTAMPTZ NOT NULL,
  end_date TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'upcoming', 'active', 'ended')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  show_result_public BOOLEAN NOT NULL DEFAULT FALSE,
  candidate_mode TEXT NOT NULL DEFAULT 'pair' CHECK (candidate_mode IN ('pair', 'single')),
  use_class_points BOOLEAN NOT NULL DEFAULT FALSE,
  class_points JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_evoting_elections_dates CHECK (end_date > start_date)
);

CREATE INDEX IF NOT EXISTS idx_evoting_elections_status ON public.evoting_elections (status, is_active);
CREATE INDEX IF NOT EXISTS idx_evoting_elections_dates ON public.evoting_elections (start_date, end_date);

-- -----------------------------------------------------------------------------
-- 3. evoting_committee_assignments — Penugasan Panitia Per Pemilihan
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_committee_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.evoting_elections(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  user_name_snapshot TEXT NOT NULL DEFAULT '',
  user_role_snapshot TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL CHECK (role IN ('ketua_panitia', 'panitia', 'viewer')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  assigned_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_evoting_committee_election_user UNIQUE (election_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_evoting_committee_user ON public.evoting_committee_assignments (user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_evoting_committee_election ON public.evoting_committee_assignments (election_id, role);

-- -----------------------------------------------------------------------------
-- 4. evoting_access_pins — PIN Akses Panitia 6-Digit Per Pemilihan (Rotasi 5 Menit)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_access_pins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL UNIQUE REFERENCES public.evoting_elections(id) ON DELETE CASCADE,
  pin_hash TEXT NOT NULL,
  pin_encrypted TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 5. evoting_candidates — Kandidat / Paslon / Kotak Kosong
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.evoting_elections(id) ON DELETE CASCADE,
  order_number INTEGER NOT NULL CHECK (order_number >= 1),
  is_empty_box BOOLEAN NOT NULL DEFAULT FALSE,
  name TEXT NOT NULL,
  photo_url TEXT NOT NULL DEFAULT '',
  photo_r2_key TEXT NOT NULL DEFAULT '',
  class_name TEXT NOT NULL DEFAULT '',
  pair_name TEXT NOT NULL DEFAULT '',
  pair_photo_url TEXT NOT NULL DEFAULT '',
  pair_photo_r2_key TEXT NOT NULL DEFAULT '',
  pair_class_name TEXT NOT NULL DEFAULT '',
  vision TEXT NOT NULL DEFAULT '',
  mission TEXT NOT NULL DEFAULT '',
  programs TEXT NOT NULL DEFAULT '',
  additional_info TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_evoting_candidate_order UNIQUE (election_id, order_number)
);

CREATE INDEX IF NOT EXISTS idx_evoting_candidates_election ON public.evoting_candidates (election_id, is_active, order_number);

-- -----------------------------------------------------------------------------
-- 6. evoting_voters — Daftar Pemilih Tetap (Fleksibel: Siswa / GTK / Kustom)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_voters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.evoting_elections(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('simms_student', 'simms_gtk', 'manual', 'excel')),
  source_ref_id UUID,
  identifier TEXT NOT NULL,
  identifier_type TEXT NOT NULL DEFAULT 'nisn' CHECK (identifier_type IN ('nisn', 'nip_nuptk', 'custom')),
  name TEXT NOT NULL,
  class_name TEXT NOT NULL DEFAULT 'Umum',
  birth_place TEXT NOT NULL DEFAULT '',
  birth_date DATE,
  pin_hash TEXT NOT NULL,
  pin_encrypted TEXT NOT NULL,
  pin_fingerprint TEXT NOT NULL,
  has_voted BOOLEAN NOT NULL DEFAULT FALSE,
  voted_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_evoting_voter_election_identifier UNIQUE (election_id, identifier),
  CONSTRAINT uq_evoting_voter_election_pin UNIQUE (election_id, pin_fingerprint)
);

CREATE INDEX IF NOT EXISTS idx_evoting_voters_election ON public.evoting_voters (election_id, is_active, has_voted);
CREATE INDEX IF NOT EXISTS idx_evoting_voters_identifier ON public.evoting_voters (identifier);
CREATE INDEX IF NOT EXISTS idx_evoting_voters_class ON public.evoting_voters (election_id, class_name);

-- -----------------------------------------------------------------------------
-- 7. evoting_votes — Rekaman Suara (Relasi Voter Disimpan untuk Reset Atomik)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_votes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID NOT NULL REFERENCES public.evoting_elections(id) ON DELETE CASCADE,
  voter_id UUID NOT NULL REFERENCES public.evoting_voters(id) ON DELETE CASCADE,
  candidate_id UUID NOT NULL REFERENCES public.evoting_candidates(id) ON DELETE RESTRICT,
  voter_class_snapshot TEXT NOT NULL DEFAULT '',
  weight_points_snapshot INTEGER NOT NULL DEFAULT 1 CHECK (weight_points_snapshot >= 1),
  session_id UUID,
  voted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_evoting_vote_election_voter UNIQUE (election_id, voter_id)
);

CREATE INDEX IF NOT EXISTS idx_evoting_votes_election_candidate ON public.evoting_votes (election_id, candidate_id);
CREATE INDEX IF NOT EXISTS idx_evoting_votes_election_class ON public.evoting_votes (election_id, voter_class_snapshot);

-- -----------------------------------------------------------------------------
-- 8. evoting_voter_sessions — Sesi Bilik Suara (Multi-Election + Single-Session)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_voter_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash TEXT NOT NULL UNIQUE,
  identifier TEXT NOT NULL,
  voter_ids UUID[] NOT NULL DEFAULT '{}',
  election_ids UUID[] NOT NULL DEFAULT '{}',
  expires_at TIMESTAMPTZ NOT NULL,
  is_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evoting_voter_sessions_identifier ON public.evoting_voter_sessions (identifier, is_revoked);
CREATE INDEX IF NOT EXISTS idx_evoting_voter_sessions_expires ON public.evoting_voter_sessions (expires_at);

-- -----------------------------------------------------------------------------
-- 9. evoting_login_attempts — Rate Limit & Trigger Turnstile Adaptif (>=3x)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_login_attempts (
  key TEXT PRIMARY KEY,
  failed_count INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 10. evoting_bap_verifications — Snapshot Verifikasi QR Berita Acara PDF
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_bap_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_code TEXT NOT NULL UNIQUE,
  election_id UUID NOT NULL REFERENCES public.evoting_elections(id) ON DELETE CASCADE,
  letter_number TEXT NOT NULL DEFAULT '',
  printed_by UUID,
  printed_by_name TEXT NOT NULL DEFAULT '',
  printed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_evoting_bap_election ON public.evoting_bap_verifications (election_id, printed_at DESC);

-- -----------------------------------------------------------------------------
-- 11. evoting_logs — Audit Trail Aktivitas eVoting
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.evoting_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  election_id UUID,
  level TEXT NOT NULL DEFAULT 'INFO' CHECK (level IN ('INFO', 'WARN', 'ERROR')),
  action TEXT NOT NULL,
  actor_id UUID,
  actor_type TEXT NOT NULL DEFAULT 'system',
  actor_name TEXT NOT NULL DEFAULT '',
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evoting_logs_created ON public.evoting_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evoting_logs_election ON public.evoting_logs (election_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_evoting_logs_action ON public.evoting_logs (action);

-- =============================================================================
-- ROW LEVEL SECURITY (Zero Public Access — Server-Only via service_role)
-- =============================================================================
ALTER TABLE public.evoting_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_elections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_committee_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_access_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_voters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_voter_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_bap_verifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evoting_logs ENABLE ROW LEVEL SECURITY;

-- Explicit GRANT untuk service_role (project Supabase terbaru tidak otomatis GRANT)
GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.evoting_config,
  public.evoting_elections,
  public.evoting_committee_assignments,
  public.evoting_access_pins,
  public.evoting_candidates,
  public.evoting_voters,
  public.evoting_votes,
  public.evoting_voter_sessions,
  public.evoting_login_attempts,
  public.evoting_bap_verifications,
  public.evoting_logs
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

REVOKE ALL ON TABLE
  public.evoting_config,
  public.evoting_elections,
  public.evoting_committee_assignments,
  public.evoting_access_pins,
  public.evoting_candidates,
  public.evoting_voters,
  public.evoting_votes,
  public.evoting_voter_sessions,
  public.evoting_login_attempts,
  public.evoting_bap_verifications,
  public.evoting_logs
FROM anon, authenticated;

-- =============================================================================
-- RPC FUNCTIONS (Transaksi Atomik)
-- =============================================================================

-- 1. evoting_cast_vote: Transaksi atomik pemungutan suara dengan row-level lock
CREATE OR REPLACE FUNCTION public.evoting_cast_vote(
  p_election_id UUID,
  p_voter_id UUID,
  p_candidate_id UUID,
  p_session_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_election RECORD;
  v_voter RECORD;
  v_candidate RECORD;
  v_weight INTEGER := 1;
  v_raw_weight TEXT;
  v_vote_id UUID;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  -- 1. Validasi pemilihan
  SELECT * INTO v_election
  FROM public.evoting_elections
  WHERE id = p_election_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ELECTION_NOT_FOUND', 'message', 'Pemilihan tidak ditemukan.');
  END IF;

  IF NOT v_election.is_active OR v_election.status <> 'active' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ELECTION_INACTIVE', 'message', 'Pemilihan sedang tidak aktif.');
  END IF;

  IF v_now < v_election.start_date THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ELECTION_NOT_STARTED', 'message', 'Pemilihan belum dimulai.');
  END IF;

  IF v_now > v_election.end_date THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ELECTION_ENDED', 'message', 'Waktu pemilihan telah berakhir.');
  END IF;

  -- 2. Kunci baris pemilih (FOR UPDATE) agar mustahil terjadi race condition double-vote
  SELECT * INTO v_voter
  FROM public.evoting_voters
  WHERE id = p_voter_id AND election_id = p_election_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'VOTER_NOT_FOUND', 'message', 'Data pemilih tidak ditemukan pada pemilihan ini.');
  END IF;

  IF NOT v_voter.is_active THEN
    RETURN jsonb_build_object('ok', false, 'code', 'VOTER_INACTIVE', 'message', 'Akun pemilih sedang dinonaktifkan.');
  END IF;

  IF v_voter.has_voted OR EXISTS (
    SELECT 1 FROM public.evoting_votes WHERE election_id = p_election_id AND voter_id = p_voter_id
  ) THEN
    IF NOT v_voter.has_voted THEN
      UPDATE public.evoting_voters SET has_voted = TRUE, voted_at = COALESCE(voted_at, v_now), updated_at = v_now WHERE id = p_voter_id;
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_VOTED', 'message', 'Anda sudah menggunakan hak suara pada pemilihan ini.');
  END IF;

  -- 3. Validasi kandidat
  SELECT * INTO v_candidate
  FROM public.evoting_candidates
  WHERE id = p_candidate_id AND election_id = p_election_id AND is_active = TRUE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'CANDIDATE_NOT_FOUND', 'message', 'Kandidat tidak ditemukan atau tidak aktif.');
  END IF;

  -- 4. Hitung bobot poin per kelas/unit (jika diaktifkan pada pemilihan)
  IF v_election.use_class_points AND v_election.class_points IS NOT NULL THEN
    v_raw_weight := v_election.class_points ->> v_voter.class_name;
    IF v_raw_weight IS NOT NULL AND v_raw_weight ~ '^[0-9]+$' THEN
      v_weight := GREATEST(1, LEAST(9999, v_raw_weight::INTEGER));
    END IF;
  END IF;

  -- 5. Simpan suara & tandai pemilih sudah memilih secara atomik
  INSERT INTO public.evoting_votes (
    election_id,
    voter_id,
    candidate_id,
    voter_class_snapshot,
    weight_points_snapshot,
    session_id,
    voted_at
  )
  VALUES (
    p_election_id,
    p_voter_id,
    p_candidate_id,
    COALESCE(v_voter.class_name, ''),
    v_weight,
    p_session_id,
    v_now
  )
  RETURNING id INTO v_vote_id;

  UPDATE public.evoting_voters
  SET has_voted = TRUE,
      voted_at = v_now,
      updated_at = v_now
  WHERE id = p_voter_id;

  RETURN jsonb_build_object(
    'ok', true,
    'voteId', v_vote_id,
    'votedAt', v_now,
    'electionId', p_election_id,
    'electionTitle', v_election.title,
    'candidateId', v_candidate.id,
    'candidateOrder', v_candidate.order_number,
    'candidateName', v_candidate.name,
    'candidatePairName', v_candidate.pair_name,
    'isEmptyBox', v_candidate.is_empty_box
  );
EXCEPTION
  WHEN unique_violation THEN
    RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_VOTED', 'message', 'Anda sudah menggunakan hak suara pada pemilihan ini.');
END;
$$;

-- 2. evoting_reset_voter_vote: Reset status voting secara atomik (hapus suara + reset flag)
CREATE OR REPLACE FUNCTION public.evoting_reset_voter_vote(
  p_election_id UUID,
  p_voter_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_voter RECORD;
  v_deleted_votes INTEGER := 0;
BEGIN
  SELECT * INTO v_voter
  FROM public.evoting_voters
  WHERE id = p_voter_id AND election_id = p_election_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'code', 'VOTER_NOT_FOUND', 'message', 'Pemilih tidak ditemukan.');
  END IF;

  DELETE FROM public.evoting_votes
  WHERE election_id = p_election_id AND voter_id = p_voter_id;

  GET DIAGNOSTICS v_deleted_votes = ROW_COUNT;

  UPDATE public.evoting_voters
  SET has_voted = FALSE,
      voted_at = NULL,
      updated_at = NOW()
  WHERE id = p_voter_id;

  RETURN jsonb_build_object(
    'ok', true,
    'voterId', p_voter_id,
    'deletedVotes', v_deleted_votes
  );
END;
$$;

-- 3. evoting_sync_election_statuses: Transisi otomatis upcoming -> active dan active -> ended
CREATE OR REPLACE FUNCTION public.evoting_sync_election_statuses()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_activated INTEGER := 0;
  v_ended INTEGER := 0;
  v_now TIMESTAMPTZ := NOW();
BEGIN
  UPDATE public.evoting_elections
  SET status = 'active',
      updated_at = v_now
  WHERE status = 'upcoming'
    AND is_active = TRUE
    AND start_date <= v_now
    AND end_date >= v_now;

  GET DIAGNOSTICS v_activated = ROW_COUNT;

  UPDATE public.evoting_elections
  SET status = 'ended',
      updated_at = v_now
  WHERE status IN ('active', 'upcoming')
    AND end_date < v_now;

  GET DIAGNOSTICS v_ended = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'activated', v_activated,
    'ended', v_ended,
    'syncedAt', v_now
  );
END;
$$;
