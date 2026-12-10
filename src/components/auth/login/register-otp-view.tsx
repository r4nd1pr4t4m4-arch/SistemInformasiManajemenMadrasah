'use client';

import { CheckCircle2, KeyRound, Loader2, RefreshCw } from 'lucide-react';
import { CodeBoxInput } from '@/components/ui/code-box-input';

interface RegisterOtpViewProps {
  email: string;
  otpCode: string;
  otpSent: boolean;
  otpVerified: boolean;
  otpSending: boolean;
  otpVerifying: boolean;
  otpVerifyFailed?: boolean;
  otpErrorNonce?: number;
  resendCooldown: number;
  onOtpCodeChange: (value: string) => void;
  onAutoResetOtp?: () => void;
  onVerifyOtp: (overrideCode?: string) => void;
  onResendOtp: () => void;
}

export function RegisterOtpView({
  email,
  otpCode,
  otpSent,
  otpVerified,
  otpSending,
  otpVerifying,
  otpVerifyFailed = false,
  otpErrorNonce = 0,
  resendCooldown,
  onOtpCodeChange,
  onAutoResetOtp,
  onVerifyOtp,
  onResendOtp,
}: RegisterOtpViewProps) {
  return (
    <div className="p-3.5 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-2.5 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          htmlFor="login-otp"
          className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
        >
          <KeyRound className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
          <span>Kode OTP Verifikasi Email</span>
        </label>
        {otpVerified && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> Email Terverifikasi
          </span>
        )}
      </div>
      <div className="flex flex-col gap-2.5">
        <CodeBoxInput
          id="login-otp"
          value={otpCode}
          onChange={onOtpCodeChange}
          onComplete={(code) => onVerifyOtp(code)}
          onAutoReset={onAutoResetOtp}
          invalid={otpVerifyFailed}
          verified={otpVerified}
          shakeTrigger={otpErrorNonce}
          autoResetOnShake
          disabled={otpVerified || otpVerifying}
          align="start"
          size="sm"
          ariaLabel="Kode OTP verifikasi email 6 digit"
        />
        <button
          type="button"
          aria-busy={otpVerifying || undefined}
          disabled={otpVerifying || otpVerified || otpCode.trim().length !== 6}
          onClick={() => onVerifyOtp()}
          className="w-full sm:w-auto sm:self-start min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
        >
          {otpVerifying && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
          <span>
            {otpVerified
              ? 'Terverifikasi'
              : otpVerifying
              ? 'Memeriksa...'
              : 'Verifikasi OTP'}
          </span>
        </button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <p className="text-[11px] text-slate-500 flex-1 min-w-0 leading-relaxed">
          {otpSent
            ? 'Belum menerima email atau kode OTP kedaluwarsa? Anda dapat meminta kode OTP baru.'
            : 'Klik "Kirim OTP", masukkan kode 6 digit dari email Anda, lalu klik "Verifikasi OTP".'}
        </p>
        {otpSent && !otpVerified && (
          <button
            type="button"
            disabled={otpSending || !email.trim() || resendCooldown > 0}
            onClick={onResendOtp}
            className="w-full sm:w-auto min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-emerald-50 border border-slate-300 hover:border-emerald-300 text-emerald-700 disabled:text-slate-400 disabled:hover:bg-white disabled:hover:border-slate-300 text-[11px] font-semibold transition shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${otpSending ? 'animate-spin' : ''}`} />
            {otpSending
              ? 'Mengirim Ulang...'
              : resendCooldown > 0
              ? `Request Ulang OTP (${resendCooldown}d)`
              : 'Request Ulang Kode OTP'}
          </button>
        )}
      </div>
    </div>
  );
}
