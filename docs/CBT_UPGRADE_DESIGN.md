# Rancangan Implementasi Upgrade Modul CBT SiM-M

Dokumen ini merangkum desain teknis, skema database, aturan bisnis, kontrak API, dan rencana implementasi bertahap untuk empat pilar pembaruan modul CBT SiM-M:

1. **Jadwal Ujian 2-Level** (Jadwal Induk → Mata Pelajaran per Tingkat Kelas) & **Susulan/Remedial**.
2. **Durasi Ujian Per Tipe Soal**, **Wajib Lengkap Kuota Soal**, **Jendela Masuk**, & **Notifikasi Guru**.
3. **Runner Siswa Section-Locked**, **Aturan Pindah/Kumpul `1 + 10%`**, **Ketahanan Koneksi (`offlineQueue`)**, & **Jeda Timer `LOCKED`/`UNLOCK`**.
4. **Kredensial CBT Baru (`S-[NISN]` + Password 10 Karakter)**, **Pengikatan Semester/TA Aktif**, & **Akses Kartu Ujian Peserta**.

---

## 1. Skema Database Baru (`supabase-cbt` / DB-3)

Migrasi baru: `supabase-cbt/migrations/0003_cbt_schedules_timers_cards.sql` (bersifat *additive* & *idempotent*, menerapkan *Zero-Public-Policy RLS* + `GRANT` ke `service_role`).

### 1.1 Tabel Baru: `public.cbt_exam_schedules` (Jadwal Ujian Induk — Level 1)
Menyimpan *header* periode/jadwal pelaksanaan ujian CBT:
* `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
* `name TEXT NOT NULL` — Nama ujian (misal: *"PAS Ganjil 2026/2027"*).
* `category TEXT NOT NULL DEFAULT 'KUIS_HARIAN'` — `CHECK (category IN ('KUIS_HARIAN', 'PH', 'PTS_STS', 'PAS_SAS', 'UJIAN_MADRASAH', 'TRYOUT'))`.
* `academic_year_id UUID NOT NULL` — Otomatis dari `academic_years.id` yang `is_active = true` di DB-1.
* `academic_year_name TEXT NOT NULL` — Snapshot nama tahun pelajaran (misal: `"2026/2027"`).
* `semester TEXT NOT NULL CHECK (semester IN ('GANJIL', 'GENAP'))` — Otomatis dari DB-1.
* `start_date DATE NOT NULL`
* `end_date DATE NOT NULL` — `CHECK (end_date >= start_date)`.
* `exam_period_id UUID NULL` — Tautan opsional ke `exam_periods` DB-1 (untuk ruang ujian, kursi, & pengawas).
* `parent_schedule_id UUID NULL REFERENCES public.cbt_exam_schedules(id) ON DELETE SET NULL` — Terisi jika jadwal ini merupakan jadwal induk Susulan/Remedial.
* `remedial_mode TEXT NULL CHECK (remedial_mode IS NULL OR remedial_mode IN ('SUSULAN', 'REMEDIAL', 'BOTH'))`
* `created_by UUID`, `created_by_name TEXT`, `created_at TIMESTAMPTZ`, `updated_at TIMESTAMPTZ`.
* **Indeks Unik:** `UNIQUE (parent_schedule_id, remedial_mode) WHERE parent_schedule_id IS NOT NULL` (memastikan 1 jadwal induk turunan per kombinasi `(jadwal asal + mode)`).

### 1.2 Perubahan pada `public.cbt_exams` (Item Mapel per Tingkat Kelas — Level 2)
* Tambah kolom:
  * `schedule_id UUID REFERENCES public.cbt_exam_schedules(id) ON DELETE CASCADE`
  * `grade_level TEXT` — Tingkat kelas (`VII`, `VIII`, `IX`, dst.).
  * `timing_mode TEXT NOT NULL DEFAULT 'GLOBAL' CHECK (timing_mode IN ('GLOBAL', 'PER_TYPE'))`
* Perbarui constraint `duration_minutes`:
  * Drop constraint lama (`duration_minutes >= 5 AND duration_minutes <= 360`), ganti menjadi:
  * `CHECK (duration_minutes >= 2 AND duration_minutes <= 360)`
* **Indeks Unik Reguler:**
  * `CREATE UNIQUE INDEX idx_cbt_exams_unique_schedule_subject_grade ON public.cbt_exams (schedule_id, subject_id, grade_level) WHERE schedule_id IS NOT NULL AND parent_exam_id IS NULL;`
  * *(Catatan: untuk item susulan `parent_exam_id IS NOT NULL`, kombinasi `(schedule_id, subject_id, grade_level)` juga tetap unik karena hanya diizinkan 1× susulan/remedial dan dikelompokkan per `(parent_schedule_id, remedial_mode)`).*

### 1.3 Perubahan pada `public.cbt_attempts`
* Tambah kolom:
  * `section_state_json JSONB NULL` — Menyimpan status sesi bagian berurutan untuk mode `PER_TYPE`:
    ```json
    {
      "sections": [
        {
          "type": "PG",
          "base_duration_seconds": 900,
          "carry_over_seconds": 0,
          "effective_duration_seconds": 900,
          "started_at": "2026-12-05T01:00:00.000Z",
          "ends_at": "2026-12-05T01:15:00.000Z",
          "completed_at": null,
          "locked": false
        }
      ],
      "current_index": 0
    }
    ```
  * `locked_at TIMESTAMPTZ NULL` — Timestamp saat attempt berubah menjadi `LOCKED`.
  * `unlocked_at TIMESTAMPTZ NULL` — Timestamp saat pengawas klik `UNLOCK`.
  * `resumed_at TIMESTAMPTZ NULL` — Timestamp saat siswa benar-benar membuka kembali ujian pasca-`UNLOCK`.
  * `unlock_count INTEGER NOT NULL DEFAULT 0` — Jumlah total `UNLOCK` yang sudah diberikan (maksimal `3`).
  * `paused_total_seconds INTEGER NOT NULL DEFAULT 0` — Total akumulasi jeda (audit).

### 1.4 Perubahan pada `public.cbt_config` & `public.cbt_student_accounts`
* Pada `cbt_config`:
  * `allow_student_exam_card BOOLEAN NOT NULL DEFAULT FALSE`
  * `exam_card_academic_year_id UUID NULL` — Mengikat izin global ke tahun pelajaran aktif saat sakelar dibuka.
  * `exam_card_semester TEXT NULL CHECK (exam_card_semester IS NULL OR exam_card_semester IN ('GANJIL', 'GENAP'))`
* Pada `cbt_student_accounts`:
  * `academic_year_id UUID NULL`
  * `semester TEXT NULL CHECK (semester IS NULL OR semester IN ('GANJIL', 'GENAP'))`
  * `can_view_exam_card BOOLEAN NOT NULL DEFAULT FALSE`

### 1.5 Tabel Deduplikasi Notifikasi Guru: `public.cbt_teacher_notifications_log`
Mencegah spam email & in-app notification dari cron:
* `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
* `exam_id UUID NOT NULL REFERENCES public.cbt_exams(id) ON DELETE CASCADE`
* `teacher_user_id UUID NOT NULL`
* `reminder_stage TEXT NOT NULL CHECK (reminder_stage IN ('H72', 'H24', 'ACTIVATION_BLOCKED'))`
* `sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`
* `UNIQUE (exam_id, teacher_user_id, reminder_stage)`

---

## 2. Aturan Domain & Helper (`src/lib/cbt/` & `src/lib/domain/cbt.ts`)

### 2.1 Struktur `CbtTypeQuotaRule` & `DEFAULT_CBT_TYPE_QUOTAS`
* Tambah properti opsional `durationMinutes?: number` pada `CbtTypeQuotaRule` (`src/lib/cbt/types.ts`).
* Nilai default `DEFAULT_CBT_TYPE_QUOTAS` tetap mengaktifkan **semua 6 tipe soal** (`enabled: true`), dengan penambahan `durationMinutes` bawaan (misal: `PG: 30`, `PG_KOMPLEKS: 15`, `BENAR_SALAH: 10`, `MENJODOHKAN: 10`, `ISIAN_SINGKAT: 10`, `ESAI: 15`).
* Normalisasi `normalizeCbtTypeQuotas`:
  * Ketika `enabled === true`, `max` **wajib $\ge 1$** (clamp `1..200`, tidak boleh `0` lagi).
  * `durationMinutes`: clamp `2..360` (minimal 2 menit per tipe aktif).
* Total durasi pada mode `PER_TYPE`:
  * Jumlah `durationMinutes` untuk seluruh tipe yang `enabled === true`; wajib berada dalam rentang `2..360` menit.

### 2.2 Validasi Kelengkapan Kuota Soal (`evaluateExamQuotaCompleteness`)
Fungsi deterministik bersama di `src/lib/domain/cbt.ts`:
* Input: daftar soal ujian (`question_type`) dan `type_quotas`.
* Untuk setiap tipe di `CBT_QUESTION_TYPE_ORDER` yang `enabled === true`:
  * Target minimal = `rule.max` ($\ge 1$).
  * Hitung `actualCount` butir soal bertipe tersebut.
  * Ujian **lengkap** (`isComplete = true`) hanya jika **seluruh** tipe aktif memenuhi `actualCount >= rule.max` (tepat mencapai kuota maksimal yang ditentukan).
* Mengembalikan ringkasan kekurangan per tipe (`shortages: Array<{ type, label, actual, target }>`).

### 2.3 Rumus Ambang Batas Pindah Bagian & Kumpul (`1 + 10%`)
Helper `getEarlyActionThresholdSeconds(baseDurationMinutes: number): number`:
$$\text{thresholdSeconds} = \lfloor (1 + 0{,}10 \times D_{\text{dasar}}) \times 60 \rfloor$$
* Berlaku seragam untuk:
  1. Tombol **"Lanjut ke Tipe Soal Berikutnya"** pada mode `PER_TYPE` (dihitung dari `base_duration_seconds / 60` bagian aktif, **tidak** menyertakan `carry_over_seconds` dari bagian sebelumnya).
  2. Tombol **"Selesai / Kumpulkan Ujian"** pada bagian terakhir mode `PER_TYPE`.
  3. Tombol **"Selesai / Kumpulkan Ujian"** pada mode `GLOBAL` (dihitung dari `exam.duration_minutes`).
* Sisa detik pada bagian yang selesai lebih cepat (`remainingSeconds > 0`) ditambahkan penuh dalam satuan **detik** ke `carry_over_seconds` dan `effective_duration_seconds` pada bagian berikutnya (yang soalnya $\ge 1$).

### 2.4 State Machine Timer Bagian & Jeda `LOCKED` / `UNLOCK`
* **Urutan bagian baku:** `PG` → `PG_KOMPLEKS` → `BENAR_SALAH` → `MENJODOHKAN` → `ISIAN_SINGKAT` → `ESAI` (tipe dengan 0 soal dilewati saat inisialisasi attempt).
* **Saat `LOCKED`:**
  * Simpan `locked_at = now`. Selama `status === 'LOCKED'`, cron `auto_timeout_attempts` **tidak boleh** mem-`FORCE_SUBMIT` attempt tersebut.
* **Saat `UNLOCK` oleh Pengawas:**
  * Cek `unlock_count < 3`. Jika `unlock_count >= 3` saat siswa kembali melanggar hingga batas pelanggaran, status langsung berubah menjadi **`DISQUALIFIED`** permanen.
  * Tambah `unlock_count + 1`, reset `violation_count = 0`, set `unlocked_at = now`, `resumed_at = null`.
  * **Mekanisme jeda aman terhadap Cron:** Hitung durasi jeda sejauh ini `lockedDurationMs = now - locked_at`, lalu tambahkan `lockedDurationMs + 120_000` (2 menit masa tunggu login ulang) langsung ke `ends_at` (dan ke `section.ends_at` bagian aktif jika `PER_TYPE`).
* **Saat Siswa Membuka Ujian Kembali (`POST /api/cbt/student/attempt` atau `HEARTBEAT`) setelah `UNLOCK`:**
  * Jika `unlocked_at` terisi dan `resumed_at === null`:
    * Set `resumed_at = now`.
    * Jika `now < unlocked_at + 120_000`, kurangi kembali sisa masa tunggu yang tidak terpakai `(unlocked_at + 120_000 - now)` dari `ends_at` dan `section.ends_at` bagian aktif, lalu catat total jeda aktual ke `paused_total_seconds`.
    * Jika `now >= unlocked_at + 120_000`, masa tunggu 2 menit sudah habis dan timer sudah otomatis berjalan kembali tanpa pengurangan apa pun.
* **Sinkronisasi `section_state_json` saat *Offline* / *Reload* Lama:**
  * Saat `POST` / `HEARTBEAT`, jika `now > currentSection.ends_at`:
    * Bagian yang sudah lewat ditandai `locked = true, completed_at = currentSection.ends_at` (tanpa *carry-over*).
    * Bagian berikutnya berjalan memakai `started_at = prev.ends_at` dan `ends_at = prev.ends_at + base_duration_seconds` secara berantai (*server wall-clock*).
    * Jika semua bagian sudah terlewati melewati batas akhir (+ *grace* bila relevan), attempt langsung difinalisasi otomatis.

### 2.5 Generator Kredensial Baru (`src/lib/cbt/crypto.ts`)
* **Username:** `formatCbtStudentUsername(nisn)`:
  * Bersihkan spasi/non-digit atau trim `nisn`; jika kosong, kembalikan `null` (siswa dilewati pada generate massal).
  * Format wajib: `S-${cleanNisn}`.
* **Password 10 Karakter (`generateCbtPassword10()`):**
  * Set huruf kapital (23 huruf, tanpa `I, O, S`): `ABCDEFGHJKLMNPQRTUVWXYZ`
  * Set angka (7 angka, tanpa `0, 1, 5`): `2346789`
  * Set simbol unik (6 simbol): `?!@#$*`
  * **Karakter 1–9:** Gabungan acak huruf kapital & angka di atas, dengan jaminan minimal mengandung **$\ge 1$ huruf kapital** dan **$\ge 1$ angka** (gunakan `crypto.randomInt` + *Fisher-Yates shuffle* pada 9 posisi awal).
  * **Karakter ke-10 (indeks 9):** Tepat 1 simbol acak dari `?!@#$*` (tidak pernah muncul di posisi 1–9).

---

## 3. Rancangan Perubahan API Endpoints (`src/app/api/`)

### 3.1 `src/app/api/cbt/schedules/route.ts` *(Baru)*
* `GET`: Daftar `cbt_exam_schedules` beserta ringkasan jumlah item mapel per jadwal & tahun pelajaran/semester aktif DB-1 (akses `CBT_TEACHER_MANAGE`; guru non-admin tetap melihat jadwal yang berisi mapel ampuannya dalam mode baca).
* `POST` / `PUT` / `DELETE`: Wajib `PERMISSIONS.CBT_ADMIN_MANAGE`:
  * `POST`: Otomatis membaca `academic_years` (`is_active = true`) dari DB-1; validasi `end_date >= start_date`; simpan `name`, `category`, `start_date`, `end_date`, `exam_period_id`.
  * `PUT`: Jika `start_date` dipersempit atau `end_date` diperpendek, periksa seluruh `cbt_exams` di bawahnya; tolak dengan pesan spesifik jika ada item mapel yang `start_at`/`end_at`-nya keluar dari rentang tanggal baru.
  * `DELETE`: Hapus jadwal induk (cascade ke `cbt_exams` di bawahnya, blokir jika sudah ada attempt atau beri konfirmasi tegas).

### 3.2 `src/app/api/cbt/exams/route.ts`
* `POST` & `PUT` & `DELETE`: Ubah guard mutasi dari `CBT_TEACHER_MANAGE` menjadi **`PERMISSIONS.CBT_ADMIN_MANAGE`** (`GET` tetap `CBT_TEACHER_MANAGE` dengan scoping guru read-only).
* **Validasi Pembuatan/Edit Item Level 2:**
  * Wajib menyertakan `schedule_id` dan `grade_level`.
  * Kategori mewarisi `schedule.category`, tahun pelajaran mewarisi `schedule.academic_year_id`.
  * Cek keunikan `(schedule_id, subject_id, grade_level)` untuk item non-remedial.
  * Validasi `start_at` & `end_at` harus berada di dalam rentang `schedule.start_date` (`00:00:00` WIB) s.d. `schedule.end_date` (`23:59:59` WIB) dan `end_at > start_at`.
  * Pada mode `PER_TYPE`, hitung otomatis `duration_minutes` = jumlah `durationMinutes` tipe aktif, validasi tiap tipe aktif `>= 2` menit dan total `2..360` menit.
  * Pada `PUT`: jika `exam.status === 'ACTIVE'`, tolak peningkatan nilai `max` kuota atau penonaktifan tipe yang sudah punya soal.
* **Validasi Aktivasi (`status === 'ACTIVE'` atau `TOGGLE_STATUS` → `'ACTIVE'`):**
  * Panggil `evaluateExamQuotaCompleteness`. Jika belum lengkap, tolak dengan HTTP `400` + daftar tipe soal yang masih kurang.
* **Susulan / Remedial (`CREATE_REMEDIAL`):**
  * Khusus `CBT_ADMIN_MANAGE`.
  * Tolak jika item asal memiliki `parent_exam_id !== null` (*tidak ada susulan/remedial kedua*).
  * Payload menerima `start_at` & `end_at` dari modal admin; validasi `start_at` tidak boleh sebelum hari terakhir `parent_schedule.end_date` (lebih tepatnya `start_at` $\ge$ hari setelah atau minimal setelah `parent_schedule.end_date` — sesuai kesepakatan: *tidak boleh memilih tanggal sebelum tanggal hari terakhir jadwal ujian induk asalnya*).
  * Cari atau buat 1 `cbt_exam_schedules` turunan untuk `(parent_schedule_id, remedial_mode)` dengan nama `[Susulan] ...` / `[Remedial] ...` / `[Susulan/Remedial] ...`, lalu perbarui `start_date`/`end_date` jadwal induk turunan tersebut mengikuti rentang item terawal–terakhir di dalamnya.
  * Pastikan menyalin `timing_mode`, `type_quotas`, `duration_minutes`, `show_review_after_closed`, dan seluruh soal.

### 3.3 `src/app/api/cbt/questions/route.ts` & `src/app/api/cbt/master-bank/route.ts`
* Pada `DELETE` di `questions/route.ts`: cek status ujian. Jika `exam.status === 'ACTIVE'`, tolak penghapusan soal (*"Ujian sedang berstatus ACTIVE; ubah ke DRAFT terlebih dahulu untuk mengubah komposisi soal"*).
* Pastikan saat ubah `question_type` soal pada ujian `ACTIVE` juga tidak melanggar kelengkapan kuota tipe asal.

### 3.4 `src/app/api/cbt/participants/route.ts` & `src/app/api/cbt/student/auth/route.ts`
* **`GET /api/cbt/participants`:**
  * Cek kesesuaian `(acc.academic_year_id === activeYear.id && acc.semester === activeYear.semester)`.
  * Tambahkan field `is_expired` (true jika sudah pernah punya akun tapi dari TA/semester berbeda) dan `can_view_exam_card`.
  * Sertakan status sakelar global `allow_student_exam_card` (bernilai `true` hanya jika `cbt_config.allow_student_exam_card === true` **dan** `exam_card_academic_year_id === activeYear.id` **dan** `exam_card_semester === activeYear.semester`).
* **`POST /api/cbt/participants`:**
  * `GENERATE_BULK`:
    * Lewati siswa yang `nisn`-nya kosong/tidak valid, dan kembalikan array `skippedNoNisn: Array<{ student_id, full_name, classroom_name }>` agar ditampilkan sebagai peringatan ke operator.
    * Format username `S-${nisn}`, password via `generateCbtPassword10()`, simpan `academic_year_id = activeYear.id`, `semester = activeYear.semester`, `can_view_exam_card = false` (reset saat ganti semester/overwrite), `active_session_token = null`.
  * `UPSERT_ONE`: kunci `username` mengikuti `S-[NISN]` dari DB-1 (tolak jika NISN belum diisi).
  * `RESET_PASSWORD`: gunakan `generateCbtPassword10()` (10 karakter).
  * Aksi baru: `TOGGLE_CARD_ACCESS` (global switch untuk TA+semester aktif, **atau** bulk/single `can_view_exam_card` per siswa).
* **`POST /api/cbt/student/auth`:**
  * Ambil `academic_years` aktif dari DB-1; jika `account.academic_year_id !== activeYear.id || account.semester !== activeYear.semester`, tolak login dengan HTTP `403`: *"Kartu/akun ujian CBT Anda dari semester sebelumnya sudah tidak berlaku. Hubungi operator untuk generate kartu ujian semester aktif."*

### 3.5 `src/app/api/cbt/student/exam-card/route.ts` *(Baru)* & `src/app/api/portal/personal/route.ts`
* Untuk siswa yang login di `/cbt` (`getCurrentCbtStudent`) maupun siswa di `/portal/siswa/ujian` (`getSession` scope `siswa`):
  * Cek 3 syarat wajib:
    1. Sakelar global aktif untuk `(activeYear.id, activeYear.semester)`.
    2. `account.can_view_exam_card === true`.
    3. `account.academic_year_id === activeYear.id && account.semester === activeYear.semester`.
  * Jika valid, kembalikan data kartu ujian lengkap (identitas siswa, kelas, nomor peserta, ruang/kursi dari `exam_room_students` periode aktif, `username`, `plain_password` hasil dekripsi, TA & semester aktif, serta metadata lembaga untuk unduh PDF).
  * Untuk `scope === 'orang-tua'` pada `personal/route.ts`, **jangan** sertakan data kartu ujian CBT.

### 3.6 `src/app/api/cbt/student/exams/route.ts`
* Sertakan informasi Jadwal Induk (`schedule: { id, name, category, start_date, end_date }`) pada tiap ujian agar dashboard `/cbt` dapat mengelompokkan kartu ujian per Jadwal Induk.
* Sertakan `timing_mode` dan ringkasan durasi per tipe (hanya untuk tipe soal yang ada pada ujian) agar tampil sebelum siswa klik Mulai.
* **Jangan** expose `exam_pin` (hanya `require_pin: boolean`), dan di UI `/cbt` label "Butuh PIN" dihapus.

### 3.7 `src/app/api/cbt/student/attempt/route.ts`
* `POST`:
  * Saat `!existingAttempt`, cek `exam.status === 'ACTIVE'` dan `start_at <= now <= end_at` (jendela masuk). Jika lolos, berikan **durasi penuh** (`duration_minutes` atau jumlah durasi per tipe) sejak `now`.
  * Jika `existingAttempt` ada (`IN_PROGRESS`), **jangan** tolak hanya karena `now > exam.end_at` atau `exam.status === 'CLOSED'`—siswa tetap menyelesaikan durasinya hingga habis.
  * Tangani *resume* pasca-`UNLOCK` (pangkas sisa masa tunggu 2 menit yang tidak terpakai).
  * Pada mode `PER_TYPE`, kembalikan `section_state`, `active_section_type`, `section_remaining_seconds`, `section_base_duration_minutes`, dan `can_advance_section` (atau hitung di client & validasi di server).
* `PATCH`:
  * `SAVE_ANSWER`:
    * Terima field opsional `client_answered_at` (ISO string).
    * Validasi `question_id` milik bagian aktif **atau** berasal dari bagian sebelumnya yang dikirim dari `offlineQueue` dengan `client_answered_at <= section.ends_at + 30_000` (dan belum ada jawaban lebih baru).
  * Aksi baru `ADVANCE_SECTION`:
    * Khusus mode `PER_TYPE`: validasi `sectionRemainingSec < getEarlyActionThresholdSeconds(baseMinutes)` (atau `now >= section.ends_at`).
    * Jika valid, kunci bagian aktif (`locked = true, completed_at = now`), hitung sisa detik `carryOver = Math.max(0, section.ends_at - now)` dalam detik presisi, lalu buka bagian berikutnya dengan `effective_duration = base + carryOver` dan `ends_at = now + effective_duration`.
  * `LOG_VIOLATION`:
    * Jika `nextCount >= maxViol>,`: cek `unlock_count >= 3` → jika ya set `status = 'DISQUALIFIED'`, jika belum set `status = 'LOCKED'` dan `locked_at = now`.
  * `HEARTBEAT`: lakukan *auto-advance* jika `section.ends_at` sudah terlewat, dan lakukan *resume* jika baru dibuka pasca-`UNLOCK`.
* `PUT` (Submit):
  * Cek batas waktu minimal kumpul menggunakan `getEarlyActionThresholdSeconds`:
    * Mode `GLOBAL`: `remainingSec > threshold(exam.duration_minutes)` → tolak `SUBMIT_TOO_EARLY`.
    * Mode `PER_TYPE`: wajib sudah berada di bagian terakhir **dan** `sectionRemainingSec > threshold(lastSection.base_duration_minutes)` → tolak `SUBMIT_TOO_EARLY`.

### 3.8 `src/app/api/cbt/student/result/[attemptId]/route.ts`
* `canShowReview` hanya bernilai `true` jika `exam.show_review_after_closed === true`, `exam.status === 'CLOSED'`, **dan** jumlah attempt berstatus `IN_PROGRESS` atau `LOCKED` pada `exam_id` tersebut sama dengan `0`.

### 3.9 `src/app/api/cbt/monitoring/route.ts`
* **Hapus total** skema & handler aksi `ADD_TIME`.
* Pada `UNLOCK_ATTEMPT`:
  * Hanya izinkan attempt yang `status === 'LOCKED'` dan `unlock_count < 3`.
  * Hitung `(now - locked_at) + 120_000` ms, tambahkan ke `ends_at` (dan `section.ends_at` bagian aktif jika `PER_TYPE`), set `status = 'IN_PROGRESS'`, `violation_count = 0`, `unlock_count = unlock_count + 1`, `unlocked_at = now`, `locked_at = null`, `resumed_at = null`.

### 3.10 `src/app/api/cron/cbt/route.ts`
* **Auto-Activate:** Sebelum mengubah `DRAFT` → `ACTIVE`, panggil `evaluateExamQuotaCompleteness`:
  * Jika **belum lengkap**, **batalkan aktivasi** dan kirim notifikasi **In-App + Email** (tahap `ACTIVATION_BLOCKED`, *dedupe* via `cbt_teacher_notifications_log`) ke guru pengampu mapel + rombel dari `schedules` DB-1 (fallback `exam.created_by`).
* **Pengingat Berkala H-72 jam & H-24 jam:**
  * Cek kelengkapan kuota semua ujian `DRAFT` yang `start_at` dalam $\le 72$ jam (`H72`) atau $\le 24$ jam (`H24`); kirim In-App + Email jika belum lengkap (*dedupe* per `exam_id + teacher_user_id + stage`).
* **Auto-Timeout:**
  * Hanya memproses `status = 'IN_PROGRESS'` (bukan `LOCKED`), dengan *grace period* **2 menit** (`ends_at < now - 2 menit`), serta tidak memotong attempt yang masih dalam masa tunggu 2 menit pasca-`UNLOCK`.

---

## 4. Rancangan Perubahan UI (`src/app/` & `src/components/`)

1. **`/portal/cbt/ujian` (`src/app/portal/cbt/ujian/page.tsx`)**
   * Tampilan 2-Level: Daftar Jadwal Ujian Induk → Halaman/Panel Detail Jadwal Induk (daftar item Mapel per Tingkat Kelas).
   * Kontrol mutasi (Buat/Edit/Hapus/Aktifkan/Susulan) hanya tampil untuk `isAdmin === true` (`CBT_ADMIN_MANAGE`). Guru non-admin melihat daftar mapel ampuannya dalam mode *Read-Only* + pintasan Bank Soal, Preview, Nilai, Analisis.
   * Modal Item Level 2: pilih Mapel + Tingkat Kelas (otomatis centang semua rombel aktif di tingkat tersebut, bisa di-*uncheck*), judul otomatis (dapat diedit), input **PIN 6 digit** dengan tombol **Auto-Generate / Regenerate PIN**, pilihan **Mode Waktu (`GLOBAL` vs `PER_TYPE`)**, serta tabel `type_quotas` (`max >= 1`, `durationMinutes >= 2` saat `PER_TYPE`).
   * Modal Susulan/Remedial: input `start_at` & `end_at` dengan batas minimum tanggal akhir jadwal induk asal.

2. **`/portal/cbt/peserta` (`src/app/portal/cbt/peserta/page.tsx`)**
   * Tambah sakelar utama **"Akses Lihat Kartu Ujian Peserta"** (terikat TA & semester aktif) + tombol massal & toggle per baris **"Buka/Tutup Kartu"** (`can_view_exam_card`).
   * Badge status akun: `Aktif`, `Perlu Generate Ulang (Kedaluwarsa Semester Lalu)`, `Belum Ada Akun`.
   * Tampilkan banner/modal daftar siswa yang dilewati saat generate massal karena belum punya NISN.
   * Modal Edit Peserta: input `username` terkunci (`readOnly`) ke `S-[NISN]`.

3. **`/portal/cbt/monitoring` (`src/app/portal/cbt/monitoring/page.tsx`)**
   * Hapus semua tombol **Tambah Waktu (+10 Menit)**.
   * Tampilkan indikator `Unlock: X/3` dan status jeda pasca-unlock.

4. **`/portal/cbt/bank-soal`, `/portal/cbt/nilai`, `/portal/cbt/analisis`, `/portal/cbt/page.tsx`**
   * Kelompokkan pemilih ujian berdasarkan **Jadwal Ujian Induk → Mapel (Tingkat)**.
   * Di `bank-soal`, tampilkan progress bar target kuota per tipe (`actual / max`) agar guru tahu tipe mana yang masih kurang untuk aktivasi ujian.

5. **`/portal/siswa/ujian` & `/cbt` (`src/app/cbt/page.tsx`)**
   * **`/portal/siswa/ujian`:** Tambah kartu digital **Kartu Peserta Ujian CBT** (jika diizinkan admin & akun semester aktif valid) + tombol unduh PDF menggunakan `generateCbtExamCardsPdf`.
   * **`/cbt`:**
     * Kelompokkan kartu ujian berdasarkan **Jadwal Ujian Induk**.
     * **Hapus** badge/label **"Butuh PIN"** dari kartu ujian.
     * Tambah tombol **"Lihat Kartu Ujian"** di header/toolbar `/cbt` yang membuka modal kartu ujian digital + tombol unduh PDF (menggunakan helper yang sama dengan `/portal/siswa/ujian`).
     * Tambahkan dialog/detail pra-mulai yang menampilkan rincian durasi per tipe & informasi penguncian bagian sebelum siswa masuk ke halaman ujian.

6. **Runner Siswa (`/cbt/ujian/[examId]` — `src/app/cbt/ujian/[examId]/page.tsx`)**
   * Header menampilkan nama bagian aktif & timer bagian (untuk `PER_TYPE`), serta warna peringatan pada ambang `1 + 10%` dasar.
   * Panel *Daftar Nomor Soal* dikelompokkan per tipe: bagian selesai berikon gembok (tidak bisa dibuka), bagian aktif interaktif, bagian mendatang terkunci.
   * Tombol **"Lanjut ke Tipe Soal Berikutnya"** (di soal terakhir bagian aktif atau header bagian) aktif ketika sisa waktu `< threshold`, memunculkan modal konfirmasi dengan:
     * Validasi wajib (`PG_KOMPLEKS`, kualitas teks `ISIAN_SINGKAT`/`ESAI`, `essay_min_chars`).
     * Peringatan *partial answer* (`BENAR_SALAH`, `MENJODOHKAN`, `ISIAN_SINGKAT` Cloze).
     * Rekap status soal bagian aktif (Terjawab / Ragu-ragu / Belum Dijawab).
     * *Auto-flush* `offlineQueue` sebelum transisi bagian di server.
   * `offlineQueue` menyimpan `client_answered_at` pada setiap item.

---

## 5. Rencana Fase Implementasi & Verifikasi

| Fase | Ruang Lingkup | Target Output |
| :--- | :--- | :--- |
| **Fase 1** | Migrasi DB-3 & Types/Domain | `0003_cbt_schedules_timers_cards.sql`, update `src/lib/cbt/types.ts`, `src/lib/cbt/crypto.ts`, `src/lib/domain/cbt.ts`, dan unit tests di `src/lib/domain/__tests__/cbt.test.ts`. |
| **Fase 2** | API Jadwal, Bank Soal, & Cron Notifikasi | `/api/cbt/schedules`, update `/api/cbt/exams`, `/api/cbt/questions`, `/api/cron/cbt` (aktivasi ketat + H-72/H-24/blocked notif in-app & email). |
| **Fase 3** | API Peserta, Auth, & Kartu Ujian Siswa | Update `/api/cbt/participants`, `/api/cbt/config`, `/api/cbt/student/auth`, baru `/api/cbt/student/exam-card`, update `/api/portal/personal`. |
| **Fase 4** | API Runner Siswa, Monitoring, & Hasil | Update `/api/cbt/student/exams`, `/api/cbt/student/attempt`, `/api/cbt/student/result/[attemptId]`, `/api/cbt/monitoring`. |
| **Fase 5** | UI Portal Admin, Guru, & Pengawas | Update `/portal/cbt/ujian`, `/portal/cbt/peserta`, `/portal/cbt/monitoring`, `/portal/cbt/bank-soal`, `/portal/cbt/nilai`, `/portal/cbt/analisis`, `/portal/cbt/pengaturan`. |
| **Fase 6** | UI Siswa (`/cbt`, Runner, `/portal/siswa/ujian`) & Verifikasi | Update `/cbt`, `/cbt/ujian/[examId]`, `ujian-bk-guruwali-sections.tsx`; jalankan `npm test`, `npm run lint`, dan `npm run build`. |
