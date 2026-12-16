# Standar Floating Toast Notifikasi Global (SIMMS)

Dokumen ini menetapkan standar resmi untuk seluruh notifikasi toast pada aplikasi SIMMS (Portal Akademik, Administrasi, Keuangan, Layanan, CMS, CBT, Survei, eVoting, Koperasi, serta Halaman Publik & Auth).

---

## 1. Sumber Kebenaran Tunggal (*Single Source of Truth*)

- Seluruh notifikasi toast **wajib** menggunakan hook `useToast()` dari `src/components/providers/toast-provider.tsx` (yang sudah terpasang secara global di root `src/app/layout.tsx`).
- **Dilarang** membuat state toast lokal (`useState` + JSX toast sendiri) di dalam halaman atau komponen.
- Khusus modul **Koperasi**, komponen di dalam dashboard koperasi dapat tetap memanggil `showToast(msg, type)` dari context `KoperasiDashboardShell` (yang meneruskan langsung ke `useToast()` global dan mendukung `'success' | 'error' | 'warning' | 'info'`).

---

## 2. Posisi, Layering, Responsivitas & Cetak

| Properti | Aturan Standar |
| :--- | :--- |
| **Posisi** | `fixed top-20 left-4 right-4 sm:left-auto sm:right-6` (tepat di bawah navbar `h-16`, tidak menutupi navbar/header, dan presisi di tepi viewport mobile). |
| **Z-Index** | `z-[85]` (tampil di atas seluruh modal & lightbox `z-50`–`z-[75]`, namun tetap di bawah lockscreen keamanan kritis CBT `z-[90]`). |
| **Responsif & Anti-Overflow** | Lebar desktop `sm:w-[min(28rem,calc(100vw-3rem))]`, tinggi maksimal `max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain no-scrollbar`, dan teks `[overflow-wrap:anywhere]` agar tidak terjadi overflow horizontal maupun vertikal pada mobile (termasuk mode landscape atau teks URL/token panjang). |
| **Interaksi Klik** | Container memakai `pointer-events-none`; setiap kartu toast memakai `pointer-events-auto` agar area kosong di sekitar toast tidak menghalangi klik pengguna. |
| **Mode Cetak** | `print:hidden` — notifikasi toast tidak boleh ikut tercetak pada `window.print()`. |

---

## 3. Tampilan Visual, Tema & Animasi

- **Bentuk & Tipografi:** `rounded-2xl p-3.5 sm:p-4 border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md`, teks memakai `leading-relaxed break-words`.
- **Animasi Masuk:** `.animate-toast-in` (*fade + slide* halus dari kanan/atas, `220ms`) dan wajib menghormati `motion-reduce:animate-none`.
- **Varian Warna Light Mode (Default):**
  - `success`: `bg-emerald-50/95 border-emerald-200 text-emerald-950` + ikon `CheckCircle2` (`text-emerald-600`)
  - `warning`: `bg-amber-50/95 border-amber-200 text-amber-950` + ikon `AlertTriangle` (`text-amber-600`)
  - `error`: `bg-rose-50/95 border-rose-200 text-rose-950` + ikon `AlertCircle` (`text-rose-600`)
  - `info`: `bg-sky-50/95 border-sky-200 text-sky-950` + ikon `Info` (`text-sky-600`)
- **Varian Warna Dark Mode (Koperasi):**
  - Disinkronkan otomatis oleh `KoperasiDashboardShell` via `setTheme('dark' | 'light')` dan kembali ke `'light'` saat unmount.
  - `success`: `bg-emerald-950/95 border-emerald-800 text-emerald-100` + ikon `text-emerald-400`
  - `warning`: `bg-amber-950/95 border-amber-800 text-amber-100` + ikon `text-amber-400`
  - `error`: `bg-rose-950/95 border-rose-800 text-rose-100` + ikon `text-rose-400`
  - `info`: `bg-sky-950/95 border-sky-800 text-sky-100` + ikon `text-sky-400`

---

## 4. Aksesibilitas (a11y)

- Container memiliki `aria-live="polite"`.
- Kartu toast memiliki `role="alert"` untuk tipe `error` dan `role="status"` untuk tipe `success`, `warning`, dan `info`.
- Tombol tutup (`X`) memiliki `aria-label="Tutup notifikasi"` dengan area sentuh minimal `min-w-[36px] min-h-[36px]` agar ramah perangkat layar sentuh.

---

## 5. Perilaku & Siklus Hidup

1. **Durasi Auto-Dismiss:**
   - `success` & `info`: **`5000ms`**
   - `warning` & `error`: **`6500ms`**
   - Dapat dioverride secara eksplisit melalui argumen `options` bila diperlukan.
2. **Pause-on-Hover & Pause-on-Focus (Per Kartu):**
   - Timer auto-dismiss dijeda hanya pada kartu toast yang sedang di-hover (`onMouseEnter`) atau mendapat fokus keyboard (`onFocus`), lalu dilanjutkan sisa waktunya saat kursor/fokus meninggalkan kartu tersebut.
3. **Tumpukan & Deduplikasi:**
   - Maksimal **4 kartu** tampil bersamaan (kartu tertua dibersihkan bila melebihi 4).
   - Jika `(type, text)` yang identik sudah tampil, sistem tidak membuat kartu kembar melainkan me-reset timer kartu yang sudah ada.
4. **Auto-Clear Saat Pindah Halaman:**
   - Pemantau `usePathname()` dipisahkan ke komponen internal `<ToastRouteChangeWatcher />` di dalam `<Suspense fallback={null}>` agar 100% kompatibel dengan Next.js 16 `cacheComponents` & static prerendering.
   - Saat `pathname` berubah, seluruh toast aktif otomatis dibersihkan.
   - Untuk pesan yang langsung diikuti navigasi/redirect (mis. *"Login berhasil..."*, *"Logout berhasil"*, *"Sesi berakhir..."*), gunakan opsi `{ persistOnNavigate: true }` agar toast tetap sempat terbaca di halaman tujuan hingga timernya selesai.

---

## 6. Contoh Penggunaan

```tsx
'use client';

import { useToast } from '@/components/providers/toast-provider';

export function ExampleAction() {
  const toast = useToast();

  function handleSave() {
    toast.success('Perubahan berhasil disimpan.');
  }

  function handleValidationError() {
    toast.error('Nama lengkap wajib diisi minimal 3 karakter.');
  }

  function handleLoginSuccess() {
    toast.success('Login berhasil! Mengarahkan ke dashboard...', {
      persistOnNavigate: true,
    });
  }

  return null;
}
```

---

## 7. Batasan Penggunaan (Toast vs Inline/Banner)

- **Wajib menggunakan Floating Toast:**
  - Feedback hasil aksi (simpan, ubah, hapus, unggah, impor, ekspor, salin, kirim, verifikasi).
  - Error validasi form (termasuk form login, registrasi, reset kata sandi, bilik eVoting, PPDB, dan survei).
  - Peringatan sementara (termasuk `antiCheatNotice` di CBT Exam Runner).
- **Tetap dipertahankan di halaman (bukan toast):**
  - Error gagal memuat data awal halaman yang memiliki tombol *"Coba Lagi"* (`ErrorState`, `AkademikErrorBanner`).
  - Tampilan hasil akhir permanen (kartu Nomor Registrasi PPDB, ucapan selesai mengisi survei, halaman `/evoting/sukses`).
  - Banner status persisten (`AppStateMonitor`, `push-opt-in-banner`, `offline-queue-panel`, `review-summary-banner` — hanya notifikasi hasil aksi di dalamnya yang memakai `useToast()`).
