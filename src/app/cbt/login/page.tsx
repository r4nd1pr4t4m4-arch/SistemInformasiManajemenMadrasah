'use client';

import { useEffect, useState, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Clock,
  Eye,
  EyeOff,
  HelpCircle,
  Laptop,
  Loader2,
  Lock,
  ShieldCheck,
  User,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';

export default function CbtStudentLoginPage() {
  const router = useRouter();
  const [branding, setBranding] = useState<{
    app_title: string;
    app_subtitle: string;
    institution_name: string | null;
    logo_url: string | null;
  }>({
    app_title: 'CBT SiM-M',
    app_subtitle: 'Sistem Ujian Berbasis Komputer',
    institution_name: null,
    logo_url: null,
  });
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [capsLockOn, setCapsLockOn] = useState(false);
  const [online, setOnline] = useState(true);
  const [clockText, setClockText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  useEffect(() => {
    // Prefill username dari QR Code (?u=...) atau localStorage
    queueMicrotask(() => {
      const params = new URLSearchParams(window.location.search);
      const fromQr = params.get('u');
      if (fromQr) {
        setUsername(fromQr);
      } else {
        const saved = window.localStorage.getItem('simms_cbt_last_username');
        if (saved) setUsername(saved);
      }
      setOnline(navigator.onLine);
    });

    // Cek apakah sudah login CBT & ambil branding
    fetch('/api/cbt/student/auth', { cache: 'no-store' })
      .then((r) => r.json())
      .then(
        (json: {
          authenticated?: boolean;
          branding?: {
            app_title?: string;
            app_subtitle?: string;
            institution_name?: string | null;
            logo_url?: string | null;
          };
        }) => {
          if (json.branding) {
            setBranding({
              app_title: json.branding.app_title || 'CBT SiM-M',
              app_subtitle: json.branding.app_subtitle || 'Sistem Ujian Berbasis Komputer',
              institution_name: json.branding.institution_name ?? null,
              logo_url: json.branding.logo_url ?? null,
            });
          }
          if (json.authenticated) {
            router.replace('/cbt');
          }
        }
      )
      .catch(() => {});

    const updateClock = () => {
      setClockText(
        new Date().toLocaleTimeString('id-ID', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );
    };
    updateClock();
    const timer = window.setInterval(updateClock, 1000);

    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [router]);

  function handleKeyUp(e: KeyboardEvent<HTMLInputElement>) {
    setCapsLockOn(e.getModifierState('CapsLock'));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/cbt/student/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setError(json.error || 'Gagal masuk. Periksa kembali username dan password CBT Anda.');
        return;
      }
      if (rememberMe) {
        window.localStorage.setItem('simms_cbt_last_username', username.trim());
      } else {
        window.localStorage.removeItem('simms_cbt_last_username');
      }
      router.push('/cbt');
    } catch {
      setError('Tidak dapat terhubung ke server. Periksa koneksi internet Anda.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-slate-950">
      {/* Panel Branding Kiri */}
      <div className="lg:col-span-6 bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-950 text-white p-6 sm:p-10 lg:p-12 flex flex-col justify-between">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center overflow-hidden shrink-0">
              {branding.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={branding.logo_url} alt="Logo" className="w-full h-full object-contain p-1" />
              ) : (
                <Laptop className="w-5 h-5 text-emerald-200" />
              )}
            </div>
            <div>
              <p className="text-sm font-extrabold tracking-tight">{branding.app_title}</p>
              <p className="text-[11px] text-emerald-200/90">
                {branding.institution_name || branding.app_subtitle}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-[11px] font-semibold ${
                online
                  ? 'bg-emerald-500/20 border-emerald-300/30 text-emerald-100'
                  : 'bg-rose-500/20 border-rose-300/30 text-rose-100'
              }`}
            >
              {online ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {online ? 'Online' : 'Offline'}
            </span>
            {clockText && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/10 font-mono text-[11px]">
                <Clock className="w-3 h-3" /> {clockText}
              </span>
            )}
          </div>
        </div>

        <div className="my-8 lg:my-0 space-y-4">
          <span className="inline-block px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold text-emerald-100">
            Khusus Peserta Didik (Siswa)
          </span>
          <h1 className="text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight">
            Portal Ujian Berbasis Komputer yang Cepat, Aman, &amp; Terintegrasi.
          </h1>
          <p className="text-sm text-emerald-100/80 leading-relaxed max-w-lg">
            Masuk menggunakan <strong>Username</strong> dan <strong>Password</strong> yang tertera pada{' '}
            <em>Kartu Peserta Ujian CBT</em> dari operator sekolah. Jawaban tersimpan otomatis setiap saat.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 text-xs text-emerald-100/90">
            <div className="flex items-center gap-2 bg-white/10 rounded-xl p-3">
              <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>Autosave &amp; cadangan lokal anti putus sinyal</span>
            </div>
            <div className="flex items-center gap-2 bg-white/10 rounded-xl p-3">
              <Lock className="w-4 h-4 text-emerald-300 shrink-0" />
              <span>Kunci sesi tunggal (1 perangkat aktif)</span>
            </div>
          </div>
        </div>

        <div className="text-xs text-emerald-200/75 flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-white/10">
          <span>Guru / Pengawas / Operator?</span>
          <Link
            href="/login"
            className="text-white font-semibold underline underline-offset-4 hover:text-emerald-200"
          >
            Login melalui Portal Utama SiM-M →
          </Link>
        </div>
      </div>

      {/* Panel Form Login Kanan */}
      <div className="lg:col-span-6 bg-slate-50 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-6">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">Masuk Peserta CBT</h2>
            <p className="text-xs text-slate-500 mt-1">
              Masukkan kredensial pada Kartu Peserta Ujian Anda.
            </p>
          </div>

          {error && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs text-rose-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Username Peserta
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Contoh: 20260012"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 pl-10 pr-3.5 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Password CBT
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyUp={handleKeyUp}
                  placeholder="Masukkan password dari kartu ujian"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 pl-10 pr-11 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label="Tampilkan atau sembunyikan password"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {capsLockOn && (
                <p className="mt-1.5 text-[11px] font-semibold text-amber-700 flex items-center gap-1">
                  <AlertTriangle className="w-3.5 h-3.5" /> Caps Lock sedang aktif.
                </p>
              )}
            </div>

            <div className="flex items-center justify-between text-xs">
              <label className="inline-flex items-center gap-2 text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="rounded text-emerald-600"
                />
                Ingat Username
              </label>
              <button
                type="button"
                onClick={() => setHelpOpen(true)}
                className="inline-flex items-center gap-1 text-emerald-700 hover:underline font-semibold"
              >
                <HelpCircle className="w-3.5 h-3.5" /> Butuh Bantuan?
              </button>
            </div>

            <button
              type="submit"
              disabled={submitting || !online}
              className="w-full min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold shadow-xs transition inline-flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
              Masuk ke Ruang Ujian CBT
            </button>
          </form>
        </div>
      </div>

      {/* Modal Bantuan Login */}
      {helpOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Bantuan Login CBT Siswa</h3>
              <button type="button" onClick={() => setHelpOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <ul className="space-y-2 text-xs text-slate-600 list-disc pl-4 leading-relaxed">
              <li>
                Username dan Password CBT dibuat oleh <strong>Operator/Superadmin</strong> dan tertera pada{' '}
                <strong>Kartu Peserta Ujian</strong>.
              </li>
              <li>
                Jika muncul pesan <em>&ldquo;Akun sedang aktif di perangkat lain&rdquo;</em>, lapor ke{' '}
                <strong>Pengawas Ruang</strong> untuk menekan tombol <strong>Reset Login</strong>.
              </li>
              <li>
                Guru, Pengawas, dan Admin tidak login di halaman ini — silakan masuk melalui{' '}
                <Link href="/login" className="text-emerald-700 font-semibold underline">
                  /login
                </Link>
                .
              </li>
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
