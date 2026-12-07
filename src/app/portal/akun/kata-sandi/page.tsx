'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Mail,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { createSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import { PasswordInput } from '@/components/auth/password-strength-input';
import { Modal } from '@/components/ui/primitives';

interface MfaFactor {
  id: string;
  friendly_name?: string;
  status: string;
}

export default function GantiKataSandiPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState<string>('');
  const [fullName, setFullName] = useState<string>('');
  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [method, setMethod] = useState<'otp' | 'mfa'>('otp');

  const [currentPassword, setCurrentPassword] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [verificationCode, setVerificationCode] = useState('');
  const [selectedFactorId, setSelectedFactorId] = useState('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [successModalOpen, setSuccessModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const isMountedRef = useRef(true);
  const redirectingRef = useRef(false);

  const handleSessionExpired = useCallback(() => {
    if (redirectingRef.current) return;
    redirectingRef.current = true;
    clearPortalSessionCache();
    if (isMountedRef.current) {
      setFeedback({
        type: 'error',
        text: 'Sesi login Anda telah berakhir. Mengalihkan ke halaman login...',
      });
    }
    router.replace('/login?next=/portal/akun/kata-sandi');
  }, [router]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    async function init() {
      if (!isSupabaseConfigured()) {
        if (active) setLoading(false);
        return;
      }
      try {
        const [meHttpRes, mfaResult] = await Promise.all([
          fetch('/api/auth/me', { signal: controller.signal, cache: 'no-store' }),
          createSupabaseBrowserClient().auth.mfa.listFactors(),
        ]);
        if (!active) return;

        if (meHttpRes.status === 401) {
          handleSessionExpired();
          return;
        }

        const meRes = meHttpRes.ok ? await meHttpRes.json().catch(() => null) : null;
        if (!active) return;

        if (meRes?.user) {
          setEmail(meRes.user.email || '');
          setFullName(meRes.user.fullName || '');
        } else {
          const {
            data: { user },
          } = await createSupabaseBrowserClient().auth.getUser();
          if (active && user?.email) setEmail(user.email);
        }

        const verifiedTotp = (mfaResult.data?.totp || []).filter((f) => f.status === 'verified');
        setFactors(verifiedTotp);
        if (verifiedTotp.length > 0) {
          setSelectedFactorId(verifiedTotp[0].id);
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (active) {
          setFeedback({
            type: 'error',
            text: 'Gagal memuat data keamanan akun. Silakan muat ulang halaman.',
          });
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();
    return () => {
      active = false;
      controller.abort();
    };
  }, [handleSessionExpired]);

  async function handleSendOtp() {
    if (!email || sendingOtp || resendCooldown > 0) return;
    setFeedback(null);
    setSendingOtp(true);
    try {
      const res = await fetch('/api/akun/otp/send', { method: 'POST' });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Gagal mengirim kode OTP.' });
      } else {
        setOtpSent(true);
        setResendCooldown(60);
        setFeedback({
          type: 'success',
          text:
            data.message ||
            `Kode OTP 6 digit telah dikirim ke ${email}. Periksa kotak masuk atau folder spam Anda.`,
        });
      }
    } catch {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: 'Gagal terhubung ke server.' });
      }
    } finally {
      if (isMountedRef.current) {
        setSendingOtp(false);
      }
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setFeedback(null);

    if (!currentPassword) {
      setFeedback({ type: 'error', text: 'Masukkan kata sandi saat ini terlebih dahulu.' });
      return;
    }

    if (newPassword === currentPassword) {
      setFeedback({
        type: 'error',
        text: 'Kata sandi baru harus berbeda dari kata sandi saat ini.',
      });
      return;
    }

    const policy = validatePasswordStrength(newPassword, fullName);
    if (!policy.isValid) {
      setFeedback({
        type: 'error',
        text: `Kata sandi baru belum memenuhi syarat: ${policy.errors[0]}`,
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setFeedback({ type: 'error', text: 'Konfirmasi kata sandi tidak cocok.' });
      return;
    }
    if (verificationCode.trim().length !== 6) {
      setFeedback({
        type: 'error',
        text:
          method === 'otp'
            ? 'Masukkan kode OTP 6 digit dari email Anda terlebih dahulu.'
            : 'Masukkan kode 6 digit dari aplikasi Authenticator MFA Anda.',
      });
      return;
    }

    setSubmitting(true);
    try {
      if (method === 'mfa') {
        if (!selectedFactorId) {
          setFeedback({
            type: 'error',
            text: 'Anda belum memiliki faktor MFA aktif. Aktifkan di menu Manajemen MFA.',
          });
          return;
        }
        const supabase = createSupabaseBrowserClient();
        const { error: mfaError } = await supabase.auth.mfa.challengeAndVerify({
          factorId: selectedFactorId,
          code: verificationCode.trim(),
        });
        if (!isMountedRef.current) return;
        if (mfaError) {
          setFeedback({
            type: 'error',
            text: 'Kode MFA Authenticator tidak valid atau sudah kedaluwarsa.',
          });
          return;
        }
      }

      const res = await fetch('/api/akun/kata-sandi', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method,
          currentPassword,
          otpCode: verificationCode.trim(),
          newPassword,
        }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Gagal memperbarui kata sandi.' });
        return;
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setVerificationCode('');
      setOtpSent(false);
      setFeedback({ type: 'success', text: 'Kata sandi akun berhasil diperbarui.' });
      setSuccessModalOpen(true);
    } catch {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: 'Gagal terhubung ke server. Silakan coba lagi.' });
      }
    } finally {
      if (isMountedRef.current) {
        setSubmitting(false);
      }
    }
  }

  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Memuat keamanan akun"
        className="max-w-3xl mx-auto glass-card rounded-3xl p-5 sm:p-7 space-y-6 animate-pulse"
      >
        <div className="space-y-2">
          <div className="h-5 w-44 rounded-lg bg-slate-200" />
          <div className="h-3.5 w-3/4 rounded-lg bg-slate-200/80" />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="h-20 rounded-2xl bg-slate-200/70" />
          <div className="h-20 rounded-2xl bg-slate-200/70" />
        </div>
        <div className="space-y-4">
          <div className="h-11 rounded-xl bg-slate-200/70" />
          <div className="h-24 rounded-2xl bg-slate-200/60" />
          <div className="h-11 rounded-xl bg-slate-200/70" />
          <div className="h-11 rounded-xl bg-slate-200/70" />
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="glass-card rounded-3xl p-4 sm:p-6 lg:p-7 space-y-6 min-w-0">
        <div className="space-y-1">
          <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-emerald-700 shrink-0" />
            <span>Ganti Kata Sandi</span>
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            Masukkan <strong>Kata Sandi Saat Ini</strong> dan pilih verifikasi via{' '}
            <strong>OTP Email</strong> atau <strong>MFA Authenticator</strong> sebelum menyimpan kata sandi baru.
          </p>
        </div>

        {/* Pilihan Metode Verifikasi */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <button
            type="button"
            aria-pressed={method === 'otp'}
            disabled={submitting}
            onClick={() => {
              setMethod('otp');
              setVerificationCode('');
              setFeedback(null);
            }}
            className={`modular-card rounded-2xl p-4 text-left space-y-1 border-2 transition min-w-0 ${
              method === 'otp'
                ? 'border-emerald-600 bg-emerald-50/40'
                : 'border-transparent hover:border-slate-200'
            }`}
          >
            <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Mail className="w-4 h-4 text-emerald-700 shrink-0" /> Verifikasi OTP Email
            </p>
            <p className="text-[11px] text-slate-500 break-all">
              Kirim kode verifikasi ke {email || 'email terdaftar'}.
            </p>
          </button>

          <button
            type="button"
            aria-pressed={method === 'mfa'}
            disabled={submitting}
            onClick={() => {
              setMethod('mfa');
              setVerificationCode('');
              setFeedback(null);
            }}
            className={`modular-card rounded-2xl p-4 text-left space-y-1 border-2 transition min-w-0 ${
              method === 'mfa'
                ? 'border-emerald-600 bg-emerald-50/40'
                : 'border-transparent hover:border-slate-200'
            }`}
          >
            <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" /> Verifikasi MFA (Authenticator)
            </p>
            <p className="text-[11px] text-slate-500">
              {factors.length > 0
                ? `${factors.length} faktor MFA aktif siap digunakan.`
                : 'Belum ada MFA aktif — aktifkan terlebih dahulu.'}
            </p>
          </button>
        </div>

        {feedback && (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            className={`p-3.5 rounded-2xl text-xs font-medium flex items-center justify-between gap-2 ${
              feedback.type === 'error'
                ? 'bg-rose-50 border border-rose-200 text-rose-700'
                : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {feedback.type === 'error' ? (
                <AlertCircle className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span className="break-words leading-relaxed">{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Tutup pesan"
              className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <form onSubmit={handleChangePassword} className="space-y-4">
          <PasswordInput
            label="Kata Sandi Saat Ini"
            value={currentPassword}
            onChange={setCurrentPassword}
            disabled={submitting}
            maxLength={128}
            autoComplete="current-password"
            placeholder="Masukkan kata sandi Anda sekarang"
          />

          {method === 'otp' ? (
            <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-800">Email Tujuan OTP</p>
                  <p className="text-xs text-slate-500 break-all">{email || '-'}</p>
                </div>
                <button
                  type="button"
                  disabled={sendingOtp || submitting || !email || resendCooldown > 0}
                  aria-busy={sendingOtp || undefined}
                  onClick={handleSendOtp}
                  className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-slate-900 hover:bg-emerald-700 disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-semibold transition shrink-0"
                >
                  {sendingOtp ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  {sendingOtp
                    ? 'Mengirim...'
                    : resendCooldown > 0
                      ? `Kirim Ulang (${resendCooldown}d)`
                      : otpSent
                        ? 'Kirim Ulang OTP'
                        : 'Kirim Kode OTP'}
                </button>
              </div>
              <div>
                <label htmlFor="pwd-otp-code" className="block text-xs font-semibold text-slate-700 mb-1">
                  Kode OTP Email
                </label>
                <input
                  id="pwd-otp-code"
                  required
                  disabled={submitting}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Masukkan kode OTP 6 digit dari email"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                />
              </div>
            </div>
          ) : factors.length === 0 ? (
            <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs space-y-2">
              <p className="font-semibold">Anda belum mengaktifkan MFA Authenticator.</p>
              <Link
                href="/portal/akun/mfa"
                className="inline-block font-bold underline text-amber-900"
              >
                Buka Manajemen MFA untuk aktivasi →
              </Link>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80 space-y-3">
              <div>
                <label htmlFor="pwd-mfa-factor" className="block text-xs font-semibold text-slate-700 mb-1">
                  Pilih Faktor MFA
                </label>
                <select
                  id="pwd-mfa-factor"
                  disabled={submitting}
                  value={selectedFactorId}
                  onChange={(e) => setSelectedFactorId(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm sm:text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                >
                  {factors.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.friendly_name || 'Authenticator App (TOTP)'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="pwd-mfa-code" className="block text-xs font-semibold text-slate-700 mb-1">
                  Kode 6 Digit Authenticator
                </label>
                <input
                  id="pwd-mfa-code"
                  required
                  disabled={submitting}
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={verificationCode}
                  onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                />
              </div>
            </div>
          )}

          <PasswordInput
            label="Kata Sandi Baru"
            value={newPassword}
            onChange={setNewPassword}
            disabled={submitting}
            maxLength={128}
            autoComplete="new-password"
            placeholder="Minimal 8 karakter kuat"
            showStrength={true}
            userName={fullName}
          />

          <div className="space-y-1.5">
            <PasswordInput
              label="Konfirmasi Kata Sandi Baru"
              value={confirmPassword}
              onChange={setConfirmPassword}
              disabled={submitting}
              maxLength={128}
              autoComplete="new-password"
              placeholder="Ulangi kata sandi baru"
            />
            {confirmPassword.length > 0 && (
              <p
                className={`text-[11px] font-medium flex items-center gap-1 ${
                  newPassword === confirmPassword ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {newPassword === confirmPassword ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>Konfirmasi kata sandi cocok.</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Konfirmasi kata sandi belum cocok.</span>
                  </>
                )}
              </p>
            )}
          </div>

          <button
            type="submit"
            aria-busy={submitting || undefined}
            disabled={
              submitting ||
              sendingOtp ||
              !currentPassword.trim() ||
              (method === 'mfa' && factors.length === 0) ||
              !newPassword.trim() ||
              !confirmPassword.trim()
            }
            className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold px-6 py-3 rounded-2xl text-sm transition"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            {submitting ? 'Memverifikasi & Menyimpan...' : 'Verifikasi & Ganti Kata Sandi'}
          </button>
        </form>
      </div>

      {/* Modal Sukses Perubahan Kata Sandi */}
      <Modal
        open={successModalOpen}
        onClose={() => setSuccessModalOpen(false)}
        title="Kata Sandi Berhasil Diperbarui"
        description="Gunakan kata sandi baru pada login berikutnya."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 text-xs text-emerald-900 flex items-start gap-2.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Demi keamanan ekstra, Anda dapat meninjau aktivitas login atau mengeluarkan sesi di
              perangkat lain melalui halaman Keamanan Akun.
            </p>
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setSuccessModalOpen(false)}
              className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
            >
              Tutup
            </button>
            <Link
              href="/portal/akun/keamanan"
              onClick={() => setSuccessModalOpen(false)}
              className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Kelola Sesi &amp; Keamanan
            </Link>
          </div>
        </div>
      </Modal>
    </div>
  );
}
