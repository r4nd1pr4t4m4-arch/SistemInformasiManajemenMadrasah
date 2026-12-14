# Rencana Implementasi Modul Koperasi Madrasah/Sekolah — SIMMS

Dokumen ini adalah blueprint arsitektur, spesifikasi aturan bisnis, desain database, dan rencana kerja bertahap (4 Fase) untuk penambahan **Modul Koperasi Madrasah/Sekolah** ke dalam aplikasi **SIMMS** (Next.js 16 + React 19 + Supabase + Cloudflare R2).

Referensi fungsional utama berasal dari dokumen inventaris *Koperasi Madrasah Nurul Falah* (27 section dashboard, 25+ modal, 19 entitas data, 9 trigger otomatisasi, REST API publik) yang diadaptasi penuh ke arsitektur modular SIMMS.

---

## 1. Ringkasan Keputusan Arsitektur Final

| Aspek | Keputusan Final |
|---|---|
| **Database Modul** | **DB-5 Terpisah** — Supabase PostgreSQL server-only (`KOPERASI_SUPABASE_*`), mengikuti pola DB-2 (Survei), DB-3 (CBT), dan DB-4 (eVoting). |
| **Object Storage** | **Cloudflare R2 Terpisah** (`KOPERASI_R2_*`) dengan proxy media aman `/api/koperasi/media/[...key]`. |
| **Akun Pengguna** | **Tetap terpusat di DB-1 (Utama)** (`auth.users` + `profiles`). |
| **Login & Dashboard** | **Terpisah** di `/koperasi`, `/koperasi/login`, `/koperasi/register`, `/koperasi/dashboard`. Tautan lupa password mengarah langsung ke `/reset-kata-sandi` SIMMS. |
| **Navigasi & Pintasan** | Tautan **Koperasi** (`/koperasi`) ditampilkan di **Navbar Website Publik SIMMS** (`PUBLIC_NAV_LINKS`), dan tombol pintas **"Masuk ke Koperasi"** tersedia di **Sidebar Portal Utama** bagi akun yang memiliki akses. |
| **Kontrol Akses (Terpusat)** | Dikelola di **Portal Utama SIMMS** khusus oleh `SUPERADMIN` dan `OPERATOR` (**Opsi B**: kebijakan global per kelompok role SIMMS + override/blokir per akun + penugasan Staff Koperasi `Super_Admin`/`Admin`/`Bendahara`/`Operator` + custom permission). Menu `Manajemen Role` di Dashboard Koperasi bersifat *read-only* dengan tautan ke Portal Utama. |
| **Pendaftaran Publik (`Masyarakat`)** | Dibuka di `/koperasi/register` (OTP email via Gmail SMTP SIMMS + Smart CAPTCHA/Turnstile) → membuat akun `UMUM` di DB-1 berstatus `PENDING` (`is_active = false`) → **perlu persetujuan Admin Koperasi**; saat diaktifkan, DB-1 & DB-5 otomatis aktif bersamaan. |
| **Hapus/Nonaktif Anggota Koperasi** | Hanya mencabut keanggotaan/akses di **DB-5 Koperasi**; **tidak** menghapus/menonaktifkan akun utama DB-1. |
| **Sinkronisasi Profil** | Untuk semua peran **selain `UMUM`**, biodata & foto profil tersinkron otomatis dari DB-1 (*read-only* di Koperasi, foto langsung dari R2 Utama). Peran **`UMUM`** bebas ubah profil & upload foto ke R2 Koperasi (dengan *edit cooldown* 30/45/366 hari) dan menyinkronkan nama/HP balik ke DB-1. |
| **Sinkronisasi Simpanan ↔ Tabungan** | **Dua arah khusus Simpanan Sukarela ↔ `savings_accounts` DB-1** (Pokok & Wajib khusus Koperasi). Aturan biaya tarik menyatu mengikuti `savings_withdrawal_fee_tiers` DB-1. *Auto-create* rekening DB-1 untuk non-`UMUM` (termasuk `ORANG_TUA` sebagai rekening pribadi `owner_type = 'UMUM'`); untuk `UMUM` tidak *auto-create*, tetapi otomatis ditautkan jika sudah memiliki rekening DB-1. Setoran dari SIMMS otomatis memberi Poin Loyalitas Koperasi; fee penarikan dari Koperasi masuk `finance_posting_queue` (`TABUNGAN_FEE`) DB-1. |
| **Metode Pembayaran (Belanja & Angsuran)** | 4 metode (konfigurabel di Pengaturan → Tab Pembayaran): **Tunai ke Kasir** (fee Rp 0, verifikasi admin), **QRIS** (khusus tagihan bersih `≤ Rp 500.000`, fee `1%`, upload bukti ke R2 Koperasi, verifikasi admin), **Transfer Bank** (tanpa batas, fee `Rp 2.500`, upload bukti ke R2 Koperasi, verifikasi admin), dan **Potong Saldo Simpanan Sukarela** (langsung `Selesai`/`Lunas` + poin masuk, berlaku fee tarik DB-1, kelipatan Rp 1.000 dengan kembalian otomatis ke saldo, tanpa biaya layanan tambahan). |
| **Refund Pembatalan Potong Saldo** | **Opsi B**: Jika transaksi Potong Saldo Simpanan Sukarela dibatalkan oleh Admin, hanya **nilai tagihan** yang dikembalikan ke saldo pengguna (biaya tarik tetap hangus). |
| **Brand, Email, & Cron** | Identitas/brand diatur di **Pengaturan Koperasi** (*fallback* otomatis dari `institution_settings` DB-1). Email memakai **Gmail SMTP** SIMMS. 9 tugas terjadwal disatukan dalam **1 endpoint cron** `/api/koperasi/cron` di `vercel.json` + pemicu manual di Pengaturan → Sistem. |

---

## 2. Arsitektur Sistem & Isolasi Infrastruktur

### 2.1. Diagram Arsitektur Lintas-Database & Storage

```mermaid
flowchart LR
    subgraph Client["Browser Pengguna"]
        PUB["/koperasi & /koperasi/login\n& /koperasi/register"]
        KOPDASH["/koperasi/dashboard\n(Anggota & Staff Koperasi)"]
        PORTAL["/portal\n(SIMMS Utama + Kontrol Akses Koperasi)"]
    end

    subgraph NextServer["Next.js 16 App Router (Server & API)"]
        AUTH["Auth & Session Koperasi\n(Verifikasi DB-1 + Cookie HMAC DB-5)"]
        SYNC["Sync Engine\n(Profil + Simpanan Sukarela ↔ Tabungan)"]
        KOPAPI["/api/koperasi/*\n& /api/koperasi/cron"]
        TABAPI["/api/keuangan/tabungan/*\n(Hook Sync ke DB-5)"]
        MEDIA["/api/koperasi/media/*\n(Proxy Aman R2 Koperasi)"]
    end

    subgraph InfraUtama["Infrastruktur Utama SIMMS"]
        DB1[("Supabase DB-1\nAuth, profiles, students,\nteachers_staff, savings_accounts,\nsavings_transactions,\nfinance_posting_queue")]
        R2MAIN[("Cloudflare R2 Utama\nAvatar Non-UMUM, dll.")]
        SMTP["Gmail SMTP\n(Nodemailer)"]
    end

    subgraph InfraKoperasi["Infrastruktur Terisolasi Koperasi"]
        DB5[("Supabase DB-5\n22 Tabel Koperasi +\nRPC Transaksi Atomik")]
        R2KOP[("Cloudflare R2 Koperasi\nProduk, Logo, QRIS, Bukti Bayar,\nAvatar UMUM, PDF Perjanjian, Backup")]
        WA["WhatsApp Gateway\n(Fonnte / Wablas)"]
    end

    PUB --> AUTH
    KOPDASH --> KOPAPI
    PORTAL --> KOPAPI
    PORTAL --> TABAPI

    AUTH --> DB1
    AUTH --> DB5
    KOPAPI --> DB5
    KOPAPI --> SYNC
    TABAPI --> SYNC
    SYNC --> DB1
    SYNC --> DB5
    KOPAPI --> SMTP
    KOPAPI --> WA
    MEDIA --> R2KOP
    KOPAPI --> R2KOP
    KOPDASH -. "Avatar Non-UMUM" .-> R2MAIN
```

### 2.2. Environment Variables Baru (`.env.example` & `.env.local`)

```env
# Supabase Koperasi Madrasah (DB Kelima — Server-Only, JANGAN pakai NEXT_PUBLIC_)
# Jalankan `npm run koperasi:secrets` untuk menghasilkan secret di bawah ini
KOPERASI_SUPABASE_URL=https://your-koperasi-project-id.supabase.co
KOPERASI_SUPABASE_SERVICE_ROLE_KEY=your-koperasi-supabase-service-role-key
KOPERASI_SESSION_SECRET=your-64-char-random-hex-koperasi-session-secret
KOPERASI_CRON_SECRET=your-koperasi-cron-secret

# Cloudflare R2 Koperasi (Bucket Terpisah — Server-Only)
KOPERASI_R2_ACCOUNT_ID=your-koperasi-cloudflare-account-id
KOPERASI_R2_ACCESS_KEY_ID=your-koperasi-r2-access-key-id
KOPERASI_R2_SECRET_ACCESS_KEY=your-koperasi-r2-secret-access-key
KOPERASI_R2_BUCKET_NAME=simms-koperasi-storage
KOPERASI_R2_PUBLIC_URL=https://koperasi-cdn.example.com
```

### 2.3. Struktur Folder R2 Koperasi (`src/lib/storage/koperasi-r2.ts`)

| Folder R2 | Akses | Isi |
|---|---|---|
| `koperasi-logos/` | Publik (via proxy) | Logo Koperasi |
| `koperasi-products/` | Publik (via proxy) | Foto produk katalog |
| `koperasi-qris/` | Terautentikasi / Checkout | Gambar QRIS Koperasi |
| `koperasi-avatars/` | Terautentikasi | Foto profil khusus anggota `UMUM` |
| `koperasi-payment-proofs/` | **Privat** (pemilik & Staff Keuangan) | Bukti Transfer Bank / QRIS |
| `koperasi-agreements/` | **Privat** (pemilik & Staff Keuangan) | PDF Surat Perjanjian Cicilan |
| `koperasi-backups/` | **Privat** (`Super_Admin` & `Admin`) | Arsip backup JSON/SQL berkala |

---

## 3. Desain Skema Database DB-5 (`supabase/koperasi/001_init_koperasi.sql`)

Seluruh tabel menggunakan UUID/kode terstruktur, `timestamptz` (UTC dengan kalkulasi tampilan & jadwal berbasis WIB `Asia/Jakarta`), serta indeks pada kolom pencarian/filter.

### 3.1. Tabel Inti, Akses & Profil (4 Tabel)
1. **`koperasi_settings`**: `key` (PK), `value` (text/jsonb), `updated_by`, `updated_at`. Menyimpan identitas koperasi (dengan fallback DB-1), pengaturan pembayaran (toggle metode, rekening bank JSON, `qris_image_key`, `qris_max_amount` default `500000`, `fee_cash` `0`, `fee_qris_percent` `1`, `fee_transfer_flat` `2500`), rasio poin (`10000`), `stok_kritis_threshold`, konfigurasi WA (`provider`, `api_token_encrypted`, `admin_phone`), `api_key_publik`, `laporan_eksekutif_email`, serta kebijakan akses global Opsi B (`global_role_policies` JSON).
2. **`koperasi_members`**: `id` (UUID PK), `member_code` (unik mis. `KOP-2026-0001`), `user_id` (UUID unik → `profiles.id` DB-1), `simms_primary_role`, `member_category` (`Siswa` | `Guru` | `Ortu_Wali` | `Masyarakat`), `staff_role` (`Super_Admin` | `Admin` | `Bendahara` | `Operator` | `null`), `custom_permissions` (jsonb array override), `access_override` (`DEFAULT` | `ALLOW` | `DENY`), `status` (`Aktif` | `Pending` | `Nonaktif`), `linked_savings_account_id` (UUID nullable → `savings_accounts.id` DB-1), mirror biodata (`full_name`, `email`, `phone`, `class_or_position`, `birth_date`, `avatar_url`, `avatar_source` `'DB1' | 'KOPERASI_R2'`), `edit_locks` (jsonb cooldown nama/foto/tgl_lahir khusus `UMUM`), `poin_balance` (numeric), `simpanan_pokok` (bigint), `simpanan_wajib` (bigint), `simpanan_sukarela` (bigint), `joined_at`, `deleted_at`, `created_at`, `updated_at`.
3. **`koperasi_registration_otps`**: `id`, `email`, `otp_hash`, `attempts`, `expires_at`, `verified_at`, `ip_address`, `created_at` (untuk pendaftaran publik `Masyarakat` dengan rate limit 3×/15 menit, maks 5 percobaan).
4. **`koperasi_login_attempts`**: `email` (PK), `failed_count`, `locked_until`, `updated_at` (brute-force protection: 5× gagal → kunci 15 menit + email peringatan).

### 3.2. Katalog, Produk & Stok (3 Tabel)
5. **`koperasi_categories`**: `id`, `name`, `slug`, `sort_order`, `is_active`, `created_at`.
6. **`koperasi_products`**: `id`, `sku`, `name`, `category_id` (FK), `description`, `price` (bigint), `stock` (int), `image_key`, `is_installment_allowed` (bool), `installment_tenors` (jsonb: `[{ months, monthly_amount }]`), `is_active` (bool), `created_at`, `updated_at`.
7. **`koperasi_stock_logs`**: `id`, `product_id` (FK), `change_type` (`CHECKOUT` | `RESTOCK` | `KOREKSI` | `CICILAN`), `delta` (int), `stock_before`, `stock_after`, `ref_id`, `notes`, `actor_user_id`, `created_at`.

### 3.3. Belanja, Transaksi, Wishlist & Cicilan (5 Tabel)
8. **`koperasi_wishlists`**: `member_id` (FK), `product_id` (FK), `created_at` (PK komposit).
9. **`koperasi_transactions`**: `id`, `trx_code` (unik), `member_id` (FK), `subtotal` (bigint), `voucher_id` (FK nullable), `voucher_code`, `discount_amount` (bigint), `net_bill_amount` (bigint — dasar poin & batas QRIS), `payment_method` (`TUNAI` | `QRIS` | `TRANSFER_BANK` | `SALDO_SUKARELA`), `service_fee` (bigint), `withdrawal_gross_amount` (bigint nullable), `withdrawal_fee_amount` (bigint nullable), `withdrawal_change_amount` (bigint nullable), `grand_total` (bigint), `payment_proof_key` (nullable), `status` (`Menunggu Konfirmasi` | `Selesai` | `Pending` | `Dibatalkan`), `cashier_notes`, `reject_reason`, `verified_by`, `verified_at`, `created_at`, `updated_at`.
10. **`koperasi_transaction_items`**: `id`, `transaction_id` (FK), `product_id` (FK), `product_name_snapshot`, `unit_price`, `qty`, `line_total`.
11. **`koperasi_installments`**: `id`, `installment_code`, `member_id` (FK), `product_id` (FK), `product_name_snapshot`, `cash_price`, `tenor_months`, `monthly_amount`, `total_amount`, `status` (`Pending` | `Berjalan` | `Lunas` | `Ditolak` | `Dibatalkan`), `applicant_notes`, `admin_notes`, `cancel_reason`, `agreement_pdf_key`, `approved_by`, `approved_at`, `created_at`, `updated_at`.
12. **`koperasi_installment_schedules`**: `id`, `installment_id` (FK), `installment_number` (1..N), `due_date` (date), `base_amount` (bigint), `voucher_id` (FK nullable), `discount_amount` (bigint), `net_bill_amount` (bigint), `payment_method`, `service_fee` (bigint), `withdrawal_gross_amount`, `withdrawal_fee_amount`, `withdrawal_change_amount`, `grand_total` (bigint), `payment_proof_key`, `status` (`Belum Lunas` | `Menunggu Verifikasi` | `Lunas` | `Terlambat`), `paid_at`, `verified_by`, `verified_at`, `reject_reason`, `is_early_payment` (bool), `on_time_point_awarded` (bool), `updated_at`.

### 3.4. Simpanan, Poin & Voucher (6 Tabel)
13. **`koperasi_savings_ledger`**: `id`, `member_id` (FK), `savings_type` (`Pokok` | `Wajib` | `Sukarela` | `Tarik_Sukarela` | `Kembalian_Sukarela` | `Refund_Sukarela`), `direction` (`IN` | `OUT`), `amount` (bigint), `fee_percentage` (numeric), `fee_amount` (bigint), `net_amount` (bigint), `balance_after` (bigint), `source` (`KOPERASI_ADMIN` | `KOPERASI_CHECKOUT` | `KOPERASI_ANGSURAN` | `KOPERASI_POIN` | `SIMMS_SYNC`), `external_ref` (text unik — idempotency key `KOP-...` / `SIMMS-...`), `notes`, `actor_user_id`, `created_at`.
14. **`koperasi_point_ledger`**: `id`, `member_id` (FK), `direction` (`IN` | `OUT`), `points` (numeric(12,2)), `multiplier` (numeric(4,2)), `balance_after` (numeric(12,2)), `source_type` (`BELANJA` | `ANGSURAN_TEPAT_WAKTU` | `SIMPANAN` | `HADIAH_BULANAN` | `ULTAH` | `TUKAR_POIN` | `RESET_TAHUNAN` | `ADMIN`), `ref_id`, `notes`, `created_at`.
15. **`koperasi_point_catalog`**: `id`, `name`, `reward_type` (`DISKON_PEMBELIAN` | `DISKON_ANGSURAN` | `SALDO_SUKARELA`), `points_required` (int), `reward_value` (bigint — kelipatan 1.000 jika `SALDO_SUKARELA`), `validity_days` (int), `min_purchase` (bigint), `applicable_categories` (jsonb), `terms_text`, `is_active` (bool), `redeemed_count` (int), `updated_at`, `created_at`.
16. **`koperasi_voucher_programs`**: `id`, `name`, `mechanism` (`DISTRIBUSI_LANGSUNG` | `KLAIM_MANDIRI` | `EVENT_OTOMATIS`), `event_trigger` (`ANGGOTA_BARU_AKTIF` | `ULANG_TAHUN_ANGGOTA` | `null`), `voucher_type` (`DISKON` | `DISKON_ANGSURAN`), `voucher_value` (bigint), `validity_days` (int), `min_purchase` (bigint), `applicable_categories` (jsonb), `target_roles` (jsonb), `quota_total` (int), `issued_count` (int), `start_date`, `end_date`, `terms_text`, `status` (`Draft` | `Aktif` | `Selesai` | `Nonaktif`), `created_by`, `created_at`, `updated_at`.
17. **`koperasi_vouchers`**: `id`, `code` (unik), `scope` (`PERSONAL` | `BERSAMA`), `member_id` (FK nullable untuk `BERSAMA`), `voucher_type` (`DISKON` | `DISKON_ANGSURAN`), `value` (bigint), `min_purchase` (bigint), `applicable_categories` (jsonb), `max_total_uses` (int), `max_uses_per_member` (int), `used_count` (int), `source` (`PENUKARAN_POIN` | `ADMIN_MANUAL` | `PROGRAM`), `program_id` (FK nullable), `status` (`Aktif` | `Terpakai` | `Kedaluwarsa` | `Dibatalkan`), `cancel_reason`, `terms_text`, `expires_at`, `created_by`, `created_at`, `updated_at`.
18. **`koperasi_voucher_usages`**: `id`, `voucher_id` (FK), `member_id` (FK), `ref_type` (`TRANSACTION` | `INSTALLMENT`), `ref_id`, `discount_applied` (bigint), `used_at`, `rolled_back_at` (nullable).

### 3.5. Komunikasi, Audit, Sinkronisasi & Cron (4 Tabel)
19. **`koperasi_announcements`**: `id`, `title`, `content`, `priority` (`MENDESAK` | `PENTING` | `BIASA`), `audience` (`SEMUA` | `ANGGOTA_SAJA`), `expires_at`, `is_active`, `created_by`, `created_at`, `updated_at`.
20. **`koperasi_notifications`**: `id`, `member_id` (FK), `title`, `message`, `type`, `link_section`, `is_read` (bool), `created_at`.
21. **`koperasi_audit_and_wa_logs`**:
    - `koperasi_activity_logs`: `id`, `actor_user_id`, `action`, `target_type`, `target_id`, `payload` (jsonb), `created_at`.
    - `koperasi_wa_logs`: `id`, `phone`, `message_preview`, `provider`, `status`, `response_body`, `created_at`.
22. **`koperasi_sync_outbox` & `koperasi_cron_runs`**:
    - `koperasi_sync_outbox`: `id`, `direction` (`KOP_TO_SIMMS` | `SIMMS_TO_KOP`), `payload` (jsonb), `status` (`PENDING` | `DONE` | `FAILED`), `retry_count`, `last_error`, `created_at`, `processed_at` (pengaman lintas-DB + halaman rekonsiliasi admin).
    - `koperasi_cron_runs`: `job_name`, `run_period_key` (mis. `2026-01-01` / `2026-W50`), `status`, `summary` (jsonb), `ran_at` (PK komposit untuk *idempotency* semua 9 cron job).

### 3.6. Fungsi RPC Atomik (PostgreSQL DB-5)
- `koperasi_checkout_atomic(...)`: Validasi stok & voucher, kurangi stok, catat `Log_Stok`, buat transaksi + item, tandai voucher terpakai, dan (jika `SALDO_SUKARELA`) langsung potong saldo + kembalian + poin dalam 1 transaksi atomik.
- `koperasi_reject_installment_cascade(...)`: Tolak angsuran + rollback voucher + otomatis batalkan angsuran bulan berikutnya yang berstatus `Menunggu Verifikasi` beserta rollback vouchernya.
- `koperasi_redeem_points_atomic(...)`: Validasi saldo poin & katalog, potong poin, dan terbitkan voucher atau kredit `SALDO_SUKARELA` secara atomik.

---

## 4. Autentikasi, Kontrol Akses & Matriks RBAC

### 4.1. Alur Autentikasi & Sesi Terpisah
1. **Login Langsung (`/koperasi/login`)**:
   - User memasukkan Email & Password akun DB-1 (+ Smart CAPTCHA jika perlu).
   - Server memverifikasi ke Supabase Auth DB-1 (pakai klien non-persisten agar tidak menimpa sesi Portal SIMMS), cek `profiles.is_active` & `account_status === 'AKTIF'`, lalu evaluasi izin akses Koperasi di DB-5.
   - Jika lolos, server menerbitkan cookie HTTP-only `koperasi_session` (HMAC-SHA256 via `KOPERASI_SESSION_SECRET`, sliding TTL 4 jam + auto-logout idle klien 1 jam).
   - Tautan **Lupa Password?** mengarah langsung ke `/reset-kata-sandi` (halaman existing SIMMS).
2. **Pintasan dari Portal Utama SIMMS**:
   - Di Sidebar Portal Utama, tampil tombol **"Masuk ke Koperasi"** jika user memenuhi kebijakan akses Koperasi.
   - Klik pintasan memanggil `/api/koperasi/auth/portal-sso` (memverifikasi sesi Portal SIMMS aktif + hak akses Koperasi → langsung menerbitkan cookie `koperasi_session` → redirect ke `/koperasi/dashboard`).
3. **Registrasi Publik (`Masyarakat`) di `/koperasi/register`**:
   - Step 1: Verifikasi Email via OTP 6 digit (Gmail SMTP SIMMS, 5 menit, rate limit 3×/15 mnt) + Smart CAPTCHA.
   - Step 2: Form Nama, Password (kebijakan 6 syarat keamanan), No. HP.
   - Submit → Membuat akun di DB-1 (`primary_role = 'UMUM'`, `is_active = false`, `account_status = 'PENDING'`) + record di `koperasi_members` (`member_category = 'Masyarakat'`, `status = 'Pending'`) → redirect ke halaman sukses menunggu persetujuan Admin Koperasi.
   - Saat Admin Koperasi klik **Aktivasi** → DB-1 diubah ke `is_active = true`, `account_status = 'AKTIF'`, DB-5 diubah ke `status = 'Aktif'`, kirim email selamat datang, notifikasi internal, dan picu program voucher event `ANGGOTA_BARU_AKTIF`.

### 4.2. Kontrol Akses Terpusat di Portal Utama (`/portal/koperasi-akses`)
- **Akses**: Khusus `SUPERADMIN` dan `OPERATOR` SIMMS.
- **Tab 1 — Kebijakan Akses Global (Opsi B)**:
  - Toggle izin login otomatis sebagai **Anggota Koperasi** per kelompok role SIMMS: `SISWA`, `GURU / GTK / TU`, `ORANG_TUA`, `ALUMNI`, `UMUM`.
- **Tab 2 — Manajemen Staff & Override Per Akun**:
  - Cari akun dari DB-1 (nama, email, role SIMMS).
  - Tetapkan:
    - **Override Akses**: `Ikuti Kebijakan Global` | `Izinkan (Whitelist)` | `Blokir (Blacklist)`
    - **Peran Staff Koperasi**: `Bukan Staff (Anggota Biasa)` | `Operator` | `Bendahara` | `Admin` | `Super_Admin`
    - **Izin Granular Tambahan (Custom Permissions)**: Checkbox opsional per permission untuk fleksibilitas di luar 4 role bawaan.
- **Tab 3 — Log Perubahan Akses & Role Koperasi**.

### 4.3. Matriks Permission Koperasi (UI & Backend 100% Sinkron)

| Permission Key | `Super_Admin` | `Admin` | `Bendahara` | `Operator` |
|---|:---:|:---:|:---:|:---:|
| `proses_transaksi`, `lihat_stok` | ✅ | ✅ | ✅ | ✅ |
| `approve_cicilan`, `kelola_simpanan`, `lihat_laporan`, `lihat_analitik`, `kirim_wa`, `export_data` | ✅ | ✅ | ✅ | ❌ |
| `kelola_anggota`, `kelola_produk`, `kelola_poin`, `kelola_voucher`, `kelola_pengumuman`, `backup_data`, `kelola_pengaturan` | ✅ | ✅ | ❌ | ❌ |
| `hapus_anggota`, `lihat_role` *(kelola role di Portal Utama)* | ✅ | ❌ | ❌ | ❌ |

---

## 5. Spesifikasi Sinkronisasi Lintas-Database & Pembayaran

### 5.1. Sinkronisasi Profil (Non-`UMUM` vs `UMUM`)
- **Non-`UMUM`** (`SISWA`, `GURU`, `TU`, `ORANG_TUA`, `ALUMNI`, dll.):
  - Sumber kebenaran: DB-1 (`profiles` + `students`/`classrooms` untuk kelas + `teachers_staff` untuk jabatan).
  - *Auto-refresh mirror* di `koperasi_members` terjadi saat: (1) login Koperasi, (2) membuka halaman Profil / Kartu Anggota, dan (3) hook ringan saat profil DB-1 diperbarui.
  - Foto profil merender langsung URL/proxy avatar DB-1 (R2 Utama).
  - Di halaman Profil Koperasi, field tersinkron bersifat *read-only* dengan tombol pintas ke Profil Portal SIMMS.
- **`UMUM` (`Masyarakat`)**:
  - Bebas edit Nama, No. HP, Tanggal Lahir, dan upload Foto Profil ke **R2 Koperasi** (`koperasi-avatars/`) dengan *edit cooldown* (Nama 30 hari, Foto 45 hari, Tgl Lahir 366 hari).
  - Perubahan Nama & No. HP ikut disinkronkan balik ke `profiles` DB-1.

### 5.2. Sinkronisasi Dua Arah Simpanan Sukarela ↔ Tabungan DB-1
1. **Resolusi Rekening DB-1 (`resolveLinkedSavingsAccount`)**:
   - `SISWA`: cari `savings_accounts` dengan `student_id`. Jika belum ada → *auto-create* rekening `SISWA` di DB-1.
   - `GURU` / `TU`: cari dengan `teacher_id`. Jika belum ada → *auto-create* rekening `GURU`/`TU` di DB-1.
   - `ORANG_TUA`: cari rekening pribadi `owner_type = 'UMUM'` yang tertaut di `linked_savings_account_id` (atau cocok `owner_phone`). Jika belum ada → *auto-create* rekening `owner_type = 'UMUM'` pribadi di DB-1 (terpisah dari rekening anaknya).
   - `UMUM` (`Masyarakat`): **tidak *auto-create***; namun jika sudah ada rekening `owner_type = 'UMUM'` di DB-1 yang cocok `owner_phone` atau ditautkan manual oleh admin, otomatis ditautkan & disinkronkan.
2. **Arah Koperasi → DB-1**:
   - Setor/Tarik Simpanan Sukarela, Tukar Poin → `SALDO_SUKARELA`, atau Bayar/Refund via Potong Saldo Sukarela menulis ke `savings_transactions` DB-1 dengan referensi unik `KOP-<ledger_id>` dan memperbarui `savings_accounts.balance`.
   - Jika `fee_amount > 0`, memanggil `enqueueFinancePosting` DB-1 dengan `sourceModule: 'TABUNGAN_FEE'`.
   - Jika penulisan ke DB-1 gagal sementara, tercatat di `koperasi_sync_outbox` (`FAILED`) untuk *retry* & rekonsiliasi admin.
3. **Arah DB-1 → Koperasi**:
   - Hook non-blocking di [tabungan/route.ts](file:///e:/SIMMS/src/app/api/keuangan/tabungan/route.ts) dan [enrichment/route.ts](file:///e:/SIMMS/src/app/api/keuangan/tabungan/enrichment/route.ts) (setor/tarik tunggal, setoran massal wali kelas, *auto-save* honorarium, pencairan penarikan, edit/hapus transaksi) mereplikasi mutasi ke `koperasi_savings_ledger` dengan `external_ref = 'SIMMS-<trx_id>'`.
   - Setoran masuk dari SIMMS otomatis menghitung dan menambahkan **Poin Loyalitas Koperasi** sesuai level & rasio poin.

### 5.3. Formula Pembayaran & Potong Saldo Simpanan Sukarela
Berlaku identik untuk **Checkout Belanja** dan **Pembayaran Angsuran Cicilan**:
1. Hitung tagihan bersih: `net_bill = max(0, subtotal - discount_voucher)`.
   - `net_bill` menjadi dasar: (a) pengecekan batas maksimal QRIS (`≤ qris_max_amount`, default `Rp 500.000`), dan (b) perhitungan **Poin Loyalitas**.
2. Hitung **Biaya Layanan** (konfigurabel di Pengaturan → Tab Pembayaran):
   - `TUNAI`: `service_fee = fee_cash` (default `Rp 0`). Status: `Menunggu Konfirmasi` / `Menunggu Verifikasi`.
   - `QRIS`: Hanya aktif jika `net_bill <= qris_max_amount`. `service_fee = Math.round(net_bill * (fee_qris_percent / 100))` (default `1%`). Wajib upload bukti ke R2 Koperasi. Status: `Menunggu Konfirmasi` / `Menunggu Verifikasi`.
   - `TRANSFER_BANK`: `service_fee = fee_transfer_flat` (default `Rp 2.500`). Wajib upload bukti ke R2 Koperasi. Status: `Menunggu Konfirmasi` / `Menunggu Verifikasi`.
   - `SALDO_SUKARELA`: `service_fee = 0`. Status: **Langsung `Selesai` / `Lunas`** + poin langsung diberikan.
3. **Formula Potong Saldo Simpanan Sukarela**:
   - Ambil tier biaya tarik aktif dari `savings_withdrawal_fee_tiers` DB-1 (`calculateWithdrawalFee`).
   - Cari kelipatan Rp 1.000 terkecil `W >= 1000` sehingga `net_amount(W) = W - fee(W) >= net_bill`.
   - Validasi `saldo_sukarela >= W`.
   - Eksekusi:
     1. Catat `TARIK` sebesar `W` (`fee_amount = fee(W)`, `net_amount = W - fee(W)`). Jika `fee(W) > 0` dan tertaut DB-1 → `enqueueFinancePosting('TABUNGAN_FEE')`.
     2. Jika `change = net_amount(W) - net_bill > 0`, otomatis catat `SETOR` kembalian sebesar `change` ke saldo pengguna.
   - **Pembatalan oleh Admin (Opsi B)**: Jika transaksi Potong Saldo dibatalkan, hanya **`net_bill`** yang di-refund kembali ke Simpanan Sukarela (biaya tarik `fee(W)` tetap tidak dikembalikan), stok dikembalikan, voucher di-rollback, dan poin ditarik kembali.

---

## 6. Peta Struktur Kode di Workspace SIMMS

```text
supabase/koperasi/
  001_init_koperasi.sql               # 22 tabel + indeks + fungsi RPC atomik DB-5

scripts/
  generate-koperasi-secrets.mjs       # `npm run koperasi:secrets`

src/lib/supabase/
  koperasi-admin.ts                   # Client Supabase DB-5 server-only

src/lib/storage/
  koperasi-r2.ts                      # Client & presigned/buffer helper R2 Koperasi

src/lib/koperasi/
  types.ts                            # Tipe domain lengkap Koperasi
  rbac.ts                             # Role, permission matrix, resolver akses DB-1 + DB-5
  session.ts                          # Cookie HMAC koperasi_session (TTL 4 jam)
  config.ts                           # Pengaturan Koperasi + fallback institution_settings DB-1
  profile-sync.ts                     # Sinkronisasi profil & avatar DB-1 ↔ DB-5
  savings-sync.ts                     # Sinkronisasi dua arah Simpanan Sukarela ↔ Tabungan DB-1
  payment-calc.ts                     # Kalkulasi biaya layanan, batas QRIS, & rumus potong saldo
  points.ts                           # 6 level loyalitas, multiplier, & perhitungan poin
  vouchers.ts                         # Validasi, penerbitan, rollback voucher & program promo
  agreement-pdf.ts                    # Generator PDF Surat Perjanjian Cicilan (jspdf/pdf-lib)
  member-card.ts                      # Generator data QR & Kartu Anggota Digital
  analytics.ts                        # Heatmap 7x24, forecasting stok, cohort retensi
  wa-gateway.ts                       # Adapter Fonnte & Wablas + log pengiriman
  cron-jobs.ts                        # 9 tugas terjadwal terpadu + idempotency
  __tests__/                          # Unit tests (rbac, payment-calc, savings-sync, vouchers, points)

src/app/portal/koperasi-akses/        # Halaman Kontrol Akses Koperasi di Portal Utama (SUPERADMIN/OPERATOR)
src/app/api/portal/koperasi-akses/    # API kelola kebijakan global, staff, & override akses

src/app/koperasi/
  page.tsx                            # Landing & Katalog Publik + Pengumuman + Detail Produk
  login/page.tsx                      # Login Koperasi (+ link /reset-kata-sandi)
  register/page.tsx                   # Registrasi Publik Masyarakat (OTP + CAPTCHA + halaman sukses)
  dashboard/page.tsx                  # Shell Dashboard Koperasi (27 section + modal)

src/app/api/koperasi/
  auth/                               # login, logout, portal-sso, register-otp, register, me
  media/[...key]/route.ts             # Proxy aman R2 Koperasi
  public/route.ts                     # Landing data + REST API Publik (?key=...&resource=...)
  products/                           # Katalog, CRUD produk, upload foto, log stok, stok kritis
  members/                            # Manajemen anggota, aktivasi (sync DB-1), profil, kartu QR
  cart-checkout/                      # Checkout atomik + upload bukti bayar
  transactions/                       # Riwayat, detail, verifikasi, tolak/batal + refund
  installments/                       # Ajukan, approval, jadwal, bayar/lebih awal, verifikasi, PDF perjanjian
  savings/                            # Setor, tarik, riwayat, rekonsiliasi DB-1
  points/                             # Saldo, leaderboard, katalog tukar poin, redeem
  vouchers/                           # Personal/Bersama/Bulk, program promo, klaim mandiri
  announcements/                      # Pengumuman publik & anggota
  notifications/                      # Lonceng notifikasi + tandai baca
  reports/                            # Laporan Chart.js + export PDF/XLSX + Analitik BI
  settings/                           # Pengaturan umum, pembayaran, loyalitas, WA, backup R2
  cron/route.ts                       # Endpoint cron terpadu (KOPERASI_CRON_SECRET)
```

---

## 7. Rencana Eksekusi Bertahap (4 Fase Terukur)

### Fase 1 — Fondasi Infrastruktur, Kontrol Akses, Katalog & Manajemen Inti
**Target**: Pondasi DB-5 & R2 Koperasi berjalan penuh, kontrol akses dari Portal Utama aktif, autentikasi & registrasi publik bekerja, landing/katalog publik tampil, serta manajemen anggota, produk/stok, profil, dan pengaturan siap pakai.

- [ ] **1.1 Infrastruktur & Skema**
  - Buat `supabase/koperasi/001_init_koperasi.sql` (seluruh 22 tabel + indeks + RPC dasar).
  - Buat `scripts/generate-koperasi-secrets.mjs`, update `package.json` (`koperasi:secrets`) & `.env.example`.
  - Buat `src/lib/supabase/koperasi-admin.ts`, `src/lib/storage/koperasi-r2.ts`, dan `/api/koperasi/media/[...key]/route.ts`.
- [ ] **1.2 Auth, Sesi, Profil Sync & Kontrol Akses Portal Utama**
  - Buat `src/lib/koperasi/rbac.ts`, `session.ts`, `config.ts`, `profile-sync.ts`.
  - Buat halaman `/portal/koperasi-akses` + API `/api/portal/koperasi-akses` (khusus `SUPERADMIN` & `OPERATOR` — kebijakan global Opsi B, penugasan Staff, override per akun, custom permissions, log perubahan).
  - Tambahkan tautan **Koperasi** di `src/lib/navigation/public-nav.ts` dan tombol pintas **"Masuk ke Koperasi"** di `src/config/portal-navigation.tsx` (beserta menu Kontrol Akses Koperasi untuk `SUPERADMIN`/`OPERATOR`).
  - Bangun `/koperasi/login` (dengan link `/reset-kata-sandi` & brute-force lock), `/koperasi/register` (OTP Gmail SMTP + Smart CAPTCHA + halaman sukses `Pending`), dan `/api/koperasi/auth/portal-sso`.
- [ ] **1.3 Landing Publik & Shell Dashboard**
  - Bangun `/koperasi` (Navbar, Hero + 3 KPI, Pengumuman Publik, Katalog + Search Debounce + Filter Kategori/Cicilan, Modal Detail Produk + Multi-Tenor + Rekomendasi, Tentang/Cara Gabung/Manfaat/Kontak/Footer).
  - Bangun Shell `/koperasi/dashboard` (Sidebar dinamis per role, Header + badge keranjang + dropdown notifikasi + Dark Mode, Bottom Nav Mobile, Toast, Auto-logout 1 jam).
- [ ] **1.4 Section & Modal Inti Dashboard (Fase 1)**
  - `Dashboard Overview Admin` & `Dashboard Overview Anggota`.
  - `Profil Saya` (Sinkron DB-1 *read-only* non-`UMUM`; editable + upload R2 Koperasi + cooldown khusus `UMUM`; Ganti Password) + **Modal Kartu Anggota Digital** (QR + unduh PNG).
  - `Manajemen Anggota` (Cari/Filter, Aktivasi cepat yang mengaktifkan DB-1 + DB-5, Edit, Soft-delete DB-5 saja) + Modal Anggota & Konfirmasi.
  - `Manajemen Produk & Stok` (Panel Stok Kritis, CRUD + Upload Foto R2 Koperasi + Multi-Tenor + Tab Riwayat `Log_Stok`).
  - `Manajemen Role` (*read-only* matriks izin + daftar staff + log + tombol ke Portal Utama).
  - `Pengaturan Sistem` (Tab Umum + Logo R2, Tab Pembayaran [toggle metode, rekening bank, QRIS + batas 500k + biaya layanan], Tab Loyalitas [rasio poin + tampilan read-only tier biaya tarik DB-1], Tab Sistem & Backup R2).
- **Verifikasi Fase 1**: Unit test `rbac.ts` & `config.ts`, `npm run lint`, `npm run build`, uji login langsung + SSO portal + registrasi `Masyarakat` + aktivasi DB-1/DB-5 + CRUD produk ke R2 Koperasi.

---

### Fase 2 — Belanja, Pembayaran (4 Metode), Verifikasi, Cicilan & Wishlist
**Target**: Seluruh alur transaksi tunai/QRIS/transfer/potong saldo, cicilan, verifikasi admin, dan surat perjanjian PDF berjalan atomik.

- [ ] **2.1 Engine Pembayaran & Keranjang**
  - Buat `src/lib/koperasi/payment-calc.ts` (aturan batas QRIS `≤ 500.000`, biaya layanan per metode, rumus kelipatan Rp 1.000 Potong Saldo + kembalian + refund Opsi B) + unit test lengkap.
  - Bangun `Keranjang Belanja` (selective checkout, sinkron stok, maks 20 item) & `Wishlist` (sinkron dengan badge populer di katalog).
- [ ] **2.2 Checkout & Riwayat Transaksi**
  - Bangun `Checkout` dengan pemilih 4 metode pembayaran, info rekening/QRIS dinamis, upload bukti bayar ke R2 Koperasi, pemilih voucher (terintegrasi penuh pada Fase 3, sudah disiapkan slotnya di Fase 2), dan eksekusi RPC `koperasi_checkout_atomic`.
  - Bangun `Riwayat Transaksi` (Anggota & Admin) + Modal Detail Transaksi + pembatalan (rollback stok & refund tagihan Opsi B).
- [ ] **2.3 Cicilan, Jadwal Angsuran & PDF Perjanjian**
  - Bangun Modal `Ajukan Cicilan` dari katalog, `Cicilan Saya` (filter KPI, batalkan, jadwal angsuran, bayar jendela H-7, bayar lebih awal maks 3 antrean), dan `Manajemen Cicilan` Admin (Approval Setujui/Tolak, bayar langsung admin).
  - Buat `src/lib/koperasi/agreement-pdf.ts` (generate PDF Surat Perjanjian Cicilan → simpan ke `koperasi-agreements/` R2 Koperasi → buka/unduh via proxy aman).
- [ ] **2.4 Verifikasi Pembayaran Terpadu**
  - Bangun `Verifikasi Pembayaran` (badge pending di sidebar, Tabel Pembelian + Tabel Angsuran, pratinjau bukti Transfer/QRIS dari R2 Koperasi, Konfirmasi → beri poin termasuk **poin ketepatan waktu angsuran**, Tolak dengan alasan wajib + **Cascade Revert** angsuran & rollback stok).
- **Verifikasi Fase 2**: Unit test `payment-calc.ts` (termasuk skenario Rp 12.500, batas Rp 500.000, refund Opsi B), uji atomik checkout, verifikasi & tolak *cascade revert*, dan generate PDF perjanjian.

---

### Fase 3 — Simpanan (Sinkron 2 Arah DB-1), Poin Loyalitas, Voucher & Pengumuman
**Target**: Ekosistem keuangan anggota (Simpanan sinkron 2 arah ke Tabungan DB-1, Poin 6 level, Voucher & Program Promo, Pengumuman & Notifikasi) lengkap.

- [ ] **3.1 Sinkronisasi Dua Arah Simpanan Sukarela ↔ Tabungan DB-1**
  - Buat `src/lib/koperasi/savings-sync.ts` (auto-create non-`UMUM` & `ORANG_TUA`, auto-link `UMUM`, fee tiers DB-1, `enqueueFinancePosting('TABUNGAN_FEE')`, outbox & rekonsiliasi).
  - Pasang *sync hook* non-blocking pada [tabungan/route.ts](file:///e:/SIMMS/src/app/api/keuangan/tabungan/route.ts) dan [enrichment/route.ts](file:///e:/SIMMS/src/app/api/keuangan/tabungan/enrichment/route.ts) agar setiap setor/tarik/batch/auto-save/edit/hapus di DB-1 tersinkron ke DB-5 (+ memberi Poin Loyalitas untuk setoran masuk).
  - Bangun `Simpanan Saya` (Hero total, 3 kartu Pokok/Wajib/Sukarela, riwayat + filter, Modal "Tentang Simpanan" + Kalkulator Biaya Tarik live membaca tier DB-1) & `Manajemen Simpanan` Admin (Setor Pokok 1×/Wajib/Sukarela, Tarik Sukarela + kalkulasi fee live, Riwayat, Panel Rekonsiliasi DB-1).
- [ ] **3.2 Poin Loyalitas & Katalog Tukar Poin**
  - Buat `src/lib/koperasi/points.ts` (6 level: Basic 1.0× s/d Diamond 1.5×).
  - Bangun `Poin Saya` (Hero level + progress bar, Katalog Tukar Poin + S&K + konfirmasi + modal hasil Voucher / Saldo Sukarela kelipatan Rp 1.000, Accordion 6 level, Riwayat poin), `Manajemen Poin` Admin (KPI, distribusi level, leaderboard, tukar poin atas nama anggota, riwayat), dan `Manajemen Katalog Tukar Poin` (CRUD + validasi kelipatan 1.000 untuk `SALDO_SUKARELA`).
- [ ] **3.3 Voucher & Program Promo**
  - Buat `src/lib/koperasi/vouchers.ts` (Personal, Bersama dengan kuota total & per-anggota, Bulk maks 1.000 anggota, validasi min belanja & kategori, rollback).
  - Bangun `Voucher Saya`, `Promo & Klaim Voucher` (`KLAIM_MANDIRI`), `Manajemen Voucher` Admin (Terbitkan Manual/Bulk, Edit, Batalkan, Hapus), dan `Manajemen Program Promo` (`DISTRIBUSI_LANGSUNG`, `KLAIM_MANDIRI`, `EVENT_OTOMATIS`: `ANGGOTA_BARU_AKTIF` & `ULANG_TAHUN_ANGGOTA`).
  - Hubungkan penuh **Pemilih Voucher** ke Checkout & Konfirmasi Bayar Angsuran.
- [ ] **3.4 Pengumuman & Notifikasi Internal**
  - Bangun `Manajemen Pengumuman` Admin (prioritas & audiens) + tampilkan di Landing & Dashboard.
  - Aktifkan notifikasi lonceng real-time/polling + email SMTP pada seluruh event penting.
- **Verifikasi Fase 3**: Unit test `savings-sync.ts`, `points.ts`, `vouchers.ts`; uji sinkronisasi 2 arah (Setor SIMMS → saldo & poin Koperasi naik; Bayar Potong Saldo Koperasi → saldo DB-1 berkurang + `TABUNGAN_FEE` masuk antrean Kas/RKAS).

---

### Fase 4 — Laporan Keuangan, Analitik BI, WA/API Publik & Cron Otomatisasi
**Target**: Seluruh pelaporan eksekutif, analitik bisnis, integrasi eksternal, dan 9 otomatisasi terjadwal aktif.

- [ ] **4.1 Laporan Keuangan & Ekspor**
  - Bangun `Laporan Keuangan` (filter bulan/tahun, 7 KPI, 3 grafik Chart.js: Omzet 12 bulan, Status Cicilan, Komposisi Pemasukan; Top 5 Produk & Stok Rendah; 8 tombol Export PDF & XLSX untuk Ringkasan, Simpanan, Transaksi, Cicilan).
- [ ] **4.2 Analitik Lanjutan (BI Dashboard)**
  - Buat `src/lib/koperasi/analytics.ts` & bangun `Analitik Lanjutan` (Ringkasan Eksekutif + delta %, Heatmap Transaksi 7×24 jam, Forecasting Stok 3 bulan + stat chips kritis/waspada/aman, Cohort Retensi Anggota 6 bulan).
- [ ] **4.3 WA Gateway, Ekspor Cepat & REST API Publik**
  - Buat `src/lib/koperasi/wa-gateway.ts` (Fonnte & Wablas + test kirim + log).
  - Bangun `WA & Ekspor Data` (pengaturan WA, log 20 WA terakhir, 5 tombol Export XLSX cepat, generator API Key publik, kirim Laporan Eksekutif manual).
  - Aktifkan REST API Publik `GET /api/koperasi/public?api=true&key=<API_KEY>&resource=produk|kategori`.
- [ ] **4.4 Cron Terpadu (9 Tugas Terjadwal) & Backup R2**
  - Buat `src/lib/koperasi/cron-jobs.ts` & `/api/koperasi/cron/route.ts` + daftarkan di `vercel.json` (`0 0 * * *` UTC / 07:00 WIB):
    1. `sinkronkanStatusProgramSelesai` (harian)
    2. `resetPoinTahunan` (guard 1 Januari + idempotency + pemicu manual)
    3. `hadiahPoinSimpananBulanan` (tgl 1 tiap bulan, skip Jan & Jul; #1: 15, #2: 10, #3: 5, #4+ saldo > 0: 1,25 poin)
    4. `backupOtomatisR2` (mingguan Senin, rotasi maks 8 arsip di `koperasi-backups/` + email admin + tombol backup manual)
    5. `kirimLaporanEksekutif` (tgl 1 tiap bulan via Gmail SMTP)
    6. `cekPoinUlangTahun` (harian)
    7. `cekUlangTahunVoucher` (harian untuk program `ULANG_TAHUN_ANGGOTA`)
    8. `cekJatuhTempoHarian` (harian: pengingat H-3 s/d H-0 ke anggota + rekap tunggakan ke admin)
    9. `cekStokKritis` (harian: alert email ke admin)
- **Verifikasi Fase 4**: Uji seluruh 9 job via pemicu manual + cek idempotency `koperasi_cron_runs`, uji export PDF/XLSX, uji REST API Publik, `npm test`, `npm run lint`, `npm run build`.

---

## 8. Perbaikan Bawaan dari Temuan Audit Codebase Referensi

Seluruh 5 catatan teknis dari dokumen referensi otomatis diselesaikan pada implementasi ini:
1. **Modal legacy dihapus**: Tidak ada `#modal-lupa-password` (langsung link ke `/reset-kata-sandi`) maupun `#modal-batalkan-cicilan` duplikat.
2. **Tidak ada duplikasi ID DOM**: Setiap view/halaman & modal adalah komponen React terisolasi.
3. **Matriks Izin UI = Backend**: Tabel matriks izin membaca langsung konstanta `KOPERASI_PERMISSION_MATRIX` dari `src/lib/koperasi/rbac.ts` (termasuk `kelola_voucher` & `kelola_pengaturan`).
4. **Seluruh 9 Cron Terdaftar Utuh**: Semua 9 job termasuk `cekPoinUlangTahun` dan `kirimLaporanEksekutif` dijalankan dari 1 dispatcher `/api/koperasi/cron`.
5. **Poin Ketepatan Waktu Angsuran Konsisten**: Diberikan baik saat bayar langsung oleh admin, saat admin menyetujui `verifikasiPembayaranAngsuran()`, maupun saat bayar otomatis via `SALDO_SUKARELA`.

---

## 9. Checklist Persiapan Sebelum Mulai Implementasi Fase 1

1. Siapkan project Supabase baru (**DB-5**) untuk Koperasi dan catat `URL` + `service_role` key.
2. Siapkan bucket Cloudflare R2 baru (**R2 Koperasi**) beserta Access Key & Public URL-nya.
3. Setelah Fase 1 dimulai, jalankan `npm run koperasi:secrets` untuk membuat `KOPERASI_SESSION_SECRET` & `KOPERASI_CRON_SECRET`, lalu jalankan migrasi SQL `supabase/koperasi/001_init_koperasi.sql` di SQL Editor DB-5.
