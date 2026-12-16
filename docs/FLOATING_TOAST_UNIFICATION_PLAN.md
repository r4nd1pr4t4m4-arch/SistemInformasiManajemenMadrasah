# Rencana Implementasi Penyeragaman Floating Toast Notifikasi Global

**Unifikasi Seluruh Notifikasi Toast Aplikasi (Portal, eVoting, Koperasi, CBT, CMS, Keuangan, Layanan, Survei, Akun & Halaman Publik) ke `ToastProvider` Global di Bawah Navbar**

- **Tanggal Rencana:** 15 Desember 2026
- **Status:** Implementasi Fase 1–5 & Audit Codebase Fase 6 Selesai (0 error ESLint; menunggu eksekusi `npm run build` / `tsc --noEmit` pada RAM memadai & QA Manual)
- **Modul Terdampak:** Root Layout (`ToastProvider` & `globals.css`), Modul Koperasi (25+ halaman dashboard & halaman auth), Modul eVoting (Portal & Publik), Modul CBT (Portal, Exam Runner & Login), Modul Akademik/Penilaian/SDM (penghapusan `useAkademikToast`/`AkademikToast`), Modul CMS, Keuangan, Layanan, Survei, Akun, PPDB, Auth Publik, serta Dokumentasi Standar (`docs/FLOATING_TOAST_STANDARD.md`).

---

## 1. Ringkasan Eksekutif

Saat ini notifikasi toast di aplikasi masih terfragmentasi menjadi lima pola berbeda:
1. **4 file** sudah menggunakan `useToast()` global dari `src/components/providers/toast-provider.tsx`.
2. **18 file** menggunakan `useAkademikToast` / `<AkademikToast />` dari `src/components/portal/akademik/akademik-ui.tsx`.
3. **22 file** menggunakan state toast lokal dengan posisi floating `top-20` yang ditulis ulang secara manual.
4. **2 area** menggunakan floating toast di posisi **bawah** (bukan di bawah navbar): `KoperasiDashboardShell` (`fixed bottom-20 right-4 lg:bottom-6`, mencakup 25 halaman dashboard koperasi) dan `antiCheatNotice` di `cbt-exam-modals.tsx` (`fixed bottom-4 left-1/2`), serta 3 halaman survei (`fixed bottom-...`).
5. **~34+ halaman/komponen** masih menampilkan notifikasi feedback aksi atau error validasi form secara **inline** (tidak floating), termasuk modul **eVoting**, **CBT**, sebagian **CMS**, **Keuangan**, **Layanan**, **Akun**, serta form publik/auth/PPDB/responden survei.

Rencana ini bertujuan menyatukan **100% notifikasi toast** ke satu *Single Source of Truth* (`ToastProvider` global di `src/app/layout.tsx`) dengan standar visual, posisi, layering, aksesibilitas, siklus hidup, dan dukungan dark mode (Koperasi) yang seragam di seluruh aplikasi, disertai dokumen standar resmi di `docs/FLOATING_TOAST_STANDARD.md`.

---

## 2. Keputusan Desain & Aturan Standar yang Telah Disepakati

| Area | Keputusan Final |
| :--- | :--- |
| **Arsitektur** | Seluruh halaman — termasuk 22 halaman floating lokal dan 18 halaman `AkademikToast` — disatukan ke `useToast()` dari `ToastProvider` global. `useAkademikToast` & `<AkademikToast />` dihapus bersih tanpa wrapper warisan. |
| **Integrasi Koperasi** | `KoperasiDashboardShell` meneruskan `showToast(msg, type)` ke `useToast()` global, menghapus state/JSX toast lokal di shell, memperluas dukungan tipe ke `'success' \| 'error' \| 'warning' \| 'info'`, serta menyinkronkan status dark mode (`kop_dark_mode`) ke `ToastProvider`. |
| **Posisi & Layering** | `fixed top-20 right-4 sm:right-6 z-[85] print:hidden` — selalu tepat di bawah navbar (`h-16`), tampil di atas semua modal/lightbox (`z-50`–`z-[75]`), tetap di bawah lockscreen kritis CBT (`z-[90]`), dan tidak ikut tercetak saat `window.print()`. |
| **Responsif & Klik** | Container `max-w-sm sm:max-w-md w-[calc(100vw-2rem)] pointer-events-none`; kartu toast `pointer-events-auto` agar tidak menghalangi klik elemen di belakangnya. |
| **Tampilan (Light Mode)** | `rounded-2xl p-3.5 sm:p-4 border text-xs font-medium shadow-xl backdrop-blur-md`, warna soft translucent per tipe (`emerald-50/95`, `rose-50/95`, `amber-50/95`, `sky-50/95`), teks `break-words`, perbaikan bug warna ikon `info` menjadi `text-sky-600`. |
| **Tampilan (Dark Mode Koperasi)** | Varian dark translucent + blur (`bg-emerald-950/95 border-emerald-800 text-emerald-100`, `bg-rose-950/95 border-rose-800 text-rose-100`, `bg-amber-950/95 border-amber-800 text-amber-100`, `bg-sky-950/95 border-sky-800 text-sky-100`) aktif otomatis selama berada di dashboard Koperasi mode gelap, dan kembali ke `light` saat unmount. |
| **Animasi Masuk** | Animasi *fade + slide* halus dari kanan/atas melalui keyframe CSS ringan di `globals.css`, menghormati `motion-reduce:animate-none`. |
| **Aksesibilitas** | Container `aria-live="polite"`; kartu `role="alert"` untuk tipe `error` dan `role="status"` untuk `success`/`warning`/`info`; tombol tutup (`X`) ber-`aria-label="Tutup notifikasi"` dengan touch target `min-w-[36px] min-h-[36px]`. |
| **Tumpukan & Deduplikasi** | Maksimal **4 kartu** tampil bersamaan. Jika `(type, text)` yang identik sudah tampil, tidak dibuat kartu duplikat melainkan timer kartu yang ada di-reset. |
| **Durasi Auto-Dismiss** | Dibedakan berdasarkan tipe: **`5000ms`** untuk `success` & `info`; **`6500ms`** untuk `warning` & `error`. |
| **Pause-on-Hover / Focus** | Aktif **per kartu**: saat kursor hover (`onMouseEnter`) atau fokus keyboard (`onFocus`) berada di atas kartu toast, sisa waktu countdown kartu tersebut dijeda; saat keluar (`onMouseLeave` / `onBlur`), sisa waktu dilanjutkan. |
| **Perilaku Pindah Halaman** | Toast otomatis di-clear setiap `pathname` berubah (`usePathname()`), kecuali dipanggil dengan opsi `{ persistOnNavigate: true }` (untuk pesan yang langsung diikuti redirect, mis. login/logout/registrasi berhasil). |
| **CBT `antiCheatNotice`** | Dipindahkan dari bawah tengah (`fixed bottom-4 left-1/2`) ke floating `top-20` kanan atas via `useToast().warning(...)`. |
| **Batas Toast vs Inline** | **Error validasi form** diganti penuh menjadi floating toast (tanpa kotak error inline duplikat). **Error fetch data awal dengan tombol *"Coba Lagi"*** tetap tampil inline bersama tombol retry-nya. **Tampilan hasil akhir permanen** (mis. kartu nomor registrasi PPDB, ucapan selesai survei) tetap di halaman. **Banner status persisten** (`AppStateMonitor`, `push-opt-in-banner`, `offline-queue-panel`, `review-summary-banner`) tetap sebagai banner, sementara notifikasi hasil aksi di dalamnya diarahkan ke `useToast()`. |
| **Dokumentasi** | Aturan final didokumentasikan secara permanen di `docs/FLOATING_TOAST_STANDARD.md` sekaligus ringkasannya di JSDoc `src/components/providers/toast-provider.tsx`. |

---

## 3. Spesifikasi Teknis `ToastProvider` Global

### 3.1. Perubahan API (`src/components/providers/toast-provider.tsx`)

API tetap **100% *backward-compatible*** dengan pemanggilan lama (`showToast(type, text, durationMs?)`):

```ts
export type ToastType = 'success' | 'warning' | 'error' | 'info';
export type ToastTheme = 'light' | 'dark';

export interface ToastOptions {
  durationMs?: number;
  persistOnNavigate?: boolean;
}

export type ToastOptionArg = number | ToastOptions;

export interface ToastContextValue {
  showToast: (type: ToastType, text: string, options?: ToastOptionArg) => void;
  success: (text: string, options?: ToastOptionArg) => void;
  warning: (text: string, options?: ToastOptionArg) => void;
  error: (text: string, options?: ToastOptionArg) => void;
  info: (text: string, options?: ToastOptionArg) => void;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
  setTheme: (theme: ToastTheme) => void;
}
```

### 3.2. Mekanisme Internal yang Diperbarui

1. **Default Durasi per Tipe:**
   - `success` / `info` → `5000ms`
   - `warning` / `error` → `6500ms`
2. **Deduplikasi `(type, text)`:**
   - Cek apakah item dengan `type` dan `text.trim()` yang sama sudah ada di state `toasts`.
   - Jika sudah ada: bersihkan timer lama, perbarui `durationMs`/`remainingMs`/`persistOnNavigate` (jika `true`), dan mulai ulang timer tanpa menambah kartu baru.
   - Jika belum ada: tambahkan ke daftar dan batasi maksimal 4 item (`slice(-4)`), bersihkan timer untuk item yang tergusur jika jumlah melebihi 4.
3. **Pause-on-Hover & Focus (Per Kartu):**
   - Simpan metadata timer per `id`: `{ timeoutId, startedAt, remainingMs, paused }`.
   - `pauseToast(id)`: hentikan `timeoutId`, hitung `remainingMs = Math.max(400, remainingMs - (Date.now() - startedAt))`, set `paused = true`.
   - `resumeToast(id)`: jika `paused`, buat `setTimeout` baru dengan `remainingMs`, perbarui `startedAt = Date.now()`, set `paused = false`.
4. **Auto-Clear Saat Pindah Halaman (`usePathname()`):**
   - Pantau perubahan `pathname` dengan `useRef(pathname)`.
   - Saat `pathname` berubah: hapus semua toast yang `persistOnNavigate !== true` beserta timernya; toast dengan `persistOnNavigate: true` tetap dipertahankan hingga timernya selesai (dan flag-nya ditandai agar dibersihkan pada navigasi berikutnya).
5. **Tema Dark Mode (`setTheme`):**
   - `KoperasiDashboardShell` menyinkronkan via `useEffect`:
     ```ts
     useEffect(() => {
       setTheme(darkMode ? 'dark' : 'light');
       return () => setTheme('light');
     }, [darkMode, setTheme]);
     ```
6. **Animasi CSS (`src/app/globals.css`):**
   - Tambahkan keyframe `@keyframes toast-slide-in` (opacity `0 → 1`, `translate3d(12px, -6px, 0) → translate3d(0, 0, 0)`, durasi `220ms cubic-bezier(0.22, 1, 0.36, 1)`) dan class utilitas `.animate-toast-in` dengan `motion-reduce:animate-none`.

---

## 4. Rencana Eksekusi Bertahap (Fase 1–6)

Setiap fase dikerjakan secara terukur dan terisolasi per modul agar mudah diverifikasi dan minim risiko regresi.

### Fase 1 — Fondasi Global, Dokumentasi Standar, Modul Koperasi & Modul eVoting

- **Fondasi & Dokumentasi:**
  - [x] Buat dokumen standar resmi `docs/FLOATING_TOAST_STANDARD.md`.
  - [x] Tambahkan keyframe `.animate-toast-in` di `src/app/globals.css`.
  - [x] Upgrade `src/components/providers/toast-provider.tsx` (API baru + backward-compatible, `z-[85]`, `print:hidden`, dark/light theme, deduplikasi, durasi 5000ms/6500ms, pause-on-hover/focus per kartu, auto-clear lintas `pathname` + `persistOnNavigate`, animasi masuk, fix ikon `info` menjadi `text-sky-600`, touch-target tombol tutup `min-w-[36px] min-h-[36px]`).
- **Modul Koperasi (mencakup 25+ halaman dashboard + halaman auth):**
  - [x] `src/components/koperasi/KoperasiDashboardShell.tsx`: hapus state `toast` lokal & blok JSX toast kanan-bawah; teruskan `showToast(msg, type)` (dukung `'success' | 'error' | 'warning' | 'info'`) ke `useToast()`; sinkronkan `darkMode` ke `setTheme(...)`.
  - [x] `src/app/koperasi/login/page.tsx`: pindahkan error/notice validasi form ke `useToast()` (`persistOnNavigate: true` untuk pesan login berhasil sebelum redirect).
  - [x] `src/app/koperasi/register/page.tsx`: pindahkan error validasi form ke `useToast()` (pertahankan layar sukses pendaftaran permanen jika ada).
- **Modul eVoting (Portal & Publik):**
  - [x] `src/app/portal/evoting/pemilihan/page.tsx`: migrasi `notice` inline → `useToast()`.
  - [x] `src/app/portal/evoting/kandidat/page.tsx`: migrasi `notice` & feedback inline → `useToast()`.
  - [x] `src/app/portal/evoting/pemilih/page.tsx`: migrasi `notice` inline → `useToast()`.
  - [x] `src/app/portal/evoting/pengaturan/page.tsx`: migrasi error validasi & sukses simpan (`errorMsg` / `logoUploadError` / sukses) → `useToast()` (pertahankan error fetch awal dengan tombol retry jika ada).
  - [x] `src/app/portal/evoting/page.tsx`, `src/app/portal/evoting/hasil/page.tsx`, `src/app/portal/evoting/log/page.tsx`: audit feedback aksi & pastikan konsisten dengan `useToast()`.
  - [x] `src/app/evoting/page.tsx`: migrasi validasi form login bilik (`errorMsg`, `successMsg` + `persistOnNavigate: true` sebelum redirect ke `/evoting/bilik`) → `useToast()`.
  - [x] `src/app/evoting/bilik/page.tsx`, `src/app/evoting/kandidat/page.tsx`, `src/app/evoting/hasil/page.tsx`: migrasi feedback aksi/validasi ke `useToast()`, pertahankan error fetch halaman penuh yang memiliki tombol muat ulang.

### Fase 2 — Modul CBT (Portal Admin/Guru, Exam Runner & Login CBT)

- **Portal CBT (9 halaman):**
  - [x] `src/app/portal/cbt/page.tsx`
  - [x] `src/app/portal/cbt/bank-soal/page.tsx`
  - [x] `src/app/portal/cbt/ujian/page.tsx`
  - [x] `src/app/portal/cbt/peserta/page.tsx`
  - [x] `src/app/portal/cbt/monitoring/page.tsx`
  - [x] `src/app/portal/cbt/nilai/page.tsx`
  - [x] `src/app/portal/cbt/analisis/page.tsx`
  - [x] `src/app/portal/cbt/media/page.tsx`
  - [x] `src/app/portal/cbt/pengaturan/page.tsx` (`statusMsg` inline → `useToast()`)
- **CBT Exam Runner, Komponen & Login:**
  - [x] `src/components/cbt/cbt-exam-modals.tsx` & `src/components/cbt/cbt-exam-runner-client.tsx`: pindahkan `antiCheatNotice` (sebelumnya `fixed bottom-4 left-1/2`) ke `useToast().warning(...)` di `top-20` kanan atas dan bersihkan JSX toast bawah-tengah.
  - [x] `src/components/cbt/cbt-matching-board.tsx`: migrasi feedback lokal → `useToast()`.
  - [x] `src/app/cbt/login/page.tsx`: migrasi error validasi/login & notice sesi berakhir ke `useToast()` (`persistOnNavigate: true` saat login berhasil).

### Fase 3 — Modul Akademik, Penilaian & SDM (Penghapusan Bersih `AkademikToast`)

- **Hapus `useAkademikToast` & `AkademikToast`:**
  - [x] `src/components/portal/akademik/akademik-ui.tsx`: hapus `ToastState`, `useAkademikToast`, dan `AkademikToast` setelah seluruh konsumennya dimigrasi.
- **Migrasi 18 Konsumen `AkademikToast` langsung ke `useToast()`:**
  - [x] `src/app/portal/akademik/jurnal-acara/page.tsx`
  - [x] `src/app/portal/akademik/tahun-ajaran/page.tsx`
  - [x] `src/app/portal/penilaian/leger/page.tsx`
  - [x] `src/app/portal/sdm/gtk/page.tsx`
  - [x] `src/app/portal/sdm/gtk-kinerja/page.tsx`
  - [x] `src/app/portal/sdm/orang-tua/page.tsx`
  - [x] `src/app/portal/sdm/siswa/page.tsx`
  - [x] `src/components/portal/akademik/acara-workspace.tsx`
  - [x] `src/components/portal/akademik/buku-induk-workspace.tsx`
  - [x] `src/components/portal/akademik/kalender-workspace.tsx`
  - [x] `src/components/portal/akademik/kelas-jadwal-workspace.tsx`
  - [x] `src/components/portal/akademik/piket-kelas-workspace.tsx`
  - [x] `src/components/portal/akademik/presensi-workspace.tsx`
  - [x] `src/components/portal/akademik/rekap-absensi-workspace.tsx`
  - [x] `src/components/portal/akademik/ujian-workspace.tsx`
  - [x] `src/components/portal/penilaian/assessment-workspace.tsx`
  - [x] `src/components/portal/penilaian/kkm-settings-workspace.tsx`
  - [x] `src/components/portal/penilaian/raport-workspace.tsx`
- **Halaman/Komponen Akademik & SDM Lainnya:**
  - [x] `src/app/portal/akademik/presensi/qr-gerbang/page.tsx`
  - [x] `src/components/sdm/self-sdm-workspace.tsx`
  - [x] `src/components/sdm/sdm-document-section.tsx`
  - [x] `src/components/portal/sdm/alumni-workspace.tsx`
  - [x] `src/components/portal/sdm/alumni/alumni-board-section.tsx`
  - [x] `src/components/portal/sdm/alumni/alumni-graduation-docs-modal.tsx`
  - [x] `src/components/portal/siswa/biodata-dokumen-workspace.tsx`

### Fase 4 — Modul CMS, Keuangan & Layanan (Inline + Penyatuan Floating Lokal)

- **Modul CMS (9 halaman):**
  - [x] Inline → `useToast()`: `faq/page.tsx`, `galeri/page.tsx`, `pengaduan/page.tsx`, `prestasi/page.tsx`.
  - [x] Floating lokal → `useToast()`: `berita/page.tsx`, `manajemen-ppdb/page.tsx`, `ppdb/page.tsx`, `profil/page.tsx`, `sarana-prasarana/page.tsx`.
- **Modul Keuangan (8 file):**
  - [x] Inline → `useToast()`: `kas-rkas/page.tsx`, `rab/page.tsx`.
  - [x] Floating lokal → `useToast()`: `spp/pengayaan/page.tsx`, `spp/verifikasi-bukti/page.tsx`, `tabungan/pengayaan/page.tsx`, `honorarium-workspace.tsx`, `spp-workspace.tsx`, `tabungan-workspace.tsx`.
- **Modul Layanan, Komunikasi & Pembelajaran (13 file):**
  - [x] Inline → `useToast()`: `layanan/bk/kasus/page.tsx`, `layanan/ekstrakurikuler/page.tsx`, `layanan/guru-wali/tahfidz/page.tsx`, `layanan/persuratan/template/page.tsx`, `src/components/persuratan/tte-management-client.tsx` (`otpNotice`).
  - [x] Floating lokal → `useToast()`: `layanan/alumni/page.tsx`, `layanan/bk/page.tsx`, `layanan/guru-wali/page.tsx`, `layanan/persuratan/page.tsx`, `komunikasi/page.tsx`, `pembelajaran/page.tsx`, `perpustakaan-workspace.tsx`, `self-service-persuratan-workspace.tsx`, `src/components/persuratan/persuratan-publik-client.tsx`.

### Fase 5 — Modul Survei, Akun, Auth/Publik, PPDB & Komponen Banner Sisa

- **Modul Survei (Portal Admin & Responden):**
  - [x] Portal Admin (sebelumnya floating bawah `fixed bottom-...` → `useToast()`): `portal/survei/manajemen/page.tsx`, `portal/survei/monitoring/page.tsx`, `portal/survei/laporan/page.tsx`.
  - [x] Responden Survei (validasi form → `useToast()`, layar selesai survei tetap di halaman): `src/app/survei/orang-tua/[slug]/page.tsx`, `src/components/survei/survey-module-runner.tsx` (mencakup `orang-tua-survei-client.tsx`, `siswa-survei-client.tsx`, `gtk-survei-client.tsx`).
- **Modul Akun & Akses:**
  - [x] `src/app/portal/akun/profil/page.tsx` (floating lokal → `useToast()`)
  - [x] `src/app/portal/akun/kata-sandi/page.tsx` (inline → `useToast()`)
  - [x] `src/app/portal/akun/keamanan/page.tsx` (inline → `useToast()`)
  - [x] `src/app/portal/akun/mfa/page.tsx` (inline → `useToast()`)
  - [x] `src/app/portal/koperasi-akses/page.tsx` (inline → `useToast()`)
- **Auth Publik, PPDB & Alumni Publik:**
  - [x] `src/app/login/page.tsx` (error validasi/OTP → `useToast()`, `persistOnNavigate: true` saat login sukses)
  - [x] `src/app/reset-kata-sandi/page.tsx` (validasi/feedback → `useToast()`, pertahankan layar sukses permanen)
  - [x] `src/components/ppdb/ppdb-content.tsx` & `src/components/ppdb/mutasi-content.tsx` (error validasi form → `useToast()`, pertahankan kartu nomor registrasi sukses permanen)
  - [x] `src/components/alumni/alumni-client.tsx` (inline → `useToast()`)
- **Hasil Aksi di Banner Persisten:**
  - [x] `src/components/notifications/push-opt-in-banner.tsx`: pertahankan banner opt-in, arahkan feedback hasil aktifkan/gagal ke `useToast()`.
  - [x] `src/components/pwa/offline-queue-panel.tsx`: pertahankan panel antrean offline, arahkan feedback hasil sinkronisasi/hapus ke `useToast()`.

### Fase 6 — Verifikasi Otomatis, Audit Codebase & QA Checklist

- [ ] Jalankan `npx tsc --noEmit` — pastikan **0 error TypeScript**. *(Catatan: eksekusi dari lingkungan agent terhenti karena keterbatasan RAM host; verifikasi ESLint per fase sudah lulus 0 error di seluruh file terdampak.)*
- [x] Jalankan audit grep menyeluruh pada `src/app` dan `src/components`:
  - `useAkademikToast` / `AkademikToast` → **0 hasil**.
  - State lokal `[toast, setToast]` & `toastTimerRef` di luar `toast-provider.tsx` → **0 hasil**.
  - Toast floating dengan posisi `fixed bottom-` atau duplikat `fixed top-20` di luar `toast-provider.tsx` → **0 hasil**.
  - Total **98 file** kini terhubung langsung ke `useToast()` global (+ 25 halaman dashboard Koperasi via `KoperasiDashboardShell`).
- [ ] Verifikasi `npm run build` berjalan sukses tanpa error/warning baru. *(Catatan: perlu dijalankan langsung pada terminal lokal saat RAM host longgar.)*
- [ ] Uji manual (QA):
  - Posisi floating `top-20 right-4 sm:right-6` di bawah navbar pada desktop & mobile (Portal, Koperasi, eVoting, CBT, halaman publik).
  - Dark mode Koperasi: toggle mode gelap/terang langsung mengubah tampilan toast, lalu keluar ke Portal otomatis kembali ke mode terang.
  - Modal/lightbox (`z-50`–`z-[75]`): toast tetap tampil di atas backdrop (`z-[85]`).
  - Deduplikasi pesan identik + tumpukan maks. 4 toast.
  - Durasi 5 detik (`success`/`info`) vs 6,5 detik (`warning`/`error`) + pause-on-hover per kartu.
  - Auto-clear saat pindah halaman vs `persistOnNavigate: true` saat redirect login.
  - `print:hidden`: toast tidak ikut tercetak pada pratinjau cetak (`Ctrl+P`).

---

## 5. Batasan Scope & Pengecualian (Tidak Diubah ke Toast)

Komponen berikut **sengaja dipertahankan** di halaman agar tidak merusak fungsionalitas atau kejelasan alur:
1. **Error Fetch Data Awal dengan Tombol *"Coba Lagi"*** (mis. `ErrorState`, `AkademikErrorBanner`, atau error state halaman penuh dengan tombol reload/retry).
2. **Tampilan Hasil Akhir Permanen** (mis. kartu Nomor Registrasi PPDB setelah submit berhasil, layar ucapan selesai mengisi survei, halaman `/evoting/sukses`).
3. **Banner Status Persisten** (`AppStateMonitor` untuk status offline/maintenance, `push-opt-in-banner`, `offline-queue-panel`, `review-summary-banner` — hanya notifikasi hasil aksi di dalamnya yang memakai `useToast()`).
4. **Overlay Keamanan Penuh CBT** (`z-[80]`–`z-[90]` untuk fullscreen lock/peringatan pelanggaran berat yang mengharuskan aksi eksplisit peserta).

---

## 6. Risiko & Mitigasi

| Risiko | Mitigasi |
| :--- | :--- |
| **Perbedaan urutan argumen `showToast`** antar file lama (`showToast(type, text)` vs `showToast(text, type)` vs `type: 'ok' \| 'err'`) | Selalu gunakan helper eksplisit `toast.success(msg)` / `toast.error(msg)` / `toast.warning(msg)` / `toast.info(msg)` saat migrasi tiap file agar bebas tertukar argumen; khusus `KoperasiDashboardShell`, pertahankan wrapper `(msg, type)` di context shell. |
| **Toast redirect hilang terlalu cepat** karena auto-clear `pathname` | Setiap pemanggilan toast yang langsung diikuti `router.push(...)` (login, logout, registrasi) diberi opsi `{ persistOnNavigate: true }`. |
| **Regresi TypeScript karena banyaknya file (~85 file)** | Eksekusi bertahap per fase dan jalankan `npx tsc --noEmit` untuk memverifikasi keamanan tipe sebelum menutup pekerjaan. |
| **Komponen klien yang dirender di luar `ToastProvider`** | `ToastProvider` sudah berada di root `src/app/layout.tsx`, sehingga seluruh route (Portal, Koperasi, eVoting, CBT, dan halaman publik) otomatis tercakup. |

---

## 7. Kriteria Selesai (*Definition of Done*)

1. Seluruh notifikasi toast di aplikasi berjalan melalui satu `ToastProvider` global di bawah navbar (`fixed top-20 right-4 sm:right-6 z-[85] print:hidden`).
2. Tidak ada lagi toast inline, toast kanan-bawah, toast lokal manual, maupun `useAkademikToast`/`AkademikToast` tersisa.
3. Koperasi memiliki varian dark mode toast yang tersinkronisasi otomatis, dan seluruh modul (termasuk eVoting, CBT, dan form publik) mematuhi seluruh aturan standar.
4. Dokumen `docs/FLOATING_TOAST_STANDARD.md` tersedia dan sinkron dengan implementasi.
5. `npx tsc --noEmit` dan `npm run build` lulus tanpa error.
