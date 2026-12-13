'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogIn,
  RefreshCw,
  RotateCcw,
  Save,
  Settings,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { EvotingGlobalConfig } from '@/lib/evoting/types';

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function MaintenanceConfirmModal({
  open,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="maintenance-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div
            id="maintenance-modal-title"
            className="flex items-center gap-2 text-amber-700 font-bold text-sm sm:text-base min-w-0"
          >
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span className="truncate">Aktifkan Mode Maintenance?</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Tutup dialog konfirmasi"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-2.5 text-sm text-slate-600">
          <p>
            Halaman bilik pemungutan suara publik akan ditutup sementara bagi seluruh pemilih hingga
            Mode Maintenance dinonaktifkan kembali.
          </p>
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
            Panel Admin Portal SIMMS tetap dapat diakses seperti biasa. Jangan lupa klik{' '}
            <strong>Simpan Pengaturan</strong> untuk menerapkan perubahan.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold"
          >
            Ya, Tandai Maintenance Aktif
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PortalEvotingSettingsPage() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [canToggleMaintenance, setCanToggleMaintenance] = useState(false);
  const [institutionName, setInstitutionName] = useState('');
  const [config, setConfig] = useState<EvotingGlobalConfig | null>(null);
  const [initialConfig, setInitialConfig] = useState<EvotingGlobalConfig | null>(null);
  const [maxAttemptsInput, setMaxAttemptsInput] = useState('5');
  const [savedBanner, setSavedBanner] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [maintenanceModalOpen, setMaintenanceModalOpen] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const saveLockRef = useRef(false);

  const loadSettings = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg('');
    setErrorStatus(null);
    setSavedBanner('');

    try {
      const res = await fetch('/api/evoting/admin/settings', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const d = await parseJsonSafe<{
        config?: EvotingGlobalConfig;
        canToggleMaintenance?: boolean;
        institution?: { name?: string };
        error?: string;
      }>(res);

      if (!res.ok || !d?.config) {
        setErrorStatus(res.status);
        setErrorMsg(
          d?.error ||
            (res.status === 401
              ? 'Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.'
              : res.status === 403
                ? 'Hanya Admin Global yang dapat mengakses Pengaturan Global eVoting.'
                : 'Gagal memuat pengaturan global eVoting.')
        );
        setConfig(null);
        return;
      }

      setConfig(d.config);
      setInitialConfig(d.config);
      setMaxAttemptsInput(String(d.config.MAX_LOGIN_ATTEMPTS));
      setCanToggleMaintenance(Boolean(d.canToggleMaintenance));
      setInstitutionName(d.institution?.name || '');
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setErrorMsg('Koneksi terganggu saat memuat pengaturan.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSettings();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadSettings]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!config || saveLockRef.current) return;

    const cleanTitle = config.APP_TITLE.trim();
    if (cleanTitle.length < 2 || cleanTitle.length > 100) {
      setErrorMsg('Judul aplikasi eVoting harus terdiri dari 2 sampai 100 karakter.');
      return;
    }

    const parsedAttempts = Number.parseInt(maxAttemptsInput, 10);
    if (!Number.isFinite(parsedAttempts) || parsedAttempts < 3 || parsedAttempts > 20) {
      setErrorMsg('Maksimum gagal login harus berupa angka antara 3 sampai 20.');
      return;
    }

    saveLockRef.current = true;
    setSaving(true);
    setSavedBanner('');
    setErrorMsg('');
    setErrorStatus(null);
    try {
      const res = await fetch('/api/evoting/admin/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          APP_TITLE: cleanTitle,
          APP_SUBTITLE: config.APP_SUBTITLE.trim(),
          VOTER_LOGIN_FIELDS: config.VOTER_LOGIN_FIELDS,
          ALLOW_PUBLIC_RESULT: config.ALLOW_PUBLIC_RESULT,
          MAX_LOGIN_ATTEMPTS: parsedAttempts,
          ...(canToggleMaintenance ? { MAINTENANCE_MODE: config.MAINTENANCE_MODE } : {}),
        }),
      });
      const d = await parseJsonSafe<{ config?: EvotingGlobalConfig; error?: string }>(res);
      if (res.status === 401) {
        setErrorStatus(401);
        setConfig(null);
        setErrorMsg('Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.');
        return;
      }
      if (!res.ok || !d?.config) {
        setErrorMsg(d?.error || 'Gagal menyimpan pengaturan.');
        return;
      }
      setConfig(d.config);
      setInitialConfig(d.config);
      setMaxAttemptsInput(String(d.config.MAX_LOGIN_ATTEMPTS));
      setSavedBanner('Pengaturan global eVoting berhasil disimpan.');
    } catch {
      setErrorMsg('Koneksi terganggu saat menyimpan pengaturan.');
    } finally {
      saveLockRef.current = false;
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

  function handleResetForm() {
    if (!initialConfig) return;
    setConfig(initialConfig);
    setMaxAttemptsInput(String(initialConfig.MAX_LOGIN_ATTEMPTS));
    setErrorMsg('');
    setSavedBanner('');
  }

  const isDirty =
    Boolean(config && initialConfig) &&
    (config!.APP_TITLE !== initialConfig!.APP_TITLE ||
      config!.APP_SUBTITLE !== initialConfig!.APP_SUBTITLE ||
      config!.ALLOW_PUBLIC_RESULT !== initialConfig!.ALLOW_PUBLIC_RESULT ||
      config!.MAINTENANCE_MODE !== initialConfig!.MAINTENANCE_MODE ||
      maxAttemptsInput !== String(initialConfig!.MAX_LOGIN_ATTEMPTS) ||
      config!.VOTER_LOGIN_FIELDS.slice().sort().join(',') !==
        initialConfig!.VOTER_LOGIN_FIELDS.slice().sort().join(','));

  if (loading) {
    return (
      <div
        className="p-8 flex flex-col items-center justify-center gap-2 text-xs text-slate-500"
        role="status"
      >
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        <span>Memuat pengaturan global eVoting...</span>
      </div>
    );
  }

  if (!config) {
    const isUnauth = errorStatus === 401;
    const isForbidden = errorStatus === 403;
    return (
      <div className="p-4 sm:p-6 max-w-2xl mx-auto">
        <div
          role="alert"
          className="bg-white border border-red-200 rounded-2xl p-6 shadow-xs space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-bold text-slate-900">
                {isUnauth
                  ? 'Sesi Login Berakhir'
                  : isForbidden
                    ? 'Akses Pengaturan Dibatasi'
                    : 'Pengaturan Tidak Tersedia'}
              </h2>
              <p className="text-sm text-slate-600 break-words">
                {errorMsg || 'Terjadi kendala saat mengambil pengaturan global.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isUnauth ? (
              <Link
                href="/login?next=/portal/evoting/pengaturan"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold"
              >
                <LogIn className="w-4 h-4" />
                Login Kembali
              </Link>
            ) : isForbidden ? (
              <Link
                href="/portal/evoting"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-sm font-semibold"
              >
                Kembali ke Dashboard eVoting
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => void loadSettings()}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold"
              >
                <RefreshCw className="w-4 h-4" />
                Coba Lagi
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-4xl w-full overflow-x-hidden mx-auto space-y-6">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
          <Settings className="w-6 h-6 text-blue-600 shrink-0" />
          <span className="truncate">Pengaturan Global eVoting</span>
        </h1>
        <p className="text-sm text-slate-500 mt-0.5 break-words">
          Nama & logo madrasah otomatis disinkronkan dari pengaturan utama SIMMS
          {institutionName ? ` (${institutionName})` : ''}.
        </p>
      </div>

      {savedBanner && (
        <div
          role="status"
          className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs sm:text-sm flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="break-words">{savedBanner}</span>
          </span>
          <button
            type="button"
            onClick={() => setSavedBanner('')}
            aria-label="Tutup pesan sukses"
            className="p-1 rounded-lg hover:bg-emerald-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm flex items-center justify-between gap-2"
        >
          <span className="break-words">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            aria-label="Tutup pesan error"
            className="p-1 rounded-lg hover:bg-red-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-5">
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
          <h2 className="font-bold text-slate-900 text-sm">Identitas Halaman eVoting</h2>
          <div>
            <label htmlFor="cfg-title" className="block text-xs font-semibold text-slate-700 mb-1">
              Judul Aplikasi eVoting <span className="text-red-500">*</span>
            </label>
            <input
              id="cfg-title"
              required
              minLength={2}
              maxLength={100}
              value={config.APP_TITLE}
              onChange={(e) => setConfig({ ...config, APP_TITLE: e.target.value })}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="cfg-subtitle"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Subjudul / Slogan
            </label>
            <input
              id="cfg-subtitle"
              maxLength={200}
              value={config.APP_SUBTITLE}
              onChange={(e) => setConfig({ ...config, APP_SUBTITLE: e.target.value })}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
          <h2 className="font-bold text-slate-900 text-sm">
            Field Verifikasi Login Pemilih (Global)
          </h2>
          <p className="text-xs text-slate-500">
            ID Pemilih (NISN/NIP/Kustom) dan PIN 5-digit selalu wajib. Anda dapat mengaktifkan field
            verifikasi tambahan:
          </p>
          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={config.VOTER_LOGIN_FIELDS.includes('birthPlace')}
              onChange={() => toggleField('birthPlace')}
              className="mt-1"
            />
            <span>Wajibkan Tempat Lahir (bila terisi pada data pemilih)</span>
          </label>
          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={config.VOTER_LOGIN_FIELDS.includes('birthDate')}
              onChange={() => toggleField('birthDate')}
              className="mt-1"
            />
            <span>Wajibkan Tanggal Lahir (bila terisi pada data pemilih)</span>
          </label>
          <div className="pt-2">
            <label
              htmlFor="cfg-max-attempts"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Maksimum Gagal Login Sebelum Kunci 5 Menit (CAPTCHA muncul mulai 3× salah)
            </label>
            <input
              id="cfg-max-attempts"
              type="number"
              min={3}
              max={20}
              value={maxAttemptsInput}
              onChange={(e) => setMaxAttemptsInput(e.target.value)}
              onBlur={() => {
                const parsed = Number.parseInt(maxAttemptsInput, 10);
                const clamped = Number.isFinite(parsed) ? Math.max(3, Math.min(20, parsed)) : 5;
                setMaxAttemptsInput(String(clamped));
                setConfig((c) => (c ? { ...c, MAX_LOGIN_ATTEMPTS: clamped } : c));
              }}
              className="w-28 min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
          <h2 className="font-bold text-slate-900 text-sm">Publikasi Hasil & Maintenance</h2>
          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={config.ALLOW_PUBLIC_RESULT}
              onChange={(e) => setConfig({ ...config, ALLOW_PUBLIC_RESULT: e.target.checked })}
              className="mt-1"
            />
            <span>
              Izinkan Halaman Hasil Publik (<code className="text-xs">/evoting/hasil</code> — lapis 1
              dari 2)
            </span>
          </label>

          {canToggleMaintenance && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
              <label className="flex items-start gap-2.5 text-sm font-bold text-amber-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.MAINTENANCE_MODE}
                  onChange={(e) => {
                    if (e.target.checked) {
                      setMaintenanceModalOpen(true);
                    } else {
                      setConfig({ ...config, MAINTENANCE_MODE: false });
                    }
                  }}
                  className="mt-1"
                />
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>Mode Maintenance Bilik Suara (Khusus Superadmin)</span>
                </span>
              </label>
              <p className="text-xs text-amber-800">
                Menutup akses publik & bilik suara tanpa mengunci Panel Admin Portal SIMMS.
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
          {isDirty && (
            <button
              type="button"
              disabled={saving}
              onClick={handleResetForm}
              className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold px-4 py-2.5 text-sm disabled:opacity-50"
            >
              <RotateCcw className="w-4 h-4" />
              Batalkan Perubahan
            </button>
          )}
          <button
            type="submit"
            disabled={saving}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold px-6 py-2.5 text-sm disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan'}
          </button>
        </div>
      </form>

      <MaintenanceConfirmModal
        open={maintenanceModalOpen}
        onCancel={() => setMaintenanceModalOpen(false)}
        onConfirm={() => {
          setConfig((prev) => (prev ? { ...prev, MAINTENANCE_MODE: true } : prev));
          setMaintenanceModalOpen(false);
        }}
      />
    </div>
  );
}
