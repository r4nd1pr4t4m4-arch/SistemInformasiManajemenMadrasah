'use client';

import { useRef, type FormEvent } from 'react';
import { Clock, Loader2, RefreshCw, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  CBT_EXAM_CATEGORY_LABELS,
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
  type CbtExamCategory,
  type CbtExamStatus,
  type CbtQuestionType,
  type CbtRemedialMode,
  type CbtSemester,
  type CbtTimingMode,
  type CbtTypeQuotas,
} from '@/lib/cbt/types';
import {
  CBT_MAX_DURATION_MINUTES,
  CBT_MIN_DURATION_MINUTES,
  DEFAULT_CBT_TYPE_QUOTAS,
} from '@/lib/domain/cbt';

export interface ScheduleModalTargetInfo {
  name: string;
  start_date: string;
  end_date: string;
}

export interface ScheduleFormModalProps {
  open: boolean;
  busy: boolean;
  editingSchedId: string | null;
  activeYear: { name: string; semester: CbtSemester } | null;
  schedName: string;
  onChangeSchedName: (v: string) => void;
  schedCategory: CbtExamCategory;
  onChangeSchedCategory: (v: CbtExamCategory) => void;
  schedStartDate: string;
  onChangeSchedStartDate: (v: string) => void;
  schedEndDate: string;
  onChangeSchedEndDate: (v: string) => void;
  schedExamPeriodId: string;
  onChangeSchedExamPeriodId: (v: string) => void;
  examPeriods: ReadonlyArray<{ id: string; name: string }>;
  error: string | null;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function ScheduleFormModal({
  open,
  busy,
  editingSchedId,
  activeYear,
  schedName,
  onChangeSchedName,
  schedCategory,
  onChangeSchedCategory,
  schedStartDate,
  onChangeSchedStartDate,
  schedEndDate,
  onChangeSchedEndDate,
  schedExamPeriodId,
  onChangeSchedExamPeriodId,
  examPeriods,
  error,
  onClose,
  onSubmit,
}: ScheduleFormModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-sched-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
          <h2 id="cbt-sched-modal-title" className="text-sm font-bold text-slate-900">
            {editingSchedId ? 'Edit Jadwal Ujian Induk' : 'Buat Jadwal Ujian Induk Baru'}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup modal jadwal induk"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 space-y-3.5 overflow-y-auto flex-1 text-xs">
            {activeYear && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 font-semibold">
                Terikat otomatis ke Tahun Pelajaran <strong>{activeYear.name}</strong> · Semester{' '}
                <strong>{activeYear.semester}</strong>
              </div>
            )}
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 font-medium"
              >
                {error}
              </div>
            )}
            <div>
              <label
                htmlFor="sched-name-input"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Nama Jadwal Ujian <span className="text-rose-600">*</span>
              </label>
              <input
                id="sched-name-input"
                type="text"
                required
                minLength={3}
                maxLength={160}
                value={schedName}
                onChange={(e) => onChangeSchedName(e.target.value)}
                placeholder="Contoh: PAS Ganjil 2026/2027"
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="sched-category-select"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Kategori Ujian
                </label>
                <select
                  id="sched-category-select"
                  value={schedCategory}
                  onChange={(e) => onChangeSchedCategory(e.target.value as CbtExamCategory)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  {Object.entries(CBT_EXAM_CATEGORY_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="sched-period-select"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Tautan Periode Resmi (Opsional, DB-1)
                </label>
                <select
                  id="sched-period-select"
                  value={schedExamPeriodId}
                  onChange={(e) => onChangeSchedExamPeriodId(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="">Tidak ditautkan (Kuis / Tryout Mandiri)</option>
                  {examPeriods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="sched-start-date"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Tanggal Mulai Pelaksanaan <span className="text-rose-600">*</span>
                </label>
                <input
                  id="sched-start-date"
                  type="date"
                  required
                  value={schedStartDate}
                  onChange={(e) => onChangeSchedStartDate(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="sched-end-date"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Tanggal Selesai Pelaksanaan <span className="text-rose-600">*</span>
                </label>
                <input
                  id="sched-end-date"
                  type="date"
                  required
                  min={schedStartDate || undefined}
                  value={schedEndDate}
                  onChange={(e) => onChangeSchedEndDate(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy || undefined}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingSchedId ? 'Simpan Perubahan' : 'Buat Jadwal Induk'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface ExamItemFormModalProps {
  open: boolean;
  busy: boolean;
  editingId: string | null;
  activeScheduleObj: ScheduleModalTargetInfo | null;
  subjects: ReadonlyArray<{ id: string; name: string }>;
  subjectId: string;
  onChangeSubjectId: (v: string) => void;
  gradeLevels: readonly string[];
  gradeLevel: string;
  onChangeGradeLevel: (v: string) => void;
  title: string;
  onChangeTitle: (v: string) => void;
  status: CbtExamStatus;
  onChangeStatus: (v: CbtExamStatus) => void;
  gradeClassrooms: ReadonlyArray<{ id: string; name: string }>;
  selectedClassrooms: readonly string[];
  onToggleClassroom: (id: string) => void;
  startAt: string;
  onChangeStartAt: (v: string) => void;
  endAt: string;
  onChangeEndAt: (v: string) => void;
  timingMode: CbtTimingMode;
  onChangeTimingMode: (v: CbtTimingMode) => void;
  durationMinutes: number;
  onChangeDurationMinutes: (v: number) => void;
  perTypeTotalDuration: number;
  maxViolations: number;
  onChangeMaxViolations: (v: number) => void;
  requirePin: boolean;
  onChangeRequirePin: (v: boolean) => void;
  examPin: string;
  onRegenerateRandomPin: () => void;
  shuffleQuestions: boolean;
  onChangeShuffleQuestions: (v: boolean) => void;
  shuffleOptions: boolean;
  onChangeShuffleOptions: (v: boolean) => void;
  shuffleTrueFalseStatements: boolean;
  onChangeShuffleTrueFalseStatements: (v: boolean) => void;
  shuffleMatchingPairs: boolean;
  onChangeShuffleMatchingPairs: (v: boolean) => void;
  detectTabSwitch: boolean;
  onChangeDetectTabSwitch: (v: boolean) => void;
  requireFullscreen: boolean;
  onChangeRequireFullscreen: (v: boolean) => void;
  blockCopyPaste: boolean;
  onChangeBlockCopyPaste: (v: boolean) => void;
  enablePortraitLock: boolean;
  onChangeEnablePortraitLock: (v: boolean) => void;
  showResult: boolean;
  onChangeShowResult: (v: boolean) => void;
  showReviewAfterClosed: boolean;
  onChangeShowReviewAfterClosed: (v: boolean) => void;
  examAppPolicy: 'INHERIT' | 'REQUIRED' | 'OPTIONAL';
  onChangeExamAppPolicy: (v: 'INHERIT' | 'REQUIRED' | 'OPTIONAL') => void;
  canManageExamAppPolicy: boolean;
  globalRequireExamApp: boolean;
  typeQuotas: CbtTypeQuotas;
  onUpdateQuotaRule: (qType: CbtQuestionType, patch: Partial<CbtTypeQuotas[CbtQuestionType]>) => void;
  error: string | null;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function ExamItemFormModal({
  open,
  busy,
  editingId,
  activeScheduleObj,
  subjects,
  subjectId,
  onChangeSubjectId,
  gradeLevels,
  gradeLevel,
  onChangeGradeLevel,
  title,
  onChangeTitle,
  status,
  onChangeStatus,
  gradeClassrooms,
  selectedClassrooms,
  onToggleClassroom,
  startAt,
  onChangeStartAt,
  endAt,
  onChangeEndAt,
  timingMode,
  onChangeTimingMode,
  durationMinutes,
  onChangeDurationMinutes,
  perTypeTotalDuration,
  maxViolations,
  onChangeMaxViolations,
  requirePin,
  onChangeRequirePin,
  examPin,
  onRegenerateRandomPin,
  shuffleQuestions,
  onChangeShuffleQuestions,
  shuffleOptions,
  onChangeShuffleOptions,
  shuffleTrueFalseStatements,
  onChangeShuffleTrueFalseStatements,
  shuffleMatchingPairs,
  onChangeShuffleMatchingPairs,
  detectTabSwitch,
  onChangeDetectTabSwitch,
  requireFullscreen,
  onChangeRequireFullscreen,
  blockCopyPaste,
  onChangeBlockCopyPaste,
  enablePortraitLock,
  onChangeEnablePortraitLock,
  showResult,
  onChangeShowResult,
  showReviewAfterClosed,
  onChangeShowReviewAfterClosed,
  examAppPolicy,
  onChangeExamAppPolicy,
  canManageExamAppPolicy,
  globalRequireExamApp,
  typeQuotas,
  onUpdateQuotaRule,
  error,
  onClose,
  onSubmit,
}: ExamItemFormModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-exam-item-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0 bg-white">
          <div className="min-w-0">
            <h2 id="cbt-exam-item-modal-title" className="text-sm font-bold text-slate-900">
              {editingId ? 'Edit Mapel & Pengaturan Ujian' : 'Tambah Mata Pelajaran ke Jadwal'}
            </h2>
            {activeScheduleObj && (
              <p className="text-[11px] text-slate-500 mt-0.5 truncate">
                Jadwal Induk: <strong>{activeScheduleObj.name}</strong> ({activeScheduleObj.start_date}{' '}
                s.d. {activeScheduleObj.end_date})
              </p>
            )}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup modal item mapel ujian"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 space-y-4 overflow-y-auto flex-1">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 font-medium"
              >
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label
                  htmlFor="exam-subject-select"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Mata Pelajaran <span className="text-rose-600">*</span>
                </label>
                <select
                  id="exam-subject-select"
                  required
                  value={subjectId}
                  onChange={(e) => onChangeSubjectId(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="">-- Pilih Mapel --</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="exam-grade-select"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Tingkat Kelas <span className="text-rose-600">*</span>
                </label>
                <select
                  id="exam-grade-select"
                  required
                  value={gradeLevel}
                  onChange={(e) => onChangeGradeLevel(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="">-- Pilih Tingkat --</option>
                  {gradeLevels.map((gl) => (
                    <option key={gl} value={gl}>
                      Kelas {gl}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="exam-title-input"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Judul Item Ujian <span className="text-rose-600">*</span>
                </label>
                <input
                  id="exam-title-input"
                  type="text"
                  required
                  minLength={3}
                  maxLength={160}
                  value={title}
                  onChange={(e) => onChangeTitle(e.target.value)}
                  placeholder="Otomatis: [Nama Jadwal] - [Mapel] (Kelas)"
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="exam-status-select"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Status Sesi
                </label>
                <select
                  id="exam-status-select"
                  value={status}
                  onChange={(e) => onChangeStatus(e.target.value as CbtExamStatus)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="DRAFT">DRAFT (Belum Tampil di Siswa)</option>
                  <option value="ACTIVE" disabled={!editingId}>
                    ACTIVE (Wajib Kuota Soal Lengkap)
                  </option>
                  <option value="CLOSED">CLOSED (Ditutup)</option>
                </select>
                {!editingId && (
                  <p className="text-[10px] text-slate-500 mt-1">
                    Item baru disimpan sebagai DRAFT sampai kuota soal terpenuhi.
                  </p>
                )}
              </div>
              <div>
                <span className="block text-[11px] font-semibold text-slate-700 mb-1">
                  KKM (Otomatis DB Utama)
                </span>
                <div className="min-h-[40px] rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] font-semibold text-emerald-800 flex items-center">
                  Ikuti Pengaturan KKM
                </div>
              </div>
            </div>

            {/* Rombel per Tingkat Kelas */}
            <div>
              <span className="block text-[11px] font-semibold text-slate-700 mb-1.5">
                Rombel Peserta Tingkat {gradeLevel || '-'} <span className="text-rose-600">*</span> (
                {selectedClassrooms.length} dipilih — otomatis memilih semua, hapus centang bila ada
                pengecualian)
              </span>
              <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 max-h-32 overflow-y-auto">
                {gradeClassrooms.length === 0 ? (
                  <span className="text-[11px] text-slate-400">
                    Tidak ada rombel pada tingkat kelas terpilih.
                  </span>
                ) : (
                  gradeClassrooms.map((c) => {
                    const active = selectedClassrooms.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onToggleClassroom(c.id)}
                        className={`min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-semibold transition ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white border border-slate-200 text-slate-600 hover:border-emerald-300'
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Jendela Masuk */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="exam-start-at"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Jendela Mulai Masuk <span className="text-rose-600">*</span>
                </label>
                <input
                  id="exam-start-at"
                  type="datetime-local"
                  required
                  value={startAt}
                  onChange={(e) => onChangeStartAt(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="exam-end-at"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Batas Akhir Masuk <span className="text-rose-600">*</span>
                </label>
                <input
                  id="exam-end-at"
                  type="datetime-local"
                  required
                  value={endAt}
                  onChange={(e) => onChangeEndAt(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
            </div>

            {/* Mode Pengaturan Waktu Ujian (Unified Controls) */}
            <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-sky-700" />
                  Pengaturan Durasi Pengerjaan Ujian
                </span>
                <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => onChangeTimingMode('GLOBAL')}
                    className={`min-h-[32px] px-3 py-1 rounded-lg transition ${
                      timingMode === 'GLOBAL' ? 'bg-slate-900 text-white' : 'text-slate-600'
                    }`}
                  >
                    Durasi Global
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeTimingMode('PER_TYPE')}
                    className={`min-h-[32px] px-3 py-1 rounded-lg transition ${
                      timingMode === 'PER_TYPE' ? 'bg-sky-600 text-white' : 'text-slate-600'
                    }`}
                  >
                    Durasi Per Tipe Soal
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {timingMode === 'GLOBAL' ? (
                  <div>
                    <label
                      htmlFor="exam-duration-global"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Durasi Total (Menit)
                    </label>
                    <input
                      id="exam-duration-global"
                      type="number"
                      min={CBT_MIN_DURATION_MINUTES}
                      max={CBT_MAX_DURATION_MINUTES}
                      value={durationMinutes}
                      onChange={(e) => onChangeDurationMinutes(Number(e.target.value))}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                    />
                  </div>
                ) : (
                  <div>
                    <span className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Total Durasi Otomatis
                    </span>
                    <div className="min-h-[40px] rounded-xl border border-sky-300 bg-white px-3 py-2 text-xs font-extrabold text-sky-900 flex items-center">
                      {perTypeTotalDuration} menit
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="exam-max-violations"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Batas Pelanggaran
                  </label>
                  <input
                    id="exam-max-violations"
                    type="number"
                    min={1}
                    max={50}
                    value={maxViolations}
                    onChange={(e) => onChangeMaxViolations(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  />
                </div>

                <div className="sm:col-span-2 lg:col-span-1 min-w-0">
                  <label
                    htmlFor="exam-pin-input"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    PIN Sesi (6 Digit Angka)
                  </label>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <input
                      id="exam-pin-input"
                      type="text"
                      readOnly
                      value={requirePin ? examPin : '—'}
                      onFocus={(e) => {
                        if (requirePin) e.currentTarget.select();
                      }}
                      disabled={!requirePin}
                      aria-label="PIN Sesi 6 Digit Angka"
                      className="min-w-0 flex-1 min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono font-bold tracking-[0.16em] sm:tracking-[0.2em] text-center bg-slate-50 text-slate-900 select-all focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:bg-slate-100 disabled:text-slate-400 disabled:tracking-normal"
                    />
                    <button
                      type="button"
                      disabled={!requirePin}
                      onClick={onRegenerateRandomPin}
                      aria-label="Acak ulang PIN 6 digit"
                      className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-40 shrink-0"
                      title="Acak Ulang PIN 6 Digit"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Acak</span>
                    </button>
                  </div>
                </div>
              </div>

              {timingMode === 'PER_TYPE' && (
                <p className="text-[11px] text-sky-900 leading-relaxed">
                  Bagian dikerjakan berurutan (PG → PGK → B/S → Jodoh → Isian → Esai) dan terkunci
                  setelah pindah. Siswa boleh lanjut bagian jika sisa waktu kurang dari{' '}
                  <strong>1 + 10% × durasi dasar</strong>, dengan sisa waktu ditambahkan ke bagian
                  berikutnya.
                </p>
              )}
            </div>

            {/* Toggles */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
              <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requirePin}
                  onChange={(e) => onChangeRequirePin(e.target.checked)}
                />
                <span>Wajib PIN Sesi</span>
              </label>
              <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shuffleQuestions}
                  onChange={(e) => onChangeShuffleQuestions(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">Acak Urutan Soal</span>
                  <span className="block text-[10px] text-slate-400">
                    Tetap urut per tipe: PG → PGK → B/S → Jodoh → Isian → Esai
                  </span>
                </span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shuffleOptions}
                  onChange={(e) => onChangeShuffleOptions(e.target.checked)}
                />
                <span>Acak Opsi PG</span>
              </label>
              <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shuffleTrueFalseStatements}
                  onChange={(e) => onChangeShuffleTrueFalseStatements(e.target.checked)}
                  className="mt-0.5"
                />
                <span>Acak Pernyataan B/S</span>
              </label>
              <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shuffleMatchingPairs}
                  onChange={(e) => onChangeShuffleMatchingPairs(e.target.checked)}
                  className="mt-0.5"
                />
                <span>Acak Pasangan Menjodohkan</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={detectTabSwitch}
                  onChange={(e) => onChangeDetectTabSwitch(e.target.checked)}
                />
                <span>Deteksi Pindah Tab &amp; Fokus</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={requireFullscreen}
                  onChange={(e) => onChangeRequireFullscreen(e.target.checked)}
                />
                <span>Wajib Layar Penuh</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={blockCopyPaste}
                  onChange={(e) => onChangeBlockCopyPaste(e.target.checked)}
                />
                <span>Blokir Copy/Paste</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enablePortraitLock}
                  onChange={(e) => onChangeEnablePortraitLock(e.target.checked)}
                />
                <span>Kunci Landscape HP</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showResult}
                  onChange={(e) => onChangeShowResult(e.target.checked)}
                />
                <span>Tampilkan Hasil Siswa</span>
              </label>
              <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showReviewAfterClosed}
                  onChange={(e) => onChangeShowReviewAfterClosed(e.target.checked)}
                />
                <span>Pembahasan Pasca-Tutup</span>
              </label>
            </div>

            {/* Kebijakan Aplikasi Android (UjianGuard) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="cbt-exam-app-policy"
                  className="text-xs font-bold text-slate-800"
                >
                  Kebijakan Aplikasi Android (UjianGuard)
                </label>
                <span className="text-[10px] font-semibold text-slate-500">
                  Global saat ini:{' '}
                  <strong className={globalRequireExamApp ? 'text-emerald-700' : 'text-slate-700'}>
                    {globalRequireExamApp ? 'Wajib UjianGuard' : 'Boleh Browser Biasa'}
                  </strong>
                </span>
              </div>
              <select
                id="cbt-exam-app-policy"
                value={examAppPolicy}
                disabled={!canManageExamAppPolicy}
                onChange={(e) =>
                  onChangeExamAppPolicy(e.target.value as 'INHERIT' | 'REQUIRED' | 'OPTIONAL')
                }
                className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 disabled:bg-slate-100 disabled:text-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              >
                <option value="INHERIT">
                  Ikuti Pengaturan Global ({globalRequireExamApp ? 'Wajib UjianGuard' : 'Boleh Browser'})
                </option>
                <option value="REQUIRED">Wajib Aplikasi Android (UjianGuard)</option>
                <option value="OPTIONAL">Boleh Browser Biasa (Kecualikan Global)</option>
              </select>
              {!canManageExamAppPolicy && (
                <p className="text-[11px] text-slate-500">
                  Pengaturan override aplikasi Android hanya dapat diubah oleh Superadmin atau Operator.
                </p>
              )}
            </div>

            {/* Aturan Kuota, Bobot, & Durasi Per Tipe */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
              <div>
                <h3 className="text-xs font-extrabold text-slate-900">
                  Aturan Tipe Soal, Bobot Poin, Kuota Wajib Lengkap{' '}
                  {timingMode === 'PER_TYPE' && '& Durasi Per Tipe'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Setiap tipe yang diaktifkan wajib memiliki <strong>Maks. Soal &ge; 1</strong>{' '}
                  dan harus terpenuhi seluruhnya sebelum ujian dapat diaktifkan.
                </p>
              </div>
              <div className="space-y-2">
                {CBT_QUESTION_TYPE_ORDER.map((qt) => {
                  const rule = typeQuotas[qt];
                  return (
                    <div
                      key={qt}
                      className={`rounded-xl border p-2.5 flex flex-col gap-2 transition ${
                        rule.enabled
                          ? 'border-slate-200 bg-white'
                          : 'border-slate-200/70 bg-slate-100/70 opacity-65'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={(e) =>
                              onUpdateQuotaRule(qt, {
                                enabled: e.target.checked,
                                max: e.target.checked
                                  ? Math.max(1, rule.max || DEFAULT_CBT_TYPE_QUOTAS[qt].max)
                                  : 0,
                              })
                            }
                            className="rounded text-emerald-600"
                          />
                          <span className="text-xs font-bold text-slate-800">
                            {CBT_QUESTION_TYPE_LABELS[qt]}
                          </span>
                          {!rule.enabled && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                              Dinonaktifkan
                            </span>
                          )}
                        </label>
                        <div
                          className={`flex flex-wrap items-center gap-2 text-[11px] ${
                            !rule.enabled ? 'pointer-events-none' : ''
                          }`}
                        >
                          {timingMode === 'PER_TYPE' && (
                            <label className="inline-flex items-center gap-1 text-sky-800 font-semibold">
                              <span>Durasi (mnt):</span>
                              <input
                                type="number"
                                min={CBT_MIN_DURATION_MINUTES}
                                max={CBT_MAX_DURATION_MINUTES}
                                disabled={!rule.enabled}
                                value={rule.durationMinutes ?? 10}
                                onChange={(e) =>
                                  onUpdateQuotaRule(qt, {
                                    durationMinutes: Math.max(
                                      CBT_MIN_DURATION_MINUTES,
                                      Number(e.target.value) || CBT_MIN_DURATION_MINUTES
                                    ),
                                  })
                                }
                                className="w-16 rounded-lg border border-sky-300 bg-sky-50/50 px-2 py-1 text-xs text-center font-bold text-sky-900"
                              />
                            </label>
                          )}
                          <label className="inline-flex items-center gap-1 text-slate-600">
                            <span>Bobot:</span>
                            <input
                              type="number"
                              min={0.5}
                              max={100}
                              step={0.5}
                              disabled={!rule.enabled}
                              value={rule.defaultWeight}
                              onChange={(e) =>
                                onUpdateQuotaRule(qt, {
                                  defaultWeight: Math.max(0.5, Number(e.target.value) || 1),
                                })
                              }
                              className="w-16 rounded-lg border border-emerald-300 bg-emerald-50/40 px-2 py-1 text-xs text-center font-bold text-emerald-900"
                            />
                          </label>
                          <label className="inline-flex items-center gap-1 text-slate-600">
                            <span>Target Soal:</span>
                            <input
                              type="number"
                              min={1}
                              max={200}
                              disabled={!rule.enabled}
                              value={rule.max}
                              onChange={(e) =>
                                onUpdateQuotaRule(qt, {
                                  max: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                              className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                            />
                          </label>

                          {(qt === 'PG' || qt === 'PG_KOMPLEKS') && (
                            <label className="inline-flex items-center gap-1 text-slate-600">
                              <span>Maks. Opsi:</span>
                              <input
                                type="number"
                                min={2}
                                max={6}
                                disabled={!rule.enabled}
                                value={rule.optionCount ?? 5}
                                onChange={(e) =>
                                  onUpdateQuotaRule(qt, {
                                    optionCount: Math.max(2, Math.min(6, Number(e.target.value) || 4)),
                                  })
                                }
                                className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                              />
                            </label>
                          )}

                          {qt === 'BENAR_SALAH' && (
                            <>
                              <label className="inline-flex items-center gap-1 text-slate-600">
                                <span>Min. Pernyataan:</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={15}
                                  disabled={!rule.enabled}
                                  value={rule.minStatements ?? 2}
                                  onChange={(e) => {
                                    const v = Math.max(1, Math.min(15, Number(e.target.value) || 1));
                                    onUpdateQuotaRule(qt, {
                                      minStatements: v,
                                      maxStatements: Math.max(v, rule.maxStatements ?? 5),
                                    });
                                  }}
                                  className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                />
                              </label>
                              <label className="inline-flex items-center gap-1 text-slate-600">
                                <span>Maks. Pernyataan:</span>
                                <input
                                  type="number"
                                  min={rule.minStatements ?? 1}
                                  max={15}
                                  disabled={!rule.enabled}
                                  value={rule.maxStatements ?? 5}
                                  onChange={(e) => {
                                    const v = Math.max(
                                      rule.minStatements ?? 1,
                                      Math.min(15, Number(e.target.value) || 5)
                                    );
                                    onUpdateQuotaRule(qt, { maxStatements: v });
                                  }}
                                  className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                />
                              </label>
                            </>
                          )}

                          {qt === 'MENJODOHKAN' && (
                            <>
                              <label className="inline-flex items-center gap-1 text-slate-600">
                                <span>Min. Pasangan:</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={15}
                                  disabled={!rule.enabled}
                                  value={rule.minPairs ?? 2}
                                  onChange={(e) => {
                                    const v = Math.max(1, Math.min(15, Number(e.target.value) || 2));
                                    onUpdateQuotaRule(qt, {
                                      minPairs: v,
                                      maxPairs: Math.max(v, rule.maxPairs ?? 6),
                                    });
                                  }}
                                  className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                />
                              </label>
                              <label className="inline-flex items-center gap-1 text-slate-600">
                                <span>Maks. Pasangan:</span>
                                <input
                                  type="number"
                                  min={rule.minPairs ?? 1}
                                  max={15}
                                  disabled={!rule.enabled}
                                  value={rule.maxPairs ?? 6}
                                  onChange={(e) => {
                                    const v = Math.max(
                                      rule.minPairs ?? 1,
                                      Math.min(15, Number(e.target.value) || 6)
                                    );
                                    onUpdateQuotaRule(qt, { maxPairs: v });
                                  }}
                                  className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                />
                              </label>
                              <label className="inline-flex items-center gap-1 text-slate-600">
                                <span>Min. Pengecoh:</span>
                                <input
                                  type="number"
                                  min={0}
                                  max={10}
                                  disabled={!rule.enabled}
                                  value={rule.minDistractors ?? 0}
                                  onChange={(e) =>
                                    onUpdateQuotaRule(qt, {
                                      minDistractors: Math.max(0, Math.min(10, Number(e.target.value) || 0)),
                                    })
                                  }
                                  className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                />
                              </label>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy || undefined}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{editingId ? 'Simpan Perubahan' : 'Tambahkan ke Jadwal'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface RemedialFormModalProps {
  examTitle: string | null;
  busy: boolean;
  remedialMode: CbtRemedialMode;
  onChangeRemedialMode: (m: CbtRemedialMode) => void;
  remedialStartAt: string;
  onChangeRemedialStartAt: (v: string) => void;
  remedialEndAt: string;
  onChangeRemedialEndAt: (v: string) => void;
  parentEndDate: string | null;
  error: string | null;
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function RemedialFormModal({
  examTitle,
  busy,
  remedialMode,
  onChangeRemedialMode,
  remedialStartAt,
  onChangeRemedialStartAt,
  remedialEndAt,
  onChangeRemedialEndAt,
  parentEndDate,
  error,
  onClose,
  onSubmit,
}: RemedialFormModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const open = Boolean(examTitle);
  useFocusTrap(modalRef, open);

  if (!examTitle) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-remedial-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 id="cbt-remedial-modal-title" className="text-sm font-bold text-slate-900">
              Buat Sesi Susulan / Remedial
            </h2>
            <p className="text-[11px] text-slate-500 truncate">{examTitle}</p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup modal susulan atau remedial"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 space-y-3.5 overflow-y-auto flex-1 text-xs">
            <p className="text-slate-600 leading-relaxed">
              Sistem akan mengelompokkan ke Jadwal Induk turunan berlabel Susulan/Remedial serta
              menyalin soal dan pengaturan durasi ujian ini.
            </p>
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800 font-medium"
              >
                {error}
              </div>
            )}
            <div className="space-y-2">
              {(
                [
                  {
                    val: 'BOTH',
                    title: 'Susulan + Remedial (Gabungan)',
                    desc: 'Siswa yang belum ikut ujian DAN siswa dengan nilai akhir di bawah KKM.',
                  },
                  {
                    val: 'SUSULAN',
                    title: 'Khusus Ujian Susulan',
                    desc: 'Hanya siswa aktif di rombel peserta yang belum mengumpulkan ujian.',
                  },
                  {
                    val: 'REMEDIAL',
                    title: 'Khusus Remedial Nilai < KKM',
                    desc: 'Hanya siswa yang sudah mengerjakan tetapi nilai akhirnya di bawah KKM.',
                  },
                ] as const
              ).map((opt) => (
                <label
                  key={opt.val}
                  className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                    remedialMode === opt.val
                      ? 'border-violet-500 bg-violet-50/50'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="remedialMode"
                    checked={remedialMode === opt.val}
                    onChange={() => onChangeRemedialMode(opt.val)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-bold text-slate-900 block">{opt.title}</span>
                    <span className="text-[11px] text-slate-500">{opt.desc}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label
                  htmlFor="remedial-start-at"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Mulai Susulan <span className="text-rose-600">*</span>
                </label>
                <input
                  id="remedial-start-at"
                  type="datetime-local"
                  required
                  min={parentEndDate ? `${parentEndDate}T00:00` : undefined}
                  value={remedialStartAt}
                  onChange={(e) => onChangeRemedialStartAt(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label
                  htmlFor="remedial-end-at"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Batas Akhir Masuk <span className="text-rose-600">*</span>
                </label>
                <input
                  id="remedial-end-at"
                  type="datetime-local"
                  required
                  min={remedialStartAt || (parentEndDate ? `${parentEndDate}T00:00` : undefined)}
                  value={remedialEndAt}
                  onChange={(e) => onChangeRemedialEndAt(e.target.value)}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              {parentEndDate && (
                <p className="sm:col-span-2 text-[10px] text-slate-500">
                  Tanggal mulai susulan tidak boleh sebelum hari terakhir jadwal induk asal (
                  {parentEndDate}).
                </p>
              )}
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white font-semibold text-xs text-slate-600"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy || undefined}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Buat Sesi Susulan/Remedial</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface UjianConfirmModalProps {
  open: boolean;
  busy: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'danger' | 'primary';
  onClose: () => void;
  onConfirm: () => void;
}

export function UjianConfirmModal({
  open,
  busy,
  title,
  description,
  confirmLabel,
  tone,
  onClose,
  onConfirm,
}: UjianConfirmModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-ujian-confirm-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0">
          <h2 id="cbt-ujian-confirm-title" className="text-sm font-extrabold text-slate-900">
            {title}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup dialog konfirmasi"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1 text-xs text-slate-600 leading-relaxed">
          {description}
        </div>
        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-600"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={onConfirm}
            className={`w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 ${
              tone === 'danger'
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
