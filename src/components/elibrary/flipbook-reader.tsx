'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Columns2,
  EyeOff,
  FileText,
  Loader2,
  LogIn,
  Maximize2,
  Minimize2,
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
import { useBodyScrollLock } from '@/lib/hooks/use-body-scroll-lock';
import { LightboxTooltip } from '@/components/ui/lightbox-tooltip';

interface FlipbookReaderProps {
  bookId: string;
  bookTitle: string;
  author: string;
  isPublicMode?: boolean;
  isPremium?: boolean;
  grantExpiresAt?: string | null;
  onClose: () => void;
}

const ZOOM_LEVELS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const MIN_ZOOM = ZOOM_LEVELS[0];
const MAX_ZOOM = ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
const EVICT_DISTANCE = 8;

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

function getLastPageStorageKey(bookId: string): string {
  return `simms:elib:lastPage:${bookId}`;
}

function readSavedPage(bookId: string, maxAllowed: number): number {
  if (typeof window === 'undefined' || maxAllowed <= 0) return 1;
  try {
    const raw = window.localStorage.getItem(getLastPageStorageKey(bookId));
    const parsed = Number.parseInt(raw || '', 10);
    if (!Number.isFinite(parsed) || parsed < 1) return 1;
    return Math.min(parsed, maxAllowed);
  } catch {
    return 1;
  }
}

function writeSavedPage(bookId: string, page: number, maxAllowed: number) {
  if (typeof window === 'undefined' || maxAllowed <= 0) return;
  const clamped = Math.min(Math.max(1, Math.floor(page)), maxAllowed);
  try {
    window.localStorage.setItem(getLastPageStorageKey(bookId), String(clamped));
  } catch {
    // Abaikan jika storage tidak tersedia (mode privat)
  }
}

const emptySubscribe = () => () => {};

function snapZoom(value: number): number {
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
  return Math.round(clamped * 4) / 4;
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
  const mounted = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoom, setZoom] = useState<number>(1);
  const [mobileZoomOpen, setMobileZoomOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpInput, setJumpInput] = useState('1');
  const [isBlurred, setIsBlurred] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const [spreadMode, setSpreadMode] = useState<'double' | 'single'>('double');
  const [stageDims, setStageDims] = useState<{ width: number; height: number }>({
    width: 960,
    height: 600,
  });
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const canFullscreen = mounted && typeof document !== 'undefined' && Boolean(document.fullscreenEnabled);
  const [bookSize, setBookSize] = useState<{ width: number; height: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const modalRef = useRef<HTMLDivElement | null>(null);
  const mobileZoomContainerRef = useRef<HTMLDivElement | null>(null);
  const jumpContainerRef = useRef<HTMLDivElement | null>(null);
  const jumpInputRef = useRef<HTMLInputElement | null>(null);
  const pdfDocRef = useRef<PdfDocumentLike | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const panStateRef = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const pinchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStateRef = useRef<{
    initialDistance: number;
    initialZoom: number;
  } | null>(null);
  const flipBookHostRef = useRef<HTMLDivElement | null>(null);
  const pageFlipInstanceRef = useRef<PageFlip | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(true);
  const currentPageRef = useRef(1);
  const zoomRef = useRef(1);
  const onCloseRef = useRef(onClose);
  const renderEpochRef = useRef(0);
  const activeRenderTasksRef = useRef<Set<PdfRenderTaskLike>>(new Set());
  const canvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const loaderMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const renderedQualityRef = useRef<Map<number, number>>(new Map());
  const renderingPagesRef = useRef<Set<number>>(new Set());
  const fullscreenTransitionUntilRef = useRef<number>(0);
  const pageScaleRef = useRef<{ pageWidth: number; baseWidth: number }>({
    pageWidth: 400,
    baseWidth: 400,
  });

  useBodyScrollLock(mounted);
  useFocusTrap(modalRef, mounted);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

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
  const effectiveSinglePage = isMobileViewport || spreadMode === 'single';
  const useCoverSpread = !effectiveSinglePage;
  const isOnPublicLockPage = hasPublicLockPage && currentPage > maxAllowedPages;

  const isAtStart = currentPage <= 1;
  const isAtEnd =
    displayPageCount <= 1
      ? true
      : effectiveSinglePage
        ? currentPage >= displayPageCount
        : currentPage === 1
          ? displayPageCount <= 1
          : currentPage + 1 >= displayPageCount;

  // Simpan halaman terakhir dibaca di localStorage per bookId
  useEffect(() => {
    if (!loading && !error && maxAllowedPages > 0 && currentPage >= 1 && currentPage <= maxAllowedPages) {
      writeSavedPage(bookId, currentPage, maxAllowedPages);
    }
  }, [bookId, currentPage, maxAllowedPages, loading, error]);

  // Deteksi breakpoint mobile (< 768px)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  // Ukur dimensi aktual stage menggunakan ResizeObserver (bebas re-init akibat address bar HP)
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !mounted) return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const applySize = (w: number, h: number) => {
      const nextW = Math.max(240, Math.round(w));
      const nextH = Math.max(240, Math.round(h));
      setStageDims((prev) => {
        const widthDiff = Math.abs(prev.width - nextW);
        const heightDiff = Math.abs(prev.height - nextH);
        // Abaikan jitter kecil tinggi viewport (address bar mobile naik/turun)
        if (widthDiff < 24 && heightDiff < 90) {
          return prev;
        }
        return { width: nextW, height: nextH };
      });
    };

    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setStageDims({
        width: Math.max(240, Math.round(rect.width)),
        height: Math.max(240, Math.round(rect.height)),
      });
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => applySize(width, height), 180);
    });

    observer.observe(el);
    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      observer.disconnect();
    };
  }, [mounted]);

  // Sinkronkan status Fullscreen browser (dengan pengecualian blur internal)
  useEffect(() => {
    const handleFsChange = () => {
      fullscreenTransitionUntilRef.current = Date.now() + 900;
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, []);

  // Pastikan keluar fullscreen saat unmount
  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined' && document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    const el = modalRef.current;
    if (!el || typeof document === 'undefined' || !document.fullscreenEnabled) return;
    fullscreenTransitionUntilRef.current = Date.now() + 1000;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen().catch(() => {});
    }
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom((prev) => snapZoom(prev + 0.25));
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((prev) => snapZoom(prev - 0.25));
  }, []);

  const handleResetZoom = useCallback(() => {
    setZoom(1);
    if (stageRef.current) {
      stageRef.current.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    }
  }, []);

  const resetStageScrollTop = useCallback(() => {
    if (stageRef.current) {
      stageRef.current.scrollTo({ top: 0, left: 0 });
    }
  }, []);

  const handlePrev = useCallback(() => {
    if (!pageFlipInstanceRef.current || isAtStart) return;
    pageFlipInstanceRef.current.flipPrev();
    resetStageScrollTop();
  }, [isAtStart, resetStageScrollTop]);

  const handleNext = useCallback(() => {
    if (!pageFlipInstanceRef.current || isAtEnd) return;
    pageFlipInstanceRef.current.flipNext();
    resetStageScrollTop();
  }, [isAtEnd, resetStageScrollTop]);

  const handleFirst = useCallback(() => {
    if (!pageFlipInstanceRef.current || isAtStart) return;
    pageFlipInstanceRef.current.turnToPage(0);
    setCurrentPage(1);
    resetStageScrollTop();
  }, [isAtStart, resetStageScrollTop]);

  const handleLast = useCallback(() => {
    if (!pageFlipInstanceRef.current || isAtEnd || displayPageCount <= 0) return;
    const targetIdx = Math.max(0, displayPageCount - 1);
    pageFlipInstanceRef.current.turnToPage(targetIdx);
    setCurrentPage(displayPageCount);
    resetStageScrollTop();
  }, [isAtEnd, displayPageCount, resetStageScrollTop]);

  const handleJumpSubmit = useCallback(
    (e?: React.FormEvent) => {
      e?.preventDefault();
      if (!pageFlipInstanceRef.current || maxAllowedPages <= 0) return;
      const parsed = Number.parseInt(jumpInput.trim(), 10);
      if (!Number.isFinite(parsed)) {
        setJumpOpen(false);
        return;
      }
      const targetPage = Math.min(Math.max(1, parsed), maxAllowedPages);
      pageFlipInstanceRef.current.turnToPage(targetPage - 1);
      setCurrentPage(targetPage);
      setJumpOpen(false);
      resetStageScrollTop();
    },
    [jumpInput, maxAllowedPages, resetStageScrollTop]
  );

  // Tutup popover saat klik luar & tangani keyboard shortcuts
  useEffect(() => {
    function handlePointerDown(e: PointerEvent) {
      const target = e.target as Node;
      if (
        mobileZoomOpen &&
        mobileZoomContainerRef.current &&
        !mobileZoomContainerRef.current.contains(target)
      ) {
        setMobileZoomOpen(false);
      }
      if (jumpOpen && jumpContainerRef.current && !jumpContainerRef.current.contains(target)) {
        setJumpOpen(false);
      }
    }

    function handleNavKeys(e: KeyboardEvent) {
      const activeTag = (document.activeElement?.tagName || '').toLowerCase();
      const isTypingInInput = activeTag === 'input' || activeTag === 'textarea';

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (jumpOpen) {
          setJumpOpen(false);
        } else if (mobileZoomOpen) {
          setMobileZoomOpen(false);
        } else if (isBlurred) {
          setIsBlurred(false);
        } else {
          if (typeof document !== 'undefined' && document.fullscreenElement) {
            document.exitFullscreen().catch(() => {});
          }
          onCloseRef.current();
        }
        return;
      }

      if (isTypingInInput || isBlurred || loading || error) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handlePrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleNext();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        handleZoomIn();
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        handleZoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        handleResetZoom();
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        handleToggleFullscreen();
      }
    }

    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleNavKeys, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleNavKeys, { capture: true });
    };
  }, [
    mobileZoomOpen,
    jumpOpen,
    isBlurred,
    loading,
    error,
    handlePrev,
    handleNext,
    handleZoomIn,
    handleZoomOut,
    handleResetZoom,
    handleToggleFullscreen,
  ]);

  // Autofokus input Jump to Page saat dibuka
  useEffect(() => {
    if (jumpOpen) {
      requestAnimationFrame(() => {
        jumpInputRef.current?.focus();
        jumpInputRef.current?.select();
      });
    }
  }, [jumpOpen]);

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

  // Proteksi anti-screenshot ketat (dengan pengecualian transisi Fullscreen internal)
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
      if (Date.now() < fullscreenTransitionUntilRef.current) return;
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
      currentPageRef.current = 1;
      setZoom(1);
      setMobileZoomOpen(false);
      setJumpOpen(false);
      cancelActiveRenderTasks();
      renderedQualityRef.current.clear();
      renderingPagesRef.current.clear();
      canvasMapRef.current.clear();
      loaderMapRef.current.clear();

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
          const allowed = isPublicMode
            ? Math.max(1, Math.ceil(pdf.numPages * 0.1))
            : pdf.numPages;
          const resumedPage = readSavedPage(bookId, allowed);
          currentPageRef.current = resumedPage;
          setTotalPages(pdf.numPages);
          setCurrentPage(resumedPage);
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
  }, [bookId, isPublicMode, reloadTick, cancelActiveRenderTasks]);

  // Render halaman di jendela aktif + Windowed Canvas Eviction (hemat RAM di buku tebal)
  const renderPageWindow = useCallback(
    async (centerPage: number, currentZoomLevel?: number) => {
      const pdf = pdfDocRef.current;
      if (!pdf) return;
      const epoch = renderEpochRef.current;
      const activeZoom = currentZoomLevel ?? zoomRef.current;

      // Bebaskan bitmap canvas halaman yang jauh dari jendela aktif
      for (const [pageNum] of Array.from(renderedQualityRef.current.entries())) {
        if (Math.abs(pageNum - centerPage) > EVICT_DISTANCE && !renderingPagesRef.current.has(pageNum)) {
          const canvas = canvasMapRef.current.get(pageNum);
          if (canvas) {
            canvas.width = 0;
            canvas.height = 0;
          }
          const loaderEl = loaderMapRef.current.get(pageNum);
          if (loaderEl) {
            loaderEl.style.display = 'flex';
          }
          renderedQualityRef.current.delete(pageNum);
        }
      }

      const dpr = typeof window !== 'undefined' ? Math.min(2, Math.max(1.25, window.devicePixelRatio || 1.5)) : 1.5;
      const zoomBoost = activeZoom > 1.25 ? Math.min(1.45, activeZoom / 1.1) : 1;
      const desiredQuality = Math.min(2.6, Math.round(dpr * zoomBoost * 10) / 10);

      const minPage = Math.max(1, centerPage - 2);
      const maxPage = Math.min(maxAllowedPages, centerPage + 4);
      const targets: number[] = [];

      for (let p = minPage; p <= maxPage; p++) {
        const existingQuality = renderedQualityRef.current.get(p) ?? 0;
        const needsSharpUpgrade = Math.abs(p - centerPage) <= 1 && existingQuality + 0.35 < desiredQuality;
        if (
          (!existingQuality || needsSharpUpgrade) &&
          !renderingPagesRef.current.has(p)
        ) {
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
            const vp = page.getViewport({ scale: (pageWidth / safeBaseWidth) * desiredQuality });
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            canvas.width = Math.max(1, Math.round(vp.width));
            canvas.height = Math.max(1, Math.round(vp.height));
            renderTask = page.render({ canvasContext: ctx, viewport: vp });
            activeRenderTasksRef.current.add(renderTask);
            await renderTask.promise;
            if (epoch === renderEpochRef.current) {
              renderedQualityRef.current.set(pageNum, desiredQuality);
              const loaderEl = loaderMapRef.current.get(pageNum);
              if (loaderEl) {
                loaderEl.style.display = 'none';
              }
            }
          } catch {
            // Abaikan RenderingCancelledException saat halaman berpindah cepat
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

  // Mount PageFlip (StPageFlip) secara imperatif dengan ukuran stage aktual
  useEffect(() => {
    const host = flipBookHostRef.current;
    const pdf = pdfDocRef.current;
    if (!mounted || loading || error || !host || !pdf || totalPages <= 0) return;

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

        // Hitung dimensi halaman presisi berdasarkan ukuran aktual stage (ResizeObserver)
        const padX = isMobileViewport ? 24 : 56;
        const padY = isMobileViewport ? 24 : 44;
        const availW = Math.max(220, stageDims.width - padX);
        const availH = Math.max(240, stageDims.height - padY);

        const maxWidthFromHeight = Math.floor(availH / aspect);
        const maxWidthFromStage = effectiveSinglePage
          ? Math.min(540, availW)
          : Math.min(480, Math.floor(availW / 2));

        const pageWidth = Math.max(
          210,
          Math.min(maxWidthFromStage, Math.max(210, maxWidthFromHeight))
        );
        const pageHeight = Math.round(pageWidth * aspect);

        setBookSize({
          width: effectiveSinglePage ? pageWidth : pageWidth * 2,
          height: pageHeight,
        });
        pageScaleRef.current = { pageWidth, baseWidth: baseVp.width || 400 };
        renderEpochRef.current += 1;
        cancelActiveRenderTasks();
        canvasMapRef.current.clear();
        loaderMapRef.current.clear();
        renderedQualityRef.current.clear();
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

          // Skeleton / loader per halaman saat PDF belum selesai di-render
          const pageLoader = document.createElement('div');
          pageLoader.className =
            'pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-50 text-slate-400';
          const spinnerRing = document.createElement('div');
          spinnerRing.className =
            'h-6 w-6 rounded-full border-2 border-slate-300 border-t-emerald-500 animate-spin';
          const loaderLabel = document.createElement('span');
          loaderLabel.className = 'text-[10px] font-medium text-slate-400';
          loaderLabel.textContent = `Memuat hal. ${pageNum}...`;
          pageLoader.appendChild(spinnerRing);
          pageLoader.appendChild(loaderLabel);
          pageDiv.appendChild(pageLoader);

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
          loaderMapRef.current.set(pageNum, pageLoader);
        }

        // Halaman kunci pratinjau publik 10%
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
          usePortrait: effectiveSinglePage,
          showCover: useCoverSpread,
          drawShadow: true,
          maxShadowOpacity: 0.45,
          flippingTime: 600,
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
          if (stageRef.current) {
            stageRef.current.scrollTo({ top: 0, left: 0 });
          }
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
    mounted,
    loading,
    error,
    totalPages,
    maxAllowedPages,
    hasPublicLockPage,
    isMobileViewport,
    effectiveSinglePage,
    useCoverSpread,
    stageDims.width,
    stageDims.height,
    renderPageWindow,
    cancelActiveRenderTasks,
  ]);

  // Pastikan halaman aktif & sekitar ter-render tajam saat pindah halaman atau zoom naik
  useEffect(() => {
    if (!loading && !error && totalPages > 0) {
      void renderPageWindow(currentPage, zoom);
    }
  }, [currentPage, zoom, loading, error, totalPages, renderPageWindow]);

  const isAuthError = errorStatus === 401;
  const isPermissionError =
    errorStatus === 403 ||
    Boolean(error && (error.toLowerCase().includes('izin') || error.toLowerCase().includes('premium')));

  const zoomPercent = Math.round(zoom * 100);

  if (!mounted || typeof document === 'undefined') {
    return null;
  }

  const iconBtnClass =
    'inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-200 hover:bg-white/15 hover:text-white disabled:opacity-35 disabled:hover:bg-transparent transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400';

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    pinchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Pinch-to-zoom saat 2 jari aktif di perangkat sentuh
    if (pinchPointersRef.current.size === 2) {
      const pts = Array.from(pinchPointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStateRef.current = {
        initialDistance: Math.max(1, dist),
        initialZoom: zoom,
      };
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pinchPointersRef.current.has(e.pointerId)) {
      pinchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }
    if (pinchStateRef.current && pinchPointersRef.current.size === 2) {
      const pts = Array.from(pinchPointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const ratio = dist / pinchStateRef.current.initialDistance;
      setZoom(snapZoom(pinchStateRef.current.initialZoom * ratio));
    }
  };

  const handleStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    pinchPointersRef.current.delete(e.pointerId);
    if (pinchPointersRef.current.size < 2) {
      pinchStateRef.current = null;
    }
  };

  return createPortal(
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="flipbook-reader-title"
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className="lightbox-fade-in fixed inset-0 z-[100] flex h-[100dvh] flex-col overflow-hidden bg-slate-950/92 text-white backdrop-blur-md select-none print:hidden"
    >
      {/* Top Toolbar */}
      <div className="relative z-20 flex shrink-0 items-center justify-between gap-2.5 border-b border-white/10 bg-slate-950/70 px-3 py-2.5 backdrop-blur-md sm:px-5 sm:py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:gap-3">
          <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-600/20 sm:flex">
            <BookOpen className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 id="flipbook-reader-title" className="truncate text-sm font-bold text-white">
                {bookTitle}
              </h2>
              {isPremium && (
                <span className="shrink-0 rounded-full border border-amber-400/40 bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                  PREMIUM
                </span>
              )}
            </div>
            <p className="hidden truncate text-[11px] text-slate-400 sm:block">
              Penulis: {author}
              {formattedGrantExpiry ? ` • Izin aktif s/d ${formattedGrantExpiry}` : ''}
            </p>
          </div>
        </div>

        {/* Desktop Controls + Close */}
        <div className="flex shrink-0 items-center gap-1.5">
          {/* Desktop toolbar glass pill */}
          <div className="hidden items-center gap-1 rounded-2xl bg-white/8 p-1 ring-1 ring-white/12 sm:flex">
            {/* Toggle Mode 1 / 2 Halaman (khusus >= 768px) */}
            {!isMobileViewport && (
              <>
                <LightboxTooltip
                  label={
                    spreadMode === 'double'
                      ? 'Ubah ke tampilan 1 halaman'
                      : 'Ubah ke tampilan 2 halaman'
                  }
                  side="bottom"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setSpreadMode((m) => (m === 'double' ? 'single' : 'double'))
                    }
                    aria-label={
                      spreadMode === 'double'
                        ? 'Ubah ke tampilan 1 halaman'
                        : 'Ubah ke tampilan 2 halaman'
                    }
                    className={iconBtnClass}
                  >
                    {spreadMode === 'double' ? (
                      <Columns2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <FileText className="h-4 w-4 text-emerald-400" />
                    )}
                  </button>
                </LightboxTooltip>
                <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-white/15" />
              </>
            )}

            {/* Zoom Controls Langsung */}
            <LightboxTooltip label="Perkecil halaman" shortcut="-" side="bottom">
              <button
                type="button"
                onClick={handleZoomOut}
                disabled={zoom <= MIN_ZOOM}
                aria-label="Perkecil halaman"
                className={iconBtnClass}
              >
                <ZoomOut className="h-4 w-4" />
              </button>
            </LightboxTooltip>

            <LightboxTooltip label="Reset zoom ke 100%" shortcut="0" side="bottom">
              <button
                type="button"
                onClick={handleResetZoom}
                aria-label={`Zoom ${zoomPercent}%, klik untuk reset ke 100%`}
                className="inline-flex h-9 min-w-[48px] items-center justify-center rounded-xl px-2 font-mono text-xs font-bold tabular-nums text-slate-100 hover:bg-white/15 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                {zoomPercent}%
              </button>
            </LightboxTooltip>

            <LightboxTooltip label="Perbesar halaman" shortcut="+" side="bottom">
              <button
                type="button"
                onClick={handleZoomIn}
                disabled={zoom >= MAX_ZOOM}
                aria-label="Perbesar halaman"
                className={iconBtnClass}
              >
                <ZoomIn className="h-4 w-4" />
              </button>
            </LightboxTooltip>

            <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-white/15" />

            {/* Sound Toggle */}
            <LightboxTooltip
              label={soundEnabled ? 'Nonaktifkan suara balik halaman' : 'Aktifkan suara balik halaman'}
              side="bottom"
            >
              <button
                type="button"
                onClick={() => setSoundEnabled((s) => !s)}
                aria-pressed={soundEnabled}
                aria-label={
                  soundEnabled ? 'Nonaktifkan suara balik halaman' : 'Aktifkan suara balik halaman'
                }
                className={`${iconBtnClass} ${soundEnabled ? 'text-emerald-400' : 'text-slate-400'}`}
              >
                {soundEnabled ? (
                  <Volume2 className="h-4 w-4" />
                ) : (
                  <VolumeX className="h-4 w-4" />
                )}
              </button>
            </LightboxTooltip>

            {/* Fullscreen Toggle */}
            {canFullscreen && (
              <LightboxTooltip
                label={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
                shortcut="F"
                side="bottom"
                align="end"
              >
                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  aria-label={isFullscreen ? 'Keluar layar penuh' : 'Tampilkan layar penuh'}
                  className={iconBtnClass}
                >
                  {isFullscreen ? (
                    <Minimize2 className="h-4 w-4" />
                  ) : (
                    <Maximize2 className="h-4 w-4" />
                  )}
                </button>
              </LightboxTooltip>
            )}
          </div>

          <LightboxTooltip label="Tutup pembaca" shortcut="Esc" side="bottom" align="end">
            <button
              type="button"
              data-autofocus="true"
              onClick={() => {
                if (typeof document !== 'undefined' && document.fullscreenElement) {
                  document.exitFullscreen().catch(() => {});
                }
                onClose();
              }}
              aria-label="Tutup Pembaca Flipbook"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-slate-100 ring-1 ring-white/15 hover:bg-rose-600 hover:text-white hover:ring-rose-500 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              <X className="h-5 w-5" />
            </button>
          </LightboxTooltip>
        </div>
      </div>

      {/* Flipbook Stage */}
      <div
        ref={stageRef}
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerEnd}
        onPointerCancel={handleStagePointerEnd}
        className={`relative flex min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-3 sm:p-5 ${
          zoom > 1 ? 'flipbook-zoomed' : 'flipbook-unzoomed no-scrollbar'
        }`}
        style={{ touchAction: zoom > 1 ? 'pan-x pan-y' : 'none' }}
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
            className="fixed inset-0 z-40 flex cursor-pointer flex-col items-center justify-center bg-slate-950/95 p-6 text-center backdrop-blur-xl"
          >
            <EyeOff className="mb-3 h-10 w-10 text-amber-400" />
            <h3 className="text-base font-bold text-white">Konten E-Book Dilindungi</h3>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-300">
              Tangkapan layar, unduhan, dan pembukaan di tab baru dinonaktifkan. Klik di sini untuk
              kembali membaca.
            </p>
          </div>
        )}

        {loading && (
          <div
            role="status"
            aria-live="polite"
            className="m-auto flex flex-col items-center gap-2.5 text-sm text-slate-300"
          >
            <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
            <span>Menyiapkan Flipbook E-Book...</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="m-auto w-full max-w-md space-y-3.5 rounded-3xl border border-rose-500/40 bg-slate-900 p-6 text-center text-white shadow-2xl"
          >
            <ShieldAlert className="mx-auto h-9 w-9 text-rose-400" />
            <h3 className="text-sm font-bold sm:text-base">
              {isAuthError
                ? 'Sesi Diperlukan'
                : isPermissionError
                  ? 'Akses E-Book Dibatasi'
                  : 'Gagal Memuat Dokumen E-Book'}
            </h3>
            <p className="text-xs leading-relaxed text-slate-300">{error}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {isAuthError && (
                <Link
                  href={
                    isPublicMode
                      ? '/login?next=%2Fe-library'
                      : '/login?next=%2Fportal%2Flayanan%2Fperpustakaan%2Fkatalog'
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Masuk ke Portal
                </Link>
              )}
              {!isAuthError && !isPermissionError && (
                <button
                  type="button"
                  onClick={() => setReloadTick((t) => t + 1)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Coba Lagi
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold hover:bg-slate-700 transition"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {!loading && !error && totalPages > 0 && (
          <div className="relative m-auto flex shrink-0 flex-col items-center">
            {/* Sized Zoom Wrapper agar scrollWidth/scrollHeight akurat saat diperbesar */}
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
                touchAction: zoom > 1 ? 'pan-x pan-y' : 'none',
              }}
              className={`relative shrink-0 overflow-hidden rounded-xl shadow-2xl transition-[width,height] duration-150 ${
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

      {/* Pinned Bottom Bar */}
      {!loading && !error && totalPages > 0 && (
        <div className="relative z-20 flex shrink-0 items-center justify-between gap-1.5 border-t border-white/10 bg-slate-950/80 px-2 py-2 backdrop-blur-md sm:justify-center sm:gap-2 sm:px-4 sm:py-2.5">
          <div className="flex min-w-0 flex-1 items-center justify-start gap-1 text-xs text-white sm:flex-none sm:justify-center sm:gap-2">
            {/* Desktop First Page */}
            <div className="hidden sm:block">
              <LightboxTooltip label="Halaman pertama" side="top">
                <button
                  type="button"
                  onClick={handleFirst}
                  disabled={isAtStart}
                  aria-label="Ke halaman pertama"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-slate-100 ring-1 ring-white/12 hover:bg-white/20 disabled:opacity-35 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <ChevronsLeft className="h-4 w-4" />
                </button>
              </LightboxTooltip>
            </div>

            {/* Prev Page */}
            <LightboxTooltip label="Halaman sebelumnya" shortcut="←" side="top">
              <button
                type="button"
                onClick={handlePrev}
                disabled={isAtStart}
                aria-label="Halaman sebelumnya"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-1 rounded-xl bg-white/10 font-semibold text-white ring-1 ring-white/12 hover:bg-white/20 disabled:opacity-35 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:h-10 sm:w-auto sm:px-3.5"
              >
                <ChevronLeft className="h-4 w-4" />
                <span className="hidden sm:inline">Sebelumnya</span>
              </button>
            </LightboxTooltip>

            {/* Jump to Page Indicator */}
            <div ref={jumpContainerRef} className="relative min-w-0">
              <LightboxTooltip label="Klik untuk lompat ke halaman" side="top" disabled={jumpOpen}>
                <button
                  type="button"
                  onClick={() => {
                    setJumpOpen((v) => {
                      const next = !v;
                      if (next) {
                        setJumpInput(String(Math.min(currentPage, Math.max(1, maxAllowedPages))));
                      }
                      return next;
                    });
                  }}
                  aria-expanded={jumpOpen}
                  aria-label="Lompat ke halaman tertentu"
                  className="inline-flex h-9 max-w-full items-center gap-1 truncate rounded-xl bg-white/8 px-2 font-mono text-[11px] font-semibold tabular-nums text-slate-200 ring-1 ring-white/12 hover:bg-white/15 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:h-10 sm:px-3"
                >
                  {isOnPublicLockPage ? (
                    <span>
                      <span className="hidden sm:inline">Batas </span>
                      {maxAllowedPages}/{totalPages}
                    </span>
                  ) : (
                    <span>
                      <span className="hidden sm:inline">Hal. </span>
                      {Math.min(currentPage, totalPages)}
                      <span className="sm:hidden">/</span>
                      <span className="hidden sm:inline"> / </span>
                      {totalPages}
                    </span>
                  )}
                  {isPublicMode && !isOnPublicLockPage && (
                    <span className="hidden text-slate-400 sm:inline">
                      (maks {maxAllowedPages})
                    </span>
                  )}
                </button>
              </LightboxTooltip>

              {jumpOpen && (
                <form
                  onSubmit={handleJumpSubmit}
                  className="absolute bottom-full left-0 z-50 mb-2 flex max-w-[calc(100vw-1rem)] items-center gap-1.5 rounded-2xl bg-slate-900/95 p-2 shadow-2xl ring-1 ring-white/15 backdrop-blur-md sm:left-1/2 sm:-translate-x-1/2"
                >
                  <label htmlFor="flipbook-jump-page" className="sr-only">
                    Nomor halaman tujuan
                  </label>
                  <input
                    id="flipbook-jump-page"
                    ref={jumpInputRef}
                    type="number"
                    min={1}
                    max={maxAllowedPages}
                    inputMode="numeric"
                    value={jumpInput}
                    onChange={(e) => setJumpInput(e.target.value)}
                    className="h-9 w-20 rounded-xl border border-white/15 bg-slate-800 px-2.5 text-center font-mono text-xs font-bold text-white focus:outline-none focus:ring-2 focus:ring-emerald-400"
                  />
                  <button
                    type="submit"
                    className="h-9 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-500 transition"
                  >
                    Buka
                  </button>
                </form>
              )}
            </div>

            {/* Next Page */}
            <LightboxTooltip label="Halaman berikutnya" shortcut="→" side="top">
              <button
                type="button"
                onClick={handleNext}
                disabled={isAtEnd}
                aria-label="Halaman berikutnya"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-1 rounded-xl bg-emerald-600 font-semibold text-white hover:bg-emerald-500 disabled:opacity-35 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:h-10 sm:w-auto sm:px-3.5"
              >
                <span className="hidden sm:inline">Berikutnya</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </LightboxTooltip>

            {/* Desktop Last Page */}
            <div className="hidden sm:block">
              <LightboxTooltip label="Halaman terakhir" side="top">
                <button
                  type="button"
                  onClick={handleLast}
                  disabled={isAtEnd}
                  aria-label="Ke halaman terakhir"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 text-slate-100 ring-1 ring-white/12 hover:bg-white/20 disabled:opacity-35 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                >
                  <ChevronsRight className="h-4 w-4" />
                </button>
              </LightboxTooltip>
            </div>
          </div>

          {/* Mobile Compact Utility Buttons (< 640px) */}
          <div className="flex shrink-0 items-center gap-1 sm:hidden">
            {/* Mobile Zoom Popover */}
            <div ref={mobileZoomContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setMobileZoomOpen((v) => !v)}
                aria-expanded={mobileZoomOpen}
                aria-label={`Kontrol zoom (${zoomPercent}%)`}
                className="inline-flex h-9 items-center gap-1 rounded-xl bg-white/10 px-2 text-[11px] font-bold tabular-nums text-slate-100 ring-1 ring-white/12"
              >
                <ZoomIn className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span>{zoomPercent}%</span>
              </button>

              {mobileZoomOpen && (
                <div className="absolute right-0 bottom-full z-50 mb-2 w-[min(17.5rem,calc(100vw-1rem))] space-y-2 rounded-2xl bg-slate-900/95 p-3 shadow-2xl ring-1 ring-white/15 backdrop-blur-md">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Zoom Halaman
                    </span>
                    <button
                      type="button"
                      onClick={handleResetZoom}
                      className="text-[11px] font-semibold text-emerald-400"
                    >
                      Reset 100%
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      aria-label="Perkecil halaman"
                      onClick={handleZoomOut}
                      disabled={zoom <= MIN_ZOOM}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 disabled:opacity-35"
                    >
                      <ZoomOut className="h-4 w-4" />
                    </button>
                    <div className="flex flex-wrap items-center justify-center gap-1">
                      {ZOOM_LEVELS.map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setZoom(lvl)}
                          className={`min-h-[32px] rounded-lg px-2 py-1 text-[11px] font-bold tabular-nums transition ${
                            zoom === lvl
                              ? 'bg-emerald-600 text-white'
                              : 'bg-white/10 text-slate-200'
                          }`}
                        >
                          {Math.round(lvl * 100)}%
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      aria-label="Perbesar halaman"
                      onClick={handleZoomIn}
                      disabled={zoom >= MAX_ZOOM}
                      className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/10 disabled:opacity-35"
                    >
                      <ZoomIn className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Mobile Sound Toggle */}
            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              aria-pressed={soundEnabled}
              aria-label={
                soundEnabled ? 'Nonaktifkan suara balik halaman' : 'Aktifkan suara balik halaman'
              }
              className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/12 ${
                soundEnabled ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            </button>

            {/* Mobile Fullscreen Toggle (jika didukung) */}
            {canFullscreen && (
              <button
                type="button"
                onClick={handleToggleFullscreen}
                aria-label={isFullscreen ? 'Keluar layar penuh' : 'Tampilkan layar penuh'}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-slate-200 ring-1 ring-white/12"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </button>
            )}
          </div>
        </div>
      )}
    </div>,
    document.body
  );
}
