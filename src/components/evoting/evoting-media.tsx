'use client';

import { useState } from 'react';
import { Expand, User, Vote } from 'lucide-react';
import {
  extractGoogleDriveFileId,
  toPublicMediaProxyUrl,
} from '@/lib/storage/r2-url-helper';
import { LightboxTooltip } from '@/components/ui/lightbox-tooltip';
import {
  EvotingPhotoLightbox,
  type EvotingLightboxSlide,
} from '@/components/evoting/evoting-photo-lightbox';

/**
 * Menormalkan URL gambar eVoting agar bebas SSL Privacy Error (*.r2.dev)
 * dan mendukung tautan Google Drive, proxy internal `/api/...`, serta Data URL.
 */
export function resolveEvotingImageSrc(rawUrl?: string | null): string {
  const trimmed = rawUrl?.trim() || '';
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) return trimmed;

  const driveId = extractGoogleDriveFileId(trimmed);
  if (driveId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w1000`;
  }

  return toPublicMediaProxyUrl(trimmed);
}

/**
 * Resolusi lebih tinggi khusus untuk Lightbox (Google Drive w2000).
 */
export function resolveEvotingLightboxImageSrc(rawUrl?: string | null): string {
  const trimmed = rawUrl?.trim() || '';
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) return trimmed;

  const driveId = extractGoogleDriveFileId(trimmed);
  if (driveId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w2000`;
  }

  return toPublicMediaProxyUrl(trimmed);
}

function getShortInitials(name?: string, shortName?: string): string {
  const cleanShort = (shortName || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase();
  if (cleanShort) return cleanShort;
  const words = (name || '')
    .trim()
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w));
  if (words.length >= 2) {
    return words
      .slice(0, 3)
      .map((w) => w[0])
      .join('')
      .toUpperCase();
  }
  return (name || 'INS').replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || 'INS';
}

function SafeContainImage({
  src,
  alt,
  className = 'w-full h-full object-contain',
  fallback,
  protect = false,
  onStatusChange,
}: {
  src: string;
  alt: string;
  className?: string;
  fallback: React.ReactNode;
  protect?: boolean;
  onStatusChange?: (failed: boolean) => void;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const resolved = resolveEvotingImageSrc(src);

  if (!resolved || failedSrc === resolved) {
    return <>{fallback}</>;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={resolved}
      alt={alt}
      loading="lazy"
      decoding="async"
      draggable={protect ? false : undefined}
      onContextMenu={protect ? (e) => e.preventDefault() : undefined}
      onLoad={() => onStatusChange?.(false)}
      onError={() => {
        setFailedSrc(resolved);
        onStatusChange?.(true);
      }}
      className={className}
    />
  );
}

export function EvotingInstitutionLogo({
  logoUrl,
  institutionName = 'Madrasah',
  shortName,
  sizeClass = 'w-10 h-10',
  roundedClass = 'rounded-xl',
  fallbackVariant = 'icon',
  className = '',
}: {
  logoUrl?: string | null;
  institutionName?: string;
  shortName?: string;
  sizeClass?: string;
  roundedClass?: string;
  fallbackVariant?: 'icon' | 'initials';
  className?: string;
}) {
  const fallback =
    fallbackVariant === 'initials' ? (
      <div
        className={`${sizeClass} ${roundedClass} bg-slate-100 border border-slate-300 text-slate-800 flex items-center justify-center font-extrabold text-[10px] tracking-tight shrink-0 ${className}`}
        title={institutionName}
      >
        {getShortInitials(institutionName, shortName)}
      </div>
    ) : (
      <div
        className={`${sizeClass} ${roundedClass} bg-blue-600 text-white flex items-center justify-center shrink-0 ${className}`}
        title={institutionName}
      >
        <Vote className="w-1/2 h-1/2" />
      </div>
    );

  const resolved = resolveEvotingImageSrc(logoUrl);
  if (!resolved) return fallback;

  return (
    <div
      className={`${sizeClass} ${roundedClass} bg-white border border-slate-200 p-1 flex items-center justify-center overflow-hidden shrink-0 ${className}`}
    >
      <SafeContainImage
        src={resolved}
        alt={`Logo ${institutionName}`}
        className="w-full h-full object-contain"
        fallback={
          fallbackVariant === 'initials' ? (
            <span className="font-extrabold text-[10px] text-slate-800">
              {getShortInitials(institutionName, shortName)}
            </span>
          ) : (
            <Vote className="w-1/2 h-1/2 text-blue-600" />
          )
        }
      />
    </div>
  );
}

function CandidatePhotoTile({
  rawUrl,
  alt,
  compact,
  iconSize,
  clickable,
  onOpen,
  onFailedChange,
}: {
  rawUrl?: string | null;
  alt: string;
  compact: boolean;
  iconSize: string;
  clickable: boolean;
  onOpen: () => void;
  onFailedChange: (failed: boolean) => void;
}) {
  const fallback = (
    <div className="w-full h-full flex items-center justify-center text-slate-400 bg-slate-50">
      <User className={iconSize} />
    </div>
  );

  if (!clickable) {
    return (
      <div
        onContextMenu={(e) => e.preventDefault()}
        className="w-full h-full bg-white/80 rounded-lg border border-slate-200/70 flex items-center justify-center overflow-hidden select-none"
      >
        <SafeContainImage
          src={rawUrl || ''}
          alt={alt}
          protect
          onStatusChange={onFailedChange}
          className="w-full h-full object-contain"
          fallback={fallback}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpen();
      }}
      onContextMenu={(e) => e.preventDefault()}
      aria-label={`Perbesar foto ${alt}`}
      className="lightbox-tooltip-root group relative w-full h-full bg-white/80 rounded-lg border border-slate-200/70 flex items-center justify-center overflow-hidden cursor-zoom-in select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
    >
      <SafeContainImage
        src={rawUrl || ''}
        alt={alt}
        protect
        onStatusChange={onFailedChange}
        className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
        fallback={fallback}
      />
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute right-1.5 bottom-1.5 inline-flex items-center justify-center rounded-lg bg-slate-900/65 text-white shadow-sm ring-1 ring-white/20 backdrop-blur-xs transition-opacity duration-150 ${
          compact
            ? 'h-5 w-5 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
            : 'h-7 w-7 opacity-65 group-hover:opacity-100 group-focus-visible:opacity-100'
        }`}
      >
        <Expand className={compact ? 'h-3 w-3' : 'h-3.5 w-3.5'} />
      </span>
      {!compact && (
        <span
          role="tooltip"
          aria-hidden="true"
          className="lightbox-tooltip-bubble pointer-events-none absolute right-1.5 bottom-10 z-20 inline-flex items-center whitespace-nowrap rounded-lg bg-slate-900/95 px-2.5 py-1 text-[11px] font-semibold text-slate-100 shadow-lg ring-1 ring-white/15 backdrop-blur-md"
        >
          Perbesar foto
        </span>
      )}
    </button>
  );
}

export function EvotingCandidatePhoto({
  isEmptyBox = false,
  isPair = false,
  name,
  photoUrl,
  pairName,
  pairPhotoUrl,
  orderNumber,
  heightClass = 'h-48',
  roundedClass = '',
  compact = false,
  disableLightbox = false,
}: {
  isEmptyBox?: boolean;
  isPair?: boolean;
  name: string;
  photoUrl?: string | null;
  pairName?: string | null;
  pairPhotoUrl?: string | null;
  orderNumber?: number | string | null;
  heightClass?: string;
  roundedClass?: string;
  compact?: boolean;
  disableLightbox?: boolean;
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxInitialIndex, setLightboxInitialIndex] = useState(0);
  const [failedMainSrc, setFailedMainSrc] = useState<string | null>(null);
  const [failedPairSrc, setFailedPairSrc] = useState<string | null>(null);

  const iconSize = compact ? 'w-5 h-5' : 'w-10 h-10';
  const paddingClass = compact ? 'p-0.5' : 'p-1.5';

  if (isEmptyBox) {
    return (
      <div
        className={`${heightClass} ${roundedClass} bg-slate-100 flex flex-col items-center justify-center text-slate-400 select-none overflow-hidden`}
      >
        <div
          className={`${
            compact ? 'w-7 h-7 rounded-lg text-xs' : 'w-14 h-14 rounded-2xl text-2xl'
          } border-2 border-dashed border-slate-300 flex items-center justify-center font-bold`}
        >
          ☐
        </div>
        {!compact && <span className="text-xs font-medium mt-1.5">Kotak Kosong</span>}
      </div>
    );
  }

  const resolvedMain = resolveEvotingImageSrc(photoUrl);
  const resolvedPair = resolveEvotingImageSrc(pairPhotoUrl);
  const mainAvailable = Boolean(resolvedMain) && failedMainSrc !== resolvedMain;
  const pairAvailable = Boolean(isPair && resolvedPair) && failedPairSrc !== resolvedPair;

  const slides: EvotingLightboxSlide[] = [];
  let mainSlideIdx = -1;
  let pairSlideIdx = -1;

  if (mainAvailable) {
    mainSlideIdx = slides.length;
    slides.push({
      src: resolveEvotingLightboxImageSrc(photoUrl),
      fallbackSrc: resolvedMain,
      name,
      roleLabel: isPair ? 'Calon Utama' : undefined,
      orderNumber,
    });
  }
  if (pairAvailable) {
    pairSlideIdx = slides.length;
    slides.push({
      src: resolveEvotingLightboxImageSrc(pairPhotoUrl),
      fallbackSrc: resolvedPair,
      name: pairName || 'Calon Wakil',
      roleLabel: 'Calon Wakil',
      orderNumber,
    });
  }

  const openAt = (slideIndex: number) => {
    if (disableLightbox || slideIndex < 0 || slides.length === 0) return;
    setLightboxInitialIndex(slideIndex);
    setLightboxOpen(true);
  };

  if (isPair) {
    return (
      <>
        <div
          className={`grid grid-cols-2 gap-1 bg-slate-100/90 ${heightClass} ${roundedClass} ${paddingClass} ${
            compact ? '' : 'overflow-hidden'
          }`}
        >
          <LightboxTooltip
            label={`Perbesar foto ${name}`}
            side="top"
            align="start"
            disabled={!compact || disableLightbox || !mainAvailable}
            className="w-full h-full"
          >
            <CandidatePhotoTile
              rawUrl={photoUrl}
              alt={name}
              compact={compact}
              iconSize={iconSize}
              clickable={!disableLightbox && mainAvailable}
              onOpen={() => openAt(mainSlideIdx)}
              onFailedChange={(failed) => setFailedMainSrc(failed ? resolvedMain : null)}
            />
          </LightboxTooltip>

          <LightboxTooltip
            label={`Perbesar foto ${pairName || 'Calon Wakil'}`}
            side="top"
            align="start"
            disabled={!compact || disableLightbox || !pairAvailable}
            className="w-full h-full"
          >
            <CandidatePhotoTile
              rawUrl={pairPhotoUrl}
              alt={pairName || 'Calon Wakil'}
              compact={compact}
              iconSize={iconSize}
              clickable={!disableLightbox && pairAvailable}
              onOpen={() => openAt(pairSlideIdx)}
              onFailedChange={(failed) => setFailedPairSrc(failed ? resolvedPair : null)}
            />
          </LightboxTooltip>
        </div>

        <EvotingPhotoLightbox
          open={lightboxOpen}
          slides={slides}
          initialIndex={lightboxInitialIndex}
          onClose={() => setLightboxOpen(false)}
        />
      </>
    );
  }

  return (
    <>
      <div
        className={`${heightClass} ${roundedClass} bg-slate-100/90 ${paddingClass} flex items-center justify-center ${
          compact ? '' : 'overflow-hidden'
        }`}
      >
        <LightboxTooltip
          label={`Perbesar foto ${name}`}
          side="top"
          align="start"
          disabled={!compact || disableLightbox || !mainAvailable}
          className="w-full h-full"
        >
          <CandidatePhotoTile
            rawUrl={photoUrl}
            alt={name}
            compact={compact}
            iconSize={compact ? 'w-6 h-6' : 'w-12 h-12'}
            clickable={!disableLightbox && mainAvailable}
            onOpen={() => openAt(mainSlideIdx)}
            onFailedChange={(failed) => setFailedMainSrc(failed ? resolvedMain : null)}
          />
        </LightboxTooltip>
      </div>

      <EvotingPhotoLightbox
        open={lightboxOpen}
        slides={slides}
        initialIndex={lightboxInitialIndex}
        onClose={() => setLightboxOpen(false)}
      />
    </>
  );
}
