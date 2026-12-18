'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Eraser, PenTool } from 'lucide-react';

interface SignaturePadProps {
  value: string;
  onChange: (dataUrl: string) => void;
  required?: boolean;
  label?: string;
  helperText?: string;
  disabled?: boolean;
}

export function SignaturePad({
  value,
  onChange,
  required = false,
  label = 'Tanda Tangan Digital',
  helperText = 'Bubuhkan tanda tangan Anda menggunakan jari atau mouse pada kotak di bawah ini.',
  disabled = false,
}: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const hasStrokesRef = useRef(false);
  const lastWidthRef = useRef<number>(0);
  const [hasSignature, setHasSignature] = useState(Boolean(value));

  const setupCanvas = useCallback((preserveExisting = false) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(220, Math.floor(rect.width || 300));
    const height = 160;

    if (preserveExisting && lastWidthRef.current === width) return;

    const snapshot =
      preserveExisting && hasStrokesRef.current ? canvas.toDataURL('image/png') : null;

    lastWidthRef.current = width;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#0f172a';
    ctx.fillStyle = '#0f172a';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (snapshot) {
      const img = new Image();
      img.onload = () => {
        const currentCanvas = canvasRef.current;
        const currentCtx = currentCanvas?.getContext('2d');
        if (!currentCanvas || !currentCtx) return;
        currentCtx.drawImage(img, 0, 0, width, height);
      };
      img.src = snapshot;
    } else {
      hasStrokesRef.current = false;
    }
  }, []);

  useEffect(() => {
    setupCanvas(false);
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setupCanvas(true);
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [setupCanvas]);

  useEffect(() => {
    if (!value && hasStrokesRef.current) {
      setupCanvas(false);
      const t = window.setTimeout(() => setHasSignature(false), 0);
      return () => window.clearTimeout(t);
    }
  }, [value, setupCanvas]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture failure on synthetic events
    }
    const pt = getPoint(e);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, 1.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    isDrawingRef.current = true;
    hasStrokesRef.current = true;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || disabled) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const pt = getPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const finalizeStroke = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const canvas = canvasRef.current;
    if (!canvas || !hasStrokesRef.current) return;
    setHasSignature(true);
    onChange(canvas.toDataURL('image/png'));
  };

  const handleClear = () => {
    setupCanvas(false);
    setHasSignature(false);
    onChange('');
  };

  return (
    <div className="space-y-1.5 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
          <PenTool className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          <span>
            {label} {required ? <span className="text-rose-600">*</span> : <span className="text-slate-400 font-normal">(Opsional)</span>}
          </span>
        </label>
        <button
          type="button"
          onClick={handleClear}
          disabled={disabled || !hasSignature}
          className="inline-flex items-center gap-1.5 min-h-[34px] text-xs font-medium text-slate-600 hover:text-rose-600 hover:border-rose-200 disabled:opacity-40 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
        >
          <Eraser className="w-3.5 h-3.5" />
          Hapus TTD
        </button>
      </div>
      <div className="relative rounded-2xl border-2 border-dashed border-slate-300 focus-within:border-emerald-500 bg-white overflow-hidden max-w-full transition-colors">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finalizeStroke}
          onPointerCancel={finalizeStroke}
          aria-label={label}
          className="w-full h-[160px] touch-none cursor-crosshair block max-w-full"
        />
        {!hasSignature && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-4 text-center">
            <span className="text-xs text-slate-400 select-none">
              Tanda tangan di sini
            </span>
          </div>
        )}
      </div>
      <p className="text-[11px] text-slate-500">{helperText}</p>
    </div>
  );
}
