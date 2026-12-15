'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  IdCard,
  KeyRound,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  Send,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import { PasswordInput } from '@/components/auth/password-strength-input';
import { CodeBoxInput } from '@/components/ui/code-box-input';
import { KoperasiLightboxImage } from '@/components/koperasi/KoperasiLightboxImage';
import { KoperasiMemberCardViewer } from '@/components/koperasi/KoperasiMemberCardViewer';
import type { KoperasiCardBranding } from '@/lib/koperasi/member-card-canvas';

interface ProfileData {
  profile: {
    memberId: string;
    memberCode: string;
    fullName: string;
    email: string;
    phone: string;
    classOrPosition: string;
    birthDate: string | null;
    memberCategory: string;
    staffRole: string | null;
    status?: string | null;
    simmsPrimaryRole: string;
    isUmum: boolean;
    avatarUrl: string | null;
    editLocks: Record<string, string>;
    joinedAt: string;
  };
  branding?: KoperasiCardBranding;
}

const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

function formatDateSafe(raw: string | null | undefined): string {
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function getActiveLockLabel(iso: string | undefined): string | null {
  if (!iso) return null;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts) || ts <= Date.now()) return null;
  return formatDateSafe(iso);
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function ProfileSection({
  namaKoperasi,
  onToast,
}: {
  namaKoperasi: string;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [data, setData] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [brokenAvatar, setBrokenAvatar] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [birthDate, setBirthDate] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const cardModalRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const savingProfileRef = useRef(false);
  const uploadingAvatarRef = useRef(false);
  const sendingOtpRef = useRef(false);
  const changingPasswordRef = useRef(false);

  useFocusTrap(cardModalRef, cardModalOpen);

  // Body scroll lock & Escape untuk Modal Kartu Anggota Digital
  useEffect(() => {
    if (!cardModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setCardModalOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [cardModalOpen]);

  const handleAuthExpired = useCallback(
    (status: number): boolean => {
      if (status === 401) {
        setCardModalOpen(false);
        onToast('Sesi Koperasi Anda telah berakhir. Silakan masuk kembali.', 'error');
        router.replace('/koperasi/login?expired=1');
        return true;
      }
      return false;
    },
    [onToast, router]
  );

  const fetchProfile = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch('/api/koperasi/profile', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (handleAuthExpired(res.status)) return;

      const d = await parseJsonSafe<ProfileData & { error?: string }>(res);
      if (controller.signal.aborted) return;

      if (!res.ok || !d?.profile) {
        setLoadError(d?.error || 'Gagal memuat profil anggota Koperasi.');
        return;
      }

      setData(d);
      setLoadError(null);
      setBrokenAvatar(false);
      setFullName(d.profile.fullName || '');
      setPhone(d.profile.phone || '');
      setBirthDate(d.profile.birthDate || '');
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setLoadError('Gagal terhubung ke server saat memuat profil anggota.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [handleAuthExpired]);

  const handleRetryLoad = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    void fetchProfile();
  }, [fetchProfile]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchProfile();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [fetchProfile]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  if (loading && !data) {
    return (
      <div className="space-y-6 max-w-3xl" aria-busy="true">
        <div className="h-28 animate-pulse rounded-2xl bg-slate-200/80" />
        <div className="h-64 animate-pulse rounded-2xl bg-slate-200/80" />
        <div className="h-44 animate-pulse rounded-2xl bg-slate-200/80" />
      </div>
    );
  }

  if (!data) {
    return (
      <div
        role="alert"
        className="max-w-lg rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-xs space-y-3"
      >
        <AlertCircle className="h-8 w-8 mx-auto text-rose-600" aria-hidden="true" />
        <p className="font-bold text-slate-900">Profil Tidak Dapat Dimuat</p>
        <p className="text-xs text-slate-600 leading-relaxed">
          {loadError || 'Terjadi kendala saat memuat profil anggota Koperasi.'}
        </p>
        <button
          type="button"
          disabled={loading}
          onClick={handleRetryLoad}
          className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 transition"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Coba Lagi</span>
        </button>
      </div>
    );
  }

  const p = data.profile;
  const namaLockUntil = getActiveLockLabel(p.editLocks?.nama_until);
  const lahirLockUntil = getActiveLockLabel(p.editLocks?.lahir_until);
  const fotoLockUntil = getActiveLockLabel(p.editLocks?.foto_until);

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!p.isUmum || savingProfileRef.current) return;
    if (fullName.trim().length < 2) {
      onToast('Nama lengkap minimal 2 karakter.', 'error');
      return;
    }

    savingProfileRef.current = true;
    setSavingProfile(true);
    try {
      const res = await fetch('/api/koperasi/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim(),
          phone: phone.trim(),
          birth_date: birthDate || null,
        }),
      });
      if (handleAuthExpired(res.status)) return;

      const resData = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !resData) {
        onToast(resData?.error || 'Gagal memperbarui profil.', 'error');
        return;
      }
      onToast(resData.message || 'Profil berhasil diperbarui.', 'success');
      void fetchProfile();
    } catch {
      onToast('Gagal terhubung ke server saat menyimpan profil.', 'error');
    } finally {
      savingProfileRef.current = false;
      setSavingProfile(false);
    }
  };

  const uploadAvatar = async (file: File) => {
    if (!p.isUmum || uploadingAvatarRef.current || fotoLockUntil) return;
    if (file.size <= 0) {
      onToast('File foto tidak boleh kosong.', 'error');
      return;
    }
    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      onToast('Format foto harus JPG, PNG, atau WebP.', 'error');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      onToast('Ukuran foto maksimal 5 MB.', 'error');
      return;
    }

    uploadingAvatarRef.current = true;
    setUploadingAvatar(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/koperasi/profile', { method: 'POST', body: fd });
      if (handleAuthExpired(res.status)) return;

      const resData = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !resData) {
        onToast(resData?.error || 'Gagal mengunggah foto profil.', 'error');
        return;
      }
      onToast(resData.message || 'Foto profil berhasil diperbarui.', 'success');
      void fetchProfile();
    } catch {
      onToast('Gagal terhubung ke server saat mengunggah foto.', 'error');
    } finally {
      uploadingAvatarRef.current = false;
      setUploadingAvatar(false);
    }
  };

  const handleSendPasswordOtp = async () => {
    if (!p.isUmum || !p.email || sendingOtpRef.current || resendCooldown > 0) return;
    sendingOtpRef.current = true;
    setSendingOtp(true);
    try {
      const res = await fetch('/api/koperasi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SEND_PASSWORD_OTP' }),
      });
      if (handleAuthExpired(res.status)) return;

      const resData = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !resData) {
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('Retry-After') || '0');
          if (Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 60) {
            setResendCooldown(Math.ceil(retryAfter));
          }
        } else if (res.status === 403) {
          void fetchProfile();
        }
        onToast(resData?.error || 'Gagal mengirim kode OTP.', 'error');
        return;
      }
      setOtpSent(true);
      setOtpCode('');
      setResendCooldown(60);
      onToast(
        resData.message ||
          `Kode OTP 6 digit telah dikirim ke ${p.email}. Periksa kotak masuk atau folder spam Anda.`,
        'success'
      );
    } catch {
      onToast('Gagal terhubung ke server saat mengirim kode OTP.', 'error');
    } finally {
      sendingOtpRef.current = false;
      setSendingOtp(false);
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!p.isUmum || changingPasswordRef.current) return;
    if (!currentPassword) {
      onToast('Masukkan kata sandi saat ini terlebih dahulu.', 'error');
      return;
    }
    if (newPassword === currentPassword) {
      onToast('Kata sandi baru harus berbeda dari kata sandi saat ini.', 'error');
      return;
    }
    const policy = validatePasswordStrength(newPassword, p.fullName);
    if (!policy.isValid) {
      onToast(`Kata sandi baru belum memenuhi syarat: ${policy.errors[0]}`, 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      onToast('Konfirmasi kata sandi baru tidak cocok.', 'error');
      return;
    }
    if (otpCode.trim().length !== 6) {
      onToast('Masukkan kode OTP 6 digit dari email Anda terlebih dahulu.', 'error');
      return;
    }

    changingPasswordRef.current = true;
    setChangingPassword(true);
    try {
      const res = await fetch('/api/koperasi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CHANGE_PASSWORD',
          currentPassword,
          otpCode: otpCode.trim(),
          newPassword,
        }),
      });
      if (handleAuthExpired(res.status)) return;

      const resData = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !resData) {
        if (res.status === 403) {
          void fetchProfile();
        }
        onToast(resData?.error || 'Gagal mengganti kata sandi.', 'error');
        return;
      }
      onToast(
        resData.message ||
          'Kata sandi berhasil diperbarui. Gunakan kata sandi baru pada login berikutnya.',
        'success'
      );
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setOtpCode('');
      setOtpSent(false);
    } catch {
      onToast('Gagal terhubung ke server saat mengganti kata sandi.', 'error');
    } finally {
      changingPasswordRef.current = false;
      setChangingPassword(false);
    }
  };

  return (
    <div className="w-full min-w-0 max-w-3xl space-y-6 overflow-x-clip">
      {/* Kartu Anggota Digital Preview */}
      <div className="rounded-2xl bg-gradient-to-r from-emerald-700 to-teal-800 p-4 sm:p-5 text-white flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between shadow-sm overflow-hidden">
        <div className="flex items-center gap-3.5 sm:gap-4 min-w-0">
          {p.avatarUrl && !brokenAvatar ? (
            <KoperasiLightboxImage
              src={p.avatarUrl}
              alt={p.fullName}
              title={p.fullName}
              subtitle={`${p.memberCode} • ${p.memberCategory}`}
              downloadFileName={`foto-${p.memberCode}`}
              compact
              onError={() => setBrokenAvatar(true)}
              className="h-14 w-14 shrink-0 overflow-hidden rounded-2xl border-2 border-white/40"
              imgClassName="h-full w-full object-cover"
              fallback={
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15 shrink-0">
                  <User className="h-7 w-7" aria-hidden="true" />
                </div>
              }
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15 shrink-0">
              <User className="h-7 w-7" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs text-emerald-200 font-mono font-semibold truncate">{p.memberCode}</p>
            <p className="text-base sm:text-lg font-bold truncate">{p.fullName}</p>
            <p className="text-xs text-emerald-100 truncate">
              {p.staffRole ? `${p.staffRole.replace(/_/g, ' ')} • ` : ''}
              {p.memberCategory} ({p.classOrPosition})
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCardModalOpen(true)}
          className="w-full sm:w-auto inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white shrink-0 transition"
        >
          <IdCard className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Lihat Kartu Anggota Digital</span>
        </button>
      </div>

      {/* Informasi Profil */}
      <form
        onSubmit={saveProfile}
        noValidate
        className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4 text-sm text-slate-900 shadow-2xs min-w-0 overflow-hidden"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h3 className="font-bold text-slate-900">Informasi Profil</h3>
            {!p.isUmum && (
              <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                Biodata &amp; foto profil tersinkron otomatis dari Portal Utama SiM-M.
              </p>
            )}
          </div>
          {!p.isUmum && (
            <a
              href="/portal/akun/profil"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 shrink-0 transition"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Ubah di Profil Portal SiM-M</span>
            </a>
          )}
        </div>

        {p.isUmum && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-slate-50 p-3.5 border border-slate-200 min-w-0">
            <div className="text-xs min-w-0">
              <p className="font-semibold text-slate-800">Foto Profil (R2 Koperasi)</p>
              <p className="text-slate-500 mt-0.5 leading-relaxed">
                {fotoLockUntil
                  ? `Terkunci hingga ${fotoLockUntil} (cooldown 45 hari).`
                  : 'Format JPG/PNG/WebP maks. 5 MB • Cooldown ubah foto: 45 hari.'}
              </p>
            </div>
            <label
              className={`w-full sm:w-auto inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0 transition ${
                uploadingAvatar || Boolean(fotoLockUntil)
                  ? 'opacity-50 pointer-events-none'
                  : 'cursor-pointer'
              }`}
            >
              {uploadingAvatar ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{uploadingAvatar ? 'Mengunggah...' : 'Ganti Foto'}</span>
              <input
                type="file"
                disabled={uploadingAvatar || Boolean(fotoLockUntil)}
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void uploadAvatar(f);
                }}
              />
            </label>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 min-w-0">
          <div className="min-w-0">
            <label
              htmlFor="koperasi-profile-fullname"
              className="block text-xs font-semibold text-slate-600 mb-1.5"
            >
              Nama Lengkap
            </label>
            <input
              id="koperasi-profile-fullname"
              disabled={!p.isUmum || savingProfile || Boolean(namaLockUntil)}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-600"
            />
            {p.isUmum && namaLockUntil && (
              <p className="mt-1 text-[11px] text-amber-700">
                Perubahan nama dikunci hingga {namaLockUntil}.
              </p>
            )}
          </div>

          <div className="min-w-0">
            <label
              htmlFor="koperasi-profile-email"
              className="block text-xs font-semibold text-slate-600 mb-1.5"
            >
              Email
            </label>
            <input
              id="koperasi-profile-email"
              disabled
              value={p.email}
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm bg-slate-100 text-slate-600"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor="koperasi-profile-phone"
              className="block text-xs font-semibold text-slate-600 mb-1.5"
            >
              Nomor HP / WhatsApp
            </label>
            <input
              id="koperasi-profile-phone"
              type="tel"
              inputMode="tel"
              disabled={!p.isUmum || savingProfile}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full min-w-0 min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-600"
            />
          </div>

          <div className="min-w-0">
            <label
              htmlFor="koperasi-profile-birthdate"
              className="block text-xs font-semibold text-slate-600 mb-1.5"
            >
              Tanggal Lahir
            </label>
            <input
              id="koperasi-profile-birthdate"
              type="date"
              disabled={!p.isUmum || savingProfile || Boolean(lahirLockUntil)}
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className="w-full min-w-0 max-w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-600"
            />
            {p.isUmum && lahirLockUntil && (
              <p className="mt-1 text-[11px] text-amber-700">
                Perubahan tanggal lahir dikunci hingga {lahirLockUntil}.
              </p>
            )}
          </div>
        </div>

        {p.isUmum ? (
          <button
            type="submit"
            disabled={savingProfile}
            className="w-full sm:w-auto inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
          >
            {savingProfile ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{savingProfile ? 'Menyimpan...' : 'Simpan Profil'}</span>
          </button>
        ) : (
          <p className="text-xs text-slate-500 flex items-start gap-1.5 leading-relaxed">
            <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>Field dikunci karena tersinkron otomatis dari database utama SiM-M.</span>
          </p>
        )}
      </form>

      {/* Ganti Password */}
      {p.isUmum ? (
        <form
          onSubmit={changePassword}
          noValidate
          className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4 text-sm text-slate-900 shadow-2xs min-w-0 overflow-hidden"
        >
          <div className="space-y-1">
            <h3 className="font-bold text-slate-900 flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
              <span>Ganti Kata Sandi Akun</span>
            </h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Masukkan <strong>Kata Sandi Saat Ini</strong> dan verifikasi melalui{' '}
              <strong>OTP Email</strong> sebelum menyimpan kata sandi baru.
            </p>
          </div>

          <PasswordInput
            id="koperasi-pw-current"
            label="Kata Sandi Saat Ini"
            value={currentPassword}
            onChange={setCurrentPassword}
            disabled={changingPassword}
            maxLength={128}
            autoComplete="current-password"
            placeholder="Masukkan kata sandi Anda sekarang"
          />

          <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-50/80 border border-slate-200/80 space-y-3 min-w-0">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-800">Verifikasi OTP Email</p>
                <p className="text-xs text-slate-500 break-all">{p.email || '-'}</p>
              </div>
              <button
                type="button"
                disabled={sendingOtp || changingPassword || !p.email || resendCooldown > 0}
                aria-busy={sendingOtp || undefined}
                onClick={() => void handleSendPasswordOtp()}
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-slate-900 hover:bg-emerald-700 disabled:opacity-60 text-white px-4 py-2 rounded-xl text-xs font-semibold transition shrink-0"
              >
                {sendingOtp ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {sendingOtp
                    ? 'Mengirim...'
                    : resendCooldown > 0
                      ? `Kirim Ulang (${resendCooldown}d)`
                      : otpSent
                        ? 'Kirim Ulang OTP'
                        : 'Kirim Kode OTP'}
                </span>
              </button>
            </div>
            <div>
              <label
                htmlFor="koperasi-pw-otp"
                className="block text-xs font-semibold text-slate-700 mb-2"
              >
                Kode OTP Email (6 Digit)
              </label>
              <CodeBoxInput
                id="koperasi-pw-otp"
                value={otpCode}
                onChange={setOtpCode}
                required
                disabled={changingPassword}
                align="start"
                size="md"
                ariaLabel="Kode OTP Email 6 digit"
              />
            </div>
          </div>

          <PasswordInput
            id="koperasi-pw-new"
            label="Kata Sandi Baru"
            value={newPassword}
            onChange={setNewPassword}
            disabled={changingPassword}
            maxLength={128}
            autoComplete="new-password"
            placeholder="Minimal 8 karakter kuat"
            showStrength={true}
            userName={p.fullName}
          />

          <div className="space-y-1.5">
            <PasswordInput
              id="koperasi-pw-confirm"
              label="Konfirmasi Kata Sandi Baru"
              value={confirmPassword}
              onChange={setConfirmPassword}
              disabled={changingPassword}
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
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Konfirmasi kata sandi cocok.</span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Konfirmasi kata sandi belum cocok.</span>
                  </>
                )}
              </p>
            )}
          </div>

          <button
            type="submit"
            aria-busy={changingPassword || undefined}
            disabled={
              changingPassword ||
              sendingOtp ||
              !currentPassword.trim() ||
              otpCode.trim().length !== 6 ||
              !newPassword.trim() ||
              !confirmPassword.trim()
            }
            className="w-full sm:w-auto inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 transition"
          >
            {changingPassword && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
            <span>
              {changingPassword ? 'Memverifikasi & Menyimpan...' : 'Verifikasi & Ganti Kata Sandi'}
            </span>
          </button>
        </form>
      ) : (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4 text-sm text-slate-900 shadow-2xs min-w-0 overflow-hidden">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 space-y-1">
              <h3 className="font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span>Ganti Kata Sandi Akun</span>
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Pengelolaan kata sandi akun SiM-M dilakukan terpusat di Portal Utama dengan
                verifikasi OTP Email atau MFA Authenticator.
              </p>
            </div>
            <a
              href="/portal/akun/kata-sandi"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 shrink-0 transition"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Ubah di Portal SiM-M</span>
            </a>
          </div>
          <p className="text-xs text-slate-500 flex items-start gap-1.5 leading-relaxed">
            <Lock className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Perubahan kata sandi melalui Koperasi dinonaktifkan untuk akun internal SiM-M.
            </span>
          </p>
        </div>
      )}

      {/* Modal Kartu Anggota Digital 2 Sisi (PNG) */}
      {cardModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-card-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCardModalOpen(false);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-3 sm:p-4"
        >
          <div
            ref={cardModalRef}
            className="flex flex-col w-full max-w-4xl max-h-[92dvh] overflow-hidden rounded-3xl bg-white text-slate-900 shadow-2xl border border-slate-200"
          >
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h3 id="koperasi-card-modal-title" className="font-bold text-slate-900 truncate">
                  Kartu Anggota Digital Koperasi (2 Sisi)
                </h3>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                  Desain Emerald Executive • Unduh PNG resolusi tinggi (1012×638 px)
                </p>
              </div>
              <button
                type="button"
                data-autofocus="true"
                onClick={() => setCardModalOpen(false)}
                aria-label="Tutup kartu anggota digital"
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5">
              <KoperasiMemberCardViewer
                member={{
                  memberCode: p.memberCode,
                  fullName: p.fullName,
                  memberCategory: p.memberCategory,
                  classOrPosition: p.classOrPosition,
                  staffRole: p.staffRole,
                  status: p.status || 'Aktif',
                  joinedAt: p.joinedAt,
                  avatarUrl: p.avatarUrl,
                  isUmum: p.isUmum,
                }}
                branding={
                  data.branding || {
                    namaKoperasi,
                  }
                }
              />
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={() => setCardModalOpen(false)}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
