'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  MoreVertical,
  RotateCcw,
  RotateCw,
  Scan,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { useBodyScrollLock } from '@/lib/hooks/use-body-scroll-lock';
import { LightboxTooltip } from '@/components/ui/lightbox-tooltip';
import { buildLightboxDownloadFileName } from '@/lib/koperasi/media-utils';

export interface PhotoLightboxSlide {
  src: string;
  fallbackSrc?: string;
  title: string;
  subtitle?: string;
  badge?: string;
  downloadFileName?: string;
}

export interface PhotoLightboxProps {
  open: boolean;
  slides: PhotoLightboxSlide[];
  initialIndex?: number;
  onClose: () => void;
  /** Blokir klik kanan / drag (default: false; aktifkan untuk foto kandidat eVoting) */
  protectContextMenu?: boolean;
  /** Tampilkan tombol Unduh gambar di toolbar */
  enableDownload?: boolean;
  /** Tampilkan tombol Buka di tab baru di toolbar */
  enableOpenInNewTab?: boolean;
  /** Tampilkan tombol fallback "Buka di tab baru" saat gambar gagal dimuat */
  showErrorOpenNewTab?: boolean;
  /** Prefix ARIA label dialog */
  ariaLabelPrefix?: string;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.5;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function clampPan(x: number, y: number, zoomLevel: number): { x: number; y: number } {
  if (zoomLevel <= 1) return { x: 0, y: 0 };
  const maxX =
    typeof window !== 'undefined' ? Math.round((window.innerWidth * (zoomLevel - 1)) / 2) + 80 : 600;
  const maxY =
    typeof window !== 'undefined'
      ? Math.round((window.innerHeight * (zoomLevel - 1)) / 2) + 80
      : 600;
  return {
    x: Math.min(maxX, Math.max(-maxX, x)),
    y: Math.min(maxY, Math.max(-maxY, y)),
  };
}

export function PhotoLightbox(props: PhotoLightboxProps) {
  if (!props.open || props.slides.length === 0 || typeof document === 'undefined') {
    return null;
  }
  return <PhotoLightboxDialog {...props} />;
}

function PhotoLightboxDialog({
  slides,
  initialIndex = 0,
  onClose,
  protectContextMenu = false,
  enableDownload = false,
  enableOpenInNewTab = false,
  showErrorOpenNewTab = false,
  ariaLabelPrefix = 'Pratinjau gambar',
}: PhotoLightboxProps) {
  const safeInitialIndex = Math.min(Math.max(0, initialIndex), Math.max(0, slides.length - 1));
  const [activeIndex, setActiveIndex] = useState(safeInitialIndex);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [fallbackActiveMap, setFallbackActiveMap] = useState<Record<number, boolean>>({});
  const [failedMap, setFailedMap] = useState<Record<number, boolean>>({});
  const [downloading, setDownloading] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const canFullscreen = typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialZoom: number;
  } | null>(null);
  const swipeStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    triggered: boolean;
  } | null>(null);
  const backdropPointerDownRef = useRef(false);
  const suppressNextClickRef = useRef(false);

  const currentSlide = slides[activeIndex] ?? slides[0];
  const hasMultiple = slides.length > 1;
  const hasExtraActions = enableDownload || enableOpenInNewTab;

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useBodyScrollLock(true);
  useFocusTrap(dialogRef, true);

  // Sinkronkan status fullscreen browser & keluar saat unmount
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  // Tutup dropdown mobile bila klik di luar menu
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (mobileMenuRef.current && target && !mobileMenuRef.current.contains(target)) {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [mobileMenuOpen]);

  const resetTransform = useCallback(() => {
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom((prev) => clampZoom(prev + ZOOM_STEP));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((prev) => {
      const next = clampZoom(prev - ZOOM_STEP);
      if (next <= 1) setPan({ x: 0, y: 0 });
      return next;
    });
  }, []);

  const handleRotateLeft = useCallback(() => {
    setRotation((prev) => prev - 90);
  }, []);

  const handleRotateRight = useCallback(() => {
    setRotation((prev) => prev + 90);
  }, []);

  const handlePrev = useCallback(() => {
    if (!hasMultiple) return;
    setMobileMenuOpen(false);
    setActiveIndex((prev) => (prev - 1 + slides.length) % slides.length);
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, [hasMultiple, slides.length]);

  const handleNext = useCallback(() => {
    if (!hasMultiple) return;
    setMobileMenuOpen(false);
    setActiveIndex((prev) => (prev + 1) % slides.length);
    setZoom(1);
    setRotation(0);
    setPan({ x: 0, y: 0 });
  }, [hasMultiple, slides.length]);

  const handleToggleFullscreen = useCallback(() => {
    const el = dialogRef.current;
    if (!el || typeof document === 'undefined' || !document.fullscreenEnabled) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  }, []);

  const handleClose = useCallback(() => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    onCloseRef.current();
  }, []);

  // Keyboard shortcuts dalam fase capture agar Escape tidak ikut menutup modal induk
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (mobileMenuOpen) {
          setMobileMenuOpen(false);
          return;
        }
        handleClose();
        return;
      }

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomIn();
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        resetTransform();
      } else if (e.key.toLowerCase() === 'r') {
        e.preventDefault();
        if (e.shiftKey) {
          handleRotateLeft();
        } else {
          handleRotateRight();
        }
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleToggleFullscreen();
      } else if (e.key === 'ArrowLeft' && hasMultiple) {
        e.preventDefault();
        handlePrev();
      } else if (e.key === 'ArrowRight' && hasMultiple) {
        e.preventDefault();
        handleNext();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [
    hasMultiple,
    mobileMenuOpen,
    handleClose,
    handleZoomIn,
    handleZoomOut,
    resetTransform,
    handleRotateLeft,
    handleRotateRight,
    handleToggleFullscreen,
    handlePrev,
    handleNext,
  ]);

  // Non-passive wheel listener agar e.preventDefault() bekerja tanpa peringatan konsol Chrome
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.25 : -0.25;
      setZoom((prev) => {
        const next = clampZoom(prev + delta);
        if (next <= 1) {
          setPan({ x: 0, y: 0 });
        } else {
          setPan((p) => clampPan(p.x, p.y, next));
        }
        return next;
      });
    };
    stageEl.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      stageEl.removeEventListener('wheel', onWheel);
    };
  }, []);

  if (!currentSlide) {
    return null;
  }

  const useFallback = Boolean(fallbackActiveMap[activeIndex] && currentSlide.fallbackSrc);
  const displaySrc = useFallback ? currentSlide.fallbackSrc! : currentSlide.src;
  const isImageFailed = Boolean(failedMap[activeIndex]);
  const isImageLoaded = loadedSrc === displaySrc;
  const zoomPercent = Math.round(zoom * 100);
  const isTransformed = zoom > 1 || rotation % 360 !== 0 || pan.x !== 0 || pan.y !== 0;

  const handleOpenInNewTab = () => {
    setMobileMenuOpen(false);
    if (!displaySrc) return;
    window.open(displaySrc, '_blank', 'noopener,noreferrer');
  };

  const handleDownload = async () => {
    setMobileMenuOpen(false);
    if (!displaySrc || downloading) return;
    setDownloading(true);
    try {
      const baseTitle = currentSlide.downloadFileName || currentSlide.title;
      if (displaySrc.startsWith('data:')) {
        const a = document.createElement('a');
        a.href = displaySrc;
        a.download = buildLightboxDownloadFileName(baseTitle, displaySrc);
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }

      const res = await fetch(displaySrc, { credentials: 'same-origin' });
      if (!res.ok) {
        throw new Error('Fetch gagal');
      }
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = buildLightboxDownloadFileName(
        baseTitle,
        displaySrc,
        blob.type || res.headers.get('content-type')
      );
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
    } catch {
      // Fallback lintas origin / CORS: buka di tab baru
      window.open(displaySrc, '_blank', 'noopener,noreferrer');
    } finally {
      setDownloading(false);
    }
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const targetIsBackdrop = e.target === e.currentTarget;
    backdropPointerDownRef.current = targetIsBackdrop;
    suppressNextClickRef.current = false;

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Pinch-to-zoom saat 2 jari aktif
    if (activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStateRef.current = {
        initialDistance: Math.max(1, dist),
        initialZoom: zoom,
      };
      dragStateRef.current = null;
      swipeStateRef.current = null;
      setIsDragging(false);
      return;
    }

    if (zoom > 1) {
      dragStateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originX: pan.x,
        originY: pan.y,
        moved: false,
      };
      setIsDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    } else if (hasMultiple && e.pointerType !== 'mouse') {
      swipeStateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        triggered: false,
      };
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(e.pointerId)) {
      activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Pinch-to-zoom aktif
    if (pinchStateRef.current && activePointersRef.current.size === 2) {
      const pts = Array.from(activePointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const scale = dist / pinchStateRef.current.initialDistance;
      const nextZoom = clampZoom(pinchStateRef.current.initialZoom * scale);
      setZoom(nextZoom);
      if (nextZoom <= 1) setPan({ x: 0, y: 0 });
      suppressNextClickRef.current = true;
      return;
    }

    // Drag-to-pan saat zoom > 1
    if (dragStateRef.current && dragStateRef.current.pointerId === e.pointerId) {
      const dx = e.clientX - dragStateRef.current.startX;
      const dy = e.clientY - dragStateRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragStateRef.current.moved = true;
        suppressNextClickRef.current = true;
      }
      setPan(
        clampPan(dragStateRef.current.originX + dx, dragStateRef.current.originY + dy, zoom)
      );
      return;
    }

    // Swipe horizontal antar slide di layar sentuh saat zoom === 1
    if (
      swipeStateRef.current &&
      swipeStateRef.current.pointerId === e.pointerId &&
      !swipeStateRef.current.triggered
    ) {
      const dx = e.clientX - swipeStateRef.current.startX;
      const dy = e.clientY - swipeStateRef.current.startY;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        swipeStateRef.current.triggered = true;
        suppressNextClickRef.current = true;
        if (dx < 0) {
          handleNext();
        } else {
          handlePrev();
        }
      }
    }
  };

  const handleStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(e.pointerId);
    if (activePointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
    if (dragStateRef.current && dragStateRef.current.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      dragStateRef.current = null;
      setIsDragging(false);
    }
    if (swipeStateRef.current && swipeStateRef.current.pointerId === e.pointerId) {
      swipeStateRef.current = null;
    }
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      backdropPointerDownRef.current = false;
      return;
    }
    if (e.target === e.currentTarget && backdropPointerDownRef.current) {
      if (zoom > 1) {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      } else {
        handleClose();
      }
    }
    backdropPointerDownRef.current = false;
  };

  const handleImageDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (zoom > 1) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
    } else {
      setZoom(2);
    }
  };

  const toolbarBtnClass =
    'inline-flex h-8 w-8 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-xl text-slate-200 hover:bg-white/15 hover:text-white disabled:opacity-35 disabled:hover:bg-transparent transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400';

  const renderControlButtons = (tooltipSide: 'top' | 'bottom', includeDesktopExtras: boolean) => (
    <>
      <LightboxTooltip label="Perkecil" shortcut="-" side={tooltipSide}>
        <button
          type="button"
          onClick={handleZoomOut}
          disabled={zoom <= MIN_ZOOM}
          aria-label="Perkecil gambar"
          className={toolbarBtnClass}
        >
          <ZoomOut className="h-4 w-4" />
        </button>
      </LightboxTooltip>

      <LightboxTooltip label="Sesuaikan layar" shortcut="0" side={tooltipSide}>
        <button
          type="button"
          onClick={resetTransform}
          aria-label={`Tingkat zoom ${zoomPercent}%, klik untuk reset`}
          className="inline-flex h-8 min-w-[40px] sm:h-9 sm:min-w-[48px] shrink-0 items-center justify-center rounded-xl px-1.5 sm:px-2 font-mono text-[11px] sm:text-xs font-bold tabular-nums text-slate-100 hover:bg-white/15 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          {zoomPercent}%
        </button>
      </LightboxTooltip>

      <LightboxTooltip label="Perbesar" shortcut="+" side={tooltipSide}>
        <button
          type="button"
          onClick={handleZoomIn}
          disabled={zoom >= MAX_ZOOM}
          aria-label="Perbesar gambar"
          className={toolbarBtnClass}
        >
          <ZoomIn className="h-4 w-4" />
        </button>
      </LightboxTooltip>

      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-white/15" />

      <LightboxTooltip label="Reset tampilan" shortcut="0" side={tooltipSide}>
        <button
          type="button"
          onClick={resetTransform}
          disabled={!isTransformed}
          aria-label="Reset zoom dan rotasi"
          className={toolbarBtnClass}
        >
          <Scan className="h-4 w-4" />
        </button>
      </LightboxTooltip>

      <LightboxTooltip label="Putar kiri 90°" shortcut="Shift+R" side={tooltipSide}>
        <button
          type="button"
          onClick={handleRotateLeft}
          aria-label="Putar gambar ke kiri 90 derajat"
          className={toolbarBtnClass}
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      </LightboxTooltip>

      <LightboxTooltip label="Putar kanan 90°" shortcut="R" side={tooltipSide}>
        <button
          type="button"
          onClick={handleRotateRight}
          aria-label="Putar gambar ke kanan 90 derajat"
          className={toolbarBtnClass}
        >
          <RotateCw className="h-4 w-4" />
        </button>
      </LightboxTooltip>

      {canFullscreen && (
        <LightboxTooltip
          label={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
          shortcut="F"
          side={tooltipSide}
          align={includeDesktopExtras && hasExtraActions ? 'center' : 'end'}
        >
          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={isFullscreen ? 'Keluar layar penuh' : 'Tampilkan layar penuh'}
            className={toolbarBtnClass}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </LightboxTooltip>
      )}

      {includeDesktopExtras && hasExtraActions && (
        <>
          <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-white/15" />

          {enableDownload && (
            <LightboxTooltip label="Unduh gambar" side={tooltipSide}>
              <button
                type="button"
                onClick={() => void handleDownload()}
                disabled={downloading || !displaySrc}
                aria-label="Unduh gambar"
                className={toolbarBtnClass}
              >
                {downloading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
              </button>
            </LightboxTooltip>
          )}

          {enableOpenInNewTab && (
            <LightboxTooltip label="Buka di tab baru" side={tooltipSide} align="end">
              <button
                type="button"
                onClick={handleOpenInNewTab}
                disabled={!displaySrc}
                aria-label="Buka gambar di tab baru"
                className={toolbarBtnClass}
              >
                <ExternalLink className="h-4 w-4" />
              </button>
            </LightboxTooltip>
          )}
        </>
      )}
    </>
  );

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${ariaLabelPrefix}: ${currentSlide.title}`}
      onContextMenu={protectContextMenu ? (e) => e.preventDefault() : undefined}
      onDragStart={protectContextMenu ? (e) => e.preventDefault() : undefined}
      className="lightbox-fade-in fixed inset-0 z-[100] flex h-[100dvh] flex-col overflow-hidden bg-slate-950/90 text-white backdrop-blur-md select-none"
    >
      {/* Top Bar */}
      <div className="relative z-20 flex shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-slate-950/60 px-3 py-2.5 backdrop-blur-md sm:px-5 sm:py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {currentSlide.badge && currentSlide.badge.trim() !== '' && (
            <span className="inline-flex shrink-0 items-center rounded-full bg-blue-500/25 px-2.5 py-1 text-[11px] font-bold tracking-wide text-blue-200 ring-1 ring-blue-400/40">
              {currentSlide.badge}
            </span>
          )}
          <div className="min-w-0">
            <h2 className="truncate text-sm font-bold text-white sm:text-base">
              {currentSlide.title}
            </h2>
            {(currentSlide.subtitle || hasMultiple) && (
              <div className="flex items-center gap-2 text-[11px] text-slate-300">
                {currentSlide.subtitle && <span className="truncate">{currentSlide.subtitle}</span>}
                {currentSlide.subtitle && hasMultiple && (
                  <span aria-hidden="true" className="text-slate-500">
                    •
                  </span>
                )}
                {hasMultiple && (
                  <span className="shrink-0 font-mono font-semibold text-slate-200 tabular-nums">
                    {activeIndex + 1} / {slides.length}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Desktop Toolbar + Close */}
        <div className="flex shrink-0 items-center gap-1">
          <div className="hidden items-center gap-1 rounded-2xl bg-white/8 p-1 ring-1 ring-white/12 sm:flex">
            {renderControlButtons('bottom', true)}
          </div>

          <LightboxTooltip label="Tutup" shortcut="Esc" side="bottom" align="end">
            <button
              type="button"
              data-autofocus="true"
              onClick={handleClose}
              aria-label="Tutup pratinjau gambar"
              className="ml-1 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-slate-100 ring-1 ring-white/15 hover:bg-rose-600 hover:text-white hover:ring-rose-500 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <X className="h-5 w-5" />
            </button>
          </LightboxTooltip>
        </div>
      </div>

      {/* Main Stage */}
      <div
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerEnd}
        onPointerCancel={handleStagePointerEnd}
        onClick={handleStageClick}
        style={{ touchAction: 'none' }}
        className={`relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-4 pb-20 sm:p-8 ${
          zoom > 1 ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
        }`}
      >
        {/* Prev / Next Navigation */}
        {hasMultiple && (
          <>
            <div className="absolute left-3 top-1/2 z-20 -translate-y-1/2 sm:left-5">
              <LightboxTooltip label="Foto sebelumnya" shortcut="←" side="bottom" align="start">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handlePrev();
                  }}
                  aria-label="Lihat foto sebelumnya"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-900/75 text-white shadow-xl ring-1 ring-white/20 backdrop-blur-md hover:bg-white/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
              </LightboxTooltip>
            </div>
            <div className="absolute right-3 top-1/2 z-20 -translate-y-1/2 sm:right-5">
              <LightboxTooltip label="Foto berikutnya" shortcut="→" side="bottom" align="end">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleNext();
                  }}
                  aria-label="Lihat foto berikutnya"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-slate-900/75 text-white shadow-xl ring-1 ring-white/20 backdrop-blur-md hover:bg-white/20 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </LightboxTooltip>
            </div>
          </>
        )}

        {/* Loading Spinner */}
        {!isImageLoaded && !isImageFailed && (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          >
            <div className="inline-flex items-center gap-2 rounded-2xl bg-slate-900/80 px-4 py-2.5 text-xs font-semibold text-slate-200 ring-1 ring-white/15 backdrop-blur-md">
              <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
              <span>Memuat gambar...</span>
            </div>
          </div>
        )}

        {/* Photo Frame */}
        {isImageFailed ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="rounded-2xl bg-slate-900/85 px-6 py-5 text-center text-sm text-slate-200 ring-1 ring-white/15 space-y-3 max-w-sm"
          >
            <p>Gambar tidak dapat dimuat di pratinjau.</p>
            {(showErrorOpenNewTab || enableOpenInNewTab) && displaySrc && (
              <button
                type="button"
                onClick={handleOpenInNewTab}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-4 py-2 text-xs font-bold text-white ring-1 ring-white/20 hover:bg-white/25 transition"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Buka di tab baru</span>
              </button>
            )}
          </div>
        ) : (
          <div
            onDoubleClick={handleImageDoubleClick}
            onClick={(e) => e.stopPropagation()}
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
              transition: isDragging ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="relative flex max-h-full max-w-full items-center justify-center rounded-xl bg-white/[0.06] p-1 shadow-2xl ring-1 ring-white/15"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              ref={(node) => {
                if (node && node.complete && node.naturalWidth > 0 && loadedSrc !== displaySrc) {
                  setLoadedSrc(displaySrc);
                }
              }}
              key={displaySrc}
              src={displaySrc}
              alt={currentSlide.title}
              draggable={protectContextMenu ? false : undefined}
              onContextMenu={protectContextMenu ? (e) => e.preventDefault() : undefined}
              onLoad={() => setLoadedSrc(displaySrc)}
              onError={() => {
                if (
                  !useFallback &&
                  currentSlide.fallbackSrc &&
                  currentSlide.fallbackSrc !== currentSlide.src
                ) {
                  setFallbackActiveMap((prev) => ({ ...prev, [activeIndex]: true }));
                } else {
                  setFailedMap((prev) => ({ ...prev, [activeIndex]: true }));
                }
              }}
              className={`max-h-[calc(100dvh-11.5rem)] max-w-[calc(100vw-2.5rem)] rounded-lg object-contain transition-opacity duration-200 sm:max-h-[calc(100dvh-7.5rem)] sm:max-w-[calc(100vw-8rem)] ${
                isImageLoaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </div>
        )}
      </div>

      {/* Mobile Bottom Floating Pill (< 640px) */}
      <div className="pointer-events-none fixed inset-x-0 bottom-3 z-20 flex justify-center px-2 sm:hidden">
        <div ref={mobileMenuRef} className="pointer-events-auto relative flex items-center gap-1">
          {/* Drop-up menu di luar overflow-x-auto agar tidak terpotong */}
          {hasExtraActions && mobileMenuOpen && (
            <div
              role="menu"
              aria-label="Aksi tambahan gambar"
              className="absolute right-0 bottom-full mb-2 w-48 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl bg-slate-900/95 p-1.5 text-xs font-semibold text-slate-100 shadow-2xl ring-1 ring-white/20 backdrop-blur-md"
            >
              {enableDownload && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleDownload()}
                  disabled={downloading || !displaySrc}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left hover:bg-white/15 disabled:opacity-50 transition"
                >
                  {downloading ? (
                    <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                  ) : (
                    <Download className="h-4 w-4 text-emerald-400" />
                  )}
                  <span>{downloading ? 'Mengunduh...' : 'Unduh gambar'}</span>
                </button>
              )}
              {enableOpenInNewTab && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleOpenInNewTab}
                  disabled={!displaySrc}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left hover:bg-white/15 disabled:opacity-50 transition"
                >
                  <ExternalLink className="h-4 w-4 text-sky-400" />
                  <span>Buka di tab baru</span>
                </button>
              )}
            </div>
          )}

          <div className="flex max-w-[calc(100vw-1rem)] items-center gap-0.5 rounded-2xl bg-slate-900/85 px-1.5 py-1.5 shadow-2xl ring-1 ring-white/15 backdrop-blur-md">
            <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
              {renderControlButtons('top', false)}
            </div>
            {hasExtraActions && (
              <>
                <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-white/15" />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((prev) => !prev)}
                  aria-label="Aksi lainnya"
                  aria-expanded={mobileMenuOpen}
                  aria-haspopup="menu"
                  className={`${toolbarBtnClass} ${mobileMenuOpen ? 'bg-white/20 text-white' : ''}`}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
