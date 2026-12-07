'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Banknote,
  Calendar,
  CheckCircle2,
  Loader2,
  LogIn,
  Plus,
  RefreshCw,
  Target,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { computeSavingsGoalProgress } from '@/lib/domain/savings-enrichment';
import { getTodayWibIsoDate } from '@/lib/domain/savings-history-filter';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import { formatDateId, type PersonalPayload, type PersonalScope } from './types';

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
  onSessionExpired,
}: {
  account: PersonalPayload['savingsAccounts'][number];
  scope: PersonalScope;
  onSessionExpired?: () => void;
}) {
  const pathname = usePathname() || `/portal/${scope}/tabungan`;
  const todayIso = useMemo(() => getTodayWibIsoDate(), []);
  const accountBalance = Math.max(0, Number(account.balance) || 0);
  const maxWithdrawMultiple = Math.floor(accountBalance / 1000) * 1000;
  const defaultWithdrawAmount = Math.min(50000, maxWithdrawMultiple);

  const [goals, setGoals] = useState<GoalRow[]>([]);
  const [wReqs, setWReqs] = useState<WithdrawalReqRow[]>([]);
  const [loadingEnrichment, setLoadingEnrichment] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authExpired, setAuthExpired] = useState(false);
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(false);
  const [autoSaveAmount, setAutoSaveAmount] = useState(100000);
  const [busy, setBusy] = useState(false);
  const [deletingGoalId, setDeletingGoalId] = useState<string | null>(null);
  const [confirmDeleteGoalId, setConfirmDeleteGoalId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAbortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const busyRef = useRef(false);

  const [goalForm, setGoalForm] = useState({ title: '', target_amount: 500000, target_date: '' });
  const [showGoalForm, setShowGoalForm] = useState(false);

  const [showWithdrawForm, setShowWithdrawForm] = useState(false);
  const [showAllWithdrawals, setShowAllWithdrawals] = useState(false);
  const [withdrawForm, setWithdrawForm] = useState({
    requested_amount: defaultWithdrawAmount >= 1000 ? defaultWithdrawAmount : 1000,
    planned_date: todayIso,
    notes: '',
  });

  const executeLoadEnrichment = useCallback(
    async (controller: AbortController, seq: number) => {
      let didTimeout = false;
      const timeoutId = window.setTimeout(() => {
        didTimeout = true;
        controller.abort();
      }, 20_000);
      try {
        const res = await fetch(
          `/api/keuangan/tabungan/enrichment?accountId=${encodeURIComponent(account.id)}`,
          {
            cache: 'no-store',
            signal: controller.signal,
          }
        );
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;
        if (!res.ok) {
          if (res.status === 401) {
            clearPortalSessionCache();
            setAuthExpired(true);
            setLoadError('Sesi login Anda telah berakhir. Silakan masuk kembali.');
            onSessionExpired?.();
          } else {
            setLoadError(data?.error || 'Gagal memuat target tabungan & rencana penarikan.');
          }
          return;
        }
        setGoals(Array.isArray(data.goals) ? data.goals : []);
        setWReqs(Array.isArray(data.withdrawalRequests) ? data.withdrawalRequests : []);
        if (data.accountMeta) {
          setAutoSaveEnabled(Boolean(data.accountMeta.auto_save_from_honorarium));
          setAutoSaveAmount(Number(data.accountMeta.auto_save_amount || 100000));
        }
        setAuthExpired(false);
        setLoadError(null);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') {
          if (didTimeout && seq === loadSeqRef.current) {
            setLoadError('Permintaan melebihi batas waktu. Periksa koneksi lalu coba lagi.');
          }
          return;
        }
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;
        setLoadError('Gagal terhubung ke server untuk memuat target tabungan.');
      } finally {
        window.clearTimeout(timeoutId);
        if (seq === loadSeqRef.current) setLoadingEnrichment(false);
      }
    },
    [account.id, onSessionExpired]
  );

  const loadEnrichment = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;
    setLoadError(null);
    await executeLoadEnrichment(controller, seq);
  }, [executeLoadEnrichment]);

  useEffect(() => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;
    void executeLoadEnrichment(controller, seq);
    return () => {
      controller.abort();
    };
  }, [executeLoadEnrichment]);

  async function handleAddGoal(e: FormEvent) {
    e.preventDefault();
    if (busyRef.current) return;
    const trimmedTitle = goalForm.title.trim();
    const numericTarget = Math.round(Number(goalForm.target_amount) || 0);
    if (trimmedTitle.length < 2) {
      setMsg({ type: 'err', text: 'Judul target tabungan minimal 2 karakter.' });
      return;
    }
    if (numericTarget < 1000) {
      setMsg({ type: 'err', text: 'Target nominal minimal Rp 1.000.' });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/tabungan/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_GOAL',
          account_id: account.id,
          title: trimmedTitle,
          target_amount: numericTarget,
          target_date: goalForm.target_date || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          clearPortalSessionCache();
          setAuthExpired(true);
          onSessionExpired?.();
        }
        setMsg({
          type: 'err',
          text:
            res.status === 401
              ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
              : json.error || 'Gagal menambah target tabungan.',
        });
        return;
      }
      setGoalForm({ title: '', target_amount: 500000, target_date: '' });
      setShowGoalForm(false);
      setMsg({ type: 'ok', text: 'Target tabungan berhasil ditambahkan.' });
      await loadEnrichment();
    } catch {
      setMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan target tabungan.' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function handleDeleteGoal(goalId: string) {
    if (deletingGoalId || busyRef.current) return;
    busyRef.current = true;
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
        if (res.status === 401) {
          clearPortalSessionCache();
          setAuthExpired(true);
          onSessionExpired?.();
        }
        setMsg({
          type: 'err',
          text:
            res.status === 401
              ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
              : json.error || 'Gagal menghapus target tabungan.',
        });
        return;
      }
      setConfirmDeleteGoalId(null);
      setMsg({ type: 'ok', text: 'Target tabungan berhasil dihapus.' });
      await loadEnrichment();
    } catch {
      setMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menghapus target.' });
    } finally {
      busyRef.current = false;
      setDeletingGoalId(null);
    }
  }

  async function handleSubmitWithdraw(e: FormEvent) {
    e.preventDefault();
    if (busyRef.current) return;
    const requestedAmount = Math.round(Number(withdrawForm.requested_amount) || 0);
    if (requestedAmount < 1000 || requestedAmount % 1000 !== 0) {
      setMsg({ type: 'err', text: 'Nominal penarikan harus minimal Rp 1.000 dan kelipatan Rp 1.000.' });
      return;
    }
    if (requestedAmount > accountBalance) {
      setMsg({ type: 'err', text: 'Nominal penarikan melebihi saldo tabungan tersedia.' });
      return;
    }
    if (!withdrawForm.planned_date || withdrawForm.planned_date < todayIso) {
      setMsg({ type: 'err', text: 'Tanggal rencana penarikan tidak boleh lebih awal dari hari ini.' });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch('/api/keuangan/tabungan/enrichment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SUBMIT_WITHDRAWAL_REQUEST',
          account_id: account.id,
          requested_amount: requestedAmount,
          planned_date: withdrawForm.planned_date,
          notes: withdrawForm.notes.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          clearPortalSessionCache();
          setAuthExpired(true);
          onSessionExpired?.();
        }
        setMsg({
          type: 'err',
          text:
            res.status === 401
              ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
              : json.error || 'Gagal mengajukan penarikan.',
        });
        return;
      }
      setShowWithdrawForm(false);
      setWithdrawForm({
        requested_amount: defaultWithdrawAmount >= 1000 ? defaultWithdrawAmount : 1000,
        planned_date: todayIso,
        notes: '',
      });
      setMsg({
        type: 'ok',
        text: 'Pengajuan penarikan terencana dikirim ke Pengelola Tabungan. Notifikasi akan dikirim saat dicairkan.',
      });
      await loadEnrichment();
    } catch {
      setMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat mengirim pengajuan penarikan.' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function handleSaveAutoSave() {
    if (busyRef.current || scope !== 'gtk' || authExpired) return;
    const roundedAmount = Math.max(0, Math.round(Number(autoSaveAmount) || 0));
    if (autoSaveEnabled) {
      if (roundedAmount < 1000) {
        setMsg({ type: 'err', text: 'Nominal tabungan sukarela minimal Rp 1.000 saat diaktifkan.' });
        return;
      }
      if (roundedAmount % 1000 !== 0) {
        setMsg({ type: 'err', text: 'Nominal tabungan sukarela harus kelipatan Rp 1.000.' });
        return;
      }
    }
    busyRef.current = true;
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
          auto_save_amount: roundedAmount,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          clearPortalSessionCache();
          setAuthExpired(true);
          onSessionExpired?.();
        }
        setMsg({
          type: 'err',
          text:
            res.status === 401
              ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
              : json.error || 'Gagal menyimpan pengaturan tabungan sukarela.',
        });
        return;
      }
      setAutoSaveAmount(roundedAmount);
      setMsg({ type: 'ok', text: 'Pengaturan tabungan sukarela dari honorarium GTK tersimpan.' });
    } catch {
      setMsg({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan pengaturan.' });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 min-w-0">
      {msg && (
        <div
          role={msg.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${
            msg.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-start sm:items-center gap-2 min-w-0">
            {msg.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <span className="break-words">{msg.text}</span>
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
      <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
              <Target className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Target Tabungan (Savings Goals) &amp; Rencana Penarikan</span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              Tetapkan tujuan menabung (Qurban, Study Tour, Wisuda, Seragam) atau jadwalkan rencana penarikan.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              disabled={authExpired || busy}
              aria-expanded={showGoalForm}
              onClick={() => {
                setShowGoalForm((v) => {
                  const next = !v;
                  if (!next) {
                    setGoalForm({ title: '', target_amount: 500000, target_date: '' });
                  }
                  return next;
                });
                setShowWithdrawForm(false);
                setMsg(null);
              }}
              className="min-h-[42px] sm:min-h-[38px] px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-1.5 transition"
            >
              <Plus className="w-3.5 h-3.5" /> Tambah Target
            </button>
            {account.is_active && maxWithdrawMultiple >= 1000 && (
              <button
                type="button"
                disabled={authExpired || busy}
                aria-expanded={showWithdrawForm}
                onClick={() => {
                  setShowWithdrawForm((v) => {
                    const next = !v;
                    if (next) {
                      setWithdrawForm({
                        requested_amount:
                          defaultWithdrawAmount >= 1000 ? defaultWithdrawAmount : 1000,
                        planned_date: todayIso,
                        notes: '',
                      });
                    }
                    return next;
                  });
                  setShowGoalForm(false);
                  setMsg(null);
                }}
                className="min-h-[42px] sm:min-h-[38px] px-3.5 py-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-xs font-bold hover:bg-amber-100 disabled:opacity-50 inline-flex items-center gap-1.5 transition"
              >
                <Banknote className="w-3.5 h-3.5" /> Ajukan Penarikan
              </button>
            )}
          </div>
        </div>

        {showGoalForm && (
          <form
            onSubmit={handleAddGoal}
            className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div className="sm:col-span-2">
                <label htmlFor="goal-title-input" className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Nama Tujuan
                </label>
                <input
                  id="goal-title-input"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  disabled={busy}
                  placeholder="Mis. Study Tour / Qurban / Seragam"
                  value={goalForm.title}
                  onChange={(e) => setGoalForm({ ...goalForm, title: e.target.value })}
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
              </div>
              <div>
                <label htmlFor="goal-amount-input" className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Target Nominal (Rp)
                </label>
                <input
                  id="goal-amount-input"
                  type="number"
                  min={1000}
                  step={1000}
                  required
                  disabled={busy}
                  value={goalForm.target_amount}
                  onChange={(e) =>
                    setGoalForm({ ...goalForm, target_amount: Number(e.target.value) || 0 })
                  }
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs tabular-nums disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
              </div>
              <div>
                <label htmlFor="goal-date-input" className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Target Tanggal (Opsional)
                </label>
                <input
                  id="goal-date-input"
                  type="date"
                  min={todayIso}
                  disabled={busy}
                  value={goalForm.target_date}
                  onChange={(e) => setGoalForm({ ...goalForm, target_date: e.target.value })}
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setShowGoalForm(false);
                  setGoalForm({ title: '', target_amount: 500000, target_date: '' });
                }}
                className="min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                aria-busy={busy || undefined}
                className="min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold px-4 py-2 hover:bg-emerald-800 disabled:opacity-50 transition"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Simpan Target</span>
              </button>
            </div>
          </form>
        )}

        {showWithdrawForm && (
          <form
            onSubmit={handleSubmitWithdraw}
            className="rounded-2xl bg-amber-50/60 border border-amber-200 p-3.5 space-y-2.5"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label htmlFor="withdraw-amount-input" className="block text-[11px] font-semibold text-amber-900 mb-1">
                  Nominal Tarik (maks. {formatRupiah(maxWithdrawMultiple)})
                </label>
                <input
                  id="withdraw-amount-input"
                  type="number"
                  min={1000}
                  step={1000}
                  max={maxWithdrawMultiple}
                  required
                  disabled={busy}
                  value={withdrawForm.requested_amount}
                  onChange={(e) =>
                    setWithdrawForm({
                      ...withdrawForm,
                      requested_amount: Number(e.target.value) || 0,
                    })
                  }
                  placeholder="Kelipatan Rp 1.000"
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm sm:text-xs tabular-nums disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                />
              </div>
              <div>
                <label htmlFor="withdraw-date-input" className="block text-[11px] font-semibold text-amber-900 mb-1">
                  Tanggal Rencana Ambil
                </label>
                <input
                  id="withdraw-date-input"
                  type="date"
                  min={todayIso}
                  required
                  disabled={busy}
                  value={withdrawForm.planned_date}
                  onChange={(e) =>
                    setWithdrawForm({ ...withdrawForm, planned_date: e.target.value })
                  }
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                />
              </div>
              <div>
                <label htmlFor="withdraw-notes-input" className="block text-[11px] font-semibold text-amber-900 mb-1">
                  Keperluan (Opsional)
                </label>
                <input
                  id="withdraw-notes-input"
                  type="text"
                  maxLength={300}
                  disabled={busy}
                  placeholder="Mis. Pembelian buku / keperluan sekolah"
                  value={withdrawForm.notes}
                  onChange={(e) => setWithdrawForm({ ...withdrawForm, notes: e.target.value })}
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600"
                />
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setShowWithdrawForm(false);
                  setWithdrawForm({
                    requested_amount: defaultWithdrawAmount >= 1000 ? defaultWithdrawAmount : 1000,
                    planned_date: todayIso,
                    notes: '',
                  });
                }}
                className="min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-amber-200 bg-white hover:bg-amber-50 text-xs font-semibold text-amber-900 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busy}
                aria-busy={busy || undefined}
                className="min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold px-4 py-2 hover:bg-amber-700 disabled:opacity-50 transition"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Kirim Pengajuan</span>
              </button>
            </div>
          </form>
        )}

        {loadingEnrichment && goals.length === 0 && wReqs.length === 0 && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-xs text-slate-500 py-2"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600 shrink-0" />
            <span>Memuat target tabungan &amp; status pengajuan...</span>
          </div>
        )}

        {loadError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 flex flex-wrap items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="break-words">{loadError}</span>
            </span>
            <div className="flex items-center gap-2 shrink-0">
              {authExpired ? (
                <Link
                  href={`/login?next=${encodeURIComponent(pathname)}`}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-700 text-white font-semibold hover:bg-rose-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                >
                  <LogIn className="w-3 h-3" /> Masuk Kembali
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setLoadingEnrichment(true);
                    void loadEnrichment();
                  }}
                  className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-rose-200 font-semibold hover:bg-rose-100/60 transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                >
                  <RefreshCw className="w-3 h-3" /> Coba Lagi
                </button>
              )}
            </div>
          </div>
        )}

        {goals.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {goals.map((g) => {
              const prog = computeSavingsGoalProgress(accountBalance, g.target_amount);
              return (
                <div
                  key={g.id}
                  className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2 min-w-0"
                >
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 break-words">{g.title}</p>
                      {g.target_date && (
                        <p className="inline-flex items-center gap-1 text-[10px] text-slate-500 mt-0.5">
                          <Calendar className="w-3 h-3 shrink-0" />
                          Target: {formatDateId(g.target_date)}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-extrabold text-emerald-700 tabular-nums">
                        {prog.progressPct}%
                      </span>
                      {confirmDeleteGoalId === g.id ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={deletingGoalId === g.id}
                            onClick={() => void handleDeleteGoal(g.id)}
                            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold hover:bg-rose-700 disabled:opacity-50"
                          >
                            {deletingGoalId === g.id ? '...' : 'Hapus'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingGoalId === g.id}
                            onClick={() => setConfirmDeleteGoalId(null)}
                            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 text-[11px] font-semibold hover:bg-slate-200"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={authExpired || Boolean(deletingGoalId)}
                          onClick={() => setConfirmDeleteGoalId(g.id)}
                          aria-label={`Hapus target ${g.title}`}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40 transition"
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
                  <p className="text-[10px] text-slate-500 tabular-nums">
                    Target {formatRupiah(g.target_amount)} •{' '}
                    {prog.isReached ? (
                      <span className="font-bold text-emerald-700">Target Tercapai!</span>
                    ) : (
                      `Kurang ${formatRupiah(prog.remainingAmount)}`
                    )}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {wReqs.length > 0 && (
          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold text-slate-600">
                Status Pengajuan Penarikan ({wReqs.length})
              </p>
              {wReqs.length > 3 && (
                <button
                  type="button"
                  onClick={() => setShowAllWithdrawals((v) => !v)}
                  className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
                >
                  {showAllWithdrawals ? 'Tampilkan Ringkas' : `Lihat Semua (${wReqs.length})`}
                </button>
              )}
            </div>
            {(showAllWithdrawals ? wReqs : wReqs.slice(0, 3)).map((w) => (
              <div
                key={w.id}
                className="rounded-xl bg-slate-50 border border-slate-100 px-3.5 py-2.5 text-[11px] space-y-1 min-w-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="tabular-nums break-words">
                    <strong>{formatRupiah(w.requested_amount)}</strong> (Rencana{' '}
                    {formatDateId(w.planned_date)})
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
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
                {w.notes && (
                  <p className="text-[10px] text-slate-500 break-words">Keperluan: {w.notes}</p>
                )}
                {w.reviewer_notes && (
                  <p
                    className={`text-[10px] break-words ${
                      w.status === 'DITOLAK' ? 'text-rose-700 font-semibold' : 'text-slate-600'
                    }`}
                  >
                    Catatan Pengelola: {w.reviewer_notes}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Khusus Portal GTK: Opsi Potong Sukarela Honorarium -> Tabungan */}
      {scope === 'gtk' && (
        <div className="glass-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 border border-indigo-200/70 bg-indigo-50/30 min-w-0">
          <div className="space-y-0.5 min-w-0">
            <h4 className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
              <Wallet className="w-4 h-4 text-indigo-700 shrink-0" />
              <span>Tabungan Sukarela dari Honorarium Bulanan GTK</span>
            </h4>
            <p className="text-[11px] text-indigo-800/80 leading-relaxed">
              Sisihkan sebagian honorarium bulanan secara sukarela langsung ke rekening tabungan pribadi Anda
              {autoSaveEnabled && autoSaveAmount >= 1000
                ? ` (${formatRupiah(Math.round(autoSaveAmount))} / bulan)`
                : '.'}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-2 min-h-[40px] text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                disabled={authExpired || busy}
                checked={autoSaveEnabled}
                onChange={(e) => setAutoSaveEnabled(e.target.checked)}
                className="w-4 h-4 accent-indigo-600"
              />
              Aktifkan
            </label>
            <input
              type="number"
              aria-label="Nominal tabungan sukarela dari honorarium (Rp)"
              step={1000}
              min={autoSaveEnabled ? 1000 : 0}
              max={100000000}
              disabled={authExpired || busy || !autoSaveEnabled}
              value={autoSaveAmount}
              onChange={(e) => setAutoSaveAmount(Number(e.target.value) || 0)}
              placeholder="Kelipatan Rp 1.000"
              className="w-full sm:w-36 min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-sm sm:text-xs font-semibold tabular-nums disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
            />
            <button
              type="button"
              disabled={authExpired || busy}
              aria-busy={busy || undefined}
              onClick={() => void handleSaveAutoSave()}
              className="w-full sm:w-auto min-h-[42px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 disabled:opacity-50 transition"
            >
              {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Simpan</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
