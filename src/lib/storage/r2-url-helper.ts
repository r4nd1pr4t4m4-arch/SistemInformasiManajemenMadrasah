/**
 * Helper client-safe untuk mengubah URL Cloudflare R2 langsung (mis. *.r2.dev)
 * menjadi URL proxy aplikasi internal agar tidak terkena "Privacy Error" SSL ISP.
 */

export const PUBLIC_R2_MEDIA_PREFIXES = [
  'cms-posts/',
  'gallery/',
  'institution-logos/',
  'avatars/',
  'ebooks/',
  'cbt-images/',
  'cbt-audio/',
  'evoting-candidates/',
  'evoting-logos/',
] as const;

export function extractPublicMediaR2Key(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('/api/')) return null;

  const cleanDirect = trimmed.split('?')[0] || '';
  if (
    !cleanDirect.includes('..') &&
    PUBLIC_R2_MEDIA_PREFIXES.some((prefix) => cleanDirect.startsWith(prefix))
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
      PUBLIC_R2_MEDIA_PREFIXES.some((prefix) => pathname.startsWith(prefix))
    ) {
      return pathname;
    }
  } catch {
    // bukan URL absolut
  }

  return null;
}

/**
 * Jika URL berasal dari Cloudflare R2 untuk media publik (berita, galeri, logo, avatar),
 * arahkan melalui `/api/public/media?key=...` agar bebas SSL Privacy Error.
 */
export function toPublicMediaProxyUrl(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  const trimmed = rawUrl.trim();
  const key = extractPublicMediaR2Key(trimmed);
  if (key) {
    return `/api/public/media?key=${encodeURIComponent(key)}`;
  }
  return trimmed;
}

/**
 * Cek apakah URL mengarah ke Cloudflare R2 atau key R2 langsung (yang harus melalui proxy).
 */
export function isDirectR2OrKeyUrl(rawUrl?: string | null, prefixes?: readonly string[]): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('/api/')) return false;

  if (prefixes && prefixes.some((p) => trimmed.startsWith(p))) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    return host.endsWith('.r2.dev') || host.endsWith('.r2.cloudflarestorage.com');
  } catch {
    return false;
  }
}

export function extractGoogleDriveFileId(rawUrl?: string | null): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (
      !host.includes('drive.google.com') &&
      !host.includes('docs.google.com') &&
      !host.includes('googleusercontent.com')
    ) {
      return null;
    }

    const fileMatch = /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(parsed.pathname);
    if (fileMatch?.[1]) return fileMatch[1];

    const lh3Match = /\/d\/([A-Za-z0-9_-]{10,})/.exec(parsed.pathname);
    if (lh3Match?.[1]) return lh3Match[1];

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[A-Za-z0-9_-]{10,}$/.test(idParam)) return idParam;
    return null;
  } catch {
    return null;
  }
}

/**
 * Mengecek apakah URL media eksternal/internal diizinkan oleh kebijakan aplikasi:
 * hanya Cloudflare R2 (key/URL), path internal `/...`, data URL gambar/audio, atau Google Drive.
 */
export function isAllowedMediaSourceUrl(rawUrl?: string | null): boolean {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:image/') || trimmed.startsWith('data:audio/')) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (extractPublicMediaR2Key(trimmed)) return true;
  if (isDirectR2OrKeyUrl(trimmed, PUBLIC_R2_MEDIA_PREFIXES)) return true;
  return Boolean(extractGoogleDriveFileId(trimmed));
}

export const DRIVE_ONLY_URL_ERROR =
  'URL eksternal hanya mendukung tautan Google Drive (drive.google.com) atau unggahan Cloudflare R2.';

/**
 * Menormalkan URL gambar (hanya R2, Google Drive share link, data:image/, dan path internal)
 * menjadi src <img> yang aman dan dapat dimuat di browser.
 */
export function normalizeSafeImageUrl(rawUrl?: string | null, maxWidth = 1200): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('data:image/')) return trimmed;

  const driveId = extractGoogleDriveFileId(trimmed);
  if (driveId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w${maxWidth}`;
  }

  const proxied = toPublicMediaProxyUrl(trimmed);
  if (proxied.startsWith('/') && !proxied.startsWith('//')) return proxied;

  return null;
}
