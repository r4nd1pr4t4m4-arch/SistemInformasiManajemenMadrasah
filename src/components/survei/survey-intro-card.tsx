'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  Info,
  Loader2,
  Lock,
  Maximize2,
  ShieldCheck,
  UserRoundCheck,
} from 'lucide-react';

interface SurveyIntroCardProps {
  periodSubtitle: string;
  periodTitle: string;
  description: string;
  respondentName: string;
  respondentDetail?: string;
  scopeNote?: string | null;
  completedCount: number;
  totalRequiredItems: number;
  totalPartsLabel?: string;
  isAllDone: boolean;
  starting?: boolean;
  startDisabled?: boolean;
  errorMessage?: string | null;
  completedAction?: {
    href: string;
    label: string;
  };
  onStart: () => void;
  onViewCompletedDetails?: () => void;
  secondaryAction?: {
    label: string;
    disabled?: boolean;
    busy?: boolean;
    onClick: () => void;
  };
  privacyNote?: string;
  children?: ReactNode;
}

export function SurveyIntroCard({
  periodSubtitle,
  periodTitle,
  description,
  respondentName,
  respondentDetail,
  scopeNote,
  completedCount,
  totalRequiredItems,
  totalPartsLabel,
  isAllDone,
  starting = false,
  startDisabled = false,
  errorMessage,
  completedAction,
  onStart,
  onViewCompletedDetails,
  secondaryAction,
  privacyNote,
  children,
}: SurveyIntroCardProps) {
  const safeCompleted =
    totalRequiredItems > 0
      ? Math.min(completedCount, totalRequiredItems)
      : completedCount;
  const progressPct =
    totalRequiredItems > 0
      ? Math.min(100, Math.round((safeCompleted / totalRequiredItems) * 100))
      : 0;

  return (
    <div className="mx-auto w-full max-w-md min-w-0 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
      <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-teal-500 to-emerald-600" />

      <div className="p-5 sm:p-7 space-y-5">
        {/* Header selaras dengan /survei/orang-tua/[slug] */}
        <div className="text-center space-y-1.5">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-600 shadow-xs">
            <ClipboardCheck className="h-6 w-6" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700 pt-0.5">
            {periodSubtitle}
          </p>
          <h1 className="text-lg font-bold text-slate-900 break-words leading-snug">
            {periodTitle}
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed break-words">
            {description}
          </p>
        </div>

        {/* Ringkasan Identitas & Progres Responden */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
          <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white border border-slate-200 text-emerald-700">
                <UserRoundCheck className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900 break-words leading-snug">
                  {respondentName}
                </p>
                {respondentDetail && (
                  <p className="text-[11px] text-slate-600 break-words">
                    {respondentDetail}
                  </p>
                )}
              </div>
            </div>

            {isAllDone ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-100 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                <CheckCircle2 className="h-3 w-3 shrink-0" />
                TUNTAS
              </span>
            ) : safeCompleted > 0 ? (
              <span className="inline-flex shrink-0 items-center rounded-full border border-amber-200 bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-800 tabular-nums">
                {safeCompleted}/{totalRequiredItems} ({progressPct}%)
              </span>
            ) : (
              <span className="inline-flex shrink-0 items-center rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-semibold text-slate-600 tabular-nums">
                0/{totalRequiredItems} Bagian
              </span>
            )}
          </div>

          {totalRequiredItems > 0 && (
            <div
              className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80"
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Progres pengisian survei"
            >
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}

          {totalPartsLabel && (
            <p className="text-[11px] font-medium text-slate-700 break-words">
              Cakupan: {totalPartsLabel}
            </p>
          )}

          {scopeNote && (
            <div className="flex items-start gap-1.5 pt-0.5 text-[11px] text-slate-600 leading-relaxed">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
              <span className="min-w-0 break-words">{scopeNote}</span>
            </div>
          )}
        </div>

        {/* Slot tambahan (mis. pemilih anak untuk Orang Tua multi-anak) */}
        {children}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 leading-relaxed"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <span className="min-w-0 break-words">{errorMessage}</span>
          </div>
        )}

        {/* Area CTA */}
        {isAllDone ? (
          <div className="space-y-2.5">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 flex items-start gap-2.5 leading-relaxed">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span className="min-w-0 break-words">
                Terima kasih! Seluruh bagian survei untuk{' '}
                <strong>{respondentName}</strong> sudah berstatus{' '}
                <strong>TUNTAS</strong>.
              </span>
            </div>

            {completedAction && (
              <Link
                href={completedAction.href}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <span>{completedAction.label}</span>
                <ArrowRight className="h-4 w-4 shrink-0" />
              </Link>
            )}

            {onViewCompletedDetails && (
              <button
                type="button"
                onClick={onViewCompletedDetails}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                <Eye className="h-3.5 w-3.5 shrink-0" />
                <span>Lihat Rincian Bagian Selesai</span>
              </button>
            )}

            {secondaryAction && (
              <button
                type="button"
                disabled={secondaryAction.disabled || secondaryAction.busy}
                onClick={secondaryAction.onClick}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                {secondaryAction.busy && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                )}
                <span>{secondaryAction.label}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {/* Strip Aturan Singkat */}
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 text-slate-700 min-w-0">
                <Maximize2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span className="truncate font-medium">Mode Layar Penuh</span>
              </div>
              <div className="flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 text-slate-700 min-w-0">
                <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span className="truncate font-medium">Simpan Per Bagian</span>
              </div>
            </div>

            <button
              type="button"
              disabled={starting || startDisabled}
              aria-busy={starting || undefined}
              onClick={onStart}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              {starting ? (
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
              ) : (
                <Maximize2 className="h-4 w-4 shrink-0" />
              )}
              <span>
                {starting
                  ? 'Menyiapkan Sesi Layar Penuh...'
                  : safeCompleted > 0
                    ? 'Lanjutkan Survei (Layar Penuh)'
                    : 'Mulai Survei (Layar Penuh)'}
              </span>
            </button>

            <p className="text-center text-[11px] text-slate-500 leading-relaxed">
              Survei dibuka dalam mode layar penuh agar pengisian tetap fokus.
              Bagian yang sudah dikirim tersimpan otomatis.
            </p>

            {secondaryAction && (
              <button
                type="button"
                disabled={
                  secondaryAction.disabled || secondaryAction.busy || starting
                }
                onClick={secondaryAction.onClick}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                {secondaryAction.busy && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                )}
                <span>{secondaryAction.label}</span>
              </button>
            )}
          </div>
        )}

        {/* Kotak Jaminan Anonimitas identik dengan halaman publik */}
        <div className="flex items-start gap-2 rounded-xl bg-emerald-50/70 border border-emerald-200/60 p-3 text-[11px] text-emerald-900 leading-relaxed">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span className="min-w-0 break-words">
            {privacyNote ?? (
              <>
                Seluruh jawaban survei disimpan secara{' '}
                <strong>100% anonim</strong> terpisah dari identitas akun.
                Sistem hanya mencatat status <strong>Tuntas</strong> untuk
                keperluan administrasi.
              </>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}
