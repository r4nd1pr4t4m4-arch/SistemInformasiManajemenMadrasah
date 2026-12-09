'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ClipboardCheck,
  Info,
  Loader2,
  LogIn,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { PermissionDeniedState } from '@/components/ui/state-views';
import { PERMISSIONS, hasRolePermission } from '@/lib/auth/rbac';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import {
  SurveyModuleRunner,
  type SurveyDraftState,
  type SurveyTaskDescriptor,
} from '@/components/survei/survey-module-runner';
import { SurveyIntroCard } from '@/components/survei/survey-intro-card';
import {
  SurveySessionWorkspace,
  exitSurveyFullscreen,
  requestSurveyFullscreen,
  type SurveyFullscreenMode,
} from '@/components/survei/survey-session-workspace';
import type {
  SurveyGtkCategory,
  SurveyQuestionItem,
} from '@/lib/domain/survei';

interface GtkSurveyResponse {
  configured: boolean;
  message?: string;
  activePeriod: {
    id: string;
    title: string;
    academic_year_label: string;
    semester: string;
  } | null;
  gtkCategory?: SurveyGtkCategory;
  profile?: {
    entityId: string;
    fullName: string;
    staffType: string;
  };
  peerTeachers?: Array<{
    teacherId: string;
    teacherName: string;
    targetKey: string;
  }>;
  questions?: SurveyQuestionItem[];
  completedKeys?: string[];
  totalRequiredItems?: number;
  startTokens?: Record<string, string>;
}

const REQUEST_TIMEOUT_MS = 20_000;

const CATEGORY_LABEL: Record<SurveyGtkCategory, string> = {
  GURU: 'Guru (Pendidik)',
  TENDIK: 'Tenaga Kependidikan (Tendik)',
  KEPALA_LEMBAGA: 'Kepala Madrasah / Sekolah',
};

const CATEGORY_SCOPE_NOTE: Record<SurveyGtkCategory, string> = {
  GURU: 'Mencakup Evaluasi Umum Satuan Pendidikan, Penilaian Rekan Sejawat Guru (anonim), dan Refleksi Diri GTK.',
  TENDIK:
    'Mencakup Evaluasi Umum Satuan Pendidikan (disesuaikan untuk Tendik) dan Refleksi Diri GTK tanpa modul penilaian rekan mengajar.',
  KEPALA_LEMBAGA:
    'Mencakup Evaluasi Umum Satuan Pendidikan (tanpa butir evaluasi diri kepemimpinan), Penilaian Rekan Guru, dan Refleksi Diri.',
};

export function GtkSurveiClient() {
  const pathname = usePathname() || '/portal/gtk/survei';
  const { user: sessionUser, roles: sessionRoles, loading: sessionLoading } =
    usePortalSession();
  const isClientScopeAuthorized =
    sessionLoading ||
    !sessionUser ||
    hasRolePermission(sessionRoles, [...PERMISSIONS.GTK_PERSONAL_VIEW, 'SUPERADMIN']);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [data, setData] = useState<GtkSurveyResponse | null>(null);
  const [sessionStarted, setSessionStarted] = useState(false);
  const [viewCompletedDetails, setViewCompletedDetails] = useState(false);
  const [startingSession, setStartingSession] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [fullscreenMode, setFullscreenMode] =
    useState<SurveyFullscreenMode>('native');
  const [fullscreenEntered, setFullscreenEntered] = useState(true);
  const [draftState, setDraftState] = useState<SurveyDraftState | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const executeLoad = useCallback(
    async (
      controller: AbortController,
      seq: number
    ): Promise<GtkSurveyResponse | null> => {
      let didTimeout = false;
      const timeoutId = window.setTimeout(() => {
        didTimeout = true;
        controller.abort();
      }, REQUEST_TIMEOUT_MS);
      try {
        const res = await fetch('/api/survei/me?group=GTK', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (controller.signal.aborted || seq !== loadSeqRef.current) {
          return null;
        }

        if (!res.ok) {
          const err = new Error(
            json?.error || 'Gagal memuat survei GTK.'
          ) as Error & { status?: number };
          err.status = res.status;
          throw err;
        }

        const parsed = json as GtkSurveyResponse;
        setData(parsed);
        setError(null);
        setErrorStatus(null);
        setStartError(null);
        return parsed;
      } catch (err) {
        if (seq !== loadSeqRef.current) return null;
        if ((err as Error)?.name === 'AbortError') {
          if (didTimeout) {
            setErrorStatus(408);
            setError(
              'Permintaan ke server melebihi batas waktu. Periksa koneksi internet Anda lalu coba lagi.'
            );
          }
          return null;
        }
        if (controller.signal.aborted) return null;

        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : null;
        if (status === 401 || status === 403) {
          if (status === 401) clearPortalSessionCache();
          setData(null);
          setSessionStarted(false);
          setViewCompletedDetails(false);
          void exitSurveyFullscreen();
        }
        setErrorStatus(status);
        setError(
          status === 401
            ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
            : (err as Error)?.message ||
                'Gagal terhubung ke server. Periksa koneksi internet Anda.'
        );
        return null;
      } finally {
        window.clearTimeout(timeoutId);
        if (
          (!controller.signal.aborted || didTimeout) &&
          seq === loadSeqRef.current
        ) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    []
  );

  const loadSurvey = useCallback(
    async (isRefresh = false): Promise<GtkSurveyResponse | null> => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++loadSeqRef.current;

      if (isRefresh) {
        setRefreshing(true);
      }

      return executeLoad(controller, seq);
    },
    [executeLoad]
  );

  useEffect(() => {
    if (sessionLoading || !sessionUser || !isClientScopeAuthorized) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    void executeLoad(controller, seq);
    return () => {
      controller.abort();
    };
  }, [executeLoad, isClientScopeAuthorized, sessionLoading, sessionUser]);

  const tasks = useMemo<SurveyTaskDescriptor[]>(() => {
    if (!data?.questions) return [];
    const byMod = (mod: string) =>
      data.questions!.filter((q) => q.module_code === mod);

    const peers = data.peerTeachers ?? [];
    const hasPeers = peers.length > 0;

    return [
      {
        key: 'GTK_UMUM::GENERAL',
        moduleCode: 'GTK_UMUM',
        targetKey: 'GENERAL',
        badge: 'Modul 1',
        title: 'Evaluasi Umum Satuan Pendidikan',
        subtitle:
          data.gtkCategory === 'TENDIK'
            ? 'Administrasi, Sarpras Kerja, Budaya Kerja & Manajemen'
            : data.gtkCategory === 'KEPALA_LEMBAGA'
              ? 'Kurikulum, Administrasi, Sarpras Kerja & Budaya Kerja'
              : 'Kurikulum, Administrasi, Sarpras Kerja, Budaya Kerja & Manajemen',
        questions: byMod('GTK_UMUM'),
      },
      ...peers.map((peer, idx) => ({
        key: `GTK_SEJAWAT::${peer.targetKey}`,
        moduleCode: 'GTK_SEJAWAT' as const,
        targetKey: peer.targetKey,
        badge: `Modul 2 • Rekan ${idx + 1}/${peers.length}`,
        title: peer.teacherName,
        subtitle: 'Penilaian Rekan Sejawat Guru (Anonim)',
        questions: byMod('GTK_SEJAWAT'),
      })),
      {
        key: 'GTK_REFLEKSI::GENERAL',
        moduleCode: 'GTK_REFLEKSI',
        targetKey: 'GENERAL',
        badge: hasPeers ? 'Modul 3' : 'Modul 2',
        title: 'Refleksi Diri & Harapan GTK',
        subtitle: 'Pencapaian diri, evaluasi, serta harapan untuk lembaga',
        questions: byMod('GTK_REFLEKSI'),
      },
    ];
  }, [data]);

  const isUnauthenticated = !sessionLoading && !sessionUser;
  const effectiveError = isUnauthenticated
    ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
    : error;
  const effectiveErrorStatus = isUnauthenticated ? 401 : errorStatus;
  const effectiveLoading =
    (loading || sessionLoading) && !isUnauthenticated && isClientScopeAuthorized;

  if (!sessionLoading && !isClientScopeAuthorized) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip py-2">
        <PermissionDeniedState currentRoles={sessionRoles} />
      </div>
    );
  }

  if (effectiveLoading) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div
          role="status"
          aria-live="polite"
          className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white px-6 py-16 text-center text-sm text-slate-500 shadow-sm"
        >
          <Loader2 className="h-6 w-6 animate-spin text-emerald-600" />
          <p className="font-medium text-slate-700">
            Memuat formulir survei evaluasi GTK...
          </p>
        </div>
      </div>
    );
  }

  if (effectiveError && effectiveErrorStatus === 403) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip py-2">
        <PermissionDeniedState
          description={effectiveError}
          currentRoles={sessionRoles}
        />
      </div>
    );
  }

  if (effectiveError) {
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
                {effectiveErrorStatus === 401
                  ? 'Sesi Login Berakhir'
                  : 'Tidak Dapat Memuat Survei'}
              </p>
              <p className="mt-0.5 break-words">{effectiveError}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {effectiveErrorStatus === 401 ? (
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
                aria-busy={refreshing || undefined}
                onClick={() => void loadSurvey(true)}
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
              onClick={() => void loadSurvey(true)}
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

  if (!data?.activePeriod) {
    return (
      <div className="min-w-0 max-w-full overflow-x-clip">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 sm:p-10 text-center shadow-sm space-y-3">
          <ClipboardCheck className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="text-base font-bold text-slate-900">
            Belum Ada Periode Survei yang Dibuka
          </h2>
          <p className="mx-auto max-w-md text-sm text-slate-500 leading-relaxed">
            Survei Evaluasi Akhir Semester GTK akan tampil saat periode survei
            dibuka oleh pimpinan/operator.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => void loadSurvey(true)}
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

  const catLabel = data.gtkCategory ? CATEGORY_LABEL[data.gtkCategory] : 'GTK';
  const scopeNote = data.gtkCategory
    ? CATEGORY_SCOPE_NOTE[data.gtkCategory]
    : null;
  const totalRequired = data.totalRequiredItems ?? tasks.length;
  const completedCount = data.completedKeys?.length ?? 0;
  const isAllDone = totalRequired > 0 && completedCount >= totalRequired;
  const peerCount = data.peerTeachers?.length ?? 0;
  const totalPartsLabel =
    peerCount > 0
      ? `${tasks.length} Bagian (Umum, ${peerCount} Rekan Sejawat & Refleksi Diri)`
      : `${tasks.length} Bagian (Evaluasi Umum & Refleksi Diri)`;

  async function handleStartSurvey() {
    if (startingSession) return;
    // Panggil requestFullscreen() secara sinkron sebelum await apa pun agar user gesture terjaga
    const fsPromise = requestSurveyFullscreen();
    setStartingSession(true);
    setStartError(null);

    try {
      const [fsRes, fresh] = await Promise.all([fsPromise, loadSurvey(true)]);
      if (!fresh) {
        void exitSurveyFullscreen();
        return;
      }
      if (fresh.configured === false || !fresh.activePeriod) {
        void exitSurveyFullscreen();
        setStartError(
          'Periode survei belum aktif atau sudah ditutup. Silakan periksa kembali.'
        );
        return;
      }

      const freshRequired =
        fresh.totalRequiredItems ?? 2 + (fresh.peerTeachers?.length ?? 0);
      const freshDone =
        freshRequired > 0 &&
        (fresh.completedKeys?.length ?? 0) >= freshRequired;

      if (freshDone) {
        void exitSurveyFullscreen();
        setSessionStarted(false);
        return;
      }

      setFullscreenMode(fsRes.mode);
      setFullscreenEntered(fsRes.entered);
      setSessionStarted(true);
    } finally {
      setStartingSession(false);
    }
  }

  return (
    <div className="min-w-0 max-w-full overflow-x-clip space-y-4">
      {!sessionStarted && !viewCompletedDetails ? (
        <div className="py-2 sm:py-4">
          <SurveyIntroCard
            periodSubtitle={`TA ${data.activePeriod.academic_year_label} • Semester ${data.activePeriod.semester}`}
            periodTitle={data.activePeriod.title}
            description="Survei Evaluasi Guru & Tenaga Kependidikan (GTK) untuk umpan balik layanan lembaga, rekan sejawat, serta refleksi diri."
            respondentName={data.profile?.fullName ?? '-'}
            respondentDetail={`Kategori: ${catLabel}`}
            scopeNote={scopeNote}
            completedCount={completedCount}
            totalRequiredItems={totalRequired}
            totalPartsLabel={totalPartsLabel}
            isAllDone={isAllDone}
            starting={startingSession}
            errorMessage={startError}
            completedAction={{
              href: '/portal',
              label: 'Kembali ke Beranda Portal',
            }}
            onStart={() => void handleStartSurvey()}
            onViewCompletedDetails={
              isAllDone ? () => setViewCompletedDetails(true) : undefined
            }
          />
        </div>
      ) : (
        <SurveySessionWorkspace
          active={sessionStarted}
          isAllDone={isAllDone}
          fullscreenMode={fullscreenMode}
          initialFullscreenEntered={fullscreenEntered}
          onFullscreenModeChange={setFullscreenMode}
          periodTitle={data.activePeriod.title}
          respondentLabel={`${data.profile?.fullName ?? '-'} • ${catLabel}`}
          completedCount={completedCount}
          totalRequiredItems={totalRequired}
          draftState={draftState}
          onExitSession={() => {
            setSessionStarted(false);
            setViewCompletedDetails(false);
          }}
        >
          <div className="space-y-4">
            {viewCompletedDetails && isAllDone && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
                <span className="text-xs font-semibold text-slate-600">
                  Rincian Bagian Survei GTK ({completedCount}/{totalRequired} Selesai)
                </span>
                <button
                  type="button"
                  onClick={() => setViewCompletedDetails(false)}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>Kembali ke Ringkasan</span>
                </button>
              </div>
            )}

            {scopeNote && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 shadow-xs">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <p className="min-w-0 leading-relaxed break-words">
                  <strong className="text-slate-800">
                    Cakupan Survei ({catLabel}):
                  </strong>{' '}
                  {scopeNote}
                </p>
              </div>
            )}

            <SurveyModuleRunner
              key={data.activePeriod.id}
              periodTitle={data.activePeriod.title}
              periodSubtitle={`Tahun Ajaran ${data.activePeriod.academic_year_label} • Semester ${data.activePeriod.semester}`}
              respondentLabel={`Responden GTK: ${data.profile?.fullName ?? '-'} • Kategori: ${catLabel}`}
              tasks={tasks}
              completedKeys={data.completedKeys ?? []}
              totalRequiredItems={totalRequired}
              startTokens={data.startTokens ?? {}}
              completedAction={{
                href: '/portal',
                label: 'Kembali ke Beranda Portal',
              }}
              onDraftStateChange={setDraftState}
              onSubmitTask={async (payload) => {
                const submitController = new AbortController();
                const submitTimeout = window.setTimeout(
                  () => submitController.abort(),
                  REQUEST_TIMEOUT_MS
                );
                try {
                  const res = await fetch('/api/survei/submit', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    signal: submitController.signal,
                    body: JSON.stringify({
                      respondentGroup: 'GTK',
                      ...payload,
                    }),
                  });
                  const json = await res.json().catch(() => ({}));
                  if (res.status === 401) {
                    clearPortalSessionCache();
                    setData(null);
                    setSessionStarted(false);
                    setViewCompletedDetails(false);
                    void exitSurveyFullscreen();
                    setErrorStatus(401);
                    setError(
                      'Sesi login Anda telah berakhir. Silakan masuk kembali.'
                    );
                    return {
                      ok: false,
                      error:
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
                  if ((err as Error)?.name === 'AbortError') {
                    return {
                      ok: false,
                      error:
                        'Pengiriman jawaban melebihi batas waktu. Periksa koneksi internet Anda lalu coba kirim ulang.',
                    };
                  }
                  return {
                    ok: false,
                    error:
                      (err as Error)?.message ||
                      'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.',
                  };
                } finally {
                  window.clearTimeout(submitTimeout);
                }
              }}
            />
          </div>
        </SurveySessionWorkspace>
      )}
    </div>
  );
}
