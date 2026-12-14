'use client';

import { useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Loader2, X, XCircle } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

interface KoperasiRevokeDocModalProps {
  open: boolean;
  referenceCode: string;
  title?: string;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (reason: string) => Promise<void> | void;
}

export function KoperasiRevokeDocModal(props: KoperasiRevokeDocModalProps) {
  if (!props.open) return null;
  return <KoperasiRevokeDocModalDialog {...props} />;
}

function KoperasiRevokeDocModalDialog({
  referenceCode,
  title,
  submitting,
  onClose,
  onConfirm,
}: KoperasiRevokeDocModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [reason, setReason] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  useFocusTrap(modalRef, true);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const clean = reason.trim();
    if (clean.length < 3) {
      setLocalError('Alasan pencabutan wajib diisi minimal 3 karakter.');
      return;
    }
    setLocalError(null);
    await onConfirm(clean);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="kop-revoke-doc-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[1px] sm:p-4"
    >
      <div
        ref={modalRef}
        className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-4 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 id="kop-revoke-doc-title" className="truncate text-sm font-bold text-slate-900">
                Cabut / Revoke Dokumen
              </h3>
              <p className="truncate font-mono text-[11px] text-slate-500">{referenceCode}</p>
            </div>
          </div>
          <button
            type="button"
            data-autofocus="true"
            disabled={submitting}
            onClick={onClose}
            aria-label="Tutup dialog pencabutan"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900">
            {title && <p className="font-bold mb-1">{title}</p>}
            <p className="leading-relaxed">
              Setelah dicabut, hasil scan QR di halaman <b>/verifikasi</b> akan menampilkan status{' '}
              <b>DOKUMEN DICABUT / TIDAK BERLAKU</b> beserta alasan pencabutan, dan akses unduh PDF
              publik otomatis dinonaktifkan.
            </p>
          </div>

          <div>
            <label className="mb-1 block font-bold text-slate-700">
              Alasan Pencabutan (Wajib)
            </label>
            <textarea
              rows={3}
              value={reason}
              disabled={submitting}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Contoh: Koreksi data nominal, Kontrak dibatalkan, atau Salah pilih penandatangan..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900"
            />
          </div>

          {localError && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-semibold text-rose-700">
              {localError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 font-bold text-white hover:bg-rose-700 disabled:opacity-50 transition"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <XCircle className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{submitting ? 'Mencabut...' : 'Konfirmasi Cabut Dokumen'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
