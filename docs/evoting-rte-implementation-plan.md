# Rencana Implementasi — Tiptap Rich Text Editor (RTE) Kandidat eVoting

Dokumen ini menjabarkan rencana implementasi penambahan **Tiptap Rich Text Editor (RTE)** pada field **Visi**, **Misi**, **Program Kerja**, dan **Informasi Tambahan** di modal Tambah/Edit Kandidat (`/portal/evoting/kandidat`), serta pembaruan seluruh titik render dan validasi/sanitasi HTML di backend.

---

## Ringkasan Keputusan Desain yang Disepakati

| Aspek | Keputusan Final |
| :--- | :--- |
| **Field yang Memakai RTE** | **Visi**, **Misi**, **Program Kerja**, dan **Informasi Tambahan** (`vision`, `mission`, `programs`, `additional_info`). |
| **Kelengkapan Toolbar Tiptap** | **Bold, Italic, Underline, Strikethrough, Subjudul (H3), Bullet List, Numbered List, Align (Left, Center, Right, Justify), Quote (Blockquote), Warna Teks & Highlight, Undo / Redo, dan Clear Formatting**. |
| **Tata Letak & Lebar Modal** | Modal Tambah/Edit Kandidat dilebarkan ke **`max-w-3xl`** dengan 4 editor RTE **bertumpuk vertikal** ke bawah. |
| **Cuplikan Visi di Kartu Kandidat** | **Opsi A (Teks polos ringkas)** via `stripHtmlToPlainText` + `line-clamp` agar tinggi kartu seragam dan rapi. |
| **Titik Render Rich Text** | Modal Detail Kandidat di `/evoting/kandidat` (Biodata/Info Tambahan, Visi, Misi, Program Kerja) **dan** Modal Detail Kandidat di `/evoting/bilik` (Visi, Misi, Program Kerja, serta tambahan Informasi Tambahan bila terisi). |
| **Validasi & Sanitasi Server-Side** | Naikkan batas karakter HTML (Visi `8.000`, Misi `15.000`, Program Kerja `15.000`, Info Tambahan `8.000`), sanitasi XSS otomatis via `src/lib/security/rich-text.ts`, serta normalisasi HTML kosong (`<p></p>`) menjadi `''`. |

---

## Fase Implementasi & Rincian File

### Fase 1 — Komponen Editor & Renderer Rich Text eVoting

1. **[BARU] `src/components/evoting/evoting-rich-text.tsx`**
   - **`EvotingRichTextEditor`**:
     - Menggunakan `@tiptap/react` (`useEditor`, `EditorContent`), `@tiptap/starter-kit` (termasuk `Bold`, `Italic`, `Underline`, `Strike`, `Heading` level 3, `BulletList`, `OrderedList`, `Blockquote`, `History` Undo/Redo), `@tiptap/extension-text-align` (`left`, `center`, `right`, `justify` untuk `heading` & `paragraph`), `@tiptap/extension-text-style`, `@tiptap/extension-color`, `@tiptap/extension-highlight`, dan `@tiptap/extension-placeholder`.
     - Menggunakan `prepareRichTextHtmlForEditor()` untuk inisialisasi/sinkronisasi nilai dari props (mendukung teks polos lama maupun HTML).
     - Toolbar ringkas, responsif, dengan tombol aktif yang jelas, pemilih warna teks & highlight (popover kecil dengan palet warna rapi + tombol reset), serta tombol **Clear Formatting** (`unsetAllMarks` + `clearNodes`).
     - Mengembalikan `''` jika hasil editor kosong secara teks (`stripHtmlToPlainText(html).trim() === ''`), sehingga tidak menyimpan `<p></p>` kosong.
     - Mendukung prop `minHeightClass` (mis. `min-h-[88px]` untuk Visi/Info Tambahan dan `min-h-[116px]` untuk Misi/Program Kerja) dan `disabled`.
   - **`EvotingRichTextContent`**:
     - Menerima `html?: string | null` dan `emptyText?: string` (default `'Belum diisi.'`).
     - Menjalankan `sanitizeRichTextHtml(prepareRichTextHtmlForEditor(html), 'content')` agar 100% aman terhadap XSS.
     - Merender dengan kelas styling khusus (`[&_ul]:list-disc`, `[&_ul]:pl-5`, `[&_ol]:list-decimal`, `[&_ol]:pl-5`, `[&_li]:my-0.5`, `[&_p]:mb-1.5`, `[&_h3]:text-sm [&_h3]:font-bold`, `[&_blockquote]:border-l-3 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:italic`, dll.) sehingga numbering, bullet, alignment, warna, dan highlight tampil rapi dan konsisten.

---

### Fase 2 — Sanitasi & Validasi Server-Side API Kandidat

1. **`src/app/api/evoting/admin/candidates/route.ts` (`POST`)**
   - Naikkan batas Zod: `vision: max(8000)`, `mission: max(15000)`, `programs: max(15000)`, `additionalInfo: max(8000)`.
   - Tambahkan helper `sanitizeCandidateRichField(raw: string)`: jalankan `sanitizeRichTextHtml(raw, 'content')`, lalu bila `stripHtmlToPlainText(clean).trim() === ''`, kembalikan `''`.
   - Terapkan pada `vision`, `mission`, `programs`, dan `additional_info` sebelum `insert`.
2. **`src/app/api/evoting/admin/candidates/[id]/route.ts` (`PATCH`)**
   - Naikkan batas Zod yang sama (`vision: max(8000)`, `mission: max(15000)`, `programs: max(15000)`, `additionalInfo: max(8000)`).
   - Terapkan sanitasi `sanitizeRichTextHtml(..., 'content')` + normalisasi kosong pada `vision`, `mission`, `programs`, dan `additional_info` sebelum `update`.

---

### Fase 3 — Integrasi RTE di Modal Admin & Pembaruan Semua Titik Render

1. **`src/app/portal/evoting/kandidat/page.tsx`**
   - **Modal Tambah/Edit Kandidat:**
     - Lebarkan kontainer modal dari `max-w-xl` menjadi `max-w-3xl`.
     - Ganti 4 `<textarea>` (`Visi`, `Misi`, `Program Kerja`, `Informasi Tambahan`) dengan `EvotingRichTextEditor` yang tersusun vertikal (gunakan `key` yang ikut berganti saat ganti kandidat/buka modal agar state Tiptap selalu segar).
   - **Kartu Kandidat (Cuplikan Visi):**
     - Render cuplikan visi menggunakan `stripHtmlToPlainText(c.vision)` di dalam `<p className="text-xs text-slate-600 mt-2 line-clamp-2 break-words">` (hanya tampil bila teks polos tidak kosong).
2. **`src/app/evoting/kandidat/page.tsx`**
   - **Kartu Kandidat (Cuplikan Visi):**
     - Render cuplikan visi menggunakan `stripHtmlToPlainText(c.vision)` dengan `line-clamp-3` (hanya tampil bila teks polos tidak kosong).
   - **Modal Detail Kandidat (3 Tab):**
     - Tab `Biodata`: Render `detailCandidate.additional_info` dengan `EvotingRichTextContent` (hanya tampil bila `stripHtmlToPlainText(detailCandidate.additional_info)` tidak kosong).
     - Tab `Visi & Misi`: Render `detailCandidate.vision` dan `detailCandidate.mission` dengan `EvotingRichTextContent`.
     - Tab `Program Kerja`: Render `detailCandidate.programs` dengan `EvotingRichTextContent`.
3. **`src/app/evoting/bilik/page.tsx`**
   - **Modal Detail Kandidat di Bilik Suara:**
     - Render `detailTarget.candidate.vision`, `mission`, `programs` dengan `EvotingRichTextContent`.
     - Tambahkan blok **Informasi Tambahan** (menggunakan `EvotingRichTextContent`) apabila `stripHtmlToPlainText(detailTarget.candidate.additional_info)` tidak kosong.

---

## Rencana Verifikasi & Pengujian

1. **Unit Tests (`src/lib/domain/__tests__/evoting.test.ts`):**
   - Tambahkan unit test untuk memastikan `sanitizeRichTextHtml` + `stripHtmlToPlainText` mempertahankan format Tiptap yang diizinkan (`<ol>`, `<ul>`, `<li>`, `<strong>`, `<em>`, `<u>`, `style="text-align: justify"`, `<h3>`, `<blockquote>`, warna/highlight) sekaligus membuang tag/atribut berbahaya (`<script>`, `onerror=...`), serta mengubah `<p></p>` kosong menjadi `''`.
2. **Validasi Otomatis:**
   - Jalankan `npm test`, `npx tsc --noEmit`, dan `npx eslint` pada seluruh file yang dimodifikasi/dibuat hingga 0 error.
3. **Pemeriksaan Manual Pasca-Implementasi:**
   - Buka `/portal/evoting/kandidat` → klik Tambah/Edit Kandidat → uji format Bold, Italic, Underline, Bullet, Numbering, Align (Left/Center/Right/Justify), warna/highlight, Undo/Redo, Clear Formatting pada Visi, Misi, Program Kerja, dan Informasi Tambahan → Simpan.
   - Verifikasi cuplikan Visi di kartu kandidat tampil sebagai teks polos rapi (tanpa tag HTML), sedangkan di Modal Detail `/evoting/kandidat` dan `/evoting/bilik` seluruh format kaya tampil persis sesuai yang diketik.
