'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  HelpCircle,
  Loader2,
  QrCode,
  RefreshCw,
  ShieldCheck,
  SwitchCamera,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  extractCbtQrPayload,
  resolveCbtLoginErrorMessage,
} from '@/lib/cbt/login-helpers';

export interface CbtQrPreviewProfile {
  fullName: string;
  username: string;
  classroomName: string | null;
  participantNumber: string | null;
}

interface CbtQrLoginModalProps {
  open: boolean;
  online: boolean;
  initialQrToken?: string | null;
  onClose: () => void;
  onLoginSuccess: (username: string) => void;
  onLegacyUsernameDetected: (username: string) => void;
  onSessionConflictHelp: () => void;
  onRateLimited: (remainingLockSeconds: number) => void;
  onQrLoginDisabled: () => void;
}

type ModalPhase = 'scanning' | 'verifying' | 'confirm' | 'submitting' | 'error';

const CAMERA_SCAN_INTERVAL_MS = 150;
const MAX_CAMERA_SCAN_DIMENSION = 640;

function CbtQrLoginModalBody({
  online,
  initialQrToken,
  onClose,
  onLoginSuccess,
  onLegacyUsernameDetected,
  onSessionConflictHelp,
  onRateLimited,
  onQrLoginDisabled,
}: Omit<CbtQrLoginModalProps, 'open'>) {
  const modalRef = useRef<HTMLDivElement>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const cameraSessionRef = useRef(0);
  const activeDeviceIdRef = useRef<string | null>(null);
  const activeRequestAbortRef = useRef<AbortController | null>(null);
  const confirmingRef = useRef(false);
  const lastInvalidAtRef = useRef(0);

  const [phase, setPhase] = useState<ModalPhase>(initialQrToken ? 'verifying' : 'scanning');
  const [preview, setPreview] = useState<CbtQrPreviewProfile | null>(null);
  const [pendingToken, setPendingToken] = useState<string | null>(initialQrToken ?? null);

  const [cameraStarting, setCameraStarting] = useState(!initialQrToken);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraNotice, setCameraNotice] = useState<string | null>(null);
  const [pausedByVisibility, setPausedByVisibility] = useState(false);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [isMirroredPreview, setIsMirroredPreview] = useState(false);
  const [cameraRetryNonce, setCameraRetryNonce] = useState(0);

  const [errorText, setErrorText] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  useFocusTrap(modalRef, true);

  const stopCameraMedia = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const abortActiveRequest = useCallback(() => {
    if (activeRequestAbortRef.current) {
      activeRequestAbortRef.current.abort();
      activeRequestAbortRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      abortActiveRequest();
      stopCameraMedia();
    };
  }, [abortActiveRequest, stopCameraMedia]);

  const verifyQrToken = useCallback(
    async (token: string) => {
      abortActiveRequest();
      const controller = new AbortController();
      activeRequestAbortRef.current = controller;

      setPhase('verifying');
      setPendingToken(token);
      setPreview(null);
      setErrorText(null);
      setErrorCode(null);

      try {
        const res = await fetch('/api/cbt/student/auth', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'qr_preview', qrToken: token }),
          signal: controller.signal,
        });

        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          code?: string;
          error?: string;
          remainingLockSeconds?: number;
          preview?: CbtQrPreviewProfile;
        } | null;

        if (controller.signal.aborted) return;

        if (!res.ok || !json?.preview) {
          const code = json?.code || null;
          setErrorCode(code);
          setErrorText(resolveCbtLoginErrorMessage(res.status, json));
          if (res.status === 429) {
            onRateLimited(json?.remainingLockSeconds ?? 60);
          } else if (code === 'QR_LOGIN_DISABLED') {
            onQrLoginDisabled();
          }
          setPhase('error');
          return;
        }

        setPreview(json.preview);
        setPhase('confirm');
      } catch {
        if (controller.signal.aborted) return;
        setErrorCode('NETWORK_ERROR');
        setErrorText(
          'Gagal terhubung ke server untuk memverifikasi QR Code. Periksa koneksi internet Anda.'
        );
        setPhase('error');
      } finally {
        if (activeRequestAbortRef.current === controller) {
          activeRequestAbortRef.current = null;
        }
      }
    },
    [abortActiveRequest, onQrLoginDisabled, onRateLimited]
  );

  // Jalankan verifikasi otomatis jika modal dibuka dari deep-link ?qt=...
  useEffect(() => {
    if (!initialQrToken) return;
    queueMicrotask(() => {
      void verifyQrToken(initialQrToken);
    });
  }, [initialQrToken, verifyQrToken]);

  // Fokus otomatis ke tombol konfirmasi utama saat memasuki tahap konfirmasi 1-klik
  useEffect(() => {
    if (phase !== 'confirm') return;
    const rafId = window.requestAnimationFrame(() => {
      confirmBtnRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [phase]);

  // Tutup dengan tombol Escape (kecuali saat sedang memproses verifikasi/login)
  useEffect(() => {
    const busy = phase === 'verifying' || phase === 'submitting';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [phase, onClose]);

  // Jeda kamera otomatis saat tab/aplikasi masuk background dan aktifkan ulang saat kembali terlihat
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (phase === 'scanning') {
          cameraSessionRef.current += 1;
          stopCameraMedia();
          setCameraActive(false);
          setCameraStarting(false);
          setPausedByVisibility(true);
        }
      } else if (phase === 'scanning' && pausedByVisibility) {
        setPausedByVisibility(false);
        setCameraStarting(true);
        setCameraRetryNonce((n) => n + 1);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [phase, pausedByVisibility, stopCameraMedia]);

  // Siklus hidup kamera live saat berada pada phase === 'scanning'
  useEffect(() => {
    if (phase !== 'scanning' || pausedByVisibility) {
      stopCameraMedia();
      return;
    }

    let cancelled = false;
    const sessionId = ++cameraSessionRef.current;

    async function startLiveScanner() {
      await Promise.resolve();
      if (cancelled || cameraSessionRef.current !== sessionId) return;

      setCameraStarting(true);
      setCameraActive(false);
      setCameraError(null);
      setCameraNotice(null);

      if (
        typeof window === 'undefined' ||
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setCameraStarting(false);
        setCameraError(
          typeof window !== 'undefined' && !window.isSecureContext
            ? 'Akses kamera memerlukan koneksi HTTPS yang aman. Silakan akses halaman melalui HTTPS atau masuk secara manual.'
            : 'Peramban atau perangkat ini tidak mendukung akses kamera. Silakan masuk menggunakan username dan password.'
        );
        return;
      }

      let stream: MediaStream;
      try {
        const videoConstraints: MediaTrackConstraints = selectedDeviceId
          ? {
              deviceId: { exact: selectedDeviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            };

        stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        } catch {
          if (cancelled || cameraSessionRef.current !== sessionId) return;
          setCameraStarting(false);
          setCameraActive(false);
          setCameraError(
            'Izin kamera ditolak atau kamera tidak ditemukan. Izinkan akses kamera pada browser lalu tekan Coba Lagi, atau gunakan login manual.'
          );
          return;
        }
      }

      if (cancelled || cameraSessionRef.current !== sessionId) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;

      const trackSettings = stream.getVideoTracks()[0]?.getSettings?.();
      activeDeviceIdRef.current = trackSettings?.deviceId || selectedDeviceId || null;
      const trackFacing = trackSettings?.facingMode;
      const mirrored = trackFacing ? trackFacing === 'user' : !selectedDeviceId && facingMode === 'user';
      setIsMirroredPreview(mirrored);

      // Dapatkan daftar kamera yang tersedia setelah izin diberikan
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        if (!cancelled && cameraSessionRef.current === sessionId) {
          setCameras(devices.filter((d) => d.kind === 'videoinput'));
        }
      } catch {
        // Abaikan jika enumerateDevices tidak didukung
      }

      const jsQR = (await import('jsqr')).default;
      if (cancelled || cameraSessionRef.current !== sessionId) {
        stopCameraMedia();
        return;
      }

      setCameraStarting(false);
      setCameraActive(true);

      requestAnimationFrame(() => {
        if (cancelled || cameraSessionRef.current !== sessionId) return;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let lastScanTime = 0;

      const tick = (now: number) => {
        if (cancelled || cameraSessionRef.current !== sessionId || !streamRef.current) return;
        const video = videoRef.current;
        if (!video) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }

        if (video.srcObject !== streamRef.current) {
          video.srcObject = streamRef.current;
          void video.play().catch(() => {});
        }

        if (
          now - lastScanTime >= CAMERA_SCAN_INTERVAL_MS &&
          video.readyState === video.HAVE_ENOUGH_DATA &&
          video.videoWidth > 0 &&
          video.videoHeight > 0 &&
          ctx
        ) {
          lastScanTime = now;
          const scale = Math.min(
            1,
            MAX_CAMERA_SCAN_DIMENSION / Math.max(video.videoWidth, video.videoHeight)
          );
          const targetW = Math.max(1, Math.round(video.videoWidth * scale));
          const targetH = Math.max(1, Math.round(video.videoHeight * scale));

          if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
          }

          ctx.drawImage(video, 0, 0, targetW, targetH);
          const imageData = ctx.getImageData(0, 0, targetW, targetH);
          const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
            inversionAttempts: 'attemptBoth',
          });

          if (decoded?.data) {
            const parsed = extractCbtQrPayload(decoded.data);
            if (parsed.kind === 'qr_token') {
              stopCameraMedia();
              void verifyQrToken(parsed.token);
              return;
            }
            if (parsed.kind === 'legacy_username') {
              stopCameraMedia();
              onLegacyUsernameDetected(parsed.username);
              return;
            }
            if (now - lastInvalidAtRef.current >= 1800) {
              lastInvalidAtRef.current = now;
              setCameraNotice('QR Code terdeteksi tetapi bukan Kartu Peserta Ujian CBT SiM-M.');
            }
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    }

    void startLiveScanner();

    return () => {
      cancelled = true;
      cameraSessionRef.current += 1;
      stopCameraMedia();
    };
  }, [
    phase,
    pausedByVisibility,
    selectedDeviceId,
    facingMode,
    cameraRetryNonce,
    stopCameraMedia,
    verifyQrToken,
    onLegacyUsernameDetected,
  ]);

  const usableCameras = cameras.filter((d) => Boolean(d.deviceId));

  function handleSwitchCamera() {
    if (usableCameras.length > 1) {
      const currentId = selectedDeviceId || activeDeviceIdRef.current;
      const currentIdx = currentId
        ? usableCameras.findIndex((c) => c.deviceId === currentId)
        : -1;
      const nextIdx = currentIdx >= 0 ? (currentIdx + 1) % usableCameras.length : 1;
      setSelectedDeviceId(usableCameras[nextIdx]?.deviceId || null);
      return;
    }
    setSelectedDeviceId(null);
    setFacingMode((prev) => (prev === 'environment' ? 'user' : 'environment'));
  }

  function handleRescan() {
    abortActiveRequest();
    setPausedByVisibility(false);
    setPreview(null);
    setPendingToken(null);
    setErrorText(null);
    setErrorCode(null);
    setCameraError(null);
    setCameraNotice(null);
    setCameraStarting(true);
    setPhase('scanning');
    setCameraRetryNonce((n) => n + 1);
  }

  async function handleConfirmLogin() {
    if (!pendingToken || confirmingRef.current || phase !== 'confirm') return;
    if (!online) {
      setErrorCode('OFFLINE');
      setErrorText('Koneksi internet terputus. Sambungkan kembali Wi-Fi/jaringan sekolah untuk melanjutkan.');
      setPhase('error');
      return;
    }

    confirmingRef.current = true;
    abortActiveRequest();
    const controller = new AbortController();
    activeRequestAbortRef.current = controller;

    setPhase('submitting');
    setErrorText(null);
    setErrorCode(null);

    try {
      const res = await fetch('/api/cbt/student/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'qr_confirm', qrToken: pendingToken }),
        signal: controller.signal,
      });

      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        code?: string;
        error?: string;
        username?: string;
        remainingLockSeconds?: number;
      } | null;

      if (controller.signal.aborted) return;

      if (!res.ok || !json?.ok) {
        const code = json?.code || null;
        setErrorCode(code);
        setErrorText(resolveCbtLoginErrorMessage(res.status, json));
        if (res.status === 429) {
          onRateLimited(json?.remainingLockSeconds ?? 60);
        } else if (code === 'QR_LOGIN_DISABLED') {
          onQrLoginDisabled();
        }
        setPhase('error');
        return;
      }

      onLoginSuccess(json.username || preview?.username || '');
    } catch {
      if (controller.signal.aborted) return;
      setErrorCode('NETWORK_ERROR');
      setErrorText(
        'Gagal terhubung ke server saat menyelesaikan login. Periksa koneksi internet Anda.'
      );
      setPhase('error');
    } finally {
      confirmingRef.current = false;
      if (activeRequestAbortRef.current === controller) {
        activeRequestAbortRef.current = null;
      }
    }
  }

  const busy = phase === 'verifying' || phase === 'submitting';
  const safeFirstName = preview?.fullName.trim().split(/\s+/)[0] || 'Peserta';
  const canSwitchCamera = usableCameras.length > 1 || cameras.length > 1;
  const allowRescanFromError = errorCode !== 'QR_LOGIN_DISABLED' && errorCode !== 'RATE_LIMITED';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-qr-login-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-3 sm:p-4"
    >
      <div
        ref={modalRef}
        className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-150"
      >
        {/* Sticky Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id="cbt-qr-login-title" className="text-sm font-bold text-slate-900 truncate">
                {phase === 'confirm' || phase === 'submitting'
                  ? 'Konfirmasi Identitas Peserta'
                  : 'Scan QR Kartu Peserta CBT'}
              </h3>
              <p className="text-[11px] text-slate-500 truncate">
                {phase === 'confirm' || phase === 'submitting'
                  ? 'Periksa nama & kelas sebelum masuk ke ruang ujian'
                  : 'Arahkan kamera ke QR Code pada kartu ujian cetak Anda'}
              </p>
            </div>
          </div>
          {!busy && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pemindai QR"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-4">
          {!online && (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800 flex items-start gap-2"
            >
              <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>
                Perangkat sedang offline. Sambungkan koneksi internet untuk memverifikasi kartu QR.
              </span>
            </div>
          )}

          {phase === 'scanning' && (
            <div className="space-y-3">
              <div className="relative aspect-[4/3] max-h-[44dvh] w-full rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover transition-opacity duration-200 ${
                    cameraActive ? 'opacity-100' : 'opacity-0'
                  } ${isMirroredPreview ? '-scale-x-100' : ''}`}
                />

                {/* Bingkai panduan scan proporsional & bebas overflow di layar kecil */}
                {cameraActive && !cameraError && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
                    <div className="w-[min(54%,172px)] aspect-square rounded-2xl border-2 border-emerald-400/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] relative overflow-hidden">
                      <span className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 rounded-full bg-emerald-400/80 animate-pulse" />
                    </div>
                    <div className="absolute bottom-2.5 inset-x-3 flex justify-center">
                      <span className="rounded-full bg-slate-900/85 border border-white/15 px-3 py-1 text-[10px] font-semibold text-emerald-100 backdrop-blur-xs">
                        Posisikan QR Code di dalam kotak
                      </span>
                    </div>
                  </div>
                )}

                {cameraStarting && !cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-slate-200 text-xs px-4 text-center">
                    <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
                    <span>Mengaktifkan kamera perangkat...</span>
                  </div>
                )}

                {cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 sm:p-5 text-center bg-slate-900/95 text-slate-100 overflow-y-auto">
                    <div className="w-10 h-10 rounded-2xl bg-rose-500/20 border border-rose-400/30 flex items-center justify-center text-rose-300 shrink-0">
                      <Camera className="w-5 h-5" />
                    </div>
                    <p className="text-xs leading-relaxed text-slate-200">{cameraError}</p>
                    <button
                      type="button"
                      onClick={handleRescan}
                      className="min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Coba Lagi
                    </button>
                  </div>
                )}
              </div>

              {cameraNotice && (
                <div
                  role="status"
                  className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span className="min-w-0 leading-relaxed">{cameraNotice}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 min-w-0">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>Kamera langsung · Tanpa simpan foto</span>
                </div>
                {canSwitchCamera && (
                  <button
                    type="button"
                    onClick={handleSwitchCamera}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 shrink-0"
                  >
                    <SwitchCamera className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Ganti Kamera</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {phase === 'verifying' && (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-900">Memverifikasi Kartu Peserta...</p>
                <p className="text-xs text-slate-500">
                  Memeriksa keabsahan token QR dan status akun CBT Anda.
                </p>
              </div>
            </div>
          )}

          {(phase === 'confirm' || phase === 'submitting') && preview && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
                <div className="flex items-center gap-2 text-emerald-800">
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  <span className="text-xs font-bold">QR Kartu Peserta Terverifikasi</span>
                </div>

                <div className="rounded-xl bg-white border border-emerald-100 p-3.5 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center shrink-0 mt-0.5">
                      <UserCheck className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Nama Peserta
                      </p>
                      <p className="text-base font-extrabold text-slate-900 leading-snug [overflow-wrap:anywhere]">
                        {preview.fullName}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-slate-100 text-xs">
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase text-slate-400">
                        Kelas
                      </span>
                      <span className="font-bold text-slate-800 truncate block">
                        {preview.classroomName || '-'}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <span className="block text-[10px] font-semibold uppercase text-slate-400">
                        No. Peserta
                      </span>
                      <span className="font-mono font-bold text-slate-800 truncate block">
                        {preview.participantNumber || '-'}
                      </span>
                    </div>
                    <div className="sm:col-span-2 min-w-0">
                      <span className="block text-[10px] font-semibold uppercase text-slate-400">
                        Username CBT
                      </span>
                      <span className="font-mono font-semibold text-emerald-800 truncate block">
                        {preview.username}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-slate-600 leading-relaxed text-center">
                Pastikan nama dan kelas di atas benar milik Anda sebelum masuk agar tidak tertukar
                dengan kartu teman.
              </p>
            </div>
          )}

          {phase === 'error' && (
            <div className="space-y-3">
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900 space-y-2"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <div className="space-y-1 min-w-0">
                    <p className="font-bold">Login QR Tidak Dapat Dilanjutkan</p>
                    <p className="leading-relaxed text-rose-800 [overflow-wrap:anywhere]">
                      {errorText}
                    </p>
                  </div>
                </div>
                {errorCode === 'SESSION_CONFLICT' && (
                  <button
                    type="button"
                    onClick={onSessionConflictHelp}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-900 underline underline-offset-2 hover:text-rose-700"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    Lihat Panduan Reset Login
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 border-t border-slate-100 bg-slate-50/80 px-4 py-3 sm:px-5 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          {phase === 'confirm' || phase === 'submitting' ? (
            <>
              <button
                type="button"
                disabled={phase === 'submitting'}
                onClick={handleRescan}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Bukan Saya / Scan Ulang</span>
              </button>
              <button
                ref={confirmBtnRef}
                type="button"
                disabled={phase === 'submitting' || !online}
                aria-busy={phase === 'submitting'}
                onClick={() => void handleConfirmLogin()}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {phase === 'submitting' && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
                {phase === 'submitting' ? (
                  <span>Masuk ke Ruang Ujian...</span>
                ) : (
                  <span className="inline-flex items-center gap-1 min-w-0">
                    <span>Ya, Masuk sebagai</span>
                    <span className="truncate max-w-[14ch]">{safeFirstName}</span>
                  </span>
                )}
              </button>
            </>
          ) : phase === 'error' ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className={`${
                  allowRescanFromError ? '' : 'w-full sm:w-auto sm:ml-auto '
                }min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center justify-center`}
              >
                Login Manual
              </button>
              {allowRescanFromError && (
                <button
                  type="button"
                  onClick={handleRescan}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Scan Ulang</span>
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-50"
            >
              Tutup &amp; Gunakan Login Manual
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function CbtQrLoginModal({
  open,
  online,
  initialQrToken,
  onClose,
  onLoginSuccess,
  onLegacyUsernameDetected,
  onSessionConflictHelp,
  onRateLimited,
  onQrLoginDisabled,
}: CbtQrLoginModalProps) {
  if (!open) return null;
  return (
    <CbtQrLoginModalBody
      key={initialQrToken || 'camera-scan'}
      online={online}
      initialQrToken={initialQrToken}
      onClose={onClose}
      onLoginSuccess={onLoginSuccess}
      onLegacyUsernameDetected={onLegacyUsernameDetected}
      onSessionConflictHelp={onSessionConflictHelp}
      onRateLimited={onRateLimited}
      onQrLoginDisabled={onQrLoginDisabled}
    />
  );
}
