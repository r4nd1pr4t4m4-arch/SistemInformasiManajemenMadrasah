'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertCircle,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import { PERMISSIONS, hasRolePermission } from '@/lib/auth/rbac';
import type { AppRole } from '@/types/database';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { isMadrasahInstitution } from '@/lib/domain/gtk-identity';
import { LoadingState, PermissionDeniedState } from '@/components/ui/state-views';
import { SavingsSlipModal } from '@/components/portal/keuangan/savings-slip-modal';
import type { SavingsSlipData } from '@/lib/cards/savings-slip-png';
import { SppSlipModal } from '@/components/portal/keuangan/spp-slip-modal';
import type { SppSlipData } from '@/lib/cards/spp-slip-png';
import { HonorariumSlipModal } from '@/components/portal/keuangan/honorarium-slip-modal';
import type { HonorariumSlipData } from '@/lib/cards/honorarium-slip-png';
import {
  getCurrentMinutesOfDay,
  getTodayIsoDay,
  type PersonalPayload,
  type PersonalScope,
  type PersonalSection,
} from './sections/types';
import {
  JadwalPelajaranSection,
  JadwalPiketSection,
} from './sections/jadwal-and-piket-sections';
import {
  SppSection,
  TabunganSection,
} from './sections/tabungan-and-spp-sections';
import {
  AbsensiSection,
  HonorariumSection,
} from './sections/absensi-and-honorarium-sections';
import {
  BkSection,
  GuruWaliSection,
  UjianSection,
} from './sections/ujian-bk-guruwali-sections';

function canAccessPersonalScope(
  scope: PersonalScope,
  roles: readonly AppRole[]
): boolean {
  if (roles.length === 0) return false;
  switch (scope) {
    case 'siswa':
      return roles.includes('SISWA');
    case 'orang-tua':
      return roles.includes('ORANG_TUA');
    case 'gtk':
      return hasRolePermission(roles, PERMISSIONS.GTK_PERSONAL_VIEW);
    case 'umum':
      return roles.includes('UMUM') || roles.includes('ALUMNI');
    default:
      return false;
  }
}

export function PersonalWorkspace({
  scope,
  section,
  title,
  subtitle,
}: {
  scope: PersonalScope;
  section: PersonalSection;
  title: string;
  subtitle: string;
}) {
  const pathname = usePathname();
  const { user: sessionUser, roles: sessionRoles, loading: sessionLoading } = usePortalSession();
  const school = useInstitutionSettings();
  const isMadrasah = isMadrasahInstitution(school.institution_type);
  const [data, setData] = useState<PersonalPayload | null>(null);
  const [cachedChildren, setCachedChildren] = useState<PersonalPayload['children']>([]);
  const [selectedChildId, setSelectedChildId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  // Inisialisasi 0 agar tidak terjadi SSR/client hydration mismatch akibat perbedaan zona waktu
  const [todayDay, setTodayDay] = useState<number>(0);
  const [nowMinutes, setNowMinutes] = useState<number | null>(null);
  const [activeSlip, setActiveSlip] = useState<SavingsSlipData | null>(null);
  const [activeSppSlip, setActiveSppSlip] = useState<SppSlipData | null>(null);
  const [activeHonorSlip, setActiveHonorSlip] = useState<HonorariumSlipData | null>(null);
  const requestSeqRef = useRef(0);

  const sessionUserId = sessionUser?.userId ?? null;
  const isClientScopeAuthorized =
    sessionLoading || !sessionUser || canAccessPersonalScope(scope, sessionRoles);

  const needsLiveClock = section === 'jadwal-pelajaran' || section === 'jadwal-piket';

  const handleCloseSlip = useCallback(() => setActiveSlip(null), []);
  const handleCloseSppSlip = useCallback(() => setActiveSppSlip(null), []);
  const handleCloseHonorSlip = useCallback(() => setActiveHonorSlip(null), []);

  const handleSessionExpired = useCallback(() => {
    clearPortalSessionCache();
    setActiveSlip(null);
    setActiveSppSlip(null);
    setActiveHonorSlip(null);
    setData(null);
    setCachedChildren([]);
    setLoading(false);
    setErrorStatus(401);
    setError('Sesi login Anda telah berakhir. Silakan masuk kembali.');
  }, []);

  useEffect(() => {
    if (!needsLiveClock) return;
    const syncTime = () => {
      setTodayDay(getTodayIsoDay());
      setNowMinutes(getCurrentMinutesOfDay());
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncTime();
      }
    };
    syncTime();
    const timer = window.setInterval(syncTime, 60_000);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [needsLiveClock]);

  useEffect(() => {
    if (sessionLoading) return;

    if (!sessionUserId) {
      return;
    }

    if (!isClientScopeAuthorized) {
      return;
    }

    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    let didTimeout = false;
    const timeoutId = window.setTimeout(() => {
      didTimeout = true;
      controller.abort();
    }, 20_000);

    const params = new URLSearchParams({ scope, section });
    if (selectedChildId) params.set('student_id', selectedChildId);

    fetch(`/api/portal/personal?${params.toString()}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(json?.error || 'Gagal memuat data.') as Error & {
            status?: number;
          };
          err.status = res.status;
          throw err;
        }
        return json as PersonalPayload;
      })
      .then((json) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;
        setData(json);
        if (Array.isArray(json.children)) {
          setCachedChildren(json.children);
        }
        setError(null);
        setErrorStatus(null);
      })
      .catch((err) => {
        if (seq !== requestSeqRef.current) return;
        if ((err as { name?: string })?.name === 'AbortError') {
          if (didTimeout) {
            setErrorStatus(408);
            setError('Permintaan ke server melebihi batas waktu. Periksa koneksi lalu coba lagi.');
          }
          return;
        }
        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : null;
        if (status === 401) {
          clearPortalSessionCache();
          setActiveSlip(null);
          setActiveSppSlip(null);
          setActiveHonorSlip(null);
          setData(null);
          setCachedChildren([]);
        } else if (status === 403) {
          setActiveSlip(null);
          setActiveSppSlip(null);
          setActiveHonorSlip(null);
          setData(null);
        }
        setErrorStatus(status);
        setError(err instanceof Error ? err.message : 'Terjadi kesalahan.');
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        if ((!controller.signal.aborted || didTimeout) && seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [
    scope,
    section,
    selectedChildId,
    reloadTick,
    sessionLoading,
    sessionUserId,
    isClientScopeAuthorized,
  ]);

  const sectionResetKey = `${scope}-${section}-${selectedChildId || data?.student?.id || 'default'}`;
  const childrenList = Array.isArray(data?.children) ? data.children : cachedChildren;
  const isUnauthenticated = !sessionLoading && !sessionUserId;
  const isSessionExpired = isUnauthenticated || errorStatus === 401;
  const effectiveError = isUnauthenticated
    ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
    : error;
  const effectiveErrorStatus = isUnauthenticated ? 401 : errorStatus;
  const isFetching =
    loading && !sessionLoading && Boolean(sessionUserId) && isClientScopeAuthorized && !isSessionExpired;
  const isInitialLoading = (isFetching || sessionLoading) && !data && !effectiveError;
  const isRefreshing = isFetching && Boolean(data);
  const loginHref = pathname ? `/login?next=${encodeURIComponent(pathname)}` : '/login';

  if (!sessionLoading && !isClientScopeAuthorized) {
    return (
      <div className="py-4">
        <PermissionDeniedState currentRoles={sessionRoles} />
      </div>
    );
  }

  return (
    <div className="space-y-6 min-w-0 overflow-x-clip">
      {/* Header & Identity Banner */}
      <div className="glass-card rounded-3xl p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight break-words">
            {title}
          </h1>
          <p className="text-xs text-slate-500 mt-1 leading-relaxed">{subtitle}</p>
          {!effectiveError && data?.student && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold max-w-full break-words">
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="break-words">
                  {data.student.full_name}
                  {data.student.nis ? ` (NIS: ${data.student.nis})` : ''}
                </span>
              </span>
              {data.classroom && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-slate-100 text-slate-700 text-xs font-semibold max-w-full break-words">
                  Kelas: {data.classroom.name}
                  {data.classroom.homeroom_teacher?.full_name
                    ? ` • Wali: ${data.classroom.homeroom_teacher.full_name}`
                    : ''}
                </span>
              )}
            </div>
          )}
          {!effectiveError && data?.teacher && scope === 'gtk' && (
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold max-w-full break-words">
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="break-words">
                  {data.teacher.full_name}
                  {data.teacher.nip
                    ? ` (NIP: ${data.teacher.nip})`
                    : isMadrasah && data.teacher.npk
                      ? ` (NPK: ${data.teacher.npk})`
                      : isMadrasah && data.teacher.peg_id
                        ? ` (PegID: ${data.teacher.peg_id})`
                        : data.teacher.nuptk
                          ? ` (NUPTK: ${data.teacher.nuptk})`
                          : ''}
                </span>
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-2.5 w-full md:w-auto shrink-0">
          {/* Child selector for Orang Tua */}
          {scope === 'orang-tua' && childrenList.length > 1 && (
            <div className="w-full sm:w-auto sm:min-w-[220px] min-w-0 flex-1 sm:flex-none">
              <label
                htmlFor="personal-child-select"
                className="block text-[11px] font-semibold text-slate-500 mb-1"
              >
                Pilih Putra / Putri:
              </label>
              <select
                id="personal-child-select"
                disabled={isFetching || isSessionExpired}
                value={selectedChildId || data?.student?.id || ''}
                onChange={(e) => {
                  setLoading(true);
                  setData(null);
                  setError(null);
                  setErrorStatus(null);
                  setActiveSlip(null);
                  setActiveSppSlip(null);
                  setActiveHonorSlip(null);
                  setSelectedChildId(e.target.value);
                }}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
              >
                {childrenList.map((child) => (
                  <option key={child.id} value={child.id}>
                    {child.full_name} {child.nis ? `(${child.nis})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <button
            type="button"
            aria-busy={isFetching || undefined}
            onClick={() => {
              if (isSessionExpired || isFetching) return;
              setLoading(true);
              setError(null);
              setErrorStatus(null);
              setReloadTick((t) => t + 1);
            }}
            disabled={isFetching || sessionLoading || isSessionExpired}
            className="w-full sm:w-auto min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 active:bg-slate-300 text-xs font-semibold text-slate-700 transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            <span>{isRefreshing ? 'Menyegarkan...' : 'Segarkan'}</span>
          </button>
        </div>
      </div>

      {isInitialLoading && (
        <LoadingState
          variant="skeleton"
          rows={6}
          title={`Memuat ${title.toLowerCase()}...`}
        />
      )}

      {effectiveError && effectiveErrorStatus === 403 && (
        <PermissionDeniedState
          description={effectiveError}
          currentRoles={sessionRoles}
        />
      )}

      {effectiveError && effectiveErrorStatus !== 403 && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
            <span className="leading-relaxed break-words">{effectiveError}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {effectiveErrorStatus === 401 && (
              <Link
                href={loginHref}
                className="min-h-[40px] inline-flex items-center px-3.5 py-2 rounded-xl bg-rose-700 text-white font-semibold hover:bg-rose-800 transition"
              >
                Masuk Kembali
              </Link>
            )}
            {effectiveErrorStatus !== 401 && (
              <button
                type="button"
                onClick={() => {
                  setLoading(true);
                  setError(null);
                  setErrorStatus(null);
                  setReloadTick((t) => t + 1);
                }}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-rose-200 font-semibold hover:bg-rose-100/60 transition"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
              </button>
            )}
          </div>
        </div>
      )}

      {!isInitialLoading && data && effectiveErrorStatus !== 401 && effectiveErrorStatus !== 403 && (
        <>
          {section === 'jadwal-pelajaran' && (
            <JadwalPelajaranSection
              key={sectionResetKey}
              data={data}
              scope={scope}
              todayDay={todayDay}
              nowMinutes={nowMinutes}
            />
          )}

          {section === 'jadwal-piket' && (
            <JadwalPiketSection
              key={sectionResetKey}
              data={data}
              scope={scope}
              todayDay={todayDay}
            />
          )}

          {section === 'tabungan' && (
            <TabunganSection
              key={sectionResetKey}
              data={data}
              scope={scope}
              onSelectSlip={setActiveSlip}
              onSessionExpired={handleSessionExpired}
            />
          )}

          {section === 'absensi' && (
            <AbsensiSection
              key={sectionResetKey}
              data={data}
              scope={scope}
            />
          )}

          {section === 'spp' && (
            <SppSection
              key={sectionResetKey}
              data={data}
              scope={scope}
              onSelectSppSlip={setActiveSppSlip}
              onSessionExpired={handleSessionExpired}
            />
          )}

          {section === 'honorarium' && (
            <HonorariumSection
              key={sectionResetKey}
              data={data}
              onSelectHonorSlip={setActiveHonorSlip}
            />
          )}

          {section === 'ujian' && (
            <UjianSection
              key={sectionResetKey}
              data={data}
            />
          )}

          {section === 'bk' && (
            <BkSection
              key={sectionResetKey}
              data={data}
              scope={scope}
            />
          )}

          {section === 'guru-wali' && (
            <GuruWaliSection
              key={sectionResetKey}
              data={data}
              scope={scope}
            />
          )}
        </>
      )}

      {section === 'tabungan' && activeSlip && (
        <SavingsSlipModal slip={activeSlip} onClose={handleCloseSlip} />
      )}
      {section === 'spp' && activeSppSlip && (
        <SppSlipModal slip={activeSppSlip} onClose={handleCloseSppSlip} />
      )}
      {section === 'honorarium' && activeHonorSlip && (
        <HonorariumSlipModal slip={activeHonorSlip} onClose={handleCloseHonorSlip} />
      )}
    </div>
  );
}
