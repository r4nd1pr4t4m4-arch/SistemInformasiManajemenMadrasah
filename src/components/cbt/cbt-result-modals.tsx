'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Lock,
  MessageSquareText,
  RotateCcw,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CBT_QUESTION_TYPE_LABELS } from '@/lib/cbt/types';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { useCbtBodyScrollLock } from '@/lib/cbt/modal-scroll-lock';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';
import { formatClozeHtmlForDisplay } from '@/lib/domain/cbt';
import { ARABIC_TEXT_CLASS, hasArabicText } from '@/lib/text/arabic';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';
import { isSafeCanvasImageUrl } from '@/lib/cbt/nilai-helpers';
import { RICH_TEXT_SAFE_CLASSES } from '@/lib/cbt/exam-runner-helpers';
import {
  formatReviewKeyPlain,
  formatStudentAnswerPlain,
  type StudentResultItem,
} from '@/lib/cbt/student-result-helpers';
import { formatStudentScore } from '@/lib/cbt/student-grades-helpers';

/* ========================================================================== *
 * 1. Modal Zoom Gambar Hasil (z-[60] — di atas Modal Detail Soal)
 * ========================================================================== */

function ResultZoomModalBody({
  imageUrl,
  alt,
  onClose,
}: {
  imageUrl: string;
  alt: string;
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
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const zoomPct = Math.round(zoomScale * 100);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-slate-950/85 backdrop-blur-xs flex flex-col items-center justify-center p-3 sm:p-4 gap-3"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[95vw] max-h-[92dvh] flex flex-col items-center gap-3"
      >
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-2xl bg-slate-900/90 border border-white/15 px-3 py-2 shadow-lg shrink-0">
          <span id={titleId} className="sr-only">
            {alt}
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
            alt={alt}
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

export function CbtResultImageZoomModal({
  imageUrl,
  alt = 'Pratinjau gambar soal',
  onClose,
}: {
  imageUrl: string | null;
  alt?: string;
  onClose: () => void;
}) {
  if (!imageUrl) return null;
  return <ResultZoomModalBody key={imageUrl} imageUrl={imageUrl} alt={alt} onClose={onClose} />;
}

/* ========================================================================== *
 * 2. Modal Detail Soal & Pembahasan (z-50)
 * ========================================================================== */

function ResultItemDetailModalBody({
  item,
  canShowReview,
  hasPrev,
  hasNext,
  disableEscape = false,
  onPrev,
  onNext,
  onZoomImage,
  onClose,
}: {
  item: StudentResultItem;
  canShowReview: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  disableEscape?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onZoomImage: (url: string, alt?: string) => void;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useFocusTrap(dialogRef, !disableEscape);
  useCbtBodyScrollLock(true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disableEscape) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [disableEscape, onClose]);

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
        ? prepareRichTextHtmlForRender(item.essay_rubric, 'block', {
            proxyExternalMedia: true,
          })
        : '',
    [item.essay_rubric]
  );

  const resolvedQuestionImage = item.media_url
    ? resolveCbtMediaUrl(item.media_url, 'IMAGE')
    : '';
  const safeCanvasUrl = isSafeCanvasImageUrl(item.essay_canvas_url);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={() => {
        if (!disableEscape) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        {/* Sticky Header */}
        <div className="shrink-0 flex items-start justify-between gap-3 border-b border-slate-100 px-4 sm:px-5 py-3.5">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h3 id={titleId} className="text-sm sm:text-base font-extrabold text-slate-900">
                Detail Soal #{item.no}
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold">
                {CBT_QUESTION_TYPE_LABELS[item.question_type]}
              </span>
              <span className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-600 text-[11px] font-semibold tabular-nums">
                Bobot {formatStudentScore(item.weight)}
              </span>
            </div>
            <div>
              {item.is_correct === true ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 tabular-nums">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Benar (+{formatStudentScore(item.score_awarded)} / {formatStudentScore(item.weight)})
                </span>
              ) : item.is_correct === false ? (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-rose-600 tabular-nums">
                  <XCircle className="w-4 h-4 shrink-0" />
                  Salah ({formatStudentScore(item.score_awarded)} / {formatStudentScore(item.weight)})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-700 tabular-nums">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  Menunggu Koreksi ({formatStudentScore(item.score_awarded)} / {formatStudentScore(item.weight)})
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail soal"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4">
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              Pertanyaan
            </p>
            <div
              className={`prose prose-sm max-w-none text-slate-900 ${RICH_TEXT_SAFE_CLASSES}`}
              dangerouslySetInnerHTML={{ __html: stemHtml }}
            />
          </div>

          {resolvedQuestionImage && (
            <div className="space-y-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolvedQuestionImage}
                alt={`Gambar soal nomor ${item.no}`}
                onClick={() => onZoomImage(resolvedQuestionImage, `Gambar soal nomor ${item.no}`)}
                className="max-h-64 max-w-full rounded-xl border border-slate-200 object-contain cursor-zoom-in"
              />
              <p className="text-[10px] text-slate-400">Ketuk gambar untuk memperbesar</p>
            </div>
          )}

          {canShowReview ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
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
                        isArabicAnswer ? ARABIC_TEXT_CLASS : 'text-xs sm:text-[13px]'
                      }`}
                    >
                      {answerPlain}
                    </p>
                  );
                })()}
                {safeCanvasUrl && (
                  <div className="pt-2 space-y-1">
                    <p className="text-[11px] font-semibold text-slate-500">
                      Lampiran Kanvas Tulisan Tangan:
                    </p>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={safeCanvasUrl}
                      alt={`Kanvas jawaban esai nomor ${item.no}`}
                      onClick={() =>
                        onZoomImage(safeCanvasUrl, `Kanvas jawaban esai nomor ${item.no}`)
                      }
                      className="max-h-44 max-w-full rounded-lg border border-slate-200 bg-white object-contain cursor-zoom-in"
                    />
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/75 p-3.5 space-y-1.5 text-amber-950">
                <p className="text-[11px] font-bold uppercase tracking-wide inline-flex items-center gap-1">
                  <KeyRound className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.question_type === 'ESAI' ? 'Rubrik / Pedoman Penilaian' : 'Kunci Jawaban'}</span>
                </p>
                {item.question_type === 'ESAI' ? (
                  rubricHtml ? (
                    <div
                      className={`prose prose-xs max-w-none text-amber-950 ${RICH_TEXT_SAFE_CLASSES}`}
                      dangerouslySetInnerHTML={{ __html: rubricHtml }}
                    />
                  ) : (
                    <p className="text-xs text-amber-900">Tidak ada rubrik tertulis.</p>
                  )
                ) : (
                  <p className="text-xs sm:text-[13px] font-bold text-amber-950 whitespace-pre-wrap break-words">
                    {formatReviewKeyPlain(item.question_type, item.answer_key)}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs text-slate-600 flex items-start gap-2">
              <Lock className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
              <span>
                Pembahasan, jawaban tersimpan, dan kunci jawaban saat ini belum dibuka oleh
                panitia/guru atau ujian masih berlangsung bagi peserta lain.
              </span>
            </div>
          )}

          {item.grader_note && (
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs text-indigo-950 flex items-start gap-2">
              <MessageSquareText className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5 min-w-0">
                <p className="font-bold text-[11px] uppercase tracking-wide text-indigo-800">
                  Catatan Guru
                </p>
                <p className="whitespace-pre-wrap break-words">{item.grader_note}</p>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-4 sm:px-5 py-3 bg-slate-50/60">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={onPrev}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1 disabled:opacity-40"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Sebelumnya</span>
            </button>
            <button
              type="button"
              disabled={!hasNext}
              onClick={onNext}
              className="min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 inline-flex items-center gap-1 disabled:opacity-40"
            >
              <span>Berikutnya</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function CbtResultItemDetailModal(props: {
  item: StudentResultItem | null;
  canShowReview: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  disableEscape?: boolean;
  onPrev: () => void;
  onNext: () => void;
  onZoomImage: (url: string, alt?: string) => void;
  onClose: () => void;
}) {
  if (!props.item) return null;
  return (
    <ResultItemDetailModalBody
      key={props.item.question_id}
      item={props.item}
      canShowReview={props.canShowReview}
      hasPrev={props.hasPrev}
      hasNext={props.hasNext}
      disableEscape={props.disableEscape}
      onPrev={props.onPrev}
      onNext={props.onNext}
      onZoomImage={props.onZoomImage}
      onClose={props.onClose}
    />
  );
}
