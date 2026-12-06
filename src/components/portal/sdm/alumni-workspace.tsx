'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Briefcase,
  CheckCircle2,
  GraduationCap,
  Lock,
  LogIn,
  Plus,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { ALUMNI_DOC_MANAGER_ROLES } from '@/lib/alumni/graduation-documents';
import { AkademikErrorBanner } from '@/components/portal/akademik/akademik-ui';
import type {
  ActiveAccount,
  ActiveStudent,
  AlumniStudent,
  AlumniTracer,
  SdmAlumniSection,
  WorkspaceMessage,
} from './alumni/types';
import { LulusanSection } from './alumni/lulusan-section';
import { TracerSection } from './alumni/tracer-section';

export type { SdmAlumniSection };

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return {};
  } catch {
    return {};
  }
}

export function SdmAlumniWorkspace({ section }: { section: SdmAlumniSection }) {
  const { hasPermission } = usePortalSession();
  const sessionCanManageLulusan = hasPermission(PERMISSIONS.SDM_MANAGE);
  const sessionCanManageGraduationDocs = hasPermission([...ALUMNI_DOC_MANAGER_ROLES]);
  const sessionCanManageTracer = hasPermission(PERMISSIONS.SDM_ALUMNI_MANAGE);

  const [serverPerms, setServerPerms] = useState<{
    canManageLulusan?: boolean;
    canManageGraduationDocs?: boolean;
    canManageTracer?: boolean;
  }>({});

  const canManageLulusan = serverPerms.canManageLulusan ?? sessionCanManageLulusan;
  const canManageGraduationDocs =
    serverPerms.canManageGraduationDocs ?? sessionCanManageGraduationDocs;
  const canManageTracer = serverPerms.canManageTracer ?? sessionCanManageTracer;
  const tab = section;

  const [alumniStudents, setAlumniStudents] = useState<AlumniStudent[]>([]);
  const [tracers, setTracers] = useState<AlumniTracer[]>([]);
  const [educationLevel, setEducationLevel] = useState<string>('MA');
  const [activeStudents, setActiveStudents] = useState<ActiveStudent[]>([]);
  const [accounts, setAccounts] = useState<ActiveAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<null | 'unauthenticated' | 'forbidden'>(null);
  const [message, setMessage] = useState<WorkspaceMessage | null>(null);

  const [graduateModalOpen, setGraduateModalOpen] = useState(false);
  const [createTracerOpen, setCreateTracerOpen] = useState(false);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => {
      setMessage(null);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const loadData = useCallback(async (isManualRefresh = false) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const reqId = ++requestIdRef.current;
    if (isManualRefresh || hasLoadedOnceRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const res = await fetch('/api/sdm?scope=alumni', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await parseJsonSafe(res);
      if (reqId !== requestIdRef.current || controller.signal.aborted) return;

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        return;
      }
      if (res.status === 403) {
        setAuthStatus('forbidden');
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal memuat data alumni.'
        );
      }

      hasLoadedOnceRef.current = true;
      setAuthStatus(null);
      setAlumniStudents(
        Array.isArray(data.alumniStudents) ? (data.alumniStudents as AlumniStudent[]) : []
      );
      setTracers(Array.isArray(data.tracers) ? (data.tracers as AlumniTracer[]) : []);
      if (typeof data.educationLevel === 'string' && data.educationLevel) {
        setEducationLevel(data.educationLevel);
      }
      setActiveStudents(
        Array.isArray(data.activeStudents) ? (data.activeStudents as ActiveStudent[]) : []
      );
      setAccounts(
        Array.isArray(data.activeAccounts) ? (data.activeAccounts as ActiveAccount[]) : []
      );
      setServerPerms({
        canManageLulusan:
          typeof data.canManageLulusan === 'boolean' ? data.canManageLulusan : undefined,
        canManageGraduationDocs:
          typeof data.canManageGraduationDocs === 'boolean'
            ? data.canManageGraduationDocs
            : undefined,
        canManageTracer:
          typeof data.canManageTracer === 'boolean' ? data.canManageTracer : undefined,
      });
    } catch (e) {
      if (controller.signal.aborted || reqId !== requestIdRef.current) return;
      setLoadError(e instanceof Error ? e.message : 'Gagal memuat data alumni.');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadData]);

  const handleReload = useCallback(async () => {
    await loadData(true);
  }, [loadData]);

  const handleCloseGraduateModal = useCallback(() => {
    setGraduateModalOpen(false);
  }, []);

  const handleCloseCreateTracer = useCallback(() => {
    setCreateTracerOpen(false);
  }, []);

  const handleAuthError = useCallback((status: 401 | 403) => {
    if (status === 401) {
      clearPortalSessionCache();
      setAuthStatus('unauthenticated');
    } else {
      setAuthStatus('forbidden');
    }
  }, []);

  if (authStatus === 'unauthenticated') {
    const nextPath =
      tab === 'lulusan' ? '/portal/sdm/alumni/lulusan' : '/portal/sdm/alumni/tracer';
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Sesi Berakhir</h1>
          <p className="text-sm text-slate-500">
            Sesi login Anda telah habis. Silakan masuk kembali untuk mengakses data alumni.
          </p>
        </div>
        <Link
          href={`/login?next=${encodeURIComponent(nextPath)}`}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition"
        >
          <LogIn className="w-4 h-4" />
          Masuk Kembali
        </Link>
      </div>
    );
  }

  if (authStatus === 'forbidden') {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-rose-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Akses Ditolak</h1>
          <p className="text-sm text-slate-500">
            Peran akun Anda tidak memiliki izin untuk melihat halaman Alumni ini.
          </p>
        </div>
        <Link
          href="/portal"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition"
        >
          Kembali ke Beranda Portal
        </Link>
      </div>
    );
  }

  const isReadOnlySection =
    tab === 'lulusan' ? !canManageLulusan && !canManageGraduationDocs : !canManageTracer;

  return (
    <div className="w-full min-w-0 max-w-7xl mx-auto space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {tab === 'lulusan' ? 'Manajemen Alumni & Lulusan' : 'Tracer Study Alumni'}
            </h1>
            {isReadOnlySection && !loading && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                <Lock className="w-3 h-3" />
                Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-relaxed">
            {tab === 'lulusan'
              ? 'Kelola data lulusan madrasah, penetapan kelulusan siswa, dan penautan akun alumni.'
              : 'Pantau dan kelola perkembangan studi, pekerjaan, serta testimoni alumni.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={loading || refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[40px] rounded-xl border border-slate-200 bg-white text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
          {tab === 'lulusan' && canManageLulusan && (
            <button
              type="button"
              onClick={() => setGraduateModalOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[40px] rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 transition-colors shadow-sm cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              Luluskan Siswa
            </button>
          )}
          {tab === 'tracer' && canManageTracer && (
            <button
              type="button"
              onClick={() => setCreateTracerOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[40px] rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 transition-colors shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Tambah Tracer Alumni
            </button>
          )}
        </div>
      </div>

      {message && (
        <div
          role={message.type === 'ok' ? 'status' : 'alert'}
          aria-live="polite"
          className={`fixed top-20 right-4 sm:right-6 z-[60] max-w-sm sm:max-w-md w-[calc(100vw-2rem)] p-3.5 sm:p-4 rounded-2xl text-xs font-medium border flex items-start justify-between gap-3 shadow-xl backdrop-blur-md transition-all ${
            message.type === 'ok'
              ? 'bg-emerald-50/95 border-emerald-200 text-emerald-950'
              : 'bg-rose-50/95 border-rose-200 text-rose-950'
          }`}
        >
          <span className="break-words leading-relaxed">{message.text}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label="Tutup pesan"
            className="min-w-[28px] min-h-[28px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <AkademikErrorBanner error={loadError} onRetry={() => void loadData(true)} />

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 min-w-0">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium gap-2">
            <span className="truncate">Total Alumni (Siswa Lulus)</span>
            <GraduationCap className="w-4 h-4 text-emerald-600 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {alumniStudents.length}
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4 min-w-0">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium gap-2">
            <span className="truncate">Data Tracer Study</span>
            <Briefcase className="w-4 h-4 text-blue-600 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {tracers.length}
          </p>
        </div>
        <div className="col-span-2 lg:col-span-1 bg-white rounded-2xl border border-slate-200 p-4 min-w-0">
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium gap-2">
            <span className="truncate">Akun Alumni Tertaut</span>
            <CheckCircle2 className="w-4 h-4 text-amber-600 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {alumniStudents.filter((a) => !!a.profile_id).length}
          </p>
        </div>
      </div>

      {tab === 'lulusan' ? (
        <LulusanSection
          alumniStudents={alumniStudents}
          activeStudents={activeStudents}
          accounts={accounts}
          loading={loading}
          refreshing={refreshing}
          canManageLulusan={canManageLulusan}
          canManageGraduationDocs={canManageGraduationDocs}
          graduateModalOpen={graduateModalOpen}
          onCloseGraduateModal={handleCloseGraduateModal}
          onMessage={setMessage}
          onReload={handleReload}
          onAuthError={handleAuthError}
        />
      ) : (
        <TracerSection
          tracers={tracers}
          alumniStudents={alumniStudents}
          educationLevel={educationLevel}
          loading={loading}
          refreshing={refreshing}
          canManageTracer={canManageTracer}
          createModalOpen={createTracerOpen}
          onCloseCreateModal={handleCloseCreateTracer}
          onMessage={setMessage}
          onReload={handleReload}
          onAuthError={handleAuthError}
        />
      )}
    </div>
  );
}
