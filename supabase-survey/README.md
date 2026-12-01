# Supabase Survei (DB-2) — Panduan Setup

Folder ini berisi skema SQL khusus **Database Supabase Kedua** untuk Modul Survei Evaluasi Akhir Semester 360° (terpisah dari `supabase/migrations/` milik DB utama SIMMS demi optimasi kuota/storage dan isolasi anonimitas).

## Langkah Setup di Supabase Dashboard (Project Survei)

1. Buat project Supabase baru (disarankan pada **region yang sama** dengan DB utama SIMMS, misal `ap-southeast-1` Singapore).
2. Buka **SQL Editor** di project Supabase Survei tersebut, lalu jalankan secara berurutan:
   - `migrations/0001_survey_init.sql` (skema tabel, indeks, trigger, dan lockdown RLS tanpa policy publik)
   - `migrations/0002_seed_question_bank.sql` (seed 99 butir instrumen baku 360°: Siswa 45, GTK 35, Orang Tua 19)
   - `migrations/0003_survey_quality_control.sql` (skema Quality Control 4-Lapis + seed 3 *Attention Check* & 6 *Reverse-Coded* → total **108 butir**)
   - `migrations/0004_grant_service_role.sql` (memberikan `GRANT` eksplisit ke `service_role` & mencabut akses `anon`/`authenticated`)
3. Tambahkan environment variable **server-only** berikut pada `.env.local` (dan environment production):
   - `SURVEY_SUPABASE_URL`
   - `SURVEY_SUPABASE_SERVICE_ROLE_KEY` — **WAJIB menggunakan Secret Key (`sb_secret_...`) atau legacy `service_role` key** dari *Supabase Dashboard → Project Settings → API Keys*. **JANGAN** menggunakan Publishable Key (`sb_publishable_...`) atau `anon` key karena akan ditolak RLS (`42501`).
   - `SURVEY_ANONYMITY_PEPPER` (string acak minimal 32–64 karakter; jalankan `npm run survei:secrets`)
   - `SURVEY_CRON_SECRET` (opsional, untuk cron keep-alive `GET /api/survei/health` agar DB Free Tier tidak auto-pause)
4. Verifikasi koneksi dengan memanggil `GET /api/survei/health` (login sebagai `SUPERADMIN`/`OPERATOR`, atau menggunakan header `x-survey-cron-secret: <SURVEY_CRON_SECRET>`).
