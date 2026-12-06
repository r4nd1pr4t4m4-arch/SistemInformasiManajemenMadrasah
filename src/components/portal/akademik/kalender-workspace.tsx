'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Lock, LogIn, ShieldAlert } from 'lucide-react';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import {
  AkademikErrorBanner,
  AkademikLoading,
  AkademikToast,
  useAkademikToast,
} from './akademik-ui';
import { AgendaSection } from './kalender/agenda-section';
import { LogJtmSection } from './kalender/log-jtm-section';
import { KalenderVisualGrid } from './kalender-visual-export';
import type {
  CalendarEventFormState,
  CalendarEventRow,
  KalenderPostResponse,
  KalenderSection,
  PaidHolidayLogRow,
} from './kalender/types';

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function KalenderWorkspace({ section }: { section: KalenderSection }) {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<'ok' | 'unauthenticated' | 'forbidden'>('ok');
  const { toast, showToast, dismissToast } = useAkademikToast();

  const [events, setEvents] = useState<CalendarEventRow[]>([]);
  const [logs, setLogs] = useState<PaidHolidayLogRow[]>([]);
  const [canManageCalendar, setCanManageCalendar] = useState(false);
  const [isGlobalLogsViewer, setIsGlobalLogsViewer] = useState(true);
  const [todayDate, setTodayDate] = useState('');
  const [runDate, setRunDate] = useState('');
  const [selectedAgendaEvent, setSelectedAgendaEvent] = useState<CalendarEventRow | null>(null);
  const [form, setForm] = useState<CalendarEventFormState>({
    event_date: '',
    title: '',
    category: 'LIBUR_BERBAYAR',
    description: '',
  });

  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const postingRef = useRef(false);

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
    try {
      const res = await fetch('/api/akademik/kalender', {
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
          typeof data.error === 'string' ? data.error : 'Gagal memuat Kalender Pendidikan.'
        );
      }

      hasLoadedOnceRef.current = true;
      setAuthStatus('ok');
      setLoadError(null);
      setEvents(Array.isArray(data.events) ? (data.events as CalendarEventRow[]) : []);
      setLogs(Array.isArray(data.logs) ? (data.logs as PaidHolidayLogRow[]) : []);
      setCanManageCalendar(Boolean(data.canManageCalendar));
      setIsGlobalLogsViewer(
        typeof data.isGlobalLogsViewer === 'boolean' ? data.isGlobalLogsViewer : true
      );
      if (typeof data.todayDate === 'string' && data.todayDate) {
        setTodayDate(data.todayDate);
        setRunDate((prev) => prev || (data.todayDate as string));
        setForm((prev) => ({
          ...prev,
          event_date: prev.event_date || (data.todayDate as string),
        }));
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== requestIdRef.current) return;
      setLoadError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => {
      clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadData]);

  const postKalender = useCallback(
    async (body: unknown): Promise<KalenderPostResponse | null> => {
      if (postingRef.current) return null;
      postingRef.current = true;
      try {
        const res = await fetch('/api/akademik/kalender', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = (await parseJsonSafe(res)) as KalenderPostResponse & { error?: string };

        if (res.status === 401) {
          clearPortalSessionCache();
          setAuthStatus('unauthenticated');
          showToast(
            'error',
            typeof data.error === 'string'
              ? data.error
              : 'Sesi Anda telah berakhir. Silakan login kembali.'
          );
          return null;
        }

        if (!res.ok) {
          showToast('error', typeof data.error === 'string' ? data.error : 'Terjadi kesalahan.');
          return null;
        }
        await loadData(true);
        return data;
      } catch {
        showToast('error', 'Terjadi kesalahan jaringan. Silakan coba lagi.');
        return null;
      } finally {
        postingRef.current = false;
      }
    },
    [loadData, showToast]
  );

  const handleRefresh = useCallback(() => {
    void loadData(true);
  }, [loadData]);

  if (loading) {
    return <AkademikLoading label="Memuat Kalender Pendidikan..." />;
  }

  if (authStatus === 'unauthenticated') {
    const nextPath = `/portal/akademik/kalender/${section}`;
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">Sesi Login Berakhir</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Silakan login kembali untuk melanjutkan akses ke Kalender Pendidikan.'}
            </p>
          </div>
          <div className="flex justify-center pt-1">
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
          <div className="flex justify-center pt-1">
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
      <AkademikErrorBanner error={loadError} onRetry={handleRefresh} />

      {section === 'agenda' && (
        <>
          <KalenderVisualGrid
            events={events}
            todayDate={todayDate}
            onSelectEvent={(ev) => {
              const full = events.find((e) => e.id === ev.id) || null;
              if (full) setSelectedAgendaEvent(full);
            }}
          />
          <AgendaSection
            events={events}
            canManageCalendar={canManageCalendar}
            refreshing={refreshing}
            todayDate={todayDate}
            form={form}
            setForm={setForm}
            externalDetailEvent={selectedAgendaEvent}
            onClearExternalDetail={() => setSelectedAgendaEvent(null)}
            onRefresh={handleRefresh}
            postKalender={postKalender}
            showToast={showToast}
          />
        </>
      )}

      {section === 'log-jtm' && (
        <LogJtmSection
          logs={logs}
          events={events}
          canManageCalendar={canManageCalendar}
          isGlobalLogsViewer={isGlobalLogsViewer}
          refreshing={refreshing}
          runDate={runDate}
          setRunDate={setRunDate}
          onRefresh={handleRefresh}
          postKalender={postKalender}
          showToast={showToast}
        />
      )}
    </div>
  );
}
