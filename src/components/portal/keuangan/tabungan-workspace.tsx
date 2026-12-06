'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  History,
  Percent,
  PiggyBank,
  RefreshCw,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { DEFAULT_WITHDRAWAL_FEE_TIERS, type SavingsFeeTier } from '@/lib/domain/tabungan-fee';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  ErrorState,
  LoadingState,
  PermissionDeniedState,
  SessionExpiredModal,
} from '@/components/ui/state-views';
import { SavingsSlipModal } from './savings-slip-modal';
import type { SavingsSlipData } from '@/lib/cards/savings-slip-png';
import type {
  GtkCandidate,
  PublicCandidate,
  SavingsAccountRow,
  SavingsTransactionRow,
  StudentCandidate,
  TabunganPostResponse,
  TabunganSection,
} from './tabungan/types';
import {
  BukaRekeningSection,
  TransaksiSection,
} from './tabungan/transaksi-and-buka-rekening-sections';
import { RekapSection } from './tabungan/rekap-section';
import { AturanFeeSection } from './tabungan/aturan-fee-section';

async function safeParseJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function TabunganWorkspace({ section }: { section: TabunganSection }) {
  const pathname = usePathname();
  const { user, roles, loading: sessionLoading, hasPermission } = usePortalSession();
  const requiresManage =
    section === 'buka-rekening' || section === 'transaksi' || section === 'aturan-fee';
  const canView = hasPermission(
    requiresManage ? PERMISSIONS.TABUNGAN_MANAGE : PERMISSIONS.TABUNGAN_VIEW
  );
  const canManage = hasPermission(PERMISSIONS.TABUNGAN_MANAGE);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [apiForbidden, setApiForbidden] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [unauthDismissed, setUnauthDismissed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [accounts, setAccounts] = useState<SavingsAccountRow[]>([]);
  const [transactions, setTransactions] = useState<SavingsTransactionRow[]>([]);
  const [feeTiers, setFeeTiers] = useState<SavingsFeeTier[]>(DEFAULT_WITHDRAWAL_FEE_TIERS);
  const [editingTiers, setEditingTiers] = useState<SavingsFeeTier[]>([]);
  const [students, setStudents] = useState<StudentCandidate[]>([]);
  const [teachers, setTeachers] = useState<GtkCandidate[]>([]);
  const [tuStaff, setTuStaff] = useState<GtkCandidate[]>([]);
  const [publicUsers, setPublicUsers] = useState<PublicCandidate[]>([]);
  const [activeSlip, setActiveSlip] = useState<SavingsSlipData | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const submittingRef = useRef(false);

  const isUnauthenticated = !sessionLoading && !user;
  const isForbidden = apiForbidden || (!sessionLoading && Boolean(user) && !canView);
  const effectiveCanManage = canManage && !isUnauthenticated && !sessionExpired;
  const showSessionExpiredModal = sessionExpired || (isUnauthenticated && !unauthDismissed);
  const loginHref = `/login?next=${encodeURIComponent(pathname || `/portal/keuangan/tabungan/${section}`)}`;

  const handleUnauthorized = useCallback(() => {
    clearPortalSessionCache();
    setSessionExpired(true);
    setActiveSlip(null);
  }, []);

  const handleOpenSlip = useCallback(
    (slip: SavingsSlipData) => {
      if (isUnauthenticated || sessionExpired) {
        handleUnauthorized();
        return;
      }
      setActiveSlip(slip);
    },
    [isUnauthenticated, sessionExpired, handleUnauthorized]
  );

  const showToast = useCallback((type: 'ok' | 'err', msg: string) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, msg });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const loadData = useCallback(
    async (isManualRefresh = false, signal?: AbortSignal) => {
      if (!user) {
        handleUnauthorized();
        setLoading(false);
        setRefreshing(false);
        return;
      }
      if (!canView) {
        setApiForbidden(true);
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
        const res = await fetch('/api/keuangan/tabungan', { cache: 'no-store', signal });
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
            typeof data.error === 'string' ? data.error : 'Gagal memuat data buku tabungan.'
          );
        }

        hasLoadedOnceRef.current = true;
        setApiForbidden(false);
        setLoadError(null);
        setAccounts(Array.isArray(data.accounts) ? (data.accounts as SavingsAccountRow[]) : []);
        setTransactions(
          Array.isArray(data.transactions) ? (data.transactions as SavingsTransactionRow[]) : []
        );
        const loadedTiers: SavingsFeeTier[] =
          Array.isArray(data.feeTiers) && data.feeTiers.length > 0
            ? (data.feeTiers as SavingsFeeTier[])
            : DEFAULT_WITHDRAWAL_FEE_TIERS;
        setFeeTiers(loadedTiers);
        setEditingTiers(loadedTiers);
        setStudents(Array.isArray(data.students) ? (data.students as StudentCandidate[]) : []);
        setTeachers(Array.isArray(data.teachers) ? (data.teachers as GtkCandidate[]) : []);
        setTuStaff(Array.isArray(data.tuStaff) ? (data.tuStaff as GtkCandidate[]) : []);
        setPublicUsers(
          Array.isArray(data.publicUsers) ? (data.publicUsers as PublicCandidate[]) : []
        );
      } catch (e) {
        if (signal?.aborted || reqId !== requestIdRef.current) return;
        const msg = e instanceof Error ? e.message : 'Gagal memuat data buku tabungan.';
        setLoadError(msg);
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, canView, handleUnauthorized]
  );

  useEffect(() => {
    if (sessionLoading || !user || !canView) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void loadData(false, controller.signal);
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [sessionLoading, user, canView, loadData]);

  const postTabungan = useCallback(
    async (body: unknown, successMsg: string): Promise<TabunganPostResponse | false> => {
      if (submittingRef.current) return false;
      if (!user) {
        handleUnauthorized();
        return false;
      }
      if (!canManage) {
        showToast('err', 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengubah data tabungan.');
        return false;
      }

      submittingRef.current = true;
      setSubmitting(true);
      try {
        const res = await fetch('/api/keuangan/tabungan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (res.status === 401) {
          handleUnauthorized();
          return false;
        }
        const raw = await safeParseJson(res);
        const data = raw as unknown as TabunganPostResponse;
        if (res.status === 403) {
          if (requiresManage) {
            setApiForbidden(true);
          }
          showToast(
            'err',
            typeof raw.error === 'string'
              ? raw.error
              : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk aksi ini.'
          );
          return false;
        }
        if (!res.ok) {
          showToast('err', typeof raw.error === 'string' ? raw.error : 'Terjadi kesalahan.');
          return false;
        }
        showToast('ok', successMsg);
        await loadData(true);
        return data;
      } catch {
        showToast('err', 'Gagal terhubung ke server.');
        return false;
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [user, canManage, requiresManage, handleUnauthorized, showToast, loadData]
  );

  if (sessionLoading || (loading && !isUnauthenticated && !sessionExpired && !isForbidden)) {
    return (
      <div className="max-w-7xl mx-auto">
        <LoadingState
          title="Memuat buku tabungan digital..."
          description="Menyiapkan data rekening, transaksi, aturan fee penarikan, dan hak akses Anda."
        />
      </div>
    );
  }

  if (isForbidden) {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  const totalTabungan = accounts.reduce((sum, a) => sum + Number(a.balance || 0), 0);
  const totalFeePenarikan = transactions
    .filter((t) => t.transaction_type === 'TARIK')
    .reduce((sum, t) => sum + Number(t.fee_amount || 0), 0);

  return (
    <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      {/* Toast Notification (Floating Top-Right di bawah Navbar) */}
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
            <span className="break-words">{toast.msg}</span>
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
              Sesi login Anda telah berakhir. Masuk kembali untuk melanjutkan transaksi tabungan.
            </p>
          </div>
          <Link
            href={loginHref}
            className="inline-flex items-center justify-center px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold shrink-0 transition"
          >
            Masuk Kembali
          </Link>
        </div>
      )}

      {loadError && (
        <ErrorState
          compact
          title="Gagal Memuat Data Tabungan"
          message={loadError}
          onRetry={() => void loadData(true)}
          retrying={refreshing}
        />
      )}

      {/* Header & Tab Navigation */}
      <div className="glass-card rounded-3xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 flex items-center gap-2 tracking-tight">
              <PiggyBank className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Tabungan Digital Warga &amp; Umum</span>
            </h1>
            {!canManage && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600">
                <Eye className="w-3 h-3" />
                Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Kelola pembukaan buku rekening, transaksi setor &amp; penarikan dengan fee otomatis, serta rekapitulasi saldo.
          </p>
        </div>

        {/* Tab Buttons */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={refreshing}
            aria-busy={refreshing || undefined}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-50 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memuat...' : 'Muat Ulang'}
          </button>
          {canManage && (
            <Link
              href="/portal/keuangan/tabungan/transaksi"
              aria-current={section === 'transaksi' ? 'page' : undefined}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                section === 'transaksi'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <Wallet className="w-3.5 h-3.5" /> Transaksi Setor / Tarik
            </Link>
          )}
          {canManage && (
            <Link
              href="/portal/keuangan/tabungan/buka-rekening"
              aria-current={section === 'buka-rekening' ? 'page' : undefined}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                section === 'buka-rekening'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <User className="w-3.5 h-3.5" /> Buka Rekening
            </Link>
          )}
          <Link
            href="/portal/keuangan/tabungan/rekap"
            aria-current={section === 'rekap' ? 'page' : undefined}
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              section === 'rekap'
                ? 'bg-emerald-700 text-white shadow-xs'
                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
            }`}
          >
            <History className="w-3.5 h-3.5" /> Rekapitulasi
          </Link>
          {canManage && (
            <Link
              href="/portal/keuangan/tabungan/aturan-fee"
              aria-current={section === 'aturan-fee' ? 'page' : undefined}
              className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                section === 'aturan-fee'
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              <Percent className="w-3.5 h-3.5" /> Aturan Fee Penarikan
            </Link>
          )}
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="modular-card rounded-2xl p-4 sm:p-5 min-w-0">
          <p className="text-xs text-slate-500">Pengelola Tabungan</p>
          <p className="font-bold text-slate-900 mt-1 text-sm sm:text-base break-words">
            Admin &amp; Petugas Tabungan
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Siswa, Guru, TU &amp; Warga Umum</p>
        </div>
        <div className="modular-card rounded-2xl p-4 sm:p-5 min-w-0">
          <p className="text-xs text-slate-500">Jumlah Rekening Aktif</p>
          <p className="font-bold text-slate-900 text-base sm:text-lg mt-1 tabular-nums break-words">
            {accounts.length} Rekening
          </p>
          <p className="text-[11px] text-emerald-600 mt-0.5">Semua peran terdaftar</p>
        </div>
        <div className="modular-card rounded-2xl p-4 sm:p-5 min-w-0">
          <p className="text-xs text-slate-500">Total Saldo Terkumpul</p>
          <p className="font-bold text-emerald-700 text-sm sm:text-lg mt-1 tabular-nums break-words">
            {formatRupiah(totalTabungan)}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">Dana simpanan aktif</p>
        </div>
        <div className="modular-card rounded-2xl p-4 sm:p-5 border border-amber-200/70 bg-amber-50/40 min-w-0">
          <p className="text-xs text-amber-800">Total Fee Penarikan</p>
          <p className="font-bold text-amber-900 text-sm sm:text-lg mt-1 tabular-nums break-words">
            {formatRupiah(totalFeePenarikan)}
          </p>
          <p className="text-[11px] text-amber-700 mt-0.5">Akumulasi pendapatan fee</p>
        </div>
      </div>

      {section === 'transaksi' && (
        <TransaksiSection
          canManage={effectiveCanManage}
          accounts={accounts}
          transactions={transactions}
          feeTiers={feeTiers}
          submitting={submitting}
          postTabungan={postTabungan}
          showToast={showToast}
          onOpenSlip={handleOpenSlip}
        />
      )}

      {section === 'buka-rekening' && (
        <BukaRekeningSection
          canManage={canManage}
          accounts={accounts}
          students={students}
          teachers={teachers}
          tuStaff={tuStaff}
          publicUsers={publicUsers}
          submitting={submitting}
          postTabungan={postTabungan}
          showToast={showToast}
        />
      )}

      {section === 'rekap' && (
        <RekapSection
          accounts={accounts}
          transactions={transactions}
          onOpenSlip={handleOpenSlip}
        />
      )}

      {section === 'aturan-fee' && (
        <AturanFeeSection
          canManage={effectiveCanManage}
          savedTiers={feeTiers}
          editingTiers={editingTiers}
          setEditingTiers={setEditingTiers}
          onFeeTiersSaved={(tiers) => {
            setFeeTiers(tiers);
            setEditingTiers(tiers);
          }}
          submitting={submitting}
          postTabungan={postTabungan}
          showToast={showToast}
        />
      )}

      {activeSlip && (
        <SavingsSlipModal slip={activeSlip} onClose={() => setActiveSlip(null)} />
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
