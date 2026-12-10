'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { createSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import { PasswordInput } from '@/components/auth/password-strength-input';
import { CodeBoxInput } from '@/components/ui/code-box-input';
import { Modal } from '@/components/ui/primitives';

interface TotpFactor {
  id: string;
  friendly_name?: string;
  status: string;
  created_at?: string;
}

export default function ManajemenMfaPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [factors, setFactors] = useState<TotpFactor[]>([]);
  const [enrolling, setEnrolling] = useState<{
    factorId: string;
    qrCode: string;
    secret: string;
  } | null>(null);
  const [friendlyName, setFriendlyName] = useState('SiM-M Authenticator');
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyFailed, setVerifyFailed] = useState(false);
  const [verifyErrorNonce, setVerifyErrorNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Modals konfirmasi
  const [confirmUnenroll, setConfirmUnenroll] = useState<TotpFactor | null>(null);
  const [confirmRegenerateCodes, setConfirmRegenerateCodes] = useState(false);

  // Reset MFA state (verifikasi password saat ini + OTP email)
  const [resetPassword, setResetPassword] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [sendingResetOtp, setSendingResetOtp] = useState(false);
  const [resetOtpSent, setResetOtpSent] = useState(false);
  const [resetOtpCooldown, setResetOtpCooldown] = useState(0);
  const [resettingMfa, setResettingMfa] = useState(false);

  // Backup Recovery Codes MFA
  const [recoveryStats, setRecoveryStats] = useState<{
    totalCount: number;
    remainingCount: number;
    lastGeneratedAt: string | null;
  } | null>(null);
  const [generatedCodes, setGeneratedCodes] = useState<string[]>([]);
  const [generatingCodes, setGeneratingCodes] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyCodesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    router.replace('/login?next=/portal/akun/mfa');
  }, [router]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      if (copyCodesTimerRef.current) clearTimeout(copyCodesTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (resetOtpCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResetOtpCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resetOtpCooldown]);

  const loadRecoveryStats = useCallback(async () => {
    try {
      const res = await fetch('/api/akun/mfa/recovery-codes', { cache: 'no-store' });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => null);
      if (!isMountedRef.current) return;
      if (res.ok && data) {
        setRecoveryStats({
          totalCount: Number(data.totalCount || 0),
          remainingCount: Number(data.remainingCount || 0),
          lastGeneratedAt: data.lastGeneratedAt || null,
        });
      }
    } catch {
      // ignore non-blocking recovery stats error
    }
  }, [handleSessionExpired]);

  async function executeGenerateRecoveryCodes() {
    if (generatingCodes) return;
    setGeneratingCodes(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/akun/mfa/recovery-codes', { method: 'POST' });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        setConfirmRegenerateCodes(false);
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (res.ok && Array.isArray(data.codes)) {
        setConfirmRegenerateCodes(false);
        setGeneratedCodes(data.codes);
        setRecoveryStats({
          totalCount: data.codes.length,
          remainingCount: data.codes.length,
          lastGeneratedAt: new Date().toISOString(),
        });
        setFeedback({
          type: 'success',
          text: data.message || 'Kode pemulihan cadangan MFA berhasil dibuat.',
        });
      } else {
        setConfirmRegenerateCodes(false);
        setFeedback({
          type: 'error',
          text: data.error || 'Gagal membuat kode pemulihan cadangan MFA.',
        });
      }
    } catch {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: 'Terjadi kesalahan jaringan.' });
      }
    } finally {
      if (isMountedRef.current) {
        setGeneratingCodes(false);
      }
    }
  }

  function handleClickGenerateRecoveryCodes() {
    if (generatingCodes) return;
    if (recoveryStats && recoveryStats.totalCount > 0) {
      setConfirmRegenerateCodes(true);
      return;
    }
    void executeGenerateRecoveryCodes();
  }

  const loadFactors = useCallback(async () => {
    if (!isSupabaseConfigured()) {
      if (isMountedRef.current) setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.auth.mfa.listFactors();
      if (!isMountedRef.current) return;
      if (error) {
        setFeedback({ type: 'error', text: 'Gagal memuat daftar perangkat MFA.' });
        return;
      }
      setFactors(data?.totp || []);
    } catch {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: 'Terjadi kesalahan saat memuat pengaturan MFA.' });
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadFactors();
      void loadRecoveryStats();
    }, 0);
    return () => clearTimeout(id);
  }, [loadFactors, loadRecoveryStats]);

  async function handleStartEnroll() {
    if (busy) return;
    if (!isSupabaseConfigured()) {
      setFeedback({ type: 'error', text: 'Layanan autentikasi belum dikonfigurasi.' });
      return;
    }
    setFeedback(null);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: friendlyName.trim() || 'SiM-M Authenticator',
      });
      if (!isMountedRef.current) return;
      if (error || !data) {
        setFeedback({ type: 'error', text: error?.message || 'Gagal memulai aktivasi MFA.' });
        return;
      }
      setEnrolling({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
      });
      setVerifyCode('');
      setVerifyFailed(false);
    } catch {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: 'Terjadi kesalahan saat menyiapkan QR Code MFA.' });
      }
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  }

  async function handleCancelEnroll() {
    if (busy) return;
    const current = enrolling;
    setEnrolling(null);
    setVerifyCode('');
    setVerifyFailed(false);
    setCopiedSecret(false);
    if (current && isSupabaseConfigured()) {
      try {
        const supabase = createSupabaseBrowserClient();
        await supabase.auth.mfa.unenroll({ factorId: current.factorId });
      } catch {
        // Abaikan jika gagal membersihkan faktor unverified
      }
    }
  }

  async function copyTextSafely(text: string): Promise<boolean> {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Lanjut ke fallback textarea
      }
    }
    if (typeof document === 'undefined') return false;
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }

  async function handleCopySecret() {
    if (!enrolling?.secret) return;
    const ok = await copyTextSafely(enrolling.secret);
    if (!isMountedRef.current) return;
    if (!ok) {
      setFeedback({ type: 'error', text: 'Gagal menyalin secret ke clipboard.' });
      return;
    }
    setCopiedSecret(true);
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setCopiedSecret(false);
    }, 2000);
  }

  async function handleCopyRecoveryCodes() {
    if (generatedCodes.length === 0) return;
    const ok = await copyTextSafely(generatedCodes.join('\n'));
    if (!isMountedRef.current) return;
    if (!ok) {
      setFeedback({ type: 'error', text: 'Gagal menyalin kode pemulihan ke clipboard.' });
      return;
    }
    setCopiedCodes(true);
    if (copyCodesTimerRef.current) clearTimeout(copyCodesTimerRef.current);
    copyCodesTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setCopiedCodes(false);
    }, 2500);
  }

  async function submitVerifyEnroll(overrideCode?: string) {
    if (!enrolling || busy) return;
    const cleanCode = (overrideCode ?? verifyCode).replace(/\D/g, '');
    if (cleanCode.length !== 6) {
      setVerifyFailed(true);
      setVerifyErrorNonce((n) => n + 1);
      setFeedback({
        type: 'error',
        text: 'Masukkan 6 digit kode verifikasi dari aplikasi Authenticator.',
      });
      return;
    }
    setFeedback(null);
    setVerifyFailed(false);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrolling.factorId,
        code: cleanCode,
      });
      if (!isMountedRef.current) return;
      if (error) {
        setVerifyFailed(true);
        setVerifyErrorNonce((n) => n + 1);
        setFeedback({
          type: 'error',
          text: 'Kode verifikasi tidak valid atau sudah kedaluwarsa. Periksa kembali aplikasi Authenticator Anda.',
        });
      } else {
        setEnrolling(null);
        setVerifyCode('');
        setVerifyFailed(false);
        setCopiedSecret(false);
        setFeedback({ type: 'success', text: 'MFA Authenticator berhasil diaktifkan.' });
        await loadFactors();
      }
    } catch {
      if (isMountedRef.current) {
        setVerifyFailed(true);
        setVerifyErrorNonce((n) => n + 1);
        setFeedback({ type: 'error', text: 'Terjadi kesalahan saat memverifikasi kode MFA.' });
      }
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  }

  async function handleVerifyEnroll(e: React.FormEvent) {
    e.preventDefault();
    await submitVerifyEnroll();
  }

  async function handleUnenroll(factorId: string) {
    if (busy) return;
    setFeedback(null);
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.mfa.unenroll({ factorId });
      if (!isMountedRef.current) return;
      if (error) {
        setFeedback({ type: 'error', text: 'Gagal menghapus perangkat MFA. Silakan coba lagi.' });
      } else {
        if (enrolling?.factorId === factorId) {
          setEnrolling(null);
          setVerifyCode('');
        }
        setConfirmUnenroll(null);
        setFeedback({ type: 'success', text: 'Faktor MFA berhasil dihapus.' });
        await loadFactors();
      }
    } catch {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: 'Terjadi kesalahan saat menghapus perangkat MFA.' });
      }
    } finally {
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  }

  async function handleSendResetOtp() {
    if (sendingResetOtp || resettingMfa || resetOtpCooldown > 0) return;
    setFeedback(null);
    setSendingResetOtp(true);
    try {
      const res = await fetch('/api/akun/otp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ purpose: 'reset_mfa' }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (!res.ok) {
        setFeedback({ type: 'error', text: data.error || 'Gagal mengirim OTP.' });
      } else {
        setResetOtpSent(true);
        setResetOtp('');
        setResetOtpCooldown(60);
        setFeedback({ type: 'success', text: data.message || 'Kode OTP dikirim ke email Anda.' });
      }
    } catch {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: 'Koneksi gagal saat mengirim kode OTP.' });
      }
    } finally {
      if (isMountedRef.current) {
        setSendingResetOtp(false);
      }
    }
  }

  async function handleResetMfa(e: React.FormEvent) {
    e.preventDefault();
    if (resettingMfa) return;
    if (!resetPassword) {
      setFeedback({ type: 'error', text: 'Kata sandi saat ini wajib diisi.' });
      return;
    }
    const cleanOtp = resetOtp.trim();
    if (cleanOtp.length !== 6) {
      setFeedback({ type: 'error', text: 'Masukkan 6 digit kode OTP email.' });
      return;
    }
    setFeedback(null);
    setResettingMfa(true);
    try {
      const res = await fetch('/api/akun/mfa/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: resetPassword,
          otpCode: cleanOtp,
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
        setFeedback({ type: 'error', text: data.error || 'Gagal mereset MFA.' });
      } else {
        setResetPassword('');
        setResetOtp('');
        setResetOtpSent(false);
        setEnrolling(null);
        setVerifyCode('');
        setFeedback({ type: 'success', text: data.message || 'Berhasil mereset MFA.' });
        await loadFactors();
      }
    } catch {
      if (isMountedRef.current) {
        setFeedback({ type: 'error', text: 'Koneksi gagal saat mereset MFA.' });
      }
    } finally {
      if (isMountedRef.current) {
        setResettingMfa(false);
      }
    }
  }

  const verifiedCount = factors.filter((f) => f.status === 'verified').length;

  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Memuat pengaturan MFA"
        className="max-w-5xl mx-auto space-y-5 animate-pulse"
      >
        <div className="glass-card rounded-3xl p-5 sm:p-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-slate-200 shrink-0" />
            <div className="space-y-2">
              <div className="h-5 w-48 rounded-lg bg-slate-200" />
              <div className="h-3.5 w-72 max-w-full rounded-lg bg-slate-200/80" />
            </div>
          </div>
          <div className="h-7 w-24 rounded-full bg-slate-200" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
          <div className="md:col-span-6 glass-card rounded-3xl p-6 h-56" />
          <div className="md:col-span-6 space-y-5">
            <div className="glass-card rounded-3xl p-6 h-36" />
            <div className="glass-card rounded-3xl p-6 h-56" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-5 sm:space-y-6 min-w-0 overflow-x-clip">
      {/* Status Ringkas Keamanan MFA */}
      <div className="glass-card rounded-3xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3.5 min-w-0">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
              verifiedCount > 0
                ? 'bg-emerald-100 text-emerald-700'
                : 'bg-amber-100 text-amber-700'
            }`}
          >
            {verifiedCount > 0 ? (
              <ShieldCheck className="w-5 h-5" />
            ) : (
              <ShieldAlert className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">
              Autentikasi Dua Faktor (MFA)
            </h1>
            <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
              {verifiedCount > 0
                ? `Akun Anda dilindungi oleh ${verifiedCount} perangkat Authenticator aktif.`
                : 'Belum ada perangkat MFA aktif. Aktifkan Authenticator untuk keamanan ekstra.'}
            </p>
          </div>
        </div>
        <span
          className={`self-start sm:self-center shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold ${
            verifiedCount > 0
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-amber-50 border border-amber-200 text-amber-800'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full ${
              verifiedCount > 0 ? 'bg-emerald-500' : 'bg-amber-500'
            }`}
          />
          {verifiedCount > 0 ? 'MFA Aktif' : 'MFA Nonaktif'}
        </span>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`p-3.5 sm:p-4 rounded-2xl text-xs font-medium flex items-start sm:items-center justify-between gap-3 ${
            feedback.type === 'error'
              ? 'bg-rose-50 border border-rose-200 text-rose-700'
              : 'bg-emerald-50 border border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            {feedback.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <span className="break-words leading-relaxed">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Tutup notifikasi"
            className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 transition shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6">
        {/* Tambah Faktor MFA */}
        <div className="md:col-span-6 min-w-0 glass-card rounded-3xl p-4 sm:p-6 space-y-4 h-fit">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Aktifkan Authenticator (TOTP)</span>
            </h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Gunakan Google Authenticator, Microsoft Authenticator, atau Authy untuk verifikasi dua langkah.
            </p>
          </div>

          {!enrolling ? (
            <div className="space-y-3.5">
              <div>
                <label
                  htmlFor="mfa-friendly-name"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  Label Perangkat
                </label>
                <input
                  id="mfa-friendly-name"
                  type="text"
                  disabled={busy}
                  value={friendlyName}
                  onChange={(e) => setFriendlyName(e.target.value)}
                  placeholder="Contoh: HP Utama"
                  maxLength={50}
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition disabled:bg-slate-100"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={handleStartEnroll}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                <span>{busy ? 'Menyiapkan QR...' : 'Daftarkan MFA Baru'}</span>
              </button>
            </div>
          ) : (
            <form onSubmit={handleVerifyEnroll} className="space-y-4">
              <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-col items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={enrolling.qrCode}
                  alt="QR Code MFA"
                  className="w-44 h-44 max-w-full rounded-lg border border-slate-100"
                />
                <div className="w-full min-w-0 text-center space-y-1.5">
                  <p className="text-[11px] text-slate-500">Atau masukkan secret manual:</p>
                  <div className="flex items-center justify-center gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 min-w-0">
                    <p className="font-mono text-xs font-bold text-slate-800 break-all select-all min-w-0">
                      {enrolling.secret}
                    </p>
                    <button
                      type="button"
                      onClick={handleCopySecret}
                      title="Salin secret"
                      aria-label="Salin secret MFA"
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 transition shrink-0"
                    >
                      {copiedSecret ? (
                        <Check className="w-4 h-4 text-emerald-600" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <label
                  htmlFor="mfa-verify-code"
                  className="block text-xs font-semibold text-slate-700 mb-2"
                >
                  Kode 6 Digit dari Aplikasi Authenticator
                </label>
                <CodeBoxInput
                  id="mfa-verify-code"
                  value={verifyCode}
                  onChange={(val) => {
                    setVerifyCode(val);
                    if (val.length > 0 && verifyFailed) setVerifyFailed(false);
                  }}
                  onComplete={(code) => void submitVerifyEnroll(code)}
                  onAutoReset={() => setVerifyCode('')}
                  required
                  invalid={verifyFailed}
                  shakeTrigger={verifyErrorNonce}
                  autoResetOnShake
                  disabled={busy}
                  align="start"
                  size="md"
                  ariaLabel="Kode 6 digit dari aplikasi Authenticator"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="submit"
                  disabled={busy || verifyCode.trim().length !== 6}
                  aria-busy={busy || undefined}
                  className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition"
                >
                  {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{busy ? 'Memverifikasi...' : 'Verifikasi & Aktifkan'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCancelEnroll}
                  className="min-h-[42px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 text-xs font-semibold transition"
                >
                  Batal
                </button>
              </div>
            </form>
          )}
        </div>

        {/* Daftar Faktor MFA + Reset MFA */}
        <div className="md:col-span-6 min-w-0 space-y-5 sm:space-y-6">
          <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Perangkat MFA Terdaftar ({factors.length})</span>
            </h2>

            {factors.length === 0 ? (
              <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80 text-xs text-slate-600">
                Belum ada perangkat MFA terdaftar pada akun Anda.
              </div>
            ) : (
              <div className="space-y-2.5">
                {factors.map((f) => (
                  <div
                    key={f.id}
                    className="modular-card rounded-2xl p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 text-xs truncate">
                        {f.friendly_name || 'Authenticator App'}
                      </p>
                      <span
                        className={`inline-block mt-1.5 text-[10px] font-semibold px-2.5 py-0.5 rounded-full ${
                          f.status === 'verified'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/70'
                            : 'bg-amber-50 text-amber-700 border border-amber-200/70'
                        }`}
                      >
                        {f.status === 'verified' ? 'AKTIF' : 'MENUNGGU VERIFIKASI'}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmUnenroll(f)}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center p-2 rounded-xl text-rose-600 hover:bg-rose-50 disabled:opacity-50 transition shrink-0"
                      title="Hapus MFA"
                      aria-label={`Hapus perangkat ${f.friendly_name || 'Authenticator App'}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Kartu Reset MFA */}
          <form onSubmit={handleResetMfa} className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
            <div>
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Reset Semua MFA</span>
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Kehilangan perangkat Authenticator? Verifikasi dengan{' '}
                <strong>Kata Sandi Saat Ini</strong> dan <strong>Kode OTP Email</strong> untuk mereset seluruh faktor MFA.
              </p>
            </div>

            <PasswordInput
              label="Kata Sandi Saat Ini"
              value={resetPassword}
              onChange={setResetPassword}
              disabled={resettingMfa}
              maxLength={128}
              autoComplete="current-password"
              placeholder="Masukkan kata sandi sekarang"
            />

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="mfa-reset-otp"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Kode OTP Email (6 Digit)
                </label>
                <button
                  type="button"
                  disabled={sendingResetOtp || resettingMfa || resetOtpCooldown > 0}
                  aria-busy={sendingResetOtp || undefined}
                  onClick={handleSendResetOtp}
                  className="min-h-[34px] inline-flex items-center justify-center gap-1.5 bg-slate-900 hover:bg-emerald-700 disabled:opacity-60 text-white px-3.5 py-1.5 rounded-xl text-xs font-semibold transition shrink-0"
                >
                  {sendingResetOtp ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {sendingResetOtp
                      ? 'Mengirim...'
                      : resetOtpCooldown > 0
                        ? `Kirim Ulang (${resetOtpCooldown}d)`
                        : resetOtpSent
                          ? 'Kirim Ulang'
                          : 'Kirim OTP'}
                  </span>
                </button>
              </div>
              <CodeBoxInput
                id="mfa-reset-otp"
                value={resetOtp}
                onChange={setResetOtp}
                required
                disabled={resettingMfa}
                align="start"
                size="sm"
                ariaLabel="Kode OTP Email 6 digit"
              />
            </div>

            <button
              type="submit"
              disabled={resettingMfa || !resetPassword.trim() || resetOtp.trim().length !== 6}
              aria-busy={resettingMfa || undefined}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition"
            >
              {resettingMfa && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{resettingMfa ? 'Mereset MFA...' : 'Reset Semua MFA'}</span>
            </button>
          </form>
        </div>
      </div>

      {/* Backup Recovery Codes MFA */}
      <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Kode Pemulihan Cadangan (Backup Recovery Codes)</span>
            </h2>
            <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
              Buat 8 kode pemulihan satu kali pakai sebagai cadangan apabila perangkat Authenticator
              Anda hilang atau rusak. Kode hanya ditampilkan sekali saat dibuat.
            </p>
          </div>
          <button
            type="button"
            disabled={generatingCodes}
            aria-busy={generatingCodes || undefined}
            onClick={handleClickGenerateRecoveryCodes}
            className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition shrink-0"
          >
            {generatingCodes ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RotateCcw className="w-3.5 h-3.5" />
            )}
            <span>
              {recoveryStats && recoveryStats.totalCount > 0
                ? 'Buat Ulang 8 Kode Cadangan'
                : 'Buat 8 Kode Cadangan'}
            </span>
          </button>
        </div>

        {recoveryStats && (
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 bg-slate-50 border border-slate-200/80 rounded-2xl px-4 py-3">
            <span>
              Sisa kode aktif:{' '}
              <strong className="text-emerald-700 tabular-nums">
                {recoveryStats.remainingCount} / {recoveryStats.totalCount}
              </strong>
            </span>
            {recoveryStats.lastGeneratedAt &&
              !Number.isNaN(new Date(recoveryStats.lastGeneratedAt).getTime()) && (
                <span>
                  • Terakhir dibuat:{' '}
                  <strong className="tabular-nums">
                    {new Date(recoveryStats.lastGeneratedAt).toLocaleString('id-ID')}
                  </strong>
                </span>
              )}
          </div>
        )}

        {generatedCodes.length > 0 && (
          <div className="rounded-2xl bg-amber-50/90 border border-amber-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-amber-900">
                Simpan kode ini sekarang — tidak akan ditampilkan kembali setelah halaman ditutup:
              </p>
              <button
                type="button"
                onClick={() => void handleCopyRecoveryCodes()}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11px] font-semibold hover:bg-amber-100/50 transition"
              >
                {copiedCodes ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCodes ? 'Tersalin!' : 'Salin Semua Kode'}</span>
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {generatedCodes.map((code) => (
                <div
                  key={code}
                  className="px-3 py-2 rounded-xl bg-white border border-amber-200 font-mono text-xs font-bold text-center text-slate-900 tracking-wider select-all"
                >
                  {code}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Modal Konfirmasi Hapus Faktor MFA */}
      <Modal
        open={Boolean(confirmUnenroll)}
        onClose={() => setConfirmUnenroll(null)}
        disableClose={busy}
        title="Hapus Perangkat MFA?"
        description={confirmUnenroll?.friendly_name || 'Authenticator App'}
        maxWidthClass="max-w-md"
      >
        {confirmUnenroll && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed break-words">
              Perangkat <strong>{confirmUnenroll.friendly_name || 'Authenticator App'}</strong> akan
              dihapus dari akun Anda dan tidak dapat lagi digunakan untuk verifikasi login.
            </p>

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmUnenroll(null)}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 text-xs font-semibold transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                aria-busy={busy || undefined}
                onClick={() => void handleUnenroll(confirmUnenroll.id)}
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold transition"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>{busy ? 'Menghapus...' : 'Ya, Hapus Perangkat'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Konfirmasi Buat Ulang Kode Pemulihan */}
      <Modal
        open={confirmRegenerateCodes}
        onClose={() => setConfirmRegenerateCodes(false)}
        disableClose={generatingCodes}
        title="Buat Ulang 8 Kode Pemulihan?"
        description="Seluruh kode pemulihan lama Anda akan hangus dan tidak berlaku lagi."
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-600 leading-relaxed">
            Saat ini Anda masih memiliki{' '}
            <strong>{recoveryStats?.remainingCount ?? 0} kode pemulihan aktif</strong>. Membuat
            ulang akan menonaktifkan seluruh kode sebelumnya dan menggantinya dengan 8 kode baru.
          </p>
          <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={generatingCodes}
              onClick={() => setConfirmRegenerateCodes(false)}
              className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 text-xs font-semibold transition"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={generatingCodes}
              aria-busy={generatingCodes || undefined}
              onClick={() => void executeGenerateRecoveryCodes()}
              className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold transition"
            >
              {generatingCodes ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>{generatingCodes ? 'Membuat Kode...' : 'Ya, Buat Ulang Kode'}</span>
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
