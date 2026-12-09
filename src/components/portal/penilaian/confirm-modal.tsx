'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Loader2, Trash2, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

export interface PenilaianConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  details?: string[];
  variant?: 'danger' | 'warning';
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function PenilaianConfirmModal({
  open,
  title,
  description,
  details = [],
  variant = 'warning',
  confirmLabel = 'Lanjutkan',
  cancelLabel = 'Batal',
  loading = false,
  onConfirm,
  onCancel,
}: PenilaianConfirmModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const onCancelRef = useRef(onCancel);
  const busyRef = useRef(false);
  const [internalSubmitting, setInternalSubmitting] = useState(false);

  const isBusy = open && (loading || internalSubmitting);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    busyRef.current = isBusy;
  }, [isBusy]);

  useEffect(() => {
    if (!open) {
      submittingRef.current = false;
      backdropMouseDownRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    return () => {
      html.style.overflow = prevHtmlOverflow === 'hidden' ? '' : prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow === 'hidden' ? '' : prevBodyOverflow;
    };
  }, [open]);

  useFocusTrap(dialogRef, open);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        e.preventDefault();
        e.stopPropagation();
        onCancelRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  async function handleConfirmClick() {
    if (busyRef.current || submittingRef.current) return;
    submittingRef.current = true;
    setInternalSubmitting(true);
    try {
      await onConfirm();
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) {
        setInternalSubmitting(false);
      }
    }
  }

  if (!open) return null;

  const isDanger = variant === 'danger';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overscroll-contain"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget && !isBusy) {
          onCancel();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="penilaian-confirm-title"
        aria-describedby="penilaian-confirm-desc"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden bg-white rounded-3xl shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150"
      >
        <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                isDanger
                  ? 'bg-rose-100 text-rose-600'
                  : 'bg-amber-100 text-amber-600'
              }`}
            >
              {isDanger ? (
                <Trash2 className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h3
                id="penilaian-confirm-title"
                className="text-sm sm:text-base font-bold text-slate-900 leading-snug break-words"
              >
                {title}
              </h3>
              <p
                id="penilaian-confirm-desc"
                className="text-xs text-slate-600 mt-1 leading-relaxed break-words"
              >
                {description}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            aria-label="Tutup dialog"
            className="min-w-[44px] min-h-[44px] sm:min-w-[36px] sm:min-h-[36px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition shrink-0 -mr-1.5 -mt-1.5 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {details.length > 0 && (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-1 sm:px-6">
            <div
              className={`rounded-2xl p-3 text-xs space-y-1 border ${
                isDanger
                  ? 'bg-rose-50/70 border-rose-200 text-rose-900'
                  : 'bg-amber-50/70 border-amber-200 text-amber-900'
              }`}
            >
              {details.map((item, idx) => (
                <p key={`${idx}-${item}`} className="leading-relaxed break-words">
                  • {item}
                </p>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-6 sm:pb-6 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            aria-busy={isBusy || undefined}
            disabled={isBusy}
            onClick={() => {
              void handleConfirmClick();
            }}
            className={`w-full sm:w-auto min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-white text-xs font-semibold shadow-sm transition disabled:opacity-50 ${
              isDanger
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
