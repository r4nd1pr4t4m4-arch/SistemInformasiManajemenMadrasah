'use client';

import { useEffect, useId, useRef } from 'react';
import { AlertTriangle, RotateCcw, Sparkles, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { useCbtBodyScrollLock } from '@/lib/cbt/modal-scroll-lock';
import type { PreviewSimulationSummary } from '@/lib/cbt/exam-preview-helpers';

interface CbtPreviewSimulationModalProps {
  open: boolean;
  kkm: number;
  summary: PreviewSimulationSummary;
  onSelectQuestion: (idx: number) => void;
  onReset: () => void;
  onClose: () => void;
}

function PreviewSimulationModalBody({
  kkm,
  summary,
  onSelectQuestion,
  onReset,
  onClose,
}: Omit<CbtPreviewSimulationModalProps, 'open'>) {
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

  const hasQualityIssues =
    summary.invalidPgkItems.length > 0 || summary.invalidTextItems.length > 0;
  const passedKkm = summary.scaledScore >= kkm;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={onClose}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden"
      >
        {/* Sticky Header */}
        <div className="shrink-0 flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0 space-y-0.5">
            <h3
              id={titleId}
              className="text-sm sm:text-base font-extrabold text-slate-900 inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
              <span>Ringkasan Simulasi Pratinjau</span>
            </h3>
            <p className="text-[11px] text-slate-500">
              Simulasi lokal — tidak tercatat sebagai nilai siswa.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup ringkasan simulasi"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {/* 2-Col KPI Grid */}
          <div className="grid grid-cols-2 gap-2.5 text-center">
            <div
              className={`p-3.5 rounded-xl border ${
                passedKkm
                  ? 'bg-emerald-50 border-emerald-200'
                  : 'bg-rose-50 border-rose-200'
              }`}
            >
              <p
                className={`text-[11px] font-semibold ${
                  passedKkm ? 'text-emerald-800' : 'text-rose-800'
                }`}
              >
                Skor Otomatis
              </p>
              <p
                className={`text-2xl font-extrabold mt-0.5 tabular-nums ${
                  passedKkm ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {summary.scaledScore}
              </p>
              <p
                className={`text-[10px] font-semibold tabular-nums ${
                  passedKkm ? 'text-emerald-700/80' : 'text-rose-700/80'
                }`}
              >
                KKM: {kkm} ({passedKkm ? 'Tuntas' : 'Belum Tuntas'})
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] font-semibold text-slate-600">Soal Objektif Benar</p>
              <p className="text-2xl font-extrabold text-slate-900 mt-0.5 tabular-nums">
                {summary.correctObjCount}/{summary.totalObjCount}
              </p>
              <p className="text-[10px] text-slate-500 tabular-nums">
                Bobot: {summary.earnedWeight}/{summary.totalAllWeight}
              </p>
            </div>
          </div>

          {/* 3-Col Status Strip */}
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-2.5 py-2">
              <p className="text-base font-extrabold text-emerald-800 tabular-nums">
                {summary.answeredCount}
              </p>
              <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                Dijawab
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2">
              <p className="text-base font-extrabold text-slate-800 tabular-nums">
                {summary.unansweredCount}
              </p>
              <p className="text-[10px] font-bold uppercase tracking-wide text-slate-600">
                Belum
              </p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/60 px-2.5 py-2">
              <p className="text-base font-extrabold text-amber-800 tabular-nums">
                {summary.flaggedCount}
              </p>
              <p className="text-[10px] font-bold uppercase tracking-wide text-amber-700">
                Ragu-ragu
              </p>
            </div>
          </div>

          {summary.essayCount > 0 && (
            <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-xl p-3 leading-relaxed">
              Terdapat <strong className="tabular-nums">{summary.essayCount} soal Esai</strong>{' '}
              yang dinilai secara manual oleh guru pada ujian sesungguhnya.
            </p>
          )}

          {hasQualityIssues && (
            <div className="rounded-xl border border-rose-200 bg-rose-50/75 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2 text-xs font-bold text-rose-900">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>Diagnostik Validasi Simulasi</span>
              </div>

              {summary.invalidPgkItems.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold text-rose-800">
                    Pilihan Ganda Kompleks belum valid (hanya 1 opsi atau semua opsi):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {summary.invalidPgkItems.map((it) => (
                      <button
                        key={`pgk-${it.no}`}
                        type="button"
                        onClick={() => {
                          onSelectQuestion(it.idx);
                          onClose();
                        }}
                        title={it.reason}
                        className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 text-[11px] font-extrabold"
                      >
                        Soal #{it.no}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {summary.invalidTextItems.length > 0 && (
                <div className="space-y-1">
                  <p className="text-[11px] font-semibold text-rose-800">
                    Jawaban Isian / Esai terdeteksi tidak bermakna:
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {summary.invalidTextItems.map((it) => (
                      <button
                        key={`txt-${it.no}`}
                        type="button"
                        onClick={() => {
                          onSelectQuestion(it.idx);
                          onClose();
                        }}
                        title={it.reason}
                        className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-800 hover:bg-rose-100 text-[11px] font-extrabold"
                      >
                        Soal #{it.no}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="shrink-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t border-slate-100 px-5 py-3.5 bg-slate-50/60">
          <button
            type="button"
            onClick={onReset}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Ulangi Simulasi
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
          >
            Lanjut Periksa Soal
          </button>
        </div>
      </div>
    </div>
  );
}

export function CbtPreviewSimulationModal(props: CbtPreviewSimulationModalProps) {
  if (!props.open) return null;
  return (
    <PreviewSimulationModalBody
      kkm={props.kkm}
      summary={props.summary}
      onSelectQuestion={props.onSelectQuestion}
      onReset={props.onReset}
      onClose={props.onClose}
    />
  );
}
