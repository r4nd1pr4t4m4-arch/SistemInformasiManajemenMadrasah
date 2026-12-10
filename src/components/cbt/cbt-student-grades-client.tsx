'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  Award,
  CalendarCheck2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Search,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { CBT_EXAM_CATEGORY_LABELS } from '@/lib/cbt/types';
import type { PublicCbtStudentProfile } from '@/lib/cbt/crypto';
import {
  formatStudentHeaderSubtitle,
  resolveCbtDashboardErrorMessage,
  type CbtStudentExamItem,
} from '@/lib/cbt/student-dashboard-helpers';
import {
  buildSafeAttemptResultHref,
  CBT_STUDENT_GRADE_FILTERS,
  CBT_STUDENT_GRADE_SORT_OPTIONS,
  classifyStudentGrade,
  computeStudentGradesSummary,
  extractFinishedStudentExams,
  filterAndSortStudentGrades,
  formatStudentScore,
  formatSubmittedTimestamp,
  isEssayGradingPending,
  paginateGradeItems,
  type CbtStudentGradeFilter,
  type CbtStudentGradeSort,
} from '@/lib/cbt/student-grades-helpers';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';
import { CbtGradeDetailModal } from '@/components/cbt/cbt-grade-detail-modal';

interface CbtStudentGradesClientProps {
  initialStudent: PublicCbtStudentProfile;
}

const PAGE_SIZE = 12;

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

export function CbtStudentGradesClient({
  initialStudent,
}: CbtStudentGradesClientProps) {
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
  const [globalShowResult, setGlobalShowResult] = useState(true);
  const [finishedExams, setFinishedExams] = useState<CbtStudentExamItem[]>([]);

  const [filterStatus, setFilterStatus] = useState<CbtStudentGradeFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<CbtStudentGradeSort>('TERBARU');
  const [page, setPage] = useState(1);
  const [selectedExam, setSelectedExam] = useState<CbtStudentExamItem | null>(null);

  const loadAbortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const redirectToLogin = useCallback(() => {
    loadAbortRef.current?.abort();
    setSelectedExam(null);
    setRedirectingToLogin(true);
    const target = '/cbt/login?reason=expired&next=%2Fcbt%2Fnilai';
    if (typeof window !== 'undefined') {
      window.location.replace(target);
    } else {
      router.replace(target);
    }
  }, [router]);

  const executeFetchGrades = useCallback(
    async (controller: AbortController, seq: number) => {
      try {
        const res = await fetch('/api/cbt/student/exams', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted || seq !== loadSeqRef.current) return;

        if (res.status === 401) {
          redirectToLogin();
          return;
        }

        const json = (await res.json().catch(() => null)) as {
          error?: string;
          student?: PublicCbtStudentProfile;
          globalShowResult?: boolean;
          exams?: CbtStudentExamItem[];
        } | null;

        if (controller.signal.aborted || seq !== loadSeqRef.current) return;

        if (!res.ok || !json) {
          setLoadError(
            resolveCbtDashboardErrorMessage(
              res.status,
              json,
              'Gagal memuat daftar nilai CBT.'
            )
          );
          return;
        }

        setLoadError(null);
        if (json.student) {
          setStudent(json.student);
        }
        setGlobalShowResult(json.globalShowResult ?? true);
        setFinishedExams(
          extractFinishedStudentExams(
            Array.isArray(json.exams) ? json.exams : []
          )
        );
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

  const loadData = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError(null);
    await executeFetchGrades(controller, seq);
  }, [executeFetchGrades]);

  useEffect(() => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;
    void executeFetchGrades(controller, seq);
    return () => {
      controller.abort();
    };
  }, [executeFetchGrades]);

  const summary = useMemo(
    () => computeStudentGradesSummary(finishedExams),
    [finishedExams]
  );

  const filterCounts: Record<CbtStudentGradeFilter, number> = useMemo(
    () => ({
      ALL: summary.total,
      TUNTAS: summary.tuntas,
      BELUM_TUNTAS: summary.belumTuntas,
      MENUNGGU: summary.menunggu,
      DISEMBUNYIKAN: summary.disembunyikan,
    }),
    [summary]
  );

  const processedExams = useMemo(
    () =>
      filterAndSortStudentGrades(finishedExams, {
        filter: filterStatus,
        searchQuery,
        sort: sortBy,
      }),
    [finishedExams, filterStatus, searchQuery, sortBy]
  );

  const paginated = useMemo(
    () => paginateGradeItems(processedExams, page, PAGE_SIZE),
    [processedExams, page]
  );

  if (redirectingToLogin) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-center">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
        <p className="text-sm font-bold text-slate-800">
          Mengalihkan ke halaman masuk CBT...
        </p>
        <p className="text-xs text-slate-500">Mohon tunggu sebentar.</p>
      </div>
    );
  }

  const hasActiveFilters =
    filterStatus !== 'ALL' || searchQuery.trim().length > 0;
  const attentionCount = summary.belumTuntas + summary.menunggu;

  return (
    <div className="min-h-screen overflow-x-clip">
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 sm:px-6 py-3">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Link
              href="/cbt"
              aria-label="Kembali ke Dashboard CBT"
              className="min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-emerald-700 shrink-0"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Kembali ke Dashboard</span>
              <span className="sm:hidden">Dashboard</span>
            </Link>
            <div className="hidden md:flex items-center gap-1.5 text-xs font-extrabold text-emerald-700 pl-2 border-l border-slate-200 shrink-0">
              <Award className="w-4 h-4 shrink-0" />
              <span>Daftar Nilai CBT Saya</span>
            </div>
          </div>

          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              disabled={loading}
              aria-busy={loading || undefined}
              aria-label="Muat ulang daftar nilai"
              title="Muat Ulang"
              onClick={() => void loadData()}
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 shrink-0"
            >
              <RefreshCw
                className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
              />
            </button>

            <div className="flex items-center gap-2 min-w-0 pl-2 border-l border-slate-200">
              <CbtStudentAvatar
                fullName={student.fullName}
                seed={student.studentId || student.username}
                avatarUrl={student.avatarUrl}
                size="xs"
              />
              <div className="min-w-0 text-left hidden xs:block sm:block">
                <p className="text-xs font-bold text-slate-900 truncate max-w-[115px] sm:max-w-[190px]">
                  {student.fullName}
                </p>
                <p className="text-[10px] text-slate-500 truncate max-w-[115px] sm:max-w-[190px]">
                  {formatStudentHeaderSubtitle(
                    student.classroomName,
                    student.username,
                    student.participantNumber
                  )}
                </p>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-3.5 sm:p-6 space-y-5">
        <div className="flex items-center justify-between gap-2 md:hidden">
          <h1 className="text-sm font-extrabold text-slate-900 inline-flex items-center gap-1.5">
            <Award className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Daftar Nilai CBT Saya</span>
          </h1>
          <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
            {summary.total} ujian selesai
          </span>
        </div>

        {!online && (
          <div
            role="status"
            className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2.5"
          >
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              Koneksi internet sedang terputus. Anda tetap dapat melihat nilai yang sudah dimuat, namun pembaruan data memerlukan jaringan aktif.
            </span>
          </div>
        )}

        {!globalShowResult && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Admin/Panitia saat ini menonaktifkan tampilan nilai hasil ujian sementara waktu. Nilai akan tampil setelah dibuka kembali.
            </span>
          </div>
        )}

        {/* Ringkasan KPI Nilai */}
        <section
          aria-label="Ringkasan Nilai CBT"
          className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 sm:gap-3"
        >
          <div className="rounded-2xl bg-white border border-slate-200/90 px-3.5 py-3 shadow-2xs">
            <p className="text-[11px] font-semibold text-slate-500 truncate">
              Ujian Selesai
            </p>
            <p className="text-lg sm:text-xl font-extrabold text-slate-900 tabular-nums mt-0.5">
              {summary.total}
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/90 px-3.5 py-3 shadow-2xs">
            <p className="text-[11px] font-semibold text-slate-500 truncate">
              Rata-rata Nilai
            </p>
            <p className="text-lg sm:text-xl font-extrabold text-indigo-700 tabular-nums mt-0.5">
              {summary.averageScore !== null
                ? formatStudentScore(summary.averageScore)
                : '-'}
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/90 px-3.5 py-3 shadow-2xs">
            <p className="text-[11px] font-semibold text-slate-500 truncate">
              Tuntas KKM
            </p>
            <p className="text-lg sm:text-xl font-extrabold text-emerald-700 tabular-nums mt-0.5">
              {summary.tuntas}
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/90 px-3.5 py-3 shadow-2xs">
            <p className="text-[11px] font-semibold text-slate-500 truncate">
              Belum Tuntas / Proses
            </p>
            <p className="text-lg sm:text-xl font-extrabold text-amber-700 tabular-nums mt-0.5">
              {attentionCount}
            </p>
          </div>
        </section>

        {/* Pencarian, Urutan & Filter */}
        <section
          className="space-y-3"
          aria-label="Pencarian, Pengurutan, dan Filter Nilai"
        >
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari ujian, mata pelajaran, atau jadwal..."
                aria-label="Cari nilai ujian CBT"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white pl-10 pr-10 py-2 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setPage(1);
                  }}
                  aria-label="Hapus kata kunci pencarian"
                  className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="relative sm:w-52 shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as CbtStudentGradeSort);
                  setPage(1);
                }}
                aria-label="Urutkan daftar nilai"
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs font-semibold text-slate-700 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              >
                {CBT_STUDENT_GRADE_SORT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {CBT_STUDENT_GRADE_FILTERS.map((chip) => {
              const active = filterStatus === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setFilterStatus(chip.id);
                    setPage(1);
                  }}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition ${
                    active
                      ? 'bg-emerald-700 text-white shadow-xs'
                      : 'bg-white border border-slate-200 text-slate-600 hover:border-emerald-300'
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`px-1.5 rounded-full text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {filterCounts[chip.id]}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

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
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              />
              <span>Coba Lagi</span>
            </button>
          </div>
        )}

        {loading && finishedExams.length === 0 ? (
          <div
            aria-label="Memuat daftar nilai CBT"
            className="space-y-3"
          >
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-pulse"
              >
                <div className="space-y-2 flex-1">
                  <div className="h-3 w-24 rounded bg-slate-200" />
                  <div className="h-4 w-2/3 rounded bg-slate-200" />
                  <div className="h-3 w-1/2 rounded bg-slate-100" />
                </div>
                <div className="flex items-center gap-3">
                  <div className="h-8 w-16 rounded-lg bg-slate-200" />
                  <div className="h-9 w-24 rounded-xl bg-slate-200" />
                </div>
              </div>
            ))}
          </div>
        ) : processedExams.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 px-5 py-14 text-center space-y-3">
            <p className="text-sm font-bold text-slate-700">
              {hasActiveFilters
                ? 'Tidak ada nilai ujian yang cocok dengan filter atau pencarian Anda.'
                : 'Belum ada ujian CBT yang diselesaikan.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {hasActiveFilters
                ? 'Ubah kata kunci pencarian atau pilih filter "Semua" untuk melihat seluruh nilai.'
                : 'Nilai ujian akan muncul di halaman ini setelah Anda mengumpulkan atau menyelesaikan sesi ujian.'}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  setFilterStatus('ALL');
                  setSearchQuery('');
                  setPage(1);
                }}
                className="min-h-[38px] px-4 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5"
              >
                Reset Filter &amp; Pencarian
              </button>
            ) : (
              <Link
                href="/cbt"
                className="min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                Lihat Jadwal Ujian
              </Link>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-3">
              {paginated.items.map((ex) => {
                const classification = classifyStudentGrade(ex);
                const essayPending = isEssayGradingPending(ex);
                const safeHref = buildSafeAttemptResultHref(ex.attempt?.id);

                return (
                  <article
                    key={ex.id}
                    className="bg-white rounded-2xl border border-slate-200/90 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 hover:shadow-sm transition min-w-0"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                          {CBT_EXAM_CATEGORY_LABELS[ex.category]}
                        </span>
                        {ex.schedule?.name && (
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-semibold text-slate-600">
                            {ex.schedule.name}
                          </span>
                        )}
                        {essayPending && (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-800">
                            Menunggu Koreksi Esai
                          </span>
                        )}
                      </div>

                      <h2 className="text-sm sm:text-base font-extrabold text-slate-900 leading-snug break-words">
                        {ex.title}
                      </h2>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                        <span className="break-words">{ex.subject_name}</span>
                        <span className="tabular-nums">
                          KKM {ex.passing_grade}
                        </span>
                        {ex.attempt?.submitted_at && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                            <CalendarCheck2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>
                              {formatSubmittedTimestamp(
                                ex.attempt.submitted_at
                              )}
                            </span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 pt-2.5 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                      {classification === 'TUNTAS' ||
                      classification === 'BELUM_TUNTAS' ? (
                        <div className="sm:text-right">
                          <div className="text-xl font-extrabold text-slate-900 tabular-nums leading-tight">
                            {formatStudentScore(ex.attempt?.final_score)}
                          </div>
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                              classification === 'TUNTAS'
                                ? 'text-emerald-700'
                                : 'text-rose-700'
                            }`}
                          >
                            {classification === 'TUNTAS' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {classification === 'TUNTAS'
                                ? 'Tuntas KKM'
                                : 'Belum Tuntas'}
                            </span>
                          </span>
                        </div>
                      ) : classification === 'MENUNGGU' ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>Menunggu Nilai</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs text-slate-500 italic">
                          <EyeOff className="w-3.5 h-3.5 shrink-0" />
                          <span>Nilai disembunyikan</span>
                        </span>
                      )}

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setSelectedExam(ex)}
                          className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 transition"
                        >
                          <Eye className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span>Ringkasan</span>
                        </button>
                        {safeHref && (
                          <Link
                            href={safeHref}
                            className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-xs font-bold text-indigo-800 inline-flex items-center justify-center transition"
                          >
                            Detail
                          </Link>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            {paginated.totalPages > 1 && (
              <nav
                aria-label="Navigasi halaman nilai CBT"
                className="flex items-center justify-between gap-3 rounded-2xl bg-white border border-slate-200 px-4 py-2.5 text-xs"
              >
                <span className="text-slate-500 tabular-nums">
                  Halaman <strong>{paginated.currentPage}</strong> dari{' '}
                  <strong>{paginated.totalPages}</strong> (
                  {paginated.totalItems} ujian)
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={paginated.currentPage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Halaman sebelumnya"
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={paginated.currentPage >= paginated.totalPages}
                    onClick={() =>
                      setPage((p) => Math.min(paginated.totalPages, p + 1))
                    }
                    aria-label="Halaman berikutnya"
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </nav>
            )}
          </div>
        )}
      </main>

      <CbtGradeDetailModal
        exam={selectedExam}
        onClose={() => setSelectedExam(null)}
      />
    </div>
  );
}
