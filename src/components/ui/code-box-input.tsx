'use client';

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type FocusEvent,
} from 'react';

export type CodeBoxSize = 'sm' | 'md' | 'lg';
export type CodeBoxAlign = 'start' | 'center';
export type CodeBoxTone = 'amber' | 'emerald' | 'slate';

export interface CodeBoxInputProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  onComplete?: (value: string) => void;
  onAutoReset?: () => void;
  length?: number;
  groupSize?: number;
  size?: CodeBoxSize;
  align?: CodeBoxAlign;
  disabled?: boolean;
  required?: boolean;
  autoFocus?: boolean;
  invalid?: boolean;
  verified?: boolean;
  shakeTrigger?: number;
  autoResetOnShake?: boolean;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  className?: string;
}

const SIZE_CLASSES: Record<CodeBoxSize, { box: string; container: string }> = {
  sm: {
    box: 'h-11 max-w-[44px] text-base',
    container: 'max-w-[310px]',
  },
  md: {
    box: 'h-12 max-w-[48px] text-lg',
    container: 'max-w-[336px]',
  },
  lg: {
    box: 'h-[52px] sm:h-14 max-w-[52px] text-xl',
    container: 'max-w-[360px]',
  },
};

function sanitizeDigits(raw: string, length: number): string {
  return raw.replace(/\D/g, '').slice(0, length);
}

/**
 * Input kode OTP / MFA / PIN Ujian 6 kotak dengan pola single native `<input>` overlay
 * (mendukung autofill native `one-time-code`, paste ber-spasi/tanda hubung, dan animasi shake).
 */
export const CodeBoxInput = forwardRef<HTMLInputElement, CodeBoxInputProps>(function CodeBoxInput(
  {
    id,
    name,
    value,
    onChange,
    onComplete,
    onAutoReset,
    length = 6,
    groupSize = 3,
    size = 'md',
    align = 'start',
    disabled = false,
    required = false,
    autoFocus = false,
    invalid = false,
    verified = false,
    shakeTrigger = 0,
    autoResetOnShake = false,
    ariaLabel,
    ariaDescribedBy,
    className = '',
  },
  forwardedRef
) {
  const internalRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(forwardedRef, () => internalRef.current as HTMLInputElement);

  const cleanValue = sanitizeDigits(value, length);
  const [isFocused, setIsFocused] = useState(false);
  const [selStart, setSelStart] = useState(cleanValue.length);
  const [selEnd, setSelEnd] = useState(cleanValue.length);
  const [shaking, setShaking] = useState(false);

  const prevShakeRef = useRef<number>(shakeTrigger);
  const onChangeRef = useRef(onChange);
  const onAutoResetRef = useRef(onAutoReset);

  useEffect(() => {
    onChangeRef.current = onChange;
    onAutoResetRef.current = onAutoReset;
  }, [onChange, onAutoReset]);

  const syncSelection = useCallback(
    (el: HTMLInputElement | null, fallbackLen?: number) => {
      if (!el) return;
      const len = fallbackLen ?? sanitizeDigits(el.value, length).length;
      const start = typeof el.selectionStart === 'number' ? el.selectionStart : len;
      const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
      setSelStart(Math.max(0, Math.min(start, length)));
      setSelEnd(Math.max(0, Math.min(end, length)));
    },
    [length]
  );

  // Auto-focus saat komponen aktif jika diminta (mis. modal single-step)
  useEffect(() => {
    if (!autoFocus || disabled) return;
    const raf = window.requestAnimationFrame(() => {
      const el = internalRef.current;
      if (!el || el.disabled) return;
      el.focus({ preventScroll: true });
      const pos = sanitizeDigits(el.value, length).length;
      try {
        el.setSelectionRange(pos, pos);
      } catch {
        // Abaikan jika browser belum mengizinkan setSelectionRange
      }
      setSelStart(pos);
      setSelEnd(pos);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [autoFocus, disabled, length]);

  // Trigger animasi shake & opsional auto-reset setelah gagal verifikasi
  useEffect(() => {
    if (shakeTrigger <= prevShakeRef.current) {
      prevShakeRef.current = shakeTrigger;
      return;
    }
    prevShakeRef.current = shakeTrigger;
    setShaking(true);

    const shakeTimer = window.setTimeout(() => {
      setShaking(false);
    }, 380);

    let resetTimer: number | undefined;
    let focusRaf: number | undefined;
    if (autoResetOnShake) {
      resetTimer = window.setTimeout(() => {
        if (onAutoResetRef.current) {
          onAutoResetRef.current();
        } else {
          onChangeRef.current('');
        }
        setSelStart(0);
        setSelEnd(0);
        focusRaf = window.requestAnimationFrame(() => {
          const el = internalRef.current;
          if (el && !el.disabled) {
            el.focus({ preventScroll: true });
            try {
              el.setSelectionRange(0, 0);
            } catch {
              // Abaikan
            }
          }
        });
      }, 400);
    }

    return () => {
      window.clearTimeout(shakeTimer);
      if (resetTimer !== undefined) window.clearTimeout(resetTimer);
      if (focusRaf !== undefined) window.cancelAnimationFrame(focusRaf);
    };
  }, [shakeTrigger, autoResetOnShake]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (disabled) return;
    const next = sanitizeDigits(e.target.value, length);
    const cursorPos =
      typeof e.target.selectionStart === 'number'
        ? Math.min(e.target.selectionStart, next.length)
        : next.length;
    onChange(next);
    setSelStart(cursorPos);
    setSelEnd(cursorPos);
    if (next.length === length && next !== cleanValue) {
      onComplete?.(next);
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    const rawText = e.clipboardData?.getData('text') ?? '';
    const pasted = sanitizeDigits(rawText, length);
    if (!pasted) return;
    e.preventDefault();
    onChange(pasted);
    const pos = pasted.length;
    setSelStart(pos);
    setSelEnd(pos);
    window.requestAnimationFrame(() => {
      const el = internalRef.current;
      if (el) {
        try {
          el.setSelectionRange(pos, pos);
        } catch {
          // Abaikan
        }
      }
    });
    if (pasted.length === length && pasted !== cleanValue) {
      onComplete?.(pasted);
    }
  };

  const handleFocus = (e: FocusEvent<HTMLInputElement>) => {
    setIsFocused(true);
    syncSelection(e.currentTarget, cleanValue.length);
  };

  const handleBlur = () => {
    setIsFocused(false);
  };

  const sizeMeta = SIZE_CLASSES[size];
  const clampedSelStart = Math.min(selStart, cleanValue.length);
  const clampedSelEnd = Math.min(selEnd, cleanValue.length);
  const hasRangeSelection = isFocused && !disabled && clampedSelStart !== clampedSelEnd;
  const activeIndex =
    isFocused && !disabled && !hasRangeSelection ? Math.min(clampedSelStart, length - 1) : -1;

  return (
    <div
      className={`relative w-full ${sizeMeta.container} max-w-full ${
        align === 'center' ? 'mx-auto' : ''
      } ${shaking ? 'simms-code-shake' : ''} ${className}`}
    >
      <div className="flex items-center gap-1 sm:gap-2 w-full min-w-0" aria-hidden="true">
        {Array.from({ length }).map((_, idx) => {
          const char = cleanValue[idx] ?? '';
          const isSlotSelected =
            hasRangeSelection &&
            idx >= Math.min(clampedSelStart, clampedSelEnd) &&
            idx < Math.max(clampedSelStart, clampedSelEnd);
          const isSlotActive = !hasRangeSelection && idx === activeIndex;
          const isHighlighted = isSlotActive || isSlotSelected;

          let slotTone = 'border-slate-300/90 bg-white text-slate-900';
          if (disabled && !verified) {
            slotTone = 'bg-slate-100 border-slate-200 text-slate-400';
          } else if (verified) {
            slotTone = 'border-emerald-500 bg-emerald-50/70 text-emerald-900';
          } else if (invalid) {
            slotTone = isHighlighted
              ? 'border-rose-500 ring-2 ring-rose-500/20 bg-rose-50/70 text-rose-900'
              : 'border-rose-500 bg-rose-50/70 text-rose-900';
          } else if (isHighlighted) {
            slotTone = 'border-emerald-600 ring-2 ring-emerald-500/20 shadow-xs bg-white text-slate-900';
          } else if (char) {
            slotTone = 'border-slate-400/90 bg-white text-slate-900';
          }

          const showMiddleDivider = groupSize > 0 && idx > 0 && idx % groupSize === 0;

          return (
            <div key={idx} className="contents">
              {showMiddleDivider && (
                <span className="w-2.5 h-[2px] rounded-full bg-slate-300 shrink-0 mx-0.5" />
              )}
              <div
                className={`flex-1 min-w-0 ${sizeMeta.box} rounded-xl border font-mono font-bold tabular-nums flex items-center justify-center select-none transition-all duration-150 ${slotTone}`}
              >
                {char ? (
                  <span>{char}</span>
                ) : isSlotActive && !verified ? (
                  <span className="w-[2px] h-5 sm:h-6 rounded-full bg-emerald-600 simms-code-caret" />
                ) : (
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-200" />
                )}
              </div>
            </div>
          );
        })}
      </div>

      <input
        ref={internalRef}
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="one-time-code"
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        required={required}
        disabled={disabled}
        value={cleanValue}
        onChange={handleInputChange}
        onPaste={handlePaste}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onSelect={(e) => syncSelection(e.currentTarget)}
        onKeyUp={(e) => syncSelection(e.currentTarget)}
        onClick={(e) => syncSelection(e.currentTarget)}
        aria-invalid={invalid || undefined}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        data-autofocus={autoFocus ? 'true' : undefined}
        className={`code-box-native-input absolute inset-0 w-full h-full opacity-0 z-10 ${
          disabled ? 'cursor-not-allowed' : 'cursor-text'
        }`}
      />
    </div>
  );
});

export interface CodeBoxDisplayProps {
  value: string;
  length?: number;
  groupSize?: number;
  tone?: CodeBoxTone;
  ariaLabel?: string;
  className?: string;
}

const DISPLAY_TONE_CLASSES: Record<CodeBoxTone, { box: string; divider: string }> = {
  amber: {
    box: 'border-amber-200 bg-white text-amber-950 shadow-2xs',
    divider: 'bg-amber-300',
  },
  emerald: {
    box: 'border-emerald-200 bg-white text-emerald-950 shadow-2xs',
    divider: 'bg-emerald-300',
  },
  slate: {
    box: 'border-slate-200 bg-white text-slate-900 shadow-2xs',
    divider: 'bg-slate-300',
  },
};

/**
 * Tampilan read-only 6 kotak kode yang serasi dengan `CodeBoxInput` (mis. PIN Ujian).
 */
export function CodeBoxDisplay({
  value,
  length = 6,
  groupSize = 3,
  tone = 'amber',
  ariaLabel,
  className = '',
}: CodeBoxDisplayProps) {
  const clean = value.trim();
  const palette = DISPLAY_TONE_CLASSES[tone];

  return (
    <div
      role="group"
      aria-label={ariaLabel ? `${ariaLabel}: ${clean}` : `Kode ${clean}`}
      className={`flex items-center gap-1 sm:gap-1.5 w-full max-w-[290px] min-w-0 select-all ${className}`}
    >
      {Array.from({ length }).map((_, idx) => {
        const char = clean[idx] ?? '—';
        const showMiddleDivider = groupSize > 0 && idx > 0 && idx % groupSize === 0;
        return (
          <div key={idx} className="contents">
            {showMiddleDivider && (
              <span
                aria-hidden="true"
                className={`w-2 h-[2px] rounded-full shrink-0 mx-0.5 ${palette.divider}`}
              />
            )}
            <div
              className={`flex-1 min-w-0 h-10 max-w-[42px] rounded-xl border font-mono text-base font-extrabold tabular-nums flex items-center justify-center ${palette.box}`}
            >
              {char}
            </div>
          </div>
        );
      })}
    </div>
  );
}
