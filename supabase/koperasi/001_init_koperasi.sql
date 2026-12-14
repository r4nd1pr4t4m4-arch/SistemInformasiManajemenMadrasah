-- ============================================================================
-- SIMMS — Modul Koperasi Madrasah/Sekolah (DB-5 Terpisah)
-- Migrasi 001: Inisialisasi Skema Lengkap (22 Tabel + Indeks + Grants + RPC)
-- Jalankan file ini pada SQL Editor Project Supabase DB-5 Koperasi.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Pengaturan Sistem & Kebijakan Akses Global
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_by UUID,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 2. Anggota Koperasi & Hak Akses Per Akun (Tautan ke profiles.id DB-1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_code TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL UNIQUE,
  simms_primary_role TEXT NOT NULL DEFAULT 'UMUM',
  member_category TEXT NOT NULL DEFAULT 'Masyarakat'
    CHECK (member_category IN ('Siswa', 'Guru', 'Ortu_Wali', 'Masyarakat')),
  staff_role TEXT
    CHECK (staff_role IS NULL OR staff_role IN ('Super_Admin', 'Admin', 'Bendahara', 'Operator')),
  custom_permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  access_override TEXT NOT NULL DEFAULT 'DEFAULT'
    CHECK (access_override IN ('DEFAULT', 'ALLOW', 'DENY')),
  status TEXT NOT NULL DEFAULT 'Aktif'
    CHECK (status IN ('Aktif', 'Pending', 'Nonaktif')),
  linked_savings_account_id UUID,
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  class_or_position TEXT NOT NULL DEFAULT '-',
  birth_date DATE,
  avatar_url TEXT,
  avatar_source TEXT NOT NULL DEFAULT 'DB1'
    CHECK (avatar_source IN ('DB1', 'KOPERASI_R2')),
  edit_locks JSONB NOT NULL DEFAULT '{}'::jsonb,
  poin_balance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  simpanan_pokok BIGINT NOT NULL DEFAULT 0,
  simpanan_wajib BIGINT NOT NULL DEFAULT 0,
  simpanan_sukarela BIGINT NOT NULL DEFAULT 0,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_members_email ON public.koperasi_members (LOWER(email));
CREATE INDEX IF NOT EXISTS idx_kop_members_status ON public.koperasi_members (status) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_kop_members_staff ON public.koperasi_members (staff_role) WHERE staff_role IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_kop_members_savings ON public.koperasi_members (linked_savings_account_id) WHERE linked_savings_account_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. OTP Pendaftaran Publik Masyarakat
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_registration_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_reg_otps_email ON public.koperasi_registration_otps (LOWER(email), created_at DESC);

-- ----------------------------------------------------------------------------
-- 4. Proteksi Brute-Force Login Koperasi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_login_attempts (
  email TEXT PRIMARY KEY,
  failed_count INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 5. Kategori Produk
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  sort_order INT NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 6. Produk Koperasi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id UUID REFERENCES public.koperasi_categories(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  price BIGINT NOT NULL CHECK (price >= 0),
  stock INT NOT NULL DEFAULT 0 CHECK (stock >= 0),
  image_key TEXT,
  image_keys JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(image_keys) = 'array' AND jsonb_array_length(image_keys) <= 8),
  is_installment_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  installment_tenors JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_products_active ON public.koperasi_products (is_active, category_id);
CREATE INDEX IF NOT EXISTS idx_kop_products_stock ON public.koperasi_products (stock) WHERE is_active = TRUE;

-- ----------------------------------------------------------------------------
-- 7. Log Mutasi Stok Produk
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_stock_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id UUID NOT NULL REFERENCES public.koperasi_products(id) ON DELETE CASCADE,
  change_type TEXT NOT NULL CHECK (change_type IN ('CHECKOUT', 'RESTOCK', 'KOREKSI', 'CICILAN')),
  delta INT NOT NULL,
  stock_before INT NOT NULL,
  stock_after INT NOT NULL,
  ref_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  actor_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_stock_logs_product ON public.koperasi_stock_logs (product_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 8. Wishlist Produk Anggota
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_wishlists (
  member_id UUID NOT NULL REFERENCES public.koperasi_members(id) ON DELETE CASCADE,
  product_id UUID NOT NULL REFERENCES public.koperasi_products(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (member_id, product_id)
);

CREATE INDEX IF NOT EXISTS idx_kop_wishlists_product ON public.koperasi_wishlists (product_id);

-- ----------------------------------------------------------------------------
-- 9. Program Promo Voucher
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_voucher_programs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  mechanism TEXT NOT NULL CHECK (mechanism IN ('DISTRIBUSI_LANGSUNG', 'KLAIM_MANDIRI', 'EVENT_OTOMATIS')),
  event_trigger TEXT CHECK (event_trigger IS NULL OR event_trigger IN ('ANGGOTA_BARU_AKTIF', 'ULANG_TAHUN_ANGGOTA')),
  voucher_type TEXT NOT NULL CHECK (voucher_type IN ('DISKON', 'DISKON_ANGSURAN')),
  voucher_value BIGINT NOT NULL CHECK (voucher_value > 0),
  validity_days INT NOT NULL DEFAULT 30 CHECK (validity_days > 0),
  min_purchase BIGINT NOT NULL DEFAULT 0,
  applicable_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  target_roles JSONB NOT NULL DEFAULT '["SEMUA"]'::jsonb,
  quota_total INT NOT NULL DEFAULT 0,
  issued_count INT NOT NULL DEFAULT 0,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  terms_text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Aktif', 'Selesai', 'Nonaktif')),
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 10. Voucher Diskon (Personal & Bersama)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_vouchers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL DEFAULT 'PERSONAL' CHECK (scope IN ('PERSONAL', 'BERSAMA')),
  member_id UUID REFERENCES public.koperasi_members(id) ON DELETE SET NULL,
  voucher_type TEXT NOT NULL CHECK (voucher_type IN ('DISKON', 'DISKON_ANGSURAN')),
  value BIGINT NOT NULL CHECK (value > 0),
  min_purchase BIGINT NOT NULL DEFAULT 0,
  applicable_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_total_uses INT NOT NULL DEFAULT 1 CHECK (max_total_uses > 0),
  max_uses_per_member INT NOT NULL DEFAULT 1 CHECK (max_uses_per_member > 0),
  used_count INT NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'ADMIN_MANUAL' CHECK (source IN ('PENUKARAN_POIN', 'ADMIN_MANUAL', 'PROGRAM')),
  program_id UUID REFERENCES public.koperasi_voucher_programs(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'Aktif' CHECK (status IN ('Aktif', 'Terpakai', 'Kedaluwarsa', 'Dibatalkan')),
  cancel_reason TEXT,
  terms_text TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_vouchers_member ON public.koperasi_vouchers (member_id, status);
CREATE INDEX IF NOT EXISTS idx_kop_vouchers_status ON public.koperasi_vouchers (status, expires_at);

-- ----------------------------------------------------------------------------
-- 11. Transaksi Belanja (4 Metode Pembayaran)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trx_code TEXT NOT NULL UNIQUE,
  member_id UUID NOT NULL REFERENCES public.koperasi_members(id) ON DELETE RESTRICT,
  subtotal BIGINT NOT NULL CHECK (subtotal >= 0),
  voucher_id UUID REFERENCES public.koperasi_vouchers(id) ON DELETE SET NULL,
  voucher_code TEXT,
  discount_amount BIGINT NOT NULL DEFAULT 0,
  net_bill_amount BIGINT NOT NULL CHECK (net_bill_amount >= 0),
  payment_method TEXT NOT NULL DEFAULT 'TUNAI'
    CHECK (payment_method IN ('TUNAI', 'QRIS', 'TRANSFER_BANK', 'SALDO_SUKARELA')),
  service_fee BIGINT NOT NULL DEFAULT 0,
  withdrawal_gross_amount BIGINT,
  withdrawal_fee_amount BIGINT,
  withdrawal_change_amount BIGINT,
  grand_total BIGINT NOT NULL CHECK (grand_total >= 0),
  payment_proof_key TEXT,
  status TEXT NOT NULL DEFAULT 'Menunggu Konfirmasi'
    CHECK (status IN ('Menunggu Konfirmasi', 'Selesai', 'Pending', 'Dibatalkan')),
  cashier_notes TEXT NOT NULL DEFAULT '',
  reject_reason TEXT,
  verified_by UUID,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_trx_member ON public.koperasi_transactions (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kop_trx_status ON public.koperasi_transactions (status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 12. Item Transaksi Belanja
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_transaction_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES public.koperasi_transactions(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.koperasi_products(id) ON DELETE SET NULL,
  product_name_snapshot TEXT NOT NULL,
  unit_price BIGINT NOT NULL,
  qty INT NOT NULL CHECK (qty > 0),
  line_total BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_kop_trx_items_trx ON public.koperasi_transaction_items (transaction_id);

-- ----------------------------------------------------------------------------
-- 13. Pengajuan & Kontrak Cicilan
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  installment_code TEXT NOT NULL UNIQUE,
  member_id UUID NOT NULL REFERENCES public.koperasi_members(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES public.koperasi_products(id) ON DELETE SET NULL,
  product_name_snapshot TEXT NOT NULL,
  cash_price BIGINT NOT NULL,
  tenor_months INT NOT NULL CHECK (tenor_months > 0),
  monthly_amount BIGINT NOT NULL CHECK (monthly_amount > 0),
  total_amount BIGINT NOT NULL CHECK (total_amount > 0),
  status TEXT NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Berjalan', 'Lunas', 'Ditolak', 'Dibatalkan')),
  applicant_notes TEXT NOT NULL DEFAULT '',
  admin_notes TEXT NOT NULL DEFAULT '',
  cancel_reason TEXT,
  agreement_pdf_key TEXT,
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_inst_member ON public.koperasi_installments (member_id, status);
CREATE INDEX IF NOT EXISTS idx_kop_inst_status ON public.koperasi_installments (status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 14. Jadwal Angsuran Bulanan
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_installment_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  installment_id UUID NOT NULL REFERENCES public.koperasi_installments(id) ON DELETE CASCADE,
  installment_number INT NOT NULL CHECK (installment_number > 0),
  due_date DATE NOT NULL,
  base_amount BIGINT NOT NULL,
  voucher_id UUID REFERENCES public.koperasi_vouchers(id) ON DELETE SET NULL,
  discount_amount BIGINT NOT NULL DEFAULT 0,
  net_bill_amount BIGINT NOT NULL DEFAULT 0,
  payment_method TEXT CHECK (payment_method IS NULL OR payment_method IN ('TUNAI', 'QRIS', 'TRANSFER_BANK', 'SALDO_SUKARELA')),
  service_fee BIGINT NOT NULL DEFAULT 0,
  withdrawal_gross_amount BIGINT,
  withdrawal_fee_amount BIGINT,
  withdrawal_change_amount BIGINT,
  grand_total BIGINT NOT NULL DEFAULT 0,
  payment_proof_key TEXT,
  status TEXT NOT NULL DEFAULT 'Belum Lunas'
    CHECK (status IN ('Belum Lunas', 'Menunggu Verifikasi', 'Lunas', 'Terlambat')),
  paid_at TIMESTAMPTZ,
  verified_by UUID,
  verified_at TIMESTAMPTZ,
  reject_reason TEXT,
  is_early_payment BOOLEAN NOT NULL DEFAULT FALSE,
  on_time_point_awarded BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (installment_id, installment_number)
);

CREATE INDEX IF NOT EXISTS idx_kop_sched_status ON public.koperasi_installment_schedules (status, due_date);

-- ----------------------------------------------------------------------------
-- 15. Riwayat Pemakaian Voucher
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_voucher_usages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  voucher_id UUID NOT NULL REFERENCES public.koperasi_vouchers(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES public.koperasi_members(id) ON DELETE CASCADE,
  ref_type TEXT NOT NULL CHECK (ref_type IN ('TRANSACTION', 'INSTALLMENT')),
  ref_id UUID NOT NULL,
  discount_applied BIGINT NOT NULL DEFAULT 0,
  used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  rolled_back_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_kop_vusage_voucher ON public.koperasi_voucher_usages (voucher_id, member_id);

-- ----------------------------------------------------------------------------
-- 16. Ledger Simpanan (Pokok, Wajib, Sukarela + Sinkron DB-1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_savings_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.koperasi_members(id) ON DELETE RESTRICT,
  savings_type TEXT NOT NULL
    CHECK (savings_type IN ('Pokok', 'Wajib', 'Sukarela', 'Tarik_Sukarela', 'Kembalian_Sukarela', 'Refund_Sukarela')),
  direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
  amount BIGINT NOT NULL CHECK (amount > 0),
  fee_percentage NUMERIC(5, 2) NOT NULL DEFAULT 0,
  fee_amount BIGINT NOT NULL DEFAULT 0,
  net_amount BIGINT NOT NULL DEFAULT 0,
  balance_after BIGINT NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'KOPERASI_ADMIN'
    CHECK (source IN ('KOPERASI_ADMIN', 'KOPERASI_CHECKOUT', 'KOPERASI_ANGSURAN', 'KOPERASI_POIN', 'SIMMS_SYNC')),
  external_ref TEXT UNIQUE,
  notes TEXT NOT NULL DEFAULT '',
  actor_user_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_sav_member ON public.koperasi_savings_ledger (member_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 17. Ledger Poin Loyalitas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_point_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.koperasi_members(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
  points NUMERIC(12, 2) NOT NULL CHECK (points >= 0),
  multiplier NUMERIC(4, 2) NOT NULL DEFAULT 1.00,
  balance_after NUMERIC(12, 2) NOT NULL DEFAULT 0,
  source_type TEXT NOT NULL
    CHECK (source_type IN ('BELANJA', 'ANGSURAN_TEPAT_WAKTU', 'SIMPANAN', 'HADIAH_BULANAN', 'ULTAH', 'TUKAR_POIN', 'RESET_TAHUNAN', 'ADMIN')),
  ref_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_poin_member ON public.koperasi_point_ledger (member_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 18. Katalog Tukar Poin
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_point_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  reward_type TEXT NOT NULL CHECK (reward_type IN ('DISKON_PEMBELIAN', 'DISKON_ANGSURAN', 'SALDO_SUKARELA')),
  points_required INT NOT NULL CHECK (points_required > 0),
  reward_value BIGINT NOT NULL CHECK (reward_value > 0),
  validity_days INT NOT NULL DEFAULT 30 CHECK (validity_days > 0),
  min_purchase BIGINT NOT NULL DEFAULT 0,
  applicable_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  terms_text TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  redeemed_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 19. Pengumuman Koperasi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'BIASA' CHECK (priority IN ('MENDESAK', 'PENTING', 'BIASA')),
  audience TEXT NOT NULL DEFAULT 'SEMUA' CHECK (audience IN ('SEMUA', 'ANGGOTA_SAJA')),
  expires_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_ann_active ON public.koperasi_announcements (is_active, audience, priority);

-- ----------------------------------------------------------------------------
-- 20. Notifikasi Internal Anggota/Staff Koperasi
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES public.koperasi_members(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'info',
  link_section TEXT,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_notif_member ON public.koperasi_notifications (member_id, is_read, created_at DESC);

-- ----------------------------------------------------------------------------
-- 21. Log Aktivitas Audit & Log WhatsApp Gateway
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID,
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kop_act_logs_action ON public.koperasi_activity_logs (action, created_at DESC);

CREATE TABLE IF NOT EXISTS public.koperasi_wa_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone TEXT NOT NULL,
  message_preview TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL DEFAULT 'fonnte',
  status TEXT NOT NULL DEFAULT 'SENT',
  response_body TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 22. Outbox Sinkronisasi Lintas-DB & Idempotency Cron Jobs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.koperasi_sync_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  direction TEXT NOT NULL CHECK (direction IN ('KOP_TO_SIMMS', 'SIMMS_TO_KOP')),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'FAILED')),
  retry_count INT NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_kop_outbox_status ON public.koperasi_sync_outbox (status, created_at ASC);

CREATE TABLE IF NOT EXISTS public.koperasi_cron_runs (
  job_name TEXT NOT NULL,
  run_period_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'SUCCESS',
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (job_name, run_period_key)
);

-- ----------------------------------------------------------------------------
-- 25. Ledger Verifikasi QR & TTE Langsung Dokumen Koperasi
-- ----------------------------------------------------------------------------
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

-- ----------------------------------------------------------------------------
-- Keamanan: Aktifkan RLS tanpa policy publik (zero public access; akses server-only via service_role)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'koperasi_settings',
    'koperasi_members',
    'koperasi_registration_otps',
    'koperasi_login_attempts',
    'koperasi_categories',
    'koperasi_products',
    'koperasi_stock_logs',
    'koperasi_wishlists',
    'koperasi_voucher_programs',
    'koperasi_vouchers',
    'koperasi_transactions',
    'koperasi_transaction_items',
    'koperasi_installments',
    'koperasi_installment_schedules',
    'koperasi_voucher_usages',
    'koperasi_savings_ledger',
    'koperasi_point_ledger',
    'koperasi_point_catalog',
    'koperasi_announcements',
    'koperasi_notifications',
    'koperasi_activity_logs',
    'koperasi_wa_logs',
    'koperasi_sync_outbox',
    'koperasi_cron_runs',
    'koperasi_document_verifications'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;

-- ----------------------------------------------------------------------------
-- Seed Awal Kategori Produk Default & Pengaturan Dasar
-- ----------------------------------------------------------------------------
INSERT INTO public.koperasi_categories (name, slug, sort_order) VALUES
  ('Alat Tulis & Buku', 'alat-tulis-buku', 1),
  ('Seragam & Atribut', 'seragam-atribut', 2),
  ('Makanan & Minuman', 'makanan-minuman', 3),
  ('Kebutuhan Harian', 'kebutuhan-harian', 4),
  ('Lainnya', 'lainnya', 5)
ON CONFLICT (slug) DO NOTHING;

INSERT INTO public.koperasi_settings (key, value) VALUES
  ('stok_kritis_threshold', '10'),
  ('rasio_poin', '10000'),
  ('poin_ultah', '25'),
  ('pay_enable_tunai', 'true'),
  ('pay_enable_qris', 'true'),
  ('pay_enable_transfer', 'true'),
  ('pay_enable_saldo', 'true'),
  ('qris_max_amount', '500000'),
  ('fee_cash', '0'),
  ('fee_qris_percent', '1'),
  ('fee_transfer_flat', '2500'),
  ('bank_accounts_json', '[]'),
  ('global_role_policies', '{"SISWA":true,"GTK":true,"ORANG_TUA":true,"ALUMNI":false,"UMUM":true}')
ON CONFLICT (key) DO NOTHING;
