'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronRight, Keyboard, Loader2, ShieldCheck, X } from 'lucide-react';
import type {
  LocalCaptchaChallenge,
  LocalCaptchaInteraction,
} from '@/lib/security/captcha-types';

interface TrajectorySample {
  t: number;
  pct: number;
}

function computeTrajectoryMetrics(samples: TrajectorySample[]): {
  velocityVariance: number;
  monotonicRatio: number;
} {
  if (samples.length < 3) {
    return { velocityVariance: 0, monotonicRatio: 0 };
  }

  const velocities: number[] = [];
  let forwardSteps = 0;
  let totalSteps = 0;

  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].t - samples[i - 1].t;
    const dp = samples[i].pct - samples[i - 1].pct;
    if (Math.abs(dp) > 0.01) {
      totalSteps++;
      if (dp > 0) forwardSteps++;
    }
    if (dt > 0) {
      velocities.push(Math.abs(dp) / dt);
    }
  }

  if (velocities.length < 2) {
    return {
      velocityVariance: 0,
      monotonicRatio: totalSteps > 0 ? forwardSteps / totalSteps : 0,
    };
  }

  const mean = velocities.reduce((a, b) => a + b, 0) / velocities.length;
  const variance =
    velocities.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / velocities.length;

  return {
    velocityVariance: Number(variance.toFixed(6)),
    monotonicRatio: totalSteps > 0 ? Number((forwardSteps / totalSteps).toFixed(3)) : 0,
  };
}

export function LocalCaptchaModal({
  challenge,
  powReady,
  onComplete,
  onCancel,
}: {
  challenge: LocalCaptchaChallenge;
  powReady: boolean;
  onComplete: (interaction: LocalCaptchaInteraction) => void;
  onCancel: () => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const startTimeRef = useRef<number | null>(null);
  const samplesRef = useRef<TrajectorySample[]>([]);
  const draggingRef = useRef(false);
  const modeRef = useRef<'slider' | 'keyboard'>('slider');

  const [pct, setPct] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [verified, setVerified] = useState(false);
  const [hint, setHint] = useState<string | null>(null);

  const targetMin = Math.max(10, challenge.targetPct - challenge.tolerancePct);
  const targetMax = Math.min(96, challenge.targetPct + challenge.tolerancePct);
  const inTarget = pct >= targetMin && pct <= targetMax;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const resetSlider = useCallback((message: string) => {
    setHint(message);
    setPct(0);
    setDragging(false);
    draggingRef.current = false;
    startTimeRef.current = null;
    samplesRef.current = [];
  }, []);

  const finalizeAttempt = useCallback(
    (finalPct: number, mode: 'slider' | 'keyboard') => {
      const now = performance.now();
      const startedAt = startTimeRef.current ?? now;
      const durationMs = Math.round(now - startedAt);
      const samples = samplesRef.current;

      if (Math.abs(finalPct - challenge.targetPct) > challenge.tolerancePct) {
        resetSlider('Belum tepat di zona hijau. Geser perlahan hingga sejajar target.');
        return;
      }

      if (mode === 'slider') {
        if (durationMs < challenge.minDurationMs) {
          resetSlider('Terlalu cepat. Geser slider secara alami ke zona hijau.');
          return;
        }
        if (samples.length < 6) {
          resetSlider('Pola geser kurang lengkap. Tarik tombol geser secara bertahap.');
          return;
        }
      } else if (durationMs < 450 || samples.length < 5) {
        resetSlider('Gunakan tombol panah kanan bertahap hingga mencapai zona hijau.');
        return;
      }

      const { velocityVariance, monotonicRatio } = computeTrajectoryMetrics(samples);
      setVerified(true);
      setHint(null);

      onComplete({
        mode,
        finalPct: Number(finalPct.toFixed(2)),
        durationMs,
        sampleCount: samples.length,
        velocityVariance: mode === 'keyboard' ? Math.max(velocityVariance, 0.001) : velocityVariance,
        monotonicRatio: mode === 'keyboard' ? Math.max(monotonicRatio, 0.8) : monotonicRatio,
      });
    },
    [challenge.minDurationMs, challenge.targetPct, challenge.tolerancePct, onComplete, resetSlider]
  );

  const clientXToPct = useCallback((clientX: number): number => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    const usableWidth = Math.max(1, rect.width - 44);
    const raw = ((clientX - rect.left - 22) / usableWidth) * 100;
    return Math.max(0, Math.min(100, raw));
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (verified) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    modeRef.current = 'slider';
    draggingRef.current = true;
    setDragging(true);
    setHint(null);
    const now = performance.now();
    startTimeRef.current = now;
    const nextPct = clientXToPct(e.clientX);
    samplesRef.current = [{ t: now, pct: nextPct }];
    setPct(nextPct);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || verified) return;
    const now = performance.now();
    const nextPct = clientXToPct(e.clientX);
    samplesRef.current.push({ t: now, pct: nextPct });
    setPct(nextPct);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || verified) return;
    draggingRef.current = false;
    setDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Abaikan
    }
    const finalPct = clientXToPct(e.clientX);
    samplesRef.current.push({ t: performance.now(), pct: finalPct });
    setPct(finalPct);
    finalizeAttempt(finalPct, 'slider');
  };

  const handleThumbKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (verified) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      modeRef.current = 'keyboard';
      const now = performance.now();
      if (startTimeRef.current === null) {
        startTimeRef.current = now;
        samplesRef.current = [{ t: now, pct }];
      }
      const step = e.key === 'ArrowRight' ? 5 : -5;
      const nextPct = Math.max(0, Math.min(100, pct + step));
      samplesRef.current.push({ t: now, pct: nextPct });
      setPct(nextPct);
      setHint(null);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      finalizeAttempt(pct, 'keyboard');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="smart-captcha-modal-title"
    >
      <div className="w-full max-w-[calc(100vw-1.5rem)] sm:max-w-sm max-h-[90dvh] overflow-y-auto rounded-2xl bg-white border border-slate-200/90 shadow-2xl my-auto">
        <div className="h-1.5 w-full bg-gradient-to-r from-emerald-500 via-teal-500 to-sky-500" />
        <div className="p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-50 ring-4 ring-emerald-50/70 text-emerald-700 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h3
                  id="smart-captcha-modal-title"
                  className="text-sm font-extrabold text-slate-900"
                >
                  Verifikasi Keamanan Manusia
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed mt-0.5">
                  Geser tombol ke dalam <span className="font-semibold text-emerald-700">zona target hijau</span> untuk melanjutkan.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancel}
              aria-label="Tutup verifikasi keamanan"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Slider Track */}
          <div className="space-y-2.5">
            <div
              ref={trackRef}
              className="relative h-12 rounded-xl bg-slate-100 border border-slate-200/90 select-none touch-none overflow-hidden"
            >
              {/* Target Zone */}
              <div
                aria-hidden="true"
                style={{
                  left: `calc(${targetMin}% * (100% - 44px) / 100% + 2px)`,
                  width: `calc(${targetMax - targetMin}% * (100% - 44px) / 100% + 40px)`,
                }}
                className={`absolute top-1 bottom-1 rounded-lg border-2 border-dashed transition-colors ${
                  inTarget
                    ? 'bg-emerald-100/90 border-emerald-500'
                    : 'bg-emerald-50/70 border-emerald-400/80'
                }`}
              />

              {/* Progress Fill */}
              <div
                aria-hidden="true"
                style={{ width: `calc(${pct}% * (100% - 44px) / 100% + 22px)` }}
                className={`absolute inset-y-0 left-0 transition-colors ${
                  verified
                    ? 'bg-emerald-500/25'
                    : inTarget
                    ? 'bg-emerald-400/20'
                    : 'bg-sky-400/15'
                }`}
              />

              {/* Helper Label */}
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <span className="text-[11px] font-semibold text-slate-500">
                  {verified
                    ? 'Terverifikasi!'
                    : inTarget
                    ? 'Lepaskan di sini'
                    : 'Geser ke zona hijau →'}
                </span>
              </div>

              {/* Draggable Thumb */}
              <div
                role="slider"
                tabIndex={0}
                aria-label="Geser ke zona target hijau lalu tekan Enter untuk konfirmasi"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(pct)}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onKeyDown={handleThumbKeyDown}
                style={{
                  left: `calc(${pct}% * (100% - 44px) / 100% + 2px)`,
                }}
                className={`absolute top-1 w-10 h-10 rounded-lg flex items-center justify-center shadow-sm border transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                  verified
                    ? 'bg-emerald-600 border-emerald-700 text-white cursor-default'
                    : dragging
                    ? 'bg-emerald-600 border-emerald-700 text-white cursor-grabbing scale-[1.03]'
                    : 'bg-white border-slate-300 text-slate-700 hover:border-emerald-500 hover:text-emerald-700 cursor-grab'
                }`}
              >
                {verified ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </div>
            </div>

            {hint && (
              <p className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
                {hint}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-0.5">
              <span className="inline-flex items-center gap-1">
                <Keyboard className="w-3.5 h-3.5 text-slate-400" />
                <span>Aksesibel: panah → lalu Enter</span>
              </span>
              <span className="inline-flex items-center gap-1 font-medium text-slate-600">
                {!powReady ? (
                  <>
                    <Loader2 className="w-3 h-3 animate-spin text-emerald-600" />
                    <span>Menyiapkan...</span>
                  </>
                ) : (
                  <>
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    <span>Siap</span>
                  </>
                )}
              </span>
            </div>
          </div>

          {/* Tombol Konfirmasi khusus pengguna keyboard yang sudah masuk zona target */}
          {inTarget && !dragging && !verified && (
            <button
              type="button"
              onClick={() => finalizeAttempt(pct, modeRef.current)}
              className="w-full py-2 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition shadow-xs"
            >
              Konfirmasi Verifikasi
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
