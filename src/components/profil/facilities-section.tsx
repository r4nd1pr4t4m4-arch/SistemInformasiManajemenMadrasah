'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ChevronDown, Expand, Layers, RotateCcw, Search, X } from 'lucide-react';
import { normalizeSafeImageUrl } from '@/lib/storage/r2-url-helper';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

export interface PublicFacilityItem {
  id: string;
  name: string;
  category: string | null;
  quantity: number | null;
  condition: string | null;
  description: string | null;
  image_url: string | null;
}

const CONDITION_OPTIONS = [
  { value: 'ALL', label: 'Semua Kondisi' },
  { value: 'BAIK', label: 'Baik' },
  { value: 'RUSAK_RINGAN', label: 'Rusak Ringan' },
  { value: 'RUSAK_BERAT', label: 'Rusak Berat' },
  { value: 'DALAM_PERBAIKAN', label: 'Dalam Perbaikan' },
] as const;

const PAGE_SIZE = 12;

function toSafeNonNegativeInt(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : 0;
}

function isSafeImageSrc(rawUrl?: string | null): string | null {
  return normalizeSafeImageUrl(rawUrl, 1200);
}

function getConditionMeta(condition: string | null): { label: string; badgeClass: string } {
  switch (condition) {
    case 'BAIK':
      return {
        label: 'Baik',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
      };
    case 'RUSAK_RINGAN':
      return {
        label: 'Rusak Ringan',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/80',
      };
    case 'RUSAK_BERAT':
      return {
        label: 'Rusak Berat',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-200/80',
      };
    case 'DALAM_PERBAIKAN':
      return {
        label: 'Dalam Perbaikan',
        badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
      };
    default:
      return {
        label: condition?.trim() || 'Baik',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-200/80',
      };
  }
}

export function FacilitiesSection({ facilities }: { facilities: PublicFacilityItem[] }) {
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedCondition, setSelectedCondition] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [brokenImages, setBrokenImages] = useState<Record<string, boolean>>({});
  const [selectedFacilityId, setSelectedFacilityId] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement | null>(null);

  const categoryEntries = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of facilities) {
      const cat = (f.category || 'Umum').trim() || 'Umum';
      counts.set(cat, (counts.get(cat) || 0) + 1);
    }
    return Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b, 'id'));
  }, [facilities]);

  const effectiveCategory = useMemo(() => {
    if (selectedCategory === 'ALL') return 'ALL';
    return categoryEntries.some(([cat]) => cat === selectedCategory) ? selectedCategory : 'ALL';
  }, [selectedCategory, categoryEntries]);

  const filteredFacilities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return facilities.filter((f) => {
      const cat = (f.category || 'Umum').trim() || 'Umum';
      if (effectiveCategory !== 'ALL' && cat !== effectiveCategory) return false;
      if (selectedCondition !== 'ALL' && (f.condition || 'BAIK') !== selectedCondition) {
        return false;
      }
      if (!q) return true;
      return (
        (f.name || '').toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q) ||
        (f.description || '').toLowerCase().includes(q)
      );
    });
  }, [facilities, effectiveCategory, selectedCondition, searchQuery]);

  const visibleFacilities = useMemo(
    () => filteredFacilities.slice(0, visibleLimit),
    [filteredFacilities, visibleLimit]
  );

  const selectedFacility = useMemo(
    () =>
      selectedFacilityId
        ? facilities.find((item) => item.id === selectedFacilityId) || null
        : null,
    [facilities, selectedFacilityId]
  );

  useFocusTrap(modalRef, Boolean(selectedFacility));

  useEffect(() => {
    if (!selectedFacility) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedFacilityId(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      html.style.overflow = prevHtmlOverflow === 'hidden' ? '' : prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow === 'hidden' ? '' : prevBodyOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [selectedFacility]);

  const totalUnits = useMemo(
    () =>
      filteredFacilities.reduce((sum, item) => sum + toSafeNonNegativeInt(item.quantity), 0),
    [filteredFacilities]
  );

  const hasActiveFilter =
    effectiveCategory !== 'ALL' ||
    selectedCondition !== 'ALL' ||
    searchQuery.trim().length > 0;

  function handleSelectCategory(cat: string) {
    setSelectedCategory(cat);
    setVisibleLimit(PAGE_SIZE);
  }

  function handleSelectCondition(condition: string) {
    setSelectedCondition(condition);
    setVisibleLimit(PAGE_SIZE);
  }

  function handleSearchChange(value: string) {
    setSearchQuery(value);
    setVisibleLimit(PAGE_SIZE);
  }

  function handleResetFilters() {
    setSelectedCategory('ALL');
    setSelectedCondition('ALL');
    setSearchQuery('');
    setVisibleLimit(PAGE_SIZE);
  }

  const remainingCount = Math.max(0, filteredFacilities.length - visibleFacilities.length);
  const selectedCond = selectedFacility ? getConditionMeta(selectedFacility.condition) : null;
  const selectedSafeImage = selectedFacility ? isSafeImageSrc(selectedFacility.image_url) : null;
  const selectedImageKey =
    selectedFacility && selectedSafeImage ? `${selectedFacility.id}::${selectedSafeImage}` : '';
  const showSelectedImage = Boolean(selectedSafeImage) && !brokenImages[selectedImageKey];

  return (
    <section id="sarana" className="scroll-mt-20 sm:scroll-mt-24 space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <Layers className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg sm:text-xl font-bold text-slate-900">
                Fasilitas Sarana &amp; Prasarana
              </h2>
              {facilities.length > 0 && (
                <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 tabular-nums shrink-0">
                  {facilities.length.toLocaleString('id-ID')} Item
                </span>
              )}
            </div>
            {facilities.length > 0 && (
              <p className="text-xs text-slate-500 mt-0.5">
                Menampilkan {visibleFacilities.length.toLocaleString('id-ID')} dari{' '}
                {filteredFacilities.length.toLocaleString('id-ID')} fasilitas cocok (
                {totalUnits.toLocaleString('id-ID')} unit)
              </p>
            )}
          </div>
        </div>

        {facilities.length > 0 && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Cari fasilitas..."
                aria-label="Cari fasilitas sarana dan prasarana"
                className="w-full min-h-[42px] rounded-xl border border-slate-300/90 bg-white pl-9 pr-10 py-2 text-sm text-slate-900 placeholder:text-slate-400 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => handleSearchChange('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <select
              value={selectedCondition}
              onChange={(e) => handleSelectCondition(e.target.value)}
              aria-label="Filter kondisi fasilitas"
              className="min-h-[42px] rounded-xl border border-slate-300/90 bg-white px-3 py-2 text-sm text-slate-700 font-medium transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 sm:w-44"
            >
              {CONDITION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {facilities.length > 0 && categoryEntries.length > 1 && (
        <div
          role="tablist"
          aria-label="Filter kategori fasilitas"
          className="flex flex-wrap items-center gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={effectiveCategory === 'ALL'}
            onClick={() => handleSelectCategory('ALL')}
            className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              effectiveCategory === 'ALL'
                ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                : 'bg-white/85 text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-700'
            }`}
          >
            Semua ({facilities.length})
          </button>
          {categoryEntries.map(([cat, count]) => (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={effectiveCategory === cat}
              onClick={() => handleSelectCategory(cat)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                effectiveCategory === cat
                  ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                  : 'bg-white/85 text-slate-600 border-slate-200 hover:border-emerald-300 hover:text-emerald-700'
              }`}
            >
              {cat} ({count})
            </button>
          ))}
        </div>
      )}

      {facilities.length === 0 ? (
        <div className="glass-card rounded-3xl p-8 text-center space-y-2.5">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center mx-auto">
            <Building2 className="w-6 h-6 text-emerald-600/80" />
          </div>
          <p className="text-sm font-semibold text-slate-800">
            Data Sarana &amp; Prasarana Belum Tersedia
          </p>
          <p className="text-xs sm:text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
            Data fasilitas sarana &amp; prasarana dapat ditambahkan melalui menu CMS di Portal
            Terpadu.
          </p>
        </div>
      ) : filteredFacilities.length === 0 ? (
        <div className="glass-card rounded-3xl p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-800">
            Tidak ada fasilitas yang cocok dengan filter saat ini.
          </p>
          <p className="text-xs text-slate-500">
            Coba ubah kata kunci pencarian, kategori, atau kondisi fasilitas.
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Semua Filter
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleFacilities.map((f) => {
              const cond = getConditionMeta(f.condition);
              const safeImageUrl = isSafeImageSrc(f.image_url);
              const imageKey = safeImageUrl ? `${f.id}::${safeImageUrl}` : '';
              const showImage = Boolean(safeImageUrl) && !brokenImages[imageKey];
              const unitCount = toSafeNonNegativeInt(f.quantity);

              return (
                <article
                  key={f.id}
                  className="modular-card rounded-2xl overflow-hidden flex flex-col min-w-0"
                >
                  {showImage && safeImageUrl && (
                    <button
                      type="button"
                      onClick={() => setSelectedFacilityId(f.id)}
                      aria-label={`Lihat pratinjau foto ${f.name || 'Fasilitas'}`}
                      className="group relative aspect-video w-full bg-slate-100 overflow-hidden border-b border-slate-100 block text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={safeImageUrl}
                        alt={f.name || 'Foto Fasilitas'}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenImages((prev) => ({ ...prev, [imageKey]: true }))
                        }
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute bottom-2.5 right-2.5 w-8 h-8 rounded-lg bg-slate-900/65 text-white flex items-center justify-center backdrop-blur-xs opacity-90 group-hover:opacity-100 transition"
                      >
                        <Expand className="w-3.5 h-3.5" />
                      </span>
                    </button>
                  )}
                  <div className="p-5 space-y-2.5 flex-1 flex flex-col justify-between min-w-0">
                    <div className="space-y-2 min-w-0">
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <h3 className="font-bold text-slate-900 text-sm leading-snug [overflow-wrap:anywhere] min-w-0">
                          {f.name?.trim() || 'Fasilitas'}
                        </h3>
                        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 shrink-0 tabular-nums">
                          {unitCount.toLocaleString('id-ID')} Unit
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="text-slate-500 font-medium truncate max-w-full">
                          {(f.category || 'Umum').trim() || 'Umum'}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          •
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full border font-semibold ${cond.badgeClass}`}
                        >
                          {cond.label}
                        </span>
                      </div>
                    </div>
                    {f.description?.trim() && (
                      <p className="text-xs text-slate-600 leading-relaxed line-clamp-3 [overflow-wrap:anywhere] pt-1">
                        {f.description}
                      </p>
                    )}
                    <div className="pt-2 border-t border-slate-100 flex justify-end">
                      <button
                        type="button"
                        onClick={() => setSelectedFacilityId(f.id)}
                        className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50/80 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                      >
                        <span>Lihat Detail</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {remainingCount > 0 && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-white hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-xs sm:text-sm font-semibold text-slate-700 hover:text-emerald-800 shadow-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <span>
                  Tampilkan Lebih Banyak ({Math.min(remainingCount, PAGE_SIZE)} dari{' '}
                  {remainingCount.toLocaleString('id-ID')} tersisa)
                </span>
                <ChevronDown className="w-4 h-4 shrink-0" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Modal Detail & Pratinjau Fasilitas */}
      {selectedFacility && selectedCond && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="facility-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedFacilityId(null);
            }
          }}
          className="fixed inset-0 z-[60] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={modalRef}
            className="bg-white rounded-3xl max-w-xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 sm:px-6 py-4 border-b border-slate-100 shrink-0">
              <div className="min-w-0 space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Detail Sarana &amp; Prasarana
                </p>
                <h3
                  id="facility-detail-title"
                  className="text-base sm:text-lg font-bold text-slate-900 leading-snug [overflow-wrap:anywhere]"
                >
                  {selectedFacility.name?.trim() || 'Fasilitas'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedFacilityId(null)}
                aria-label="Tutup detail fasilitas"
                className="min-w-[40px] min-h-[40px] rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 hover:text-slate-900 flex items-center justify-center shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 overflow-y-auto overscroll-contain">
              {showSelectedImage && selectedSafeImage && (
                <div className="rounded-2xl overflow-hidden bg-slate-100 border border-slate-200/80">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={selectedSafeImage}
                    alt={selectedFacility.name || 'Foto Fasilitas'}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setBrokenImages((prev) => ({ ...prev, [selectedImageKey]: true }))
                    }
                    className="w-full max-h-[45dvh] object-contain bg-slate-950/5"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 font-semibold">
                  {(selectedFacility.category || 'Umum').trim() || 'Umum'}
                </span>
                <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/60 font-semibold tabular-nums">
                  {toSafeNonNegativeInt(selectedFacility.quantity).toLocaleString('id-ID')} Unit
                </span>
                <span
                  className={`inline-flex items-center px-2.5 py-1 rounded-full border font-semibold ${selectedCond.badgeClass}`}
                >
                  {selectedCond.label}
                </span>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Keterangan
                </p>
                {selectedFacility.description?.trim() ? (
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
                    {selectedFacility.description}
                  </p>
                ) : (
                  <p className="text-sm text-slate-500 italic">
                    Belum ada deskripsi tambahan untuk fasilitas ini.
                  </p>
                )}
              </div>
            </div>

            <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setSelectedFacilityId(null)}
                className="w-full sm:w-auto min-h-[42px] px-5 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
