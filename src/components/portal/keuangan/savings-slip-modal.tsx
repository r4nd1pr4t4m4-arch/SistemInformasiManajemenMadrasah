'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Download,
  Loader2,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { downloadSavingsSlipPng, type SavingsSlipData } from '@/lib/cards/savings-slip-png';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

function formatSlipDate(dateStr: string | null | undefined): string {
  const d = dateStr ? new Date(dateStr) : new Date();
  if (Number.isNaN(d.getTime())) return String(dateStr || '-');
  return d.toLocaleString('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function SavingsSlipModal({
  slip,
  onClose,
}: {
  slip: SavingsSlipData;
  onClose: () => void;
}) {
  const school = useInstitutionSettings();
  const [downloading, setDownloading] = useState(false);
  const [downloadErrorState, setDownloadErrorState] = useState<{
    ref: string;
    message: string;
  } | null>(null);
  const downloadError =
    downloadErrorState?.ref === slip.referenceNumber ? downloadErrorState.message : null;
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  const downloadingRef = useRef(false);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !downloadingRef.current) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const isTarik = slip.transactionType === 'TARIK';
  const feeAmt = Number(slip.feeAmount) || 0;
  const feePct = Number(slip.feePercentage) || 0;
  const netAmt = Number(slip.netAmount ?? slip.amount - feeAmt);

  async function handleDownload() {
    if (downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloading(true);
    setDownloadErrorState(null);
    try {
      await downloadSavingsSlipPng(slip, school.name || 'SiM-M — Tabungan Digital');
    } catch {
      setDownloadErrorState({
        ref: slip.referenceNumber,
        message: 'Gagal membuat file PNG slip. Silakan coba lagi.',
      });
    } finally {
      downloadingRef.current = false;
      setDownloading(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="savings-slip-modal-title"
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropDownRef.current && !downloadingRef.current) {
          onClose();
        }
        backdropDownRef.current = false;
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 mt-auto sm:my-auto"
      >
        {/* Modern Slip Header */}
        <div
          className={`p-5 sm:p-6 text-white relative shrink-0 ${
            isTarik
              ? 'bg-gradient-to-br from-slate-900 to-amber-900'
              : 'bg-gradient-to-br from-emerald-900 to-teal-800'
          }`}
        >
          <button
            type="button"
            disabled={downloading}
            onClick={onClose}
            aria-label="Tutup modal slip"
            className="absolute top-3.5 right-3.5 min-h-[44px] min-w-[44px] sm:min-h-[40px] sm:min-w-[40px] flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/60"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>

          <p className="text-[10px] font-bold uppercase tracking-widest text-white/75 pr-8 break-words">
            {school.name || 'Tabungan Digital'}
          </p>
          <h3
            id="savings-slip-modal-title"
            className="text-lg font-black mt-1 flex items-center gap-2 pr-8"
          >
            {isTarik ? (
              <ArrowDownRight className="w-5 h-5 text-amber-300 shrink-0" />
            ) : (
              <ArrowUpRight className="w-5 h-5 text-emerald-300 shrink-0" />
            )}
            <span>{isTarik ? 'Slip Penarikan Tabungan' : 'Slip Setoran Tabungan'}</span>
          </h3>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/15 font-semibold text-[11px]">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" /> Berhasil
            </span>
            <span className="font-mono text-[11px] text-white/85 break-all">
              {slip.referenceNumber}
            </span>
          </div>
        </div>

        {/* Slip Body */}
        <div className="p-5 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1 min-h-0">
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase text-slate-400">Pemilik Rekening</p>
              <p className="text-sm font-bold text-slate-900 mt-0.5 break-words">
                {slip.ownerName}
              </p>
              <p className="text-[11px] text-slate-500">
                Kategori: {slip.ownerType || 'UMUM'}
              </p>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="text-[10px] font-semibold uppercase text-slate-400">No. Rekening</p>
              <p className="font-mono font-bold text-slate-800 mt-0.5 break-all">
                {slip.accountNumber}
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap justify-between gap-2 py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Waktu Transaksi</span>
              <span className="font-semibold text-slate-800">
                {formatSlipDate(slip.transactionDate)}
              </span>
            </div>

            <div className="flex flex-wrap justify-between gap-2 py-1.5 border-b border-slate-100">
              <span className="text-slate-500">
                {isTarik ? 'Nominal Penarikan Saldo' : 'Nominal Setoran'}
              </span>
              <strong className="text-slate-900 tabular-nums">
                {formatRupiah(Number(slip.amount) || 0)}
              </strong>
            </div>

            {isTarik && (
              <div className="flex flex-wrap justify-between gap-2 py-1.5 border-b border-slate-100 text-rose-600">
                <span>Potongan Fee ({feePct}%)</span>
                <strong className="tabular-nums">
                  {feeAmt > 0 ? `- ${formatRupiah(feeAmt)}` : 'Rp 0'}
                </strong>
              </div>
            )}

            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-emerald-900">
                {isTarik ? 'Diterima Bersih Tunai' : 'Masuk ke Rekening'}
              </span>
              <span className="text-base font-black text-emerald-700 tabular-nums">
                {formatRupiah(isTarik ? netAmt : Number(slip.amount) || 0)}
              </span>
            </div>

            <div className="flex flex-wrap justify-between gap-2 py-1.5">
              <span className="text-slate-500 font-medium">Saldo Rekening Akhir</span>
              <strong className="text-slate-900 font-mono tabular-nums">
                {formatRupiah(Number(slip.balanceAfter) || 0)}
              </strong>
            </div>

            {slip.notes && (
              <p className="text-[11px] text-slate-500 bg-slate-50 rounded-xl px-3 py-2 border border-slate-100 break-words">
                Catatan: {slip.notes}
              </p>
            )}
          </div>

          {downloadError && (
            <div
              role="alert"
              className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11px] text-rose-700 flex items-center gap-2"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{downloadError}</span>
            </div>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:px-6 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={downloading}
            onClick={onClose}
            className="min-h-[44px] sm:min-h-[40px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 font-semibold text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            aria-busy={downloading || undefined}
            className="flex-1 min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 bg-slate-900 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-2.5 px-4 rounded-xl text-xs transition shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            {downloading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Menyiapkan PNG...
              </>
            ) : (
              <>
                <Download className="w-4 h-4" /> Unduh Slip PNG
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
