# Supabase CBT (DB-3) — Panduan Setup

Folder ini berisi skema SQL khusus **Database Supabase Ketiga (DB-3)** untuk **Modul Ujian & CBT SIMMS** (terpisah dari DB-1 utama dan DB-2 Survei demi isolasi kuota, performa autosave jawaban, serta keamanan sesi ujian).

## Langkah Setup di Supabase Dashboard (Project CBT)

1. Buat project Supabase baru (disarankan pada **region yang sama** dengan DB utama SIMMS, misal `ap-southeast-1` Singapore).
2. Buka **SQL Editor** di project Supabase CBT tersebut, lalu jalankan:
   - `migrations/0001_cbt_init.sql` (skema 10 tabel CBT, indeks, trigger `updated_at`, seed konfigurasi default, lockdown RLS tanpa policy publik, serta `GRANT` eksplisit ke `service_role`).
3. Jalankan generator secret di terminal workspace:
   ```bash
   npm run cbt:secrets
   ```
4. Tambahkan environment variable **server-only** berikut pada `.env.local` (dan environment production):
   - `CBT_SUPABASE_URL`
   - `CBT_SUPABASE_SERVICE_ROLE_KEY` — **WAJIB menggunakan Secret Key (`sb_secret_...`) atau legacy `service_role` key** dari *Supabase Dashboard → Project Settings → API Keys*. **JANGAN** menggunakan Publishable Key (`sb_publishable_...`) atau `anon` key.
   - `CBT_SESSION_SECRET` (minimal 32 karakter hex; penandatangan cookie sesi siswa `/cbt`)
   - `CBT_CREDENTIAL_ENCRYPTION_KEY` (64 karakter hex / 32 byte; kunci enkripsi AES-256-GCM untuk cetak ulang password Kartu Peserta Ujian & API key opsional)
   - `CBT_CRON_SECRET` (opsional, untuk cron keep-alive `GET /api/cbt/health` & otomatisasi jadwal `/api/cron/cbt`)
5. Verifikasi koneksi melalui halaman `/portal/cbt` atau memanggil `GET /api/cbt/health` (login sebagai `SUPERADMIN`/`OPERATOR`, atau header `x-cbt-cron-secret: <CBT_CRON_SECRET>`).
