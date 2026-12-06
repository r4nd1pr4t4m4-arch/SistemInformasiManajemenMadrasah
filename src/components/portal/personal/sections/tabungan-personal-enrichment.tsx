'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  Plus,
  Target,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { computeSavingsGoalProgress } from '@/lib/domain/savings-enrichment';
import type { PersonalPayload, PersonalScope } from './types';

interface GoalRow {
  id: string;
  title: string;
  target_amount: number;
  target_date: string | null;
}

interface WithdrawalReqRow {
  id: string;
  requested_amount: number;
  planned_date: string;
  notes: string | null;
  status: 'MENUNGGU' | 'DICAIRKAN' | 'DITOLAK';
  reviewer_notes: string | null;
}

export function TabunganPersonalEnrichmentPanel({
  account,
  scope,
}: {
  account: PersonalPayload['savingsAccounts'][number];
  scope: PersonalScope;
}) {
  const [goals, setGoals] = useState<GoalRow[]>([]);
  const [wReqs, setWReqs] = useState<WithdrawalReqRow[]>([]);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(false);
  const [autoSaveAmount, setAutoSaveAmount] = useState(100000);
  const [busy, setBusy] = useState(false);
  const [deletingGoalId, setDeletingGoalId] = useState<string | null>(null);
  const [confirmDeleteGoalId, setConfirmDeleteGoalId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [goalForm, setGoalForm] = useState({ title: '', target_amount: 500000, target_date: '' });
  const [showGoalForm, setShowGoalForm] = useState(false);

  const [showWithdrawForm, setShowWithdrawForm] = useState(false);
  const [withdrawForm, setWithdrawForm] = useState({
    requested_amount: 50000,
    planned_date: new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' }),
    notes: '',
  });

  const loadEnrichment = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetch(
          `/api/keuangan/tabungan/enrichment?accountId=${encodeURIComponent(account.id)}`,
          {
            cache: 'no-store',
            signal,
          }
        );
        const data = await res.json().catch(() => ({}));
        if (signal?.aborted) return;
        if (res.ok) {
          setGoals(Array.isArray(data.goals) ? data.goals : []);
          setWReqs(Array.isArray(data.withdrawalRequests) ? data.withdrawalRequests : []);
          if (data.accountMeta) {
            setAutoSaveEnabled(Boolean(data.accountMeta.auto_save_from_honorarium));
            setAutoSaveAmount(Number(data.accountMeta.auto_save_amount || 100000));
          }
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
      }
    },
    [account.id]
  );

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadEnrichment(controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [loadEnrichment]);

  async function handleAddGoal(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/tabungan/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_GOAL',
          account_id: account.id,
          title: goalForm.title,
          target_amount: Number(goalForm.target_amount),
          target_date: goalForm.target_date || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'err', text: json.error || 'Gagal menambah target tabungan.' });
        return;
      }
      setGoalForm({ title: '', target_amount: 500000, target_date: '' });
      setShowGoalForm(false);
      setMsg({ type: 'ok', text: 'Target tabungan berhasil ditambahkan.' });
      await loadEnrichment();
    } catch {
      setMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan target tabungan.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGoal(goalId: string) {
    if (deletingGoalId || busy) return;
    setDeletingGoalId(goalId);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/tabungan/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DELETE_GOAL', id: goalId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'err', text: json.error || 'Gagal menghapus target tabungan.' });
        return;
      }
      setConfirmDeleteGoalId(null);
      setMsg({ type: 'ok', text: 'Target tabungan berhasil dihapus.' });
      await loadEnrichment();
    } catch {
      setMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menghapus target.' });
    } finally {
      setDeletingGoalId(null);
    }
  }

  async function handleSubmitWithdraw(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/tabungan/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SUBMIT_WITHDRAWAL_REQUEST',
          account_id: account.id,
          requested_amount: Number(withdrawForm.requested_amount),
          planned_date: withdrawForm.planned_date,
          notes: withdrawForm.notes || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({ type: 'err', text: json.error || 'Gagal mengajukan penarikan.' });
        return;
      }
      setShowWithdrawForm(false);
      setWithdrawForm((prev) => ({ ...prev, notes: '' }));
      setMsg({
        type: 'ok',
        text: 'Pengajuan penarikan terencana dikirim ke Pengelola Tabungan. Notifikasi akan dikirim saat dicairkan.',
      });
      await loadEnrichment();
    } catch {
      setMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat mengirim pengajuan penarikan.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAutoSave() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/tabungan/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_GTK_AUTO_SAVE',
          account_id: account.id,
          auto_save_from_honorarium: autoSaveEnabled,
          auto_save_amount: Number(autoSaveAmount) || 0,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMsg({
          type: 'err',
          text: json.error || 'Gagal menyimpan pengaturan tabungan sukarela.',
        });
        return;
      }
      setMsg({ type: 'ok', text: 'Pengaturan tabungan sukarela dari honorarium GTK tersimpan.' });
    } catch {
      setMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan pengaturan.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {msg && (
        <div
          className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {msg.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            {msg.text}
          </span>
          <button
            type="button"
            onClick={() => setMsg(null)}
            aria-label="Tutup pesan notifikasi"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Target Tabungan (Savings Goals) + Tombol Penarikan Terencana */}
      <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Target className="w-4 h-4 text-emerald-700" />
              Target Tabungan (Savings Goals) &amp; Rencana Penarikan
            </h3>
            <p className="text-[11px] text-slate-500">
              Tetapkan tujuan menabung (Qurban, Study Tour, Wisuda, Seragam) atau jadwalkan rencana penarikan.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowGoalForm((v) => !v)}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> Tambah Target
            </button>
            {account.is_active && Number(account.balance) >= 1000 && (
              <button
                type="button"
                onClick={() => setShowWithdrawForm((v) => !v)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100 inline-flex items-center gap-1"
              >
                <Banknote className="w-3.5 h-3.5" /> Ajukan Penarikan
              </button>
            )}
          </div>
        </div>

        {showGoalForm && (
          <form onSubmit={handleAddGoal} className="rounded-2xl bg-slate-50 p-3.5 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="text"
              required
              maxLength={120}
              disabled={busy}
              placeholder="Tujuan (mis. Study Tour / Qurban)"
              value={goalForm.title}
              onChange={(e) => setGoalForm({ ...goalForm, title: e.target.value })}
              className="sm:col-span-2 min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
            />
            <input
              type="number"
              min={1000}
              step={1000}
              required
              disabled={busy}
              value={goalForm.target_amount}
              onChange={(e) => setGoalForm({ ...goalForm, target_amount: Number(e.target.value) || 0 })}
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
            />
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy || undefined}
              className="min-h-[40px] rounded-xl bg-emerald-700 text-white text-xs font-bold px-3 py-2 hover:bg-emerald-800 disabled:opacity-50"
            >
              Simpan Target
            </button>
          </form>
        )}

        {showWithdrawForm && (
          <form onSubmit={handleSubmitWithdraw} className="rounded-2xl bg-amber-50/60 border border-amber-200 p-3.5 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <input
              type="number"
              min={1000}
              step={1000}
              max={Number(account.balance)}
              required
              disabled={busy}
              value={withdrawForm.requested_amount}
              onChange={(e) =>
                setWithdrawForm({ ...withdrawForm, requested_amount: Number(e.target.value) || 0 })
              }
              placeholder="Nominal (kelipatan Rp 1.000)"
              className="min-h-[40px] rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
            />
            <input
              type="date"
              required
              disabled={busy}
              value={withdrawForm.planned_date}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, planned_date: e.target.value })}
              className="min-h-[40px] rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
            />
            <input
              type="text"
              maxLength={300}
              disabled={busy}
              placeholder="Keperluan (opsional)"
              value={withdrawForm.notes}
              onChange={(e) => setWithdrawForm({ ...withdrawForm, notes: e.target.value })}
              className="min-h-[40px] rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
            />
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy || undefined}
              className="min-h-[40px] rounded-xl bg-amber-600 text-white text-xs font-bold px-3 py-2 hover:bg-amber-700 disabled:opacity-50"
            >
              Kirim Pengajuan
            </button>
          </form>
        )}

        {goals.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {goals.map((g) => {
              const prog = computeSavingsGoalProgress(Number(account.balance), g.target_amount);
              return (
                <div key={g.id} className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900">{g.title}</p>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-extrabold text-emerald-700">
                        {prog.progressPct}%
                      </span>
                      {confirmDeleteGoalId === g.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingGoalId === g.id}
                            onClick={() => void handleDeleteGoal(g.id)}
                            className="min-h-[30px] px-2 py-0.5 rounded-lg bg-rose-600 text-white text-[10px] font-bold hover:bg-rose-700 disabled:opacity-50"
                          >
                            {deletingGoalId === g.id ? '...' : 'Hapus'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingGoalId === g.id}
                            onClick={() => setConfirmDeleteGoalId(null)}
                            className="min-h-[30px] px-2 py-0.5 rounded-lg bg-slate-100 text-slate-600 text-[10px] font-semibold hover:bg-slate-200"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(deletingGoalId)}
                          onClick={() => setConfirmDeleteGoalId(g.id)}
                          aria-label={`Hapus target ${g.title}`}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all"
                      style={{ width: `${prog.progressPct}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Target {formatRupiah(g.target_amount)} •{' '}
                    {prog.isReached
                      ? 'Target Tercapai!'
                      : `Kurang ${formatRupiah(prog.remainingAmount)}`}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {wReqs.length > 0 && (
          <div className="space-y-1.5 pt-2 border-t border-slate-100">
            <p className="text-[11px] font-bold text-slate-600">Status Pengajuan Penarikan Terakhir</p>
            {wReqs.slice(0, 3).map((w) => (
              <div
                key={w.id}
                className="rounded-xl bg-slate-50 px-3 py-2 text-[11px] flex items-center justify-between gap-2"
              >
                <span>
                  <strong>{formatRupiah(w.requested_amount)}</strong> (Rencana {w.planned_date})
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    w.status === 'DICAIRKAN'
                      ? 'bg-emerald-100 text-emerald-800'
                      : w.status === 'DITOLAK'
                        ? 'bg-rose-100 text-rose-800'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {w.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Khusus Portal GTK: Opsi Potong Sukarela Honorarium -> Tabungan */}
      {scope === 'gtk' && (
        <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 border border-indigo-200/70 bg-indigo-50/30">
          <div className="space-y-0.5">
            <h4 className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
              <Wallet className="w-4 h-4 text-indigo-700" />
              Tabungan Sukarela dari Honorarium Bulanan GTK
            </h4>
            <p className="text-[11px] text-indigo-800/80">
              Sisihkan sebagian honorarium bulanan secara sukarela langsung ke rekening tabungan pribadi Anda.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSaveEnabled}
                onChange={(e) => setAutoSaveEnabled(e.target.checked)}
              />
              Aktifkan
            </label>
            <input
              type="number"
              step={10000}
              min={0}
              disabled={!autoSaveEnabled}
              value={autoSaveAmount}
              onChange={(e) => setAutoSaveAmount(Number(e.target.value) || 0)}
              className="w-32 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50"
            />
            <button
              type="button"
              disabled={busy}
              aria-busy={busy || undefined}
              onClick={() => void handleSaveAutoSave()}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50"
            >
              Simpan
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
