'use client';

import { useState, type ReactNode } from 'react';

interface InstitutionLogoProps {
  logoUrl?: string | null;
  alt: string;
  className?: string;
  fallback: ReactNode;
}

function isSafeLogoSrc(rawUrl?: string | null): string {
  const trimmed = rawUrl?.trim() || '';
  if (!trimmed) return '';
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
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : '';
  } catch {
    return '';
  }
}

export function InstitutionLogo({
  logoUrl,
  alt,
  className = 'w-9 h-9 rounded-xl object-contain bg-white border border-slate-200/80 p-0.5 shadow-sm shrink-0',
  fallback,
}: InstitutionLogoProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = isSafeLogoSrc(logoUrl);

  if (!src || failedSrc === src) {
    return <>{fallback}</>;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className={className}
      onError={() => setFailedSrc(src)}
    />
  );
}
