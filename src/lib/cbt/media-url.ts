import {
  extractGoogleDriveFileId,
  extractPublicMediaR2Key,
  PUBLIC_R2_MEDIA_PREFIXES,
} from '@/lib/storage/r2-url-helper';
import type { MediaMimeProfile } from '@/lib/storage/media-mime';

export type CbtMediaKind = 'IMAGE' | 'AUDIO';

export const CBT_R2_MEDIA_PREFIXES = ['cbt-images/', 'cbt-audio/'] as const;

export function extractCbtR2Key(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:')) return null;

  // Sudah berupa URL proxy CBT: /api/cbt/media/proxy?key=...
  if (trimmed.startsWith('/api/cbt/media/proxy')) {
    try {
      const parsed = new URL(trimmed, 'http://local.internal');
      const key = parsed.searchParams.get('key')?.trim() || '';
      if (key && !key.includes('..') && CBT_R2_MEDIA_PREFIXES.some((p) => key.startsWith(p))) {
        return key;
      }
    } catch {
      return null;
    }
    return null;
  }

  const cleanDirect = trimmed.split('?')[0] || '';
  if (
    !cleanDirect.includes('..') &&
    CBT_R2_MEDIA_PREFIXES.some((prefix) => cleanDirect.startsWith(prefix))
  ) {
    return cleanDirect;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const pathname = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
    if (
      (host.endsWith('.r2.dev') || host.endsWith('.r2.cloudflarestorage.com')) &&
      !pathname.includes('..') &&
      CBT_R2_MEDIA_PREFIXES.some((prefix) => pathname.startsWith(prefix))
    ) {
      return pathname;
    }
  } catch {
    // bukan URL absolut
  }

  return null;
}

export function buildCbtR2ProxyUrl(r2Key: string): string {
  return `/api/cbt/media/proxy?key=${encodeURIComponent(r2Key)}`;
}

/**
 * Mengubah segala jenis tautan media CBT (key R2, URL *.r2.dev, tautan share Google Drive,
 * maupun URL HTTPS/HTTP eksternal) menjadi URL same-origin yang aman dan bebas blokir
 * CORS / SSL ISP / CSP, baik untuk browser maupun ekspor PDF.
 */
export function resolveCbtMediaUrl(
  rawUrl?: string | null,
  kind: CbtMediaKind = 'IMAGE'
): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  // Data URL yang aman
  if (kind === 'IMAGE' && /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(trimmed)) {
    return trimmed;
  }
  if (kind === 'AUDIO' && /^data:audio\/[a-z0-9.+-]+;base64,/i.test(trimmed)) {
    return trimmed;
  }

  // Sudah berupa path proxy internal
  if (
    trimmed.startsWith('/api/cbt/media/proxy') ||
    trimmed.startsWith('/api/public/media')
  ) {
    return trimmed;
  }

  // Key atau URL R2 milik modul CBT (cbt-images/, cbt-audio/)
  const cbtR2Key = extractCbtR2Key(trimmed);
  if (cbtR2Key) {
    return buildCbtR2ProxyUrl(cbtR2Key);
  }

  // Key atau URL R2 publik lain (cms-posts/, gallery/, institution-logos/, avatars/, ebooks/)
  const pubR2Key = extractPublicMediaR2Key(trimmed);
  if (pubR2Key && PUBLIC_R2_MEDIA_PREFIXES.some((p) => pubR2Key.startsWith(p))) {
    return `/api/public/media?key=${encodeURIComponent(pubR2Key)}`;
  }

  // Path internal aplikasi lain (mis. /images/...)
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  // URL eksternal: HANYA Google Drive share link -> lewat proxy CBT terproteksi
  const driveId = extractGoogleDriveFileId(trimmed);
  if (driveId) {
    const kindParam = kind === 'AUDIO' ? 'audio' : 'image';
    return `/api/cbt/media/proxy?url=${encodeURIComponent(trimmed)}&kind=${kindParam}`;
  }

  return '';
}

/**
 * Cek apakah sebuah string merupakan URL/key media yang valid untuk disisipkan
 * (hanya path internal, key/URL Cloudflare R2, atau tautan Google Drive).
 */
export function isValidCbtMediaInput(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (extractCbtR2Key(trimmed) || extractPublicMediaR2Key(trimmed)) return true;
  return Boolean(extractGoogleDriveFileId(trimmed));
}

export interface DriveValidationResult {
  valid: boolean;
  source?: 'R2' | 'GOOGLE_DRIVE';
  code?: 'NOT_GOOGLE_DRIVE' | 'PRIVATE_OR_RESTRICTED' | 'NOT_FOUND' | 'WRONG_MEDIA_TYPE' | 'NETWORK_ERROR';
  mimeType?: string;
  fileName?: string;
  expectedLabel?: string;
  message: string;
  normalizedUrl?: string;
}

/**
 * Memvalidasi URL media (khususnya Google Drive) ke server untuk mendeteksi MIME type asli
 * berkas, memastikan akses publik, dan memverifikasi kesesuaian whitelist MIME modul.
 */
export async function validateMediaUrlLive(
  rawUrl: string,
  kindOrProfile: 'IMAGE' | 'AUDIO' | 'ANY' | MediaMimeProfile = 'CBT_IMAGE'
): Promise<DriveValidationResult> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, code: 'NOT_GOOGLE_DRIVE', message: 'URL media tidak boleh kosong.' };
  }
  if (!isValidCbtMediaInput(trimmed)) {
    return {
      valid: false,
      code: 'NOT_GOOGLE_DRIVE',
      message:
        'URL eksternal hanya mendukung tautan Google Drive (drive.google.com/file/d/...) atau unggahan Cloudflare R2.',
    };
  }
  // Path internal / R2 tidak perlu dicek ke Google Drive
  if (!extractGoogleDriveFileId(trimmed)) {
    return {
      valid: true,
      source: 'R2',
      message: 'Media Cloudflare R2 / internal valid.',
      normalizedUrl: trimmed,
    };
  }

  try {
    const res = await fetch('/api/media/validate-drive', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: trimmed, profile: kindOrProfile, kind: kindOrProfile }),
    });
    const json = (await res.json()) as Partial<DriveValidationResult> & { error?: string };
    if (!res.ok) {
      return {
        valid: false,
        code: 'NETWORK_ERROR',
        message: json.error || json.message || 'Gagal memvalidasi tautan Google Drive.',
      };
    }
    return {
      valid: Boolean(json.valid),
      source: json.source,
      code: json.code,
      mimeType: json.mimeType,
      fileName: json.fileName,
      expectedLabel: json.expectedLabel,
      message:
        json.message ||
        (json.valid
          ? 'Tautan Google Drive valid dan publik.'
          : 'Tautan Google Drive tidak dapat diakses publik.'),
      normalizedUrl: json.normalizedUrl,
    };
  } catch {
    return {
      valid: false,
      code: 'NETWORK_ERROR',
      message: 'Terjadi kesalahan jaringan saat memeriksa akses publik & MIME type Google Drive.',
    };
  }
}

/**
 * Mengekstrak daftar URL gambar inline (`<img src="...">`) dan mendeteksi keberadaan `<audio>`
 * di dalam HTML konten soal (digunakan untuk ekspor PDF dan inspeksi media).
 */
export function extractInlineMediaFromHtml(html?: string | null): {
  imageUrls: string[];
  hasAudio: boolean;
} {
  if (!html) return { imageUrls: [], hasAudio: false };
  const imageUrls: string[] = [];
  const seen = new Set<string>();
  const imgRegex = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(html)) !== null) {
    const raw = (match[1] || match[2] || match[3] || '')
      .replace(/&amp;/g, '&')
      .trim();
    if (raw && !seen.has(raw)) {
      seen.add(raw);
      imageUrls.push(raw);
    }
  }
  const hasAudio = /<audio\b/i.test(html);
  return { imageUrls, hasAudio };
}

/**
 * Menghitung total node media inline (`<img>` + `<audio>`) di dalam HTML konten soal/opsi.
 */
export function countInlineMediaInHtml(html?: string | null): number {
  if (!html) return 0;
  const imgMatches = html.match(/<img\b/gi);
  const audioMatches = html.match(/<audio\b/gi);
  return (imgMatches ? imgMatches.length : 0) + (audioMatches ? audioMatches.length : 0);
}
