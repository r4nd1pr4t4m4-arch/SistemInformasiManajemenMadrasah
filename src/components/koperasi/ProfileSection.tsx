'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  IdCard,
  KeyRound,
  Loader2,
  Lock,
  Printer,
  RefreshCw,
  Save,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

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
    simmsPrimaryRole: string;
    isUmum: boolean;
    avatarUrl: string | null;
    editLocks: Record<string, string>;
    joinedAt: string;
  };
  qrDataUrl: string;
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
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);

  const cardModalRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const savingProfileRef = useRef(false);
  const uploadingAvatarRef = useRef(false);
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

  const passwordChecks = useMemo(
    () => [
      { key: 'len', label: 'Min. 10 karakter', ok: newPassword.length >= 10 },
      { key: 'upper', label: 'Huruf besar', ok: /[A-Z]/.test(newPassword) },
      { key: 'lower', label: 'Huruf kecil', ok: /[a-z]/.test(newPassword) },
      { key: 'num', label: 'Angka', ok: /[0-9]/.test(newPassword) },
      { key: 'sym', label: 'Simbol khusus', ok: /[^A-Za-z0-9]/.test(newPassword) },
    ],
    [newPassword]
  );

  const isPasswordStrong = passwordChecks.every((c) => c.ok);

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
  const joinedLabel = formatDateSafe(p.joinedAt);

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

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    if (changingPasswordRef.current) return;
    if (!currentPassword) {
      onToast('Kata sandi lama wajib diisi.', 'error');
      return;
    }
    if (!isPasswordStrong) {
      onToast(
        'Kata sandi baru belum memenuhi syarat (min. 10 karakter, huruf besar, huruf kecil, angka, dan simbol khusus).',
        'error'
      );
      return;
    }
    if (newPassword === currentPassword) {
      onToast('Kata sandi baru tidak boleh sama dengan kata sandi lama.', 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      onToast('Konfirmasi kata sandi baru tidak cocok.', 'error');
      return;
    }

    changingPasswordRef.current = true;
    setChangingPassword(true);
    try {
      const res = await fetch('/api/koperasi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CHANGE_PASSWORD', currentPassword, newPassword }),
      });
      if (handleAuthExpired(res.status)) return;

      const resData = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !resData) {
        onToast(resData?.error || 'Gagal mengganti kata sandi.', 'error');
        return;
      }
      onToast(resData.message || 'Kata sandi berhasil diperbarui.', 'success');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch {
      onToast('Gagal terhubung ke server saat mengganti kata sandi.', 'error');
    } finally {
      changingPasswordRef.current = false;
      setChangingPassword(false);
    }
  };

  return (
    <div className="min-w-0 space-y-6 max-w-3xl">
      {/* Kartu Anggota Digital Preview */}
      <div className="rounded-2xl bg-gradient-to-r from-emerald-700 to-teal-800 p-5 text-white flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between shadow-sm">
        <div className="flex items-center gap-4 min-w-0">
          {p.avatarUrl && !brokenAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={p.avatarUrl}
              alt={p.fullName}
              onError={() => setBrokenAvatar(true)}
              className="h-14 w-14 rounded-2xl object-cover border-2 border-white/40 shrink-0"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15 shrink-0">
              <User className="h-7 w-7" aria-hidden="true" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs text-emerald-200 font-mono font-semibold">{p.memberCode}</p>
            <p className="text-lg font-bold truncate">{p.fullName}</p>
            <p className="text-xs text-emerald-100 truncate">
              {p.staffRole ? `${p.staffRole.replace(/_/g, ' ')} • ` : ''}
              {p.memberCategory} ({p.classOrPosition})
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCardModalOpen(true)}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white shrink-0 transition"
        >
          <IdCard className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Lihat Kartu Anggota Digital</span>
        </button>
      </div>

      {/* Informasi Profil */}
      <form
        onSubmit={saveProfile}
        noValidate
        className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 text-sm text-slate-900 shadow-2xs"
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h3 className="font-bold text-slate-900">Informasi Profil</h3>
            {!p.isUmum && (
              <p className="text-xs text-slate-500 mt-0.5">
                Biodata &amp; foto profil tersinkron otomatis dari Portal Utama SiM-M.
              </p>
            )}
          </div>
          {!p.isUmum && (
            <a
              href="/portal/akun/profil"
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 shrink-0 transition"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Ubah di Profil Portal SiM-M</span>
            </a>
          )}
        </div>

        {p.isUmum && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-slate-50 p-3.5 border border-slate-200">
            <div className="text-xs min-w-0">
              <p className="font-semibold text-slate-800">Foto Profil (R2 Koperasi)</p>
              <p className="text-slate-500 mt-0.5">
                {fotoLockUntil
                  ? `Terkunci hingga ${fotoLockUntil} (cooldown 45 hari).`
                  : 'Format JPG/PNG/WebP maks. 5 MB • Cooldown ubah foto: 45 hari.'}
              </p>
            </div>
            <label
              className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0 transition ${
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

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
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
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-600"
            />
            {p.isUmum && namaLockUntil && (
              <p className="mt-1 text-[11px] text-amber-700">
                Perubahan nama dikunci hingga {namaLockUntil}.
              </p>
            )}
          </div>

          <div>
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
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm bg-slate-100 text-slate-600"
            />
          </div>

          <div>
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
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-600"
            />
          </div>

          <div>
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
              className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-100 disabled:text-slate-600"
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
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
          >
            {savingProfile ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{savingProfile ? 'Menyimpan...' : 'Simpan Profil'}</span>
          </button>
        ) : (
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Field dikunci karena tersinkron otomatis dari database utama SiM-M.</span>
          </p>
        )}
      </form>

      {/* Ganti Password */}
      <form
        onSubmit={changePassword}
        noValidate
        className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4 text-sm text-slate-900 shadow-2xs"
      >
        <h3 className="font-bold text-slate-900 flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
          <span>Ganti Kata Sandi Akun</span>
        </h3>

        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label
              htmlFor="koperasi-pw-current"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Kata Sandi Lama
            </label>
            <div className="relative">
              <input
                id="koperasi-pw-current"
                type={showCurrentPw ? 'text' : 'password'}
                autoComplete="current-password"
                disabled={changingPassword}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Kata sandi lama"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 pl-3 pr-10 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
              />
              <button
                type="button"
                disabled={changingPassword}
                onClick={() => setShowCurrentPw((v) => !v)}
                aria-label={showCurrentPw ? 'Sembunyikan kata sandi lama' : 'Tampilkan kata sandi lama'}
                aria-pressed={showCurrentPw}
                className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                {showCurrentPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="koperasi-pw-new"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Kata Sandi Baru
            </label>
            <div className="relative">
              <input
                id="koperasi-pw-new"
                type={showNewPw ? 'text' : 'password'}
                autoComplete="new-password"
                disabled={changingPassword}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min. 10 karakter"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 pl-3 pr-10 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
              />
              <button
                type="button"
                disabled={changingPassword}
                onClick={() => setShowNewPw((v) => !v)}
                aria-label={showNewPw ? 'Sembunyikan kata sandi baru' : 'Tampilkan kata sandi baru'}
                aria-pressed={showNewPw}
                className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="koperasi-pw-confirm"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Konfirmasi Baru
            </label>
            <div className="relative">
              <input
                id="koperasi-pw-confirm"
                type={showConfirmPw ? 'text' : 'password'}
                autoComplete="new-password"
                disabled={changingPassword}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ulangi kata sandi baru"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 pl-3 pr-10 py-2 text-xs focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
              />
              <button
                type="button"
                disabled={changingPassword}
                onClick={() => setShowConfirmPw((v) => !v)}
                aria-label={
                  showConfirmPw
                    ? 'Sembunyikan konfirmasi kata sandi'
                    : 'Tampilkan konfirmasi kata sandi'
                }
                aria-pressed={showConfirmPw}
                className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                {showConfirmPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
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
          disabled={changingPassword || !currentPassword || !newPassword}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-xs font-bold text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-700 transition"
        >
          {changingPassword && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          <span>{changingPassword ? 'Memperbarui...' : 'Simpan Kata Sandi Baru'}</span>
        </button>
      </form>

      {/* Modal Kartu Anggota Digital */}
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
            className="flex flex-col w-full max-w-md max-h-[90dvh] overflow-hidden rounded-3xl bg-white text-slate-900 shadow-2xl border border-slate-200"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 shrink-0">
              <h3 id="koperasi-card-modal-title" className="font-bold text-slate-900">
                Kartu Anggota Digital
              </h3>
              <button
                type="button"
                data-autofocus="true"
                onClick={() => setCardModalOpen(false)}
                aria-label="Tutup kartu anggota digital"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              <div className="rounded-2xl bg-gradient-to-br from-emerald-700 via-emerald-800 to-teal-900 p-5 text-white space-y-4 shadow-md">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wider text-emerald-200">
                      Kartu Anggota Resmi
                    </p>
                    <p className="font-extrabold text-base truncate">{namaKoperasi}</p>
                  </div>
                  <span className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-bold shrink-0">
                    {p.memberCategory}
                  </span>
                </div>
                <div className="flex flex-wrap sm:flex-nowrap items-center gap-3">
                  {p.avatarUrl && !brokenAvatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={p.avatarUrl}
                      alt={p.fullName}
                      onError={() => setBrokenAvatar(true)}
                      className="h-16 w-16 rounded-xl object-cover border-2 border-white/40 shrink-0"
                    />
                  ) : (
                    <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-white/15 shrink-0">
                      <User className="h-8 w-8" aria-hidden="true" />
                    </div>
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-base truncate">{p.fullName}</p>
                    <p className="text-xs text-emerald-100 truncate">{p.classOrPosition}</p>
                    <p className="text-xs font-mono text-emerald-200 mt-1">{p.memberCode}</p>
                    {joinedLabel && (
                      <p className="text-[10px] text-emerald-200/90 mt-0.5">
                        Bergabung: {joinedLabel}
                      </p>
                    )}
                  </div>
                  {data.qrDataUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={data.qrDataUrl}
                      alt="QR Verifikasi Anggota"
                      className="h-16 w-16 rounded-lg bg-white p-1 shrink-0"
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={() => setCardModalOpen(false)}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
              >
                <Printer className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cetak / Simpan PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
