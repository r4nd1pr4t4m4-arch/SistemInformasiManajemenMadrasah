'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  AkademikErrorBanner,
  AkademikLoading,
  AkademikToast,
  useAkademikToast,
} from './akademik-ui';
import type {
  ActiveAccountRow,
  BukuIndukSection,
  StudentRow,
  SubmitEntityFn,
  TeacherRow,
} from './buku-induk/types';
import { PenempatanAkunSection } from './buku-induk/penempatan-akun-section';
import { SiswaSection } from './buku-induk/siswa-section';
import { GtkSection } from './buku-induk/gtk-section';

export type { BukuIndukSection } from './buku-induk/types';

async function requestBukuIndukData(signal: AbortSignal): Promise<{
  students: StudentRow[];
  teachers: TeacherRow[];
  activeAccounts: ActiveAccountRow[];
  unauthorized: boolean;
  error?: string;
}> {
  const res = await fetch('/api/akademik/buku-induk', { cache: 'no-store', signal });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    return {
      students: [],
      teachers: [],
      activeAccounts: [],
      unauthorized: true,
      error: data?.error || 'Sesi Anda telah berakhir. Silakan login kembali.',
    };
  }
  if (!res.ok) {
    return {
      students: [],
      teachers: [],
      activeAccounts: [],
      unauthorized: false,
      error: data?.error || 'Gagal memuat data Buku Induk Digital.',
    };
  }
  return {
    students: Array.isArray(data?.students) ? data.students : [],
    teachers: Array.isArray(data?.teachers) ? data.teachers : [],
    activeAccounts: Array.isArray(data?.activeAccounts) ? data.activeAccounts : [],
    unauthorized: false,
  };
}

export function BukuIndukWorkspace({ section }: { section: BukuIndukSection }) {
  const { hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.BUKU_INDUK_MANAGE);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUnauthorized, setIsUnauthorized] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { toast, showToast, dismissToast } = useAkademikToast();

  const [students, setStudents] = useState<StudentRow[]>([]);
  const [teachers, setTeachers] = useState<TeacherRow[]>([]);
  const [activeAccounts, setActiveAccounts] = useState<ActiveAccountRow[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await requestBukuIndukData(controller.signal);
      if (controller.signal.aborted) return;
      setIsUnauthorized(result.unauthorized);
      if (result.error) {
        setLoadError(result.error);
      } else {
        setLoadError(null);
        setStudents(result.students);
        setTeachers(result.teachers);
        setActiveAccounts(result.activeAccounts);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLoadError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    requestBukuIndukData(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setIsUnauthorized(result.unauthorized);
        if (result.error) {
          setLoadError(result.error);
        } else {
          setLoadError(null);
          setStudents(result.students);
          setTeachers(result.teachers);
          setActiveAccounts(result.activeAccounts);
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => controller.abort();
  }, []);

  const submitEntity: SubmitEntityFn = useCallback(
    async (body, msg) => {
      if (!canManage || submitting) return false;
      setSubmitting(true);
      try {
        const res = await fetch('/api/akademik/buku-induk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          showToast('error', data?.error || 'Terjadi kesalahan saat menyimpan data.');
          return false;
        }
        showToast('success', msg);
        await loadData();
        return true;
      } catch {
        showToast('error', 'Terjadi kesalahan jaringan. Silakan coba lagi.');
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [canManage, submitting, showToast, loadData]
  );

  if (loading) {
    return <AkademikLoading label="Memuat Buku Induk Digital..." />;
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 min-w-0 overflow-x-clip">
      <AkademikToast toast={toast} onDismiss={dismissToast} />
      {isUnauthorized ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50/90 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900"
        >
          <span>{loadError || 'Sesi Anda telah berakhir. Silakan login kembali.'}</span>
          <Link
            href={`/login?redirect=${encodeURIComponent(`/portal/akademik/buku-induk/${section}`)}`}
            className="min-h-[36px] inline-flex items-center px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition"
          >
            Masuk Kembali
          </Link>
        </div>
      ) : (
        <AkademikErrorBanner error={loadError} onRetry={handleRefresh} />
      )}

      {section === 'penempatan-akun' && (
        <PenempatanAkunSection
          canManage={canManage}
          activeAccounts={activeAccounts}
          refreshing={refreshing}
          submitting={submitting}
          onRefresh={handleRefresh}
          submitEntity={submitEntity}
          showToast={showToast}
        />
      )}

      {section === 'siswa' && (
        <SiswaSection
          canManage={canManage}
          students={students}
          refreshing={refreshing}
          submitting={submitting}
          onRefresh={handleRefresh}
          submitEntity={submitEntity}
          showToast={showToast}
        />
      )}

      {section === 'gtk' && (
        <GtkSection
          canManage={canManage}
          teachers={teachers}
          refreshing={refreshing}
          submitting={submitting}
          onRefresh={handleRefresh}
          submitEntity={submitEntity}
          showToast={showToast}
        />
      )}
    </div>
  );
}
