'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type { KoperasiPaymentMethod } from '@/lib/koperasi/payment-calc';
import type {
  KoperasiDocumentVerificationRecord,
  KoperasiSignatoryOption,
} from '@/lib/koperasi/types';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { KoperasiPaymentProofLink } from '@/components/koperasi/KoperasiLightboxImage';
import {
  KoperasiTteModal,
  type KoperasiTteSubmitPayload,
} from '@/components/koperasi/KoperasiTteModal';
import { KoperasiRevokeDocModal } from '@/components/koperasi/KoperasiRevokeDocModal';

interface InstallmentRow {
  id: string;
  installment_code: string;
  member_name: string;
  member_code: string;
  product_name_snapshot: string;
  cash_price: number;
  tenor_months: number;
  monthly_amount: number;
  total_amount: number;
  status: string;
  applicant_notes: string;
  admin_notes: string;
  agreement_pdf_url: string | null;
  created_at: string;
}

interface ScheduleRow {
  id: string;
  installment_number: number;
  due_date: string;
  base_amount: number;
  grand_total: number;
  payment_method: string | null;
  status: string;
  payment_proof_url: string | null;
}

type ActionDialogState =
  | { kind: 'APPROVE'; inst: InstallmentRow }
  | { kind: 'REJECT'; inst: InstallmentRow }
  | { kind: 'CANCEL'; inst: InstallmentRow }
  | { kind: 'ADMIN_DIRECT_PAY'; sched: ScheduleRow }
  | null;

const ALLOWED_PROOF_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const MAX_PROOF_BYTES = 5 * 1024 * 1024;

function fmtRp(n: number): string {
  return `Rp ${Number(Number.isFinite(n) ? n : 0).toLocaleString('id-ID')}`;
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

function getInstStatusBadgeClass(status: string): string {
  if (status === 'Lunas') return 'bg-emerald-100 text-emerald-800';
  if (status === 'Berjalan') return 'bg-indigo-100 text-indigo-800';
  if (status === 'Pending') return 'bg-amber-100 text-amber-800';
  return 'bg-rose-100 text-rose-700';
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function InstallmentsSection({
  isAdminMode,
  onToast,
}: {
  isAdminMode: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<InstallmentRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  // Modal 1: Detail Jadwal Angsuran
  const [detail, setDetail] = useState<{
    installment: InstallmentRow;
    agreementDocument: KoperasiDocumentVerificationRecord | null;
    schedules: ScheduleRow[];
  } | null>(null);

  // Modal TTE & Revoke Surat Perjanjian Cicilan
  const [signatories, setSignatories] = useState<KoperasiSignatoryOption[]>([]);
  const [hasPassphrase, setHasPassphrase] = useState(false);
  const [tteModalOpen, setTteModalOpen] = useState(false);
  const [revokeModalOpen, setRevokeModalOpen] = useState(false);
  const [docActionBusy, setDocActionBusy] = useState(false);

  // Modal 2 (Nested): Bayar Angsuran (Anggota)
  const [payingSched, setPayingSched] = useState<ScheduleRow | null>(null);
  const [payMethod, setPayMethod] = useState<KoperasiPaymentMethod>('TUNAI');
  const [proofKey, setProofKey] = useState<string | null>(null);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  // Modal 3 (Nested/Top): Konfirmasi & Input Aksi (pengganti window.prompt / window.confirm)
  const [actionDialog, setActionDialog] = useState<ActionDialogState>(null);
  const [dialogInput, setDialogInput] = useState('');
  const [dialogError, setDialogError] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);

  const detailModalRef = useRef<HTMLDivElement | null>(null);
  const payModalRef = useRef<HTMLDivElement | null>(null);
  const actionModalRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const busyRef = useRef(false);
  const uploadingRef = useRef(false);

  // Focus trap selalu aktif pada modal paling atas
  useFocusTrap(
    detailModalRef,
    Boolean(detail) && !payingSched && !actionDialog && !tteModalOpen && !revokeModalOpen
  );
  useFocusTrap(payModalRef, Boolean(payingSched) && !actionDialog);
  useFocusTrap(actionModalRef, Boolean(actionDialog));

  const closeActionDialog = useCallback((force = false) => {
    if (!force && busyRef.current) return;
    setActionDialog(null);
    setDialogInput('');
    setDialogError(null);
  }, []);

  const closePayModal = useCallback((force = false) => {
    if (!force && (busyRef.current || uploadingRef.current)) return;
    setPayingSched(null);
    setPayMethod('TUNAI');
    setProofKey(null);
    setProofUrl(null);
  }, []);

  const closeDetailModal = useCallback(
    (force = false) => {
      if (!force && (busyRef.current || uploadingRef.current)) return;
      closeActionDialog(true);
      closePayModal(true);
      setDetail(null);
    },
    [closeActionDialog, closePayModal]
  );

  // Unified body scroll lock untuk seluruh modal
  const anyModalOpen = Boolean(detail || payingSched || actionDialog);
  useEffect(() => {
    if (!anyModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [anyModalOpen]);

  // Prioritas Escape untuk nested modal (ActionDialog -> PayModal -> DetailModal)
  useEffect(() => {
    if (!anyModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (busyRef.current || uploadingRef.current) return;
      e.preventDefault();
      if (actionDialog) {
        closeActionDialog();
      } else if (payingSched) {
        closePayModal();
      } else if (detail) {
        closeDetailModal();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [anyModalOpen, actionDialog, payingSched, detail, closeActionDialog, closePayModal, closeDetailModal]);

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

  const fetchInstallments = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++loadSeqRef.current;

    try {
      const qs = isAdminMode ? '?scope=all' : '';
      const res = await fetch(`/api/koperasi/installments${qs}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (reqId !== loadSeqRef.current) return;
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ installments?: InstallmentRow[]; error?: string }>(res);
      if (reqId !== loadSeqRef.current) return;

      if (!res.ok || !data) {
        setLoadError(data?.error || 'Gagal memuat data cicilan.');
        return;
      }

      setRows(Array.isArray(data.installments) ? data.installments : []);
      setLoadError(null);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (reqId !== loadSeqRef.current) return;
      setLoadError('Gagal terhubung ke server saat memuat data cicilan.');
    } finally {
      if (reqId === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isAdminMode, handleAuthExpired]);

  const handleRefresh = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    void fetchInstallments();
  }, [fetchInstallments]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchInstallments();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [fetchInstallments]);

  const openSchedule = async (id: string) => {
    if (openingId) return;
    setOpeningId(id);
    try {
      const res = await fetch(`/api/koperasi/installments?id=${encodeURIComponent(id)}`, {
        cache: 'no-store',
      });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{
        installment?: InstallmentRow;
        agreementDocument?: KoperasiDocumentVerificationRecord | null;
        schedules?: ScheduleRow[];
        error?: string;
      }>(res);
      if (!res.ok || !data?.installment) {
        onToast(data?.error || 'Gagal memuat jadwal angsuran.', 'error');
        return;
      }
      setDetail({
        installment: data.installment,
        agreementDocument: data.agreementDocument ?? null,
        schedules: Array.isArray(data.schedules) ? data.schedules : [],
      });
    } catch {
      onToast('Gagal terhubung ke server saat memuat jadwal angsuran.', 'error');
    } finally {
      setOpeningId(null);
    }
  };

  const openAgreementTteModal = async () => {
    if (!detail?.agreementDocument || docActionBusy) return;
    if (signatories.length === 0) {
      try {
        const res = await fetch('/api/koperasi/documents?docType=KOPERASI_PERJANJIAN&meta=1', {
          cache: 'no-store',
        });
        if (handleAuthExpired(res.status)) return;
        const d = await parseJsonSafe<{
          signatories?: KoperasiSignatoryOption[];
          capabilities?: { hasPassphrase?: boolean };
        }>(res);
        if (d?.signatories) setSignatories(d.signatories);
        if (d?.capabilities) setHasPassphrase(Boolean(d.capabilities.hasPassphrase));
      } catch {
        // Tetap buka modal dengan opsi input manual
      }
    }
    setTteModalOpen(true);
  };

  const handleSignAgreementTte = async (payload: KoperasiTteSubmitPayload) => {
    if (!detail?.agreementDocument || docActionBusy) return;
    setDocActionBusy(true);
    try {
      const res = await fetch('/api/koperasi/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SIGN_TTE',
          documentId: detail.agreementDocument.id,
          ...payload,
        }),
      });
      if (handleAuthExpired(res.status)) return;
      const d = await parseJsonSafe<{
        document?: KoperasiDocumentVerificationRecord;
        message?: string;
        error?: string;
      }>(res);
      if (!res.ok || !d?.document) {
        onToast(d?.error || 'Gagal membubuhkan TTE pada surat perjanjian.', 'error');
        return;
      }
      onToast(d.message || 'TTE berhasil dibubuhkan.', 'success');
      setTteModalOpen(false);
      await openSchedule(detail.installment.id);
    } catch {
      onToast('Gagal terhubung ke server saat membubuhkan TTE.', 'error');
    } finally {
      setDocActionBusy(false);
    }
  };

  const handleRevokeAgreementDoc = async (reason: string) => {
    if (!detail?.agreementDocument || docActionBusy) return;
    setDocActionBusy(true);
    try {
      const res = await fetch('/api/koperasi/documents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REVOKE',
          documentId: detail.agreementDocument.id,
          reason,
        }),
      });
      if (handleAuthExpired(res.status)) return;
      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal mencabut dokumen perjanjian.', 'error');
        return;
      }
      onToast(d?.message || 'Dokumen perjanjian berhasil dicabut.', 'success');
      setRevokeModalOpen(false);
      await openSchedule(detail.installment.id);
    } catch {
      onToast('Gagal terhubung ke server saat mencabut dokumen.', 'error');
    } finally {
      setDocActionBusy(false);
    }
  };

  const executeActionDialog = async () => {
    if (!actionDialog || busyRef.current) return;

    const trimmed = dialogInput.trim();
    if (actionDialog.kind === 'CANCEL' && trimmed.length < 5) {
      setDialogError('Alasan pembatalan minimal 5 karakter.');
      return;
    }
    if (
      (actionDialog.kind === 'APPROVE' ||
        actionDialog.kind === 'REJECT' ||
        actionDialog.kind === 'ADMIN_DIRECT_PAY') &&
      !isAdminMode
    ) {
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setDialogError(null);

    try {
      let payload: Record<string, unknown>;
      if (actionDialog.kind === 'APPROVE') {
        payload = { action: 'APPROVE', id: actionDialog.inst.id, adminNotes: trimmed };
      } else if (actionDialog.kind === 'REJECT') {
        payload = { action: 'REJECT_APPLICATION', id: actionDialog.inst.id, adminNotes: trimmed };
      } else if (actionDialog.kind === 'CANCEL') {
        payload = { action: 'CANCEL', id: actionDialog.inst.id, reason: trimmed };
      } else {
        payload = { action: 'ADMIN_DIRECT_PAY', scheduleId: actionDialog.sched.id };
      }

      const res = await fetch('/api/koperasi/installments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !data) {
        setDialogError(data?.error || 'Gagal memproses aksi cicilan.');
        return;
      }

      onToast(data.message || 'Aksi cicilan berhasil diproses.', 'success');
      const shouldReloadDetailId =
        actionDialog.kind === 'ADMIN_DIRECT_PAY' && detail ? detail.installment.id : null;
      closeActionDialog(true);
      if (shouldReloadDetailId) {
        void openSchedule(shouldReloadDetailId);
      }
      handleRefresh();
    } catch {
      setDialogError('Gagal terhubung ke server. Silakan coba lagi.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const handleGeneratePdf = async (instId: string) => {
    if (!isAdminMode || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/installments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'GENERATE_AGREEMENT', id: instId }),
      });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !data) {
        onToast(data?.error || 'Gagal membuat PDF perjanjian.', 'error');
        return;
      }
      onToast(data.message || 'PDF perjanjian berhasil dibuat.', 'success');
      void openSchedule(instId);
    } catch {
      onToast('Gagal terhubung ke server saat membuat PDF perjanjian.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const uploadProof = async (file: File) => {
    if (uploadingRef.current) return;
    if (file.size <= 0) {
      onToast('File bukti pembayaran tidak boleh kosong.', 'error');
      return;
    }
    if (!ALLOWED_PROOF_TYPES.has(file.type)) {
      onToast('Bukti bayar harus berformat JPG, PNG, WebP, atau PDF.', 'error');
      return;
    }
    if (file.size > MAX_PROOF_BYTES) {
      onToast('Ukuran file bukti bayar maksimal 5 MB.', 'error');
      return;
    }

    uploadingRef.current = true;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/koperasi/cart-checkout', { method: 'POST', body: fd });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{
        ok?: boolean;
        proofKey?: string;
        proofUrl?: string;
        error?: string;
      }>(res);
      if (!res.ok || !data?.proofKey) {
        onToast(data?.error || 'Upload bukti gagal.', 'error');
        return;
      }
      setProofKey(data.proofKey);
      setProofUrl(data.proofUrl || null);
      onToast('Bukti bayar angsuran terunggah.', 'success');
    } catch {
      onToast('Gagal terhubung ke server saat mengunggah bukti.', 'error');
    } finally {
      uploadingRef.current = false;
      setUploading(false);
    }
  };

  const submitPaySchedule = async () => {
    if (!payingSched || !detail || busyRef.current || uploadingRef.current) return;
    if ((payMethod === 'QRIS' || payMethod === 'TRANSFER_BANK') && !proofKey) {
      onToast('Bukti pembayaran QRIS / Transfer Bank wajib diunggah.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/installments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'PAY_SCHEDULE',
          scheduleId: payingSched.id,
          paymentMethod: payMethod,
          paymentProofKey: proofKey,
        }),
      });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !data) {
        onToast(data?.error || 'Pembayaran angsuran gagal.', 'error');
        return;
      }
      onToast(data.message || 'Pembayaran angsuran berhasil dikirim.', 'success');
      const instId = detail.installment.id;
      closePayModal(true);
      void openSchedule(instId);
      handleRefresh();
    } catch {
      onToast('Gagal terhubung ke server saat memproses pembayaran angsuran.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const counts = useMemo(
    () => ({
      Pending: rows.filter((r) => r.status === 'Pending').length,
      Berjalan: rows.filter((r) => r.status === 'Berjalan').length,
      Lunas: rows.filter((r) => r.status === 'Lunas').length,
      Lainnya: rows.filter((r) => r.status === 'Ditolak' || r.status === 'Dibatalkan').length,
    }),
    [rows]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === 'LAINNYA') {
        if (r.status !== 'Ditolak' && r.status !== 'Dibatalkan') return false;
      } else if (statusFilter !== 'ALL' && r.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${r.installment_code} ${r.product_name_snapshot} ${r.member_name} ${r.member_code}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, statusFilter, searchQuery]);

  const hasFilter = statusFilter !== 'ALL' || Boolean(searchQuery.trim());

  return (
    <div className="min-w-0 space-y-4">
      {/* KPI Filter Cards */}
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-5">
        {[
          { key: 'ALL', label: 'Semua', val: rows.length },
          { key: 'Pending', label: 'Pending', val: counts.Pending },
          { key: 'Berjalan', label: 'Berjalan', val: counts.Berjalan },
          { key: 'Lunas', label: 'Lunas', val: counts.Lunas },
          { key: 'LAINNYA', label: 'Ditolak / Batal', val: counts.Lainnya },
        ].map((k) => (
          <button
            key={k.key}
            type="button"
            onClick={() => setStatusFilter(k.key)}
            className={`rounded-2xl border p-4 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              statusFilter === k.key
                ? 'border-emerald-600 bg-emerald-50 shadow-2xs'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <p className="text-xs text-slate-500 truncate">{k.label}</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-0.5">{k.val}</p>
          </button>
        ))}
      </div>

      {/* Pencarian & Refresh */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
        <div className="relative flex-1 sm:max-w-sm">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isAdminMode ? 'Cari kode cicilan / produk / pemohon...' : 'Cari kode cicilan / produk...'}
            aria-label="Cari cicilan"
            className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Bersihkan pencarian cicilan"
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

      {/* Daftar Cicilan */}
      <div className="space-y-3">
        {loading && rows.length === 0 ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200/80" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <CreditCard className="mx-auto h-9 w-9 text-slate-300" aria-hidden="true" />
            <p className="mt-2.5 text-sm font-bold text-slate-800">Belum ada data cicilan</p>
            <p className="mt-1 text-xs text-slate-500">
              {hasFilter
                ? 'Coba ubah filter status atau kata kunci pencarian.'
                : isAdminMode
                  ? 'Pengajuan cicilan anggota akan muncul di sini.'
                  : 'Anda dapat mengajukan cicilan 0% langsung dari Katalog Produk Koperasi.'}
            </p>
            {hasFilter ? (
              <button
                type="button"
                onClick={() => {
                  setStatusFilter('ALL');
                  setSearchQuery('');
                }}
                className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset Filter
              </button>
            ) : !isAdminMode ? (
              <Link
                href="/koperasi#produk"
                className="mt-4 inline-flex min-h-[42px] items-center justify-center rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
              >
                Lihat Produk Cicilan 0%
              </Link>
            ) : null}
          </div>
        ) : (
          filtered.map((inst) => (
            <div
              key={inst.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-mono font-bold text-indigo-700 break-all">
                    {inst.installment_code}
                  </p>
                  <span
                    className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${getInstStatusBadgeClass(
                      inst.status
                    )}`}
                  >
                    {inst.status}
                  </span>
                </div>
                <p className="font-bold text-slate-900 break-words">{inst.product_name_snapshot}</p>
                {isAdminMode && (
                  <p className="text-xs text-slate-600 break-words">
                    Pemohon: <b>{inst.member_name}</b> ({inst.member_code})
                  </p>
                )}
                <p className="text-xs text-slate-500">
                  Tenor {inst.tenor_months} bulan × <b>{fmtRp(inst.monthly_amount)}/bln</b> (Total{' '}
                  {fmtRp(inst.total_amount)})
                </p>
                {inst.applicant_notes && (
                  <p className="text-[11px] text-slate-500 break-words">
                    Catatan pemohon: {inst.applicant_notes}
                  </p>
                )}
                {inst.admin_notes && (
                  <p className="text-[11px] text-indigo-700 break-words">
                    Catatan admin: {inst.admin_notes}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2 shrink-0">
                {isAdminMode && inst.status === 'Pending' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setDialogInput('');
                        setDialogError(null);
                        setActionDialog({ kind: 'APPROVE', inst });
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Setujui</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setDialogInput('');
                        setDialogError(null);
                        setActionDialog({ kind: 'REJECT', inst });
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition"
                    >
                      <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Tolak</span>
                    </button>
                  </>
                )}
                {(inst.status === 'Berjalan' || inst.status === 'Lunas') && (
                  <button
                    type="button"
                    disabled={openingId === inst.id}
                    onClick={() => void openSchedule(inst.id)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-60 transition"
                  >
                    {openingId === inst.id ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
                    ) : (
                      <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <span>Jadwal Angsuran</span>
                  </button>
                )}
                {inst.status === 'Pending' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setDialogInput('');
                      setDialogError(null);
                      setActionDialog({ kind: 'CANCEL', inst });
                    }}
                    className="inline-flex min-h-[40px] items-center rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
                  >
                    Batalkan
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal 1: Jadwal Angsuran & Surat Perjanjian PDF (z-[60]) */}
      {detail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-schedule-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetailModal();
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/55 backdrop-blur-[1px] p-3 sm:p-4"
        >
          <div
            ref={detailModalRef}
            className="flex flex-col w-full max-w-2xl max-h-[90dvh] overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 text-sm"
          >
            {/* Header Tetap */}
            <div className="flex items-start justify-between gap-3 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h3
                  id="koperasi-schedule-modal-title"
                  className="font-bold text-slate-900 break-words"
                >
                  Jadwal Angsuran — {detail.installment.installment_code}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 break-words">
                  {detail.installment.product_name_snapshot}
                </p>
              </div>
              <button
                type="button"
                data-autofocus="true"
                disabled={busy || uploading}
                onClick={() => closeDetailModal()}
                aria-label="Tutup jadwal angsuran"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40 shrink-0 transition"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Konten Scrollable */}
            <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-4">
              {/* Surat Perjanjian Cicilan PDF + Verifikasi QR & TTE */}
              {(() => {
                const docRec = detail.agreementDocument;
                const isSigned = docRec?.status === 'SIGNED';
                const isRevoked = docRec?.status === 'REVOKED';
                const isIssued = docRec?.status === 'ISSUED';
                return (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-800">
                          <FileText className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                          <span>Surat Perjanjian Cicilan 0% (PDF)</span>
                          {isSigned && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              <ShieldCheck className="h-3 w-3" /> Sudah TTE Resmi
                            </span>
                          )}
                          {isIssued && (
                            <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                              Menunggu TTE Pengurus
                            </span>
                          )}
                          {isRevoked && (
                            <span className="inline-flex items-center rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800">
                              Dicabut (Revoked)
                            </span>
                          )}
                        </div>
                        {docRec && (
                          <p className="text-[11px] text-slate-500 font-mono">
                            Ref: {docRec.reference_code}
                            {isSigned && docRec.signatory_name
                              ? ` • TTE: ${docRec.signatory_name} (${docRec.signatory_title || 'Pengurus'})`
                              : ''}
                            {isRevoked && docRec.revocation_reason
                              ? ` • Alasan: ${docRec.revocation_reason}`
                              : ''}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {detail.installment.agreement_pdf_url && (
                          <a
                            href={detail.installment.agreement_pdf_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 font-bold text-white hover:bg-emerald-700 transition"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Buka PDF</span>
                          </a>
                        )}
                        {isAdminMode && isIssued && (
                          <button
                            type="button"
                            disabled={busy || docActionBusy}
                            onClick={() => void openAgreementTteModal()}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 font-bold text-white hover:bg-indigo-700 disabled:opacity-50 transition"
                          >
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Bubuhi TTE</span>
                          </button>
                        )}
                        {isAdminMode && docRec && !isRevoked && (
                          <button
                            type="button"
                            disabled={busy || docActionBusy}
                            onClick={() => setRevokeModalOpen(true)}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition"
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Cabut / Revoke</span>
                          </button>
                        )}
                        {isAdminMode && (
                          <button
                            type="button"
                            disabled={busy || docActionBusy || isSigned}
                            title={
                              isSigned
                                ? 'Cabut (Revoke) dokumen TTE terlebih dahulu untuk men-generate ulang PDF'
                                : undefined
                            }
                            onClick={() => void handleGeneratePdf(detail.installment.id)}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 transition"
                          >
                            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                            <span>
                              {detail.installment.agreement_pdf_url
                                ? 'Generate Ulang PDF'
                                : 'Generate PDF'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="divide-y divide-slate-100 text-xs">
                {detail.schedules.map((s) => (
                  <div
                    key={s.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900">
                        Bulan ke-{s.installment_number} • {fmtRp(s.base_amount)}
                      </p>
                      <p className="text-slate-500 mt-0.5">
                        Jatuh tempo: {formatDateSafe(s.due_date)}
                        {s.payment_method ? ` • ${s.payment_method.replace(/_/g, ' ')}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-bold ${
                          s.status === 'Lunas'
                            ? 'bg-emerald-100 text-emerald-800'
                            : s.status === 'Menunggu Verifikasi'
                              ? 'bg-amber-100 text-amber-800'
                              : s.status === 'Terlambat'
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {s.status}
                      </span>
                      {!isAdminMode &&
                        (s.status === 'Belum Lunas' || s.status === 'Terlambat') && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayingSched(s);
                              setPayMethod('TUNAI');
                              setProofKey(null);
                              setProofUrl(null);
                            }}
                            className="min-h-[38px] rounded-xl bg-emerald-600 px-3.5 py-1.5 font-bold text-white hover:bg-emerald-700 transition"
                          >
                            Bayar
                          </button>
                        )}
                      {s.payment_proof_url && (
                        <KoperasiPaymentProofLink
                          url={s.payment_proof_url}
                          title={`Bukti Angsuran ${detail.installment.installment_code} (Bulan ke-${s.installment_number})`}
                          subtitle={`${detail.installment.member_name} • ${fmtRp(s.grand_total)}`}
                          badge={(s.payment_method || 'TUNAI').replace(/_/g, ' ')}
                          label="Bukti"
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 transition"
                        />
                      )}
                      {isAdminMode && s.status !== 'Lunas' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setDialogInput('');
                            setDialogError(null);
                            setActionDialog({ kind: 'ADMIN_DIRECT_PAY', sched: s });
                          }}
                          className="min-h-[38px] rounded-xl bg-slate-900 px-3.5 py-1.5 font-bold text-white hover:bg-slate-800 disabled:opacity-50 transition"
                        >
                          Bayar Langsung
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Footer Tetap */}
            <div className="flex justify-end px-5 py-3.5 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={busy || uploading}
                onClick={() => closeDetailModal()}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2 (Nested): Bayar Angsuran (Anggota — 4 Metode) (z-[65]) */}
      {payingSched && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-pay-sched-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closePayModal();
          }}
          className="fixed inset-0 z-[65] flex items-center justify-center bg-slate-900/65 backdrop-blur-[1px] p-3 sm:p-4"
        >
          <div
            ref={payModalRef}
            className="flex flex-col w-full max-w-md max-h-[90dvh] overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl border border-slate-200 text-sm"
          >
            <div className="flex items-center justify-between gap-2 px-5 py-4 border-b border-slate-100 shrink-0">
              <h4 id="koperasi-pay-sched-title" className="font-bold text-slate-900">
                Bayar Angsuran Bulan ke-{payingSched.installment_number}
              </h4>
              <button
                type="button"
                disabled={busy || uploading}
                onClick={() => closePayModal()}
                aria-label="Tutup modal pembayaran angsuran"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40 transition"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <p className="text-xs text-slate-600">
                Nominal angsuran: <b className="text-slate-900">{fmtRp(payingSched.base_amount)}</b>
              </p>

              <div>
                <label
                  htmlFor="koperasi-pay-sched-method"
                  className="block text-xs font-semibold text-slate-600 mb-1.5"
                >
                  Metode Pembayaran
                </label>
                <select
                  id="koperasi-pay-sched-method"
                  data-autofocus="true"
                  disabled={busy || uploading}
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as KoperasiPaymentMethod)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                >
                  <option value="TUNAI">Tunai ke Kasir</option>
                  <option value="QRIS">QRIS (tagihan ≤ Rp 500.000, +1%)</option>
                  <option value="TRANSFER_BANK">Transfer Bank (+Rp 2.500)</option>
                  <option value="SALDO_SUKARELA">
                    Potong Saldo Simpanan Sukarela (Langsung Lunas)
                  </option>
                </select>
              </div>

              {(payMethod === 'QRIS' || payMethod === 'TRANSFER_BANK') && (
                <div className="rounded-xl bg-slate-50 p-3.5 border border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-700">
                      {proofKey ? 'Bukti terunggah ✓' : 'Upload Bukti Bayar (Wajib)'}
                    </span>
                    <label
                      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-slate-800 transition ${
                        uploading || busy ? 'opacity-60 pointer-events-none' : 'cursor-pointer'
                      }`}
                    >
                      {uploading ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{uploading ? 'Mengunggah...' : proofKey ? 'Ganti File' : 'Pilih File'}</span>
                      <input
                        type="file"
                        disabled={uploading || busy}
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void uploadProof(f);
                        }}
                      />
                    </label>
                  </div>
                  {proofUrl && (
                    <KoperasiPaymentProofLink
                      url={proofUrl}
                      title={`Bukti Angsuran Bulan ke-${payingSched.installment_number}`}
                      subtitle={`Metode: ${payMethod.replace(/_/g, ' ')}`}
                      label="Lihat bukti terunggah"
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:underline"
                    />
                  )}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={busy || uploading}
                onClick={() => closePayModal()}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  uploading ||
                  ((payMethod === 'QRIS' || payMethod === 'TRANSFER_BANK') && !proofKey)
                }
                onClick={() => void submitPaySchedule()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>{busy ? 'Memproses...' : 'Kirim Pembayaran'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3 (Top): Konfirmasi & Catatan Aksi (pengganti prompt/confirm) (z-[70]) */}
      {actionDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-inst-action-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeActionDialog();
          }}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/65 backdrop-blur-[1px] p-3 sm:p-4"
        >
          <div
            ref={actionModalRef}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 text-slate-900 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <h4 id="koperasi-inst-action-title" className="text-sm font-bold text-slate-900">
                {actionDialog.kind === 'APPROVE' &&
                  `Setujui Cicilan ${actionDialog.inst.installment_code}?`}
                {actionDialog.kind === 'REJECT' &&
                  `Tolak Cicilan ${actionDialog.inst.installment_code}?`}
                {actionDialog.kind === 'CANCEL' &&
                  `Batalkan Cicilan ${actionDialog.inst.installment_code}?`}
                {actionDialog.kind === 'ADMIN_DIRECT_PAY' &&
                  `Tandai Angsuran Bulan ke-${actionDialog.sched.installment_number} Lunas?`}
              </h4>
              <button
                type="button"
                disabled={busy}
                onClick={() => closeActionDialog()}
                aria-label="Tutup dialog konfirmasi"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {actionDialog.kind === 'ADMIN_DIRECT_PAY' ? (
              <p className="text-xs text-slate-600 leading-relaxed">
                Angsuran bulan ke-{actionDialog.sched.installment_number} sebesar{' '}
                <b>{fmtRp(actionDialog.sched.base_amount)}</b> akan langsung ditandai <b>LUNAS</b>{' '}
                dan diperhitungkan dalam pelunasan cicilan.
              </p>
            ) : (
              <div>
                <label
                  htmlFor="koperasi-inst-action-input"
                  className="block text-xs font-semibold text-slate-700 mb-1.5"
                >
                  {actionDialog.kind === 'APPROVE'
                    ? 'Catatan Persetujuan (Opsional)'
                    : actionDialog.kind === 'REJECT'
                      ? 'Alasan Penolakan (Opsional)'
                      : 'Alasan Pembatalan (Min. 5 karakter)'}
                </label>
                <textarea
                  id="koperasi-inst-action-input"
                  data-autofocus="true"
                  rows={3}
                  maxLength={500}
                  disabled={busy}
                  value={dialogInput}
                  onChange={(e) => setDialogInput(e.target.value)}
                  placeholder={
                    actionDialog.kind === 'CANCEL'
                      ? 'Tuliskan alasan pembatalan minimal 5 karakter...'
                      : 'Tuliskan catatan jika diperlukan...'
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                />
              </div>
            )}

            {dialogError && (
              <p role="alert" className="text-xs font-semibold text-rose-700">
                {dialogError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => closeActionDialog()}
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={
                  busy || (actionDialog.kind === 'CANCEL' && dialogInput.trim().length < 5)
                }
                onClick={() => void executeActionDialog()}
                className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50 transition ${
                  actionDialog.kind === 'REJECT' || actionDialog.kind === 'CANCEL'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>
                  {busy
                    ? 'Memproses...'
                    : actionDialog.kind === 'APPROVE'
                      ? 'Ya, Setujui'
                      : actionDialog.kind === 'REJECT'
                        ? 'Ya, Tolak'
                        : actionDialog.kind === 'CANCEL'
                          ? 'Ya, Batalkan'
                          : 'Ya, Tandai Lunas'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal 4: Bubuhi TTE Surat Perjanjian */}
      <KoperasiTteModal
        open={tteModalOpen}
        title="Bubuhi TTE — Surat Perjanjian Cicilan 0%"
        subtitle={detail?.agreementDocument?.reference_code}
        signatories={signatories}
        hasPassphrase={hasPassphrase}
        submitting={docActionBusy}
        onClose={() => setTteModalOpen(false)}
        onSubmit={handleSignAgreementTte}
      />

      {/* Modal 5: Cabut / Revoke Surat Perjanjian */}
      <KoperasiRevokeDocModal
        open={revokeModalOpen}
        referenceCode={detail?.agreementDocument?.reference_code || ''}
        title={detail?.agreementDocument?.title}
        submitting={docActionBusy}
        onClose={() => setRevokeModalOpen(false)}
        onConfirm={handleRevokeAgreementDoc}
      />
    </div>
  );
}
