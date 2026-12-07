'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ClipboardCheck,
  Loader2,
  LogIn,
  RefreshCw,
  Settings2,
  ShieldAlert,
} from 'lucide-react';
import {
  SurveyModuleRunner,
  type SurveyTaskDescriptor,
} from '@/components/survei/survey-module-runner';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import type { SurveyQuestionItem } from '@/lib/domain/survei';

interface StudentSurveyResponse {
  configured: boolean;
  message?: string;
  activePeriod: {
    id: string;
    title: string;
    academic_year_label: string;
    semester: string;
  } | null;
  profile?: {
    entityId: string;
    fullName: string;
    classroomName: string;
  };
  assignedSubjects?: Array<{
    subjectId: string;
    subjectName: string;
    teacherId: string;
    teacherName: string;
    targetKey: string;
    assignedOrder: number;
  }>;
  questions?: SurveyQuestionItem[];
  completedKeys?: string[];
  totalRequiredItems?: number;
  startTokens?: Record<string, string>;
}

export function SiswaSurveiClient() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<'UNAUTHENTICATED' | 'FORBIDDEN' | null>(null);
  const [data, setData] = useState<StudentSurveyResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const executeLoad = useCallback(
    async (controller: AbortController, reqSeq: number) => {
      try {
        const res = await fetch('/api/survei/me?group=SISWA', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (controller.signal.aborted || reqSeq !== loadSeqRef.current) return;

        if (res.status === 401) {
          clearPortalSessionCache();
          setData(null);
          setAuthError('UNAUTHENTICATED');
          setError(
            json?.error ||
              'Sesi login Anda telah berakhir. Silakan masuk kembali untuk melanjutkan survei.'
          );
          return;
        }
        if (res.status === 403) {
          setData(null);
          setAuthError('FORBIDDEN');
          setError(
            json?.error || 'Akun Anda tidak memiliki izin untuk mengakses Survei Siswa.'
          );
          return;
        }
        if (!res.ok) {
          throw new Error(json?.error || 'Gagal memuat survei siswa.');
        }

        setData(json as StudentSurveyResponse);
        setAuthError(null);
        setError(null);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        if (controller.signal.aborted || reqSeq !== loadSeqRef.current) return;
        setError(
          (err as Error)?.message ||
            'Gagal terhubung ke server. Periksa koneksi internet Anda.'
        );
      } finally {
        if (reqSeq === loadSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  const loadSurvey = useCallback(
    async (isRefresh = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqSeq = ++loadSeqRef.current;

      if (isRefresh) {
        setRefreshing(true);
      }
      await executeLoad(controller, reqSeq);
    },
    [executeLoad]
  );

  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqSeq = ++loadSeqRef.current;

    void executeLoad(controller, reqSeq);
    return () => {
      controller.abort();
    };
  }, [executeLoad]);

  const tasks = useMemo<SurveyTaskDescriptor[]>(() => {
    if (!data?.questions) return [];
    const byMod = (mod: string) =>
      data.questions!.filter((q) => q.module_code === mod);

    const list: SurveyTaskDescriptor[] = [
      {
        key: 'SISWA_UMUM::GENERAL',
        moduleCode: 'SISWA_UMUM',
        targetKey: 'GENERAL',
        badge: 'Modul 1',
        title: 'Evaluasi Umum Satuan Pendidikan',
        subtitle: 'Layanan, Sarpras, Iklim Sekolah & Ekstrakurikuler',
        questions: byMod('SISWA_UMUM'),
      },
      ...(data.assignedSubjects ?? []).map((sub, idx) => ({
        key: `SISWA_MAPEL::${sub.targetKey}`,
        moduleCode: 'SISWA_MAPEL' as const,
        targetKey: sub.targetKey,
        badge: `Modul 2 • Mapel ${idx + 1}/${data.assignedSubjects?.length ?? 0}`,
        title: sub.subjectName,
        subtitle: `Guru: ${sub.teacherName}`,
        questions: byMod('SISWA_MAPEL'),
      })),
      {
        key: 'SISWA_RUTIN::GENERAL',
        moduleCode: 'SISWA_RUTIN',
        targetKey: 'GENERAL',
        badge: 'Modul 3',
        title: 'Evaluasi Kegiatan Rutin Mingguan',
        subtitle: 'Upacara Senin, Rohis Jumat & Senam Sabtu',
        questions: byMod('SISWA_RUTIN'),
      },
      {
        key: 'SISWA_REFLEKSI::GENERAL',
        moduleCode: 'SISWA_REFLEKSI',
        targetKey: 'GENERAL',
        badge: 'Modul 4',
        title: 'Refleksi Diri & Harapan Siswa',
        subtitle:
          'Refleksi belajar serta harapan untuk guru & madrasah/sekolah',
        questions: byMod('SISWA_REFLEKSI'),
      },
    ];
    return list;
  }, [data]);

  if (loading) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center text-sm text-slate-500 shadow-sm"
        >
          <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
          <p className="font-medium text-slate-700">
            Memuat formulir survei evaluasi siswa...
          </p>
        </div>
      </div>
    );
  }

  if (authError === 'UNAUTHENTICATED') {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div
          role="alert"
          className="mx-auto max-w-xl rounded-2xl border border-amber-200 bg-amber-50/80 p-7 sm:p-9 text-center space-y-4 shadow-sm"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-200 bg-white text-amber-700">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-bold text-slate-900">
              Sesi Login Anda Telah Berakhir
            </h1>
            <p className="text-sm text-slate-600 break-words leading-relaxed">
              {error ||
                'Silakan masuk kembali untuk melanjutkan pengisian Survei Evaluasi Siswa.'}
            </p>
          </div>
          <Link
            href="/login?next=/portal/siswa/survei"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <LogIn className="h-4 w-4 shrink-0" />
            <span>Masuk Kembali</span>
          </Link>
        </div>
      </div>
    );
  }

  if (authError === 'FORBIDDEN') {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div
          role="alert"
          className="mx-auto max-w-xl rounded-2xl border border-rose-200 bg-rose-50/80 p-7 sm:p-9 text-center space-y-4 shadow-sm"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-200 bg-white text-rose-600">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h1 className="text-base font-bold text-slate-900">
              Akses Tidak Diizinkan
            </h1>
            <p className="text-sm text-slate-600 break-words leading-relaxed">
              {error ||
                'Akun Anda tidak memiliki izin untuk mengakses halaman Survei Siswa.'}
            </p>
          </div>
          <Link
            href="/portal"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500/40"
          >
            <span>Kembali ke Beranda Portal</span>
          </Link>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div
          role="alert"
          className="flex flex-col gap-4 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3 min-w-0">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
            <div className="min-w-0">
              <p className="font-bold text-rose-900">
                Tidak Dapat Memuat Survei
              </p>
              <p className="mt-0.5 break-words">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadSurvey(true)}
            disabled={refreshing}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100/70 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
          >
            <RefreshCw
              className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
            />
            {refreshing ? 'Memuat...' : 'Coba Lagi'}
          </button>
        </div>
      </div>
    );
  }

  if (data && data.configured === false) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-8 sm:p-10 text-center space-y-3">
          <Settings2 className="mx-auto h-10 w-10 text-amber-500" />
          <h1 className="text-base font-bold text-slate-900">
            Modul Survei Belum Aktif
          </h1>
          <p className="mx-auto max-w-md text-sm text-slate-600 leading-relaxed">
            {data.message ||
              'Modul survei evaluasi sedang disiapkan oleh administrator madrasah/sekolah. Silakan coba beberapa saat lagi.'}
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => void loadSurvey(true)}
              disabled={refreshing}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              />
              {refreshing ? 'Memeriksa...' : 'Muat Ulang'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!data?.activePeriod) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 sm:p-10 text-center shadow-sm space-y-3">
          <ClipboardCheck className="mx-auto h-10 w-10 text-slate-300" />
          <h1 className="text-base font-bold text-slate-900">
            Belum Ada Periode Survei yang Dibuka
          </h1>
          <p className="mx-auto max-w-md text-sm text-slate-500 leading-relaxed">
            Survei Evaluasi Akhir Semester akan muncul di sini ketika pihak
            madrasah/sekolah membuka periode survei.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => void loadSurvey(true)}
              disabled={refreshing}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              />
              {refreshing ? 'Memeriksa...' : 'Periksa Lagi'}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 max-w-full overflow-x-clip">
      <SurveyModuleRunner
        key={data.activePeriod.id}
        periodTitle={data.activePeriod.title}
        periodSubtitle={`Tahun Ajaran ${data.activePeriod.academic_year_label} • Semester ${data.activePeriod.semester}`}
        respondentLabel={`Responden Siswa: ${data.profile?.fullName ?? '-'} • Kelas ${data.profile?.classroomName ?? '-'}`}
        tasks={tasks}
        completedKeys={data.completedKeys ?? []}
        totalRequiredItems={data.totalRequiredItems ?? tasks.length}
        startTokens={data.startTokens ?? {}}
        completedAction={{
          href: '/portal/siswa/nilai',
          label: 'Buka Halaman Nilai & Rapor',
        }}
        onSubmitTask={async (payload) => {
          try {
            const res = await fetch('/api/survei/submit', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                respondentGroup: 'SISWA',
                ...payload,
              }),
            });
            const json = await res.json().catch(() => ({}));
            if (res.status === 401) {
              clearPortalSessionCache();
              setData(null);
              setAuthError('UNAUTHENTICATED');
              setError(
                json?.error ||
                  'Sesi login Anda telah berakhir. Silakan masuk kembali.'
              );
              return {
                ok: false,
                error:
                  json?.error ||
                  'Sesi login Anda telah berakhir. Silakan masuk kembali.',
              };
            }
            if (res.status === 409) {
              await loadSurvey(true);
              return { ok: true };
            }
            if (!res.ok) {
              return {
                ok: false,
                error: json?.error || 'Gagal menyimpan jawaban survei.',
                fieldErrors: json?.fieldErrors,
              };
            }
            await loadSurvey(true);
            return { ok: true };
          } catch (err) {
            return {
              ok: false,
              error:
                (err as Error)?.message ||
                'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.',
            };
          }
        }}
      />
    </div>
  );
}
