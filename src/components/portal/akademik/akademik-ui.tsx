'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '@/components/ui/state-views';

export interface ToastState {
  type: 'success' | 'error';
  text: string;
}

/**
 * Manages toast notifications with automatic cleanup of prior timers
 * so rapid consecutive actions never dismiss a newer message early.
 */
export function useAkademikToast(durationMs = 5000) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissToast = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback(
    (type: 'success' | 'error', text: string) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      setToast({ type, text });
      timerRef.current = setTimeout(() => {
        setToast(null);
        timerRef.current = null;
      }, durationMs);
    },
    [durationMs]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return { toast, showToast, dismissToast };
}

export function AkademikToast({
  toast,
  onDismiss,
}: {
  toast: ToastState | null;
  onDismiss?: () => void;
}) {
  if (!toast) return null;
  return (
    <div
      aria-live="polite"
      className="fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] pointer-events-none"
    >
      <div
        role={toast.type === 'error' ? 'alert' : 'status'}
        className={`pointer-events-auto rounded-2xl p-3.5 sm:p-4 border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
          toast.type === 'success'
            ? 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
            : 'bg-rose-50/95 border-rose-200 text-rose-950'
        }`}
      >
        <div className="flex items-start gap-2.5 min-w-0">
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
          )}
          <span className="leading-relaxed break-words">{toast.text}</span>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Tutup notifikasi"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-black/5 shrink-0 -mr-1.5 -mt-1 transition"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}

export function AkademikLoading({ label = 'Memuat data...' }: { label?: string }) {
  return (
    <div className="max-w-7xl mx-auto">
      <LoadingState
        variant="card"
        title={label}
        description="Sistem sedang menyiapkan data akademik terbaru."
      />
    </div>
  );
}

export function AkademikErrorBanner({
  error,
  onRetry,
}: {
  error: string | null;
  onRetry?: () => void;
}) {
  if (!error) return null;
  return (
    <ErrorState
      compact
      title="Gagal Memuat Data"
      message={error}
      onRetry={onRetry}
    />
  );
}

export function AkademikEmptyState({
  icon,
  message,
  compact = false,
}: {
  icon?: React.ReactNode;
  message: string;
  compact?: boolean;
}) {
  return (
    <EmptyState
      icon={icon}
      title="Belum Ada Data"
      description={message}
      compact={compact}
    />
  );
}

export function AkademikModal({
  open,
  onClose,
  title,
  disableClose = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  disableClose?: boolean;
  children: React.ReactNode;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const disableCloseRef = useRef(disableClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    disableCloseRef.current = disableClose;
  }, [disableClose]);

  useFocusTrap(dialogRef, open);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disableCloseRef.current) {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget && !disableClose) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 border-b border-slate-100 shrink-0">
          <h3 className="text-base font-bold text-slate-900 leading-snug break-words min-w-0">
            {title}
          </h3>
          <button
            type="button"
            disabled={disableClose}
            onClick={() => {
              if (!disableClose) onClose();
            }}
            className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 disabled:pointer-events-none shrink-0 transition cursor-pointer"
            aria-label="Tutup dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-6 space-y-4">
          {children}
        </div>
      </div>
    </div>
  );
}

export type AttendanceStatus = 'HADIR' | 'SAKIT' | 'IZIN' | 'ALPA';

export interface BatchStudentItem {
  id: string;
  full_name: string;
  nis?: string | null;
}

const ATTENDANCE_OPTS: { value: AttendanceStatus; short: string; activeClass: string }[] = [
  { value: 'HADIR', short: 'H', activeClass: 'bg-emerald-600 text-white' },
  { value: 'SAKIT', short: 'S', activeClass: 'bg-amber-500 text-white' },
  { value: 'IZIN', short: 'I', activeClass: 'bg-sky-600 text-white' },
  { value: 'ALPA', short: 'A', activeClass: 'bg-rose-600 text-white' },
];

export function BatchStudentAttendanceList({
  students,
  statuses,
  onChangeStatus,
}: {
  students: BatchStudentItem[];
  statuses: Record<string, AttendanceStatus>;
  onChangeStatus: (studentId: string, status: AttendanceStatus) => void;
}) {
  return (
    <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
      {students.map((st) => {
        const current = statuses[st.id] || 'HADIR';
        return (
          <div
            key={st.id}
            className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-2.5 py-2 text-xs"
          >
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-slate-900 truncate">{st.full_name}</p>
              {st.nis && <p className="text-[11px] text-slate-400">NIS: {st.nis}</p>}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {ATTENDANCE_OPTS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => onChangeStatus(st.id, opt.value)}
                  title={opt.value}
                  aria-label={`${st.full_name}: ${opt.value}`}
                  className={`min-w-[28px] min-h-[28px] px-2 py-1 rounded-lg text-[11px] font-bold transition ${
                    current === opt.value
                      ? opt.activeClass
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {opt.short}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
