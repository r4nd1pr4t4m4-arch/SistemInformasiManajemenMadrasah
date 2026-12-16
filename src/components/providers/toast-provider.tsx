'use client';

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname } from 'next/navigation';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

/**
 * Standar Floating Toast Notifikasi Global (SIMMS).
 * Lihat dokumentasi lengkap di `docs/FLOATING_TOAST_STANDARD.md`.
 *
 * Aturan utama:
 * - Posisi: `fixed top-20 left-4 right-4 sm:left-auto sm:right-6 z-[85] print:hidden`
 *   (di bawah navbar, di atas modal/lightbox, bebas overflow horizontal & vertikal di mobile).
 * - Durasi default: 5000ms (success/info), 6500ms (warning/error).
 * - Pause-on-hover & pause-on-focus per kartu.
 * - Deduplikasi sinkron pesan `(type, text)` identik & tumpukan maksimal 4 kartu.
 * - Auto-clear saat `pathname` berubah (di dalam `<Suspense>`), kecuali `{ persistOnNavigate: true }`.
 * - Dukungan tema `light` (default) & `dark` (disinkronkan oleh KoperasiDashboardShell).
 */

export type ToastType = 'success' | 'warning' | 'error' | 'info';
export type ToastTheme = 'light' | 'dark';

export interface ToastOptions {
  durationMs?: number;
  persistOnNavigate?: boolean;
}

export type ToastOptionArg = number | ToastOptions;

export interface ToastItem {
  id: string;
  type: ToastType;
  text: string;
  persistOnNavigate: boolean;
}

export interface ToastContextValue {
  showToast: (type: ToastType, text: string, options?: ToastOptionArg) => void;
  success: (text: string, options?: ToastOptionArg) => void;
  warning: (text: string, options?: ToastOptionArg) => void;
  error: (text: string, options?: ToastOptionArg) => void;
  info: (text: string, options?: ToastOptionArg) => void;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
  setTheme: (theme: ToastTheme) => void;
}

interface TimerMeta {
  timeoutId: ReturnType<typeof setTimeout> | null;
  startedAt: number;
  remainingMs: number;
  paused: boolean;
}

const MAX_TOASTS = 4;

const DEFAULT_DURATION_MS: Record<ToastType, number> = {
  success: 5000,
  info: 5000,
  warning: 6500,
  error: 6500,
};

function resolveOptions(type: ToastType, options?: ToastOptionArg): {
  durationMs: number;
  persistOnNavigate: boolean;
} {
  if (typeof options === 'number') {
    return {
      durationMs: options > 0 ? options : DEFAULT_DURATION_MS[type],
      persistOnNavigate: false,
    };
  }
  return {
    durationMs:
      options?.durationMs && options.durationMs > 0
        ? options.durationMs
        : DEFAULT_DURATION_MS[type],
    persistOnNavigate: Boolean(options?.persistOnNavigate),
  };
}

const ToastContext = createContext<ToastContextValue | null>(null);

function ToastRouteChangeWatcher({ onRouteChange }: { onRouteChange: () => void }) {
  const pathname = usePathname();
  const lastPathnameRef = useRef<string | null>(pathname);

  useEffect(() => {
    if (lastPathnameRef.current === pathname) return;
    lastPathnameRef.current = pathname;
    onRouteChange();
  }, [pathname, onRouteChange]);

  return null;
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [theme, setThemeState] = useState<ToastTheme>('light');
  const timersRef = useRef<Map<string, TimerMeta>>(new Map());
  const toastsRef = useRef<ToastItem[]>([]);

  const clearTimer = useCallback((id: string) => {
    const meta = timersRef.current.get(id);
    if (meta?.timeoutId) {
      clearTimeout(meta.timeoutId);
    }
    timersRef.current.delete(id);
  }, []);

  const dismissToast = useCallback(
    (id: string) => {
      clearTimer(id);
      const next = toastsRef.current.filter((t) => t.id !== id);
      toastsRef.current = next;
      setToasts(next);
    },
    [clearTimer]
  );

  const startTimer = useCallback(
    (id: string, durationMs: number, preservePaused = false) => {
      const existingMeta = timersRef.current.get(id);
      if (preservePaused && existingMeta?.paused) {
        existingMeta.remainingMs = durationMs;
        return;
      }
      clearTimer(id);
      const timeoutId = setTimeout(() => {
        timersRef.current.delete(id);
        const next = toastsRef.current.filter((t) => t.id !== id);
        toastsRef.current = next;
        setToasts(next);
      }, durationMs);
      timersRef.current.set(id, {
        timeoutId,
        startedAt: Date.now(),
        remainingMs: durationMs,
        paused: false,
      });
    },
    [clearTimer]
  );

  const pauseToast = useCallback((id: string) => {
    const meta = timersRef.current.get(id);
    if (!meta || meta.paused) return;
    if (meta.timeoutId) {
      clearTimeout(meta.timeoutId);
      meta.timeoutId = null;
    }
    const elapsed = Date.now() - meta.startedAt;
    meta.remainingMs = Math.max(400, meta.remainingMs - elapsed);
    meta.paused = true;
  }, []);

  const resumeToast = useCallback((id: string) => {
    const meta = timersRef.current.get(id);
    if (!meta || !meta.paused) return;
    meta.paused = false;
    meta.startedAt = Date.now();
    meta.timeoutId = setTimeout(() => {
      timersRef.current.delete(id);
      const next = toastsRef.current.filter((t) => t.id !== id);
      toastsRef.current = next;
      setToasts(next);
    }, meta.remainingMs);
  }, []);

  const clearToasts = useCallback(() => {
    timersRef.current.forEach((meta) => {
      if (meta.timeoutId) clearTimeout(meta.timeoutId);
    });
    timersRef.current.clear();
    toastsRef.current = [];
    setToasts([]);
  }, []);

  const showToast = useCallback(
    (type: ToastType, rawText: string, options?: ToastOptionArg) => {
      const text = rawText.trim();
      if (!text) return;

      const { durationMs, persistOnNavigate } = resolveOptions(type, options);

      // Deduplikasi sinkron pesan (type, text) yang identik:
      // reset timer (tetap menghormati state paused) tanpa membuat kartu kembar.
      const existing = toastsRef.current.find(
        (item) => item.type === type && item.text === text
      );
      if (existing) {
        startTimer(existing.id, durationMs, true);
        if (persistOnNavigate && !existing.persistOnNavigate) {
          const updated = toastsRef.current.map((item) =>
            item.id === existing.id
              ? { ...item, persistOnNavigate: true }
              : item
          );
          toastsRef.current = updated;
          setToasts(updated);
        }
        return;
      }

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const nextItem: ToastItem = { id, type, text, persistOnNavigate };

      const combined = [...toastsRef.current, nextItem];
      let nextList = combined;
      if (combined.length > MAX_TOASTS) {
        const evicted = combined.slice(0, combined.length - MAX_TOASTS);
        evicted.forEach((item) => clearTimer(item.id));
        nextList = combined.slice(-MAX_TOASTS);
      }
      toastsRef.current = nextList;
      setToasts(nextList);

      startTimer(id, durationMs);
    },
    [clearTimer, startTimer]
  );

  // Auto-clear saat pathname berubah, kecuali toast yang diberi persistOnNavigate: true.
  const handleRouteChange = useCallback(() => {
    const prev = toastsRef.current;
    if (prev.length === 0) return;
    const kept: ToastItem[] = [];
    for (const item of prev) {
      if (item.persistOnNavigate) {
        // Pertahankan sekali lintas navigasi, lalu bersihkan pada navigasi berikutnya.
        kept.push({ ...item, persistOnNavigate: false });
      } else {
        clearTimer(item.id);
      }
    }
    toastsRef.current = kept;
    setToasts(kept);
  }, [clearTimer]);

  // Bersihkan seluruh timer saat unmount.
  useEffect(() => {
    const timersMap = timersRef.current;
    return () => {
      timersMap.forEach((meta) => {
        if (meta.timeoutId) clearTimeout(meta.timeoutId);
      });
      timersMap.clear();
    };
  }, []);

  const setTheme = useCallback((nextTheme: ToastTheme) => {
    setThemeState((prev) => (prev === nextTheme ? prev : nextTheme));
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      showToast,
      success: (text, opts) => showToast('success', text, opts),
      warning: (text, opts) => showToast('warning', text, opts),
      error: (text, opts) => showToast('error', text, opts),
      info: (text, opts) => showToast('info', text, opts),
      dismissToast,
      clearToasts,
      setTheme,
    }),
    [showToast, dismissToast, clearToasts, setTheme]
  );

  const isDark = theme === 'dark';

  const getCardStyle = (type: ToastType) => {
    if (isDark) {
      switch (type) {
        case 'success':
          return 'bg-emerald-950/95 border-emerald-800 text-emerald-100';
        case 'warning':
          return 'bg-amber-950/95 border-amber-800 text-amber-100';
        case 'error':
          return 'bg-rose-950/95 border-rose-800 text-rose-100';
        case 'info':
          return 'bg-sky-950/95 border-sky-800 text-sky-100';
      }
    }
    switch (type) {
      case 'success':
        return 'bg-emerald-50/95 border-emerald-200 text-emerald-950';
      case 'warning':
        return 'bg-amber-50/95 border-amber-200 text-amber-950';
      case 'error':
        return 'bg-rose-50/95 border-rose-200 text-rose-950';
      case 'info':
        return 'bg-sky-50/95 border-sky-200 text-sky-950';
    }
  };

  const renderIcon = (type: ToastType) => {
    switch (type) {
      case 'success':
        return (
          <CheckCircle2
            className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}
            aria-hidden="true"
          />
        );
      case 'warning':
        return (
          <AlertTriangle
            className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-amber-400' : 'text-amber-600'}`}
            aria-hidden="true"
          />
        );
      case 'error':
        return (
          <AlertCircle
            className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-rose-400' : 'text-rose-600'}`}
            aria-hidden="true"
          />
        );
      case 'info':
        return (
          <Info
            className={`w-4 h-4 shrink-0 mt-0.5 ${isDark ? 'text-sky-400' : 'text-sky-600'}`}
            aria-hidden="true"
          />
        );
    }
  };

  return (
    <ToastContext.Provider value={value}>
      <Suspense fallback={null}>
        <ToastRouteChangeWatcher onRouteChange={handleRouteChange} />
      </Suspense>
      {children}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-20 left-4 right-4 sm:left-auto sm:right-6 z-[85] print:hidden flex flex-col items-end gap-2.5 sm:w-[min(28rem,calc(100vw-3rem))] max-h-[calc(100dvh-6rem)] overflow-y-auto overscroll-contain no-scrollbar pointer-events-none"
        >
          {toasts.map((item) => (
            <div
              key={item.id}
              role={item.type === 'error' ? 'alert' : 'status'}
              onMouseEnter={() => pauseToast(item.id)}
              onMouseLeave={() => resumeToast(item.id)}
              onFocus={() => pauseToast(item.id)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  resumeToast(item.id);
                }
              }}
              className={`pointer-events-auto animate-toast-in motion-reduce:animate-none w-full min-w-0 rounded-2xl p-3.5 sm:p-4 border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${getCardStyle(
                item.type
              )}`}
            >
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {renderIcon(item.type)}
                <span className="min-w-0 flex-1 leading-relaxed [overflow-wrap:anywhere]">
                  {item.text}
                </span>
              </div>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                aria-label="Tutup notifikasi"
                className={`min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg shrink-0 -mr-1.5 -mt-1 transition ${
                  isDark
                    ? 'text-slate-300 hover:text-white hover:bg-white/10'
                    : 'text-slate-400 hover:text-slate-700 hover:bg-black/5'
                }`}
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast harus digunakan di dalam <ToastProvider>');
  }
  return ctx;
}
