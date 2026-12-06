export interface StudentAvatarPalette {
  id: string;
  bgClass: string;
  textClass: string;
  ringClass: string;
  rgb: [number, number, number];
  borderRgb: [number, number, number];
}

const AVATAR_PALETTES: readonly StudentAvatarPalette[] = [
  {
    id: 'emerald',
    bgClass: 'bg-gradient-to-br from-emerald-600 to-teal-700',
    textClass: 'text-white',
    ringClass: 'ring-emerald-200',
    rgb: [5, 150, 105],
    borderRgb: [4, 120, 87],
  },
  {
    id: 'indigo',
    bgClass: 'bg-gradient-to-br from-indigo-600 to-blue-700',
    textClass: 'text-white',
    ringClass: 'ring-indigo-200',
    rgb: [79, 70, 229],
    borderRgb: [67, 56, 202],
  },
  {
    id: 'sky',
    bgClass: 'bg-gradient-to-br from-sky-600 to-cyan-700',
    textClass: 'text-white',
    ringClass: 'ring-sky-200',
    rgb: [2, 132, 199],
    borderRgb: [3, 105, 161],
  },
  {
    id: 'amber',
    bgClass: 'bg-gradient-to-br from-amber-600 to-orange-600',
    textClass: 'text-white',
    ringClass: 'ring-amber-200',
    rgb: [217, 119, 6],
    borderRgb: [180, 83, 9],
  },
  {
    id: 'teal',
    bgClass: 'bg-gradient-to-br from-teal-600 to-cyan-700',
    textClass: 'text-white',
    ringClass: 'ring-teal-200',
    rgb: [13, 148, 136],
    borderRgb: [15, 118, 110],
  },
  {
    id: 'violet',
    bgClass: 'bg-gradient-to-br from-violet-600 to-purple-700',
    textClass: 'text-white',
    ringClass: 'ring-violet-200',
    rgb: [124, 58, 237],
    borderRgb: [109, 40, 217],
  },
] as const;

/**
 * Menghasilkan inisial 2 huruf dari nama siswa:
 * - >= 2 kata: huruf pertama kata ke-1 dan kata ke-2 (mis. "Ahmad Fauzi Rahman" -> "AF")
 * - 1 kata: 2 huruf pertama (mis. "Budi" -> "BU")
 * - Kosong: "PS" (Peserta)
 */
export function getStudentInitials(fullName: string | null | undefined): string {
  const cleaned = String(fullName || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!cleaned) return 'PS';

  const parts = cleaned
    .split(' ')
    .map((p) => p.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, ''))
    .filter(Boolean);

  if (parts.length === 0) {
    const fallbackChars = cleaned.replace(/[^A-Za-z0-9]/g, '');
    return (fallbackChars.slice(0, 2) || 'PS').toUpperCase();
  }

  if (parts.length === 1) {
    const word = parts[0];
    return word.slice(0, 2).toUpperCase();
  }

  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

/**
 * Hash deterministik ringan (djb2) agar warna fallback inisial konsisten
 * per siswa di seluruh halaman web dan cetakan PDF.
 */
function hashSeed(seed: string): number {
  let hash = 5381;
  for (let i = 0; i < seed.length; i += 1) {
    hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function getStudentAvatarPalette(
  seed: string | null | undefined
): StudentAvatarPalette {
  const normalized = String(seed || 'peserta').trim().toLowerCase() || 'peserta';
  const idx = hashSeed(normalized) % AVATAR_PALETTES.length;
  return AVATAR_PALETTES[idx];
}

export function buildCbtStudentAvatarUrl(version?: string | null): string {
  const v = version?.trim();
  return v ? `/api/cbt/student/avatar?v=${encodeURIComponent(v)}` : '/api/cbt/student/avatar';
}

export function buildCbtParticipantAvatarUrl(
  studentId: string,
  version?: string | null
): string {
  const params = new URLSearchParams({ studentId });
  if (version?.trim()) {
    params.set('v', version.trim());
  }
  return `/api/cbt/participants/avatar?${params.toString()}`;
}
