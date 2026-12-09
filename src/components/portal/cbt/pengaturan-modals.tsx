'use client';

import { useEffect, useRef } from 'react';
import { AlertTriangle, History, Loader2, ShieldAlert, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type { CbtAdminLogRow } from '@/lib/cbt/types';
import { formatAuditActionLabel } from '@/lib/cbt/pengaturan-helpers';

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

function LogDetailModalBody({
  log,
  onClose,
}: {
  log: CbtAdminLogRow;
  onClose: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, true);
  useModalEscape(true, onClose);

  const hasMetadata =
    log.metadata_json &&
    typeof log.metadata_json === 'object' &&
    Object.keys(log.metadata_json).length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-log-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-3 sm:p-4"
    >
      <div
        ref={modalRef}
        className="w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <History className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id="cbt-log-detail-title" className="text-sm font-bold text-slate-900 truncate">
                Detail Log Aktivitas CBT
              </h3>
              <p className="text-[11px] text-slate-500">
                {new Date(log.created_at).toLocaleString('id-ID')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail log"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-3.5 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Aktor</p>
              <p className="font-bold text-slate-900 mt-0.5">{log.actor_name}</p>
              <p className="text-[11px] text-slate-500">{log.actor_role}</p>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Aksi</p>
              <span className="inline-block mt-1 px-2 py-0.5 rounded-lg bg-slate-200/70 text-slate-800 font-mono text-[11px] font-semibold">
                {log.action}
              </span>
              <p className="text-[11px] text-slate-500 mt-1">{formatAuditActionLabel(log.action)}</p>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Target</p>
            <p className="font-mono text-[11px] text-slate-800 break-all">
              {log.target_type}
              {log.target_id ? ` : ${log.target_id}` : ''}
            </p>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Ringkasan Aktivitas
            </p>
            <p className="text-slate-800 leading-relaxed">{log.summary}</p>
          </div>

          {hasMetadata && (
            <div className="space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Metadata Audit (JSON)
              </p>
              <pre className="rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] font-mono overflow-x-auto max-h-52">
                {JSON.stringify(log.metadata_json, null, 2)}
              </pre>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function LogDetailModal({
  log,
  onClose,
}: {
  log: CbtAdminLogRow | null;
  onClose: () => void;
}) {
  if (!log) return null;
  return <LogDetailModalBody key={log.id} log={log} onClose={onClose} />;
}

function ConfirmClearAiKeyModalBody({
  busy,
  onConfirm,
  onCancel,
}: {
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, true);
  useModalEscape(true, onCancel, busy);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-clear-aikey-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[2px] p-3 sm:p-4"
    >
      <div
        ref={modalRef}
        className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
      >
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <h3 id="cbt-clear-aikey-title" className="text-sm font-bold text-slate-900">
              Hapus AI API Key Tersimpan?
            </h3>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Tutup konfirmasi hapus API Key"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-2.5 text-xs text-slate-600">
          <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2 text-rose-800">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>
              API Key AI yang terenkripsi di database CBT akan dihapus permanen. Fitur koreksi
              esai otomatis / konversi kanvas ke LaTeX berbasis AI tidak akan berjalan sampai
              API Key baru dimasukkan kembali.
            </span>
          </div>
          <p>Apakah Anda yakin ingin menghapus API Key tersimpan sekaligus menyimpan konfigurasi?</p>
        </div>

        <div className="shrink-0 border-t border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold disabled:opacity-40 transition-colors"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold disabled:opacity-50 transition-colors"
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Ya, Hapus &amp; Simpan
          </button>
        </div>
      </div>
    </div>
  );
}

export function ConfirmClearAiKeyModal({
  open,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return <ConfirmClearAiKeyModalBody busy={busy} onConfirm={onConfirm} onCancel={onCancel} />;
}
