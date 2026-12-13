'use client';

import { useState } from 'react';
import { User, Vote } from 'lucide-react';
import {
  extractGoogleDriveFileId,
  toPublicMediaProxyUrl,
} from '@/lib/storage/r2-url-helper';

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
}: {
  src: string;
  alt: string;
  className?: string;
  fallback: React.ReactNode;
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
      onError={() => setFailedSrc(resolved)}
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

export function EvotingCandidatePhoto({
  isEmptyBox = false,
  isPair = false,
  name,
  photoUrl,
  pairName,
  pairPhotoUrl,
  heightClass = 'h-48',
  roundedClass = '',
  compact = false,
}: {
  isEmptyBox?: boolean;
  isPair?: boolean;
  name: string;
  photoUrl?: string | null;
  pairName?: string | null;
  pairPhotoUrl?: string | null;
  heightClass?: string;
  roundedClass?: string;
  compact?: boolean;
}) {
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

  if (isPair) {
    return (
      <div
        className={`grid grid-cols-2 gap-1 bg-slate-100/90 ${heightClass} ${roundedClass} ${paddingClass} overflow-hidden`}
      >
        <div className="w-full h-full bg-white/80 rounded-lg border border-slate-200/70 flex items-center justify-center overflow-hidden">
          <SafeContainImage
            src={photoUrl || ''}
            alt={name}
            className="w-full h-full object-contain"
            fallback={
              <div className="w-full h-full flex items-center justify-center text-slate-400 bg-slate-50">
                <User className={iconSize} />
              </div>
            }
          />
        </div>
        <div className="w-full h-full bg-white/80 rounded-lg border border-slate-200/70 flex items-center justify-center overflow-hidden">
          <SafeContainImage
            src={pairPhotoUrl || ''}
            alt={pairName || 'Calon Wakil'}
            className="w-full h-full object-contain"
            fallback={
              <div className="w-full h-full flex items-center justify-center text-slate-400 bg-slate-50">
                <User className={iconSize} />
              </div>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${heightClass} ${roundedClass} bg-slate-100/90 ${paddingClass} flex items-center justify-center overflow-hidden`}
    >
      <div className="w-full h-full bg-white/80 rounded-lg border border-slate-200/70 flex items-center justify-center overflow-hidden">
        <SafeContainImage
          src={photoUrl || ''}
          alt={name}
          className="w-full h-full object-contain"
          fallback={
            <div className="w-full h-full flex items-center justify-center text-slate-400 bg-slate-50">
              <User className={compact ? 'w-6 h-6' : 'w-12 h-12'} />
            </div>
          }
        />
      </div>
    </div>
  );
}
