'use client';

import { useEffect, useId, useRef } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Award,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  ExternalLink,
  EyeOff,
  FileCheck2,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { CBT_EXAM_CATEGORY_LABELS } from '@/lib/cbt/types';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type { CbtStudentExamItem } from '@/lib/cbt/student-dashboard-helpers';
import {
  buildSafeAttemptResultHref,
  classifyStudentGrade,
  formatStudentScore,
  formatSubmittedTimestamp,
  isEssayGradingPending,
} from '@/lib/cbt/student-grades-helpers';

interface CbtGradeDetailModalProps {
  exam: CbtStudentExamItem | null;
  onClose: () => void;
}

function CbtGradeDetailModalBody({
  exam,
  onClose,
}: {
  exam: CbtStudentExamItem;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useFocusTrap(dialogRef, true);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const classification = classifyStudentGrade(exam);
  const essayPending = isEssayGradingPending(exam);
  const rawScore = exam.attempt?.final_score;
  const deltaKkm =
    typeof rawScore === 'number' && Number.isFinite(rawScore)
      ? Math.round((rawScore - exam.passing_grade) * 100) / 100
      : null;
  const safeHref = buildSafeAttemptResultHref(exam.attempt?.id);
  const violations = exam.attempt?.violation_count ?? 0;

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
        <div className="shrink-0 flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-bold uppercase tracking-wide text-emerald-700">
                {CBT_EXAM_CATEGORY_LABELS[exam.category]}
              </span>
              {exam.schedule?.name && (
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[10px] font-semibold text-slate-600 truncate max-w-full">
                  {exam.schedule.name}
                </span>
              )}
            </div>
            <h3
              id={titleId}
              className="text-base font-extrabold text-slate-900 leading-snug break-words"
            >
              {exam.title}
            </h3>
            <p className="text-xs text-slate-500 break-words">
              {exam.subject_name}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup ringkasan nilai"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {classification === 'TUNTAS' || classification === 'BELUM_TUNTAS' ? (
            <div
              className={`rounded-2xl border p-4 flex items-center justify-between gap-3 ${
                classification === 'TUNTAS'
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : 'border-rose-200 bg-rose-50/70'
              }`}
            >
              <div className="space-y-1 min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                  Nilai Akhir Ujian
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1 text-xs font-bold ${
                      classification === 'TUNTAS'
                        ? 'text-emerald-800'
                        : 'text-rose-800'
                    }`}
                  >
                    {classification === 'TUNTAS' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 shrink-0" />
                    )}
                    {classification === 'TUNTAS'
                      ? 'Tuntas KKM'
                      : 'Belum Tuntas KKM'}
                  </span>
                  {deltaKkm !== null && (
                    <span className="text-[11px] font-semibold text-slate-600 tabular-nums">
                      ({deltaKkm >= 0 ? `+${formatStudentScore(deltaKkm)}` : formatStudentScore(deltaKkm)} dari KKM {exam.passing_grade})
                    </span>
                  )}
                </div>
              </div>
              <div className="text-3xl font-extrabold text-slate-900 tabular-nums shrink-0">
                {formatStudentScore(rawScore)}
              </div>
            </div>
          ) : classification === 'MENUNGGU' ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3">
              <Clock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-amber-950">
                <p className="font-bold">Menunggu Penilaian Guru</p>
                <p className="leading-relaxed text-amber-900">
                  Jawaban ujian Anda sudah tercatat, namun nilai akhir belum tersedia atau masih menunggu proses koreksi.
                </p>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 flex items-start gap-3">
              <EyeOff className="w-5 h-5 text-slate-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-slate-800">
                <p className="font-bold">Nilai Disembunyikan Sementara</p>
                <p className="leading-relaxed text-slate-600">
                  Pengaturan ujian atau panitia saat ini menonaktifkan tampilan nilai untuk peserta pada ujian ini.
                </p>
              </div>
            </div>
          )}

          {essayPending && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                <strong>Menunggu Koreksi Esai:</strong> Soal uraian sedang dalam antrean pemeriksaan guru. Nilai akhir dapat berubah setelah koreksi selesai.
              </span>
            </div>
          )}

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <dt className="text-[11px] font-semibold text-slate-500 inline-flex items-center gap-1">
                <Award className="w-3.5 h-3.5 text-emerald-600" />
                <span>Standar KKM</span>
              </dt>
              <dd className="mt-0.5 font-extrabold text-slate-900 tabular-nums">
                {exam.passing_grade}
              </dd>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <dt className="text-[11px] font-semibold text-slate-500 inline-flex items-center gap-1">
                <FileCheck2 className="w-3.5 h-3.5 text-indigo-600" />
                <span>Durasi Ujian</span>
              </dt>
              <dd className="mt-0.5 font-extrabold text-slate-900 tabular-nums">
                {exam.duration_minutes} menit
              </dd>
            </div>
            <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
              <dt className="text-[11px] font-semibold text-slate-500 inline-flex items-center gap-1">
                <CalendarCheck2 className="w-3.5 h-3.5 text-sky-600" />
                <span>Waktu Dikumpulkan</span>
              </dt>
              <dd className="mt-0.5 font-bold text-slate-900">
                {formatSubmittedTimestamp(exam.attempt?.submitted_at)}
              </dd>
            </div>
          </dl>

          {violations > 0 && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
              <span>
                Tercatat <strong className="tabular-nums">{violations}</strong> peringatan pengawasan selama sesi ujian ini.
              </span>
            </div>
          )}
        </div>

        <div className="shrink-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t border-slate-100 px-5 py-3.5 bg-slate-50/60">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700"
          >
            Tutup
          </button>
          {safeHref && (
            <Link
              href={safeHref}
              onClick={onClose}
              className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
            >
              <span>Buka Rincian Lengkap</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export function CbtGradeDetailModal({
  exam,
  onClose,
}: CbtGradeDetailModalProps) {
  if (!exam) return null;
  return <CbtGradeDetailModalBody exam={exam} onClose={onClose} />;
}
