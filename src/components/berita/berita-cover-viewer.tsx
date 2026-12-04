'use client';

import { useEffect, useRef, useState } from 'react';
import { Expand, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

function isSafeImageSrc(rawUrl?: string | null): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  if (
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/i.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : null;
  } catch {
    return null;
  }
}

interface BeritaCoverViewerProps {
  coverUrl?: string | null;
  alt: string;
}

export function BeritaCoverViewer({ coverUrl, alt }: BeritaCoverViewerProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const modalRef = useRef<HTMLDivElement | null>(null);
  const backdropPointerDownRef = useRef(false);

  const safeSrc = isSafeImageSrc(coverUrl);
  const isAvailable = Boolean(safeSrc) && failedSrc !== safeSrc;
  const isOpen = lightboxOpen && isAvailable;

  useFocusTrap(modalRef, isOpen);

  useEffect(() => {
    if (!isOpen) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      html.style.overflow = prevHtmlOverflow === 'hidden' ? '' : prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow === 'hidden' ? '' : prevBodyOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  if (!isAvailable || !safeSrc) {
    return null;
  }

  return (
    <>
      <div className="p-4 sm:p-6 pb-0">
        <button
          type="button"
          onClick={() => setLightboxOpen(true)}
          aria-label={`Perbesar gambar sampul: ${alt}`}
          className="group relative aspect-[16/9] w-full overflow-hidden rounded-2xl bg-slate-100 border border-slate-200/70 block text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={safeSrc}
            alt={alt}
            decoding="async"
            onError={() => setFailedSrc(safeSrc)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
          <span
            aria-hidden="true"
            className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/70 text-white text-xs font-semibold backdrop-blur-xs opacity-90 group-hover:opacity-100 transition"
          >
            <Expand className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Perbesar</span>
          </span>
        </button>
      </div>

      {isOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Pratinjau gambar: ${alt}`}
          onPointerDown={(e) => {
            backdropPointerDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && backdropPointerDownRef.current) {
              setLightboxOpen(false);
            }
            backdropPointerDownRef.current = false;
          }}
          className="fixed inset-0 z-[60] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto overscroll-contain"
        >
          <div
            ref={modalRef}
            className="w-full max-w-4xl max-h-[90dvh] flex flex-col rounded-3xl bg-white shadow-2xl border border-slate-200 overflow-hidden my-auto"
          >
            <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-slate-100 shrink-0">
              <p className="text-xs sm:text-sm font-semibold text-slate-800 truncate min-w-0">
                {alt}
              </p>
              <button
                type="button"
                onClick={() => setLightboxOpen(false)}
                aria-label="Tutup pratinjau gambar"
                className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 sm:p-5 bg-slate-950/5 overflow-y-auto overscroll-contain flex items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={safeSrc}
                alt={alt}
                onError={() => {
                  setFailedSrc(safeSrc);
                  setLightboxOpen(false);
                }}
                className="max-h-[72dvh] max-w-full w-auto h-auto rounded-2xl object-contain"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
