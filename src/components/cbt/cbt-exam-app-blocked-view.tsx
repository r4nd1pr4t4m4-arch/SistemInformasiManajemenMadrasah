'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, Download, ExternalLink, Smartphone, X } from 'lucide-react';
import { useCbtBodyScrollLock } from '@/lib/cbt/modal-scroll-lock';

export interface ExamAppBlockInfo {
  code: 'EXAM_APP_REQUIRED' | 'EXAM_APP_OUTDATED';
  message: string;
  detectedVersion?: string | null;
  minVersion?: string;
  downloadUrl?: string | null;
  mirrorUrl?: string | null;
  midExam?: boolean;
  examTitle?: string | null;
}

export function extractExamAppBlockInfo(
  status: number,
  payload: unknown,
  options?: { midExam?: boolean; examTitle?: string | null }
): ExamAppBlockInfo | null {
  if (status !== 403 || !payload || typeof payload !== 'object') return null;
  const p = payload as {
    code?: string;
    error?: string;
    detectedVersion?: string | null;
    minVersion?: string;
    downloadUrl?: string | null;
    mirrorUrl?: string | null;
  };
  if (p.code !== 'EXAM_APP_REQUIRED' && p.code !== 'EXAM_APP_OUTDATED') {
    return null;
  }
  return {
    code: p.code,
    message:
      p.error ||
      (p.code === 'EXAM_APP_OUTDATED'
        ? `Versi aplikasi UjianGuard Anda sudah usang. Minimal versi ${p.minVersion || '1.0'}.`
        : 'Ujian ini wajib dikerjakan menggunakan aplikasi Android UjianGuard.'),
    detectedVersion: p.detectedVersion ?? null,
    minVersion: p.minVersion,
    downloadUrl: p.downloadUrl ?? null,
    mirrorUrl: p.mirrorUrl ?? null,
    midExam: options?.midExam,
    examTitle: options?.examTitle ?? null,
  };
}

function DownloadActionButtons({
  downloadUrl,
  mirrorUrl,
  isOutdated,
}: {
  downloadUrl?: string | null;
  mirrorUrl?: string | null;
  isOutdated: boolean;
}) {
  if (!downloadUrl && !mirrorUrl) return null;
  const isInternalDownload = Boolean(downloadUrl && downloadUrl.startsWith('/'));

  return (
    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 w-full min-w-0">
      {downloadUrl && (
        <a
          href={downloadUrl}
          {...(isInternalDownload
            ? { download: '' }
            : { target: '_blank', rel: 'noopener noreferrer' })}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition text-center"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>{isOutdated ? 'Perbarui UjianGuard' : 'Unduh UjianGuard'}</span>
        </a>
      )}
      {mirrorUrl && (
        <a
          href={mirrorUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-2 transition text-center"
        >
          <ExternalLink className="w-4 h-4 shrink-0" />
          <span>Unduh Alternatif (Mirror)</span>
        </a>
      )}
    </div>
  );
}

export function CbtExamAppWarningModal({
  info,
  onClose,
}: {
  info: ExamAppBlockInfo | null;
  onClose: () => void;
}) {
  const isOpen = Boolean(info);
  useCbtBodyScrollLock(isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!info) return null;
  const isOutdated = info.code === 'EXAM_APP_OUTDATED';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-app-guard-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden my-auto">
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isOutdated
                  ? 'bg-amber-50 text-amber-600 border border-amber-200'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              }`}
            >
              {isOutdated ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <Smartphone className="w-5 h-5" />
              )}
            </div>
            <div className="min-w-0">
              <h3
                id="cbt-app-guard-modal-title"
                className="text-sm font-extrabold text-slate-900 leading-snug break-words"
              >
                {isOutdated
                  ? 'Pembaruan Aplikasi UjianGuard Diperlukan'
                  : 'Wajib Menggunakan Aplikasi UjianGuard'}
              </h3>
              {info.examTitle && (
                <p className="text-[11px] text-slate-500 truncate">{info.examTitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto min-w-0">
          <p className="text-xs leading-relaxed text-slate-700 break-words">{info.message}</p>

          {isOutdated && info.minVersion && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-[11px] text-amber-900 space-y-0.5 break-words">
              <p>
                Versi terdeteksi:{' '}
                <strong>{info.detectedVersion ? `v${info.detectedVersion}` : '-'}</strong>
              </p>
              <p>
                Versi minimal yang diizinkan: <strong>v{info.minVersion}</strong>
              </p>
            </div>
          )}

          <DownloadActionButtons
            downloadUrl={info.downloadUrl}
            mirrorUrl={info.mirrorUrl}
            isOutdated={isOutdated}
          />

          <div className="pt-2 border-t border-slate-100 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] w-full sm:w-auto px-4 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition"
            >
              Mengerti
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function CbtExamAppBlockedScreen({ info }: { info: ExamAppBlockInfo }) {
  const isOutdated = info.code === 'EXAM_APP_OUTDATED';

  return (
    <div className="min-h-[100dvh] overflow-x-hidden bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl bg-white border border-slate-200 shadow-lg p-5 sm:p-8 text-center space-y-5 min-w-0">
        <div
          className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center ${
            isOutdated
              ? 'bg-amber-50 text-amber-600 border border-amber-200'
              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          }`}
        >
          {isOutdated ? (
            <AlertTriangle className="w-7 h-7" />
          ) : (
            <Smartphone className="w-7 h-7" />
          )}
        </div>

        <div className="space-y-2 min-w-0">
          <h1 className="text-base sm:text-lg font-extrabold text-slate-900 break-words">
            {isOutdated
              ? 'Versi Aplikasi UjianGuard Sudah Usang'
              : 'Wajib Menggunakan Aplikasi UjianGuard'}
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed break-words">
            {info.message}
          </p>
        </div>

        {info.midExam && (
          <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-900 leading-relaxed break-words">
            <strong>Jawaban Anda tetap aman tersimpan.</strong> Silakan buka kembali halaman ujian
            ini melalui aplikasi Android <strong>UjianGuard</strong> untuk melanjutkan pengerjaan.
          </div>
        )}

        {isOutdated && info.minVersion && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 break-words">
            Versi terdeteksi:{' '}
            <strong>{info.detectedVersion ? `v${info.detectedVersion}` : '-'}</strong> · Minimal
            versi: <strong>v{info.minVersion}</strong>
          </div>
        )}

        <DownloadActionButtons
          downloadUrl={info.downloadUrl}
          mirrorUrl={info.mirrorUrl}
          isOutdated={isOutdated}
        />

        <div className="pt-2">
          <Link
            href="/cbt"
            className="min-h-[40px] w-full sm:w-auto px-4 py-2 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Kembali ke Dashboard CBT</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
