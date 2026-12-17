# Ringkasan Spesifikasi & Rencana Arsitektur Final — Pembatasan Ujian CBT via Aplikasi Android (`UjianGuard`)

**Status:** Siap Ditinjau (Final Specification)  
**Target Modul:** CBT SiM-M (`src/app/cbt`, `src/app/portal/cbt`, `src/app/api/cbt`, `src/proxy.ts`, `supabase-cbt`)  
**Migrasi DB Target:** `supabase-cbt/migrations/0006_cbt_exam_app_guard.sql`

---

## 1. Ringkasan Eksekutif

Fitur ini memungkinkan pengelola ujian CBT di SiM-M untuk **mewajibkan pengerjaan ujian CBT hanya melalui aplikasi Android resmi (`UjianGuard`)**, sekaligus memberi fleksibilitas bagi **Superadmin dan Operator** untuk:
1. Mengaktifkan atau menonaktifkan kebijakan secara **global** di Pengaturan CBT.
2. Melakukan **override per ujian** (*Ikuti Global*, *Wajib Aplikasi Android*, atau *Boleh Browser Biasa*).
3. Menetapkan **Versi Minimal Aplikasi** (`UjianGuard/<versi>`) agar pembaruan aplikasi Android tetap kompatibel dan versi usang dapat diblokir secara terkontrol.
4. Menyediakan **2 tautan unduh APK** (Utama & Alternatif/Mirror seperti Google Drive) serta **unggah langsung file `.apk` (maks. 100 MB)** ke Cloudflare R2 dengan pembersihan otomatis file lama.
5. Memantau perangkat/aplikasi yang digunakan siswa secara real-time di halaman **Monitoring Pengawas** (`UjianGuard v1.x` vs `Browser`) lengkap dengan filter cepat.

---

## 2. Keputusan Spesifikasi Final

| Aspek | Keputusan Final |
|---|---|
| **Arah Request & Identitas** | Aplikasi Android `UjianGuard` (WebView) mengirim `User-Agent` mengandung `UjianGuard/<versi>` **dan** header `X-Exam-App: UjianGuard/<versi>` ke server SiM-M (`https://<domain-utama>/cbt/login`, tanpa redirect, `CookieManager` aktif). |
| **Mekanisme WebView Header** | Validasi ganda (`User-Agent` + `X-Exam-App`) dilakukan pada *initial load* di `src/proxy.ts` lalu diterbitkan **signed `HttpOnly` cookie** (`cbt_app_gate`). Pada request SPA/API lanjutan, server memvalidasi `User-Agent` tetap mengandung `UjianGuard/<versi>` **dan** (header `X-Exam-App` valid **atau** cookie `cbt_app_gate` valid). |
| **Cakupan Blokir** | **Opsi A — Hanya saat mengerjakan ujian** (`/cbt/ujian/[examId]` & `/api/cbt/student/attempt`). Login (`/cbt/login`), dashboard (`/cbt`), nilai (`/cbt/nilai`), kartu ujian, `/cbt/preview/[examId]`, dan `/portal/cbt/*` tetap dapat diakses dari browser biasa. |
| **Level Pengaturan** | **Global (`cbt_config`) + Override per Ujian (`cbt_exams`)** dengan 3 status: `INHERIT` (default), `REQUIRED`, `OPTIONAL`. |
| **Hak Akses (RBAC)** | Pengaturan global & override per ujian **hanya dapat diubah oleh `SUPERADMIN` dan `OPERATOR`** (`PERMISSIONS.CBT_CONFIG_MANAGE`). Peran lain (Guru, Waka, dll.) hanya dapat melihat status (*read-only*). |
| **Remedial / Susulan** | Pembuatan ujian Remedial/Susulan dari ujian induk **otomatis menyalin** nilai `exam_app_policy` dari ujian induk. |
| **Pencocokan Versi** | Fleksibel berbasis semver (`1.0`, `1.2`, `1.2.1`, dst.) terhadap kolom **Versi Minimal Aplikasi** (default `1.0`). Pesan blokir dibedakan antara **Bukan Aplikasi UjianGuard** vs **Versi Usang**. |
| **Perubahan Mid-Exam** | **Ketat (Opsi 1):** Jika admin mengaktifkan mode wajib di tengah ujian, request berikutnya (`SAVE_ANSWER`, `HEARTBEAT`, `ADVANCE_SECTION`, `SUBMIT`, atau reload) langsung diblokir. Jawaban yang sudah tersimpan tetap aman dan siswa dapat melanjutkan lewat UjianGuard. |
| **Anti-Cheat Web** | Tetap dipertahankan seluruhnya (`FULLSCREEN_EXIT`, `TAB_SWITCH`, `PORTRAIT_VIOLATION`) seperti perilaku saat ini. |
| **Label UI Siswa** | Badge pada kartu ujian di `/cbt`: **"Wajib Menggunakan Aplikasi UjianGuard"**. Jika diklik dari browser biasa / versi usang, muncul modal peringatan beserta tombol unduh. |
| **Link Unduh & Upload APK** | **2 Link (Utama + Alternatif/Mirror)** + **Unggah `.apk` langsung dari Pengaturan CBT** via presigned URL Cloudflare R2 (`cbt-apk/`, maks. **100 MB**, CORS R2 sudah aktif, publik tanpa login, file `.apk` lama di R2 **otomatis dihapus** saat diganti atau dihapus). |
| **Monitoring Pengawas** | Menampilkan badge perangkat/aplikasi (`UjianGuard v1.x` vs `Browser`) yang selalu ter-update saat start/resume/heartbeat, plus **filter cepat** (*Semua / UjianGuard / Browser*). |

---

## 3. Arsitektur Alur Deteksi & Verifikasi

```mermaid
sequenceDiagram
    autonumber
    participant App as Android WebView (UjianGuard)
    participant Proxy as Next.js Proxy (src/proxy.ts)
    participant Page as Halaman /cbt & /cbt/ujian/[id]
    participant API as API /api/cbt/student/attempt
    participant DB as Supabase CBT (DB-3)

    App->>Proxy: GET /cbt/login<br/>UA: "... UjianGuard/1.0"<br/>X-Exam-App: UjianGuard/1.0
    Proxy->>Proxy: Verifikasi UA + X-Exam-App (Web Crypto HMAC)
    Proxy-->>App: Response + Set-Cookie: cbt_app_gate (HttpOnly, Signed, TTL 12 jam)

    App->>Page: Navigasi ke /cbt (Dashboard Siswa)
    Page->>API: GET /api/cbt/student/exams (UA + Cookie cbt_app_gate)
    API->>DB: Baca cbt_config & cbt_exams
    API-->>Page: Daftar ujian + effective_require_exam_app + status client + download URLs

    App->>API: POST/PATCH/PUT /api/cbt/student/attempt<br/>(UA + Cookie cbt_app_gate atau X-Exam-App)
    API->>DB: Cek kebijakan efektif (Global + Override) & exam_app_min_version
    alt Kebijakan Wajib Aktif & Bukan UjianGuard
        API-->>App: 403 { code: "EXAM_APP_REQUIRED", downloadUrls }
    else Kebijakan Wajib Aktif & Versi < MinVersion
        API-->>App: 403 { code: "EXAM_APP_OUTDATED", detectedVersion, minVersion, downloadUrls }
    else Lolos Validasi
        API->>DB: Proses ujian + update client_app_name & client_app_version di cbt_attempts
        API-->>App: 200 OK
    end
```

### Detail Teknis Cookie `cbt_app_gate`
- Menggunakan **Web Crypto API (`crypto.subtle` HMAC-SHA256)** seperti pola pada `src/lib/auth/role-cache.ts` agar kompatibel 100% di `src/proxy.ts` maupun API Route Handlers.
- Secret signing memakai `CBT_SESSION_SECRET` (dengan fallback `CAPTCHA_SIGNING_SECRET` / `SUPABASE_SERVICE_ROLE_KEY` agar tidak gagal bila env tertentu belum diset di dev).
- Payload cookie: `{ app: "UjianGuard", ver: "1.0", exp: <epoch_ms> }`.
- Opsi cookie: `httpOnly: true`, `sameSite: 'lax'`, `secure: process.env.NODE_ENV === 'production'`, `path: '/'`, `maxAge: 43200` (12 jam, selaras dengan `CBT_SESSION_TTL_SECONDS`).
- Saat verifikasi di API/SSR:
  1. Ekstrak versi dari `User-Agent` (regex case-insensitive `UjianGuard\/(\d+(?:\.\d+){0,2})`).
  2. Ekstrak versi dari header `X-Exam-App` (jika hadir).
  3. Jika `X-Exam-App` hadir dan cocok dengan `User-Agent` → **terverifikasi langsung** (langsung lolos, tidak bergantung cookie).
  4. Jika `X-Exam-App` tidak hadir (request `fetch()` SPA dari WebView), verifikasi cookie `cbt_app_gate` dan pastikan `cookie.ver === uaVersion` → **terverifikasi**.
  5. Jika `User-Agent` tidak mengandung `UjianGuard/...` atau tidak ada `X-Exam-App`/cookie yang cocok → dianggap **`Browser` (tidak terverifikasi)**.

---

## 4. Desain Skema Database (`supabase-cbt`)

Migrasi baru bersifat **additive-only & idempotent**: `supabase-cbt/migrations/0006_cbt_exam_app_guard.sql`.

### 4.1 Tabel `public.cbt_config`
```sql
ALTER TABLE public.cbt_config
  ADD COLUMN IF NOT EXISTS require_exam_app BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS exam_app_min_version TEXT NOT NULL DEFAULT '1.0',
  ADD COLUMN IF NOT EXISTS exam_app_download_url TEXT,
  ADD COLUMN IF NOT EXISTS exam_app_download_object_key TEXT,
  ADD COLUMN IF NOT EXISTS exam_app_mirror_url TEXT;
```

### 4.2 Tabel `public.cbt_exams`
```sql
ALTER TABLE public.cbt_exams
  ADD COLUMN IF NOT EXISTS exam_app_policy TEXT NOT NULL DEFAULT 'INHERIT';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.cbt_exams'::regclass
      AND conname = 'cbt_exams_exam_app_policy_check'
  ) THEN
    ALTER TABLE public.cbt_exams
      ADD CONSTRAINT cbt_exams_exam_app_policy_check
      CHECK (exam_app_policy IN ('INHERIT', 'REQUIRED', 'OPTIONAL'));
  END IF;
END $$;
```

### 4.3 Tabel `public.cbt_attempts`
```sql
ALTER TABLE public.cbt_attempts
  ADD COLUMN IF NOT EXISTS client_app_name TEXT,
  ADD COLUMN IF NOT EXISTS client_app_version TEXT;
```
> **Catatan Kompatibilitas:** Semua query pada API (`config`, `exams`, `student/exams`, `student/attempt`, `monitoring`) akan menangani kasus jika kolom migrasi `0006` belum dijalankan di database secara *graceful* (seperti pola fallback `allow_qr_login` di `src/app/api/cbt/config/route.ts`), dengan pesan instruksi migrasi yang jelas jika admin mencoba mengaktifkan fitur sebelum migrasi dijalankan.

---

## 5. Rencana Perubahan Backend & API

### 5.1 Helper Terpusat: `src/lib/cbt/exam-app-guard.ts` *(Baru)*
Berisi fungsi murni & Web-Crypto helper yang dipakai lintas `proxy.ts`, API, dan UI:
- `parseExamAppToken(raw: string | null)`: parsing `UjianGuard/<semver>` (`1.0`, `1.2`, `1.2.1`).
- `compareSemver(a: string, b: string)`: perbandingan versi numerik fleksibel (`1.10 > 1.2`, `1.0 === 1.0.0`).
- `isValidExamAppVersion(v: string)`: validasi input versi minimal dari admin (`/^\d+\.\d+(?:\.\d+)?$/`).
- `isSafeExamAppDownloadUrl(url: string)`: hanya mengizinkan `https://...` atau path relatif `/...` (menolak `javascript:`, `data:`, `http://` tidak aman, karakter kontrol).
- `resolveEffectiveExamAppRequired(globalRequire: boolean, examPolicy: ExamAppPolicy)`: menghitung apakah ujian wajib aplikasi.
- `signExamAppGateCookie(...)` & `verifyExamAppGateCookie(...)`: Web Crypto HMAC untuk `cbt_app_gate`.
- `evaluateExamAppRequest(request, config, examPolicy)`: mengembalikan objek terstruktur:
  ```ts
  {
    allowed: boolean;
    reason?: 'EXAM_APP_REQUIRED' | 'EXAM_APP_OUTDATED';
    clientAppName: 'UjianGuard' | 'Browser';
    clientAppVersion: string | null;
    isVerifiedExamApp: boolean;
    minVersion: string;
    downloadUrl: string | null;
    mirrorUrl: string | null;
  }
  ```

### 5.2 Middleware / Proxy: `src/proxy.ts`
- Untuk request yang mengarah ke `/cbt` atau `/cbt/*`:
  - Cek apakah `User-Agent` mengandung `UjianGuard/<ver>` **dan** header `X-Exam-App` cocok dengan `UjianGuard/<ver>`.
  - Jika keduanya cocok, pasang cookie `cbt_app_gate` pada `response` menggunakan `signExamAppGateCookie`.
  - Tidak memblokir `/cbt` atau `/cbt/login` di `proxy.ts` (sesuai **Opsi A**).

### 5.3 Storage Cloudflare R2: `src/lib/storage/r2.ts`
- Tambahkan `'cbt-apk'` ke tipe `StorageFolder`.

### 5.4 Endpoint Upload APK Admin: `src/app/api/cbt/config/apk-upload/route.ts` *(Baru)*
- RBAC: `requireApiRoles(PERMISSIONS.CBT_CONFIG_MANAGE)` (`SUPERADMIN` & `OPERATOR` saja).
- **`POST` (Request Presigned Upload URL):**
  - Validasi nama file berakhiran `.apk`, ukuran `1 byte` s.d. `100 MB` (`104_857_600` bytes), content-type `application/vnd.android.package-archive` (atau fallback `application/octet-stream` dari browser tertentu, dinormalisasi ke `application/vnd.android.package-archive`).
  - Memanggil `createR2PresignedUploadUrl({ folder: 'cbt-apk', fileName, contentType, expiresInSeconds: 600 })`.
  - Mengembalikan `{ uploadUrl, objectKey, publicUrl }`.
- **`PUT` (Konfirmasi Upload Selesai):**
  - Validasi `objectKey` wajib berawalan `cbt-apk/` dan tidak mengandung `..`.
  - Baca `exam_app_download_object_key` lama dari `cbt_config`.
  - Simpan `exam_app_download_url = publicUrl` dan `exam_app_download_object_key = objectKey` ke `cbt_config`.
  - Jika ada `oldObjectKey` berbeda dan berawalan `cbt-apk/`, panggil `deleteR2Object(oldObjectKey)` (best-effort, tidak menggagalkan transaksi utama jika objek sudah tidak ada).
  - Catat aktivitas di `logCbtAdminActivity` (`UPLOAD_EXAM_APP_APK`).
- **`DELETE` (Hapus APK Terunggah):**
  - Hapus objek `exam_app_download_object_key` di R2 via `deleteR2Object` dan kosongkan `exam_app_download_url` + `exam_app_download_object_key` di `cbt_config`.
  - Catat di audit log (`DELETE_EXAM_APP_APK`).

### 5.5 Endpoint Konfigurasi CBT: `src/app/api/cbt/config/route.ts`
- Tambah field pada `UpdateConfigSchema`, `GET`, dan `PUT`:
  - `require_exam_app?: boolean`
  - `exam_app_min_version?: string` (validasi format semver)
  - `exam_app_download_url?: string | null` (validasi `isSafeExamAppDownloadUrl`)
  - `exam_app_mirror_url?: string | null` (validasi `isSafeExamAppDownloadUrl`)
- Jika admin mengubah `exam_app_download_url` secara manual ke URL lain atau mengosongkannya, sementara sebelumnya ada `exam_app_download_object_key` di R2, maka objek R2 lama **otomatis dihapus** (`deleteR2Object`) dan `exam_app_download_object_key` diset `null`.
- Catat perubahan pada `logCbtAdminActivity`.

### 5.6 Endpoint Manajemen Ujian: `src/app/api/cbt/exams/route.ts`
- Tambah `exam_app_policy: z.enum(['INHERIT', 'REQUIRED', 'OPTIONAL']).optional()` pada `ExamPayloadSchema`.
- **Penegakan RBAC Server-Side:**
  - Cek `canManageExamAppPolicy = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE)` (`SUPERADMIN` / `OPERATOR`).
  - Jika pengguna **bukan** Superadmin/Operator:
    - Saat **buat ujian baru**: nilai `exam_app_policy` dipaksa `'INHERIT'`.
    - Saat **edit ujian**: kolom `exam_app_policy` **diabaikan** (tidak boleh menimpa nilai yang sudah ditetapkan admin).
- **`GET`**: kembalikan `exam_app_policy` pada setiap exam serta flag `canManageExamAppPolicy` + `globalRequireExamApp` untuk kebutuhan UI.
- **`PATCH` (`CREATE_REMEDIAL`)**: salin `exam_app_policy` dari ujian induk ke ujian remedial/susulan yang baru dibuat.

### 5.7 Endpoint Daftar Ujian Siswa: `src/app/api/cbt/student/exams/route.ts`
- Baca `require_exam_app`, `exam_app_min_version`, `exam_app_download_url`, `exam_app_mirror_url` dari `cbt_config` dan `exam_app_policy` dari `cbt_exams`.
- Evaluasi request siswa saat ini via `evaluateExamAppRequest`.
- Sertakan dalam response:
  - Per ujian: `exam_app_policy`, `require_exam_app` (hasil resolusi efektif).
  - Global response metadata `examApp`: `{ isVerified, appName, appVersion, minVersion, isOutdated, downloadUrl, mirrorUrl }`.

### 5.8 Endpoint Pengerjaan Ujian: `src/app/api/cbt/student/attempt/route.ts`
- Pada **`GET`**, **`POST`** (start/resume), **`PATCH`** (`SAVE_ANSWER`, `HEARTBEAT`, `ADVANCE_SECTION`, `LOG_VIOLATION`), dan **`PUT`** (`SUBMIT`):
  1. Evaluasi `evaluateExamAppRequest(request, config, exam.exam_app_policy)`.
  2. Jika `!evalResult.allowed`:
     - Kembalikan HTTP `403` dengan payload terstruktur:
       ```json
       {
         "code": "EXAM_APP_REQUIRED",
         "error": "Ujian ini wajib dikerjakan menggunakan aplikasi Android UjianGuard.",
         "detectedApp": "Browser",
         "detectedVersion": null,
         "minVersion": "1.0",
         "downloadUrl": "https://cdn.../cbt-apk/...",
         "mirrorUrl": "https://drive.google.com/..."
       }
       ```
       *(atau `code: "EXAM_APP_OUTDATED"` bila versi UjianGuard < `minVersion`)*.
  3. Jika lolos:
     - Simpan/perbarui `client_app_name` (`'UjianGuard'` atau `'Browser'`) dan `client_app_version` (misal `'1.0'` atau `null`) pada tabel `cbt_attempts` saat `POST` (start/resume), `PATCH` (`HEARTBEAT` / `SAVE_ANSWER` bila berubah).

### 5.9 Endpoint Monitoring Pengawas: `src/app/api/cbt/monitoring/route.ts`
- Tambahkan `client_app_name, client_app_version` pada query `cbt_attempts` dan teruskan pada setiap baris peserta yang dikembalikan ke UI Monitoring.

---

## 6. Rencana Perubahan Antarmuka (UI/UX)

### 6.1 Pengaturan CBT (`/portal/cbt/pengaturan`)
Bagian baru **"Akses Aplikasi Android (UjianGuard)"** (hanya dapat diedit oleh `SUPERADMIN` & `OPERATOR`):
- Toggle sakelar **Wajib Gunakan Aplikasi Android (UjianGuard)** secara global.
- Input **Versi Minimal Aplikasi** (contoh: `1.0`, validasi format semver).
- Panel **Unggah File `.apk` (Cloudflare R2 — Maks. 100 MB)**:
  - Tombol pilih file `.apk` + indikator progres upload (`XHR` / `fetch` ke presigned URL R2).
  - Info file terunggah + tombol hapus file APK.
  - Otomatis mengisi field **URL Unduh Utama**.
- Input **URL Unduh Utama** (otomatis terisi dari upload R2, atau bisa diisi manual) & input **URL Alternatif / Mirror** (misal Google Drive).

### 6.2 Manajemen Ujian (`/portal/cbt/ujian`)
Pada form Tambah/Edit Ujian:
- Dropdown **Kebijakan Aplikasi Android**:
  - `Ikuti Pengaturan Global (Default)` (`INHERIT`)
  - `Wajib Aplikasi Android (UjianGuard)` (`REQUIRED`)
  - `Boleh Browser Biasa` (`OPTIONAL`)
- Jika pengguna adalah **Superadmin / Operator**: dropdown aktif dan dapat diubah.
- Jika pengguna adalah **Guru / peran lain**: ditampilkan sebagai info *read-only* (terkunci) agar tetap transparan tanpa bisa diubah.

### 6.3 Monitoring Pengawas (`/portal/cbt/monitoring`)
- Menambahkan **badge perangkat** pada tiap baris peserta:
  - Contoh: badge hijau/emerald `UjianGuard v1.0` atau badge netral/amber `Browser`.
- Menambahkan **filter cepat perangkat** di bar filter: `Semua` | `UjianGuard` | `Browser` (bekerja kombinatif bersama filter status & pencarian yang sudah ada).

### 6.4 Dashboard Siswa (`/cbt`)
- Kartu ujian yang `require_exam_app === true` menampilkan badge:
  **"Wajib Menggunakan Aplikasi UjianGuard"**
- Jika siswa membuka `/cbt` dari browser biasa atau versi UjianGuard usang, lalu mengklik tombol **Mulai / Lanjutkan Ujian** pada ujian yang wajib aplikasi:
  - Muncul **Modal Peringatan** dengan pesan yang sesuai (*Bukan Aplikasi* vs *Versi Usang `vX.Y < vMin`*).
  - Menampilkan tombol **Unduh UjianGuard (Utama)** dan/atau **Unduh via Mirror (Google Drive)** bila URL diisi admin.

### 6.5 Ruang Ujian Siswa (`/cbt/ujian/[examId]`)
- **Saat membuka halaman langsung** (atau gagal inisialisasi dengan `EXAM_APP_REQUIRED` / `EXAM_APP_OUTDATED`):
  - Render layar blokir yang bersih & informatif (ikon keamanan, judul jelas, detail versi jika usang, tombol unduh Utama & Mirror, serta tombol *Kembali ke Dashboard CBT*).
- **Saat diblokir di tengah ujian (*Mid-Exam Enforcement*):**
  - Begitu `SAVE_ANSWER` / `HEARTBEAT` / `SUBMIT` mengembalikan `403` dengan kode `EXAM_APP_REQUIRED` atau `EXAM_APP_OUTDATED`, ruang ujian langsung beralih ke layar blokir dengan penjelasan bahwa **jawaban yang sudah tersimpan tetap aman** dan siswa diminta melanjutkan melalui aplikasi UjianGuard.

---

## 7. Matriks Keamanan & Mitigasi Edge Case

| Risiko / Edge Case | Mitigasi |
|---|---|
| Custom header `X-Exam-App` hilang di request `fetch()` SPA WebView | Initial load `/cbt/*` memvalidasi UA + `X-Exam-App` di `proxy.ts` lalu menerbitkan signed `HttpOnly` cookie `cbt_app_gate` (TTL 12 jam). |
| Guru memanipulasi payload API untuk mengubah `exam_app_policy` | Server-side RBAC check (`PERMISSIONS.CBT_CONFIG_MANAGE`) di `POST`/`PUT /api/cbt/exams` memaksa `INHERIT` / mengabaikan perubahan untuk non-Superadmin/Operator. |
| Batas payload 4,5 MB Vercel saat upload `.apk` | Upload langsung dari browser admin ke Cloudflare R2 via `createR2PresignedUploadUrl` (maks. 100 MB), API Vercel hanya mengirim metadata JSON kecil. |
| Penumpukan file `.apk` lama di Cloudflare R2 | Setiap upload baru, pergantian URL manual, atau hapus APK otomatis memanggil `deleteR2Object` pada `exam_app_download_object_key` lama. |
| XSS / Open Redirect pada kolom URL Unduh APK | Validasi ketat `isSafeExamAppDownloadUrl`: hanya izinkan `https://` atau path relatif `/...` tanpa karakter berbahaya. |
| Migrasi DB `0006` belum dijalankan saat kode di-deploy | Query fallback *graceful* agar fitur CBT eksisting tidak crash; peringatan jelas muncul hanya saat admin mencoba menyimpan pengaturan baru. |

---

## 8. Rencana Tahapan Implementasi & Verifikasi

1. **Tahap 1 — Database & Core Helper**
   - Buat migrasi `supabase-cbt/migrations/0006_cbt_exam_app_guard.sql`.
   - Buat `src/lib/cbt/exam-app-guard.ts` + unit test (parser UA/header, semver compare, policy resolver, URL validator, HMAC cookie).
   - Update `src/lib/storage/r2.ts` (tambah `'cbt-apk'`) dan `src/proxy.ts` (penerbitan cookie `cbt_app_gate`).
2. **Tahap 2 — Backend API**
   - Buat `src/app/api/cbt/config/apk-upload/route.ts`.
   - Update `src/app/api/cbt/config/route.ts` & `src/app/api/cbt/exams/route.ts`.
   - Update `src/app/api/cbt/student/exams/route.ts`, `src/app/api/cbt/student/attempt/route.ts`, dan `src/app/api/cbt/monitoring/route.ts`.
3. **Tahap 3 — Antarmuka Admin & Pengawas**
   - Update `/portal/cbt/pengaturan`, `/portal/cbt/ujian`, dan `/portal/cbt/monitoring`.
4. **Tahap 4 — Antarmuka Siswa**
   - Update `/cbt` (badge + modal peringatan) dan `/cbt/ujian/[examId]` (layar blokir awal & mid-exam).
5. **Tahap 5 — Verifikasi & Uji Coba**
   - Jalankan unit test, `tsc --noEmit` / build check, serta uji simulasi:
     - Request browser biasa vs `User-Agent: ... UjianGuard/1.0` + `X-Exam-App: UjianGuard/1.0`.
     - Versi usang (`UjianGuard/1.0` saat minimal `1.2`).
     - Override 3-state (`INHERIT` / `REQUIRED` / `OPTIONAL`) + RBAC non-admin.
     - Perubahan pengaturan *mid-exam*.
     - Upload & replace `.apk` ke R2 + cek penghapusan objek lama.
     - Badge & filter perangkat di Monitoring Pengawas.
