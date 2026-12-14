'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, IdCard, KeyRound, Lock, Save, Upload, User, X } from 'lucide-react';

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

export function ProfileSection({
  namaKoperasi,
  onToast,
}: {
  namaKoperasi: string;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [data, setData] = useState<ProfileData | null>(null);
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [birthDate, setBirthDate] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const load = async () => {
    const res = await fetch('/api/koperasi/profile', { cache: 'no-store' });
    const d = await res.json();
    if (res.ok) {
      setData(d);
      setFullName(d.profile.fullName || '');
      setPhone(d.profile.phone || '');
      setBirthDate(d.profile.birthDate || '');
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (!data) {
    return <p className="text-sm text-slate-500">Memuat profil anggota...</p>;
  }

  const p = data.profile;

  const saveProfile = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/koperasi/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: fullName, phone, birth_date: birthDate || null }),
      });
      const resData = await res.json();
      if (!res.ok) return onToast(resData.error || 'Gagal memperbarui profil.', 'error');
      onToast(resData.message, 'success');
      load();
    } finally {
      setSaving(false);
    }
  };

  const uploadAvatar = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/koperasi/profile', { method: 'POST', body: fd });
    const resData = await res.json();
    if (!res.ok) return onToast(resData.error || 'Gagal upload foto.', 'error');
    onToast(resData.message, 'success');
    load();
  };

  const changePassword = async () => {
    if (newPassword !== confirmPassword) {
      return onToast('Konfirmasi kata sandi baru tidak cocok.', 'error');
    }
    setSaving(true);
    try {
      const res = await fetch('/api/koperasi/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CHANGE_PASSWORD', currentPassword, newPassword }),
      });
      const resData = await res.json();
      if (!res.ok) return onToast(resData.error || 'Gagal mengganti kata sandi.', 'error');
      onToast(resData.message, 'success');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      {/* Kartu Anggota Digital Preview */}
      <div className="rounded-2xl bg-gradient-to-r from-emerald-700 to-teal-800 p-5 text-white flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          {p.avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={p.avatarUrl}
              alt={p.fullName}
              className="h-14 w-14 rounded-2xl object-cover border-2 border-white/40"
            />
          ) : (
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/15">
              <User className="h-7 w-7" />
            </div>
          )}
          <div>
            <p className="text-xs text-emerald-200 font-semibold">{p.memberCode}</p>
            <p className="text-lg font-bold">{p.fullName}</p>
            <p className="text-xs text-emerald-100">
              {p.staffRole ? `${p.staffRole} • ` : ''}
              {p.memberCategory} ({p.classOrPosition})
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCardModalOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-emerald-800 hover:bg-emerald-50"
        >
          <IdCard className="h-4 w-4" />
          Lihat Kartu Anggota Digital
        </button>
      </div>

      {/* Informasi Profil */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4 text-sm">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="font-bold text-slate-900">Informasi Profil</h3>
            {!p.isUmum && (
              <p className="text-xs text-slate-500 mt-0.5">
                Biodata & foto profil tersinkron otomatis dari Portal Utama SIMMS.
              </p>
            )}
          </div>
          {!p.isUmum && (
            <a
              href="/portal/akun/profil"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Ubah di Profil Portal SIMMS
            </a>
          )}
        </div>

        {p.isUmum && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-slate-50 p-3 border border-slate-200">
            <div className="text-xs">
              <p className="font-semibold text-slate-800">Foto Profil (R2 Koperasi)</p>
              <p className="text-slate-500">Cooldown ubah foto: 45 hari.</p>
            </div>
            <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold">
              <Upload className="h-3.5 w-3.5" />
              Ganti Foto
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadAvatar(f);
                }}
              />
            </label>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Nama Lengkap</label>
            <input
              disabled={!p.isUmum}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Email</label>
            <input
              disabled
              value={p.email}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Nomor HP</label>
            <input
              disabled={!p.isUmum}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 disabled:bg-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Tanggal Lahir</label>
            <input
              type="date"
              disabled={!p.isUmum}
              value={birthDate}
              onChange={(e) => setBirthDate(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 disabled:bg-slate-100"
            />
          </div>
        </div>

        {p.isUmum ? (
          <button
            type="button"
            disabled={saving}
            onClick={saveProfile}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            Simpan Profil
          </button>
        ) : (
          <p className="text-xs text-slate-500 flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5" /> Field dikunci karena tersinkron otomatis dari database utama SIMMS.
          </p>
        )}
      </div>

      {/* Ganti Password */}
      <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4 text-sm">
        <h3 className="font-bold text-slate-900 flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-emerald-600" />
          Ganti Kata Sandi Akun
        </h3>
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Kata sandi lama"
            className="rounded-xl border border-slate-300 px-3 py-2"
          />
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Kata sandi baru (min 10)"
            className="rounded-xl border border-slate-300 px-3 py-2"
          />
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            placeholder="Konfirmasi kata sandi baru"
            className="rounded-xl border border-slate-300 px-3 py-2"
          />
        </div>
        <button
          type="button"
          disabled={saving || !currentPassword || !newPassword}
          onClick={changePassword}
          className="rounded-xl bg-slate-900 px-5 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          Simpan Kata Sandi Baru
        </button>
      </div>

      {/* Modal Kartu Anggota Digital */}
      {cardModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Kartu Anggota Digital</h3>
              <button type="button" onClick={() => setCardModalOpen(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <div className="rounded-2xl bg-gradient-to-br from-emerald-700 via-emerald-800 to-teal-900 p-5 text-white space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wider text-emerald-200">Kartu Anggota Resmi</p>
                  <p className="font-extrabold text-base truncate">{namaKoperasi}</p>
                </div>
                <span className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-bold shrink-0">
                  {p.memberCategory}
                </span>
              </div>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-3">
                {p.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.avatarUrl}
                    alt={p.fullName}
                    className="h-16 w-16 rounded-xl object-cover border-2 border-white/40"
                  />
                ) : (
                  <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-white/15">
                    <User className="h-8 w-8" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-base truncate">{p.fullName}</p>
                  <p className="text-xs text-emerald-100">{p.classOrPosition}</p>
                  <p className="text-xs font-mono text-emerald-200 mt-1">{p.memberCode}</p>
                </div>
                {data.qrDataUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={data.qrDataUrl}
                    alt="QR Verifikasi"
                    className="h-16 w-16 rounded-lg bg-white p-1"
                  />
                )}
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => window.print()}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
              >
                Cetak / Simpan PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
