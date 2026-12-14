'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  ShieldCheck,
  Store,
} from 'lucide-react';

type BusyAction = null | 'send_otp' | 'verify_otp' | 'register';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OTP_VALID_SECONDS = 300;
const RESEND_COOLDOWN_SECONDS = 60;

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export default function KoperasiRegisterPage() {
  const router = useRouter();
  const [step, setStep] = useState<'form' | 'success'>('form');
  const [koperasiName, setKoperasiName] = useState('Koperasi Madrasah');
  const [checkingSession, setCheckingSession] = useState(true);

  const [email, setEmail] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpId, setOtpId] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [devCode, setDevCode] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);

  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [memberCode, setMemberCode] = useState('');

  const submittingRef = useRef(false);

  // Periksa sesi aktif Koperasi (redirect jika sudah login) & muat nama Koperasi
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch('/api/koperasi/auth/me', { cache: 'no-store', signal: controller.signal })
        .then((res) => (res.ok ? parseJsonSafe<{ authenticated?: boolean; branding?: { nama_koperasi?: string } }>(res) : null))
        .then((payload) => {
          if (controller.signal.aborted || !payload) return;
          if (payload.authenticated) {
            router.replace('/koperasi/dashboard');
            return;
          }
          if (payload.branding?.nama_koperasi?.trim()) {
            setKoperasiName(payload.branding.nama_koperasi.trim());
          }
        })
        .catch(() => {
          // Abaikan error pengecekan sesi awal
        })
        .finally(() => {
          if (!controller.signal.aborted) {
            setCheckingSession(false);
          }
        });
    }, 0);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [router]);

  // Timer hitung mundur masa berlaku OTP & cooldown kirim ulang
  useEffect(() => {
    if (countdown <= 0 && resendCooldown <= 0) return;
    const t = window.setInterval(() => {
      setCountdown((c) => Math.max(0, c - 1));
      setResendCooldown((c) => Math.max(0, c - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [countdown, resendCooldown]);

  const passwordChecks = useMemo(
    () => [
      { key: 'len', label: 'Min. 10 karakter', ok: password.length >= 10 },
      { key: 'upper', label: 'Huruf besar (A-Z)', ok: /[A-Z]/.test(password) },
      { key: 'lower', label: 'Huruf kecil (a-z)', ok: /[a-z]/.test(password) },
      { key: 'num', label: 'Angka (0-9)', ok: /[0-9]/.test(password) },
      { key: 'sym', label: 'Simbol khusus', ok: /[^A-Za-z0-9]/.test(password) },
    ],
    [password]
  );

  const isPasswordStrong = passwordChecks.every((c) => c.ok);
  const normalizedEmail = email.trim().toLowerCase();
  const isEmailValid = EMAIL_PATTERN.test(normalizedEmail);
  const isBusy = busyAction !== null;

  const handleEmailChange = (value: string) => {
    setEmail(value);
    if (otpSent && !otpId) {
      setOtpSent(false);
      setOtpCode('');
      setCountdown(0);
      setResendCooldown(0);
      setDevCode(null);
      setInfo(null);
    }
  };

  const sendOtp = async () => {
    if (submittingRef.current || otpId || resendCooldown > 0) return;
    if (!isEmailValid) {
      setError('Masukkan alamat email yang valid sebelum mengirim OTP.');
      return;
    }

    submittingRef.current = true;
    setBusyAction('send_otp');
    setError(null);
    setInfo(null);
    setDevCode(null);

    try {
      const res = await fetch('/api/koperasi/auth/register-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SEND', email: normalizedEmail }),
      });
      const data = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string; devCode?: string }>(res);
      if (!res.ok || !data) {
        setError(data?.error || 'Gagal mengirim OTP. Silakan coba lagi.');
        return;
      }
      setOtpSent(true);
      setOtpCode('');
      setCountdown(OTP_VALID_SECONDS);
      setResendCooldown(RESEND_COOLDOWN_SECONDS);
      setInfo(data.message || 'Kode OTP 6 digit telah dikirim ke email Anda.');
      if (data.devCode) setDevCode(String(data.devCode));
    } catch {
      setError('Gagal terhubung ke server saat mengirim OTP. Periksa koneksi Anda.');
    } finally {
      submittingRef.current = false;
      setBusyAction(null);
    }
  };

  const verifyOtp = async () => {
    if (submittingRef.current || otpId) return;
    if (!isEmailValid) {
      setError('Alamat email tidak valid.');
      return;
    }
    if (otpCode.length !== 6) {
      setError('Masukkan 6 digit kode OTP terlebih dahulu.');
      return;
    }

    submittingRef.current = true;
    setBusyAction('verify_otp');
    setError(null);

    try {
      const res = await fetch('/api/koperasi/auth/register-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'VERIFY', email: normalizedEmail, code: otpCode }),
      });
      const data = await parseJsonSafe<{ ok?: boolean; otpId?: string; error?: string }>(res);
      if (!res.ok || !data?.otpId) {
        setError(data?.error || 'Kode OTP salah atau kedaluwarsa.');
        return;
      }
      setOtpId(data.otpId);
      setDevCode(null);
      setCountdown(0);
      setResendCooldown(0);
      setInfo('Email terverifikasi! Lanjutkan mengisi biodata pendaftaran.');
    } catch {
      setError('Gagal terhubung ke server saat memverifikasi OTP.');
    } finally {
      submittingRef.current = false;
      setBusyAction(null);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;

    if (!otpId) {
      setError('Verifikasi OTP email terlebih dahulu.');
      return;
    }
    if (fullName.trim().length < 3) {
      setError('Nama lengkap minimal 3 karakter.');
      return;
    }
    const cleanPhone = phone.trim();
    if (cleanPhone.replace(/\D/g, '').length < 9) {
      setError('Nomor HP / WhatsApp minimal 9 digit angka.');
      return;
    }
    if (!isPasswordStrong) {
      setError(
        'Kata sandi belum memenuhi syarat (minimal 10 karakter, huruf besar, huruf kecil, angka, dan simbol khusus).'
      );
      return;
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }

    submittingRef.current = true;
    setBusyAction('register');
    setError(null);

    try {
      const res = await fetch('/api/koperasi/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: normalizedEmail,
          otpId,
          fullName: fullName.trim(),
          phone: cleanPhone,
          password,
        }),
      });
      const data = await parseJsonSafe<{ ok?: boolean; memberCode?: string; error?: string }>(res);
      if (!res.ok || !data) {
        setError(data?.error || 'Pendaftaran gagal. Silakan periksa data Anda.');
        return;
      }
      setMemberCode(data.memberCode || '');
      setStep('success');
    } catch {
      setError('Gagal terhubung ke server saat memproses pendaftaran.');
    } finally {
      submittingRef.current = false;
      setBusyAction(null);
    }
  };

  if (step === 'success') {
    return (
      <div className="min-h-screen w-full overflow-x-clip bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 text-center shadow-lg space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Pendaftaran Berhasil!</h1>
          <p className="text-sm text-slate-600 leading-relaxed break-words">
            Akun Masyarakat Anda (<b>{normalizedEmail}</b>) telah tercatat di <b>{koperasiName}</b> dengan ID Anggota{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs font-semibold text-slate-800">
              {memberCode || '-'}
            </code>{' '}
            dan berstatus <b>Menunggu Persetujuan Admin Koperasi</b>.
          </p>
          <p className="text-xs text-slate-500 leading-relaxed">
            Setelah Admin Koperasi mengaktifkan akun Anda, notifikasi email akan dikirim dan Anda dapat langsung masuk.
          </p>
          <div className="flex flex-wrap justify-center gap-2.5 pt-3">
            <Link
              href="/koperasi/login"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
            >
              Ke Halaman Login
            </Link>
            <Link
              href="/koperasi"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
            >
              Kembali ke Beranda
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-slate-50 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-5 sm:p-8 shadow-xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/koperasi/login"
            className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg transition"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Kembali ke Login</span>
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
            <Store className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{koperasiName}</span>
          </span>
        </div>

        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Daftar Anggota Masyarakat
          </h1>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">
            Khusus masyarakat umum. Siswa, Guru, dan Orang Tua/Wali cukup langsung masuk menggunakan akun SiM-M.
          </p>
        </div>

        {checkingSession && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-600 flex items-center gap-2"
          >
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600 shrink-0" aria-hidden="true" />
            <span>Memeriksa status sesi...</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 flex items-start gap-2.5"
          >
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="leading-relaxed break-words">{error}</span>
          </div>
        )}

        {info && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 flex items-start gap-2.5"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span className="leading-relaxed break-words">
              {info}
              {devCode && <span className="ml-2 font-mono font-bold">[DEV OTP: {devCode}]</span>}
            </span>
          </div>
        )}

        {/* Step 1: Verifikasi Email OTP */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-3">
          <label
            htmlFor="koperasi-reg-email"
            className="block text-xs font-bold uppercase tracking-wide text-slate-600"
          >
            1. Verifikasi Email Aktif
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Mail
                className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                id="koperasi-reg-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                disabled={Boolean(otpId) || isBusy}
                value={email}
                onChange={(e) => handleEmailChange(e.target.value)}
                placeholder="email@aktif.com"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-600"
              />
            </div>
            {!otpId && (
              <button
                type="button"
                disabled={isBusy || !isEmailValid || resendCooldown > 0}
                onClick={() => void sendOtp()}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 shrink-0 transition"
              >
                {busyAction === 'send_otp' && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                )}
                <span>
                  {busyAction === 'send_otp'
                    ? 'Mengirim...'
                    : resendCooldown > 0
                      ? `Kirim Ulang (${resendCooldown}d)`
                      : otpSent
                        ? 'Kirim Ulang'
                        : 'Kirim OTP'}
                </span>
              </button>
            )}
          </div>

          {otpSent && !otpId && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                id="koperasi-reg-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                disabled={isBusy}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6 digit OTP"
                aria-label="Kode OTP 6 digit"
                className="w-full sm:w-40 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm tracking-widest text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
              />
              <button
                type="button"
                disabled={isBusy || otpCode.length !== 6}
                onClick={() => void verifyOtp()}
                className="inline-flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 transition"
              >
                {busyAction === 'verify_otp' && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                )}
                <span>{busyAction === 'verify_otp' ? 'Memverifikasi...' : 'Verifikasi OTP'}</span>
              </button>
              {countdown > 0 && (
                <span className="text-xs font-medium text-slate-500">
                  Berlaku {Math.floor(countdown / 60)}:{String(countdown % 60).padStart(2, '0')}
                </span>
              )}
            </div>
          )}

          {otpId && (
            <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Email terverifikasi — siap melengkapi biodata</span>
            </p>
          )}
        </div>

        {/* Step 2: Biodata & Password */}
        <form onSubmit={handleRegister} noValidate className="space-y-4">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-600">
            2. Biodata &amp; Kata Sandi Akun
          </p>

          <div>
            <label
              htmlFor="koperasi-reg-fullname"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Nama Lengkap
            </label>
            <input
              id="koperasi-reg-fullname"
              name="fullName"
              type="text"
              autoComplete="name"
              required
              disabled={isBusy}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nama lengkap sesuai identitas"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
            />
          </div>

          <div>
            <label
              htmlFor="koperasi-reg-phone"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Nomor HP / WhatsApp
            </label>
            <input
              id="koperasi-reg-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              disabled={isBusy}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="08xxxxxxxxxx"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="koperasi-reg-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Kata Sandi
              </label>
              <div className="relative">
                <input
                  id="koperasi-reg-password"
                  name="password"
                  type={showPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  minLength={10}
                  disabled={isBusy}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min. 10 karakter"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  aria-pressed={showPw}
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  {showPw ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="koperasi-reg-confirm-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Konfirmasi Kata Sandi
              </label>
              <div className="relative">
                <input
                  id="koperasi-reg-confirm-password"
                  name="confirmPassword"
                  type={showConfirmPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  disabled={isBusy}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setShowConfirmPw((v) => !v)}
                  aria-label={
                    showConfirmPw ? 'Sembunyikan konfirmasi kata sandi' : 'Tampilkan konfirmasi kata sandi'
                  }
                  aria-pressed={showConfirmPw}
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  {showConfirmPw ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Indikator Syarat Kata Sandi Real-time */}
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {passwordChecks.map((item) => (
              <span
                key={item.key}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium transition ${
                  item.ok
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-slate-100 text-slate-500 border border-slate-200'
                }`}
              >
                {item.ok && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                <span>{item.label}</span>
              </span>
            ))}
          </div>

          <button
            type="submit"
            disabled={isBusy || !otpId}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
          >
            {busyAction === 'register' && (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            <span>{busyAction === 'register' ? 'Mendaftarkan...' : 'Daftar Sekarang'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
