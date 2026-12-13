'use client';

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertTriangle,
  Eraser,
  KeyRound,
  Loader2,
  Lock,
  Maximize2,
  RotateCcw,
  ShieldAlert,
  Smartphone,
  Trash2,
  WifiOff,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CbtStudentAvatar } from '@/components/cbt/cbt-student-avatar';
import { CodeBoxInput } from '@/components/ui/code-box-input';
import {
  CBT_QUESTION_TYPE_LABELS,
  type CbtAttemptSectionState,
  type CbtQuestionType,
  type CbtTimingMode,
} from '@/lib/cbt/types';
import {
  computeExamProgress,
  filterNavigatorIndices,
  formatTimer,
  isQuestionAnswered,
  type ExamDialogState,
  type ExamQuestion,
  type NavigatorFilter,
} from '@/lib/cbt/exam-runner-helpers';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { useCbtBodyScrollLock } from '@/lib/cbt/modal-scroll-lock';
import { CbtDialogModal } from '@/components/cbt/cbt-dialog-modal';

/* ========================================================================== *
 * 1. Modal Zoom Gambar (z-50)
 * ========================================================================== */

function ZoomModalBody({
  imageUrl,
  onClose,
}: {
  imageUrl: string;
  onClose: () => void;
}) {
  const [zoomScale, setZoomScale] = useState(1);
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useFocusTrap(dialogRef, true);
  useCbtBodyScrollLock(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const zoomPct = Math.round(zoomScale * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-3 sm:p-4 gap-3"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[95vw] max-h-[92dvh] flex flex-col items-center gap-3"
      >
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl bg-slate-900/90 border border-white/15 px-3 py-2 shadow-lg shrink-0">
          <span id={titleId} className="sr-only">
            Pratinjau Gambar Soal
          </span>
          <button
            type="button"
            disabled={zoomScale <= 0.5}
            onClick={() => setZoomScale((s) => Math.max(0.5, Number((s - 0.25).toFixed(2))))}
            aria-label="Perkecil gambar"
            className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-35 inline-flex items-center justify-center"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoomScale(1)}
            aria-label="Reset ukuran gambar ke 100 persen"
            className="min-h-[40px] px-3 rounded-xl bg-white/10 text-white hover:bg-white/20 text-xs font-extrabold font-mono tabular-nums inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {zoomPct}%
          </button>
          <button
            type="button"
            disabled={zoomScale >= 3}
            onClick={() => setZoomScale((s) => Math.min(3, Number((s + 0.25).toFixed(2))))}
            aria-label="Perbesar gambar"
            className="min-h-[40px] min-w-[40px] px-2.5 rounded-xl bg-white/10 text-white hover:bg-white/20 disabled:opacity-35 inline-flex items-center justify-center"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau gambar"
            className="min-h-[40px] min-w-[40px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1"
          >
            <X className="w-4 h-4" />
            <span className="hidden sm:inline">Tutup</span>
          </button>
        </div>

        <div className="w-full max-w-[95vw] max-h-[80dvh] overflow-auto rounded-2xl bg-white p-2 sm:p-3 shadow-2xl flex items-start justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt="Pratinjau gambar soal"
            style={
              zoomScale === 1
                ? undefined
                : { width: `${zoomPct}%`, maxWidth: 'none', height: 'auto' }
            }
            className={
              zoomScale === 1
                ? 'max-w-full max-h-[74dvh] w-auto object-contain rounded-lg select-none'
                : 'rounded-lg select-none'
            }
          />
        </div>
      </div>
    </div>
  );
}

export function CbtExamZoomModal({
  imageUrl,
  onClose,
}: {
  imageUrl: string | null;
  onClose: () => void;
}) {
  if (!imageUrl) return null;
  return <ZoomModalBody key={imageUrl} imageUrl={imageUrl} onClose={onClose} />;
}

/* ========================================================================== *
 * 2. Modal Kanvas Esai (z-50)
 * ========================================================================== */

const CANVAS_WIDTH = 640;
const CANVAS_HEIGHT = 320;

function CanvasModalBody({
  questionId,
  initialDataUrl,
  saving = false,
  onSave,
  onClose,
}: {
  questionId: string;
  initialDataUrl: string | null;
  saving?: boolean;
  onSave: (questionId: string, dataUrl: string | null) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const [hasInk, setHasInk] = useState(Boolean(initialDataUrl));
  const titleId = useId();

  useFocusTrap(dialogRef, true);
  useCbtBodyScrollLock(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, saving]);

  const paintWhiteBackground = useCallback((ctx: CanvasRenderingContext2D) => {
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);
    ctx.restore();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    paintWhiteBackground(ctx);
    if (!initialDataUrl) return;

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      paintWhiteBackground(ctx);
      const scale = Math.min(
        CANVAS_WIDTH / Math.max(1, img.naturalWidth || CANVAS_WIDTH),
        CANVAS_HEIGHT / Math.max(1, img.naturalHeight || CANVAS_HEIGHT)
      );
      const drawW = (img.naturalWidth || CANVAS_WIDTH) * scale;
      const drawH = (img.naturalHeight || CANVAS_HEIGHT) * scale;
      const offsetX = (CANVAS_WIDTH - drawW) / 2;
      const offsetY = (CANVAS_HEIGHT - drawH) / 2;
      ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
      setHasInk(true);
    };
    img.src = initialDataUrl;
    return () => {
      cancelled = true;
    };
  }, [initialDataUrl, paintWhiteBackground]);

  function getCanvasCoords(e: ReactPointerEvent<HTMLCanvasElement>) {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function handlePointerDown(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore if unsupported
    }
    const { x, y } = getCanvasCoords(e);
    drawingRef.current = true;
    activePointerIdRef.current = e.pointerId;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 0.01, y + 0.01);
    ctx.stroke();
    setHasInk(true);
  }

  function handlePointerMove(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
      return;
    }
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    e.preventDefault();
    const { x, y } = getCanvasCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  }

  function handlePointerUp(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
      return;
    }
    drawingRef.current = false;
    activePointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }

  function handleClear() {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    paintWhiteBackground(ctx);
    setHasInk(false);
  }

  function handleSave() {
    if (saving) return;
    if (!hasInk || !canvasRef.current) {
      onSave(questionId, null);
      onClose();
      return;
    }
    const dataUrl = canvasRef.current.toDataURL('image/png');
    onSave(questionId, dataUrl);
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={() => {
        if (!saving) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="shrink-0 flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
          <div>
            <h3 id={titleId} className="text-sm font-extrabold text-slate-900">
              Kanvas Tulisan Tangan / Rumus
            </h3>
            <p className="text-[11px] text-slate-500">
              Gunakan jari, stylus, atau mouse untuk menggambar langkah penyelesaian.
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup kanvas"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4 bg-slate-50/70 flex items-center justify-center">
          <canvas
            ref={canvasRef}
            width={CANVAS_WIDTH}
            height={CANVAS_HEIGHT}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            className="w-full aspect-[2/1] max-h-[52dvh] border border-slate-300 rounded-xl bg-white touch-none cursor-crosshair shadow-2xs"
          />
        </div>

        <div className="shrink-0 px-4 py-3 border-t border-slate-100 bg-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={handleClear}
              aria-label="Bersihkan gambar di kanvas"
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <Eraser className="w-3.5 h-3.5" /> Bersihkan
            </button>
            {initialDataUrl && (
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  onSave(questionId, null);
                  onClose();
                }}
                aria-label="Hapus lampiran kanvas tersimpan"
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" /> Hapus Kanvas
              </button>
            )}
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
          >
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Simpan Kanvas
          </button>
        </div>
      </div>
    </div>
  );
}

export function CbtExamCanvasModal(props: {
  questionId: string | null;
  initialDataUrl: string | null;
  saving?: boolean;
  onSave: (questionId: string, dataUrl: string | null) => void;
  onClose: () => void;
}) {
  if (!props.questionId) return null;
  return (
    <CanvasModalBody
      key={`${props.questionId}:${props.initialDataUrl || ''}`}
      questionId={props.questionId}
      initialDataUrl={props.initialDataUrl}
      saving={props.saving}
      onSave={props.onSave}
      onClose={props.onClose}
    />
  );
}

/* ========================================================================== *
 * 3. Navigator Daftar Soal Responsif (z-40 Mobile Drawer / Sticky Desktop)
 * ========================================================================== */

export function CbtExamNavigatorDrawer({
  open,
  isDesktop,
  questions,
  currentIdx,
  timingMode,
  sectionState,
  answers,
  flags,
  canvasDataUrls,
  themeCardTopBorder,
  onSelectQuestion,
  onClose,
}: {
  open: boolean;
  isDesktop: boolean;
  questions: readonly ExamQuestion[];
  currentIdx: number;
  timingMode: CbtTimingMode;
  sectionState: CbtAttemptSectionState | null;
  answers: Record<string, Record<string, unknown>>;
  flags: Record<string, boolean>;
  canvasDataUrls: Record<string, string>;
  themeCardTopBorder: string;
  onSelectQuestion: (idx: number) => void;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<NavigatorFilter>('ALL');
  const drawerRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const isMobileModal = open && !isDesktop;

  useFocusTrap(drawerRef, isMobileModal);
  useCbtBodyScrollLock(isMobileModal);

  useEffect(() => {
    if (!isMobileModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isMobileModal, onClose]);

  const progress = useMemo(
    () => computeExamProgress(questions, answers, flags, canvasDataUrls),
    [questions, answers, flags, canvasDataUrls]
  );

  const indexedQuestions = useMemo(
    () => questions.map((q, idx) => ({ q, idx })),
    [questions]
  );

  const filteredGlobal = useMemo(
    () => filterNavigatorIndices(indexedQuestions, filter, answers, flags, canvasDataUrls),
    [indexedQuestions, filter, answers, flags, canvasDataUrls]
  );

  if (!open) return null;

  const panelContent = (
    <div
      ref={drawerRef}
      onClick={(e) => e.stopPropagation()}
      className={`bg-white rounded-2xl border border-slate-200 ${themeCardTopBorder} w-full max-w-[300px] lg:max-w-none max-h-[88dvh] lg:max-h-[calc(100dvh-92px)] flex flex-col overflow-hidden shadow-lg lg:shadow-xs`}
    >
      {/* Header Sticky */}
      <div className="shrink-0 p-3.5 pb-2.5 border-b border-slate-100 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 id={titleId} className="text-xs font-extrabold text-slate-900 truncate">
              Daftar Nomor Soal
            </h2>
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-extrabold shrink-0 tabular-nums">
              {progress.answered}/{progress.total}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Daftar Soal"
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Thin Progress Bar */}
        <div className="space-y-1">
          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${progress.percent}%` }}
            />
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="grid grid-cols-3 gap-1 text-[10px] font-bold">
          {(
            [
              { id: 'ALL', label: `Semua (${progress.total})` },
              { id: 'UNANSWERED', label: `Belum (${progress.unanswered})` },
              { id: 'FLAGGED', label: `Ragu (${progress.flagged})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[32px] px-1.5 py-1 rounded-lg border transition truncate ${
                filter === tab.id
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Number Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3">
        {timingMode === 'PER_TYPE' && sectionState ? (
          <div className="space-y-3">
            {sectionState.sections.map((sec, sIdx) => {
              const isSecActive = sIdx === sectionState.current_index;
              const isSecDone = sIdx < sectionState.current_index;
              const secItems = indexedQuestions.filter(
                ({ q }) => q.question_type === sec.type
              );
              const filteredSecItems = filterNavigatorIndices(
                secItems,
                filter,
                answers,
                flags,
                canvasDataUrls
              );

              return (
                <div
                  key={sec.type}
                  className={`rounded-xl border p-2.5 space-y-2 ${
                    isSecActive
                      ? 'border-indigo-300 bg-indigo-50/40'
                      : 'border-slate-200 bg-slate-50/70 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-[11px] font-bold text-slate-800 truncate">
                      {sIdx + 1}. {CBT_QUESTION_TYPE_LABELS[sec.type]}
                    </span>
                    {isSecActive ? (
                      <span className="px-1.5 py-0.5 rounded bg-indigo-700 text-white text-[9px] font-bold shrink-0">
                        Aktif
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-500 shrink-0">
                        <Lock className="w-3 h-3" />
                        {isSecDone ? 'Selesai' : 'Terkunci'}
                      </span>
                    )}
                  </div>
                  {filteredSecItems.length === 0 ? (
                    <p className="text-[10px] text-slate-500 py-1 text-center">
                      Tidak ada soal pada filter ini.
                    </p>
                  ) : (
                    <div className="grid grid-cols-5 gap-1.5">
                      {filteredSecItems.map(({ q, idx }) => {
                        const isCur = idx === currentIdx;
                        const answered = isQuestionAnswered(q, answers, canvasDataUrls);
                        const flagged = Boolean(flags[q.id]);
                        return (
                          <button
                            key={q.id}
                            type="button"
                            disabled={!isSecActive}
                            aria-current={isCur ? 'step' : undefined}
                            aria-label={`Soal nomor ${idx + 1}${
                              isCur ? ', sedang dibuka' : ''
                            }${flagged ? ', ditandai ragu-ragu' : ''}${
                              answered ? ', sudah diisi' : ', belum diisi'
                            }`}
                            onClick={() => {
                              if (!isSecActive) return;
                              onSelectQuestion(idx);
                            }}
                            className={`h-9 rounded-lg text-xs font-bold transition border tabular-nums ${
                              !isSecActive
                                ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                                : isCur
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
                  )}
                </div>
              );
            })}
          </div>
        ) : filteredGlobal.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center space-y-1">
            <p className="text-xs font-bold text-slate-700">
              {filter === 'UNANSWERED'
                ? 'Semua soal sudah dijawab!'
                : 'Tidak ada soal yang ditandai Ragu-ragu.'}
            </p>
            <button
              type="button"
              onClick={() => setFilter('ALL')}
              className="text-[11px] font-bold text-emerald-700 hover:underline"
            >
              Tampilkan Semua Soal
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-5 gap-1.5">
            {filteredGlobal.map(({ q, idx }) => {
              const isCur = idx === currentIdx;
              const answered = isQuestionAnswered(q, answers, canvasDataUrls);
              const flagged = Boolean(flags[q.id]);
              return (
                <button
                  key={q.id}
                  type="button"
                  aria-current={isCur ? 'step' : undefined}
                  aria-label={`Soal nomor ${idx + 1}${isCur ? ', sedang dibuka' : ''}${
                    flagged ? ', ditandai ragu-ragu' : ''
                  }${answered ? ', sudah diisi' : ', belum diisi'}`}
                  onClick={() => onSelectQuestion(idx)}
                  className={`h-9 rounded-lg text-xs font-bold transition border tabular-nums ${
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
        )}
      </div>

      {/* Compact Legend Footer */}
      <div className="shrink-0 px-3.5 py-2.5 border-t border-slate-100 bg-slate-50/70 grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] text-slate-600">
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded bg-blue-600 ring-1 ring-blue-300 shrink-0" />
          <span>Dibuka</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded bg-emerald-500 shrink-0" />
          <span>Sudah diisi</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded bg-amber-400 shrink-0" />
          <span>Ragu-ragu</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded bg-white border border-slate-300 shrink-0" />
          <span>Belum diisi</span>
        </div>
      </div>
    </div>
  );

  if (isMobileModal) {
    return (
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={onClose}
        className="fixed inset-0 z-40 bg-slate-900/55 backdrop-blur-[1px] p-3 sm:p-4 flex justify-end items-start"
      >
        {panelContent}
      </aside>
    );
  }

  return (
    <aside className="lg:col-span-3 lg:sticky lg:top-[76px] lg:self-start min-w-0">
      {panelContent}
    </aside>
  );
}

/* ========================================================================== *
 * 4. Security Overlays & Notice Toast (z-[75], z-[80], z-[90])
 * ========================================================================== */

function FullscreenOverlay({ onEnterFullscreen }: { onEnterFullscreen: () => void }) {
  const cardRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(cardRef, true);
  useCbtBodyScrollLock(true);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[80] bg-slate-950/95 text-white flex items-center justify-center p-4 sm:p-6"
    >
      <div
        ref={cardRef}
        className="bg-white text-slate-900 rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 text-center space-y-4 shadow-2xl"
      >
        <div className="w-12 h-12 rounded-2xl bg-indigo-50 text-indigo-700 flex items-center justify-center mx-auto">
          <Maximize2 className="w-6 h-6" />
        </div>
        <h2 id={titleId} className="text-base font-extrabold">
          Mode Layar Penuh Wajib Aktif
        </h2>
        <p className="text-xs text-slate-600 leading-relaxed">
          Ujian ini mensyaratkan tampilan layar penuh (Fullscreen). Klik tombol di bawah untuk
          masuk ke mode layar penuh dan melanjutkan pengerjaan soal.
        </p>
        <button
          type="button"
          onClick={onEnterFullscreen}
          className="w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
        >
          <Maximize2 className="w-4 h-4" /> Aktifkan Layar Penuh &amp; Lanjutkan
        </button>
      </div>
    </div>
  );
}

function WarningOverlayDialog({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useFocusTrap(cardRef, true);
  useCbtBodyScrollLock(true);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      className="fixed inset-0 z-[80] bg-rose-950/90 flex items-center justify-center p-4 sm:p-6"
    >
      <div
        ref={cardRef}
        className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 text-center space-y-4 shadow-2xl"
      >
        <AlertTriangle className="w-12 h-12 text-rose-600 mx-auto" />
        <h2 id={titleId} className="text-base font-extrabold text-rose-900">
          Peringatan Pelanggaran!
        </h2>
        <p className="text-xs text-slate-700 leading-relaxed">{message}</p>
        <button
          type="button"
          onClick={onDismiss}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold"
        >
          Saya Mengerti &amp; Kembali ke Ujian
        </button>
      </div>
    </div>
  );
}

function PortraitWarningOverlay() {
  useCbtBodyScrollLock(true);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label="Putar perangkat ke mode landscape"
      className="fixed inset-0 z-[80] bg-slate-950/95 text-white flex flex-col items-center justify-center p-6 text-center space-y-3 overflow-y-auto"
    >
      <Smartphone className="w-12 h-12 text-amber-400 rotate-90" />
      <h2 className="text-base font-extrabold">Putar Perangkat ke Mode Landscape</h2>
      <p className="text-xs text-slate-300 max-w-xs leading-relaxed">
        Ujian ini mensyaratkan tampilan mendatar (landscape). Putar layar ponsel Anda untuk
        melanjutkan.
      </p>
    </div>
  );
}

export function CbtExamSecurityOverlays({
  screenProtected,
  needsFullscreen,
  lockedOut,
  warningOverlay,
  isPortraitWarning,
  antiCheatNotice,
  onEnterFullscreen,
  onDismissWarning,
}: {
  screenProtected: boolean;
  needsFullscreen: boolean;
  lockedOut: boolean;
  warningOverlay: string | null;
  isPortraitWarning: boolean;
  antiCheatNotice: string | null;
  onEnterFullscreen: () => void;
  onDismissWarning: () => void;
}) {
  return (
    <>
      {antiCheatNotice && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[75] pointer-events-none px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-lg flex items-center gap-2 max-w-[92vw]"
        >
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{antiCheatNotice}</span>
        </div>
      )}

      {needsFullscreen && !lockedOut && (
        <FullscreenOverlay onEnterFullscreen={onEnterFullscreen} />
      )}

      {warningOverlay && !lockedOut && (
        <WarningOverlayDialog message={warningOverlay} onDismiss={onDismissWarning} />
      )}

      {isPortraitWarning && !lockedOut && <PortraitWarningOverlay />}

      {screenProtected && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed inset-0 z-[90] bg-slate-950 text-white flex items-center justify-center p-6 text-center select-none"
        >
          <div className="max-w-sm space-y-3">
            <ShieldAlert className="w-12 h-12 text-amber-400 mx-auto" />
            <h2 className="text-base font-extrabold">Layar Ujian Disembunyikan</h2>
            <p className="text-xs text-slate-300 leading-relaxed">
              Perlindungan anti-tangkap layar aktif. Kembali fokus ke layar ujian untuk
              melanjutkan pengerjaan soal.
            </p>
          </div>
        </div>
      )}
    </>
  );
}

/* ========================================================================== *
 * 5. Dialog Validasi & Konfirmasi (via CbtDialogModal z-70)
 * ========================================================================== */

export function CbtExamDialogs({
  examDialog,
  timingMode,
  effectiveRemainingSec,
  earlyActionThresholdSec,
  activeSectionIndices,
  questions,
  answers,
  flags,
  canvasDataUrls,
  answeredCount,
  flaggedCount,
  advancingSection,
  submitting,
  onSelectQuestion,
  onRetryFinish,
  onProceedAfterPartial,
  onOpenFinalStep,
  onConfirmAdvanceSection,
  onConfirmSubmit,
  onClose,
}: {
  examDialog: ExamDialogState;
  timingMode: CbtTimingMode;
  effectiveRemainingSec: number;
  earlyActionThresholdSec: number;
  activeSectionIndices: readonly number[];
  questions: readonly ExamQuestion[];
  answers: Record<string, Record<string, unknown>>;
  flags: Record<string, boolean>;
  canvasDataUrls: Record<string, string>;
  answeredCount: number;
  flaggedCount: number;
  advancingSection: boolean;
  submitting: boolean;
  onSelectQuestion: (idx: number) => void;
  onRetryFinish: () => void;
  onProceedAfterPartial: (action: 'ADVANCE_SECTION' | 'SUBMIT') => void;
  onOpenFinalStep: (action: 'ADVANCE_SECTION' | 'SUBMIT') => void;
  onConfirmAdvanceSection: () => void;
  onConfirmSubmit: () => void;
  onClose: () => void;
}) {
  if (!examDialog) return null;

  if (examDialog.kind === 'SUBMIT_TOO_EARLY' || examDialog.kind === 'ADVANCE_TOO_EARLY') {
    const canProceedNow = effectiveRemainingSec < earlyActionThresholdSec;
    return (
      <CbtDialogModal
        open
        variant="info"
        title={
          examDialog.kind === 'ADVANCE_TOO_EARLY'
            ? 'Belum Dapat Berpindah Bagian Soal'
            : 'Belum Dapat Mengumpulkan Ujian'
        }
        description={`Sesuai ketentuan ujian, aksi ${
          examDialog.kind === 'ADVANCE_TOO_EARLY'
            ? 'berpindah ke tipe soal berikutnya'
            : 'pengumpulan jawaban'
        } hanya dapat dilakukan ketika sisa waktu kurang dari ${formatTimer(
          earlyActionThresholdSec
        )}. Manfaatkan waktu yang tersedia untuk memeriksa kembali jawaban Anda.`}
        stats={[
          {
            label: timingMode === 'PER_TYPE' ? 'Sisa Waktu Bagian Ini' : 'Sisa Waktu Ujian',
            value: formatTimer(effectiveRemainingSec),
            tone: 'slate',
          },
          {
            label: 'Dapat Dilakukan Dalam',
            value: formatTimer(Math.max(0, effectiveRemainingSec - earlyActionThresholdSec + 1)),
            tone: 'amber',
          },
        ]}
        detailText={
          canProceedNow
            ? 'Ambang batas waktu sudah terpenuhi. Anda sekarang dapat melanjutkan.'
            : `Tombol akan aktif begitu sisa waktu berada di bawah ${formatTimer(
                earlyActionThresholdSec
              )}.`
        }
        confirmLabel={
          canProceedNow
            ? examDialog.kind === 'ADVANCE_TOO_EARLY'
              ? 'Lanjut ke Bagian Berikutnya'
              : 'Lanjut Kumpulkan Ujian'
            : 'Mengerti, Lanjutkan Ujian'
        }
        onConfirm={() => {
          onClose();
          if (canProceedNow) {
            onRetryFinish();
          }
        }}
        onClose={onClose}
      />
    );
  }

  if (examDialog.kind === 'PARTIAL_ANSWER_CONFIRM') {
    return (
      <CbtDialogModal
        open
        variant="warning"
        title="Ada Jawaban Belum Lengkap"
        description="Beberapa soal Benar/Salah, Menjodohkan, atau Isian Multi-Kosong baru terisi sebagian. Pastikan semua sub-poin sudah diisi, atau tetap lanjutkan jika sudah yakin."
        detailText={`Soal #${examDialog.items[0].no}: ${examDialog.items[0].reason}`}
        issueItems={examDialog.items}
        onSelectIssue={onSelectQuestion}
        cancelLabel="Periksa & Lengkapi"
        confirmLabel="Tetap Lanjutkan"
        onConfirm={() => onProceedAfterPartial(examDialog.nextAction)}
        onClose={onClose}
      />
    );
  }

  if (examDialog.kind === 'PGK_INVALID') {
    return (
      <CbtDialogModal
        open
        variant="danger"
        title="Pilihan Ganda Kompleks Belum Valid"
        description="Beberapa soal Pilihan Ganda Kompleks hanya memilih 1 opsi atau memilih semua opsi. Pilih minimal 2 opsi dan tidak boleh semua opsi sebelum mengumpulkan ujian."
        detailText={`Soal #${examDialog.items[0].no}: ${examDialog.items[0].reason}`}
        issueItems={examDialog.items}
        onSelectIssue={onSelectQuestion}
        confirmLabel={`Perbaiki Soal #${examDialog.items[0].no}`}
        onConfirm={() => {
          onSelectQuestion(examDialog.items[0].idx);
          onClose();
        }}
        onClose={onClose}
      />
    );
  }

  if (examDialog.kind === 'TEXT_INVALID') {
    return (
      <CbtDialogModal
        open
        variant="danger"
        title="Jawaban Teks Perlu Diperbaiki"
        description="Sistem mendeteksi jawaban Isian Singkat atau Esai yang terlihat asal-asalan atau tanpa makna. Mohon perbaiki terlebih dahulu sebelum mengumpulkan ujian."
        detailText={`Soal #${examDialog.items[0].no}: ${examDialog.items[0].reason}`}
        issueItems={examDialog.items}
        onSelectIssue={onSelectQuestion}
        confirmLabel={`Perbaiki Soal #${examDialog.items[0].no}`}
        onConfirm={() => {
          onSelectQuestion(examDialog.items[0].idx);
          onClose();
        }}
        onClose={onClose}
      />
    );
  }

  if (examDialog.kind === 'SHORT_ESSAY_CONFIRM') {
    return (
      <CbtDialogModal
        open
        variant="warning"
        title="Jawaban Esai Masih Terlalu Singkat"
        description="Beberapa soal esai belum memenuhi batas minimal karakter yang disarankan. Anda dapat melengkapi jawaban terlebih dahulu atau tetap melanjutkan ke konfirmasi."
        issueItems={examDialog.items}
        onSelectIssue={onSelectQuestion}
        cancelLabel="Periksa Kembali"
        confirmLabel="Lanjut ke Konfirmasi"
        onConfirm={() => onOpenFinalStep(examDialog.nextAction)}
        onClose={onClose}
      />
    );
  }

  if (examDialog.kind === 'ADVANCE_SECTION_CONFIRM') {
    const secQuestions = activeSectionIndices
      .map((idx) => questions[idx])
      .filter((q): q is ExamQuestion => Boolean(q));
    const secAnswered = secQuestions.filter((q) =>
      isQuestionAnswered(q, answers, canvasDataUrls)
    ).length;
    const secUnanswered = Math.max(0, secQuestions.length - secAnswered);
    const secFlagged = secQuestions.filter((q) => Boolean(flags[q.id])).length;

    return (
      <CbtDialogModal
        open
        variant="warning"
        title="Pindah ke Tipe Soal Berikutnya?"
        description={`Setelah pindah${
          examDialog.nextSectionType
            ? ` ke bagian ${CBT_QUESTION_TYPE_LABELS[examDialog.nextSectionType as CbtQuestionType]}`
            : ' ke bagian berikutnya'
        }, Anda TIDAK dapat kembali ke bagian soal ini. Sisa waktu bagian ini (${formatTimer(
          effectiveRemainingSec
        )}) akan ditambahkan ke bagian berikutnya.`}
        stats={[
          { label: 'Total Bagian Ini', value: secQuestions.length, tone: 'slate' },
          { label: 'Dijawab', value: secAnswered, tone: 'emerald' },
          {
            label: 'Belum Dijawab',
            value: secUnanswered,
            tone: secUnanswered > 0 ? 'rose' : 'slate',
          },
          {
            label: 'Ragu-ragu',
            value: secFlagged,
            tone: secFlagged > 0 ? 'amber' : 'slate',
          },
        ]}
        cancelLabel="Periksa Kembali"
        confirmLabel="Ya, Pindah Sekarang"
        loading={advancingSection}
        onConfirm={onConfirmAdvanceSection}
        onClose={() => {
          if (!advancingSection) onClose();
        }}
      />
    );
  }

  return (
    <CbtDialogModal
      open
      variant={questions.length - answeredCount > 0 ? 'warning' : 'confirm'}
      title="Konfirmasi Pengumpulan Ujian"
      description={
        questions.length - answeredCount > 0
          ? `Masih ada ${questions.length - answeredCount} soal yang belum dijawab. Setelah dikumpulkan, jawaban tidak dapat diubah lagi.`
          : 'Seluruh soal sudah dijawab. Pastikan Anda sudah yakin sebelum mengumpulkan ujian.'
      }
      stats={[
        { label: 'Total Soal', value: questions.length, tone: 'slate' },
        { label: 'Dijawab', value: answeredCount, tone: 'emerald' },
        {
          label: 'Belum Dijawab',
          value: Math.max(0, questions.length - answeredCount),
          tone: questions.length - answeredCount > 0 ? 'rose' : 'slate',
        },
        {
          label: 'Ragu-ragu',
          value: flaggedCount,
          tone: flaggedCount > 0 ? 'amber' : 'slate',
        },
      ]}
      cancelLabel="Periksa Kembali"
      confirmLabel="Ya, Kumpulkan Sekarang"
      loading={submitting}
      onConfirm={onConfirmSubmit}
      onClose={() => {
        if (!submitting) onClose();
      }}
    />
  );
}

interface CbtRunnerResumePinGateProps {
  examTitle: string;
  subjectName: string | null;
  headerBgClass: string;
  headerSubTextClass: string;
  studentProfile: {
    studentId?: string | null;
    fullName: string;
    avatarUrl?: string | null;
  };
  pinInput: string;
  pinError: string | null;
  pinErrorNonce: number;
  verifying: boolean;
  isOnline: boolean;
  onPinInputChange: (value: string) => void;
  onCompletePin: (code: string) => void;
  onAutoResetPin: () => void;
  onSubmit: (e: FormEvent) => void;
  onBackToDashboard: () => void;
}

export function CbtRunnerResumePinGate({
  examTitle,
  subjectName,
  headerBgClass,
  headerSubTextClass,
  studentProfile,
  pinInput,
  pinError,
  pinErrorNonce,
  verifying,
  isOnline,
  onPinInputChange,
  onCompletePin,
  onAutoResetPin,
  onSubmit,
  onBackToDashboard,
}: CbtRunnerResumePinGateProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const errorId = useId();

  useFocusTrap(dialogRef, true);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  const canSubmit = !verifying && isOnline && pinInput.replace(/\D/g, '').length === 6;

  return (
    <div className="fixed inset-0 h-dvh w-full overflow-hidden bg-slate-100 select-none">
      {/* Pratinjau kerangka ruang ujian yang diblur (soal asli belum dikirim server sebelum PIN valid) */}
      <div
        aria-hidden="true"
        className="h-full w-full flex flex-col blur-md scale-[1.01] pointer-events-none select-none opacity-80 overflow-hidden"
      >
        <header className={`shrink-0 ${headerBgClass} text-white px-4 py-3 shadow-sm`}>
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <CbtStudentAvatar
                fullName={studentProfile.fullName}
                seed={studentProfile.studentId || studentProfile.fullName}
                avatarUrl={studentProfile.avatarUrl}
                size="xs"
                className="ring-1 ring-white/30 shrink-0"
              />
              <div className="min-w-0">
                <p className="text-sm font-extrabold truncate">{examTitle}</p>
                <p className={`text-[11px] truncate ${headerSubTextClass}`}>
                  Soal --/-- · Menunggu verifikasi PIN
                </p>
              </div>
            </div>
            <div className="h-9 w-24 sm:w-28 rounded-xl bg-white/15 border border-white/20 shrink-0" />
          </div>
        </header>

        <div className="max-w-6xl w-full mx-auto flex-1 min-h-0 overflow-hidden p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-5">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 space-y-5 shadow-xs overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="h-5 w-28 sm:w-32 rounded-lg bg-slate-200" />
              <div className="h-6 w-20 sm:w-24 rounded-full bg-slate-100" />
            </div>
            <div className="space-y-3 pt-2">
              <div className="h-4 w-full rounded bg-slate-200" />
              <div className="h-4 w-11/12 rounded bg-slate-200" />
              <div className="h-4 w-3/4 rounded bg-slate-100" />
            </div>
            <div className="space-y-2.5 pt-4">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className="h-12 rounded-2xl border border-slate-200 bg-slate-50 px-4 flex items-center gap-3"
                >
                  <div className="w-6 h-6 rounded-full bg-slate-200 shrink-0" />
                  <div className="h-3.5 w-2/3 rounded bg-slate-200" />
                </div>
              ))}
            </div>
          </div>

          <aside className="hidden lg:block bg-white rounded-3xl border border-slate-200 p-5 space-y-4 shadow-xs overflow-hidden">
            <div className="h-4 w-32 rounded bg-slate-200" />
            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: 20 }).map((_, idx) => (
                <div key={idx} className="h-9 rounded-xl bg-slate-100 border border-slate-200" />
              ))}
            </div>
          </aside>
        </div>
      </div>

      {/* Modal Verifikasi Ulang PIN */}
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
      >
        <div
          ref={dialogRef}
          className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-sm max-h-[90dvh] flex flex-col overflow-hidden"
        >
          <div className="shrink-0 flex items-start gap-3 border-b border-slate-100 px-4 sm:px-5 py-3.5 sm:py-4">
            <div className="w-9 h-9 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0 mt-0.5">
              <KeyRound className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h1 id={titleId} className="text-sm font-extrabold text-slate-900 leading-snug">
                Masukkan PIN untuk Melanjutkan Ujian
              </h1>
              <p className="text-[11px] text-slate-500 truncate mt-0.5">
                {examTitle}
                {subjectName ? ` · ${subjectName}` : ''}
              </p>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 sm:p-5 space-y-4">
            {!isOnline && (
              <div
                role="alert"
                className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-xs text-amber-900 flex items-center gap-2"
              >
                <WifiOff className="w-4 h-4 shrink-0 text-amber-700" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  Koneksi internet terputus. Sambungkan jaringan untuk memverifikasi PIN.
                </span>
              </div>
            )}

            {pinError && (
              <div
                id={errorId}
                role="alert"
                className="rounded-xl bg-rose-50 border border-rose-200 p-2.5 text-xs text-rose-800 flex items-center gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{pinError}</span>
              </div>
            )}

            <form onSubmit={onSubmit} noValidate className="space-y-3.5">
              <div className="space-y-2">
                <label
                  htmlFor="cbt-runner-resume-pin-input"
                  className="block text-xs font-semibold text-slate-700 text-center"
                >
                  Kode PIN Sesi (6 Digit Angka)
                </label>
                <CodeBoxInput
                  id="cbt-runner-resume-pin-input"
                  value={pinInput}
                  onChange={onPinInputChange}
                  onComplete={onCompletePin}
                  onAutoReset={onAutoResetPin}
                  autoFocus
                  required
                  invalid={Boolean(pinError)}
                  shakeTrigger={pinErrorNonce}
                  autoResetOnShake
                  disabled={verifying || !isOnline}
                  align="center"
                  size="lg"
                  ariaLabel="Kode PIN Sesi Ujian 6 digit untuk melanjutkan ujian"
                  ariaDescribedBy={pinError ? errorId : undefined}
                />
              </div>

              <div className="flex flex-col-reverse sm:flex-row gap-2 pt-1">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={onBackToDashboard}
                  className="min-h-[42px] sm:w-auto px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 disabled:opacity-50"
                >
                  Kembali
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  aria-busy={verifying || undefined}
                  className="flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {verifying && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{verifying ? 'Memverifikasi...' : 'Verifikasi PIN & Lanjutkan'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
