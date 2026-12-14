# Rencana Implementasi: Lightbox Foto Kandidat eVoting & Pembaruan Lightbox Flipbook E-Library

Dokumen ini menjadi panduan terarah, terukur, dan sistematis untuk dua peningkatan UI/UX utama pada SIMMS:
1. **Lightbox Foto Kandidat Modul eVoting** (seluruh halaman & modal publik maupun portal admin).
2. **Pembaruan Lightbox Flipbook E-Library** (perbaikan bug, optimasi performa/memori mobile, serta pembaruan antarmuka modern).

---

## 1. Tujuan & Prinsip Desain Bersama

- **Konsistensi Visual (Dark Glassmorphism):** Kedua lightbox mengusung tema gelap sinematik (`bg-slate-950/90 backdrop-blur-md`), tombol kontrol *glassmorphism* transparan halus, dan **custom tooltip modern** berkontras tinggi.
- **Tooltip Adaptif & Bebas Nyangkut:** Tooltip hanya muncul secara visual pada perangkat dengan pointer presisi (`@media (hover: hover)`) serta saat fokus keyboard (`focus-visible`), sehingga tidak "nyangkut" di perangkat layar sentuh (HP/tablet) namun tetap aksesibel lewat `aria-label`.
- **Layered Modal Safety:** Kedua lightbox dirender melalui React `createPortal(..., document.body)` dengan `z-[100]`, dilengkapi *focus trap* (`useFocusTrap`) dan penguncian scroll yang aman saat dibuka dari dalam modal lain.
- **Mobile-First & Zero-Bug:** Tidak ada konflik gesture sentuh (*swipe* vs *pan* vs *pinch-to-zoom*), ukuran stage adaptif tanpa *flicker* akibat *address bar* HP, dan kontrol nyaman dijangkau pada layar sempit (`< 640px`).

---

## 2. Bagian A — Lightbox Foto Kandidat eVoting

### 2.1. Cakupan Halaman & Modal
Hanya berlaku untuk **foto kandidat** (logo lembaga/pratinjau di halaman pengaturan eVoting tidak termasuk; **Kotak Kosong** dan placeholder tanpa foto tidak membuka lightbox).

| Area | File | Lokasi Foto Kandidat |
|---|---|---|
| Publik | `src/app/evoting/kandidat/page.tsx` | Kartu daftar kandidat & modal detail kandidat |
| Publik | `src/app/evoting/bilik/page.tsx` | Kartu surat suara, modal detail visi/misi, & modal konfirmasi pilih |
| Publik | `src/app/evoting/hasil/page.tsx` | Banner perolehan tertinggi & daftar rincian kandidat |
| Portal Admin | `src/app/portal/evoting/kandidat/page.tsx` | Kartu daftar kandidat & 2 pratinjau foto (utama & wakil) di modal form tambah/edit |
| Portal Admin | `src/app/portal/evoting/hasil/page.tsx` | Banner perolehan tertinggi & daftar rekap kandidat |

### 2.2. Spesifikasi Fungsional & UX
- **Header Lightbox:**
  - Menampilkan **Badge No. Urut** (mis. `No. Urut 1`), **Nama Calon**, **Peran** (*Calon Utama* / *Calon Wakil* untuk mode pasangan), serta indikator slide (`1 / 2`) bila mode pasangan memiliki 2 foto.
- **Tata Letak Toolbar Adaptif:**
  - **Desktop (`>= 640px`):** Info kandidat di kiri, seluruh tombol kontrol di kanan dalam 1 baris atas.
  - **Mobile (`< 640px`):** Baris atas hanya info kandidat + tombol **Tutup (`X`)**; tombol kontrol utama (*Zoom Out, %, Zoom In, Reset, Putar Kiri, Putar Kanan*, dan *Fullscreen* jika didukung) berada pada **floating pill melayang di bagian bawah**.
- **Kontrol & Interaksi:**
  - **Zoom (`100%` – `300%`):** Tombol `-` / `+` (langkah `50%`), *mouse wheel* halus, *double-click* pada foto (`100%` ↔ `200%`), dan *pinch-to-zoom* di layar sentuh.
  - **Drag-to-Pan:** Aktif saat zoom `> 100%` dengan kursor `grab`/`grabbing`.
  - **Reset (`0`):** Mengembalikan zoom ke `100%`, posisi pan ke tengah, dan rotasi ke `0°`.
  - **Rotasi Terpisah:** **Putar Kiri 90°** (`Shift+R`) dan **Putar Kanan 90°** (`R`).
  - **Fullscreen (`F`):** Tampil hanya jika browser mendukung `document.fullscreenEnabled`.
  - **Mode Pasangan (Gallery):** Tombol **Prev / Next** (`←` / `→`) dan *swipe* horizontal (tanpa thumbnail strip bawah agar area foto maksimal). Jika salah satu calon belum memiliki foto, lightbox hanya memuat foto yang tersedia tanpa slide kosong. Berpindah slide otomatis me-reset zoom (`100%`), pan, dan rotasi (`0°`).
  - **Modal Form Admin:** Pratinjau Foto Calon Utama & Foto Calon Wakil di form tambah/edit **dihubungkan** dalam satu lightbox pasangan sehingga admin dapat langsung Prev/Next di antara keduanya.
- **Tampilan Foto, Loading & Resolusi Tinggi:**
  - **Subtle Frame:** Foto diberi sudut membulat halus (`rounded-xl`), bayangan lembut, border transparan tipis (`ring-1 ring-white/15`), dan latar netral tipis di balik foto untuk foto PNG transparan.
  - **Loading State:** Menampilkan spinner halus saat foto sedang dimuat, lalu *fade-in* singkat saat siap.
  - **Google Drive High-Res:** Khusus di lightbox, tautan Google Drive dimuat pada `sz=w2000` dengan *fallback* otomatis ke `sz=w1000` bila gagal.
- **Perilaku Backdrop, Proteksi & Nested Modal:**
  - **Klik Backdrop:** Saat zoom `> 100%`, klik pertama di area luar foto me-reset zoom ke `100%` (tanpa menutup); saat zoom `100%`, klik backdrop menutup lightbox. Aktivitas drag/pan tidak pernah memicu penutupan.
  - **Esc Safety:** Menekan `Esc` hanya menutup lightbox (`stopImmediatePropagation` / capture) dan tidak ikut menutup modal induk di bawahnya.
  - **Bilik Suara Safety:** Klik pada foto kandidat memanggil `e.stopPropagation()` agar kartu surat suara tidak otomatis terpilih/tercentang.
  - **Proteksi Gambar:** Tanpa tombol Unduh / Buka di Tab Baru; `draggable={false}` dan klik kanan (`onContextMenu`) dinonaktifkan baik pada **thumbnail foto kandidat** maupun di **dalam lightbox**.
  - **Affordance Thumbnail:** Ikon kaca pembesar/expand kecil di pojok kanan bawah selalu tampil samar pada foto reguler (menguat saat hover + tooltip *"Perbesar foto"*), dan hanya tampil saat hover pada foto ukuran `compact`.

---

## 3. Bagian B — Pembaruan Lightbox Flipbook E-Library

### 3.1. Target File
- Komponen utama: `src/components/elibrary/flipbook-reader.tsx` (otomatis memperbarui E-Library publik di `src/components/elibrary/elibrary-client.tsx` dan Portal Perpustakaan di `src/components/portal/layanan/perpustakaan/perpustakaan-modals.tsx`).

### 3.2. Daftar Bug yang Diperbaiki
1. **Flicker / Re-init di HP saat Address Bar Berubah:** Mengganti perhitungan hardcoded `viewport.height - 190` dan ketergantungan resize kasar dengan `ResizeObserver` pada elemen stage + *threshold* cerdas agar perubahan tinggi kecil tidak menghancurkan ulang instance `PageFlip`.
2. **Konflik Gesture Touch Mobile:** Memisahkan `touch-action` secara tepat — `touch-action: none` saat zoom `<= 100%` agar *swipe* balik halaman `StPageFlip` lancar, dan `pan-x pan-y` saat zoom `> 100%` untuk menggulir area yang diperbesar.
3. **Risiko Crash/OOM Memori Canvas pada Buku Tebal:** Menerapkan **Windowed Canvas Eviction** (hanya menyimpan bitmap canvas dalam jendela aktif sekitar `±6` halaman; halaman jauh dikosongkan ke ukuran `0x0` dan di-render ulang otomatis saat didekati).
4. **Halaman Putih Polos Saat Render:** Menambahkan *skeleton/spinner* halus per halaman yang otomatis hilang begitu canvas selesai di-render.
5. **Teks PDF Buram Saat Di-Zoom / Layar Retina:** Menyesuaikan skala render canvas dengan `devicePixelRatio` (dibatasi aman agar hemat RAM) serta melakukan *re-render* ketajaman saat zoom tinggi.
6. **Bug Batas Halaman Akhir (`isAtEnd`) & Mode Spread 2 Halaman:** Menyempurnakan perhitungan akhir halaman pada mode 1 halaman, 2 halaman (`showCover: true`), dan halaman kunci pratinjau publik 10%.
7. **Layering Modal:** Merender via `createPortal(..., document.body)` dengan `z-[100]` agar tidak bentrok dengan elemen fixed lain di portal.

### 3.3. Spesifikasi Fitur & UX Baru
- **Tampilan & Header:**
  - Tema Dark Glassmorphism + custom tooltip modern (konsisten dengan Lightbox eVoting).
  - Tanpa teks petunjuk di atas kanvas buku agar ruang baca maksimal.
  - **Mobile (`< 640px`):** Header atas ringkas 1 baris (judul buku *truncate* + badge PREMIUM bila ada + tombol **Tutup `X`**); kontrol utama dipusatkan di bar bawah yang kompak.
  - **Desktop (`>= 640px`):** Header menampilkan info buku + kontrol **Mode 1/2 Halaman**, **Zoom langsung (`-` / `100%` / `+`)**, **Suara**, **Fullscreen (`F`)**, dan **Tutup (`X`)**.
- **Mode Baca & Sampul:**
  - HP (`< 768px`): otomatis **1 Halaman**.
  - Desktop/Tablet (`>= 768px`): default **2 Halaman** dengan **`showCover: true`** (Halaman 1 tampil sebagai sampul tunggal, lalu 2–3, 4–5 berpasangan seperti buku fisik), disertai tombol toggle **Mode 1 Halaman / 2 Halaman**.
- **Zoom & Navigasi:**
  - Rentang zoom **`75%` – `200%`** (langkah `25%`), klik angka `%` untuk reset cepat ke `100%`.
  - Di desktop tampil langsung di toolbar; di mobile tetap ringkas lewat tombol zoom/popover + dukungan *pinch-to-zoom*.
  - Saat berpindah halaman dalam kondisi zoom `> 100%`: **zoom tetap dipertahankan**, namun posisi scroll stage otomatis di-reset ke bagian atas halaman baru.
  - **Lompat Halaman (Jump to Page):** Klik indikator `Hal. X / Y` di bar bawah untuk membuka input angka halaman tujuan (validasi rentang `1..maxAllowedPages`, Enter untuk langsung lompat) — **tanpa** progress slider.
  - **Tombol Navigasi Bar Bawah:**
    - Mobile: **Sebelumnya** & **Berikutnya** (ringkas).
    - Desktop: **Halaman Pertama (`|◀`)**, **Sebelumnya**, **Jump to Page (`Hal. X / Y`)**, **Berikutnya**, dan **Halaman Terakhir (`▶|`)**.
  - **Resume Last Page:** Menyimpan nomor halaman terakhir dibaca di `localStorage` (per `bookId`, dengan sanitasi & batas maksimal `maxAllowedPages` saat mode publik 10%).
- **Proteksi Anti-Screenshot Ketat:**
  - Tetap mem-blur layar pada `window blur`, `visibilitychange`, dan `PrintScreen`, serta memblokir klik kanan, drag, copy, print, save, dan DevTools shortcut.
  - **Pengecualian Transisi Fullscreen Internal:** Menandai transisi saat pengguna mengklik tombol Fullscreen internal agar tidak memicu layar blur palsu.

---

## 4. Arsitektur File & Tahapan Implementasi

### Fase 1 — Komponen Utilitas Tooltip & Scroll-Lock Bersama
- **Buat:** `src/components/ui/lightbox-tooltip.tsx`
  - Komponen wrapper tooltip modern bergaya Dark Glassmorphism yang otomatis hanya muncul pada `@media (hover: hover)` & `:focus-visible`, mendukung penempatan (`top`, `bottom`), label + badge shortcut keyboard (`+`, `-`, `0`, `R`, `F`, `Esc`, dll.).
- **Buat / Tambah helper scroll-lock bertingkat** (counter berbasis atribut data pada `document.documentElement`) agar membuka lightbox di atas modal induk tidak merusak kunci scroll modal induk saat lightbox ditutup.

### Fase 2 — Komponen Lightbox Foto Kandidat eVoting
- **Buat:** `src/components/evoting/evoting-photo-lightbox.tsx`
  - Implementasi penuh Lightbox Foto Kandidat (Portal `z-[100]`, focus trap, Esc capture, zoom 100–300%, wheel/double-click/pinch, drag-to-pan, rotate left/right, fullscreen, prev/next + swipe, Drive `w2000 -> w1000` fallback, loading spinner + fade-in, backdrop reset-zoom-first, right-click block, adaptive desktop/mobile layout).
- **Perbarui:** `src/components/evoting/evoting-media.tsx`
  - Tambah helper `resolveEvotingLightboxImageSrc(rawUrl)` untuk `w2000`.
  - Perbarui `EvotingCandidatePhoto` agar menerima prop opsional `orderNumber?: number | string | null` dan `disableLightbox?: boolean`.
  - Pasang pemicu klik (`stopPropagation`), proteksi klik kanan & drag, ikon kaca pembesar pojok kanan bawah (samar di reguler, hover-only di `compact`), serta integrasi `EvotingPhotoLightbox`.

### Fase 3 — Integrasi Seluruh Halaman & Modal eVoting
- **Perbarui** untuk meneruskan `orderNumber` ke semua pemakaian `EvotingCandidatePhoto`:
  - `src/app/evoting/kandidat/page.tsx`
  - `src/app/evoting/bilik/page.tsx`
  - `src/app/evoting/hasil/page.tsx`
  - `src/app/portal/evoting/hasil/page.tsx`
  - `src/app/portal/evoting/kandidat/page.tsx` (termasuk menghubungkan 2 thumbnail pratinjau Foto Calon Utama & Foto Calon Wakil di modal form tambah/edit ke `EvotingPhotoLightbox`).

### Fase 4 — Pembaruan Lightbox Flipbook E-Library
- **Perbarui:** `src/components/elibrary/flipbook-reader.tsx`
  - Integrasi `createPortal` (`z-[100]`), scroll-lock bertingkat, dan `LightboxTooltip`.
  - Implementasi `ResizeObserver`, *windowed canvas eviction*, *skeleton* per halaman, render tajam DPR + zoom tinggi, perbaikan `touch-action` & *pinch-to-zoom*.
  - Implementasi `showCover: true`, toggle 1/2 halaman, zoom `75%–200%` (langsung di desktop, popover di mobile), pertahankan zoom + reset scroll ke atas saat pindah halaman, Jump to Page, First/Last (desktop), Resume Last Page (`localStorage`), dan proteksi blur ketat dengan pengecualian transisi Fullscreen internal.

### Fase 5 — Verifikasi Teknis & Uji Kualitas
1. **Static & Build Check:**
   - `npx tsc --noEmit` (nol error TypeScript).
   - `npm run lint` (nol error/warning baru).
   - `npm test` (seluruh unit test existing tetap hijau).
   - `npm run build` (build produksi Next.js sukses tanpa error).
2. **Checklist Uji Manual (Desktop & Mobile):**
   - **eVoting:**
     - Klik foto kandidat tunggal & pasangan di halaman Publik (`kandidat`, `bilik`, `hasil`) dan Portal Admin (`kandidat`, `hasil`).
     - Klik foto di **kartu Bilik Suara** memastikan kandidat **tidak** otomatis terpilih.
     - Buka lightbox dari dalam **modal detail / modal konfirmasi / modal form admin** lalu tekan `Esc` memastikan modal induk tetap terbuka.
     - Uji pratinjau modal form admin (pasangan) bisa Prev/Next antara foto utama & wakil.
     - Uji zoom 100–300%, wheel, double-click, drag-to-pan, backdrop reset zoom dulu, putar kiri (`Shift+R`) & putar kanan (`R`), fullscreen, serta proteksi klik kanan di thumbnail & lightbox.
     - Uji Kotak Kosong & kandidat tanpa foto tidak membuka lightbox.
   - **Flipbook E-Library:**
     - Uji di desktop (2 halaman + `showCover: true`, toggle 1/2 halaman, zoom 75–200% langsung di toolbar, First/Last, Jump to Page, Fullscreen tanpa memicu layar blur palsu).
     - Uji di mobile (`< 640px`, 1 halaman otomatis, swipe balik halaman lancar, pinch-to-zoom, bar bawah ringkas, tidak re-init saat address bar berubah).
     - Uji Resume Last Page setelah menutup & membuka ulang buku (serta kepatuhan batas 10% di mode publik).
     - Uji buku halaman banyak memastikan memori stabil (eviction bekerja) dan skeleton tampil saat halaman dimuat.
