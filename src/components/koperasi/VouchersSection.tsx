'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Gift,
  Info,
  Plus,
  RefreshCw,
  Search,
  Send,
  Ticket,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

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
  cancel_reason?: string | null;
  expires_at: string;
  max_uses_per_member?: number;
  member_used_count?: number;
  usedByMe?: boolean;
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

type ConfirmDialogState =
  | { kind: 'claim'; program: ProgramRow }
  | { kind: 'distribute'; program: ProgramRow }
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

function isVoucherExpired(expiresAt: string | null | undefined, nowMs: number): boolean {
  if (!expiresAt) return false;
  const ts = new Date(expiresAt).getTime();
  if (Number.isNaN(ts)) return false;
  return ts <= nowMs;
}

function isVoucherQuotaExhausted(v: VoucherRow): boolean {
  const maxUses = Number(v.max_total_uses || 0);
  return v.scope === 'BERSAMA' && maxUses > 0 && Number(v.used_count || 0) >= maxUses;
}

function isVoucherUsedByMember(v: VoucherRow): boolean {
  return v.status === 'Terpakai' || Boolean(v.usedByMe);
}

function formatVoucherSource(source: string): string {
  if (source === 'PENUKARAN_POIN') return 'Penukaran Poin';
  if (source === 'PROGRAM') return 'Program Promo';
  if (source === 'ADMIN_MANUAL') return 'Penerbitan Admin';
  return source || '-';
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function getDefaultDates() {
  const now = Date.now();
  return {
    startDate: new Date(now).toISOString().slice(0, 10),
    endDate: new Date(now + 30 * 86400000).toISOString().slice(0, 10),
  };
}

function createInitialIssueForm() {
  return {
    scope: 'BERSAMA' as 'PERSONAL' | 'BERSAMA',
    voucherType: 'DISKON' as 'DISKON' | 'DISKON_ANGSURAN',
    value: 5000,
    validityDays: 30,
    minPurchase: 20000,
    maxTotalUses: 100,
    customCode: '',
    memberId: '',
    termsText: '',
  };
}

function createInitialProgForm() {
  const { startDate, endDate } = getDefaultDates();
  return {
    name: '',
    mechanism: 'KLAIM_MANDIRI',
    voucherType: 'DISKON',
    voucherValue: 5000,
    validityDays: 30,
    minPurchase: 25000,
    quotaTotal: 100,
    startDate,
    endDate,
    termsText: '',
  };
}

export function VouchersSection({
  mode,
  onToast,
}: {
  mode: 'member-my' | 'member-promo' | 'admin-vouchers' | 'admin-programs';
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadedAt, setLoadedAt] = useState<number>(() => Date.now());
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);
  const [programs, setPrograms] = useState<ProgramRow[]>([]);
  const [subTab, setSubTab] = useState<'Aktif' | 'Terpakai' | 'Kedaluwarsa'>('Aktif');
  const [voucherQuery, setVoucherQuery] = useState('');
  const [voucherTypeFilter, setVoucherTypeFilter] = useState<'ALL' | 'DISKON' | 'DISKON_ANGSURAN'>('ALL');
  const [adminVoucherStatusFilter, setAdminVoucherStatusFilter] = useState('ALL');
  const [adminProgramStatusFilter, setAdminProgramStatusFilter] = useState('ALL');
  const [detailVoucher, setDetailVoucher] = useState<VoucherRow | null>(null);

  // Modals
  const [issueModal, setIssueModal] = useState(false);
  const [issueForm, setIssueForm] = useState(createInitialIssueForm);

  const [progModal, setProgModal] = useState(false);
  const [progForm, setProgForm] = useState(createInitialProgForm);

  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState>(null);
  const [cancelTarget, setCancelTarget] = useState<VoucherRow | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [claimedResult, setClaimedResult] = useState<{ code: string; programName: string; value: number } | null>(null);

  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const issueModalRef = useRef<HTMLDivElement>(null);
  const progModalRef = useRef<HTMLDivElement>(null);
  const confirmModalRef = useRef<HTMLDivElement>(null);
  const cancelModalRef = useRef<HTMLDivElement>(null);
  const claimedModalRef = useRef<HTMLDivElement>(null);
  const detailModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(issueModalRef, issueModal && !confirmDialog && !cancelTarget);
  useFocusTrap(progModalRef, progModal && !confirmDialog && !cancelTarget);
  useFocusTrap(claimedModalRef, Boolean(claimedResult) && !confirmDialog);
  useFocusTrap(detailModalRef, Boolean(detailVoucher));
  useFocusTrap(confirmModalRef, Boolean(confirmDialog));
  useFocusTrap(cancelModalRef, Boolean(cancelTarget));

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
      const view =
        mode === 'member-promo'
          ? 'promo'
          : mode === 'admin-vouchers'
            ? 'admin'
            : mode === 'admin-programs'
              ? 'programs'
              : 'my';

      const res = await fetch(`/api/koperasi/vouchers?view=${view}`, {
        cache: 'no-store',
        signal: controller.signal,
      });

      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        redirectExpired();
        return;
      }

      const d = await parseJsonSafe<{
        vouchers?: VoucherRow[];
        programs?: ProgramRow[];
        error?: string;
      }>(res);

      if (!res.ok) {
        setLoadError(d?.error || 'Gagal memuat data promo dan voucher.');
        return;
      }

      if (Array.isArray(d?.vouchers)) setVouchers(d.vouchers);
      if (Array.isArray(d?.programs)) setPrograms(d.programs);
      setLoadedAt(Date.now());
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat data. Silakan coba lagi.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [mode, redirectExpired]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  const closeIssueModal = useCallback(() => {
    if (busyRef.current) return;
    setIssueModal(false);
    setIssueForm(createInitialIssueForm());
  }, []);

  const closeProgModal = useCallback(() => {
    if (busyRef.current) return;
    setProgModal(false);
    setProgForm(createInitialProgForm());
  }, []);

  const closeConfirmDialog = useCallback(() => {
    if (busyRef.current) return;
    setConfirmDialog(null);
  }, []);

  const closeCancelModal = useCallback(() => {
    if (busyRef.current) return;
    setCancelTarget(null);
    setCancelReason('');
  }, []);

  const closeClaimedModal = useCallback(() => {
    if (busyRef.current) return;
    setClaimedResult(null);
  }, []);

  const closeDetailModal = useCallback(() => {
    setDetailVoucher(null);
  }, []);

  // Unified body scroll lock & Escape handler
  const anyModalOpen = Boolean(
    issueModal || progModal || confirmDialog || cancelTarget || claimedResult || detailVoucher
  );

  useEffect(() => {
    if (!anyModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busyRef.current) return;
      if (confirmDialog) {
        closeConfirmDialog();
      } else if (cancelTarget) {
        closeCancelModal();
      } else if (claimedResult) {
        closeClaimedModal();
      } else if (detailVoucher) {
        closeDetailModal();
      } else if (progModal) {
        closeProgModal();
      } else if (issueModal) {
        closeIssueModal();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    anyModalOpen,
    confirmDialog,
    cancelTarget,
    claimedResult,
    detailVoucher,
    progModal,
    issueModal,
    closeConfirmDialog,
    closeCancelModal,
    closeClaimedModal,
    closeDetailModal,
    closeProgModal,
    closeIssueModal,
  ]);

  const copyCode = async (code: string) => {
    try {
      if (!navigator.clipboard?.writeText) {
        onToast(`Salin manual kode: ${code}`, 'error');
        return;
      }
      await navigator.clipboard.writeText(code);
      onToast(`Kode ${code} disalin!`, 'success');
    } catch {
      onToast(`Gagal menyalin otomatis. Salin manual: ${code}`, 'error');
    }
  };

  const executeClaimProgram = async (p: ProgramRow) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/vouchers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CLAIM_PROGRAM', programId: p.id }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ ok?: boolean; code?: string; message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal mengklaim voucher.', 'error');
        return;
      }
      setConfirmDialog(null);
      if (d?.code) {
        setClaimedResult({ code: d.code, programName: p.name, value: p.voucher_value });
      }
      onToast(d?.message || 'Voucher berhasil diklaim!', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat mengklaim voucher.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const issueManual = async () => {
    if (mode !== 'admin-vouchers' || busyRef.current) return;
    if (issueForm.scope === 'PERSONAL' && !issueForm.memberId.trim()) {
      onToast('Masukkan ID anggota penerima (UUID) untuk voucher Personal.', 'error');
      return;
    }
    if (issueForm.value < 1000) {
      onToast('Nilai voucher minimal Rp 1.000.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/vouchers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ISSUE_MANUAL', ...issueForm }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal menerbitkan voucher.', 'error');
        return;
      }
      onToast(d?.message || 'Voucher berhasil diterbitkan.', 'success');
      setIssueModal(false);
      setIssueForm(createInitialIssueForm());
      void load();
    } catch {
      onToast('Koneksi terputus saat menerbitkan voucher.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const executeCancelVoucher = async () => {
    if (mode !== 'admin-vouchers' || !cancelTarget || busyRef.current) return;
    const trimmed = cancelReason.trim();
    if (trimmed.length < 3) {
      onToast('Alasan pembatalan minimal 3 karakter.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/vouchers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CANCEL_VOUCHER', id: cancelTarget.id, reason: trimmed }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal membatalkan voucher.', 'error');
        return;
      }
      onToast(d?.message || 'Voucher dibatalkan.', 'success');
      setCancelTarget(null);
      setCancelReason('');
      void load();
    } catch {
      onToast('Koneksi terputus saat membatalkan voucher.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const saveProgram = async () => {
    if (mode !== 'admin-programs' || busyRef.current) return;
    if (progForm.name.trim().length < 3) {
      onToast('Nama program minimal 3 karakter.', 'error');
      return;
    }
    if (progForm.endDate < progForm.startDate) {
      onToast('Tanggal berakhir tidak boleh lebih awal dari tanggal mulai.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/vouchers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SAVE_PROGRAM', ...progForm }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal membuat program promo.', 'error');
        return;
      }
      onToast(d?.message || 'Program promo berhasil dibuat.', 'success');
      setProgModal(false);
      setProgForm(createInitialProgForm());
      void load();
    } catch {
      onToast('Koneksi terputus saat menyimpan program promo.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const setProgramStatus = async (id: string, status: string) => {
    if (mode !== 'admin-programs' || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/vouchers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SET_PROGRAM_STATUS', id, status }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal mengubah status program.', 'error');
        return;
      }
      onToast(d?.message || 'Status program diperbarui.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat mengubah status program.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const executeDistributeProgram = async (p: ProgramRow) => {
    if (mode !== 'admin-programs' || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/vouchers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'DISTRIBUTE_PROGRAM', id: p.id }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Distribusi gagal.', 'error');
        return;
      }
      setConfirmDialog(null);
      onToast(d?.message || 'Distribusi voucher selesai.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat mendistribusikan voucher.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const renderErrorBanner = () =>
    loadError ? (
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
    ) : null;

  const renderConfirmModal = () => {
    if (!confirmDialog) return null;
    const isClaim = confirmDialog.kind === 'claim';
    const p = confirmDialog.program;

    return (
      <div
        className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeConfirmDialog();
        }}
      >
        <div
          ref={confirmModalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-promo-confirm-title"
          className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <h3 id="koperasi-promo-confirm-title" className="text-sm font-bold text-slate-900">
              {isClaim ? 'Konfirmasi Klaim Voucher Promo' : 'Konfirmasi Distribusi Massal'}
            </h3>
            <button
              type="button"
              onClick={closeConfirmDialog}
              disabled={busy}
              aria-label="Tutup dialog"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="overflow-y-auto px-5 py-4 text-xs text-slate-600 space-y-2.5">
            {isClaim ? (
              <>
                <p>
                  Anda akan mengklaim voucher dari program{' '}
                  <span className="font-bold text-slate-900">&ldquo;{p.name}&rdquo;</span> senilai{' '}
                  <span className="font-bold text-emerald-700">{fmtRp(p.voucher_value)}</span>.
                </p>
                <div className="rounded-xl border border-emerald-100 bg-emerald-50/70 p-3 text-[11px] text-emerald-900 space-y-1">
                  <p>• Min. transaksi: {fmtRp(p.min_purchase)}</p>
                  <p>• Masa berlaku voucher: {p.validity_days || 30} hari sejak diklaim</p>
                  <p>• Setiap anggota hanya dapat mengklaim 1 kali per program.</p>
                </div>
              </>
            ) : (
              <p>
                Distribusikan voucher program{' '}
                <span className="font-bold text-slate-900">&ldquo;{p.name}&rdquo;</span> senilai{' '}
                <span className="font-bold text-emerald-700">{fmtRp(p.voucher_value)}</span> ke seluruh
                anggota aktif yang belum menerimanya sekarang?
              </p>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeConfirmDialog}
              disabled={busy}
              className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                isClaim ? void executeClaimProgram(p) : void executeDistributeProgram(p)
              }
              className={`min-h-[42px] rounded-xl px-5 py-2 text-xs font-bold text-white transition disabled:opacity-60 ${
                isClaim
                  ? 'bg-emerald-600 hover:bg-emerald-700'
                  : 'bg-indigo-600 hover:bg-indigo-700'
              }`}
            >
              {busy ? 'Memproses...' : isClaim ? 'Ya, Klaim Sekarang' : 'Ya, Distribusikan'}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderClaimedModal = () => {
    if (!claimedResult) return null;
    return (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
        onClick={(e) => {
          if (e.target === e.currentTarget) closeClaimedModal();
        }}
      >
        <div
          ref={claimedModalRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-claimed-result-title"
          className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              <h3 id="koperasi-claimed-result-title" className="text-sm font-bold text-slate-900">
                Voucher Berhasil Diklaim!
              </h3>
            </div>
            <button
              type="button"
              onClick={closeClaimedModal}
              aria-label="Tutup"
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="overflow-y-auto px-5 py-4 text-center space-y-3">
            <p className="text-xs text-slate-600">
              Voucher dari <span className="font-semibold text-slate-900">{claimedResult.programName}</span>{' '}
              senilai <span className="font-bold text-emerald-700">{fmtRp(claimedResult.value)}</span>{' '}
              sudah masuk ke menu Voucher Saya.
            </p>
            <div className="rounded-xl border border-dashed border-emerald-300 bg-emerald-50/70 p-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                Kode Voucher Anda
              </p>
              <p className="mt-1 break-all font-mono text-xl font-extrabold text-slate-900">
                {claimedResult.code}
              </p>
            </div>
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeClaimedModal}
              className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              Tutup
            </button>
            <button
              type="button"
              onClick={() => void copyCode(claimedResult.code)}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
            >
              <Copy className="h-3.5 w-3.5" />
              Salin Kode
            </button>
          </div>
        </div>
      </div>
    );
  };

  // ==================== PROMO KLAIM MANDIRI (ANGGOTA) ====================
  if (mode === 'member-promo') {
    const claimableCount = programs.filter((p) => {
      const quotaFull = p.quota_total > 0 && p.issued_count >= p.quota_total;
      return !p.alreadyClaimed && !quotaFull;
    }).length;

    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-3 rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50/80 to-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Promo Klaim Mandiri Anggota</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {loading
                ? 'Memuat daftar promo aktif...'
                : `${programs.length} promo aktif • ${claimableCount} siap diklaim`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {renderErrorBanner()}

        {loading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-52 animate-pulse rounded-2xl border border-slate-200 bg-white p-5"
              >
                <div className="h-4 w-24 rounded bg-slate-200" />
                <div className="mt-3 h-5 w-3/4 rounded bg-slate-200" />
                <div className="mt-2 h-7 w-1/2 rounded bg-emerald-100" />
                <div className="mt-4 h-3 w-full rounded bg-slate-100" />
                <div className="mt-6 h-10 w-full rounded-xl bg-slate-200" />
              </div>
            ))}
          </div>
        ) : programs.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <Gift className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2 font-semibold text-slate-700">Belum ada promo klaim mandiri aktif</p>
            <p className="mt-1 text-xs text-slate-500">
              Promo baru yang sedang berlangsung akan otomatis muncul di halaman ini.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {programs.map((p) => {
              const quotaTotal = Number(p.quota_total || 0);
              const issuedCount = Number(p.issued_count || 0);
              const remaining = quotaTotal > 0 ? Math.max(0, quotaTotal - issuedCount) : null;
              const quotaFull = quotaTotal > 0 && remaining === 0;
              const quotaPct =
                quotaTotal > 0 ? Math.min(100, Math.round((issuedCount / quotaTotal) * 100)) : 0;
              const isDisabled = Boolean(p.alreadyClaimed || quotaFull || busy);

              return (
                <div
                  key={p.id}
                  className="flex flex-col justify-between gap-4 rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm transition hover:border-emerald-300"
                >
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        {p.voucher_type === 'DISKON_ANGSURAN' ? 'Diskon Angsuran' : 'Diskon Belanja'}
                      </span>
                      {p.alreadyClaimed ? (
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                          Sudah Diklaim
                        </span>
                      ) : quotaFull ? (
                        <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                          Kuota Habis
                        </span>
                      ) : remaining !== null ? (
                        <span className="text-[11px] font-semibold text-amber-700">
                          Sisa {remaining} kuota
                        </span>
                      ) : (
                        <span className="text-[11px] font-medium text-slate-500">Kuota Tanpa Batas</span>
                      )}
                    </div>

                    <h3 className="break-words text-sm font-bold text-slate-900">{p.name}</h3>
                    <p className="text-2xl font-extrabold text-emerald-700">{fmtRp(p.voucher_value)}</p>

                    <div className="space-y-1 text-[11px] text-slate-500">
                      <p>
                        Min. transaksi {fmtRp(p.min_purchase)} • Berlaku {p.validity_days || 30} hari
                      </p>
                      <p>Periode klaim s/d {formatDateSafe(p.end_date)}</p>
                    </div>

                    {quotaTotal > 0 && (
                      <div className="pt-1">
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all ${
                              quotaFull ? 'bg-rose-400' : 'bg-emerald-500'
                            }`}
                            style={{ width: `${quotaPct}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {p.terms_text?.trim() && (
                      <p className="rounded-lg bg-slate-50 px-2.5 py-2 text-[11px] leading-relaxed text-slate-600 break-words">
                        {p.terms_text}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => setConfirmDialog({ kind: 'claim', program: p })}
                    className="min-h-[42px] w-full rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:ring-offset-1 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
                  >
                    {p.alreadyClaimed
                      ? 'Sudah Diklaim'
                      : quotaFull
                        ? 'Kuota Habis'
                        : 'Klaim Sekarang'}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {renderConfirmModal()}
        {renderClaimedModal()}
      </div>
    );
  }

  // ==================== VOUCHER SAYA (ANGGOTA) ====================
  if (mode === 'member-my') {
    const nowMs = loadedAt;
    const classifyTab = (v: VoucherRow): 'Aktif' | 'Terpakai' | 'Kedaluwarsa' => {
      if (isVoucherUsedByMember(v)) return 'Terpakai';
      const expired = isVoucherExpired(v.expires_at, nowMs);
      const exhausted = isVoucherQuotaExhausted(v);
      if (v.status === 'Aktif' && !expired && !exhausted) return 'Aktif';
      return 'Kedaluwarsa';
    };

    const counts = { Aktif: 0, Terpakai: 0, Kedaluwarsa: 0 };
    for (const v of vouchers) {
      counts[classifyTab(v)] += 1;
    }

    const q = voucherQuery.trim().toLowerCase();
    const filtered = vouchers.filter((v) => {
      if (classifyTab(v) !== subTab) return false;
      if (voucherTypeFilter !== 'ALL' && v.voucher_type !== voucherTypeFilter) return false;
      if (q) {
        const hay = `${v.code} ${v.terms_text || ''} ${v.source || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const getVoucherBadge = (v: VoucherRow) => {
      if (isVoucherUsedByMember(v)) {
        return { label: 'Terpakai', cls: 'bg-sky-50 text-sky-700' };
      }
      if (v.status === 'Dibatalkan') {
        return { label: 'Dibatalkan', cls: 'bg-rose-50 text-rose-700' };
      }
      if (isVoucherQuotaExhausted(v)) {
        return { label: 'Kuota Habis', cls: 'bg-amber-50 text-amber-800' };
      }
      if (v.status === 'Kedaluwarsa' || isVoucherExpired(v.expires_at, nowMs)) {
        return { label: 'Kedaluwarsa', cls: 'bg-slate-100 text-slate-600' };
      }
      return { label: 'Aktif', cls: 'bg-emerald-50 text-emerald-700' };
    };

    const detailIsActive = detailVoucher ? classifyTab(detailVoucher) === 'Aktif' : false;
    const detailBadge = detailVoucher ? getVoucherBadge(detailVoucher) : null;

    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-3 rounded-2xl border border-emerald-100 bg-gradient-to-r from-emerald-50/80 to-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Dompet Voucher Saya</h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {loading
                ? 'Memuat daftar voucher...'
                : `${counts.Aktif} aktif • ${counts.Terpakai} terpakai • ${counts.Kedaluwarsa} kedaluwarsa/nonaktif`}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter status voucher">
            {(['Aktif', 'Terpakai', 'Kedaluwarsa'] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={subTab === t}
                onClick={() => setSubTab(t)}
                className={`min-h-[40px] rounded-full px-4 py-1.5 text-xs font-bold transition ${
                  subTab === t
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {t} ({counts[t]})
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1 sm:w-56">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={voucherQuery}
                onChange={(e) => setVoucherQuery(e.target.value)}
                placeholder="Cari kode voucher..."
                aria-label="Cari kode voucher"
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            <select
              value={voucherTypeFilter}
              onChange={(e) =>
                setVoucherTypeFilter(e.target.value as 'ALL' | 'DISKON' | 'DISKON_ANGSURAN')
              }
              aria-label="Filter jenis voucher"
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="ALL">Semua Jenis</option>
              <option value="DISKON">Diskon Belanja</option>
              <option value="DISKON_ANGSURAN">Diskon Angsuran</option>
            </select>
          </div>
        </div>

        {renderErrorBanner()}

        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="h-44 animate-pulse rounded-2xl border border-slate-200 bg-white p-4" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <Ticket className="mx-auto h-9 w-9 text-slate-300" />
            <p className="mt-2 text-xs font-semibold text-slate-600">
              {voucherQuery.trim() || voucherTypeFilter !== 'ALL'
                ? 'Tidak ada voucher yang cocok dengan filter pencarian.'
                : `Belum ada voucher pada tab ${subTab}.`}
            </p>
            {(voucherQuery.trim() || voucherTypeFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setVoucherQuery('');
                  setVoucherTypeFilter('ALL');
                }}
                className="mt-3 min-h-[38px] rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Reset Filter
              </button>
            )}
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((v) => {
              const badge = getVoucherBadge(v);
              return (
                <div
                  key={v.id}
                  className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-slate-300"
                >
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-bold">
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">
                        {v.voucher_type === 'DISKON_ANGSURAN' ? 'Diskon Angsuran' : 'Diskon Belanja'}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className={`rounded px-2 py-0.5 ${badge.cls}`}>{badge.label}</span>
                        <span className="text-slate-400">{v.scope}</span>
                      </div>
                    </div>
                    <p className="break-all font-mono text-base font-extrabold text-slate-900">{v.code}</p>
                    <p className="text-lg font-extrabold text-emerald-700">{fmtRp(v.value)}</p>
                    <p className="text-[11px] text-slate-500">
                      Min. {fmtRp(v.min_purchase)} • Exp: {formatDateSafe(v.expires_at)}
                    </p>
                    {v.terms_text?.trim() && (
                      <p className="line-clamp-2 text-[11px] text-slate-500 break-words">
                        {v.terms_text}
                      </p>
                    )}
                  </div>
                  <div className="flex gap-2">
                    {subTab === 'Aktif' && (
                      <button
                        type="button"
                        onClick={() => void copyCode(v.code)}
                        className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-100"
                      >
                        <Copy className="h-3.5 w-3.5" /> Salin Kode
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setDetailVoucher(v)}
                      className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 ${
                        subTab === 'Aktif' ? '' : 'w-full'
                      }`}
                    >
                      <Info className="h-3.5 w-3.5" /> Detail
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {detailVoucher && detailBadge && (
          <div
            className="fixed inset-0 z-[55] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeDetailModal();
            }}
          >
            <div
              ref={detailModalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="koperasi-voucher-detail-title"
              className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <h3 id="koperasi-voucher-detail-title" className="text-sm font-bold text-slate-900">
                  Detail Voucher
                </h3>
                <button
                  type="button"
                  onClick={closeDetailModal}
                  aria-label="Tutup detail voucher"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="overflow-y-auto px-5 py-4 space-y-3">
                <div className="rounded-xl border border-dashed border-emerald-300 bg-emerald-50/60 p-4 text-center">
                  <span className={`inline-block rounded-md px-2.5 py-0.5 text-[10px] font-bold ${detailBadge.cls}`}>
                    {detailBadge.label}
                  </span>
                  <p className="mt-2 break-all font-mono text-lg font-extrabold text-slate-900">
                    {detailVoucher.code}
                  </p>
                  <p className="mt-0.5 text-xl font-extrabold text-emerald-700">
                    {fmtRp(detailVoucher.value)}
                  </p>
                </div>

                <dl className="grid grid-cols-2 gap-2.5 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 text-[11px]">
                  <div>
                    <dt className="text-slate-500">Jenis</dt>
                    <dd className="font-semibold text-slate-800">
                      {detailVoucher.voucher_type === 'DISKON_ANGSURAN'
                        ? 'Diskon Angsuran'
                        : 'Diskon Belanja'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Cakupan</dt>
                    <dd className="font-semibold text-slate-800">{detailVoucher.scope}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Min. Transaksi</dt>
                    <dd className="font-semibold text-slate-800">{fmtRp(detailVoucher.min_purchase)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Berlaku Hingga</dt>
                    <dd className="font-semibold text-slate-800">
                      {formatDateSafe(detailVoucher.expires_at)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Sumber</dt>
                    <dd className="font-semibold text-slate-800">
                      {formatVoucherSource(detailVoucher.source)}
                    </dd>
                  </div>
                  {detailVoucher.scope === 'BERSAMA' && (
                    <div>
                      <dt className="text-slate-500">Kuota Global</dt>
                      <dd className="font-semibold text-slate-800">
                        {detailVoucher.used_count} / {detailVoucher.max_total_uses || '∞'}
                      </dd>
                    </div>
                  )}
                </dl>

                {detailVoucher.terms_text?.trim() && (
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-700">Syarat &amp; Ketentuan</p>
                    <p className="rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-600 break-words">
                      {detailVoucher.terms_text}
                    </p>
                  </div>
                )}

                {detailVoucher.status === 'Dibatalkan' && detailVoucher.cancel_reason?.trim() && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] text-rose-800">
                    <span className="font-bold">Alasan Pembatalan:</span> {detailVoucher.cancel_reason}
                  </div>
                )}
              </div>
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={closeDetailModal}
                  className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Tutup
                </button>
                {detailIsActive && (
                  <button
                    type="button"
                    onClick={() => void copyCode(detailVoucher.code)}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white transition hover:bg-emerald-700"
                  >
                    <Copy className="h-3.5 w-3.5" /> Salin Kode
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ==================== ADMIN PROGRAM PROMO ====================
  if (mode === 'admin-programs') {
    const progQuery = voucherQuery.trim().toLowerCase();
    const filteredPrograms = programs.filter((p) => {
      if (adminProgramStatusFilter !== 'ALL' && p.status !== adminProgramStatusFilter) return false;
      if (progQuery) {
        const hay = `${p.name} ${p.mechanism} ${p.terms_text || ''}`.toLowerCase();
        if (!hay.includes(progQuery)) return false;
      }
      return true;
    });

    const formatMechanism = (m: string) => {
      if (m === 'KLAIM_MANDIRI') return 'Klaim Mandiri';
      if (m === 'DISTRIBUSI_LANGSUNG') return 'Distribusi Langsung';
      if (m === 'EVENT_OTOMATIS') return 'Event Otomatis';
      return m;
    };

    const progDateInvalid = Boolean(progForm.startDate && progForm.endDate && progForm.endDate < progForm.startDate);
    const progInvalid =
      progForm.name.trim().length < 3 || progForm.voucherValue < 1000 || progDateInvalid;

    return (
      <div className="space-y-4">
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Manajemen Program Promo Voucher</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {loading
                ? 'Memuat daftar program promo...'
                : `${filteredPrograms.length} dari ${programs.length} program ditampilkan`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setProgForm(createInitialProgForm());
                setProgModal(true);
              }}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" /> Buat Program Promo
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={voucherQuery}
              onChange={(e) => setVoucherQuery(e.target.value)}
              placeholder="Cari nama program atau mekanisme..."
              aria-label="Cari program promo"
              className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>
          <select
            value={adminProgramStatusFilter}
            onChange={(e) => setAdminProgramStatusFilter(e.target.value)}
            aria-label="Filter status program promo"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="ALL">Semua Status</option>
            <option value="Aktif">Aktif</option>
            <option value="Draft">Draft</option>
            <option value="Nonaktif">Nonaktif</option>
          </select>
          {(voucherQuery.trim() || adminProgramStatusFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setVoucherQuery('');
                setAdminProgramStatusFilter('ALL');
              }}
              className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100"
            >
              Reset Filter
            </button>
          )}
        </div>

        {renderErrorBanner()}

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white p-4" />
            ))}
          </div>
        ) : filteredPrograms.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <Gift className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2 font-semibold text-slate-700">
              {voucherQuery.trim() || adminProgramStatusFilter !== 'ALL'
                ? 'Tidak ada program promo yang cocok dengan filter.'
                : 'Belum ada program promo voucher'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredPrograms.map((p) => {
              const quotaFull = Number(p.quota_total || 0) > 0 && Number(p.issued_count || 0) >= Number(p.quota_total);
              return (
                <div
                  key={p.id}
                  className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="break-words text-sm font-bold text-slate-900">{p.name}</p>
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${
                          p.status === 'Aktif'
                            ? 'bg-emerald-50 text-emerald-700'
                            : p.status === 'Nonaktif'
                              ? 'bg-slate-100 text-slate-600'
                              : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {p.status}
                      </span>
                      {quotaFull && (
                        <span className="rounded-md bg-rose-50 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                          Kuota Penuh
                        </span>
                      )}
                    </div>
                    <p className="text-slate-600">
                      {formatMechanism(p.mechanism)} • {fmtRp(p.voucher_value)} • Terbit{' '}
                      {p.issued_count}/{p.quota_total || '∞'}
                    </p>
                    <p className="text-slate-400">
                      Periode: {formatDateSafe(p.start_date)} s/d {formatDateSafe(p.end_date)} • Min.{' '}
                      {fmtRp(p.min_purchase)}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {p.status !== 'Aktif' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void setProgramStatus(p.id, 'Aktif')}
                        className="min-h-[40px] rounded-xl bg-emerald-600 px-3.5 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                      >
                        Aktifkan
                      </button>
                    )}
                    {p.status === 'Aktif' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void setProgramStatus(p.id, 'Nonaktif')}
                        className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                      >
                        Nonaktifkan
                      </button>
                    )}
                    {p.mechanism === 'DISTRIBUSI_LANGSUNG' && p.status === 'Aktif' && (
                      <button
                        type="button"
                        disabled={busy || quotaFull}
                        onClick={() => setConfirmDialog({ kind: 'distribute', program: p })}
                        className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-indigo-600 px-3.5 py-2 font-bold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Send className="h-3.5 w-3.5" /> {quotaFull ? 'Kuota Penuh' : 'Distribusi Massal'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {progModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
            onClick={(e) => {
              if (e.target === e.currentTarget) closeProgModal();
            }}
          >
            <div
              ref={progModalRef}
              role="dialog"
              aria-modal="true"
              aria-labelledby="koperasi-prog-modal-title"
              className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <h3 id="koperasi-prog-modal-title" className="text-sm font-bold text-slate-900">
                  Buat Program Promo Voucher
                </h3>
                <button
                  type="button"
                  onClick={closeProgModal}
                  disabled={busy}
                  aria-label="Tutup modal"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="overflow-y-auto px-5 py-4 space-y-3">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Nama Program Promo</label>
                  <input
                    value={progForm.name}
                    onChange={(e) => setProgForm({ ...progForm, name: e.target.value })}
                    placeholder="Contoh: Promo Akhir Semester"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">Mekanisme</label>
                    <select
                      value={progForm.mechanism}
                      onChange={(e) => setProgForm({ ...progForm, mechanism: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    >
                      <option value="KLAIM_MANDIRI">Klaim Mandiri</option>
                      <option value="DISTRIBUSI_LANGSUNG">Distribusi Langsung</option>
                      <option value="EVENT_OTOMATIS">Event Otomatis</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">Jenis Voucher</label>
                    <select
                      value={progForm.voucherType}
                      onChange={(e) => setProgForm({ ...progForm, voucherType: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    >
                      <option value="DISKON">Diskon Pembelian</option>
                      <option value="DISKON_ANGSURAN">Diskon Angsuran</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">Nilai Voucher (Rp)</label>
                    <input
                      type="number"
                      min={1000}
                      value={progForm.voucherValue}
                      onChange={(e) => setProgForm({ ...progForm, voucherValue: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">Kuota Total (0 = ∞)</label>
                    <input
                      type="number"
                      min={0}
                      value={progForm.quotaTotal}
                      onChange={(e) => setProgForm({ ...progForm, quotaTotal: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">Min. Belanja (Rp)</label>
                    <input
                      type="number"
                      min={0}
                      value={progForm.minPurchase}
                      onChange={(e) => setProgForm({ ...progForm, minPurchase: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">Masa Aktif (Hari)</label>
                    <input
                      type="number"
                      min={1}
                      value={progForm.validityDays}
                      onChange={(e) => setProgForm({ ...progForm, validityDays: Number(e.target.value) })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">Tanggal Mulai</label>
                    <input
                      type="date"
                      value={progForm.startDate}
                      onChange={(e) => setProgForm({ ...progForm, startDate: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-semibold text-slate-700">Tanggal Berakhir</label>
                    <input
                      type="date"
                      value={progForm.endDate}
                      onChange={(e) => setProgForm({ ...progForm, endDate: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">
                    Syarat &amp; Ketentuan (Opsional)
                  </label>
                  <textarea
                    rows={2}
                    value={progForm.termsText}
                    onChange={(e) => setProgForm({ ...progForm, termsText: e.target.value })}
                    placeholder="Contoh: Berlaku untuk transaksi di kantin/koperasi."
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                {progDateInvalid && (
                  <p className="text-[11px] font-semibold text-rose-600">
                    Tanggal berakhir tidak boleh lebih awal dari tanggal mulai.
                  </p>
                )}
                {progForm.voucherValue < 1000 && (
                  <p className="text-[11px] font-semibold text-rose-600">
                    Nilai voucher minimal Rp 1.000.
                  </p>
                )}
              </div>
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={closeProgModal}
                  disabled={busy}
                  className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy || progInvalid}
                  onClick={() => void saveProgram()}
                  className="min-h-[42px] rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {busy ? 'Menyimpan...' : 'Buat Program'}
                </button>
              </div>
            </div>
          </div>
        )}

        {renderConfirmModal()}
      </div>
    );
  }

  // ==================== ADMIN MANAJEMEN VOUCHER ====================
  const adminQuery = voucherQuery.trim().toLowerCase();
  const filteredAdminVouchers = vouchers.filter((v) => {
    if (adminVoucherStatusFilter !== 'ALL' && v.status !== adminVoucherStatusFilter) return false;
    if (adminQuery) {
      const hay = `${v.code} ${v.scope} ${v.voucher_type} ${v.source || ''}`.toLowerCase();
      if (!hay.includes(adminQuery)) return false;
    }
    return true;
  });

  const adminVoucherBadge = (status: string) => {
    if (status === 'Aktif') return 'bg-emerald-50 text-emerald-700';
    if (status === 'Terpakai') return 'bg-sky-50 text-sky-700';
    if (status === 'Dibatalkan') return 'bg-rose-50 text-rose-700';
    return 'bg-slate-100 text-slate-600';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Manajemen Voucher Koperasi</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {loading
              ? 'Memuat daftar voucher...'
              : `${filteredAdminVouchers.length} dari ${vouchers.length} voucher ditampilkan`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setIssueForm(createInitialIssueForm());
              setIssueModal(true);
            }}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
          >
            <Ticket className="h-4 w-4" /> Terbitkan Voucher Manual
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={voucherQuery}
            onChange={(e) => setVoucherQuery(e.target.value)}
            placeholder="Cari kode, scope, atau sumber voucher..."
            aria-label="Cari voucher admin"
            className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>
        <select
          value={adminVoucherStatusFilter}
          onChange={(e) => setAdminVoucherStatusFilter(e.target.value)}
          aria-label="Filter status voucher admin"
          className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
        >
          <option value="ALL">Semua Status</option>
          <option value="Aktif">Aktif</option>
          <option value="Terpakai">Terpakai</option>
          <option value="Kedaluwarsa">Kedaluwarsa</option>
          <option value="Dibatalkan">Dibatalkan</option>
        </select>
        {(voucherQuery.trim() || adminVoucherStatusFilter !== 'ALL') && (
          <button
            type="button"
            onClick={() => {
              setVoucherQuery('');
              setAdminVoucherStatusFilter('ALL');
            }}
            className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100"
          >
            Reset Filter
          </button>
        )}
      </div>

      {renderErrorBanner()}

      {loading ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map((idx) => (
            <div key={idx} className="h-16 animate-pulse rounded-2xl border border-slate-200 bg-white p-4" />
          ))}
        </div>
      ) : filteredAdminVouchers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Ticket className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 font-semibold text-slate-700">
            {voucherQuery.trim() || adminVoucherStatusFilter !== 'ALL'
              ? 'Tidak ada voucher yang cocok dengan filter.'
              : 'Belum ada voucher yang diterbitkan'}
          </p>
        </div>
      ) : (
        <>
          {/* Mobile Cards */}
          <div className="space-y-3 md:hidden">
            {filteredAdminVouchers.map((v) => (
              <div key={v.id} className="rounded-2xl border border-slate-200 bg-white p-4 text-xs space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="break-all font-mono text-sm font-bold text-slate-900">{v.code}</p>
                    <p className="text-[11px] text-slate-500">
                      {v.voucher_type} ({v.scope}) • Exp {formatDateSafe(v.expires_at)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-bold ${adminVoucherBadge(v.status)}`}
                  >
                    {v.status}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span className="font-bold text-emerald-700">{fmtRp(v.value)}</span>
                  <span>
                    Dipakai {v.used_count} / {v.max_total_uses}
                  </span>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void copyCode(v.code)}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200 bg-slate-50 py-2 font-semibold text-slate-700 transition hover:bg-slate-100"
                  >
                    <Copy className="h-3.5 w-3.5" /> Salin
                  </button>
                  {v.status === 'Aktif' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setCancelTarget(v);
                        setCancelReason('');
                      }}
                      className="min-h-[40px] flex-1 rounded-xl border border-rose-200 bg-rose-50 py-2 font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                    >
                      Batalkan
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white md:block">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Kode</th>
                  <th className="px-4 py-3">Tipe / Scope</th>
                  <th className="px-4 py-3">Nilai</th>
                  <th className="px-4 py-3">Pemakaian</th>
                  <th className="px-4 py-3">Kedaluwarsa</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAdminVouchers.map((v) => (
                  <tr key={v.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 font-mono font-bold text-slate-900">{v.code}</td>
                    <td className="px-4 py-3">
                      {v.voucher_type} ({v.scope})
                    </td>
                    <td className="px-4 py-3 font-bold text-emerald-700">{fmtRp(v.value)}</td>
                    <td className="px-4 py-3">
                      {v.used_count} / {v.max_total_uses}
                    </td>
                    <td className="px-4 py-3 text-slate-500">{formatDateSafe(v.expires_at)}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-bold ${adminVoucherBadge(v.status)}`}
                      >
                        {v.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => void copyCode(v.code)}
                        className="font-semibold text-slate-600 hover:text-slate-900 hover:underline"
                      >
                        Salin
                      </button>
                      {v.status === 'Aktif' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setCancelTarget(v);
                            setCancelReason('');
                          }}
                          className="font-semibold text-rose-600 hover:underline disabled:opacity-50"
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
        </>
      )}

      {issueModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeIssueModal();
          }}
        >
          <div
            ref={issueModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-issue-modal-title"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-issue-modal-title" className="text-sm font-bold text-slate-900">
                Terbitkan Voucher Manual
              </h3>
              <button
                type="button"
                onClick={closeIssueModal}
                disabled={busy}
                aria-label="Tutup modal"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="overflow-y-auto px-5 py-4 space-y-3">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Cakupan</label>
                  <select
                    value={issueForm.scope}
                    onChange={(e) =>
                      setIssueForm({ ...issueForm, scope: e.target.value as 'PERSONAL' | 'BERSAMA' })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="BERSAMA">BERSAMA (Semua Anggota)</option>
                    <option value="PERSONAL">PERSONAL (1 Anggota)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Jenis Voucher</label>
                  <select
                    value={issueForm.voucherType}
                    onChange={(e) =>
                      setIssueForm({
                        ...issueForm,
                        voucherType: e.target.value as 'DISKON' | 'DISKON_ANGSURAN',
                      })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="DISKON">DISKON PEMBELIAN</option>
                    <option value="DISKON_ANGSURAN">DISKON ANGSURAN</option>
                  </select>
                </div>
              </div>

              {issueForm.scope === 'PERSONAL' && (
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">ID Anggota Penerima (UUID)</label>
                  <input
                    value={issueForm.memberId}
                    onChange={(e) => setIssueForm({ ...issueForm, memberId: e.target.value })}
                    placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Kode Kustom (Opsional)
                </label>
                <input
                  value={issueForm.customCode}
                  onChange={(e) => setIssueForm({ ...issueForm, customCode: e.target.value.toUpperCase() })}
                  placeholder="Kosongkan untuk generate otomatis"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Nilai (Rp)</label>
                  <input
                    type="number"
                    min={1000}
                    value={issueForm.value}
                    onChange={(e) => setIssueForm({ ...issueForm, value: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Min. Belanja (Rp)</label>
                  <input
                    type="number"
                    min={0}
                    value={issueForm.minPurchase}
                    onChange={(e) => setIssueForm({ ...issueForm, minPurchase: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Kuota Pemakaian</label>
                  <input
                    type="number"
                    min={1}
                    value={issueForm.maxTotalUses}
                    onChange={(e) => setIssueForm({ ...issueForm, maxTotalUses: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Masa Aktif (Hari)</label>
                  <input
                    type="number"
                    min={1}
                    value={issueForm.validityDays}
                    onChange={(e) => setIssueForm({ ...issueForm, validityDays: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Syarat &amp; Ketentuan (Opsional)
                </label>
                <textarea
                  rows={2}
                  value={issueForm.termsText}
                  onChange={(e) => setIssueForm({ ...issueForm, termsText: e.target.value })}
                  placeholder="Catatan penggunaan voucher"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeIssueModal}
                disabled={busy}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void issueManual()}
                className="min-h-[42px] rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-60"
              >
                {busy ? 'Menerbitkan...' : 'Terbitkan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {cancelTarget && (
        <div
          className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCancelModal();
          }}
        >
          <div
            ref={cancelModalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-cancel-voucher-title"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-cancel-voucher-title" className="text-sm font-bold text-slate-900">
                Batalkan Voucher {cancelTarget.code}
              </h3>
              <button
                type="button"
                onClick={closeCancelModal}
                disabled={busy}
                aria-label="Tutup modal"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-y-auto px-5 py-4 space-y-2.5">
              <p className="text-slate-600">
                Voucher yang dibatalkan tidak dapat digunakan lagi oleh anggota. Masukkan alasan pembatalan:
              </p>
              <textarea
                rows={3}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Minimal 3 karakter (contoh: Kesalahan input nominal)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeCancelModal}
                disabled={busy}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || cancelReason.trim().length < 3}
                onClick={() => void executeCancelVoucher()}
                className="min-h-[42px] rounded-xl bg-rose-600 px-5 py-2 font-bold text-white transition hover:bg-rose-700 disabled:opacity-50"
              >
                {busy ? 'Membatalkan...' : 'Konfirmasi Batalkan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
