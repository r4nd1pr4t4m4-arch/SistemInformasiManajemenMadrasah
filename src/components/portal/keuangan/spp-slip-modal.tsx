'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, Loader2, Receipt, X } from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { downloadSppSlipPng, type SppSlipData } from '@/lib/cards/spp-slip-png';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

export function SppSlipModal({
  slip,
  onClose,
}: {
  slip: SppSlipData;
  onClose: () => void;
}) {
  const school = useInstitutionSettings();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);

  useFocusTrap(dialogRef, true);

  const handleSafeClose = useCallback(() => {
    if (downloading) return;
    onClose();
  }, [downloading, onClose]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !downloading) {
        e.preventDefault();
        handleSafeClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [downloading, handleSafeClose]);

  const isLunas = slip.status === 'LUNAS' || Boolean(slip.isSiblingExempt);
  const isKomite = (slip.feeCategory || slip.feeName || '').toUpperCase().includes('KOMITE');
  const remaining = Math.max(0, (Number(slip.amount) || 0) - (Number(slip.paidAmount) || 0));
  const refCode = slip.referenceNumber || `SPP-${slip.billId.slice(0, 8).toUpperCase()}`;

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      await downloadSppSlipPng(slip, school.name || 'SiM-M — Keuangan Madrasah');
    } catch {
      setDownloadError('Gagal membuat file PNG slip. Silakan coba lagi.');
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="spp-slip-modal-title"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          handleSafeClose();
        }
        backdropMouseDownRef.current = false;
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div
        ref={dialogRef}
        className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
      >
        {/* Header */}
        <div
          className={`p-5 sm:p-6 text-white relative shrink-0 ${
            isLunas
              ? 'bg-gradient-to-br from-slate-900 to-emerald-800'
              : 'bg-gradient-to-br from-slate-900 to-amber-800'
          }`}
        >
          <button
            type="button"
            disabled={downloading}
            onClick={handleSafeClose}
            aria-label="Tutup modal slip SPP"
            className="absolute top-3.5 right-3.5 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-50 text-white transition"
            title="Tutup"
          >
            <X className="w-4 h-4" />
          </button>

          <p className="text-[10px] font-bold uppercase tracking-widest text-white/75 pr-10 break-words">
            {school.name || 'Administrasi Keuangan'}
          </p>
          <h3
            id="spp-slip-modal-title"
            className="text-lg font-black mt-1 flex items-center gap-2 pr-10"
          >
            <Receipt className="w-5 h-5 text-emerald-300 shrink-0" />
            <span>{isKomite ? 'Slip Pembayaran Iuran Komite' : 'Slip Pembayaran SPP'}</span>
          </h3>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/15 font-semibold text-[11px]">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
              {slip.isSiblingExempt ? 'Gratis Saudara' : slip.status}
            </span>
            <span className="font-mono text-[11px] text-white/85 break-all">{refCode}</span>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 sm:p-6 space-y-4 text-xs overflow-y-auto flex-1 min-h-0">
          <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold uppercase text-slate-400">Nama Siswa</p>
              <p className="text-sm font-bold text-slate-900 mt-0.5 break-words">
                {slip.studentName}
              </p>
              <p className="text-[11px] text-slate-500 break-words">
                {slip.feeName}
                {slip.periodLabel ? ` • ${slip.periodLabel}` : ''}
              </p>
            </div>
            <div className="text-left sm:text-right shrink-0">
              <p className="text-[10px] font-semibold uppercase text-slate-400">NIS</p>
              <p className="font-mono font-bold text-slate-800 mt-0.5">{slip.studentNis || '-'}</p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap justify-between gap-2 py-1.5 border-b border-slate-100">
              <span className="text-slate-500">Nominal Tagihan</span>
              <strong className="text-slate-900 tabular-nums">
                {slip.isSiblingExempt && slip.originalAmount ? (
                  <>
                    <span className="line-through text-slate-400 mr-1.5">
                      {formatRupiah(Number(slip.originalAmount))}
                    </span>
                    <span className="text-emerald-700">Rp 0</span>
                  </>
                ) : (
                  formatRupiah(Number(slip.amount) || 0)
                )}
              </strong>
            </div>

            {slip.discountAmount && Number(slip.discountAmount) > 0 && !slip.isSiblingExempt && (
              <div className="flex flex-wrap justify-between gap-2 py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Potongan / Diskon</span>
                <strong className="text-emerald-700 tabular-nums">
                  - {formatRupiah(Number(slip.discountAmount))}
                </strong>
              </div>
            )}

            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-emerald-900">Total Sudah Dibayar</span>
              <span className="text-base font-black text-emerald-700 tabular-nums">
                {formatRupiah(Number(slip.paidAmount) || 0)}
              </span>
            </div>

            <div className="flex flex-wrap justify-between gap-2 py-1.5 border-b border-slate-100">
              <span className="text-slate-500 font-medium">Sisa Tagihan</span>
              <strong className={`tabular-nums ${remaining > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                {formatRupiah(remaining)}
              </strong>
            </div>

            {slip.paymentMethod && (
              <div className="flex flex-wrap justify-between gap-2 py-1 border-b border-slate-100">
                <span className="text-slate-500">Metode Pembayaran</span>
                <strong className="text-slate-800">{slip.paymentMethod}</strong>
              </div>
            )}

            {slip.paymentDate && (
              <div className="flex flex-wrap justify-between gap-2 py-1">
                <span className="text-slate-500">Tanggal Bayar</span>
                <strong className="text-slate-800 tabular-nums">
                  {Number.isNaN(Date.parse(slip.paymentDate))
                    ? slip.paymentDate
                    : new Date(slip.paymentDate).toLocaleDateString('id-ID', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                </strong>
              </div>
            )}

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

        {/* Footer */}
        <div className="px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={downloading}
            onClick={handleSafeClose}
            className="min-h-[44px] sm:min-h-[40px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 font-semibold text-xs transition"
          >
            Tutup
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading}
            aria-busy={downloading || undefined}
            className="flex-1 min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-2 bg-slate-900 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold py-2.5 px-4 rounded-xl text-xs transition shadow-xs"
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
