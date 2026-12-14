'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, Mail, ShieldCheck, Store } from 'lucide-react';

export default function KoperasiRegisterPage() {
  const [step, setStep] = useState<'form' | 'success'>('form');
  const [email, setEmail] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpId, setOtpId] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(0);
  const [devCode, setDevCode] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [memberCode, setMemberCode] = useState('');

  useEffect(() => {
    if (countdown <= 0) return;
    const t = setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [countdown]);

  const sendOtp = async () => {
    setLoading(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch('/api/koperasi/auth/register-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SEND', email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal mengirim OTP.');
        return;
      }
      setOtpSent(true);
      setCountdown(300);
      setInfo(data.message);
      if (data.devCode) setDevCode(String(data.devCode));
    } finally {
      setLoading(false);
    }
  };

  const verifyOtp = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/koperasi/auth/register-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'VERIFY', email, code: otpCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Kode OTP salah.');
        return;
      }
      setOtpId(data.otpId);
      setInfo('Email terverifikasi! Lanjutkan mengisi biodata pendaftaran.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    if (!otpId) {
      setError('Verifikasi OTP email terlebih dahulu.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/koperasi/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, otpId, fullName, phone, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Pendaftaran gagal.');
        return;
      }
      setMemberCode(data.memberCode || '');
      setStep('success');
    } finally {
      setLoading(false);
    }
  };

  if (step === 'success') {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-lg space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Pendaftaran Berhasil!</h1>
          <p className="text-sm text-slate-600">
            Akun Masyarakat Anda (<b>{email}</b>) telah tercatat dengan ID Anggota{' '}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs">{memberCode}</code> dan berstatus{' '}
            <b>Menunggu Persetujuan Admin Koperasi</b>.
          </p>
          <p className="text-xs text-slate-500">
            Setelah Admin Koperasi mengaktifkan akun Anda, notifikasi email akan dikirim dan Anda dapat langsung masuk.
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-3">
            <Link
              href="/koperasi/login"
              className="rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Ke Halaman Login
            </Link>
            <Link
              href="/koperasi"
              className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Kembali ke Beranda
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xl space-y-5">
        <div className="flex items-center justify-between">
          <Link
            href="/koperasi/login"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-emerald-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Kembali ke Login
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
            <Store className="h-3.5 w-3.5" />
            Pendaftaran Anggota Masyarakat
          </span>
        </div>

        <div>
          <h1 className="text-2xl font-bold text-slate-900">Daftar Anggota Masyarakat</h1>
          <p className="text-xs text-slate-500 mt-1">
            Khusus masyarakat umum. Siswa, Guru, dan Orang Tua/Wali cukup langsung masuk menggunakan akun SIMMS.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
            {error}
          </div>
        )}
        {info && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
            {info}
            {devCode && <span className="ml-2 font-mono font-bold">[DEV OTP: {devCode}]</span>}
          </div>
        )}

        {/* Step 1: Verifikasi Email OTP */}
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 space-y-3">
          <label className="block text-xs font-bold uppercase text-slate-600">
            1. Verifikasi Email Aktif
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1 min-w-0">
              <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                disabled={Boolean(otpId)}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email@aktif.com"
                className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm disabled:bg-slate-100"
              />
            </div>
            {!otpId && (
              <button
                type="button"
                disabled={loading || !email.includes('@')}
                onClick={sendOtp}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {otpSent ? 'Kirim Ulang' : 'Kirim OTP'}
              </button>
            )}
          </div>

          {otpSent && !otpId && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <input
                type="text"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="6 digit OTP"
                className="w-full sm:w-40 rounded-xl border border-slate-300 bg-white px-3 py-2 text-center font-mono text-sm tracking-widest"
              />
              <button
                type="button"
                disabled={loading || otpCode.length !== 6}
                onClick={verifyOtp}
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Verifikasi OTP
              </button>
              {countdown > 0 && (
                <span className="text-xs text-slate-500">
                  {Math.floor(countdown / 60)}:{String(countdown % 60).padStart(2, '0')}
                </span>
              )}
            </div>
          )}

          {otpId && (
            <p className="text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4" /> Email terverifikasi
            </p>
          )}
        </div>

        {/* Step 2: Biodata & Password */}
        <form onSubmit={handleRegister} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Lengkap</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nama lengkap sesuai identitas"
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nomor HP / WhatsApp</label>
            <input
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="08xxxxxxxxxx"
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Kata Sandi</label>
              <input
                type="password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min. 10 karakter"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Konfirmasi Kata Sandi</label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ulangi kata sandi"
                className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            Syarat kata sandi: minimal 10 karakter, mengandung huruf besar, huruf kecil, angka, dan simbol khusus.
          </p>

          <button
            type="submit"
            disabled={loading || !otpId}
            className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {loading ? 'Mendaftarkan...' : 'Daftar Sekarang'}
          </button>
        </form>
      </div>
    </div>
  );
}
