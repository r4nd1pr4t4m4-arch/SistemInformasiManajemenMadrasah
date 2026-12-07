'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  LogIn,
  RefreshCw,
  Settings2,
  Users,
} from 'lucide-react';
import { PermissionDeniedState } from '@/components/ui/state-views';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import {
  SurveyModuleRunner,
  type SurveyTaskDescriptor,
} from '@/components/survei/survey-module-runner';
import type { SurveyQuestionItem } from '@/lib/domain/survei';

interface ChildWithStatus {
  studentId: string;
  fullName: string;
  classroomName: string;
  completedCount: number;
  status: 'PROGRES' | 'TUNTAS';
}

interface ParentSurveyResponse {
  configured: boolean;
  message?: string;
  activePeriod: {
    id: string;
    title: string;
    academic_year_label: string;
    semester: string;
  } | null;
  children?: ChildWithStatus[];
  selectedChild?: {
    studentId: string;
    fullName: string;
    classroomName: string;
  };
  questions?: SurveyQuestionItem[];
  completedKeys?: string[];
  totalRequiredItems?: number;
  startTokens?: Record<string, string>;
}

export default function PortalOrangTuaSurveiPage() {
  const pathname = usePathname() || '/portal/orang-tua/survei';
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [switchingChildId, setSwitchingChildId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [selectedStudentId, setSelectedStudentId] = useState<string | null>(
    null
  );
  const [data, setData] = useState<ParentSurveyResponse | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const fetchSurveyPayload = useCallback(
    async (
      studentId: string | null | undefined,
      controller: AbortController,
      seq: number
    ) => {
      try {
        const qs = studentId
          ? `&studentId=${encodeURIComponent(studentId)}`
          : '';
        const res = await fetch(`/api/survei/me?group=ORANG_TUA${qs}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(
            json?.error || 'Gagal memuat survei orang tua.'
          ) as Error & { status?: number };
          err.status = res.status;
          throw err;
        }
        if (!controller.signal.aborted && seq === loadSeqRef.current) {
          setData(json as ParentSurveyResponse);
          setError(null);
          setErrorStatus(null);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        if (!controller.signal.aborted && seq === loadSeqRef.current) {
          const status =
            typeof (err as { status?: unknown })?.status === 'number'
              ? (err as { status: number }).status
              : null;
          if (status === 401) {
            clearPortalSessionCache();
            setData(null);
          } else if (status === 403) {
            setData(null);
          }
          setErrorStatus(status);
          setError(
            status === 401
              ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
              : (err as Error)?.message ||
                  'Gagal terhubung ke server. Periksa koneksi internet Anda.'
          );
        }
      } finally {
        if (!controller.signal.aborted && seq === loadSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
          setSwitchingChildId(null);
        }
      }
    },
    []
  );

  const loadSurvey = useCallback(
    async (
      studentId?: string | null,
      mode: 'initial' | 'refresh' | 'switch' = 'initial'
    ) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++loadSeqRef.current;

      if (mode === 'refresh') {
        setRefreshing(true);
      } else if (mode === 'switch' && studentId) {
        setSwitchingChildId(studentId);
      }

      await fetchSurveyPayload(studentId, controller, seq);
    },
    [fetchSurveyPayload]
  );

  useEffect(() => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    void fetchSurveyPayload(null, controller, seq);
    return () => {
      controller.abort();
    };
  }, [fetchSurveyPayload]);

  function handleSelectChild(studentId: string) {
    if (studentId === data?.selectedChild?.studentId) return;
    setSelectedStudentId(studentId);
    void loadSurvey(studentId, 'switch');
  }

  const tasks = useMemo<SurveyTaskDescriptor[]>(() => {
    if (!data?.questions) return [];
    const byMod = (mod: string) =>
      data.questions!.filter((q) => q.module_code === mod);

    return [
      {
        key: 'ORTU_UMUM::GENERAL',
        moduleCode: 'ORTU_UMUM',
        targetKey: 'GENERAL',
        badge: 'Modul 1',
        title: 'Evaluasi Layanan & Perkembangan Anak',
        subtitle: 'Komunikasi, Layanan TU, Perkembangan Anak & Keamanan',
        questions: byMod('ORTU_UMUM'),
      },
      {
        key: 'ORTU_REFLEKSI::GENERAL',
        moduleCode: 'ORTU_REFLEKSI',
        targetKey: 'GENERAL',
        badge: 'Modul 2',
        title: 'Apresiasi, Masukan & Harapan Orang Tua',
        subtitle: '3 pertanyaan terbuka (anonim)',
        questions: byMod('ORTU_REFLEKSI'),
      },
    ];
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
            Memuat formulir survei evaluasi orang tua/wali...
          </p>
        </div>
      </div>
    );
  }

  if (error && errorStatus === 403) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip py-2">
        <PermissionDeniedState description={error} />
      </div>
    );
  }

  if (error) {
    const loginHref = `/login?next=${encodeURIComponent(pathname)}`;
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
                {errorStatus === 401
                  ? 'Sesi Login Berakhir'
                  : 'Tidak Dapat Memuat Survei'}
              </p>
              <p className="mt-0.5 break-words">{error}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {errorStatus === 401 ? (
              <Link
                href={loginHref}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-rose-700 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-800 transition"
              >
                <LogIn className="h-4 w-4" />
                Masuk Kembali
              </Link>
            ) : (
              <button
                type="button"
                onClick={() =>
                  void loadSurvey(
                    selectedStudentId ?? data?.selectedChild?.studentId ?? null,
                    'refresh'
                  )
                }
                disabled={refreshing}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100/70 disabled:opacity-50 transition"
              >
                <RefreshCw
                  className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
                />
                {refreshing ? 'Memuat...' : 'Coba Lagi'}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (data && data.configured === false) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-8 sm:p-10 text-center space-y-3">
          <Settings2 className="mx-auto h-10 w-10 text-amber-500" />
          <h2 className="text-base font-bold text-slate-900">
            Modul Survei Belum Aktif
          </h2>
          <p className="mx-auto max-w-md text-sm text-slate-600 leading-relaxed">
            {data.message ||
              'Modul survei evaluasi sedang disiapkan oleh administrator madrasah/sekolah. Silakan coba beberapa saat lagi.'}
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => void loadSurvey(selectedStudentId, 'refresh')}
              disabled={refreshing}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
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

  if (!data?.activePeriod || !data.selectedChild) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 sm:p-10 text-center shadow-sm space-y-3">
          <ClipboardCheck className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="text-base font-bold text-slate-900">
            Belum Ada Periode Survei yang Dibuka
          </h2>
          <p className="mx-auto max-w-md text-sm text-slate-500 leading-relaxed">
            Survei Evaluasi Orang Tua/Wali akan muncul saat periode survei
            dibuka oleh madrasah/sekolah.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => void loadSurvey(selectedStudentId, 'refresh')}
              disabled={refreshing}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition"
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

  const children = data.children ?? [];
  const totalTuntasChildren = children.filter(
    (c) => c.status === 'TUNTAS'
  ).length;
  const currentChildStatus = children.find(
    (c) => c.studentId === data.selectedChild?.studentId
  )?.status;
  const nextPendingChild = children.find(
    (c) =>
      c.studentId !== data.selectedChild?.studentId && c.status !== 'TUNTAS'
  );

  return (
    <div className="min-w-0 max-w-full overflow-x-clip space-y-4">
      {/* Pemilih Anak (jika Orang Tua memiliki > 1 anak aktif) */}
      {children.length > 1 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-600">
              <Users className="h-4 w-4 shrink-0 text-emerald-600" />
              <span>Pilih Putra/Putri Anda (Survei Diisi per Anak)</span>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 tabular-nums">
              {totalTuntasChildren}/{children.length} Anak Tuntas
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
            {children.map((child) => {
              const active = child.studentId === data.selectedChild?.studentId;
              const isSwitching = switchingChildId === child.studentId;
              return (
                <button
                  key={child.studentId}
                  type="button"
                  disabled={Boolean(switchingChildId)}
                  aria-pressed={active}
                  onClick={() => handleSelectChild(child.studentId)}
                  className={`inline-flex min-h-[44px] max-w-full items-center justify-between sm:justify-start gap-2 rounded-xl border px-3.5 py-2 text-left text-xs font-semibold transition disabled:opacity-60 ${
                    active
                      ? 'border-emerald-600 bg-emerald-600 text-white shadow-xs'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/40'
                  }`}
                >
                  <span className="min-w-0 truncate">
                    {child.fullName} ({child.classroomName})
                  </span>
                  {isSwitching ? (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  ) : child.status === 'TUNTAS' ? (
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        active
                          ? 'bg-emerald-500/40 text-white'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Tuntas
                    </span>
                  ) : (
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold tabular-nums ${
                        active
                          ? 'bg-white/20 text-white'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {child.completedCount}/{data.totalRequiredItems ?? 2}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {currentChildStatus === 'TUNTAS' && nextPendingChild && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between">
              <p className="min-w-0 leading-relaxed">
                Survei untuk <strong>{data.selectedChild.fullName}</strong>{' '}
                sudah tuntas. Silakan lanjutkan pengisian untuk{' '}
                <strong>{nextPendingChild.fullName}</strong>.
              </p>
              <button
                type="button"
                disabled={Boolean(switchingChildId)}
                onClick={() => handleSelectChild(nextPendingChild.studentId)}
                className="inline-flex min-h-[42px] sm:min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 transition"
              >
                Lanjut ke {nextPendingChild.fullName}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      <div className={switchingChildId ? 'opacity-60 pointer-events-none transition-opacity' : ''}>
        <SurveyModuleRunner
          key={`${data.activePeriod.id}::${data.selectedChild.studentId}`}
          periodTitle={data.activePeriod.title}
          periodSubtitle={`Tahun Ajaran ${data.activePeriod.academic_year_label} • Semester ${data.activePeriod.semester}`}
          respondentLabel={`Orang Tua / Wali dari: ${data.selectedChild.fullName} • Kelas ${data.selectedChild.classroomName}`}
          tasks={tasks}
          completedKeys={data.completedKeys ?? []}
          totalRequiredItems={data.totalRequiredItems ?? 2}
          startTokens={data.startTokens ?? {}}
          completedAction={{
            href: '/portal/orang-tua/nilai',
            label: 'Buka Halaman Nilai & Rapor Anak',
          }}
          onSubmitTask={async (payload) => {
            try {
              const targetStudentId = data.selectedChild?.studentId;
              const res = await fetch('/api/survei/submit', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  respondentGroup: 'ORANG_TUA',
                  studentId: targetStudentId,
                  ...payload,
                }),
              });
              const json = await res.json().catch(() => ({}));
              if (res.status === 409) {
                await loadSurvey(targetStudentId, 'refresh');
                return { ok: true };
              }
              if (!res.ok) {
                if (res.status === 401) {
                  clearPortalSessionCache();
                  setData(null);
                  setErrorStatus(401);
                  setError('Sesi login Anda telah berakhir. Silakan masuk kembali.');
                }
                return {
                  ok: false,
                  error:
                    res.status === 401
                      ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
                      : json?.error || 'Gagal menyimpan jawaban survei.',
                  fieldErrors: json?.fieldErrors,
                };
              }
              await loadSurvey(targetStudentId, 'refresh');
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
    </div>
  );
}
