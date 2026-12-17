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
  const [hasSignature, setHasSignature] = useState(Boolean(value));

  const setupCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(220, Math.floor(rect.width || 300));
    const height = 160;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.scale(dpr, dpr);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    hasStrokesRef.current = false;
  }, []);

  useEffect(() => {
    setupCanvas();
  }, [setupCanvas]);

  useEffect(() => {
    if (!value && hasStrokesRef.current) {
      setupCanvas();
      setHasSignature(false);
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

    canvas.setPointerCapture(e.pointerId);
    const pt = getPoint(e);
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
    setupCanvas();
    setHasSignature(false);
    onChange('');
  };

  return (
    <div className="space-y-1.5 min-w-0 max-w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
          <PenTool className="w-3.5 h-3.5 text-emerald-600" />
          <span>
            {label} {required ? <span className="text-rose-600">*</span> : <span className="text-slate-400 font-normal">(Opsional)</span>}
          </span>
        </label>
        <button
          type="button"
          onClick={handleClear}
          disabled={disabled || !hasSignature}
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-rose-600 disabled:opacity-40 px-2 py-1 rounded-lg border border-slate-200 bg-white transition"
        >
          <Eraser className="w-3.5 h-3.5" />
          Hapus TTD
        </button>
      </div>
      <div className="relative rounded-2xl border-2 border-dashed border-slate-300 bg-white overflow-hidden max-w-full">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finalizeStroke}
          onPointerCancel={finalizeStroke}
          className="w-full h-[160px] touch-none cursor-crosshair block max-w-full"
        />
        {!hasSignature && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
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
