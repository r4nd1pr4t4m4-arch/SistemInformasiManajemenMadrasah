'use client';

import { useRef, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type {
  KoperasiSignatoryOption,
  KoperasiTteApprovalMethod,
} from '@/lib/koperasi/types';

export interface KoperasiTteSubmitPayload {
  signatoryName: string;
  signatoryTitle: string;
  signatoryNip: string | null;
  approvalMethod: KoperasiTteApprovalMethod;
  credential: string;
}

interface KoperasiTteModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  signatories: KoperasiSignatoryOption[];
  hasPassphrase: boolean;
  submitting: boolean;
  submitLabel?: string;
  onClose: () => void;
  onSubmit: (payload: KoperasiTteSubmitPayload) => Promise<void> | void;
}

export function KoperasiTteModal(props: KoperasiTteModalProps) {
  if (!props.open) return null;
  return <KoperasiTteModalDialog {...props} />;
}

function KoperasiTteModalDialog({
  title = 'Bubuhi TTE Langsung',
  subtitle,
  signatories,
  hasPassphrase,
  submitting,
  submitLabel = 'Bubuhi TTE Resmi',
  onClose,
  onSubmit,
}: KoperasiTteModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [selectedId, setSelectedId] = useState<string>(signatories[0]?.id || '__custom__');
  const [customName, setCustomName] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [method, setMethod] = useState<KoperasiTteApprovalMethod>(
    hasPassphrase ? 'PASSPHRASE' : 'PASSWORD'
  );
  const [credential, setCredential] = useState('');
  const [showCred, setShowCred] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useFocusTrap(modalRef, true);

  const picked = signatories.find((s) => s.id === selectedId) || null;
  const isCustom = !picked;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setLocalError(null);

    const signatoryName = isCustom ? customName.trim() : picked.name;
    const signatoryTitle = isCustom ? customTitle.trim() : picked.title;
    const signatoryNip = isCustom ? null : picked.nip;

    if (signatoryName.length < 2 || signatoryTitle.length < 2) {
      setLocalError('Nama dan jabatan penandatangan wajib diisi (minimal 2 karakter).');
      return;
    }
    if (!credential.trim()) {
      setLocalError(
        method === 'PASSPHRASE'
          ? 'Masukkan Passphrase TTE Anda terlebih dahulu.'
          : 'Masukkan kata sandi akun login Anda terlebih dahulu.'
      );
      return;
    }

    await onSubmit({
      signatoryName,
      signatoryTitle,
      signatoryNip,
      approvalMethod: method,
      credential,
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="kop-tte-modal-title"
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
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h3 id="kop-tte-modal-title" className="truncate text-sm font-bold text-slate-900">
                {title}
              </h3>
              {subtitle && <p className="truncate text-[11px] text-slate-500">{subtitle}</p>}
            </div>
          </div>
          <button
            type="button"
            data-autofocus="true"
            disabled={submitting}
            onClick={onClose}
            aria-label="Tutup dialog TTE"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          <div>
            <label className="mb-1 block font-bold text-slate-700">
              Pilih Penandatangan (Pengurus Koperasi / Pejabat SIMMS)
            </label>
            <select
              value={selectedId}
              disabled={submitting}
              onChange={(e) => setSelectedId(e.target.value)}
              className="min-h-[42px] w-full max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900"
            >
              {signatories.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.title} ({s.source === 'KOPERASI' ? 'Pengurus Koperasi' : 'Pejabat SIMMS'})
                </option>
              ))}
              <option value="__custom__">+ Isi Manual Nama &amp; Jabatan...</option>
            </select>
          </div>

          {isCustom && (
            <div className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Nama Penandatangan</label>
                <input
                  type="text"
                  value={customName}
                  disabled={submitting}
                  onChange={(e) => setCustomName(e.target.value)}
                  placeholder="Nama lengkap..."
                  className="min-h-[38px] w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Jabatan</label>
                <input
                  type="text"
                  value={customTitle}
                  disabled={submitting}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Contoh: Ketua Koperasi"
                  className="min-h-[38px] w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5"
                />
              </div>
            </div>
          )}

          <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
            <p className="flex items-center gap-1.5 font-bold text-emerald-900">
              <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
              Verifikasi Identitas Pengurus Aktif
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={submitting || !hasPassphrase}
                onClick={() => setMethod('PASSPHRASE')}
                className={`min-h-[38px] rounded-xl border px-3 py-1.5 font-bold transition ${
                  method === 'PASSPHRASE'
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                } disabled:cursor-not-allowed disabled:opacity-45`}
              >
                Passphrase TTE
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setMethod('PASSWORD')}
                className={`min-h-[38px] rounded-xl border px-3 py-1.5 font-bold transition ${
                  method === 'PASSWORD'
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                Password Akun
              </button>
            </div>
            {!hasPassphrase && (
              <p className="text-[11px] text-slate-600">
                Passphrase TTE belum diatur pada akun SIMMS Anda — gunakan <b>Password Akun</b>.
              </p>
            )}

            <div className="relative pt-1">
              <input
                type={showCred ? 'text' : 'password'}
                value={credential}
                disabled={submitting}
                onChange={(e) => setCredential(e.target.value)}
                autoComplete="current-password"
                placeholder={
                  method === 'PASSPHRASE'
                    ? 'Masukkan Passphrase TTE Anda...'
                    : 'Masukkan Password akun login Anda...'
                }
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-3 pr-10 py-2 text-xs text-slate-900"
              />
              <button
                type="button"
                onClick={() => setShowCred((prev) => !prev)}
                aria-label={showCred ? 'Sembunyikan sandi' : 'Tampilkan sandi'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                {showCred ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {localError && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 font-semibold text-rose-700">
              {localError}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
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
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              )}
              <span>{submitting ? 'Memproses TTE...' : submitLabel}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
