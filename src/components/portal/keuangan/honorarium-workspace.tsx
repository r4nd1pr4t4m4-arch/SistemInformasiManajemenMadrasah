'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import type { AdditionalDutyType } from '@/types/database';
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
import { HonorariumSlipModal } from './honorarium-slip-modal';
import type { HonorariumSlipData } from '@/lib/cards/honorarium-slip-png';
import type {
  AcademicYearOption,
  DailyHourRow,
  HonorariumRow,
  HonorariumSection,
  RateSnapshot,
  TeacherDutyAssignment,
  TeacherOption,
  ToastState,
} from './honorarium/types';
import { JarakGuruSection, TarifJamSection } from './honorarium/tarif-and-jarak-sections';
import { TugasTambahanSection } from './honorarium/tugas-tambahan-section';
import { RekapSection } from './honorarium/rekap-section';

export type { HonorariumSection } from './honorarium/types';

async function safeParseJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function HonorariumWorkspace({ section }: { section: HonorariumSection }) {
  const pathname = usePathname();
  const { user, roles, loading: sessionLoading, hasPermission } = usePortalSession();
  const canView = hasPermission(PERMISSIONS.HONORARIUM_VIEW);
  const canManage = hasPermission(PERMISSIONS.HONORARIUM_MANAGE);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [apiForbidden, setApiForbidden] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [unauthDismissed, setUnauthDismissed] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const submittingRef = useRef(false);

  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [activeHonorSlip, setActiveHonorSlip] = useState<HonorariumSlipData | null>(null);
  const [ratePerJtm, setRatePerJtm] = useState(25000);
  const [transportRatePerKm, setTransportRatePerKm] = useState(2000);
  const [schoolStartTime, setSchoolStartTime] = useState('07:30');
  const [schoolEndTime, setSchoolEndTime] = useState('12:30');
  const [savedRateSnapshot, setSavedRateSnapshot] = useState<RateSnapshot>({
    ratePerJtm: 25000,
    transportRatePerKm: 2000,
    schoolStartTime: '07:30',
    schoolEndTime: '12:30',
  });

  const [dailyHours, setDailyHours] = useState<DailyHourRow[]>([]);
  const [savedDailyHours, setSavedDailyHours] = useState<DailyHourRow[]>([]);
  const [dutyTypes, setDutyTypes] = useState<AdditionalDutyType[]>([]);
  const [teacherDuties, setTeacherDuties] = useState<TeacherDutyAssignment[]>([]);
  const [academicYears, setAcademicYears] = useState<AcademicYearOption[]>([]);
  const [dutyAllowanceDrafts, setDutyAllowanceDrafts] = useState<Record<string, string>>({});
  const [honorariums, setHonorariums] = useState<HonorariumRow[]>([]);

  const isUnauthenticated = !sessionLoading && !user;
  const isForbidden = apiForbidden || (!sessionLoading && Boolean(user) && !canView);
  const effectiveCanManage = canManage && !isUnauthenticated && !sessionExpired;
  const showSessionExpiredModal = sessionExpired || (isUnauthenticated && !unauthDismissed);
  const loginHref = `/login?next=${encodeURIComponent(pathname || `/portal/keuangan/honorarium/${section}`)}`;

  const handleUnauthorized = useCallback(() => {
    clearPortalSessionCache();
    setSessionExpired(true);
    setActiveHonorSlip(null);
  }, []);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ type, message });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadData = useCallback(
    async (mode: 'initial' | 'refresh' = 'refresh', signal?: AbortSignal) => {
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
      if (mode === 'refresh' || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        const needTeachers = section !== 'tarif-jam';
        const [honRes, biRes] = await Promise.all([
          fetch('/api/keuangan/honorarium', { cache: 'no-store', signal }),
          needTeachers
            ? fetch('/api/akademik/buku-induk', { cache: 'no-store', signal })
            : Promise.resolve(null),
        ]);

        if (honRes.status === 401 || biRes?.status === 401) {
          if (reqId !== requestIdRef.current) return;
          handleUnauthorized();
          return;
        }
        if (honRes.status === 403 || biRes?.status === 403) {
          if (reqId !== requestIdRef.current) return;
          setApiForbidden(true);
          return;
        }

        const hon = await safeParseJson(honRes);
        if (reqId !== requestIdRef.current) return;
        if (!honRes.ok) {
          throw new Error(
            typeof hon.error === 'string'
              ? hon.error
              : 'Gagal memuat data honorarium dari server.'
          );
        }

        let nextTeachers: TeacherOption[] = [];
        if (biRes) {
          const bi = await safeParseJson(biRes);
          if (reqId !== requestIdRef.current) return;
          if (!biRes.ok) {
            throw new Error(
              typeof bi.error === 'string'
                ? bi.error
                : 'Gagal memuat daftar guru dari server.'
            );
          }
          nextTeachers = Array.isArray(bi.teachers) ? (bi.teachers as TeacherOption[]) : [];
        }

        const nextRate: RateSnapshot = {
          ratePerJtm: Number(hon.ratePerJtm ?? 25000),
          transportRatePerKm: Number(hon.transportRatePerKm ?? 2000),
          schoolStartTime: String(hon.schoolStartTime || '07:30').slice(0, 5),
          schoolEndTime: String(hon.schoolEndTime || '12:30').slice(0, 5),
        };
        const nextDailyHours: DailyHourRow[] = Array.isArray(hon.dailyHours)
          ? (hon.dailyHours as DailyHourRow[])
          : [];
        const nextDutyTypes = Array.isArray(hon.dutyTypes)
          ? (hon.dutyTypes as AdditionalDutyType[])
          : [];

        hasLoadedOnceRef.current = true;
        setApiForbidden(false);
        setLoadError(null);

        if (section !== 'tarif-jam') {
          setTeachers(nextTeachers);
        }
        setRatePerJtm(nextRate.ratePerJtm);
        setTransportRatePerKm(nextRate.transportRatePerKm);
        setSchoolStartTime(nextRate.schoolStartTime);
        setSchoolEndTime(nextRate.schoolEndTime);
        setSavedRateSnapshot(nextRate);

        setDailyHours(nextDailyHours);
        setSavedDailyHours(nextDailyHours.map((d) => ({ ...d })));
        setDutyTypes(nextDutyTypes);
        setTeacherDuties(
          Array.isArray(hon.teacherDuties)
            ? (hon.teacherDuties as TeacherDutyAssignment[])
            : []
        );
        setAcademicYears(
          Array.isArray(hon.academicYears) ? (hon.academicYears as AcademicYearOption[]) : []
        );
        const nextDrafts: Record<string, string> = {};
        for (const dt of nextDutyTypes) {
          nextDrafts[dt.id] = String(Number(dt.monthly_allowance ?? 0));
        }
        setDutyAllowanceDrafts(nextDrafts);
        setHonorariums(
          Array.isArray(hon.honorariums) ? (hon.honorariums as HonorariumRow[]) : []
        );
      } catch (err) {
        if (signal?.aborted || reqId !== requestIdRef.current) return;
        const message =
          err instanceof Error ? err.message : 'Terjadi kesalahan saat memuat data honorarium.';
        if (!hasLoadedOnceRef.current) {
          setLoadError(message);
        } else {
          showToast(message, 'error');
        }
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, canView, section, handleUnauthorized, showToast]
  );

  useEffect(() => {
    if (sessionLoading || !user || !canView) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadData('initial', controller.signal);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sessionLoading, user, canView, loadData]);

  const callHonorApi = useCallback(
    async (
      method: 'POST' | 'PATCH' | 'DELETE',
      body: { action?: string; [key: string]: unknown },
      msg: string
    ) => {
      if (submittingRef.current) return false;
      if (!user || isUnauthenticated || sessionExpired) {
        handleUnauthorized();
        return false;
      }
      if (!canManage) {
        showToast(
          'Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengubah pengaturan honorarium.',
          'error'
        );
        return false;
      }

      const actionKey = body.action || method;
      submittingRef.current = true;
      setSubmittingAction(actionKey);
      try {
        const res = await fetch('/api/keuangan/honorarium', {
          method,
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
            'error'
          );
          return false;
        }
        if (!res.ok) {
          showToast(
            typeof data.error === 'string'
              ? data.error
              : 'Terjadi kesalahan saat menyimpan data.',
            'error'
          );
          return false;
        }
        showToast(msg, 'success');
        await loadData('refresh');
        return true;
      } catch {
        showToast('Koneksi ke server terputus. Silakan coba lagi.', 'error');
        return false;
      } finally {
        submittingRef.current = false;
        setSubmittingAction(null);
      }
    },
    [user, isUnauthenticated, sessionExpired, canManage, handleUnauthorized, showToast, loadData]
  );

  const handleRefresh = useCallback(() => {
    void loadData('refresh');
  }, [loadData]);

  const handleOpenSlip = useCallback(
    (slip: HonorariumSlipData) => {
      if (isUnauthenticated || sessionExpired) {
        handleUnauthorized();
        return;
      }
      setActiveHonorSlip(slip);
    },
    [isUnauthenticated, sessionExpired, handleUnauthorized]
  );

  if (sessionLoading || (loading && !isUnauthenticated && !sessionExpired && !isForbidden)) {
    return (
      <div className="max-w-7xl mx-auto">
        <LoadingState
          title="Memuat data honorarium guru..."
          description="Menyiapkan pengaturan tarif JTM, jam operasional sekolah, dan hak akses Anda."
        />
      </div>
    );
  }

  if (isForbidden) {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  if (loadError) {
    return (
      <div className="max-w-3xl mx-auto">
        <ErrorState
          title="Gagal Memuat Pengaturan Honorarium"
          message={loadError}
          onRetry={handleRefresh}
          retrying={refreshing}
        />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      {toast && (
        <div
          role={toast.type === 'error' ? 'alert' : 'status'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl border text-xs font-medium flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
            toast.type === 'error'
              ? 'bg-rose-50/95 border-rose-200 text-rose-950'
              : 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            {toast.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5 sm:mt-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5 sm:mt-0" />
            )}
            <span className="min-w-0 break-words">{toast.message}</span>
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
              Sesi login Anda telah berakhir. Masuk kembali untuk melanjutkan pengelolaan honorarium.
            </p>
          </div>
          <Link
            href={loginHref}
            className="min-h-[38px] inline-flex items-center justify-center px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold shrink-0 transition"
          >
            Masuk Kembali
          </Link>
        </div>
      )}

      {section === 'tarif-jam' && (
        <TarifJamSection
          canManage={effectiveCanManage}
          ratePerJtm={ratePerJtm}
          setRatePerJtm={setRatePerJtm}
          transportRatePerKm={transportRatePerKm}
          setTransportRatePerKm={setTransportRatePerKm}
          schoolStartTime={schoolStartTime}
          setSchoolStartTime={setSchoolStartTime}
          schoolEndTime={schoolEndTime}
          setSchoolEndTime={setSchoolEndTime}
          savedRateSnapshot={savedRateSnapshot}
          dailyHours={dailyHours}
          setDailyHours={setDailyHours}
          savedDailyHours={savedDailyHours}
          refreshing={refreshing}
          submittingAction={submittingAction}
          onRefresh={handleRefresh}
          callHonorApi={callHonorApi}
          showToast={showToast}
        />
      )}

      {section === 'jarak-guru' && (
        <JarakGuruSection
          canManage={effectiveCanManage}
          teachers={teachers}
          transportRatePerKm={transportRatePerKm}
          refreshing={refreshing}
          submittingAction={submittingAction}
          onRefresh={handleRefresh}
          callHonorApi={callHonorApi}
          showToast={showToast}
        />
      )}

      {section === 'tugas-tambahan' && (
        <TugasTambahanSection
          canManage={effectiveCanManage}
          teachers={teachers}
          dutyTypes={dutyTypes}
          teacherDuties={teacherDuties}
          academicYears={academicYears}
          dutyAllowanceDrafts={dutyAllowanceDrafts}
          setDutyAllowanceDrafts={setDutyAllowanceDrafts}
          refreshing={refreshing}
          submittingAction={submittingAction}
          onRefresh={handleRefresh}
          callHonorApi={callHonorApi}
          showToast={showToast}
        />
      )}

      {section === 'rekap' && (
        <RekapSection
          canManage={effectiveCanManage}
          teachers={teachers}
          honorariums={honorariums}
          ratePerJtm={ratePerJtm}
          refreshing={refreshing}
          submittingAction={submittingAction}
          onRefresh={handleRefresh}
          onOpenSlip={handleOpenSlip}
          callHonorApi={callHonorApi}
          showToast={showToast}
        />
      )}

      {activeHonorSlip && (
        <HonorariumSlipModal slip={activeHonorSlip} onClose={() => setActiveHonorSlip(null)} />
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
