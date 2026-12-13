'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Loader2,
  Music,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  CBT_COGNITIVE_LEVEL_LABELS,
  CBT_QUESTION_TYPE_LABELS,
} from '@/lib/cbt/types';
import type {
  BankSoalQuestionRow,
  BsStatementDraft,
  JodohPairDraft,
  MediaAssetRow,
  PgOptionDraft,
} from '@/lib/cbt/bank-soal-helpers';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';
import { RICH_TEXT_SAFE_CLASSES } from '@/lib/cbt/exam-runner-helpers';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';
import { formatClozeHtmlForDisplay } from '@/lib/domain/cbt';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

function useModalEscape(active: boolean, onClose: () => void, blocked = false) {
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !blocked) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [active, onClose, blocked]);
}

function AnswerKeyPreview({ question }: { question: BankSoalQuestionRow }) {
  const key = question.answer_key_json || {};

  if (question.question_type === 'PG') {
    const correctId = String(key.correctOptionId || '').trim().toUpperCase();
    const opts = Array.isArray(question.options_json)
      ? (question.options_json as PgOptionDraft[])
      : [];
    const matched = opts.find((o) => o.id.toUpperCase() === correctId);
    const optHtml = matched?.text ? prepareRichTextHtmlForRender(matched.text, 'inline') : '';
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="px-2 py-0.5 rounded-md bg-emerald-700 text-white font-extrabold text-[11px] shrink-0">
          Opsi {correctId || '—'}
        </span>
        {optHtml && (
          <span
            className="prose prose-xs max-w-none text-emerald-950 font-medium [&_p]:inline [&_p]:m-0 break-words"
            dangerouslySetInnerHTML={{ __html: optHtml }}
          />
        )}
      </div>
    );
  }

  if (question.question_type === 'PG_KOMPLEKS') {
    const ids = Array.isArray(key.correctOptionIds)
      ? (key.correctOptionIds as string[]).map((s) => String(s).toUpperCase())
      : [];
    const opts = Array.isArray(question.options_json)
      ? (question.options_json as PgOptionDraft[])
      : [];
    if (ids.length === 0) {
      return <span className="text-slate-500 italic">Belum ada kunci jawaban</span>;
    }
    return (
      <ul className="space-y-1 mt-1">
        {ids.map((id) => {
          const matched = opts.find((o) => o.id.toUpperCase() === id);
          const optHtml = matched?.text ? prepareRichTextHtmlForRender(matched.text, 'inline') : '';
          return (
            <li key={id} className="flex items-start gap-1.5">
              <span className="px-1.5 py-0.5 rounded bg-emerald-700 text-white font-extrabold text-[10px] shrink-0">
                {id}
              </span>
              {optHtml ? (
                <span
                  className="prose prose-xs max-w-none text-emerald-950 font-medium [&_p]:inline [&_p]:m-0 break-words"
                  dangerouslySetInnerHTML={{ __html: optHtml }}
                />
              ) : (
                <span className="text-emerald-950 font-medium">Opsi {id}</span>
              )}
            </li>
          );
        })}
      </ul>
    );
  }

  if (question.question_type === 'BENAR_SALAH') {
    const stMap = (key.statements || {}) as Record<string, boolean>;
    const statements = Array.isArray(question.options_json)
      ? (question.options_json as BsStatementDraft[])
      : [];
    if (statements.length === 0) {
      return <span className="text-slate-500 italic">Belum ada pernyataan</span>;
    }
    return (
      <div className="flex flex-wrap gap-1.5 mt-1">
        {statements.map((st, idx) => {
          const val = stMap[st.id];
          return (
            <span
              key={st.id}
              className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                val === true
                  ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                  : val === false
                  ? 'bg-rose-100 border-rose-300 text-rose-900'
                  : 'bg-white border-slate-200 text-slate-600'
              }`}
            >
              #{idx + 1}: {typeof val === 'boolean' ? (val ? 'Benar' : 'Salah') : '—'}
            </span>
          );
        })}
      </div>
    );
  }

  if (question.question_type === 'MENJODOHKAN') {
    const pairsMap = (key.pairs || {}) as Record<string, string>;
    const items = Array.isArray(question.options_json)
      ? (question.options_json as JodohPairDraft[]).filter((p) => !p.isDistractor)
      : [];
    if (items.length === 0) {
      return <span className="text-slate-500 italic">Belum ada pasangan</span>;
    }
    return (
      <ul className="space-y-1 mt-1">
        {items.map((p, idx) => {
          const leftHtml = prepareRichTextHtmlForRender(p.left || `Item ${idx + 1}`, 'inline');
          const rightHtml = prepareRichTextHtmlForRender(
            pairsMap[p.id] || p.right || '—',
            'inline'
          );
          return (
            <li key={p.id} className="text-emerald-950 flex flex-wrap items-baseline gap-1">
              <span className="font-bold">{idx + 1}.</span>
              <span
                className="prose prose-xs max-w-none [&_p]:inline [&_p]:m-0 break-words"
                dangerouslySetInnerHTML={{ __html: leftHtml }}
              />
              <span className="font-extrabold text-emerald-700">→</span>
              <span
                className="prose prose-xs max-w-none font-semibold [&_p]:inline [&_p]:m-0 break-words"
                dangerouslySetInnerHTML={{ __html: rightHtml }}
              />
            </li>
          );
        })}
      </ul>
    );
  }

  if (question.question_type === 'ISIAN_SINGKAT') {
    const blanksKey = Array.isArray(key.blanks)
      ? (key.blanks as Array<{
          id?: string;
          label?: string;
          acceptedAnswers?: string[];
          acceptedAnswersHtml?: string;
        }>)
      : [];
    if (blanksKey.length > 0) {
      return (
        <ul className="space-y-1 mt-1">
          {blanksKey.map((b, idx) => {
            const rawSource =
              typeof b.acceptedAnswersHtml === 'string' && b.acceptedAnswersHtml.trim()
                ? b.acceptedAnswersHtml
                : Array.isArray(b.acceptedAnswers)
                ? b.acceptedAnswers.join(' / ')
                : '—';
            return (
              <li
                key={b.id || idx}
                className="text-emerald-950 flex flex-wrap items-baseline gap-1"
              >
                <span className="font-bold">{b.label || `Isian ${idx + 1}`}:</span>
                <span
                  className="prose prose-xs max-w-full min-w-0 font-semibold [&_p]:inline [&_p]:m-0 break-words [overflow-wrap:anywhere]"
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(rawSource, 'inline'),
                  }}
                />
              </li>
            );
          })}
        </ul>
      );
    }
    const rawSource =
      typeof key.acceptedAnswersHtml === 'string' && key.acceptedAnswersHtml.trim()
        ? key.acceptedAnswersHtml
        : Array.isArray(key.acceptedAnswers) && key.acceptedAnswers.length > 0
        ? (key.acceptedAnswers as string[]).join(' / ')
        : '';
    return rawSource ? (
      <span
        className="prose prose-xs max-w-full min-w-0 font-semibold text-emerald-950 [&_p]:inline [&_p]:m-0 break-words [overflow-wrap:anywhere]"
        dangerouslySetInnerHTML={{ __html: prepareRichTextHtmlForRender(rawSource, 'inline') }}
      />
    ) : (
      <span className="text-slate-500 italic">Belum ada kunci jawaban</span>
    );
  }

  return question.essay_rubric ? (
    <div
      className="prose prose-xs max-w-none text-emerald-950 mt-0.5 break-words"
      dangerouslySetInnerHTML={{ __html: prepareRichTextHtmlForRender(question.essay_rubric, 'block') }}
    />
  ) : (
    <span className="text-emerald-950">
      Dikoreksi manual oleh guru berdasarkan rubrik penilaian.
    </span>
  );
}

function QuestionPreviewContent({
  question,
  indexLabel,
}: {
  question: BankSoalQuestionRow;
  indexLabel?: number;
}) {
  return (
    <div className="space-y-3 min-w-0">
      <div
        className={`prose prose-sm max-w-none text-slate-900 leading-relaxed rich-text-content ${RICH_TEXT_SAFE_CLASSES}`}
        dangerouslySetInnerHTML={{
          __html: formatClozeHtmlForDisplay(
            prepareRichTextHtmlForRender(question.content_html, 'block', {
              proxyExternalMedia: true,
            }),
            question.question_type,
            question.options_json
          ),
        }}
      />

      {question.media_url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={resolveCbtMediaUrl(question.media_url, 'IMAGE')}
          alt={indexLabel ? `Ilustrasi soal ${indexLabel}` : 'Ilustrasi soal'}
          className="max-h-56 max-w-full rounded-xl border border-slate-200 object-contain"
        />
      )}
      {question.audio_url && (
        <audio
          controls
          preload="metadata"
          src={resolveCbtMediaUrl(question.audio_url, 'AUDIO')}
          className="w-full max-w-full"
        />
      )}

      {(question.question_type === 'PG' || question.question_type === 'PG_KOMPLEKS') &&
        Array.isArray(question.options_json) && (
          <div className="space-y-2 pt-1">
            {(question.options_json as PgOptionDraft[]).map((opt) => (
              <div
                key={opt.id}
                className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5 min-w-0"
              >
                <div className="flex items-start gap-2 text-xs min-w-0">
                  <span className="font-bold text-slate-800 shrink-0">{opt.id}.</span>
                  <div
                    className="prose prose-xs max-w-none flex-1 min-w-0 break-words"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(opt.text, 'inline', {
                        proxyExternalMedia: true,
                      }),
                    }}
                  />
                </div>
                {opt.imageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={resolveCbtMediaUrl(opt.imageUrl, 'IMAGE')}
                    alt={`Opsi ${opt.id}`}
                    className="max-h-32 max-w-full rounded-lg border border-slate-200 object-contain"
                  />
                )}
                {opt.audioUrl && (
                  <audio
                    controls
                    preload="metadata"
                    src={resolveCbtMediaUrl(opt.audioUrl, 'AUDIO')}
                    className="w-full max-w-full h-8"
                  />
                )}
              </div>
            ))}
          </div>
        )}

      {question.question_type === 'BENAR_SALAH' && Array.isArray(question.options_json) && (
        <div className="space-y-2 pt-1">
          {(question.options_json as BsStatementDraft[]).map((st, idx) => (
            <div
              key={st.id}
              className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1.5 text-xs min-w-0"
            >
              <div className="flex items-start gap-2 min-w-0">
                <span className="font-bold text-slate-600 shrink-0">{idx + 1}.</span>
                <div
                  className="prose prose-xs max-w-none flex-1 min-w-0 break-words"
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(st.text, 'inline', {
                      proxyExternalMedia: true,
                    }),
                  }}
                />
              </div>
              {st.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={resolveCbtMediaUrl(st.imageUrl, 'IMAGE')}
                  alt={`Pernyataan ${idx + 1}`}
                  className="max-h-32 max-w-full rounded-lg border border-slate-200 object-contain"
                />
              )}
              {st.audioUrl && (
                <audio
                  controls
                  preload="metadata"
                  src={resolveCbtMediaUrl(st.audioUrl, 'AUDIO')}
                  className="w-full max-w-full h-8"
                />
              )}
            </div>
          ))}
        </div>
      )}

      {question.question_type === 'MENJODOHKAN' && Array.isArray(question.options_json) && (
        <div className="space-y-2 pt-1">
          {(question.options_json as JodohPairDraft[]).map((p, idx) => (
            <div
              key={p.id}
              className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs"
            >
              <div className="space-y-1 min-w-0">
                {p.isDistractor ? (
                  <span className="inline-block px-2 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                    Pengecoh Kanan
                  </span>
                ) : (
                  <div
                    className="prose prose-xs max-w-none break-words"
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(p.left, 'inline', {
                        proxyExternalMedia: true,
                      }),
                    }}
                  />
                )}
                {p.leftImageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={resolveCbtMediaUrl(p.leftImageUrl, 'IMAGE')}
                    alt={`Kiri ${idx + 1}`}
                    className="max-h-24 max-w-full rounded border object-contain"
                  />
                )}
                {p.leftAudioUrl && (
                  <audio
                    controls
                    preload="metadata"
                    src={resolveCbtMediaUrl(p.leftAudioUrl, 'AUDIO')}
                    className="w-full max-w-full h-7"
                  />
                )}
              </div>
              <div className="space-y-1 min-w-0 border-t sm:border-t-0 sm:border-l border-slate-200 pt-2 sm:pt-0 sm:pl-2.5">
                <div
                  className="prose prose-xs max-w-none break-words"
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(
                      p.right || `Pilihan ${idx + 1}`,
                      'inline',
                      { proxyExternalMedia: true }
                    ),
                  }}
                />
                {p.rightImageUrl && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={resolveCbtMediaUrl(p.rightImageUrl, 'IMAGE')}
                    alt={`Kanan ${idx + 1}`}
                    className="max-h-24 max-w-full rounded border object-contain"
                  />
                )}
                {p.rightAudioUrl && (
                  <audio
                    controls
                    preload="metadata"
                    src={resolveCbtMediaUrl(p.rightAudioUrl, 'AUDIO')}
                    className="w-full max-w-full h-7"
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface QuestionPreviewModalProps {
  question: BankSoalQuestionRow | null;
  onClose: () => void;
  onEdit: (q: BankSoalQuestionRow) => void;
}

export function QuestionPreviewModal({
  question,
  onClose,
  onEdit,
}: QuestionPreviewModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const open = Boolean(question);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose);

  if (!question) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-preview-single-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex flex-wrap items-center gap-1.5">
            <h2
              id="cbt-preview-single-title"
              className="text-xs sm:text-sm font-extrabold text-emerald-800 truncate"
            >
              Pratinjau — {CBT_QUESTION_TYPE_LABELS[question.question_type]}
            </h2>
            <span className="px-2 py-0.5 rounded-md bg-slate-200/80 text-slate-700 text-[10px] font-bold">
              Bobot {question.weight}
            </span>
            {question.cognitive_level && (
              <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[10px] font-bold">
                {CBT_COGNITIVE_LEVEL_LABELS[question.cognitive_level]}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau soal"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto overflow-x-hidden min-h-0 flex-1 space-y-4">
          {question.kd_tp && (
            <p className="text-[11px] font-medium text-slate-600 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
              <strong className="text-slate-800">KD / TP:</strong> {question.kd_tp}
            </p>
          )}

          <QuestionPreviewContent question={question} />

          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1.5">
            <div>
              <strong className="block mb-1">Kunci Jawaban:</strong>
              <AnswerKeyPreview question={question} />
            </div>
            {question.question_type !== 'ESAI' && question.essay_rubric && (
              <div className="pt-1.5 border-t border-emerald-200/70">
                <strong>Catatan / Pembahasan:</strong>
                <div
                  className="prose prose-xs max-w-none mt-1 break-words"
                  dangerouslySetInnerHTML={{
                    __html: prepareRichTextHtmlForRender(question.essay_rubric, 'block'),
                  }}
                />
              </div>
            )}
          </div>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onEdit(question);
            }}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Pencil className="w-3.5 h-3.5" />
            Edit Soal Ini
          </button>
        </div>
      </div>
    </div>
  );
}

export interface PreviewAllQuestionsModalProps {
  open: boolean;
  examTitle: string;
  filterLabel: string;
  questions: readonly BankSoalQuestionRow[];
  showKeys: boolean;
  onToggleKeys: () => void;
  onClose: () => void;
  onEditQuestion: (q: BankSoalQuestionRow) => void;
}

export function PreviewAllQuestionsModal({
  open,
  examTitle,
  filterLabel,
  questions,
  showKeys,
  onToggleKeys,
  onClose,
  onEditQuestion,
}: PreviewAllQuestionsModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-preview-all-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex-1">
            <h2
              id="cbt-preview-all-title"
              className="text-sm font-extrabold text-slate-900 truncate"
            >
              Pratinjau Semua Soal — {examTitle}
            </h2>
            <p className="text-[11px] text-slate-500">
              Menampilkan <strong>{questions.length}</strong> soal · {filterLabel}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleKeys}
              className={`min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-bold inline-flex items-center gap-1.5 border transition ${
                showKeys
                  ? 'bg-emerald-700 border-emerald-700 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {showKeys ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {showKeys ? 'Sembunyikan Kunci' : 'Tampilkan Kunci'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratinjau semua soal"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto overflow-x-hidden min-h-0 flex-1 space-y-4">
          {questions.map((q, qIdx) => (
            <div
              key={q.id}
              className="rounded-xl border border-slate-200 p-3.5 sm:p-4 space-y-3 bg-white shadow-2xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[11px] font-extrabold">
                    Soal #{qIdx + 1}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 text-[11px] font-bold">
                    {CBT_QUESTION_TYPE_LABELS[q.question_type]}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-semibold">
                    Bobot {q.weight}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onEditQuestion(q);
                  }}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[11px] font-bold text-emerald-800 inline-flex items-center gap-1"
                >
                  <Pencil className="w-3 h-3" /> Edit
                </button>
              </div>

              <QuestionPreviewContent question={q} indexLabel={qIdx + 1} />

              {showKeys && (
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
                  <strong className="block mb-1">Kunci Jawaban:</strong>
                  <AnswerKeyPreview question={q} />
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-slate-500">
            Total {questions.length} butir soal ditampilkan
          </span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
          >
            Tutup Pratinjau
          </button>
        </div>
      </div>
    </div>
  );
}

export interface MediaPickerModalProps {
  open: boolean;
  kind: 'IMAGE' | 'AUDIO';
  assets: readonly MediaAssetRow[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onSelect: (url: string) => void;
  onClose: () => void;
}

export function MediaPickerModal({
  open,
  kind,
  assets,
  loading,
  error,
  onRetry,
  onSelect,
  onClose,
}: MediaPickerModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState('');
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter((a) => (a.title || '').toLowerCase().includes(q));
  }, [assets, search]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-media-picker-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-2xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <h2 id="cbt-media-picker-title" className="text-sm font-bold text-slate-900 truncate">
            Pilih {kind === 'IMAGE' ? 'Gambar' : 'Audio'} dari Galeri R2
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup galeri media"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3 pb-2 border-b border-slate-100 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Cari judul ${kind === 'IMAGE' ? 'gambar' : 'audio'}...`}
              className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
            />
          </div>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1">
          {loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-5 h-5 animate-spin text-emerald-700" />
              <span>Memuat aset galeri media...</span>
            </div>
          ) : error ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-rose-700 font-medium">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Coba Lagi
              </button>
            </div>
          ) : assets.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              Belum ada media di galeri. Unggah terlebih dahulu di menu Galeri Gambar &amp; Audio.
            </p>
          ) : filteredAssets.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">
              Tidak ditemukan media yang cocok dengan kata kunci &ldquo;{search.trim()}&rdquo;.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filteredAssets.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    onSelect(a.file_url);
                    onClose();
                  }}
                  className="text-left p-2 rounded-xl border border-slate-200 hover:border-emerald-500 hover:bg-emerald-50/40 focus:outline-none focus:ring-2 focus:ring-emerald-500 transition min-h-[88px]"
                >
                  {a.asset_type === 'IMAGE' ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={resolveCbtMediaUrl(a.file_url, 'IMAGE')}
                      alt={a.title}
                      className="w-full h-24 object-contain bg-slate-50 rounded-lg mb-1.5"
                    />
                  ) : (
                    <div className="h-12 flex items-center justify-center bg-slate-50 rounded-lg mb-1.5 text-indigo-600">
                      <Music className="w-5 h-5" />
                    </div>
                  )}
                  <p className="text-[11px] font-semibold text-slate-800 truncate">{a.title}</p>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
          >
            Batal
          </button>
        </div>
      </div>
    </div>
  );
}

export interface ConfirmDeleteQuestionsModalProps {
  open: boolean;
  count: number;
  examTitle: string;
  isActiveExam: boolean;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDeleteQuestionsModal({
  open,
  count,
  examTitle,
  isActiveExam,
  busy,
  onConfirm,
  onClose,
}: ConfirmDeleteQuestionsModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose, busy);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-delete-questions-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <h2
              id="cbt-delete-questions-title"
              className="text-sm font-bold text-slate-900 truncate"
            >
              Konfirmasi Hapus Soal
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup konfirmasi hapus soal"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 text-xs text-slate-700 leading-relaxed">
          <p>
            Anda akan menghapus permanen <strong>{count}</strong> butir soal terpilih pada ujian{' '}
            <strong>{examTitle || 'CBT'}</strong>. Tindakan ini tidak dapat dibatalkan.
          </p>
          {isActiveExam && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 font-medium">
              Ujian ini sedang berstatus <strong>ACTIVE</strong>. Soal tidak dapat dihapus selama
              ujian aktif; ubah status ujian ke <strong>DRAFT</strong> terlebih dahulu pada menu
              Jadwal Ujian.
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 disabled:opacity-40"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={busy || isActiveExam}
            onClick={onConfirm}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            {busy ? 'Menghapus...' : `Hapus ${count} Soal`}
          </button>
        </div>
      </div>
    </div>
  );
}
