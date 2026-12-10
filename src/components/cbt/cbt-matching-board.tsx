'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AlertCircle, Check, ChevronDown, ChevronUp, Link2, Unlink, X } from 'lucide-react';
import { prepareRichTextHtmlForRender, stripHtmlToPlainText } from '@/lib/security/rich-text';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';

export interface MatchingOptionItem {
  id: string;
  left: string;
  right: string;
  isDistractor?: boolean;
  leftImageUrl?: string | null;
  leftAudioUrl?: string | null;
  rightImageUrl?: string | null;
  rightAudioUrl?: string | null;
}

interface CbtMatchingBoardProps {
  items: MatchingOptionItem[];
  pairs: Record<string, string>;
  onChange: (nextPairs: Record<string, string>) => void;
  onZoomImage?: (url: string) => void;
  fontClass?: string;
  sepiaMode?: boolean;
  /** Urutan ID pilihan kanan yang dibekukan dari server per attempt (saat acak pasangan aktif). */
  rightOrder?: string[] | null;
}

interface LineCoords {
  leftId: string;
  rightKey: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
}

const PAIR_COLORS = [
  '#2563eb', // blue-600
  '#0d9488', // teal-600
  '#16a34a', // green-600
  '#0284c7', // sky-600
  '#4f46e5', // indigo-600
  '#7c3aed', // violet-600
  '#d97706', // amber-600
  '#e11d48', // rose-600
];

const RICH_CONTENT_WRAP_CLASSES =
  'prose max-w-none min-w-0 font-medium text-slate-800 leading-snug whitespace-normal break-words [overflow-wrap:anywhere] [&_.katex-display]:overflow-x-auto [&_.katex-display]:max-w-full [&_.katex-display]:py-1 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_img]:max-w-full [&_img]:h-auto';

function getAlphaLabel(index: number): string {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  if (index < letters.length) return letters[index];
  return `${letters[Math.floor(index / 26) - 1]}${letters[index % 26]}`;
}

/**
 * Kurva Bezier adaptif yang dijaga selalu berada di dalam ruang antar-kolom
 * sehingga tidak pernah melengkung keluar menimpa teks kartu.
 */
function buildCurvePath(x1: number, y1: number, x2: number, y2: number): string {
  const gap = Math.max(x2 - x1, 0);
  const dx = Math.min(Math.max(gap * 0.45, 14), gap * 0.52);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

/**
 * Papan Menjodohkan Hybrid Responsif:
 * - >= 640px (Landscape Mobile / Tablet / Desktop): 2 kolom kartu + garis penghubung lengkung SVG (Bezier)
 * - < 640px (Portrait Mobile sempit): 1 kolom kartu + panel pilih pasangan inline multi-baris (tanpa teks terpotong)
 * - Aturan ketat 1-ke-1: setiap pilihan kanan hanya dapat dipasangkan satu kali.
 */
export function CbtMatchingBoard({
  items,
  pairs,
  onChange,
  onZoomImage,
  fontClass = 'text-sm',
  sepiaMode = false,
  rightOrder = null,
}: CbtMatchingBoardProps) {
  const markerId = useId().replace(/:/g, '');
  const boardRef = useRef<HTMLDivElement | null>(null);
  const leftColRef = useRef<HTMLDivElement | null>(null);
  const rightColRef = useRef<HTMLDivElement | null>(null);
  const leftDotRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const rightDotRefs = useRef<Record<string, HTMLSpanElement | null>>({});

  const [activeLeftId, setActiveLeftId] = useState<string | null>(null);
  const [mobileOpenLeftId, setMobileOpenLeftId] = useState<string | null>(null);
  const [hoveredRightKey, setHoveredRightKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [lines, setLines] = useState<LineCoords[]>([]);
  const [previewLine, setPreviewLine] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

  const leftItems = useMemo(() => items.filter((p) => !p.isDistractor), [items]);

  const rightChoices = useMemo(() => {
    const mapped = items.map((p, idx) => ({
      id: p.id,
      key: stripHtmlToPlainText(p.right) || p.id,
      label: stripHtmlToPlainText(p.right) || `Pilihan ${idx + 1}`,
      html: p.right,
      imageUrl: p.rightImageUrl,
      audioUrl: p.rightAudioUrl,
    }));

    if (Array.isArray(rightOrder) && rightOrder.length > 0) {
      const rankMap = new Map(rightOrder.map((id, i) => [id, i]));
      return [...mapped].sort((a, b) => {
        const ra = rankMap.has(a.id) ? (rankMap.get(a.id) as number) : Number.MAX_SAFE_INTEGER;
        const rb = rankMap.has(b.id) ? (rankMap.get(b.id) as number) : Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return a.label.localeCompare(b.label, 'id');
      });
    }

    return mapped.sort((a, b) => a.label.localeCompare(b.label, 'id'));
  }, [items, rightOrder]);

  // Peta warna deterministik per item kiri
  const leftColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    leftItems.forEach((item, idx) => {
      map[item.id] = PAIR_COLORS[idx % PAIR_COLORS.length];
    });
    return map;
  }, [leftItems]);

  // Peta balik 1-ke-1: rightKey -> { leftId, leftIndex }
  const rightOwnerMap = useMemo(() => {
    const map: Record<string, { leftId: string; leftIndex: number }> = {};
    leftItems.forEach((item, idx) => {
      const rk = pairs[item.id];
      if (rk) {
        map[rk] = { leftId: item.id, leftIndex: idx };
      }
    });
    return map;
  }, [leftItems, pairs]);

  const activeLeftIndex = useMemo(
    () => (activeLeftId ? leftItems.findIndex((x) => x.id === activeLeftId) : -1),
    [activeLeftId, leftItems]
  );

  const computeLines = useCallback(() => {
    const container = boardRef.current;
    if (!container) return;
    const boardRect = container.getBoundingClientRect();
    if (boardRect.width === 0 || boardRect.height === 0) return;

    const nextLines: LineCoords[] = [];
    for (const item of leftItems) {
      const rk = pairs[item.id];
      if (!rk) continue;
      const leftEl = leftDotRefs.current[item.id];
      const rightEl = rightDotRefs.current[rk];
      if (!leftEl || !rightEl) continue;
      const lr = leftEl.getBoundingClientRect();
      const rr = rightEl.getBoundingClientRect();
      nextLines.push({
        leftId: item.id,
        rightKey: rk,
        x1: lr.left + lr.width / 2 - boardRect.left,
        y1: lr.top + lr.height / 2 - boardRect.top,
        x2: rr.left + rr.width / 2 - boardRect.left,
        y2: rr.top + rr.height / 2 - boardRect.top,
        color: leftColorMap[item.id] || PAIR_COLORS[0],
      });
    }
    setLines(nextLines);

    if (activeLeftId && hoveredRightKey) {
      const leftEl = leftDotRefs.current[activeLeftId];
      const rightEl = rightDotRefs.current[hoveredRightKey];
      if (leftEl && rightEl) {
        const lr = leftEl.getBoundingClientRect();
        const rr = rightEl.getBoundingClientRect();
        setPreviewLine({
          x1: lr.left + lr.width / 2 - boardRect.left,
          y1: lr.top + lr.height / 2 - boardRect.top,
          x2: rr.left + rr.width / 2 - boardRect.left,
          y2: rr.top + rr.height / 2 - boardRect.top,
        });
      } else {
        setPreviewLine(null);
      }
    } else {
      setPreviewLine(null);
    }
  }, [activeLeftId, hoveredRightKey, leftColorMap, leftItems, pairs]);

  useLayoutEffect(() => {
    const raf = window.requestAnimationFrame(() => computeLines());
    return () => window.cancelAnimationFrame(raf);
  }, [computeLines, fontClass, sepiaMode]);

  useEffect(() => {
    const ro = new ResizeObserver(() => computeLines());
    if (boardRef.current) ro.observe(boardRef.current);
    if (leftColRef.current) ro.observe(leftColRef.current);
    if (rightColRef.current) ro.observe(rightColRef.current);

    window.addEventListener('resize', computeLines);
    window.addEventListener('orientationchange', computeLines);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', computeLines);
      window.removeEventListener('orientationchange', computeLines);
    };
  }, [computeLines]);

  function unlinkLeft(leftId: string) {
    const next = { ...pairs };
    delete next[leftId];
    onChange(next);
    setNotice(null);
  }

  function handleLeftClick(leftId: string) {
    setNotice(null);
    if (activeLeftId === leftId) {
      setActiveLeftId(null);
      return;
    }
    setActiveLeftId(leftId);
  }

  function assignPair(leftId: string, rightKey: string): boolean {
    const owner = rightOwnerMap[rightKey];

    // Toggle lepas jika sudah terhubung ke opsi kanan yang sama
    if (pairs[leftId] === rightKey) {
      unlinkLeft(leftId);
      return true;
    }

    // Aturan ketat 1-ke-1: tolak jika opsi kanan sudah dipakai item kiri lain
    if (owner && owner.leftId !== leftId) {
      setNotice(
        `Pilihan kanan ini sudah dipasangkan dengan nomor ${owner.leftIndex + 1}. Lepas pasangan tersebut terlebih dahulu jika ingin memindahkannya.`
      );
      return false;
    }

    onChange({ ...pairs, [leftId]: rightKey });
    setNotice(null);
    return true;
  }

  function handleRightClick(rightKey: string) {
    const owner = rightOwnerMap[rightKey];

    if (!activeLeftId) {
      if (owner) {
        unlinkLeft(owner.leftId);
      } else {
        setNotice(
          'Ketuk terlebih dahulu pernyataan di sebelah kiri, lalu ketuk pasangannya di sebelah kanan.'
        );
      }
      return;
    }

    const ok = assignPair(activeLeftId, rightKey);
    if (ok) {
      setActiveLeftId(null);
      setHoveredRightKey(null);
    }
  }

  const cardBaseBg = sepiaMode
    ? 'bg-[#fbf6ea] border-[#d8c7a3]'
    : 'bg-white border-slate-300';

  const pairedCount = Object.values(pairs).filter(Boolean).length;

  return (
    <div className="w-full max-w-full min-w-0 overflow-x-clip space-y-3">
      {/* Bar Petunjuk + Reset */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl border ${
          sepiaMode
            ? 'bg-[#f4ebd4] border-[#dfd0b0] text-amber-950'
            : 'bg-slate-50 border-slate-200 text-slate-600'
        }`}
      >
        <span className="min-w-0 flex-1 break-words leading-relaxed">
          <span className="hidden sm:inline">
            Ketuk kotak di <strong>kiri</strong>, lalu ketuk pasangannya di <strong>kanan</strong>.
            Setiap pilihan kanan hanya bisa dipasangkan <strong>1 kali</strong>. Ketuk garis atau
            tombol <strong>Lepas</strong> untuk membatalkan.
          </span>
          <span className="sm:hidden">
            Ketuk <strong>Pilih Pasangan</strong> pada tiap nomor di bawah. Setiap pilihan kanan
            hanya bisa dipasangkan <strong>1 kali</strong>.
          </span>
        </span>
        {pairedCount > 0 && (
          <button
            type="button"
            onClick={() => {
              onChange({});
              setActiveLeftId(null);
              setMobileOpenLeftId(null);
              setNotice(null);
            }}
            className="text-[11px] font-bold text-rose-600 hover:underline inline-flex items-center gap-1 shrink-0"
          >
            <Unlink className="w-3.5 h-3.5" />
            Reset Semua ({pairedCount})
          </button>
        )}
      </div>

      {notice && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <span className="min-w-0 flex-1 break-words">{notice}</span>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODE 1: LAYAR >= 640px (Landscape Mobile / Tablet / Desktop)        */}
      {/* 2 Kolom Kartu + Garis Lengkung SVG (Bezier) + Sticky Selection Bar  */}
      {/* =================================================================== */}
      <div className="hidden sm:block space-y-2.5">
        {activeLeftId && activeLeftIndex >= 0 && (
          <div className="sticky top-[68px] z-20 flex items-center justify-between gap-2 rounded-xl border border-blue-400 bg-blue-50/95 backdrop-blur-xs px-3 py-2 text-xs text-blue-950 shadow-sm">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 animate-pulse"
                style={{ backgroundColor: leftColorMap[activeLeftId] || PAIR_COLORS[0] }}
              />
              <span className="truncate font-semibold">
                Memilih <strong>#{activeLeftIndex + 1}</strong> — ketuk pasangan yang sesuai di
                sebelah kanan
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveLeftId(null);
                setHoveredRightKey(null);
              }}
              className="px-2 py-1 rounded-lg bg-white border border-blue-300 text-[11px] font-bold text-blue-900 hover:bg-blue-100 inline-flex items-center gap-1 shrink-0"
            >
              <X className="w-3 h-3" />
              Batal
            </button>
          </div>
        )}

        <div ref={boardRef} className="relative select-none w-full max-w-full">
          {/* SVG Overlay Garis Penghubung */}
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none z-10 overflow-hidden"
            aria-hidden="true"
          >
            <defs>
              <marker
                id={`cbt-match-arrow-${markerId}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="#60a5fa" />
              </marker>
            </defs>

            {lines.map((ln) => {
              const pathD = buildCurvePath(ln.x1, ln.y1, ln.x2, ln.y2);
              return (
                <g key={`${ln.leftId}-${ln.rightKey}`}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={12}
                    className="pointer-events-auto cursor-pointer"
                    onClick={() => unlinkLeft(ln.leftId)}
                  >
                    <title>Ketuk garis untuk melepas pasangan</title>
                  </path>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={ln.color}
                    strokeWidth={2.75}
                    strokeLinecap="round"
                    className="pointer-events-none transition-all"
                  />
                </g>
              );
            })}

            {previewLine && (
              <path
                d={buildCurvePath(
                  previewLine.x1,
                  previewLine.y1,
                  previewLine.x2,
                  previewLine.y2
                )}
                fill="none"
                stroke="#60a5fa"
                strokeWidth={2.5}
                strokeDasharray="6 5"
                markerEnd={`url(#cbt-match-arrow-${markerId})`}
                className="pointer-events-none"
              />
            )}
          </svg>

          {/* Grid 2 Kolom Anti-Overflow */}
          <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-8 md:gap-14 lg:gap-16 items-start relative z-0 w-full">
            {/* Kolom Kiri */}
            <div ref={leftColRef} className="space-y-3 min-w-0 w-full">
              {leftItems.map((item, idx) => {
                const isSelected = activeLeftId === item.id;
                const pairedRightKey = pairs[item.id];
                const color = leftColorMap[item.id] || PAIR_COLORS[0];
                const pairedRightIdx = pairedRightKey
                  ? rightChoices.findIndex((rc) => rc.key === pairedRightKey)
                  : -1;

                return (
                  <div
                    key={item.id}
                    onClick={() => handleLeftClick(item.id)}
                    className={`relative rounded-xl border p-3 md:p-3.5 pr-6 min-w-0 w-full cursor-pointer transition-all shadow-2xs ${
                      isSelected
                        ? 'bg-sky-50 border-blue-500 ring-2 ring-blue-300/60'
                        : pairedRightKey
                        ? `${cardBaseBg} hover:border-blue-400`
                        : `${cardBaseBg} hover:border-slate-400`
                    }`}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <span className={`font-bold shrink-0 text-slate-800 ${fontClass}`}>
                        {idx + 1}.
                      </span>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        {item.left && (
                          <div
                            className={`${RICH_CONTENT_WRAP_CLASSES} ${fontClass}`}
                            dangerouslySetInnerHTML={{
                              __html: prepareRichTextHtmlForRender(item.left, 'inline', {
                                proxyExternalMedia: true,
                              }),
                            }}
                          />
                        )}
                        {item.leftImageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resolveCbtMediaUrl(item.leftImageUrl, 'IMAGE')}
                            alt={`Gambar kiri ${idx + 1}`}
                            onLoad={computeLines}
                            onClick={(e) => {
                              e.stopPropagation();
                              onZoomImage?.(resolveCbtMediaUrl(item.leftImageUrl, 'IMAGE'));
                            }}
                            className="max-h-28 max-w-full rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                          />
                        )}
                        {item.leftAudioUrl && (
                          <div onClick={(e) => e.stopPropagation()} className="max-w-full">
                            <audio
                              controls
                              preload="metadata"
                              src={resolveCbtMediaUrl(item.leftAudioUrl, 'AUDIO')}
                              className="w-full h-8"
                            />
                          </div>
                        )}
                        {pairedRightIdx >= 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            <span
                              className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold text-white"
                              style={{ backgroundColor: color }}
                            >
                              Terhubung ke {getAlphaLabel(pairedRightIdx)}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                unlinkLeft(item.id);
                              }}
                              className="text-[10px] font-semibold text-rose-600 hover:underline"
                            >
                              Lepas
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Titik Jangkar Kanan pada Kartu Kiri */}
                    <span
                      ref={(el) => {
                        leftDotRefs.current[item.id] = el;
                      }}
                      className={`absolute right-0 top-1/2 translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white border-2 flex items-center justify-center z-20 transition-transform ${
                        isSelected ? 'scale-125 ring-4 ring-blue-300/60' : ''
                      }`}
                      style={{
                        borderColor: isSelected || pairedRightKey ? color : '#64748b',
                      }}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full block"
                        style={{
                          backgroundColor: isSelected || pairedRightKey ? color : '#cbd5e1',
                        }}
                      />
                    </span>
                  </div>
                );
              })}
            </div>

            {/* Kolom Kanan */}
            <div ref={rightColRef} className="space-y-3 min-w-0 w-full">
              {rightChoices.map((rc, idx) => {
                const owner = rightOwnerMap[rc.key];
                const isUsedByOther = Boolean(
                  owner && activeLeftId && owner.leftId !== activeLeftId
                );
                const isPairedWithActive = Boolean(
                  owner && activeLeftId && owner.leftId === activeLeftId
                );
                const ownerColor = owner
                  ? leftColorMap[owner.leftId] || PAIR_COLORS[0]
                  : undefined;

                return (
                  <div
                    key={rc.id}
                    onClick={() => handleRightClick(rc.key)}
                    onMouseEnter={() => {
                      if (activeLeftId && !isUsedByOther) {
                        setHoveredRightKey(rc.key);
                      }
                    }}
                    onMouseLeave={() => {
                      if (hoveredRightKey === rc.key) setHoveredRightKey(null);
                    }}
                    className={`relative rounded-xl border p-3 md:p-3.5 pl-6 min-w-0 w-full transition-all shadow-2xs ${
                      isUsedByOther
                        ? 'bg-slate-100/80 border-slate-200 opacity-65 cursor-not-allowed'
                        : isPairedWithActive
                        ? 'bg-sky-50 border-blue-500 cursor-pointer'
                        : activeLeftId
                        ? `${cardBaseBg} hover:border-blue-500 hover:bg-sky-50/50 cursor-pointer`
                        : `${cardBaseBg} hover:border-slate-400 cursor-pointer`
                    }`}
                  >
                    {/* Titik Jangkar Kiri pada Kartu Kanan */}
                    <span
                      ref={(el) => {
                        rightDotRefs.current[rc.key] = el;
                      }}
                      className={`absolute left-0 top-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-white border-2 flex items-center justify-center z-20 transition-transform ${
                        hoveredRightKey === rc.key && activeLeftId && !isUsedByOther
                          ? 'scale-125 ring-4 ring-blue-300/60'
                          : ''
                      }`}
                      style={{
                        borderColor: ownerColor
                          ? ownerColor
                          : activeLeftId && !isUsedByOther
                          ? '#3b82f6'
                          : '#64748b',
                      }}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full block"
                        style={{
                          backgroundColor: ownerColor
                            ? ownerColor
                            : hoveredRightKey === rc.key && activeLeftId && !isUsedByOther
                            ? '#60a5fa'
                            : '#cbd5e1',
                        }}
                      />
                    </span>

                    <div className="flex items-start gap-2 min-w-0">
                      <span className={`font-bold shrink-0 text-slate-800 ${fontClass}`}>
                        {getAlphaLabel(idx)}.
                      </span>
                      <div className="flex-1 min-w-0 space-y-1.5">
                        {(rc.html || rc.label) && (
                          <div
                            className={`${RICH_CONTENT_WRAP_CLASSES} ${fontClass}`}
                            dangerouslySetInnerHTML={{
                              __html: prepareRichTextHtmlForRender(rc.html || rc.label, 'inline', {
                                proxyExternalMedia: true,
                              }),
                            }}
                          />
                        )}
                        {rc.imageUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={resolveCbtMediaUrl(rc.imageUrl, 'IMAGE')}
                            alt={rc.label}
                            onLoad={computeLines}
                            onClick={(e) => {
                              e.stopPropagation();
                              onZoomImage?.(resolveCbtMediaUrl(rc.imageUrl, 'IMAGE'));
                            }}
                            className="max-h-28 max-w-full rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                          />
                        )}
                        {rc.audioUrl && (
                          <div onClick={(e) => e.stopPropagation()} className="max-w-full">
                            <audio
                              controls
                              preload="metadata"
                              src={resolveCbtMediaUrl(rc.audioUrl, 'AUDIO')}
                              className="w-full h-8"
                            />
                          </div>
                        )}
                        {owner && (
                          <span className="inline-flex items-center text-[10px] font-semibold text-slate-500">
                            Terpakai oleh #{owner.leftIndex + 1}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* =================================================================== */}
      {/* MODE 2: LAYAR < 640px (Portrait Mobile Sempit)                      */}
      {/* 1 Kolom Kartu Penuh + Panel Pilih Pasangan Inline Multi-Baris       */}
      {/* =================================================================== */}
      <div className="block sm:hidden space-y-3 w-full max-w-full">
        {leftItems.map((item, idx) => {
          const pairedRightKey = pairs[item.id];
          const pairedRightIdx = pairedRightKey
            ? rightChoices.findIndex((rc) => rc.key === pairedRightKey)
            : -1;
          const pairedChoice = pairedRightIdx >= 0 ? rightChoices[pairedRightIdx] : null;
          const isOpen = mobileOpenLeftId === item.id;
          const color = leftColorMap[item.id] || PAIR_COLORS[0];

          return (
            <div
              key={item.id}
              className={`rounded-xl border p-3.5 space-y-2.5 min-w-0 w-full shadow-2xs transition-colors ${
                isOpen ? 'border-blue-500 ring-2 ring-blue-200 bg-sky-50/40' : cardBaseBg
              }`}
            >
              {/* Pernyataan Kiri (teks penuh multi-baris) */}
              <div className="flex items-start gap-2 min-w-0">
                <span
                  className="w-6 h-6 rounded-full text-xs font-extrabold text-white flex items-center justify-center shrink-0 mt-0.5"
                  style={{ backgroundColor: color }}
                >
                  {idx + 1}
                </span>
                <div className="flex-1 min-w-0 space-y-1.5">
                  {item.left && (
                    <div
                      className={`${RICH_CONTENT_WRAP_CLASSES} ${fontClass}`}
                      dangerouslySetInnerHTML={{
                        __html: prepareRichTextHtmlForRender(item.left, 'inline', {
                          proxyExternalMedia: true,
                        }),
                      }}
                    />
                  )}
                  {item.leftImageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={resolveCbtMediaUrl(item.leftImageUrl, 'IMAGE')}
                      alt={`Gambar kiri ${idx + 1}`}
                      onClick={() => onZoomImage?.(resolveCbtMediaUrl(item.leftImageUrl, 'IMAGE'))}
                      className="max-h-32 max-w-full rounded-lg border border-slate-200 object-contain cursor-zoom-in"
                    />
                  )}
                  {item.leftAudioUrl && (
                    <audio
                      controls
                      preload="metadata"
                      src={resolveCbtMediaUrl(item.leftAudioUrl, 'AUDIO')}
                      className="w-full h-8"
                    />
                  )}
                </div>
              </div>

              {/* Status Pasangan Terpilih */}
              {pairedChoice && (
                <div
                  className="rounded-lg border px-3 py-2 text-xs space-y-1 min-w-0"
                  style={{
                    borderColor: `${color}66`,
                    backgroundColor: `${color}12`,
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="inline-flex items-center gap-1 font-bold text-[11px]"
                      style={{ color }}
                    >
                      <Link2 className="w-3.5 h-3.5 shrink-0" />
                      Pasangan: {getAlphaLabel(pairedRightIdx)}
                    </span>
                    <button
                      type="button"
                      onClick={() => unlinkLeft(item.id)}
                      className="text-[11px] font-bold text-rose-600 hover:underline shrink-0"
                    >
                      Lepas
                    </button>
                  </div>
                  <div
                    className={`${RICH_CONTENT_WRAP_CLASSES} ${fontClass}`}
                    dangerouslySetInnerHTML={{
                      __html: prepareRichTextHtmlForRender(
                        pairedChoice.html || pairedChoice.label,
                        'inline',
                        { proxyExternalMedia: true }
                      ),
                    }}
                  />
                </div>
              )}

              {/* Tombol Buka/Tutup Daftar Pasangan */}
              <button
                type="button"
                onClick={() => setMobileOpenLeftId(isOpen ? null : item.id)}
                className={`w-full min-h-[38px] px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition ${
                  isOpen
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span>
                  {pairedChoice
                    ? isOpen
                      ? 'Tutup Pilihan Pasangan'
                      : 'Ubah Pasangan Kanan'
                    : isOpen
                    ? 'Tutup Pilihan Pasangan'
                    : 'Pilih Pasangan Kanan'}
                </span>
                {isOpen ? (
                  <ChevronUp className="w-4 h-4 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" />
                )}
              </button>

              {/* Panel Daftar Pilihan Kanan (Multi-baris penuh, anti-terpotong, 1-ke-1) */}
              {isOpen && (
                <div className="space-y-2 pt-1 border-t border-slate-200/80">
                  {rightChoices.map((rc, rIdx) => {
                    const owner = rightOwnerMap[rc.key];
                    const isCurrent = pairs[item.id] === rc.key;
                    const isUsedByOther = Boolean(owner && owner.leftId !== item.id);

                    return (
                      <button
                        key={rc.id}
                        type="button"
                        disabled={isUsedByOther}
                        onClick={() => {
                          const ok = assignPair(item.id, rc.key);
                          if (ok) setMobileOpenLeftId(null);
                        }}
                        className={`w-full text-left rounded-xl border p-2.5 flex items-start gap-2.5 transition min-w-0 ${
                          isCurrent
                            ? 'bg-blue-50 border-blue-500 ring-1 ring-blue-400'
                            : isUsedByOther
                            ? 'bg-slate-100 border-slate-200 opacity-60 cursor-not-allowed'
                            : 'bg-white border-slate-200 hover:border-blue-400'
                        }`}
                      >
                        <span
                          className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 mt-0.5 ${
                            isCurrent
                              ? 'bg-blue-600 text-white'
                              : isUsedByOther
                              ? 'bg-slate-300 text-slate-600'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {isCurrent ? <Check className="w-3.5 h-3.5" /> : getAlphaLabel(rIdx)}
                        </span>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div
                            className={`${RICH_CONTENT_WRAP_CLASSES} ${fontClass}`}
                            dangerouslySetInnerHTML={{
                              __html: prepareRichTextHtmlForRender(rc.html || rc.label, 'inline', {
                                proxyExternalMedia: true,
                              }),
                            }}
                          />
                          {rc.imageUrl && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={resolveCbtMediaUrl(rc.imageUrl, 'IMAGE')}
                              alt={rc.label}
                              onClick={(e) => {
                                e.stopPropagation();
                                onZoomImage?.(resolveCbtMediaUrl(rc.imageUrl, 'IMAGE'));
                              }}
                              className="max-h-28 max-w-full rounded-lg border border-slate-200 object-contain"
                            />
                          )}
                          {rc.audioUrl && (
                            <div onClick={(e) => e.stopPropagation()}>
                              <audio
                                controls
                                preload="metadata"
                                src={resolveCbtMediaUrl(rc.audioUrl, 'AUDIO')}
                                className="w-full h-8"
                              />
                            </div>
                          )}
                          {isUsedByOther && owner && (
                            <span className="inline-block text-[10px] font-semibold text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded">
                              Terpakai oleh #{owner.leftIndex + 1}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
