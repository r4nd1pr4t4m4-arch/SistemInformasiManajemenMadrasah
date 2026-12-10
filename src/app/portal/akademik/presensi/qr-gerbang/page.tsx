'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import jsQR from 'jsqr';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Flashlight,
  Loader2,
  QrCode,
  RefreshCw,
  SwitchCamera,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { isMadrasahInstitution } from '@/lib/domain/gtk-identity';
import { PERMISSIONS } from '@/lib/auth/rbac';

const QR_SCAN_ROLES = Array.from(
  new Set([...PERMISSIONS.PRESENSI_SUBMIT, ...PERMISSIONS.ADMIN_CONFIRM])
);

const SAME_CARD_COOLDOWN_MS = 5000;
const MAX_INFLIGHT_SCANS = 4;
const NATIVE_DETECT_INTERVAL_MS = 40;
const JSQR_DETECT_INTERVAL_MS = 70;

interface NativeBarcodeResult {
  rawValue?: string;
}

interface NativeBarcodeDetector {
  detect(source: HTMLVideoElement): Promise<NativeBarcodeResult[]>;
}

interface NativeBarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeBarcodeDetector;
  getSupportedFormats?: () => Promise<string[]>;
}

interface GateLogRow {
  id: string;
  person_type: 'SISWA' | 'GTK';
  scan_type: 'MASUK' | 'PULANG';
  scanned_at: string;
  student?: { full_name: string; nis: string | null } | null;
  teacher?: { full_name: string; nip: string | null } | null;
}

type FeedbackState = {
  type: 'ok' | 'warn' | 'err';
  text: string;
};

function formatSafeTimeWib(dateStr: string): string {
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return '-';
  return parsed.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });
}

async function requestGateLogs(signal: AbortSignal): Promise<{
  logs: GateLogRow[];
  unauthorized: boolean;
  error?: string;
}> {
  const res = await fetch('/api/akademik/presensi/qr-gerbang', {
    cache: 'no-store',
    signal,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    return {
      logs: [],
      unauthorized: true,
      error: data?.error || 'Sesi Anda telah berakhir. Silakan login kembali.',
    };
  }
  if (!res.ok) {
    return {
      logs: [],
      unauthorized: false,
      error: data?.error || 'Gagal memuat log presensi gerbang.',
    };
  }
  return {
    logs: Array.isArray(data?.logs) ? data.logs : [],
    unauthorized: false,
  };
}

function playBeepTone(audioCtx: AudioContext | null, kind: 'ok' | 'warn' | 'err') {
  if (!audioCtx) return;
  try {
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    const now = audioCtx.currentTime;
    if (kind === 'ok') {
      const osc1 = audioCtx.createOscillator();
      const gain1 = audioCtx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(880, now);
      gain1.gain.setValueAtTime(0.14, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc1.connect(gain1);
      gain1.connect(audioCtx.destination);
      osc1.start(now);
      osc1.stop(now + 0.085);

      const osc2 = audioCtx.createOscillator();
      const gain2 = audioCtx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(1318.5, now + 0.09);
      gain2.gain.setValueAtTime(0.16, now + 0.09);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
      osc2.connect(gain2);
      gain2.connect(audioCtx.destination);
      osc2.start(now + 0.09);
      osc2.stop(now + 0.22);
    } else if (kind === 'warn') {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    } else {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(220, now);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.23);
    }
  } catch {
    // Abaikan jika browser memblokir AudioContext
  }
}

export default function QrGerbangPage() {
  const { hasPermission } = usePortalSession();
  const school = useInstitutionSettings();
  const isMadrasah = isMadrasahInstitution(school.institution_type);
  const canScan = hasPermission(QR_SCAN_ROLES);
  const [scanType, setScanType] = useState<'MASUK' | 'PULANG'>('MASUK');
  const [manualCode, setManualCode] = useState('');
  const [logs, setLogs] = useState<GateLogRow[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [isUnauthorized, setIsUnauthorized] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [manualSubmitting, setManualSubmitting] = useState(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [detectorMode, setDetectorMode] = useState<'native' | 'jsqr' | null>(null);
  const [scanFlash, setScanFlash] = useState<'ok' | 'warn' | 'err' | null>(null);
  const [statusMsg, setStatusMsg] = useState<FeedbackState | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const activeTrackRef = useRef<MediaStreamTrack | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const flashTimerRef = useRef<number | null>(null);

  const cooldownMapRef = useRef<Map<string, number>>(new Map());
  const inFlightKeysRef = useRef<Set<string>>(new Set());
  const inFlightCountRef = useRef(0);
  const logsAbortRef = useRef<AbortController | null>(null);
  const submitScanRef = useRef<(rawCode: string, fromManual?: boolean) => Promise<void>>(
    async () => {}
  );
  const soundEnabledRef = useRef(soundEnabled);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const ensureAudioContext = useCallback(() => {
    if (typeof window === 'undefined') return null;
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        audioCtxRef.current = new Ctx();
      }
    }
    return audioCtxRef.current;
  }, []);

  const triggerFeedback = useCallback(
    (feedback: FeedbackState) => {
      setStatusMsg(feedback);
      setScanFlash(feedback.type);
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setScanFlash(null), 400);
      if (soundEnabledRef.current) {
        playBeepTone(ensureAudioContext(), feedback.type);
      }
    },
    [ensureAudioContext]
  );

  const triggerFeedbackRef = useRef(triggerFeedback);
  useEffect(() => {
    triggerFeedbackRef.current = triggerFeedback;
  }, [triggerFeedback]);

  const loadLogs = useCallback(async () => {
    logsAbortRef.current?.abort();
    const controller = new AbortController();
    logsAbortRef.current = controller;

    setLoadingLogs(true);
    setLogsError(null);
    try {
      const result = await requestGateLogs(controller.signal);
      if (controller.signal.aborted) return;
      setIsUnauthorized(result.unauthorized);
      if (result.error) {
        setLogsError(result.error);
      } else {
        setLogs(result.logs);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLogsError('Tidak dapat terhubung ke server untuk memuat log gerbang.');
      }
    } finally {
      if (logsAbortRef.current === controller) setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLogs();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      logsAbortRef.current?.abort();
    };
  }, [loadLogs]);

  const submitScan = useCallback(
    async (rawCode: string, fromManual = false) => {
      if (!canScan) return;
      const trimmed = rawCode.trim();
      if (!trimmed) return;

      const dedupeKey = `${scanType}:${trimmed}`;
      const now = Date.now();

      if (inFlightKeysRef.current.has(dedupeKey)) return;
      const lastAt = cooldownMapRef.current.get(dedupeKey) ?? 0;
      if (!fromManual && now - lastAt < SAME_CARD_COOLDOWN_MS) {
        return;
      }
      if (inFlightCountRef.current >= MAX_INFLIGHT_SCANS) {
        return;
      }

      // Bersihkan map cooldown yang sudah kedaluwarsa agar memori tetap kecil
      if (cooldownMapRef.current.size > 200) {
        for (const [k, ts] of cooldownMapRef.current.entries()) {
          if (now - ts >= SAME_CARD_COOLDOWN_MS) cooldownMapRef.current.delete(k);
        }
      }

      cooldownMapRef.current.set(dedupeKey, now);
      inFlightKeysRef.current.add(dedupeKey);
      inFlightCountRef.current += 1;
      setPendingCount((c) => c + 1);

      if (fromManual) {
        setManualSubmitting(true);
        setManualCode('');
        requestAnimationFrame(() => manualInputRef.current?.focus());
      }

      try {
        const res = await fetch('/api/akademik/presensi/qr-gerbang', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rawCode: trimmed, scanType }),
        });
        const data = await res.json().catch(() => ({}));

        if (res.status === 401) {
          setIsUnauthorized(true);
          setCameraOn(false);
          triggerFeedback({
            type: 'err',
            text: data?.error || 'Sesi Anda telah berakhir. Silakan login kembali.',
          });
          return;
        }

        if (!res.ok) {
          cooldownMapRef.current.delete(dedupeKey);
          triggerFeedback({ type: 'err', text: data?.error || 'Scan QR gagal.' });
          return;
        }

        if (data.duplicate) {
          triggerFeedback({
            type: 'warn',
            text:
              data.message ||
              `${data.personName} sudah tercatat ${data.scanType} pukul ${data.timeWib} WIB hari ini.`,
          });
          return;
        }

        if (data.log && typeof data.log === 'object') {
          const newLog = data.log as GateLogRow;
          setLogs((prev) => {
            if (prev.some((item) => item.id === newLog.id)) return prev;
            return [newLog, ...prev].slice(0, 120);
          });
        }

        if (data.warning) {
          triggerFeedback({
            type: 'warn',
            text: `${data.personName} (${data.personType}): ${data.warning}`,
          });
        } else {
          triggerFeedback({
            type: 'ok',
            text: `${data.personName} (${data.personType}) tercatat ${data.scanType} pukul ${data.timeWib} WIB.`,
          });
        }
      } catch {
        cooldownMapRef.current.delete(dedupeKey);
        triggerFeedback({
          type: 'err',
          text: 'Gagal terhubung ke server saat mencatat presensi.',
        });
      } finally {
        inFlightKeysRef.current.delete(dedupeKey);
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        setPendingCount((c) => Math.max(0, c - 1));
        if (fromManual) {
          setManualSubmitting(false);
        }
      }
    },
    [canScan, scanType, triggerFeedback]
  );

  useEffect(() => {
    submitScanRef.current = submitScan;
  }, [submitScan]);

  const toggleTorch = useCallback(async () => {
    const track = activeTrackRef.current;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
    }
  }, [torchOn]);

  useEffect(() => {
    if (!cameraOn) {
      activeTrackRef.current = null;
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let rafId = 0;
    let lastDecodeAt = 0;
    let frameIndex = 0;
    let nativeDetectBusy = false;

    const handleVisibility = () => {
      if (document.hidden) {
        setCameraOn(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    async function resolveNativeDetector(): Promise<NativeBarcodeDetector | null> {
      if (typeof window === 'undefined') return null;
      const DetectorCtor = (
        window as unknown as { BarcodeDetector?: NativeBarcodeDetectorCtor }
      ).BarcodeDetector;
      if (!DetectorCtor) return null;
      try {
        if (typeof DetectorCtor.getSupportedFormats === 'function') {
          const formats = await DetectorCtor.getSupportedFormats();
          if (!formats.includes('qr_code')) return null;
        }
        return new DetectorCtor({ formats: ['qr_code'] });
      } catch {
        return null;
      }
    }

    async function startCam() {
      if (!navigator.mediaDevices?.getUserMedia) {
        triggerFeedbackRef.current({
          type: 'err',
          text: 'Browser tidak mendukung akses kamera. Gunakan input manual/USB scanner.',
        });
        setCameraOn(false);
        return;
      }
      try {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const track = stream.getVideoTracks()[0] || null;
        activeTrackRef.current = track;
        if (track) {
          try {
            const caps = track.getCapabilities?.() as
              | (MediaTrackCapabilities & { focusMode?: string[]; torch?: boolean })
              | undefined;
            setTorchSupported(Boolean(caps?.torch));
            setTorchOn(false);
            if (caps?.focusMode?.includes('continuous')) {
              await track.applyConstraints({
                advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
              });
            }
          } catch {
            // Abaikan jika browser tidak mendukung capabilities/focusMode
          }
        }

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const nativeDetector = await resolveNativeDetector();
        if (cancelled) return;
        setDetectorMode(nativeDetector ? 'native' : 'jsqr');

        const tick = (ts: number) => {
          if (cancelled) return;
          const video = videoRef.current;

          if (
            nativeDetector &&
            video &&
            video.readyState >= video.HAVE_CURRENT_DATA &&
            video.videoWidth > 0 &&
            !nativeDetectBusy &&
            ts - lastDecodeAt >= NATIVE_DETECT_INTERVAL_MS
          ) {
            lastDecodeAt = ts;
            nativeDetectBusy = true;
            nativeDetector
              .detect(video)
              .then((codes) => {
                if (cancelled) return;
                for (const item of codes) {
                  if (item.rawValue) {
                    void submitScanRef.current(item.rawValue);
                    break;
                  }
                }
              })
              .catch(() => {
                // Abaikan error frame tunggal
              })
              .finally(() => {
                nativeDetectBusy = false;
              });
          } else if (
            !nativeDetector &&
            ts - lastDecodeAt >= JSQR_DETECT_INTERVAL_MS &&
            video &&
            video.readyState === video.HAVE_ENOUGH_DATA &&
            video.videoWidth > 0
          ) {
            lastDecodeAt = ts;
            const canvas = canvasRef.current;
            if (canvas) {
              const vw = video.videoWidth;
              const vh = video.videoHeight;
              frameIndex = (frameIndex + 1) % 12;

              // 2 dari 3 frame memindai ROI tengah 65% beresolusi tinggi agar QR kecil pada ID Card cepat terbaca
              const useCenterRoi = frameIndex % 3 !== 0;
              const srcX = useCenterRoi ? Math.round(vw * 0.175) : 0;
              const srcY = useCenterRoi ? Math.round(vh * 0.175) : 0;
              const srcW = useCenterRoi ? Math.round(vw * 0.65) : vw;
              const srcH = useCenterRoi ? Math.round(vh * 0.65) : vh;

              const scale = Math.min(1, 720 / Math.max(srcW, srcH));
              const w = Math.max(1, Math.round(srcW * scale));
              const h = Math.max(1, Math.round(srcH * scale));
              if (canvas.width !== w) canvas.width = w;
              if (canvas.height !== h) canvas.height = h;

              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, srcX, srcY, srcW, srcH, 0, 0, w, h);
                const imgData = ctx.getImageData(0, 0, w, h);
                const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
                  inversionAttempts: frameIndex % 4 === 0 ? 'attemptBoth' : 'dontInvert',
                });
                if (decoded?.data) {
                  void submitScanRef.current(decoded.data);
                }
              }
            }
          }

          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      } catch {
        if (!cancelled) {
          triggerFeedbackRef.current({
            type: 'err',
            text: 'Kamera tidak dapat diakses. Gunakan input manual/USB scanner.',
          });
          setCameraOn(false);
        }
      }
    }

    void startCam();
    const videoEl = videoRef.current;
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', handleVisibility);
      cancelAnimationFrame(rafId);
      activeTrackRef.current = null;
      stream?.getTracks().forEach((t) => t.stop());
      if (videoEl) videoEl.srcObject = null;
      setTorchSupported(false);
      setTorchOn(false);
      setDetectorMode(null);
    };
  }, [cameraOn, facingMode]);

  const stats = useMemo(() => {
    let masuk = 0;
    let pulang = 0;
    let siswa = 0;
    let gtk = 0;
    for (const l of logs) {
      if (l.scan_type === 'MASUK') masuk += 1;
      else pulang += 1;
      if (l.person_type === 'SISWA') siswa += 1;
      else gtk += 1;
    }
    return { masuk, pulang, siswa, gtk };
  }, [logs]);

  return (
    <div className="max-w-5xl mx-auto space-y-6 min-w-0 overflow-x-clip">
      <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-5 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <QrCode className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Mode Kios Scanner Presensi QR Gerbang</span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Pindai Kartu Pelajar Digital atau ID Card GTK secara beruntun tanpa jeda antrian untuk mencatat kehadiran real-time.
            </p>
          </div>
          {canScan && (
            <div className="w-full sm:w-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSoundEnabled((s) => !s)}
                aria-label={soundEnabled ? 'Matikan suara beep' : 'Nyalakan suara beep'}
                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
              >
                {soundEnabled ? (
                  <Volume2 className="w-4 h-4 text-emerald-700" />
                ) : (
                  <VolumeX className="w-4 h-4 text-slate-400" />
                )}
                <span className="hidden sm:inline">{soundEnabled ? 'Beep On' : 'Mute'}</span>
              </button>
              {(['MASUK', 'PULANG'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={scanType === mode}
                  onClick={() => setScanType(mode)}
                  className={`flex-1 sm:flex-none justify-center min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
                    scanType === mode
                      ? mode === 'MASUK'
                        ? 'bg-emerald-700 text-white shadow-xs'
                        : 'bg-sky-700 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Mode {mode}
                </button>
              ))}
            </div>
          )}
        </div>

        {isUnauthorized && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50/90 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900"
          >
            <span>{logsError || 'Sesi Anda telah berakhir. Silakan login kembali.'}</span>
            <Link
              href={`/login?redirect=${encodeURIComponent('/portal/akademik/presensi/qr-gerbang')}`}
              className="min-h-[36px] inline-flex items-center px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition"
            >
              Masuk Kembali
            </Link>
          </div>
        )}

        {statusMsg && (
          <div
            role={statusMsg.type === 'err' ? 'alert' : 'status'}
            aria-live="polite"
            className={`p-3.5 sm:p-4 rounded-2xl border text-xs sm:text-sm font-semibold flex flex-wrap items-center justify-between gap-2.5 transition-colors ${
              statusMsg.type === 'ok'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
                : statusMsg.type === 'warn'
                  ? 'bg-amber-50 border-amber-300 text-amber-950'
                  : 'bg-rose-50 border-rose-300 text-rose-950'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              {statusMsg.type === 'ok' ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              ) : statusMsg.type === 'warn' ? (
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              ) : (
                <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              )}
              <span className="[overflow-wrap:anywhere]">{statusMsg.text}</span>
            </div>
            {pendingCount > 0 && (
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/80 text-slate-700 shrink-0">
                <Loader2 className="w-3 h-3 animate-spin" /> {pendingCount} diproses
              </span>
            )}
          </div>
        )}

        <div className="grid md:grid-cols-2 gap-5 items-start">
          <div className="space-y-3 min-w-0">
            {canScan ? (
              <>
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() => {
                      ensureAudioContext();
                      setCameraOn((v) => !v);
                    }}
                    className={`flex-1 min-w-0 min-h-[44px] inline-flex items-center justify-center gap-2 px-3.5 sm:px-4 py-3 rounded-2xl text-xs font-bold transition cursor-pointer ${
                      cameraOn
                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                        : 'bg-slate-900 hover:bg-emerald-700 text-white'
                    }`}
                  >
                    {cameraOn ? (
                      <CameraOff className="w-4 h-4 shrink-0" />
                    ) : (
                      <Camera className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">
                      {cameraOn ? 'Matikan Kamera Scanner' : 'Aktifkan Kamera QR Scanner'}
                    </span>
                  </button>

                  {cameraOn && (
                    <button
                      type="button"
                      onClick={() =>
                        setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                      }
                      aria-label="Ganti kamera depan atau belakang"
                      title="Ganti Kamera"
                      className="min-h-[44px] px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                    >
                      <SwitchCamera className="w-4 h-4" />
                      <span className="hidden sm:inline">Ganti</span>
                    </button>
                  )}

                  {cameraOn && torchSupported && (
                    <button
                      type="button"
                      onClick={() => void toggleTorch()}
                      aria-label={torchOn ? 'Matikan senter' : 'Nyalakan senter'}
                      className={`min-h-[44px] px-3.5 py-2.5 rounded-2xl border text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                        torchOn
                          ? 'bg-amber-500 border-amber-500 text-white'
                          : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <Flashlight className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {cameraOn && (
                  <div
                    className={`relative rounded-2xl overflow-hidden border-2 bg-black aspect-[4/3] sm:aspect-video max-h-[55dvh] transition-colors ${
                      scanFlash === 'ok'
                        ? 'border-emerald-400 ring-4 ring-emerald-400/40'
                        : scanFlash === 'warn'
                          ? 'border-amber-400 ring-4 ring-amber-400/40'
                          : scanFlash === 'err'
                            ? 'border-rose-500 ring-4 ring-rose-500/40'
                            : 'border-emerald-500'
                    }`}
                  >
                    <video
                      ref={videoRef}
                      className={`w-full h-full object-cover ${
                        facingMode === 'user' ? 'scale-x-[-1]' : ''
                      }`}
                      muted
                      playsInline
                    />
                    <canvas ref={canvasRef} className="hidden" />

                    {/* Viewfinder Overlay */}
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="w-[56%] max-w-[208px] max-h-[76%] aspect-square rounded-2xl border-2 border-white/75 shadow-[0_0_0_9999px_rgba(15,23,42,0.28)] relative">
                        <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-4 border-l-4 border-emerald-400 rounded-tl-lg" />
                        <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-4 border-r-4 border-emerald-400 rounded-tr-lg" />
                        <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-4 border-l-4 border-emerald-400 rounded-bl-lg" />
                        <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-4 border-r-4 border-emerald-400 rounded-br-lg" />
                      </div>
                    </div>

                    {detectorMode && (
                      <div className="pointer-events-none absolute top-2.5 left-2.5 max-w-[calc(100%-1.25rem)] inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-900/80 text-white text-[10px] font-bold backdrop-blur-xs">
                        <Zap className="w-3 h-3 text-amber-400 shrink-0" />
                        <span className="truncate">
                          {detectorMode === 'native'
                            ? 'Engine: Native Hardware (Ultra-Cepat)'
                            : 'Engine: Software ROI (jsQR)'}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                <form
                  onSubmit={(e: FormEvent) => {
                    e.preventDefault();
                    void submitScan(manualCode, true);
                  }}
                  className="flex flex-col sm:flex-row gap-2"
                >
                  <div className="relative flex-1 min-w-0">
                    <input
                      ref={manualInputRef}
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      maxLength={512}
                      aria-label={
                        isMadrasah
                          ? 'Kode QR atau NIS/NISN/NIP/NPK/PegID/NUPTK manual'
                          : 'Kode QR atau NIS/NISN/NIP/NUPTK manual'
                      }
                      placeholder={
                        isMadrasah
                          ? 'Scan USB barcode atau ketik NIS / NISN / NIP / NPK / PegID / NUPTK...'
                          : 'Scan USB barcode atau ketik NIS / NISN / NIP / NUPTK...'
                      }
                      className="w-full min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white pl-3 pr-9 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    />
                    {manualCode && (
                      <button
                        type="button"
                        onClick={() => setManualCode('')}
                        aria-label="Hapus kode input"
                        className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 absolute right-1 top-1/2 -translate-y-1/2"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <button
                    type="submit"
                    disabled={manualSubmitting || !manualCode.trim()}
                    aria-busy={manualSubmitting}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition shrink-0 cursor-pointer"
                  >
                    {manualSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Catat</span>
                  </button>
                </form>
              </>
            ) : (
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                Mode Baca Saja (Read-Only): Peran akun Anda hanya dapat memantau log presensi QR
                gerbang harian.
              </div>
            )}
          </div>

          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-1">
                <h2 className="text-sm font-bold text-slate-900">
                  Log Gerbang Hari Ini ({logs.length})
                </h2>
                {logs.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
                    <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                      Masuk: {stats.masuk}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200/70">
                      Pulang: {stats.pulang}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      Siswa: {stats.siswa} • GTK: {stats.gtk}
                    </span>
                  </div>
                )}
              </div>
              <button
                type="button"
                disabled={loadingLogs}
                onClick={() => void loadLogs()}
                className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 transition cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingLogs ? 'animate-spin' : ''}`} /> Segarkan
              </button>
            </div>

            {logsError && !isUnauthorized && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center justify-between gap-2"
              >
                <span>{logsError}</span>
                <button
                  type="button"
                  onClick={() => void loadLogs()}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white border border-rose-200 font-semibold shrink-0"
                >
                  Ulangi
                </button>
              </div>
            )}

            <div className="space-y-2 max-h-[50dvh] sm:max-h-96 overflow-y-auto overscroll-contain pr-1 text-xs">
              {loadingLogs && logs.length === 0 ? (
                <div className="rounded-2xl bg-slate-50 border border-slate-200 p-6 text-center text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
                  <span>Memuat log gerbang...</span>
                </div>
              ) : logs.length === 0 ? (
                <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-6 text-center text-slate-500">
                  Belum ada pemindaian QR gerbang hari ini.
                </div>
              ) : (
                logs.map((l) => (
                  <div
                    key={l.id}
                    className="modular-card rounded-xl p-3 flex items-center justify-between gap-2 border border-slate-200/80 min-w-0"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        {l.student?.full_name || l.teacher?.full_name || '-'}
                      </p>
                      <p className="text-[10px] text-slate-500">
                        {l.person_type} • {formatSafeTimeWib(l.scanned_at)} WIB
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        l.scan_type === 'MASUK'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {l.scan_type}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
