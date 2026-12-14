# Rencana Implementasi Upgrade Modul Koperasi

**Lightbox Foto & Multi-Foto Produk, Verifikasi QR (`/verifikasi`) & TTE Langsung, serta Redesain Kartu Anggota 2 Sisi (PNG)**

- **Tanggal Rencana:** 14 Desember 2026
- **Status:** Selesai Implementasi (Fase 1–6 Selesai; Menunggu Eksekusi 2 Migrasi SQL DB-5 & QA Manual)
- **Modul Terdampak:** Modul Koperasi (`DB5` + `R2 Koperasi`), Komponen Shared UI (`PhotoLightbox`), Halaman Publik `/verifikasi`, dan *Thin Wrapper* eVoting (kompatibilitas mundur).

---

## 1. Ringkasan Eksekutif

Dokumen ini merinci rencana implementasi terarah, terukur, dan sistematis untuk tiga peningkatan besar pada Modul Koperasi:

1. **Pilar 1 — Lightbox Foto & Multi-Foto Produk:**
   - Mengekstrak lightbox eVoting menjadi komponen bersama `PhotoLightbox` dengan tambahan tombol **Unduh** (`fetch → Blob`) dan **Buka di tab baru** (terpisah di desktop, *drop-up dropdown* di mobile), klik kanan normal, ikon zoom selalu terlihat samar di mobile, serta integrasi bukti pembayaran (gambar → Lightbox, `.pdf` → tab baru).
   - Menambahkan dukungan **multi-foto produk hingga 8 foto** (maks. 5 MB JPG/PNG/WebP) lengkap dengan kolom DB5 `image_keys`, pengelolaan urutan di form admin, dan strip thumbnail di Modal Detail produk.
2. **Pilar 2 — Verifikasi QR (`/verifikasi`) & TTE Langsung Dokumen Koperasi:**
   - Menambahkan verifikasi keabsahan ke halaman publik `/verifikasi` untuk seluruh dokumen Koperasi: **Kartu Anggota**, **Surat Perjanjian Cicilan 0% (PDF)**, dan **4 Laporan Keuangan & Operasional (PDF: Ringkasan, Simpanan, Transaksi, Cicilan)**.
   - Menambahkan fitur **Bubuhi TTE Langsung** (mandiri di DB5 Koperasi) bagi pengurus berizin `approve_cicilan` / `lihat_laporan`, pemilihan penandatangan (Pengurus Koperasi / Pejabat SIMMS), verifikasi keamanan via **Passphrase TTE / Password akun login**, stempel QR berlogo Koperasi otomatis pada blok tanda tangan, fitur **Cabut / Revoke** beserta alasan pencabutan, serta unduh PDF publik di `/verifikasi` khusus 4 dokumen laporan.
3. **Pilar 3 — Redesain Kartu Anggota Koperasi 2 Sisi & Engine Unduh PNG:**
   - Meredesain Kartu Anggota Koperasi menjadi **Landscape 2 Sisi (Depan & Belakang)** bertema **Emerald Executive** dengan standar dimensi kartu ID CR80 (`1012 × 638 px`, 300 DPI) menggunakan **Native HTML5 Canvas 2D Engine**.
   - Mengganti `window.print()` sepenuhnya menjadi 3 tombol unduh PNG (`Unduh Depan`, `Unduh Belakang`, `Unduh Lengkap`), mewajibkan foto profil sebelum unduh, dan menyediakan akses lihat/unduh kartu bagi anggota (`ProfileSection`) maupun admin (`AdminMembersSection`).

---

## 2. Keputusan Desain yang Telah Disepakati

| Area | Keputusan Final |
| :--- | :--- |
| **Elemen navigasi kecil** | Logo di Header Etalase, Login, Sidebar, dan avatar kecil di Sidebar/Topbar **dikecualikan** dari Lightbox. |
| **Kartu produk etalase** | Klik kartu tetap membuka Modal Detail; ikon zoom di sudut foto (+ badge jumlah foto) membuka Lightbox; klik foto di Modal Detail membuka Lightbox mulai dari indeks foto aktif. |
| **Strip thumbnail produk** | Modal Detail menampilkan strip thumbnail kecil di bawah foto utama bila produk memiliki > 1 foto. |
| **Multi-foto produk** | Maksimal **8 foto / produk** (maks. 5 MB/file, JPG/PNG/WebP). Admin dapat upload `multiple`, **Jadikan Utama**, geser **← / →**, dan menghapus hingga kosong (cleanup R2 saat Simpan). |
| **Prev/Next Lightbox** | Hanya aktif jika **1 produk memiliki > 1 foto** (tidak menyeberang ke produk lain). |
| **Klik kanan Lightbox** | **Normal** untuk Koperasi (`protectContextMenu={false}`), tetap diblokir untuk eVoting (`protectContextMenu={true}`). |
| **Tombol ekstra Lightbox** | **Unduh** (`fetch → Blob` + nama file rapi, fallback tab baru jika lintas origin) dan **Buka di tab baru** — terpisah di desktop, disatukan dalam **dropdown (*drop-up*)** di floating pill mobile. |
| **Ikon zoom di mobile** | Selalu terlihat samar di layar mobile/sentuh agar pengguna HP sadar foto bisa diperbesar. |
| **Bukti pembayaran** | Tetap tombol teks *"Lihat Bukti Transfer/QRIS"* (tanpa thumbnail daftar); file gambar dibuka di Lightbox (+ tombol fallback *"Buka di tab baru"* saat gagal muat), file `.pdf` langsung di tab baru. |
| **QR Verifikasi di Kartu** | QR di Kartu Anggota diubah ke URL `/verifikasi?type=KOPERASI_ANGGOTA&ref=<member_code>` dan **tidak** dipasangi Lightbox (hanya foto profil di kartu yang dipasangi Lightbox). |
| **Penyimpanan Verifikasi & TTE** | **Mandiri di DB5 Koperasi** (`koperasi_document_verifications`) + R2 Koperasi (`koperasi-agreements` & `koperasi-reports`). |
| **Hak TTE & Penandatangan** | Khusus pengurus berizin `approve_cicilan` (Perjanjian Cicilan) atau `lihat_laporan` (4 Laporan PDF). Dapat memilih penandatangan dari daftar Pengurus Koperasi / Pejabat SIMMS; verifikasi menggunakan **Passphrase TTE / Password akun yang sedang login**. |
| **Status Sebelum & Sesudah TTE** | Sebelum TTE: QR tetap aktif (*"TERVERIFIKASI SAH — Menunggu TTE Pengurus"*). Sesudah TTE: stempel TTE resmi berlogo Koperasi di kotak tanda tangan Pihak Pertama/Pengurus + SHA-256 hash. |
| **Proteksi & Revoke** | Setelah Surat Perjanjian berstatus `SIGNED`, tombol *Generate Ulang PDF* dikunci sampai dilakukan **Cabut / Revoke** (dengan dialog Alasan Pencabutan yang tampil di `/verifikasi`). |
| **Unduh PDF Publik `/verifikasi`** | **Otomatis aktif khusus 4 dokumen laporan** selama status sah (belum dicabut). Kartu Anggota & Surat Perjanjian hanya menampilkan detail verifikasi & status TTE. |
| **Alur 4 Laporan PDF** | Generate PDF dipindah ke **server-side** dengan blok tanda tangan pengurus. Klik PDF membuka modal ringkas (*Unduh QR saja* vs *Bubuhi TTE Langsung & Unduh*), dilengkapi tabel **Riwayat Dokumen Laporan** di bawah halaman. |
| **Kartu Anggota 2 Sisi (PNG)** | Landscape 2 sisi (Depan & Belakang), tema **Emerald Executive**, Canvas 2D `1012 × 638 px`, tab `Depan & Belakang | Depan | Belakang`, 3 tombol`Unduh Depan / Belakang / Lengkap (PNG)` menggantikan `window.print()`, **wajib foto profil**, tersedia di Profil Anggota & Manajemen Anggota Admin. |

---

## 3. Desain Skema Database (DB5) & Storage R2

### 3.1. Migrasi `supabase/koperasi/002_product_multi_images.sql`

Menambahkan dukungan multi-foto pada `public.koperasi_products` secara *backward-compatible*:

- Tambah kolom: `image_keys JSONB NOT NULL DEFAULT '[]'::jsonb`.
- *Backfill* data lama:

  ```sql
  UPDATE public.koperasi_products
  SET image_keys = jsonb_build_array(image_key)
  WHERE image_key IS NOT NULL
    AND btrim(image_key) <> ''
    AND jsonb_array_length(image_keys) = 0;
  ```

- Tambah *check constraint* ringan agar `jsonb_typeof(image_keys) = 'array'` dan panjang maksimal `<= 8`.
- **Sinkronisasi & Graceful Fallback:**
  - Setiap `INSERT`/`UPDATE` di `/api/koperasi/products` selalu menyinkronkan `image_key = image_keys[0] ?? null`.
  - Jika kode API berjalan sebelum admin mengeksekusi SQL di DB5, *query* tetap melakukan fallback aman ke `[p.image_key]` apabila kolom `image_keys` belum ada.

### 3.2. Migrasi `supabase/koperasi/003_document_verifications_tte.sql`

Membuat tabel mandiri verifikasi & TTE dokumen Koperasi di DB5:

- Tabel `public.koperasi_document_verifications`:
  - `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - `reference_code TEXT NOT NULL UNIQUE` — format: `KOP-PRJ-YYYYMM-XXXXXX` (Perjanjian) / `KOP-LAP-YYYYMM-XXXXXX` (Laporan)
  - `doc_type TEXT NOT NULL CHECK (doc_type IN ('KOPERASI_PERJANJIAN', 'KOPERASI_LAPORAN'))`
  - `sub_type TEXT` — mis. `'RINGKASAN' | 'SIMPANAN' | 'TRANSAKSI' | 'CICILAN'` untuk laporan
  - `source_id UUID` — mengacu ke `koperasi_installments.id` (untuk Perjanjian) atau `NULL` (untuk Laporan)
  - `title TEXT NOT NULL`
  - `period_label TEXT` — mis. `'2026'` atau `'2026-12'`
  - `status TEXT NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'SIGNED', 'REVOKED'))`
  - `pdf_key TEXT` — object key di R2 Koperasi (`koperasi-agreements/...` atau `koperasi-reports/...`)
  - `pdf_sha256 TEXT` — hash SHA-256 hex dari buffer PDF aktif
  - `signatory_name TEXT`, `signatory_title TEXT`, `signatory_nip TEXT`
  - `signed_by_user_id UUID`, `signed_by_name TEXT`, `signed_at TIMESTAMPTZ`
  - `approval_method TEXT` — `'PASSPHRASE' | 'PASSWORD'`
  - `revoked_by_user_id UUID`, `revoked_by_name TEXT`, `revoked_at TIMESTAMPTZ`, `revocation_reason TEXT`
  - `metadata JSONB NOT NULL DEFAULT '{}'::jsonb` — ringkasan publik non-sensitif (nama koperasi, kode kontrak, nama produk, periode, KPI ringkas, dll.)
  - `created_by_user_id UUID`, `created_by_name TEXT`
  - `created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
- Index:
  - `idx_kop_doc_verif_type_status ON (doc_type, status, created_at DESC)`
  - `idx_kop_doc_verif_source ON (source_id) WHERE source_id IS NOT NULL`
- RLS: `ALTER TABLE public.koperasi_document_verifications ENABLE ROW LEVEL SECURITY;` (akses eksklusif via service-role server client, konsisten dengan seluruh tabel DB5 lain).

### 3.3. Pembaruan `supabase/koperasi/001_init_koperasi.sql`

Menyinkronkan definisi kolom `image_keys` dan tabel `koperasi_document_verifications` ke file inisialisasi utama agar instalasi baru langsung mutakhir.

### 3.4. Pembaruan R2 Storage Koperasi

- `src/lib/storage/koperasi-r2.ts`: tambahkan `'koperasi-reports'` ke tipe `KoperasiStorageFolder` (folder privat, bukan publik).
- `src/app/api/koperasi/media/[...key]/route.ts`: tambahkan `'koperasi-reports'` ke `ALLOWED_FOLDERS` dengan guard permission `lihat_laporan`.

---

## 4. Tahapan Implementasi Terukur (6 Fase)

### Fase 1 — Fondasi Database, Tipe Domain & Storage

**Target:** Skema DB5, tipe TypeScript, dan konfigurasi folder R2 siap dipakai seluruh fase berikutnya.

- [x] Buat `supabase/koperasi/002_product_multi_images.sql`.
- [x] Buat `supabase/koperasi/003_document_verifications_tte.sql`.
- [x] Perbarui `supabase/koperasi/001_init_koperasi.sql`.
- [x] Perbarui `src/lib/koperasi/types.ts`:
  - Tambah `image_keys?: string[]` dan `image_urls?: string[]` pada `KoperasiProduct`.
  - Tambah tipe `KoperasiDocumentType`, `KoperasiDocumentStatus`, `KoperasiDocumentVerificationRecord`, dan `KoperasiSignatoryOption`.
- [x] Perbarui `src/lib/storage/koperasi-r2.ts` & `src/app/api/koperasi/media/[...key]/route.ts` untuk folder `koperasi-reports`.
- [x] Perbarui `src/lib/verification/document-verify.ts`: tambah `'KOPERASI_ANGGOTA' | 'KOPERASI_PERJANJIAN' | 'KOPERASI_LAPORAN'` ke `VerifiableDocType`.

---

### Fase 2 — Komponen Shared `PhotoLightbox` & Pemicu Media Koperasi

**Target:** Komponen lightbox bersama siap pakai tanpa regresi pada modul eVoting.

- [x] Buat `src/components/ui/photo-lightbox.tsx`:
  - Ekstrak seluruh logika zoom/pan/rotate/fullscreen/swipe/pinch/focus-trap/scroll-lock/capture-`Esc` dari `evoting-photo-lightbox.tsx`.
  - Props generik: `slides` (`src`, `fallbackSrc`, `title`, `subtitle`, `badge`, `downloadFileName`), `protectContextMenu` (default `false`), `enableDownload` (default `false`), `enableOpenInNewTab` (default `false`), `showErrorOpenNewTab` (default `false`).
  - Desktop toolbar: tombol **Unduh** (`Download`, via `fetch → Blob` + fallback tab baru) dan **Buka di tab baru** (`ExternalLink`) terpisah bila diaktifkan.
  - Mobile floating pill (`< 640px`): tombol `⋯` / `MoreVertical` yang membuka **dropdown (*drop-up*)** di luar container `overflow-x-auto` berisi *Unduh gambar* & *Buka di tab baru* (tutup otomatis saat klik luar / `Esc` / ganti slide).
- [x] Refactor `src/components/evoting/evoting-photo-lightbox.tsx` menjadi *thin wrapper* di atas `PhotoLightbox` dengan `protectContextMenu={true}` dan mapping `orderNumber` → `badge: "No. Urut ..."`, `name` → `title`, `roleLabel` → `subtitle`.
- [x] Buat `src/components/koperasi/KoperasiLightboxImage.tsx` & helper `src/lib/koperasi/media-utils.ts`:
  - Helper `isPdfMediaUrl(url)` (deteksi `.pdf` case-insensitive abaikan query string) & `buildProductSlides(...)`.
  - Komponen `KoperasiLightboxImage` (ikon `Expand` selalu samar terlihat di mobile `opacity-70 sm:opacity-0 sm:group-hover:opacity-100` pada `compact`, dan `opacity-70 group-hover:opacity-100` pada ukuran normal; dukungan `print:hidden`, klik kanan normal).
  - Komponen `KoperasiPaymentProofLink` (tombol teks *"Lihat Bukti Transfer/QRIS"* → jika `.pdf` buka tab baru, selain itu buka `PhotoLightbox` dengan `showErrorOpenNewTab={true}`).

---

### Fase 3 — Multi-Foto Produk & Integrasi Lightbox di Seluruh Modul Koperasi

**Target:** Semua titik konten gambar & bukti bayar Koperasi terintegrasi Lightbox + produk mendukung hingga 8 foto.

- [x] Backend API multi-foto produk:
  - `src/app/api/koperasi/products/route.ts`: terima `image_keys: string[]` (maks. 8, validasi prefix `koperasi-products/`), sinkronkan `image_key = image_keys[0] ?? null`, izinkan hapus semua foto (`[]`), hapus objek R2 lama yang tidak ada di `nextImageKeys`, dan fallback aman bila kolom `image_keys` belum dimigrasi.
  - `src/app/api/koperasi/public/route.ts`: kembalikan `image_keys` & `image_urls` pada landing publik maupun REST API publik (`?api=true&resource=produk`).
  - `src/app/api/koperasi/wishlist/route.ts`: kembalikan `image_urls` untuk setiap produk wishlist.
  - `src/lib/koperasi/cart-storage.ts`: tambah field opsional `imageUrls?: string[]` (backward-compatible dengan item `localStorage` lama).
- [x] UI Multi-Foto & Lightbox di tiap komponen Koperasi:
  - `src/components/koperasi/AdminProductsSection.tsx`: upload `multiple` hingga 8 foto, grid preview dengan tombol **Jadikan Utama**, **←**, **→**, **Hapus** (termasuk hapus semua), klik preview/thumbnail buka Lightbox (Prev/Next aktif bila > 1 foto).
  - `src/app/koperasi/page.tsx`:
    - Kartu katalog: klik kartu tetap buka Modal Detail; tombol ikon zoom di sudut foto (+ badge jumlah foto bila > 1) memanggil `e.stopPropagation()` untuk buka Lightbox seluruh foto produk tersebut.
    - Modal Detail: tampilkan foto aktif yang bisa diklik buka Lightbox mulai indeks aktif + **strip thumbnail kecil** di bawah foto utama bila `image_urls.length > 1`.
  - `src/components/koperasi/MemberWishlistSection.tsx`: foto produk pakai `KoperasiLightboxImage` (mendukung multi-foto).
  - `src/components/koperasi/MemberCartCheckoutSection.tsx`: thumbnail item keranjang (multi-foto), gambar QRIS Koperasi (1 slide), dan tautan bukti bayar (`KoperasiPaymentProofLink`).
  - `src/components/koperasi/AdminSettingsSection.tsx`: preview Logo Koperasi & preview QRIS Koperasi pakai `KoperasiLightboxImage`.
  - `src/components/koperasi/AdminPaymentVerificationSection.tsx`, `TransactionsSection.tsx`, `InstallmentsSection.tsx`: seluruh tautan bukti transfer/QRIS diganti ke `KoperasiPaymentProofLink`.
  - `src/components/koperasi/ProfileSection.tsx`: foto profil utama pakai `KoperasiLightboxImage` (foto profil di Kartu Anggota terintegrasi pada Fase 5).

---

### Fase 4 — Verifikasi QR (`/verifikasi`) & TTE Langsung Dokumen Koperasi

**Target:** Semua dokumen Koperasi memiliki QR `/verifikasi`, mendukung TTE langsung & Revoke, serta terverifikasi di `/verifikasi`.

- [x] Library inti dokumen & TTE Koperasi:
  - Buat `src/lib/koperasi/document-auth.ts`: verifikasi kredensial **Passphrase TTE** (DB1 `user_tte_passphrases`) atau **Password akun login** (Supabase Auth) untuk pengurus Koperasi yang sedang login, dengan *rate limit* setara `approval-auth.ts`, serta helper daftar pilihan penandatangan (Pengurus Koperasi dari DB5 + Pejabat SIMMS dari DB1).
  - Buat `src/lib/koperasi/document-stamper.ts`:
    - Generator kode referensi (`KOP-PRJ-YYYYMM-XXXXXX` & `KOP-LAP-YYYYMM-XXXXXX`), pembuat QR Code dengan **Logo Koperasi di tengah QR** (fallback tanpa logo), perhitungan `sha256`, serta *PDF stamper* (`pdf-lib`) yang menempatkan stempel QR verifikasi awal (*Menunggu TTE Pengurus*) maupun stempel TTE resmi secara presisi di kotak tanda tangan Pihak Pertama / Pengurus + footer verifikasi.
  - Perbarui `src/lib/koperasi/agreement-pdf.ts`: tambahkan ruang & koordinat presisi untuk QR verifikasi awal / stempel TTE Pihak Pertama (Pengurus Koperasi) sambil mempertahankan tanda tangan manual Pihak Kedua (Anggota).
  - Buat `src/lib/koperasi/report-pdf.ts`: generator server-side untuk 4 Laporan PDF (`Ringkasan`, `Simpanan`, `Transaksi`, `Cicilan`) dengan kop Koperasi, tabel data rapi, blok tanda tangan Pengurus Koperasi, dan area QR/TTE presisi.
- [x] API Dokumen & TTE Koperasi:
  - Buat `src/app/api/koperasi/documents/route.ts`:
    - `GET`: daftar riwayat dokumen (filter by `doc_type` / `source_id`) + daftar pilihan penandatangan + kapabilitas auth (`hasPassphrase`) pengurus yang login.
    - `POST`: aksi `GENERATE_REPORT_PDF` (bisa langsung sekalian TTE bila memilih *"Bubuhi TTE Langsung & Unduh"*), `SIGN_TTE` (bubuhi TTE pada dokumen `ISSUED` milik Perjanjian Cicilan / Laporan), dan `REVOKE` (cabut dokumen + wajib/opsional alasan pencabutan, guard izin `approve_cicilan` untuk Perjanjian dan `lihat_laporan` untuk Laporan).
  - Perbarui `src/app/api/koperasi/installments/route.ts`:
    - Saat `GENERATE_AGREEMENT`: tolak bila sudah ada dokumen aktif berstatus `SIGNED` (wajib Revoke dulu); buat PDF dengan QR verifikasi, hitung SHA-256, simpan ke R2 `koperasi-agreements`, dan catat di `koperasi_document_verifications` (status `ISSUED`).
    - Sertakan metadata dokumen verifikasi/TTE terbaru pada respons detail cicilan.
  - Perbarui `src/app/api/koperasi/profile/route.ts`: ubah `qrPayload` Kartu Anggota menjadi `buildVerificationUrl({ ref: m.member_code, type: 'KOPERASI_ANGGOTA' })`.
- [x] Integrasi Halaman Publik `/verifikasi`:
  - Perbarui `src/app/api/public/verifikasi/route.ts`:
    - Tambah cabang verifikasi `KOPERASI_ANGGOTA` (baca `koperasi_members` DB5 → tampilkan status aktif/nonaktif, nama, kode anggota, kategori, tanggal bergabung, nama koperasi — tanpa unduh PDF).
    - Tambah cabang verifikasi `KOPERASI_PERJANJIAN` & `KOPERASI_LAPORAN` (baca `koperasi_document_verifications` DB5 → tampilkan status `ISSUED` *"TERVERIFIKASI SAH — Menunggu TTE Pengurus"* / `SIGNED` *"TERVERIFIKASI SAH (TERTANDATANGANI ELEKTRONIK)"* / `REVOKED` *"DOKUMEN DICABUT / TIDAK BERLAKU"* + alasan pencabutan, nama & jabatan penandatangan, SHA-256 hash, dan khusus `KOPERASI_LAPORAN` yang belum dicabut sertakan `pdfProxyUrl: /api/public/verifikasi/koperasi-pdf?ref=...`).
  - Buat `src/app/api/public/verifikasi/koperasi-pdf/route.ts`: endpoint unduh PDF publik dengan rate limit ketat, **hanya** mengizinkan `doc_type === 'KOPERASI_LAPORAN'` dengan `status !== 'REVOKED'`.
  - Perbarui `src/components/verifikasi/verifikasi-client.tsx`: dukung tampilan metadata TTE & tombol unduh PDF publik untuk `KOPERASI_LAPORAN` serta label tipe dokumen Koperasi.
- [x] UI TTE & Revoke di Dashboard Koperasi:
  - Buat modal reusable `src/components/koperasi/KoperasiTteModal.tsx` (pilih penandatangan + metode Passphrase TTE / Password akun + input kredensial) dan `KoperasiRevokeDocModal.tsx` (input Alasan Pencabutan).
  - Perbarui `src/components/koperasi/InstallmentsSection.tsx`: tampilkan badge status dokumen (`Belum TTE` / `Sudah TTE` / `Dicabut`), tombol **Bubuhi TTE** & **Cabut / Revoke** (untuk `approve_cicilan`), serta kunci tombol **Generate Ulang PDF** selama status masih `SIGNED`.
  - Perbarui `src/components/koperasi/AdminReportsSection.tsx`: klik tombol PDF membuka modal *"Terbitkan Laporan PDF"* (*Unduh PDF (QR Verifikasi saja)* vs *Bubuhi TTE Langsung & Unduh*), serta tambahkan bagian **Riwayat Dokumen Laporan** (unduh ulang, bubuhi TTE belakangan, cabut/revoke).

---

### Fase 5 — Redesain Kartu Anggota Koperasi 2 Sisi & Engine Unduh PNG

**Target:** Kartu Anggota 2 sisi tema Emerald Executive dengan unduh PNG `1012 × 638 px` di Profil Anggota dan Manajemen Anggota Admin.

- [x] Buat `src/lib/koperasi/member-card-canvas.ts`:
  - Engine Canvas 2D (`1012 × 638 px`, CR80 300 DPI) dengan desain **Emerald Executive**:
    - **Sisi Depan:** latar gradasi Dark Emerald–Teal + pola geometris & aksen garis emas halus, header Logo Koperasi + Nama Koperasi + subtitle *"KARTU ANGGOTA RESMI"*, badge kategori & status `AKTIF` (plus label jabatan pengurus bila staf), foto profil ter-crop proporsional (`object-cover`), nama lengkap, kelas/jabatan, kode anggota monospace, tanggal bergabung, dan panel QR `/verifikasi` putih bersih + caption singkat.
    - **Sisi Belakang:** header *"KETENTUAN & VALIDASI KARTU ANGGOTA KOPERASI"*, 4 poin ringkas ketentuan keanggotaan, info kontak Koperasi (alamat, WhatsApp, email, jam operasional), dan blok pengesahan QR `/verifikasi` + label Pengurus Koperasi.
  - Export fungsi `renderKoperasiCardFrontCanvas`, `renderKoperasiCardBackCanvas`, serta reuse `combineFrontBackCanvases` & `downloadCanvasAsPng` dari `src/lib/cards/card-png-renderer.ts`.
- [x] Buat komponen `src/components/koperasi/KoperasiMemberCardViewer.tsx`:
  - Tab tampilan: `Depan & Belakang` | `Depan` | `Belakang`.
  - Preview UI responsif 2 sisi yang identik dengan output Canvas PNG, dengan foto profil di sisi depan terhubung ke `KoperasiLightboxImage` (QR verifikasi tidak dipasangi Lightbox).
  - Validasi **wajib foto profil**: jika `!avatarUrl`, tampilkan banner peringatan informatif dan nonaktifkan 3 tombol unduh PNG.
  - 3 tombol unduh PNG (`Unduh Depan`, `Unduh Belakang`, `Unduh Lengkap`) menggantikan `window.print()`.
- [x] Integrasi di 2 halaman:
  - `src/components/koperasi/ProfileSection.tsx`: ganti isi modal Kartu Anggota ke `KoperasiMemberCardViewer` (lebar modal diperluas agar 2 sisi tampil lega & nyaman di desktop maupun mobile).
  - `src/components/koperasi/AdminMembersSection.tsx`: tambahkan tombol **"Kartu"** / **"Lihat / Unduh Kartu"** pada setiap baris anggota yang membuka modal `KoperasiMemberCardViewer` menggunakan data anggota terpilih + branding/kontak Koperasi.

---

### Fase 6 — Pengujian, Build Verification & Checklist QA

**Target:** Nol error TypeScript/ESLint/build, semua unit test lulus, dan alur end-to-end terverifikasi.

- [x] Tambahkan / perbarui unit test di `src/lib/koperasi/__tests__/`:
  - Validasi multi-foto produk (normalisasi `image_keys`, batas maks. 8, sinkronisasi `image_key`, deteksi URL PDF vs gambar).
  - Validasi generator kode referensi dokumen Koperasi, aturan status `ISSUED → SIGNED → REVOKED`, dan aturan publik PDF khusus `KOPERASI_LAPORAN`.
- [x] Jalankan verifikasi otomatis:
  - `npm test` (173/173 lulus)
  - `npx eslint` pada seluruh berkas terdampak (0 error, 0 warning)
  - `npm run build` (kompilasi kode Turbopack bersih tanpa error kode; hanya gagal fetch Google Fonts karena jaringan offline/terbatas — perlu dijalankan ulang saat online / di Vercel CI)
- [ ] **Checklist QA Manual (setelah SQL `002` & `003` dijalankan di Supabase DB5):**
  1. **Lightbox & Multi-Foto:** upload 3+ foto produk, ubah foto utama, geser urutan, hapus semua foto; cek strip thumbnail Modal Detail & Prev/Next Lightbox; cek Unduh & Buka Tab Baru di desktop + dropdown *drop-up* di mobile; cek bukti bayar JPG (Lightbox) vs PDF (tab baru); cek eVoting Lightbox tidak regresi.
  2. **QR `/verifikasi` & TTE:** scan/input QR Kartu Anggota, Perjanjian Cicilan (sebelum TTE, sesudah TTE, sesudah Revoke), dan Laporan PDF (cek unduh PDF publik aktif saat sah & diblokir saat Revoke); pastikan tombol *Generate Ulang PDF* cicilan terkunci saat `SIGNED`.
  3. **Kartu Anggota 2 Sisi PNG:** cek anggota tanpa foto profil (unduhan terblokir + pesan jelas), anggota dengan foto profil (unduh Depan, Belakang, Lengkap PNG tajam 1012×638), serta tombol Lihat/Unduh Kartu dari tabel Admin Anggota.

---

## 5. Matriks Keamanan, Privasi & Kompatibilitas

| Aspek | Mekanisme Pengamanan |
| :--- | :--- |
| **Anti-IDOR Media & Dokumen** | `koperasi-reports` diproteksi izin `lihat_laporan`; `koperasi-agreements` & `koperasi-payment-proofs` tetap menjaga kepemilikan anggota vs izin `approve_cicilan`. |
| **Privasi Publik `/verifikasi`** | Endpoint `/api/public/verifikasi/koperasi-pdf` **hanya** melayani `KOPERASI_LAPORAN` yang berstatus bukan `REVOKED` (+ rate limit). Kartu Anggota & Perjanjian Cicilan tidak mengekspos file PDF maupun data sensitif (HP/email/nominal utang rinci). |
| **Brute-Force TTE** | Verifikasi Passphrase TTE / Password akun menerapkan *rate limit* & lockout sementara (5x gagal → kunci 15 menit), seragam dengan modul TTE SIMMS. |
| **Integritas Dokumen** | Hash `SHA-256` dihitung dari buffer PDF final di server; *Generate Ulang* Surat Perjanjian dikunci setelah `SIGNED` hingga dilakukan `REVOKED` dengan alasan tercatat. |
| **Zero-Downtime Migration** | `image_key` tetap disinkronkan dari `image_keys[0]`; API memiliki *graceful fallback* jika aplikasi sempat live sebelum skrip `002` / `003` dijalankan di Supabase DB5. |

---

## 6. Urutan Eksekusi yang Direkomendasikan

1. **Fase 1** (SQL DB5, Tipe, Storage) → fondasi tanpa risiko ke UI.
2. **Fase 2** (Shared `PhotoLightbox` & `KoperasiLightboxImage`) → cek regresi eVoting segera.
3. **Fase 3** (Multi-Foto Produk & seluruh titik Lightbox Koperasi).
4. **Fase 4** (Verifikasi QR `/verifikasi`, Laporan PDF server-side, & TTE Langsung + Revoke).
5. **Fase 5** (Redesain Kartu Anggota 2 Sisi + Engine Canvas PNG + integrasi Admin Anggota).
6. **Fase 6** (Unit test, lint, build, dan panduan singkat eksekusi 2 file SQL di Supabase DB5).
