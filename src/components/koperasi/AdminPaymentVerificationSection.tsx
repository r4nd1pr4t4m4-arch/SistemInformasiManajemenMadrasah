'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

interface PendingTrx {
  id: string;
  trx_code: string;
  member_name: string;
  payment_method: string;
  grand_total: number;
  payment_proof_url: string | null;
  created_at: string;
}

interface PendingSched {
  id: string;
  installment_code: string;
  product_name: string;
  member_name: string;
  installment_number: number;
  due_date: string;
  payment_method: string | null;
  grand_total: number;
  payment_proof_url: string | null;
}

type VerifyDialogState =
  | { kind: 'trx-approve'; item: PendingTrx }
  | { kind: 'trx-reject'; item: PendingTrx }
  | { kind: 'sched-approve'; item: PendingSched }
  | { kind: 'sched-reject'; item: PendingSched }
  | null;

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

function formatDateSafe(val?: string | null): string {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateTimeSafe(val?: string | null): string {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminPaymentVerificationSection({
  onToast,
  onVerified,
}: {
  onToast: (msg: string, type?: 'success' | 'error') => void;
  onVerified: () => void;
}) {
  const router = useRouter();
  const [trxList, setTrxList] = useState<PendingTrx[]>([]);
  const [schedList, setSchedList] = useState<PendingSched[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // Modal state
  const [verifyDialog, setVerifyDialog] = useState<VerifyDialogState>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busy, setBusy] = useState(false);

  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const modalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(modalRef, Boolean(verifyDialog));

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
      const [trxRes, instRes] = await Promise.all([
        fetch('/api/koperasi/transactions?scope=all&status=Menunggu%20Konfirmasi', {
          cache: 'no-store',
          signal: controller.signal,
        }),
        fetch('/api/koperasi/installments?pendingVerifications=true', {
          cache: 'no-store',
          signal: controller.signal,
        }),
      ]);

      if (seq !== loadSeqRef.current) return;

      if (trxRes.status === 401 || instRes.status === 401) {
        redirectExpired();
        return;
      }

      const [trxData, instData] = await Promise.all([
        parseJsonSafe<{ transactions?: PendingTrx[]; error?: string }>(trxRes),
        parseJsonSafe<{ pendingSchedules?: PendingSched[]; error?: string }>(instRes),
      ]);

      if (seq !== loadSeqRef.current) return;

      const errors: string[] = [];
      if (trxRes.ok) {
        setTrxList(Array.isArray(trxData?.transactions) ? trxData.transactions : []);
      } else {
        errors.push(trxData?.error || 'Gagal memuat antrean transaksi pembelian.');
      }

      if (instRes.ok) {
        setSchedList(Array.isArray(instData?.pendingSchedules) ? instData.pendingSchedules : []);
      } else {
        errors.push(instData?.error || 'Gagal memuat antrean angsuran cicilan.');
      }

      if (errors.length > 0) {
        setLoadError(errors.join(' '));
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat antrean verifikasi pembayaran.');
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

  const closeDialog = useCallback(() => {
    if (busyRef.current) return;
    setVerifyDialog(null);
    setRejectReason('');
  }, []);

  useEffect(() => {
    if (!verifyDialog) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        closeDialog();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [verifyDialog, closeDialog]);

  const executeVerify = async () => {
    if (!verifyDialog || busyRef.current) return;

    const trimmedReason = rejectReason.trim();
    if (verifyDialog.kind === 'trx-reject' && trimmedReason.length < 5) {
      onToast('Alasan penolakan pembelian minimal 5 karakter.', 'error');
      return;
    }
    if (verifyDialog.kind === 'sched-reject' && trimmedReason.length < 10) {
      onToast('Alasan penolakan angsuran minimal 10 karakter.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      let res: Response;
      if (verifyDialog.kind === 'trx-approve' || verifyDialog.kind === 'trx-reject') {
        const approve = verifyDialog.kind === 'trx-approve';
        res = await fetch('/api/koperasi/transactions', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: verifyDialog.item.id,
            action: approve ? 'CONFIRM' : 'REJECT',
            reason: approve ? '' : trimmedReason,
          }),
        });
      } else {
        const approve = verifyDialog.kind === 'sched-approve';
        res = await fetch('/api/koperasi/installments', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'VERIFY_SCHEDULE',
            scheduleId: verifyDialog.item.id,
            approve,
            reason: approve ? '' : trimmedReason,
          }),
        });
      }

      if (res.status === 401) {
        redirectExpired();
        return;
      }

      const data = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Gagal memproses verifikasi pembayaran.', 'error');
        return;
      }

      onToast(data?.message || 'Verifikasi pembayaran berhasil diproses.', 'success');
      setVerifyDialog(null);
      setRejectReason('');
      void load();
      onVerified();
    } catch {
      onToast('Koneksi terputus saat memproses verifikasi pembayaran.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const q = search.trim().toLowerCase();
  const filteredTrx = q
    ? trxList.filter((t) =>
        `${t.trx_code} ${t.member_name} ${t.payment_method}`.toLowerCase().includes(q)
      )
    : trxList;
  const filteredSched = q
    ? schedList.filter((s) =>
        `${s.installment_code} ${s.member_name} ${s.product_name} ${s.payment_method || ''}`
          .toLowerCase()
          .includes(q)
      )
    : schedList;

  const totalPending = trxList.length + schedList.length;

  const isRejectDialog =
    verifyDialog?.kind === 'trx-reject' || verifyDialog?.kind === 'sched-reject';
  const minReasonLen = verifyDialog?.kind === 'sched-reject' ? 10 : 5;

  return (
    <div className="space-y-5">
      {/* Header Ringkasan & Pencarian */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
            <h2 className="text-sm font-bold text-slate-900">Antrean Verifikasi Pembayaran</h2>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {loading
              ? 'Memuat antrean verifikasi...'
              : `${totalPending} antrean aktif • ${trxList.length} pembelian • ${schedList.length} angsuran cicilan`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Antrean
        </button>
      </div>

      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari kode transaksi/cicilan, nama anggota, atau produk..."
          aria-label="Cari antrean verifikasi pembayaran"
          className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
        />
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <p className="font-medium leading-relaxed">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Coba Lagi
          </button>
        </div>
      )}

      {/* Bagian 1: Pembelian Menunggu Konfirmasi */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-900">
          1. Verifikasi Pembayaran Pembelian ({filteredTrx.length})
        </div>
        <div className="divide-y divide-slate-100">
          {loading ? (
            <div className="space-y-2 p-4">
              {[1, 2].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : filteredTrx.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {q
                ? 'Tidak ada pembayaran pembelian yang cocok dengan pencarian.'
                : 'Tidak ada pembayaran pembelian menunggu konfirmasi.'}
            </p>
          ) : (
            filteredTrx.map((t) => (
              <div
                key={t.id}
                className="flex flex-col gap-3 p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="break-all font-mono font-bold text-slate-900">
                    {t.trx_code} • {t.payment_method.replace(/_/g, ' ')}
                  </p>
                  <p className="break-words text-slate-600">
                    {t.member_name} — <b className="text-emerald-700">{fmtRp(t.grand_total)}</b>
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Dibuat: {formatDateTimeSafe(t.created_at)}
                  </p>
                  {t.payment_proof_url && (
                    <a
                      href={t.payment_proof_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1 font-semibold text-indigo-700 underline hover:text-indigo-800"
                    >
                      <ExternalLink className="h-3 w-3" /> Lihat Bukti Transfer/QRIS
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRejectReason('');
                      setVerifyDialog({ kind: 'trx-approve', item: t });
                    }}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50 sm:flex-none"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Konfirmasi
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRejectReason('');
                      setVerifyDialog({ kind: 'trx-reject', item: t });
                    }}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 sm:flex-none"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Tolak
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Bagian 2: Angsuran Cicilan Menunggu Verifikasi */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-900">
          2. Verifikasi Pembayaran Angsuran Cicilan ({filteredSched.length})
        </div>
        <div className="divide-y divide-slate-100">
          {loading ? (
            <div className="space-y-2 p-4">
              {[1, 2].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : filteredSched.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {q
                ? 'Tidak ada angsuran cicilan yang cocok dengan pencarian.'
                : 'Tidak ada angsuran menunggu verifikasi.'}
            </p>
          ) : (
            filteredSched.map((s) => (
              <div
                key={s.id}
                className="flex flex-col gap-3 p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="break-all font-mono font-bold text-slate-900">
                    {s.installment_code} (Bulan ke-{s.installment_number}) •{' '}
                    {(s.payment_method || 'TUNAI').replace(/_/g, ' ')}
                  </p>
                  <p className="break-words text-slate-600">
                    {s.member_name} • {s.product_name} —{' '}
                    <b className="text-emerald-700">{fmtRp(s.grand_total)}</b>
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Jatuh tempo: {formatDateSafe(s.due_date)}
                  </p>
                  {s.payment_proof_url && (
                    <a
                      href={s.payment_proof_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1 inline-flex items-center gap-1 font-semibold text-indigo-700 underline hover:text-indigo-800"
                    >
                      <ExternalLink className="h-3 w-3" /> Lihat Bukti Transfer/QRIS
                    </a>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRejectReason('');
                      setVerifyDialog({ kind: 'sched-approve', item: s });
                    }}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50 sm:flex-none"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setRejectReason('');
                      setVerifyDialog({ kind: 'sched-reject', item: s });
                    }}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 sm:flex-none"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Tolak
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Modal Konfirmasi & Penolakan Verifikasi */}
      {verifyDialog && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDialog();
          }}
        >
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-verify-dialog-title"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-verify-dialog-title" className="text-sm font-bold text-slate-900">
                {verifyDialog.kind === 'trx-approve' && 'Konfirmasi Pembayaran Pembelian'}
                {verifyDialog.kind === 'trx-reject' && 'Tolak Pembayaran Pembelian'}
                {verifyDialog.kind === 'sched-approve' && 'Setujui Pembayaran Angsuran'}
                {verifyDialog.kind === 'sched-reject' && 'Tolak Pembayaran Angsuran'}
              </h3>
              <button
                type="button"
                onClick={closeDialog}
                disabled={busy}
                aria-label="Tutup dialog verifikasi"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto px-5 py-4 space-y-3 text-slate-600">
              {verifyDialog.kind === 'trx-approve' && (
                <p>
                  Konfirmasi pembayaran transaksi{' '}
                  <span className="font-mono font-bold text-slate-900">
                    {verifyDialog.item.trx_code}
                  </span>{' '}
                  atas nama <span className="font-semibold text-slate-900">{verifyDialog.item.member_name}</span>{' '}
                  sebesar <span className="font-bold text-emerald-700">{fmtRp(verifyDialog.item.grand_total)}</span>?
                </p>
              )}

              {verifyDialog.kind === 'sched-approve' && (
                <p>
                  Setujui pembayaran angsuran bulan ke-{verifyDialog.item.installment_number} untuk{' '}
                  <span className="font-mono font-bold text-slate-900">
                    {verifyDialog.item.installment_code}
                  </span>{' '}
                  ({verifyDialog.item.member_name}) sebesar{' '}
                  <span className="font-bold text-emerald-700">
                    {fmtRp(verifyDialog.item.grand_total)}
                  </span>
                  ?
                </p>
              )}

              {verifyDialog.kind === 'trx-reject' && (
                <>
                  <p>
                    Tolak pembayaran transaksi{' '}
                    <span className="font-mono font-bold text-slate-900">
                      {verifyDialog.item.trx_code}
                    </span>
                    ? Masukkan alasan penolakan (minimal 5 karakter):
                  </p>
                  <textarea
                    rows={3}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Contoh: Bukti transfer tidak terbaca / nominal tidak sesuai"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-slate-800"
                  />
                </>
              )}

              {verifyDialog.kind === 'sched-reject' && (
                <>
                  <p>
                    Tolak angsuran bulan ke-{verifyDialog.item.installment_number} (
                    <span className="font-mono font-bold text-slate-900">
                      {verifyDialog.item.installment_code}
                    </span>
                    )?
                  </p>
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-900">
                    Perhatian: Penolakan akan otomatis membatalkan (<i>cascade revert</i>) antrean
                    angsuran bulan berikutnya yang berstatus Menunggu Verifikasi.
                  </div>
                  <textarea
                    rows={3}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="Masukkan alasan penolakan minimal 10 karakter..."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-slate-800"
                  />
                </>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeDialog}
                disabled={busy}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || (isRejectDialog && rejectReason.trim().length < minReasonLen)}
                onClick={() => void executeVerify()}
                className={`min-h-[42px] rounded-xl px-5 py-2 font-bold text-white transition disabled:opacity-50 ${
                  isRejectDialog
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {busy
                  ? 'Memproses...'
                  : isRejectDialog
                    ? 'Konfirmasi Tolak'
                    : 'Ya, Verifikasi'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
