# Rancangan Pengayaan Menyeluruh Modul Keuangan SIMMS

Dokumen ini menjadi cetak biru teknis dan fungsional untuk pengayaan ekosistem **Modul Keuangan SIMMS** secara bertahap, terstruktur, dan sistematis, mencakup:
1. **Buku Kas Umum (BKU) & BOS/BOSP — RKAM/RKAS Dinamis** (menyesuaikan profil institusi: Madrasah menggunakan **RKAM**, Sekolah Umum menggunakan **RKAS**).
2. **SPP & Iuran Komite** (beasiswa/keringanan, *batch billing*, dispensasi, bayar dari tabungan, surat bebas tunggakan ber-QR, dan EWS humanis).
3. **Tabungan Multi-Segmen** (Siswa, GTK, TU, Masyarakat Umum — *savings goals*, setoran kolektif wali kelas, integrasi honorarium GTK, rekonsiliasi teller).
4. **Integrasi Arus Kas Terpadu Semi-Otomatis (*Posting Queue*)**, **Transparansi Keuangan Publik (`/transparansi`)**, **Verifikasi Dokumen QR (`/verifikasi`)**, **Sinkronisasi Sarpras**, dan **Analitik Eksekutif Keuangan**.

---

## 0. Ringkasan Keputusan Arsitektur & Kebijakan (Disepakati)

| Area Kebijakan | Keputusan Final |
| :--- | :--- |
| **Terminologi RKAM vs RKAS** | Dinamis membaca `institution_settings.institution_type` (`MADRASAH` → **RKAM / BOS Madrasah / e-RKAM**; `SEKOLAH` → **RKAS / BOSP / ARKAS**) dan `education_level`. |
| **Kewenangan `BENDAHARA_KOMITE` di BKU & RKAM/RKAS** | Diberi hak **kelola penuh khusus sumber dana `KOMITE`** (pos anggaran & entri BKU dana Komite), sementara sumber dana `BOS`/`BOSP` dan lainnya bersifat *read-only*. |
| **Integrasi BKU ↔ SPP / Tabungan / Honorarium** | Mode **Semi-Otomatis**: transaksi sumber masuk ke **Antrean Posting (`finance_posting_queue`)** lalu diverifikasi & diposting oleh Bendahara/Bendahara Komite ke BKU dalam 1 klik. |
| **Kombinasi Potongan SPP (Saudara + Beasiswa)** | **Boleh ditumpuk berurutan (*stackable*)**: potongan Kelompok Saudara dihitung terlebih dahulu, dilanjutkan potongan Beasiswa/Keringanan, dengan batas bawah `Rp 0`. |
| **Koreksi Setelah Tutup Buku Bulanan BKU** | **Fleksibel Terkontrol**: bulan tertutup terkunci bagi Bendahara; hanya `KEPALA_LEMBAGA` atau `SUPERADMIN` yang dapat membuka kunci (*reopen*) dengan **alasan wajib** yang tercatat di `security_audit_logs`. |
| **Penarikan Tabungan Siswa & Bayar SPP dari Tabungan** | Diverifikasi oleh Pengelola Tabungan / Bendahara disertai **notifikasi real-time ke akun Orang Tua/Wali**. |
| **Alur Pengajuan RAB / Pencairan Internal (GTK → BKU)** | **2 Tahap Berjenjang**: `Pengaju (GTK/Waka/Panitia)` → `Verifikasi Ketersediaan Pagu (Bendahara)` → `Persetujuan (Kepala Lembaga)` → Pencairan & SPJ → BKU. |
| **Buku Pembantu & Penjadwalan Anggaran** | Mencakup **Buku Pembantu Kas Tunai, Bank, dan Pajak (PPN, PPh 21/22/23 + status setor)** serta pembagian alokasi **Tahap 1 & 2 / Triwulan 1–4** pada pos RKAM/RKAS. |
| **Halaman Transparansi Keuangan Publik** | Halaman khusus baru **`/transparansi`** dengan *toggle* independen di pengaturan CMS/Keuangan. Hanya menampilkan data **agregat** (nol PII/data individu). |
| **Tampilan Rekening Bank & QRIS Resmi Lembaga** | **Hanya tampil di Portal Personal** (setelah Orang Tua/Siswa login), tidak ditampilkan di halaman publik `/transparansi`. |
| **Total Dana Kelolaan Tabungan di Publik** | Dikendalikan **toggle terpisah dengan default NONAKTIF (`false`)**; statistik partisipasi, tabel fee, dan status rekonsiliasi dapat diaktifkan terpisah. |

---

## Bagian I — Fondasi Dinamis Profil Institusi (RKAM vs RKAS & 8 SNP)

### 1. Kondisi Awal & Masalah
Saat ini `institution_settings` telah memiliki kolom `institution_type` (`MADRASAH` | `SEKOLAH`) dan `education_level` (`MI`, `SD`, `MTS`, `SMP`, `MA`, `SMA`, `SMK`, `MAK`). Namun label di [src/config/portal-navigation.tsx](file:///e:/SIMMS/src/config/portal-navigation.tsx#L1058-L1060), [src/app/portal/keuangan/kas-rkas/page.tsx](file:///e:/SIMMS/src/app/portal/keuangan/kas-rkas/page.tsx), dan [src/app/api/keuangan/kas-rkas/route.ts](file:///e:/SIMMS/src/app/api/keuangan/kas-rkas/route.ts) masih tertulis statis sebagai `BOS/RKAS`.

### 2. Helper Domain Dinamis (`src/lib/domain/finance-terminology.ts`)
Menyediakan fungsi terpusat `resolveFinanceTerminology(institutionType, educationLevel)` yang dipakai konsisten di Frontend, Backend API, Ekspor PDF/Excel, dan Halaman Publik:

| Atribut | `MADRASAH` (`MI`, `MTS`, `MA`, `MAK`) | `SEKOLAH` (`SD`, `SMP`, `SMA`, `SMK`) |
| :--- | :--- | :--- |
| `planShort` | `RKAM` | `RKAS` |
| `planFull` | `Rencana Kerja dan Anggaran Madrasah` | `Rencana Kegiatan dan Anggaran Sekolah` |
| `grantShort` | `BOS Madrasah` | `BOSP` |
| `grantFull` | `Bantuan Operasional Sekolah Madrasah` | `Bantuan Operasional Satuan Pendidikan` |
| `moduleTitle` | `Buku Kas Umum & BOS/RKAM` | `Buku Kas Umum & BOSP/RKAS` |
| `externalSystem` | `e-RKAM & EDM (Kemenag)` | `ARKAS & Rapor Pendidikan (Kemendikdasmen)` |
| `committeeLabel` | `Komite Madrasah` | `Komite Sekolah` |
| `headLabel` | `Kepala Madrasah` | `Kepala Sekolah` |
| `fundingSources` | `BOS`, `KOMITE`, `YAYASAN`, `ZIS_WAKAF`, `HIBAH`, `LAINNYA` | `BOSP_REGULER`, `BOSP_KINERJA`, `BOSDA`, `KOMITE`, `YAYASAN`, `UNIT_PRODUKSI`, `HIBAH`, `LAINNYA` |

> **Kompatibilitas Mundur:** Nilai `funding_source = 'BOS'` yang sudah ada pada database tetap valid dan dipetakan secara mulus (pada `MADRASAH` tampil sebagai `BOS Madrasah`, pada `SEKOLAH` tampil sebagai `BOSP Reguler`).

### 3. Standarisasi 8 Standar Nasional Pendidikan (8 SNP)
Setiap pos anggaran (`budget_plans`) akan dikaitkan dengan `snp_standard` (1–8):
1. `SNP_1_KOMPETENSI_LULUSAN` — Pengembangan Standar Kompetensi Lulusan
2. `SNP_2_ISI` — Pengembangan Standar Isi
3. `SNP_3_PROSES` — Pengembangan Standar Proses
4. `SNP_4_PTK` — Pengembangan Pendidik dan Tenaga Kependidikan
5. `SNP_5_SARPRAS` — Pengembangan Sarana dan Prasarana
6. `SNP_6_PENGELOLAAN` — Pengembangan Standar Pengelolaan
7. `SNP_7_PEMBIAYAAN` — Pengembangan Standar Pembiayaan
8. `SNP_8_PENILAIAN` — Pengembangan dan Implementasi Sistem Penilaian

---

## Bagian II — Pengayaan Buku Kas Umum (BKU) & BOS/BOSP — RKAM/RKAS

### 1. Penjadwalan Tahap & Triwulan pada Pos Anggaran (`budget_plans`)
Penambahan kolom pada `budget_plans`:
- `snp_standard TEXT` (salah satu dari 8 SNP)
- `bos_component TEXT` (komponen Juknis BOS/BOSP, mis. PPDB, Perpustakaan, Pembelajaran/Ekskul, Asesmen, Administrasi, Langganan Daya & Jasa, Pemeliharaan Sarpras, Honorarium)
- `q1_plan NUMERIC(14,2) DEFAULT 0`, `q2_plan NUMERIC(14,2) DEFAULT 0`, `q3_plan NUMERIC(14,2) DEFAULT 0`, `q4_plan NUMERIC(14,2) DEFAULT 0`
- Tahap 1 = `q1_plan + q2_plan`, Tahap 2 = `q3_plan + q4_plan`, dengan validasi bahwa total TW1–TW4 tidak melampaui `allocated_amount` (atau otomatis menyinkronkan `allocated_amount`).
- **Budget Guardrail:** Peringatan visual & validasi saat pengeluaran (`KELUAR`) menyebabkan serapan > 90% (peringatan kuning) atau > 100% (peringatan merah dengan konfirmasi/justifikasi wajib).

### 2. RBAC Terperinci pada BKU & RKAM/RKAS
- `SUPERADMIN`, `OPERATOR`, `BENDAHARA`, `KEPALA_TU`: kelola penuh seluruh sumber dana.
- `BENDAHARA_KOMITE`: **kelola penuh (CRUD) khusus untuk `funding_source = 'KOMITE'`** pada `budget_plans` dan `cashbook_entries`; sumber dana lain (`BOS`/`BOSP`, `YAYASAN`, dll.) tetap tampil sebagai *read-only* untuk koordinasi anggaran.
- `KEPALA_LEMBAGA`: lihat seluruh data, menyetujui pengajuan RAB tahap 2, mengesahkan Tutup Buku Bulanan, dan membuka kunci (*reopen*) bulan terkunci.

### 3. Buku Pembantu Otomatis (Kas Tunai, Bank, & Pajak) & Kelengkapan SPJ
Penambahan kolom pada `cashbook_entries`:
- `payment_channel TEXT NOT NULL DEFAULT 'TUNAI' CHECK (payment_channel IN ('TUNAI', 'BANK', 'NON_TUNAI'))` → otomatis memisahkan **Buku Pembantu Kas Tunai** dan **Buku Pembantu Bank**.
- **Pencatatan Pajak Transaksi (`cashbook_taxes` atau kolom terstruktur):**
  - `tax_type TEXT` (`NONE`, `PPN`, `PPH_21`, `PPH_22`, `PPH_23`, `PAJAK_DAERAH`)
  - `tax_amount NUMERIC(14,2) DEFAULT 0`
  - `tax_status TEXT DEFAULT 'TIDAK_ADA'` (`TIDAK_ADA`, `BELUM_SETOR`, `SUDAH_SETOR`)
  - `tax_ntpn TEXT` (Nomor Transaksi Penerimaan Negara / kode billing)
  - `tax_paid_date DATE`
  - Menghasilkan tab **Buku Pembantu Pajak** lengkap dengan rekap pungut vs setor serta peringatan pajak yang belum disetor.
- **Checklist Kelengkapan SPJ (`spj_checklist JSONB`):**
  - `{ kuitansi: boolean, nota_faktur: boolean, bukti_pajak: boolean, dokumentasi_foto: boolean, bast: boolean }`
  - Menampilkan skor kesiapan audit SPJ (mis. `4/5 lengkap` atau `Siap Audit`) per transaksi dan agregat bulanan.
- **Kait ke Sumber Otomatis:** `source_module TEXT` (`MANUAL`, `SPP`, `TABUNGAN_FEE`, `HONORARIUM`, `RAB_REQUEST`), `source_ref_id UUID`, `linked_facility_id UUID`.

### 4. Alur Pengajuan RAB & Pencairan Dana Internal (GTK → Bendahara → Kepala Lembaga)
Tabel baru: `budget_requests` (beserta `budget_request_items` atau `items JSONB`).
Memungkinkan GTK (`GURU`, `WAKA_*`, `PEMBINA_EKSTRAKURIKULER`, `PEMBINA_OSIM`, `KEPALA_TU`, `STAF_TU`, `PUSTAKAWAN`) mengajukan kebutuhan dana kegiatan/operasional langsung ke Pos RKAM/RKAS.

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> PENDING_TREASURER : Ajukan RAB (GTK / Pengaju)
    PENDING_TREASURER --> REVISION_REQUESTED : Bendahara Minta Revisi / Pagu Kurang
    PENDING_TREASURER --> PENDING_HEADMASTER : Bendahara Verifikasi Pagu OK
    PENDING_TREASURER --> REJECTED : Bendahara Tolak
    PENDING_HEADMASTER --> REVISION_REQUESTED : Kepala Lembaga Minta Revisi
    PENDING_HEADMASTER --> APPROVED : Kepala Lembaga Setujui
    PENDING_HEADMASTER --> REJECTED : Kepala Lembaga Tolak
    REVISION_REQUESTED --> PENDING_TREASURER : Ajukan Ulang
    APPROVED --> DISBURSED : Bendahara Cairkan Dana
    DISBURSED --> LPJ_SUBMITTED : Pengaju Unggah Nota & LPJ
    LPJ_SUBMITTED --> CLOSED_POSTED : Bendahara Verifikasi LPJ & Catat ke BKU
```

- **Aturan Penting:**
  - Jika `budget_plan_id` bersumber dana `KOMITE`, verifikasi tahap 1 dapat dilakukan oleh `BENDAHARA_KOMITE` atau `BENDAHARA`.
  - Saat status `CLOSED_POSTED`, sistem otomatis membuat entri `cashbook_entries` (atau antrean posting) lengkap dengan tautan bukti LPJ dan checklist SPJ.

### 5. Tutup Buku Bulanan (*Monthly Closing*) & Berita Acara Pemeriksaan Kas
Tabel baru: `cashbook_monthly_closings`:
- `fiscal_year INT`, `month INT` (1–12), `funding_source TEXT` (atau `ALL`), `opening_balance`, `total_in`, `total_out`, `closing_balance`, `cash_on_hand`, `bank_balance`, `status` (`OPEN` | `CLOSED`), `closed_by`, `closed_at`, `approved_by`, `approved_at`, `verification_code` (terdaftar di `document_ledger` untuk QR `/verifikasi`), `reopen_count`, `last_reopen_reason`, `last_reopen_by`, `last_reopen_at`.
- **Aturan Kunci:**
  - Setiap transaksi pada `(fiscal_year, month)` berstatus `CLOSED` ditolak (`403`) untuk tambah/edit/hapus oleh Bendahara.
  - Hanya `KEPALA_LEMBAGA` atau `SUPERADMIN` yang dapat memanggil aksi `REOPEN_MONTH` dengan parameter `reason` minimal 10 karakter; sistem wajib mencatatnya ke `security_audit_logs`.
  - Mendukung cetak **Berita Acara Pemeriksaan Kas Bulanan (PDF + QR Verifikasi)**.

### 6. Sinkronisasi Belanja Modal BKU → Inventaris Sarpras (`facilities`)
- Pada transaksi `KELUAR` dengan kategori belanja modal/aset/pengadaan sarpras, muncul tombol **"Catat ke Inventaris Sarpras"**.
- Membuka modal praisi (nama aset, tahun perolehan, nilai perolehan, sumber dana, referensi BKU) yang langsung menambahkan data ke tabel `facilities` dan menyimpan `linked_facility_id` pada `cashbook_entries` agar tidak tercatat ganda.

### 7. Paket Ekspor Siap Lapor untuk Lembaga Eksternal
- **Ekspor Excel/PDF Format e-RKAM (Madrasah) / ARKAS (Sekolah):** tabel realisasi per 8 SNP & per Tahap/Triwulan.
- **Paket Laporan Komite / Yayasan:** khusus sumber dana `KOMITE` atau `YAYASAN`.
- **Paket Audit & Akreditasi BAN-PDM:** bundel rekap RKAM/RKAS, BKU, Buku Pembantu Kas/Bank/Pajak, dan rasio kelengkapan SPJ per tahun anggaran.

---

## Bagian III — Pengayaan Sub-Modul SPP & Iuran Komite

### 1. Skema Beasiswa, Keringanan & Subsidi Silang (*Stackable*)
Tabel baru:
- `scholarship_schemes`: `id`, `name` (mis. *Beasiswa Yatim*, *Keringanan Dhuafa*, *PIP/KIP*, *Prestasi Peringkat 1*, *Anak GTK*, *Program Orang Tua Asuh*), `scheme_type` (`BEASISWA`, `KERINGANAN`, `SUBSIDI_ORANG_TUA_ASUH`, `PIP_KIP`), `discount_type` (`PERCENT` | `FIXED`), `discount_value NUMERIC(14,2)`, `applies_to_categories TEXT[]` (mis. `['SPP', 'KOMITE']`), `is_public_visible BOOLEAN DEFAULT true`, `is_active BOOLEAN DEFAULT true`.
- `student_scholarships`: `id`, `student_id`, `scheme_id`, `academic_year_id`, `valid_from DATE`, `valid_until DATE`, `custom_discount_value NUMERIC(14,2)` (opsional override), `notes`, `status` (`AKTIF` | `SELESAI` | `DICABUT`), `approved_by`.

**Rumus Perhitungan Potongan Berurutan (*Stackable*, Floor `Rp 0`):**
1. Mulai dari `base_amount` (tarif `fee_types`).
2. Cek **Kelompok Saudara (`sibling_groups`)**: jika siswa berstatus *exempt* untuk kategori biaya yang berlaku → `sibling_discount = base_amount` (bebas 100%).
3. Sisa setelah diskon saudara: `after_sibling = max(0, base_amount - sibling_discount)`.
4. Terapkan **Beasiswa/Keringanan Aktif (`student_scholarships`)** yang cocok dengan kategori biaya & tanggal berlaku:
   - Jika `PERCENT`: `scholarship_discount = round(after_sibling * (val / 100))`
   - Jika `FIXED`: `scholarship_discount = min(after_sibling, val)`
   - Jika siswa memiliki >1 beasiswa aktif, dijumlahkan berurutan dengan batas bawah `0`.
5. `final_bill_amount = max(0, after_sibling - scholarship_discount)`.
6. Rincian `base_amount`, `sibling_discount`, `scholarship_discount`, dan `discount_notes` disimpan pada `student_bills` agar transparan di slip tagihan orang tua & laporan subsidi silang!

### 2. Terbitkan Tagihan Massal (*Batch Billing*)
- Aksi `BATCH_GENERATE_BILLS` di `/api/keuangan/spp`: pilih jenis biaya, tahun ajaran, rentang bulan (mis. 1 bulan atau 1 semester/6 bulan), target (semua siswa aktif / per tingkat / per rombel).
- Otomatis menghitung potongan Kelompok Saudara + Beasiswa/Keringanan untuk setiap siswa.
- **Anti-Duplikasi (*Idempotent*):** melewati siswa yang sudah memiliki tagihan untuk kombinasi `(student_id, fee_type_id, billing_month, billing_year)` dan menampilkan ringkasan: *berhasil dibuat, dilewati (sudah ada), total bebas 100%, total subsidi silang*.

### 3. Pengajuan Dispensasi / Cicilan / Penangguhan oleh Orang Tua
Tabel baru: `spp_dispensation_requests`:
- Orang tua/wali dari Portal Personal dapat mengajukan: `PENANGGUHAN_JATUH_TEMPO`, `RENCANA_CICILAN`, atau `PERMOHONAN_KERINGANAN` pada tagihan tertentu disertai alasan & dokumen pendukung opsional.
- Status: `MENUNGGU` → `DISETUJUI` / `DITOLAK` oleh `BENDAHARA`, `BENDAHARA_KOMITE`, atau `KEPALA_LEMBAGA`.
- Jika `PENANGGUHAN_JATUH_TEMPO` disetujui, `due_date` pada `student_bills` otomatis diperbarui dan orang tua mendapat notifikasi.

### 4. Kanal Pembayaran Resmi (Hanya di Portal Personal) & Bayar SPP dari Tabungan
- **Pengaturan Kanal Pembayaran (`institution_settings.finance_payment_channels JSONB`):** menyimpan daftar rekening bank resmi (Bank, No. Rekening, Atas Nama, peruntukan SPP/Komite) dan gambar QRIS resmi. **Hanya dikirim ke endpoint terautentikasi (`/api/portal/personal`)** — tidak pernah diekspos ke API publik.
- **Bayar SPP dari Saldo Tabungan (`PAY_BILL_FROM_SAVINGS`):**
  - Bendahara/Pengelola Tabungan memilih tagihan siswa + rekening tabungan aktif milik siswa tersebut.
  - Secara atomik: membuat transaksi `TARIK` pada `savings_transactions` (tanpa fee penarikan untuk pembayaran SPP internal — dapat dikonfigurasi), mencatat pembayaran pada `bill_payments` (`payment_method = 'TABUNGAN'`), memperbarui `student_bills`, dan mengirim **notifikasi real-time ke Orang Tua/Wali** (memuat nominal, nomor kuitansi, dan sisa saldo tabungan).

### 5. Automated Reminder, Surat Bebas Tunggakan Ber-QR & EWS Keuangan Humanis
- **Reminder Jatuh Tempo:** endpoint/cron internal untuk mengirim pengingat santun H-3 dan H-0 jatuh tempo ke orang tua (dengan *deduplication* agar tidak spam).
- **Surat Keterangan Bebas Tunggakan & Rekap Tahunan (PDF + QR `/verifikasi`):** dapat diunduh mandiri dari Portal Personal jika seluruh tagihan jatuh tempo siswa telah lunas, terdaftar otomatis di `document_ledger`.
- **Aging Analysis & EWS Humanis:**
  - Di workspace SPP Bendahara: pengelompokan tunggakan (`< 30 hari`, `30–90 hari`, `> 90 hari`) per rombel.
  - Di modul BK / Wali Kelas: indikator terbatas (tanpa angka kas lembaga) untuk siswa dengan tunggakan ≥ 3 bulan berturut-turut agar dapat ditindaklanjuti secara empatik (rekomendasi beasiswa/keringanan/home visit).

---

## Bagian IV — Pengayaan Sub-Modul Tabungan (Siswa, GTK, TU, & Masyarakat Umum)

### 1. Target Tabungan (*Savings Goals*)
Tabel baru: `savings_goals`:
- `account_id`, `title` (mis. *Tabungan Qurban 2027*, *Study Tour*, *Wisuda/Perpisahan*, *Seragam*), `target_amount`, `target_date`, `is_completed`, `created_by`.
- Tampil sebagai kartu progres visual di Portal Personal (Siswa, Orang Tua, GTK, Umum) untuk membangun budaya menabung terarah.

### 2. Setoran Kolektif per Rombel (*Batch Deposit*) oleh Wali Kelas
Tabel baru: `savings_batch_deposits` & `savings_batch_deposit_items`:
- **Alur:**
  1. `WALI_KELAS` membuka daftar siswa rombelnya yang memiliki rekening tabungan aktif, mengisi nominal setoran masing-masing siswa hari itu → submit sebagai `MENUNGGU_SETOR_TELLER`.
  2. Sistem menghitung total uang tunai yang harus diserahkan Wali Kelas ke Pengelola Tabungan.
  3. `PENGELOLA_TABUNGAN` / `BENDAHARA` memeriksa fisik uang, lalu klik **"Verifikasi & Cairkan Batch"** → seluruh transaksi `SETOR` siswa tercatat serentak, saldo diperbarui, dan orang tua masing-masing siswa menerima notifikasi setoran.

### 3. Pengajuan Penarikan Terencana (*Withdrawal Request*)
Tabel baru: `savings_withdrawal_requests`:
- Nasabah (`SISWA`, `ORANG_TUA`, `GURU`, `TU`, `UMUM`) dapat mengajukan rencana penarikan (`requested_amount`, `planned_date`, `notes`) agar teller dapat menyiapkan likuiditas kas tunai.
- Pengelola Tabungan/Bendahara memproses pencairan; untuk rekening `SISWA`, sistem otomatis mengirim **notifikasi real-time ke Orang Tua/Wali** (beserta estimasi/nilai fee penarikan dan sisa saldo).

### 4. Integrasi Sukarela Honorarium GTK → Tabungan GTK
- Pada pengaturan profil honorarium GTK atau akun tabungan GTK, tambahkan opsi `auto_save_amount` / `auto_save_enabled` (opsional, sukarela).
- Saat slip honorarium bulanan disahkan/dibayarkan, sistem menampilkan ringkasan potongan tabungan sukarela dan menyediakan aksi 1-klik untuk menyetorkan nominal tersebut ke rekening `savings_accounts` milik GTK terkait.

### 5. Tutup Kas Harian Teller (*Daily Cash Reconciliation*) & Penutupan Rekening Lulusan
- **Rekonsiliasi Harian Teller (`savings_daily_closings`):** merangkum total `SETOR`, total `TARIK`, total `fee_amount`, selisih kas fisik, dan status tutup kas harian; total `fee_amount` harian/bulanan otomatis masuk ke `finance_posting_queue` untuk diposting ke BKU.
- **Alur Penutupan Rekening (`CLOSE_ACCOUNT`):** untuk siswa lulus/mutasi atau nasabah umum berhenti; mencairkan sisa saldo menjadi `Rp 0`, mencetak bukti penutupan rekening, dan menandai `is_active = false`.
- **Verifikasi QR Slip/Mutasi Nasabah Umum:** setiap slip transaksi dan PDF mutasi tabungan memuat kode verifikasi `/verifikasi` agar nasabah umum & orang tua dapat mengecek keaslian dokumen kapan saja.

---

## Bagian V — Integrasi Arus Kas Terpadu Semi-Otomatis (*BKU Posting Queue*)

Untuk menjaga prinsip **Single Source of Truth** tanpa menghilangkan kontrol penuh Bendahara (mencegah selisih kas), seluruh transaksi dari sub-modul lain mengalir melalui **Antrean Posting BKU** (`finance_posting_queue`):

```mermaid
flowchart LR
    SPP["Pembayaran SPP & Komite<br/>(bill_payments)"] -->|Trigger / Hook| Q["Antrean Posting BKU<br/>(finance_posting_queue)<br/>Status: PENDING"]
    FEE["Pendapatan Fee Tabungan<br/>(savings_transactions / daily closing)"] -->|Trigger / Hook| Q
    HON["Realisasi Honorarium GTK<br/>(honorarium_records)"] -->|Trigger / Hook| Q
    RAB["LPJ Pengajuan RAB Internal<br/>(budget_requests)"] -->|Verifikasi LPJ| Q
    Q -->|Verifikasi & Pilih Pos RKAM/RKAS<br/>oleh Bendahara / Bendahara Komite| BKU["Buku Kas Umum<br/>(cashbook_entries)"]
    BKU -->|Belanja Modal / Aset| SARPRAS["Inventaris Sarpras<br/>(facilities)"]
```

- **Kolom `finance_posting_queue`:**
  - `id`, `source_module` (`SPP_PAYMENT`, `KOMITE_PAYMENT`, `TABUNGAN_FEE`, `HONORARIUM`, `RAB_LPJ`), `source_ref_id`, `entry_date`, `entry_type` (`MASUK` | `KELUAR`), `suggested_funding_source` (`BOS`, `KOMITE`, `LAINNYA`), `suggested_category`, `description`, `amount`, `payment_channel`, `status` (`PENDING` | `POSTED` | `REJECTED`), `posted_cashbook_id`, `reviewed_by`, `reviewed_at`, `rejection_reason`.
- **Idempotensi:** `UNIQUE (source_module, source_ref_id)` mencegah satu transaksi masuk ke antrean atau diposting ke BKU dua kali.
- **Pembagian Wewenang di Antrean:**
  - Item bersumber `KOMITE_PAYMENT` dapat diverifikasi & diposting oleh `BENDAHARA_KOMITE` maupun `BENDAHARA`.
  - Item lainnya (`SPP_PAYMENT`, `TABUNGAN_FEE`, `HONORARIUM`, `RAB_LPJ` non-Komite) diverifikasi & diposting oleh `BENDAHARA` / `SUPERADMIN` / `OPERATOR` / `KEPALA_TU`.
- **Posting Massal (Batch Post):** Bendahara dapat mencentang beberapa item sekaligus (mis. seluruh setoran SPP hari ini) untuk diposting sekaligus ke BKU dengan pilihan pos anggaran RKAM/RKAS.

---

## Bagian VI — Halaman Transparansi Keuangan Publik (`/transparansi`)

Halaman publik baru di `src/app/transparansi/page.tsx` (ditambahkan ke navigasi publik website resmi bila minimal satu modul transparansi aktif) yang menyajikan data **100% agregat tanpa PII**.

### 1. Pengaturan Kontrol Toggle (di CMS Profil / Pengaturan Keuangan)
Disimpan dalam `institution_settings.finance_transparency_config JSONB`:
```json
{
  "enabled": false,
  "show_rkam_rkas": true,
  "show_komite_spp": true,
  "show_savings_stats": true,
  "show_savings_aum": false,
  "show_philanthropy_summary": false,
  "public_note": ""
}
```

### 2. Konten per Seksi pada `/transparansi`
1. **Header Dinamis:** Menyesuaikan profil institusi (*Transparansi Keuangan & RKAM Madrasah* vs *Transparansi Keuangan & RKAS Sekolah*), pemilih Tahun Anggaran, dan lencana status tutup buku terakhir.
2. **Seksi 1 — Realisasi BOS/BOSP & RKAM/RKAS (`show_rkam_rkas`):**
   - Ringkasan agregat: Total Pagu, Total Penerimaan, Total Realisasi Belanja, Persentase Serapan, dan Sisa Anggaran.
   - Grafik distribusi & serapan per **Sumber Dana** dan per **8 SNP** (tanpa rincian nama penerima honor/vendor sensitif).
3. **Seksi 2 — Transparansi SPP, Iuran Komite & Subsidi Silang (`show_komite_spp`):**
   - Daftar resmi tarif biaya (`fee_types` dengan `is_public_visible = true`).
   - Daftar kebijakan keringanan/beasiswa (`scholarship_schemes` dengan `is_public_visible = true`) + **statistik agregat penerima manfaat & total nilai subsidi silang** (tanpa nama siswa).
   - Ringkasan agregat penerimaan & proporsi pemanfaatan **Dana Komite** (dari BKU sumber dana `KOMITE`).
   - Imbauan resmi: pembayaran sah selalu disertai kuitansi digital ber-QR yang dapat dicek di `/verifikasi` (**rekening & QRIS tidak ditampilkan di publik**).
4. **Seksi 3 — Layanan & Tata Kelola Tabungan (`show_savings_stats` & `show_savings_aum`):**
   - Statistik partisipasi: jumlah nasabah aktif per segmen (`Siswa`, `GTK`, `Masyarakat Umum`), persentase siswa menabung, frekuensi transaksi tahun berjalan.
   - Tabel resmi **Aturan Fee Penarikan Bertingkat** (`savings_withdrawal_fee_tiers`) + panduan cara mendaftar bagi orang tua & masyarakat umum.
   - Lencana **Status Rekonsiliasi & Tutup Buku Tabungan Terakhir**.
   - *(Hanya jika `show_savings_aum = true`)*: Total dana kelolaan tabungan agregat.
5. **Seksi 4 — Program Orang Tua Asuh / Subsidi Pendidikan (`show_philanthropy_summary`):**
   - Progres agregat penyaluran program beasiswa/orang tua asuh bersama Alumni & Komite.

---

## Bagian VII — Verifikasi QR (`/verifikasi`) & Analitik Eksekutif

1. **Integrasi `document_ledger` & `/verifikasi`:**
   - Menambahkan tipe dokumen resmi keuangan: `KUITANSI_SPP`, `SURAT_BEBAS_TUNGGAKAN`, `SLIP_TABUNGAN`, `MUTASI_TABUNGAN`, dan `BA_TUTUP_KAS_BKU`.
   - Setiap dokumen PDF/PNG resmi memuat QR menuju `/verifikasi?code=...` sehingga orang tua, masyarakat umum, komite, maupun auditor dapat memverifikasi keasliannya secara mandiri.
2. **Analitik Eksekutif di Dashboard Portal (`/portal`):**
   - Grafik tren Arus Kas Bulanan (Masuk vs Keluar per bulan dalam tahun anggaran aktif).
   - Indikator Serapan RKAM/RKAS per 8 SNP & peringatan pos yang mendekati pagu.
   - Rasio Kolektibilitas SPP & Iuran Komite bulan berjalan + ringkasan *Aging Tunggakan*.
   - Lencana tindakan cepat (*actionable counters*): jumlah item di **Antrean Posting BKU**, jumlah **Pengajuan RAB menunggu persetujuan**, jumlah **Dispensasi SPP menunggu**, dan jumlah **Setoran Kolektif Wali Kelas menunggu**.

---

## Bagian VIII — Rancangan Skema Database (Migrasi SQL Bertahap)

Penomoran migrasi melanjutkan `0064_cms_phase3_and_alumni_board.sql`:

| File Migrasi | Ruang Lingkup Tabel & Perubahan Skema |
| :--- | :--- |
| **`0065_finance_phase1_bku_rkam_closing.sql`** | - Perluasan `budget_plans`: `snp_standard`, `bos_component`, `q1_plan`..`q4_plan`, perluasan check `funding_source`.<br>- Perluasan `cashbook_entries`: `payment_channel`, `tax_type`, `tax_amount`, `tax_status`, `tax_ntpn`, `tax_paid_date`, `spj_checklist`, `source_module`, `source_ref_id`, `linked_facility_id`, perluasan check `funding_source`.<br>- Tabel baru `cashbook_monthly_closings`. |
| **`0066_finance_phase2_rab_and_posting_queue.sql`** | - Tabel baru `budget_requests` (2-stage approval RAB GTK → Bendahara → Kepala Lembaga).<br>- Tabel baru `finance_posting_queue` (antrean posting semi-otomatis ke BKU dengan unique constraint idempotensi). |
| **`0067_finance_phase3_spp_scholarships_dispensation.sql`** | - Perluasan `fee_types`: `is_public_visible`, `description`.<br>- Perluasan `student_bills`: `base_amount`, `sibling_discount`, `scholarship_discount`, `discount_notes`.<br>- Perluasan `bill_payments`: dukungan metode `'TABUNGAN'`, `verification_code`.<br>- Tabel baru `scholarship_schemes`, `student_scholarships`, `spp_dispensation_requests`.<br>- Perluasan `institution_settings`: `finance_payment_channels JSONB`, `finance_transparency_config JSONB`. |
| **`0068_finance_phase4_savings_enrichment.sql`** | - Tabel baru `savings_goals`, `savings_batch_deposits`, `savings_batch_deposit_items`, `savings_withdrawal_requests`, `savings_daily_closings`.<br>- Perluasan `savings_accounts`: `auto_save_from_honorarium BOOLEAN DEFAULT false`, `auto_save_amount NUMERIC(14,2) DEFAULT 0`, `closed_at TIMESTAMPTZ`, `closed_reason TEXT`. |

> Seluruh tabel baru mengikuti pola keamanan SIMMS: RLS aktif (*service-role full access* + *read-only scoped policy* bila diperlukan), audit logging pada aksi sensitif (`security_audit_logs`), dan validasi ketat menggunakan `zod` di seluruh Route Handler API.

---

## Bagian IX — Peta Jalan Implementasi Bertahap (*Phased Roadmap*)

Implementasi dilaksanakan dalam **5 Fase Terukur**. Setiap fase harus tuntas penuh (DB + API + UI + Verifikasi Build) sebelum lanjut ke fase berikutnya:

### Fase 1 — Fondasi Dinamis RKAM/RKAS & Pengayaan Inti BKU
- Buat helper `src/lib/domain/finance-terminology.ts` dan perbarui navigasi ([portal-navigation.tsx](file:///e:/SIMMS/src/config/portal-navigation.tsx)), label UI, API, serta ekspor PDF/Excel agar dinamis **RKAM (Madrasah)** vs **RKAS (Sekolah)**.
- Terapkan migrasi `0065_finance_phase1_bku_rkam_closing.sql`.
- Perkaya `/api/keuangan/kas-rkas` & `/portal/keuangan/kas-rkas`:
  - 8 SNP, komponen BOS/BOSP, jadwal TW 1–4 / Tahap 1–2, dan *Budget Guardrail*.
  - RBAC khusus `BENDAHARA_KOMITE` (kelola penuh `KOMITE`, *read-only* sumber lain).
  - Tab **Buku Pembantu Kas Tunai, Bank, dan Pajak** + **Checklist SPJ**.
  - **Tutup Buku Bulanan**, *Reopen* oleh Kepala/Superadmin dengan alasan wajib ke *Audit Log*, serta PDF Berita Acara Pemeriksaan Kas ber-QR `/verifikasi`.

### Fase 2 — Alur Pengajuan RAB 2-Tahap, Antrean Posting BKU & Sinkronisasi Sarpras
- Terapkan migrasi `0066_finance_phase2_rab_and_posting_queue.sql`.
- Bangun API & UI **Pengajuan RAB Internal 2-Tahap** (`/api/keuangan/rab`, halaman pengajuan bagi GTK & panel persetujuan Bendahara/Kepala Lembaga).
- Bangun API & UI **Antrean Posting Semi-Otomatis ke BKU** (`/api/keuangan/posting-queue`) dengan *hook* dari pembayaran SPP/Komite, fee penarikan tabungan, rekap honorarium, dan LPJ RAB.
- Tambahkan tombol **"Catat ke Inventaris Sarpras"** pada transaksi belanja modal di BKU menuju tabel `facilities`.

### Fase 3 — Pengayaan SPP & Iuran Komite
- Terapkan migrasi `0067_finance_phase3_spp_scholarships_dispensation.sql`.
- Bangun manajemen **Beasiswa/Keringanan** (`scholarship_schemes`, `student_scholarships`) dan logika potongan **berurutan (*stackable*)** bersama Kelompok Saudara.
- Bangun fitur **Batch Billing** per tingkat/rombel/semester yang idempoten.
- Bangun **Pengajuan Dispensasi/Cicilan** di Portal Orang Tua & panel review Bendahara/Kepala.
- Tambahkan **Kanal Pembayaran Resmi** (rekening & QRIS) pada pengaturan keuangan dan tampilkan **khusus di Portal Personal**.
- Bangun fitur **Bayar SPP dari Saldo Tabungan** (verifikasi Bendahara/Pengelola + notifikasi real-time ke Orang Tua).
- Bangun **Surat Keterangan Bebas Tunggakan PDF ber-QR `/verifikasi`**, **Aging Analysis**, **Automated Reminder**, dan sinyal **EWS Keuangan Humanis** ke BK/Wali Kelas.

### Fase 4 — Pengayaan Tabungan (Siswa, GTK, TU, Masyarakat Umum)
- Terapkan migrasi `0068_finance_phase4_savings_enrichment.sql`.
- Bangun fitur **Target Tabungan (*Savings Goals*)** di Portal Personal.
- Bangun **Setoran Kolektif per Rombel (*Batch Deposit*)** oleh Wali Kelas → verifikasi Pengelola Tabungan.
- Bangun **Pengajuan Penarikan Terencana (*Withdrawal Request*)** dengan notifikasi real-time ke Orang Tua untuk rekening siswa.
- Bangun opsi **Potong Sukarela Honorarium GTK → Tabungan GTK**.
- Bangun **Tutup Kas Harian Teller** (otomatis mengisi antrean posting fee ke BKU), **Penutupan Rekening Lulusan**, dan **QR Verifikasi Slip/Mutasi Tabungan**.

### Fase 5 — Transparansi Publik (`/transparansi`), Analitik Eksekutif & Paket Laporan Eksternal
- Bangun endpoint publik agregat `/api/public/transparansi` (ketat tanpa PII, menghormati 5 *toggle* independen di `finance_transparency_config`).
- Bangun halaman website resmi **`/transparansi`** (RKAM/RKAS per 8 SNP, Tarif & Kebijakan Keringanan + Agregat Dana Komite, Statistik & Tata Kelola Tabungan + toggle terpisah Dana Kelolaan).
- Tambahkan panel pengaturan toggle transparansi & kanal pembayaran di CMS/Pengaturan Keuangan.
- Perkaya Dashboard Eksekutif (`/portal`) dengan grafik arus kas, serapan 8 SNP, kolektibilitas SPP, dan *actionable counters*.
- Bangun **Paket Ekspor Eksternal 1-Klik** (Format e-RKAM/ARKAS, Laporan Komite/Yayasan, dan Paket Audit/Akreditasi BAN-PDM).

---

### Kriteria Selesai (*Definition of Done*) Setiap Fase
1. Migrasi SQL berjalan mulus (*idempotent* dengan `IF NOT EXISTS`) dan tidak merusak data eksisting.
2. Seluruh endpoint API dilindungi `requireApiRoles` / RBAC yang sesuai, validasi `zod`, serta *audit log* untuk aksi sensitif.
3. Tidak ada kebocoran data pribadi (PII) pada endpoint publik `/api/public/transparansi`.
4. Lulus seluruh pemeriksaan kualitas kode:
   - `npm run typecheck`
   - `npm run lint`
   - `npm run test` (termasuk unit test untuk helper terminologi RKAM/RKAS, rumus *stackable discount*, dan kalkulasi pajak/tutup buku)
   - `npm run build`
