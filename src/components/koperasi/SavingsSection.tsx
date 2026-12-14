'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowDownCircle,
  ArrowUpCircle,
  Calculator,
  History,
  Info,
  Link2,
  Loader2,
  PiggyBank,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { calculateWithdrawalFee, type SavingsFeeTier } from '@/lib/domain/tabungan-fee';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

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
  return `Rp ${Number(Number.isFinite(n) ? n : 0).toLocaleString('id-ID')}`;
}

function formatDateTimeSafe(raw: string): string {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDateSafe(raw: string): string {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function SavingsSection({
  isAdminMode,
  onToast,
}: {
  isAdminMode: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feeTiers, setFeeTiers] = useState<SavingsFeeTier[]>([]);

  // Member state
  const [summary, setSummary] = useState({
    pokok: 0,
    wajib: 0,
    sukarela: 0,
    total: 0,
    isLinkedToDb1: false,
  });
  const [history, setHistory] = useState<SavingsLedgerRow[]>([]);
  const [histFilter, setHistFilter] = useState('ALL');
  const [aboutModal, setAboutModal] = useState(false);
  const [simAmount, setSimAmount] = useState(100000);

  // Admin state
  const [totals, setTotals] = useState({ pokok: 0, wajib: 0, sukarela: 0, total: 0 });
  const [members, setMembers] = useState<MemberSavingsRow[]>([]);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [modalMode, setModalMode] = useState<'setor' | 'tarik' | 'riwayat' | null>(null);
  const [targetMember, setTargetMember] = useState<MemberSavingsRow | null>(null);
  const [savingsType, setSavingsType] = useState<'Pokok' | 'Wajib' | 'Sukarela'>('Sukarela');
  const [amount, setAmount] = useState(50000);
  const [notes, setNotes] = useState('');
  const [memberHistory, setMemberHistory] = useState<SavingsLedgerRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [reconcilingId, setReconcilingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const aboutModalRef = useRef<HTMLDivElement | null>(null);
  const adminModalRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const historyAbortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const historySeqRef = useRef(0);
  const busyRef = useRef(false);

  const adminModalOpen = Boolean(modalMode && targetMember);
  useFocusTrap(aboutModalRef, aboutModal);
  useFocusTrap(adminModalRef, adminModalOpen);

  const closeAdminModal = useCallback((force = false) => {
    if (!force && busyRef.current) return;
    historyAbortRef.current?.abort();
    setModalMode(null);
    setTargetMember(null);
    setMemberHistory([]);
    setSavingsType('Sukarela');
    setAmount(50000);
    setNotes('');
  }, []);

  // Body scroll lock & Escape untuk kedua modal
  const anyModalOpen = aboutModal || adminModalOpen;
  useEffect(() => {
    if (!anyModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (busyRef.current) return;
      e.preventDefault();
      if (aboutModal) setAboutModal(false);
      else if (adminModalOpen) closeAdminModal();
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [anyModalOpen, aboutModal, adminModalOpen, closeAdminModal]);

  const handleAuthExpired = useCallback(
    (status: number): boolean => {
      if (status === 401) {
        setAboutModal(false);
        closeAdminModal(true);
        onToast('Sesi Koperasi Anda telah berakhir. Silakan masuk kembali.', 'error');
        router.replace('/koperasi/login?expired=1');
        return true;
      }
      return false;
    },
    [closeAdminModal, onToast, router]
  );

  const fetchSavings = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++loadSeqRef.current;

    try {
      const url = isAdminMode ? '/api/koperasi/savings?scope=all' : '/api/koperasi/savings';
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (reqId !== loadSeqRef.current) return;
      if (handleAuthExpired(res.status)) return;

      const d = await parseJsonSafe<{
        feeTiers?: SavingsFeeTier[];
        totals?: { pokok: number; wajib: number; sukarela: number; total: number };
        members?: MemberSavingsRow[];
        summary?: { pokok: number; wajib: number; sukarela: number; total: number; isLinkedToDb1: boolean };
        history?: SavingsLedgerRow[];
        error?: string;
      }>(res);
      if (reqId !== loadSeqRef.current) return;

      if (!res.ok || !d) {
        setLoadError(d?.error || 'Gagal memuat data simpanan Koperasi.');
        return;
      }

      setFeeTiers(Array.isArray(d.feeTiers) ? d.feeTiers : []);
      if (isAdminMode) {
        setTotals(d.totals || { pokok: 0, wajib: 0, sukarela: 0, total: 0 });
        setMembers(Array.isArray(d.members) ? d.members : []);
      } else {
        setSummary(
          d.summary || { pokok: 0, wajib: 0, sukarela: 0, total: 0, isLinkedToDb1: false }
        );
        setHistory(Array.isArray(d.history) ? d.history : []);
      }
      setLoadError(null);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (reqId !== loadSeqRef.current) return;
      setLoadError('Gagal terhubung ke server saat memuat data simpanan.');
    } finally {
      if (reqId === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isAdminMode, handleAuthExpired]);

  const handleRefresh = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    void fetchSavings();
  }, [fetchSavings]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchSavings();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
      historyAbortRef.current?.abort();
    };
  }, [fetchSavings]);

  const safeSimAmount = Number.isFinite(simAmount) && simAmount > 0 ? simAmount : 0;
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 0;
  const simCalc = useMemo(
    () => calculateWithdrawalFee(safeSimAmount, feeTiers),
    [safeSimAmount, feeTiers]
  );
  const tarikCalc = useMemo(
    () => calculateWithdrawalFee(safeAmount, feeTiers),
    [safeAmount, feeTiers]
  );

  const openAdminAction = async (mode: 'setor' | 'tarik' | 'riwayat', m: MemberSavingsRow) => {
    if (!isAdminMode) return;
    historyAbortRef.current?.abort();
    setTargetMember(m);
    setModalMode(mode);
    setSavingsType('Sukarela');
    const maxWithdrawable = Math.floor(Math.max(0, Number(m.simpanan_sukarela || 0)) / 1000) * 1000;
    setAmount(mode === 'tarik' ? Math.min(50000, maxWithdrawable) : 50000);
    setNotes('');
    setMemberHistory([]);

    if (mode === 'riwayat') {
      const controller = new AbortController();
      historyAbortRef.current = controller;
      const reqId = ++historySeqRef.current;
      setHistoryLoading(true);
      try {
        const res = await fetch(`/api/koperasi/savings?memberId=${encodeURIComponent(m.id)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (reqId !== historySeqRef.current) return;
        if (handleAuthExpired(res.status)) return;
        const d = await parseJsonSafe<{ history?: SavingsLedgerRow[]; error?: string }>(res);
        if (reqId !== historySeqRef.current) return;
        if (!res.ok || !d) {
          onToast(d?.error || 'Gagal memuat riwayat simpanan anggota.', 'error');
          return;
        }
        setMemberHistory(Array.isArray(d.history) ? d.history : []);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqId === historySeqRef.current) {
          onToast('Gagal terhubung ke server saat memuat riwayat.', 'error');
        }
      } finally {
        if (reqId === historySeqRef.current) {
          setHistoryLoading(false);
        }
      }
    }
  };

  const submitAdminAction = async () => {
    if (!isAdminMode || !targetMember || !modalMode || modalMode === 'riwayat' || busyRef.current) {
      return;
    }
    if (safeAmount < 1000 || safeAmount % 1000 !== 0) {
      onToast('Nominal wajib minimal Rp 1.000 dan kelipatan Rp 1.000.', 'error');
      return;
    }
    if (modalMode === 'tarik' && safeAmount > targetMember.simpanan_sukarela) {
      onToast('Nominal penarikan melebihi saldo simpanan sukarela anggota.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/savings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          modalMode === 'setor'
            ? {
                action: 'SETOR',
                memberId: targetMember.id,
                savingsType,
                amount: safeAmount,
                notes: notes.trim(),
              }
            : {
                action: 'TARIK',
                memberId: targetMember.id,
                amount: safeAmount,
                notes: notes.trim(),
              }
        ),
      });
      if (handleAuthExpired(res.status)) return;

      const d = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !d) {
        onToast(d?.error || 'Gagal memproses simpanan.', 'error');
        return;
      }
      onToast(d.message || 'Transaksi simpanan berhasil disimpan.', 'success');
      closeAdminModal(true);
      handleRefresh();
    } catch {
      onToast('Gagal terhubung ke server saat memproses simpanan.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const reconcileMember = async (m: MemberSavingsRow) => {
    if (!isAdminMode || reconcilingId) return;
    setReconcilingId(m.id);
    try {
      const res = await fetch('/api/koperasi/savings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RECONCILE', memberId: m.id }),
      });
      if (handleAuthExpired(res.status)) return;

      const d = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !d) {
        onToast(d?.error || 'Rekonsiliasi gagal.', 'error');
        return;
      }
      onToast(d.message || 'Saldo berhasil diselaraskan.', 'success');
      handleRefresh();
    } catch {
      onToast('Gagal terhubung ke server saat rekonsiliasi.', 'error');
    } finally {
      setReconcilingId(null);
    }
  };

  // ==================== VIEW ANGGOTA ====================
  if (!isAdminMode) {
    const filteredHist = history.filter(
      (h) => histFilter === 'ALL' || h.savings_type === histFilter
    );

    return (
      <div className="min-w-0 space-y-5">
        {loadError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2 min-w-0">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
              <span className="break-words">{loadError}</span>
            </span>
            <button
              type="button"
              disabled={loading}
              onClick={handleRefresh}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 shrink-0"
            >
              Coba Lagi
            </button>
          </div>
        )}

        <div className="rounded-2xl bg-gradient-to-r from-emerald-700 to-teal-800 p-5 sm:p-6 text-white flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between shadow-sm">
          <div className="min-w-0">
            <p className="text-xs text-emerald-200 font-semibold">Total Simpanan Saya</p>
            <p className="text-2xl sm:text-3xl font-extrabold mt-1 break-words">
              {loading && summary.total === 0 ? '...' : fmtRp(summary.total)}
            </p>
            {summary.isLinkedToDb1 && (
              <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px]">
                <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Simpanan Sukarela tersinkron otomatis dengan Tabungan SIMMS</span>
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAboutModal(true)}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-white px-4 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50 transition"
            >
              <Calculator className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Tentang &amp; Kalkulator Tarik</span>
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handleRefresh}
              aria-label="Muat ulang simpanan saya"
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-60 transition"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { label: 'Simpanan Pokok', val: summary.pokok, note: '1× seumur hidup (tidak ditarik)' },
            { label: 'Simpanan Wajib', val: summary.wajib, note: 'Rutin bulanan (tidak ditarik)' },
            {
              label: 'Simpanan Sukarela',
              val: summary.sukarela,
              note: 'Dapat ditarik / bayar belanja',
            },
          ].map((c) => (
            <div
              key={c.label}
              className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs"
            >
              <p className="text-xs text-slate-500">{c.label}</p>
              <p className="text-xl font-extrabold text-slate-900 mt-1">{fmtRp(c.val)}</p>
              <p className="text-[11px] text-slate-500 mt-0.5">{c.note}</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3 text-slate-900 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-slate-900">Riwayat Simpanan (20 Terakhir)</h3>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter jenis simpanan">
              {['ALL', 'Pokok', 'Wajib', 'Sukarela', 'Tarik_Sukarela'].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setHistFilter(f)}
                  className={`min-h-[34px] rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                    histFilter === f
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {f === 'ALL' ? 'Semua' : f.replace(/_/g, ' ')}
                </button>
              ))}
            </div>
          </div>

          {loading && history.length === 0 ? (
            <div className="space-y-2.5" aria-busy="true">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : filteredHist.length === 0 ? (
            <div className="py-8 text-center">
              <PiggyBank className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
              <p className="mt-2 text-xs text-slate-500">Belum ada transaksi simpanan.</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {filteredHist.map((h) => (
                <div
                  key={h.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900">
                      {h.savings_type.replace(/_/g, ' ')} • {h.source}
                    </p>
                    {h.notes && <p className="text-slate-600 break-words">{h.notes}</p>}
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      {formatDateTimeSafe(h.created_at)}
                    </p>
                  </div>
                  <div className="sm:text-right shrink-0">
                    <p
                      className={`font-extrabold ${
                        h.direction === 'IN' ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {h.direction === 'IN' ? '+' : '-'}
                      {fmtRp(h.amount)}
                    </p>
                    {h.fee_amount > 0 && (
                      <p className="text-[11px] text-amber-700">
                        Biaya tarik: {fmtRp(h.fee_amount)}
                      </p>
                    )}
                    <p className="text-[11px] text-slate-500">Saldo: {fmtRp(h.balance_after)}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Modal Tentang & Kalkulator Simulasi Tarik */}
        {aboutModal && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-savings-calc-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) setAboutModal(false);
            }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-3 sm:p-4"
          >
            <div
              ref={aboutModalRef}
              className="flex flex-col w-full max-w-lg max-h-[90dvh] overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 text-sm"
            >
              <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-100 shrink-0">
                <h3
                  id="koperasi-savings-calc-title"
                  className="font-bold text-slate-900 flex items-center gap-2"
                >
                  <Info className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                  <span>Panduan &amp; Kalkulator Biaya Tarik</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setAboutModal(false)}
                  aria-label="Tutup kalkulator biaya tarik"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 transition"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  Simpanan Sukarela dapat ditarik kelipatan Rp 1.000 dengan mengikuti tier biaya tarik Tabungan SIMMS:
                </p>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-xs">
                  <label
                    htmlFor="koperasi-sim-amount"
                    className="block font-semibold text-slate-700"
                  >
                    Simulasi Nominal Tarik (Rp)
                  </label>
                  <input
                    id="koperasi-sim-amount"
                    data-autofocus="true"
                    type="number"
                    step={1000}
                    min={1000}
                    value={simAmount}
                    onChange={(e) => setSimAmount(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <div className="flex justify-between pt-1">
                    <span>Tarif Tier ({simCalc.feePercentage}%)</span>
                    <b className="text-amber-700">{fmtRp(simCalc.feeAmount)}</b>
                  </div>
                  <div className="flex justify-between font-bold text-emerald-700 text-sm pt-1 border-t border-slate-200">
                    <span>Uang Bersih Diterima</span>
                    <span>{fmtRp(simCalc.netAmount)}</span>
                  </div>
                </div>
              </div>
              <div className="flex justify-end px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  onClick={() => setAboutModal(false)}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== VIEW ADMIN ====================
  const filteredMembers = members.filter((m) => {
    if (categoryFilter !== 'ALL' && m.member_category !== categoryFilter) return false;
    if (search.trim()) {
      const hay = `${m.full_name} ${m.member_code} ${m.member_category}`.toLowerCase();
      if (!hay.includes(search.trim().toLowerCase())) return false;
    }
    return true;
  });

  return (
    <div className="min-w-0 space-y-5">
      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
            <span className="break-words">{loadError}</span>
          </span>
          <button
            type="button"
            disabled={loading}
            onClick={handleRefresh}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Simpanan Pokok', val: totals.pokok },
          { label: 'Simpanan Wajib', val: totals.wajib },
          { label: 'Simpanan Sukarela', val: totals.sukarela },
          { label: 'Total Simpanan', val: totals.total },
        ].map((k) => (
          <div
            key={k.label}
            className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs"
          >
            <p className="text-xs text-slate-500">{k.label}</p>
            <p className="text-lg font-extrabold text-slate-900 mt-0.5 truncate">{fmtRp(k.val)}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
        <div className="flex flex-1 flex-col sm:flex-row gap-2">
          <div className="relative flex-1 sm:max-w-md">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari nama atau kode anggota..."
              aria-label="Cari anggota simpanan"
              className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Bersihkan pencarian anggota"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter kategori anggota simpanan"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 sm:text-sm"
          >
            <option value="ALL">Semua Kategori</option>
            <option value="Siswa">Siswa</option>
            <option value="Guru">Guru / GTK</option>
            <option value="Ortu_Wali">Ortu / Wali</option>
            <option value="Masyarakat">Masyarakat</option>
          </select>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={handleRefresh}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {loading && members.length === 0 ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-slate-200/80" />
          ))}
        </div>
      ) : filteredMembers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <PiggyBank className="mx-auto h-9 w-9 text-slate-300" aria-hidden="true" />
          <p className="mt-2 text-sm font-bold text-slate-800">Tidak ada data anggota ditemukan</p>
          <p className="text-xs text-slate-500 mt-1">
            {search.trim() ? 'Coba kata kunci pencarian lain.' : 'Belum ada anggota Koperasi aktif.'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Card List (< md) */}
          <div className="space-y-3 md:hidden">
            {filteredMembers.map((m) => (
              <div
                key={m.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-bold text-sm text-slate-900 truncate">{m.full_name}</p>
                    <p className="text-xs text-slate-500">
                      {m.member_code} • {m.member_category}
                    </p>
                  </div>
                  {m.linked_savings_account_id && (
                    <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 shrink-0">
                      DB-1 Sync
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-[11px]">
                  <div>
                    <span className="block text-slate-400">Pokok</span>
                    <b className="text-slate-800">{fmtRp(m.simpanan_pokok)}</b>
                  </div>
                  <div>
                    <span className="block text-slate-400">Wajib</span>
                    <b className="text-slate-800">{fmtRp(m.simpanan_wajib)}</b>
                  </div>
                  <div>
                    <span className="block text-slate-400">Sukarela</span>
                    <b className="text-emerald-700">{fmtRp(m.simpanan_sukarela)}</b>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void openAdminAction('setor', m)}
                    className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    <ArrowDownCircle className="h-3.5 w-3.5" aria-hidden="true" /> Setor
                  </button>
                  <button
                    type="button"
                    onClick={() => void openAdminAction('tarik', m)}
                    className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800"
                  >
                    <ArrowUpCircle className="h-3.5 w-3.5" aria-hidden="true" /> Tarik
                  </button>
                  <button
                    type="button"
                    aria-label={`Riwayat simpanan ${m.full_name}`}
                    onClick={() => void openAdminAction('riwayat', m)}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700"
                  >
                    <History className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={reconcilingId === m.id}
                    aria-label={`Rekonsiliasi DB-1 ${m.full_name}`}
                    onClick={() => void reconcileMember(m)}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-700 disabled:opacity-50"
                  >
                    {reconcilingId === m.id ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Link2 className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop & Tablet Table (md+) */}
          <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
            <table className="min-w-full divide-y divide-slate-200 text-xs text-slate-900">
              <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3.5">Anggota</th>
                  <th className="px-4 py-3.5">Pokok</th>
                  <th className="px-4 py-3.5">Wajib</th>
                  <th className="px-4 py-3.5">Sukarela (DB-1 Sync)</th>
                  <th className="px-4 py-3.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredMembers.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50/80 transition-colors">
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
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void openAdminAction('setor', m)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 font-bold text-white hover:bg-emerald-700 transition"
                        >
                          <ArrowDownCircle className="h-3.5 w-3.5" aria-hidden="true" /> Setor
                        </button>
                        <button
                          type="button"
                          onClick={() => void openAdminAction('tarik', m)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 font-bold text-amber-800 hover:bg-amber-100 transition"
                        >
                          <ArrowUpCircle className="h-3.5 w-3.5" aria-hidden="true" /> Tarik
                        </button>
                        <button
                          type="button"
                          aria-label={`Riwayat simpanan ${m.full_name}`}
                          title="Riwayat simpanan"
                          onClick={() => void openAdminAction('riwayat', m)}
                          className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition"
                        >
                          <History className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={reconcilingId === m.id}
                          aria-label={`Rekonsiliasi saldo ${m.full_name}`}
                          title="Rekonsiliasi saldo Sukarela dengan Tabungan DB-1"
                          onClick={() => void reconcileMember(m)}
                          className="inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 transition"
                        >
                          {reconcilingId === m.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Modal Setor / Tarik / Riwayat */}
      {adminModalOpen && targetMember && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-savings-admin-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAdminModal();
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-3 sm:p-4"
        >
          <div
            ref={adminModalRef}
            className="flex flex-col w-full max-w-md max-h-[90dvh] overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 text-sm"
          >
            <div className="flex items-start justify-between gap-2 px-5 py-4 border-b border-slate-100 shrink-0">
              <h3
                id="koperasi-savings-admin-modal-title"
                className="font-bold text-slate-900 break-words"
              >
                {modalMode === 'setor' && `Setor Simpanan — ${targetMember.full_name}`}
                {modalMode === 'tarik' && `Tarik Sukarela — ${targetMember.full_name}`}
                {modalMode === 'riwayat' && `Riwayat Simpanan — ${targetMember.full_name}`}
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={() => closeAdminModal()}
                aria-label="Tutup modal simpanan"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40 shrink-0 transition"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              {modalMode === 'riwayat' ? (
                historyLoading ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-600" aria-hidden="true" />
                    <span>Memuat riwayat...</span>
                  </div>
                ) : memberHistory.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-500">Belum ada riwayat.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {memberHistory.map((h) => (
                      <div key={h.id} className="py-2.5 flex justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold">{h.savings_type.replace(/_/g, ' ')}</p>
                          <p className="text-slate-500 break-words">{h.notes}</p>
                        </div>
                        <div className="text-right shrink-0">
                          <p
                            className={
                              h.direction === 'IN'
                                ? 'text-emerald-700 font-bold'
                                : 'text-rose-600 font-bold'
                            }
                          >
                            {h.direction === 'IN' ? '+' : '-'}
                            {fmtRp(h.amount)}
                          </p>
                          <p className="text-slate-400">{formatDateSafe(h.created_at)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <div className="space-y-3.5 text-xs">
                  {modalMode === 'setor' && (
                    <div>
                      <label
                        htmlFor="koperasi-savings-type"
                        className="block font-semibold text-slate-600 mb-1.5"
                      >
                        Jenis Simpanan
                      </label>
                      <select
                        id="koperasi-savings-type"
                        disabled={busy}
                        value={savingsType}
                        onChange={(e) =>
                          setSavingsType(e.target.value as 'Pokok' | 'Wajib' | 'Sukarela')
                        }
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2"
                      >
                        <option value="Pokok" disabled={targetMember.simpanan_pokok > 0}>
                          Pokok{' '}
                          {targetMember.simpanan_pokok > 0
                            ? '(Sudah Pernah Setor)'
                            : '(1× seumur hidup)'}
                        </option>
                        <option value="Wajib">Wajib</option>
                        <option value="Sukarela">Sukarela (Sinkron DB-1)</option>
                      </select>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="koperasi-savings-amount"
                      className="block font-semibold text-slate-600 mb-1.5"
                    >
                      Nominal (Kelipatan Rp 1.000)
                    </label>
                    <input
                      id="koperasi-savings-amount"
                      data-autofocus="true"
                      type="number"
                      step={1000}
                      min={1000}
                      disabled={busy}
                      value={amount}
                      onChange={(e) => setAmount(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2 text-sm"
                    />
                    {modalMode === 'tarik' && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        Saldo sukarela tersedia: <b>{fmtRp(targetMember.simpanan_sukarela)}</b>
                      </p>
                    )}
                    {safeAmount > 0 && safeAmount % 1000 !== 0 && (
                      <p className="mt-1 text-[11px] font-semibold text-rose-600">
                        Nominal harus berupa kelipatan Rp 1.000.
                      </p>
                    )}
                    {modalMode === 'tarik' && safeAmount > targetMember.simpanan_sukarela && (
                      <p className="mt-1 text-[11px] font-semibold text-rose-600">
                        Nominal penarikan melebihi saldo sukarela tersedia.
                      </p>
                    )}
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
                    <label
                      htmlFor="koperasi-savings-notes"
                      className="block font-semibold text-slate-600 mb-1.5"
                    >
                      Keterangan
                    </label>
                    <input
                      id="koperasi-savings-notes"
                      maxLength={300}
                      disabled={busy}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Keterangan opsional"
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => closeAdminModal()}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                {modalMode === 'riwayat' ? 'Tutup' : 'Batal'}
              </button>
              {modalMode !== 'riwayat' && (
                <button
                  type="button"
                  disabled={
                    busy ||
                    safeAmount < 1000 ||
                    safeAmount % 1000 !== 0 ||
                    (modalMode === 'tarik' && safeAmount > targetMember.simpanan_sukarela)
                  }
                  onClick={() => void submitAdminAction()}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  <span>{busy ? 'Memproses...' : 'Simpan'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
