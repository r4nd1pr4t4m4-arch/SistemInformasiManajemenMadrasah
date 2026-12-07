'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { Modal } from '@/components/ui/primitives';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import {
  DEFAULT_ACCOUNT_PROFILE,
  formatFileSize,
  normalizeAccountProfile,
  validateAvatarFile,
  type AccountProfile,
  type ToastState,
} from '@/components/portal/akun/profil/types';
import {
  BasicContactFormCard,
  ProfileOverviewAndAvatarSection,
} from '@/components/portal/akun/profil/profile-overview-and-avatar-section';
import {
  EmailChangeFormCard,
  NameChangeAndHistorySection,
} from '@/components/portal/akun/profil/name-change-and-history-section';

interface AvatarDraft {
  dataUrl: string;
  fileName: string;
  fileSize: number;
}

export default function AkunProfilPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ status: number | null; message: string } | null>(
    null
  );
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarDraft, setAvatarDraft] = useState<AvatarDraft | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const profileAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);
  const redirectingRef = useRef(false);
  const [profile, setProfile] = useState<AccountProfile>(DEFAULT_ACCOUNT_PROFILE);
  const [savedPhone, setSavedPhone] = useState('');

  const showToast = useCallback((type: 'ok' | 'err', msg: string) => {
    if (!isMountedRef.current) return;
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, msg });
    toastTimerRef.current = setTimeout(() => {
      if (isMountedRef.current) setToast(null);
    }, 4500);
  }, []);

  const handleSessionExpired = useCallback(() => {
    if (redirectingRef.current) return;
    redirectingRef.current = true;
    clearPortalSessionCache();
    showToast('err', 'Sesi login Anda telah berakhir. Mengalihkan ke halaman login...');
    router.replace('/login?next=/portal/akun/profil');
  }, [router, showToast]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      profileAbortRef.current?.abort();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadProfile = useCallback(async () => {
    profileAbortRef.current?.abort();
    const controller = new AbortController();
    profileAbortRef.current = controller;
    setLoadError(null);
    try {
      const res = await fetch('/api/akun/profil', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!res.ok) {
        setLoadError({
          status: res.status,
          message:
            res.status === 403
              ? data.error || 'Akses ditolak. Akun Anda tidak memiliki izin membuka halaman ini.'
              : data.error || 'Gagal memuat profil akun.',
        });
        return;
      }
      if (data.profile) {
        const normalized = normalizeAccountProfile(data.profile);
        setProfile(normalized);
        setSavedPhone(normalized.phone || '');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLoadError({
          status: null,
          message: 'Tidak dapat terhubung ke server untuk memuat profil akun.',
        });
      }
    } finally {
      if (!controller.signal.aborted && isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [handleSessionExpired]);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadProfile();
    }, 0);
    return () => clearTimeout(id);
  }, [loadProfile]);

  async function handleSaveBasic(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/akun/profil', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: profile.phone,
        }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (res.ok) {
        showToast('ok', 'Profil akun berhasil diperbarui.');
        await loadProfile();
      } else {
        showToast('err', data.error || 'Gagal memperbarui profil.');
      }
    } catch {
      if (isMountedRef.current) {
        showToast('err', 'Tidak dapat terhubung ke server.');
      }
    } finally {
      if (isMountedRef.current) {
        setSaving(false);
      }
    }
  }

  function handleAvatarFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploadingAvatar) return;

    const validationError = validateAvatarFile(file, profile);
    if (validationError) {
      showToast('err', validationError);
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => {
      if (!isMountedRef.current) return;
      showToast('err', 'Gagal membaca file foto yang dipilih.');
    };
    reader.onload = () => {
      if (!isMountedRef.current) return;
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) {
        showToast('err', 'File foto tidak valid.');
        return;
      }
      setAvatarDraft({
        dataUrl,
        fileName: file.name,
        fileSize: file.size,
      });
    };
    reader.readAsDataURL(file);
  }

  async function handleConfirmAvatarUpload() {
    if (!avatarDraft || uploadingAvatar) return;
    setUploadingAvatar(true);
    try {
      const res = await fetch('/api/akun/avatar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          avatar_url: avatarDraft.dataUrl,
        }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        setAvatarDraft(null);
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (res.ok) {
        setAvatarDraft(null);
        showToast('ok', data.message || 'Foto profil berhasil diunggah dan menunggu persetujuan Admin.');
        await loadProfile();
      } else {
        showToast('err', data.error || 'Gagal mengunggah foto profil.');
      }
    } catch {
      if (isMountedRef.current) {
        showToast('err', 'Tidak dapat terhubung ke server saat mengunggah foto.');
      }
    } finally {
      if (isMountedRef.current) {
        setUploadingAvatar(false);
      }
    }
  }

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto space-y-6" aria-busy="true" aria-label="Memuat profil akun">
        <div className="glass-card rounded-3xl p-5 sm:p-6 animate-pulse flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="h-5 w-40 rounded-lg bg-slate-200" />
            <div className="h-3.5 w-64 max-w-full rounded-lg bg-slate-200/80" />
          </div>
          <div className="flex gap-2">
            <div className="h-9 w-28 rounded-xl bg-slate-200/80" />
            <div className="h-9 w-28 rounded-xl bg-slate-200/80" />
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6">
          <div className="md:col-span-5 glass-card rounded-3xl p-6 space-y-5 animate-pulse">
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-2xl bg-slate-200 shrink-0" />
              <div className="space-y-2 flex-1 min-w-0">
                <div className="h-5 w-3/4 rounded-lg bg-slate-200" />
                <div className="h-3.5 w-1/2 rounded-lg bg-slate-200/80" />
              </div>
            </div>
            <div className="h-28 rounded-2xl bg-slate-200/70" />
            <div className="flex gap-2">
              <div className="h-6 w-20 rounded-full bg-slate-200" />
              <div className="h-6 w-24 rounded-full bg-slate-200" />
            </div>
          </div>
          <div className="md:col-span-7 space-y-5 animate-pulse">
            <div className="glass-card rounded-3xl p-6 h-56" />
            <div className="glass-card rounded-3xl p-6 h-48" />
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div
        role="alert"
        className="max-w-5xl mx-auto rounded-3xl border border-rose-200 bg-rose-50 p-6 text-xs text-rose-800 flex flex-wrap items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="break-words leading-relaxed">{loadError.message}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {loadError.status === 403 ? (
            <Link
              href="/portal"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white border border-rose-200 font-semibold text-rose-800 hover:bg-rose-100/60 transition"
            >
              Kembali ke Portal
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void loadProfile();
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white border border-rose-200 font-semibold hover:bg-rose-100/60 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
            </button>
          )}
        </div>
      </div>
    );
  }

  const isPhoneDirty = (profile.phone || '') !== savedPhone;
  const pendingApprovalCount =
    (profile.pendingAvatarRequest ? 1 : 0) + (profile.pendingNameRequest ? 1 : 0);

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {toast && (
        <div
          role={toast.type === 'ok' ? 'status' : 'alert'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'ok'
              ? 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
              : 'bg-rose-50/95 border-rose-200 text-rose-950'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
            )}
            <span className="leading-relaxed break-words">{toast.msg}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Ringkas & Pintasan Keamanan Akun */}
      <div className="glass-card rounded-3xl p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">
            Profil & Identitas Akun
          </h1>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Kelola foto profil, nomor kontak, pengajuan perubahan nama resmi, dan alamat email akun Anda.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {pendingApprovalCount > 0 && (
            <span className="inline-flex items-center gap-1.5 rounded-xl bg-amber-50 border border-amber-200 px-3 py-1.5 text-[11px] font-semibold text-amber-900">
              {pendingApprovalCount} Menunggu Persetujuan
            </span>
          )}
          <Link
            href="/portal/akun/mfa"
            className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              profile.mfaEnabled
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100/70'
                : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {profile.mfaEnabled ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" />
            )}
            {profile.mfaEnabled ? 'MFA Aktif' : 'Aktifkan MFA'}
          </Link>
          <Link
            href="/portal/akun/kata-sandi"
            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition"
          >
            <KeyRound className="w-3.5 h-3.5 text-slate-500" />
            Kata Sandi
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 sm:gap-6">
        <ProfileOverviewAndAvatarSection
          profile={profile}
          uploadingAvatar={uploadingAvatar}
          onAvatarFileSelect={handleAvatarFileSelect}
        />

        <div className="md:col-span-7 space-y-5 sm:space-y-6 min-w-0">
          <BasicContactFormCard
            fullName={profile.full_name}
            phone={profile.phone}
            isDirty={isPhoneDirty}
            saving={saving}
            onPhoneChange={(cleanPhone) => setProfile((prev) => ({ ...prev, phone: cleanPhone }))}
            onSubmit={handleSaveBasic}
          />

          <NameChangeAndHistorySection
            profile={profile}
            showToast={showToast}
            onRefresh={loadProfile}
            onSessionExpired={handleSessionExpired}
          />

          <EmailChangeFormCard
            currentEmail={profile.email}
            mfaEnabled={Boolean(profile.mfaEnabled)}
            showToast={showToast}
            onRefresh={loadProfile}
            onSessionExpired={handleSessionExpired}
          />
        </div>
      </div>

      {/* Modal Pratinjau & Konfirmasi Unggah Foto Profil */}
      <Modal
        open={Boolean(avatarDraft)}
        onClose={() => setAvatarDraft(null)}
        disableClose={uploadingAvatar}
        title="Konfirmasi Unggah Foto Profil"
        description="Pastikan foto yang dipilih sudah sesuai. Pengajuan akan ditinjau Admin dan foto profil memiliki jeda pergantian 45 hari setelah disetujui."
        maxWidthClass="max-w-md"
      >
        {avatarDraft && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 flex flex-col items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={avatarDraft.dataUrl}
                alt="Pratinjau foto profil baru"
                className="w-32 h-32 rounded-2xl object-cover border-2 border-emerald-200 shadow-sm"
              />
              <div className="text-center min-w-0 w-full">
                <p className="text-xs font-semibold text-slate-800 truncate">
                  {avatarDraft.fileName}
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Ukuran file: {formatFileSize(avatarDraft.fileSize)}
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                disabled={uploadingAvatar}
                onClick={() => setAvatarDraft(null)}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={uploadingAvatar}
                aria-busy={uploadingAvatar}
                onClick={handleConfirmAvatarUpload}
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
              >
                {uploadingAvatar ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Mengunggah...
                  </>
                ) : (
                  <>
                    <Upload className="w-3.5 h-3.5" />
                    Kirim untuk Persetujuan
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
