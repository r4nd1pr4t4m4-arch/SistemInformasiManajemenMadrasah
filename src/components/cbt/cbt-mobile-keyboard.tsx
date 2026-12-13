'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Delete, GripHorizontal, Keyboard, SlidersHorizontal, X } from 'lucide-react';
import { ARABIC_TEXT_CLASS, hasArabicText } from '@/lib/text/arabic';

const OPACITY_STORAGE_KEY = 'simms_cbt_mobile_kbd_opacity';
const DEFAULT_OPACITY = 95;
const MIN_OPACITY = 40;
const MAX_OPACITY = 100;

function readSavedOpacity(): number {
  if (typeof window === 'undefined') return DEFAULT_OPACITY;
  try {
    const raw = window.localStorage.getItem(OPACITY_STORAGE_KEY);
    if (!raw) return DEFAULT_OPACITY;
    const n = Number(raw);
    if (!Number.isFinite(n)) return DEFAULT_OPACITY;
    return Math.max(MIN_OPACITY, Math.min(MAX_OPACITY, Math.round(n)));
  } catch {
    return DEFAULT_OPACITY;
  }
}

type KeyboardTab = 'ABC' | 'MATH' | 'ARAB';

const QWERTY_ROWS = [
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.'],
];

const MATH_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['+', '-', '×', '÷', '=', '≠', '≤', '≥', '≈', '±'],
  ['²', '³', '√', '^', 'π', '∞', '°', '%', '(', ')'],
  ['α', 'β', 'θ', '∑', '∫', '½', '¼', '¾', ',', '.'],
];

const ARAB_ROWS = [
  ['ض', 'ص', 'ث', 'ق', 'ف', 'غ', 'ع', 'ه', 'خ', 'ح', 'ج'],
  ['ش', 'س', 'ي', 'ب', 'ل', 'ا', 'ت', 'ن', 'م', 'ك', 'ط'],
  ['ئ', 'ء', 'ؤ', 'ر', 'لا', 'ى', 'ة', 'و', 'ز', 'ظ', 'د'],
  ['أ', 'إ', 'آ', 'ذ', 'َ', 'ُ', 'ِ', 'ً', 'ٌ', 'ٍ', 'ْ', 'ّ'],
  ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'],
];

/**
 * Deteksi perangkat mobile/sentuh secara akurat baik pada orientasi portrait
 * maupun landscape (misal 844×390, 915×412, 932×430) serta tablet sentuh.
 * Laptop/PC desktop non-sentuh tetap mengembalikan false agar memakai keyboard fisik.
 */
export function detectMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    (window.matchMedia('(pointer: coarse)').matches ||
      window.matchMedia('(any-pointer: coarse)').matches);
  const noHover =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none)').matches;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);
  const mobileUa =
    typeof navigator !== 'undefined' &&
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(
      navigator.userAgent || ''
    );
  const touchPoints =
    typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0;

  if (mobileUa) return true;
  if ((coarsePointer || noHover) && touchPoints) return true;
  if (shortSide < 768 && (coarsePointer || touchPoints || window.innerWidth < 768)) {
    return true;
  }
  return false;
}

/**
 * Hook reaktif untuk mendeteksi perangkat mobile/sentuh (portrait maupun landscape).
 * Digunakan untuk menonaktifkan keyboard native OS pada soal Isian Singkat & Esai
 * dan mengarahkan input sepenuhnya melalui keyboard custom.
 */
export function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const sync = () => setIsMobile(detectMobileDevice());
    sync();

    const mqWidth = window.matchMedia('(max-width: 767px)');
    const mqCoarse = window.matchMedia('(pointer: coarse)');
    mqWidth.addEventListener('change', sync);
    mqCoarse.addEventListener('change', sync);
    window.addEventListener('resize', sync);
    window.addEventListener('orientationchange', sync);
    return () => {
      mqWidth.removeEventListener('change', sync);
      mqCoarse.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
      window.removeEventListener('orientationchange', sync);
    };
  }, []);

  return isMobile;
}

export interface CbtMobileKeyboardDrawerProps {
  open: boolean;
  title: string;
  value: string;
  multiline: boolean;
  headerBgClass?: string;
  onChange: (nextValue: string) => void;
  onClose: () => void;
}

/**
 * Keyboard Custom Mobile berbasis React Portal + Tailwind CSS (tanpa dependency eksternal).
 * - Draggable dengan Pointer Events (sentuhan & mouse) lewat bilah header.
 * - Transparansi dapat diatur (40%–100%) dan tersimpan permanen di localStorage (tidak direset saat pindah soal / buka-tutup).
 * - Non-blocking: siswa tetap dapat menggulir & membaca soal di belakangnya.
 * - 3 Tab lengkap: ABC (QWERTY + Shift), 123 & Math, serta عربي (Arab + Harakat).
 */
export function CbtMobileKeyboardDrawer({
  open,
  title,
  value,
  multiline,
  headerBgClass = 'bg-emerald-800',
  onChange,
  onClose,
}: CbtMobileKeyboardDrawerProps) {
  const [activeTab, setActiveTab] = useState<KeyboardTab>('ABC');
  const [shiftOn, setShiftOn] = useState(false);
  const [opacityPct, setOpacityPct] = useState<number>(() => readSavedOpacity());
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const offsetRef = useRef({ x: 0, y: 0 });
  const cardRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const dragRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  }>({ active: false, pointerId: null, startX: 0, startY: 0, baseX: 0, baseY: 0 });
  const previewRef = useRef<HTMLDivElement | null>(null);

  const clampOffset = useCallback((rawX: number, rawY: number) => {
    if (typeof window === 'undefined') return { x: rawX, y: rawY };
    const cardW = cardRef.current?.offsetWidth || Math.min(520, window.innerWidth - 16);
    const cardH = cardRef.current?.offsetHeight || 280;
    // Batasi horizontal agar minimal sebagian besar keyboard tetap di dalam viewport
    const maxX = Math.max(0, (window.innerWidth - cardW) / 2 + Math.min(cardW * 0.35, 140));
    // Batasi vertikal agar bilah header tidak pernah keluar dari atas/bawah layar
    const maxUp = Math.max(40, window.innerHeight - Math.min(cardH, window.innerHeight - 56) - 12);
    const maxDown = 8;
    return {
      x: Math.round(Math.max(-maxX, Math.min(maxX, rawX))),
      y: Math.round(Math.max(-maxUp, Math.min(maxDown, rawY))),
    };
  }, []);

  const applyTransformDirect = useCallback((x: number, y: number) => {
    offsetRef.current = { x, y };
    if (cardRef.current) {
      cardRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    }
  }, []);

  // Re-clamp posisi keyboard jika layar di-resize atau orientasi HP berubah (portrait <-> landscape)
  useEffect(() => {
    if (!open) return;
    const syncBounds = () => {
      const clamped = clampOffset(offsetRef.current.x, offsetRef.current.y);
      applyTransformDirect(clamped.x, clamped.y);
      setOffset(clamped);
    };
    window.addEventListener('resize', syncBounds);
    window.addEventListener('orientationchange', syncBounds);
    return () => {
      window.removeEventListener('resize', syncBounds);
      window.removeEventListener('orientationchange', syncBounds);
    };
  }, [open, clampOffset, applyTransformDirect]);

  // Engine Drag Native Global (window listeners + non-passive touch prevention pada header)
  // Menghindari bug pointercancel & kegagalan setPointerCapture di Chrome Android / Safari iOS
  useEffect(() => {
    if (!open) return;
    const headerEl = headerRef.current;
    if (!headerEl) return;

    const finishDrag = () => {
      if (!dragRef.current.active) return;
      dragRef.current.active = false;
      dragRef.current.pointerId = null;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      setOffset({ ...offsetRef.current });
    };

    const updateDragPosition = (clientX: number, clientY: number) => {
      if (!dragRef.current.active) return;
      const clamped = clampOffset(
        dragRef.current.baseX + (clientX - dragRef.current.startX),
        dragRef.current.baseY + (clientY - dragRef.current.startY)
      );
      offsetRef.current = clamped;
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          if (cardRef.current) {
            cardRef.current.style.transform = `translate3d(${offsetRef.current.x}px, ${offsetRef.current.y}px, 0)`;
          }
        });
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if ((e.target as HTMLElement | null)?.closest('button')) return;
      e.preventDefault();
      dragRef.current = {
        active: true,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        baseX: offsetRef.current.x,
        baseY: offsetRef.current.y,
      };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!dragRef.current.active) return;
      if (dragRef.current.pointerId !== null && e.pointerId !== dragRef.current.pointerId) return;
      e.preventDefault();
      updateDragPosition(e.clientX, e.clientY);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (dragRef.current.pointerId !== null && e.pointerId !== dragRef.current.pointerId) return;
      finishDrag();
    };

    // Fallback & pencegah scroll/pull-to-refresh non-passive khusus sentuhan mobile
    const onTouchStart = (e: TouchEvent) => {
      if ((e.target as HTMLElement | null)?.closest('button')) return;
      if (e.touches.length !== 1) return;
      e.preventDefault();
      if (!dragRef.current.active) {
        const t = e.touches[0];
        dragRef.current = {
          active: true,
          pointerId: null,
          startX: t.clientX,
          startY: t.clientY,
          baseX: offsetRef.current.x,
          baseY: offsetRef.current.y,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!dragRef.current.active || e.touches.length === 0) return;
      e.preventDefault();
      const t = e.touches[0];
      updateDragPosition(t.clientX, t.clientY);
    };

    const onTouchEnd = () => {
      finishDrag();
    };

    headerEl.addEventListener('pointerdown', onPointerDown, { passive: false });
    headerEl.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', finishDrag);
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', finishDrag);
    window.addEventListener('blur', finishDrag);

    return () => {
      headerEl.removeEventListener('pointerdown', onPointerDown);
      headerEl.removeEventListener('touchstart', onTouchStart);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', finishDrag);
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', finishDrag);
      window.removeEventListener('blur', finishDrag);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      dragRef.current.active = false;
      dragRef.current.pointerId = null;
    };
  }, [open, clampOffset]);

  useEffect(() => {
    if (previewRef.current) {
      previewRef.current.scrollTop = previewRef.current.scrollHeight;
    }
  }, [value, open]);

  if (!open || typeof document === 'undefined') return null;

  const rows =
    activeTab === 'ABC'
      ? QWERTY_ROWS.map((r) => r.map((k) => (shiftOn ? k.toUpperCase() : k)))
      : activeTab === 'MATH'
      ? MATH_ROWS
      : ARAB_ROWS;

  function appendKey(ch: string) {
    onChange(`${value}${ch}`);
  }

  function handleBackspace() {
    const chars = Array.from(value);
    chars.pop();
    onChange(chars.join(''));
  }

  function handleOpacityChange(next: number) {
    const clamped = Math.max(MIN_OPACITY, Math.min(MAX_OPACITY, Math.round(next)));
    setOpacityPct(clamped);
    try {
      window.localStorage.setItem(OPACITY_STORAGE_KEY, String(clamped));
    } catch {
      // ignore storage quota errors
    }
  }

  return createPortal(
    <div
      className="fixed inset-x-0 bottom-2 z-60 flex justify-center px-2 pointer-events-none"
      role="dialog"
      aria-label={title}
    >
      <div
        ref={cardRef}
        style={{
          transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
          opacity: opacityPct / 100,
          willChange: 'transform',
        }}
        className="pointer-events-auto w-full max-w-[520px] max-h-[82dvh] flex flex-col overflow-hidden rounded-2xl border border-slate-300 bg-slate-100 shadow-2xl select-none"
      >
        {/* Draggable Header Bar (terpisah dari area scroll agar gesture tidak pernah dibajak browser) */}
        <div
          ref={headerRef}
          className={`${headerBgClass} text-white px-3 py-2.5 min-h-[42px] shrink-0 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing touch-none select-none`}
        >
          <div className="flex items-center gap-1.5 min-w-0 pointer-events-none">
            <GripHorizontal className="w-4 h-4 opacity-85 shrink-0" />
            <span className="text-[11px] font-extrabold truncate">
              {title} (Geser untuk pindah)
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold shrink-0"
          >
            <X className="w-3 h-3" /> Selesai
          </button>
        </div>

        {/* Body Keyboard Scrollable (terpisah dari header drag) */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-manipulation">

        {/* Kontrol Transparansi Persisten */}
        <div className="px-3 py-1.5 bg-slate-200/80 border-b border-slate-200 flex items-center gap-2 text-[10px] text-slate-700">
          <SlidersHorizontal className="w-3 h-3 text-slate-500 shrink-0" />
          <span className="font-bold shrink-0">Transparansi</span>
          <input
            type="range"
            min={MIN_OPACITY}
            max={MAX_OPACITY}
            step={5}
            value={opacityPct}
            onChange={(e) => handleOpacityChange(Number(e.target.value))}
            aria-label="Tingkat transparansi keyboard"
            className="flex-1 h-1.5 accent-emerald-700 cursor-pointer"
          />
          <span className="font-mono font-bold w-8 text-right shrink-0">{opacityPct}%</span>
        </div>

        {/* Live Preview Box */}
        <div className="px-2.5 pt-2 pb-1.5 bg-white border-b border-slate-200">
          {(() => {
            const isArabicPreview = Boolean(value) && (activeTab === 'ARAB' || hasArabicText(value));
            return (
              <div
                ref={previewRef}
                dir={isArabicPreview ? 'rtl' : 'ltr'}
                lang={isArabicPreview ? 'ar' : undefined}
                className={`${
                  multiline ? 'min-h-[48px]' : 'min-h-[32px]'
                } overflow-y-auto px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
                  isArabicPreview
                    ? `${ARABIC_TEXT_CLASS} max-h-28`
                    : 'max-h-20 text-[13px] leading-snug'
                }`}
              >
                {value ? (
                  value
                ) : (
                  <span
                    dir="ltr"
                    lang="id"
                    className="block text-left font-sans text-[13px] leading-snug text-slate-400 italic"
                  >
                    Ketuk tombol di bawah untuk mengetik...
                  </span>
                )}
              </div>
            );
          })()}
        </div>

        {/* Layout Tabs */}
        <div className="flex items-center gap-1 px-2.5 pt-1.5 pb-1 bg-slate-100">
          {(
            [
              { id: 'ABC', label: 'ABC' },
              { id: 'MATH', label: '123 & Math' },
              { id: 'ARAB', label: 'عربي (Arab)' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold border transition ${
                activeTab === t.id
                  ? 'bg-emerald-700 border-emerald-700 text-white'
                  : 'bg-white border-slate-300 text-slate-700'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Keys Grid */}
        <div className="px-1.5 pt-1 pb-2 bg-slate-100 flex flex-col gap-1.5">
          {rows.map((row, ri) => (
            <div key={ri} className="flex justify-center gap-1">
              {row.map((key) => (
                <button
                  key={`${ri}-${key}`}
                  type="button"
                  onClick={() => appendKey(key)}
                  className={`flex-1 min-w-0 h-9 rounded-lg border border-slate-300 bg-white active:bg-emerald-50 text-slate-900 shadow-2xs flex items-center justify-center overflow-hidden px-0.5 ${
                    activeTab === 'ARAB'
                      ? 'font-arabic text-base sm:text-xl leading-none tracking-normal font-normal'
                      : 'text-[13px] font-bold'
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>
          ))}

          {/* Bottom Control Row */}
          <div className="flex gap-1 mt-0.5">
            {activeTab === 'ABC' && (
              <button
                type="button"
                onClick={() => setShiftOn((v) => !v)}
                className={`min-w-[54px] h-9 rounded-lg border text-[11px] font-extrabold ${
                  shiftOn
                    ? 'border-emerald-600 bg-emerald-100 text-emerald-800'
                    : 'border-slate-300 bg-slate-200 text-slate-700'
                }`}
              >
                ⇧ {shiftOn ? 'ON' : 'ABC'}
              </button>
            )}
            <button
              type="button"
              onClick={() => appendKey(' ')}
              className="flex-1 h-9 rounded-lg border border-slate-300 bg-white active:bg-slate-50 text-slate-600 text-[11px] font-bold"
            >
              Spasi
            </button>
            {multiline && (
              <button
                type="button"
                onClick={() => appendKey('\n')}
                className="min-w-[48px] h-9 rounded-lg border border-slate-300 bg-slate-200 active:bg-slate-300 text-slate-800 text-xs font-bold"
              >
                ↵
              </button>
            )}
            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Hapus karakter"
              className="min-w-[52px] h-9 rounded-lg border border-rose-200 bg-rose-100 active:bg-rose-200 text-rose-700 flex items-center justify-center"
            >
              <Delete className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onChange('')}
              className="min-w-[44px] h-9 rounded-lg border border-slate-300 bg-slate-200 active:bg-slate-300 text-slate-600 text-[10px] font-bold"
            >
              Clr
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function CbtMobileKeyboardButton(props: {
  onClick: () => void;
  active?: boolean;
}) {
  const isMobile = useIsMobileViewport();
  if (!isMobile) return null;

  return (
    <button
      type="button"
      onClick={props.onClick}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold transition ${
        props.active
          ? 'border-emerald-700 bg-emerald-700 text-white'
          : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
      }`}
    >
      <Keyboard className="w-3.5 h-3.5" />
      {props.active ? 'Tutup Keyboard Custom' : 'Keyboard Custom (ABC / Math / Arab)'}
    </button>
  );
}
