'use client';

import { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { CBT_QUESTION_TYPE_LABELS } from '@/lib/cbt/types';
import { prepareRichTextHtmlForRender } from '@/lib/security/rich-text';
import { formatClozeHtmlForDisplay } from '@/lib/domain/cbt';
import { RICH_TEXT_SAFE_CLASSES } from '@/lib/cbt/exam-runner-helpers';
import { ARABIC_TEXT_CLASS, hasArabicText } from '@/lib/text/arabic';
import {
  formatStudentAnswerSummary,
  isSafeCanvasImageUrl,
  type AnswerDetailRow,
  type AttemptResultRow,
  type EssayByQuestionItem,
  type EssayScoreDraft,
} from '@/lib/cbt/nilai-helpers';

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

export interface GradingDetailModalProps {
  target: AttemptResultRow | null;
  details: readonly AnswerDetailRow[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  essayScores: Record<string, EssayScoreDraft>;
  onChangeEssayScore: (questionId: string, next: EssayScoreDraft) => void;
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
}

export function GradingDetailModal({
  target,
  details,
  loading,
  error,
  onRetry,
  essayScores,
  onChangeEssayScore,
  busy,
  onSave,
  onClose,
}: GradingDetailModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const open = Boolean(target);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose, busy);

  if (!target) return null;

  const hasEssay = Object.keys(essayScores).length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-nilai-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-3xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2
              id="cbt-nilai-detail-title"
              className="text-sm font-bold text-slate-900 truncate"
            >
              Detail Jawaban &amp; Koreksi Esai — {target.student_name}
            </h2>
            <p className="text-xs text-slate-500 truncate">
              {target.classroom_name} · Nilai saat ini: <strong>{target.final_score}</strong>
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup modal detail jawaban"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto overflow-x-hidden min-h-0 space-y-3 flex-1">
          {loading ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
            </div>
          ) : error ? (
            <div className="py-10 text-center space-y-3 border border-rose-200 bg-rose-50/70 rounded-xl px-4">
              <p className="text-xs text-rose-700 font-medium">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-700 text-white text-xs font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Coba Lagi
              </button>
            </div>
          ) : details.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Belum ada rincian jawaban untuk sesi ujian ini.
            </div>
          ) : (
            details.map((d) => {
              const safeCanvas = isSafeCanvasImageUrl(d.essay_canvas_url);
              const formattedAnswer = formatStudentAnswerSummary(d.question_type, d.answer_json);
              return (
                <div
                  key={d.question_id}
                  className="p-3.5 sm:p-4 rounded-xl border border-slate-200 space-y-2.5 bg-white min-w-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-bold text-slate-700">
                      #{d.no} · {CBT_QUESTION_TYPE_LABELS[d.question_type]} (Maks {d.weight} poin)
                    </span>
                    <span className="font-bold text-emerald-700">
                      Skor: {d.score_awarded}/{d.weight}
                    </span>
                  </div>

                  <div
                    className={`prose prose-xs max-w-none text-slate-800 rich-text-content ${RICH_TEXT_SAFE_CLASSES}`}
                    dangerouslySetInnerHTML={{
                      __html: formatClozeHtmlForDisplay(
                        prepareRichTextHtmlForRender(d.content_html, 'block', {
                          proxyExternalMedia: true,
                        }),
                        d.question_type,
                        d.options_json
                      ),
                    }}
                  />

                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200/80 text-xs text-slate-800 min-w-0 break-words [overflow-wrap:anywhere]">
                    <strong>Jawaban Siswa:</strong> {formattedAnswer}
                  </div>

                  {safeCanvas && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={safeCanvas}
                      alt={`Kanvas jawaban soal #${d.no}`}
                      className="max-h-44 max-w-full rounded-lg border border-slate-200 object-contain"
                    />
                  )}

                  {d.question_type === 'ESAI' && (
                    <div className="pt-2.5 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {d.essay_rubric && (
                        <div className="sm:col-span-3 text-[11px] text-indigo-900 bg-indigo-50 border border-indigo-200 p-2.5 rounded-lg">
                          <strong>Rubrik:</strong>{' '}
                          <div
                            className="prose prose-xs max-w-none mt-0.5 break-words"
                            dangerouslySetInnerHTML={{
                              __html: prepareRichTextHtmlForRender(d.essay_rubric, 'block', {
                                proxyExternalMedia: true,
                              }),
                            }}
                          />
                        </div>
                      )}

                      {d.ai_suggested_score !== null && d.ai_suggested_score !== undefined && (
                        <div className="sm:col-span-3 text-[11px] text-amber-900 bg-amber-50 border border-amber-200 p-2 rounded-lg flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 font-bold">
                            <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                            Saran AI: {d.ai_suggested_score}/{d.weight} poin
                          </span>
                          {d.ai_feedback && <span className="text-amber-800">— {d.ai_feedback}</span>}
                        </div>
                      )}

                      <div>
                        <label
                          htmlFor={`essay-score-${d.question_id}`}
                          className="block text-[10px] font-semibold text-slate-600 mb-1"
                        >
                          Skor Esai (0 – {d.weight})
                        </label>
                        <input
                          id={`essay-score-${d.question_id}`}
                          type="number"
                          step="0.5"
                          min={0}
                          max={d.weight}
                          value={essayScores[d.question_id]?.score ?? d.score_awarded}
                          onChange={(e) =>
                            onChangeEssayScore(d.question_id, {
                              score: Number(e.target.value),
                              note: essayScores[d.question_id]?.note ?? '',
                            })
                          }
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs font-bold"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label
                          htmlFor={`essay-note-${d.question_id}`}
                          className="block text-[10px] font-semibold text-slate-600 mb-1"
                        >
                          Catatan Guru (Opsional)
                        </label>
                        <input
                          id={`essay-note-${d.question_id}`}
                          type="text"
                          maxLength={500}
                          value={essayScores[d.question_id]?.note ?? ''}
                          onChange={(e) =>
                            onChangeEssayScore(d.question_id, {
                              score: essayScores[d.question_id]?.score ?? d.score_awarded,
                              note: e.target.value,
                            })
                          }
                          placeholder="Umpan balik singkat..."
                          className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 flex flex-wrap justify-end gap-2 bg-slate-50 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 disabled:opacity-40"
          >
            Tutup
          </button>
          {hasEssay && (
            <button
              type="button"
              disabled={busy || loading}
              onClick={onSave}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {busy ? 'Menyimpan...' : 'Simpan & Hitung Ulang Nilai'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export interface SyncPenilaianModalProps {
  open: boolean;
  busy: boolean;
  pendingEssayCount: number;
  targetType: 'STS' | 'SAS' | 'SUMATIF';
  onChangeTargetType: (v: 'STS' | 'SAS' | 'SUMATIF') => void;
  label: string;
  onChangeLabel: (v: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

export function SyncPenilaianModal({
  open,
  busy,
  pendingEssayCount,
  targetType,
  onChangeTargetType,
  label,
  onChangeLabel,
  onConfirm,
  onClose,
}: SyncPenilaianModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose, busy);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-sync-penilaian-title"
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
          <h2 id="cbt-sync-penilaian-title" className="text-sm font-bold text-slate-900 truncate">
            Sinkronkan Nilai ke Modul Penilaian
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup modal sinkronisasi penilaian"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3.5 text-xs flex-1">
          {pendingEssayCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
              <span>
                Terdapat <strong>{pendingEssayCount} peserta</strong> yang soal esainya belum
                selesai dikoreksi. Jika disinkronkan sekarang, skor esai yang belum dikoreksi akan
                bernilai 0.
              </span>
            </div>
          )}

          <div>
            <label
              htmlFor="cbt-sync-target-type"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Tujuan Komponen Penilaian (<code>/portal/penilaian</code>)
            </label>
            <select
              id="cbt-sync-target-type"
              value={targetType}
              onChange={(e) => onChangeTargetType(e.target.value as typeof targetType)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
            >
              <option value="SUMATIF">Kolom Nilai Sumatif (PH / Kuis / LM)</option>
              <option value="STS">Nilai STS / PTS</option>
              <option value="SAS">Nilai SAS / PAS</option>
            </select>
          </div>

          {targetType === 'SUMATIF' && (
            <div>
              <label
                htmlFor="cbt-sync-label"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Nama Kolom Sumatif (Opsional)
              </label>
              <input
                id="cbt-sync-label"
                type="text"
                maxLength={80}
                value={label}
                onChange={(e) => onChangeLabel(e.target.value)}
                placeholder="Otomatis menggunakan judul ujian CBT"
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap justify-end gap-2 shrink-0">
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
            disabled={busy}
            onClick={onConfirm}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <UploadCloud className="w-3.5 h-3.5" />
            )}
            {busy ? 'Menyinkronkan...' : 'Sinkronkan Sekarang'}
          </button>
        </div>
      </div>
    </div>
  );
}

export interface PerQuestionEssayModalProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  list: readonly EssayByQuestionItem[];
  activeIdx: number;
  onChangeActiveIdx: (idx: number) => void;
  blindMode: boolean;
  onToggleBlindMode: () => void;
  draft: Record<string, EssayScoreDraft>;
  onChangeDraft: (key: string, next: EssayScoreDraft) => void;
  savingKey: string | null;
  savedKeys: ReadonlySet<string>;
  onSaveSingle: (attemptId: string, questionId: string) => void;
  onClose: () => void;
}

export function PerQuestionEssayModal({
  open,
  loading,
  error,
  onRetry,
  list,
  activeIdx,
  onChangeActiveIdx,
  blindMode,
  onToggleBlindMode,
  draft,
  onChangeDraft,
  savingKey,
  savedKeys,
  onSaveSingle,
  onClose,
}: PerQuestionEssayModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const isSaving = Boolean(savingKey);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose, isSaving);

  if (!open) return null;

  const activeQuestion = list[activeIdx] ?? null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-per-q-essay-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-4xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-4 sm:px-5 py-4 border-b border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 id="cbt-per-q-essay-title" className="text-sm font-extrabold text-slate-900">
              Koreksi Esai per Nomor Soal
            </h2>
            <p className="text-[11px] text-slate-500">
              Nilai jawaban seluruh peserta untuk 1 soal esai secara berurutan agar lebih cepat &amp;
              konsisten.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleBlindMode}
              className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 border transition ${
                blindMode
                  ? 'bg-indigo-700 border-indigo-700 text-white'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              {blindMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {blindMode ? 'Blind Grading: ON' : 'Blind Grading: OFF'}
            </button>
            <button
              type="button"
              disabled={isSaving}
              onClick={onClose}
              aria-label="Tutup modal koreksi esai per soal"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1">
          {loading ? (
            <div className="py-16 flex justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
            </div>
          ) : error ? (
            <div className="py-10 text-center space-y-3 border border-rose-200 bg-rose-50/70 rounded-xl px-4">
              <p className="text-xs text-rose-700 font-medium">{error}</p>
              <button
                type="button"
                onClick={onRetry}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-700 text-white text-xs font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Coba Lagi
              </button>
            </div>
          ) : list.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Ujian ini tidak memiliki soal bertipe Esai.
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                {list.map((eq, idx) => (
                  <button
                    key={eq.question_id}
                    type="button"
                    onClick={() => onChangeActiveIdx(idx)}
                    className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                      activeIdx === idx
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    Esai #{eq.no} (Maks {eq.weight} poin)
                  </button>
                ))}
              </div>

              {activeQuestion && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="text-[11px] font-bold text-slate-500">
                      Pertanyaan Esai #{activeQuestion.no} · Bobot Maksimal {activeQuestion.weight}{' '}
                      poin
                    </div>
                    <div
                      className="prose prose-sm max-w-none text-slate-900 break-words"
                      dangerouslySetInnerHTML={{
                        __html: prepareRichTextHtmlForRender(activeQuestion.content_html, 'block', {
                          proxyExternalMedia: true,
                        }),
                      }}
                    />
                    {activeQuestion.essay_rubric && (
                      <div className="p-2.5 rounded-lg bg-indigo-50 border border-indigo-200 text-xs text-indigo-900">
                        <strong>Rubrik Penskoran:</strong>
                        <div
                          className="prose prose-xs max-w-none mt-0.5 break-words"
                          dangerouslySetInnerHTML={{
                            __html: prepareRichTextHtmlForRender(
                              activeQuestion.essay_rubric,
                              'block',
                              { proxyExternalMedia: true }
                            ),
                          }}
                        />
                      </div>
                    )}
                  </div>

                  {activeQuestion.responses.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                      Belum ada peserta yang mengumpulkan jawaban untuk soal esai ini.
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {activeQuestion.responses.map((resp) => {
                        const qId = activeQuestion.question_id;
                        const draftKey = `${resp.attempt_id}:${qId}`;
                        const cur = draft[draftKey] || {
                          score: resp.score_awarded,
                          note: resp.grader_note || '',
                        };
                        const safeCanvas = isSafeCanvasImageUrl(resp.essay_canvas_url);
                        const isSaved = savedKeys.has(draftKey);
                        return (
                          <div
                            key={draftKey}
                            className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-extrabold text-slate-900">
                                {blindMode
                                  ? `${resp.blind_code} (Identitas Disembunyikan)`
                                  : `${resp.student_name} · ${resp.classroom_name}`}
                              </span>
                              <div className="flex items-center gap-2">
                                {isSaved && (
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold inline-flex items-center gap-1">
                                    <Check className="w-3 h-3" /> Tersimpan
                                  </span>
                                )}
                                <span className="text-[11px] font-bold text-emerald-700">
                                  Skor: {cur.score}/{activeQuestion.weight}
                                </span>
                              </div>
                            </div>

                            <div
                              dir={hasArabicText(resp.answer_text) ? 'rtl' : undefined}
                              lang={hasArabicText(resp.answer_text) ? 'ar' : undefined}
                              className={`min-w-0 max-w-full p-2.5 rounded-lg bg-slate-50 text-slate-800 whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
                                hasArabicText(resp.answer_text) ? ARABIC_TEXT_CLASS : 'text-xs'
                              }`}
                            >
                              {resp.answer_text || (
                                <span className="italic text-slate-400">(Jawaban teks kosong)</span>
                              )}
                            </div>

                            {safeCanvas && (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={safeCanvas}
                                alt="Kanvas siswa"
                                className="max-h-36 max-w-full rounded-lg border border-slate-200 object-contain"
                              />
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                              <div className="sm:col-span-3">
                                <label
                                  htmlFor={`perq-score-${draftKey}`}
                                  className="block text-[10px] font-semibold text-slate-600 mb-1"
                                >
                                  Skor (0–{activeQuestion.weight})
                                </label>
                                <input
                                  id={`perq-score-${draftKey}`}
                                  type="number"
                                  step="0.5"
                                  min={0}
                                  max={activeQuestion.weight}
                                  value={cur.score}
                                  onChange={(e) =>
                                    onChangeDraft(draftKey, {
                                      ...cur,
                                      score: Number(e.target.value),
                                    })
                                  }
                                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs font-bold"
                                />
                              </div>
                              <div className="sm:col-span-6">
                                <label
                                  htmlFor={`perq-note-${draftKey}`}
                                  className="block text-[10px] font-semibold text-slate-600 mb-1"
                                >
                                  Catatan Korektor (Opsional)
                                </label>
                                <input
                                  id={`perq-note-${draftKey}`}
                                  type="text"
                                  maxLength={500}
                                  value={cur.note}
                                  onChange={(e) =>
                                    onChangeDraft(draftKey, { ...cur, note: e.target.value })
                                  }
                                  placeholder="Catatan singkat..."
                                  className="w-full min-h-[38px] rounded-lg border border-slate-300 px-2.5 text-xs"
                                />
                              </div>
                              <div className="sm:col-span-3">
                                <button
                                  type="button"
                                  disabled={savingKey === draftKey}
                                  onClick={() => onSaveSingle(resp.attempt_id, qId)}
                                  className="w-full min-h-[38px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1 disabled:opacity-50"
                                >
                                  {savingKey === draftKey ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Save className="w-3.5 h-3.5" />
                                  )}
                                  Simpan
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 disabled:opacity-40"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}
