'use client';

import { useState } from 'react';
import {
  getStudentAvatarPalette,
  getStudentInitials,
} from '@/lib/cbt/student-avatar';

export type CbtStudentAvatarSize = 'xs' | 'sm' | 'md' | 'lg';

interface CbtStudentAvatarProps {
  fullName: string | null | undefined;
  /** Seed deterministik untuk warna fallback inisial (prioritaskan studentId) */
  seed?: string | null;
  avatarUrl?: string | null;
  size?: CbtStudentAvatarSize;
  className?: string;
  title?: string;
}

const SIZE_CLASSES: Record<CbtStudentAvatarSize, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-14 h-14 text-base',
};

/**
 * Menampilkan foto profil siswa pada modul CBT (bentuk kotak membulat `rounded-xl`).
 * Jika foto profil belum tersedia atau gagal dimuat, otomatis fallback ke inisial 2 huruf
 * dengan warna background variatif stabil per siswa.
 */
export function CbtStudentAvatar({
  fullName,
  seed,
  avatarUrl,
  size = 'sm',
  className = '',
  title,
}: CbtStudentAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const imgFailed = Boolean(avatarUrl && failedUrl === avatarUrl);

  const displayName = (fullName || 'Peserta CBT').trim() || 'Peserta CBT';
  const initials = getStudentInitials(displayName);
  const palette = getStudentAvatarPalette(seed || displayName);
  const sizeClass = SIZE_CLASSES[size];

  if (avatarUrl && !imgFailed) {
    return (
      <div
        className={`relative rounded-xl overflow-hidden shrink-0 bg-slate-100 ring-1 ${palette.ringClass} ${sizeClass} ${className}`}
        title={title || displayName}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={avatarUrl}
          alt={displayName}
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(avatarUrl)}
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl shrink-0 flex items-center justify-center font-extrabold tracking-tight select-none shadow-2xs ${palette.bgClass} ${palette.textClass} ${sizeClass} ${className}`}
      title={title || displayName}
      aria-label={displayName}
    >
      {initials}
    </div>
  );
}
