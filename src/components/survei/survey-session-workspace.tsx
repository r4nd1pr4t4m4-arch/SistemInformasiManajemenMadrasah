'use client';

import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogOut,
  Maximize2,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type { SurveyDraftState } from '@/components/survei/survey-module-runner';

export type SurveyFullscreenMode = 'native' | 'immersive';

interface FullscreenDocument extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface StandaloneNavigator extends Navigator {
  standalone?: boolean;
}

function isStandaloneDisplayMode(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    (window.navigator as StandaloneNavigator)?.standalone === true;
  return Boolean(standaloneMedia || iosStandalone);
}

function isDocumentFullscreen(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as FullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

function isNativeFullscreenSupported(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return false;
  }
  if (isStandaloneDisplayMode()) {
    return false;
  }
  const doc = document as FullscreenDocument;
  const el = document.documentElement as FullscreenElement;
  const hasRequestFn =
    typeof el.requestFullscreen === 'function' ||
    typeof el.webkitRequestFullscreen === 'function';
  const enabledFlag =
    doc.fullscreenEnabled !== false && doc.webkitFullscreenEnabled !== false;
  return hasRequestFn && enabledFlag;
}

/**
 * WAJIB dipanggil secara sinkron di awal event klik/submit (sebelum await apa pun)
 * agar token user-gesture browser untuk Fullscreen API tetap valid.
 */
export function requestSurveyFullscreen(): Promise<{
  mode: SurveyFullscreenMode;
  entered: boolean;
}> {
  if (!isNativeFullscreenSupported()) {
    return Promise.resolve({ mode: 'immersive', entered: true });
  }
  if (isDocumentFullscreen()) {
    return Promise.resolve({ mode: 'native', entered: true });
  }
  const el = document.documentElement as FullscreenElement;
  try {
    const rawPromise =
      typeof el.requestFullscreen === 'function'
        ? el.requestFullscreen()
        : typeof el.webkitRequestFullscreen === 'function'
          ? el.webkitRequestFullscreen()
          : undefined;
    return Promise.resolve(rawPromise)
      .then(() => ({ mode: 'native' as const, entered: true }))
      .catch(() => ({
        mode: 'native' as const,
        entered: isDocumentFullscreen(),
      }));
  } catch {
    return Promise.resolve({
      mode: 'native',
      entered: isDocumentFullscreen(),
    });
  }
}

export async function exitSurveyFullscreen(): Promise<void> {
  if (typeof document === 'undefined' || !isDocumentFullscreen()) return;
  const doc = document as FullscreenDocument;
  try {
    if (typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (typeof doc.webkitExitFullscreen === 'function') {
      await Promise.resolve(doc.webkitExitFullscreen());
    }
  } catch {
    // Abaikan jika fullscreen sudah keluar lebih dulu oleh browser/user
  }
}

type PendingLeaveAction =
  | { kind: 'href'; href: string }
  | { kind: 'back' }
  | { kind: 'exit' }
  | {
      kind: 'custom';
      title: string;
      confirmLabel: string;
      run: () => void | Promise<void>;
    };

interface ExtraHeaderAction {
  label: string;
  shortLabel?: string;
  confirmTitle?: string;
  confirmButtonLabel?: string;
  disabled?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
}

interface SurveySessionWorkspaceProps {
  active: boolean;
  isAllDone: boolean;
  fullscreenMode: SurveyFullscreenMode;
  initialFullscreenEntered?: boolean;
  onFullscreenModeChange?: (mode: SurveyFullscreenMode) => void;
  periodTitle: string;
  respondentLabel: string;
  completedCount: number;
  totalRequiredItems: number;
  draftState: SurveyDraftState | null;
  exitButtonLabel?: string;
  onExitSession: () => void | Promise<void>;
  extraHeaderAction?: ExtraHeaderAction;
  children: ReactNode;
}

export function SurveySessionWorkspace({
  active,
  isAllDone,
  fullscreenMode,
  initialFullscreenEntered = true,
  onFullscreenModeChange,
  periodTitle,
  respondentLabel,
  completedCount,
  totalRequiredItems,
  draftState,
  exitButtonLabel = 'Keluar Survei',
  onExitSession,
  extraHeaderAction,
  children,
}: SurveySessionWorkspaceProps) {
  useEffect(() => {
    if (active && !isAllDone) return;
    if (typeof document !== 'undefined') {
      delete document.documentElement.dataset.surveySessionActive;
    }
    void exitSurveyFullscreen();
  }, [active, isAllDone]);

  if (!active || isAllDone) {
    return <>{children}</>;
  }

  return (
    <ActiveSurveySessionOverlay
      fullscreenMode={fullscreenMode}
      initialFullscreenEntered={initialFullscreenEntered}
      onFullscreenModeChange={onFullscreenModeChange}
      periodTitle={periodTitle}
      respondentLabel={respondentLabel}
      completedCount={completedCount}
      totalRequiredItems={totalRequiredItems}
      draftState={draftState}
      exitButtonLabel={exitButtonLabel}
      onExitSession={onExitSession}
      extraHeaderAction={extraHeaderAction}
    >
      {children}
    </ActiveSurveySessionOverlay>
  );
}

interface ActiveSurveySessionOverlayProps {
  fullscreenMode: SurveyFullscreenMode;
  initialFullscreenEntered: boolean;
  onFullscreenModeChange?: (mode: SurveyFullscreenMode) => void;
  periodTitle: string;
  respondentLabel: string;
  completedCount: number;
  totalRequiredItems: number;
  draftState: SurveyDraftState | null;
  exitButtonLabel: string;
  onExitSession: () => void | Promise<void>;
  extraHeaderAction?: ExtraHeaderAction;
  children: ReactNode;
}

function ActiveSurveySessionOverlay({
  fullscreenMode,
  initialFullscreenEntered,
  onFullscreenModeChange,
  periodTitle,
  respondentLabel,
  completedCount,
  totalRequiredItems,
  draftState,
  exitButtonLabel,
  onExitSession,
  extraHeaderAction,
  children,
}: ActiveSurveySessionOverlayProps) {
  const router = useRouter();

  const [isNativeFsActive, setIsNativeFsActive] = useState<boolean>(
    () => initialFullscreenEntered || isDocumentFullscreen()
  );
  const [fullscreenRetryError, setFullscreenRetryError] = useState<string | null>(
    null
  );
  const [pendingNav, setPendingNav] = useState<PendingLeaveAction | null>(null);
  const [leaving, setLeaving] = useState(false);

  const leavingRef = useRef(false);
  const suppressPopstateUntilRef = useRef(0);
  const leaveModalRef = useRef<HTMLDivElement | null>(null);
  const leaveBackdropDownRef = useRef(false);
  const fsModalRef = useRef<HTMLDivElement | null>(null);

  const effectiveFullscreenLost =
    fullscreenMode === 'native' && !isNativeFsActive;

  useFocusTrap(leaveModalRef, Boolean(pendingNav));
  useFocusTrap(fsModalRef, effectiveFullscreenLost && !pendingNav);

  // Tandai sesi survei aktif di <html> untuk koordinasi PortalShell + kunci scroll body
  useEffect(() => {
    if (typeof document === 'undefined') return;

    document.documentElement.dataset.surveySessionActive = 'true';
    const prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      delete document.documentElement.dataset.surveySessionActive;
      document.body.style.overflow = prevBodyOverflow;
      void exitSurveyFullscreen();
    };
  }, []);

  // Pantau status native fullscreen selama sesi survei aktif
  useEffect(() => {
    if (fullscreenMode !== 'native' || typeof document === 'undefined') return;

    const syncFs = () => {
      const fs = isDocumentFullscreen();
      setIsNativeFsActive(fs);
      if (fs) {
        setFullscreenRetryError(null);
      }
    };

    // Beri jeda 220ms agar transisi requestFullscreen browser selesai sebelum audit status awal
    const settleTimer = window.setTimeout(syncFs, 220);
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);
    window.addEventListener('focus', syncFs);

    return () => {
      window.clearTimeout(settleTimer);
      document.removeEventListener('fullscreenchange', syncFs);
      document.removeEventListener('webkitfullscreenchange', syncFs);
      window.removeEventListener('focus', syncFs);
    };
  }, [fullscreenMode]);

  // Proteksi pindah halaman 3 lapis: klik tautan internal, tombol Back (popstate), dan tutup tab (beforeunload)
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const currentHistoryState = window.history.state as {
      __simmsSurveyGuard?: boolean;
    } | null;
    if (!currentHistoryState?.__simmsSurveyGuard) {
      window.history.pushState(
        { __simmsSurveyGuard: true },
        '',
        window.location.href
      );
    }

    const handleDocumentClick = (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target === '_blank' || anchor.hasAttribute('download')) return;

      const hrefAttr = anchor.getAttribute('href') || '';
      if (
        !hrefAttr ||
        hrefAttr.startsWith('#') ||
        hrefAttr.startsWith('mailto:') ||
        hrefAttr.startsWith('tel:')
      ) {
        return;
      }

      let destUrl: URL;
      try {
        destUrl = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }

      if (destUrl.origin !== window.location.origin) return;

      const currentUrl = new URL(window.location.href);
      const nextFull = `${destUrl.pathname}${destUrl.search}${destUrl.hash}`;
      const currentFull = `${currentUrl.pathname}${currentUrl.search}${currentUrl.hash}`;
      if (nextFull === currentFull) return;

      e.preventDefault();
      e.stopPropagation();
      if (!leavingRef.current) {
        setPendingNav({ kind: 'href', href: nextFull });
      }
    };

    const handlePopState = () => {
      if (
        leavingRef.current ||
        Date.now() < suppressPopstateUntilRef.current
      ) {
        return;
      }
      window.history.pushState(
        { __simmsSurveyGuard: true },
        '',
        window.location.href
      );
      setPendingNav({ kind: 'back' });
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (leavingRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };

    document.addEventListener('click', handleDocumentClick, true);
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      document.removeEventListener('click', handleDocumentClick, true);
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // Tombol Escape pada modal konfirmasi keluar -> tetap di survei
  useEffect(() => {
    if (!pendingNav) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || leavingRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      setPendingNav(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pendingNav]);

  const handleResumeFullscreen = useCallback(() => {
    const fsPromise = requestSurveyFullscreen();
    void fsPromise.then((res) => {
      if (res.mode === 'immersive') {
        onFullscreenModeChange?.('immersive');
        setFullscreenRetryError(null);
        return;
      }
      if (res.entered) {
        setIsNativeFsActive(true);
        setFullscreenRetryError(null);
      } else {
        setFullscreenRetryError(
          'Browser belum masuk ke mode layar penuh. Pastikan jendela browser aktif lalu klik tombol di bawah.'
        );
      }
    });
  }, [onFullscreenModeChange]);

  const handleStayInSurvey = useCallback(() => {
    if (leavingRef.current) return;
    setPendingNav(null);
    if (fullscreenMode === 'native' && !isDocumentFullscreen()) {
      const fsPromise = requestSurveyFullscreen();
      void fsPromise.then((res) => {
        if (res.mode === 'immersive') {
          onFullscreenModeChange?.('immersive');
        } else if (res.entered) {
          setIsNativeFsActive(true);
          setFullscreenRetryError(null);
        }
      });
    }
  }, [fullscreenMode, onFullscreenModeChange]);

  const handleConfirmLeave = useCallback(async () => {
    if (leavingRef.current || draftState?.isSubmitting || !pendingNav) {
      return;
    }
    const nav = pendingNav;
    leavingRef.current = true;
    suppressPopstateUntilRef.current = Date.now() + 700;
    setLeaving(true);
    setPendingNav(null);

    try {
      if (typeof document !== 'undefined') {
        delete document.documentElement.dataset.surveySessionActive;
      }
      await exitSurveyFullscreen();

      if (nav.kind === 'href') {
        router.push(nav.href);
      } else if (nav.kind === 'back') {
        if (typeof window !== 'undefined' && window.history.length > 2) {
          window.history.go(-2);
        } else {
          await onExitSession();
        }
      } else if (nav.kind === 'exit') {
        await onExitSession();
      } else if (nav.kind === 'custom') {
        await nav.run();
      }
    } finally {
      leavingRef.current = false;
      setLeaving(false);
    }
  }, [draftState?.isSubmitting, onExitSession, pendingNav, router]);

  const safeCompleted =
    totalRequiredItems > 0
      ? Math.min(completedCount, totalRequiredItems)
      : completedCount;
  const remainingParts = Math.max(0, totalRequiredItems - safeCompleted);
  const progressPct =
    totalRequiredItems > 0
      ? Math.min(100, Math.round((safeCompleted / totalRequiredItems) * 100))
      : 0;
  const totalDraftAnswers = draftState?.totalDraftAnswers ?? 0;
  const draftModules = draftState?.draftModules ?? [];
  const isSubmittingAnswer = Boolean(draftState?.isSubmitting);

  return (
    <div
      className="fixed inset-0 z-[45] flex flex-col bg-slate-50 overflow-hidden"
      data-survey-fullscreen-mode={fullscreenMode}
    >
      {/* Top Bar Sesi Layar Penuh */}
      <header className="relative shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur-xs px-3 sm:px-6 py-2.5 shadow-xs">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
            <span
              title={
                fullscreenMode === 'native'
                  ? 'Mode Layar Penuh Aktif'
                  : 'Mode Fokus Layar Penuh Aktif'
              }
              aria-label={
                fullscreenMode === 'native'
                  ? 'Mode Layar Penuh Aktif'
                  : 'Mode Fokus Layar Penuh Aktif'
              }
              className="inline-flex h-8 w-8 sm:h-auto sm:w-auto shrink-0 items-center justify-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 sm:px-2.5 sm:py-1 text-[11px] font-bold text-emerald-800"
            >
              <Maximize2 className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">
                {fullscreenMode === 'native'
                  ? 'Mode Layar Penuh'
                  : 'Mode Fokus Layar Penuh'}
              </span>
            </span>

            <div className="min-w-0 flex-1">
              <p className="truncate text-xs sm:text-sm font-bold text-slate-900">
                {periodTitle}
              </p>
              <p className="truncate text-[11px] text-slate-500">
                {respondentLabel} •{' '}
                <span className="font-semibold text-emerald-700 tabular-nums">
                  {safeCompleted}/{totalRequiredItems} Bagian
                </span>
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {extraHeaderAction && (
              <button
                type="button"
                disabled={
                  extraHeaderAction.disabled ||
                  extraHeaderAction.busy ||
                  isSubmittingAnswer ||
                  leaving
                }
                onClick={() =>
                  setPendingNav({
                    kind: 'custom',
                    title:
                      extraHeaderAction.confirmTitle ||
                      'Ganti Anak & Keluar dari Sesi Survei?',
                    confirmLabel:
                      extraHeaderAction.confirmButtonLabel || 'Ya, Lanjutkan',
                    run: extraHeaderAction.onConfirm,
                  })
                }
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-emerald-800 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                {extraHeaderAction.busy && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                )}
                {extraHeaderAction.shortLabel ? (
                  <>
                    <span className="sm:hidden">
                      {extraHeaderAction.shortLabel}
                    </span>
                    <span className="hidden sm:inline">
                      {extraHeaderAction.label}
                    </span>
                  </>
                ) : (
                  <span>{extraHeaderAction.label}</span>
                )}
              </button>
            )}
            <button
              type="button"
              disabled={isSubmittingAnswer || leaving}
              onClick={() => setPendingNav({ kind: 'exit' })}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-2.5 sm:px-3.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">{exitButtonLabel}</span>
              <span className="sm:hidden">Keluar</span>
            </button>
          </div>
        </div>

        {/* Garis Progres Tipis di Bawah Header */}
        <div className="absolute bottom-0 inset-x-0 h-0.5 bg-slate-100">
          <div
            className="h-full bg-emerald-500 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </header>

      {/* Area Formulir Survei yang Dapat Di-scroll */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-4 sm:px-6 sm:py-6">
        <div className="mx-auto w-full max-w-5xl min-w-0 pb-6">{children}</div>
      </div>

      {/* Overlay Wajib Kembali ke Fullscreen jika User Keluar Fullscreen Tengah Jalan */}
      {effectiveFullscreenLost && !pendingNav && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="survey-fullscreen-required-title"
          className="fixed inset-0 z-[60] bg-slate-900/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={fsModalRef}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 mt-auto sm:my-auto"
          >
            <div className="sm:hidden mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-slate-200 shrink-0" />

            <div className="flex items-start gap-3 border-b border-slate-200 px-5 py-4 shrink-0">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-700">
                <Maximize2 className="h-5 w-5" />
              </span>
              <div className="space-y-1 min-w-0">
                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-900">
                  Mode Layar Penuh Wajib Aktif
                </span>
                <h2
                  id="survey-fullscreen-required-title"
                  className="text-base font-bold text-slate-900 leading-snug"
                >
                  Aktifkan Kembali Fullscreen untuk Melanjutkan
                </h2>
              </div>
            </div>

            <div className="overflow-y-auto px-5 py-4 space-y-3 text-xs sm:text-sm text-slate-600 flex-1 min-h-0 leading-relaxed">
              <p>
                Pengisian survei evaluasi mewajibkan mode layar penuh (
                <strong>fullscreen</strong>) agar Anda tetap fokus dan
                terhindar dari perpindahan halaman yang tidak disengaja.
              </p>

              <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/75 p-3 text-xs text-emerald-900 flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <span>
                  Jawaban yang sudah Anda pilih di layar tetap tersimpan aman
                  dan tidak hilang.
                </span>
              </div>

              {fullscreenRetryError && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
                >
                  {fullscreenRetryError}
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 border-t border-slate-200 bg-slate-50/80 px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] shrink-0">
              <button
                type="button"
                disabled={isSubmittingAnswer}
                onClick={() => setPendingNav({ kind: 'exit' })}
                className="min-h-[44px] sm:min-h-[42px] w-full sm:w-auto rounded-xl border border-slate-300 bg-white hover:bg-slate-100 px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                Keluar dari Survei
              </button>
              <button
                type="button"
                onClick={handleResumeFullscreen}
                className="inline-flex min-h-[44px] sm:min-h-[42px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2 text-xs font-bold text-white shadow-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <Maximize2 className="h-4 w-4 shrink-0" />
                <span>Kembali ke Mode Fullscreen</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Pindah Halaman / Keluar dari Survei */}
      {pendingNav && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="survey-leave-confirm-title"
          onMouseDown={(e) => {
            leaveBackdropDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (
              e.target === e.currentTarget &&
              leaveBackdropDownRef.current &&
              !leavingRef.current
            ) {
              handleStayInSurvey();
            }
            leaveBackdropDownRef.current = false;
          }}
          className="fixed inset-0 z-[70] bg-slate-900/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={leaveModalRef}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 mt-auto sm:my-auto"
          >
            <div className="sm:hidden mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-slate-200 shrink-0" />

            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-700">
                  <AlertTriangle className="h-5 w-5" />
                </span>
                <div className="space-y-1 min-w-0">
                  <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
                    Konfirmasi Pindah Halaman
                  </span>
                  <h2
                    id="survey-leave-confirm-title"
                    className="text-base font-bold text-slate-900 break-words leading-snug"
                  >
                    {pendingNav.kind === 'custom'
                      ? pendingNav.title
                      : 'Tinggalkan Halaman Survei?'}
                  </h2>
                </div>
              </div>
              <button
                type="button"
                disabled={leaving}
                onClick={handleStayInSurvey}
                aria-label="Tutup konfirmasi keluar survei"
                className="p-2 min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] inline-flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto px-5 py-4 space-y-3 text-xs sm:text-sm text-slate-600 flex-1 min-h-0 leading-relaxed">
              {/* Info Status Progres Tersimpan Permanen */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-800">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span className="truncate">Progres Tersimpan</span>
                  </span>
                  <span className="shrink-0 text-emerald-700 tabular-nums">
                    {safeCompleted}/{totalRequiredItems} Bagian ({progressPct}%)
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <p className="text-xs text-slate-600">
                  {safeCompleted > 0
                    ? `${safeCompleted} bagian yang sudah Anda kirim telah tersimpan permanen secara anonim dan tidak perlu diisi ulang saat kembali.`
                    : `Belum ada bagian survei yang dikirim ke server. Masih terdapat ${remainingParts} bagian yang perlu diselesaikan.`}
                </p>
              </div>

              {/* Info Draf Belum Dikirim vs Tidak Ada Draf */}
              {totalDraftAnswers > 0 ? (
                <div
                  role="alert"
                  className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 space-y-2 text-xs text-rose-900"
                >
                  <div className="flex items-start gap-2 font-bold">
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <span>
                      Ada {totalDraftAnswers} jawaban draf yang belum dikirim dan
                      akan hilang jika keluar sekarang:
                    </span>
                  </div>
                  <ul className="max-h-36 overflow-y-auto pr-1 list-disc pl-5 space-y-0.5 text-rose-800">
                    {draftModules.map((mod) => (
                      <li key={mod.taskKey} className="break-words">
                        <strong>{mod.title}</strong> ({mod.answeredCount}/
                        {mod.totalCount} butir terjawab)
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-rose-800">
                    Sebaiknya klik{' '}
                    <strong>&ldquo;Simpan &amp; Kirim Bagian Ini&rdquo;</strong>{' '}
                    terlebih dahulu agar jawaban tersimpan secara anonim.
                  </p>
                </div>
              ) : (
                <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
                  Belum ada jawaban draf yang tertunda di bagian aktif, namun
                  masih terdapat <strong>{remainingParts} bagian survei</strong>{' '}
                  yang belum berstatus Tuntas.
                </div>
              )}

              {isSubmittingAnswer && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
                  Pengiriman jawaban sedang berlangsung. Tunggu sebentar hingga
                  selesai sebelum berpindah halaman.
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 border-t border-slate-200 bg-slate-50/80 px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] shrink-0">
              <button
                type="button"
                disabled={leaving || isSubmittingAnswer}
                onClick={() => void handleConfirmLeave()}
                className="inline-flex min-h-[44px] sm:min-h-[42px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 px-4 py-2 text-xs font-semibold text-rose-700 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
              >
                {leaving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <LogOut className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  {leaving
                    ? 'Keluar...'
                    : pendingNav.kind === 'custom'
                      ? pendingNav.confirmLabel
                      : 'Ya, Keluar dari Survei'}
                </span>
              </button>
              <button
                type="button"
                disabled={leaving}
                onClick={handleStayInSurvey}
                className="inline-flex min-h-[44px] sm:min-h-[42px] w-full sm:w-auto items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <span>Tetap di Survei</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
