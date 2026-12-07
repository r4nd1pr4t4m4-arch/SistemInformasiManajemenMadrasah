'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Loader2,
  LogIn,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { PageFlip } from 'page-flip';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

interface FlipbookReaderProps {
  bookId: string;
  bookTitle: string;
  author: string;
  isPublicMode?: boolean;
  isPremium?: boolean;
  grantExpiresAt?: string | null;
  onClose: () => void;
}

const ZOOM_LEVELS = [0.75, 1, 1.25, 1.5, 1.75] as const;

interface PdfRenderTaskLike {
  promise: Promise<void>;
  cancel?: () => void;
}

interface PdfDocumentLike {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: {
      canvasContext: CanvasRenderingContext2D;
      viewport: { width: number; height: number };
    }) => PdfRenderTaskLike;
  }>;
}

function formatGrantExpiry(value: string | null | undefined): string | null {
  if (!value) return null;
  const ts = Date.parse(value);
  if (Number.isNaN(ts)) return null;
  return new Date(ts).toLocaleString('id-ID');
}

export function FlipbookReader({
  bookId,
  bookTitle,
  author,
  isPublicMode = false,
  isPremium = false,
  grantExpiresAt,
  onClose,
}: FlipbookReaderProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState<number>(1);
  const [zoomTooltipOpen, setZoomTooltipOpen] = useState(false);
  const [isBlurred, setIsBlurred] = useState(false);
  const [viewport, setViewport] = useState<{ width: number; height: number; isMobile: boolean }>({
    width: 1024,
    height: 768,
    isMobile: false,
  });
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [bookSize, setBookSize] = useState<{ width: number; height: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const zoomContainerRef = useRef<HTMLDivElement | null>(null);
  const pdfDocRef = useRef<PdfDocumentLike | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const panStateRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const flipBookHostRef = useRef<HTMLDivElement | null>(null);
  const pageFlipInstanceRef = useRef<PageFlip | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(true);
  const currentPageRef = useRef(1);
  const onCloseRef = useRef(onClose);
  const renderEpochRef = useRef(0);
  const activeRenderTasksRef = useRef<Set<PdfRenderTaskLike>>(new Set());
  const canvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const renderedPagesRef = useRef<Set<number>>(new Set());
  const renderingPagesRef = useRef<Set<number>>(new Set());
  const pageScaleRef = useRef<{ pageWidth: number; baseWidth: number }>({
    pageWidth: 400,
    baseWidth: 400,
  });

  useFocusTrap(modalRef, true);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  const cancelActiveRenderTasks = useCallback(() => {
    for (const task of activeRenderTasksRef.current) {
      try {
        task.cancel?.();
      } catch {
        // ignore cancel errors
      }
    }
    activeRenderTasksRef.current.clear();
  }, []);

  const maxAllowedPages =
    isPublicMode && totalPages > 0 ? Math.max(1, Math.ceil(totalPages * 0.1)) : totalPages;

  const hasPublicLockPage = isPublicMode && totalPages > maxAllowedPages;
  const displayPageCount = hasPublicLockPage ? maxAllowedPages + 1 : maxAllowedPages;
  const formattedGrantExpiry = formatGrantExpiry(grantExpiresAt);
  const isMobile = viewport.isMobile;
  const isOnPublicLockPage = hasPublicLockPage && currentPage > maxAllowedPages;
  const isAtEnd =
    displayPageCount <= 1
      ? true
      : isMobile
        ? currentPage >= displayPageCount
        : currentPage + 1 >= displayPageCount;

  // Lock background page scroll while Flipbook is open (safe restore avoids stuck overflow)
  useEffect(() => {
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBodyOverflow === 'hidden' ? '' : prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow === 'hidden' ? '' : prevHtmlOverflow;
    };
  }, []);

  // Detect mobile/tablet/desktop viewport & handle resize / orientation change
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    let resizeTimer: ReturnType<typeof setTimeout> | null = null;

    const sync = () => {
      const nextWidth = window.innerWidth;
      const nextHeight = window.innerHeight;
      const nextIsMobile = mq.matches;
      setViewport((prev) => {
        if (
          prev.isMobile === nextIsMobile &&
          Math.abs(prev.width - nextWidth) < 24 &&
          Math.abs(prev.height - nextHeight) < 48
        ) {
          return prev;
        }
        return { width: nextWidth, height: nextHeight, isMobile: nextIsMobile };
      });
    };

    const handleResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(sync, 200);
    };

    sync();
    mq.addEventListener('change', sync);
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);
    return () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      mq.removeEventListener('change', sync);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
    };
  }, []);

  // Close zoom tooltip on outside click & handle Escape / Arrow keys
  useEffect(() => {
    function handlePointerDown(e: PointerEvent) {
      if (
        zoomTooltipOpen &&
        zoomContainerRef.current &&
        !zoomContainerRef.current.contains(e.target as Node)
      ) {
        setZoomTooltipOpen(false);
      }
    }
    function handleNavKeys(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (zoomTooltipOpen) {
          setZoomTooltipOpen(false);
        } else if (isBlurred) {
          setIsBlurred(false);
        } else {
          onCloseRef.current();
        }
        return;
      }

      if (isBlurred || loading || error) return;

      if (e.key === 'ArrowLeft') {
        pageFlipInstanceRef.current?.flipPrev();
      } else if (e.key === 'ArrowRight') {
        pageFlipInstanceRef.current?.flipNext();
      }
    }
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleNavKeys);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleNavKeys);
    };
  }, [zoomTooltipOpen, isBlurred, loading, error]);

  // Clean up Web AudioContext on unmount
  useEffect(() => {
    return () => {
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  function playPageFlipSound() {
    if (!soundEnabledRef.current) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      const duration = 0.18;
      const sampleRate = ctx.sampleRate;
      const bufferSize = Math.floor(sampleRate * duration);
      const buffer = ctx.createBuffer(1, bufferSize, sampleRate);
      const data = buffer.getChannelData(0);

      for (let i = 0; i < bufferSize; i++) {
        const t = i / bufferSize;
        const env = Math.sin(Math.PI * t) * Math.pow(1 - t, 0.65);
        data[i] = (Math.random() * 2 - 1) * env * 0.35;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1500, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(600, ctx.currentTime + duration);
      filter.Q.value = 0.9;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.6, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start();
    } catch {
      // Ignore Web Audio errors if blocked
    }
  }

  // Anti-screenshot, anti-save, anti-print, anti-browser-zoom listeners
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const key = e.key.toLowerCase();
      if (
        e.key === 'PrintScreen' ||
        e.key === 'F12' ||
        ((e.ctrlKey || e.metaKey) && ['s', 'p', 'u', 'c'].includes(key)) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && ['i', 'j', 'c', '3', '4', '5'].includes(key))
      ) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'PrintScreen') {
          setIsBlurred(true);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && ['+', '=', '-', '_', '0'].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
      }
    }

    function handleWheel(e: WheelEvent) {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
      }
    }

    function handleBlur() {
      setIsBlurred(true);
    }

    function handleVisibility() {
      if (document.hidden) setIsBlurred(true);
    }

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Stream PDF via HTTP Range Requests + local worker
  useEffect(() => {
    let cancelled = false;
    const probeController = new AbortController();
    let loadingTask: { destroy?: () => void; promise: Promise<unknown> } | null = null;

    async function loadPdf() {
      setLoading(true);
      setError(null);
      setErrorStatus(null);
      setTotalPages(0);
      setCurrentPage(1);
      setZoom(1);
      setZoomTooltipOpen(false);
      cancelActiveRenderTasks();
      renderedPagesRef.current.clear();
      renderingPagesRef.current.clear();
      canvasMapRef.current.clear();

      const streamUrl = `/api/layanan/perpustakaan/ebook-stream?book_id=${encodeURIComponent(bookId)}`;

      try {
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

        loadingTask = pdfjsLib.getDocument({
          url: streamUrl,
          rangeChunkSize: 65536,
          disableAutoFetch: true,
          disableStream: false,
        });
        const pdf = (await loadingTask.promise) as unknown as PdfDocumentLike;
        if (!cancelled) {
          pdfDocRef.current = pdf;
          setTotalPages(pdf.numPages);
          setCurrentPage(1);
        }
      } catch {
        if (!cancelled) {
          try {
            const errRes = await fetch(streamUrl, {
              cache: 'no-store',
              headers: { Range: 'bytes=0-1023' },
              signal: probeController.signal,
            });
            if (!errRes.ok && errRes.status !== 206) {
              const errJson = await errRes.json().catch(() => ({}));
              setErrorStatus(errRes.status);
              setError(
                typeof errJson?.error === 'string' && errJson.error.trim()
                  ? errJson.error
                  : errRes.status === 401
                    ? 'Sesi Anda telah berakhir. Silakan masuk kembali untuk membaca E-Book ini.'
                    : errRes.status === 403
                      ? 'Anda tidak memiliki izin aktif untuk membuka E-Book ini.'
                      : 'Gagal memuat E-Book.'
              );
            } else {
              setErrorStatus(null);
              setError('Struktur dokumen E-Book tidak dapat dibaca.');
            }
          } catch (probeErr) {
            if ((probeErr as { name?: string })?.name === 'AbortError') return;
            setErrorStatus(null);
            setError('Gagal membuka aliran E-Book. Periksa koneksi internet Anda lalu coba lagi.');
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadPdf();
    return () => {
      cancelled = true;
      probeController.abort();
      renderEpochRef.current += 1;
      cancelActiveRenderTasks();
      pdfDocRef.current = null;
      if (loadingTask?.destroy) {
        try {
          loadingTask.destroy();
        } catch {
          // ignore
        }
      }
    };
  }, [bookId, reloadTick, cancelActiveRenderTasks]);

  const renderPageWindow = useCallback(
    async (centerPage: number) => {
      const pdf = pdfDocRef.current;
      if (!pdf) return;
      const epoch = renderEpochRef.current;

      const minPage = Math.max(1, centerPage - 2);
      const maxPage = Math.min(maxAllowedPages, centerPage + 4);
      const targets: number[] = [];

      for (let p = minPage; p <= maxPage; p++) {
        if (!renderedPagesRef.current.has(p) && !renderingPagesRef.current.has(p)) {
          targets.push(p);
          renderingPagesRef.current.add(p);
        }
      }

      if (targets.length === 0) return;

      const { pageWidth, baseWidth } = pageScaleRef.current;
      const safeBaseWidth = baseWidth > 0 ? baseWidth : 400;

      await Promise.all(
        targets.map(async (pageNum) => {
          let renderTask: PdfRenderTaskLike | null = null;
          try {
            if (epoch !== renderEpochRef.current) return;
            const canvas = canvasMapRef.current.get(pageNum);
            if (!canvas) return;
            const page = await pdf.getPage(pageNum);
            if (epoch !== renderEpochRef.current) return;
            const vp = page.getViewport({ scale: (pageWidth / safeBaseWidth) * 1.5 });
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            renderTask = page.render({ canvasContext: ctx, viewport: vp });
            activeRenderTasksRef.current.add(renderTask);
            await renderTask.promise;
            if (epoch === renderEpochRef.current) {
              renderedPagesRef.current.add(pageNum);
            }
          } catch {
            // Ignore RenderingCancelledException or transient page render aborts
          } finally {
            if (renderTask) {
              activeRenderTasksRef.current.delete(renderTask);
            }
            if (epoch === renderEpochRef.current) {
              renderingPagesRef.current.delete(pageNum);
            }
          }
        })
      );
    },
    [maxAllowedPages]
  );

  // Mount PageFlip (StPageFlip) engine imperatively inside host container
  useEffect(() => {
    const host = flipBookHostRef.current;
    const pdf = pdfDocRef.current;
    if (loading || error || !host || !pdf || totalPages <= 0) return;

    let cancelled = false;
    let instance: PageFlip | null = null;

    async function initFlipbook() {
      if (!host || !pdf) return;

      try {
        const firstPage = await pdf.getPage(1);
        if (cancelled) return;

        const baseVp = firstPage.getViewport({ scale: 1 });
        const aspect =
          baseVp.width > 0
            ? Math.min(2.2, Math.max(0.5, baseVp.height / baseVp.width))
            : 1.414;

        host.innerHTML = '';
        const stageEl = document.createElement('div');
        host.appendChild(stageEl);

        // Compute responsive page dimensions fitting both width and available height
        const availableHeight = Math.max(240, viewport.height - 190);
        const maxWidthFromHeight = Math.floor(availableHeight / aspect);
        const maxWidthFromViewport = viewport.isMobile
          ? Math.min(400, Math.max(240, viewport.width - 36))
          : Math.min(440, Math.max(280, Math.floor((viewport.width - 80) / 2)));

        const pageWidth = Math.max(
          220,
          Math.min(maxWidthFromViewport, Math.max(220, maxWidthFromHeight))
        );
        const pageHeight = Math.round(pageWidth * aspect);

        setBookSize({
          width: viewport.isMobile ? pageWidth : pageWidth * 2,
          height: pageHeight,
        });
        pageScaleRef.current = { pageWidth, baseWidth: baseVp.width || 400 };
        renderEpochRef.current += 1;
        cancelActiveRenderTasks();
        canvasMapRef.current.clear();
        renderedPagesRef.current.clear();
        renderingPagesRef.current.clear();

        const pageElements: HTMLElement[] = [];

        for (let pageNum = 1; pageNum <= maxAllowedPages; pageNum++) {
          const pageDiv = document.createElement('div');
          pageDiv.className =
            'relative bg-white overflow-hidden shadow-md border border-slate-200 select-none';
          pageDiv.style.width = `${pageWidth}px`;
          pageDiv.style.height = `${pageHeight}px`;

          const canvas = document.createElement('canvas');
          canvas.className = 'block w-full h-full pointer-events-none';
          pageDiv.appendChild(canvas);

          const wm = document.createElement('div');
          wm.className =
            'pointer-events-none absolute inset-0 flex items-center justify-center overflow-hidden opacity-[0.09]';
          const wmText = document.createElement('span');
          wmText.className =
            '-rotate-30 text-slate-900 font-black text-sm tracking-widest whitespace-nowrap';
          wmText.textContent = 'E-LIBRARY PROTECTED • NO DOWNLOAD / SCREENSHOT';
          wm.appendChild(wmText);
          pageDiv.appendChild(wm);

          const badge = document.createElement('div');
          badge.className =
            'absolute bottom-2 right-3 px-2 py-0.5 rounded bg-slate-900/70 text-white text-[10px] font-mono pointer-events-none';
          badge.textContent = `Hal. ${pageNum}`;
          pageDiv.appendChild(badge);

          stageEl.appendChild(pageDiv);
          pageElements.push(pageDiv);
          canvasMapRef.current.set(pageNum, canvas);
        }

        // Append 10% public lock page using safe DOM nodes (no innerHTML)
        if (hasPublicLockPage) {
          const lockDiv = document.createElement('div');
          lockDiv.className =
            'relative bg-slate-50 flex flex-col items-center justify-center p-5 text-center border border-amber-200 select-none gap-2.5';
          lockDiv.style.width = `${pageWidth}px`;
          lockDiv.style.height = `${pageHeight}px`;

          const iconWrap = document.createElement('div');
          iconWrap.className =
            'w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center text-lg font-bold';
          iconWrap.textContent = '🔒';

          const heading = document.createElement('h4');
          heading.className = 'text-sm font-extrabold text-slate-900';
          heading.textContent = 'Batas Pratinjau Publik (10%)';

          const desc = document.createElement('p');
          desc.className = 'text-xs text-slate-600 leading-relaxed max-w-[240px]';
          desc.textContent = `Pengunjung publik dapat membaca maksimal ${maxAllowedPages} halaman (10% dari ${totalPages} halaman). Masuk ke Portal Terpadu untuk membaca penuh.`;

          const loginLink = document.createElement('a');
          loginLink.href = '/login?next=%2Fe-library';
          loginLink.className =
            'mt-1 inline-flex items-center justify-center min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition';
          loginLink.textContent = 'Masuk ke Portal';
          loginLink.addEventListener('pointerdown', (ev) => ev.stopPropagation());
          loginLink.addEventListener('mousedown', (ev) => ev.stopPropagation());
          loginLink.addEventListener('touchstart', (ev) => ev.stopPropagation());

          lockDiv.appendChild(iconWrap);
          lockDiv.appendChild(heading);
          lockDiv.appendChild(desc);
          lockDiv.appendChild(loginLink);

          stageEl.appendChild(lockDiv);
          pageElements.push(lockDiv);
        }

        const { PageFlip } = await import('page-flip');
        if (cancelled) return;

        const startIdx = Math.min(
          Math.max(0, currentPageRef.current - 1),
          Math.max(0, pageElements.length - 1)
        );

        instance = new PageFlip(stageEl, {
          width: pageWidth,
          height: pageHeight,
          size: 'fixed',
          startPage: startIdx,
          usePortrait: viewport.isMobile,
          showCover: false,
          drawShadow: true,
          maxShadowOpacity: 0.45,
          flippingTime: 650,
          useMouseEvents: true,
          mobileScrollSupport: false,
          swipeDistance: 30,
        });

        instance.loadFromHTML(pageElements);
        instance.on('flip', (e) => {
          const idx = Number(e.data) || 0;
          const nextPage = idx + 1;
          setCurrentPage(nextPage);
          playPageFlipSound();
          void renderPageWindow(nextPage);
        });
        pageFlipInstanceRef.current = instance;

        await renderPageWindow(startIdx + 1);
      } catch {
        if (!cancelled) {
          setError('Gagal menyiapkan tampilan pembaca Flipbook.');
        }
      }
    }

    void initFlipbook();

    return () => {
      cancelled = true;
      cancelActiveRenderTasks();
      if (instance) {
        try {
          instance.destroy();
        } catch {
          // ignore cleanup error
        }
      }
      if (host) host.innerHTML = '';
      pageFlipInstanceRef.current = null;
    };
  }, [
    loading,
    error,
    totalPages,
    maxAllowedPages,
    hasPublicLockPage,
    viewport.isMobile,
    viewport.width,
    viewport.height,
    renderPageWindow,
    cancelActiveRenderTasks,
  ]);

  // Ensure nearby pages stay rendered when currentPage updates
  useEffect(() => {
    if (!loading && !error && totalPages > 0) {
      void renderPageWindow(currentPage);
    }
  }, [currentPage, loading, error, totalPages, renderPageWindow]);

  function handlePrev() {
    if (!pageFlipInstanceRef.current || currentPage <= 1) return;
    pageFlipInstanceRef.current.flipPrev();
  }

  function handleNext() {
    if (!pageFlipInstanceRef.current || isAtEnd) return;
    pageFlipInstanceRef.current.flipNext();
  }

  const isAuthError = errorStatus === 401;
  const isPermissionError =
    errorStatus === 403 ||
    Boolean(error && (error.toLowerCase().includes('izin') || error.toLowerCase().includes('premium')));

  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="flipbook-reader-title"
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      style={{ touchAction: 'pan-x pan-y' }}
      className="fixed inset-0 z-50 h-[100dvh] overflow-hidden bg-slate-950/92 backdrop-blur-md flex flex-col select-none print:hidden"
    >
      {/* Top Toolbar */}
      <div className="bg-slate-900 border-b border-slate-800 px-3 sm:px-4 py-2.5 sm:py-3 flex flex-wrap items-center justify-between gap-2 sm:gap-3 text-white shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <div className="w-9 h-9 rounded-xl bg-emerald-600/20 border border-emerald-500/30 flex items-center justify-center shrink-0">
            <BookOpen className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 id="flipbook-reader-title" className="text-sm font-bold truncate">
                {bookTitle}
              </h2>
              {isPremium && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-300 text-[10px] font-bold shrink-0">
                  PREMIUM
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Penulis: {author}
              {formattedGrantExpiry ? ` • Izin aktif s/d ${formattedGrantExpiry}` : ''}
            </p>
          </div>
        </div>

        {/* Sound Toggle + Zoom Popover + Close */}
        <div className="flex items-center gap-1.5 sm:gap-2 relative shrink-0">
          <button
            type="button"
            onClick={() => setSoundEnabled((s) => !s)}
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? 'Nonaktifkan suara balik halaman' : 'Aktifkan suara balik halaman'}
            className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
              soundEnabled
                ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300 hover:bg-emerald-900/60'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:bg-slate-700'
            }`}
            title={soundEnabled ? 'Nonaktifkan Suara Balik Halaman' : 'Aktifkan Suara Balik Halaman'}
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4 text-emerald-400" />
            ) : (
              <VolumeX className="w-4 h-4 text-slate-400" />
            )}
            <span className="hidden sm:inline">{soundEnabled ? 'Suara Aktif' : 'Suara Mati'}</span>
          </button>

          <div ref={zoomContainerRef} className="relative">
            <button
              type="button"
              onClick={() => setZoomTooltipOpen((v) => !v)}
              aria-expanded={zoomTooltipOpen}
              aria-haspopup="true"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 transition"
              title="Kontrol Zoom Flipbook"
            >
              <ZoomIn className="w-4 h-4 text-emerald-400" />
              <span className="tabular-nums">{Math.round(zoom * 100)}%</span>
            </button>

            {zoomTooltipOpen && (
              <div className="absolute right-0 mt-2 w-[min(17.5rem,calc(100vw-1.5rem))] rounded-2xl bg-slate-800 border border-slate-700 shadow-2xl p-3 z-50 space-y-2.5">
                <p className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">
                  Kontrol Zoom Flipbook
                </p>
                <div className="flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    aria-label="Perkecil halaman"
                    onClick={() => {
                      const idx = ZOOM_LEVELS.indexOf(zoom as (typeof ZOOM_LEVELS)[number]);
                      if (idx > 0) setZoom(ZOOM_LEVELS[idx - 1]);
                    }}
                    disabled={zoom <= ZOOM_LEVELS[0]}
                    className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-40"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <div className="flex flex-wrap items-center justify-center gap-1">
                    {ZOOM_LEVELS.map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setZoom(lvl)}
                        className={`min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-bold tabular-nums transition ${
                          zoom === lvl
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                        }`}
                      >
                        {Math.round(lvl * 100)}%
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    aria-label="Perbesar halaman"
                    onClick={() => {
                      const idx = ZOOM_LEVELS.indexOf(zoom as (typeof ZOOM_LEVELS)[number]);
                      if (idx < ZOOM_LEVELS.length - 1) setZoom(ZOOM_LEVELS[idx + 1]);
                    }}
                    disabled={zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
                    className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg bg-slate-700 hover:bg-slate-600 disabled:opacity-40"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Pembaca Flipbook"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl bg-slate-800 hover:bg-rose-600 text-slate-200 hover:text-white transition"
            title="Tutup Pembaca Flipbook (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Flipbook Stage */}
      <div
        ref={stageRef}
        className={`flex-1 min-h-0 min-w-0 overflow-auto overscroll-contain p-3 sm:p-6 relative flex ${
          zoom > 1 ? 'flipbook-zoomed' : 'no-scrollbar'
        }`}
        style={{ touchAction: 'pan-x pan-y' }}
      >
        {isBlurred && (
          <div
            role="button"
            tabIndex={0}
            onClick={() => setIsBlurred(false)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setIsBlurred(false);
              }
            }}
            className="fixed inset-0 z-40 bg-slate-950/95 backdrop-blur-xl flex flex-col items-center justify-center text-center p-6 cursor-pointer"
          >
            <EyeOff className="w-10 h-10 text-amber-400 mb-3" />
            <h3 className="text-base font-bold text-white">Konten E-Book Dilindungi</h3>
            <p className="text-xs text-slate-300 max-w-md mt-1 leading-relaxed">
              Tangkapan layar, unduhan, dan pembukaan di tab baru dinonaktifkan. Klik di sini untuk
              kembali membaca.
            </p>
          </div>
        )}

        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="m-auto flex flex-col items-center gap-2.5 text-slate-300 text-sm"
          >
            <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
            <span>Menyiapkan Flipbook E-Book...</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="m-auto max-w-md w-full rounded-3xl bg-slate-900 border border-rose-500/40 p-6 text-center space-y-3.5 text-white shadow-2xl"
          >
            <ShieldAlert className="w-9 h-9 text-rose-400 mx-auto" />
            <h3 className="text-sm sm:text-base font-bold">
              {isAuthError
                ? 'Sesi Diperlukan'
                : isPermissionError
                  ? 'Akses E-Book Dibatasi'
                  : 'Gagal Memuat Dokumen E-Book'}
            </h3>
            <p className="text-xs text-slate-300 leading-relaxed">{error}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {isAuthError && (
                <Link
                  href={
                    isPublicMode
                      ? '/login?next=%2Fe-library'
                      : '/login?next=%2Fportal%2Flayanan%2Fperpustakaan%2Fkatalog'
                  }
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  Masuk ke Portal
                </Link>
              )}
              {!isAuthError && !isPermissionError && (
                <button
                  type="button"
                  onClick={() => setReloadTick((t) => t + 1)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Coba Lagi
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold transition"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {!loading && !error && totalPages > 0 && (
          <div className="m-auto shrink-0 relative flex flex-col items-center gap-2.5">
            <p className="text-[11px] text-slate-400 text-center px-2">
              {zoom > 1
                ? 'Geser area kanvas untuk menggulir halaman yang diperbesar'
                : 'Geser atau klik sudut halaman untuk membalik kertas buku'}
            </p>

            {/* Sized Zoom Wrapper ensures exact layout scrollWidth/scrollHeight when zoomed */}
            <div
              onPointerDown={(e) => {
                if (zoom <= 1 || e.pointerType !== 'mouse' || e.button !== 0 || !stageRef.current) {
                  return;
                }
                panStateRef.current = {
                  startX: e.clientX,
                  startY: e.clientY,
                  scrollLeft: stageRef.current.scrollLeft,
                  scrollTop: stageRef.current.scrollTop,
                };
                setIsPanning(true);
                e.currentTarget.setPointerCapture(e.pointerId);
              }}
              onPointerMove={(e) => {
                if (!panStateRef.current || !stageRef.current) return;
                stageRef.current.scrollLeft =
                  panStateRef.current.scrollLeft - (e.clientX - panStateRef.current.startX);
                stageRef.current.scrollTop =
                  panStateRef.current.scrollTop - (e.clientY - panStateRef.current.startY);
              }}
              onPointerUp={(e) => {
                if (!panStateRef.current) return;
                panStateRef.current = null;
                setIsPanning(false);
                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                }
              }}
              onPointerCancel={() => {
                panStateRef.current = null;
                setIsPanning(false);
              }}
              style={{
                ...(bookSize
                  ? {
                      width: `${Math.round(bookSize.width * zoom)}px`,
                      height: `${Math.round(bookSize.height * zoom)}px`,
                    }
                  : {}),
                touchAction: 'pan-x pan-y',
              }}
              className={`relative shrink-0 shadow-2xl rounded-xl overflow-hidden transition-[width,height] duration-150 ${
                zoom > 1 ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : ''
              }`}
            >
              <div
                ref={flipBookHostRef}
                style={{
                  transform: `scale(${zoom})`,
                  transformOrigin: 'top left',
                  width: bookSize ? `${bookSize.width}px` : undefined,
                  height: bookSize ? `${bookSize.height}px` : undefined,
                  transition: 'transform 150ms ease',
                  pointerEvents: zoom > 1 ? 'none' : 'auto',
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Pinned Bottom Flipbook Page Controls */}
      {!loading && !error && totalPages > 0 && (
        <div className="bg-slate-900/95 border-t border-slate-800 px-3 sm:px-4 py-2.5 flex items-center justify-center shrink-0">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 text-white text-xs">
            <button
              type="button"
              onClick={handlePrev}
              disabled={currentPage <= 1}
              className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 font-semibold transition"
            >
              <ChevronLeft className="w-4 h-4" /> Sebelumnya
            </button>

            <span className="px-2 font-mono text-[11px] text-slate-300 text-center tabular-nums">
              {isOnPublicLockPage
                ? `Pratinjau Selesai (Maks ${maxAllowedPages} / ${totalPages} Hal.)`
                : `Hal. ${Math.min(currentPage, totalPages)} / ${totalPages}${
                    isPublicMode ? ` (Publik: maks ${maxAllowedPages})` : ''
                  }`}
            </span>

            <button
              type="button"
              onClick={handleNext}
              disabled={isAtEnd}
              className="min-h-[40px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 font-semibold transition"
            >
              Berikutnya <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
