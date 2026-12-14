'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Eye, EyeOff, Lock, Mail, ShieldCheck, Store } from 'lucide-react';

export default function KoperasiLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/koperasi/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal masuk ke Koperasi.');
        return;
      }
      router.push('/koperasi/dashboard');
      router.refresh();
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-xl grid md:grid-cols-2">
        {/* Branding Panel */}
        <div className="bg-gradient-to-br from-emerald-700 to-teal-900 p-8 text-white flex flex-col justify-between">
          <div>
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15">
              <Store className="h-6 w-6" />
            </div>
            <h1 className="mt-5 text-2xl font-extrabold">Koperasi Madrasah</h1>
            <p className="mt-2 text-sm text-emerald-100">
              Masuk menggunakan akun SIMMS Anda untuk berbelanja, memantau simpanan sukarela, cicilan 0%, dan poin loyalitas.
            </p>
          </div>
          <ul className="mt-8 space-y-3 text-xs text-emerald-100">
            <li className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0" />
              Terintegrasi aman dengan akun terpusat SIMMS
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0" />
              Sesi login Koperasi terisolasi dari Portal Utama
            </li>
            <li className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-emerald-300 shrink-0" />
              Mendukung Tunai, QRIS, Transfer Bank & Potong Saldo
            </li>
          </ul>
        </div>

        {/* Form Panel */}
        <div className="p-8">
          <Link
            href="/koperasi"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-emerald-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Kembali ke Katalog Koperasi
          </Link>

          <h2 className="mt-4 text-2xl font-bold text-slate-900">Masuk ke Koperasi</h2>
          <p className="mt-1 text-sm text-slate-500">
            Gunakan email dan kata sandi akun SIMMS Anda.
          </p>

          {error && (
            <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">Email</label>
              <div className="relative">
                <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="nama@email.com"
                  className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2.5 text-sm focus:border-emerald-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-slate-700">Kata Sandi</label>
                <Link
                  href="/reset-kata-sandi"
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  Lupa kata sandi?
                </Link>
              </div>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPw ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Masukkan kata sandi"
                  className="w-full rounded-xl border border-slate-300 pl-9 pr-10 py-2.5 text-sm focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50"
            >
              {loading ? 'Memverifikasi...' : 'Masuk ke Dashboard Koperasi'}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-100 pt-5 text-center text-xs text-slate-600">
            Masyarakat umum belum punya akun?{' '}
            <Link href="/koperasi/register" className="font-bold text-emerald-700 hover:underline">
              Daftar Sekarang
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
