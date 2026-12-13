'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  HelpCircle,
  Info,
  Laptop,
  Loader2,
  Lock,
  QrCode,
  ShieldCheck,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { CbtLoginHelpModal } from '@/components/cbt/cbt-login-modals';
import { CbtQrLoginModal } from '@/components/cbt/cbt-qr-login-modal';
import {
  SmartCaptchaBadge,
  SmartCaptchaMount,
  useSmartCaptcha,
} from '@/components/security/smart-captcha';
import {
  CBT_LOGIN_PASSWORD_MAX_LENGTH,
  CBT_LOGIN_USERNAME_MAX_LENGTH,
  DEFAULT_CBT_LOGIN_BRANDING,
  formatLockoutCountdown,
  isValidCbtQrTokenSyntax,
  looksLikeStaffEmail,
  normalizeCbtBranding,
  normalizeCbtLoginUsername,
  resolveCbtLoginErrorMessage,
  resolveSafeCbtRedirectPath,
  safeReadLastCbtUsername,
  safeWriteLastCbtUsername,
  validateCbtLoginFormInput,
  type CbtLoginBranding,
  type CbtLoginFieldErrors,
  type CbtLoginHelpTopic,
} from '@/lib/cbt/login-helpers';

interface CbtAuthStatusResponse {
  authenticated?: boolean;
  configured?: boolean;
  allowQrLogin?: boolean;
  sessionExpired?: boolean;
  lockout?: {
    isLocked?: boolean;
    remainingLockSeconds?: number;
  };
  branding?: Partial<CbtLoginBranding>;
}

interface CbtAuthSubmitResponse {
  ok?: boolean;
  code?: string;
  error?: string;
  username?: string;
  isLocked?: boolean;
  remainingLockSeconds?: number;
  remainingAttempts?: number;
}

export default function CbtStudentLoginPage() {
  const router = useRouter();
  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);

  const [branding, setBranding] = useState<CbtLoginBranding>(DEFAULT_CBT_LOGIN_BRANDING);
  const [failedLogoUrl, setFailedLogoUrl] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [configured, setConfigured] = useState(true);
  const [allowQrLogin, setAllowQrLogin] = useState(false);
  const [redirecting, setRedirecting] = useState(false);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [prefilledFromQr, setPrefilledFromQr] = useState(false);
  const [safeNextPath, setSafeNextPath] = useState('/cbt');

  const [capsLockOn, setCapsLockOn] = useState(false);
  const [online, setOnline] = useState(true);
  const [clockText, setClockText] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<CbtLoginFieldErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [remainingAttempts, setRemainingAttempts] = useState<number | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);
  const [loginSuccess, setLoginSuccess] = useState(false);

  const [helpOpen, setHelpOpen] = useState(false);
  const [helpTopic, setHelpTopic] = useState<CbtLoginHelpTopic>('general');
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrInitialToken, setQrInitialToken] = useState<string | null>(null);
  const [requiresCaptcha, setRequiresCaptcha] = useState(false);
  const captcha = useSmartCaptcha(requiresCaptcha, { action: 'cbt_login' });

  const openHelpModal = useCallback((topic: CbtLoginHelpTopic = 'general') => {
    setQrModalOpen(false);
    setQrInitialToken(null);
    setHelpTopic(topic);
    setHelpOpen(true);
  }, []);

  const closeHelpModal = useCallback(() => {
    setHelpOpen(false);
    setHelpTopic('general');
  }, []);

  const openQrScannerModal = useCallback(() => {
    setHelpOpen(false);
    setQrInitialToken(null);
    setQrModalOpen(true);
  }, []);

  const closeQrModal = useCallback(() => {
    setQrModalOpen(false);
    setQrInitialToken(null);
  }, []);

  const handleQrRateLimited = useCallback((remainingLockSeconds: number) => {
    setLockoutSeconds((prev) => Math.max(prev, Math.max(1, Math.ceil(remainingLockSeconds))));
    setRemainingAttempts(0);
  }, []);

  const handleQrLoginDisabled = useCallback(() => {
    setAllowQrLogin(false);
  }, []);

  const handleQrLoginSuccess = useCallback(
    (loggedInUsername: string) => {
      if (loggedInUsername) {
        safeWriteLastCbtUsername(loggedInUsername, rememberMe);
      }
      setQrModalOpen(false);
      setQrInitialToken(null);
      setFieldErrors({});
      setError(null);
      setErrorCode(null);
      setSessionExpiredNotice(null);
      setRemainingAttempts(null);
      setPassword('');
      setShowPassword(false);
      setLoginSuccess(true);
      setRedirecting(true);
      router.replace(safeNextPath);
    },
    [rememberMe, router, safeNextPath]
  );

  const handleQrLegacyUsername = useCallback((legacyUsername: string) => {
    setQrModalOpen(false);
    setQrInitialToken(null);
    setUsername(legacyUsername);
    setPrefilledFromQr(true);
    setFieldErrors({});
    setError(null);
    setErrorCode(null);
    window.requestAnimationFrame(() => {
      passwordInputRef.current?.focus();
    });
  }, []);

  const handleQrSessionConflictHelp = useCallback(() => {
    setQrModalOpen(false);
    setQrInitialToken(null);
    openHelpModal('single-session');
  }, [openHelpModal]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const params = new URLSearchParams(window.location.search);
    const targetPath = resolveSafeCbtRedirectPath(params.get('next'));
    const hasQtParam = params.has('qt');
    const rawQt = params.get('qt');
    const deepLinkQrToken = isValidCbtQrTokenSyntax(rawQt) ? rawQt!.trim() : null;
    const hasInvalidDeepLinkQt = hasQtParam && !deepLinkQrToken;

    if (hasQtParam) {
      params.delete('qt');
      const remainingSearch = params.toString();
      const cleanUrl = `${window.location.pathname}${remainingSearch ? `?${remainingSearch}` : ''}${window.location.hash}`;
      window.history.replaceState(null, '', cleanUrl);
    }

    queueMicrotask(() => {
      if (!active) return;
      const fromQr = normalizeCbtLoginUsername(params.get('u'));
      const reason = params.get('reason');
      setSafeNextPath(targetPath);

      if (fromQr) {
        setUsername(fromQr);
        setPrefilledFromQr(true);
        window.requestAnimationFrame(() => {
          passwordInputRef.current?.focus();
        });
      } else {
        const saved = safeReadLastCbtUsername();
        if (saved) setUsername(saved);
      }

      if (reason === 'expired') {
        setSessionExpiredNotice(
          'Sesi CBT Anda telah berakhir atau direset oleh Pengawas. Silakan masuk kembali menggunakan Kartu Peserta.'
        );
      }

      if (hasInvalidDeepLinkQt) {
        setErrorCode('INVALID_QR_TOKEN');
        setError(
          'QR Code yang dipindai tidak lengkap atau tidak valid. Silakan scan ulang atau masuk menggunakan username dan password.'
        );
      }

      setOnline(navigator.onLine);
    });

    fetch('/api/cbt/student/auth', {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => res.json().catch(() => null))
      .then((json: CbtAuthStatusResponse | null) => {
        if (!active || controller.signal.aborted || !json) return;

        if (json.branding) {
          setBranding(normalizeCbtBranding(json.branding));
        }
        const qrEnabled = Boolean(json.allowQrLogin);
        setAllowQrLogin(qrEnabled);

        setConfigured(json.configured !== false);
        if (json.sessionExpired) {
          setSessionExpiredNotice(
            'Sesi CBT Anda sebelumnya sudah tidak aktif atau berakhir. Silakan login kembali.'
          );
        }
        setLockoutSeconds(
          json.lockout?.isLocked && (json.lockout.remainingLockSeconds ?? 0) > 0
            ? (json.lockout.remainingLockSeconds ?? 0)
            : 0
        );
        if (json.authenticated) {
          setRedirecting(true);
          router.replace(targetPath);
          return;
        }
        if (deepLinkQrToken) {
          if (qrEnabled && json.configured !== false) {
            setQrInitialToken(deepLinkQrToken);
            setQrModalOpen(true);
          } else {
            setErrorCode('QR_LOGIN_DISABLED');
            setError(resolveCbtLoginErrorMessage(403, { code: 'QR_LOGIN_DISABLED' }));
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active && !controller.signal.aborted) {
          setCheckingSession(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [router]);

  useLayoutEffect(() => {
    return () => {
      submittingRef.current = false;
      setFailedLogoUrl(null);
      setCheckingSession(true);
      setConfigured(true);
      setRedirecting(false);
      setUsername('');
      setPassword('');
      setShowPassword(false);
      setRememberMe(true);
      setPrefilledFromQr(false);
      setSafeNextPath('/cbt');
      setCapsLockOn(false);
      setSubmitting(false);
      setFieldErrors({});
      setError(null);
      setErrorCode(null);
      setRemainingAttempts(null);
      setLockoutSeconds(0);
      setSessionExpiredNotice(null);
      setLoginSuccess(false);
      setHelpOpen(false);
      setHelpTopic('general');
      setQrModalOpen(false);
      setQrInitialToken(null);
    };
  }, []);

  useEffect(() => {
    const updateClock = () => {
      setClockText(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    };

    const initTimer = window.setTimeout(updateClock, 0);
    const interval = window.setInterval(updateClock, 1000);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  function handlePasswordKey(e: KeyboardEvent<HTMLInputElement>) {
    setCapsLockOn(e.getModifierState('CapsLock'));
  }

  function handleUsernameChange(value: string) {
    setUsername(value);
    if (prefilledFromQr) setPrefilledFromQr(false);
    if (fieldErrors.username) {
      setFieldErrors((prev) => ({ ...prev, username: undefined }));
    }
    if (error) {
      setError(null);
      setErrorCode(null);
    }
  }

  function handlePasswordChange(value: string) {
    setPassword(value);
    if (fieldErrors.password) {
      setFieldErrors((prev) => ({ ...prev, password: undefined }));
    }
    if (error) {
      setError(null);
      setErrorCode(null);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submittingRef.current || redirecting) return;

    if (!configured) {
      setError('Layanan CBT belum siap atau belum dikonfigurasi oleh Administrator.');
      setErrorCode('SERVICE_UNCONFIGURED');
      return;
    }

    if (!online) {
      setError('Perangkat sedang offline. Sambungkan koneksi internet lalu coba lagi.');
      setErrorCode('OFFLINE');
      return;
    }

    if (lockoutSeconds > 0) {
      setError(
        `Akses masuk ditahan sementara. Silakan tunggu ${formatLockoutCountdown(lockoutSeconds)} sebelum mencoba kembali.`
      );
      setErrorCode('RATE_LIMITED');
      return;
    }

    const validation = validateCbtLoginFormInput({ username, password });
    if (!validation.valid) {
      setFieldErrors(validation.errors);
      setError(validation.summaryError);
      setErrorCode('INVALID_INPUT');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setFieldErrors({});
    setError(null);
    setErrorCode(null);
    setSessionExpiredNotice(null);

    try {
      const captchaPayload = requiresCaptcha ? await captcha.executeCaptcha() : undefined;
      const res = await fetch('/api/cbt/student/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: validation.normalizedUsername,
          password,
          ...(captchaPayload ? { captcha: captchaPayload } : {}),
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | (CbtAuthSubmitResponse & {
            requiresCaptcha?: boolean;
            turnstileUnavailable?: boolean;
          })
        | null;

      if (!res.ok) {
        if (json?.requiresCaptcha) setRequiresCaptcha(true);
        if (json?.turnstileUnavailable) captcha.forceLocalFallback();
        if (res.status === 429 && (json?.remainingLockSeconds ?? 0) > 0) {
          setLockoutSeconds(json?.remainingLockSeconds ?? 0);
          setRemainingAttempts(0);
        } else if (typeof json?.remainingAttempts === 'number') {
          setRemainingAttempts(json.remainingAttempts);
        }

        setErrorCode(json?.code || null);
        setError(resolveCbtLoginErrorMessage(res.status, json));
        return;
      }

      safeWriteLastCbtUsername(validation.normalizedUsername, rememberMe);
      setRemainingAttempts(null);
      setPassword('');
      setShowPassword(false);
      setLoginSuccess(true);
      setRedirecting(true);
      router.replace(safeNextPath);
    } catch {
      setError('Tidak dapat terhubung ke server. Periksa koneksi internet Anda.');
      setErrorCode('NETWORK_ERROR');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const showStaffHint = looksLikeStaffEmail(username);
  const canRenderLogo = Boolean(branding.logo_url && failedLogoUrl !== branding.logo_url);
  const isLockedOut = lockoutSeconds > 0;
  const submitDisabled = submitting || redirecting || !online || !configured || isLockedOut;

  return (
    <div className="min-h-dvh flex flex-col lg:grid lg:grid-cols-12 bg-slate-50 overflow-x-clip">
      {/* Compact Header Mobile & Tablet */}
      <header className="lg:hidden bg-gradient-to-r from-emerald-900 via-emerald-800 to-teal-950 text-white px-4 py-3.5 border-b border-emerald-950/30">
        <div className="max-w-md mx-auto flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center overflow-hidden shrink-0">
              {canRenderLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={branding.logo_url!}
                  alt={`Logo ${branding.app_title}`}
                  onError={() => setFailedLogoUrl(branding.logo_url)}
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <Laptop className="w-4 h-4 text-emerald-200" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold tracking-tight truncate">{branding.app_title}</p>
              <p className="text-[11px] text-emerald-100/85 truncate">
                {branding.institution_name || branding.app_subtitle}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
                online
                  ? 'bg-emerald-500/20 border-emerald-300/30 text-emerald-100'
                  : 'bg-rose-500/25 border-rose-300/40 text-rose-100'
              }`}
            >
              {online ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              <span>{online ? 'Online' : 'Offline'}</span>
            </span>
            {clockText && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 font-mono tabular-nums text-[11px]">
                <Clock className="w-3 h-3" /> {clockText}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Panel Branding Kiri (Desktop) */}
      <aside className="hidden lg:flex lg:col-span-6 bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-950 text-white p-10 xl:p-12 flex-col justify-between min-w-0">
        <div className="flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center overflow-hidden shrink-0">
              {canRenderLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={branding.logo_url!}
                  alt={`Logo ${branding.app_title}`}
                  onError={() => setFailedLogoUrl(branding.logo_url)}
                  className="w-full h-full object-contain p-1"
                />
              ) : (
                <Laptop className="w-5 h-5 text-emerald-200" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold tracking-tight truncate">{branding.app_title}</p>
              <p className="text-[11px] text-emerald-200/90 truncate">
                {branding.institution_name || branding.app_subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs shrink-0">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
                online
                  ? 'bg-emerald-500/20 border-emerald-300/30 text-emerald-100'
                  : 'bg-rose-500/25 border-rose-300/40 text-rose-100'
              }`}
            >
              {online ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {online ? 'Online' : 'Offline'}
            </span>
            {clockText && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 font-mono tabular-nums text-[11px]">
                <Clock className="w-3 h-3" /> {clockText}
              </span>
            )}
          </div>
        </div>

        <div className="my-8 space-y-5">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold text-emerald-100">
            Khusus Peserta Didik (Siswa)
          </span>
          <h1 className="text-3xl font-extrabold leading-tight tracking-tight">
            Portal Ujian Berbasis Komputer yang Cepat, Aman, &amp; Terintegrasi.
          </h1>
          <p className="text-sm text-emerald-100/85 leading-relaxed max-w-lg">
            Masuk menggunakan <strong>Username</strong> dan <strong>Password</strong> yang tertera pada{' '}
            <em>Kartu Peserta Ujian CBT</em> dari operator sekolah
            {allowQrLogin ? ', atau pindai QR Code pada kartu ujian cetak Anda' : ''}. Jawaban
            tersimpan otomatis setiap saat.
          </p>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3 pt-1 text-xs text-emerald-100/95">
            <div className="flex items-center gap-2.5 bg-white/10 border border-white/10 rounded-xl p-3">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>Autosave &amp; cadangan lokal anti putus sinyal</span>
            </div>
            <div className="flex items-center gap-2.5 bg-white/10 border border-white/10 rounded-xl p-3">
              {allowQrLogin ? (
                <QrCode className="w-4 h-4 text-emerald-300 shrink-0" />
              ) : (
                <Lock className="w-4 h-4 text-emerald-300 shrink-0" />
              )}
              <span>
                {allowQrLogin
                  ? 'Scan QR kartu cetak dengan konfirmasi 1-klik'
                  : 'Kunci sesi tunggal (1 perangkat aktif)'}
              </span>
            </div>
          </div>
        </div>

        <div className="text-xs text-emerald-200/80 flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-white/10">
          <span>Guru / Pengawas / Operator?</span>
          <Link
            href="/login"
            className="text-white font-semibold underline underline-offset-4 hover:text-emerald-200 inline-flex items-center gap-1"
          >
            <span>Login melalui Portal Utama SiM-M</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </aside>

      {/* Panel Form Login Kanan */}
      <main className="flex-1 lg:col-span-6 bg-slate-50 flex flex-col items-center justify-center px-4 py-6 sm:p-8 lg:p-10 min-w-0">
        <div className="w-full max-w-md space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm p-5 sm:p-8 space-y-5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-[11px] font-bold text-emerald-800">
                  Peserta Ujian CBT
                </span>
                {checkingSession && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    <span>Memeriksa sesi...</span>
                  </span>
                )}
              </div>
              <h2 className="text-xl font-extrabold text-slate-900 tracking-tight">
                Masuk Peserta CBT
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Masukkan kredensial pada Kartu Peserta Ujian Anda.
              </p>
            </div>

            {!configured && (
              <div
                role="alert"
                className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>
                  Layanan CBT belum dikonfigurasi oleh Administrator. Silakan hubungi operator atau pengawas ruang.
                </span>
              </div>
            )}

            {!online && (
              <div
                role="alert"
                className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 flex items-start gap-2.5"
              >
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>
                  Koneksi internet terputus. Pastikan perangkat terhubung ke Wi-Fi/jaringan sekolah untuk masuk ke ruang ujian.
                </span>
              </div>
            )}

            {sessionExpiredNotice && !error && !loginSuccess && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5 text-xs text-amber-900 flex items-start gap-2.5"
              >
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <span>{sessionExpiredNotice}</span>
              </div>
            )}

            {prefilledFromQr && !error && !loginSuccess && (
              <div
                role="status"
                className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-3 text-xs text-emerald-900 flex items-center gap-2"
              >
                <QrCode className="w-4 h-4 shrink-0 text-emerald-700" />
                <span>
                  Username terisi otomatis dari QR Kartu Peserta. Silakan masukkan password CBT Anda.
                </span>
              </div>
            )}

            {loginSuccess && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 flex items-center gap-2.5"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                <span>Login berhasil. Mengalihkan ke ruang ujian CBT...</span>
              </div>
            )}

            {isLockedOut && (
              <div
                role="alert"
                aria-live="polite"
                className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-900 flex items-start gap-2.5"
              >
                <Lock className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <div className="space-y-1">
                  <p className="font-bold">Akses Login Ditahan Sementara</p>
                  <p className="leading-relaxed">
                    Terlalu banyak percobaan gagal. Coba lagi dalam{' '}
                    <span className="font-mono font-bold tabular-nums">
                      {formatLockoutCountdown(lockoutSeconds)}
                    </span>
                    .
                  </p>
                </div>
              </div>
            )}

            {error && !isLockedOut && (
              <div
                role="alert"
                aria-live="polite"
                className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 space-y-2"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <div className="space-y-1 min-w-0">
                    <p className="leading-relaxed">{error}</p>
                    {typeof remainingAttempts === 'number' && remainingAttempts > 0 && remainingAttempts <= 2 && (
                      <p className="text-[11px] font-semibold text-rose-700">
                        Sisa percobaan sebelum dikunci sementara: {remainingAttempts} kali.
                      </p>
                    )}
                  </div>
                </div>
                {errorCode === 'SESSION_CONFLICT' && (
                  <button
                    type="button"
                    onClick={() => openHelpModal('single-session')}
                    className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-900 underline underline-offset-2 hover:text-rose-700"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    Lihat Panduan Reset Login
                  </button>
                )}
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="cbt-username"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Username Peserta
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="cbt-username"
                    name="username"
                    type="text"
                    required
                    maxLength={CBT_LOGIN_USERNAME_MAX_LENGTH}
                    autoComplete="username"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={redirecting}
                    aria-invalid={Boolean(fieldErrors.username)}
                    aria-describedby={fieldErrors.username ? 'cbt-username-error' : undefined}
                    value={username}
                    onChange={(e) => handleUsernameChange(e.target.value)}
                    placeholder="Contoh: S-0091234567"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 pl-10 pr-3.5 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50"
                  />
                </div>
                {fieldErrors.username && (
                  <p id="cbt-username-error" className="mt-1.5 text-[11px] font-medium text-rose-700">
                    {fieldErrors.username}
                  </p>
                )}
                {showStaffHint && (
                  <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3 py-2 text-[11px] text-amber-900 flex items-start justify-between gap-2">
                    <span className="leading-relaxed">
                      Format email terdeteksi. Halaman ini khusus <strong>Siswa</strong>. Guru/Pengawas/Operator masuk melalui{' '}
                      <Link href="/login" className="font-bold text-emerald-800 underline">
                        /login
                      </Link>
                      .
                    </span>
                    <button
                      type="button"
                      onClick={() => openHelpModal('staff-role')}
                      className="shrink-0 font-bold text-amber-900 underline underline-offset-2"
                    >
                      Info
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="cbt-password"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Password CBT
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={passwordInputRef}
                    id="cbt-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    maxLength={CBT_LOGIN_PASSWORD_MAX_LENGTH}
                    autoComplete="current-password"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={redirecting}
                    aria-invalid={Boolean(fieldErrors.password)}
                    aria-describedby={fieldErrors.password ? 'cbt-password-error' : undefined}
                    value={password}
                    onChange={(e) => handlePasswordChange(e.target.value)}
                    onKeyDown={handlePasswordKey}
                    onKeyUp={handlePasswordKey}
                    onBlur={() => setCapsLockOn(false)}
                    placeholder="Masukkan password dari kartu ujian"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 pl-10 pr-12 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                    aria-pressed={showPassword}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {fieldErrors.password && (
                  <p id="cbt-password-error" className="mt-1.5 text-[11px] font-medium text-rose-700">
                    {fieldErrors.password}
                  </p>
                )}
                {capsLockOn && (
                  <p className="mt-1.5 text-[11px] font-semibold text-amber-700 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> Caps Lock sedang aktif.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 min-h-[36px] text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Ingat Username</span>
                </label>
                <button
                  type="button"
                  onClick={() => openHelpModal('general')}
                  className="min-h-[36px] px-2 -mr-2 rounded-lg inline-flex items-center gap-1.5 text-emerald-700 hover:bg-emerald-50 font-semibold transition-colors"
                >
                  <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>Butuh Bantuan?</span>
                </button>
              </div>

              <button
                type="submit"
                disabled={submitDisabled}
                aria-busy={submitting || redirecting}
                data-loading={submitting || redirecting ? 'true' : undefined}
                className="w-full min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-xs transition inline-flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {(submitting || redirecting) && <Loader2 className="w-4 h-4 animate-spin" />}
                {redirecting
                  ? 'Mengalihkan ke Ruang Ujian...'
                  : submitting
                  ? 'Memverifikasi Akun...'
                  : isLockedOut
                  ? `Tunggu ${formatLockoutCountdown(lockoutSeconds)}`
                  : !online
                  ? 'Perangkat Sedang Offline'
                  : 'Masuk ke Ruang Ujian CBT'}
              </button>
              <SmartCaptchaBadge captcha={captcha} className="pt-0.5" />
            </form>

            {allowQrLogin && configured && (
              <div className="space-y-3 pt-1">
                <div className="relative flex items-center justify-center">
                  <div className="border-t border-slate-200 w-full" />
                  <span className="bg-white px-3 text-[11px] font-medium text-slate-400">
                    atau
                  </span>
                  <div className="border-t border-slate-200 w-full" />
                </div>
                <button
                  type="button"
                  onClick={openQrScannerModal}
                  disabled={!online || isLockedOut || submitting || redirecting}
                  className="w-full min-h-[44px] rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-800 text-xs font-bold transition inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <QrCode className="w-4 h-4 shrink-0 text-emerald-700" />
                  <span>Masuk dengan Scan QR Kartu</span>
                </button>
              </div>
            )}
          </div>

          {/* Footer ringkas khusus mobile & tablet */}
          <div className="lg:hidden space-y-2.5 text-center px-1">
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Autosave aktif
              </span>
              <span className="inline-flex items-center gap-1">
                <Lock className="w-3.5 h-3.5 text-emerald-600" /> 1 perangkat aktif
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Guru / Pengawas / Operator?{' '}
              <Link
                href="/login"
                className="font-semibold text-emerald-700 underline underline-offset-4 hover:text-emerald-800"
              >
                Masuk via Portal Utama SiM-M →
              </Link>
            </p>
          </div>
        </div>
      </main>

      <CbtLoginHelpModal
        open={helpOpen}
        focusTopic={helpTopic}
        allowQrLogin={allowQrLogin}
        onClose={closeHelpModal}
      />

      <CbtQrLoginModal
        open={qrModalOpen}
        online={online}
        initialQrToken={qrInitialToken}
        onClose={closeQrModal}
        onLoginSuccess={handleQrLoginSuccess}
        onLegacyUsernameDetected={handleQrLegacyUsername}
        onSessionConflictHelp={handleQrSessionConflictHelp}
        onRateLimited={handleQrRateLimited}
        onQrLoginDisabled={handleQrLoginDisabled}
      />

      <SmartCaptchaMount captcha={captcha} />
    </div>
  );
}
