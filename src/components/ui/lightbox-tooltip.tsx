'use client';

import type { ReactNode } from 'react';

export interface LightboxTooltipProps {
  label: string;
  shortcut?: string;
  side?: 'top' | 'bottom';
  align?: 'center' | 'start' | 'end';
  disabled?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * Tooltip modern bergaya Dark Glassmorphism.
 * Tampil hanya pada perangkat hover presisi (@media (hover: hover) and (pointer: fine))
 * atau saat fokus keyboard (:focus-visible), sehingga tidak "nyangkut" di layar sentuh.
 */
export function LightboxTooltip({
  label,
  shortcut,
  side = 'bottom',
  align = 'center',
  disabled = false,
  className = '',
  children,
}: LightboxTooltipProps) {
  const sidePosClass =
    side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2';

  const alignPosClass =
    align === 'start'
      ? 'left-0'
      : align === 'end'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  return (
    <span className={`lightbox-tooltip-root relative inline-flex items-center ${className}`}>
      {children}
      {!disabled && (
        <span
          role="tooltip"
          aria-hidden="true"
          className={`lightbox-tooltip-bubble pointer-events-none absolute z-[120] ${sidePosClass} ${alignPosClass} inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-900/95 px-2.5 py-1.5 text-[11px] font-semibold text-slate-100 shadow-xl ring-1 ring-white/15 backdrop-blur-md`}
        >
          <span>{label}</span>
          {shortcut && (
            <kbd className="rounded bg-white/12 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-200 ring-1 ring-white/15">
              {shortcut}
            </kbd>
          )}
        </span>
      )}
    </span>
  );
}
