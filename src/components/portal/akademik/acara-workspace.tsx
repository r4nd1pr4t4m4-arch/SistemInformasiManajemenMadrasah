'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarDays, ClipboardList, Lock, LogIn, RefreshCw, ShieldAlert } from 'lucide-react';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import {
  AkademikErrorBanner,
  AkademikLoading,
  AkademikToast,
  useAkademikToast,
} from './akademik-ui';
import { KegiatanSection } from './acara/kegiatan-section';
import { KonfirmasiSection } from './acara/konfirmasi-section';
import { UpacaraSection } from './acara/upacara-section';
import type {
  AcaraSection,
  CeremonyRow,
  ConfirmationRow,
  PicketAttOpt,
  SchoolEvent,
  TeacherOpt,
} from './acara/types';

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function AcaraWorkspace({ section }: { section: AcaraSection }) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<'ok' | 'unauthenticated' | 'forbidden'>('ok');
  const [submitting, setSubmitting] = useState(false);
  const { toast, showToast, dismissToast } = useAkademikToast();

  const [events, setEvents] = useState<SchoolEvent[]>([]);
  const [teachers, setTeachers] = useState<TeacherOpt[]>([]);
  const [confirmations, setConfirmations] = useState<ConfirmationRow[]>([]);
  const [ceremonies, setCeremonies] = useState<CeremonyRow[]>([]);
  const [confirmedPickets, setConfirmedPickets] = useState<PicketAttOpt[]>([]);
  const [canManageEvents, setCanManageEvents] = useState(false);
  const [isGlobalEventAdmin, setIsGlobalEventAdmin] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [canViewJurnalAcara, setCanViewJurnalAcara] = useState(false);
  const [isPicketTeacher, setIsPicketTeacher] = useState(false);

  const submittingRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    try {
      const res = await fetch('/api/akademik/acara', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await parseJsonSafe(res);
      if (reqId !== requestIdRef.current) return;

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        setLoadError(
          typeof data.error === 'string'
            ? data.error
            : 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
        );
        return;
      }

      if (res.status === 403) {
        setAuthStatus('forbidden');
        setLoadError(
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk halaman ini.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal memuat manajemen acara.'
        );
      }

      setAuthStatus('ok');
      setLoadError(null);
      setEvents(Array.isArray(data.events) ? (data.events as SchoolEvent[]) : []);
      setTeachers(Array.isArray(data.teachers) ? (data.teachers as TeacherOpt[]) : []);
      setConfirmations(
        Array.isArray(data.confirmations) ? (data.confirmations as ConfirmationRow[]) : []
      );
      setCeremonies(Array.isArray(data.ceremonies) ? (data.ceremonies as CeremonyRow[]) : []);
      setConfirmedPickets(
        Array.isArray(data.confirmedPicketAttendances)
          ? (data.confirmedPicketAttendances as PicketAttOpt[])
          : []
      );
      setCanManageEvents(Boolean(data.canManageEvents));
      setIsGlobalEventAdmin(Boolean(data.isGlobalEventAdmin));
      setCurrentUserId(typeof data.currentUserId === 'string' ? data.currentUserId : null);
      setCanViewJurnalAcara(Boolean(data.canViewJurnalAcara));
      setIsPicketTeacher(Boolean(data.isPicketTeacher));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== requestIdRef.current) return;
      setLoadError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadData]);

  const postAcara = useCallback(
    async (body: unknown, successMsg: string) => {
      if (submittingRef.current) return false;
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const res = await fetch('/api/akademik/acara', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await parseJsonSafe(res);

        if (res.status === 401) {
          clearPortalSessionCache();
          setAuthStatus('unauthenticated');
          const msg =
            typeof data.error === 'string'
              ? data.error
              : 'Sesi Anda telah berakhir. Silakan login kembali.';
          showToast('error', msg);
          return false;
        }

        if (!res.ok) {
          showToast(
            'error',
            typeof data.error === 'string' ? data.error : 'Terjadi kesalahan saat menyimpan data.'
          );
          return false;
        }

        showToast('success', successMsg);
        await loadData();
        return true;
      } catch {
        showToast('error', 'Terjadi kesalahan jaringan. Silakan coba lagi.');
        return false;
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [loadData, showToast]
  );

  if (loading) {
    return <AkademikLoading label="Memuat manajemen acara & kegiatan..." />;
  }

  if (authStatus === 'unauthenticated') {
    const nextPath = `/portal/akademik/acara/${section}`;
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">
              Sesi Login Berakhir
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Silakan login kembali untuk melanjutkan akses ke Manajemen Acara.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Link
              href={`/login?next=${encodeURIComponent(nextPath)}`}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
            >
              <LogIn className="w-4 h-4" /> Masuk Kembali
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (authStatus === 'forbidden') {
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">Akses Ditolak</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Peran akun Anda tidak memiliki izin untuk mengakses modul ini.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <Link
              href="/portal"
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
            >
              Kembali ke Beranda Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-7xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      <AkademikToast toast={toast} onDismiss={dismissToast} />
      <AkademikErrorBanner error={loadError} onRetry={loadData} />

      <div className="glass-card rounded-3xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Manajemen Acara &amp; Kegiatan</span>
            </h1>
            {!canManageEvents &&
              ((section === 'konfirmasi' || section === 'upacara') && isPicketTeacher ? (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                  Mode Guru Piket
                </span>
              ) : (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                  Mode Lihat Saja
                </span>
              ))}
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Kelola acara rutin mingguan maupun insidental (1 hari / rentang beberapa hari) serta
            konfirmasi kehadiran guru oleh Admin atau Guru Piket hari itu.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing || submitting}
            onClick={async () => {
              if (refreshing || submitting) return;
              setRefreshing(true);
              try {
                await loadData();
              } finally {
                setRefreshing(false);
              }
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white/85 hover:bg-white text-xs font-semibold text-slate-700 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memuat...' : 'Muat Ulang'}
          </button>
          {canViewJurnalAcara && (
            <Link
              href="/portal/akademik/jurnal-acara"
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
            >
              <ClipboardList className="w-4 h-4 shrink-0" /> Input Jurnal Acara
            </Link>
          )}
        </div>
      </div>

      {section === 'kegiatan' && (
        <KegiatanSection
          events={events}
          canManageEvents={canManageEvents}
          isGlobalEventAdmin={isGlobalEventAdmin}
          currentUserId={currentUserId}
          submitting={submitting}
          refreshing={refreshing}
          postAcara={postAcara}
          showToast={showToast}
        />
      )}

      {section === 'konfirmasi' && (
        <KonfirmasiSection
          events={events}
          teachers={teachers}
          confirmations={confirmations}
          confirmedPickets={confirmedPickets}
          canManageEvents={canManageEvents}
          isPicketTeacher={isPicketTeacher}
          submitting={submitting}
          refreshing={refreshing}
          postAcara={postAcara}
          showToast={showToast}
        />
      )}

      {section === 'upacara' && (
        <UpacaraSection
          teachers={teachers}
          ceremonies={ceremonies}
          confirmedPickets={confirmedPickets}
          canManageEvents={canManageEvents}
          isPicketTeacher={isPicketTeacher}
          submitting={submitting}
          refreshing={refreshing}
          postAcara={postAcara}
          showToast={showToast}
        />
      )}
    </div>
  );
}
