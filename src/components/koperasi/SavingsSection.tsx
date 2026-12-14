'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Calculator,
  History,
  Info,
  Link2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { calculateWithdrawalFee, type SavingsFeeTier } from '@/lib/domain/tabungan-fee';

interface MemberSavingsRow {
  id: string;
  member_code: string;
  full_name: string;
  member_category: string;
  simpanan_pokok: number;
  simpanan_wajib: number;
  simpanan_sukarela: number;
  linked_savings_account_id: string | null;
}

interface SavingsLedgerRow {
  id: string;
  savings_type: string;
  direction: 'IN' | 'OUT';
  amount: number;
  fee_amount: number;
  balance_after: number;
  source: string;
  notes: string;
  created_at: string;
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export function SavingsSection({
  isAdminMode,
  onToast,
}: {
  isAdminMode: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [loading, setLoading] = useState(true);
  const [feeTiers, setFeeTiers] = useState<SavingsFeeTier[]>([]);

  // Member state
  const [summary, setSummary] = useState({ pokok: 0, wajib: 0, sukarela: 0, total: 0, isLinkedToDb1: false });
  const [history, setHistory] = useState<SavingsLedgerRow[]>([]);
  const [histFilter, setHistFilter] = useState('ALL');
  const [aboutModal, setAboutModal] = useState(false);
  const [simAmount, setSimAmount] = useState(100000);

  // Admin state
  const [totals, setTotals] = useState({ pokok: 0, wajib: 0, sukarela: 0, total: 0 });
  const [members, setMembers] = useState<MemberSavingsRow[]>([]);
  const [search, setSearch] = useState('');
  const [modalMode, setModalMode] = useState<'setor' | 'tarik' | 'riwayat' | null>(null);
  const [targetMember, setTargetMember] = useState<MemberSavingsRow | null>(null);
  const [savingsType, setSavingsType] = useState<'Pokok' | 'Wajib' | 'Sukarela'>('Sukarela');
  const [amount, setAmount] = useState(50000);
  const [notes, setNotes] = useState('');
  const [memberHistory, setMemberHistory] = useState<SavingsLedgerRow[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const url = isAdminMode ? '/api/koperasi/savings?scope=all' : '/api/koperasi/savings';
      const res = await fetch(url, { cache: 'no-store' });
      const d = await res.json();
      if (res.ok) {
        setFeeTiers(d.feeTiers || []);
        if (isAdminMode) {
          setTotals(d.totals || { pokok: 0, wajib: 0, sukarela: 0, total: 0 });
          setMembers(d.members || []);
        } else {
          setSummary(d.summary || { pokok: 0, wajib: 0, sukarela: 0, total: 0, isLinkedToDb1: false });
          setHistory(d.history || []);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [isAdminMode]);

  useEffect(() => {
    load();
  }, [load]);

  const simCalc = useMemo(() => calculateWithdrawalFee(simAmount, feeTiers), [simAmount, feeTiers]);
  const tarikCalc = useMemo(() => calculateWithdrawalFee(amount, feeTiers), [amount, feeTiers]);

  const openAdminAction = async (mode: 'setor' | 'tarik' | 'riwayat', m: MemberSavingsRow) => {
    setTargetMember(m);
    setModalMode(mode);
    setSavingsType('Sukarela');
    setAmount(50000);
    setNotes('');
    if (mode === 'riwayat') {
      const res = await fetch(`/api/koperasi/savings?memberId=${encodeURIComponent(m.id)}`);
      const d = await res.json();
      setMemberHistory(d.history || []);
    }
  };

  const submitAdminAction = async () => {
    if (!targetMember || !modalMode || modalMode === 'riwayat') return;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/savings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          modalMode === 'setor'
            ? { action: 'SETOR', memberId: targetMember.id, savingsType, amount: Number(amount), notes }
            : { action: 'TARIK', memberId: targetMember.id, amount: Number(amount), notes }
        ),
      });
      const d = await res.json();
      if (!res.ok) return onToast(d.error || 'Gagal memproses simpanan.', 'error');
      onToast(d.message, 'success');
      setModalMode(null);
      load();
    } finally {
      setBusy(false);
    }
  };

  const reconcileMember = async (m: MemberSavingsRow) => {
    const res = await fetch('/api/koperasi/savings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'RECONCILE', memberId: m.id }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Rekonsiliasi gagal.', 'error');
    onToast(d.message, 'success');
    load();
  };

  // ==================== VIEW ANGGOTA ====================
  if (!isAdminMode) {
    const filteredHist = history.filter((h) => histFilter === 'ALL' || h.savings_type === histFilter);
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-gradient-to-r from-emerald-700 to-teal-800 p-6 text-white flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-xs text-emerald-200 font-semibold">Total Simpanan Saya</p>
            <p className="text-3xl font-extrabold mt-1">{fmtRp(summary.total)}</p>
            {summary.isLinkedToDb1 && (
              <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-0.5 text-[11px]">
                <Link2 className="h-3 w-3" /> Simpanan Sukarela tersinkron otomatis dengan Tabungan SIMMS
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => setAboutModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50"
          >
            <Calculator className="h-4 w-4" /> Tentang & Kalkulator Tarik
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: 'Simpanan Pokok', val: summary.pokok, note: '1× seumur hidup (tidak ditarik)' },
            { label: 'Simpanan Wajib', val: summary.wajib, note: 'Rutin bulanan (tidak ditarik)' },
            { label: 'Simpanan Sukarela', val: summary.sukarela, note: 'Dapat ditarik / bayar belanja' },
          ].map((c) => (
            <div key={c.label} className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-xs text-slate-500">{c.label}</p>
              <p className="text-xl font-extrabold text-slate-900 mt-1">{fmtRp(c.val)}</p>
              <p className="text-[11px] text-slate-400 mt-0.5">{c.note}</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-slate-900">Riwayat Simpanan (20 Terakhir)</h3>
            <div className="flex flex-wrap gap-1.5">
              {['ALL', 'Pokok', 'Wajib', 'Sukarela', 'Tarik_Sukarela'].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setHistFilter(f)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    histFilter === f ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {f === 'ALL' ? 'Semua' : f.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 text-xs">
            {filteredHist.length === 0 ? (
              <p className="py-6 text-center text-slate-500">Belum ada transaksi simpanan.</p>
            ) : (
              filteredHist.map((h) => (
                <div key={h.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-bold text-slate-900">
                      {h.savings_type.replace('_', ' ')} • {h.source}
                    </p>
                    <p className="text-slate-500">{h.notes}</p>
                    <p className="text-[11px] text-slate-400">
                      {new Date(h.created_at).toLocaleString('id-ID')}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className={`font-extrabold ${h.direction === 'IN' ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {h.direction === 'IN' ? '+' : '-'}
                      {fmtRp(h.amount)}
                    </p>
                    {h.fee_amount > 0 && (
                      <p className="text-[11px] text-amber-700">Biaya tarik: {fmtRp(h.fee_amount)}</p>
                    )}
                    <p className="text-[11px] text-slate-500">Saldo: {fmtRp(h.balance_after)}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Modal Tentang & Kalkulator Simulasi Tarik */}
        {aboutModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl space-y-4 text-sm">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-slate-900 flex items-center gap-2">
                  <Info className="h-4 w-4 text-emerald-600" /> Panduan & Kalkulator Biaya Tarik
                </h3>
                <button type="button" onClick={() => setAboutModal(false)}>
                  <X className="h-5 w-5 text-slate-400" />
                </button>
              </div>
              <p className="text-xs text-slate-600">
                Simpanan Sukarela dapat ditarik kelipatan Rp 1.000 dengan mengikuti tier biaya tarik Tabungan SIMMS:
              </p>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs">
                <label className="block font-semibold text-slate-700">Simulasi Nominal Tarik (Rp)</label>
                <input
                  type="number"
                  step={1000}
                  min={1000}
                  value={simAmount}
                  onChange={(e) => setSimAmount(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
                <div className="flex justify-between pt-1">
                  <span>Tarif Tier ({simCalc.feePercentage}%)</span>
                  <b className="text-amber-700">{fmtRp(simCalc.feeAmount)}</b>
                </div>
                <div className="flex justify-between font-bold text-emerald-700 text-sm">
                  <span>Uang Bersih Diterima</span>
                  <span>{fmtRp(simCalc.netAmount)}</span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== VIEW ADMIN ====================
  const filteredMembers = members.filter((m) =>
    `${m.full_name} ${m.member_code}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          { label: 'Simpanan Pokok', val: totals.pokok },
          { label: 'Simpanan Wajib', val: totals.wajib },
          { label: 'Simpanan Sukarela', val: totals.sukarela },
          { label: 'Total Simpanan', val: totals.total },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">{k.label}</p>
            <p className="text-lg font-extrabold text-slate-900 mt-0.5">{fmtRp(k.val)}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari anggota..."
            className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-600">
            <tr>
              <th className="px-4 py-3">Anggota</th>
              <th className="px-4 py-3">Pokok</th>
              <th className="px-4 py-3">Wajib</th>
              <th className="px-4 py-3">Sukarela (DB-1 Sync)</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredMembers.map((m) => (
              <tr key={m.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <p className="font-bold text-slate-900">{m.full_name}</p>
                  <p className="text-slate-500">
                    {m.member_code} • {m.member_category}
                  </p>
                </td>
                <td className="px-4 py-3">{fmtRp(m.simpanan_pokok)}</td>
                <td className="px-4 py-3">{fmtRp(m.simpanan_wajib)}</td>
                <td className="px-4 py-3 font-bold text-emerald-700">
                  {fmtRp(m.simpanan_sukarela)}
                  {m.linked_savings_account_id && (
                    <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] text-emerald-700">
                      DB-1
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-right space-x-1">
                  <button
                    type="button"
                    onClick={() => openAdminAction('setor', m)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 font-bold text-white"
                  >
                    <ArrowDownCircle className="h-3 w-3" /> Setor
                  </button>
                  <button
                    type="button"
                    onClick={() => openAdminAction('tarik', m)}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-bold text-amber-800"
                  >
                    <ArrowUpCircle className="h-3 w-3" /> Tarik
                  </button>
                  <button
                    type="button"
                    onClick={() => openAdminAction('riwayat', m)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-slate-700"
                  >
                    <History className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => reconcileMember(m)}
                    title="Rekonsiliasi saldo Sukarela dengan Tabungan DB-1"
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-indigo-700"
                  >
                    <Link2 className="h-3 w-3" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Modal Setor / Tarik / Riwayat */}
      {modalMode && targetMember && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4 text-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">
                {modalMode === 'setor' && `Setor Simpanan — ${targetMember.full_name}`}
                {modalMode === 'tarik' && `Tarik Sukarela — ${targetMember.full_name}`}
                {modalMode === 'riwayat' && `Riwayat Simpanan — ${targetMember.full_name}`}
              </h3>
              <button type="button" onClick={() => setModalMode(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>

            {modalMode === 'riwayat' ? (
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
                {memberHistory.length === 0 ? (
                  <p className="py-4 text-center text-slate-500">Belum ada riwayat.</p>
                ) : (
                  memberHistory.map((h) => (
                    <div key={h.id} className="py-2 flex justify-between">
                      <div>
                        <p className="font-bold">{h.savings_type}</p>
                        <p className="text-slate-500">{h.notes}</p>
                      </div>
                      <div className="text-right">
                        <p className={h.direction === 'IN' ? 'text-emerald-700 font-bold' : 'text-rose-600 font-bold'}>
                          {h.direction === 'IN' ? '+' : '-'}
                          {fmtRp(h.amount)}
                        </p>
                        <p className="text-slate-400">{new Date(h.created_at).toLocaleDateString('id-ID')}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                {modalMode === 'setor' && (
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">Jenis Simpanan</label>
                    <select
                      value={savingsType}
                      onChange={(e) => setSavingsType(e.target.value as 'Pokok' | 'Wajib' | 'Sukarela')}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    >
                      <option value="Pokok" disabled={targetMember.simpanan_pokok > 0}>
                        Pokok {targetMember.simpanan_pokok > 0 ? '(Sudah Pernah Setor)' : '(1× seumur hidup)'}
                      </option>
                      <option value="Wajib">Wajib</option>
                      <option value="Sukarela">Sukarela (Sinkron DB-1)</option>
                    </select>
                  </div>
                )}
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Nominal (Kelipatan Rp 1.000)</label>
                  <input
                    type="number"
                    step={1000}
                    min={1000}
                    value={amount}
                    onChange={(e) => setAmount(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                {modalMode === 'tarik' && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 space-y-1">
                    <div className="flex justify-between">
                      <span>Biaya Tarik ({tarikCalc.feePercentage}%)</span>
                      <b>{fmtRp(tarikCalc.feeAmount)}</b>
                    </div>
                    <div className="flex justify-between font-bold text-emerald-700">
                      <span>Uang Diterima Anggota</span>
                      <span>{fmtRp(tarikCalc.netAmount)}</span>
                    </div>
                  </div>
                )}
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Keterangan</label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Keterangan opsional"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalMode(null)}
                    className="rounded-xl border border-slate-300 px-4 py-2 font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={submitAdminAction}
                    className="rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white disabled:opacity-50"
                  >
                    {busy ? 'Memproses...' : 'Simpan'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
