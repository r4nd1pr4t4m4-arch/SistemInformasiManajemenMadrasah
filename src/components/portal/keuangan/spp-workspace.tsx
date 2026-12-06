'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AlertTriangle, CheckCircle2, Eye, RefreshCw, X } from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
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
import { SppSlipModal } from './spp-slip-modal';
import type { SppSlipData } from '@/lib/cards/spp-slip-png';
import type {
  BillRow,
  FeeTypeRow,
  SiblingGroupRow,
  SppSection,
  StudentOption,
} from './spp/types';
import {
  JenisBiayaSection,
  TerbitkanSection,
} from './spp/jenis-biaya-and-terbitkan-sections';
import { PembayaranSection } from './spp/pembayaran-section';
import { KelompokSaudaraSection } from './spp/kelompok-saudara-section';

async function safeParseJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function SppWorkspace({ section }: { section: SppSection }) {
  const pathname = usePathname();
  const { user, roles, loading: sessionLoading, hasPermission } = usePortalSession();
  const requiredViewPermission =
    section === 'terbitkan' ? PERMISSIONS.SPP_MANAGE : PERMISSIONS.SPP_VIEW;
  const canView = hasPermission(requiredViewPermission);
  const canManage = hasPermission(PERMISSIONS.SPP_MANAGE);
  const needsStudents = section === 'terbitkan' || section === 'kelompok-saudara';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [apiForbidden, setApiForbidden] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [unauthDismissed, setUnauthDismissed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [students, setStudents] = useState<StudentOption[]>([]);
  const [feeTypes, setFeeTypes] = useState<FeeTypeRow[]>([]);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [siblingGroups, setSiblingGroups] = useState<SiblingGroupRow[]>([]);
  const [activeSppSlip, setActiveSppSlip] = useState<SppSlipData | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const submittingRef = useRef(false);

  const isUnauthenticated = !sessionLoading && !user;
  const isForbidden = apiForbidden || (!sessionLoading && Boolean(user) && !canView);
  const showSessionExpiredModal = sessionExpired || (isUnauthenticated && !unauthDismissed);

  const loginHref = `/login?next=${encodeURIComponent(pathname || '/portal/keuangan/spp/jenis-biaya')}`;

  const handleUnauthorized = useCallback(() => {
    clearPortalSessionCache();
    setSessionExpired(true);
    setActiveSppSlip(null);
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
        const sppPromise = fetch('/api/keuangan/spp', { cache: 'no-store', signal });
        const biPromise = needsStudents
          ? fetch('/api/akademik/buku-induk', { cache: 'no-store', signal })
          : Promise.resolve(null);

        const [sppRes, biRes] = await Promise.all([sppPromise, biPromise]);

        if (sppRes.status === 401 || biRes?.status === 401) {
          if (reqId !== requestIdRef.current) return;
          handleUnauthorized();
          return;
        }
        if (sppRes.status === 403) {
          if (reqId !== requestIdRef.current) return;
          setApiForbidden(true);
          return;
        }

        const [spp, bi] = await Promise.all([
          safeParseJson(sppRes),
          biRes ? safeParseJson(biRes) : Promise.resolve<Record<string, unknown>>({}),
        ]);

        if (reqId !== requestIdRef.current) return;
        if (!sppRes.ok) {
          throw new Error(
            typeof spp.error === 'string' ? spp.error : 'Gagal memuat data SPP.'
          );
        }

        hasLoadedOnceRef.current = true;
        setApiForbidden(false);
        setLoadError(null);
        if (needsStudents) {
          setStudents(
            biRes?.ok && Array.isArray(bi.students)
              ? (bi.students as StudentOption[])
              : []
          );
        }
        setFeeTypes(Array.isArray(spp.feeTypes) ? (spp.feeTypes as FeeTypeRow[]) : []);
        setBills(Array.isArray(spp.bills) ? (spp.bills as BillRow[]) : []);
        setSiblingGroups(
          Array.isArray(spp.siblingGroups) ? (spp.siblingGroups as SiblingGroupRow[]) : []
        );
      } catch (e) {
        if (signal?.aborted || reqId !== requestIdRef.current) return;
        setLoadError(e instanceof Error ? e.message : 'Gagal terhubung ke server.');
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, canView, needsStudents, handleUnauthorized]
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

  const postSpp = useCallback(
    async (body: unknown, successMsg: string) => {
      if (submittingRef.current) return false;
      if (!user) {
        handleUnauthorized();
        return false;
      }
      if (!canManage) {
        showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengubah data SPP.', 'err');
        return false;
      }

      submittingRef.current = true;
      setSubmitting(true);
      try {
        const res = await fetch('/api/keuangan/spp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });

        if (res.status === 401) {
          handleUnauthorized();
          return false;
        }

        const data = await safeParseJson(res);
        if (res.status === 403) {
          showToast(
            typeof data.error === 'string'
              ? data.error
              : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk aksi ini.',
            'err'
          );
          return false;
        }
        if (!res.ok) {
          showToast(
            typeof data.error === 'string' ? data.error : 'Terjadi kesalahan saat menyimpan data.',
            'err'
          );
          return false;
        }

        showToast(successMsg, 'ok');
        await loadData(true);
        return true;
      } catch {
        showToast('Terjadi kesalahan jaringan. Silakan coba lagi.', 'err');
        return false;
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [user, canManage, handleUnauthorized, showToast, loadData]
  );

  if (sessionLoading || (loading && !isUnauthenticated && !sessionExpired && !isForbidden)) {
    return (
      <div className="max-w-7xl mx-auto">
        <LoadingState
          title="Memuat data SPP & Iuran Komite..."
          description="Menyiapkan master jenis biaya, ringkasan tagihan, dan hak akses akun Anda."
        />
      </div>
    );
  }

  if (isForbidden) {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  const totalTunggakan = bills.reduce(
    (sum, b) => sum + Math.max(0, Number(b.amount) - Number(b.paid_amount)),
    0
  );

  return (
    <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {section === 'jenis-biaya'
                ? 'Master Jenis Biaya SPP & Komite'
                : section === 'terbitkan'
                ? 'Terbitkan Tagihan Siswa'
                : section === 'pembayaran'
                ? 'Pembayaran & Riwayat Tagihan SPP'
                : 'Kelompok Saudara (N -> N-1)'}
            </h1>
            {!canManage && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[11px] font-semibold text-slate-600">
                <Eye className="w-3 h-3" />
                Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-relaxed">
            Pengelolaan tagihan SPP, iuran komite, potongan kelompok saudara, dan kwitansi pembayaran.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData(true)}
          disabled={refreshing}
          aria-busy={refreshing || undefined}
          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 transition self-start sm:self-auto shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      {loadError && (
        <ErrorState
          compact
          title="Gagal Memuat Data SPP"
          message={loadError}
          onRetry={() => void loadData(true)}
          retrying={refreshing}
        />
      )}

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
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0 text-rose-600" />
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

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="modular-card rounded-2xl p-4 sm:p-5 min-w-0">
          <p className="text-xs text-slate-500">Pengelola Modul</p>
          <p className="font-bold text-slate-900 mt-1 text-sm sm:text-base break-words">
            Bendahara Komite
          </p>
          <p className="text-[11px] text-rose-600 mt-0.5 leading-snug">
            Tanpa tambahan tunjangan honorarium
          </p>
        </div>
        <div className="modular-card rounded-2xl p-4 sm:p-5 min-w-0">
          <p className="text-xs text-slate-500">Total Tagihan Tercatat</p>
          <p className="font-bold text-slate-900 text-base sm:text-lg mt-1 tabular-nums break-words">
            {bills.length} Tagihan
          </p>
        </div>
        <div className="modular-card rounded-2xl p-4 sm:p-5 min-w-0">
          <p className="text-xs text-slate-500">Total Tunggakan</p>
          <p className="font-bold text-rose-600 text-sm sm:text-lg mt-1 tabular-nums break-words">
            {formatRupiah(totalTunggakan)}
          </p>
        </div>
        <div className="modular-card rounded-2xl p-4 sm:p-5 min-w-0">
          <p className="text-xs text-slate-500">Kelompok Saudara Aktif</p>
          <p className="font-bold text-emerald-700 text-base sm:text-lg mt-1 tabular-nums break-words">
            {siblingGroups.filter((g) => g.is_active).length} Kelompok
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">N saudara → bayar N-1</p>
        </div>
      </div>

      {section !== 'kelompok-saudara' ? (
        <div className="space-y-6 min-w-0">
          {section === 'jenis-biaya' && (
            <JenisBiayaSection
              canManage={canManage}
              submitting={submitting}
              feeTypes={feeTypes}
              postSpp={postSpp}
              showToast={showToast}
            />
          )}

          {section === 'terbitkan' && (
            <TerbitkanSection
              canManage={canManage}
              submitting={submitting}
              students={students}
              feeTypes={feeTypes}
              bills={bills}
              siblingGroups={siblingGroups}
              postSpp={postSpp}
              showToast={showToast}
            />
          )}

          {section === 'pembayaran' && (
            <PembayaranSection
              canManage={canManage}
              submitting={submitting}
              bills={bills}
              postSpp={postSpp}
              showToast={showToast}
              onOpenSlip={setActiveSppSlip}
            />
          )}
        </div>
      ) : (
        <KelompokSaudaraSection
          canManage={canManage}
          submitting={submitting}
          students={students}
          feeTypes={feeTypes}
          siblingGroups={siblingGroups}
          postSpp={postSpp}
          showToast={showToast}
        />
      )}

      {activeSppSlip && (
        <SppSlipModal slip={activeSppSlip} onClose={() => setActiveSppSlip(null)} />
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
