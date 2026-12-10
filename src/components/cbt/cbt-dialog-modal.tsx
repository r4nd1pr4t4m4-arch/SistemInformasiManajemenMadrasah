'use client';

import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { useCbtBodyScrollLock } from '@/lib/cbt/modal-scroll-lock';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  LogOut,
  ShieldAlert,
  X,
} from 'lucide-react';

export type CbtDialogVariant = 'danger' | 'warning' | 'confirm' | 'info' | 'logout';

export interface CbtDialogStat {
  label: string;
  value: number | string;
  tone?: 'emerald' | 'amber' | 'rose' | 'slate';
}

export interface CbtDialogIssueItem {
  idx: number;
  no: number;
  reason?: string;
}

export interface CbtDialogModalProps {
  open: boolean;
  variant?: CbtDialogVariant;
  title: string;
  description: string;
  detailText?: string;
  stats?: CbtDialogStat[];
  issueItems?: CbtDialogIssueItem[];
  onSelectIssue?: (idx: number) => void;
  confirmLabel: string;
  cancelLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

const VARIANT_STYLES: Record<
  CbtDialogVariant,
  {
    iconBg: string;
    iconColor: string;
    confirmBtn: string;
    topBar: string;
  }
> = {
  danger: {
    iconBg: 'bg-rose-100 ring-8 ring-rose-50',
    iconColor: 'text-rose-600',
    confirmBtn: 'bg-rose-600 hover:bg-rose-700 text-white shadow-sm',
    topBar: 'bg-rose-500',
  },
  warning: {
    iconBg: 'bg-amber-100 ring-8 ring-amber-50',
    iconColor: 'text-amber-600',
    confirmBtn: 'bg-amber-500 hover:bg-amber-600 text-slate-950 shadow-sm',
    topBar: 'bg-amber-400',
  },
  confirm: {
    iconBg: 'bg-emerald-100 ring-8 ring-emerald-50',
    iconColor: 'text-emerald-700',
    confirmBtn: 'bg-emerald-700 hover:bg-emerald-800 text-white shadow-sm',
    topBar: 'bg-emerald-600',
  },
  info: {
    iconBg: 'bg-sky-100 ring-8 ring-sky-50',
    iconColor: 'text-sky-700',
    confirmBtn: 'bg-sky-700 hover:bg-sky-800 text-white shadow-sm',
    topBar: 'bg-sky-600',
  },
  logout: {
    iconBg: 'bg-slate-100 ring-8 ring-slate-50',
    iconColor: 'text-slate-700',
    confirmBtn: 'bg-rose-600 hover:bg-rose-700 text-white shadow-sm',
    topBar: 'bg-slate-700',
  },
};

const STAT_TONE_CLASSES: Record<NonNullable<CbtDialogStat['tone']>, string> = {
  emerald: 'bg-emerald-50 border-emerald-200 text-emerald-800',
  amber: 'bg-amber-50 border-amber-200 text-amber-900',
  rose: 'bg-rose-50 border-rose-200 text-rose-800',
  slate: 'bg-slate-50 border-slate-200 text-slate-800',
};

/**
 * Modal dialog modern, profesional, dan intuitif untuk portal CBT siswa
 * (menggantikan seluruh window.alert & window.confirm native browser).
 */
export function CbtDialogModal({
  open,
  variant = 'confirm',
  title,
  description,
  detailText,
  stats,
  issueItems,
  onSelectIssue,
  confirmLabel,
  cancelLabel,
  loading = false,
  onConfirm,
  onClose,
}: CbtDialogModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useFocusTrap(dialogRef, open);
  useCbtBodyScrollLock(open);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, loading, onClose]);

  if (!open || typeof document === 'undefined') return null;

  const style = VARIANT_STYLES[variant];
  const IconComp =
    variant === 'danger'
      ? ShieldAlert
      : variant === 'warning'
      ? AlertTriangle
      : variant === 'info'
      ? Clock
      : variant === 'logout'
      ? LogOut
      : stats && stats.some((s) => s.tone === 'rose' && Number(s.value) > 0)
      ? HelpCircle
      : CheckCircle2;

  return createPortal(
    <div
      className="fixed inset-0 z-70 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={() => {
        if (!loading) onClose();
      }}
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Top Accent Bar */}
        <div className={`h-1.5 w-full shrink-0 ${style.topBar}`} />

        <div className="flex-1 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-4">
          {/* Header with Icon & Close */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3.5 min-w-0">
              <div
                className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 mt-0.5 ${style.iconBg}`}
              >
                <IconComp className={`w-5 h-5 ${style.iconColor}`} />
              </div>
              <div className="min-w-0 space-y-1">
                <h3
                  id={titleId}
                  className="text-base font-extrabold text-slate-900 leading-snug"
                >
                  {title}
                </h3>
                <p className="text-xs sm:text-[13px] text-slate-600 leading-relaxed whitespace-pre-line break-words">
                  {description}
                </p>
              </div>
            </div>
            {!loading && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup dialog"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Detail Callout */}
          {detailText && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed ${
                variant === 'danger'
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : variant === 'info'
                  ? 'bg-sky-50 border-sky-200 text-sky-900'
                  : 'bg-amber-50 border-amber-200 text-amber-950'
              }`}
            >
              {detailText}
            </div>
          )}

          {/* Statistics Summary Grid */}
          {stats && stats.length > 0 && (
            <div
              className={`grid gap-2 ${
                stats.length === 4
                  ? 'grid-cols-2 sm:grid-cols-4'
                  : stats.length === 2
                  ? 'grid-cols-2'
                  : 'grid-cols-3'
              }`}
            >
              {stats.map((st) => (
                <div
                  key={st.label}
                  className={`rounded-xl border px-2.5 py-2 text-center ${
                    STAT_TONE_CLASSES[st.tone || 'slate']
                  }`}
                >
                  <p className="text-lg font-extrabold leading-tight">{st.value}</p>
                  <p className="text-[10px] font-bold uppercase tracking-wide opacity-80 mt-0.5">
                    {st.label}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Clickable Question Number Issue Chips */}
          {issueItems && issueItems.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold text-slate-600">
                Ketuk nomor soal untuk langsung memperbaiki:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {issueItems.map((item) => (
                  <button
                    key={item.no}
                    type="button"
                    onClick={() => {
                      onSelectIssue?.(item.idx);
                      onClose();
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-extrabold border transition inline-flex items-center gap-1 ${
                      variant === 'danger'
                        ? 'bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100'
                        : 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                    }`}
                  >
                    Soal #{item.no}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Footer Action Buttons */}
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2 border-t border-slate-100">
            {cancelLabel && (
              <button
                type="button"
                disabled={loading}
                onClick={onClose}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold transition disabled:opacity-50"
              >
                {cancelLabel}
              </button>
            )}
            <button
              type="button"
              disabled={loading}
              aria-busy={loading || undefined}
              onClick={() => {
                if (!loading) onConfirm();
              }}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60 ${style.confirmBtn}`}
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
