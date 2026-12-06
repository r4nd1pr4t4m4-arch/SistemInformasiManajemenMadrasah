'use client';

import { useId, useState } from 'react';
import { Check, Eye, EyeOff, Lock, X } from 'lucide-react';
import { validatePasswordStrength } from '@/lib/auth/password-policy';

interface PasswordInputProps {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  maxLength?: number;
  showStrength?: boolean;
  userName?: string;
  autoComplete?: string;
}

export function PasswordInput({
  id,
  label,
  value,
  onChange,
  placeholder = 'Masukkan kata sandi',
  required = true,
  disabled = false,
  maxLength,
  showStrength = false,
  userName,
  autoComplete,
}: PasswordInputProps) {
  const generatedId = useId();
  const inputId = id || generatedId;
  const [visible, setVisible] = useState(false);
  const validation = showStrength ? validatePasswordStrength(value, userName) : null;

  const barPercent = validation ? Math.round((validation.score / 7) * 100) : 0;
  const barColor =
    !validation || value.length === 0
      ? 'bg-slate-200'
      : validation.score <= 2
      ? 'bg-rose-500'
      : validation.score <= 4
      ? 'bg-amber-500'
      : validation.score <= 5
      ? 'bg-yellow-500'
      : validation.score === 6
      ? 'bg-sky-500'
      : 'bg-emerald-600';

  return (
    <div className="space-y-2">
      <label htmlFor={inputId} className="block text-xs font-semibold text-slate-700">
        {label}
      </label>
      <div className="relative">
        <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id={inputId}
          required={required}
          disabled={disabled}
          maxLength={maxLength}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          autoComplete={autoComplete}
          className="w-full rounded-xl border border-slate-300/90 bg-white/95 pl-10 pr-11 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600 disabled:bg-slate-100 disabled:cursor-not-allowed transition"
        />
        <button
          type="button"
          disabled={disabled}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
          className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100/80 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
        >
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>

      {showStrength && validation && value.length > 0 && (
        <div className="p-3 rounded-2xl bg-slate-50/90 border border-slate-200/80 space-y-2.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500 font-medium">Kekuatan Kata Sandi</span>
            <span
              className={`font-bold ${
                validation.isValid ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {validation.strengthLabel}
            </span>
          </div>

          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${barColor}`}
              style={{ width: `${barPercent}%` }}
            />
          </div>

          <ul className="grid sm:grid-cols-2 gap-1 pt-0.5">
            {validation.rules.map((rule) => (
              <li
                key={rule.key}
                className={`flex items-center gap-1.5 text-[11px] ${
                  rule.passed ? 'text-emerald-700' : 'text-slate-500'
                }`}
              >
                {rule.passed ? (
                  <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                ) : (
                  <X className="w-3 h-3 text-slate-400 shrink-0" />
                )}
                <span>{rule.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
