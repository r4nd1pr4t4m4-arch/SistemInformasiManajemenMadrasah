'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { KoperasiPaymentProofLink } from '@/components/koperasi/KoperasiLightboxImage';

interface TrxRow {
  id: string;
  trx_code: string;
  member_name: string;
  member_code: string;
  subtotal: number;
  discount_amount: number;
  net_bill_amount: number;
  payment_method: string;
  service_fee: number;
  grand_total: number;
  status: string;
  payment_proof_url: string | null;
  cashier_notes: string;
  reject_reason: string | null;
  created_at: string;
}

interface TrxItem {
  id: string;
  product_name_snapshot: string;
  unit_price: number;
  qty: number;
  line_total: number;
}

const STATUS_OPTIONS = ['ALL', 'Menunggu Konfirmasi', 'Selesai', 'Dibatalkan'] as const;
const ITEMS_PER_PAGE = 20;

function fmtRp(n: number): string {
  return `Rp ${Number(Number.isFinite(n) ? n : 0).toLocaleString('id-ID')}`;
}

function formatDateTimeSafe(raw: string): string {
  if (!raw) return '-';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getStatusBadgeClass(status: string): string {
  if (status === 'Selesai') return 'bg-emerald-100 text-emerald-800';
  if (status === 'Dibatalkan') return 'bg-rose-100 text-rose-700';
  return 'bg-amber-100 text-amber-800';
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function TransactionsSection({
  isStaff,
  canVerify,
  onToast,
}: {
  isStaff: boolean;
  canVerify: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<TrxRow[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);

  // Modal Detail + Form Pembatalan Inline (pengganti window.prompt)
  const [detail, setDetail] = useState<{ transaction: TrxRow; items: TrxItem[] } | null>(null);
  const [cancelFormOpen, setCancelFormOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const detailInFlightRef = useRef(false);
  const cancellingRef = useRef(false);

  useFocusTrap(modalRef, Boolean(detail));

  const closeDetailModal = useCallback((force = false) => {
    if (!force && cancellingRef.current) return;
    setDetail(null);
    setCancelFormOpen(false);
    setCancelReason('');
    setCancelError(null);
  }, []);

  // Body scroll lock & dukungan tombol Escape untuk Modal Detail Transaksi
  useEffect(() => {
    if (!detail) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (cancellingRef.current) return;
      e.preventDefault();
      if (cancelFormOpen) {
        setCancelFormOpen(false);
        setCancelReason('');
        setCancelError(null);
      } else {
        closeDetailModal();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [detail, cancelFormOpen, closeDetailModal]);

  const handleAuthExpired = useCallback(
    (status: number): boolean => {
      if (status === 401) {
        closeDetailModal(true);
        onToast('Sesi Koperasi Anda telah berakhir. Silakan masuk kembali.', 'error');
        router.replace('/koperasi/login?expired=1');
        return true;
      }
      return false;
    },
    [closeDetailModal, onToast, router]
  );

  const fetchTransactions = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++loadSeqRef.current;

    try {
      const qs = new URLSearchParams();
      if (isStaff) qs.set('scope', 'all');
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);

      const res = await fetch(`/api/koperasi/transactions?${qs.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (reqId !== loadSeqRef.current) return;
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ transactions?: TrxRow[]; error?: string }>(res);
      if (reqId !== loadSeqRef.current) return;

      if (!res.ok || !data) {
        setLoadError(data?.error || 'Gagal memuat riwayat transaksi.');
        return;
      }

      setRows(Array.isArray(data.transactions) ? data.transactions : []);
      setLoadError(null);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (reqId !== loadSeqRef.current) return;
      setLoadError('Gagal terhubung ke server saat memuat riwayat transaksi.');
    } finally {
      if (reqId === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isStaff, statusFilter, handleAuthExpired]);

  const handleRefresh = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    void fetchTransactions();
  }, [fetchTransactions]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setLoading(true);
      void fetchTransactions();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [fetchTransactions]);

  const openDetail = async (id: string) => {
    if (detailInFlightRef.current) return;
    detailInFlightRef.current = true;
    setDetailLoadingId(id);

    try {
      const res = await fetch(`/api/koperasi/transactions?id=${encodeURIComponent(id)}`, {
        cache: 'no-store',
      });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{
        transaction?: TrxRow;
        items?: TrxItem[];
        error?: string;
      }>(res);
      if (!res.ok || !data?.transaction) {
        onToast(data?.error || 'Gagal memuat detail transaksi.', 'error');
        return;
      }

      setCancelFormOpen(false);
      setCancelReason('');
      setCancelError(null);
      setDetail({
        transaction: data.transaction,
        items: Array.isArray(data.items) ? data.items : [],
      });
    } catch {
      onToast('Gagal terhubung ke server saat memuat detail transaksi.', 'error');
    } finally {
      detailInFlightRef.current = false;
      setDetailLoadingId(null);
    }
  };

  const submitCancelTrx = async () => {
    if (!canVerify || !detail || cancellingRef.current) return;
    const trimmedReason = cancelReason.trim();
    if (trimmedReason.length < 5) {
      setCancelError('Alasan pembatalan minimal 5 karakter.');
      return;
    }

    cancellingRef.current = true;
    setCancelling(true);
    setCancelError(null);

    try {
      const res = await fetch('/api/koperasi/transactions', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: detail.transaction.id,
          action: 'CANCEL',
          reason: trimmedReason,
        }),
      });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !data) {
        setCancelError(data?.error || 'Gagal membatalkan transaksi.');
        return;
      }

      onToast(data.message || 'Transaksi berhasil dibatalkan.', 'success');
      closeDetailModal(true);
      handleRefresh();
    } catch {
      setCancelError('Gagal terhubung ke server saat membatalkan transaksi.');
    } finally {
      cancellingRef.current = false;
      setCancelling(false);
    }
  };

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const hay = `${r.trx_code} ${r.member_name} ${r.member_code} ${r.payment_method}`.toLowerCase();
      return hay.includes(q);
    });
  }, [rows, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * ITEMS_PER_PAGE;
    return filteredRows.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredRows, safePage]);

  const hasFilter = statusFilter !== 'ALL' || Boolean(searchQuery.trim());

  return (
    <div className="min-w-0 space-y-4">
      {/* Toolbar Filter, Pencarian & Refresh */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter status transaksi">
          {STATUS_OPTIONS.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`min-h-[38px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                statusFilter === st
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {st === 'ALL' ? 'Semua' : st}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative flex-1 sm:w-64">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder={isStaff ? 'Cari kode TRX / anggota...' : 'Cari kode TRX / metode...'}
              aria-label="Cari transaksi"
              className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setPage(1);
                }}
                aria-label="Bersihkan pencarian transaksi"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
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
      </div>

      {/* Error State */}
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

      {/* Loading Skeleton / Empty / Data */}
      {loading && rows.length === 0 ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-slate-200/80" />
          ))}
        </div>
      ) : filteredRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Receipt className="mx-auto h-9 w-9 text-slate-300" aria-hidden="true" />
          <p className="mt-2.5 text-sm font-bold text-slate-800">Belum ada transaksi ditemukan</p>
          <p className="mt-1 text-xs text-slate-500">
            {hasFilter
              ? 'Coba ubah filter status atau kata kunci pencarian Anda.'
              : 'Riwayat transaksi belanja Koperasi akan muncul di sini.'}
          </p>
          {hasFilter && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter('ALL');
                setSearchQuery('');
                setPage(1);
              }}
              className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Filter
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile Card List (< md) — nol horizontal overflow */}
          <div className="space-y-3 md:hidden">
            {paginatedRows.map((r) => (
              <div
                key={r.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-xs font-bold text-slate-900 break-all">
                      {r.trx_code}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {formatDateTimeSafe(r.created_at)}
                    </p>
                  </div>
                  <span
                    className={`inline-flex shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${getStatusBadgeClass(
                      r.status
                    )}`}
                  >
                    {r.status}
                  </span>
                </div>

                {isStaff && (
                  <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs">
                    <p className="font-semibold text-slate-900 truncate">{r.member_name}</p>
                    <p className="text-[11px] text-slate-500">{r.member_code}</p>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-xs pt-1 border-t border-slate-100">
                  <div>
                    <p className="text-[11px] text-slate-500">
                      {r.payment_method.replace(/_/g, ' ')}
                    </p>
                    <p className="text-sm font-extrabold text-emerald-700 mt-0.5">
                      {fmtRp(r.grand_total)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={detailLoadingId === r.id}
                    onClick={() => void openDetail(r.id)}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition"
                  >
                    {detailLoadingId === r.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Detail</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Desktop & Tablet Table (md+) */}
          <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
            <table className="min-w-full divide-y divide-slate-200 text-sm text-slate-900">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3.5">Kode &amp; Tanggal</th>
                  {isStaff && <th className="px-4 py-3.5">Anggota</th>}
                  <th className="px-4 py-3.5">Metode</th>
                  <th className="px-4 py-3.5">Grand Total</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="px-4 py-3.5 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedRows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3">
                      <p className="font-mono text-xs font-bold text-slate-900">{r.trx_code}</p>
                      <p className="text-[11px] text-slate-500">
                        {formatDateTimeSafe(r.created_at)}
                      </p>
                    </td>
                    {isStaff && (
                      <td className="px-4 py-3 text-xs">
                        <p className="font-semibold text-slate-900">{r.member_name}</p>
                        <p className="text-slate-500">{r.member_code}</p>
                      </td>
                    )}
                    <td className="px-4 py-3 text-xs font-semibold text-slate-700">
                      {r.payment_method.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 text-xs font-extrabold text-emerald-700">
                      {fmtRp(r.grand_total)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${getStatusBadgeClass(
                          r.status
                        )}`}
                      >
                        {r.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={detailLoadingId === r.id}
                        onClick={() => void openDetail(r.id)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition"
                      >
                        {detailLoadingId === r.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        <span>Detail</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
              <span>
                Halaman <b>{safePage}</b> dari <b>{totalPages}</b> (Total{' '}
                <b>{filteredRows.length}</b> transaksi)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  Sebelumnya
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
                >
                  Berikutnya
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal Detail Transaksi */}
      {detail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-trx-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetailModal();
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-3 sm:p-4"
        >
          <div
            ref={modalRef}
            className="flex flex-col w-full max-w-xl max-h-[90dvh] overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 text-sm"
          >
            {/* Header Modal */}
            <div className="flex items-start justify-between gap-3 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3
                    id="koperasi-trx-modal-title"
                    className="font-mono font-bold text-slate-900 break-all"
                  >
                    {detail.transaction.trx_code}
                  </h3>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${getStatusBadgeClass(
                      detail.transaction.status
                    )}`}
                  >
                    {detail.transaction.status}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5 break-words">
                  {detail.transaction.member_name} •{' '}
                  {detail.transaction.payment_method.replace(/_/g, ' ')} •{' '}
                  {formatDateTimeSafe(detail.transaction.created_at)}
                </p>
              </div>
              <button
                type="button"
                data-autofocus="true"
                disabled={cancelling}
                onClick={() => closeDetailModal()}
                aria-label="Tutup detail transaksi"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40 shrink-0 transition"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Body Scrollable */}
            <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
              <div className="divide-y divide-slate-100 border-y border-slate-100 text-xs">
                {detail.items.length === 0 ? (
                  <p className="py-3 text-slate-500">Detail item produk tidak tersedia.</p>
                ) : (
                  detail.items.map((it) => (
                    <div key={it.id} className="py-2.5 flex items-start justify-between gap-3">
                      <span className="min-w-0 break-words">
                        <span className="font-semibold text-slate-800">
                          {it.product_name_snapshot}
                        </span>{' '}
                        <span className="text-slate-500">
                          × {it.qty} ({fmtRp(it.unit_price)})
                        </span>
                      </span>
                      <b className="shrink-0 text-slate-900">{fmtRp(it.line_total)}</b>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span>{fmtRp(detail.transaction.subtotal)}</span>
                </div>
                {detail.transaction.discount_amount > 0 && (
                  <div className="flex justify-between text-emerald-700 font-medium">
                    <span>Diskon Voucher</span>
                    <span>-{fmtRp(detail.transaction.discount_amount)}</span>
                  </div>
                )}
                {detail.transaction.service_fee > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Biaya Layanan</span>
                    <span>{fmtRp(detail.transaction.service_fee)}</span>
                  </div>
                )}
                <div className="flex justify-between font-extrabold text-sm pt-2 border-t border-slate-100">
                  <span>Grand Total</span>
                  <span className="text-emerald-700">{fmtRp(detail.transaction.grand_total)}</span>
                </div>
              </div>

              {detail.transaction.cashier_notes && (
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
                  <p className="font-semibold text-slate-700">Catatan Pembeli:</p>
                  <p className="mt-0.5 text-slate-600 break-words">
                    {detail.transaction.cashier_notes}
                  </p>
                </div>
              )}

              {detail.transaction.reject_reason && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800">
                  <p className="font-semibold">Alasan Pembatalan / Penolakan:</p>
                  <p className="mt-0.5 break-words">{detail.transaction.reject_reason}</p>
                </div>
              )}

              {detail.transaction.payment_proof_url && (
                <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                  <p className="text-xs font-bold text-slate-700 mb-1.5">Bukti Pembayaran:</p>
                  <KoperasiPaymentProofLink
                    url={detail.transaction.payment_proof_url}
                    title={`Bukti Pembayaran ${detail.transaction.trx_code}`}
                    subtitle={`${detail.transaction.member_name} • ${fmtRp(detail.transaction.grand_total)}`}
                    badge={detail.transaction.payment_method.replace(/_/g, ' ')}
                    label="Lihat Bukti Pembayaran (R2 Koperasi)"
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:underline"
                  />
                </div>
              )}

              {/* Form Pembatalan Transaksi Inline (pengganti window.prompt) */}
              {canVerify && cancelFormOpen && detail.transaction.status !== 'Dibatalkan' && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 space-y-3">
                  <div>
                    <p className="text-xs font-bold text-rose-900">
                      Konfirmasi Pembatalan Transaksi {detail.transaction.trx_code}
                    </p>
                    <p className="text-[11px] text-rose-800 mt-0.5 leading-relaxed">
                      Stok produk akan dikembalikan otomatis.
                      {detail.transaction.payment_method === 'SALDO_SUKARELA' &&
                        ' Untuk pembayaran Saldo Sukarela, nilai tagihan bersih akan di-refund ke saldo anggota (biaya tarik tidak dikembalikan).'}
                    </p>
                  </div>
                  {cancelError && (
                    <p role="alert" className="text-xs font-semibold text-rose-700">
                      {cancelError}
                    </p>
                  )}
                  <div>
                    <label
                      htmlFor="koperasi-cancel-trx-reason"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Alasan Pembatalan (Min. 5 karakter)
                    </label>
                    <textarea
                      id="koperasi-cancel-trx-reason"
                      rows={2}
                      maxLength={500}
                      disabled={cancelling}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Tuliskan alasan pembatalan transaksi..."
                      className="w-full rounded-xl border border-rose-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-500/20 disabled:opacity-60"
                    />
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <button
                      type="button"
                      disabled={cancelling}
                      onClick={() => {
                        setCancelFormOpen(false);
                        setCancelReason('');
                        setCancelError(null);
                      }}
                      className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      disabled={cancelling || cancelReason.trim().length < 5}
                      onClick={() => void submitCancelTrx()}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50 transition"
                    >
                      {cancelling && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                      <span>{cancelling ? 'Membatalkan...' : 'Konfirmasi Batalkan'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Footer Modal */}
            <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              {canVerify && detail.transaction.status !== 'Dibatalkan' && !cancelFormOpen && (
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => {
                    setCancelError(null);
                    setCancelFormOpen(true);
                  }}
                  className="min-h-[42px] rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition"
                >
                  Batalkan Transaksi
                </button>
              )}
              <button
                type="button"
                disabled={cancelling}
                onClick={() => closeDetailModal()}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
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
