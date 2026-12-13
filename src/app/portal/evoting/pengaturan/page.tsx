'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Save, Settings } from 'lucide-react';
import type { EvotingGlobalConfig } from '@/lib/evoting/types';

export default function PortalEvotingSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [canToggleMaintenance, setCanToggleMaintenance] = useState(false);
  const [institutionName, setInstitutionName] = useState('');
  const [config, setConfig] = useState<EvotingGlobalConfig | null>(null);
  const [savedBanner, setSavedBanner] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    fetch('/api/evoting/admin/settings', { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Gagal memuat pengaturan.');
        return d;
      })
      .then((d) => {
        setConfig(d.config);
        setCanToggleMaintenance(Boolean(d.canToggleMaintenance));
        setInstitutionName(d.institution?.name || '');
      })
      .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Gagal memuat pengaturan.'))
      .finally(() => setLoading(false));
  }, []);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!config) return;
    setSaving(true);
    setSavedBanner('');
    setErrorMsg('');
    try {
      const res = await fetch('/api/evoting/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          APP_TITLE: config.APP_TITLE,
          APP_SUBTITLE: config.APP_SUBTITLE,
          VOTER_LOGIN_FIELDS: config.VOTER_LOGIN_FIELDS,
          ALLOW_PUBLIC_RESULT: config.ALLOW_PUBLIC_RESULT,
          MAX_LOGIN_ATTEMPTS: config.MAX_LOGIN_ATTEMPTS,
          ...(canToggleMaintenance ? { MAINTENANCE_MODE: config.MAINTENANCE_MODE } : {}),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setErrorMsg(d.error || 'Gagal menyimpan pengaturan.');
        return;
      }
      setConfig(d.config);
      setSavedBanner('Pengaturan global eVoting berhasil disimpan.');
    } finally {
      setSaving(false);
    }
  }

  function toggleField(field: 'birthPlace' | 'birthDate') {
    if (!config) return;
    const exists = config.VOTER_LOGIN_FIELDS.includes(field);
    setConfig({
      ...config,
      VOTER_LOGIN_FIELDS: exists
        ? config.VOTER_LOGIN_FIELDS.filter((f) => f !== field)
        : [...config.VOTER_LOGIN_FIELDS, field],
    });
  }

  if (loading) {
    return (
      <div className="p-8 flex justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!config) {
    return (
      <div className="p-6">
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl text-sm">
          {errorMsg || 'Pengaturan tidak tersedia.'}
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Settings className="w-6 h-6 text-blue-600" />
          Pengaturan Global eVoting
        </h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Nama & logo madrasah otomatis disinkronkan dari pengaturan utama SIMMS ({institutionName}).
        </p>
      </div>

      {savedBanner && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {savedBanner}
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-bold text-slate-900 text-sm">Identitas Halaman eVoting</h2>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Judul Aplikasi eVoting</label>
            <input
              required
              value={config.APP_TITLE}
              onChange={(e) => setConfig({ ...config, APP_TITLE: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Subjudul / Slogan</label>
            <input
              value={config.APP_SUBTITLE}
              onChange={(e) => setConfig({ ...config, APP_SUBTITLE: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <h2 className="font-bold text-slate-900 text-sm">Field Verifikasi Login Pemilih (Global)</h2>
          <p className="text-xs text-slate-500">
            ID Pemilih (NISN/NIP/Kustom) dan PIN 5-digit selalu wajib. Anda dapat mengaktifkan field verifikasi tambahan:
          </p>
          <label className="flex items-center gap-2.5 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={config.VOTER_LOGIN_FIELDS.includes('birthPlace')}
              onChange={() => toggleField('birthPlace')}
            />
            Wajibkan Tempat Lahir (bila terisi pada data pemilih)
          </label>
          <label className="flex items-center gap-2.5 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={config.VOTER_LOGIN_FIELDS.includes('birthDate')}
              onChange={() => toggleField('birthDate')}
            />
            Wajibkan Tanggal Lahir (bila terisi pada data pemilih)
          </label>
          <div className="pt-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Maksimum Gagal Login Sebelum Kunci 5 Menit (CAPTCHA muncul mulai 3× salah)
            </label>
            <input
              type="number"
              min={3}
              max={20}
              value={config.MAX_LOGIN_ATTEMPTS}
              onChange={(e) =>
                setConfig({
                  ...config,
                  MAX_LOGIN_ATTEMPTS: Math.max(3, Math.min(20, Number(e.target.value) || 5)),
                })
              }
              className="w-28 rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-bold text-slate-900 text-sm">Publikasi Hasil & Maintenance</h2>
          <label className="flex items-center gap-2.5 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={config.ALLOW_PUBLIC_RESULT}
              onChange={(e) => setConfig({ ...config, ALLOW_PUBLIC_RESULT: e.target.checked })}
            />
            Izinkan Halaman Hasil Publik (<code className="text-xs">/evoting/hasil</code> — lapis 1 dari 2)
          </label>

          {canToggleMaintenance && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
              <label className="flex items-center gap-2.5 text-sm font-bold text-amber-900">
                <input
                  type="checkbox"
                  checked={config.MAINTENANCE_MODE}
                  onChange={(e) => {
                    if (
                      e.target.checked &&
                      !window.confirm(
                        'Aktifkan Mode Maintenance? Bilik suara publik akan ditutup sementara, namun Panel Admin tetap dapat diakses.'
                      )
                    ) {
                      return;
                    }
                    setConfig({ ...config, MAINTENANCE_MODE: e.target.checked });
                  }}
                />
                <AlertTriangle className="w-4 h-4 text-amber-600" />
                Mode Maintenance Bilik Suara (Khusus Superadmin)
              </label>
              <p className="text-xs text-amber-800">
                Menutup akses publik & bilik suara tanpa mengunci Panel Admin Portal SIMMS.
              </p>
            </div>
          )}
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold px-6 py-2.5 text-sm"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Simpan Pengaturan
          </button>
        </div>
      </form>
    </div>
  );
}
