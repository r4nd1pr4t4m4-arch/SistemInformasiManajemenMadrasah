-- ============================================================================
-- MIGRATION 0002: GRANT PRIVILEGES KE service_role & REVOKE PUBLIC (DB-4 EVOTING)
-- Jalankan pada SQL Editor Project Supabase eVoting (DB-4).
-- Mengatasi error 42501: "permission denied for table evoting_elections" pada
-- project Supabase terbaru yang tidak otomatis memberi GRANT ke service_role.
-- ============================================================================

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

GRANT EXECUTE ON FUNCTION
  public.evoting_cast_vote(UUID, UUID, UUID, UUID),
  public.evoting_reset_voter_vote(UUID, UUID),
  public.evoting_sync_election_statuses()
TO service_role;

-- Pastikan akses anon dan authenticated tetap tertutup total (Zero Public Access)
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

REVOKE EXECUTE ON FUNCTION
  public.evoting_cast_vote(UUID, UUID, UUID, UUID),
  public.evoting_reset_voter_vote(UUID, UUID),
  public.evoting_sync_election_statuses()
FROM anon, authenticated;
