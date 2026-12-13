'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import type {
  CaptchaAction,
  CaptchaPayload,
  CaptchaUiStatus,
  LocalCaptchaChallenge,
  LocalCaptchaInteraction,
} from '@/lib/security/captcha-types';
import { solveLocalPowInWorker } from '@/lib/security/pow-worker';
import { LocalCaptchaModal } from '@/components/security/local-captcha-modal';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          size?: 'normal' | 'compact' | 'invisible';
          execution?: 'render' | 'execute';
          appearance?: 'always' | 'execute' | 'interaction-only';
          'refresh-expired'?: 'auto' | 'manual' | 'never';
          callback?: (token: string) => void;
          'before-interactive-callback'?: () => void;
          'after-interactive-callback'?: () => void;
          'error-callback'?: (errorCode?: string) => void;
          'expired-callback'?: () => void;
          'timeout-callback'?: () => void;
        }
      ) => string;
      execute: (widgetId: string) => void;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const TURNSTILE_TOKEN_MAX_AGE_MS = 240_000; // 4 menit (Turnstile TTL 5 menit)

let turnstileLoadPromise: Promise<boolean> | null = null;

function loadTurnstileScript(timeoutMs = 5000): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.turnstile) return Promise.resolve(true);
  if (turnstileLoadPromise) return turnstileLoadPromise;

  turnstileLoadPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src^="https://challenges.cloudflare.com/turnstile/v0/api.js"]`
    );

    const timer = window.setTimeout(() => {
      resolve(Boolean(window.turnstile));
    }, timeoutMs);

    const finish = (ok: boolean) => {
      window.clearTimeout(timer);
      if (!ok) {
        // Izinkan percobaan ulang jika sebelumnya gagal jaringan
        turnstileLoadPromise = null;
      }
      resolve(ok);
    };

    if (existing) {
      if (window.turnstile) {
        finish(true);
        return;
      }
      existing.addEventListener('load', () => finish(Boolean(window.turnstile)), { once: true });
      existing.addEventListener('error', () => finish(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => finish(Boolean(window.turnstile));
    script.onerror = () => finish(false);
    document.head.appendChild(script);
  });

  return turnstileLoadPromise;
}

function isClientBypassed(): boolean {
  if (process.env.NEXT_PUBLIC_FORCE_CAPTCHA === 'true') {
    return false;
  }
  if (process.env.NODE_ENV === 'development') {
    return true;
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return true;
    }
  }
  return false;
}

export function encodeCaptchaHeader(payload: CaptchaPayload): string {
  const json = JSON.stringify(payload);
  if (typeof window !== 'undefined' && typeof window.btoa === 'function') {
    return window.btoa(unescape(encodeURIComponent(json)));
  }
  return json;
}

export interface UseSmartCaptchaOptions {
  action?: CaptchaAction;
}

export function useSmartCaptcha(enabled = true, options?: UseSmartCaptchaOptions) {
  const action: CaptchaAction = options?.action || 'general';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const honeypotRef = useRef<HTMLInputElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const mountedAtRef = useRef<number>(Date.now());

  // Token Turnstile yang sudah selesai di latar belakang (mode execution: 'render')
  const cachedTokenRef = useRef<string | null>(null);
  const cachedTokenAtRef = useRef<number>(0);
  const turnstileErroredRef = useRef<boolean>(false);
  const lastTurnstileErrorCodeRef = useRef<string | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  const pendingResolveRef = useRef<((token: string) => void) | null>(null);
  const pendingRejectRef = useRef<((err: Error) => void) | null>(null);
  const turnstileTimerRef = useRef<number | null>(null);

  const localInteractionResolveRef = useRef<((interaction: LocalCaptchaInteraction) => void) | null>(null);
  const localInteractionRejectRef = useRef<((err: Error) => void) | null>(null);
  const localAbortRef = useRef<AbortController | null>(null);

  const [fallbackActive, setFallbackActive] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [turnstileInteractive, setTurnstileInteractive] = useState(false);
  const [localChallenge, setLocalChallenge] = useState<LocalCaptchaChallenge | null>(null);
  const [localPowReady, setLocalPowReady] = useState(false);
  const [status, setStatus] = useState<CaptchaUiStatus>('idle');

  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || '';
  const bypassed = isClientBypassed();

  const clearTurnstileTimer = useCallback(() => {
    if (turnstileTimerRef.current !== null) {
      window.clearTimeout(turnstileTimerRef.current);
      turnstileTimerRef.current = null;
    }
  }, []);

  const scheduleTurnstileReset = useCallback(() => {
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      if (widgetIdRef.current && window.turnstile) {
        try {
          cachedTokenRef.current = null;
          cachedTokenAtRef.current = 0;
          turnstileErroredRef.current = false;
          // Dengan execution: 'render', reset() otomatis memuat ulang iframe & menyiapkan token baru
          // tanpa pernah memanggil execute() saat iframe masih about:blank (mencegah error postMessage origin).
          window.turnstile.reset(widgetIdRef.current);
        } catch {
          // Abaikan jika widget sudah di-unmount
        }
      }
    }, 150);
  }, []);

  useEffect(() => {
    if (!enabled || bypassed || !siteKey || fallbackActive) return;

    let cancelled = false;
    cachedTokenRef.current = null;
    cachedTokenAtRef.current = 0;
    turnstileErroredRef.current = false;
    lastTurnstileErrorCodeRef.current = null;

    loadTurnstileScript(5000).then((loaded) => {
      if (cancelled) return;
      if (!loaded || !window.turnstile || !containerRef.current) {
        turnstileErroredRef.current = true;
        return;
      }

      try {
        if (widgetIdRef.current) {
          window.turnstile.remove(widgetIdRef.current);
          widgetIdRef.current = null;
        }

        const widgetId = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action,
          // Mode 'render' + 'interaction-only' adalah pola resmi Cloudflare untuk verifikasi senyap:
          // iframe menyelesaikan tantangan otomatis tanpa race condition postMessage dari reset()+execute().
          execution: 'render',
          appearance: 'interaction-only',
          'refresh-expired': 'auto',
          'before-interactive-callback': () => {
            setTurnstileInteractive(true);
            setStatus('interactive');
            // Perpanjang timeout hingga 45 detik agar manusia sempat mencentang tantangan
            if (pendingRejectRef.current) {
              clearTurnstileTimer();
              turnstileTimerRef.current = window.setTimeout(() => {
                setTurnstileInteractive(false);
                const reject = pendingRejectRef.current;
                pendingResolveRef.current = null;
                pendingRejectRef.current = null;
                reject?.(new Error('Waktu verifikasi interaktif habis. Silakan coba lagi.'));
              }, 45_000);
            }
          },
          'after-interactive-callback': () => {
            setTurnstileInteractive(false);
          },
          callback: (token: string) => {
            clearTurnstileTimer();
            setTurnstileInteractive(false);
            turnstileErroredRef.current = false;
            lastTurnstileErrorCodeRef.current = null;

            const resolve = pendingResolveRef.current;
            if (resolve) {
              pendingResolveRef.current = null;
              pendingRejectRef.current = null;
              setStatus('verified');
              resolve(token);
              scheduleTurnstileReset();
            } else {
              // Simpan token segar agar saat pengguna klik submit langsung siap (0ms)
              cachedTokenRef.current = token;
              cachedTokenAtRef.current = Date.now();
            }
          },
          'expired-callback': () => {
            cachedTokenRef.current = null;
            cachedTokenAtRef.current = 0;
          },
          'error-callback': (errorCode?: string) => {
            clearTurnstileTimer();
            setTurnstileInteractive(false);
            cachedTokenRef.current = null;
            cachedTokenAtRef.current = 0;
            turnstileErroredRef.current = true;
            lastTurnstileErrorCodeRef.current = errorCode || null;
            if (errorCode) {
              console.warn('[SmartCaptcha] Turnstile error code:', errorCode);
            }
            const reject = pendingRejectRef.current;
            pendingResolveRef.current = null;
            pendingRejectRef.current = null;
            reject?.(new Error(`TURNSTILE_ERROR:${errorCode || 'unknown'}`));
          },
          'timeout-callback': () => {
            clearTurnstileTimer();
            setTurnstileInteractive(false);
            cachedTokenRef.current = null;
            cachedTokenAtRef.current = 0;
            turnstileErroredRef.current = true;
            const reject = pendingRejectRef.current;
            pendingResolveRef.current = null;
            pendingRejectRef.current = null;
            reject?.(new Error('TURNSTILE_TIMEOUT'));
          },
        });
        widgetIdRef.current = widgetId;
      } catch {
        turnstileErroredRef.current = true;
      }
    });

    return () => {
      cancelled = true;
      clearTurnstileTimer();
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Abaikan error cleanup widget
        }
        widgetIdRef.current = null;
      }
    };
  }, [enabled, bypassed, siteKey, fallbackActive, action, retryTick, clearTurnstileTimer, scheduleTurnstileReset]);

  const completeLocalChallenge = useCallback((interaction: LocalCaptchaInteraction) => {
    const resolve = localInteractionResolveRef.current;
    localInteractionResolveRef.current = null;
    localInteractionRejectRef.current = null;
    resolve?.(interaction);
  }, []);

  const cancelLocalChallenge = useCallback(() => {
    localAbortRef.current?.abort();
    localAbortRef.current = null;
    setLocalChallenge(null);
    setLocalPowReady(false);
    setStatus('idle');
    const reject = localInteractionRejectRef.current;
    localInteractionResolveRef.current = null;
    localInteractionRejectRef.current = null;
    reject?.(new Error('Verifikasi keamanan dibatalkan.'));
  }, []);

  const executeLocalFallback = useCallback(async (): Promise<CaptchaPayload> => {
    setStatus('verifying');
    const res = await fetch(
      `/api/auth/captcha/challenge?action=${encodeURIComponent(action)}`,
      {
        method: 'GET',
        cache: 'no-store',
      }
    );

    const data = (await res.json().catch(() => ({}))) as Partial<LocalCaptchaChallenge> & {
      bypassed?: boolean;
      localFallbackAllowed?: boolean;
      reason?: string;
      error?: string;
    };

    if (data.bypassed) {
      setStatus('bypassed');
      return { provider: 'bypass', action };
    }

    if (data.localFallbackAllowed === false) {
      // Server menyatakan Turnstile sehat & aktif -> jangan kunci ke fallback lokal,
      // muat ulang widget Turnstile secara bersih untuk percobaan berikutnya.
      setFallbackActive(false);
      setRetryTick((t) => t + 1);
      setStatus('error');

      const code = lastTurnstileErrorCodeRef.current;
      if (code === '110200') {
        throw new Error(
          'Domain aplikasi belum terdaftar di Cloudflare Turnstile (kode 110200). Hubungi administrator.'
        );
      }
      throw new Error(
        'Verifikasi keamanan belum siap. Pastikan koneksi stabil atau nonaktifkan pemblokir skrip, lalu coba lagi.'
      );
    }

    if (!res.ok || !data.challengeToken || !data.nonce) {
      setStatus('error');
      throw new Error(data.error || 'Gagal memuat verifikasi keamanan lokal.');
    }

    // Server mengizinkan fallback lokal (Circuit Breaker terbuka / Turnstile belum dikonfigurasi)
    setFallbackActive(true);

    const challenge: LocalCaptchaChallenge = {
      challengeToken: data.challengeToken,
      nonce: data.nonce,
      difficulty: Number(data.difficulty) || 4,
      action,
      requiresInteractive: data.requiresInteractive ?? true,
      targetPct: Number(data.targetPct) || 72,
      tolerancePct: Number(data.tolerancePct) || 5,
      minDurationMs: Number(data.minDurationMs) || 350,
      expiresAt: Number(data.expiresAt) || Date.now() + 120_000,
    };

    const abortController = new AbortController();
    localAbortRef.current = abortController;
    setLocalPowReady(false);

    // Jalankan Adaptive PoW di Web Worker paralel dengan interaksi manusia
    const powPromise = solveLocalPowInWorker(
      challenge.nonce,
      challenge.difficulty,
      abortController.signal
    ).then((sol) => {
      setLocalPowReady(true);
      return sol;
    });

    let interaction: LocalCaptchaInteraction | undefined;

    try {
      if (challenge.requiresInteractive) {
        setStatus('interactive');
        setLocalChallenge(challenge);

        interaction = await new Promise<LocalCaptchaInteraction>((resolve, reject) => {
          localInteractionResolveRef.current = resolve;
          localInteractionRejectRef.current = reject;
        });
      }

      const solution = await powPromise;
      setLocalChallenge(null);
      setLocalPowReady(false);
      localAbortRef.current = null;
      setStatus('verified');

      return {
        provider: 'local',
        challengeToken: challenge.challengeToken,
        solution,
        action,
        honeypot: honeypotRef.current?.value || '',
        dwellMs: Math.max(0, Date.now() - mountedAtRef.current),
        interaction,
      };
    } catch (err) {
      abortController.abort();
      setLocalChallenge(null);
      setLocalPowReady(false);
      localAbortRef.current = null;
      setStatus('error');
      throw err;
    }
  }, [action]);

  const executeCaptcha = useCallback(async (): Promise<CaptchaPayload> => {
    if (!enabled || bypassed) {
      setStatus('bypassed');
      return { provider: 'bypass', action };
    }

    if (!siteKey || fallbackActive) {
      return executeLocalFallback();
    }

    // Fast path: gunakan token Turnstile yang sudah siap di latar belakang (0ms, tanpa postMessage race)
    const cachedToken = cachedTokenRef.current;
    if (cachedToken && Date.now() - cachedTokenAtRef.current < TURNSTILE_TOKEN_MAX_AGE_MS) {
      cachedTokenRef.current = null;
      cachedTokenAtRef.current = 0;
      setStatus('verified');
      scheduleTurnstileReset();
      return { provider: 'turnstile', token: cachedToken, action };
    }

    // Jika script/widget belum termuat, coba fallback lokal (server tetap menegakkan kebijakan)
    if (!window.turnstile || !widgetIdRef.current) {
      return executeLocalFallback();
    }

    setStatus('verifying');
    try {
      const token = await new Promise<string>((resolve, reject) => {
        clearTurnstileTimer();
        turnstileTimerRef.current = window.setTimeout(() => {
          pendingResolveRef.current = null;
          pendingRejectRef.current = null;
          setTurnstileInteractive(false);
          reject(new Error('TURNSTILE_WAIT_TIMEOUT'));
        }, 12_000);

        pendingResolveRef.current = (t: string) => {
          clearTurnstileTimer();
          resolve(t);
        };
        pendingRejectRef.current = (err: Error) => {
          clearTurnstileTimer();
          reject(err);
        };

        // Hanya reset jika percobaan sebelumnya sempat error (mode 'render' otomatis menyelesaikan setelah reset)
        if (turnstileErroredRef.current && widgetIdRef.current && window.turnstile) {
          try {
            turnstileErroredRef.current = false;
            window.turnstile.reset(widgetIdRef.current);
          } catch {
            clearTurnstileTimer();
            pendingResolveRef.current = null;
            pendingRejectRef.current = null;
            reject(new Error('TURNSTILE_RESET_ERROR'));
          }
        }
      });

      return { provider: 'turnstile', token, action };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Jika pengguna membiarkan tantangan interaktif habis waktu, jangan downgrade
      if (msg.includes('interaktif habis')) {
        setStatus('error');
        throw err;
      }
      // Cek ke server apakah Circuit Breaker terbuka (fallback lokal diizinkan) atau perlu retry Turnstile
      return executeLocalFallback();
    }
  }, [
    enabled,
    bypassed,
    siteKey,
    fallbackActive,
    action,
    clearTurnstileTimer,
    scheduleTurnstileReset,
    executeLocalFallback,
  ]);

  const forceLocalFallback = useCallback(() => {
    setFallbackActive(true);
    setStatus('fallback');
  }, []);

  return {
    containerRef,
    honeypotRef,
    executeCaptcha,
    forceLocalFallback,
    isBypassed: bypassed,
    isFallbackActive: fallbackActive || !siteKey,
    status,
    turnstileInteractive,
    localChallenge,
    localPowReady,
    completeLocalChallenge,
    cancelLocalChallenge,
    action,
  };
}

export type SmartCaptchaHandle = ReturnType<typeof useSmartCaptcha>;

export function SmartCaptchaMount({
  captcha,
  containerRef,
}: {
  captcha?: SmartCaptchaHandle;
  containerRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const effectiveContainerRef = captcha?.containerRef ?? containerRef;
  const isTurnstileInteractive = Boolean(captcha?.turnstileInteractive);

  return (
    <>
      {/* Real DOM Honeypot tersembunyi untuk menjebak bot auto-fill */}
      {captcha && (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            left: '-9999px',
            top: '-9999px',
            width: '1px',
            height: '1px',
            overflow: 'hidden',
            opacity: 0,
            pointerEvents: 'none',
          }}
        >
          <input
            ref={captcha.honeypotRef}
            type="text"
            name="simms_website_hp"
            tabIndex={-1}
            autoComplete="new-password"
            defaultValue=""
          />
        </div>
      )}

      {/* Turnstile Container: senyap saat idle, berubah menjadi kartu interaktif yang bisa diklik saat dibutuhkan */}
      {effectiveContainerRef && (
        <div
          className={
            isTurnstileInteractive
              ? 'fixed inset-0 z-[80] bg-slate-900/45 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pointer-events-auto overflow-y-auto'
              : 'pointer-events-none fixed bottom-2 right-2 z-50'
          }
          aria-hidden={!isTurnstileInteractive || undefined}
        >
          <div
            className={
              isTurnstileInteractive
                ? 'rounded-2xl bg-white border border-slate-200 shadow-2xl p-3 sm:p-5 space-y-3 max-w-[calc(100vw-1.5rem)] sm:max-w-sm w-full max-h-[90dvh] overflow-y-auto overflow-x-auto flex flex-col items-center text-center my-auto'
                : undefined
            }
          >
            {isTurnstileInteractive && (
              <div className="flex items-center gap-2 text-slate-900">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <p className="text-xs font-extrabold">Verifikasi Keamanan Diperlukan</p>
              </div>
            )}
            <div ref={effectiveContainerRef} className="max-w-full" />
          </div>
        </div>
      )}

      {/* Modal Slide-to-Verify Lokal (aktif otomatis saat Circuit Breaker terbuka / fallback lokal) */}
      {captcha?.localChallenge && (
        <LocalCaptchaModal
          challenge={captcha.localChallenge}
          powReady={captcha.localPowReady}
          onComplete={captcha.completeLocalChallenge}
          onCancel={captcha.cancelLocalChallenge}
        />
      )}
    </>
  );
}

export function SmartCaptchaBadge({
  captcha,
  className = '',
}: {
  captcha: SmartCaptchaHandle;
  className?: string;
}) {
  const { status, isFallbackActive } = captcha;

  let label = isFallbackActive
    ? 'Dilindungi Smart Security (Mode Lokal)'
    : 'Dilindungi Smart Security';
  let tone = 'text-slate-500';
  let icon = <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;

  if (status === 'verifying') {
    label = 'Memverifikasi keamanan...';
    tone = 'text-emerald-700';
    icon = <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin shrink-0" />;
  } else if (status === 'interactive') {
    label = 'Menunggu verifikasi manusia...';
    tone = 'text-amber-700';
    icon = <ShieldCheck className="w-3.5 h-3.5 text-amber-600 shrink-0" />;
  } else if (status === 'verified') {
    label = 'Terverifikasi Smart Security';
    tone = 'text-emerald-700';
    icon = <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />;
  } else if (status === 'error') {
    label = 'Verifikasi keamanan perlu diulang';
    tone = 'text-rose-600';
    icon = <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />;
  }

  return (
    <div
      className={`flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-medium text-center max-w-full select-none ${tone} ${className}`}
    >
      {icon}
      <span className="break-words">{label}</span>
    </div>
  );
}
