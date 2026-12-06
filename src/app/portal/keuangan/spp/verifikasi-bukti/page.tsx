'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { usePathname } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  EmptyState,
  ErrorState,
  FormFieldFeedback,
  LoadingState,
  NoSearchResultState,
  PermissionDeniedState,
  SessionExpiredModal,
} from '@/components/ui/state-views';

interface ProofRow {
  id: string;
  bill_id: string;
  amount_claimed: number;
  payment_method: string;
  transfer_date: string;
  proof_file_url: string;
  notes: string | null;
  status: 'MENUNGGU_VERIFIKASI' | 'DISETUJUI' | 'DITOLAK';
  reviewer_notes: string | null;
  created_at: string;
  student?: { full_name: string; nis: string | null } | null;
  bill?: {
    amount: number;
    paid_amount: number;
    billing_month: number | null;
    billing_year: number | null;
    fee_type?: { name: string } | null;
  } | null;
}

interface FeeTypeOpt {
  id: string;
  name: string;
  category: string;
  default_amount: number;
}

interface ClassroomOpt {
  id: string;
  name: string;
  grade_level: string;
}

type ProofStatusFilter = 'ALL' | 'MENUNGGU_VERIFIKASI' | 'DISETUJUI' | 'DITOLAK';

interface BulkFormState {
  fee_type_id: string;
  classroom_id: string;
  billing_month: string;
  billing_year: string;
  amount: string;
  due_date: string;
}

interface BulkFormErrors {
  fee_type_id?: string;
  billing_month?: string;
  billing_year?: string;
  amount?: string;
}

const PROOF_PAGE_SIZE = 10;
const MAX_AMOUNT = 999_999_999_999;

const PROOF_STATUS_LABELS: Record<ProofStatusFilter, string> = {
  ALL: 'Semua',
  MENUNGGU_VERIFIKASI: 'Menunggu',
  DISETUJUI: 'Disetujui',
  DITOLAK: 'Ditolak',
};

function isSafeProofUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/') || trimmed.startsWith('data:image/');
}

function parsePositiveAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num <= 0 || num > MAX_AMOUNT) return null;
  return num;
}

function parseIntegerInRange(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < min || num > max) return null;
  return num;
}

async function safeParseJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default function SppVerifikasiBuktiPage() {
  const pathname = usePathname();
  const { user, roles, loading: sessionLoading, hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.SPP_MANAGE);

  const [tab, setTab] = useState<'PROOFS' | 'BULK'>('PROOFS');
  const [proofs, setProofs] = useState<ProofRow[]>([]);
  const [feeTypes, setFeeTypes] = useState<FeeTypeOpt[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOpt[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [apiForbidden, setApiForbidden] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [unauthDismissed, setUnauthDismissed] = useState(false);

  const [proofSearch, setProofSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProofStatusFilter>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [approveTarget, setApproveTarget] = useState<ProofRow | null>(null);
  const [rejectTarget, setRejectTarget] = useState<ProofRow | null>(null);
  const [rejectNotes, setRejectNotes] = useState('');

  const [submittingBulk, setSubmittingBulk] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [bulkForm, setBulkForm] = useState<BulkFormState>(() => {
    const now = new Date();
    return {
      fee_type_id: '',
      classroom_id: '',
      billing_month: String(now.getMonth() + 1),
      billing_year: String(now.getFullYear()),
      amount: '',
      due_date: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-20`,
    };
  });
  const [bulkErrors, setBulkErrors] = useState<BulkFormErrors>({});

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const busyRef = useRef(false);
  const submittingBulkRef = useRef(false);

  const approveModalRef = useRef<HTMLDivElement>(null);
  const rejectModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(approveModalRef, Boolean(canManage && approveTarget));
  useFocusTrap(rejectModalRef, Boolean(canManage && rejectTarget));

  const isUnauthenticated = !sessionLoading && !user;
  const isForbidden = apiForbidden || (!sessionLoading && Boolean(user) && !canManage);
  const showSessionExpiredModal = sessionExpired || (isUnauthenticated && !unauthDismissed);
  const loginHref = `/login?next=${encodeURIComponent(pathname || '/portal/keuangan/spp/verifikasi-bukti')}`;

  const handleUnauthorized = useCallback(() => {
    clearPortalSessionCache();
    setSessionExpired(true);
    setApproveTarget(null);
    setRejectTarget(null);
    setRejectNotes('');
  }, []);

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const closeApproveModal = useCallback(() => {
    if (busyRef.current) return;
    setApproveTarget(null);
  }, []);

  const closeRejectModal = useCallback(() => {
    if (busyRef.current) return;
    setRejectTarget(null);
    setRejectNotes('');
  }, []);

  useEffect(() => {
    if (!canManage || (!approveTarget && !rejectTarget)) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busyRef.current) return;
      if (rejectTarget) {
        setRejectTarget(null);
        setRejectNotes('');
      } else if (approveTarget) {
        setApproveTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canManage, approveTarget, rejectTarget]);

  const loadAll = useCallback(
    async (isManualRefresh = false) => {
      if (!user) {
        handleUnauthorized();
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (!canManage) {
        setApiForbidden(true);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (isManualRefresh || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const [proofRes, sppRes, clsRes] = await Promise.all([
          fetch('/api/keuangan/spp/proofs', { cache: 'no-store', signal: controller.signal }),
          fetch('/api/keuangan/spp', { cache: 'no-store', signal: controller.signal }),
          fetch('/api/akademik/kelas-jadwal', { cache: 'no-store', signal: controller.signal }),
        ]);

        if (proofRes.status === 401 || sppRes.status === 401) {
          if (!controller.signal.aborted) handleUnauthorized();
          return;
        }
        if (proofRes.status === 403 || sppRes.status === 403) {
          if (!controller.signal.aborted) setApiForbidden(true);
          return;
        }

        const [proofData, sppData, clsData] = await Promise.all([
          safeParseJson(proofRes),
          safeParseJson(sppRes),
          clsRes.ok ? safeParseJson(clsRes) : Promise.resolve<Record<string, unknown>>({}),
        ]);

        if (controller.signal.aborted) return;

        hasLoadedOnceRef.current = true;
        setApiForbidden(false);

        if (proofRes.ok) {
          setProofs(Array.isArray(proofData.proofs) ? (proofData.proofs as ProofRow[]) : []);
        } else {
          setLoadError(
            typeof proofData.error === 'string'
              ? proofData.error
              : 'Gagal memuat antrean bukti transfer SPP.'
          );
        }

        if (sppRes.ok) {
          setFeeTypes(Array.isArray(sppData.feeTypes) ? (sppData.feeTypes as FeeTypeOpt[]) : []);
        }
        if (clsRes.ok) {
          setClassrooms(
            Array.isArray(clsData.classrooms) ? (clsData.classrooms as ClassroomOpt[]) : []
          );
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setLoadError('Tidak dapat terhubung ke server untuk memuat data verifikasi SPP.');
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, canManage, handleUnauthorized]
  );

  useEffect(() => {
    if (sessionLoading || !user || !canManage) return;
    const timer = window.setTimeout(() => {
      void loadAll(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [sessionLoading, user, canManage, loadAll]);

  const statusCounts = useMemo(() => {
    const counts: Record<ProofStatusFilter, number> = {
      ALL: proofs.length,
      MENUNGGU_VERIFIKASI: 0,
      DISETUJUI: 0,
      DITOLAK: 0,
    };
    for (const p of proofs) {
      if (
        p.status === 'MENUNGGU_VERIFIKASI' ||
        p.status === 'DISETUJUI' ||
        p.status === 'DITOLAK'
      ) {
        counts[p.status] += 1;
      }
    }
    return counts;
  }, [proofs]);

  const filteredProofs = useMemo(() => {
    const q = proofSearch.trim().toLowerCase();
    return proofs.filter((p) => {
      if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (p.student?.full_name || '').toLowerCase().includes(q) ||
        (p.student?.nis || '').toLowerCase().includes(q) ||
        (p.bill?.fee_type?.name || '').toLowerCase().includes(q) ||
        (p.payment_method || '').toLowerCase().includes(q) ||
        (p.notes || '').toLowerCase().includes(q) ||
        (p.reviewer_notes || '').toLowerCase().includes(q)
      );
    });
  }, [proofs, proofSearch, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredProofs.length / PROOF_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedProofs = useMemo(() => {
    const start = (safePage - 1) * PROOF_PAGE_SIZE;
    return filteredProofs.slice(start, start + PROOF_PAGE_SIZE);
  }, [filteredProofs, safePage]);

  const hasActiveFilter = Boolean(proofSearch.trim()) || statusFilter !== 'ALL';

  function openApproveModal(p: ProofRow) {
    if (!canManage || busyRef.current) return;
    setRejectTarget(null);
    setRejectNotes('');
    setApproveTarget(p);
  }

  function openRejectModal(p: ProofRow) {
    if (!canManage || busyRef.current) return;
    setApproveTarget(null);
    setRejectTarget(p);
    setRejectNotes('');
  }

  async function handleReview(id: string, decision: 'DISETUJUI' | 'DITOLAK', notes = '') {
    if (busyRef.current) return;
    if (!user) {
      handleUnauthorized();
      return;
    }
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk verifikasi bukti.', 'err');
      return;
    }

    busyRef.current = true;
    setBusyId(id);
    try {
      const res = await fetch('/api/keuangan/spp/proofs', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, decision, reviewer_notes: notes.trim() || null }),
      });

      if (res.status === 401) {
        handleUnauthorized();
        return;
      }

      const data = await safeParseJson(res);
      if (res.status === 403) {
        showToast(
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk aksi ini.',
          'err'
        );
        return;
      }
      if (!res.ok) {
        showToast(
          typeof data.error === 'string' ? data.error : 'Gagal memproses verifikasi.',
          'err'
        );
        return;
      }

      if (decision === 'DISETUJUI') {
        setApproveTarget(null);
      } else {
        setRejectTarget(null);
        setRejectNotes('');
      }
      showToast(
        decision === 'DISETUJUI'
          ? 'Bukti transfer disetujui dan pembayaran SPP otomatis tercatat!'
          : 'Bukti transfer ditolak dan notifikasi dikirim ke keluarga.'
      );
      await loadAll(true);
    } catch {
      showToast('Terjadi kesalahan jaringan saat memproses verifikasi.', 'err');
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }

  async function handleGenerateBulk(e: FormEvent) {
    e.preventDefault();
    if (submittingBulkRef.current) return;
    if (!user) {
      handleUnauthorized();
      return;
    }
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menerbitkan tagihan massal.', 'err');
      return;
    }

    const errors: BulkFormErrors = {};
    if (!bulkForm.fee_type_id) {
      errors.fee_type_id = 'Pilih jenis biaya terlebih dahulu.';
    }
    const parsedAmount = parsePositiveAmount(bulkForm.amount);
    if (parsedAmount === null) {
      errors.amount = 'Masukkan nominal tagihan lebih dari Rp 0.';
    }
    const parsedMonth = parseIntegerInRange(bulkForm.billing_month, 1, 12);
    if (parsedMonth === null) {
      errors.billing_month = 'Bulan harus angka bulat 1–12.';
    }
    const parsedYear = parseIntegerInRange(bulkForm.billing_year, 2020, 2100);
    if (parsedYear === null) {
      errors.billing_year = 'Tahun harus antara 2020–2100.';
    }

    setBulkErrors(errors);
    const firstError =
      errors.fee_type_id || errors.amount || errors.billing_month || errors.billing_year;
    if (firstError || parsedAmount === null || parsedMonth === null || parsedYear === null) {
      showToast(firstError || 'Periksa kembali isian formulir tagihan massal.', 'err');
      return;
    }

    submittingBulkRef.current = true;
    setSubmittingBulk(true);
    try {
      const res = await fetch('/api/keuangan/spp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GENERATE_BULK_BILLS',
          fee_type_id: bulkForm.fee_type_id,
          classroom_id: bulkForm.classroom_id || null,
          billing_month: parsedMonth,
          billing_year: parsedYear,
          amount: parsedAmount,
          due_date: bulkForm.due_date || null,
        }),
      });

      if (res.status === 401) {
        handleUnauthorized();
        return;
      }

      const data = await safeParseJson(res);
      if (res.status === 403) {
        showToast(
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk aksi ini.',
          'err'
        );
        return;
      }
      if (!res.ok) {
        showToast(
          typeof data.error === 'string' ? data.error : 'Gagal menerbitkan tagihan massal.',
          'err'
        );
        return;
      }

      const inserted = Number(data.insertedCount || 0);
      const exempt = Number(data.exemptCount || 0);
      const skipped = Number(data.skippedCount || 0);
      showToast(
        `Berhasil menerbitkan ${inserted} tagihan SPP (${exempt} gratis Kelompok Saudara, ${skipped} dilewati karena sudah ada).`
      );
    } catch {
      showToast('Terjadi kesalahan jaringan saat menerbitkan tagihan massal.', 'err');
    } finally {
      submittingBulkRef.current = false;
      setSubmittingBulk(false);
    }
  }

  if (sessionLoading || (loading && !isUnauthenticated && !sessionExpired && !isForbidden)) {
    return (
      <div className="max-w-6xl mx-auto">
        <LoadingState
          title="Memuat Verifikasi Bukti Transfer SPP..."
          description="Menyiapkan antrean bukti transfer, master jenis biaya, dan hak akses akun Anda."
        />
      </div>
    );
  }

  if (isForbidden) {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  const bulkAmountPreview = parsePositiveAmount(bulkForm.amount);

  return (
    <div className="max-w-6xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      {toast && (
        <div
          role={toast.type === 'ok' ? 'status' : 'alert'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'ok'
              ? 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
              : 'bg-rose-50/95 border-rose-200 text-rose-950'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5 sm:mt-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="p-1 rounded-md hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 flex items-center gap-2 tracking-tight">
              <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
              <span className="break-words">Verifikasi Bukti Transfer &amp; Tagihan Massal SPP</span>
            </h1>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
              Verifikasi bukti transfer mandiri dari Orang Tua/Siswa serta terbitkan tagihan SPP bulanan secara massal.
            </p>
          </div>
          <button
            type="button"
            disabled={refreshing}
            aria-busy={refreshing || undefined}
            onClick={() => void loadAll(true)}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-semibold text-slate-700 transition self-start sm:self-auto shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Menyegarkan...' : 'Segarkan'}
          </button>
        </div>

        <div role="tablist" aria-label="Menu verifikasi bukti SPP" className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'PROOFS'}
            onClick={() => setTab('PROOFS')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition ${
              tab === 'PROOFS'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span>Antrean Bukti Transfer</span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] tabular-nums ${
                tab === 'PROOFS' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {statusCounts.MENUNGGU_VERIFIKASI}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'BULK'}
            onClick={() => setTab('BULK')}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition ${
              tab === 'BULK'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>Terbitkan Tagihan SPP Massal</span>
          </button>
        </div>

        {loadError && (
          <ErrorState
            compact
            title="Gagal Memuat Data Verifikasi"
            message={loadError}
            onRetry={() => void loadAll(true)}
            retrying={refreshing}
          />
        )}

        {tab === 'PROOFS' ? (
          <div className="space-y-4">
            {proofs.length > 0 && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 min-w-0 sm:max-w-sm">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={proofSearch}
                    onChange={(e) => {
                      setProofSearch(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Cari siswa, NIS, jenis biaya, atau catatan..."
                    aria-label="Cari bukti transfer SPP"
                    className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  {proofSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setProofSearch('');
                        setCurrentPage(1);
                      }}
                      aria-label="Hapus pencarian bukti transfer"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Filter status bukti transfer"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {(['ALL', 'MENUNGGU_VERIFIKASI', 'DISETUJUI', 'DITOLAK'] as const).map((st) => {
                    const active = statusFilter === st;
                    return (
                      <button
                        key={st}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setStatusFilter(st);
                          setCurrentPage(1);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                          active
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                        }`}
                      >
                        <span>{PROOF_STATUS_LABELS[st]}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                            active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {statusCounts[st]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {filteredProofs.length === 0 ? (
              proofs.length === 0 ? (
                <EmptyState
                  compact
                  icon={<ShieldCheck className="w-5 h-5" />}
                  title="Belum Ada Bukti Transfer"
                  description="Bukti transfer SPP mandiri yang dikirim oleh Orang Tua atau Siswa akan muncul di sini untuk diverifikasi."
                />
              ) : (
                <NoSearchResultState
                  compact
                  query={proofSearch}
                  title="Bukti Transfer Tidak Ditemukan"
                  description="Tidak ada bukti transfer yang cocok dengan kata kunci atau filter status saat ini."
                  onReset={() => {
                    setProofSearch('');
                    setStatusFilter('ALL');
                    setCurrentPage(1);
                  }}
                />
              )
            ) : (
              <>
                {hasActiveFilter && (
                  <p className="text-[11px] text-slate-500">
                    Menampilkan {filteredProofs.length} dari {proofs.length} total bukti transfer
                  </p>
                )}

                <div className="space-y-3">
                  {pagedProofs.map((p) => {
                    const periodStr =
                      p.bill?.billing_month && p.bill?.billing_year
                        ? `${String(p.bill.billing_month).padStart(2, '0')}/${p.bill.billing_year}`
                        : null;
                    return (
                      <div
                        key={p.id}
                        className="modular-card rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs border border-slate-200/80 min-w-0"
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900 text-sm sm:text-xs break-words">
                              {p.student?.full_name || 'Siswa'}
                              {p.student?.nis ? (
                                <span className="ml-1 font-normal text-[11px] text-slate-400">
                                  ({p.student.nis})
                                </span>
                              ) : null}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                p.status === 'DISETUJUI'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : p.status === 'DITOLAK'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {p.status.replace(/_/g, ' ')}
                            </span>
                            <span className="text-xs font-mono text-emerald-700 font-bold tabular-nums">
                              {formatRupiah(Number(p.amount_claimed) || 0)} ({p.payment_method})
                            </span>
                          </div>
                          <p className="text-slate-600 break-words">
                            Tagihan: <strong className="text-slate-800">{p.bill?.fee_type?.name || 'SPP'}</strong>
                            {periodStr ? ` (${periodStr})` : ''} • Tgl Transfer: {p.transfer_date}
                          </p>
                          {p.notes && (
                            <p className="text-slate-500 break-words">Catatan pengirim: {p.notes}</p>
                          )}
                          {p.reviewer_notes && (
                            <p
                              className={`text-[11px] break-words ${
                                p.status === 'DITOLAK' ? 'text-rose-700 font-medium' : 'text-slate-500'
                              }`}
                            >
                              Catatan verifikator: {p.reviewer_notes}
                            </p>
                          )}
                          {isSafeProofUrl(p.proof_file_url) && (
                            <a
                              href={p.proof_file_url.trim()}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline"
                            >
                              Lihat Bukti Transfer <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>

                        {p.status === 'MENUNGGU_VERIFIKASI' && (
                          <div className="flex items-center gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                            <button
                              type="button"
                              disabled={Boolean(busyId)}
                              onClick={() => openApproveModal(p)}
                              className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition shadow-xs"
                            >
                              {busyId === p.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              Setujui
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyId)}
                              onClick={() => openRejectModal(p)}
                              className="flex-1 sm:flex-initial min-h-[40px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 disabled:opacity-50 text-rose-700 font-semibold transition"
                            >
                              <XCircle className="w-3.5 h-3.5" /> Tolak
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {totalPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/70 text-xs">
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Halaman <strong className="text-slate-700">{safePage}</strong> dari{' '}
                      <strong className="text-slate-700">{totalPages}</strong> (
                      {filteredProofs.length} bukti)
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        aria-label="Halaman sebelumnya"
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        aria-label="Halaman berikutnya"
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <form onSubmit={handleGenerateBulk} noValidate className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div className="min-w-0">
              <label htmlFor="bulk-fee-type" className="block font-semibold text-slate-700 mb-1">
                Jenis Biaya <span className="text-rose-500">*</span>
              </label>
              <select
                id="bulk-fee-type"
                required
                disabled={submittingBulk}
                aria-invalid={Boolean(bulkErrors.fee_type_id) || undefined}
                aria-describedby={bulkErrors.fee_type_id ? 'bulk-fee-type-error' : undefined}
                value={bulkForm.fee_type_id}
                onChange={(e) => {
                  const ft = feeTypes.find((f) => f.id === e.target.value);
                  setBulkForm({
                    ...bulkForm,
                    fee_type_id: e.target.value,
                    amount: ft ? String(Number(ft.default_amount) || 0) : bulkForm.amount,
                  });
                  setBulkErrors((prev) => ({
                    ...prev,
                    fee_type_id: undefined,
                    amount: undefined,
                  }));
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              >
                <option value="">-- Pilih Jenis Biaya --</option>
                {feeTypes.map((ft) => (
                  <option key={ft.id} value={ft.id}>
                    {ft.name} ({ft.category}) — {formatRupiah(Number(ft.default_amount) || 0)}
                  </option>
                ))}
              </select>
              <FormFieldFeedback id="bulk-fee-type-error" error={bulkErrors.fee_type_id} />
            </div>

            <div className="min-w-0">
              <label htmlFor="bulk-classroom" className="block font-semibold text-slate-700 mb-1">
                Target Rombel
              </label>
              <select
                id="bulk-classroom"
                disabled={submittingBulk}
                value={bulkForm.classroom_id}
                onChange={(e) => setBulkForm({ ...bulkForm, classroom_id: e.target.value })}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              >
                <option value="">Seluruh Siswa Aktif Lembaga</option>
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    Hanya Kelas {c.name} ({c.grade_level})
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label htmlFor="bulk-amount" className="block font-semibold text-slate-700 mb-1">
                Nominal Tagihan (Rp) <span className="text-rose-500">*</span>
              </label>
              <input
                id="bulk-amount"
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={MAX_AMOUNT}
                step="any"
                disabled={submittingBulk}
                placeholder="150000"
                aria-invalid={Boolean(bulkErrors.amount) || undefined}
                aria-describedby={bulkErrors.amount ? 'bulk-amount-error' : 'bulk-amount-hint'}
                value={bulkForm.amount}
                onChange={(e) => {
                  setBulkForm({ ...bulkForm, amount: e.target.value });
                  if (bulkErrors.amount) setBulkErrors((prev) => ({ ...prev, amount: undefined }));
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 font-mono tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              />
              {bulkErrors.amount ? (
                <FormFieldFeedback id="bulk-amount-error" error={bulkErrors.amount} />
              ) : (
                <p id="bulk-amount-hint" className="mt-1 text-[11px] text-slate-500 tabular-nums">
                  Pratinjau:{' '}
                  <span className="font-semibold text-emerald-700">
                    {bulkAmountPreview !== null ? formatRupiah(bulkAmountPreview) : '—'}
                  </span>
                </p>
              )}
            </div>

            <div className="min-w-0">
              <label htmlFor="bulk-month" className="block font-semibold text-slate-700 mb-1">
                Bulan (1–12) <span className="text-rose-500">*</span>
              </label>
              <input
                id="bulk-month"
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={12}
                step={1}
                disabled={submittingBulk}
                aria-invalid={Boolean(bulkErrors.billing_month) || undefined}
                aria-describedby={bulkErrors.billing_month ? 'bulk-month-error' : undefined}
                value={bulkForm.billing_month}
                onChange={(e) => {
                  setBulkForm({ ...bulkForm, billing_month: e.target.value });
                  if (bulkErrors.billing_month) {
                    setBulkErrors((prev) => ({ ...prev, billing_month: undefined }));
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              />
              <FormFieldFeedback id="bulk-month-error" error={bulkErrors.billing_month} />
            </div>

            <div className="min-w-0">
              <label htmlFor="bulk-year" className="block font-semibold text-slate-700 mb-1">
                Tahun <span className="text-rose-500">*</span>
              </label>
              <input
                id="bulk-year"
                type="number"
                inputMode="numeric"
                required
                min={2020}
                max={2100}
                step={1}
                disabled={submittingBulk}
                aria-invalid={Boolean(bulkErrors.billing_year) || undefined}
                aria-describedby={bulkErrors.billing_year ? 'bulk-year-error' : undefined}
                value={bulkForm.billing_year}
                onChange={(e) => {
                  setBulkForm({ ...bulkForm, billing_year: e.target.value });
                  if (bulkErrors.billing_year) {
                    setBulkErrors((prev) => ({ ...prev, billing_year: undefined }));
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              />
              <FormFieldFeedback id="bulk-year-error" error={bulkErrors.billing_year} />
            </div>

            <div className="min-w-0">
              <label htmlFor="bulk-due-date" className="block font-semibold text-slate-700 mb-1">
                Tanggal Jatuh Tempo
              </label>
              <input
                id="bulk-due-date"
                type="date"
                disabled={submittingBulk}
                value={bulkForm.due_date}
                onChange={(e) => setBulkForm({ ...bulkForm, due_date: e.target.value })}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <p className="text-[11px] text-slate-500 leading-relaxed">
                * Otomatis menghormati aturan <strong>Kelompok Saudara</strong> (gratis 1 anak untuk SPP/Komite) dan melewati siswa yang sudah memiliki tagihan di periode sama.
              </p>
              <button
                type="submit"
                disabled={submittingBulk}
                aria-busy={submittingBulk || undefined}
                className="w-full sm:w-auto min-h-[44px] shrink-0 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition shadow-xs"
              >
                {submittingBulk && <Loader2 className="w-4 h-4 animate-spin" />}
                {submittingBulk ? 'Menerbitkan...' : 'Terbitkan Tagihan Massal'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Modal Konfirmasi Setujui Bukti Transfer */}
      {canManage && approveTarget && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="approve-proof-title"
          aria-describedby="approve-proof-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeApproveModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={approveModalRef}
            className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="p-2.5 rounded-2xl bg-emerald-100 text-emerald-700 shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 id="approve-proof-title" className="text-base font-bold text-slate-900">
                    Setujui Bukti Transfer SPP?
                  </h2>
                  <p id="approve-proof-desc" className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Pembayaran akan langsung dicatat ke tagihan siswa, masuk antrean posting BKU,
                    dan notifikasi dikirim ke keluarga.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={closeApproveModal}
                aria-label="Tutup dialog persetujuan"
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pb-4 sm:px-6 overflow-y-auto flex-1 min-h-0">
              <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Siswa</span>
                  <strong className="text-slate-900 text-right break-words">
                    {approveTarget.student?.full_name || 'Siswa'}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Tagihan</span>
                  <strong className="text-slate-800 text-right break-words">
                    {approveTarget.bill?.fee_type?.name || 'SPP'}
                    {approveTarget.bill?.billing_month && approveTarget.bill?.billing_year
                      ? ` (${String(approveTarget.bill.billing_month).padStart(2, '0')}/${approveTarget.bill.billing_year})`
                      : ''}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500">Metode &amp; Tanggal</span>
                  <span className="text-slate-700 font-medium text-right">
                    {approveTarget.payment_method} • {approveTarget.transfer_date}
                  </span>
                </div>
                <div className="flex justify-between gap-2 pt-2 border-t border-slate-200/70">
                  <span className="font-semibold text-slate-700">Nominal Diverifikasi</span>
                  <strong className="font-mono text-emerald-700 text-sm tabular-nums">
                    {formatRupiah(Number(approveTarget.amount_claimed) || 0)}
                  </strong>
                </div>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={closeApproveModal}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                aria-busy={busyId === approveTarget.id || undefined}
                onClick={() => void handleReview(approveTarget.id, 'DISETUJUI')}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-semibold transition shadow-xs"
              >
                {busyId === approveTarget.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{busyId === approveTarget.id ? 'Memproses...' : 'Ya, Setujui & Catat'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Tolak Bukti Transfer */}
      {canManage && rejectTarget && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="reject-proof-title"
          aria-describedby="reject-proof-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeRejectModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={rejectModalRef}
            className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="p-2.5 rounded-2xl bg-rose-100 text-rose-600 shrink-0">
                  <XCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h2 id="reject-proof-title" className="text-base font-bold text-slate-900">
                    Tolak Bukti Transfer SPP?
                  </h2>
                  <p
                    id="reject-proof-desc"
                    className="text-xs text-slate-600 mt-1 leading-relaxed break-words"
                  >
                    Bukti transfer dari <strong>{rejectTarget.student?.full_name || 'Siswa'}</strong>{' '}
                    sebesar <strong>{formatRupiah(Number(rejectTarget.amount_claimed) || 0)}</strong>{' '}
                    akan ditolak dan notifikasi akan dikirim ke keluarga.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={closeRejectModal}
                aria-label="Tutup dialog penolakan"
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pb-4 sm:px-6 space-y-1.5 overflow-y-auto flex-1 min-h-0">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="reject-proof-notes" className="block text-xs font-semibold text-slate-700">
                  Alasan Penolakan (Opsional)
                </label>
                <span className="text-[10px] text-slate-400 tabular-nums">
                  {rejectNotes.length}/500
                </span>
              </div>
              <textarea
                id="reject-proof-notes"
                rows={3}
                maxLength={500}
                disabled={Boolean(busyId)}
                value={rejectNotes}
                onChange={(e) => setRejectNotes(e.target.value)}
                placeholder="Mis. Nominal transfer tidak sesuai atau foto struk buram..."
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/25 focus:border-rose-500 disabled:bg-slate-50 resize-none"
              />
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={Boolean(busyId)}
                onClick={closeRejectModal}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(busyId)}
                aria-busy={busyId === rejectTarget.id || undefined}
                onClick={() => void handleReview(rejectTarget.id, 'DITOLAK', rejectNotes)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold transition shadow-xs"
              >
                {busyId === rejectTarget.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{busyId === rejectTarget.id ? 'Menolak...' : 'Ya, Tolak Bukti'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <SessionExpiredModal
        open={showSessionExpiredModal}
        loginHref={loginHref}
        onDismiss={() => {
          setSessionExpired(false);
          setUnauthDismissed(true);
        }}
      />
    </div>
  );
}
