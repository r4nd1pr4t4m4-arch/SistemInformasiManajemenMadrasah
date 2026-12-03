'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Loader2,
  Move,
  Plus,
  QrCode,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  DEFAULT_TTE_STAMP_CONFIG,
  DEFAULT_TTE_VERIFICATION_BASE_URL,
  getEffectiveStampPlacements,
  MAX_TTE_PLACEMENTS,
  normalizeStampConfig,
  normalizeTteVerificationBaseUrl,
  type TteFooterMode,
  type TteStampConfig,
  type TteStampPlacement,
} from '@/lib/domain/tte';

interface TtePlacerSigner {
  name: string;
  title: string;
}

interface TtePdfPlacerProps {
  file: File | null;
  pdfUrl: string | null;
  stampConfig: TteStampConfig;
  onChange: (next: TteStampConfig) => void;
  onPageCountChange?: (count: number) => void;
  signatoryName: string;
  signatoryTitle: string;
  /** Daftar pejabat penandatangan untuk mode multi-penandatangan */
  signers?: TtePlacerSigner[];
  institutionName?: string;
  institutionLogoUrl?: string | null;
}

const SIGNER_ACCENTS = [
  {
    border: 'border-emerald-600',
    ring: 'ring-emerald-500/30',
    strip: 'bg-emerald-600',
    badge: 'bg-emerald-600/90',
    chipActive: 'bg-emerald-600 text-white border-emerald-600',
  },
  {
    border: 'border-indigo-600',
    ring: 'ring-indigo-500/30',
    strip: 'bg-indigo-600',
    badge: 'bg-indigo-600/90',
    chipActive: 'bg-indigo-600 text-white border-indigo-600',
  },
  {
    border: 'border-amber-600',
    ring: 'ring-amber-500/30',
    strip: 'bg-amber-600',
    badge: 'bg-amber-600/90',
    chipActive: 'bg-amber-600 text-white border-amber-600',
  },
  {
    border: 'border-rose-600',
    ring: 'ring-rose-500/30',
    strip: 'bg-rose-600',
    badge: 'bg-rose-600/90',
    chipActive: 'bg-rose-600 text-white border-rose-600',
  },
  {
    border: 'border-sky-600',
    ring: 'ring-sky-500/30',
    strip: 'bg-sky-600',
    badge: 'bg-sky-600/90',
    chipActive: 'bg-sky-600 text-white border-sky-600',
  },
] as const;

type InteractionMode = 'drag' | 'resize' | null;

interface PdfProxyLike {
  numPages: number;
  getPage: (n: number) => Promise<{
    getViewport: (opts: { scale: number }) => { width: number; height: number };
    render: (opts: {
      canvasContext: CanvasRenderingContext2D;
      canvas: HTMLCanvasElement;
      viewport: { width: number; height: number };
    }) => { promise: Promise<void>; cancel: () => void };
  }>;
  destroy?: () => Promise<void>;
}

export function TtePdfPlacer({
  file,
  pdfUrl,
  stampConfig,
  onChange,
  onPageCountChange,
  signatoryName,
  signatoryTitle,
  signers,
  institutionName,
  institutionLogoUrl,
}: TtePdfPlacerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pdfDocRef = useRef<PdfProxyLike | null>(null);
  const renderTaskRef = useRef<{ cancel: () => void } | null>(null);
  const stampConfigRef = useRef<TteStampConfig>(stampConfig);
  const onChangeRef = useRef(onChange);
  const onPageCountChangeRef = useRef(onPageCountChange);

  useEffect(() => {
    stampConfigRef.current = stampConfig;
  }, [stampConfig]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    onPageCountChangeRef.current = onPageCountChange;
  }, [onPageCountChange]);

  const [numPages, setNumPages] = useState(1);
  const [viewPage, setViewPage] = useState(1);
  const [selectedPlacementId, setSelectedPlacementId] = useState<string>('stamp-1');
  const nextPlacementSeqRef = useRef(2);
  const [docVersion, setDocVersion] = useState(0);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [interaction, setInteraction] = useState<{
    mode: InteractionMode;
    placementId: string;
    startX: number;
    startY: number;
    origPlacement: TteStampPlacement;
  } | null>(null);

  const effectiveSigners = useMemo<TtePlacerSigner[]>(() => {
    if (Array.isArray(signers) && signers.length > 0) return signers;
    return [
      {
        name: signatoryName || 'Nama Pejabat Penandatangan',
        title: signatoryTitle || 'Jabatan Pejabat',
      },
    ];
  }, [signers, signatoryName, signatoryTitle]);

  const placements = useMemo(
    () => getEffectiveStampPlacements(stampConfig, numPages),
    [stampConfig, numPages]
  );

  const safeViewPage = Math.min(Math.max(1, viewPage), numPages);

  const activePlacement = useMemo(() => {
    const exact = placements.find((p) => p.id === selectedPlacementId);
    if (exact) return exact;
    const onCurrentPage = placements.find((p) => p.pageNumber === safeViewPage);
    return onCurrentPage || placements[0];
  }, [placements, selectedPlacementId, safeViewPage]);

  const placementsOnViewPage = useMemo(
    () => placements.filter((p) => p.pageNumber === safeViewPage),
    [placements, safeViewPage]
  );

  const footerMode: TteFooterMode =
    stampConfig.footerMode === 'ALL_PAGES' ? 'ALL_PAGES' : 'STAMPED_PAGES';

  const shouldShowFooterOnViewPage =
    stampConfig.showFooter &&
    (footerMode === 'ALL_PAGES' || placementsOnViewPage.length > 0);

  const updatePlacements = (
    nextPlacements: TteStampPlacement[],
    extra?: Partial<
      Pick<TteStampConfig, 'showFooter' | 'footerMode' | 'showLogo' | 'verificationBaseUrl'>
    >
  ) => {
    const normalized = normalizeStampConfig(
      {
        ...stampConfigRef.current,
        ...extra,
        placements: nextPlacements,
      },
      numPages
    );
    onChangeRef.current(normalized);
  };

  const verificationBaseUrlValue =
    stampConfig.verificationBaseUrl ?? DEFAULT_TTE_VERIFICATION_BASE_URL;
  const previewVerificationDisplayUrl = normalizeTteVerificationBaseUrl(
    verificationBaseUrlValue
  ).replace(/^https?:\/\//i, '');

  // Cleanup PDF proxy saat komponen unmount
  useEffect(() => {
    return () => {
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
      if (pdfDocRef.current) {
        void pdfDocRef.current.destroy?.().catch(() => {});
        pdfDocRef.current = null;
      }
    };
  }, []);

  // Load PDF document saat file atau pdfUrl berubah
  useEffect(() => {
    let cancelled = false;
    let activeLoadingTask: { destroy?: () => Promise<void> } | null = null;

    async function loadPdf() {
      if (!file && !pdfUrl) {
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
          renderTaskRef.current = null;
        }
        if (pdfDocRef.current) {
          await pdfDocRef.current.destroy?.().catch(() => {});
          pdfDocRef.current = null;
        }
        if (!cancelled) {
          setNumPages(1);
          setViewPage(1);
          setPdfError(null);
          setLoadingPdf(false);
        }
        return;
      }

      setLoadingPdf(true);
      setPdfError(null);

      try {
        const pdfjsLib = await import('pdfjs-dist');
        pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

        let dataSource: { data: Uint8Array } | { url: string; withCredentials?: boolean };
        if (file) {
          const buf = await file.arrayBuffer();
          if (cancelled) return;
          dataSource = { data: new Uint8Array(buf) };
        } else {
          dataSource = { url: pdfUrl!, withCredentials: true };
        }

        const loadingTask = pdfjsLib.getDocument(dataSource);
        activeLoadingTask = loadingTask as unknown as { destroy?: () => Promise<void> };
        const doc = (await loadingTask.promise) as unknown as PdfProxyLike;

        if (cancelled) {
          await doc.destroy?.().catch(() => {});
          return;
        }

        if (pdfDocRef.current) {
          await pdfDocRef.current.destroy?.().catch(() => {});
        }
        pdfDocRef.current = doc;

        const pages = Math.max(1, doc.numPages);
        setNumPages(pages);
        setViewPage(1);
        onPageCountChangeRef.current?.(pages);

        // Normalkan semua placement agar pageNumber berada dalam 1..pages
        const normalized = normalizeStampConfig(stampConfigRef.current, pages);
        onChangeRef.current(normalized);
        setSelectedPlacementId(normalized.placements?.[0]?.id || 'stamp-1');
        setDocVersion((v) => v + 1);
      } catch (err) {
        if (!cancelled) {
          console.error('[TtePdfPlacer] loadPdf error:', err);
          setPdfError(
            'Gagal merender pratinjau PDF di browser. Pastikan file PDF valid, tidak terenkripsi, dan Anda memiliki akses ke berkas tersebut.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingPdf(false);
        }
      }
    }

    void loadPdf();

    return () => {
      cancelled = true;
      if (activeLoadingTask?.destroy) {
        void activeLoadingTask.destroy().catch(() => {});
      }
    };
  }, [file, pdfUrl]);

  // Render halaman aktif ketika docVersion atau safeViewPage berubah
  useEffect(() => {
    let cancelled = false;

    async function renderPage() {
      const doc = pdfDocRef.current;
      const canvas = canvasRef.current;
      if (!doc || !canvas || loadingPdf) return;

      const pageNum = Math.min(Math.max(1, safeViewPage), doc.numPages);
      try {
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
          renderTaskRef.current = null;
        }

        const page = await doc.getPage(pageNum);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const targetWidth = 760;
        const scale = targetWidth / Math.max(1, baseViewport.width);
        const viewport = page.getViewport({ scale });

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);

        const task = page.render({
          canvasContext: ctx,
          canvas,
          viewport,
        });
        renderTaskRef.current = task;
        await task.promise;
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
          console.error('[TtePdfPlacer] renderPage error:', err);
        }
      }
    }

    void renderPage();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [safeViewPage, docVersion, loadingPdf]);

  // Drag & resize pointer listeners untuk placement yang sedang digeser/diubah ukuran
  useEffect(() => {
    if (!interaction) return;

    const handleMove = (e: PointerEvent) => {
      const stage = stageRef.current;
      if (!stage) return;
      const rect = stage.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dxPct = ((e.clientX - interaction.startX) / rect.width) * 100;
      const dyPct = ((e.clientY - interaction.startY) / rect.height) * 100;

      const currentPlacements = getEffectiveStampPlacements(stampConfigRef.current, numPages);
      const nextPlacements = currentPlacements.map((p) => {
        if (p.id !== interaction.placementId) return p;
        if (interaction.mode === 'drag') {
          return {
            ...p,
            xPct: interaction.origPlacement.xPct + dxPct,
            yPct: interaction.origPlacement.yPct + dyPct,
          };
        }
        return {
          ...p,
          widthPct: interaction.origPlacement.widthPct + dxPct,
          heightPct: interaction.origPlacement.heightPct + dyPct,
        };
      });

      const normalized = normalizeStampConfig(
        { ...stampConfigRef.current, placements: nextPlacements },
        numPages
      );
      onChangeRef.current(normalized);
    };

    const handleEnd = () => {
      setInteraction(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
    window.addEventListener('blur', handleEnd);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
      window.removeEventListener('blur', handleEnd);
    };
  }, [interaction, numPages]);

  const handleAddStampOnCurrentPage = () => {
    if (placements.length >= MAX_TTE_PLACEMENTS) return;
    const samePageCount = placementsOnViewPage.length;
    const offset = Math.min(samePageCount * 4, 24);
    const newId = `stamp-${nextPlacementSeqRef.current++}`;
    // Pilih otomatis pejabat yang belum punya stempel (jika mode multi-penandatangan)
    const usedSignerIndices = new Set(placements.map((p) => p.signerIndex ?? 0));
    let nextSignerIndex = activePlacement?.signerIndex ?? 0;
    for (let i = 0; i < effectiveSigners.length; i++) {
      if (!usedSignerIndices.has(i)) {
        nextSignerIndex = i;
        break;
      }
    }
    const newPlacement: TteStampPlacement = {
      id: newId,
      signerIndex: nextSignerIndex,
      pageNumber: safeViewPage,
      xPct: Math.max(4, 54 - offset),
      yPct: Math.max(6, 72 - offset),
      widthPct: activePlacement?.widthPct ?? DEFAULT_TTE_STAMP_CONFIG.widthPct,
      heightPct: activePlacement?.heightPct ?? DEFAULT_TTE_STAMP_CONFIG.heightPct,
    };
    updatePlacements([...placements, newPlacement]);
    setSelectedPlacementId(newId);
  };

  const handleRemovePlacement = (id: string) => {
    if (placements.length <= 1) return;
    const next = placements.filter((p) => p.id !== id);
    updatePlacements(next);
    if (selectedPlacementId === id && next[0]) {
      setSelectedPlacementId(next[0].id);
      setViewPage(next[0].pageNumber);
    }
  };

  const applyPreset = (preset: 'right-bottom' | 'left-bottom' | 'center-bottom') => {
    // Jika ada stempel di halaman saat ini, gunakan yang terpilih; jika tidak ada, pindahkan stempel aktif ke halaman ini
    const target =
      placementsOnViewPage.find((p) => p.id === activePlacement?.id) ||
      placementsOnViewPage[0] ||
      activePlacement;
    if (!target) return;

    const w = target.widthPct;
    const h = target.heightPct;
    const y = Math.max(2, 92 - h);
    const x =
      preset === 'right-bottom'
        ? Math.max(2, 94 - w)
        : preset === 'left-bottom'
          ? 6
          : Math.max(2, (100 - w) / 2);

    const next = placements.map((p) =>
      p.id === target.id ? { ...p, pageNumber: safeViewPage, xPct: x, yPct: y } : p
    );
    updatePlacements(next);
    setSelectedPlacementId(target.id);
  };

  const resetAllPlacements = () => {
    const initial: TteStampPlacement = {
      id: 'stamp-1',
      pageNumber: safeViewPage,
      xPct: DEFAULT_TTE_STAMP_CONFIG.xPct,
      yPct: DEFAULT_TTE_STAMP_CONFIG.yPct,
      widthPct: DEFAULT_TTE_STAMP_CONFIG.widthPct,
      heightPct: DEFAULT_TTE_STAMP_CONFIG.heightPct,
    };
    updatePlacements([initial]);
    setSelectedPlacementId('stamp-1');
  };

  if (!file && !pdfUrl) {
    return (
      <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/80 p-6 sm:p-10 text-center">
        <div className="w-12 h-12 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-center mx-auto mb-3">
          <FileText className="w-6 h-6 text-emerald-600" />
        </div>
        <p className="text-sm font-bold text-slate-800">
          Pratinjau PDF &amp; Editor Posisi Stempel TTE
        </p>
        <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto leading-relaxed">
          Unggah file PDF surat atau pilih surat dari arsip terlebih dahulu untuk mengatur 1 atau
          beberapa posisi blok QR Code TTE lintas halaman secara interaktif.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3 min-w-0">
      {/* Toolbar navigasi halaman & tambah stempel */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={safeViewPage <= 1}
            onClick={() => setViewPage((p) => Math.max(1, p - 1))}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition"
            title="Halaman Sebelumnya"
            aria-label="Halaman Sebelumnya"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-xs font-semibold text-slate-700 px-2 whitespace-nowrap">
            Hal. {safeViewPage} / {numPages}
          </span>
          <button
            type="button"
            disabled={safeViewPage >= numPages}
            onClick={() => setViewPage((p) => Math.min(numPages, p + 1))}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition"
            title="Halaman Berikutnya"
            aria-label="Halaman Berikutnya"
          >
            <ChevronRight className="w-4 h-4" />
          </button>

          <button
            type="button"
            disabled={placements.length >= MAX_TTE_PLACEMENTS}
            onClick={handleAddStampOnCurrentPage}
            className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 px-3 py-1.5 text-[11px] font-semibold text-white shadow-xs transition"
            title="Tambahkan titik stempel TTE baru di halaman ini"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Tambah Stempel di Hal. {safeViewPage}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => applyPreset('left-bottom')}
            className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 transition"
          >
            Kiri Bawah
          </button>
          <button
            type="button"
            onClick={() => applyPreset('center-bottom')}
            className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 transition"
          >
            Tengah Bawah
          </button>
          <button
            type="button"
            onClick={() => applyPreset('right-bottom')}
            className="min-h-[32px] px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-800 transition"
          >
            Kanan Bawah
          </button>
          <button
            type="button"
            onClick={resetAllPlacements}
            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 transition"
            title="Reset ke 1 stempel default di halaman ini"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Daftar Chip Semua Titik Stempel (Multi-Titik / Multi-Halaman) */}
      <div className="rounded-xl border border-emerald-200/70 bg-emerald-50/50 px-3 py-2.5 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="font-bold text-emerald-900">
            Titik Stempel TTE Aktif ({placements.length}/{MAX_TTE_PLACEMENTS})
          </span>
          <span className="text-emerald-700">
            Klik titik untuk lompat ke halamannya dan mengatur posisi/ukuran
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {placements.map((p, idx) => {
            const isSelected = activePlacement?.id === p.id;
            const sIdx = Math.min(p.signerIndex ?? 0, effectiveSigners.length - 1);
            const accent = SIGNER_ACCENTS[sIdx % SIGNER_ACCENTS.length];
            const signerShort =
              effectiveSigners.length > 1
                ? ` • P${sIdx + 1}`
                : '';
            return (
              <div
                key={p.id}
                className={`inline-flex items-center rounded-lg border text-[11px] font-semibold transition ${
                  isSelected
                    ? `${accent.chipActive} shadow-xs`
                    : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-300'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPlacementId(p.id);
                    setViewPage(p.pageNumber);
                  }}
                  className="px-2.5 py-1 inline-flex items-center gap-1"
                >
                  <span>#{idx + 1}</span>
                  <span>
                    Hal. {p.pageNumber}
                    {signerShort}
                  </span>
                </button>
                {placements.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemovePlacement(p.id)}
                    aria-label={`Hapus stempel #${idx + 1} halaman ${p.pageNumber}`}
                    title="Hapus titik stempel ini"
                    className={`pr-2 pl-1 py-1 rounded-r-lg transition ${
                      isSelected
                        ? 'text-white/80 hover:text-white'
                        : 'text-slate-400 hover:text-rose-600'
                    }`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Opsi tampilan stempel & pengatur ukuran ramah mobile */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-xl border border-slate-200/80 bg-white p-3 text-xs">
        <div className="space-y-2">
          <label className="flex items-center gap-2 cursor-pointer text-slate-700">
            <input
              type="checkbox"
              checked={stampConfig.showLogo}
              onChange={(e) => updatePlacements(placements, { showLogo: e.target.checked })}
              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
            />
            <span>Logo lembaga di tengah QR</span>
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 cursor-pointer text-slate-700">
              <input
                type="checkbox"
                checked={stampConfig.showFooter}
                onChange={(e) => updatePlacements(placements, { showFooter: e.target.checked })}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>Catatan kaki verifikasi</span>
            </label>
            {stampConfig.showFooter && (
              <select
                value={footerMode}
                onChange={(e) =>
                  updatePlacements(placements, {
                    footerMode: e.target.value as TteFooterMode,
                  })
                }
                aria-label="Halaman catatan kaki"
                className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700"
              >
                <option value="STAMPED_PAGES">Halaman berstempel saja</option>
                <option value="ALL_PAGES">Semua halaman</option>
              </select>
            )}
          </div>
          <label className="block space-y-1 pt-1">
            <span className="text-[11px] font-semibold text-slate-600 block">
              URL Halaman Verifikasi (QR &amp; Catatan Kaki)
            </span>
            <input
              type="text"
              value={verificationBaseUrlValue}
              onChange={(e) =>
                onChange({
                  ...stampConfig,
                  verificationBaseUrl: e.target.value,
                })
              }
              onBlur={(e) =>
                updatePlacements(placements, {
                  verificationBaseUrl: normalizeTteVerificationBaseUrl(e.target.value),
                })
              }
              placeholder="sim-m.vercel.app/verifikasi"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-mono text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </label>
        </div>

        {activePlacement && (
          <div className="space-y-2">
            {effectiveSigners.length > 1 && (
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 block">
                  Pejabat Pemilik Stempel #
                  {placements.findIndex((p) => p.id === activePlacement.id) + 1}
                </span>
                <select
                  value={Math.min(activePlacement.signerIndex ?? 0, effectiveSigners.length - 1)}
                  onChange={(e) => {
                    const idxVal = Number(e.target.value);
                    updatePlacements(
                      placements.map((p) =>
                        p.id === activePlacement.id ? { ...p, signerIndex: idxVal } : p
                      )
                    );
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-800"
                >
                  {effectiveSigners.map((s, sIdx) => (
                    <option key={sIdx} value={sIdx}>
                      Pejabat #{sIdx + 1}: {s.name} ({s.title})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="grid grid-cols-2 gap-2 items-center">
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-500 block">
                  Lebar #{placements.findIndex((p) => p.id === activePlacement.id) + 1} (
                  {Math.round(activePlacement.widthPct)}%)
                </span>
                <input
                  type="range"
                  min={22}
                  max={68}
                  step={1}
                  value={Math.round(activePlacement.widthPct)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    updatePlacements(
                      placements.map((p) =>
                        p.id === activePlacement.id ? { ...p, widthPct: val } : p
                      )
                    );
                  }}
                  className="w-full accent-emerald-600"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-slate-500 block">
                  Tinggi #{placements.findIndex((p) => p.id === activePlacement.id) + 1} (
                  {Math.round(activePlacement.heightPct)}%)
                </span>
                <input
                  type="range"
                  min={9}
                  max={28}
                  step={1}
                  value={Math.round(activePlacement.heightPct)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    updatePlacements(
                      placements.map((p) =>
                        p.id === activePlacement.id ? { ...p, heightPct: val } : p
                      )
                    );
                  }}
                  className="w-full accent-emerald-600"
                />
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Canvas stage + draggable stamp boxes */}
      <div className="relative rounded-2xl border border-slate-200 bg-slate-200/70 p-2 sm:p-4 overflow-hidden">
        {loadingPdf && (
          <div className="flex items-center justify-center py-20 text-slate-600 gap-2 text-sm">
            <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
            Memuat pratinjau halaman PDF...
          </div>
        )}

        {pdfError && !loadingPdf && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">{pdfError}</p>
          </div>
        )}

        <div
          ref={stageRef}
          className={`relative mx-auto w-full max-w-[680px] bg-white shadow-md select-none overflow-hidden rounded-sm ${
            loadingPdf || pdfError ? 'hidden' : 'block'
          }`}
        >
          <canvas ref={canvasRef} className="block w-full h-auto" />

          {/* Info jika halaman saat ini belum punya stempel */}
          {placementsOnViewPage.length === 0 && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 rounded-full bg-slate-900/80 text-white px-3 py-1 text-[11px] font-medium shadow pointer-events-none whitespace-nowrap">
              Belum ada stempel di Hal. {safeViewPage} — klik &ldquo;Tambah Stempel&rdquo; di atas
            </div>
          )}

          {/* Render semua kotak stempel pada halaman yang sedang dilihat */}
          {placementsOnViewPage.map((placement) => {
            const globalIndex = placements.findIndex((p) => p.id === placement.id) + 1;
            const sIdx = Math.min(placement.signerIndex ?? 0, effectiveSigners.length - 1);
            const signerInfo = effectiveSigners[sIdx] || effectiveSigners[0];
            const accent = SIGNER_ACCENTS[sIdx % SIGNER_ACCENTS.length];
            const isSelected = activePlacement?.id === placement.id;
            const isDraggingThis = interaction?.placementId === placement.id;

            return (
              <div
                key={placement.id}
                onPointerDown={(e) => {
                  e.preventDefault();
                  setSelectedPlacementId(placement.id);
                  setInteraction({
                    mode: 'drag',
                    placementId: placement.id,
                    startX: e.clientX,
                    startY: e.clientY,
                    origPlacement: placement,
                  });
                }}
                style={{
                  left: `${placement.xPct}%`,
                  top: `${placement.yPct}%`,
                  width: `${placement.widthPct}%`,
                  height: `${placement.heightPct}%`,
                }}
                className={`absolute cursor-move rounded-md border-2 bg-white/95 shadow-lg flex items-center gap-1.5 sm:gap-2 p-1 sm:p-1.5 overflow-hidden touch-none transition-shadow ${
                  isDraggingThis
                    ? `z-20 ${accent.border} ring-4 ${accent.ring} shadow-xl`
                    : isSelected
                      ? `z-20 ${accent.border} ring-2 ${accent.ring}`
                      : `z-10 ${accent.border} opacity-85 hover:opacity-100`
                }`}
                title={`Geser kotak #${globalIndex} (${signerInfo?.name || 'Pejabat'}) untuk memindahkan posisi TTE`}
              >
                {/* Strip aksen kiri */}
                <div className={`absolute left-0 top-0 bottom-0 w-1 ${accent.strip}`} />

                {/* Simulasi QR + logo */}
                <div className="relative shrink-0 h-full aspect-square max-w-[36%] rounded border border-slate-200 bg-white flex items-center justify-center ml-1">
                  <QrCode className="w-[82%] h-[82%] text-slate-800" />
                  {stampConfig.showLogo && institutionLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={institutionLogoUrl}
                      alt="Logo"
                      className="absolute w-[28%] h-[28%] object-contain rounded-sm bg-white p-0.5 shadow"
                    />
                  ) : null}
                </div>

                {/* Simulasi teks TTE */}
                <div className="min-w-0 flex-1 leading-tight overflow-hidden pr-1">
                  <p className="text-[7px] sm:text-[9px] text-slate-500 truncate">
                    Ditandatangani secara elektronik oleh:
                  </p>
                  <p className="text-[9px] sm:text-[11px] font-bold text-slate-900 truncate mt-0.5">
                    {signerInfo?.name || 'Nama Pejabat Penandatangan'}
                  </p>
                  <p className="text-[7px] sm:text-[9px] text-slate-700 truncate">
                    {signerInfo?.title || 'Jabatan Pejabat'}
                  </p>
                  <p className="text-[6px] sm:text-[8px] font-semibold text-emerald-700 truncate mt-0.5">
                    TTE-YYYYMM-XXXXXX • WIB
                  </p>
                </div>

                {/* Badge nomor stempel */}
                <div
                  className={`absolute top-0.5 right-0.5 rounded ${accent.badge} text-white px-1 py-0.5 text-[7px] sm:text-[8px] font-semibold flex items-center gap-0.5 pointer-events-none`}
                >
                  <Move className="w-2.5 h-2.5" />#{globalIndex}
                  {effectiveSigners.length > 1 ? ` P${sIdx + 1}` : ''}
                </div>

                {/* Handle resize sudut kanan bawah */}
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    setSelectedPlacementId(placement.id);
                    setInteraction({
                      mode: 'resize',
                      placementId: placement.id,
                      startX: e.clientX,
                      startY: e.clientY,
                      origPlacement: placement,
                    });
                  }}
                  className={`absolute bottom-0 right-0 w-5 h-5 sm:w-4 sm:h-4 cursor-nwse-resize ${accent.badge} rounded-tl-md flex items-center justify-center touch-none`}
                  title="Tarik untuk mengubah ukuran blok TTE"
                >
                  <span className="w-1.5 h-1.5 border-r-2 border-b-2 border-white" />
                </div>
              </div>
            );
          })}

          {/* Preview catatan kaki di bawah halaman */}
          {shouldShowFooterOnViewPage && (
            <div className="absolute left-2 right-2 bottom-1 border-t border-slate-300 pt-0.5 text-[7px] sm:text-[8px] text-slate-600 leading-tight pointer-events-none bg-white/90 px-1">
              Dokumen ini ditandatangani secara elektronik ({institutionName || 'SiM-M'}).
              Verifikasi keaslian di{' '}
              <span className="font-semibold text-emerald-700">
                {previewVerificationDisplayUrl}
              </span>{' '}
              (Kode: TTE-YYYYMM-XXXXXX)
            </div>
          )}
        </div>
      </div>

      <p className="text-[11px] text-slate-500 flex items-start gap-1.5 leading-relaxed">
        <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
        <span>
          Berpindah halaman dengan tombol panah lalu klik{' '}
          <strong>&ldquo;Tambah Stempel&rdquo;</strong> untuk membubuhkan TTE di beberapa halaman
          sekaligus (mis. Hal. 1, Hal. 3, dst.). Semua titik akan dibubuhkan otomatis saat TTE
          disetujui.
        </span>
      </p>
    </div>
  );
}
