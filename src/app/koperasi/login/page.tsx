'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Store,
} from 'lucide-react';

interface KoperasiBranding {
  nama_koperasi: string;
  tagline: string;
  logo_url: string;
}

interface MeResponse {
  authenticated?: boolean;
  branding?: Partial<KoperasiBranding>;
}

type FeedbackNotice = {
  tone: 'error' | 'warning';
  message: string;
} | null;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function resolveSafeNextPath(rawNext: string | null): string {
  if (!rawNext) return '/koperasi/dashboard';
  const trimmed = rawNext.trim();
  if (
    trimmed.startsWith('/koperasi') &&
    !trimmed.startsWith('//') &&
    !trimmed.startsWith('/koperasi/login') &&
    !trimmed.startsWith('/koperasi/register')
  ) {
    return trimmed;
  }
  return '/koperasi/dashboard';
}

function resolveQueryNotice(errCode: string | null, expired: string | null): FeedbackNotice {
  if (expired === '1' || expired === 'true') {
    return {
      tone: 'warning',
      message: 'Sesi Koperasi Anda telah berakhir. Silakan masuk kembali untuk melanjutkan.',
    };
  }
  switch (errCode) {
    case 'forbidden':
      return {
        tone: 'error',
        message:
          'Akun Anda belum memiliki izin akses ke Modul Koperasi. Hubungi Operator atau Superadmin Madrasah.',
      };
    case 'db_unconfigured':
      return {
        tone: 'warning',
        message: 'Database Modul Koperasi (DB-5) belum dikonfigurasi oleh Administrator.',
      };
    case 'sync_failed':
      return {
        tone: 'error',
        message: 'Gagal menyinkronkan profil akun Anda ke Koperasi. Silakan coba masuk secara manual.',
      };
    case 'server_error':
      return {
        tone: 'error',
        message: 'Terjadi gangguan server saat masuk via SSO Portal. Silakan coba masuk secara manual.',
      };
    default:
      return null;
  }
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function KoperasiLoginContent() {
  const searchParams = useSearchParams();
  const errCode = searchParams.get('err');
  const expiredFlag = searchParams.get('expired');
  const loggedOutFlag = searchParams.get('logged_out');
  const nextPath = useMemo(() => resolveSafeNextPath(searchParams.get('next')), [searchParams]);
  const queryNotice = useMemo(
    () => resolveQueryNotice(errCode, expiredFlag),
    [errCode, expiredFlag]
  );

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [submitNotice, setSubmitNotice] = useState<FeedbackNotice>(null);
  const [branding, setBranding] = useState<KoperasiBranding>({
    nama_koperasi: 'Koperasi Madrasah',
    tagline:
      'Masuk menggunakan akun SiM-M Anda untuk berbelanja, memantau simpanan sukarela, cicilan 0%, dan poin loyalitas.',
    logo_url: '',
  });
  const [brokenLogo, setBrokenLogo] = useState(false);

  const submittingRef = useRef(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  const resetLoginForm = useCallback(() => {
    setEmail('');
    setPassword('');
    setShowPw(false);
    setSubmitNotice(null);
    formRef.current?.reset();
  }, []);

  // Reset form DOM saat halaman dimuat (termasuk setelah logout atau dipulihkan dari bfcache browser)
  useEffect(() => {
    formRef.current?.reset();

    if (loggedOutFlag === '1' || loggedOutFlag === 'true') {
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('logged_out');
        window.history.replaceState(null, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      } catch {
        // Abaikan jika replaceState gagal
      }
    }

    const handlePageShow = () => {
      resetLoginForm();
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, [loggedOutFlag, resetLoginForm]);

  // Periksa sesi aktif Koperasi & muat branding lembaga
  useEffect(() => {
    const controller = new AbortController();
    let navigating = false;

    fetch('/api/koperasi/auth/me', { cache: 'no-store', signal: controller.signal })
      .then((res) => (res.ok ? parseJsonSafe<MeResponse>(res) : null))
      .then((payload) => {
        if (controller.signal.aborted || !payload) return;
        if (payload.authenticated) {
          navigating = true;
          setRedirecting(true);
          window.location.replace(nextPath);
          return;
        }
        if (payload.branding) {
          setBranding((prev) => ({
            nama_koperasi: payload.branding?.nama_koperasi?.trim() || prev.nama_koperasi,
            tagline: payload.branding?.tagline?.trim() || prev.tagline,
            logo_url: payload.branding?.logo_url?.trim() || '',
          }));
        }
      })
      .catch(() => {
        // Abaikan jika gagal memuat branding/session check
      })
      .finally(() => {
        if (!controller.signal.aborted && !navigating) {
          setCheckingSession(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [nextPath]);

  const activeNotice = submitNotice ?? queryNotice;
  const isBusy = loading || redirecting;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || redirecting) return;

    const normalizedEmail = email.trim().toLowerCase();
    if (!EMAIL_PATTERN.test(normalizedEmail)) {
      setSubmitNotice({ tone: 'error', message: 'Masukkan alamat email yang valid.' });
      return;
    }
    if (!password) {
      setSubmitNotice({ tone: 'error', message: 'Kata sandi wajib diisi.' });
      return;
    }

    submittingRef.current = true;
    setLoading(true);
    setSubmitNotice(null);

    let succeeded = false;
    try {
      const res = await fetch('/api/koperasi/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password }),
      });

      const data = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
      if (!res.ok) {
        setSubmitNotice({
          tone: res.status === 429 ? 'warning' : 'error',
          message: data?.error || 'Gagal masuk ke Koperasi. Periksa kembali kredensial Anda.',
        });
        return;
      }

      succeeded = true;
      setRedirecting(true);
      resetLoginForm();
      window.location.replace(nextPath);
    } catch {
      setSubmitNotice({
        tone: 'error',
        message: 'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.',
      });
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setLoading(false);
      }
    }
  };

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-slate-50 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl grid md:grid-cols-2">
        {/* Branding Panel */}
        <div className="bg-gradient-to-br from-emerald-700 via-emerald-800 to-teal-900 p-6 sm:p-8 text-white flex flex-col justify-between">
          <div>
            {branding.logo_url && !brokenLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={branding.logo_url}
                alt={branding.nama_koperasi}
                onError={() => setBrokenLogo(true)}
                className="h-12 w-12 rounded-2xl object-cover bg-white/15 border border-white/25"
              />
            ) : (
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15">
                <Store className="h-6 w-6" aria-hidden="true" />
              </div>
            )}
            <h1 className="mt-5 text-2xl font-extrabold tracking-tight break-words">
              {branding.nama_koperasi}
            </h1>
            <p className="mt-2 text-sm text-emerald-100 leading-relaxed">{branding.tagline}</p>
          </div>
          <ul className="mt-8 space-y-3 text-xs text-emerald-100">
            <li className="flex items-start gap-2.5">
              <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Terintegrasi aman dengan akun terpusat SiM-M</span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Sesi login Koperasi terisolasi dari Portal Utama</span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Mendukung Tunai, QRIS, Transfer Bank &amp; Potong Saldo</span>
            </li>
          </ul>
        </div>

        {/* Form Panel */}
        <div className="p-6 sm:p-8">
          <Link
            href="/koperasi"
            className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg transition"
          >
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Kembali ke Katalog Koperasi</span>
          </Link>

          <h2 className="mt-3 text-2xl font-bold tracking-tight text-slate-900">
            Masuk ke Koperasi
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Gunakan email dan kata sandi akun SiM-M Anda.
          </p>

          {checkingSession && (
            <div
              role="status"
              aria-live="polite"
              className="mt-4 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-600 flex items-center gap-2"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600 shrink-0" aria-hidden="true" />
              <span>Memeriksa status sesi Koperasi...</span>
            </div>
          )}

          {activeNotice && (
            <div
              role="alert"
              className={`mt-4 rounded-xl border px-4 py-3 text-xs font-medium flex items-start gap-2.5 ${
                activeNotice.tone === 'warning'
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {activeNotice.tone === 'warning' ? (
                <Clock className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="h-4 w-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span className="leading-relaxed break-words">{activeNotice.message}</span>
            </div>
          )}

          <form ref={formRef} onSubmit={handleSubmit} autoComplete="off" noValidate className="mt-6 space-y-4">
            <div>
              <label
                htmlFor="koperasi-login-email"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Email
              </label>
              <div className="relative">
                <Mail
                  className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="koperasi-login-email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  required
                  disabled={isBusy}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@email.com"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="koperasi-login-password"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Kata Sandi
                </label>
                <Link
                  href="/reset-kata-sandi"
                  className="text-xs font-semibold text-emerald-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
                >
                  Lupa kata sandi?
                </Link>
              </div>
              <div className="relative">
                <Lock
                  className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="koperasi-login-password"
                  name="password"
                  type={showPw ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  disabled={isBusy}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan kata sandi"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-12 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => setShowPw((v) => !v)}
                  aria-label={showPw ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  aria-pressed={showPw}
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 disabled:opacity-50 transition"
                >
                  {showPw ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isBusy}
              className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
            >
              {isBusy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>
                {redirecting
                  ? 'Mengalihkan ke Dashboard...'
                  : loading
                    ? 'Memverifikasi...'
                    : 'Masuk ke Dashboard Koperasi'}
              </span>
            </button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-5 text-center text-xs text-slate-600">
            Masyarakat umum belum punya akun?{' '}
            <Link
              href="/koperasi/register"
              className="font-bold text-emerald-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
            >
              Daftar Sekarang
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function KoperasiLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
          <div className="flex items-center gap-2.5 rounded-2xl border border-slate-200 bg-white px-5 py-4 text-sm font-medium text-slate-600 shadow-xs">
            <Loader2 className="h-4 w-4 animate-spin text-emerald-600" aria-hidden="true" />
            <span>Memuat halaman login Koperasi...</span>
          </div>
        </div>
      }
    >
      <KoperasiLoginContent />
    </Suspense>
  );
}
