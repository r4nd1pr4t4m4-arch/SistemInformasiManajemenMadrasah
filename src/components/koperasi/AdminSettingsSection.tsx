'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CreditCard,
  Database,
  ExternalLink,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import type { KoperasiBankAccount, KoperasiConfig } from '@/lib/koperasi/types';
import { KoperasiLightboxImage } from '@/components/koperasi/KoperasiLightboxImage';

interface FeeTier {
  tier_order: number;
  label?: string | null;
  min_amount: number;
  max_amount?: number | null;
  fee_percentage: number;
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminSettingsSection({
  canBackup = true,
  onToast,
}: {
  canBackup?: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<'umum' | 'pembayaran' | 'loyalitas' | 'sistem'>('umum');
  const [cfg, setCfg] = useState<KoperasiConfig | null>(null);
  const [feeTiers, setFeeTiers] = useState<FeeTier[]>([]);
  const [r2Configured, setR2Configured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingKind, setUploadingKind] = useState<'logo' | 'qris' | null>(null);
  const [lastBackupUrl, setLastBackupUrl] = useState<string | null>(null);

  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const redirectExpired = useCallback(() => {
    onToast('Sesi Anda telah berakhir. Mengarahkan ke halaman masuk...', 'error');
    router.replace('/koperasi/login?expired=1');
  }, [onToast, router]);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/koperasi/settings', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        redirectExpired();
        return;
      }

      const data = await parseJsonSafe<{
        config?: KoperasiConfig;
        db1FeeTiers?: FeeTier[];
        r2Configured?: boolean;
        error?: string;
      }>(res);

      if (!res.ok || !data?.config) {
        setLoadError(data?.error || 'Gagal memuat pengaturan Koperasi.');
        return;
      }

      setCfg(data.config);
      setFeeTiers(Array.isArray(data.db1FeeTiers) ? data.db1FeeTiers : []);
      setR2Configured(Boolean(data.r2Configured));
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat pengaturan Koperasi.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [redirectExpired]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  if (loading && !cfg) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-12 animate-pulse rounded-2xl bg-slate-200/80" />
        <div className="h-72 animate-pulse rounded-2xl bg-slate-200/80" />
      </div>
    );
  }

  if (loadError && !cfg) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <p className="font-medium leading-relaxed">{loadError}</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Coba Lagi
        </button>
      </div>
    );
  }

  if (!cfg) return null;

  const saveEntries = async (entries: Record<string, string>) => {
    if (busyRef.current || uploadingKind) return;
    busyRef.current = true;
    setSaving(true);
    try {
      const res = await fetch('/api/koperasi/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const data = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Gagal menyimpan pengaturan.', 'error');
        return;
      }
      onToast(data?.message || 'Pengaturan disimpan.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat menyimpan pengaturan.', 'error');
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const uploadAsset = async (kind: 'logo' | 'qris', file: File) => {
    if (uploadingKind || busyRef.current) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      onToast('Format gambar harus JPG, PNG, atau WebP.', 'error');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      onToast('Ukuran gambar maksimal 2 MB.', 'error');
      return;
    }

    setUploadingKind(kind);
    try {
      const fd = new FormData();
      fd.append('kind', kind);
      fd.append('file', file);
      const res = await fetch('/api/koperasi/settings', { method: 'POST', body: fd });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const data = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Gagal upload gambar.', 'error');
        return;
      }
      onToast(data?.message || 'Gambar berhasil diperbarui.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat mengunggah gambar.', 'error');
    } finally {
      setUploadingKind(null);
    }
  };

  const triggerBackup = async () => {
    if (!canBackup || !r2Configured || busyRef.current) return;
    busyRef.current = true;
    setSaving(true);
    try {
      const res = await fetch('/api/koperasi/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BACKUP_NOW' }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const data = await parseJsonSafe<{
        message?: string;
        downloadUrl?: string;
        error?: string;
      }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Backup gagal.', 'error');
        return;
      }
      if (data?.downloadUrl) setLastBackupUrl(data.downloadUrl);
      onToast(data?.message || 'Backup berhasil disimpan ke R2.', 'success');
    } catch {
      onToast('Koneksi terputus saat membuat backup.', 'error');
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const addBank = () => {
    const next: KoperasiBankAccount = {
      id: `bank-${Date.now()}`,
      bank_name: '',
      account_number: '',
      account_holder: '',
      is_active: true,
    };
    setCfg({ ...cfg, bank_accounts: [...cfg.bank_accounts, next] });
  };

  return (
    <div className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Tab pengaturan koperasi">
          {[
            { id: 'umum', label: 'Umum & Identitas', icon: Settings },
            { id: 'pembayaran', label: 'Pembayaran & QRIS', icon: CreditCard },
            { id: 'loyalitas', label: 'Loyalitas & Biaya Tarik', icon: Sparkles },
            { id: 'sistem', label: 'Sistem & Backup R2', icon: Database },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id as typeof tab)}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  tab === t.id
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            {loadError}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg bg-rose-600 px-3 py-1 font-bold text-white"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {tab === 'umum' && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm sm:p-6">
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              {cfg.logo_url ? (
                <KoperasiLightboxImage
                  src={cfg.logo_url}
                  alt="Logo Koperasi"
                  title={cfg.nama_koperasi || 'Logo Koperasi'}
                  subtitle="Logo Resmi Koperasi"
                  downloadFileName="logo-koperasi"
                  compact
                  className="h-14 w-14 shrink-0 overflow-hidden rounded-xl border bg-white"
                  imgClassName="h-full w-full object-cover"
                  fallback={<div className="h-14 w-14 rounded-xl bg-emerald-100" />}
                />
              ) : (
                <div className="h-14 w-14 rounded-xl bg-emerald-100" />
              )}
              <div className="text-xs">
                <p className="font-bold text-slate-900">Logo Koperasi (R2 Koperasi)</p>
                <p className="text-slate-500">
                  JPG/PNG/WebP maks. 2 MB. Fallback otomatis ke logo madrasah SiM-M jika kosong.
                </p>
              </div>
            </div>
            <label
              className={`inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 ${
                uploadingKind ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              {uploadingKind === 'logo' ? 'Mengunggah...' : 'Upload Logo'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={Boolean(uploadingKind)}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void uploadAsset('logo', f);
                }}
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Nama Koperasi</label>
              <input
                value={cfg.nama_koperasi}
                onChange={(e) => setCfg({ ...cfg, nama_koperasi: e.target.value })}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Tagline</label>
              <input
                value={cfg.tagline}
                onChange={(e) => setCfg({ ...cfg, tagline: e.target.value })}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">No. WhatsApp</label>
              <input
                value={cfg.no_wa}
                onChange={(e) => setCfg({ ...cfg, no_wa: e.target.value })}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Email Koperasi</label>
              <input
                type="email"
                value={cfg.email_koperasi}
                onChange={(e) => setCfg({ ...cfg, email_koperasi: e.target.value })}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">Jam Operasional</label>
              <input
                value={cfg.jam_operasional}
                onChange={(e) => setCfg({ ...cfg, jam_operasional: e.target.value })}
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Batas Stok Kritis (1–100)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={cfg.stok_kritis_threshold}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    stok_kritis_threshold: Math.min(100, Math.max(1, Number(e.target.value) || 1)),
                  })
                }
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Alamat</label>
            <input
              value={cfg.alamat}
              onChange={(e) => setCfg({ ...cfg, alamat: e.target.value })}
              className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Deskripsi</label>
            <textarea
              rows={3}
              value={cfg.deskripsi}
              onChange={(e) => setCfg({ ...cfg, deskripsi: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            />
          </div>

          <button
            type="button"
            disabled={saving || Boolean(uploadingKind)}
            onClick={() =>
              void saveEntries({
                nama_koperasi: cfg.nama_koperasi.trim(),
                tagline: cfg.tagline.trim(),
                deskripsi: cfg.deskripsi.trim(),
                alamat: cfg.alamat.trim(),
                no_wa: cfg.no_wa.trim(),
                email_koperasi: cfg.email_koperasi.trim(),
                jam_operasional: cfg.jam_operasional.trim(),
                stok_kritis_threshold: String(
                  Math.min(100, Math.max(1, Math.round(cfg.stok_kritis_threshold || 5)))
                ),
              })
            }
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan Umum'}
          </button>
        </div>
      )}

      {tab === 'pembayaran' && (
        <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 text-sm sm:p-6">
          <div>
            <h3 className="font-bold text-slate-900">Metode Pembayaran Aktif</h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {[
                { key: 'pay_enable_tunai', label: 'Tunai ke Kasir' },
                { key: 'pay_enable_qris', label: 'QRIS (dengan batas maksimal)' },
                { key: 'pay_enable_transfer', label: 'Transfer Bank' },
                { key: 'pay_enable_saldo', label: 'Potong Saldo Simpanan Sukarela' },
              ].map((m) => (
                <label
                  key={m.key}
                  className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-xl border border-slate-200 px-4 py-3"
                >
                  <span className="font-medium text-slate-800">{m.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(cfg[m.key as keyof KoperasiConfig])}
                    onChange={(e) => setCfg({ ...cfg, [m.key]: e.target.checked })}
                    className="h-4 w-4 rounded text-emerald-600"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Batas Maksimal QRIS (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={cfg.qris_max_amount}
                onChange={(e) =>
                  setCfg({ ...cfg, qris_max_amount: Math.max(0, Number(e.target.value) || 0) })
                }
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Biaya Layanan Tunai (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={cfg.fee_cash}
                onChange={(e) =>
                  setCfg({ ...cfg, fee_cash: Math.max(0, Number(e.target.value) || 0) })
                }
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Biaya Layanan QRIS (%)
              </label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.1"
                value={cfg.fee_qris_percent}
                onChange={(e) =>
                  setCfg({
                    ...cfg,
                    fee_qris_percent: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                  })
                }
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Biaya Layanan Transfer (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={cfg.fee_transfer_flat}
                onChange={(e) =>
                  setCfg({ ...cfg, fee_transfer_flat: Math.max(0, Number(e.target.value) || 0) })
                }
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          {/* Upload QRIS */}
          <div className="flex flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3">
              {cfg.qris_image_url ? (
                <KoperasiLightboxImage
                  src={cfg.qris_image_url}
                  alt="QRIS Koperasi"
                  title="QRIS Koperasi"
                  subtitle={cfg.nama_koperasi || 'Pembayaran QRIS Koperasi'}
                  downloadFileName="qris-koperasi"
                  compact
                  className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border bg-white"
                  imgClassName="h-full w-full object-cover"
                  fallback={<div className="h-16 w-16 rounded-lg bg-slate-200" />}
                />
              ) : (
                <div className="h-16 w-16 rounded-lg bg-slate-200" />
              )}
              <div className="text-xs">
                <p className="font-bold text-slate-900">Gambar QRIS Koperasi (R2 Koperasi)</p>
                <p className="text-slate-500">
                  Ditampilkan saat anggota memilih metode QRIS (tagihan ≤ Rp{' '}
                  {Number(cfg.qris_max_amount || 0).toLocaleString('id-ID')}).
                </p>
              </div>
            </div>
            <label
              className={`inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 ${
                uploadingKind ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              <Upload className="h-3.5 w-3.5" />
              {uploadingKind === 'qris' ? 'Mengunggah...' : 'Upload QRIS'}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={Boolean(uploadingKind)}
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void uploadAsset('qris', f);
                }}
              />
            </label>
          </div>

          {/* Rekening Bank */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase text-slate-600">
                Daftar Rekening Bank Koperasi
              </h4>
              <button
                type="button"
                onClick={addBank}
                className="inline-flex min-h-[36px] items-center gap-1 text-xs font-bold text-emerald-700 hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah Rekening
              </button>
            </div>
            {cfg.bank_accounts.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                Belum ada rekening bank terdaftar.
              </p>
            ) : (
              cfg.bank_accounts.map((b, idx) => (
                <div key={b.id} className="grid items-center gap-2 sm:grid-cols-4">
                  <input
                    value={b.bank_name}
                    aria-label={`Nama bank rekening ke-${idx + 1}`}
                    placeholder="Nama Bank (BSI/BRI/...)"
                    onChange={(e) => {
                      const next = [...cfg.bank_accounts];
                      next[idx] = { ...b, bank_name: e.target.value };
                      setCfg({ ...cfg, bank_accounts: next });
                    }}
                    className="min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                  <input
                    value={b.account_number}
                    aria-label={`Nomor rekening ke-${idx + 1}`}
                    placeholder="Nomor Rekening"
                    onChange={(e) => {
                      const next = [...cfg.bank_accounts];
                      next[idx] = { ...b, account_number: e.target.value };
                      setCfg({ ...cfg, bank_accounts: next });
                    }}
                    className="min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                  <input
                    value={b.account_holder}
                    aria-label={`Atas nama rekening ke-${idx + 1}`}
                    placeholder="Atas Nama"
                    onChange={(e) => {
                      const next = [...cfg.bank_accounts];
                      next[idx] = { ...b, account_holder: e.target.value };
                      setCfg({ ...cfg, bank_accounts: next });
                    }}
                    className="min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                  <button
                    type="button"
                    aria-label={`Hapus rekening ke-${idx + 1}`}
                    onClick={() =>
                      setCfg({
                        ...cfg,
                        bank_accounts: cfg.bank_accounts.filter((_, i) => i !== idx),
                      })
                    }
                    className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-rose-200 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Hapus
                  </button>
                </div>
              ))
            )}
          </div>

          <button
            type="button"
            disabled={saving || Boolean(uploadingKind)}
            onClick={() => {
              const validBanks = cfg.bank_accounts.filter(
                (b) => b.bank_name.trim() && b.account_number.trim()
              );
              void saveEntries({
                pay_enable_tunai: String(cfg.pay_enable_tunai),
                pay_enable_qris: String(cfg.pay_enable_qris),
                pay_enable_transfer: String(cfg.pay_enable_transfer),
                pay_enable_saldo: String(cfg.pay_enable_saldo),
                qris_max_amount: String(Math.max(0, Math.round(cfg.qris_max_amount || 0))),
                fee_cash: String(Math.max(0, Math.round(cfg.fee_cash || 0))),
                fee_qris_percent: String(Math.min(100, Math.max(0, Number(cfg.fee_qris_percent) || 0))),
                fee_transfer_flat: String(Math.max(0, Math.round(cfg.fee_transfer_flat || 0))),
                bank_accounts_json: JSON.stringify(validBanks),
              });
            }}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Menyimpan...' : 'Simpan Pengaturan Pembayaran'}
          </button>
        </div>
      )}

      {tab === 'loyalitas' && (
        <div className="space-y-5 rounded-2xl border border-slate-200 bg-white p-5 text-sm sm:p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Rasio Poin (Nominal Rp per 1 Poin Dasar)
              </label>
              <input
                type="number"
                min={100}
                value={cfg.rasio_poin}
                onChange={(e) =>
                  setCfg({ ...cfg, rasio_poin: Math.max(100, Number(e.target.value) || 100) })
                }
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Bonus Poin Ulang Tahun
              </label>
              <input
                type="number"
                min={0}
                value={cfg.poin_ultah}
                onChange={(e) =>
                  setCfg({ ...cfg, poin_ultah: Math.max(0, Number(e.target.value) || 0) })
                }
                className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() =>
              void saveEntries({
                rasio_poin: String(Math.max(100, Math.round(cfg.rasio_poin || 1000))),
                poin_ultah: String(Math.max(0, Math.round(cfg.poin_ultah || 0))),
              })
            }
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Menyimpan...' : 'Simpan Konfigurasi Poin'}
          </button>

          <div className="border-t border-slate-200 pt-4">
            <h4 className="font-bold text-slate-900">
              Tier Biaya Penarikan Simpanan Sukarela (Tersinkron dari DB Utama)
            </h4>
            <p className="mt-1 text-xs text-slate-500">
              Aturan potongan penarikan menyatu dengan <code>savings_withdrawal_fee_tiers</code> di
              Portal Keuangan Tabungan SiM-M agar selalu identik di kedua sisi.
            </p>
            <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left font-semibold text-slate-600">
                  <tr>
                    <th className="px-3 py-2">Rentang Nominal</th>
                    <th className="px-3 py-2">Tarif Biaya Tarik</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {feeTiers.map((t) => (
                    <tr key={t.tier_order}>
                      <td className="px-3 py-2">
                        Rp {Number(t.min_amount).toLocaleString('id-ID')} –{' '}
                        {t.max_amount
                          ? `Rp ${Number(t.max_amount).toLocaleString('id-ID')}`
                          : 'Tak Terbatas'}
                      </td>
                      <td className="px-3 py-2 font-bold text-emerald-700">{t.fee_percentage}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'sistem' && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 text-sm sm:p-6">
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-bold text-slate-900">Status Cloudflare R2 Koperasi</p>
              <p className="text-xs text-slate-500">
                {r2Configured
                  ? 'Bucket R2 Koperasi aktif dan siap menyimpan media & backup.'
                  : 'Environment KOPERASI_R2_* belum lengkap.'}
              </p>
            </div>
            <span
              className={`self-start rounded-full px-3 py-1 text-xs font-bold sm:self-auto ${
                r2Configured ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {r2Configured ? 'Terhubung' : 'Belum Konfigurasi'}
            </span>
          </div>

          {canBackup ? (
            <div className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-bold text-slate-900">Backup Manual ke R2 Koperasi</p>
                <p className="text-xs text-slate-500">
                  Menyimpan snapshot JSON tabel inti DB-5 ke folder privat <code>koperasi-backups/</code>.
                </p>
                {lastBackupUrl && (
                  <a
                    href={lastBackupUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 underline hover:text-emerald-800"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Unduh Backup Terbaru
                  </a>
                )}
              </div>
              <button
                type="button"
                disabled={saving || !r2Configured}
                onClick={() => void triggerBackup()}
                className="min-h-[42px] shrink-0 rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white transition hover:bg-slate-800 disabled:opacity-50"
              >
                {saving ? 'Memproses Backup...' : 'Buat Backup Sekarang'}
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
              Fitur backup manual memerlukan izin khusus <b>backup_data</b>.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
