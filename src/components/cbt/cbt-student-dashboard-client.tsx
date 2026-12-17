'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  Award,
  CalendarClock,
  CheckCircle2,
  Clock,
  IdCard,
  KeyRound,
  Layers,
  Loader2,
  LogOut,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { CBT_EXAM_APP_BADGE_LABEL } from '@/lib/cbt/exam-app-guard';
import {
  CbtExamAppWarningModal,
  extractExamAppBlockInfo,
  type ExamAppBlockInfo,
} from '@/components/cbt/cbt-exam-app-blocked-view';
import { CBT_EXAM_CATEGORY_LABELS } from '@/lib/cbt/types';
import type { PublicCbtStudentProfile } from '@/lib/cbt/crypto';
import type { ResolveStudentExamCardResult } from '@/lib/cbt/exam-card-access';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';
import {
  canStudentOpenExamAction,
  CBT_STUDENT_FILTER_ITEMS,
  computeStudentExamCounts,
  filterStudentExams,
  formatStudentExamWindow,
  formatStudentHeaderSubtitle,
  getCbtStudentStatusMeta,
  resolveCbtDashboardErrorMessage,
  resolveEffectiveStudentExamStatus,
  shouldRequireMobileLandscapeGate,
  validateExamPinInput,
  type CbtStudentExamFilter,
  type CbtStudentExamItem,
} from '@/lib/cbt/student-dashboard-helpers';
import { CbtDialogModal } from '@/components/cbt/cbt-dialog-modal';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';
import {
  CbtExamCardModal,
  CbtExamPinModal,
  CbtMobileLandscapeModal,
  CbtPreStartPerTypeModal,
} from '@/components/cbt/cbt-dashboard-modals';

interface CbtStudentDashboardClientProps {
  initialStudent: PublicCbtStudentProfile;
}

const subscribeOnline = (callback: () => void) => {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
};

const getOnlineSnapshot = () =>
  typeof window === 'undefined' ? true : window.navigator.onLine;

const getOnlineServerSnapshot = () => true;

export function CbtStudentDashboardClient({
  initialStudent,
}: CbtStudentDashboardClientProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [redirectingToLogin, setRedirectingToLogin] = useState(false);
  const online = useSyncExternalStore(
    subscribeOnline,
    getOnlineSnapshot,
    getOnlineServerSnapshot
  );

  const [student, setStudent] = useState<PublicCbtStudentProfile>(initialStudent);
  const [exams, setExams] = useState<CbtStudentExamItem[]>([]);
  const [examAppStatus, setExamAppStatus] = useState<{
    isVerified: boolean;
    appName: 'UjianGuard' | 'Browser';
    appVersion: string | null;
    minVersion: string;
    isOutdated: boolean;
    downloadUrl: string | null;
    mirrorUrl: string | null;
  } | null>(null);
  const [examAppWarning, setExamAppWarning] = useState<ExamAppBlockInfo | null>(null);
  const [filterStatus, setFilterStatus] = useState<CbtStudentExamFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Modal states
  const [pinDialog, setPinDialog] = useState<{
    exam: CbtStudentExamItem;
    mode: 'start' | 'resume';
  } | null>(null);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinErrorNonce, setPinErrorNonce] = useState(0);
  const [preStartExam, setPreStartExam] = useState<CbtStudentExamItem | null>(null);
  const [preStartError, setPreStartError] = useState<string | null>(null);
  const [startErrorMessage, setStartErrorMessage] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [startingExamId, setStartingExamId] = useState<string | null>(null);
  const [pendingLandscapeStart, setPendingLandscapeStart] = useState<{
    exam: CbtStudentExamItem;
    pin?: string;
    mode?: 'start' | 'resume';
  } | null>(null);

  // Modal Kartu Ujian Siswa
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [cardLoading, setCardLoading] = useState(false);
  const [cardResult, setCardResult] = useState<ResolveStudentExamCardResult | null>(null);
  const [cardFetchError, setCardFetchError] = useState<string | null>(null);

  // Modal Logout
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  // Refs for concurrency / double-submit / abort safety
  const loadAbortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const cardAbortRef = useRef<AbortController | null>(null);
  const cardSeqRef = useRef(0);
  const startingRef = useRef(false);
  const loggingOutRef = useRef(false);
  const landscapeTriggeredRef = useRef(false);

  const closeAllModals = useCallback(() => {
    cardAbortRef.current?.abort();
    setPinDialog(null);
    setPinInput('');
    setPinError(null);
    setPreStartExam(null);
    setPreStartError(null);
    setPendingLandscapeStart(null);
    setStartErrorMessage(null);
    setCardModalOpen(false);
    setCardLoading(false);
    setCardFetchError(null);
    setLogoutModalOpen(false);
    setExamAppWarning(null);
  }, []);

  const redirectToLogin = useCallback(
    (reason: 'expired' | 'logout' = 'expired') => {
      loadAbortRef.current?.abort();
      cardAbortRef.current?.abort();
      closeAllModals();
      setRedirectingToLogin(true);
      const target =
        reason === 'expired'
          ? '/cbt/login?reason=expired&next=%2Fcbt'
          : '/cbt/login';
      if (typeof window !== 'undefined') {
        window.location.replace(target);
      } else {
        router.replace(target);
      }
    },
    [closeAllModals, router]
  );

  const executeFetchExams = useCallback(
    async (controller: AbortController, seq: number) => {
      try {
        const res = await fetch('/api/cbt/student/exams', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;

        if (res.status === 401) {
          redirectToLogin('expired');
          return;
        }

        const json = (await res.json().catch(() => null)) as {
          error?: string;
          serverNow?: string;
          student?: PublicCbtStudentProfile;
          examApp?: {
            isVerified: boolean;
            appName: 'UjianGuard' | 'Browser';
            appVersion: string | null;
            minVersion: string;
            isOutdated: boolean;
            downloadUrl: string | null;
            mirrorUrl: string | null;
          };
          exams?: CbtStudentExamItem[];
        } | null;

        if (controller.signal.aborted || seq !== loadSeqRef.current) return;

        if (!res.ok || !json) {
          setLoadError(
            resolveCbtDashboardErrorMessage(
              res.status,
              json,
              'Gagal memuat daftar ujian CBT.'
            )
          );
          return;
        }

        setLoadError(null);
        if (json.serverNow) {
          const parsedServer = new Date(json.serverNow).getTime();
          if (Number.isFinite(parsedServer)) {
            const offset = parsedServer - Date.now();
            setServerOffsetMs(offset);
            setNowMs(Date.now() + offset);
          }
        }
        if (json.student) {
          setStudent(json.student);
        }
        if (json.examApp) {
          setExamAppStatus(json.examApp);
        }
        setExams(Array.isArray(json.exams) ? json.exams : []);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (seq !== loadSeqRef.current) return;
        setLoadError(
          'Gagal terhubung ke server CBT. Periksa koneksi jaringan Anda lalu coba lagi.'
        );
      } finally {
        if (!controller.signal.aborted && seq === loadSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [redirectToLogin]
  );

  const loadData = useCallback(
    async (options?: { silent?: boolean }) => {
      loadAbortRef.current?.abort();
      const controller = new AbortController();
      loadAbortRef.current = controller;
      const seq = ++loadSeqRef.current;

      if (!options?.silent) {
        setLoading(true);
      }
      setLoadError(null);
      await executeFetchExams(controller, seq);
    },
    [executeFetchExams]
  );

  useEffect(() => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;
    void executeFetchExams(controller, seq);
    return () => {
      controller.abort();
      cardAbortRef.current?.abort();
    };
  }, [executeFetchExams]);

  // Pembaruan status ujian real-time berbasis waktu server (setiap 15 detik)
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 15000);
    return () => window.clearInterval(timer);
  }, [serverOffsetMs]);

  const effectiveExams = useMemo(
    () =>
      exams.map((ex) => ({
        ...ex,
        student_status: resolveEffectiveStudentExamStatus(ex, nowMs),
      })),
    [exams, nowMs]
  );

  const counts = useMemo(
    () => computeStudentExamCounts(effectiveExams),
    [effectiveExams]
  );

  const filtered = useMemo(
    () => filterStudentExams(effectiveExams, filterStatus, searchQuery),
    [effectiveExams, filterStatus, searchQuery]
  );

  const groupedFiltered = useMemo(() => {
    const withScheduleName = filtered.map((ex) => ({
      ...ex,
      schedule_name: ex.schedule?.name || null,
    }));
    return groupExamsBySchedule(withScheduleName);
  }, [filtered]);

  const openExamCardModal = useCallback(async () => {
    closeAllModals();
    const controller = new AbortController();
    cardAbortRef.current = controller;
    const seq = ++cardSeqRef.current;

    setCardModalOpen(true);
    setCardLoading(true);
    setCardFetchError(null);
    setCardResult(null);

    try {
      const res = await fetch('/api/cbt/student/exam-card', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== cardSeqRef.current) return;

      if (res.status === 401) {
        redirectToLogin('expired');
        return;
      }

      const json = (await res.json().catch(() => null)) as
        | (ResolveStudentExamCardResult & { error?: string })
        | null;

      if (controller.signal.aborted || seq !== cardSeqRef.current) return;

      if (!res.ok || !json) {
        setCardFetchError(
          resolveCbtDashboardErrorMessage(
            res.status,
            json,
            'Gagal memuat kartu ujian.'
          )
        );
        return;
      }

      setCardResult({
        allowed: Boolean(json.allowed),
        reason: json.reason ?? null,
        card: json.card ?? null,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq !== cardSeqRef.current) return;
      setCardFetchError('Gagal terhubung ke server untuk memuat kartu ujian.');
    } finally {
      if (!controller.signal.aborted && seq === cardSeqRef.current) {
        setCardLoading(false);
      }
    }
  }, [closeAllModals, redirectToLogin]);

  const closeExamCardModal = useCallback(() => {
    cardAbortRef.current?.abort();
    setCardModalOpen(false);
    setCardLoading(false);
    setCardFetchError(null);
    setCardResult(null);
  }, []);

  function handleLogout() {
    if (startingRef.current || loggingOutRef.current) return;
    closeAllModals();
    setLogoutError(null);
    setLogoutModalOpen(true);
  }

  async function confirmLogout() {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    setLoggingOut(true);
    setLogoutError(null);
    let navigated = false;
    try {
      const res = await fetch('/api/cbt/student/auth', { method: 'DELETE' });
      if (!res.ok && res.status !== 401) {
        throw new Error('Logout failed');
      }
      navigated = true;
      redirectToLogin('logout');
    } catch {
      setLogoutError(
        'Gagal keluar dari sesi CBT karena gangguan jaringan. Silakan coba lagi.'
      );
      setLogoutModalOpen(false);
    } finally {
      if (!navigated) {
        loggingOutRef.current = false;
        setLoggingOut(false);
      }
    }
  }

  const startExam = useCallback(
    async (exam: CbtStudentExamItem, pin?: string) => {
      if (startingRef.current) return;
      startingRef.current = true;
      setStarting(true);
      setStartingExamId(exam.id);
      setPinError(null);
      setPreStartError(null);

      try {
        const res = await fetch('/api/cbt/student/attempt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ exam_id: exam.id, pin, source: 'dashboard' }),
        });

        if (res.status === 401) {
          redirectToLogin('expired');
          return;
        }

        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          code?: string;
          error?: string;
          detectedVersion?: string | null;
          minVersion?: string;
          downloadUrl?: string | null;
          mirrorUrl?: string | null;
          submitted?: boolean;
          attemptId?: string;
        } | null;

        if (res.status === 409 && json?.submitted && json?.attemptId) {
          closeAllModals();
          router.replace(`/cbt/hasil/${json.attemptId}`);
          return;
        }

        const appBlock = extractExamAppBlockInfo(res.status, json, {
          midExam: false,
          examTitle: exam.title,
        });
        if (appBlock) {
          closeAllModals();
          setExamAppWarning(appBlock);
          void loadData({ silent: true });
          return;
        }

        if (!res.ok) {
          const errMsg = resolveCbtDashboardErrorMessage(
            res.status,
            json,
            'Gagal memulai ujian.'
          );
          if (exam.require_pin) {
            setPinDialog({
              exam,
              mode: exam.student_status === 'SEDANG' ? 'resume' : 'start',
            });
            setPinInput(pin || '');
            setPinError(errMsg);
            setPinErrorNonce((n) => n + 1);
          } else if (exam.timing_mode === 'PER_TYPE') {
            setPreStartExam(exam);
            setPreStartError(errMsg);
          } else {
            setStartErrorMessage(errMsg);
          }
          if (res.status === 403 || res.status === 409) {
            void loadData({ silent: true });
          }
          return;
        }

        closeAllModals();
        router.push(`/cbt/ujian/${exam.id}`);
      } catch {
        const errMsg = 'Gagal terhubung ke server. Periksa koneksi internet Anda.';
        if (exam.require_pin) {
          setPinDialog({
            exam,
            mode: exam.student_status === 'SEDANG' ? 'resume' : 'start',
          });
          setPinInput(pin || '');
          setPinError(errMsg);
          setPinErrorNonce((n) => n + 1);
        } else if (exam.timing_mode === 'PER_TYPE') {
          setPreStartExam(exam);
          setPreStartError(errMsg);
        } else {
          setStartErrorMessage(errMsg);
        }
      } finally {
        startingRef.current = false;
        setStarting(false);
        setStartingExamId(null);
      }
    },
    [closeAllModals, loadData, redirectToLogin, router]
  );

  // Otomatis lanjutkan setelah orientasi perangkat berubah ke Landscape
  useEffect(() => {
    if (!pendingLandscapeStart) return;
    landscapeTriggeredRef.current = false;
    const target = pendingLandscapeStart;

    const checkAndProceed = () => {
      if (landscapeTriggeredRef.current || startingRef.current) return;
      if (window.innerWidth > window.innerHeight) {
        landscapeTriggeredRef.current = true;
        setPendingLandscapeStart(null);
        void startExam(target.exam, target.pin);
      }
    };

    const initialTimer = window.setTimeout(checkAndProceed, 120);
    window.addEventListener('resize', checkAndProceed);
    window.addEventListener('orientationchange', checkAndProceed);
    const screenOri = window.screen?.orientation;
    screenOri?.addEventListener?.('change', checkAndProceed);

    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener('resize', checkAndProceed);
      window.removeEventListener('orientationchange', checkAndProceed);
      screenOri?.removeEventListener?.('change', checkAndProceed);
    };
  }, [pendingLandscapeStart, startExam]);

  function handleClickExam(exam: CbtStudentExamItem) {
    if (startingRef.current || redirectingToLogin) return;
    const action = canStudentOpenExamAction(
      exam.student_status,
      Boolean(exam.attempt?.id)
    );
    if (action === 'NONE') return;

    if (
      (action === 'START' || action === 'RESUME') &&
      exam.require_exam_app &&
      examAppStatus &&
      (!examAppStatus.isVerified || examAppStatus.isOutdated)
    ) {
      const isOutdated = examAppStatus.isVerified && examAppStatus.isOutdated;
      setExamAppWarning({
        code: isOutdated ? 'EXAM_APP_OUTDATED' : 'EXAM_APP_REQUIRED',
        message: isOutdated
          ? `Versi aplikasi UjianGuard Anda (v${examAppStatus.appVersion}) sudah usang. Silakan perbarui ke minimal versi ${examAppStatus.minVersion}.`
          : 'Ujian ini wajib dikerjakan menggunakan aplikasi Android UjianGuard.',
        detectedVersion: examAppStatus.appVersion,
        minVersion: examAppStatus.minVersion,
        downloadUrl: examAppStatus.downloadUrl,
        mirrorUrl: examAppStatus.mirrorUrl,
        examTitle: exam.title,
      });
      return;
    }

    if (action === 'RESUME') {
      if (exam.require_pin) {
        closeAllModals();
        setPinDialog({ exam, mode: 'resume' });
        setPinInput('');
        setPinError(null);
        return;
      }
      router.push(`/cbt/ujian/${exam.id}`);
      return;
    }
    if (action === 'RESULT' && exam.attempt?.id) {
      router.push(`/cbt/hasil/${exam.attempt.id}`);
      return;
    }

    closeAllModals();
    if (exam.require_pin) {
      setPinDialog({ exam, mode: 'start' });
      setPinInput('');
      setPinError(null);
    } else if (exam.timing_mode === 'PER_TYPE') {
      setPreStartExam(exam);
      setPreStartError(null);
    } else if (
      typeof window !== 'undefined' &&
      shouldRequireMobileLandscapeGate({
        requireLandscape: exam.require_landscape,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      })
    ) {
      setPendingLandscapeStart({ exam });
    } else {
      void startExam(exam);
    }
  }

  async function handleConfirmPreStart() {
    if (!preStartExam || startingRef.current) return;
    if (
      typeof window !== 'undefined' &&
      shouldRequireMobileLandscapeGate({
        requireLandscape: preStartExam.require_landscape,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      })
    ) {
      const targetExam = preStartExam;
      setPreStartExam(null);
      setPreStartError(null);
      setPendingLandscapeStart({ exam: targetExam });
      return;
    }
    await startExam(preStartExam);
  }

  async function submitPin(rawPin: string) {
    if (!pinDialog || startingRef.current) return;
    const validation = validateExamPinInput(rawPin);
    if (!validation.valid) {
      setPinError(validation.error);
      setPinErrorNonce((n) => n + 1);
      return;
    }

    if (
      typeof window !== 'undefined' &&
      shouldRequireMobileLandscapeGate({
        requireLandscape: pinDialog.exam.require_landscape,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      })
    ) {
      const target = pinDialog;
      setPinDialog(null);
      setPinError(null);
      setPendingLandscapeStart({
        exam: target.exam,
        pin: validation.normalizedPin,
        mode: target.mode,
      });
      return;
    }

    await startExam(pinDialog.exam, validation.normalizedPin);
  }

  async function handleSubmitPin(e: FormEvent) {
    e.preventDefault();
    await submitPin(pinInput);
  }

  if (redirectingToLogin) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
        <p className="text-sm font-bold text-slate-800">
          Mengalihkan ke halaman masuk CBT...
        </p>
        <p className="text-xs text-slate-500">
          Mohon tunggu sebentar.
        </p>
      </div>
    );
  }

  const readyOrActiveCount = counts.AKTIF + counts.SEDANG;
  const hasActiveFilters = filterStatus !== 'ALL' || searchQuery.trim().length > 0;

  return (
    <div className="min-h-screen overflow-x-clip">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <CbtStudentAvatar
              fullName={student.fullName}
              seed={student.studentId || student.username}
              avatarUrl={student.avatarUrl}
              size="sm"
            />
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-slate-900 truncate">
                {student.fullName}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {formatStudentHeaderSubtitle(
                  student.classroomName,
                  student.username,
                  student.participantNumber
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void openExamCardModal()}
              aria-label="Lihat Kartu Ujian"
              title="Kartu Ujian"
              className="min-h-[40px] min-w-[40px] sm:min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50/70 hover:bg-indigo-100 text-xs font-semibold text-indigo-800"
            >
              <IdCard className="w-4 h-4 text-indigo-700 shrink-0" />
              <span className="hidden sm:inline">Kartu Ujian</span>
            </button>
            <Link
              href="/cbt/nilai"
              aria-label="Lihat Nilai Saya"
              title="Nilai Saya"
              className="min-h-[40px] min-w-[40px] sm:min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
            >
              <Award className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="hidden sm:inline">Nilai Saya</span>
            </Link>
            <button
              type="button"
              disabled={loading}
              aria-busy={loading || undefined}
              aria-label="Muat ulang daftar ujian"
              title="Muat Ulang"
              onClick={() => void loadData()}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              disabled={loggingOut}
              onClick={handleLogout}
              aria-label="Keluar dari sesi CBT"
              title="Keluar"
              className="min-h-[40px] min-w-[40px] sm:min-w-0 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto p-3.5 sm:p-6 space-y-5">
        {/* Offline Banner */}
        {!online && (
          <div
            role="status"
            className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5"
          >
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              Koneksi internet sedang terputus. Anda tetap dapat melihat daftar ujian yang sudah dimuat, namun memulai atau memuat ulang ujian memerlukan koneksi jaringan.
            </span>
          </div>
        )}

        {/* Logout Error Banner */}
        {logoutError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span className="break-words">{logoutError}</span>
            </div>
            <button
              type="button"
              onClick={() => setLogoutError(null)}
              aria-label="Tutup pesan error keluar"
              className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-rose-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Summary KPI Strip */}
        <section
          aria-label="Ringkasan Ujian CBT"
          className="grid grid-cols-3 gap-2.5 sm:gap-3"
        >
          <div className="rounded-2xl bg-white border border-slate-200/90 px-3.5 py-3 shadow-2xs">
            <p className="text-[11px] font-semibold text-slate-500 truncate">
              Siap &amp; Aktif
            </p>
            <p className="text-lg sm:text-xl font-extrabold text-emerald-700 tabular-nums mt-0.5">
              {readyOrActiveCount}
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/90 px-3.5 py-3 shadow-2xs">
            <p className="text-[11px] font-semibold text-slate-500 truncate">
              Selesai
            </p>
            <p className="text-lg sm:text-xl font-extrabold text-indigo-700 tabular-nums mt-0.5">
              {counts.SELESAI}
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/90 px-3.5 py-3 shadow-2xs">
            <p className="text-[11px] font-semibold text-slate-500 truncate">
              Total Ujian
            </p>
            <p className="text-lg sm:text-xl font-extrabold text-slate-900 tabular-nums mt-0.5">
              {counts.ALL}
            </p>
          </div>
        </section>

        {/* Search & Filter Chips */}
        <section className="space-y-3" aria-label="Pencarian dan Filter Ujian">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari judul ujian, mata pelajaran, atau jadwal..."
              aria-label="Cari ujian CBT"
              className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white pl-10 pr-10 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Hapus kata kunci pencarian"
                className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {CBT_STUDENT_FILTER_ITEMS.map((chip) => {
              const active = filterStatus === chip.id;
              const chipCount = counts[chip.id];
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilterStatus(chip.id)}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition ${
                    active
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-600 hover:border-emerald-300'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {chipCount}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Load Error Banner */}
        {loadError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="break-words">{loadError}</span>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadData()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-rose-300 bg-white hover:bg-rose-100 text-rose-800 font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Coba Lagi</span>
            </button>
          </div>
        )}

        {/* Exam Cards */}
        {loading && exams.length === 0 ? (
          <div
            aria-label="Memuat daftar ujian CBT"
            className="grid grid-cols-1 md:grid-cols-2 gap-4"
          >
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 animate-pulse"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="h-3.5 w-24 rounded bg-slate-200" />
                  <div className="h-5 w-28 rounded-full bg-slate-200" />
                </div>
                <div className="space-y-2">
                  <div className="h-4 w-3/4 rounded bg-slate-200" />
                  <div className="h-3 w-1/2 rounded bg-slate-100" />
                </div>
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                  <div className="h-3 w-16 rounded bg-slate-100" />
                  <div className="h-9 w-28 rounded-xl bg-slate-200" />
                </div>
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 px-5 py-14 text-center space-y-3">
            <p className="text-sm font-bold text-slate-700">
              {hasActiveFilters
                ? 'Tidak ada ujian yang cocok dengan filter atau pencarian Anda.'
                : 'Belum ada jadwal ujian atau kuis CBT yang tersedia untuk kelas Anda.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {hasActiveFilters
                ? 'Ubah kata kunci pencarian atau pilih filter "Semua" untuk melihat seluruh jadwal ujian.'
                : 'Silakan muat ulang halaman secara berkala atau hubungi guru/panitia jika ujian Anda belum muncul.'}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setFilterStatus('ALL');
                  setSearchQuery('');
                }}
                className="min-h-[38px] px-4 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
              >
                Reset Filter &amp; Pencarian
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-6">
            {groupedFiltered.map((group) => (
              <section key={group.groupLabel} className="space-y-3">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <Layers className="w-4 h-4 text-emerald-700 shrink-0" />
                    <h2 className="text-sm font-extrabold text-slate-800 truncate">
                      {group.groupLabel}
                    </h2>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-500 shrink-0 tabular-nums">
                    {group.items.length} ujian
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {group.items.map((ex) => {
                    const badge = getCbtStudentStatusMeta(ex.student_status);
                    const isStartingThisExam = starting && startingExamId === ex.id;
                    const canShowScore =
                      ex.student_status === 'SELESAI' &&
                      ex.can_view_result &&
                      typeof ex.attempt?.final_score === 'number';

                    return (
                      <article
                        key={ex.id}
                        className="bg-white rounded-2xl border border-slate-200/90 p-4 sm:p-5 flex flex-col justify-between gap-4 hover:shadow-sm transition min-w-0"
                      >
                        <div className="space-y-2 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wide">
                                {CBT_EXAM_CATEGORY_LABELS[ex.category]}
                              </span>
                              {ex.timing_mode === 'PER_TYPE' && (
                                <span className="px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-[10px] font-bold text-indigo-700">
                                  Durasi Per Tipe
                                </span>
                              )}
                              {ex.require_pin && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-800">
                                  <KeyRound className="w-2.5 h-2.5" /> PIN
                                </span>
                              )}
                              {ex.require_exam_app && (
                                <span className="inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-800 whitespace-normal leading-tight text-left">
                                  <Smartphone className="w-2.5 h-2.5 shrink-0" />
                                  <span>{CBT_EXAM_APP_BADGE_LABEL}</span>
                                </span>
                              )}
                            </div>
                            <span
                              className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </div>

                          <h3 className="text-base font-extrabold text-slate-900 leading-snug break-words">
                            {ex.title}
                          </h3>
                          <p className="text-xs text-slate-500 break-words">
                            {ex.subject_name}
                          </p>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-1 text-[11px] text-slate-600">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="tabular-nums">{ex.duration_minutes} menit</span>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <CalendarClock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span>{formatStudentExamWindow(ex.start_at, ex.end_at)}</span>
                            </span>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
                          {canShowScore ? (
                            <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              Nilai:{' '}
                              <strong className="text-emerald-700 text-sm tabular-nums">
                                {ex.attempt!.final_score}
                              </strong>
                            </span>
                          ) : ex.student_status === 'SELESAI' && !ex.can_view_result ? (
                            <span className="text-[11px] text-slate-500 italic">
                              Nilai disembunyikan
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              KKM {ex.passing_grade}
                            </span>
                          )}

                          {ex.student_status === 'AKTIF' && (
                            <button
                              type="button"
                              disabled={starting}
                              aria-busy={isStartingThisExam || undefined}
                              onClick={() => handleClickExam(ex)}
                              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition disabled:opacity-60 shrink-0"
                            >
                              {isStartingThisExam ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <PlayCircle className="w-4 h-4" />
                              )}
                              <span>
                                {isStartingThisExam ? 'Memulai...' : 'Mulai Ujian'}
                              </span>
                            </button>
                          )}

                          {ex.student_status === 'SEDANG' && (
                            <button
                              type="button"
                              disabled={starting}
                              aria-busy={isStartingThisExam || undefined}
                              onClick={() => handleClickExam(ex)}
                              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition disabled:opacity-60 shrink-0"
                            >
                              {isStartingThisExam ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <PlayCircle className="w-4 h-4" />
                              )}
                              <span>
                                {isStartingThisExam ? 'Melanjutkan...' : 'Lanjutkan'}
                              </span>
                            </button>
                          )}

                          {ex.student_status === 'SELESAI' && ex.attempt?.id && (
                            <button
                              type="button"
                              disabled={starting}
                              onClick={() => handleClickExam(ex)}
                              className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold transition shrink-0"
                            >
                              <Award className="w-4 h-4" />
                              <span>Lihat Hasil</span>
                            </button>
                          )}

                          {ex.student_status === 'DISKUALIFIKASI' && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-700">
                              <ShieldAlert className="w-4 h-4 shrink-0" />
                              <span>Hubungi Pengawas</span>
                            </span>
                          )}

                          {ex.student_status === 'BELUM_DIMULAI' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-700">
                              <Clock className="w-3.5 h-3.5 shrink-0" />
                              <span>Menunggu Jadwal</span>
                            </span>
                          )}

                          {ex.student_status === 'BERAKHIR' && (
                            <span className="text-[11px] font-semibold text-slate-500">
                              Sesi Ditutup
                            </span>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </main>

      <CbtExamPinModal
        exam={pinDialog?.exam ?? null}
        mode={pinDialog?.mode ?? 'start'}
        pinInput={pinInput}
        pinError={pinError}
        pinErrorNonce={pinErrorNonce}
        starting={starting}
        online={online}
        onPinInputChange={(value) => {
          setPinInput(value);
          if (value.length > 0 && pinError) setPinError(null);
        }}
        onCompletePin={(code) => void submitPin(code)}
        onAutoResetPin={() => setPinInput('')}
        onSubmit={handleSubmitPin}
        onClose={() => {
          if (starting) return;
          setPinDialog(null);
          setPinInput('');
          setPinError(null);
        }}
      />

      <CbtPreStartPerTypeModal
        exam={preStartExam}
        error={preStartError}
        starting={starting}
        online={online}
        onConfirm={() => void handleConfirmPreStart()}
        onClose={() => {
          if (starting) return;
          setPreStartExam(null);
          setPreStartError(null);
        }}
      />

      <CbtExamCardModal
        open={cardModalOpen}
        loading={cardLoading}
        error={cardFetchError}
        result={cardResult}
        onRetry={() => void openExamCardModal()}
        onClose={closeExamCardModal}
      />

      <CbtMobileLandscapeModal
        pending={pendingLandscapeStart}
        starting={starting}
        onCancel={() => {
          if (!pendingLandscapeStart || starting) return;
          const prev = pendingLandscapeStart;
          setPendingLandscapeStart(null);
          if (prev.exam.require_pin) {
            setPinDialog({
              exam: prev.exam,
              mode: prev.mode ?? (prev.exam.student_status === 'SEDANG' ? 'resume' : 'start'),
            });
            setPinInput(prev.pin || '');
          } else if (prev.exam.timing_mode === 'PER_TYPE') {
            setPreStartExam(prev.exam);
          }
        }}
      />

      <CbtExamAppWarningModal
        info={examAppWarning}
        onClose={() => setExamAppWarning(null)}
      />

      <CbtDialogModal
        open={Boolean(startErrorMessage)}
        variant="danger"
        title="Tidak Dapat Memulai Ujian"
        description={startErrorMessage || ''}
        confirmLabel="Tutup"
        onConfirm={() => setStartErrorMessage(null)}
        onClose={() => setStartErrorMessage(null)}
      />

      <CbtDialogModal
        open={logoutModalOpen}
        variant="logout"
        title="Keluar dari Sesi CBT?"
        description="Anda akan keluar dari akun peserta CBT pada perangkat ini. Anda perlu login kembali menggunakan Kartu Peserta untuk mengikuti ujian berikutnya."
        cancelLabel="Batal"
        confirmLabel="Ya, Keluar"
        loading={loggingOut}
        onConfirm={() => void confirmLogout()}
        onClose={() => {
          if (!loggingOut) setLogoutModalOpen(false);
        }}
      />
    </div>
  );
}
