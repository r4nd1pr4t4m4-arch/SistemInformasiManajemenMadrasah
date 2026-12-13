'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  KeyRound,
  Loader2,
  Lock,
  MessageSquareText,
  PlayCircle,
  RefreshCw,
  Search,
  ShieldAlert,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { CBT_QUESTION_TYPE_LABELS } from '@/lib/cbt/types';
import type { PublicCbtStudentProfile } from '@/lib/cbt/crypto';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';
import { formatClozeHtmlForDisplay } from '@/lib/domain/cbt';
import { ARABIC_TEXT_CLASS, hasArabicText } from '@/lib/text/arabic';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';
import { isSafeCanvasImageUrl } from '@/lib/cbt/nilai-helpers';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import { RICH_TEXT_SAFE_CLASSES } from '@/lib/cbt/exam-runner-helpers';
import {
  formatStudentScore,
  formatSubmittedTimestamp,
} from '@/lib/cbt/student-grades-helpers';
import {
  buildResultLoginRedirectUrl,
  computeResultItemsSummary,
  filterResultItems,
  formatReviewKeyPlain,
  formatStudentAnswerPlain,
  getResultOutcomeBadge,
  paginateResultItems,
  resolveStudentResultApiError,
  type ResultItemStatusFilter,
  type ResultQuestionTypeFilter,
  type StudentResultErrorResolution,
  type StudentResultItem,
  type StudentResultResponse,
} from '@/lib/cbt/student-result-helpers';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';
import {
  CbtResultImageZoomModal,
  CbtResultItemDetailModal,
} from '@/components/cbt/cbt-result-modals';

const ITEMS_PER_PAGE = 10;

interface CbtStudentResultClientProps {
  attemptId: string;
  initialStudent: PublicCbtStudentProfile;
}

function ResultItemCard({
  item,
  canShowReview,
  onOpenDetail,
  onZoomImage,
}: {
  item: StudentResultItem;
  canShowReview: boolean;
  onOpenDetail: () => void;
  onZoomImage: (url: string, alt?: string) => void;
}) {
  const stemHtml = useMemo(
    () =>
      formatClozeHtmlForDisplay(
        prepareRichTextHtmlForRender(item.content_html, 'block', {
          proxyExternalMedia: true,
        }),
        item.question_type,
        item.options_json
      ),
    [item.content_html, item.question_type, item.options_json]
  );

  const rubricHtml = useMemo(
    () =>
      item.essay_rubric
        ? prepareRichTextHtmlForRender(item.essay_rubric, 'inline', {
            proxyExternalMedia: true,
          })
        : '',
    [item.essay_rubric]
  );

  const resolvedMediaUrl = item.media_url
    ? resolveCbtMediaUrl(item.media_url, 'IMAGE')
    : '';
  const safeCanvasUrl = isSafeCanvasImageUrl(item.essay_canvas_url);

  return (
    <article className="p-4 sm:p-5 flex flex-col gap-3 min-w-0">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-[11px] font-extrabold tabular-nums">
            #{item.no}
          </span>
          <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-semibold">
            {CBT_QUESTION_TYPE_LABELS[item.question_type]}
          </span>
          <span className="text-[11px] font-medium text-slate-500 tabular-nums">
            Bobot {formatStudentScore(item.weight)}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {item.is_correct === true ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700 tabular-nums">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              +{formatStudentScore(item.score_awarded)}
            </span>
          ) : item.is_correct === false ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 tabular-nums">
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              {formatStudentScore(item.score_awarded)}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800 tabular-nums">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              {formatStudentScore(item.score_awarded)}/{formatStudentScore(item.weight)}
            </span>
          )}
          <button
            type="button"
            onClick={onOpenDetail}
            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 inline-flex items-center gap-1"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Detail</span>
          </button>
        </div>
      </div>

      {/* Stem */}
      <div
        className={`prose prose-sm max-w-none text-slate-800 ${RICH_TEXT_SAFE_CLASSES}`}
        dangerouslySetInnerHTML={{ __html: stemHtml }}
      />

      {resolvedMediaUrl && (
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={resolvedMediaUrl}
            alt={`Gambar soal nomor ${item.no}`}
            onClick={() => onZoomImage(resolvedMediaUrl, `Gambar soal nomor ${item.no}`)}
            className="max-h-44 max-w-full rounded-xl border border-slate-200 object-contain cursor-zoom-in"
          />
        </div>
      )}

      {/* Pembahasan / Kunci / Jawaban Anda */}
      {canShowReview && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-800 space-y-1 min-w-0">
            <p className="font-bold text-slate-600 uppercase tracking-wide text-[10px]">
              Jawaban Anda
            </p>
            {(() => {
              const answerPlain = formatStudentAnswerPlain(item.question_type, item.student_answer);
              const isArabicAnswer = hasArabicText(String(answerPlain ?? ''));
              return (
                <p
                  dir={isArabicAnswer ? 'rtl' : undefined}
                  lang={isArabicAnswer ? 'ar' : undefined}
                  className={`min-w-0 max-w-full font-semibold text-slate-900 whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
                    isArabicAnswer ? ARABIC_TEXT_CLASS : ''
                  }`}
                >
                  {answerPlain}
                </p>
              );
            })()}
            {safeCanvasUrl && (
              <div className="pt-1">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={safeCanvasUrl}
                  alt={`Kanvas esai nomor ${item.no}`}
                  onClick={() => onZoomImage(safeCanvasUrl, `Kanvas esai nomor ${item.no}`)}
                  className="max-h-24 max-w-full rounded-lg border border-slate-200 bg-white object-contain cursor-zoom-in"
                />
              </div>
            )}
          </div>

          <div className="p-3 rounded-xl bg-amber-50/75 border border-amber-200 text-amber-950 space-y-1 min-w-0">
            <p className="font-bold text-amber-900 uppercase tracking-wide text-[10px] inline-flex items-center gap-1">
              <KeyRound className="w-3 h-3 shrink-0" />
              <span>{item.question_type === 'ESAI' ? 'Rubrik / Pedoman' : 'Kunci Jawaban'}</span>
            </p>
            {item.question_type === 'ESAI' ? (
              rubricHtml ? (
                <div
                  className={`prose prose-xs max-w-none text-amber-950 ${RICH_TEXT_SAFE_CLASSES}`}
                  dangerouslySetInnerHTML={{ __html: rubricHtml }}
                />
              ) : (
                <p className="text-amber-900">Tidak ada rubrik tertulis.</p>
              )
            ) : (
              <p className="font-bold text-amber-950 whitespace-pre-wrap break-words">
                {formatReviewKeyPlain(item.question_type, item.answer_key)}
              </p>
            )}
          </div>
        </div>
      )}

      {item.grader_note && (
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/65 px-3 py-2 text-[11px] text-indigo-900 flex items-start gap-2">
          <MessageSquareText className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
          <span className="break-words">
            <strong>Catatan guru:</strong> {item.grader_note}
          </span>
        </div>
      )}
    </article>
  );
}

export function CbtStudentResultClient({
  attemptId,
  initialStudent,
}: CbtStudentResultClientProps) {
  const router = useRouter();
  const isValidAttemptId = isValidUuid(attemptId);
  const redirectingRef = useRef(false);

  const [loading, setLoading] = useState(isValidAttemptId);
  const [refreshing, setRefreshing] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [online, setOnline] = useState(true);
  const [data, setData] = useState<StudentResultResponse | null>(null);
  const [errorState, setErrorState] = useState<StudentResultErrorResolution | null>(
    isValidAttemptId
      ? null
      : { kind: 'INVALID_ID', message: 'ID hasil ujian tidak valid.' }
  );

  // Filter, Search & Pagination
  const [statusFilter, setStatusFilter] = useState<ResultItemStatusFilter>('ALL');
  const [typeFilter, setTypeFilter] = useState<ResultQuestionTypeFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  // Nested Modals
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [zoomImage, setZoomImage] = useState<{ url: string; alt?: string } | null>(null);

  useEffect(() => {
    const syncId = window.setTimeout(() => {
      setOnline(window.navigator.onLine);
    }, 0);
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.clearTimeout(syncId);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!isValidAttemptId) return;
    let active = true;
    const controller = new AbortController();

    async function loadResult() {
      if (reloadNonce === 0) setLoading(true);
      else setRefreshing(true);
      setErrorState(null);

      try {
        const res = await fetch(`/api/cbt/student/result/${encodeURIComponent(attemptId)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = (await res.json().catch(() => null)) as
          | (StudentResultResponse & {
              error?: string;
              code?: string;
              examId?: string | null;
            })
          | null;

        if (!active || controller.signal.aborted) return;

        if (res.status === 401) {
          if (!redirectingRef.current) {
            redirectingRef.current = true;
            router.replace(buildResultLoginRedirectUrl(attemptId, true));
          }
          return;
        }

        if (!res.ok || !json || !json.ok) {
          setData(null);
          setErrorState(resolveStudentResultApiError(res.status, json));
          return;
        }

        setData(json);
      } catch (err) {
        if (!active || (err instanceof Error && err.name === 'AbortError')) return;
        setErrorState({
          kind: 'RETRYABLE',
          message: 'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.',
        });
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    }

    void loadResult();
    return () => {
      active = false;
      controller.abort();
    };
  }, [attemptId, isValidAttemptId, reloadNonce, router]);

  const items = useMemo(() => data?.items || [], [data]);
  const summary = useMemo(() => computeResultItemsSummary(items), [items]);
  const filteredItems = useMemo(
    () =>
      filterResultItems(items, {
        statusFilter,
        typeFilter,
        searchQuery,
      }),
    [items, statusFilter, typeFilter, searchQuery]
  );
  const pagination = useMemo(
    () => paginateResultItems(filteredItems, currentPage, ITEMS_PER_PAGE),
    [filteredItems, currentPage]
  );

  const selectedIndexInFiltered = useMemo(
    () =>
      selectedItemId
        ? filteredItems.findIndex((it) => it.question_id === selectedItemId)
        : -1,
    [filteredItems, selectedItemId]
  );
  const selectedItem =
    selectedIndexInFiltered >= 0 ? filteredItems[selectedIndexInFiltered] : null;

  const headerStudent = data?.student || {
    studentId: initialStudent.studentId,
    fullName: initialStudent.fullName,
    classroomName: initialStudent.classroomName,
    avatarUrl: initialStudent.avatarUrl,
    participantNumber: initialStudent.participantNumber,
  };

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
        <p className="text-xs font-semibold">Memuat hasil ujian CBT...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 overflow-x-clip">
      {/* Sticky Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-3 sm:px-6 py-2.5 sm:py-3">
        <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2">
            <Link
              href="/cbt"
              className="min-h-[40px] px-2.5 rounded-xl inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 hover:text-emerald-700 shrink-0 transition"
            >
              <ArrowLeft className="w-4 h-4" />
              <span className="hidden sm:inline">Dashboard CBT</span>
              <span className="sm:hidden">Kembali</span>
            </Link>
            <Link
              href="/cbt/nilai"
              className="min-h-[40px] px-2.5 rounded-xl inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 hover:text-emerald-700 shrink-0 transition"
            >
              <GraduationCap className="w-4 h-4" />
              <span className="hidden md:inline">Daftar Nilai</span>
            </Link>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {isValidAttemptId && (
              <button
                type="button"
                disabled={refreshing || !online}
                onClick={() => setReloadNonce((n) => n + 1)}
                aria-label="Muat ulang hasil ujian"
                className="min-h-[38px] px-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Segarkan</span>
              </button>
            )}

            <div className="flex items-center gap-2 min-w-0 pl-2 border-l border-slate-200">
              <CbtStudentAvatar
                fullName={headerStudent.fullName}
                seed={headerStudent.studentId || headerStudent.fullName}
                avatarUrl={headerStudent.avatarUrl}
                size="xs"
              />
              <div className="min-w-0 text-left">
                <p className="text-xs font-bold text-slate-900 truncate max-w-[120px] sm:max-w-[200px]">
                  {headerStudent.fullName}
                </p>
                {headerStudent.classroomName && (
                  <p className="text-[10px] text-slate-500 truncate">
                    {headerStudent.classroomName}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-3 sm:p-6 space-y-5">
        {!online && (
          <div
            role="status"
            className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-center gap-2"
          >
            <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Koneksi internet sedang terputus. Sambungkan kembali untuk memuat pembaruan hasil
              ujian.
            </span>
          </div>
        )}

        {errorState ? (
          <div
            role="alert"
            className="bg-white rounded-3xl border border-slate-200 shadow-xs p-6 sm:p-8 text-center space-y-4 max-w-lg mx-auto"
          >
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto ${
                errorState.kind === 'LOCKED' || errorState.kind === 'DISQUALIFIED'
                  ? 'bg-rose-50 text-rose-600'
                  : errorState.kind === 'IN_PROGRESS'
                  ? 'bg-amber-50 text-amber-600'
                  : 'bg-slate-100 text-slate-600'
              }`}
            >
              {errorState.kind === 'LOCKED' || errorState.kind === 'DISQUALIFIED' ? (
                <ShieldAlert className="w-6 h-6" />
              ) : errorState.kind === 'IN_PROGRESS' ? (
                <Clock className="w-6 h-6" />
              ) : (
                <AlertCircle className="w-6 h-6" />
              )}
            </div>
            <div className="space-y-1.5">
              <h1 className="text-base font-extrabold text-slate-900">
                {errorState.kind === 'IN_PROGRESS'
                  ? 'Ujian Belum Dikumpulkan'
                  : errorState.kind === 'LOCKED'
                  ? 'Sesi Ujian Sedang Terkunci'
                  : errorState.kind === 'DISQUALIFIED'
                  ? 'Sesi Ujian Didiskualifikasi'
                  : errorState.kind === 'RETRYABLE'
                  ? 'Gagal Memuat Hasil Ujian'
                  : 'Hasil Ujian Tidak Tersedia'}
              </h1>
              <p className="text-xs text-slate-600 leading-relaxed">{errorState.message}</p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {errorState.kind === 'IN_PROGRESS' && errorState.examId && (
                <Link
                  href={`/cbt/ujian/${errorState.examId}`}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <PlayCircle className="w-4 h-4" />
                  <span>Lanjutkan Ujian Sekarang</span>
                </Link>
              )}
              {errorState.kind === 'RETRYABLE' && isValidAttemptId && (
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Coba Muat Ulang</span>
                </button>
              )}
              <Link
                href="/cbt"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kembali ke Dashboard CBT</span>
              </Link>
              <Link
                href="/cbt/nilai"
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <GraduationCap className="w-4 h-4" />
                <span>Daftar Nilai</span>
              </Link>
            </div>
          </div>
        ) : data?.policyHidden ? (
          <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-6 sm:p-8 text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
              <EyeOff className="w-7 h-7" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-extrabold text-slate-900">
                Jawaban Ujian Berhasil Dikumpulkan!
              </h1>
              <p className="text-xs sm:text-[13px] text-slate-600 max-w-md mx-auto leading-relaxed">
                Terima kasih telah menyelesaikan <strong>{data.examTitle || 'Ujian CBT'}</strong>.
                Tampilan nilai dan rincian hasil saat ini disembunyikan sesuai kebijakan
                panitia/guru.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <Link
                href="/cbt"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Kembali ke Dashboard CBT</span>
              </Link>
              <Link
                href="/cbt/nilai"
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <GraduationCap className="w-4 h-4" />
                <span>Buka Daftar Nilai</span>
              </Link>
            </div>
          </div>
        ) : data?.attempt && data?.exam ? (
          <>
            {/* Score Summary Card */}
            {(() => {
              const outcome = getResultOutcomeBadge(data.attempt, data.exam.passing_grade);
              return (
                <section className="bg-white rounded-3xl border border-slate-200 shadow-xs p-5 sm:p-6 space-y-5">
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-5">
                    <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 text-center sm:text-left min-w-0">
                      <CbtStudentAvatar
                        fullName={headerStudent.fullName}
                        seed={headerStudent.studentId || headerStudent.fullName}
                        avatarUrl={headerStudent.avatarUrl}
                        size="lg"
                      />
                      <div className="space-y-1 min-w-0">
                        <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wide">
                          {data.exam.subject_name}
                        </span>
                        <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 break-words">
                          {data.exam.title}
                        </h1>
                        <p className="text-xs text-slate-500">
                          {headerStudent.fullName}
                          {headerStudent.classroomName ? ` · ${headerStudent.classroomName}` : ''}
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Dikumpulkan: {formatSubmittedTimestamp(data.attempt.submitted_at)}
                        </p>
                        {data.attempt.essay_pending && (
                          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg mt-2">
                            <Clock className="w-3.5 h-3.5 shrink-0" />
                            <span>Nilai sementara — jawaban esai menunggu koreksi guru</span>
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="text-center shrink-0">
                      <div
                        className={`w-24 h-24 rounded-full border-4 flex flex-col items-center justify-center ${
                          outcome.kind === 'SEMENTARA'
                            ? 'border-amber-400 bg-amber-50 text-amber-900'
                            : outcome.kind === 'TUNTAS'
                            ? 'border-emerald-500 bg-emerald-50 text-emerald-800'
                            : 'border-rose-400 bg-rose-50 text-rose-800'
                        }`}
                      >
                        <span className="text-2xl font-extrabold tabular-nums">
                          {formatStudentScore(data.attempt.final_score)}
                        </span>
                        <span className="text-[10px] font-bold tabular-nums">
                          KKM {data.exam.passing_grade}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 mt-2 text-xs font-bold ${
                          outcome.kind === 'SEMENTARA'
                            ? 'text-amber-700'
                            : outcome.kind === 'TUNTAS'
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {outcome.kind === 'SEMENTARA' ? (
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Award className="w-3.5 h-3.5 shrink-0" />
                        )}
                        {outcome.label}
                      </span>
                    </div>
                  </div>

                  {/* KPI Breakdown Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-4 border-t border-slate-100">
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Skor Objektif
                      </p>
                      <p className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                        {formatStudentScore(data.attempt.auto_score)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Skor Esai
                      </p>
                      <p className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                        {data.attempt.essay_pending
                          ? 'Menunggu'
                          : formatStudentScore(data.attempt.essay_score)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                        Benar / Salah
                      </p>
                      <p className="text-base font-extrabold text-emerald-900 tabular-nums mt-0.5">
                        {summary.correct}{' '}
                        <span className="text-xs font-semibold text-rose-700">
                          / {summary.wrong} salah
                        </span>
                      </p>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Menunggu / Bobot
                      </p>
                      <p className="text-base font-extrabold text-slate-900 tabular-nums mt-0.5">
                        {summary.pending}{' '}
                        <span className="text-xs font-semibold text-slate-500">
                          ({formatStudentScore(summary.totalAwarded)}/{formatStudentScore(summary.totalWeight)})
                        </span>
                      </p>
                    </div>
                  </div>
                </section>
              );
            })()}

            {/* Per-Question Detail Section */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
              <div className="p-4 border-b border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-emerald-700 shrink-0" />
                    <h2 className="text-sm font-extrabold text-slate-900">
                      Rincian Jawaban Per Soal ({items.length})
                    </h2>
                  </div>
                  {data.canShowReview ? (
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold inline-flex items-center gap-1">
                      <KeyRound className="w-3 h-3" /> Pembahasan Aktif
                    </span>
                  ) : (
                    <span className="px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-600 text-[11px] font-semibold inline-flex items-center gap-1">
                      <Lock className="w-3 h-3" /> Kunci &amp; Pembahasan Tersembunyi
                    </span>
                  )}
                </div>

                {items.length > 0 && (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    {/* Status Pills */}
                    <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 sm:pb-0">
                      {(
                        [
                          { id: 'ALL', label: `Semua (${summary.total})` },
                          { id: 'CORRECT', label: `Benar (${summary.correct})` },
                          { id: 'WRONG', label: `Salah (${summary.wrong})` },
                          { id: 'PENDING', label: `Menunggu (${summary.pending})` },
                        ] as const
                      ).map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setStatusFilter(tab.id);
                            setCurrentPage(1);
                          }}
                          className={`min-h-[36px] px-3 py-1 rounded-xl text-[11px] font-bold border transition shrink-0 ${
                            statusFilter === tab.id
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          }`}
                        >
                          {tab.label}
                        </button>
                      ))}
                    </div>

                    {/* Type Filter & Search */}
                    <div className="flex flex-col xs:flex-row sm:flex-row items-stretch sm:items-center gap-2">
                      {summary.availableTypes.length > 1 && (
                        <select
                          aria-label="Filter tipe soal"
                          value={typeFilter}
                          onChange={(e) => {
                            setTypeFilter(e.target.value as ResultQuestionTypeFilter);
                            setCurrentPage(1);
                          }}
                          className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700"
                        >
                          <option value="ALL">Semua Tipe Soal</option>
                          {summary.availableTypes.map((t) => (
                            <option key={t} value={t}>
                              {CBT_QUESTION_TYPE_LABELS[t]}
                            </option>
                          ))}
                        </select>
                      )}

                      <div className="relative flex-1 sm:w-56">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => {
                            setSearchQuery(e.target.value);
                            setCurrentPage(1);
                          }}
                          placeholder="Cari soal / #nomor / catatan..."
                          aria-label="Cari rincian soal"
                          className="w-full min-h-[38px] rounded-xl border border-slate-200 pl-8 pr-8 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            aria-label="Bersihkan pencarian"
                            onClick={() => {
                              setSearchQuery('');
                              setCurrentPage(1);
                            }}
                            className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-700"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {items.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  Belum ada rincian butir soal pada hasil ujian ini.
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <p className="text-xs font-semibold text-slate-600">
                    Tidak ada soal yang cocok dengan filter atau kata kunci pencarian.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('ALL');
                      setTypeFilter('ALL');
                      setSearchQuery('');
                      setCurrentPage(1);
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-bold"
                  >
                    Reset Filter
                  </button>
                </div>
              ) : (
                <>
                  <div className="divide-y divide-slate-100">
                    {pagination.items.map((item) => (
                      <ResultItemCard
                        key={item.question_id}
                        item={item}
                        canShowReview={Boolean(data.canShowReview)}
                        onOpenDetail={() => setSelectedItemId(item.question_id)}
                        onZoomImage={(url, alt) => setZoomImage({ url, alt })}
                      />
                    ))}
                  </div>

                  {/* Pagination Footer */}
                  {pagination.totalPages > 1 && (
                    <div className="px-4 py-3 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600 font-medium tabular-nums">
                        Menampilkan {pagination.startIndex}–{pagination.endIndex} dari{' '}
                        {pagination.totalItems} soal
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={pagination.currentPage <= 1}
                          onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1 disabled:opacity-40"
                        >
                          <ChevronLeft className="w-4 h-4" />
                          <span>Prev</span>
                        </button>
                        <span className="px-2 font-bold text-slate-700 tabular-nums">
                          {pagination.currentPage} / {pagination.totalPages}
                        </span>
                        <button
                          type="button"
                          disabled={pagination.currentPage >= pagination.totalPages}
                          onClick={() =>
                            setCurrentPage((p) => Math.min(pagination.totalPages, p + 1))
                          }
                          className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1 disabled:opacity-40"
                        >
                          <span>Next</span>
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
            <p className="text-xs font-semibold text-slate-500">Data hasil ujian tidak ditemukan.</p>
            <Link
              href="/cbt"
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Kembali ke Dashboard CBT</span>
            </Link>
          </div>
        )}
      </main>

      {/* Modal Detail Soal & Pembahasan (z-50) */}
      <CbtResultItemDetailModal
        item={selectedItem}
        canShowReview={Boolean(data?.canShowReview)}
        hasPrev={selectedIndexInFiltered > 0}
        hasNext={
          selectedIndexInFiltered >= 0 && selectedIndexInFiltered < filteredItems.length - 1
        }
        disableEscape={Boolean(zoomImage)}
        onPrev={() => {
          if (selectedIndexInFiltered > 0) {
            setSelectedItemId(filteredItems[selectedIndexInFiltered - 1].question_id);
          }
        }}
        onNext={() => {
          if (
            selectedIndexInFiltered >= 0 &&
            selectedIndexInFiltered < filteredItems.length - 1
          ) {
            setSelectedItemId(filteredItems[selectedIndexInFiltered + 1].question_id);
          }
        }}
        onZoomImage={(url, alt) => setZoomImage({ url, alt })}
        onClose={() => setSelectedItemId(null)}
      />

      {/* Modal Zoom Gambar (z-[60]) */}
      <CbtResultImageZoomModal
        imageUrl={zoomImage?.url ?? null}
        alt={zoomImage?.alt}
        onClose={() => setZoomImage(null)}
      />
    </div>
  );
}
