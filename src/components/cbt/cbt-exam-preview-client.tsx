'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Flag,
  KeyRound,
  LayoutGrid,
  Loader2,
  Pause,
  PenTool,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  SunMedium,
  Trash2,
} from 'lucide-react';
import { CBT_QUESTION_TYPE_LABELS } from '@/lib/cbt/types';
import { extractClozeBlanksFromOptions } from '@/lib/domain/cbt';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';
import {
  CbtMobileKeyboardButton,
  CbtMobileKeyboardDrawer,
  useIsMobileViewport,
} from '@/components/cbt/cbt-mobile-keyboard';
import { CbtClozeRenderer, type ClozeBlankKeyDef } from '@/components/cbt/cbt-cloze-renderer';
import { CbtTrueFalseTable } from '@/components/cbt/cbt-true-false-table';
import { CbtMatchingBoard } from '@/components/cbt/cbt-matching-board';
import { CBT_EXAM_THEMES, getStudentExamTheme } from '@/lib/cbt/exam-theme';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import {
  computeExamProgress,
  FONT_SIZE_CLASSES,
  formatTimer,
  getQuestionPgkIssue,
  getQuestionTextQualityIssue,
  MATH_SYMBOLS,
  readExamDisplayPrefs,
  RICH_TEXT_SAFE_CLASSES,
  writeExamFontLevel,
  writeExamSepiaMode,
} from '@/lib/cbt/exam-runner-helpers';
import {
  buildPreviewBackHref,
  buildPreviewPortalLoginRedirectUrl,
  computePreviewSimulationSummary,
  resolvePreviewApiError,
  type PreviewApiErrorResolution,
  type PreviewQuestion,
} from '@/lib/cbt/exam-preview-helpers';
import {
  CbtExamCanvasModal,
  CbtExamNavigatorDrawer,
  CbtExamZoomModal,
} from '@/components/cbt/cbt-exam-modals';
import { CbtPreviewSimulationModal } from '@/components/cbt/cbt-preview-modals';

interface CbtExamPreviewClientProps {
  examId: string;
  viewerName: string;
  viewerRoleLabel: string;
}

export function CbtExamPreviewClient({
  examId,
  viewerName,
  viewerRoleLabel,
}: CbtExamPreviewClientProps) {
  const router = useRouter();
  const isValidExamId = isValidUuid(examId);
  const redirectingRef = useRef(false);

  const [loading, setLoading] = useState(isValidExamId);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [errorState, setErrorState] = useState<PreviewApiErrorResolution | null>(
    isValidExamId ? null : { kind: 'INVALID_ID', message: 'ID ujian tidak valid.' }
  );

  const [examTitle, setExamTitle] = useState('Pratinjau Ujian CBT');
  const [subjectName, setSubjectName] = useState<string | null>(null);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [kkm, setKkm] = useState(75);
  const [enableEssayCanvas, setEnableEssayCanvas] = useState(true);
  const [questions, setQuestions] = useState<PreviewQuestion[]>([]);

  // Interactive Simulation State (100% client-side, never saved to DB)
  const [currentIdx, setCurrentIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Record<string, unknown>>>({});
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  const [canvasDataUrls, setCanvasDataUrls] = useState<Record<string, string>>({});
  const [remainingSec, setRemainingSec] = useState(3600);
  const [timerPaused, setTimerPaused] = useState(false);
  const [showAnswerKey, setShowAnswerKey] = useState(false);
  const [simResultOpen, setSimResultOpen] = useState(false);

  // UI Helpers
  const [isDesktop, setIsDesktop] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [showCanvasFor, setShowCanvasFor] = useState<string | null>(null);
  const isMobileViewport = useIsMobileViewport();
  const [mobileKbdOpen, setMobileKbdOpen] = useState(false);
  const [activeMobileBlank, setActiveMobileBlank] = useState<{ id: string; label: string } | null>(
    null
  );
  const [previewThemeId, setPreviewThemeId] = useState<string>(() => getStudentExamTheme(examId).id);
  const [fontLevel, setFontLevel] = useState<number>(1);
  const [sepiaMode, setSepiaMode] = useState<boolean>(false);

  // Muat preferensi & breakpoint desktop (lg >= 1024px)
  useEffect(() => {
    const id = window.setTimeout(() => {
      const prefs = readExamDisplayPrefs();
      setFontLevel(prefs.fontLevel);
      setSepiaMode(prefs.sepiaMode);
      const desktopMatch = window.matchMedia('(min-width: 1024px)').matches;
      setIsDesktop(desktopMatch);
      if (desktopMatch) setNavOpen(true);
    }, 0);

    const mqDesktop = window.matchMedia('(min-width: 1024px)');
    const onMqChange = (e: MediaQueryListEvent) => {
      setIsDesktop(e.matches);
      if (!e.matches) {
        setNavOpen(false);
      }
    };
    mqDesktop.addEventListener('change', onMqChange);
    return () => {
      window.clearTimeout(id);
      mqDesktop.removeEventListener('change', onMqChange);
    };
  }, []);

  function changeFontLevel(delta: number) {
    setFontLevel((prev) => {
      const next = Math.max(0, Math.min(FONT_SIZE_CLASSES.length - 1, prev + delta));
      writeExamFontLevel(next);
      return next;
    });
  }

  function toggleSepiaMode() {
    setSepiaMode((prev) => {
      const next = !prev;
      writeExamSepiaMode(next);
      return next;
    });
  }

  const examTheme = useMemo(
    () => CBT_EXAM_THEMES.find((t) => t.id === previewThemeId) || CBT_EXAM_THEMES[0],
    [previewThemeId]
  );

  // Fetch Preview Data with AbortController & safe error classification
  useEffect(() => {
    if (!isValidExamId) return;
    let active = true;
    const controller = new AbortController();

    async function fetchPreview() {
      setLoading(true);
      setErrorState(null);
      try {
        const res = await fetch(`/api/cbt/exams/${encodeURIComponent(examId)}/preview`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          exam?: {
            id: string;
            title: string;
            subject_name?: string | null;
            duration_minutes: number;
            kkm: number;
          };
          config?: { enable_essay_canvas: boolean };
          questions?: PreviewQuestion[];
        } | null;

        if (!active || controller.signal.aborted) return;

        if (res.status === 401) {
          if (!redirectingRef.current) {
            redirectingRef.current = true;
            router.replace(buildPreviewPortalLoginRedirectUrl(examId));
          }
          return;
        }

        if (!res.ok || !json?.ok || !json.exam) {
          setErrorState(resolvePreviewApiError(res.status, json));
          return;
        }

        setExamTitle(json.exam.title);
        setSubjectName(json.exam.subject_name ?? null);
        const mins = Math.max(1, Number(json.exam.duration_minutes) || 60);
        setDurationMinutes(mins);
        setRemainingSec(mins * 60);
        setKkm(Number(json.exam.kkm) || 75);
        setEnableEssayCanvas(json.config?.enable_essay_canvas ?? true);
        setQuestions(json.questions || []);
        setCurrentIdx(0);
      } catch (err) {
        if (!active || (err instanceof Error && err.name === 'AbortError')) return;
        setErrorState({
          kind: 'RETRYABLE',
          message: 'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba ulang.',
        });
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    void fetchPreview();
    return () => {
      active = false;
      controller.abort();
    };
  }, [examId, isValidExamId, reloadNonce, router]);

  // Simulated countdown timer (auto-pauses when simResultOpen or timerPaused)
  useEffect(() => {
    if (loading || errorState || questions.length === 0 || timerPaused || simResultOpen) {
      return;
    }
    const t = window.setInterval(() => {
      setRemainingSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [loading, errorState, questions.length, timerPaused, simResultOpen]);

  const goToQuestion = useCallback(
    (nextIdx: number) => {
      if (questions.length === 0) return;
      const clamped = Math.max(0, Math.min(questions.length - 1, nextIdx));
      const targetQ = questions[clamped];
      setCurrentIdx(clamped);
      setActiveMobileBlank(null);
      if (
        targetQ &&
        targetQ.question_type !== 'ISIAN_SINGKAT' &&
        targetQ.question_type !== 'ESAI'
      ) {
        setMobileKbdOpen(false);
      }
      if (!isDesktop) {
        setNavOpen(false);
      }
    },
    [isDesktop, questions]
  );

  function handleResetSimulation() {
    setAnswers({});
    setFlags({});
    setCanvasDataUrls({});
    setCurrentIdx(0);
    setRemainingSec(durationMinutes * 60);
    setTimerPaused(false);
    setActiveMobileBlank(null);
    setMobileKbdOpen(false);
    setSimResultOpen(false);
    setShowCanvasFor(null);
    setZoomImg(null);
  }

  function handleBackToPortal() {
    if (typeof window !== 'undefined' && window.opener) {
      window.close();
      if (window.closed) return;
    }
    router.push(buildPreviewBackHref(examId));
  }

  const saveSimAnswer = useCallback(
    (
      questionId: string,
      answerJson: Record<string, unknown>,
      isFlagged?: boolean,
      canvasUrl?: string | null
    ) => {
      setAnswers((prev) => ({ ...prev, [questionId]: answerJson }));
      if (typeof isFlagged === 'boolean') {
        setFlags((prev) => ({ ...prev, [questionId]: isFlagged }));
      }
      if (canvasUrl !== undefined) {
        setCanvasDataUrls((prev) => {
          const next = { ...prev };
          if (canvasUrl) next[questionId] = canvasUrl;
          else delete next[questionId];
          return next;
        });
      }
    },
    []
  );

  const currentQ = questions[currentIdx] || null;
  const currentAns = useMemo(
    () => (currentQ ? answers[currentQ.id] || {} : {}),
    [currentQ, answers]
  );

  const progressStats = useMemo(
    () => computeExamProgress(questions, answers, flags, canvasDataUrls),
    [questions, answers, flags, canvasDataUrls]
  );

  const simulationSummary = useMemo(
    () =>
      computePreviewSimulationSummary(
        questions,
        answers,
        flags,
        canvasDataUrls,
        subjectName
      ),
    [questions, answers, flags, canvasDataUrls, subjectName]
  );

  const currentClozeBlanks = useMemo(
    () =>
      currentQ?.question_type === 'ISIAN_SINGKAT'
        ? extractClozeBlanksFromOptions(currentQ.options_json)
        : [],
    [currentQ]
  );

  const currentTextQualityIssue = useMemo(
    () => (currentQ ? getQuestionTextQualityIssue(currentQ, answers, subjectName) : null),
    [currentQ, answers, subjectName]
  );

  const currentPgkIssue = useMemo(
    () => (currentQ ? getQuestionPgkIssue(currentQ, answers) : null),
    [currentQ, answers]
  );

  const renderedStemHtml = useMemo(() => {
    if (!currentQ) return '';
    return prepareRichTextHtmlForRender(currentQ.content_html, 'block', {
      proxyExternalMedia: true,
    });
  }, [currentQ]);

  const renderedOptionsHtml = useMemo(() => {
    const map: Record<string, string> = {};
    if (
      !currentQ ||
      (currentQ.question_type !== 'PG' && currentQ.question_type !== 'PG_KOMPLEKS') ||
      !Array.isArray(currentQ.options_json)
    ) {
      return map;
    }
    for (const opt of currentQ.options_json as Array<{ id: string; text?: string }>) {
      if (opt?.id && opt.text) {
        map[opt.id] = prepareRichTextHtmlForRender(opt.text, 'inline', {
          proxyExternalMedia: true,
        });
      }
    }
    return map;
  }, [currentQ]);

  const renderedMatchingKeysHtml = useMemo(() => {
    if (!currentQ || currentQ.question_type !== 'MENJODOHKAN' || !Array.isArray(currentQ.options_json)) {
      return [];
    }
    const keyPairs = (currentQ.answer_key_json?.pairs || {}) as Record<string, string>;
    return (
      currentQ.options_json as Array<{
        id: string;
        left: string;
        right: string;
        isDistractor?: boolean;
      }>
    )
      .filter((p) => !p.isDistractor)
      .map((p, idx) => ({
        id: p.id,
        no: idx + 1,
        leftHtml: prepareRichTextHtmlForRender(p.left || '', 'inline', {
          proxyExternalMedia: true,
        }),
        rightHtml: prepareRichTextHtmlForRender(keyPairs[p.id] || p.right || '', 'inline', {
          proxyExternalMedia: true,
        }),
      }));
  }, [currentQ]);

  const renderedAcceptedAnswersHtml = useMemo(() => {
    if (!currentQ || currentQ.question_type !== 'ISIAN_SINGKAT') return [];
    const list = Array.isArray(currentQ.answer_key_json?.acceptedAnswers)
      ? (currentQ.answer_key_json.acceptedAnswers as string[])
      : [];
    return list.map((ans) =>
      prepareRichTextHtmlForRender(ans, 'inline', { proxyExternalMedia: true })
    );
  }, [currentQ]);

  const renderedRubricHtml = useMemo(() => {
    if (!currentQ || currentQ.question_type !== 'ESAI' || !currentQ.essay_rubric) return '';
    return prepareRichTextHtmlForRender(currentQ.essay_rubric, 'block', {
      proxyExternalMedia: true,
    });
  }, [currentQ]);

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 p-6 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
        <p className="text-xs font-semibold">Menyiapkan pratinjau tampilan ujian siswa...</p>
      </div>
    );
  }

  if (errorState) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-slate-50">
        <div
          role="alert"
          className="bg-white rounded-3xl border border-rose-200 shadow-sm max-w-md w-full p-6 text-center space-y-4"
        >
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-extrabold text-slate-900">
              {errorState.kind === 'FORBIDDEN'
                ? 'Akses Pratinjau Ditolak'
                : errorState.kind === 'NOT_FOUND'
                ? 'Jadwal Ujian Tidak Ditemukan'
                : 'Gagal Membuka Pratinjau'}
            </h1>
            <p className="text-xs text-slate-600 leading-relaxed">{errorState.message}</p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {errorState.kind === 'RETRYABLE' && isValidExamId && (
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Coba Muat Ulang
              </button>
            )}
            <button
              type="button"
              onClick={handleBackToPortal}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Kembali ke Portal CBT
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 sm:p-6 bg-slate-50">
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm max-w-md w-full p-6 text-center space-y-4">
          <h1 className="text-base font-extrabold text-slate-900">{examTitle}</h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            Jadwal ujian ini belum memiliki butir soal. Tambahkan soal terlebih dahulu di menu Bank
            Soal.
          </p>
          <button
            type="button"
            onClick={handleBackToPortal}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Kembali ke Bank Soal
          </button>
        </div>
      </div>
    );
  }

  const isOverlayBlockingKeyboard = Boolean(simResultOpen || zoomImg || showCanvasFor);

  return (
    <div
      className={`min-h-screen overflow-x-clip ${
        sepiaMode ? 'bg-[#f4ebd4]' : examTheme.pageBg
      } flex flex-col transition-colors`}
    >
      {/* Top Preview Mode Banner (Teacher/Admin Only) */}
      <div className="bg-amber-400 text-slate-950 px-3 sm:px-4 py-2 border-b border-amber-500/40">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold min-w-0">
            <span className="px-2 py-0.5 rounded-md bg-slate-950 text-amber-300 text-[10px] tracking-wide uppercase shrink-0">
              Mode Pratinjau
            </span>
            <span className="truncate">
              Simulasi Ujian Siswa — {viewerName} ({viewerRoleLabel})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={previewThemeId}
              onChange={(e) => setPreviewThemeId(e.target.value)}
              aria-label="Simulasi warna tema peserta"
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white/95 border border-amber-600/30 text-slate-900 text-[11px] font-bold"
              title="Uji variasi warna tema peserta"
            >
              {CBT_EXAM_THEMES.map((t) => (
                <option key={t.id} value={t.id}>
                  Tema: {t.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              aria-pressed={showAnswerKey}
              onClick={() => setShowAnswerKey((v) => !v)}
              className={`min-h-[36px] px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 border transition ${
                showAnswerKey
                  ? 'bg-emerald-800 border-emerald-900 text-white'
                  : 'bg-white/90 border-amber-600/30 text-slate-900 hover:bg-white'
              }`}
            >
              {showAnswerKey ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
              <span>{showAnswerKey ? 'Sembunyikan Kunci' : 'Tampilkan Kunci'}</span>
            </button>
            <button
              type="button"
              onClick={handleResetSimulation}
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-white/90 hover:bg-white border border-amber-600/30 text-slate-900 text-[11px] font-bold inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
            <button
              type="button"
              onClick={handleBackToPortal}
              className="min-h-[36px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Kembali</span>
            </button>
          </div>
        </div>
      </div>

      {/* Sticky Exam Header */}
      <header
        className={`sticky top-0 z-30 ${examTheme.headerBg} text-white px-3 sm:px-4 py-2.5 sm:py-3 shadow-sm`}
      >
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-extrabold truncate">
              {examTitle}
              {subjectName ? ` — ${subjectName}` : ''}
            </p>
            <p aria-live="polite" className={`text-[11px] truncate ${examTheme.headerSubText}`}>
              Soal {currentIdx + 1}/{questions.length} · Dijawab {progressStats.answered}/
              {progressStats.total} · Simulasi Lokal
            </p>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
            {/* Kontrol Ukuran Font */}
            <div className="inline-flex items-center rounded-xl bg-white/15 border border-white/20 overflow-hidden">
              <button
                type="button"
                disabled={fontLevel <= 0}
                onClick={() => changeFontLevel(-1)}
                aria-label="Perkecil ukuran huruf"
                className="min-h-[36px] px-2.5 text-[11px] font-extrabold text-white hover:bg-white/15 disabled:opacity-35 transition"
                title="Perkecil ukuran huruf"
              >
                A-
              </button>
              <button
                type="button"
                disabled={fontLevel >= FONT_SIZE_CLASSES.length - 1}
                onClick={() => changeFontLevel(1)}
                aria-label="Perbesar ukuran huruf"
                className="min-h-[36px] px-2.5 text-[11px] font-extrabold text-white hover:bg-white/15 border-l border-white/20 disabled:opacity-35 transition"
                title="Perbesar ukuran huruf"
              >
                A+
              </button>
            </div>
            <button
              type="button"
              onClick={toggleSepiaMode}
              aria-pressed={sepiaMode}
              aria-label="Mode nyaman mata Sepia"
              className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 border transition ${
                sepiaMode
                  ? 'bg-amber-300 border-amber-200 text-amber-950'
                  : 'bg-white/15 border-white/20 text-white hover:bg-white/25'
              }`}
              title="Mode nyaman mata (Sepia)"
            >
              <SunMedium className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Sepia</span>
            </button>
            <button
              type="button"
              onClick={() => setTimerPaused((p) => !p)}
              aria-label={timerPaused ? 'Lanjutkan timer simulasi' : 'Jeda timer simulasi'}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl font-mono tabular-nums text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 ${
                remainingSec < 300 ? 'bg-rose-600 animate-pulse' : 'bg-white/15 hover:bg-white/25'
              }`}
              title={
                timerPaused
                  ? 'Timer dijeda — klik untuk melanjutkan'
                  : 'Timer simulasi berjalan — klik untuk menjeda'
              }
            >
              <Clock className="w-4 h-4 shrink-0" />
              {formatTimer(remainingSec)}
              {timerPaused ? (
                <Play className="w-3 h-3 opacity-85" />
              ) : (
                <Pause className="w-3 h-3 opacity-75" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setNavOpen((v) => !v)}
              aria-expanded={navOpen}
              aria-label="Tampilkan atau sembunyikan daftar soal"
              className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                navOpen ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
              title="Tampilkan / Sembunyikan Daftar Soal"
            >
              <LayoutGrid className="w-4 h-4" />
              <span className="hidden sm:inline">Daftar Soal</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileKbdOpen(false);
                setSimResultOpen(true);
              }}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cek Skor Simulasi</span>
              <span className="sm:hidden">Skor</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="max-w-6xl w-full mx-auto p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-w-0">
        {/* Question Card */}
        <div
          className={`${
            navOpen && isDesktop ? 'lg:col-span-9' : 'lg:col-span-12 max-w-4xl mx-auto w-full'
          } ${
            sepiaMode ? 'bg-[#fbf6ea] border-[#e4d7ba]' : 'bg-white border-slate-200'
          } min-w-0 rounded-2xl border ${
            examTheme.cardTopBorder
          } p-4 sm:p-6 flex flex-col justify-between gap-6 shadow-xs transition-colors`}
        >
          {currentQ && (
            <div className="space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2.5 py-1 rounded-lg ${examTheme.badgeBg} text-xs font-extrabold tabular-nums`}
                  >
                    Nomor {currentIdx + 1}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                    {CBT_QUESTION_TYPE_LABELS[currentQ.question_type]}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-500 text-[10px] font-semibold tabular-nums">
                    Bobot: {currentQ.weight}
                  </span>
                </div>
                <button
                  type="button"
                  aria-pressed={Boolean(flags[currentQ.id])}
                  onClick={() => {
                    const nextFlag = !flags[currentQ.id];
                    setFlags((prev) => ({ ...prev, [currentQ.id]: nextFlag }));
                  }}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                    flags[currentQ.id]
                      ? 'bg-amber-400 text-slate-950 shadow-2xs'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Flag className="w-3.5 h-3.5" />
                  Ragu-ragu
                </button>
              </div>

              {/* Stem */}
              {!(currentQ.question_type === 'ISIAN_SINGKAT' && currentClozeBlanks.length > 0) && (
                <div
                  className={`prose max-w-none ${RICH_TEXT_SAFE_CLASSES} text-slate-900 leading-relaxed ${FONT_SIZE_CLASSES[fontLevel]}`}
                  dangerouslySetInnerHTML={{ __html: renderedStemHtml }}
                />
              )}

              {/* Media Image + Zoom */}
              {currentQ.media_url && (
                <div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={resolveCbtMediaUrl(currentQ.media_url, 'IMAGE')}
                    alt={`Gambar soal nomor ${currentIdx + 1}`}
                    onClick={() => {
                      setMobileKbdOpen(false);
                      setZoomImg(resolveCbtMediaUrl(currentQ.media_url, 'IMAGE'));
                    }}
                    className="max-h-72 max-w-full rounded-xl border border-slate-200 object-contain cursor-zoom-in"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Ketuk gambar untuk memperbesar</p>
                </div>
              )}

              {/* Audio Player */}
              {currentQ.audio_url && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  {Number(currentQ.max_audio_plays ?? 0) > 0 && (
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span className="text-slate-600">Audio Listening</span>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                        Batas putar siswa: {currentQ.max_audio_plays}x
                      </span>
                    </div>
                  )}
                  <audio
                    key={currentQ.id}
                    controls
                    preload="metadata"
                    controlsList="nodownload"
                    src={resolveCbtMediaUrl(currentQ.audio_url, 'AUDIO')}
                    className="w-full"
                  />
                </div>
              )}

              {/* PG */}
              {currentQ.question_type === 'PG' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-2.5 pt-2" role="radiogroup" aria-label="Pilihan jawaban">
                  {(
                    currentQ.options_json as Array<{
                      id: string;
                      text: string;
                      imageUrl?: string | null;
                      audioUrl?: string | null;
                    }>
                  ).map((opt, oi) => {
                    const selected = currentAns.selectedOptionId === opt.id;
                    const displayLetter = String.fromCharCode(65 + oi);
                    const isKey =
                      showAnswerKey &&
                      String(currentQ.answer_key_json?.correctOptionId || '').toUpperCase() ===
                        opt.id.toUpperCase();
                    return (
                      <div
                        key={opt.id}
                        role="radio"
                        aria-checked={selected}
                        tabIndex={0}
                        onClick={() => saveSimAnswer(currentQ.id, { selectedOptionId: opt.id })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            saveSimAnswer(currentQ.id, { selectedOptionId: opt.id });
                          }
                        }}
                        className={`w-full text-left p-3.5 rounded-xl border ${FONT_SIZE_CLASSES[fontLevel]} transition flex items-start gap-3 cursor-pointer ${
                          selected
                            ? examTheme.optionSelected
                            : isKey
                            ? 'border-amber-400 bg-amber-50/70 text-slate-900 ring-1 ring-amber-400/50'
                            : sepiaMode
                            ? `bg-[#f7f0dc] border-[#dfd0b0] ${examTheme.optionHoverBorder} text-slate-800`
                            : `border-slate-200 ${examTheme.optionHoverBorder} text-slate-800`
                        }`}
                      >
                        <span
                          className={`w-7 h-7 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${
                            selected
                              ? examTheme.optionBadgeSelected
                              : isKey
                              ? 'bg-amber-500 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {displayLetter}
                        </span>
                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            {opt.text && (
                              <div
                                className={`prose max-w-none flex-1 ${RICH_TEXT_SAFE_CLASSES} ${FONT_SIZE_CLASSES[fontLevel]}`}
                                dangerouslySetInnerHTML={{
                                  __html: renderedOptionsHtml[opt.id] || '',
                                }}
                              />
                            )}
                            {isKey && (
                              <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                                <KeyRound className="w-3 h-3" /> Kunci
                              </span>
                            )}
                          </div>
                          {opt.imageUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={resolveCbtMediaUrl(opt.imageUrl, 'IMAGE')}
                              alt={`Gambar opsi ${displayLetter}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setMobileKbdOpen(false);
                                setZoomImg(resolveCbtMediaUrl(opt.imageUrl, 'IMAGE') || null);
                              }}
                              className="max-h-40 max-w-full rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                            />
                          )}
                          {opt.audioUrl && (
                            <div onClick={(e) => e.stopPropagation()}>
                              <audio
                                controls
                                preload="metadata"
                                controlsList="nodownload"
                                src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                                className="w-full max-w-sm h-8"
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* PG_KOMPLEKS */}
              {currentQ.question_type === 'PG_KOMPLEKS' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-2.5 pt-2">
                  {(() => {
                    const opts = currentQ.options_json as Array<{
                      id: string;
                      text: string;
                      imageUrl?: string | null;
                      audioUrl?: string | null;
                    }>;
                    const chosenList = Array.isArray(currentAns.selectedOptionIds)
                      ? (currentAns.selectedOptionIds as string[])
                      : [];
                    const keyIds = Array.isArray(currentQ.answer_key_json?.correctOptionIds)
                      ? (currentQ.answer_key_json.correctOptionIds as string[]).map((s) =>
                          s.toUpperCase()
                        )
                      : [];
                    return (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs text-slate-600">
                            Pilih <strong>minimal 2 jawaban</strong> yang benar (tidak diperbolehkan
                            memilih hanya 1 opsi atau semua opsi):
                          </p>
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold tabular-nums shrink-0">
                            Dipilih: {chosenList.length} dari {opts.length} opsi
                          </span>
                        </div>
                        {currentPgkIssue && (
                          <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                            <span>{currentPgkIssue}</span>
                          </div>
                        )}
                        {opts.map((opt) => {
                          const checked = chosenList.includes(opt.id);
                          const isKey = showAnswerKey && keyIds.includes(opt.id.toUpperCase());
                          return (
                            <label
                              key={opt.id}
                              className={`flex items-start gap-3 p-3.5 rounded-xl border ${FONT_SIZE_CLASSES[fontLevel]} cursor-pointer transition ${
                                checked
                                  ? examTheme.optionSelected
                                  : isKey
                                  ? 'border-amber-400 bg-amber-50/70'
                                  : sepiaMode
                                  ? `bg-[#f7f0dc] border-[#dfd0b0] ${examTheme.optionHoverBorder}`
                                  : `border-slate-200 ${examTheme.optionHoverBorder}`
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? Array.from(new Set([...chosenList, opt.id]))
                                    : chosenList.filter((x) => x !== opt.id);
                                  saveSimAnswer(currentQ.id, { selectedOptionIds: next });
                                }}
                                className="mt-1 w-4 h-4 rounded text-emerald-600 shrink-0"
                              />
                              <div className="flex-1 min-w-0 space-y-2">
                                <div className="flex items-start justify-between gap-2">
                                  {opt.text && (
                                    <div
                                      className={`prose max-w-none flex-1 ${RICH_TEXT_SAFE_CLASSES} ${FONT_SIZE_CLASSES[fontLevel]}`}
                                      dangerouslySetInnerHTML={{
                                        __html: renderedOptionsHtml[opt.id] || '',
                                      }}
                                    />
                                  )}
                                  {isKey && (
                                    <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                                      <KeyRound className="w-3 h-3" /> Kunci
                                    </span>
                                  )}
                                </div>
                                {opt.imageUrl && (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={resolveCbtMediaUrl(opt.imageUrl, 'IMAGE')}
                                    alt={`Gambar opsi ${opt.id}`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      setMobileKbdOpen(false);
                                      setZoomImg(resolveCbtMediaUrl(opt.imageUrl, 'IMAGE') || null);
                                    }}
                                    className="max-h-40 max-w-full rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                                  />
                                )}
                                {opt.audioUrl && (
                                  <div onClick={(e) => e.preventDefault()}>
                                    <audio
                                      controls
                                      preload="metadata"
                                      controlsList="nodownload"
                                      src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                                      className="w-full max-w-sm h-8"
                                    />
                                  </div>
                                )}
                              </div>
                            </label>
                          );
                        })}
                      </>
                    );
                  })()}
                </div>
              )}

              {/* BENAR_SALAH */}
              {currentQ.question_type === 'BENAR_SALAH' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-2.5 pt-2">
                  <CbtTrueFalseTable
                    key={currentQ.id}
                    statements={
                      currentQ.options_json as Array<{
                        id: string;
                        text: string;
                        imageUrl?: string | null;
                        audioUrl?: string | null;
                      }>
                    }
                    values={(currentAns.statements || {}) as Record<string, boolean>}
                    onChange={(nextStatements) =>
                      saveSimAnswer(currentQ.id, { statements: nextStatements })
                    }
                    onZoomImage={(url) => {
                      setMobileKbdOpen(false);
                      setZoomImg(url || null);
                    }}
                    fontClass={FONT_SIZE_CLASSES[fontLevel]}
                    sepiaMode={sepiaMode}
                  />
                  {showAnswerKey && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                      <p className="font-bold inline-flex items-center gap-1">
                        <KeyRound className="w-3.5 h-3.5" /> Kunci Jawaban Benar/Salah:
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {(currentQ.options_json as Array<{ id: string }>).map((st, idx) => {
                          const keyMap = (currentQ.answer_key_json?.statements ||
                            {}) as Record<string, boolean>;
                          const kv = keyMap[st.id];
                          return (
                            <span
                              key={st.id}
                              className="px-2 py-0.5 rounded-md bg-white border border-amber-300 font-semibold"
                            >
                              #{idx + 1}:{' '}
                              {typeof kv === 'boolean' ? (kv ? 'Benar' : 'Salah') : '—'}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* MENJODOHKAN */}
              {currentQ.question_type === 'MENJODOHKAN' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-3 pt-2">
                  <CbtMatchingBoard
                    key={currentQ.id}
                    items={
                      currentQ.options_json as Array<{
                        id: string;
                        left: string;
                        right: string;
                        isDistractor?: boolean;
                        leftImageUrl?: string | null;
                        leftAudioUrl?: string | null;
                        rightImageUrl?: string | null;
                        rightAudioUrl?: string | null;
                      }>
                    }
                    pairs={(currentAns.pairs || {}) as Record<string, string>}
                    onChange={(nextPairs) => saveSimAnswer(currentQ.id, { pairs: nextPairs })}
                    onZoomImage={(url) => {
                      setMobileKbdOpen(false);
                      setZoomImg(url || null);
                    }}
                    fontClass={FONT_SIZE_CLASSES[fontLevel]}
                    sepiaMode={sepiaMode}
                  />
                  {showAnswerKey && (
                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                      <p className="font-bold inline-flex items-center gap-1">
                        <KeyRound className="w-3.5 h-3.5" /> Kunci Pasangan Menjodohkan:
                      </p>
                      <ul className="list-disc pl-4 space-y-0.5">
                        {renderedMatchingKeysHtml.map((pair) => (
                          <li key={pair.id} className="flex flex-wrap items-baseline gap-1">
                            <strong>{pair.no}.</strong>
                            <span
                              className={`prose prose-xs max-w-none font-bold [&_p]:inline [&_p]:m-0 ${RICH_TEXT_SAFE_CLASSES}`}
                              dangerouslySetInnerHTML={{ __html: pair.leftHtml }}
                            />
                            <span>→</span>
                            <span
                              className={`prose prose-xs max-w-none [&_p]:inline [&_p]:m-0 ${RICH_TEXT_SAFE_CLASSES}`}
                              dangerouslySetInnerHTML={{ __html: pair.rightHtml }}
                            />
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* ISIAN_SINGKAT */}
              {currentQ.question_type === 'ISIAN_SINGKAT' &&
                (currentClozeBlanks.length > 0 ? (
                  <div className="pt-1 space-y-3">
                    {(() => {
                      const blankValues = (currentAns.blanks || {}) as Record<string, string>;
                      const answerKeyBlanks = Array.isArray(currentQ.answer_key_json?.blanks)
                        ? (currentQ.answer_key_json.blanks as ClozeBlankKeyDef[])
                        : [];
                      return (
                        <>
                          <CbtClozeRenderer
                            key={currentQ.id}
                            contentHtml={currentQ.content_html}
                            blanks={currentClozeBlanks}
                            values={blankValues}
                            fontClass={FONT_SIZE_CLASSES[fontLevel]}
                            isMobileViewport={isMobileViewport}
                            activeMobileBlankId={
                              mobileKbdOpen
                                ? activeMobileBlank?.id ?? currentClozeBlanks[0]?.id
                                : null
                            }
                            onChangeBlank={(bid, nextVal) =>
                              saveSimAnswer(currentQ.id, {
                                blanks: { ...blankValues, [bid]: nextVal },
                              })
                            }
                            onFocusMobileBlank={(bid, lbl) => {
                              setActiveMobileBlank({ id: bid, label: lbl });
                              setMobileKbdOpen(true);
                            }}
                            showAnswerKey={showAnswerKey}
                            answerKeyBlanks={answerKeyBlanks}
                          />
                          <CbtMobileKeyboardButton
                            active={mobileKbdOpen}
                            onClick={() => {
                              if (!activeMobileBlank && currentClozeBlanks[0]) {
                                setActiveMobileBlank(currentClozeBlanks[0]);
                              }
                              setMobileKbdOpen((v) => !v);
                            }}
                          />
                          {currentTextQualityIssue && (
                            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
                              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                              <span>{currentTextQualityIssue}</span>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                ) : (
                  <div className="pt-2 space-y-2">
                    <input
                      type="text"
                      readOnly={isMobileViewport}
                      inputMode={isMobileViewport ? 'none' : 'text'}
                      aria-invalid={Boolean(currentTextQualityIssue)}
                      value={String(currentAns.text || '')}
                      onFocus={(e) => {
                        if (isMobileViewport) {
                          e.currentTarget.blur();
                          setActiveMobileBlank(null);
                          setMobileKbdOpen(true);
                        }
                      }}
                      onClick={() => {
                        if (isMobileViewport) {
                          setActiveMobileBlank(null);
                          setMobileKbdOpen(true);
                        }
                      }}
                      onChange={(e) => saveSimAnswer(currentQ.id, { text: e.target.value })}
                      placeholder={
                        isMobileViewport
                          ? 'Ketuk di sini untuk membuka Keyboard Custom...'
                          : 'Ketik jawaban singkat Anda...'
                      }
                      className={`w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-sm select-text ${
                        currentTextQualityIssue
                          ? 'border-rose-400 bg-rose-50/40'
                          : isMobileViewport
                          ? 'border-slate-300 cursor-pointer bg-slate-50/60'
                          : 'border-slate-300'
                      }`}
                    />
                    <CbtMobileKeyboardButton
                      active={mobileKbdOpen}
                      onClick={() => {
                        setActiveMobileBlank(null);
                        setMobileKbdOpen((v) => !v);
                      }}
                    />
                    {currentTextQualityIssue && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                        <span>{currentTextQualityIssue}</span>
                      </div>
                    )}
                    {showAnswerKey && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                        <p className="font-bold inline-flex items-center gap-1">
                          <KeyRound className="w-3.5 h-3.5" /> Kunci Jawaban Diterima:
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {renderedAcceptedAnswersHtml.map((html, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-white border border-amber-300 font-semibold"
                              dangerouslySetInnerHTML={{ __html: html }}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}

              {/* ESAI */}
              {currentQ.question_type === 'ESAI' && (
                <div className="space-y-2.5 pt-2">
                  <div className="hidden md:flex flex-wrap gap-1 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    {MATH_SYMBOLS.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => {
                          const nextText = `${String(currentAns.text || '')}${sym}`;
                          saveSimAnswer(currentQ.id, { text: nextText });
                        }}
                        className="w-8 h-8 rounded-lg bg-white border border-slate-200 hover:border-emerald-400 text-xs font-bold text-slate-700"
                      >
                        {sym}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={5}
                    readOnly={isMobileViewport}
                    inputMode={isMobileViewport ? 'none' : 'text'}
                    aria-invalid={Boolean(currentTextQualityIssue)}
                    value={String(currentAns.text || '')}
                    onFocus={(e) => {
                      if (isMobileViewport) {
                        e.currentTarget.blur();
                        setMobileKbdOpen(true);
                      }
                    }}
                    onClick={() => {
                      if (isMobileViewport) setMobileKbdOpen(true);
                    }}
                    onChange={(e) => saveSimAnswer(currentQ.id, { text: e.target.value })}
                    placeholder={
                      isMobileViewport
                        ? 'Ketuk di sini untuk membuka Keyboard Custom...'
                        : 'Tulis jawaban uraian Anda secara lengkap...'
                    }
                    className={`w-full rounded-xl border px-3.5 py-2.5 text-sm select-text ${
                      currentTextQualityIssue
                        ? 'border-rose-400 bg-rose-50/40'
                        : isMobileViewport
                        ? 'border-slate-300 cursor-pointer bg-slate-50/60'
                        : 'border-slate-300'
                    }`}
                  />
                  {currentTextQualityIssue && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                      <span>{currentTextQualityIssue}</span>
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    {(() => {
                      const charLen = String(currentAns.text || '').trim().length;
                      const minChars = currentQ.essay_min_chars;
                      const metMin = minChars > 0 && charLen >= minChars;
                      return (
                        <span className="inline-flex items-center gap-1.5">
                          <span>
                            Panjang karakter:{' '}
                            <strong className={metMin ? 'text-emerald-700' : 'text-slate-700'}>
                              {String(currentAns.text || '').length}
                            </strong>
                            {minChars > 0 && ` (Minimal ${minChars} karakter)`}
                          </span>
                          {metMin && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                        </span>
                      );
                    })()}
                    <div className="flex flex-wrap items-center gap-2">
                      <CbtMobileKeyboardButton
                        active={mobileKbdOpen}
                        onClick={() => setMobileKbdOpen((v) => !v)}
                      />
                      {enableEssayCanvas && (
                        <button
                          type="button"
                          onClick={() => {
                            setMobileKbdOpen(false);
                            setShowCanvasFor(currentQ.id);
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 font-semibold inline-flex items-center gap-1.5"
                        >
                          <PenTool className="w-3.5 h-3.5" />
                          {canvasDataUrls[currentQ.id]
                            ? 'Ubah Corek-corek Kanvas'
                            : 'Buka Kanvas Tulisan Tangan'}
                        </button>
                      )}
                    </div>
                  </div>
                  {canvasDataUrls[currentQ.id] && (
                    <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 inline-flex flex-col sm:flex-row items-start sm:items-center gap-2.5">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={canvasDataUrls[currentQ.id]}
                        alt="Jawaban kanvas"
                        onClick={() => setZoomImg(canvasDataUrls[currentQ.id])}
                        className="max-h-36 max-w-full rounded-lg border border-slate-200 bg-white object-contain cursor-zoom-in"
                      />
                      <button
                        type="button"
                        onClick={() => saveSimAnswer(currentQ.id, currentAns, undefined, null)}
                        className="min-h-[34px] px-2.5 py-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Hapus Kanvas
                      </button>
                    </div>
                  )}
                  {showAnswerKey && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1.5">
                      <p className="font-bold inline-flex items-center gap-1">
                        <KeyRound className="w-3.5 h-3.5" /> Rubrik / Pedoman Penskoran Esai:
                      </p>
                      {renderedRubricHtml ? (
                        <div
                          className={`prose prose-xs max-w-none text-amber-950 ${RICH_TEXT_SAFE_CLASSES}`}
                          dangerouslySetInnerHTML={{ __html: renderedRubricHtml }}
                        />
                      ) : (
                        <p className="italic text-amber-800/80">
                          Belum ada rubrik penskoran yang diisi.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Footer Navigation */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={currentIdx <= 0}
              onClick={() => goToQuestion(currentIdx - 1)}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" /> Sebelumnya
            </button>
            {currentIdx < questions.length - 1 ? (
              <button
                type="button"
                onClick={() => goToQuestion(currentIdx + 1)}
                className={`min-h-[40px] px-4 py-2 rounded-xl ${examTheme.primaryBtn} text-xs font-bold inline-flex items-center gap-1.5`}
              >
                Berikutnya <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setMobileKbdOpen(false);
                  setSimResultOpen(true);
                }}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Lihat Ringkasan Simulasi
              </button>
            )}
          </div>
        </div>

        {/* Navigator Soal (Sticky Desktop / Drawer Mobile) */}
        <CbtExamNavigatorDrawer
          open={navOpen}
          isDesktop={isDesktop}
          questions={questions}
          currentIdx={currentIdx}
          timingMode="GLOBAL"
          sectionState={null}
          answers={answers}
          flags={flags}
          canvasDataUrls={canvasDataUrls}
          themeCardTopBorder={examTheme.cardTopBorder}
          onSelectQuestion={goToQuestion}
          onClose={() => setNavOpen(false)}
        />
      </main>

      {/* Modal Ringkasan Simulasi */}
      <CbtPreviewSimulationModal
        open={simResultOpen}
        kkm={kkm}
        summary={simulationSummary}
        onSelectQuestion={goToQuestion}
        onReset={handleResetSimulation}
        onClose={() => setSimResultOpen(false)}
      />

      {/* Modal Zoom Gambar */}
      <CbtExamZoomModal imageUrl={zoomImg} onClose={() => setZoomImg(null)} />

      {/* Modal Kanvas Esai */}
      <CbtExamCanvasModal
        questionId={showCanvasFor}
        initialDataUrl={showCanvasFor ? canvasDataUrls[showCanvasFor] ?? null : null}
        onSave={(qId, dataUrl) => {
          saveSimAnswer(qId, answers[qId] || {}, undefined, dataUrl);
        }}
        onClose={() => setShowCanvasFor(null)}
      />

      {/* Keyboard Custom Mobile */}
      {currentQ &&
        (currentQ.question_type === 'ISIAN_SINGKAT' || currentQ.question_type === 'ESAI') &&
        (() => {
          const targetBlank =
            currentClozeBlanks.length > 0
              ? currentClozeBlanks.find((b) => b.id === activeMobileBlank?.id) ||
                currentClozeBlanks[0]
              : null;
          const blankValues = (currentAns.blanks || {}) as Record<string, string>;
          const kbdValue = targetBlank
            ? blankValues[targetBlank.id] || ''
            : String(currentAns.text || '');
          const kbdTitle = targetBlank
            ? `${targetBlank.label} — Soal #${currentIdx + 1}`
            : `${currentQ.question_type === 'ESAI' ? 'Esai' : 'Isian Singkat'} — Soal #${
                currentIdx + 1
              }`;
          return (
            <CbtMobileKeyboardDrawer
              open={isMobileViewport && mobileKbdOpen && !isOverlayBlockingKeyboard}
              title={kbdTitle}
              value={kbdValue}
              multiline={currentQ.question_type === 'ESAI'}
              headerBgClass={examTheme.kbdHeaderBg}
              onChange={(nextText) => {
                if (targetBlank) {
                  saveSimAnswer(currentQ.id, {
                    blanks: { ...blankValues, [targetBlank.id]: nextText },
                  });
                } else {
                  saveSimAnswer(currentQ.id, { text: nextText });
                }
              }}
              onClose={() => setMobileKbdOpen(false)}
            />
          );
        })()}
    </div>
  );
}
