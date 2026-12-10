'use client';

import { useEffect, useRef, useState } from 'react';
import { KeyRound, Loader2, ShieldCheck, Smartphone, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { CodeBoxInput } from '@/components/ui/code-box-input';
import { FormFieldFeedback } from '@/components/ui/state-views';

interface MfaFactor {
  id: string;
  friendly_name?: string | null;
}

export interface StepUpModalProps {
  open: boolean;
  title?: string;
  description?: string;
  onVerified: () => void;
  onCancel: () => void;
}

export function StepUpModal(props: StepUpModalProps) {
  if (!props.open) return null;
  return <StepUpModalContent {...props} />;
}

function StepUpModalContent({
  open,
  title = 'Verifikasi Identitas Tambahan',
  description = 'Aksi ini bersifat sensitif. Konfirmasikan identitas Anda terlebih dahulu untuk melanjutkan.',
  onVerified,
  onCancel,
}: StepUpModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef, open);

  const [loadingStatus, setLoadingStatus] = useState(true);
  const [mfaFactors, setMfaFactors] = useState<MfaFactor[]>([]);
  const [method, setMethod] = useState<'password' | 'mfa'>('password');
  const [selectedFactorId, setSelectedFactorId] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [mfaErrorNonce, setMfaErrorNonce] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    let active = true;

    fetch('/api/auth/step-up', { cache: 'no-store' })
      .then((res) => res.json().catch(() => null))
      .then(
        (
          data: {
            verified?: boolean;
            hasMfa?: boolean;
            mfaFactors?: MfaFactor[];
          } | null
        ) => {
          if (!active || !data) return;
          if (data.verified) {
            onVerified();
            return;
          }
          const factors = Array.isArray(data.mfaFactors) ? data.mfaFactors : [];
          setMfaFactors(factors);
          if (factors.length > 0) {
            setMethod('mfa');
            setSelectedFactorId(factors[0].id);
          } else {
            setMethod('password');
          }
        }
      )
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingStatus(false);
      });

    return () => {
      active = false;
    };
  }, [open, onVerified]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onCancel]);

  const canSubmit =
    !submitting &&
    !loadingStatus &&
    (method === 'password'
      ? password.trim().length > 0
      : selectedFactorId.length > 0 && mfaCode.trim().length === 6);

  async function submitVerification(overrideMfaCode?: string) {
    if (submittingRef.current || loadingStatus) return;
    const effectiveCode = (overrideMfaCode ?? mfaCode).trim();
    const ready =
      method === 'password'
        ? password.trim().length > 0
        : selectedFactorId.length > 0 && effectiveCode.length === 6;
    if (!ready) return;

    submittingRef.current = true;
    setError(null);
    setSubmitting(true);

    try {
      const payload =
        method === 'password'
          ? { method: 'password', password }
          : { method: 'mfa', factorId: selectedFactorId, code: effectiveCode };

      const res = await fetch('/api/auth/step-up', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Verifikasi identitas gagal.');
        if (method === 'mfa') setMfaErrorNonce((n) => n + 1);
        return;
      }
      onVerified();
    } catch {
      setError('Gagal terhubung ke server untuk verifikasi.');
      if (method === 'mfa') setMfaErrorNonce((n) => n + 1);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await submitVerification();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="step-up-modal-title"
      onClick={() => {
        if (!submitting) onCancel();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden my-auto bg-white rounded-3xl shadow-2xl border border-slate-200"
      >
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="step-up-modal-title" className="text-base font-bold text-slate-900">
                {title}
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">{description}</p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            aria-label="Tutup dialog verifikasi"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mfaFactors.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 border border-slate-200/70">
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setMethod('mfa');
                setPassword('');
                setError(null);
                setMfaErrorNonce(0);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold transition ${
                method === 'mfa' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Kode MFA</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setMethod('password');
                setMfaCode('');
                setError(null);
                setMfaErrorNonce(0);
              }}
              className={`inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-semibold transition ${
                method === 'password'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>Kata Sandi</span>
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {method === 'mfa' ? (
            <div className="space-y-2.5">
              {mfaFactors.length > 1 && (
                <div>
                  <label
                    htmlFor="step-up-mfa-factor"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Pilih Perangkat Authenticator
                  </label>
                  <select
                    id="step-up-mfa-factor"
                    disabled={submitting}
                    value={selectedFactorId}
                    onChange={(e) => setSelectedFactorId(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                  >
                    {mfaFactors.map((f, idx) => (
                      <option key={f.id} value={f.id}>
                        {f.friendly_name || `Authenticator #${idx + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <label
                htmlFor="step-up-mfa-code"
                className="block text-xs font-semibold text-slate-700 text-center"
              >
                Kode 6 Digit Aplikasi Autentikator
              </label>
              <CodeBoxInput
                id="step-up-mfa-code"
                value={mfaCode}
                onChange={(val) => {
                  setMfaCode(val);
                  if (val.length > 0 && error) setError(null);
                }}
                onComplete={(code) => void submitVerification(code)}
                onAutoReset={() => setMfaCode('')}
                autoFocus={open && method === 'mfa' && !loadingStatus}
                required
                invalid={Boolean(error)}
                shakeTrigger={mfaErrorNonce}
                autoResetOnShake
                disabled={submitting}
                align="center"
                size="lg"
                ariaLabel="Kode 6 digit aplikasi autentikator"
              />
              <FormFieldFeedback error={error} />
            </div>
          ) : (
            <div>
              <label
                htmlFor="step-up-password"
                className="block text-xs font-semibold text-slate-700 mb-1.5"
              >
                Kata Sandi Akun Anda
              </label>
              <input
                id="step-up-password"
                type="password"
                autoComplete="current-password"
                aria-invalid={Boolean(error) || undefined}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan kata sandi saat ini"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              <FormFieldFeedback error={error} />
            </div>
          )}

          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
            >
              Batal
            </button>
            <button
              type="submit"
              aria-busy={submitting || undefined}
              disabled={!canSubmit}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{submitting ? 'Memverifikasi...' : 'Verifikasi & Lanjutkan'}</span>
            </button>
          </div>
        </form>
        </div>
      </div>
    </div>
  );
}
