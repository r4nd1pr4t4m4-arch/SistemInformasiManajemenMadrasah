'use client';

import { useState, type ReactNode } from 'react';
import { Expand, ExternalLink, Image as ImageIcon, Images } from 'lucide-react';
import {
  PhotoLightbox,
  type PhotoLightboxSlide,
} from '@/components/ui/photo-lightbox';
import { isPdfMediaUrl } from '@/lib/koperasi/media-utils';

export interface KoperasiLightboxImageProps {
  src?: string | null;
  alt: string;
  title?: string;
  subtitle?: string;
  badge?: string;
  downloadFileName?: string;
  /** Daftar slide lengkap (khusus produk multi-foto); bila kosong otomatis pakai [src] */
  slides?: PhotoLightboxSlide[];
  /** Indeks awal slide saat dibuka */
  initialIndex?: number;
  /** Mode pemicu: 'whole' (klik seluruh gambar) atau 'corner-only' (khusus tombol zoom sudut) */
  zoomTriggerMode?: 'whole' | 'corner-only';
  /** Ukuran ikon zoom lebih kecil untuk thumbnail */
  compact?: boolean;
  /** Sembunyikan ikon zoom saat dicetak */
  hideZoomInPrint?: boolean;
  /** Badge jumlah foto opsional (tampil bila > 1) */
  photoCount?: number;
  className?: string;
  imgClassName?: string;
  fallback?: ReactNode;
  onError?: () => void;
  loading?: 'lazy' | 'eager';
}

export function KoperasiLightboxImage({
  src,
  alt,
  title,
  subtitle,
  badge,
  downloadFileName,
  slides,
  initialIndex = 0,
  zoomTriggerMode = 'whole',
  compact = false,
  hideZoomInPrint = true,
  photoCount,
  className = 'relative h-full w-full overflow-hidden',
  imgClassName = 'h-full w-full object-cover',
  fallback = null,
  onError,
  loading = 'lazy',
}: KoperasiLightboxImageProps) {
  const [open, setOpen] = useState(false);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const cleanSrc = (src || '').trim();
  const isBroken = !cleanSrc || failedSrc === cleanSrc;

  if (isBroken) {
    return <>{fallback}</>;
  }

  const resolvedSlides: PhotoLightboxSlide[] =
    slides && slides.length > 0
      ? slides
      : [
          {
            src: cleanSrc,
            title: title || alt,
            subtitle,
            badge,
            downloadFileName: downloadFileName || title || alt,
          },
        ];

  const effectiveCount =
    typeof photoCount === 'number' ? photoCount : resolvedSlides.length > 1 ? resolvedSlides.length : 0;

  const printHiddenClass = hideZoomInPrint ? 'print:hidden' : '';

  const openLightbox = (e: React.MouseEvent) => {
    e.stopPropagation();
    setOpen(true);
  };

  const imgElement = (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={cleanSrc}
      alt={alt}
      loading={loading}
      decoding="async"
      onError={() => {
        setFailedSrc(cleanSrc);
        onError?.();
      }}
      className={imgClassName}
    />
  );

  if (zoomTriggerMode === 'corner-only') {
    return (
      <>
        <div className={`relative ${className}`}>
          {imgElement}

          {effectiveCount > 1 && (
            <span
              className={`pointer-events-none absolute bottom-2 left-2 z-10 inline-flex items-center gap-1 rounded-full bg-slate-900/75 px-2 py-0.5 text-[10px] font-bold text-white shadow-xs backdrop-blur-xs ${printHiddenClass}`}
            >
              <Images className="h-3 w-3" aria-hidden="true" />
              <span>{effectiveCount}</span>
            </span>
          )}

          <button
            type="button"
            onClick={openLightbox}
            onKeyDown={(e) => e.stopPropagation()}
            aria-label={`Perbesar gambar ${title || alt}`}
            title="Perbesar gambar"
            className={`absolute right-2 bottom-2 z-10 inline-flex items-center justify-center rounded-lg bg-slate-900/70 text-white shadow-sm ring-1 ring-white/25 backdrop-blur-xs transition hover:bg-slate-900/95 hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 cursor-zoom-in ${
              compact ? 'h-6 w-6' : 'h-8 w-8'
            } opacity-80 sm:opacity-75 sm:group-hover:opacity-100 ${printHiddenClass}`}
          >
            <Expand className={compact ? 'h-3 w-3' : 'h-4 w-4'} aria-hidden="true" />
          </button>
        </div>

        <PhotoLightbox
          open={open}
          slides={resolvedSlides}
          initialIndex={initialIndex}
          onClose={() => setOpen(false)}
          protectContextMenu={false}
          enableDownload
          enableOpenInNewTab
          showErrorOpenNewTab
          ariaLabelPrefix="Pratinjau gambar Koperasi"
        />
      </>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={openLightbox}
        aria-label={`Perbesar gambar ${title || alt}`}
        title="Klik untuk memperbesar"
        className={`group relative block text-left cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${className}`}
      >
        {imgElement}

        {effectiveCount > 1 && (
          <span
            className={`pointer-events-none absolute bottom-1.5 left-1.5 z-10 inline-flex items-center gap-1 rounded-full bg-slate-900/75 px-2 py-0.5 text-[10px] font-bold text-white shadow-xs backdrop-blur-xs ${printHiddenClass}`}
          >
            <Images className="h-3 w-3" aria-hidden="true" />
            <span>{effectiveCount}</span>
          </span>
        )}

        {/* Ikon zoom selalu samar terlihat di mobile/sentuh agar pengguna HP sadar gambar bisa diperbesar */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute right-1.5 bottom-1.5 z-10 inline-flex items-center justify-center rounded-lg bg-slate-900/65 text-white shadow-sm ring-1 ring-white/20 backdrop-blur-xs transition-opacity duration-150 ${
            compact
              ? 'h-5 w-5 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100'
              : 'h-7 w-7 opacity-75 group-hover:opacity-100 group-focus-visible:opacity-100'
          } ${printHiddenClass}`}
        >
          <Expand className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
        </span>
      </button>

      <PhotoLightbox
        open={open}
        slides={resolvedSlides}
        initialIndex={initialIndex}
        onClose={() => setOpen(false)}
        protectContextMenu={false}
        enableDownload
        enableOpenInNewTab
        showErrorOpenNewTab
        ariaLabelPrefix="Pratinjau gambar Koperasi"
      />
    </>
  );
}

export interface KoperasiPaymentProofLinkProps {
  url: string;
  title: string;
  subtitle?: string;
  badge?: string;
  label?: string;
  className?: string;
}

/**
 * Tombol teks bukti pembayaran Koperasi:
 * - File .pdf langsung dibuka di tab baru
 * - File gambar dibuka di PhotoLightbox (+ fallback "Buka di tab baru" bila gagal muat)
 */
export function KoperasiPaymentProofLink({
  url,
  title,
  subtitle,
  badge,
  label = 'Lihat Bukti Transfer/QRIS',
  className = 'mt-1 inline-flex items-center gap-1 font-semibold text-indigo-700 underline hover:text-indigo-800',
}: KoperasiPaymentProofLinkProps) {
  const [open, setOpen] = useState(false);
  const cleanUrl = (url || '').trim();
  if (!cleanUrl) return null;

  if (isPdfMediaUrl(cleanUrl)) {
    return (
      <a
        href={cleanUrl}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
      >
        <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label} (PDF)</span>
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className={`${className} cursor-pointer`}
      >
        <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{label}</span>
      </button>

      <PhotoLightbox
        open={open}
        slides={[
          {
            src: cleanUrl,
            title,
            subtitle,
            badge,
            downloadFileName: title,
          },
        ]}
        initialIndex={0}
        onClose={() => setOpen(false)}
        protectContextMenu={false}
        enableDownload
        enableOpenInNewTab
        showErrorOpenNewTab
        ariaLabelPrefix="Pratinjau bukti pembayaran"
      />
    </>
  );
}
