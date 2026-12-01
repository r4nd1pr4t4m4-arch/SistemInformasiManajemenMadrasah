-- ============================================================================
-- MIGRATION 0004: GRANT PRIVILEGES KE service_role & REVOKE PUBLIC (DB SURVEI)
-- Jalankan pada SQL Editor Project Supabase Survei (DB-2).
-- Mengatasi error 42501: "permission denied for table survey_periods" pada
-- project Supabase terbaru yang tidak otomatis memberi GRANT ke service_role.
-- ============================================================================

GRANT USAGE ON SCHEMA public TO service_role;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.survey_periods,
  public.survey_question_bank,
  public.survey_student_subject_assignments,
  public.survey_completion_status,
  public.survey_item_completions,
  public.survey_responses,
  public.survey_qualitative_tags
TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- Pastikan akses anon dan authenticated tetap tertutup total (Zero Public Access)
REVOKE ALL ON TABLE
  public.survey_periods,
  public.survey_question_bank,
  public.survey_student_subject_assignments,
  public.survey_completion_status,
  public.survey_item_completions,
  public.survey_responses,
  public.survey_qualitative_tags
FROM anon, authenticated;
