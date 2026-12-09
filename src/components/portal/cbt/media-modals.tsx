'use client';

import { useEffect, useRef } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Image as ImageIcon,
  Loader2,
  Music,
  Trash2,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';
import {
  formatMediaBytes,
  type CbtMediaAssetRow,
} from '@/lib/cbt/media-helpers';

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

function formatWibDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(dt);
}

export interface MediaPreviewModalProps {
  asset: CbtMediaAssetRow | null;
  copied: boolean;
  canDelete: boolean;
  onCopy: (asset: CbtMediaAssetRow) => void;
  onRequestDelete: (asset: CbtMediaAssetRow) => void;
  onClose: () => void;
}

export function MediaPreviewModal({
  asset,
  copied,
  canDelete,
  onCopy,
  onRequestDelete,
  onClose,
}: MediaPreviewModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const open = Boolean(asset);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose);

  if (!asset) return null;

  const resolvedUrl = resolveCbtMediaUrl(asset.file_url, asset.asset_type);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-media-preview-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-xl max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              {asset.asset_type === 'IMAGE' ? (
                <ImageIcon className="w-4 h-4" />
              ) : (
                <Music className="w-4 h-4" />
              )}
            </div>
            <h2
              id="cbt-media-preview-title"
              className="text-sm font-bold text-slate-900 truncate"
            >
              {asset.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau media"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1 space-y-4">
          {asset.asset_type === 'IMAGE' ? (
            <div className="rounded-xl border border-slate-200 bg-slate-100/80 p-2 flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolvedUrl}
                alt={asset.title}
                className="max-h-[52dvh] max-w-full rounded-lg object-contain"
              />
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <p className="text-[11px] font-semibold text-slate-600">
                Pemutar Audio CBT
              </p>
              <audio
                controls
                preload="metadata"
                src={resolvedUrl}
                className="w-full max-w-full"
              />
            </div>
          )}

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs bg-slate-50 border border-slate-200 rounded-xl p-3.5">
            <div>
              <dt className="text-[10px] font-semibold uppercase text-slate-500">
                Tipe &amp; Format
              </dt>
              <dd className="font-semibold text-slate-800 mt-0.5 break-all">
                {asset.asset_type} · {asset.mime_type || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase text-slate-500">
                Ukuran Berkas
              </dt>
              <dd className="font-semibold text-slate-800 mt-0.5">
                {formatMediaBytes(asset.file_size)}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase text-slate-500">
                Diunggah Oleh
              </dt>
              <dd className="font-semibold text-slate-800 mt-0.5 truncate">
                {asset.uploaded_by_name || 'Guru/Admin'}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] font-semibold uppercase text-slate-500">
                Waktu Unggah (WIB)
              </dt>
              <dd className="font-semibold text-slate-800 mt-0.5">
                {formatWibDateTime(asset.created_at)}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-[10px] font-semibold uppercase text-slate-500">
                URL Media CBT
              </dt>
              <dd className="font-mono text-[11px] text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 mt-1 break-all">
                {asset.file_url}
              </dd>
            </div>
          </dl>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div>
            {canDelete && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onRequestDelete(asset);
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus Media
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onCopy(asset)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  Tersalin
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Salin URL
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface ConfirmDeleteMediaModalProps {
  asset: CbtMediaAssetRow | null;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDeleteMediaModal({
  asset,
  busy,
  onConfirm,
  onClose,
}: ConfirmDeleteMediaModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const open = Boolean(asset);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose, busy);

  if (!asset) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-media-delete-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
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
              id="cbt-media-delete-title"
              className="text-sm font-bold text-slate-900 truncate"
            >
              Konfirmasi Hapus Media R2
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup konfirmasi hapus media"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 text-xs text-slate-700 leading-relaxed">
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center gap-3">
            {asset.asset_type === 'IMAGE' ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={resolveCbtMediaUrl(asset.file_url, 'IMAGE')}
                alt={asset.title}
                className="w-12 h-12 rounded-lg object-contain bg-white border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-600 flex items-center justify-center shrink-0">
                <Music className="w-5 h-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="font-bold text-slate-900 truncate">{asset.title}</p>
              <p className="text-[11px] text-slate-500">
                {formatMediaBytes(asset.file_size)} · {asset.uploaded_by_name || 'Guru/Admin'}
              </p>
            </div>
          </div>

          <p>
            Menghapus berkas ini akan menghapusnya secara permanen dari{' '}
            <strong>Cloudflare R2</strong>. Soal CBT yang masih menautkan URL berkas ini tidak
            akan dapat menampilkan media tersebut lagi.
          </p>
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
            disabled={busy}
            onClick={onConfirm}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            {busy ? 'Menghapus...' : 'Hapus Permanen'}
          </button>
        </div>
      </div>
    </div>
  );
}
