import {
  extractGoogleDriveFileId,
  extractPublicMediaR2Key,
  PUBLIC_R2_MEDIA_PREFIXES,
} from '@/lib/storage/r2-url-helper';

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

  // URL eksternal (Google Drive share link atau URL situs web lain) -> lewat proxy CBT terproteksi
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const kindParam = kind === 'AUDIO' ? 'audio' : 'image';
      return `/api/cbt/media/proxy?url=${encodeURIComponent(trimmed)}&kind=${kindParam}`;
    }
  } catch {
    return '';
  }

  return '';
}

/**
 * Cek apakah sebuah string merupakan URL/key media yang valid untuk disisipkan ke editor CBT.
 */
export function isValidCbtMediaInput(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (CBT_R2_MEDIA_PREFIXES.some((p) => trimmed.startsWith(p))) return true;
  if (extractGoogleDriveFileId(trimmed)) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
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
