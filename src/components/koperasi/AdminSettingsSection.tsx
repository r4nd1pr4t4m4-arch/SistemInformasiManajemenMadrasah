'use client';

import { useEffect, useState } from 'react';
import { CreditCard, Database, Plus, Save, Settings, Sparkles, Trash2, Upload } from 'lucide-react';
import type { KoperasiBankAccount, KoperasiConfig } from '@/lib/koperasi/types';

interface FeeTier {
  tier_order: number;
  label?: string | null;
  min_amount: number;
  max_amount?: number | null;
  fee_percentage: number;
}

export function AdminSettingsSection({
  onToast,
}: {
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [tab, setTab] = useState<'umum' | 'pembayaran' | 'loyalitas' | 'sistem'>('umum');
  const [cfg, setCfg] = useState<KoperasiConfig | null>(null);
  const [feeTiers, setFeeTiers] = useState<FeeTier[]>([]);
  const [r2Configured, setR2Configured] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const res = await fetch('/api/koperasi/settings', { cache: 'no-store' });
    const data = await res.json();
    if (res.ok) {
      setCfg(data.config);
      setFeeTiers(data.db1FeeTiers || []);
      setR2Configured(Boolean(data.r2Configured));
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (!cfg) {
    return <p className="text-sm text-slate-500">Memuat pengaturan Koperasi...</p>;
  }

  const saveEntries = async (entries: Record<string, string>) => {
    setSaving(true);
    try {
      const res = await fetch('/api/koperasi/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries }),
      });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Gagal menyimpan pengaturan.', 'error');
      onToast(data.message || 'Pengaturan disimpan.', 'success');
      load();
    } finally {
      setSaving(false);
    }
  };

  const uploadAsset = async (kind: 'logo' | 'qris', file: File) => {
    const fd = new FormData();
    fd.append('kind', kind);
    fd.append('file', file);
    const res = await fetch('/api/koperasi/settings', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal upload gambar.', 'error');
    onToast(data.message, 'success');
    load();
  };

  const triggerBackup = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/koperasi/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BACKUP_NOW' }),
      });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Backup gagal.', 'error');
      onToast(data.message, 'success');
    } finally {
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
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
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
              onClick={() => setTab(t.id as typeof tab)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold ${
                tab === t.id ? 'bg-emerald-600 text-white' : 'bg-white text-slate-700 border border-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'umum' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4 text-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl bg-slate-50 p-4 border border-slate-200">
            <div className="flex items-center gap-3">
              {cfg.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={cfg.logo_url} alt="Logo" className="h-14 w-14 rounded-xl object-cover border" />
              ) : (
                <div className="h-14 w-14 rounded-xl bg-emerald-100" />
              )}
              <div className="text-xs">
                <p className="font-bold text-slate-900">Logo Koperasi (R2 Koperasi)</p>
                <p className="text-slate-500">Otomatis fallback ke logo madrasah SIMMS jika kosong.</p>
              </div>
            </div>
            <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
              <Upload className="h-3.5 w-3.5" />
              Upload Logo
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadAsset('logo', f);
                }}
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Nama Koperasi</label>
              <input
                value={cfg.nama_koperasi}
                onChange={(e) => setCfg({ ...cfg, nama_koperasi: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Tagline</label>
              <input
                value={cfg.tagline}
                onChange={(e) => setCfg({ ...cfg, tagline: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">No. WhatsApp</label>
              <input
                value={cfg.no_wa}
                onChange={(e) => setCfg({ ...cfg, no_wa: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Email Koperasi</label>
              <input
                value={cfg.email_koperasi}
                onChange={(e) => setCfg({ ...cfg, email_koperasi: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Jam Operasional</label>
              <input
                value={cfg.jam_operasional}
                onChange={(e) => setCfg({ ...cfg, jam_operasional: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Batas Stok Kritis (1–100)</label>
              <input
                type="number"
                min={1}
                max={100}
                value={cfg.stok_kritis_threshold}
                onChange={(e) => setCfg({ ...cfg, stok_kritis_threshold: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Alamat</label>
            <input
              value={cfg.alamat}
              onChange={(e) => setCfg({ ...cfg, alamat: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Deskripsi</label>
            <textarea
              rows={3}
              value={cfg.deskripsi}
              onChange={(e) => setCfg({ ...cfg, deskripsi: e.target.value })}
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            />
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() =>
              saveEntries({
                nama_koperasi: cfg.nama_koperasi,
                tagline: cfg.tagline,
                deskripsi: cfg.deskripsi,
                alamat: cfg.alamat,
                no_wa: cfg.no_wa,
                email_koperasi: cfg.email_koperasi,
                jam_operasional: cfg.jam_operasional,
                stok_kritis_threshold: String(cfg.stok_kritis_threshold),
              })
            }
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            Simpan Pengaturan Umum
          </button>
        </div>
      )}

      {tab === 'pembayaran' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5 text-sm">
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
                  className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3 cursor-pointer"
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
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Batas Maksimal QRIS (Rp)
              </label>
              <input
                type="number"
                value={cfg.qris_max_amount}
                onChange={(e) => setCfg({ ...cfg, qris_max_amount: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Biaya Layanan Tunai (Rp)
              </label>
              <input
                type="number"
                value={cfg.fee_cash}
                onChange={(e) => setCfg({ ...cfg, fee_cash: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Biaya Layanan QRIS (%)
              </label>
              <input
                type="number"
                step="0.1"
                value={cfg.fee_qris_percent}
                onChange={(e) => setCfg({ ...cfg, fee_qris_percent: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Biaya Layanan Transfer (Rp)
              </label>
              <input
                type="number"
                value={cfg.fee_transfer_flat}
                onChange={(e) => setCfg({ ...cfg, fee_transfer_flat: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          {/* Upload QRIS */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              {cfg.qris_image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={cfg.qris_image_url}
                  alt="QRIS"
                  className="h-16 w-16 rounded-lg object-cover border"
                />
              ) : (
                <div className="h-16 w-16 rounded-lg bg-slate-200" />
              )}
              <div className="text-xs">
                <p className="font-bold text-slate-900">Gambar QRIS Koperasi (R2 Koperasi)</p>
                <p className="text-slate-500">Ditampilkan saat anggota memilih metode QRIS (tagihan ≤ Rp {cfg.qris_max_amount.toLocaleString('id-ID')}).</p>
              </div>
            </div>
            <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold">
              <Upload className="h-3.5 w-3.5" />
              Upload QRIS
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) uploadAsset('qris', f);
                }}
              />
            </label>
          </div>

          {/* Rekening Bank */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase text-slate-600">Daftar Rekening Bank Koperasi</h4>
              <button
                type="button"
                onClick={addBank}
                className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> Tambah Rekening
              </button>
            </div>
            {cfg.bank_accounts.map((b, idx) => (
              <div key={b.id} className="grid gap-2 sm:grid-cols-4 items-center">
                <input
                  value={b.bank_name}
                  placeholder="Nama Bank (BSI/BRI/...)"
                  onChange={(e) => {
                    const next = [...cfg.bank_accounts];
                    next[idx] = { ...b, bank_name: e.target.value };
                    setCfg({ ...cfg, bank_accounts: next });
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  value={b.account_number}
                  placeholder="Nomor Rekening"
                  onChange={(e) => {
                    const next = [...cfg.bank_accounts];
                    next[idx] = { ...b, account_number: e.target.value };
                    setCfg({ ...cfg, bank_accounts: next });
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <input
                  value={b.account_holder}
                  placeholder="Atas Nama"
                  onChange={(e) => {
                    const next = [...cfg.bank_accounts];
                    next[idx] = { ...b, account_holder: e.target.value };
                    setCfg({ ...cfg, bank_accounts: next });
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
                <button
                  type="button"
                  onClick={() =>
                    setCfg({
                      ...cfg,
                      bank_accounts: cfg.bank_accounts.filter((_, i) => i !== idx),
                    })
                  }
                  className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 px-3 py-2 text-xs text-rose-700 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Hapus
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() =>
              saveEntries({
                pay_enable_tunai: String(cfg.pay_enable_tunai),
                pay_enable_qris: String(cfg.pay_enable_qris),
                pay_enable_transfer: String(cfg.pay_enable_transfer),
                pay_enable_saldo: String(cfg.pay_enable_saldo),
                qris_max_amount: String(cfg.qris_max_amount),
                fee_cash: String(cfg.fee_cash),
                fee_qris_percent: String(cfg.fee_qris_percent),
                fee_transfer_flat: String(cfg.fee_transfer_flat),
                bank_accounts_json: JSON.stringify(cfg.bank_accounts),
              })
            }
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            Simpan Pengaturan Pembayaran
          </button>
        </div>
      )}

      {tab === 'loyalitas' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-5 text-sm">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Rasio Poin (Nominal Rp per 1 Poin Dasar)
              </label>
              <input
                type="number"
                min={100}
                value={cfg.rasio_poin}
                onChange={(e) => setCfg({ ...cfg, rasio_poin: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Bonus Poin Ulang Tahun
              </label>
              <input
                type="number"
                min={0}
                value={cfg.poin_ultah}
                onChange={(e) => setCfg({ ...cfg, poin_ultah: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() =>
              saveEntries({
                rasio_poin: String(cfg.rasio_poin),
                poin_ultah: String(cfg.poin_ultah),
              })
            }
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white hover:bg-emerald-700"
          >
            <Save className="h-4 w-4" />
            Simpan Konfigurasi Poin
          </button>

          <div className="pt-4 border-t border-slate-200">
            <h4 className="font-bold text-slate-900">
              Tier Biaya Penarikan Simpanan Sukarela (Tersinkron dari DB Utama)
            </h4>
            <p className="text-xs text-slate-500 mt-1">
              Aturan potongan penarikan menyatu dengan <code>savings_withdrawal_fee_tiers</code> di Portal Keuangan Tabungan SIMMS agar selalu identik di kedua sisi.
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
                        {t.max_amount ? `Rp ${Number(t.max_amount).toLocaleString('id-ID')}` : 'Tak Terbatas'}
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
        <div className="rounded-2xl border border-slate-200 bg-white p-6 space-y-4 text-sm">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex items-center justify-between">
            <div>
              <p className="font-bold text-slate-900">Status Cloudflare R2 Koperasi</p>
              <p className="text-xs text-slate-500">
                {r2Configured
                  ? 'Bucket R2 Koperasi aktif dan siap menyimpan media & backup.'
                  : 'Environment KOPERASI_R2_* belum lengkap.'}
              </p>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                r2Configured ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {r2Configured ? 'Terhubung' : 'Belum Konfigurasi'}
            </span>
          </div>

          <div className="rounded-xl border border-slate-200 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-bold text-slate-900">Backup Manual ke R2 Koperasi</p>
              <p className="text-xs text-slate-500">
                Menyimpan snapshot JSON tabel inti DB-5 ke folder privat <code>koperasi-backups/</code>.
              </p>
            </div>
            <button
              type="button"
              disabled={saving || !r2Configured}
              onClick={triggerBackup}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Buat Backup Sekarang
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
