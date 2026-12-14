'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Eye,
  EyeOff,
  Home,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  SmartCaptchaBadge,
  SmartCaptchaMount,
  useSmartCaptcha,
} from '@/components/security/smart-captcha';
import { EvotingInstitutionLogo } from '@/components/evoting/evoting-media';

interface PublicElectionBrief {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
  status: string;
}

interface BootstrapData {
  configured: boolean;
  config: {
    APP_TITLE: string;
    APP_SUBTITLE: string;
    VOTER_LOGIN_FIELDS: Array<'birthPlace' | 'birthDate'>;
    ALLOW_PUBLIC_RESULT: boolean;
    MAINTENANCE_MODE: boolean;
  };
  institution: {
    name: string;
    logoUrl: string | null;
  };
  activeElections: PublicElectionBrief[];
  upcomingElections: PublicElectionBrief[];
  publicResultElections: PublicElectionBrief[];
}

function formatWib(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return date.toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function EvotingLoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapError, setBootstrapError] = useState('');

  const [identifier, setIdentifier] = useState(() =>
    (searchParams.get('id')?.trim() || '').replace(/\s+/g, '').toUpperCase().slice(0, 30)
  );
  const [pin, setPin] = useState('');
  const [birthPlace, setBirthPlace] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [showPin, setShowPin] = useState(false);

  const [requiresCaptcha, setRequiresCaptcha] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const submittingRef = useRef(false);
  const redirectTimerRef = useRef<number | null>(null);

  const captcha = useSmartCaptcha(true, { action: 'evoting_login' });

  const loadBootstrap = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setBootstrapError('');
    try {
      const res = await fetch('/api/evoting/public/bootstrap', {
        cache: 'no-store',
        signal,
      });
      const data = (await res.json().catch(() => null)) as BootstrapData | { error?: string } | null;
      if (!res.ok || !data || !('config' in data)) {
        throw new Error(
          (data && 'error' in data && data.error) || 'Gagal memuat informasi pemilihan.'
        );
      }
      setBootstrap(data);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setBootstrapError(
        err instanceof Error ? err.message : 'Gagal memuat informasi pemilihan. Periksa koneksi Anda.'
      );
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadBootstrap(controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadBootstrap]);

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current !== null) {
        window.clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, []);

  const loginFields = bootstrap?.config.VOTER_LOGIN_FIELDS || [];
  const needBirthPlace = loginFields.includes('birthPlace');
  const needBirthDate = loginFields.includes('birthDate');
  const isConfigured = bootstrap?.configured ?? true;
  const isMaintenance = Boolean(bootstrap?.config.MAINTENANCE_MODE);
  const activeElections = bootstrap?.activeElections || [];
  const upcomingElections = bootstrap?.upcomingElections || [];
  const publicResultElections = bootstrap?.publicResultElections || [];
  const hasPublicCandidates = activeElections.length > 0 || upcomingElections.length > 0;
  const hasPublicResults = publicResultElections.length > 0;
  const isLoginDisabled =
    loading || !isConfigured || isMaintenance || activeElections.length === 0 || submitting;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submittingRef.current || isLoginDisabled) return;
    setErrorMsg('');
    setSuccessMsg('');

    const cleanId = identifier.trim().replace(/\s+/g, '').toUpperCase();
    const cleanPin = pin.trim();
    const cleanBirthPlace = birthPlace.trim();
    const cleanBirthDate = birthDate.trim();

    if (!/^[A-Z0-9._-]{4,30}$/.test(cleanId)) {
      setErrorMsg('Nomor identitas pemilih harus 4–30 karakter alfanumerik (NISN/NIP/ID).');
      return;
    }
    if (needBirthPlace && !cleanBirthPlace) {
      setErrorMsg('Tempat lahir wajib diisi sesuai data pemilih.');
      return;
    }
    if (needBirthDate && !cleanBirthDate) {
      setErrorMsg('Tanggal lahir wajib diisi sesuai data pemilih.');
      return;
    }
    if (!/^\d{5}$/.test(cleanPin)) {
      setErrorMsg('PIN harus berupa tepat 5 digit angka.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    let redirected = false;
    try {
      const captchaPayload = await captcha.executeCaptcha();

      const res = await fetch('/api/evoting/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: cleanId,
          pin: cleanPin,
          birthPlace: needBirthPlace ? cleanBirthPlace : undefined,
          birthDate: needBirthDate ? cleanBirthDate : undefined,
          captcha: captchaPayload,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (data.requiresCaptcha) {
          setRequiresCaptcha(true);
        }
        if (data.turnstileUnavailable) {
          captcha.forceLocalFallback();
        }
        setErrorMsg(data.error || 'Login bilik suara gagal.');
        return;
      }

      redirected = true;
      setSuccessMsg('Login berhasil! Mengarahkan ke bilik suara...');
      const targetPath =
        typeof data.redirectTo === 'string' && data.redirectTo.startsWith('/evoting')
          ? data.redirectTo
          : '/evoting/bilik';
      redirectTimerRef.current = window.setTimeout(() => {
        router.push(targetPath);
      }, 450);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Terjadi kesalahan jaringan.');
    } finally {
      if (!redirected) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  }

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 flex flex-col lg:flex-row">
      {/* Panel Kiri: Branding & Status Pemilihan */}
      <div className="lg:w-5/12 min-w-0 bg-gradient-to-br from-blue-900 via-blue-800 to-indigo-900 text-white p-5 sm:p-10 lg:p-12 flex flex-col justify-between">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-3 mb-7 sm:mb-8">
            <div className="flex items-center gap-3 min-w-0">
              <EvotingInstitutionLogo
                logoUrl={bootstrap?.institution.logoUrl}
                institutionName={bootstrap?.institution.name || 'SIMMS Madrasah'}
                sizeClass="w-11 h-11"
                roundedClass="rounded-xl"
                className="bg-white/95 border-white/20 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs uppercase tracking-wider text-blue-200 font-semibold truncate">
                  {bootstrap?.institution.name || 'SIMMS Madrasah'}
                </p>
                <h1 className="text-lg sm:text-xl font-bold leading-tight break-words">
                  {bootstrap?.config.APP_TITLE || 'eVoting Madrasah'}
                </h1>
              </div>
            </div>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-100 hover:text-white bg-white/10 hover:bg-white/20 px-3 py-2 min-h-[40px] rounded-xl transition shrink-0 focus:outline-none focus:ring-2 focus:ring-white/60"
            >
              <Home className="w-3.5 h-3.5" />
              Beranda
            </Link>
          </div>

          <p className="text-blue-100 text-sm sm:text-base mb-6 leading-relaxed">
            {bootstrap?.config.APP_SUBTITLE ||
              'Gunakan hak pilih Anda secara jujur, aman, rahasia, dan bertanggung jawab.'}
          </p>

          {/* Status Pemilihan */}
          <div className="space-y-3">
            {loading ? (
              <div className="bg-white/10 rounded-xl p-4 animate-pulse h-28" />
            ) : bootstrapError ? (
              <div className="bg-red-500/20 border border-red-300/40 rounded-xl p-4 space-y-2.5">
                <div className="flex items-start gap-2.5 text-sm">
                  <AlertTriangle className="w-5 h-5 text-red-200 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-semibold text-red-100">Gagal Memuat Status Pemilihan</p>
                    <p className="text-red-100/90 text-xs mt-0.5 break-words">{bootstrapError}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void loadBootstrap()}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white px-3 py-2 rounded-lg transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Muat Ulang
                </button>
              </div>
            ) : !isConfigured ? (
              <div className="bg-amber-500/20 border border-amber-300/40 rounded-xl p-4 flex gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-semibold text-amber-200">Modul eVoting Belum Siap</p>
                  <p className="text-amber-100/90 mt-0.5">
                    Layanan eVoting belum dikonfigurasi oleh administrator sistem.
                  </p>
                </div>
              </div>
            ) : isMaintenance ? (
              <div className="bg-amber-500/20 border border-amber-300/40 rounded-xl p-4 flex gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-300 shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-semibold text-amber-200">Mode Pemeliharaan Aktif</p>
                  <p className="text-amber-100/90 mt-0.5">
                    Bilik suara sementara ditutup oleh panitia untuk pemeliharaan sistem.
                  </p>
                </div>
              </div>
            ) : activeElections.length > 0 ? (
              <div className="bg-emerald-500/15 border border-emerald-300/30 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-emerald-200 text-xs font-semibold uppercase tracking-wide">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shrink-0" />
                  {activeElections.length > 1
                    ? `${activeElections.length} Pemilihan Sedang Berlangsung`
                    : 'Pemilihan Sedang Berlangsung'}
                </div>
                {activeElections.map((el) => (
                  <div key={el.id} className="bg-white/10 rounded-lg p-3 min-w-0">
                    <p className="font-semibold text-sm text-white break-words">{el.title}</p>
                    <p className="text-xs text-blue-100 mt-1">
                      Berakhir: {formatWib(el.end_date)} WIB
                    </p>
                  </div>
                ))}
              </div>
            ) : upcomingElections.length > 0 ? (
              <div className="bg-amber-500/15 border border-amber-300/30 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-amber-200 text-xs font-semibold uppercase">
                  <CalendarClock className="w-4 h-4 shrink-0" />
                  Pemilihan Akan Datang
                </div>
                {upcomingElections.map((el) => (
                  <div key={el.id} className="bg-white/10 rounded-lg p-3 min-w-0">
                    <p className="font-semibold text-sm break-words">{el.title}</p>
                    <p className="text-xs text-blue-100 mt-1">
                      Mulai: {formatWib(el.start_date)} WIB
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-white/10 border border-white/15 rounded-xl p-4 text-sm text-blue-100">
                Belum ada pemilihan aktif saat ini. Silakan cek kembali sesuai jadwal panitia.
              </div>
            )}
          </div>
        </div>

        {/* Pintasan Publik */}
        <div className="mt-8 pt-6 border-t border-white/15 flex flex-wrap items-center gap-2.5">
          {hasPublicCandidates && (
            <Link
              href="/evoting/kandidat"
              className="inline-flex items-center gap-2 text-xs font-semibold bg-white/15 hover:bg-white/25 text-white px-3.5 py-2.5 min-h-[40px] rounded-xl transition focus:outline-none focus:ring-2 focus:ring-white/60"
            >
              <Users className="w-4 h-4 shrink-0" />
              Lihat Kandidat / Paslon
            </Link>
          )}
          <Link
            href="/evoting/hasil"
            className="inline-flex items-center gap-2 text-xs font-semibold bg-white/10 hover:bg-white/20 text-blue-100 px-3.5 py-2.5 min-h-[40px] rounded-xl transition focus:outline-none focus:ring-2 focus:ring-white/60"
          >
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span>Hasil Pemilihan</span>
            {hasPublicResults && (
              <span className="ml-0.5 rounded-full bg-emerald-400/25 text-emerald-100 px-1.5 py-0.5 text-[10px] font-bold">
                Publik
              </span>
            )}
          </Link>
          <Link
            href="/portal/evoting"
            className="inline-flex items-center gap-2 text-xs font-medium text-blue-200 hover:text-white px-2.5 py-2.5 min-h-[40px] rounded-xl transition focus:outline-none focus:ring-2 focus:ring-white/60"
          >
            <Lock className="w-3.5 h-3.5 shrink-0" />
            Panel Panitia
          </Link>
        </div>
      </div>

      {/* Panel Kanan: Form Login Pemilih */}
      <div className="flex-1 min-w-0 flex items-center justify-center p-4 sm:p-10">
        <div className="w-full max-w-md bg-white rounded-2xl shadow-sm border border-slate-200 p-5 sm:p-8">
          <div className="mb-6">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-full">
              <ShieldCheck className="w-3.5 h-3.5" />
              Bilik Suara Elektronik
            </span>
            <h2 className="text-2xl font-bold text-slate-900 mt-3">Login Pemilih</h2>
            <p className="text-sm text-slate-500 mt-1">
              Masukkan nomor identitas (NISN / NIP / NUPTK / PegID / ID Pemilih) beserta PIN 5-digit dari kartu pemilih Anda.
            </p>
          </div>

          {errorMsg && (
            <div
              role="alert"
              aria-live="polite"
              className="mb-4 p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm flex items-center gap-2.5"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <label htmlFor="ev-id" className="block text-sm font-semibold text-slate-700 mb-1.5">
                NISN / NIP / NUPTK / PegID / ID Pemilih
              </label>
              <input
                id="ev-id"
                type="text"
                autoComplete="username"
                maxLength={30}
                value={identifier}
                onChange={(e) => {
                  setIdentifier(e.target.value.toUpperCase());
                  if (errorMsg) setErrorMsg('');
                }}
                placeholder="Contoh: 0012345678 atau KMT-001"
                disabled={submitting || isMaintenance || !isConfigured}
                required
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base sm:text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>

            {needBirthPlace && (
              <div>
                <label htmlFor="ev-bp" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Tempat Lahir
                </label>
                <input
                  id="ev-bp"
                  type="text"
                  value={birthPlace}
                  onChange={(e) => {
                    setBirthPlace(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="Sesuai data pemilih"
                  disabled={submitting || isMaintenance || !isConfigured}
                  required
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            )}

            {needBirthDate && (
              <div>
                <label htmlFor="ev-bd" className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Tanggal Lahir
                </label>
                <input
                  id="ev-bd"
                  type="date"
                  value={birthDate}
                  onChange={(e) => {
                    setBirthDate(e.target.value);
                    if (errorMsg) setErrorMsg('');
                  }}
                  disabled={submitting || isMaintenance || !isConfigured}
                  required
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>
            )}

            <div>
              <label htmlFor="ev-pin" className="block text-sm font-semibold text-slate-700 mb-1.5">
                PIN Pemilih (5 Digit)
              </label>
              <div className="relative">
                <input
                  id="ev-pin"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={5}
                  autoComplete="current-password"
                  value={pin}
                  onChange={(e) => {
                    setPin(e.target.value.replace(/\D/g, '').slice(0, 5));
                    if (errorMsg) setErrorMsg('');
                  }}
                  placeholder="•••••"
                  disabled={submitting || isMaintenance || !isConfigured}
                  required
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 pr-12 text-base sm:text-sm font-mono tracking-widest text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  disabled={submitting}
                  aria-label={showPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {requiresCaptcha && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-800 font-medium">
                Pengawasan keamanan ditingkatkan setelah beberapa percobaan login gagal.
              </div>
            )}

            <button
              type="submit"
              disabled={isLoginDisabled}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-semibold py-3 px-4 min-h-[46px] text-sm transition shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Memverifikasi...
                </>
              ) : loading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Memuat Status...
                </>
              ) : (
                <>
                  Masuk ke Bilik Suara
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>

            {!loading && !bootstrapError && isConfigured && !isMaintenance && activeElections.length === 0 && (
              <p className="text-xs text-center text-slate-500">
                Tombol masuk akan aktif otomatis saat jadwal pemilihan dimulai.
              </p>
            )}

            <SmartCaptchaBadge captcha={captcha} className="pt-1" />
          </form>
        </div>
      </div>
      <SmartCaptchaMount captcha={captcha} />
    </div>
  );
}

export default function EvotingLoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        </div>
      }
    >
      <EvotingLoginContent />
    </Suspense>
  );
}
