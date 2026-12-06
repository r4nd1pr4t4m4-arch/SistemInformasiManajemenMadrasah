'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  PiggyBank,
  RefreshCw,
  Search,
  Send,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { formatRupiah, getTodayWibIso } from '@/components/portal/keuangan/kas-rkas/types';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PermissionDeniedState,
  SessionExpiredModal,
} from '@/components/ui/state-views';

interface StudentAccountRow {
  id: string;
  account_number: string;
  owner_name: string;
  owner_type: string;
  balance: number;
  student_id: string | null;
  classroom_id: string | null;
  auto_save_from_honorarium?: boolean;
  auto_save_amount?: number;
}

interface BatchDepositRow {
  id: string;
  batch_code: string;
  classroom_name: string;
  submitted_by_name: string;
  deposit_date: string;
  total_amount: number;
  item_count: number;
  status: 'MENUNGGU_SETOR_TELLER' | 'DIVERIFIKASI' | 'DITOLAK';
  notes?: string | null;
  rejection_reason?: string | null;
}

interface WithdrawalRequestRow {
  id: string;
  account_id: string;
  owner_name: string;
  requested_amount: number;
  planned_date: string;
  notes?: string | null;
  status: 'MENUNGGU' | 'DICAIRKAN' | 'DITOLAK';
  reviewer_notes?: string | null;
  account?: {
    id: string;
    account_number: string;
    owner_name: string;
    owner_type: string;
    balance: number;
  } | null;
}

interface DailyClosingRow {
  id: string;
  closing_date: string;
  total_deposit: number;
  total_withdrawal: number;
  total_fee: number;
  net_cash_flow: number;
  physical_cash_counted: number;
  cash_discrepancy: number;
  closed_by_name?: string | null;
  notes?: string | null;
}

type PengayaanTab = 'BATCH' | 'PENARIKAN' | 'TELLER' | 'GTK_CLOSE';

interface ConfirmModalState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'emerald' | 'rose';
  requiresReason?: boolean;
  reasonLabel?: string;
  reasonPlaceholder?: string;
  defaultReason?: string;
  payloadBuilder: (reason: string) => Record<string, unknown>;
  successMessage: string;
  onSuccess?: () => void;
}

const INPUT_CLS =
  'w-full min-w-0 min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50';

const LOGIN_HREF = '/login?next=%2Fportal%2Fkeuangan%2Ftabungan%2Fpengayaan';

async function safeParseJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default function TabunganPengayaanPage() {
  const { user, roles, loading: sessionLoading } = usePortalSession();

  const [tab, setTab] = useState<PengayaanTab>('BATCH');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [apiForbidden, setApiForbidden] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [unauthDismissed, setUnauthDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [perms, setPerms] = useState({
    canManageSavings: false,
    canViewSavings: false,
    canManageHonor: false,
    isWaliKelas: false,
  });
  const [batchDeposits, setBatchDeposits] = useState<BatchDepositRow[]>([]);
  const [withdrawalRequests, setWithdrawalRequests] = useState<WithdrawalRequestRow[]>([]);
  const [dailyClosings, setDailyClosings] = useState<DailyClosingRow[]>([]);
  const [todaySummary, setTodaySummary] = useState({
    totalDeposit: 0,
    totalWithdrawal: 0,
    totalFee: 0,
    netCashFlow: 0,
  });
  const [studentAccounts, setStudentAccounts] = useState<StudentAccountRow[]>([]);
  const [gtkAccounts, setGtkAccounts] = useState<StudentAccountRow[]>([]);
  const [activeAccounts, setActiveAccounts] = useState<StudentAccountRow[]>([]);
  const [classrooms, setClassrooms] = useState<Array<{ id: string; name: string }>>([]);

  // Batch Deposit Form
  const [selectedClassroomId, setSelectedClassroomId] = useState('');
  const [studentQuery, setStudentQuery] = useState('');
  const [batchAmounts, setBatchAmounts] = useState<Record<string, string>>({});
  const [batchNotes, setBatchNotes] = useState('');

  // Teller Closing Form
  const [closingDate, setClosingDate] = useState(() => getTodayWibIso());
  const [physicalCashInput, setPhysicalCashInput] = useState<string>('0');
  const [closingNotes, setClosingNotes] = useState('');

  // Close Account Form
  const [closeAccountId, setCloseAccountId] = useState('');
  const [closeReason, setCloseReason] = useState('Siswa Lulus / Akhir Tahun Ajaran');

  // Confirmation Modal State
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState | null>(null);
  const [confirmReason, setConfirmReason] = useState('');
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const busyRef = useRef(false);
  const confirmModalRef = useRef<HTMLDivElement>(null);

  const isUnauthenticated = !sessionLoading && !user;
  const sessionActive = Boolean(user) && !isUnauthenticated && !sessionExpired;
  const showSessionExpiredModal = sessionExpired || (isUnauthenticated && !unauthDismissed);

  useFocusTrap(confirmModalRef, Boolean(sessionActive && confirmModal));

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5000);
  }, []);

  const handleUnauthorized = useCallback(() => {
    clearPortalSessionCache();
    setSessionExpired(true);
    setConfirmModal(null);
    setConfirmReason('');
    setConfirmError(null);
  }, []);

  const closeConfirmModal = useCallback(() => {
    if (busy) return;
    setConfirmModal(null);
    setConfirmReason('');
    setConfirmError(null);
  }, [busy]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!confirmModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        closeConfirmModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [confirmModal, busy, closeConfirmModal]);

  const loadData = useCallback(
    async (isManualRefresh = false, signal?: AbortSignal) => {
      if (!user) {
        handleUnauthorized();
        setLoading(false);
        setRefreshing(false);
        return;
      }

      const reqId = ++requestIdRef.current;
      if (isManualRefresh || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const res = await fetch('/api/keuangan/tabungan/enrichment', {
          cache: 'no-store',
          signal,
        });
        if (res.status === 401) {
          if (reqId !== requestIdRef.current) return;
          handleUnauthorized();
          return;
        }
        if (res.status === 403) {
          if (reqId !== requestIdRef.current) return;
          setApiForbidden(true);
          return;
        }

        const data = await safeParseJson(res);
        if (reqId !== requestIdRef.current) return;
        if (!res.ok) {
          throw new Error(
            typeof data.error === 'string'
              ? data.error
              : 'Gagal memuat data pengayaan tabungan.'
          );
        }

        hasLoadedOnceRef.current = true;
        setApiForbidden(false);
        setLoadError(null);

        if (data.permissions && typeof data.permissions === 'object') {
          const p = data.permissions as typeof perms;
          setPerms({
            canManageSavings: Boolean(p.canManageSavings),
            canViewSavings: Boolean(p.canViewSavings),
            canManageHonor: Boolean(p.canManageHonor),
            isWaliKelas: Boolean(p.isWaliKelas),
          });
        }
        setBatchDeposits(
          Array.isArray(data.batchDeposits) ? (data.batchDeposits as BatchDepositRow[]) : []
        );
        setWithdrawalRequests(
          Array.isArray(data.withdrawalRequests)
            ? (data.withdrawalRequests as WithdrawalRequestRow[])
            : []
        );
        setDailyClosings(
          Array.isArray(data.dailyClosings) ? (data.dailyClosings as DailyClosingRow[]) : []
        );
        if (data.todaySummary && typeof data.todaySummary === 'object') {
          const summary = data.todaySummary as typeof todaySummary;
          setTodaySummary({
            totalDeposit: Number(summary.totalDeposit) || 0,
            totalWithdrawal: Number(summary.totalWithdrawal) || 0,
            totalFee: Number(summary.totalFee) || 0,
            netCashFlow: Number(summary.netCashFlow) || 0,
          });
          setPhysicalCashInput(String(Number(summary.netCashFlow) || 0));
        }
        setStudentAccounts(
          Array.isArray(data.studentSavingsAccounts)
            ? (data.studentSavingsAccounts as StudentAccountRow[])
            : []
        );
        setGtkAccounts(
          Array.isArray(data.gtkAutoSaveAccounts)
            ? (data.gtkAutoSaveAccounts as StudentAccountRow[])
            : []
        );
        setActiveAccounts(
          Array.isArray(data.activeAccounts) ? (data.activeAccounts as StudentAccountRow[]) : []
        );
        setClassrooms(
          Array.isArray(data.classrooms)
            ? (data.classrooms as Array<{ id: string; name: string }>)
            : []
        );
      } catch (e) {
        if (signal?.aborted || reqId !== requestIdRef.current) return;
        const msg = e instanceof Error ? e.message : 'Gagal memuat data pengayaan tabungan.';
        setLoadError(msg);
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, handleUnauthorized]
  );

  useEffect(() => {
    if (sessionLoading || !user) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadData(false, controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sessionLoading, user, loadData]);

  const availableTabs = useMemo(() => {
    const list: Array<{
      id: PengayaanTab;
      label: string;
      icon: typeof Users;
    }> = [];
    if (perms.isWaliKelas || perms.canViewSavings) {
      list.push({
        id: 'BATCH',
        label: `Setoran Kolektif Kelas (${batchDeposits.filter((b) => b.status === 'MENUNGGU_SETOR_TELLER').length})`,
        icon: Users,
      });
    }
    if (perms.canViewSavings) {
      list.push({
        id: 'PENARIKAN',
        label: `Pengajuan Penarikan (${withdrawalRequests.filter((w) => w.status === 'MENUNGGU').length})`,
        icon: Banknote,
      });
      list.push({
        id: 'TELLER',
        label: 'Tutup Kas Harian Teller',
        icon: ClipboardCheck,
      });
    }
    if (perms.canViewSavings || perms.canManageHonor) {
      list.push({
        id: 'GTK_CLOSE',
        label: 'Honorarium GTK & Tutup Rekening',
        icon: Calculator,
      });
    }
    return list;
  }, [perms, batchDeposits, withdrawalRequests]);

  const effectiveTab: PengayaanTab | null = useMemo(() => {
    if (availableTabs.some((t) => t.id === tab)) return tab;
    return availableTabs[0]?.id ?? null;
  }, [availableTabs, tab]);

  const classroomStudents = useMemo(() => {
    const base = selectedClassroomId
      ? studentAccounts.filter((s) => s.classroom_id === selectedClassroomId)
      : studentAccounts;
    const q = studentQuery.trim().toLowerCase();
    const filtered = q
      ? base.filter(
          (s) =>
            s.owner_name.toLowerCase().includes(q) ||
            s.account_number.toLowerCase().includes(q)
        )
      : base;
    return selectedClassroomId || q ? filtered : filtered.slice(0, 40);
  }, [studentAccounts, selectedClassroomId, studentQuery]);

  const batchSummary = useMemo(() => {
    let total = 0;
    let count = 0;
    let invalidCount = 0;
    for (const s of classroomStudents) {
      const raw = (batchAmounts[s.id] || '').trim();
      if (!raw) continue;
      const num = Number(raw);
      if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0) {
        invalidCount += 1;
        continue;
      }
      if (num === 0) continue;
      if (num < 1000 || num % 1000 !== 0) {
        invalidCount += 1;
        continue;
      }
      total += num;
      count += 1;
    }
    return { total, count, invalidCount };
  }, [classroomStudents, batchAmounts]);

  const activeGtkAutoSave = useMemo(
    () => gtkAccounts.filter((g) => g.auto_save_from_honorarium && (g.auto_save_amount || 0) > 0),
    [gtkAccounts]
  );

  const selectedCloseAccount = useMemo(
    () => activeAccounts.find((a) => a.id === closeAccountId) || null,
    [activeAccounts, closeAccountId]
  );

  const postAction = useCallback(
    async (payload: Record<string, unknown>, okText: string) => {
      if (busyRef.current) return null;
      if (!user || !sessionActive) {
        handleUnauthorized();
        return null;
      }

      busyRef.current = true;
      setBusy(true);
      try {
        const res = await fetch('/api/keuangan/tabungan/enrichment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (res.status === 401) {
          handleUnauthorized();
          return null;
        }
        const data = await safeParseJson(res);
        if (res.status === 403) {
          showToast(
            'err',
            typeof data.error === 'string'
              ? data.error
              : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk aksi ini.'
          );
          return null;
        }
        if (!res.ok) {
          showToast('err', typeof data.error === 'string' ? data.error : 'Terjadi kesalahan.');
          return null;
        }
        showToast('ok', okText);
        await loadData(true);
        return data;
      } catch {
        showToast('err', 'Gagal terhubung ke server.');
        return null;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [user, sessionActive, handleUnauthorized, showToast, loadData]
  );

  function openConfirmModal(config: ConfirmModalState) {
    if (!sessionActive || busy) return;
    setConfirmModal(config);
    setConfirmReason(config.defaultReason || '');
    setConfirmError(null);
  }

  async function handleConfirmModalSubmit(e: FormEvent) {
    e.preventDefault();
    if (!confirmModal || !sessionActive || busy) return;
    const trimmedReason = confirmReason.trim();
    if (confirmModal.requiresReason && trimmedReason.length < 3) {
      setConfirmError('Alasan minimal 3 karakter.');
      return;
    }
    setConfirmError(null);

    const modalSnapshot = confirmModal;
    const ok = await postAction(
      modalSnapshot.payloadBuilder(trimmedReason),
      modalSnapshot.successMessage
    );
    if (ok) {
      modalSnapshot.onSuccess?.();
      setConfirmModal(null);
      setConfirmReason('');
      setConfirmError(null);
    }
  }

  async function handleSubmitBatch(e: FormEvent) {
    e.preventDefault();
    if (!sessionActive || (!perms.isWaliKelas && !perms.canManageSavings) || busy) return;

    if (batchSummary.invalidCount > 0) {
      showToast(
        'err',
        'Terdapat nominal setoran yang tidak valid. Pastikan semua nominal minimal Rp 1.000 dan kelipatan Rp 1.000.'
      );
      return;
    }

    const items = classroomStudents
      .map((s) => ({
        account_id: s.id,
        student_id: s.student_id,
        owner_name: s.owner_name,
        amount: Number((batchAmounts[s.id] || '').trim()) || 0,
      }))
      .filter((it) => it.amount >= 1000 && it.amount % 1000 === 0);

    if (items.length === 0) {
      showToast('err', 'Isi nominal setoran minimal untuk 1 siswa (kelipatan Rp 1.000).');
      return;
    }

    const clsObj = classrooms.find((c) => c.id === selectedClassroomId);
    const ok = await postAction(
      {
        action: 'SUBMIT_BATCH_DEPOSIT',
        classroom_id: selectedClassroomId || null,
        classroom_name: clsObj?.name || 'Kolektif Siswa',
        deposit_date: getTodayWibIso(),
        notes: batchNotes.trim() || null,
        items,
      },
      `Setoran kolektif (${items.length} siswa, ${formatRupiah(batchSummary.total)}) berhasil dikirim ke Pengelola Tabungan.`
    );
    if (ok) {
      setBatchAmounts({});
      setBatchNotes('');
    }
  }

  async function handleSubmitDailyClosing(e: FormEvent) {
    e.preventDefault();
    if (!sessionActive || !perms.canManageSavings || busy) return;

    const cashValue = Number(physicalCashInput.trim());
    if (!closingDate || !/^\d{4}-\d{2}-\d{2}$/.test(closingDate)) {
      showToast('err', 'Tanggal tutup kas tidak valid.');
      return;
    }
    if (!Number.isFinite(cashValue)) {
      showToast('err', 'Nominal uang fisik harus berupa angka valid.');
      return;
    }

    const ok = await postAction(
      {
        action: 'CLOSE_DAILY_TELLER',
        closing_date: closingDate,
        physical_cash_counted: cashValue,
        notes: closingNotes.trim() || null,
      },
      'Tutup Kas Harian Teller berhasil dicatat.'
    );
    if (ok) {
      setClosingNotes('');
    }
  }

  function handleRequestCloseAccount(e: FormEvent) {
    e.preventDefault();
    if (!sessionActive || !perms.canManageSavings || busy) return;
    if (!selectedCloseAccount) {
      showToast('err', 'Pilih rekening aktif yang akan ditutup.');
      return;
    }
    const trimmedReason = closeReason.trim();
    if (trimmedReason.length < 5) {
      showToast('err', 'Alasan penutupan rekening minimal 5 karakter.');
      return;
    }

    openConfirmModal({
      title: 'Tutup Rekening Tabungan Secara Permanen?',
      description: `Rekening ${selectedCloseAccount.account_number} atas nama ${selectedCloseAccount.owner_name} akan dinonaktifkan dan seluruh saldo sebesar ${formatRupiah(selectedCloseAccount.balance)} akan dicairkan penuh (fee 0%). Alasan: "${trimmedReason}".`,
      confirmLabel: 'Ya, Cairkan & Tutup',
      tone: 'rose',
      payloadBuilder: () => ({
        action: 'CLOSE_ACCOUNT',
        account_id: selectedCloseAccount.id,
        reason: trimmedReason,
      }),
      successMessage: 'Rekening berhasil ditutup resmi & seluruh sisa saldo dicairkan (fee 0%).',
      onSuccess: () => {
        setCloseAccountId('');
      },
    });
  }

  if (sessionLoading || (loading && !isUnauthenticated && !sessionExpired && !apiForbidden)) {
    return (
      <div className="max-w-7xl mx-auto">
        <LoadingState
          title="Memuat pengayaan tabungan digital..."
          description="Menyiapkan data setoran kolektif kelas, antrean penarikan, tutup kas teller, dan hak akses Anda."
        />
      </div>
    );
  }

  if (apiForbidden) {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  const canExecuteGtkAutoSave =
    sessionActive && (perms.canManageSavings || perms.canManageHonor);

  return (
    <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      {/* Floating Toast */}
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
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5 sm:mt-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5 sm:mt-0" />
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

      {(isUnauthenticated || sessionExpired) && (
        <div
          role="alert"
          className="rounded-2xl bg-amber-50 border border-amber-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-950"
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
            <p className="leading-relaxed">
              Sesi login Anda telah berakhir. Masuk kembali untuk melanjutkan transaksi pengayaan
              tabungan.
            </p>
          </div>
          <Link
            href={LOGIN_HREF}
            className="min-h-[38px] inline-flex items-center justify-center px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold shrink-0 transition"
          >
            Masuk Kembali
          </Link>
        </div>
      )}

      {loadError && (
        <ErrorState
          compact
          title="Gagal Memuat Data Pengayaan Tabungan"
          message={loadError}
          onRetry={() => void loadData(true)}
          retrying={refreshing}
        />
      )}

      {/* Header */}
      <div className="glass-card rounded-3xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
            <PiggyBank className="w-3.5 h-3.5 shrink-0" />
            Pengayaan Tabungan Digital Multi-Segmen
          </span>
          <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 mt-1.5 tracking-tight">
            Setoran Kolektif Wali Kelas, Penarikan Terencana &amp; Tutup Kas Teller
          </h1>
          <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
            Rekonsiliasi cepat setoran harian kelas, pencairan pengajuan penarikan ber-notifikasi
            Orang Tua, tutup kas harian teller, potong sukarela honorarium GTK, &amp; tutup rekening
            lulusan.
          </p>
        </div>
        <button
          type="button"
          disabled={refreshing}
          aria-busy={refreshing || undefined}
          onClick={() => void loadData(true)}
          className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5 self-start shrink-0 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {/* Tabs */}
      {availableTabs.length > 0 && (
        <div
          role="tablist"
          aria-label="Navigasi Pengayaan Tabungan"
          className="glass-card rounded-2xl p-2.5 flex flex-wrap gap-1.5 min-w-0"
        >
          {availableTabs.map((t) => {
            const Icon = t.icon;
            const active = effectiveTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  active
                    ? 'bg-emerald-700 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* TAB 1: SETORAN KOLEKTIF WALI KELAS */}
      {effectiveTab === 'BATCH' && (perms.isWaliKelas || perms.canViewSavings) && (
        <div className="space-y-5 min-w-0">
          {sessionActive && (perms.isWaliKelas || perms.canManageSavings) && (
            <form
              onSubmit={handleSubmitBatch}
              noValidate
              className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900">
                    Input Setoran Kolektif per Rombel (Wali Kelas → Pengelola Tabungan)
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                    Isi nominal setoran (kelipatan Rp 1.000) bagi siswa yang menabung hari ini.
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto min-w-0">
                  <select
                    aria-label="Pilih rombel kelas"
                    disabled={busy}
                    value={selectedClassroomId}
                    onChange={(e) => {
                      setSelectedClassroomId(e.target.value);
                      setBatchAmounts({});
                    }}
                    className="w-full sm:w-48 min-w-0 min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                  >
                    <option value="">-- Pilih Rombel / Semua --</option>
                    {classrooms.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <div className="relative w-full sm:w-56 min-w-0">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      aria-label="Cari nama siswa atau nomor rekening"
                      placeholder="Cari siswa / no. rekening..."
                      disabled={busy}
                      value={studentQuery}
                      onChange={(e) => setStudentQuery(e.target.value)}
                      className="w-full min-w-0 min-h-[38px] pl-8 pr-7 py-2 rounded-xl border border-slate-300 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    />
                    {studentQuery && (
                      <button
                        type="button"
                        onClick={() => setStudentQuery('')}
                        aria-label="Hapus pencarian siswa"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {!selectedClassroomId && !studentQuery.trim() && studentAccounts.length > 40 && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                  Menampilkan 40 dari {studentAccounts.length} siswa aktif. Pilih rombel atau
                  gunakan pencarian untuk menampilkan siswa tertentu.
                </p>
              )}

              <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-2xl divide-y divide-slate-100 bg-white">
                {classroomStudents.length === 0 ? (
                  <p className="text-xs text-slate-500 p-6 text-center">
                    Belum ada siswa dengan rekening tabungan aktif yang cocok.
                  </p>
                ) : (
                  classroomStudents.map((s) => {
                    const rawVal = batchAmounts[s.id] || '';
                    const parsedVal = rawVal.trim() === '' ? null : Number(rawVal);
                    const isInvalid =
                      parsedVal !== null &&
                      (!Number.isFinite(parsedVal) ||
                        !Number.isInteger(parsedVal) ||
                        parsedVal < 0 ||
                        (parsedVal > 0 && (parsedVal < 1000 || parsedVal % 1000 !== 0)));

                    return (
                      <div
                        key={s.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs min-w-0"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-slate-900 break-words">{s.owner_name}</p>
                          <p className="text-[10px] text-slate-500 font-mono break-all">
                            {s.account_number} • Saldo {formatRupiah(s.balance)}
                          </p>
                        </div>
                        <div className="shrink-0 text-right">
                          <input
                            type="number"
                            inputMode="numeric"
                            step={1000}
                            min={0}
                            disabled={busy}
                            placeholder="0"
                            aria-label={`Nominal setoran ${s.owner_name}`}
                            aria-invalid={isInvalid || undefined}
                            value={rawVal}
                            onChange={(e) =>
                              setBatchAmounts((prev) => ({
                                ...prev,
                                [s.id]: e.target.value,
                              }))
                            }
                            className={`w-28 sm:w-32 min-h-[36px] rounded-xl border px-2.5 py-1.5 text-right font-semibold tabular-nums focus:outline-none focus:ring-2 ${
                              isInvalid
                                ? 'border-rose-400 bg-rose-50/40 focus:ring-rose-500/20'
                                : 'border-slate-300 bg-white focus:ring-emerald-500/30 focus:border-emerald-600'
                            }`}
                          />
                          {isInvalid && (
                            <p className="text-[10px] text-rose-600 mt-0.5">Kelipatan Rp 1.000</p>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <input
                  type="text"
                  maxLength={300}
                  disabled={busy}
                  placeholder="Catatan setoran kelas (opsional)..."
                  value={batchNotes}
                  onChange={(e) => setBatchNotes(e.target.value)}
                  className="flex-1 min-w-0 min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 shrink-0">
                  <p className="text-xs font-bold text-slate-700 tabular-nums">
                    Total ({batchSummary.count} siswa):{' '}
                    <span className="text-emerald-700 text-sm">
                      {formatRupiah(batchSummary.total)}
                    </span>
                  </p>
                  <button
                    type="submit"
                    disabled={busy || batchSummary.count === 0 || batchSummary.invalidCount > 0}
                    aria-busy={busy || undefined}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-50 transition"
                  >
                    {busy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>Kirim Setoran Kolektif</span>
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Daftar Berita Acara Setoran Kolektif */}
          <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
            <h3 className="text-sm font-bold text-slate-900">
              Daftar Berita Acara Setoran Kolektif ({batchDeposits.length})
            </h3>
            {batchDeposits.length === 0 ? (
              <EmptyState
                compact
                icon={<Users className="w-5 h-5" />}
                title="Belum Ada Setoran Kolektif"
                description="Berita acara setoran kolektif yang dikirim Wali Kelas akan muncul di sini untuk diverifikasi teller."
              />
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="md:hidden space-y-2.5">
                  {batchDeposits.map((b) => (
                    <div
                      key={b.id}
                      className="modular-card rounded-2xl p-3.5 space-y-2.5 text-xs min-w-0"
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="min-w-0 flex-1">
                          <p className="font-mono font-bold text-emerald-700 break-all">
                            {b.batch_code}
                          </p>
                          <p className="font-bold text-slate-900 mt-0.5 break-words">
                            {b.classroom_name}
                          </p>
                          <p className="text-[11px] text-slate-500 break-words">
                            Wali Kelas: {b.submitted_by_name} • {b.deposit_date}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            b.status === 'DIVERIFIKASI'
                              ? 'bg-emerald-100 text-emerald-800'
                              : b.status === 'DITOLAK'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {b.status.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-xl px-3 py-2 tabular-nums">
                        <span className="text-slate-500">{b.item_count} siswa</span>
                        <strong className="text-slate-900 text-sm">
                          {formatRupiah(b.total_amount)}
                        </strong>
                      </div>

                      {b.rejection_reason && (
                        <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5 break-words">
                          Alasan penolakan: {b.rejection_reason}
                        </p>
                      )}

                      {b.status === 'MENUNGGU_SETOR_TELLER' &&
                        sessionActive &&
                        perms.canManageSavings && (
                          <div className="flex flex-wrap gap-2 pt-1.5 border-t border-slate-100">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                openConfirmModal({
                                  title: 'Verifikasi & Catat Setoran Kolektif?',
                                  description: `Pastikan uang fisik sebesar ${formatRupiah(b.total_amount)} (${b.item_count} siswa, ${b.classroom_name}) sudah diterima. Saldo seluruh siswa akan langsung bertambah.`,
                                  confirmLabel: 'Ya, Verifikasi & Catat',
                                  tone: 'emerald',
                                  payloadBuilder: () => ({
                                    action: 'VERIFY_BATCH_DEPOSIT',
                                    batch_id: b.id,
                                    decision: 'DIVERIFIKASI',
                                  }),
                                  successMessage: `Setoran kolektif ${b.batch_code} diverifikasi & saldo seluruh siswa telah diperbarui.`,
                                })
                              }
                              className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] font-bold transition"
                            >
                              Verifikasi &amp; Catat
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                openConfirmModal({
                                  title: 'Tolak Setoran Kolektif?',
                                  description: `Setoran kolektif ${b.batch_code} (${b.classroom_name}) akan ditandai DITOLAK dan saldo siswa tidak diubah.`,
                                  confirmLabel: 'Tolak Setoran',
                                  tone: 'rose',
                                  requiresReason: true,
                                  reasonLabel: 'Alasan Penolakan',
                                  reasonPlaceholder: 'Contoh: Uang fisik belum sesuai daftar',
                                  defaultReason: 'Uang fisik belum sesuai daftar',
                                  payloadBuilder: (reason) => ({
                                    action: 'VERIFY_BATCH_DEPOSIT',
                                    batch_id: b.id,
                                    decision: 'DITOLAK',
                                    reason,
                                  }),
                                  successMessage: 'Setoran kolektif ditolak.',
                                })
                              }
                              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-[11px] font-bold transition"
                            >
                              Tolak
                            </button>
                          </div>
                        )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-100">
                  <table className="w-full text-xs border-collapse min-w-[700px]">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70 whitespace-nowrap">
                        <th className="py-2.5 px-3">Kode &amp; Tanggal</th>
                        <th className="py-2.5 px-3">Kelas &amp; Pengirim</th>
                        <th className="py-2.5 px-3 text-right">Jumlah Siswa &amp; Total</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3 text-right">Aksi Teller</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {batchDeposits.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-50/70 transition">
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <p className="font-mono font-bold text-emerald-700">{b.batch_code}</p>
                            <p className="text-[10px] text-slate-500">{b.deposit_date}</p>
                          </td>
                          <td className="py-2.5 px-3">
                            <p className="font-bold text-slate-900 break-words">
                              {b.classroom_name}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              Wali Kelas: {b.submitted_by_name}
                            </p>
                            {b.rejection_reason && (
                              <p className="text-[10px] text-rose-600 mt-0.5 break-words">
                                Ditolak: {b.rejection_reason}
                              </p>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap tabular-nums">
                            <p className="font-extrabold text-slate-900">
                              {formatRupiah(b.total_amount)}
                            </p>
                            <p className="text-[10px] text-slate-500">{b.item_count} siswa</p>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                b.status === 'DIVERIFIKASI'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : b.status === 'DITOLAK'
                                    ? 'bg-rose-100 text-rose-800'
                                    : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {b.status.replace(/_/g, ' ')}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {b.status === 'MENUNGGU_SETOR_TELLER' &&
                              sessionActive &&
                              perms.canManageSavings && (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      openConfirmModal({
                                        title: 'Verifikasi & Catat Setoran Kolektif?',
                                        description: `Pastikan uang fisik sebesar ${formatRupiah(b.total_amount)} (${b.item_count} siswa, ${b.classroom_name}) sudah diterima. Saldo seluruh siswa akan langsung bertambah.`,
                                        confirmLabel: 'Ya, Verifikasi & Catat',
                                        tone: 'emerald',
                                        payloadBuilder: () => ({
                                          action: 'VERIFY_BATCH_DEPOSIT',
                                          batch_id: b.id,
                                          decision: 'DIVERIFIKASI',
                                        }),
                                        successMessage: `Setoran kolektif ${b.batch_code} diverifikasi & saldo seluruh siswa telah diperbarui.`,
                                      })
                                    }
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] font-bold transition"
                                  >
                                    Verifikasi &amp; Catat
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      openConfirmModal({
                                        title: 'Tolak Setoran Kolektif?',
                                        description: `Setoran kolektif ${b.batch_code} (${b.classroom_name}) akan ditandai DITOLAK.`,
                                        confirmLabel: 'Tolak Setoran',
                                        tone: 'rose',
                                        requiresReason: true,
                                        reasonLabel: 'Alasan Penolakan',
                                        reasonPlaceholder: 'Contoh: Uang fisik belum sesuai daftar',
                                        defaultReason: 'Uang fisik belum sesuai daftar',
                                        payloadBuilder: (reason) => ({
                                          action: 'VERIFY_BATCH_DEPOSIT',
                                          batch_id: b.id,
                                          decision: 'DITOLAK',
                                          reason,
                                        }),
                                        successMessage: 'Setoran kolektif ditolak.',
                                      })
                                    }
                                    className="min-h-[32px] px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-[11px] font-bold transition"
                                  >
                                    Tolak
                                  </button>
                                </div>
                              )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PENGAJUAN PENARIKAN TERENCANA */}
      {effectiveTab === 'PENARIKAN' && perms.canViewSavings && (
        <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
          <h2 className="text-sm font-bold text-slate-900">
            Antrean Pengajuan Penarikan Terencana ({withdrawalRequests.length})
          </h2>
          {withdrawalRequests.length === 0 ? (
            <EmptyState
              compact
              icon={<Banknote className="w-5 h-5" />}
              title="Belum Ada Pengajuan Penarikan"
              description="Pengajuan penarikan terencana yang dikirim nasabah atau orang tua akan muncul di sini."
            />
          ) : (
            <>
              {/* Mobile Cards */}
              <div className="md:hidden space-y-2.5">
                {withdrawalRequests.map((w) => (
                  <div
                    key={w.id}
                    className="modular-card rounded-2xl p-3.5 space-y-2.5 text-xs min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-900 break-words">{w.owner_name}</p>
                        <p className="text-[11px] text-slate-500 font-mono break-all">
                          {w.account?.account_number || '-'} • Saldo:{' '}
                          {formatRupiah(Number(w.account?.balance || 0))}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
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

                    <div className="flex items-center justify-between gap-2 bg-slate-50 rounded-xl px-3 py-2 tabular-nums">
                      <span className="text-slate-500">Rencana: {w.planned_date}</span>
                      <strong className="text-rose-700 text-sm">
                        {formatRupiah(w.requested_amount)}
                      </strong>
                    </div>

                    {w.notes && (
                      <p className="text-[11px] text-slate-600 bg-slate-50 rounded-xl px-2.5 py-1.5 break-words">
                        Catatan: {w.notes}
                      </p>
                    )}

                    {w.status === 'MENUNGGU' && sessionActive && perms.canManageSavings && (
                      <div className="flex flex-wrap gap-2 pt-1.5 border-t border-slate-100">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            openConfirmModal({
                              title: 'Cairkan Pengajuan Penarikan?',
                              description: `Penarikan atas nama ${w.owner_name} sebesar ${formatRupiah(w.requested_amount)} akan dicairkan (fee otomatis dihitung sesuai tier aktif) dan notifikasi dikirim ke nasabah/orang tua.`,
                              confirmLabel: 'Ya, Cairkan',
                              tone: 'emerald',
                              payloadBuilder: () => ({
                                action: 'PROCESS_WITHDRAWAL_REQUEST',
                                id: w.id,
                                decision: 'DICAIRKAN',
                              }),
                              successMessage:
                                'Penarikan berhasil dicairkan, fee masuk antrean BKU, & notifikasi real-time terkirim ke Orang Tua/Nasabah.',
                            })
                          }
                          className="flex-1 min-h-[38px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] font-bold transition"
                        >
                          Cairkan
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            openConfirmModal({
                              title: 'Tolak Pengajuan Penarikan?',
                              description: `Pengajuan penarikan ${w.owner_name} sebesar ${formatRupiah(w.requested_amount)} akan ditolak.`,
                              confirmLabel: 'Tolak Pengajuan',
                              tone: 'rose',
                              requiresReason: true,
                              reasonLabel: 'Catatan Penolakan',
                              reasonPlaceholder: 'Contoh: Saldo belum mencukupi / jadwal belum sesuai',
                              defaultReason: 'Ditolak oleh Pengelola Tabungan',
                              payloadBuilder: (reason) => ({
                                action: 'PROCESS_WITHDRAWAL_REQUEST',
                                id: w.id,
                                decision: 'DITOLAK',
                                reviewer_notes: reason,
                              }),
                              successMessage: 'Pengajuan penarikan ditolak.',
                            })
                          }
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-[11px] font-bold transition"
                        >
                          Tolak
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-100">
                <table className="w-full text-xs border-collapse min-w-[680px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70 whitespace-nowrap">
                      <th className="py-2.5 px-3">Nasabah &amp; Rekening</th>
                      <th className="py-2.5 px-3">Tanggal Rencana</th>
                      <th className="py-2.5 px-3 text-right">Nominal Diajukan</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {withdrawalRequests.map((w) => (
                      <tr key={w.id} className="hover:bg-slate-50/70 transition">
                        <td className="py-2.5 px-3">
                          <p className="font-bold text-slate-900 break-words">{w.owner_name}</p>
                          <p className="text-[10px] text-slate-500 font-mono">
                            {w.account?.account_number || '-'} • Saldo:{' '}
                            {formatRupiah(Number(w.account?.balance || 0))}
                          </p>
                          {w.notes && (
                            <p className="text-[10px] text-slate-500 mt-0.5 break-words">
                              {w.notes}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">{w.planned_date}</td>
                        <td className="py-2.5 px-3 text-right font-extrabold text-rose-700 tabular-nums whitespace-nowrap">
                          {formatRupiah(w.requested_amount)}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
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
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {w.status === 'MENUNGGU' && sessionActive && perms.canManageSavings && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  openConfirmModal({
                                    title: 'Cairkan Pengajuan Penarikan?',
                                    description: `Penarikan atas nama ${w.owner_name} sebesar ${formatRupiah(w.requested_amount)} akan dicairkan (fee otomatis dihitung sesuai tier aktif) dan notifikasi dikirim ke nasabah/orang tua.`,
                                    confirmLabel: 'Ya, Cairkan',
                                    tone: 'emerald',
                                    payloadBuilder: () => ({
                                      action: 'PROCESS_WITHDRAWAL_REQUEST',
                                      id: w.id,
                                      decision: 'DICAIRKAN',
                                    }),
                                    successMessage:
                                      'Penarikan berhasil dicairkan, fee masuk antrean BKU, & notifikasi real-time terkirim ke Orang Tua/Nasabah.',
                                  })
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] font-bold transition"
                              >
                                Cairkan
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  openConfirmModal({
                                    title: 'Tolak Pengajuan Penarikan?',
                                    description: `Pengajuan penarikan ${w.owner_name} sebesar ${formatRupiah(w.requested_amount)} akan ditolak.`,
                                    confirmLabel: 'Tolak Pengajuan',
                                    tone: 'rose',
                                    requiresReason: true,
                                    reasonLabel: 'Catatan Penolakan',
                                    reasonPlaceholder: 'Contoh: Saldo belum mencukupi',
                                    defaultReason: 'Ditolak oleh Pengelola Tabungan',
                                    payloadBuilder: (reason) => ({
                                      action: 'PROCESS_WITHDRAWAL_REQUEST',
                                      id: w.id,
                                      decision: 'DITOLAK',
                                      reviewer_notes: reason,
                                    }),
                                    successMessage: 'Pengajuan penarikan ditolak.',
                                  })
                                }
                                className="min-h-[32px] px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 text-[11px] font-bold transition"
                              >
                                Tolak
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: TUTUP KAS HARIAN TELLER */}
      {effectiveTab === 'TELLER' && perms.canViewSavings && (
        <div className="space-y-5 min-w-0">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="glass-card rounded-2xl p-4 min-w-0">
              <p className="text-[11px] font-semibold text-emerald-700">Setoran Hari Ini</p>
              <p className="text-sm sm:text-lg font-extrabold text-emerald-700 mt-1 tabular-nums break-words">
                {formatRupiah(todaySummary.totalDeposit)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4 min-w-0">
              <p className="text-[11px] font-semibold text-rose-700">Penarikan Hari Ini</p>
              <p className="text-sm sm:text-lg font-extrabold text-rose-700 mt-1 tabular-nums break-words">
                {formatRupiah(todaySummary.totalWithdrawal)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4 min-w-0">
              <p className="text-[11px] font-semibold text-indigo-700">Fee Penarikan Hari Ini</p>
              <p className="text-sm sm:text-lg font-extrabold text-indigo-700 mt-1 tabular-nums break-words">
                {formatRupiah(todaySummary.totalFee)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4 bg-emerald-50/40 border border-emerald-200 min-w-0">
              <p className="text-[11px] font-semibold text-emerald-900">Arus Kas Bersih Teller</p>
              <p className="text-sm sm:text-lg font-extrabold text-emerald-900 mt-1 tabular-nums break-words">
                {formatRupiah(todaySummary.netCashFlow)}
              </p>
            </div>
          </div>

          {sessionActive && perms.canManageSavings && (
            <form
              onSubmit={handleSubmitDailyClosing}
              noValidate
              className="glass-card rounded-3xl p-5 sm:p-6 space-y-3.5 min-w-0"
            >
              <h2 className="text-sm font-bold text-slate-900">
                Catat Rekonsiliasi &amp; Tutup Kas Harian Teller
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div className="min-w-0">
                  <label
                    htmlFor="closing-date"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Tanggal Tutup Kas
                  </label>
                  <input
                    id="closing-date"
                    type="date"
                    disabled={busy}
                    value={closingDate}
                    onChange={(e) => setClosingDate(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="closing-cash"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Uang Fisik Dihitung (Rp)
                  </label>
                  <input
                    id="closing-cash"
                    type="number"
                    inputMode="numeric"
                    disabled={busy}
                    value={physicalCashInput}
                    onChange={(e) => setPhysicalCashInput(e.target.value)}
                    className={`${INPUT_CLS} font-bold tabular-nums`}
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="closing-notes"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Catatan Rekonsiliasi
                  </label>
                  <input
                    id="closing-notes"
                    type="text"
                    maxLength={500}
                    disabled={busy}
                    value={closingNotes}
                    onChange={(e) => setClosingNotes(e.target.value)}
                    placeholder="Cocok / penjelasan selisih..."
                    className={INPUT_CLS}
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                aria-busy={busy || undefined}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 inline-flex items-center gap-1.5 transition"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Simpan Tutup Kas Harian</span>
              </button>
            </form>
          )}

          <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
            <h3 className="text-sm font-bold text-slate-900">
              Riwayat Tutup Kas Harian ({dailyClosings.length})
            </h3>
            {dailyClosings.length === 0 ? (
              <EmptyState
                compact
                icon={<ClipboardCheck className="w-5 h-5" />}
                title="Belum Ada Riwayat Tutup Kas"
                description="Catatan rekonsiliasi uang fisik harian teller akan tersimpan di sini."
              />
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="md:hidden space-y-2.5">
                  {dailyClosings.map((c) => (
                    <div
                      key={c.id}
                      className="modular-card rounded-2xl p-3.5 space-y-2 text-xs min-w-0 tabular-nums"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{c.closing_date}</span>
                        <span
                          className={`font-bold ${
                            Number(c.cash_discrepancy) === 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {Number(c.cash_discrepancy) === 0
                            ? 'Cocok (Rp 0)'
                            : `Selisih: ${formatRupiah(c.cash_discrepancy)}`}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-xl p-2.5 text-[11px]">
                        <div>
                          <span className="text-slate-400 block">Setor / Tarik</span>
                          <span className="font-semibold text-slate-800">
                            +{formatRupiah(c.total_deposit)} / -{formatRupiah(c.total_withdrawal)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Fee</span>
                          <span className="font-semibold text-indigo-700">
                            {formatRupiah(c.total_fee)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Kas Bersih</span>
                          <span className="font-semibold text-slate-800">
                            {formatRupiah(c.net_cash_flow)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Uang Fisik</span>
                          <span className="font-semibold text-slate-800">
                            {formatRupiah(c.physical_cash_counted)}
                          </span>
                        </div>
                      </div>
                      {c.notes && (
                        <p className="text-[11px] text-slate-500 break-words">{c.notes}</p>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-100">
                  <table className="w-full text-xs border-collapse min-w-[640px]">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left bg-slate-50/70 whitespace-nowrap">
                        <th className="py-2.5 px-3">Tanggal</th>
                        <th className="py-2.5 px-3 text-right">Setor / Tarik</th>
                        <th className="py-2.5 px-3 text-right">Fee</th>
                        <th className="py-2.5 px-3 text-right">Kas Bersih / Fisik</th>
                        <th className="py-2.5 px-3 text-right">Selisih</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white tabular-nums">
                      {dailyClosings.map((c) => (
                        <tr key={c.id} className="hover:bg-slate-50/70 transition">
                          <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap">
                            {c.closing_date}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            +{formatRupiah(c.total_deposit)} / -{formatRupiah(c.total_withdrawal)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-indigo-700 whitespace-nowrap">
                            {formatRupiah(c.total_fee)}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {formatRupiah(c.net_cash_flow)} /{' '}
                            {formatRupiah(c.physical_cash_counted)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-bold whitespace-nowrap ${
                              Number(c.cash_discrepancy) === 0
                                ? 'text-emerald-700'
                                : 'text-rose-700'
                            }`}
                          >
                            {Number(c.cash_discrepancy) === 0
                              ? 'Cocok (Rp 0)'
                              : formatRupiah(c.cash_discrepancy)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: POTONG SUKARELA HONORARIUM GTK & TUTUP REKENING LULUSAN */}
      {effectiveTab === 'GTK_CLOSE' && (perms.canViewSavings || perms.canManageHonor) && (
        <div className="grid lg:grid-cols-2 gap-5 min-w-0">
          <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-3.5 min-w-0 self-start">
            <h2 className="text-sm font-bold text-slate-900">
              Setoran Sukarela Honorarium GTK → Tabungan GTK
            </h2>
            <p className="text-xs text-slate-500 leading-relaxed">
              Daftar rekening GTK yang mengaktifkan penyisihan sukarela dari honorarium bulanan.
            </p>
            {activeGtkAutoSave.length === 0 ? (
              <EmptyState
                compact
                icon={<Calculator className="w-5 h-5" />}
                title="Belum Ada GTK Terdaftar"
                description="Belum ada GTK yang mengaktifkan opsi tabungan sukarela dari Portal Personal GTK."
              />
            ) : (
              <div className="space-y-2.5">
                {activeGtkAutoSave.map((g) => (
                  <div
                    key={g.id}
                    className="rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-2.5 text-xs min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-slate-900 break-words">{g.owner_name}</p>
                      <p className="text-[11px] text-slate-500 font-mono break-all">
                        {g.account_number} • Setoran:{' '}
                        <strong className="text-emerald-700 tabular-nums">
                          {formatRupiah(g.auto_save_amount || 0)}
                        </strong>
                      </p>
                    </div>
                    {canExecuteGtkAutoSave && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          openConfirmModal({
                            title: 'Catat Setoran Sukarela Honorarium GTK?',
                            description: `Setoran sukarela sebesar ${formatRupiah(g.auto_save_amount || 0)} untuk ${g.owner_name} (${g.account_number}) periode ${getTodayWibIso().slice(0, 7)} akan dicatat ke saldo tabungan.`,
                            confirmLabel: 'Ya, Setor Bulan Ini',
                            tone: 'emerald',
                            payloadBuilder: () => ({
                              action: 'EXECUTE_GTK_AUTO_SAVE_DEPOSIT',
                              account_id: g.id,
                              amount: g.auto_save_amount || 0,
                              period_label: getTodayWibIso().slice(0, 7),
                            }),
                            successMessage: `Setoran sukarela honorarium ${g.owner_name} (${formatRupiah(g.auto_save_amount || 0)}) berhasil dicatat.`,
                          })
                        }
                        className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] font-bold shrink-0 transition"
                      >
                        Setor Bulan Ini
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {sessionActive && perms.canManageSavings && (
            <form
              onSubmit={handleRequestCloseAccount}
              noValidate
              className="glass-card rounded-3xl p-5 sm:p-6 space-y-3.5 min-w-0 self-start"
            >
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <UserX className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Penutupan Rekening Resmi (Siswa Lulus / Mutasi / Berhenti)</span>
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Mencairkan 100% sisa saldo (fee 0%), menonaktifkan rekening, mengirim notifikasi ke
                keluarga, dan mencatatnya di Audit Log.
              </p>
              <div className="min-w-0">
                <label
                  htmlFor="close-account-select"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Pilih Rekening Aktif <span className="text-rose-600">*</span>
                </label>
                <select
                  id="close-account-select"
                  required
                  disabled={busy}
                  value={closeAccountId}
                  onChange={(e) => setCloseAccountId(e.target.value)}
                  className={INPUT_CLS}
                >
                  <option value="">-- Pilih Rekening --</option>
                  {activeAccounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.owner_name} ({a.account_number}) — Saldo {formatRupiah(a.balance)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="close-account-reason"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Alasan Penutupan Rekening <span className="text-rose-600">*</span>
                </label>
                <input
                  id="close-account-reason"
                  type="text"
                  required
                  minLength={5}
                  maxLength={300}
                  disabled={busy}
                  value={closeReason}
                  onChange={(e) => setCloseReason(e.target.value)}
                  className={INPUT_CLS}
                />
              </div>
              <button
                type="submit"
                disabled={busy || !closeAccountId}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-bold transition"
              >
                Cairkan Penuh &amp; Tutup Rekening
              </button>
            </form>
          )}
        </div>
      )}

      {/* Modal Konfirmasi Aksi Finansial & Penolakan */}
      {sessionActive && confirmModal && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="pengayaan-confirm-title"
          aria-describedby="pengayaan-confirm-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={confirmModalRef}
            className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`rounded-2xl p-2.5 shrink-0 ${
                    confirmModal.tone === 'rose'
                      ? 'bg-rose-100 text-rose-700'
                      : 'bg-emerald-100 text-emerald-700'
                  }`}
                >
                  {confirmModal.tone === 'rose' ? (
                    <AlertTriangle className="w-5 h-5" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <h3 id="pengayaan-confirm-title" className="text-base font-bold text-slate-900">
                    {confirmModal.title}
                  </h3>
                  <p
                    id="pengayaan-confirm-desc"
                    className="text-xs text-slate-600 mt-1 leading-relaxed break-words"
                  >
                    {confirmModal.description}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={closeConfirmModal}
                aria-label="Tutup modal konfirmasi"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleConfirmModalSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              {confirmModal.requiresReason && (
                <div className="px-5 pb-4 sm:px-6 space-y-1.5 overflow-y-auto flex-1 min-h-0">
                  <label
                    htmlFor="confirm-reason-input"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    {confirmModal.reasonLabel || 'Alasan'} <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="confirm-reason-input"
                    type="text"
                    required
                    maxLength={300}
                    disabled={busy}
                    value={confirmReason}
                    onChange={(e) => {
                      setConfirmReason(e.target.value);
                      if (confirmError) setConfirmError(null);
                    }}
                    placeholder={confirmModal.reasonPlaceholder || 'Tuliskan alasan...'}
                    className={INPUT_CLS}
                  />
                  {confirmError && (
                    <p role="alert" className="text-[11px] font-medium text-rose-600">
                      {confirmError}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  onClick={closeConfirmModal}
                  disabled={busy}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  aria-busy={busy || undefined}
                  className={`w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50 transition shadow-xs ${
                    confirmModal.tone === 'rose'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-emerald-700 hover:bg-emerald-800'
                  }`}
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{busy ? 'Memproses...' : confirmModal.confirmLabel}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <SessionExpiredModal
        open={showSessionExpiredModal}
        loginHref={LOGIN_HREF}
        onDismiss={() => {
          setSessionExpired(false);
          setUnauthDismissed(true);
        }}
      />
    </div>
  );
}
