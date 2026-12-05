# Rancangan Pengayaan Modul CMS (Berita & Artikel Jurnalistik) dan Alumni / Tracer Study Multi-Jenjang

Dokumen ini merangkum rancangan lengkap pengayaan dua modul yang saling terhubung di **SIMMS**:
1. **Modul CMS Berita & Artikel (*Newsroom* Ekstrakurikuler Jurnalistik)** dengan alur kurasi berlapis (*two-tier approval*), penulisan kolaboratif tim, dan tata kelola pasca-terbit.
2. **Modul Alumni & Tracer Study Multi-Jenjang** yang adaptif mengikuti jenjang lembaga (**MI/SD, MTs/SMP, MA/SMA/SMK/MAK**), dilengkapi moderasi publik, pelacakan riwayat bertahap, survei mutu lulusan (EDM/Akreditasi), serta integrasi langsung dengan liputan Jurnalistik.

---

## Bagian I — Pengayaan Modul CMS (Berita & Artikel Jurnalistik)

### 1. Kondisi Awal & Tujuan
Saat ini tabel `posts` dan endpoint [src/app/api/cms/posts/route.ts](file:///e:/SIMMS/src/app/api/cms/posts/route.ts) hanya mendukung status `DRAFT | PUBLISHED | ARCHIVED` dan dikelola penuh oleh `PERMISSIONS.CMS_MANAGE` (`SUPERADMIN`, `OPERATOR`, `WAKA_HUMAS`, `KEPALA_TU`) di [src/lib/auth/rbac.ts](file:///e:/SIMMS/src/lib/auth/rbac.ts).

Pengayaan ini membuka ruang redaksi bagi **siswa anggota ekstrakurikuler Jurnalistik** dan **Pembina Ekstrakurikuler Jurnalistik** tanpa mengurangi kontrol kualitas dan keamanan informasi madrasah/sekolah.

### 2. Identifikasi Ekskul Jurnalistik & Otorisasi Dinamis
* **Penanda Khusus Ekskul (`extracurriculars`):**
  * Tambah kolom `is_journalism BOOLEAN NOT NULL DEFAULT false` (atau `cms_access BOOLEAN NOT NULL DEFAULT false`) pada tabel `extracurriculars`, yang dikelola di [src/app/portal/layanan/ekstrakurikuler/page.tsx](file:///e:/SIMMS/src/app/portal/layanan/ekstrakurikuler/page.tsx).
  * Otorisasi CMS tidak bergantung pada pencocokan teks nama ekskul.
* **Hak Akses Dinamis:**
  * **Siswa Jurnalistik (`SISWA`):** Hanya siswa yang tercatat aktif sebagai anggota pada ekstrakurikuler dengan `is_journalism = true` yang mendapat akses ke menu/API CMS Berita & Artikel.
  * **Pembina Jurnalistik (`PEMBINA_EKSTRAKURIKULER`):** Hanya pembina (`coach_teacher_id`) pada ekskul dengan `is_journalism = true` yang mendapat akses kurator tingkat 1.
  * **Waka Humas / Admin (`CMS_MANAGE`):** Memegang otoritas kurator tingkat 2 dan persetujuan final terbit/arsip.
* **Pembatasan Kategori untuk Siswa:**
  * Siswa hanya dapat membuat kategori `BERITA`, `ARTIKEL`, dan `KARYA_SISWA`.
  * Kategori `PENGUMUMAN` resmi madrasah dan `KARYA_GURU` tetap dibatasi untuk Pembina Jurnalistik dan `CMS_MANAGE`.

### 3. Manajemen Tim Penulis (*Hybrid*: Tim Tetap & Tim Per-Artikel)
* **Tim Tetap Redaksi (Preset oleh Pembina di Menu Ekstrakurikuler):**
  * Tabel baru `extracurricular_teams`: `id`, `extracurricular_id`, `name` (mis. *Tim Redaksi A*), `leader_student_id`, `is_active`, `created_at`.
  * Tabel baru `extracurricular_team_members`: `id`, `team_id`, `student_id`, `role` (`LEADER` | `MEMBER`).
* **Kolaborator Per-Artikel (`post_collaborators`):**
  * Saat membuat draf di [src/app/portal/cms/berita/page.tsx](file:///e:/SIMMS/src/app/portal/cms/berita/page.tsx), siswa dapat memilih salah satu dari 3 mode:
    1. **Individu:** Pembuat otomatis menjadi penulis tunggal (`LEADER`).
    2. **Tim Tetap:** Memilih preset tim dari daftar tim ekskul Jurnalistik (otomatis mengisi `LEADER` dan `MEMBER`).
    3. **Tim Kustom Per-Artikel:** Pembuat otomatis menjadi `LEADER`, lalu memilih rekan sesama anggota ekskul Jurnalistik sebagai `MEMBER`.
  * Kolom `post_collaborators`: `id`, `post_id`, `user_id`, `student_id`, `role` (`LEADER` | `MEMBER`), `created_at`.
  * **Visibilitas Draf:** Siswa biasa hanya melihat daftar draf miliknya sendiri atau draf tim di mana ia terdaftar pada `post_collaborators`.

### 4. Alur Kerja Redaksi Berlapis (*Two-Tier Approval*)
Status pada tabel `posts` diperluas menjadi:
1. `DRAFT`
2. `PENDING_COACH_REVIEW` *(Menunggu Kurasi Pembina)*
3. `PENDING_HUMAS_REVIEW` *(Menunggu Persetujuan Waka Humas/Admin)*
4. `REVISION_REQUESTED` *(Perlu Revisi)*
5. `PUBLISHED` *(Terbit Publik)*
6. `PENDING_COACH_ARCHIVE` *(Pengajuan Arsip — Menunggu Pembina)*
7. `PENDING_HUMAS_ARCHIVE` *(Pengajuan Arsip — Menunggu Waka Humas/Admin)*
8. `ARCHIVED` *(Diarsipkan)*

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> PENDING_COACH_REVIEW : Ajukan Kurasi (Ketua Tim / Penulis Tunggal)
    PENDING_COACH_REVIEW --> DRAFT : Batalkan Ajuan (< 15 menit)
    PENDING_COACH_REVIEW --> REVISION_REQUESTED : Pembina Minta Revisi
    PENDING_COACH_REVIEW --> PENDING_HUMAS_REVIEW : Pembina Setujui
    PENDING_HUMAS_REVIEW --> REVISION_REQUESTED : Humas/Admin Minta Revisi
    PENDING_HUMAS_REVIEW --> PUBLISHED : Humas/Admin Terbitkan
    REVISION_REQUESTED --> PENDING_COACH_REVIEW : Ajukan Ulang (Ketua Tim / Penulis Tunggal)
    PUBLISHED --> PENDING_COACH_ARCHIVE : Ajukan Arsip (Ketua Tim / Penulis Tunggal)
    PENDING_COACH_ARCHIVE --> PUBLISHED : Pembina Tolak Arsip
    PENDING_COACH_ARCHIVE --> PENDING_HUMAS_ARCHIVE : Pembina Setujui Arsip
    PENDING_HUMAS_ARCHIVE --> PUBLISHED : Humas/Admin Tolak Arsip
    PENDING_HUMAS_ARCHIVE --> ARCHIVED : Humas/Admin Setujui Arsip
```

#### Aturan Kunci Operasional
* **Kunci Edit Saat Kurasi:** Selama status `PENDING_COACH_REVIEW` atau `PENDING_HUMAS_REVIEW`, form edit dikunci (*read-only*) bagi siswa dan tim penulis agar isi naskah tidak berubah di tengah proses kurasi.
* **Grace Period 15 Menit Pembatalan Ajuan:**
  * Saat tombol **"Ajukan Kurasi"** diklik, sistem mencatat `submitted_at = NOW()`.
  * Selama status masih `PENDING_COACH_REVIEW` dan `NOW() - submitted_at < 15 menit`, Ketua Tim (atau penulis tunggal) dapat mengklik **"Batalkan Ajuan Kurasi"** untuk mengembalikan status ke `DRAFT`.
  * Jika sudah `>= 15 menit` atau Pembina sudah memproses naskah, tombol batalkan ajuan otomatis nonaktif (*disabled*). Validasi wajib ditegakkan di backend API, bukan hanya UI.
* **Alur Revisi dari Waka Humas/Admin:**
  * Jika Humas/Admin meminta revisi pada tahap `PENDING_HUMAS_REVIEW`, status langsung kembali ke `REVISION_REQUESTED` milik tim siswa disertai `review_notes`. Pembina Jurnalistik menerima notifikasi dan tetap dapat memantau perbaikannya; pengajuan ulang tetap melewati Pembina (`PENDING_COACH_REVIEW` -> `PENDING_HUMAS_REVIEW`).
* **Pengajuan Arsip Pasca-Terbit:**
  * Artikel berstatus `PUBLISHED` bersifat *read-only* bagi siswa (tidak bisa edit/hapus).
  * Ketua Tim / penulis tunggal dapat mengajukan permohonan arsip dengan mengisi `archive_reason`.
  * Persetujuan berlangsung berjenjang (`PENDING_COACH_ARCHIVE` -> `PENDING_HUMAS_ARCHIVE` -> `ARCHIVED`). Selama menunggu keputusan, artikel tetap tayang di publik. Jika ditolak di salah satu tingkat, status kembali ke `PUBLISHED` dengan catatan penolakan.

### 5. Perubahan Skema Tabel `posts` & Jejak Audit
* **Tambahan Kolom di `posts`:**
  * `author_user_id UUID NULL`
  * `extracurricular_id UUID NULL`
  * `team_id UUID NULL`
  * `submitted_at TIMESTAMPTZ NULL`
  * `coach_reviewed_by UUID NULL`, `coach_reviewed_at TIMESTAMPTZ NULL`
  * `humas_reviewed_by UUID NULL`, `humas_reviewed_at TIMESTAMPTZ NULL`
  * `review_notes TEXT NULL`
  * `archive_reason TEXT NULL`, `archive_requested_by UUID NULL`, `archive_requested_at TIMESTAMPTZ NULL`
  * `featured_alumni_id UUID NULL` *(opsional — tautan ke profil alumni yang diliput, lihat Bagian III)*
  * *(Fase 2)* `tags TEXT[]`, `is_featured BOOLEAN DEFAULT false`, `scheduled_publish_at TIMESTAMPTZ NULL`
* **Tabel Baru `post_review_logs`:**
  * `id`, `post_id`, `actor_user_id`, `actor_role_label`, `from_status`, `to_status`, `notes`, `created_at` untuk transparansi riwayat redaksi.

### 6. Tampilan Publik (`/berita`) & Notifikasi
* **Byline Lengkap di Halaman Publik:**
  * Menampilkan **seluruh nama anggota tim** dengan badge khusus untuk **Ketua Tim** (mis. badge `Ketua Tim`).
  * Menampilkan blok kredit **Kurator / Editor** yang berisi nama **Pembina Jurnalistik** (`coach_reviewed_by`) dan **Admin / Waka Humas** (`humas_reviewed_by`).
* **Notifikasi In-App:**
  * Pengajuan baru -> Pembina Jurnalistik.
  * Lolos Pembina -> Waka Humas / Admin (`CMS_MANAGE`).
  * Minta revisi (oleh Pembina atau Humas) -> seluruh `post_collaborators` + Pembina.
  * Terbit / Pengajuan arsip disetujui atau ditolak -> seluruh `post_collaborators` + Pembina.

---

## Bagian II — Pengayaan Modul Alumni & Tracer Study Multi-Jenjang

### 1. Kondisi Awal & Masalah Jenjang
Saat ini tabel `alumni_tracers` ([src/components/portal/sdm/alumni/types.ts](file:///e:/SIMMS/src/components/portal/sdm/alumni/types.ts) dan [src/app/api/public/alumni/route.ts](file:///e:/SIMMS/src/app/api/public/alumni/route.ts)) hanya menyediakan opsi `KULIAH`, `BEKERJA`, `WIRAUSAHA`, `PESANTREN`, `MENCARI_KERJA`, dan `LAINNYA`. Opsi ini kurang relevan untuk lembaga jenjang **MTs/SMP** maupun **MI/SD**.

### 2. Pengaturan Jenjang Lembaga Dinamis (`education_level`)
Tambahkan kolom `education_level` pada tabel `institution_settings` (dikelola di CMS Identitas & Profil Lembaga):
* Nilai yang didukung: `'MI' | 'SD' | 'MTS' | 'SMP' | 'MA' | 'SMA' | 'SMK' | 'MAK'`.
* Helper pemetaan kelompok jenjang:
  * **`DASAR` (`MI`, `SD`)**
  * **`MENENGAH_PERTAMA` (`MTS`, `SMP`)**
  * **`MENENGAH_ATAS` (`MA`, `SMA`, `SMK`, `MAK`)**

#### Opsi Aktivitas Lanjutan Adaptif per Jenjang
| Kelompok Jenjang | Pilihan `current_activity` yang Ditampilkan | Fokus Metrik Utama |
| :--- | :--- | :--- |
| **`DASAR`** (`MI` / `SD`) | `LANJUT_MTS`, `LANJUT_SMP`, `PESANTREN`, `KESETARAAN` (Paket B), `TIDAK_LANJUT`, `LAINNYA` | Angka Melanjutkan (%), Sebaran MTs/SMP/Pesantren Tujuan, Deteksi ATS |
| **`MENENGAH_PERTAMA`** (`MTS` / `SMP`) | `LANJUT_MA`, `LANJUT_SMA`, `LANJUT_SMK_MAK`, `PESANTREN`, `KESETARAAN` (Paket C), `TIDAK_LANJUT`, `BEKERJA`, `LAINNYA` | Angka Melanjutkan (%), Sebaran MA/SMA/SMK/Pesantren, Jalur Masuk (Prestasi/Zonasi/Beasiswa), Deteksi ATS |
| **`MENENGAH_ATAS`** (`MA` / `SMA` / `SMK` / `MAK`) | `KULIAH`, `BEKERJA`, `WIRAUSAHA`, `PESANTREN`, `MENCARI_KERJA`, `LAINNYA` | Serapan PTN/PTS, Serapan Kerja/Wirausaha, Pesantren |

> [!NOTE]
> Validasi backend API menerima seluruh enum gabungan di atas agar data historis tetap valid jika jenjang atau profil lembaga diperbarui, sementara UI form dan ringkasan statistik menyesuaikan `education_level` aktif.

### 3. Moderasi Publik, Privasi, & Detail Tracer
* **Moderasi Data Publik (`PENDING_VERIFICATION`):**
  * Setiap pengisian form tracer dari halaman publik `/alumni` (non-login) otomatis berstatus `verification_status = 'PENDING_VERIFICATION'`.
  * Operator, Waka Humas, atau Guru BK memverifikasi data (cocokkan dengan data lulusan / NISN jika ada) menjadi `APPROVED` atau `REJECTED`.
  * Hanya data berstatus `APPROVED` dan `is_public_consent = true` yang tampil di etalase publik `/alumni`.
  * Data sensitif (`phone`, `email`, `nisn`) **tidak pernah** dikembalikan oleh endpoint `/api/public/alumni`.
* **Field Tambahan di `alumni_tracers`:**
  * `entry_pathway`: `'PRESTASI' | 'ZONASI_DOMISILI' | 'AFIRMASI' | 'TES_MANDIRI' | 'BEASISWA' | 'LAINNYA' | NULL` (sangat penting untuk MTs/SMP dan jalur SNBP/SNBT pada MA/SMA).
  * `verification_status`: `'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED'` (default `'APPROVED'` jika diinput oleh staf/operator di portal, `'PENDING_VERIFICATION'` jika dari publik).
  * `verified_by`, `verified_at`, `verification_notes`.
  * `is_public_consent BOOLEAN DEFAULT true`: persetujuan alumni agar profil & testimoninya tampil di halaman publik.
  * `feedback_rating SMALLINT NULL` (1–5) & `feedback_notes TEXT NULL`: umpan balik alumni terhadap bekal akademik, keagamaan/ibadah, dan karakter dari madrasah (bahan **EDM & Akreditasi**).

### 4. Riwayat Multi-Tahap (*Alumni Timeline*)
* **Tabel Baru `alumni_histories`:**
  * `id`, `alumni_tracer_id` (atau `student_id`), `stage_label` (mis. *Jenjang Menengah Atas*, *Perguruan Tinggi*, *Dunia Kerja*), `activity_type`, `institution_or_company`, `major_or_position`, `entry_pathway`, `city`, `start_year`, `end_year`, `is_current`, `created_at`.
  * **Manfaat:** Alumni MTs angkatan 2020 yang dulunya lanjut ke MAN 1 dan kini kuliah di UIN tetap memiliki rekam jejak lengkap di kedua tahap, tanpa menimpa data kelulusan awalnya.

### 5. Pengayaan Nilai Guna bagi Semua Pemangku Kepentingan
1. **Madrasah (Kepala, Waka, Humas, Tim Akreditasi/EDM):**
   * **Dashboard Angka Melanjutkan & Deteksi Dini ATS:** Persentase lulusan yang melanjutkan studi per angkatan dan penandaan khusus untuk status `TIDAK_LANJUT`.
   * **Top 10 Sekolah / Pesantren / Kampus Tujuan** dan grafik jalur masuk (Prestasi, Beasiswa, Tes, Zonasi).
   * **Rekap Survei Kepuasan Alumni** & ekspor Excel/PDF siap pakai untuk laporan EMIS/Dapodik dan Akreditasi.
2. **Guru BK & Wali Kelas:**
   * **Direktori Referensi Studi Lanjut:** Guru BK dapat memfilter alumni berdasarkan sekolah/kampus tujuan dan jalur masuk untuk bahan bimbingan siswa kelas akhir (IX atau XII).
3. **Siswa Aktif:**
   * **Etalase Inspirasi & Kiat Lolos:** Siswa dapat melihat profil alumni yang sukses masuk sekolah/kampus impian beserta testimoni/tipsnya.
4. **Alumni:**
   * **Klaim & Pembaruan Profil Mandiri:** Akun role `ALUMNI` dapat menautkan akunnya dengan data lulusan (`NISN` + tahun lulus) untuk memperbarui aktivitas terbarunya sendiri.
   * **Papan Info Alumni & Beasiswa/Reuni *(Fase 2)*:** Daftar agenda temu alumni dan info beasiswa/lowongan yang dikurasi admin/humas.
5. **Masyarakat Umum & Calon Wali Murid (PPDB):**
   * **Etalase Transparansi Mutu Lulusan (`/alumni`):** Menampilkan statistik sebaran lulusan yang adaptif sesuai jenjang madrasah (mis. untuk MTs: *"97% Lulusan Melanjutkan ke MA/SMA/SMK/Pesantren"*) sebagai bukti nyata kualitas pendidikan bagi calon pendaftar PPDB.

---

## Bagian III — Sinergi Lintas Modul (CMS Jurnalistik × Alumni)

Menghubungkan **Ekskul Jurnalistik** dengan **Modul Alumni** agar konten web madrasah semakin hidup:
* **Rubrik / Tautan "Sosok Alumni Inspiratif":**
  * Pada form CMS Berita & Artikel, penulis/kurator dapat memilih opsional `featured_alumni_id` (diambil dari daftar `alumni_tracers` yang `APPROVED` dan `is_public_consent = true`).
  * Di halaman baca berita publik (`/berita/[slug]`), sistem otomatis menampilkan kartu profil ringkas alumni tersebut (nama, angkatan, sekolah/kampus/profesi saat ini).
  * Sebaliknya, di direktori publik `/alumni`, alumni yang pernah diliput memiliki badge tautan **"Baca Liputan Jurnalistik"** menuju artikel terkait.

---

## Bagian IV — Peta Jalan Implementasi Bertahap

### Fase 1 — Fondasi Skema, Otorisasi, & Alur Inti (Prioritas Utama)
1. **Migrasi Database (Supabase SQL):**
   * `institution_settings`: tambah `education_level`.
   * `extracurriculars`: tambah `is_journalism`.
   * Tabel baru: `extracurricular_teams`, `extracurricular_team_members`, `post_collaborators`, `post_review_logs`, `alumni_histories`.
   * `posts`: tambah kolom author, ekskul, tim, status workflow 8 tahap, `submitted_at`, review/archive metadata, dan `featured_alumni_id`.
   * `alumni_tracers`: tambah `entry_pathway`, `verification_status`, `verified_by`, `verified_at`, `is_public_consent`, `feedback_rating`, `feedback_notes`, serta perluasan enum `current_activity`.
2. **Backend & RBAC:**
   * Helper otorisasi dinamis ekskul Jurnalistik (cek anggota aktif & pembina pada ekskul `is_journalism = true`).
   * Perbarui `/api/cms/posts` untuk workflow 2 tingkat, kunci edit saat review, validasi server *grace period* 15 menit, pengajuan arsip berjenjang, dan notifikasi in-app.
   * Perbarui `/api/layanan/alumni` & `/api/public/alumni` untuk filter `APPROVED` + `is_public_consent`, proteksi PII, dukungan jenjang dinamis, dan endpoint moderasi verifikasi.
3. **UI Portal & Halaman Publik:**
   * Menu Ekskul: toggle `is_journalism` + CRUD Tim Tetap Redaksi.
   * Portal CMS Berita: badge status redaksi, pemilih mode tim, tombol ajukan/batalkan (< 15 menit), panel catatan revisi, modal pengajuan arsip, dan antrean kurasi Pembina/Humas.
   * Halaman Publik `/berita`: tampilan byline seluruh anggota tim (badge Ketua Tim) + nama Kurator Pembina & Penyetuju Admin/Humas.
   * Portal & Publik Alumni: form adaptif jenjang lembaga, tab antrean verifikasi `PENDING_VERIFICATION`, dan statistik publik adaptif jenjang.

### Fase 2 — Analitik Lanjutan, Timeline, & Sinergi Jurnalistik
1. **UI Riwayat Multi-Tahap (`alumni_histories`)** pada detail profil alumni & klaim mandiri oleh role `ALUMNI`.
2. **Dashboard Analitik Mutu & EDM:** *Top 10 Tujuan*, deteksi ATS, rekap `feedback_rating` alumni, dan ekspor Excel/PDF.
3. **Integrasi `featured_alumni_id`** antara CMS Berita & Artikel dan Direktori Alumni.

### Fase 3 — Pengayaan Tambahan (Opsional)
1. Penjadwalan terbit otomatis (*Scheduled Publish*), *Featured/Headline* artikel, dan tag/rubrik CMS.
2. Papan Info Reuni, Beasiswa, & Jejaring Alumni terkurasi.
