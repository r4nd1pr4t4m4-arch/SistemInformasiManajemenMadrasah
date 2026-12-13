'use client';

import { useEffect, useId, useRef, type FormEvent } from 'react';
import {
  AlertTriangle,
  IdCard,
  Loader2,
  Lock,
  RefreshCw,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { CodeBoxInput } from '@/components/ui/code-box-input';
import { CbtStudentExamCard } from '@/components/cbt/cbt-student-exam-card';
import type { ResolveStudentExamCardResult } from '@/lib/cbt/exam-card-access';
import { type CbtStudentExamItem } from '@/lib/cbt/student-dashboard-helpers';

function useModalDialogBehavior(
  active: boolean,
  disableClose: boolean,
  onClose: () => void
) {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disableClose) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [active, disableClose, onClose]);
}

function PerTypeScheduleBreakdown({
  exam,
  title,
  note,
}: {
  exam: CbtStudentExamItem;
  title: string;
  note: string;
}) {
  if (exam.timing_mode !== 'PER_TYPE' || (exam.section_durations?.length ?? 0) === 0) {
    return null;
  }
  return (
    <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 space-y-2">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-900">
        <Lock className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
        <span>{title}</span>
      </div>
      <ul className="space-y-1 text-xs text-indigo-950">
        {exam.section_durations!.map((sec, idx) => (
          <li key={sec.type} className="flex items-center justify-between gap-2">
            <span className="min-w-0 truncate">
              {idx + 1}. {sec.label} ({sec.question_count} soal)
            </span>
            <span className="font-bold whitespace-nowrap shrink-0">
              {sec.duration_minutes} menit
            </span>
          </li>
        ))}
      </ul>
      <p className="text-[11px] leading-relaxed text-indigo-800 border-t border-indigo-200/70 pt-2">
        {note}
      </p>
    </div>
  );
}

interface CbtExamPinModalProps {
  exam: CbtStudentExamItem | null;
  mode?: 'start' | 'resume';
  pinInput: string;
  pinError: string | null;
  pinErrorNonce?: number;
  starting: boolean;
  online: boolean;
  onPinInputChange: (value: string) => void;
  onCompletePin?: (code: string) => void;
  onAutoResetPin?: () => void;
  onSubmit: (e: FormEvent) => void;
  onClose: () => void;
}

function CbtExamPinModalBody({
  exam,
  mode = 'start',
  pinInput,
  pinError,
  pinErrorNonce = 0,
  starting,
  online,
  onPinInputChange,
  onCompletePin,
  onAutoResetPin,
  onSubmit,
  onClose,
}: Omit<CbtExamPinModalProps, 'exam'> & { exam: CbtStudentExamItem }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const errorId = useId();
  const isResume = mode === 'resume';

  useFocusTrap(dialogRef, true);
  useModalDialogBehavior(true, starting, onClose);

  const canSubmit = !starting && online && pinInput.replace(/\D/g, '').length === 6;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={() => {
        if (!starting) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 px-4 sm:px-5 py-3.5 sm:py-4">
          <div className="min-w-0">
            <h3 id={titleId} className="text-sm font-extrabold text-slate-900">
              {isResume ? 'Masukkan PIN untuk Melanjutkan Ujian' : 'Masukkan PIN Sesi Ujian'}
            </h3>
            <p className="text-[11px] text-slate-500 truncate mt-0.5">{exam.title}</p>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            aria-label="Tutup dialog PIN ujian"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4">
          {!isResume && (
            <PerTypeScheduleBreakdown
              exam={exam}
              title="Rincian Waktu Per Tipe Soal (Berurutan & Terkunci)"
              note="Setiap tipe soal memiliki waktu terpisah. Setelah waktu habis atau Anda berpindah ke tipe berikutnya, tipe soal sebelumnya terkunci dan tidak dapat dibuka kembali."
            />
          )}

          {!online && (
            <div
              role="alert"
              className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-900 flex items-center gap-2"
            >
              <WifiOff className="w-4 h-4 shrink-0 text-amber-700" />
              <span>Koneksi internet terputus. Sambungkan jaringan untuk memverifikasi PIN.</span>
            </div>
          )}

          {pinError && (
            <div
              id={errorId}
              role="alert"
              className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{pinError}</span>
            </div>
          )}

          <form onSubmit={onSubmit} noValidate className="space-y-3.5">
            <div className="space-y-2">
              <label
                htmlFor="cbt-exam-pin-input"
                className="block text-xs font-semibold text-slate-700 text-center"
              >
                Kode PIN Sesi (6 Digit Angka)
              </label>
              <CodeBoxInput
                id="cbt-exam-pin-input"
                value={pinInput}
                onChange={onPinInputChange}
                onComplete={onCompletePin}
                onAutoReset={onAutoResetPin}
                autoFocus
                required
                invalid={Boolean(pinError)}
                shakeTrigger={pinErrorNonce}
                autoResetOnShake
                disabled={starting || !online}
                align="center"
                size="lg"
                ariaLabel="Kode PIN Sesi Ujian 6 digit"
                ariaDescribedBy={pinError ? errorId : undefined}
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2 pt-1">
              <button
                type="button"
                disabled={starting}
                onClick={onClose}
                className="min-h-[42px] sm:w-auto px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                aria-busy={starting || undefined}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {starting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {starting
                    ? 'Memverifikasi...'
                    : isResume
                    ? 'Verifikasi PIN & Lanjutkan'
                    : 'Verifikasi PIN & Mulai'}
                </span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}

export function CbtExamPinModal(props: CbtExamPinModalProps) {
  if (!props.exam) return null;
  return <CbtExamPinModalBody {...props} exam={props.exam} />;
}

interface CbtPreStartPerTypeModalProps {
  exam: CbtStudentExamItem | null;
  error: string | null;
  starting: boolean;
  online: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

function CbtPreStartPerTypeModalBody({
  exam,
  error,
  starting,
  online,
  onConfirm,
  onClose,
}: Omit<CbtPreStartPerTypeModalProps, 'exam'> & { exam: CbtStudentExamItem }) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useFocusTrap(dialogRef, true);
  useModalDialogBehavior(true, starting, onClose);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={() => {
        if (!starting) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0">
            <h3 id={titleId} className="text-sm font-extrabold text-slate-900">
              Konfirmasi Mulai Ujian (Durasi Per Tipe)
            </h3>
            <p className="text-[11px] text-slate-500 truncate mt-0.5">{exam.title}</p>
          </div>
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            aria-label="Tutup dialog konfirmasi ujian"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          <PerTypeScheduleBreakdown
            exam={exam}
            title="Urutan & Alokasi Waktu Per Tipe Soal"
            note="Perhatian: Ujian dikerjakan secara berurutan per tipe soal. Setelah waktu suatu tipe habis atau Anda memilih lanjut ke tipe berikutnya, bagian tersebut terkunci dan tidak bisa diakses kembali."
          />

          {!online && (
            <div
              role="alert"
              className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-900 flex items-center gap-2"
            >
              <WifiOff className="w-4 h-4 shrink-0 text-amber-700" />
              <span>Koneksi internet terputus. Sambungkan jaringan untuk memulai ujian.</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
          )}
        </div>

        <div className="shrink-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t border-slate-100 px-5 py-3.5 bg-slate-50/60">
          <button
            type="button"
            disabled={starting}
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={starting || !online}
            aria-busy={starting || undefined}
            onClick={onConfirm}
            className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
          >
            {starting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{starting ? 'Mempersiapkan Ujian...' : 'Saya Mengerti & Mulai Ujian'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function CbtPreStartPerTypeModal(props: CbtPreStartPerTypeModalProps) {
  if (!props.exam) return null;
  return <CbtPreStartPerTypeModalBody {...props} exam={props.exam} />;
}

interface CbtExamCardModalProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  result: ResolveStudentExamCardResult | null;
  onRetry: () => void;
  onClose: () => void;
}

function CbtExamCardModalBody({
  loading,
  error,
  result,
  onRetry,
  onClose,
}: Omit<CbtExamCardModalProps, 'open'>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useFocusTrap(dialogRef, true);
  useModalDialogBehavior(true, false, onClose);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 px-4 sm:px-5 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <IdCard className="w-5 h-5 text-indigo-700 shrink-0" />
            <h3 id={titleId} className="text-sm font-extrabold text-slate-900 truncate">
              Kartu Peserta Ujian CBT
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup kartu peserta ujian"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-800 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-500">
              <Loader2 className="w-6 h-6 animate-spin text-indigo-600" />
              <span>Memuat kartu ujian...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="break-words">{error}</span>
              </div>
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-rose-300 bg-white hover:bg-rose-100 text-rose-800 font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Coba Lagi</span>
              </button>
            </div>
          ) : result ? (
            <CbtStudentExamCard result={result} compact />
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function CbtExamCardModal(props: CbtExamCardModalProps) {
  if (!props.open) return null;
  return <CbtExamCardModalBody {...props} />;
}

interface CbtMobileLandscapeModalProps {
  pending: { exam: CbtStudentExamItem; pin?: string } | null;
  starting: boolean;
  onCancel: () => void;
}

function CbtMobileLandscapeModalBody({
  pending,
  starting,
  onCancel,
}: {
  pending: { exam: CbtStudentExamItem; pin?: string };
  starting: boolean;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useFocusTrap(dialogRef, true);
  useModalDialogBehavior(true, starting, onCancel);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={() => {
        if (!starting) onCancel();
      }}
      className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-sm max-h-[90dvh] overflow-y-auto overflow-x-hidden p-5 sm:p-6 text-center space-y-4"
      >
        <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
          <Smartphone className="w-8 h-8 rotate-90 animate-pulse" />
        </div>
        <div className="space-y-1.5">
          <h3 id={titleId} className="text-base font-extrabold text-slate-900">
            Putar Perangkat ke Mode Landscape
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed break-words">
            {pending.exam.require_pin ? (
              <>
                Sebelum memverifikasi PIN untuk <strong>{pending.exam.title}</strong>, silakan
                miringkan HP Anda ke posisi mendatar (<em>landscape</em>).
              </>
            ) : (
              <>
                Sebelum memulai ujian <strong>{pending.exam.title}</strong>, silakan miringkan HP
                Anda ke posisi mendatar (<em>landscape</em>).
              </>
            )}
          </p>
          <p className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
            {pending.exam.require_pin
              ? 'Verifikasi PIN akan berjalan otomatis begitu layar berubah ke posisi landscape.'
              : 'Ujian akan dimulai otomatis begitu layar berubah ke posisi landscape.'}
          </p>
        </div>
        <button
          type="button"
          disabled={starting}
          onClick={onCancel}
          className="w-full min-h-[42px] rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700"
        >
          {pending.exam.require_pin ? 'Batal & Kembali ke PIN' : 'Batal'}
        </button>
      </div>
    </div>
  );
}

export function CbtMobileLandscapeModal(props: CbtMobileLandscapeModalProps) {
  if (!props.pending) return null;
  return (
    <CbtMobileLandscapeModalBody
      pending={props.pending}
      starting={props.starting}
      onCancel={props.onCancel}
    />
  );
}
