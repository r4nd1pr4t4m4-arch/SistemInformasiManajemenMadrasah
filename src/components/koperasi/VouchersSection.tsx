'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, Gift, Plus, RefreshCw, Send, Ticket, X } from 'lucide-react';

interface VoucherRow {
  id: string;
  code: string;
  scope: 'PERSONAL' | 'BERSAMA';
  voucher_type: 'DISKON' | 'DISKON_ANGSURAN';
  value: number;
  min_purchase: number;
  used_count: number;
  max_total_uses: number;
  source: string;
  status: string;
  terms_text: string;
  expires_at: string;
}

interface ProgramRow {
  id: string;
  name: string;
  mechanism: string;
  voucher_type: string;
  voucher_value: number;
  validity_days: number;
  min_purchase: number;
  quota_total: number;
  issued_count: number;
  start_date: string;
  end_date: string;
  terms_text: string;
  status: string;
  alreadyClaimed?: boolean;
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export function VouchersSection({
  mode,
  onToast,
}: {
  mode: 'member-my' | 'member-promo' | 'admin-vouchers' | 'admin-programs';
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [loading, setLoading] = useState(true);
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);
  const [programs, setPrograms] = useState<ProgramRow[]>([]);
  const [subTab, setSubTab] = useState<'Aktif' | 'Terpakai' | 'Kedaluwarsa'>('Aktif');

  // Admin modal states
  const [issueModal, setIssueModal] = useState(false);
  const [issueForm, setIssueForm] = useState({
    scope: 'BERSAMA' as 'PERSONAL' | 'BERSAMA',
    voucherType: 'DISKON' as 'DISKON' | 'DISKON_ANGSURAN',
    value: 5000,
    validityDays: 30,
    minPurchase: 20000,
    maxTotalUses: 100,
    customCode: '',
    memberId: '',
    termsText: '',
  });

  const [progModal, setProgModal] = useState(false);
  const [progForm, setProgForm] = useState({
    name: '',
    mechanism: 'KLAIM_MANDIRI',
    voucherType: 'DISKON',
    voucherValue: 5000,
    validityDays: 30,
    minPurchase: 25000,
    quotaTotal: 100,
    startDate: new Date().toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    termsText: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const view =
        mode === 'member-promo'
          ? 'promo'
          : mode === 'admin-vouchers'
            ? 'admin'
            : mode === 'admin-programs'
              ? 'programs'
              : 'my';
      const res = await fetch(`/api/koperasi/vouchers?view=${view}`, { cache: 'no-store' });
      const d = await res.json();
      if (res.ok) {
        if (d.vouchers) setVouchers(d.vouchers);
        if (d.programs) setPrograms(d.programs);
      }
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    load();
  }, [load]);

  const claimProgram = async (p: ProgramRow) => {
    if (!confirm(`Klaim voucher dari promo "${p.name}" senilai ${fmtRp(p.voucher_value)}?`)) return;
    const res = await fetch('/api/koperasi/vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CLAIM_PROGRAM', programId: p.id }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal mengklaim voucher.', 'error');
    onToast(d.message, 'success');
    load();
  };

  const issueManual = async () => {
    const res = await fetch('/api/koperasi/vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ISSUE_MANUAL', ...issueForm }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal menerbitkan voucher.', 'error');
    onToast(d.message, 'success');
    setIssueModal(false);
    load();
  };

  const cancelVoucher = async (v: VoucherRow) => {
    const reason = prompt(`Alasan pembatalan voucher ${v.code}:`);
    if (!reason || reason.trim().length < 3) return;
    const res = await fetch('/api/koperasi/vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CANCEL_VOUCHER', id: v.id, reason }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal membatalkan voucher.', 'error');
    onToast(d.message, 'success');
    load();
  };

  const saveProgram = async () => {
    const res = await fetch('/api/koperasi/vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SAVE_PROGRAM', ...progForm }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal membuat program promo.', 'error');
    onToast(d.message, 'success');
    setProgModal(false);
    load();
  };

  const setProgramStatus = async (id: string, status: string) => {
    const res = await fetch('/api/koperasi/vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'SET_PROGRAM_STATUS', id, status }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal mengubah status.', 'error');
    onToast(d.message, 'success');
    load();
  };

  const distributeProgram = async (p: ProgramRow) => {
    if (!confirm(`Distribusikan voucher program "${p.name}" ke seluruh anggota aktif sekarang?`)) return;
    const res = await fetch('/api/koperasi/vouchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'DISTRIBUTE_PROGRAM', id: p.id }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Distribusi gagal.', 'error');
    onToast(d.message, 'success');
    load();
  };

  // ==================== PROMO KLAIM MANDIRI (ANGGOTA) ====================
  if (mode === 'member-promo') {
    return (
      <div className="space-y-4">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
        {programs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <Gift className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2 font-semibold text-slate-700">Belum ada promo klaim mandiri aktif</p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {programs.map((p) => (
              <div key={p.id} className="rounded-2xl border border-emerald-200 bg-white p-5 flex flex-col justify-between gap-3">
                <div>
                  <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                    {p.voucher_type === 'DISKON_ANGSURAN' ? 'Diskon Angsuran' : 'Diskon Belanja'}
                  </span>
                  <h4 className="font-bold text-slate-900 mt-1.5">{p.name}</h4>
                  <p className="text-2xl font-extrabold text-emerald-700 mt-1">{fmtRp(p.voucher_value)}</p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Min. transaksi {fmtRp(p.min_purchase)} • Berlaku s/d {p.end_date}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={p.alreadyClaimed}
                  onClick={() => claimProgram(p)}
                  className="w-full rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-500"
                >
                  {p.alreadyClaimed ? 'Sudah Diklaim' : 'Klaim Sekarang'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  // ==================== VOUCHER SAYA (ANGGOTA) ====================
  if (mode === 'member-my') {
    const filtered = vouchers.filter((v) => {
      const expired = new Date(v.expires_at).getTime() <= Date.now();
      if (subTab === 'Aktif') return v.status === 'Aktif' && !expired;
      if (subTab === 'Terpakai') return v.status === 'Terpakai';
      return v.status === 'Kedaluwarsa' || v.status === 'Dibatalkan' || (v.status === 'Aktif' && expired);
    });

    return (
      <div className="space-y-4">
        <div className="flex gap-2">
          {(['Aktif', 'Terpakai', 'Kedaluwarsa'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setSubTab(t)}
              className={`rounded-full px-4 py-1.5 text-xs font-bold ${
                subTab === t ? 'bg-emerald-600 text-white' : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.length === 0 ? (
            <p className="text-xs text-slate-500">Belum ada voucher pada tab ini.</p>
          ) : (
            filtered.map((v) => (
              <div key={v.id} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
                <div className="flex items-center justify-between text-[10px] font-bold">
                  <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">
                    {v.voucher_type}
                  </span>
                  <span className="text-slate-500">{v.scope}</span>
                </div>
                <p className="font-mono text-base font-extrabold text-slate-900">{v.code}</p>
                <p className="text-lg font-extrabold text-emerald-700">{fmtRp(v.value)}</p>
                <p className="text-[11px] text-slate-500">
                  Min. {fmtRp(v.min_purchase)} • Exp: {new Date(v.expires_at).toLocaleDateString('id-ID')}
                </p>
                {subTab === 'Aktif' && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard.writeText(v.code);
                      onToast(`Kode ${v.code} disalin!`, 'success');
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 py-1.5 text-xs font-bold text-emerald-800"
                  >
                    <Copy className="h-3.5 w-3.5" /> Salin Kode
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  // ==================== ADMIN PROGRAM PROMO ====================
  if (mode === 'admin-programs') {
    return (
      <div className="space-y-4">
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setProgModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
          >
            <Plus className="h-4 w-4" /> Buat Program Promo
          </button>
        </div>

        <div className="space-y-3">
          {programs.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between text-xs"
            >
              <div>
                <p className="font-bold text-slate-900 text-sm">
                  {p.name}{' '}
                  <span className="ml-1 rounded bg-slate-100 px-2 py-0.5 text-[11px]">{p.status}</span>
                </p>
                <p className="text-slate-600 mt-0.5">
                  {p.mechanism} • {fmtRp(p.voucher_value)} • Terbit {p.issued_count}/{p.quota_total || '∞'}
                </p>
                <p className="text-slate-400">
                  Periode: {p.start_date} s/d {p.end_date}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {p.status !== 'Aktif' && (
                  <button
                    type="button"
                    onClick={() => setProgramStatus(p.id, 'Aktif')}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white"
                  >
                    Aktifkan
                  </button>
                )}
                {p.status === 'Aktif' && (
                  <button
                    type="button"
                    onClick={() => setProgramStatus(p.id, 'Nonaktif')}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold"
                  >
                    Nonaktifkan
                  </button>
                )}
                {p.mechanism === 'DISTRIBUSI_LANGSUNG' && p.status === 'Aktif' && (
                  <button
                    type="button"
                    onClick={() => distributeProgram(p)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 font-bold text-white"
                  >
                    <Send className="h-3.5 w-3.5" /> Distribusi Massal
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        {progModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Buat Program Promo Voucher</h3>
                <button type="button" onClick={() => setProgModal(false)}>
                  <X className="h-5 w-5 text-slate-400" />
                </button>
              </div>
              <input
                value={progForm.name}
                onChange={(e) => setProgForm({ ...progForm, name: e.target.value })}
                placeholder="Nama Program Promo"
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
              <select
                value={progForm.mechanism}
                onChange={(e) => setProgForm({ ...progForm, mechanism: e.target.value })}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              >
                <option value="KLAIM_MANDIRI">KLAIM MANDIRI (Anggota klaim sendiri)</option>
                <option value="DISTRIBUSI_LANGSUNG">DISTRIBUSI LANGSUNG (Kirim massal)</option>
                <option value="EVENT_OTOMATIS">EVENT OTOMATIS (Ultah / Anggota Baru)</option>
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  value={progForm.voucherValue}
                  onChange={(e) => setProgForm({ ...progForm, voucherValue: Number(e.target.value) })}
                  placeholder="Nilai Voucher (Rp)"
                  className="rounded-xl border border-slate-300 px-3 py-2"
                />
                <input
                  type="number"
                  value={progForm.quotaTotal}
                  onChange={(e) => setProgForm({ ...progForm, quotaTotal: Number(e.target.value) })}
                  placeholder="Kuota Total"
                  className="rounded-xl border border-slate-300 px-3 py-2"
                />
                <input
                  type="date"
                  value={progForm.startDate}
                  onChange={(e) => setProgForm({ ...progForm, startDate: e.target.value })}
                  className="rounded-xl border border-slate-300 px-3 py-2"
                />
                <input
                  type="date"
                  value={progForm.endDate}
                  onChange={(e) => setProgForm({ ...progForm, endDate: e.target.value })}
                  className="rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProgModal(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 font-semibold"
                >
                  Batal
                </button>
                <button
                  type="button"
                  onClick={saveProgram}
                  className="rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white"
                >
                  Buat Program
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== ADMIN MANAJEMEN VOUCHER ====================
  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setIssueModal(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
        >
          <Ticket className="h-4 w-4" /> Terbitkan Voucher Manual
        </button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-600">
            <tr>
              <th className="px-4 py-3">Kode</th>
              <th className="px-4 py-3">Tipe / Scope</th>
              <th className="px-4 py-3">Nilai</th>
              <th className="px-4 py-3">Pemakaian</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {vouchers.map((v) => (
              <tr key={v.id}>
                <td className="px-4 py-3 font-mono font-bold text-slate-900">{v.code}</td>
                <td className="px-4 py-3">
                  {v.voucher_type} ({v.scope})
                </td>
                <td className="px-4 py-3 font-bold text-emerald-700">{fmtRp(v.value)}</td>
                <td className="px-4 py-3">
                  {v.used_count} / {v.max_total_uses}
                </td>
                <td className="px-4 py-3">{v.status}</td>
                <td className="px-4 py-3 text-right">
                  {v.status === 'Aktif' && (
                    <button
                      type="button"
                      onClick={() => cancelVoucher(v)}
                      className="text-rose-600 font-semibold hover:underline"
                    >
                      Batalkan
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {issueModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Terbitkan Voucher Manual</h3>
              <button type="button" onClick={() => setIssueModal(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select
                value={issueForm.scope}
                onChange={(e) => setIssueForm({ ...issueForm, scope: e.target.value as 'PERSONAL' | 'BERSAMA' })}
                className="rounded-xl border border-slate-300 px-3 py-2"
              >
                <option value="BERSAMA">BERSAMA (Semua Anggota)</option>
                <option value="PERSONAL">PERSONAL (1 Anggota)</option>
              </select>
              <select
                value={issueForm.voucherType}
                onChange={(e) =>
                  setIssueForm({ ...issueForm, voucherType: e.target.value as 'DISKON' | 'DISKON_ANGSURAN' })
                }
                className="rounded-xl border border-slate-300 px-3 py-2"
              >
                <option value="DISKON">DISKON PEMBELIAN</option>
                <option value="DISKON_ANGSURAN">DISKON ANGSURAN</option>
              </select>
            </div>
            <input
              value={issueForm.customCode}
              onChange={(e) => setIssueForm({ ...issueForm, customCode: e.target.value.toUpperCase() })}
              placeholder="Kode kustom (opsional, otomatis jika kosong)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                type="number"
                value={issueForm.value}
                onChange={(e) => setIssueForm({ ...issueForm, value: Number(e.target.value) })}
                placeholder="Nilai Rp"
                className="rounded-xl border border-slate-300 px-3 py-2"
              />
              <input
                type="number"
                value={issueForm.minPurchase}
                onChange={(e) => setIssueForm({ ...issueForm, minPurchase: Number(e.target.value) })}
                placeholder="Min Belanja"
                className="rounded-xl border border-slate-300 px-3 py-2"
              />
              <input
                type="number"
                value={issueForm.maxTotalUses}
                onChange={(e) => setIssueForm({ ...issueForm, maxTotalUses: Number(e.target.value) })}
                placeholder="Kuota"
                className="rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIssueModal(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={issueManual}
                className="rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white"
              >
                Terbitkan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
