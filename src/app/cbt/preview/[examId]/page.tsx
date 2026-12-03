'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eraser,
  Eye,
  EyeOff,
  Flag,
  KeyRound,
  LayoutGrid,
  Loader2,
  PenTool,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  SunMedium,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CBT_QUESTION_TYPE_LABELS, type CbtQuestionType } from '@/lib/cbt/types';
import { extractClozeBlanksFromOptions, gradeQuestionAnswer } from '@/lib/domain/cbt';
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
import {
  validatePgkSelection,
  validateStudentTextQuality,
} from '@/lib/cbt/answer-quality';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';

const FONT_SIZE_KEY = 'simms_cbt_exam_font_size';
const SEPIA_MODE_KEY = 'simms_cbt_exam_sepia_mode';
const FONT_SIZE_CLASSES = ['text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl'] as const;

interface PreviewQuestion {
  id: string;
  question_type: CbtQuestionType;
  order_no: number;
  content_html: string;
  media_url: string | null;
  audio_url: string | null;
  options_json: unknown;
  answer_key_json: Record<string, unknown>;
  essay_rubric: string | null;
  essay_min_chars: number;
  weight: number;
}

const MATH_SYMBOLS = [
  '²', '³', '√', 'π', '±', '×', '÷', '≠', '≤', '≥', '≈', '∞', '°', 'α', 'β', 'θ', '∑', '∫', '½', '¼', '¾',
];

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

export default function CbtExamPreviewPage() {
  const params = useParams<{ examId: string }>();
  const examId = params.examId;
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [fatalError, setFatalError] = useState<string | null>(null);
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
  const [showAnswerKey, setShowAnswerKey] = useState(false);
  const [simResultOpen, setSimResultOpen] = useState(false);

  // UI Helpers
  const [navOpen, setNavOpen] = useState(false);
  const [zoomImg, setZoomImg] = useState<string | null>(null);
  const [zoomScale, setZoomScale] = useState(1);
  const [showCanvasFor, setShowCanvasFor] = useState<string | null>(null);
  const isMobileViewport = useIsMobileViewport();
  const [mobileKbdOpen, setMobileKbdOpen] = useState(false);
  const [activeMobileBlank, setActiveMobileBlank] = useState<{ id: string; label: string } | null>(
    null
  );
  const [previewThemeId, setPreviewThemeId] = useState<string>(() => getStudentExamTheme(examId).id);
  const [fontLevel, setFontLevel] = useState<number>(1);
  const [sepiaMode, setSepiaMode] = useState<boolean>(false);

  useEffect(() => {
    const id = window.setTimeout(() => {
      if (window.innerWidth >= 1024) setNavOpen(true);
      try {
        const savedFont = Number(window.localStorage.getItem(FONT_SIZE_KEY));
        if (Number.isInteger(savedFont) && savedFont >= 0 && savedFont < FONT_SIZE_CLASSES.length) {
          setFontLevel(savedFont);
        }
        setSepiaMode(window.localStorage.getItem(SEPIA_MODE_KEY) === '1');
      } catch {
        // ignore
      }
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  function changeFontLevel(delta: number) {
    setFontLevel((prev) => {
      const next = Math.max(0, Math.min(FONT_SIZE_CLASSES.length - 1, prev + delta));
      try {
        window.localStorage.setItem(FONT_SIZE_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }

  function toggleSepiaMode() {
    setSepiaMode((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SEPIA_MODE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }

  const examTheme = useMemo(
    () => CBT_EXAM_THEMES.find((t) => t.id === previewThemeId) || CBT_EXAM_THEMES[0],
    [previewThemeId]
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    setFatalError(null);
    try {
      const res = await fetch(`/api/cbt/exams/${encodeURIComponent(examId)}/preview`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as {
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
      };

      if (!res.ok || !json.ok || !json.exam) {
        setFatalError(json.error || 'Tidak dapat memuat pratinjau ujian. Pastikan Anda login sebagai Guru/Admin.');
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
    } catch {
      setFatalError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }, [examId]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadPreview();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadPreview]);

  // Simulated countdown timer
  useEffect(() => {
    if (loading || fatalError || questions.length === 0) return;
    const t = window.setInterval(() => {
      setRemainingSec((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [loading, fatalError, questions.length]);

  function handleResetSimulation() {
    setAnswers({});
    setFlags({});
    setCanvasDataUrls({});
    setCurrentIdx(0);
    setRemainingSec(durationMinutes * 60);
    setSimResultOpen(false);
  }

  function handleBackToPortal() {
    if (window.opener) {
      window.close();
      return;
    }
    router.push(`/portal/cbt/bank-soal?exam_id=${encodeURIComponent(examId)}`);
  }

  function saveSimAnswer(questionId: string, answerJson: Record<string, unknown>, isFlagged?: boolean) {
    setAnswers((prev) => ({ ...prev, [questionId]: answerJson }));
    if (typeof isFlagged === 'boolean') {
      setFlags((prev) => ({ ...prev, [questionId]: isFlagged }));
    }
  }

  const currentQ = questions[currentIdx] || null;
  const currentAns = useMemo(
    () => (currentQ ? answers[currentQ.id] || {} : {}),
    [currentQ, answers]
  );

  function isQuestionAnswered(q: PreviewQuestion): boolean {
    const a = answers[q.id];
    if (!a) return false;
    if (q.question_type === 'PG') return Boolean(a.selectedOptionId);
    if (q.question_type === 'PG_KOMPLEKS')
      return Array.isArray(a.selectedOptionIds) && a.selectedOptionIds.length > 0;
    if (q.question_type === 'BENAR_SALAH')
      return Boolean(a.statements && Object.keys(a.statements as Record<string, unknown>).length > 0);
    if (q.question_type === 'MENJODOHKAN')
      return Boolean(a.pairs && Object.keys(a.pairs as Record<string, unknown>).length > 0);
    if (q.question_type === 'ISIAN_SINGKAT') {
      const blanks = extractClozeBlanksFromOptions(q.options_json);
      if (blanks.length > 0) {
        const bMap = (a.blanks || {}) as Record<string, unknown>;
        return Object.values(bMap).some((v) => Boolean(String(v || '').trim()));
      }
      return Boolean(String(a.text || '').trim());
    }
    if (q.question_type === 'ESAI')
      return Boolean(String(a.text || '').trim()) || Boolean(canvasDataUrls[q.id]);
    return false;
  }

  const answeredCount = questions.filter((q) => isQuestionAnswered(q)).length;

  const currentTextQualityIssue = useMemo(() => {
    if (!currentQ) return null;
    if (currentQ.question_type === 'ISIAN_SINGKAT') {
      const blanks = extractClozeBlanksFromOptions(currentQ.options_json);
      if (blanks.length > 0) {
        const bMap = (currentAns.blanks || {}) as Record<string, string>;
        for (let i = 0; i < blanks.length; i += 1) {
          const b = blanks[i];
          const val = String(bMap[b.id] || '').trim();
          if (!val) continue;
          const res = validateStudentTextQuality({
            text: val,
            questionType: 'ISIAN_SINGKAT',
            subjectName,
          });
          if (!res.valid) return `${b.label || `Isian ${i + 1}`}: ${res.reason}`;
        }
        return null;
      }
      const txt = String(currentAns.text || '').trim();
      if (!txt) return null;
      const res = validateStudentTextQuality({
        text: txt,
        questionType: 'ISIAN_SINGKAT',
        subjectName,
      });
      return res.valid ? null : res.reason;
    }
    if (currentQ.question_type === 'ESAI') {
      const txt = String(currentAns.text || '').trim();
      if (!txt) return null;
      const res = validateStudentTextQuality({
        text: txt,
        questionType: 'ESAI',
        subjectName,
      });
      return res.valid ? null : res.reason;
    }
    return null;
  }, [currentQ, currentAns, subjectName]);

  // Hitung ringkasan skor simulasi (hanya lokal di browser, tidak disimpan ke DB)
  const simulationSummary = useMemo(() => {
    let earnedWeight = 0;
    let totalObjWeight = 0;
    let totalAllWeight = 0;
    let correctObjCount = 0;
    let totalObjCount = 0;
    let essayCount = 0;

    for (const q of questions) {
      const w = Number(q.weight) || 1;
      totalAllWeight += w;
      const res = gradeQuestionAnswer({
        questionType: q.question_type,
        weight: w,
        answerKey: q.answer_key_json || {},
        studentAnswer: answers[q.id] || null,
      });
      if (res.needsManualGrading) {
        essayCount += 1;
      } else {
        totalObjCount += 1;
        totalObjWeight += w;
        earnedWeight += res.scoreAwarded;
        if (res.isCorrect) correctObjCount += 1;
      }
    }

    const scaledScore =
      totalAllWeight > 0 ? Number(Math.min(100, (earnedWeight / totalAllWeight) * 100).toFixed(2)) : 0;
    return {
      earnedWeight: Number(earnedWeight.toFixed(2)),
      totalObjWeight: Number(totalObjWeight.toFixed(2)),
      totalAllWeight: Number(totalAllWeight.toFixed(2)),
      correctObjCount,
      totalObjCount,
      essayCount,
      scaledScore,
    };
  }, [questions, answers]);

  // Essay Canvas drawing handlers
  function startDraw(x: number, y: number) {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawingRef.current = true;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
  }
  function moveDraw(x: number, y: number) {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  function endDraw() {
    drawingRef.current = false;
  }
  function saveCanvas(qId: string) {
    if (!canvasRef.current) return;
    const dataUrl = canvasRef.current.toDataURL('image/png');
    setCanvasDataUrls((prev) => ({ ...prev, [qId]: dataUrl }));
    setShowCanvasFor(null);
  }
  function clearCanvas() {
    const c = canvasRef.current;
    if (!c) return;
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-600" />
        <p className="text-xs font-semibold">Menyiapkan pratinjau tampilan ujian siswa...</p>
      </div>
    );
  }

  if (fatalError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
        <div className="bg-white rounded-3xl border border-rose-200 shadow-sm max-w-md w-full p-6 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h1 className="text-base font-extrabold text-slate-900">Gagal Membuka Pratinjau</h1>
          <p className="text-xs text-slate-600 leading-relaxed">{fatalError}</p>
          <button
            type="button"
            onClick={handleBackToPortal}
            className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
          >
            Kembali ke Portal CBT
          </button>
        </div>
      </div>
    );
  }

  if (questions.length === 0) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm max-w-md w-full p-6 text-center space-y-4">
          <h1 className="text-base font-extrabold text-slate-900">{examTitle}</h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            Jadwal ujian ini belum memiliki butir soal. Tambahkan soal terlebih dahulu di menu Bank Soal.
          </p>
          <button
            type="button"
            onClick={handleBackToPortal}
            className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold"
          >
            Kembali ke Bank Soal
          </button>
        </div>
      </div>
    );
  }

  const currentPgkIssue =
    currentQ?.question_type === 'PG_KOMPLEKS' && Array.isArray(currentQ.options_json)
      ? validatePgkSelection(
          Array.isArray(currentAns.selectedOptionIds)
            ? (currentAns.selectedOptionIds as string[])
            : [],
          currentQ.options_json.length
        ).reason
      : null;

  return (
    <div
      className={`min-h-screen ${
        sepiaMode ? 'bg-[#f4ebd4]' : examTheme.pageBg
      } flex flex-col transition-colors`}
    >
      {/* Top Preview Mode Banner (Teacher/Admin Only) */}
      <div className="bg-amber-400 text-slate-950 px-4 py-2 border-b border-amber-500/40">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-extrabold">
            <span className="px-2 py-0.5 rounded-md bg-slate-950 text-amber-300 text-[10px] tracking-wide uppercase">
              Mode Pratinjau
            </span>
            <span>Simulasi Tampilan Ujian Siswa — jawaban tidak disimpan ke database</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={previewThemeId}
              onChange={(e) => setPreviewThemeId(e.target.value)}
              aria-label="Simulasi warna tema peserta"
              className="min-h-[32px] px-2 py-1 rounded-lg bg-white/95 border border-amber-600/30 text-slate-900 text-[11px] font-bold"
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
              onClick={() => setShowAnswerKey((v) => !v)}
              className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 border transition ${
                showAnswerKey
                  ? 'bg-emerald-800 border-emerald-900 text-white'
                  : 'bg-white/90 border-amber-600/30 text-slate-900 hover:bg-white'
              }`}
            >
              {showAnswerKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showAnswerKey ? 'Sembunyikan Kunci' : 'Tampilkan Kunci Jawaban'}
            </button>
            <button
              type="button"
              onClick={handleResetSimulation}
              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-white/90 hover:bg-white border border-amber-600/30 text-slate-900 text-[11px] font-bold inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Simulasi
            </button>
            <button
              type="button"
              onClick={handleBackToPortal}
              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Kembali
            </button>
          </div>
        </div>
      </div>

      {/* Sticky Exam Header (Identik dengan tampilan siswa) */}
      <header className={`sticky top-0 z-30 ${examTheme.headerBg} text-white px-3 sm:px-4 py-2.5 sm:py-3 shadow-sm`}>
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-extrabold truncate">
              {examTitle}
              {subjectName ? ` — ${subjectName}` : ''}
            </p>
            <p className={`text-[11px] ${examTheme.headerSubText}`}>
              Soal {currentIdx + 1} dari {questions.length} · Dijawab {answeredCount}/{questions.length} · Simulasi Lokal
            </p>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 flex-wrap justify-end">
            {/* Kontrol Aksesibilitas: Ukuran Font A- / A+ & Mode Sepia */}
            <div className="inline-flex items-center rounded-xl bg-white/15 border border-white/20 overflow-hidden">
              <button
                type="button"
                disabled={fontLevel <= 0}
                onClick={() => changeFontLevel(-1)}
                className="px-2 py-1.5 text-[11px] font-extrabold text-white hover:bg-white/15 disabled:opacity-35 transition"
                title="Perkecil ukuran huruf"
              >
                A-
              </button>
              <button
                type="button"
                disabled={fontLevel >= FONT_SIZE_CLASSES.length - 1}
                onClick={() => changeFontLevel(1)}
                className="px-2 py-1.5 text-[11px] font-extrabold text-white hover:bg-white/15 border-l border-white/20 disabled:opacity-35 transition"
                title="Perbesar ukuran huruf"
              >
                A+
              </button>
            </div>
            <button
              type="button"
              onClick={toggleSepiaMode}
              className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 border transition ${
                sepiaMode
                  ? 'bg-amber-300 border-amber-200 text-amber-950'
                  : 'bg-white/15 border-white/20 text-white hover:bg-white/25'
              }`}
              title="Mode nyaman mata (Sepia)"
            >
              <SunMedium className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Sepia</span>
            </button>
            <div
              className={`px-3 py-1.5 rounded-xl font-mono text-sm font-extrabold inline-flex items-center gap-1.5 ${
                remainingSec < 300 ? 'bg-rose-600 animate-pulse' : 'bg-white/15'
              }`}
              title="Timer simulasi sesuai durasi ujian"
            >
              <Clock className="w-4 h-4" />
              {formatTimer(remainingSec)}
            </div>
            <button
              type="button"
              onClick={() => setNavOpen((v) => !v)}
              aria-expanded={navOpen}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                navOpen ? 'bg-white text-slate-900' : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
              title="Tampilkan / Sembunyikan Daftar Soal"
            >
              <LayoutGrid className="w-4 h-4" />
              <span className="hidden sm:inline">Daftar Soal</span>
            </button>
            <button
              type="button"
              onClick={() => setSimResultOpen(true)}
              className="px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" /> Cek Skor Simulasi
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className={`max-w-6xl w-full mx-auto p-3 sm:p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 flex-1 min-w-0 ${sepiaMode ? 'bg-[#f4ebd4]' : ''}`}>
        {/* Question Card */}
        <div
          className={`${
            navOpen ? 'lg:col-span-9' : 'lg:col-span-12 max-w-4xl mx-auto w-full'
          } ${
            sepiaMode ? 'bg-[#fbf6ea] border-[#e4d7ba]' : 'bg-white border-slate-200'
          } min-w-0 rounded-2xl border ${examTheme.cardTopBorder} p-4 sm:p-6 flex flex-col justify-between gap-6 shadow-xs transition-colors`}
        >
          {currentQ && (
            <div className="space-y-4 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={`px-2.5 py-1 rounded-lg ${examTheme.badgeBg} text-xs font-extrabold`}>
                    Nomor {currentIdx + 1}
                  </span>
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-bold">
                    {CBT_QUESTION_TYPE_LABELS[currentQ.question_type]}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-slate-500 text-[10px] font-semibold">
                    Bobot: {currentQ.weight}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const nextFlag = !flags[currentQ.id];
                    setFlags((prev) => ({ ...prev, [currentQ.id]: nextFlag }));
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                    flags[currentQ.id]
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Flag className="w-3.5 h-3.5" />
                  Ragu-ragu
                </button>
              </div>

              {/* Stem (untuk Cloze Test multi-isian, stem dirender bersama kotak isian inline oleh CbtClozeRenderer) */}
              {!(
                currentQ.question_type === 'ISIAN_SINGKAT' &&
                extractClozeBlanksFromOptions(currentQ.options_json).length > 0
              ) && (
                <div
                  className={`prose max-w-none text-slate-900 leading-relaxed ${FONT_SIZE_CLASSES[fontLevel]}`}
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(currentQ.content_html, 'block', {
                      proxyExternalMedia: true,
                    }),
                  }}
                />
              )}

              {/* Media Image + Zoom */}
              {currentQ.media_url && (
                <div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={resolveCbtMediaUrl(currentQ.media_url, 'IMAGE')}
                    alt="Gambar soal"
                    onClick={() => {
                      setZoomImg(resolveCbtMediaUrl(currentQ.media_url, 'IMAGE'));
                      setZoomScale(1);
                    }}
                    className="max-h-72 rounded-xl border border-slate-200 object-contain cursor-zoom-in"
                  />
                  <p className="text-[10px] text-slate-400 mt-1">Klik gambar untuk memperbesar</p>
                </div>
              )}

              {/* Audio Player */}
              {currentQ.audio_url && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <audio
                    controls
                    preload="metadata"
                    src={resolveCbtMediaUrl(currentQ.audio_url, 'AUDIO')}
                    className="w-full"
                  />
                </div>
              )}

              {/* Answer Input per Type */}
              {currentQ.question_type === 'PG' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-2.5 pt-2">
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
                        role="button"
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
                          className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${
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
                                className={`prose max-w-none flex-1 ${FONT_SIZE_CLASSES[fontLevel]}`}
                                dangerouslySetInnerHTML={{
                                  __html: prepareRichTextHtmlForRender(opt.text, 'inline', {
                                    proxyExternalMedia: true,
                                  }),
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
                                setZoomImg(resolveCbtMediaUrl(opt.imageUrl, 'IMAGE') || null);
                                setZoomScale(1);
                              }}
                              className="max-h-40 rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                            />
                          )}
                          {opt.audioUrl && (
                            <div onClick={(e) => e.stopPropagation()}>
                              <audio
                                controls
                                preload="metadata"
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

              {currentQ.question_type === 'PG_KOMPLEKS' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-2.5 pt-2">
                  <p className="text-xs text-slate-600">
                    Pilih <strong>minimal 2 jawaban</strong> yang benar (tidak diperbolehkan memilih hanya 1 opsi atau semua opsi):
                  </p>
                  {currentPgkIssue && (
                    <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{currentPgkIssue}</span>
                    </div>
                  )}
                  {(
                    currentQ.options_json as Array<{
                      id: string;
                      text: string;
                      imageUrl?: string | null;
                      audioUrl?: string | null;
                    }>
                  ).map((opt) => {
                    const chosenList = Array.isArray(currentAns.selectedOptionIds)
                      ? (currentAns.selectedOptionIds as string[])
                      : [];
                    const checked = chosenList.includes(opt.id);
                    const keyIds = Array.isArray(currentQ.answer_key_json?.correctOptionIds)
                      ? (currentQ.answer_key_json.correctOptionIds as string[]).map((s) => s.toUpperCase())
                      : [];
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
                              ? [...chosenList, opt.id]
                              : chosenList.filter((x) => x !== opt.id);
                            saveSimAnswer(currentQ.id, { selectedOptionIds: next });
                          }}
                          className="mt-1 rounded text-emerald-600 shrink-0"
                        />
                        <div className="flex-1 min-w-0 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            {opt.text && (
                              <div
                                className={`prose max-w-none flex-1 ${FONT_SIZE_CLASSES[fontLevel]}`}
                                dangerouslySetInnerHTML={{
                                  __html: prepareRichTextHtmlForRender(opt.text, 'inline', {
                                    proxyExternalMedia: true,
                                  }),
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
                                setZoomImg(resolveCbtMediaUrl(opt.imageUrl, 'IMAGE') || null);
                                setZoomScale(1);
                              }}
                              className="max-h-40 rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                            />
                          )}
                          {opt.audioUrl && (
                            <div onClick={(e) => e.preventDefault()}>
                              <audio
                                controls
                                preload="metadata"
                                src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                                className="w-full max-w-sm h-8"
                              />
                            </div>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}

              {currentQ.question_type === 'BENAR_SALAH' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-2.5 pt-2">
                  <CbtTrueFalseTable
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
                      setZoomImg(url || null);
                      setZoomScale(1);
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
                        {(
                          currentQ.options_json as Array<{ id: string }>
                        ).map((st, idx) => {
                          const keyMap = (currentQ.answer_key_json?.statements ||
                            {}) as Record<string, boolean>;
                          const kv = keyMap[st.id];
                          return (
                            <span
                              key={st.id}
                              className="px-2 py-0.5 rounded-md bg-white border border-amber-300 font-semibold"
                            >
                              #{idx + 1}: {typeof kv === 'boolean' ? (kv ? 'Benar' : 'Salah') : '—'}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {currentQ.question_type === 'MENJODOHKAN' && Array.isArray(currentQ.options_json) && (
                <div className="space-y-3 pt-2">
                  <CbtMatchingBoard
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
                      setZoomImg(url || null);
                      setZoomScale(1);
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
                        {(
                          currentQ.options_json as Array<{
                            id: string;
                            left: string;
                            right: string;
                            isDistractor?: boolean;
                          }>
                        )
                          .filter((p) => !p.isDistractor)
                          .map((p, idx) => {
                            const keyPairs = (currentQ.answer_key_json?.pairs ||
                              {}) as Record<string, string>;
                            return (
                              <li key={p.id} className="flex flex-wrap items-baseline gap-1">
                                <strong>{idx + 1}.</strong>
                                <span
                                  className="prose prose-xs max-w-none font-bold [&_p]:inline [&_p]:m-0"
                                  dangerouslySetInnerHTML={{
                                    __html: prepareRichTextHtmlForRender(p.left || '', 'inline'),
                                  }}
                                />
                                <span>→</span>
                                <span
                                  className="prose prose-xs max-w-none [&_p]:inline [&_p]:m-0"
                                  dangerouslySetInnerHTML={{
                                    __html: prepareRichTextHtmlForRender(
                                      keyPairs[p.id] || p.right || '',
                                      'inline'
                                    ),
                                  }}
                                />
                              </li>
                            );
                          })}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {currentQ.question_type === 'ISIAN_SINGKAT' && (() => {
                const clozeBlanks = extractClozeBlanksFromOptions(currentQ.options_json);
                if (clozeBlanks.length > 0) {
                  const blankValues = (currentAns.blanks || {}) as Record<string, string>;
                  const answerKeyBlanks = Array.isArray(currentQ.answer_key_json?.blanks)
                    ? (currentQ.answer_key_json.blanks as ClozeBlankKeyDef[])
                    : [];
                  return (
                    <div className="pt-1 space-y-3">
                      <CbtClozeRenderer
                        contentHtml={currentQ.content_html}
                        blanks={clozeBlanks}
                        values={blankValues}
                        isMobileViewport={isMobileViewport}
                        activeMobileBlankId={mobileKbdOpen ? activeMobileBlank?.id ?? clozeBlanks[0]?.id : null}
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
                          if (!activeMobileBlank && clozeBlanks[0]) {
                            setActiveMobileBlank(clozeBlanks[0]);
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
                    </div>
                  );
                }
                return (
                  <div className="pt-2 space-y-2">
                    <input
                      type="text"
                      readOnly={isMobileViewport}
                      inputMode={isMobileViewport ? 'none' : 'text'}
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
                      className={`w-full min-h-[44px] rounded-xl border px-3.5 py-2 text-sm ${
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
                          {(Array.isArray(currentQ.answer_key_json?.acceptedAnswers)
                            ? (currentQ.answer_key_json.acceptedAnswers as string[])
                            : []
                          ).map((ans, idx) => (
                            <span
                              key={idx}
                              className="px-2 py-0.5 rounded-md bg-white border border-amber-300 font-semibold"
                              dangerouslySetInnerHTML={{
                                __html: prepareRichTextHtmlForRender(ans, 'inline'),
                              }}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {currentQ.question_type === 'ESAI' && (
                <div className="space-y-2.5 pt-2">
                  {/* Keyboard Simbol Matematika (Desktop) */}
                  <div className="hidden md:flex flex-wrap gap-1 p-2 rounded-xl bg-slate-50 border border-slate-200">
                    {MATH_SYMBOLS.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        onClick={() => {
                          const nextText = `${String(currentAns.text || '')}${sym}`;
                          saveSimAnswer(currentQ.id, { text: nextText });
                        }}
                        className="w-7 h-7 rounded-lg bg-white border border-slate-200 hover:border-emerald-400 text-xs font-bold text-slate-700"
                      >
                        {sym}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={5}
                    readOnly={isMobileViewport}
                    inputMode={isMobileViewport ? 'none' : 'text'}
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
                    className={`w-full rounded-xl border px-3.5 py-2.5 text-sm ${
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
                    <span>
                      Panjang karakter: <strong>{String(currentAns.text || '').length}</strong>
                      {currentQ.essay_min_chars > 0 && ` (Minimal ${currentQ.essay_min_chars} karakter)`}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <CbtMobileKeyboardButton
                        active={mobileKbdOpen}
                        onClick={() => setMobileKbdOpen((v) => !v)}
                      />
                      {enableEssayCanvas && (
                        <button
                          type="button"
                          onClick={() => setShowCanvasFor(currentQ.id)}
                          className="px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 font-semibold inline-flex items-center gap-1"
                        >
                          <PenTool className="w-3.5 h-3.5" />
                          {canvasDataUrls[currentQ.id] ? 'Ubah Corek-corek Kanvas' : 'Buka Kanvas Tulisan Tangan'}
                        </button>
                      )}
                    </div>
                  </div>
                  {canvasDataUrls[currentQ.id] && (
                    <div className="p-2 rounded-xl border border-slate-200 bg-slate-50 inline-block">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={canvasDataUrls[currentQ.id]}
                        alt="Jawaban kanvas"
                        className="max-h-36 object-contain"
                      />
                    </div>
                  )}
                  {showAnswerKey && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1.5">
                      <p className="font-bold inline-flex items-center gap-1">
                        <KeyRound className="w-3.5 h-3.5" /> Rubrik / Pedoman Penskoran Esai:
                      </p>
                      {currentQ.essay_rubric ? (
                        <div
                          className="prose prose-xs max-w-none text-amber-950"
                          dangerouslySetInnerHTML={{
                            __html: prepareRichTextHtmlForRender(currentQ.essay_rubric, 'block'),
                          }}
                        />
                      ) : (
                        <p className="italic text-amber-800/80">Belum ada rubrik penskoran yang diisi.</p>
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
              onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" /> Sebelumnya
            </button>
            {currentIdx < questions.length - 1 ? (
              <button
                type="button"
                onClick={() => setCurrentIdx((i) => Math.min(questions.length - 1, i + 1))}
                className={`min-h-[40px] px-4 py-2 rounded-xl ${examTheme.primaryBtn} text-xs font-bold inline-flex items-center gap-1.5`}
              >
                Berikutnya <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setSimResultOpen(true)}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" /> Lihat Ringkasan Simulasi
              </button>
            )}
          </div>
        </div>

        {/* Question Number Navigator (Toggleable di Desktop & Mobile) */}
        {navOpen && (
          <aside className="fixed inset-0 z-40 bg-slate-900/50 p-4 flex justify-end lg:static lg:bg-transparent lg:p-0 lg:col-span-3">
            <div
              className={`bg-white rounded-2xl border border-slate-200 ${examTheme.cardTopBorder} p-4 w-72 lg:w-full max-h-[85vh] overflow-y-auto space-y-3 shadow-xs`}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-extrabold text-slate-900">Daftar Nomor Soal</h2>
                <button
                  type="button"
                  onClick={() => setNavOpen(false)}
                  className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                  title="Tutup Daftar Soal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {questions.map((q, idx) => {
                  const isCur = idx === currentIdx;
                  const answered = isQuestionAnswered(q);
                  const flagged = Boolean(flags[q.id]);
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => {
                        setCurrentIdx(idx);
                        if (window.innerWidth < 1024) setNavOpen(false);
                      }}
                      className={`h-9 rounded-lg text-xs font-bold transition border ${
                        isCur
                          ? 'bg-blue-600 border-blue-700 text-white ring-2 ring-blue-300'
                          : flagged
                          ? 'bg-amber-400 border-amber-500 text-slate-950'
                          : answered
                          ? 'bg-emerald-500 border-emerald-600 text-white'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
              <div className="pt-2 border-t border-slate-100 text-[10px] text-slate-600 space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded bg-blue-600 ring-1 ring-blue-300 shrink-0" /> Sedang dibuka
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded bg-emerald-500 shrink-0" /> Sudah diisi
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded bg-amber-400 shrink-0" /> Ragu-ragu
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded bg-white border border-slate-300 shrink-0" /> Belum diisi
                </div>
              </div>
            </div>
          </aside>
        )}
      </main>

      {/* Modal Ringkasan Simulasi */}
      {simResultOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Ringkasan Simulasi Pratinjau</h3>
                <p className="text-[11px] text-slate-500">Hanya simulasi lokal — tidak tercatat sebagai nilai siswa.</p>
              </div>
              <button type="button" onClick={() => setSimResultOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-center">
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                <p className="text-[11px] font-semibold text-emerald-800">Skor Otomatis</p>
                <p className="text-2xl font-extrabold text-emerald-700 mt-0.5">{simulationSummary.scaledScore}</p>
                <p className="text-[10px] text-emerald-700/80">KKM: {kkm}</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <p className="text-[11px] font-semibold text-slate-600">Soal Objektif Benar</p>
                <p className="text-2xl font-extrabold text-slate-900 mt-0.5">
                  {simulationSummary.correctObjCount}/{simulationSummary.totalObjCount}
                </p>
                <p className="text-[10px] text-slate-500">
                  Bobot: {simulationSummary.earnedWeight}/{simulationSummary.totalAllWeight}
                </p>
              </div>
            </div>
            {simulationSummary.essayCount > 0 && (
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
                Terdapat <strong>{simulationSummary.essayCount} soal Esai</strong> yang dinilai secara manual oleh guru pada ujian sesungguhnya.
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={handleResetSimulation}
                className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Ulangi Simulasi
              </button>
              <button
                type="button"
                onClick={() => setSimResultOpen(false)}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
              >
                Lanjut Periksa Soal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Zoom Gambar */}
      {zoomImg && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 flex flex-col items-center justify-center p-4 gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setZoomScale((s) => Math.max(0.5, s - 0.25))}
              className="p-2 rounded-xl bg-white/15 text-white hover:bg-white/25"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoomScale((s) => Math.min(3, s + 0.25))}
              className="p-2 rounded-xl bg-white/15 text-white hover:bg-white/25"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setZoomImg(null)}
              className="p-2 rounded-xl bg-rose-600 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="overflow-auto max-w-full max-h-[80vh] rounded-xl bg-white p-2">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={zoomImg}
              alt="Zoom soal"
              style={{ transform: `scale(${zoomScale})`, transformOrigin: 'top left' }}
            />
          </div>
        </div>
      )}

      {/* Modal Kanvas Esai */}
      {showCanvasFor && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Kanvas Tulisan Tangan / Rumus</h3>
              <button type="button" onClick={() => setShowCanvasFor(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <canvas
              ref={canvasRef}
              width={520}
              height={260}
              onMouseDown={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                startDraw(e.clientX - r.left, e.clientY - r.top);
              }}
              onMouseMove={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                moveDraw(e.clientX - r.left, e.clientY - r.top);
              }}
              onMouseUp={endDraw}
              onMouseLeave={endDraw}
              onTouchStart={(e) => {
                const t = e.touches[0];
                const r = e.currentTarget.getBoundingClientRect();
                startDraw(t.clientX - r.left, t.clientY - r.top);
              }}
              onTouchMove={(e) => {
                const t = e.touches[0];
                const r = e.currentTarget.getBoundingClientRect();
                moveDraw(t.clientX - r.left, t.clientY - r.top);
              }}
              onTouchEnd={endDraw}
              className="w-full border border-slate-300 rounded-xl bg-white touch-none cursor-crosshair"
            />
            <div className="flex justify-between">
              <button
                type="button"
                onClick={clearCanvas}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 inline-flex items-center gap-1"
              >
                <Eraser className="w-3.5 h-3.5" /> Bersihkan
              </button>
              <button
                type="button"
                onClick={() => saveCanvas(showCanvasFor)}
                className="px-4 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                Simpan Kanvas
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Keyboard Custom Mobile (React Portal Draggable) */}
      {currentQ &&
        (currentQ.question_type === 'ISIAN_SINGKAT' || currentQ.question_type === 'ESAI') &&
        (() => {
          const clozeBlanks =
            currentQ.question_type === 'ISIAN_SINGKAT'
              ? extractClozeBlanksFromOptions(currentQ.options_json)
              : [];
          const targetBlank =
            clozeBlanks.length > 0
              ? clozeBlanks.find((b) => b.id === activeMobileBlank?.id) || clozeBlanks[0]
              : null;
          const blankValues = (currentAns.blanks || {}) as Record<string, string>;
          const kbdValue = targetBlank ? blankValues[targetBlank.id] || '' : String(currentAns.text || '');
          const kbdTitle = targetBlank
            ? `${targetBlank.label} — Soal #${currentIdx + 1}`
            : `${currentQ.question_type === 'ESAI' ? 'Esai' : 'Isian Singkat'} — Soal #${currentIdx + 1}`;
          return (
            <CbtMobileKeyboardDrawer
              open={isMobileViewport && mobileKbdOpen}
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
