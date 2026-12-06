# Rencana Implementasi: Foto Profil CBT Siswa & Dokumen Kelulusan Alumni

Dokumen ini menjadi panduan teknis dan checklist terukur untuk implementasi dua inisiatif fitur pada **SiM-M (Sistem Informasi Manajemen Madrasah)**:

1. **Modul CBT Peran Siswa — Foto Profil Otomatis + Fallback Inisial** (termasuk Kartu Ujian Web, Widget Portal, dan PDF Kartu Peserta satuan maupun cetak massal).
2. **Modul Alumni — Dokumen Kelulusan (SKL, Ijazah, Transkrip Nilai) + Kontrol Akses Admin + Akses Portal & Publik Terverifikasi**.

---

## Ringkasan Keputusan Desain (Final)

### Fitur 1: Foto Profil CBT Siswa
| Aspek | Keputusan |
|---|---|
| Sumber foto | `profiles.avatar_url \|\| students.photo_url \|\| null` (DB-1) |
| Format inisial | 2 huruf dari 2 kata pertama (`"Ahmad Fauzi Rahman"` → `AF`; 1 kata `"Budi"` → `BU`) |
| Warna fallback inisial | Variatif stabil (deterministik) per siswa berdasarkan `studentId` / `fullName` — identik antara UI React dan PDF `jsPDF` |
| Bentuk avatar | Kotak membulat (`rounded-xl`) konsisten dengan header `/cbt` dan halaman profil akun |
| Penempatan di Ruang Ujian | Ringkas di header atas `/cbt/ujian/[examId]` (agar layar ujian tetap lega) |
| Cakupan halaman & PDF | `/cbt`, `/cbt/nilai`, `/cbt/ujian/[examId]`, `/cbt/hasil/[attemptId]`, `CbtStudentExamCard`, `CbtStudentParentWidget`, dan `exam-card-pdf.ts` (unduhan siswa & cetak massal `/portal/cbt/peserta`) |
| Optimasi payload & PDF | Endpoint binary gambar ter-cache (menghindari batas payload 4,5 MB Vercel) + crop *center-cover* & resize canvas (~180×240 px JPEG) saat generate PDF |

### Fitur 2: Dokumen Kelulusan Alumni + Kontrol Akses
| Aspek | Keputusan |
|---|---|
| Jenis dokumen | `SKL` (Surat Keterangan Lulus), `IJAZAH` (Ijazah Kelulusan), `TRANSKRIP_NILAI` (Transkrip Nilai) pada `student_documents` |
| Format & batas ukuran | PDF, JPG, PNG, WEBP — maksimal 5 MB (sama dengan standar dokumen siswa) |
| Peran pengelola (Admin/TU) | `SUPERADMIN`, `OPERATOR`, `KEPALA_TU`, `STAF_TU` |
| Kontrol izin akses | Per alumni (`students.can_access_graduation_docs BOOLEAN NOT NULL DEFAULT FALSE`, opt-in / default terkunci) |
| Pengelolaan izin di Admin | Toggle satuan per alumni + checkbox pilih banyak + aksi massal (**Buka Akses / Kunci Akses** untuk alumni terpilih atau per **Tahun Lulus / Angkatan**) |
| Portal Peran Alumni | `/portal/layanan/alumni` — langsung lihat (preview) & unduh jika izin dibuka; pesan ramah jika terkunci |
| Halaman Publik (`/alumni`) | Tanpa login dengan validasi: **Nama Lengkap + Tanggal Lahir + Nama Ibu Kandung + SmartCaptcha + Rate Limit** → token HMAC 15 menit + proxy file aman |
| Jika data induk belum lengkap | Jika `birth_date` atau `mother_name` kosong di DB → akses publik ditolak dengan pesan ramah untuk menghubungi Tata Usaha |

---

## Bagian A — Rencana Teknis: Foto Profil CBT Siswa

### A.1. Utility Inisial & Palet Warna Stabil
- **File baru:** `src/lib/cbt/student-avatar.ts`
- **Fungsi utama:**
  - `getStudentInitials(fullName: string | null | undefined): string`
    - Trim & pecah whitespace:
      - Jika ≥ 2 kata: huruf pertama kata ke-1 + huruf pertama kata ke-2 (uppercase), mis. `"Ahmad Fauzi Rahman"` → `"AF"`.
      - Jika 1 kata: 2 huruf pertama (uppercase), mis. `"Budi"` → `"BU"`.
      - Jika kosong: `"PS"` (Peserta).
  - `getStudentAvatarPalette(seed: string): { bgClass: string; textClass: string; rgb: [number, number, number]; borderRgb: [number, number, number] }`
    - Hash deterministik ringan dari `studentId` (fallback `fullName`).
    - Palet 6 warna kontras tinggi (emerald, indigo, sky, amber/orange, teal, violet) dengan pasangan kelas Tailwind (untuk web) dan nilai RGB (untuk `jsPDF`) sehingga tampilan web dan PDF 100% konsisten.

### A.2. Komponen Reusable `CbtStudentAvatar`
- **File baru:** `src/components/cbt/cbt-student-avatar.tsx`
- **Props:**
  - `fullName: string`
  - `seed?: string | null` (prioritas `studentId` agar warna stabil)
  - `avatarUrl?: string | null`
  - `size?: 'xs' | 'sm' | 'md' | 'lg'` (default `'sm'` = `w-9 h-9`, `'xs'` = `w-7 h-7` untuk ruang ujian, `'md'` = `w-11 h-11` / `w-12 h-12`, `'lg'` = `w-14 h-14` untuk kartu ujian / hasil)
  - `className?: string`
- **Perilaku:**
  - Selalu memakai `rounded-xl overflow-hidden shrink-0`.
  - Menyimpan state `imgFailed` (di-reset otomatis jika `avatarUrl` berubah).
  - Jika `avatarUrl && !imgFailed` → render `<img src={avatarUrl} alt={fullName} onError={() => setImgFailed(true)} className="w-full h-full object-cover" />`.
  - Jika kosong atau gagal muat → render kotak inisial dengan warna dari `getStudentAvatarPalette(seed || fullName)`.

### A.3. Backend: Sesi, Endpoint Gambar Binary & Payload Ringan
1. **Helper resolusi foto & parsing Data URL / URL:**
   - **File baru:** `src/lib/cbt/avatar-server.ts`
   - `resolveStudentAvatarSource(mainDb, studentId)` → mengambil `students.photo_url` dan `profile:profiles(avatar_url)` lalu mengembalikan `profile.avatar_url || student.photo_url || null`.
   - `buildAvatarImageResponse(rawAvatarUrl)` →
     - Jika `data:image/(jpeg|jpg|png|webp);base64,...` → decode ke `Buffer` dan kirim sebagai `NextResponse` binary dengan `Content-Type` sesuai + `Cache-Control: private, max-age=300`.
     - Jika URL HTTPS → fetch server-side (dengan validasi protokol & timeout) lalu stream binary, atau redirect aman jika perlu.
     - Jika kosong/tidak valid → return `404` (sehingga komponen `<img>` otomatis fallback ke inisial via `onError`, atau frontend tidak perlu fetch sama sekali bila `hasAvatar === false`).
2. **Update `src/lib/cbt/session.ts`:**
   - Tambah field pada `AuthenticatedCbtStudent`:
     - `hasAvatar: boolean`
     - `avatarUrl: string | null` (diisi `/api/cbt/student/avatar?v=<hashRingkas>` bila `hasAvatar === true`, atau `null` jika tidak ada foto — menjaga payload JSON sesi tetap kecil!).
   - Query `students` pada `getCurrentCbtStudent()` mengambil `id, full_name, nis, nisn, photo_url, profile:profiles(avatar_url)`.
3. **Endpoint gambar binary baru:**
   - `src/app/api/cbt/student/avatar/route.ts` (`GET`):
     - Memverifikasi sesi CBT siswa (`getCurrentCbtStudent()`).
     - Mengembalikan binary foto profil siswa yang sedang login.
   - `src/app/api/cbt/participants/avatar/route.ts` (`GET?studentId=...`):
     - Memverifikasi sesi portal (role staf CBT/admin, atau role `SISWA`/`ORANG_TUA` yang berhak atas `studentId` tersebut) — sehingga bisa dipakai oleh:
       - Cetak massal PDF di `/portal/cbt/peserta`
       - `CbtStudentExamCard` di `/portal/siswa/ujian`
       - `CbtStudentParentWidget` di portal siswa & orang tua
4. **Update API CBT lain:**
   - `src/app/api/cbt/student/attempt/route.ts`: sertakan `student_id`, `avatar_url` di objek `student` pada respons `GET/POST`.
   - `src/lib/cbt/exam-card-access.ts`: tambahkan `avatar_url: string | null` di `CbtStudentExamCardPayload` (gunakan endpoint `/api/cbt/student/avatar` atau `/api/cbt/participants/avatar?studentId=...` sesuai konteks).
   - `src/app/api/cbt/parent-summary/route.ts`: sertakan `studentId` & `avatarUrl` (via `/api/cbt/participants/avatar?studentId=...` bila punya foto).
   - `src/app/api/cbt/participants/route.ts`: sertakan flag ringan `has_avatar: boolean` (bukan Base64 mentah!) sehingga daftar peserta tetap ringan dan cetak massal tahu siswa mana yang perlu diambil fotonya.

### A.4. Integrasi UI Halaman CBT Siswa
1. **`src/app/cbt/page.tsx` (Dashboard CBT Siswa):**
   - Ganti kotak ikon `<Laptop>` di header kiri atas dengan `<CbtStudentAvatar fullName={student?.fullName || 'Peserta CBT'} seed={student?.studentId || student?.username} avatarUrl={student?.avatarUrl} size="sm" />`.
2. **`src/app/cbt/nilai/page.tsx` (Daftar Nilai CBT Saya):**
   - Simpan data `student` dari respons `/api/cbt/student/exams`.
   - Tampilkan chip identitas siswa (`CbtStudentAvatar` ukuran `xs`/`sm` + nama & kelas) di header atas berdampingan dengan judul/navigasi.
3. **`src/app/cbt/ujian/[examId]/page.tsx` (Ruang Ujian Aktif):**
   - Simpan `studentProfile` (`studentId`, `fullName`, `avatarUrl`) dari respons `/api/cbt/student/attempt`.
   - Tampilkan `CbtStudentAvatar` ukuran ringkas (`xs`, `w-7 h-7 sm:w-8 sm:h-8`, dengan ring halus `ring-1 ring-white/30`) di sisi kiri judul ujian pada sticky header atas (tooltip menampilkan nama lengkap & no. peserta).
4. **`src/app/cbt/hasil/[attemptId]/page.tsx` (Hasil Ujian CBT):**
   - Tampilkan chip `CbtStudentAvatar` + nama siswa di header atas (tetap tampil meski `policyHidden === true`).
   - Tampilkan `CbtStudentAvatar` ukuran `md`/`lg` di samping identitas siswa pada kartu ringkasan skor.
5. **`src/components/cbt/cbt-student-exam-card.tsx` (Kartu Ujian Web):**
   - Tampilkan `CbtStudentAvatar` ukuran `lg` (proporsi rapi di kiri/kanan kotak "Identitas Peserta").
   - Teruskan `avatar_url` & `student_id` ke `generateCbtExamCardsPdf()`.
6. **`src/components/portal/cbt/cbt-student-parent-widget.tsx` (Widget Portal Siswa/Ortu):**
   - Ganti ikon `<Laptop>` di header widget dengan `CbtStudentAvatar` siswa terkait.

### A.5. Pembaruan PDF Kartu Peserta (`src/lib/cbt/exam-card-pdf.ts` & `/portal/cbt/peserta`)
- Tambah field opsional pada `CbtCardStudent`:
  - `student_id?: string | null`
  - `avatar_url?: string | null`
- Helper client-side di `exam-card-pdf.ts`:
  - `preparePassportAvatarForPdf(url: string): Promise<string | null>`:
    - Fetch image (termasuk dari `/api/cbt/student/avatar` atau `/api/cbt/participants/avatar?studentId=...`), muat ke `Image`, lalu gambar ke `<canvas width="180" height="240">` dengan algoritma **center-cover crop** (rasio 3:4 pas foto, tidak gepeng) dan ekspor `canvas.toDataURL('image/jpeg', 0.85)`.
    - Concurrency limiter (maks. 5 request paralel) agar cetak massal ratusan siswa tetap cepat dan tidak membanjiri browser/server.
- Layout kartu A4 (92×88 mm):
  - Kolom teks identitas di kiri (`leftX` hingga lebar ~65 mm), dan kotak pas foto **15 × 20 mm** (`roundedRect`, radius 1.5 mm) di sisi kanan area identitas (`x + cardW - 18.5`, `y + 17.5`).
  - Jika foto berhasil dimuat → `doc.addImage(jpegDataUrl, 'JPEG', ...)`.
  - Jika tidak ada foto / gagal muat → gambar kotak rounded berwarna dari `getStudentAvatarPalette(st.student_id || st.full_name).rgb` dengan teks inisial putih tebal di tengah.
- Update `src/app/portal/cbt/peserta/page.tsx`:
  - Saat mencetak kartu massal, kirim `student_id` dan `avatar_url: p.has_avatar ? \`/api/cbt/participants/avatar?studentId=\${encodeURIComponent(p.student_id)}\` : null`.

---

## Bagian B — Rencana Teknis: Dokumen Kelulusan Alumni & Kontrol Akses

### B.1. Migrasi Database SQL
- **File baru:** `supabase/migrations/0069_alumni_graduation_documents.sql`
- Perubahan skema:
  1. Memperluas `CHECK` constraint `student_documents_document_type_check` pada tabel `student_documents` agar menerima 3 tipe baru:
     - `'SKL'`
     - `'IJAZAH'`
     - `'TRANSKRIP_NILAI'`
     *(Tetap mempertahankan seluruh tipe lama: `'KK'`, `'AKTA_KELAHIRAN'`, `'IJAZAH_MI_SD'`, `'IJAZAH_RA_TK'`, `'KTP_AYAH'`, `'KTP_IBU'`, `'KTP_WALI'`, `'KIP'`, `'BPJS_KIS'`, `'KKS'`, `'PKH'`, `'LAINNYA'`.)*
     *(Catatan: `idx_student_documents_unique_type` sudah otomatis menjamin maks. 1 dokumen aktif per `(student_id, document_type)` untuk semua tipe selain `'LAINNYA'`.)*
  2. Menambah kolom pada tabel `students`:
     ```sql
     ALTER TABLE students
       ADD COLUMN IF NOT EXISTS can_access_graduation_docs BOOLEAN NOT NULL DEFAULT FALSE;

     CREATE INDEX IF NOT EXISTS idx_students_alumni_doc_access
       ON students(status, graduation_year, can_access_graduation_docs)
       WHERE status = 'LULUS';
     ```

### B.2. Helper Domain & Keamanan Token Publik
- **File baru:** `src/lib/alumni/graduation-documents.ts`
- Isi utama:
  - `ALUMNI_GRADUATION_DOC_TYPES = ['SKL', 'IJAZAH', 'TRANSKRIP_NILAI'] as const`
  - `ALUMNI_GRADUATION_DOC_LABELS`:
    - `SKL`: `'Surat Keterangan Lulus (SKL)'`
    - `IJAZAH`: `'Ijazah Kelulusan'`
    - `TRANSKRIP_NILAI`: `'Transkrip Nilai'`
  - `ALUMNI_DOC_MANAGER_ROLES = ['SUPERADMIN', 'OPERATOR', 'KEPALA_TU', 'STAF_TU'] as const`
  - `normalizeAlumniIdentityText(value: string): string` → `value.trim().replace(/\s+/g, ' ').toLowerCase()`
  - `signAlumniPublicDocToken(studentId: string): { token: string; expiresAt: string }` (HMAC-SHA256, TTL 15 menit, memakai secret server seperti `ALUMNI_DOC_TOKEN_SECRET || CBT_SESSION_SECRET || SUPABASE_SERVICE_ROLE_KEY` via derived key `crypto.createHash('sha256')`).
  - `verifyAlumniPublicDocToken(token: string): { studentId: string; exp: number } | null` (menggunakan `crypto.timingSafeEqual`).

### B.3. Endpoint API Baru & Pembaruan API Eksisting

#### 1. API Admin/TU (Pengelola: `SUPERADMIN`, `OPERATOR`, `KEPALA_TU`, `STAF_TU`)
- **`src/app/api/sdm/alumni/documents/route.ts`**
  - `GET?studentId=<uuid>`: mengambil daftar dokumen kelulusan (`SKL`, `IJAZAH`, `TRANSKRIP_NILAI`) + status `can_access_graduation_docs` milik alumni tersebut.
  - `POST` (`multipart/form-data`): unggah/ganti file (`student_id`, `document_type`, `document_number?`, `file`).
    - Validasi role (`ALUMNI_DOC_MANAGER_ROLES`), validasi `student.status === 'LULUS'`, validasi MIME (`PDF/JPG/PNG/WEBP`) & ukuran maks. **5 MB**.
    - Upload ke Cloudflare R2 atau Supabase Storage (mengikuti pola `src/app/api/sdm/documents/route.ts`).
    - Upsert ke `student_documents` dengan `verification_status = 'TERVERIFIKASI'`, `uploaded_by = session.userId`.
  - `DELETE?id=<uuid>`: hapus dokumen kelulusan tertentu (validasi role & tipe dokumen kelulusan).
- **`src/app/api/sdm/alumni/documents/access/route.ts`**
  - `PATCH`: mengatur `students.can_access_graduation_docs` (validasi role `ALUMNI_DOC_MANAGER_ROLES`).
  - Mendukung 3 mode payload (tervalidasi Zod):
    1. **Satuan:** `{ mode: 'SINGLE', student_id: uuid, allowed: boolean }`
    2. **Massal (terpilih):** `{ mode: 'BULK_IDS', student_ids: uuid[], allowed: boolean }`
    3. **Massal (per angkatan):** `{ mode: 'BY_YEAR', graduation_year: number, allowed: boolean }`
  - Hanya memperbarui baris dengan `status = 'LULUS'` dan mengembalikan jumlah alumni yang diperbarui.
- **Update `src/app/api/sdm/route.ts` (`scope=alumni`):**
  - Sertakan `can_access_graduation_docs` pada `alumniStudents` dan ringkasan `graduation_docs` (`{ SKL: boolean, IJAZAH: boolean, TRANSKRIP_NILAI: boolean }`) agar tabel Daftar Lulusan bisa menampilkan status kelengkapan & toggle akses secara instan.
- **Update `src/app/api/sdm/documents/route.ts`:**
  - Pastikan handler upload/hapus `student_documents` di halaman detail alumni (`/portal/sdm/alumni/[id]`) juga mengizinkan 3 tipe baru (`SKL`, `IJAZAH`, `TRANSKRIP_NILAI`) dan menegakkan role `ALUMNI_DOC_MANAGER_ROLES` untuk tipe kelulusan tersebut.

#### 2. API Portal Peran Alumni (Login)
- **`src/app/api/layanan/alumni/documents/route.ts`** (`GET`):
  - Membutuhkan login (`ALUMNI`, atau staf pengelola untuk pratinjau).
  - Menautkan akun ke `students` (`status = 'LULUS'`) melalui `students.profile_id === session.userId`, atau fallback `alumni_tracers.claimed_by_user_id === session.userId` (yang memiliki `student_id`).
  - Mengembalikan:
    - `linked`: apakah akun sudah tertaut ke data lulusan
    - `canAccess`: nilai `can_access_graduation_docs`
    - `student`: ringkasan nama, tahun lulus, NIS/NISN
    - `documents`: daftar dokumen (`SKL`, `IJAZAH`, `TRANSKRIP_NILAI`) — **hanya dikembalikan jika `canAccess === true`**.
- **`src/app/api/layanan/alumni/documents/file/route.ts`** (`GET?id=<docId>&download=1`):
  - Memverifikasi login alumni, kepemilikan `student_id`, tipe dokumen kelulusan, **dan `can_access_graduation_docs === true`**.
  - Menyalurkan file melalui `proxyStoredFile()` (`src/lib/storage/safe-file-proxy.ts`) dengan dukungan mode preview (`inline`) dan unduh (`attachment`).

#### 3. API Halaman Publik `/alumni` (Tanpa Login + Validasi)
- **`src/app/api/public/alumni/documents/verify/route.ts`** (`POST`):
  - **Rate limit ketat per IP** (menggunakan `enforceProxyRateLimit`, mis. maks. 10 percobaan / 10 menit).
  - Validasi **SmartCaptcha** (`verifyCaptchaToken`).
  - Validasi Zod input: `full_name` (min 2 karakter), `birth_date` (`YYYY-MM-DD`), `mother_name` (min 2 karakter).
  - Query `students` dengan `status = 'LULUS'` dan `birth_date = input.birth_date` (narrowing cepat via tanggal lahir), lalu filter exact normalized match pada `full_name` DAN `mother_name` (wajib keduanya non-kosong di DB).
  - Keamanan & privasi:
    - Jika tidak ada yang cocok, data `birth_date`/`mother_name` kosong di DB, atau terdeteksi >1 kecocokan ambigu → balas `404` dengan pesan seragam: *"Data tidak sesuai dengan catatan madrasah atau data induk belum lengkap. Pastikan Nama Lengkap, Tanggal Lahir, dan Nama Ibu Kandung sesuai ijazah, atau hubungi Tata Usaha."*
    - Jika cocok persis 1 alumni tetapi `can_access_graduation_docs === false` → balas `200` dengan `{ verified: true, accessAllowed: false, message: 'Akses lihat & unduh dokumen kelulusan Anda belum dibuka oleh Tata Usaha/Admin. Silakan hubungi Tata Usaha madrasah.' }` (tanpa mengembalikan daftar file maupun token).
    - Jika cocok & `can_access_graduation_docs === true` → terbitkan `token` HMAC (berlaku 15 menit) dan kembalikan `{ verified: true, accessAllowed: true, token, expiresAt, student: { full_name, graduation_year }, documents: [...] }`.
- **`src/app/api/public/alumni/documents/file/route.ts`** (`GET?id=<docId>&token=<hmac>&download=1`):
  - Rate limit + verifikasi `verifyAlumniPublicDocToken(token)`.
  - Cek ulang di DB bahwa dokumen milik `token.studentId`, bertipe `SKL | IJAZAH | TRANSKRIP_NILAI`, dan `students.can_access_graduation_docs === true` (sehingga jika admin mencabut izin saat token masih aktif, akses langsung terhenti seketika!).
  - Streaming file melalui `proxyStoredFile()` (URL mentah storage tidak pernah terekspos ke publik).

### B.4. Integrasi UI Modul Alumni
1. **Admin — Tabel Daftar Lulusan (`src/components/portal/sdm/alumni/lulusan-section.tsx` & `alumni-workspace.tsx`):**
   - Tambah filter dropdown **Tahun Lulus (Angkatan)**.
   - Tambah kolom **Dokumen Kelulusan** (badge status `SKL`, `Ijazah`, `Transkrip`) + tombol **"Kelola Dokumen"** yang membuka **Modal Kelola Dokumen Kelulusan** (unggah/ganti/preview/unduh/hapus 3 jenis dokumen + toggle izin akses alumni tersebut).
   - Tambah kolom **Akses Alumni** dengan switch toggle satuan (khusus peran `SUPERADMIN`, `OPERATOR`, `KEPALA_TU`, `STAF_TU`).
   - Tambah **Checkbox pilih banyak** di tiap baris + toolbar **Aksi Massal**:
     - *"Buka Akses Terpilih (N)"* / *"Kunci Akses Terpilih (N)"*
     - *"Buka Akses Angkatan [Tahun]"* / *"Kunci Akses Angkatan [Tahun]"*
2. **Admin — Halaman Detail Alumni (`src/app/portal/sdm/alumni/[id]/page.tsx`):**
   - Perbarui `ALUMNI_DOC_OPTIONS` agar menyertakan `SKL`, `IJAZAH`, dan `TRANSKRIP_NILAI` secara eksplisit di bagian atas.
   - Tampilkan kartu kontrol toggle **"Izin Akses Dokumen Kelulusan Alumni"** di halaman detail.
3. **Portal Peran Alumni (`src/app/portal/layanan/alumni/page.tsx`):**
   - Tambah section **"Dokumen Kelulusan Saya (SKL, Ijazah, Transkrip Nilai)"**:
     - Jika belum tertaut data lulusan → tampilkan petunjuk untuk menggunakan fitur *Klaim Data Alumni* atau menghubungi Tata Usaha.
     - Jika `canAccess === false` → tampilkan banner info ramah (ikon gembok) bahwa akses dokumen belum dibuka oleh Tata Usaha.
     - Jika `canAccess === true` → tampilkan 3 kartu dokumen (SKL, Ijazah, Transkrip Nilai) dengan status tersedia/belum diunggah, tombol **Lihat (Preview)** dan **Unduh**.
4. **Halaman Publik Alumni (`src/components/alumni/alumni-client.tsx`):**
   - Tambah section/panel **"Akses & Unduh Dokumen Kelulusan"** (SKL, Ijazah, Transkrip Nilai) yang rapi dan mudah ditemukan:
     - Form verifikasi: **Nama Lengkap**, **Tanggal Lahir**, **Nama Ibu Kandung**, dan **SmartCaptcha**.
     - Setelah verifikasi berhasil & izin terbuka: tampilkan banner identitas ringkas + timer/keterangan sesi sementara (15 menit) + 3 kartu dokumen dengan tombol **Lihat** dan **Unduh**, serta tombol **"Tutup / Keluar Sesi"** untuk menghapus token dari state memori browser.
     - Jika izin masih terkunci: tampilkan kotak informasi ramah untuk menghubungi Tata Usaha.

---

## Tahapan Eksekusi Terukur

| Fase | Ruang Lingkup | Deliverable Utama |
|---|---|---|
| **Fase 1** | Fondasi CBT Avatar | `src/lib/cbt/student-avatar.ts`, `src/lib/cbt/avatar-server.ts`, `src/components/cbt/cbt-student-avatar.tsx`, update `session.ts`, endpoint `/api/cbt/student/avatar` & `/api/cbt/participants/avatar` |
| **Fase 2** | UI CBT Siswa & PDF Kartu Peserta | Update `/cbt`, `/cbt/nilai`, `/cbt/ujian/[examId]`, `/cbt/hasil/[attemptId]`, `CbtStudentExamCard`, `CbtStudentParentWidget`, `exam-card-pdf.ts`, `/portal/cbt/peserta`, dan API terkait |
| **Fase 3** | Fondasi DB & API Dokumen Alumni | Migrasi `0069_alumni_graduation_documents.sql`, `src/lib/alumni/graduation-documents.ts`, API Admin (`/api/sdm/alumni/documents`, `/access`), API Portal (`/api/layanan/alumni/documents`, `/file`), API Publik (`/api/public/alumni/documents/verify`, `/file`) |
| **Fase 4** | UI Admin Kelola Dokumen & Akses | Modal kelola dokumen, indikator kelengkapan, toggle satuan, checkbox & aksi massal per terpilih / per angkatan di `/portal/sdm/alumni`, plus update `/portal/sdm/alumni/[id]` |
| **Fase 5** | UI Portal Alumni & Halaman Publik | Section "Dokumen Kelulusan Saya" di `/portal/layanan/alumni` dan section "Akses & Unduh Dokumen Kelulusan" terverifikasi di `/alumni` |
| **Fase 6** | Pengujian & Verifikasi Akhir | Unit test helper (inisial, warna deterministik, normalisasi identitas, token HMAC), `tsc --noEmit`, `npm run build`, dan audit keamanan/regresi |

---

## Checklist Pengujian & Verifikasi

### Automated Verification
- Unit test baru untuk:
  - `getStudentInitials` (nama 1 kata, 2 kata, 3+ kata, spasi berlebih, kosong).
  - `getStudentAvatarPalette` (konsistensi deterministik web & RGB PDF).
  - `normalizeAlumniIdentityText` & `signAlumniPublicDocToken` / `verifyAlumniPublicDocToken` (valid, tampered, expired).
- `npx tsc --noEmit` — bebas error tipe TypeScript.
- `npm run build` — build produksi Next.js/Turbopack lulus tanpa error.

### Manual & Security Verification Checklist
- [ ] **CBT Avatar:** Siswa dengan foto profil menampilkan foto di `/cbt`, `/cbt/nilai`, `/cbt/ujian/[examId]`, `/cbt/hasil/[attemptId]`, `CbtStudentExamCard`, `CbtStudentParentWidget`, dan PDF kartu ujian; siswa tanpa foto (atau foto rusak) otomatis fallback ke inisial 2 huruf + warna variatif stabil.
- [ ] **CBT PDF Cetak Massal:** Cetak kartu peserta dari `/portal/cbt/peserta` berjalan lancar tanpa membebani payload JSON dan pas foto di PDF tidak gepeng.
- [ ] **Migrasi SQL:** Jalankan `supabase/migrations/0069_alumni_graduation_documents.sql` di Supabase.
- [ ] **Admin Dokumen Alumni:** `SUPERADMIN`/`OPERATOR`/`KEPALA_TU`/`STAF_TU` bisa unggah/ganti/hapus SKL, Ijazah, Transkrip Nilai serta toggle akses satuan, massal terpilih, dan massal per angkatan; peran di luar 4 peran tersebut ditolak (`403`).
- [ ] **Portal Alumni:** Saat terkunci tampil pesan ramah & endpoint file menolak (`403`); saat dibuka alumni bisa preview & unduh dokumen miliknya saja.
- [ ] **Publik `/alumni`:** Verifikasi gagal jika Nama/Tanggal Lahir/Nama Ibu salah atau kosong di DB; saat izin terkunci tidak mengembalikan token/file; saat izin dibuka bisa preview & unduh via proxy bertoken; jika admin mencabut izin, token aktif langsung ditolak (`403`).
