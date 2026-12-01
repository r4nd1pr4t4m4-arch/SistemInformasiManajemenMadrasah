-- ============================================================================
-- MIGRATION 0003: SISTEM QUALITY CONTROL (RESPONSE QUALITY FILTERING) 4-LAPIS
-- Jalankan setelah 0001_survey_init.sql dan 0002_seed_question_bank.sql
-- pada SQL Editor Project Supabase Survei (DB-2).
-- Idempotent: aman dijalankan ulang.
-- ============================================================================

-- 1. Tambah kolom Quality Control pada survey_question_bank (Lapis 3: AC & RC)
ALTER TABLE public.survey_question_bank
  ADD COLUMN IF NOT EXISTS item_role TEXT NOT NULL DEFAULT 'STANDARD'
    CHECK (item_role IN ('STANDARD', 'ATTENTION_CHECK', 'REVERSE_CODED')),
  ADD COLUMN IF NOT EXISTS expected_answer SMALLINT
    CHECK (expected_answer IS NULL OR expected_answer BETWEEN 1 AND 4),
  ADD COLUMN IF NOT EXISTS reverse_pair_code TEXT;

-- 2. Tambah kolom Quality Control & anonymous_group_id pada survey_responses
ALTER TABLE public.survey_responses
  ADD COLUMN IF NOT EXISTS anonymous_group_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS duration_seconds INTEGER
    CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
  ADD COLUMN IF NOT EXISTS score_min SMALLINT
    CHECK (score_min IS NULL OR score_min BETWEEN 1 AND 4),
  ADD COLUMN IF NOT EXISTS score_max SMALLINT
    CHECK (score_max IS NULL OR score_max BETWEEN 1 AND 4),
  ADD COLUMN IF NOT EXISTS score_std_dev NUMERIC(5,3),
  ADD COLUMN IF NOT EXISTS attention_check_passed BOOLEAN,
  ADD COLUMN IF NOT EXISTS qc_flags TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS qc_penalty_score INTEGER NOT NULL DEFAULT 0
    CHECK (qc_penalty_score >= 0),
  ADD COLUMN IF NOT EXISTS quality_status TEXT NOT NULL DEFAULT 'VALID'
    CHECK (quality_status IN ('VALID', 'SUSPECT', 'EXCLUDED')),
  ADD COLUMN IF NOT EXISTS qc_overridden_by_user_id UUID,
  ADD COLUMN IF NOT EXISTS qc_overridden_by_name_snapshot TEXT,
  ADD COLUMN IF NOT EXISTS qc_override_reason TEXT,
  ADD COLUMN IF NOT EXISTS qc_overridden_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_sr_period_quality
  ON public.survey_responses (period_id, respondent_group, module_code, quality_status);

CREATE INDEX IF NOT EXISTS idx_sr_period_anon_group
  ON public.survey_responses (period_id, anonymous_group_id);

-- 3. Seed 3 Butir Attention Check + 6 Butir Reverse-Coded (Total Bank: 108 Butir)
INSERT INTO public.survey_question_bank (
  code, respondent_group, module_code, dimension, sub_group,
  question_type, prompt, is_required, min_chars, guru_only, exclude_for_headmaster,
  item_role, expected_answer, reverse_pair_code, sort_order
) VALUES
-- Attention Check (tidak masuk skor dimensi)
('S-AC01', 'SISWA', 'SISWA_UMUM', 'Validasi Fokus', NULL, 'LIKERT_4',
  'Untuk memastikan kamu membaca pernyataan survei ini dengan teliti, silakan pilih skala 2 (Tidak Setuju) pada baris ini.',
  TRUE, 0, FALSE, FALSE, 'ATTENTION_CHECK', 2, NULL, 11),
('G-AC01', 'GTK', 'GTK_UMUM', 'Validasi Fokus', NULL, 'LIKERT_4',
  'Untuk keperluan validasi sistem evaluasi, silakan pilih skala 3 (Setuju) pada pernyataan ini.',
  TRUE, 0, FALSE, FALSE, 'ATTENTION_CHECK', 3, NULL, 13),
('OT-AC01', 'ORANG_TUA', 'ORTU_UMUM', 'Validasi Fokus', NULL, 'LIKERT_4',
  'Untuk memastikan formulir terbaca dengan baik, mohon pilih skala 2 (Tidak Setuju) pada baris ini.',
  TRUE, 0, FALSE, FALSE, 'ATTENTION_CHECK', 2, NULL, 9),

-- Reverse-Coded Items (2 pasang per kelompok responden untuk deteksi INCONSISTENT_PAIR)
('S-RC01', 'SISWA', 'SISWA_UMUM', 'Iklim Sekolah & Keamanan', NULL, 'LIKERT_4',
  'Saya sering merasa tidak aman atau khawatir selama berada di lingkungan sekolah.',
  TRUE, 0, FALSE, FALSE, 'REVERSE_CODED', NULL, 'S-U12', 21),
('S-RC02', 'SISWA', 'SISWA_UMUM', 'Sarana & Prasarana', NULL, 'LIKERT_4',
  'Ruang kelas tempat saya belajar sering terasa kotor, pengap, atau tidak nyaman untuk mengikuti pelajaran.',
  TRUE, 0, FALSE, FALSE, 'REVERSE_CODED', NULL, 'S-U06', 16),

('G-RC01', 'GTK', 'GTK_UMUM', 'Iklim & Budaya Kerja', NULL, 'LIKERT_4',
  'Suasana kerja antar-GTK sering terasa kurang harmonis atau diwarnai konflik yang mengganggu pekerjaan.',
  TRUE, 0, FALSE, FALSE, 'REVERSE_CODED', NULL, 'G-U16', 23),
('G-RC02', 'GTK', 'GTK_UMUM', 'Pelayanan & Sistem Administrasi', NULL, 'LIKERT_4',
  'Alur administrasi sekolah (surat-menyurat, perizinan, pengajuan kegiatan) terasa rumit dan menyulitkan saya.',
  TRUE, 0, FALSE, FALSE, 'REVERSE_CODED', NULL, 'G-U06', 17),

('OT-RC01', 'ORANG_TUA', 'ORTU_UMUM', 'Komunikasi & Transparansi', NULL, 'LIKERT_4',
  'Informasi kegiatan, jadwal ujian, atau agenda penting sekolah sering terlambat disampaikan atau membingungkan.',
  TRUE, 0, FALSE, FALSE, 'REVERSE_CODED', NULL, 'OT-U01', 12),
('OT-RC02', 'ORANG_TUA', 'ORTU_UMUM', 'Keamanan & Lingkungan Belajar', NULL, 'LIKERT_4',
  'Saya sering merasa khawatir terhadap keamanan anak saya selama berada di lingkungan sekolah.',
  TRUE, 0, FALSE, FALSE, 'REVERSE_CODED', NULL, 'OT-U13', 18)

ON CONFLICT (code) DO UPDATE SET
  respondent_group = EXCLUDED.respondent_group,
  module_code = EXCLUDED.module_code,
  dimension = EXCLUDED.dimension,
  sub_group = EXCLUDED.sub_group,
  question_type = EXCLUDED.question_type,
  prompt = EXCLUDED.prompt,
  is_required = EXCLUDED.is_required,
  min_chars = EXCLUDED.min_chars,
  guru_only = EXCLUDED.guru_only,
  exclude_for_headmaster = EXCLUDED.exclude_for_headmaster,
  item_role = EXCLUDED.item_role,
  expected_answer = EXCLUDED.expected_answer,
  reverse_pair_code = EXCLUDED.reverse_pair_code,
  sort_order = EXCLUDED.sort_order,
  is_active = TRUE;

-- 4. Rapikan urutan Modul 1 secara idempotent agar AC berada di tengah dan RC berjarak dari pasangannya
UPDATE public.survey_question_bank
SET sort_order = CASE code
  -- SISWA_UMUM (23 butir: 20 baku + 1 AC + 2 RC)
  WHEN 'S-U01' THEN 1  WHEN 'S-U02' THEN 2  WHEN 'S-U03' THEN 3  WHEN 'S-U04' THEN 4  WHEN 'S-U05' THEN 5
  WHEN 'S-U06' THEN 6  WHEN 'S-U07' THEN 7  WHEN 'S-U08' THEN 8  WHEN 'S-U09' THEN 9  WHEN 'S-U10' THEN 10
  WHEN 'S-AC01' THEN 11
  WHEN 'S-U11' THEN 12 WHEN 'S-U12' THEN 13 WHEN 'S-U13' THEN 14 WHEN 'S-U14' THEN 15
  WHEN 'S-RC02' THEN 16
  WHEN 'S-U15' THEN 17 WHEN 'S-U16' THEN 18 WHEN 'S-U17' THEN 19 WHEN 'S-U18' THEN 20
  WHEN 'S-RC01' THEN 21
  WHEN 'S-U19' THEN 22 WHEN 'S-U20' THEN 23

  -- GTK_UMUM (28 butir: 25 baku + 1 AC + 2 RC)
  WHEN 'G-U01' THEN 1  WHEN 'G-U02' THEN 2  WHEN 'G-U03' THEN 3  WHEN 'G-U04' THEN 4  WHEN 'G-U05' THEN 5
  WHEN 'G-U06' THEN 6  WHEN 'G-U07' THEN 7  WHEN 'G-U08' THEN 8  WHEN 'G-U09' THEN 9  WHEN 'G-U10' THEN 10
  WHEN 'G-U11' THEN 11 WHEN 'G-U12' THEN 12
  WHEN 'G-AC01' THEN 13
  WHEN 'G-U13' THEN 14 WHEN 'G-U14' THEN 15 WHEN 'G-U15' THEN 16
  WHEN 'G-RC02' THEN 17
  WHEN 'G-U16' THEN 18 WHEN 'G-U17' THEN 19 WHEN 'G-U18' THEN 20 WHEN 'G-U19' THEN 21 WHEN 'G-U20' THEN 22
  WHEN 'G-RC01' THEN 23
  WHEN 'G-U21' THEN 24 WHEN 'G-U22' THEN 25 WHEN 'G-U23' THEN 26 WHEN 'G-U24' THEN 27 WHEN 'G-U25' THEN 28

  -- ORTU_UMUM (19 butir: 16 baku + 1 AC + 2 RC)
  WHEN 'OT-U01' THEN 1  WHEN 'OT-U02' THEN 2  WHEN 'OT-U03' THEN 3  WHEN 'OT-U04' THEN 4
  WHEN 'OT-U05' THEN 5  WHEN 'OT-U06' THEN 6  WHEN 'OT-U07' THEN 7  WHEN 'OT-U08' THEN 8
  WHEN 'OT-AC01' THEN 9
  WHEN 'OT-U09' THEN 10 WHEN 'OT-U10' THEN 11
  WHEN 'OT-RC01' THEN 12
  WHEN 'OT-U11' THEN 13 WHEN 'OT-U12' THEN 14 WHEN 'OT-U13' THEN 15 WHEN 'OT-U14' THEN 16 WHEN 'OT-U15' THEN 17
  WHEN 'OT-RC02' THEN 18
  WHEN 'OT-U16' THEN 19
  ELSE sort_order
END
WHERE module_code IN ('SISWA_UMUM', 'GTK_UMUM', 'ORTU_UMUM');
