'use client';

import { useCallback, useEffect, useState } from 'react';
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
}: {
  budgets: BudgetRow[];
  terminology: FinanceTerminology;
  onPostedSuccess: () => Promise<void>;
  onToast: (text: string, type?: 'ok' | 'err') => void;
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

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/keuangan/posting-queue?status=${statusFilter}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setItems(Array.isArray(data.items) ? data.items : []);
        setSelectedIds([]);
      }
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadQueue();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadQueue]);

  const actionablePending = items.filter((it) => it.status === 'PENDING' && it.can_action);

  function toggleSelectAll() {
    if (selectedIds.length === actionablePending.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(actionablePending.map((it) => it.id));
    }
  }

  function toggleOne(id: string) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handlePostToBku(idsToPost: string[]) {
    if (idsToPost.length === 0 || posting) return;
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
          data.skippedReasons?.[0] || 'Tidak ada transaksi yang dapat diposting (cek kunci tutup buku/izin).',
          'err'
        );
      }
      await loadQueue();
      await onPostedSuccess();
    } finally {
      setPosting(false);
    }
  }

  async function handleReject() {
    if (!rejectItem || rejecting || rejectReason.trim().length < 5) return;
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
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(data.error || 'Gagal menolak item antrean.', 'err');
        return;
      }
      onToast('Item antrean ditandai ditolak.');
      setRejectItem(null);
      setRejectReason('');
      await loadQueue();
      await onPostedSuccess();
    } finally {
      setRejecting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Inbox className="w-4 h-4 text-emerald-700" />
              Antrean Posting Semi-Otomatis ke BKU
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Transaksi dari SPP/Iuran Komite, Fee Penarikan Tabungan, Honorarium GTK, dan LPJ RAB
              masuk ke sini terlebih dahulu agar Bendahara dapat memverifikasi sebelum dicatat ke BKU.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['PENDING', 'POSTED', 'REJECTED', 'ALL'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition ${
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
              onClick={() => void loadQueue()}
              className="p-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Batch Action Bar */}
        {statusFilter === 'PENDING' && actionablePending.length > 0 && (
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={toggleSelectAll}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-[11px] font-bold text-emerald-800 inline-flex items-center gap-1"
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {selectedIds.length === actionablePending.length
                  ? 'Batal Pilih Semua'
                  : `Pilih Semua (${actionablePending.length})`}
              </button>
              <select
                value={overrideBudgetId}
                onChange={(e) => setOverrideBudgetId(e.target.value)}
                className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-700"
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
              disabled={selectedIds.length === 0 || posting}
              onClick={() => void handlePostToBku(selectedIds)}
              className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {posting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Verifikasi &amp; Posting ({selectedIds.length}) ke BKU
            </button>
          </div>
        )}

        <div className="overflow-x-auto">
          {loading ? (
            <p className="text-xs text-slate-500 py-8 text-center">Memuat antrean posting...</p>
          ) : items.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              Tidak ada transaksi pada antrean posting untuk status ini.
            </p>
          ) : (
            <table className="w-full text-xs">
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
                            checked={selectedIds.includes(it.id)}
                            onChange={() => toggleOne(it.id)}
                          />
                        )}
                      </td>
                    )}
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <p className="font-semibold text-slate-800">{it.entry_date}</p>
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
                      <p className="font-semibold text-slate-900">{it.description}</p>
                      <p className="text-[10px] text-slate-500">
                        {it.suggested_category}
                        {it.budget ? ` • [${it.budget.code}] ${it.budget.name}` : ''}
                        {it.reference_no ? ` • Ref: ${it.reference_no}` : ''}
                      </p>
                      {it.rejection_reason && (
                        <p className="text-[10px] text-rose-600 mt-0.5">
                          Alasan ditolak: {it.rejection_reason}
                        </p>
                      )}
                    </td>
                    <td
                      className={`py-2.5 pr-3 text-right font-extrabold whitespace-nowrap ${
                        it.entry_type === 'MASUK' ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {it.entry_type === 'MASUK' ? '+' : '-'} {formatRupiah(it.amount)}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                      {it.status === 'PENDING' ? (
                        it.can_action ? (
                          <>
                            <button
                              type="button"
                              disabled={posting}
                              onClick={() => void handlePostToBku([it.id])}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700"
                            >
                              Posting
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setRejectItem(it);
                                setRejectReason('');
                              }}
                              className="px-2 py-1 rounded-lg border border-rose-200 text-rose-700 text-[11px] font-semibold hover:bg-rose-50"
                            >
                              Tolak
                            </button>
                          </>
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
          )}
        </div>
      </div>

      {rejectItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">Tolak Item Antrean Posting</h4>
              <button type="button" onClick={() => setRejectItem(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <p className="text-xs text-slate-600">{rejectItem.description}</p>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Alasan Penolakan (min. 5 karakter)
              </label>
              <textarea
                rows={3}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Misalnya: sudah dicatat manual di BKU atau transaksi dibatalkan..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectItem(null)}
                className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={rejecting || rejectReason.trim().length < 5}
                onClick={() => void handleReject()}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50"
              >
                Konfirmasi Tolak
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
