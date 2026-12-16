'use client';

import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useToast } from '@/components/providers/toast-provider';
import { ArrowLeft } from 'lucide-react';
import { isSupabaseConfigured } from '@/lib/supabase/client';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import {
  SmartCaptchaBadge,
  SmartCaptchaMount,
  useSmartCaptcha,
} from '@/components/security/smart-captcha';
import { LoginCardSkeleton, LoginFormView } from '@/components/auth/login/login-form-view';
import { DuplicateEmailModal, LoginWarningModal } from '@/components/auth/login/login-modals';
import {
  ACCOUNT_STATUS_MESSAGES,
  getCurrentWibTime,
  getSafeRedirectPath,
  isValidEmailFormat,
  postAuthJson,
  type AuthMode,
  type DuplicateEmailModalState,
  type LoginStatusResponse,
  type LoginWarningModalState,
  type StatusMessage,
} from '@/components/auth/login/types';

function LoginCardContent() {
  const searchParams = useSearchParams();
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpVerifyFailed, setOtpVerifyFailed] = useState(false);
  const [otpErrorNonce, setOtpErrorNonce] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [duplicateEmailModal, setDuplicateEmailModal] = useState<DuplicateEmailModalState | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [loginWarningModal, setLoginWarningModal] = useState<LoginWarningModalState | null>(null);
  const globalToast = useToast();
  const shownUrlStatusRef = useRef<string | null>(null);

  const setMessage = useCallback(
    (next: StatusMessage | null) => {
      if (!next) return;
      if (next.type === 'error') {
        globalToast.error(next.text);
      } else {
        globalToast.success(next.text);
      }
    },
    [globalToast]
  );

  const captcha = useSmartCaptcha(true, {
    action: mode === 'register' ? 'register_otp' : 'login',
  });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/auth/login', { cache: 'no-store', signal: controller.signal })
      .then((res) => res.json().catch(() => null))
      .then((data: LoginStatusResponse | null) => {
        if (controller.signal.aborted || !data) return;
        if (data.isLocked && data.remainingLockSeconds) {
          setLockoutSeconds(data.remainingLockSeconds);
        }
      })
      .catch(() => {});
    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const statusParam = searchParams.get('account_status') || '';
  const urlStatusText = ACCOUNT_STATUS_MESSAGES[statusParam] || null;
  const isBusy = loading || otpSending || otpVerifying;

  useEffect(() => {
    if (!urlStatusText || shownUrlStatusRef.current === urlStatusText) return;
    shownUrlStatusRef.current = urlStatusText;
    globalToast.error(urlStatusText);
  }, [urlStatusText, globalToast]);

  const closeDuplicateEmailModal = useCallback(() => setDuplicateEmailModal(null), []);
  const closeLoginWarningModal = useCallback(() => setLoginWarningModal(null), []);

  function resetOtpState() {
    setOtpCode('');
    setOtpSent(false);
    setOtpVerified(false);
    setOtpVerifyFailed(false);
    setOtpErrorNonce(0);
    setResendCooldown(0);
  }

  function switchMode(nextMode: AuthMode) {
    if (isBusy || nextMode === mode) return;
    setMode(nextMode);
    setPassword('');
    setConfirmPassword('');
    setMessage(null);
  }

  function handleEmailChange(value: string) {
    setEmail(value);
    if (otpSent || otpVerified || otpCode) {
      resetOtpState();
    }
  }

  function handleSwitchToLoginFromDuplicateModal() {
    setDuplicateEmailModal(null);
    setMode('login');
    setPassword('');
    setConfirmPassword('');
    resetOtpState();
    setMessage(null);
    setUrlStatusDismissed(true);
  }

  async function handleSendRegisterOtp(isResend = false) {
    if (otpSending || loading) return;
    setMessage(null);
    setUrlStatusDismissed(true);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setMessage({ type: 'error', text: 'Masukkan alamat email terlebih dahulu.' });
      return;
    }
    if (!isValidEmailFormat(trimmedEmail)) {
      setMessage({ type: 'error', text: 'Format alamat email tidak valid.' });
      return;
    }

    setOtpSending(true);
    try {
      const captchaPayload = await captcha.executeCaptcha();
      const { ok, status, data } = await postAuthJson<{
        turnstileUnavailable?: boolean;
        code?: string;
        email?: string;
        accountStatus?: string;
        error?: string;
        message?: string;
      }>('/api/auth/register/send-otp', {
        email: trimmedEmail,
        fullName: fullName.trim(),
        captcha: captchaPayload,
      });
      if (!ok) {
        if (data.turnstileUnavailable) captcha.forceLocalFallback();
        if (status === 409 || data.code === 'EMAIL_ALREADY_REGISTERED') {
          setDuplicateEmailModal({
            email: data.email || trimmedEmail,
            accountStatus: data.accountStatus || 'AKTIF',
          });
          return;
        }
        setMessage({ type: 'error', text: data.error || 'Gagal mengirim kode OTP.' });
        return;
      }
      setOtpSent(true);
      setOtpVerified(false);
      setOtpVerifyFailed(false);
      setOtpCode('');
      setResendCooldown(60);
      setMessage({
        type: 'success',
        text: isResend
          ? `Kode OTP baru 6 digit telah dikirim ulang ke ${trimmedEmail}.`
          : data.message || 'Kode OTP 6 digit telah dikirim ke email Anda.',
      });
    } catch (err) {
      setMessage({
        type: 'error',
        text:
          err instanceof Error && err.message
            ? err.message
            : 'Terjadi kesalahan jaringan saat mengirim OTP.',
      });
    } finally {
      setOtpSending(false);
    }
  }

  async function handleVerifyRegisterOtp(overrideCode?: string) {
    if (otpVerifying || otpVerified || loading) return;
    setMessage(null);
    setOtpVerifyFailed(false);
    setUrlStatusDismissed(true);
    const trimmedEmail = email.trim();
    const trimmedOtp = (overrideCode ?? otpCode).trim();
    if (!isValidEmailFormat(trimmedEmail)) {
      setMessage({ type: 'error', text: 'Format alamat email tidak valid.' });
      return;
    }
    if (trimmedOtp.length !== 6) {
      setOtpVerifyFailed(true);
      setOtpErrorNonce((n) => n + 1);
      setMessage({ type: 'error', text: 'Masukkan 6 digit kode OTP yang dikirim ke email Anda.' });
      return;
    }

    setOtpVerifying(true);
    try {
      const { ok, data } = await postAuthJson<{ error?: string; message?: string }>(
        '/api/auth/register/verify-otp',
        { email: trimmedEmail, otpCode: trimmedOtp }
      );
      if (!ok) {
        setOtpVerifyFailed(true);
        setOtpErrorNonce((n) => n + 1);
        setMessage({ type: 'error', text: data.error || 'Kode OTP tidak valid.' });
        return;
      }
      setOtpVerified(true);
      setOtpVerifyFailed(false);
      setMessage({
        type: 'success',
        text: data.message || 'Email terverifikasi! Sekarang Anda dapat klik "Buat Akun".',
      });
    } catch {
      setOtpVerifyFailed(true);
      setOtpErrorNonce((n) => n + 1);
      setMessage({ type: 'error', text: 'Terjadi kesalahan jaringan saat memverifikasi OTP.' });
    } finally {
      setOtpVerifying(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (loading || otpSending || otpVerifying) return;
    if (mode === 'login' && lockoutSeconds > 0) return;
    setMessage(null);

    const trimmedEmail = email.trim();
    if (!isValidEmailFormat(trimmedEmail)) {
      setMessage({ type: 'error', text: 'Masukkan alamat email yang valid.' });
      return;
    }
    if (!isSupabaseConfigured()) {
      setMessage({ type: 'error', text: 'Layanan autentikasi sedang tidak tersedia.' });
      return;
    }

    if (mode === 'register') {
      const trimmedName = fullName.trim();
      if (trimmedName.length < 2) {
        setMessage({ type: 'error', text: 'Nama lengkap minimal 2 karakter.' });
        return;
      }
      if (!otpVerified) {
        setMessage({
          type: 'error',
          text: 'Silakan verifikasi alamat email Anda dengan kode OTP terlebih dahulu sebelum membuat akun.',
        });
        return;
      }
      const policy = validatePasswordStrength(password, trimmedName);
      if (!policy.isValid) {
        setMessage({ type: 'error', text: `Kata sandi belum memenuhi syarat: ${policy.errors[0]}` });
        return;
      }
      if (password !== confirmPassword) {
        setMessage({ type: 'error', text: 'Konfirmasi kata sandi tidak cocok.' });
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        const captchaPayload = await captcha.executeCaptcha();
        const { ok, data } = await postAuthJson<{
          requireCaptcha?: boolean;
          turnstileUnavailable?: boolean;
          isLocked?: boolean;
          remainingLockSeconds?: number;
          showLockWarningModal?: boolean;
          failedAttempts?: number;
          maxAttempts?: number;
          remainingAttempts?: number;
          error?: string;
        }>('/api/auth/login', {
          email: trimmedEmail,
          password,
          ...(captchaPayload ? { captcha: captchaPayload } : {}),
        });
        if (!ok) {
          if (data.turnstileUnavailable) captcha.forceLocalFallback();
          if (data.isLocked && data.remainingLockSeconds) {
            setLockoutSeconds(Number(data.remainingLockSeconds) || 900);
            setLoginWarningModal(null);
          } else if (data.showLockWarningModal) {
            setLoginWarningModal({
              email: trimmedEmail,
              failedAttempts: Number(data.failedAttempts) || 3,
              maxAttempts: Number(data.maxAttempts) || 5,
              remainingAttempts: Number(data.remainingAttempts) || 2,
              detectedAtWib: getCurrentWibTime(),
            });
          }
          setMessage({ type: 'error', text: data.error || 'Gagal masuk. Silakan coba lagi.' });
        } else {
          globalToast.success('Login berhasil! Mengarahkan ke Portal...', {
            persistOnNavigate: true,
          });
          window.location.assign(getSafeRedirectPath(searchParams.get('next')));
          return;
        }
      } else {
        const { ok, data } = await postAuthJson<{ error?: string; message?: string }>(
          '/api/auth/register/confirm',
          { fullName: fullName.trim(), email: trimmedEmail, password }
        );
        if (!ok) {
          setMessage({ type: 'error', text: data.error || 'Gagal membuat akun.' });
        } else {
          setPassword('');
          setConfirmPassword('');
          resetOtpState();
          setMessage({
            type: 'success',
            text:
              data.message ||
              'Pendaftaran akun berhasil! Email Anda telah terverifikasi dan akun menunggu persetujuan Admin.',
          });
        }
      }
    } catch (err) {
      setMessage({
        type: 'error',
        text:
          err instanceof Error && err.message
            ? err.message
            : 'Terjadi kesalahan jaringan. Silakan coba lagi.',
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <LoginFormView
        mode={mode}
        email={email}
        password={password}
        confirmPassword={confirmPassword}
        fullName={fullName}
        loading={loading}
        isBusy={isBusy}
        otpCode={otpCode}
        otpSent={otpSent}
        otpVerified={otpVerified}
        otpSending={otpSending}
        otpVerifying={otpVerifying}
        otpVerifyFailed={otpVerifyFailed}
        otpErrorNonce={otpErrorNonce}
        resendCooldown={resendCooldown}
        lockoutSeconds={lockoutSeconds}
        activeMessage={null}
        onSwitchMode={switchMode}
        onFullNameChange={setFullName}
        onEmailChange={handleEmailChange}
        onPasswordChange={setPassword}
        onConfirmPasswordChange={setConfirmPassword}
        onOtpCodeChange={(val) => {
          setOtpCode(val);
          if (val.length > 0 && otpVerifyFailed) setOtpVerifyFailed(false);
        }}
        onAutoResetOtp={() => setOtpCode('')}
        onSendRegisterOtp={handleSendRegisterOtp}
        onVerifyRegisterOtp={handleVerifyRegisterOtp}
        onSubmit={handleSubmit}
      />

      {duplicateEmailModal && (
        <DuplicateEmailModal
          modal={duplicateEmailModal}
          onClose={closeDuplicateEmailModal}
          onSwitchToLogin={handleSwitchToLoginFromDuplicateModal}
        />
      )}

      {loginWarningModal && (
        <LoginWarningModal modal={loginWarningModal} onClose={closeLoginWarningModal} />
      )}

      <SmartCaptchaBadge captcha={captcha} className="pt-1" />

      <SmartCaptchaMount captcha={captcha} />
    </>
  );
}

export default function LoginPage() {
  return (
    <div className="min-h-dvh simms-ambient flex flex-col items-center p-4 sm:p-6 overflow-x-clip">
      <div className="w-full max-w-md my-auto space-y-4 sm:space-y-5">
        <Link
          href="/"
          className="inline-flex items-center gap-2 min-h-[40px] text-sm font-medium text-slate-600 hover:text-emerald-700 bg-white/85 backdrop-blur px-3.5 py-2 rounded-xl border border-slate-200/80 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
        >
          <ArrowLeft className="w-4 h-4 shrink-0" />
          <span>Kembali ke Website Resmi</span>
        </Link>

        <Suspense fallback={<LoginCardSkeleton />}>
          <LoginCardContent />
        </Suspense>
      </div>
    </div>
  );
}
