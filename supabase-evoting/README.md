# Database Supabase Keempat (DB-4) — Modul eVoting SIMMS

Folder ini berisi skema migrasi SQL untuk proyek Supabase terpisah khusus modul **eVoting** (Pemilihan Ketua OSIM & pemilihan resmi madrasah lainnya).

## Langkah Penyiapan

1. **Buat proyek Supabase baru** (terpisah dari DB-1 SIMMS, DB-2 Survei, dan DB-3 CBT).
2. Buka **SQL Editor** di dashboard proyek Supabase eVoting, lalu jalankan isi file:
   - `migrations/0001_evoting_init.sql`
   - `migrations/0002_grant_service_role.sql` (wajib jika DB-4 sudah dibuat sebelum pembaruan `GRANT service_role` atau mengalami error `42501: permission denied`)
3. Generate secret keamanan melalui terminal di root proyek SIMMS:
   ```bash
   npm run evoting:secrets
   ```
4. Salin kredensial proyek Supabase eVoting (gunakan **Secret Key / `service_role` key**, BUKAN anon/publishable key) serta hasil `npm run evoting:secrets` ke `.env.local` (dan environment Vercel):
   - `EVOTING_SUPABASE_URL`
   - `EVOTING_SUPABASE_SERVICE_ROLE_KEY`
   - `EVOTING_SESSION_SECRET`
   - `EVOTING_CREDENTIAL_ENCRYPTION_KEY`
   - `EVOTING_CRON_SECRET`

> **Penting:** Jangan mengubah `EVOTING_CREDENTIAL_ENCRYPTION_KEY` setelah data pemilih dibuat, karena kunci ini digunakan untuk mengenkripsi/mendekripsi PIN 5-digit pemilih dengan AES-256-GCM.
