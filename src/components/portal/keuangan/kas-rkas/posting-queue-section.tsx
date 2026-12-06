'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  CheckSquare,
  Inbox,
  Loader2,
  RefreshCw,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import {
  getFundingSourceLabel,
  type FinanceTerminology,
} from '@/lib/domain/finance-terminology';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { EmptyState, LoadingState } from '@/components/ui/state-views';
import { formatRupiah, type BudgetRow } from './types';

export interface PostingQueueItem {
  id: string;
  source_module: 'SPP_PAYMENT' | 'KOMITE_PAYMENT' | 'TABUNGAN_FEE' | 'HONORARIUM' | 'RAB_LPJ';
  source_ref_id: string;
  entry_date: string;
  entry_type: 'MASUK' | 'KELUAR';
  suggested_funding_source: string;
  suggested_category: string;
  budget_plan_id: string | null;
  description: string;
  amount: number;
  payment_channel: string;
  reference_no: string | null;
  status: 'PENDING' | 'POSTED' | 'REJECTED';
  rejection_reason?: string | null;
  can_action: boolean;
  budget?: { id: string; code: string; name: string } | null;
}

const SOURCE_LABELS: Record<PostingQueueItem['source_module'], string> = {
  SPP_PAYMENT: 'Pembayaran SPP',
  KOMITE_PAYMENT: 'Iuran Komite',
  TABUNGAN_FEE: 'Fee Tabungan',
  HONORARIUM: 'Honorarium GTK',
  RAB_LPJ: 'Realisasi LPJ RAB',
};

export function PostingQueueSection({
  budgets,
  terminology,
  onPostedSuccess,
  onToast,
  onSessionExpired,
}: {
  budgets: BudgetRow[];
  terminology: FinanceTerminology;
  onPostedSuccess: () => Promise<void>;
  onToast: (text: string, type?: 'ok' | 'err') => void;
  onSessionExpired?: () => void;
}) {
  const [statusFilter, setStatusFilter] = useState<'PENDING' | 'POSTED' | 'REJECTED' | 'ALL'>(
    'PENDING'
  );
  const [items, setItems] = useState<PostingQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [overrideBudgetId, setOverrideBudgetId] = useState('');
  const [posting, setPosting] = useState(false);

  const [rejectItem, setRejectItem] = useState<PostingQueueItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejecting, setRejecting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const rejectModalRef = useRef<HTMLDivElement>(null);

  const isRejectModalOpen = Boolean(rejectItem && rejectItem.can_action);
  useFocusTrap(rejectModalRef, isRejectModalOpen);

  const closeRejectModal = useCallback(
    (force = false) => {
      if (!force && rejecting) return;
      setRejectItem(null);
      setRejectReason('');
    },
    [rejecting]
  );

  useEffect(() => {
    if (!isRejectModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !rejecting) {
        closeRejectModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isRejectModalOpen, rejecting, closeRejectModal]);

  const loadQueue = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    try {
      const res = await fetch(`/api/keuangan/posting-queue?status=${statusFilter}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setItems(Array.isArray(data.items) ? data.items : []);
        setSelectedIds([]);
      } else {
        onToast(data.error || 'Gagal memuat antrean posting BKU.', 'err');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      onToast('Tidak dapat terhubung ke server untuk memuat antrean posting.', 'err');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [statusFilter, onSessionExpired, onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadQueue();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadQueue]);

  const actionablePending = useMemo(
    () => items.filter((it) => it.status === 'PENDING' && it.can_action),
    [items]
  );
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  function toggleSelectAll() {
    if (posting || rejecting) return;
    if (selectedIds.length === actionablePending.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(actionablePending.map((it) => it.id));
    }
  }

  function toggleOne(id: string) {
    if (posting || rejecting) return;
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handlePostToBku(idsToPost: string[]) {
    if (idsToPost.length === 0 || posting || rejecting) return;
    setPosting(true);
    try {
      const res = await fetch('/api/keuangan/posting-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'POST_TO_BKU',
          ids: idsToPost,
          override_budget_plan_id: overrideBudgetId || null,
        }),
      });
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(data.error || 'Gagal memposting antrean ke BKU.', 'err');
        return;
      }
      if (data.postedCount > 0) {
        onToast(
          `${data.postedCount} transaksi berhasil diverifikasi & diposting ke Buku Kas Umum.${
            data.skippedCount > 0 ? ` (${data.skippedCount} dilewati)` : ''
          }`
        );
      } else {
        onToast(
          data.skippedReasons?.[0] ||
            'Tidak ada transaksi yang dapat diposting (cek kunci tutup buku/izin).',
          'err'
        );
      }
      await loadQueue();
      await onPostedSuccess();
    } catch {
      onToast('Gagal terhubung ke server saat memposting antrean ke BKU.', 'err');
    } finally {
      setPosting(false);
    }
  }

  async function handleReject() {
    if (!rejectItem || !rejectItem.can_action || rejecting || posting || rejectReason.trim().length < 5)
      return;
    setRejecting(true);
    try {
      const res = await fetch('/api/keuangan/posting-queue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REJECT_QUEUE_ITEM',
          id: rejectItem.id,
          reason: rejectReason.trim(),
        }),
      });
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(data.error || 'Gagal menolak item antrean.', 'err');
        return;
      }
      onToast('Item antrean ditandai ditolak.');
      closeRejectModal(true);
      await loadQueue();
      await onPostedSuccess();
    } catch {
      onToast('Gagal terhubung ke server saat menolak item antrean.', 'err');
    } finally {
      setRejecting(false);
    }
  }

  return (
    <div className="space-y-4 min-w-0">
      <div className="glass-card rounded-2xl p-5 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Inbox className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Antrean Posting Semi-Otomatis ke BKU</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Transaksi dari SPP/Iuran Komite, Fee Penarikan Tabungan, Honorarium GTK, dan LPJ RAB
              masuk ke sini terlebih dahulu agar Bendahara dapat memverifikasi sebelum dicatat ke BKU.
            </p>
          </div>
          <div
            className="flex flex-wrap items-center gap-1.5"
            role="group"
            aria-label="Filter status antrean posting"
          >
            {(['PENDING', 'POSTED', 'REJECTED', 'ALL'] as const).map((st) => (
              <button
                key={st}
                type="button"
                aria-pressed={statusFilter === st}
                onClick={() => setStatusFilter(st)}
                className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-bold transition ${
                  statusFilter === st
                    ? 'bg-emerald-700 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {st === 'PENDING'
                  ? 'Menunggu Posting'
                  : st === 'POSTED'
                    ? 'Sudah Diposting'
                    : st === 'REJECTED'
                      ? 'Ditolak'
                      : 'Semua'}
              </button>
            ))}
            <button
              type="button"
              disabled={loading || posting || rejecting}
              onClick={() => void loadQueue()}
              aria-label="Muat ulang antrean posting"
              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Batch Action Bar */}
        {statusFilter === 'PENDING' && actionablePending.length > 0 && (
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <button
                type="button"
                disabled={posting || rejecting}
                onClick={toggleSelectAll}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-[11px] font-bold text-emerald-800 inline-flex items-center gap-1 transition disabled:opacity-50"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span className="tabular-nums">
                  {selectedIds.length === actionablePending.length
                    ? 'Batal Pilih Semua'
                    : `Pilih Semua (${actionablePending.length})`}
                </span>
              </button>
              <select
                aria-label={`Override pos ${terminology.planShort}`}
                disabled={posting || rejecting}
                value={overrideBudgetId}
                onChange={(e) => setOverrideBudgetId(e.target.value)}
                className="min-h-[36px] max-w-full rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-700"
              >
                <option value="">-- Ikuti Pos {terminology.planShort} Bawaan --</option>
                {budgets.map((b) => (
                  <option key={b.id} value={b.id}>
                    [{b.code}] {b.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={selectedIds.length === 0 || posting || rejecting}
              onClick={() => void handlePostToBku(selectedIds)}
              className="w-full sm:w-auto min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
            >
              {posting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span className="tabular-nums">
                Verifikasi &amp; Posting ({selectedIds.length}) ke BKU
              </span>
            </button>
          </div>
        )}

        {loading ? (
          <LoadingState title="Memuat antrean posting..." />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Inbox className="w-6 h-6" />}
            title="Antrean posting kosong"
            description="Tidak ada transaksi pada antrean posting untuk status ini."
          />
        ) : (
          <div className="overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[700px] text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  {statusFilter === 'PENDING' && <th className="py-2 pr-2 w-8"></th>}
                  <th className="py-2 pr-3">Tanggal &amp; Modul</th>
                  <th className="py-2 pr-3">Sumber Dana</th>
                  <th className="py-2 pr-3">Uraian &amp; Referensi</th>
                  <th className="py-2 pr-3 text-right">Nominal</th>
                  <th className="py-2 text-right">Status / Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((it) => (
                  <tr key={it.id} className="hover:bg-slate-50/70">
                    {statusFilter === 'PENDING' && (
                      <td className="py-2.5 pr-2">
                        {it.can_action && (
                          <input
                            type="checkbox"
                            disabled={posting || rejecting}
                            checked={selectedIdSet.has(it.id)}
                            onChange={() => toggleOne(it.id)}
                            aria-label={`Pilih antrean ${it.description}`}
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                          />
                        )}
                      </td>
                    )}
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <p className="font-semibold text-slate-800 tabular-nums">{it.entry_date}</p>
                      <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                        {SOURCE_LABELS[it.source_module]}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold">
                        {getFundingSourceLabel(it.suggested_funding_source, terminology)}
                      </span>
                      <p className="text-[10px] text-slate-500 mt-0.5">{it.payment_channel}</p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-slate-900 break-words">{it.description}</p>
                      <p className="text-[10px] text-slate-500">
                        {it.suggested_category}
                        {it.budget ? ` • [${it.budget.code}] ${it.budget.name}` : ''}
                        {it.reference_no ? ` • Ref: ${it.reference_no}` : ''}
                      </p>
                      {it.rejection_reason && (
                        <p className="text-[10px] text-rose-600 mt-0.5 break-words">
                          Alasan ditolak: {it.rejection_reason}
                        </p>
                      )}
                    </td>
                    <td
                      className={`py-2.5 pr-3 text-right font-extrabold whitespace-nowrap tabular-nums ${
                        it.entry_type === 'MASUK' ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {it.entry_type === 'MASUK' ? '+' : '-'} {formatRupiah(it.amount)}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {it.status === 'PENDING' ? (
                        it.can_action ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={posting || rejecting}
                              onClick={() => void handlePostToBku([it.id])}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 transition disabled:opacity-50"
                            >
                              Posting
                            </button>
                            <button
                              type="button"
                              disabled={posting || rejecting}
                              onClick={() => {
                                setRejectItem(it);
                                setRejectReason('');
                              }}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 text-[11px] font-semibold hover:bg-rose-50 transition disabled:opacity-50"
                            >
                              Tolak
                            </button>
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400">Read-Only</span>
                        )
                      ) : it.status === 'POSTED' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" /> Tercatat di BKU
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 text-[10px] font-bold">
                          <XCircle className="w-3 h-3" /> Ditolak
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {isRejectModalOpen && rejectItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reject-queue-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeRejectModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={rejectModalRef}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 p-5 border-b border-slate-100 shrink-0">
              <h4 id="reject-queue-modal-title" className="text-sm font-bold text-slate-900">
                Tolak Item Antrean Posting
              </h4>
              <button
                type="button"
                disabled={rejecting}
                onClick={() => closeRejectModal()}
                aria-label="Tutup modal tolak antrean"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <p className="text-xs text-slate-600 break-words">{rejectItem.description}</p>
              <div>
                <label
                  htmlFor="reject-queue-reason"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Alasan Penolakan (min. 5 karakter)
                </label>
                <textarea
                  id="reject-queue-reason"
                  rows={3}
                  disabled={rejecting}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Misalnya: sudah dicatat manual di BKU atau transaksi dibatalkan..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-600 disabled:bg-slate-100"
                />
                <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                  {rejectReason.trim().length}/5 karakter minimum
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 p-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={rejecting}
                onClick={() => closeRejectModal()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={rejecting || rejectReason.trim().length < 5}
                onClick={() => void handleReject()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
              >
                {rejecting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Konfirmasi Tolak
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
