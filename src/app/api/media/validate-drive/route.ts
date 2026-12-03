import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import {
  extractGoogleDriveFileId,
  isAllowedMediaSourceUrl,
  normalizeSafeImageUrl,
} from '@/lib/storage/r2-url-helper';
import {
  enforceProxyRateLimit,
  isDisallowedHost,
  normalizeMime,
} from '@/lib/storage/safe-file-proxy';

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'image/avif',
  'image/bmp',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/ogg',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/webm',
  'audio/aac',
  'audio/flac',
]);

const MAX_REDIRECTS = 5;

function detectMagicMime(buf: Buffer, hintKind: string): string | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WAVE') {
    return 'audio/wav';
  }
  if (buf.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg';
  if (buf.toString('ascii', 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)) {
    return 'audio/mpeg';
  }
  if (buf.length >= 8 && buf.toString('ascii', 4, 8) === 'ftyp') {
    return hintKind === 'AUDIO' ? 'audio/mp4' : 'image/avif';
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'audio/webm';
  if (buf.toString('ascii', 0, 4) === 'fLaC') return 'audio/flac';
  const headText = buf.toString('utf8', 0, Math.min(buf.length, 256)).trimStart();
  if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
    return 'image/svg+xml';
  }
  return null;
}

type ProbeOutcome =
  | { status: 'OK'; mimeType: string }
  | { status: 'PRIVATE' }
  | { status: 'NOT_FOUND' }
  | { status: 'NON_MEDIA'; mimeType: string }
  | { status: 'ERROR' };

async function probeDriveCandidate(url: string, kind: string): Promise<ProbeOutcome> {
  let currentUrl = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return { status: 'ERROR' };
    }

    const host = parsed.hostname.toLowerCase();
    if (host === 'accounts.google.com' || parsed.pathname.toLowerCase().includes('servicelogin')) {
      return { status: 'PRIVATE' };
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || isDisallowedHost(host)) {
      return { status: 'ERROR' };
    }

    const res = await fetch(currentUrl, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SIMMS-DriveValidator/1.0)',
        Range: 'bytes=0-4095',
        Accept: 'image/*,audio/*,*/*;q=0.8',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return { status: 'ERROR' };
      const nextUrl = new URL(location, currentUrl).toString();
      if (
        nextUrl.includes('accounts.google.com') ||
        nextUrl.toLowerCase().includes('servicelogin')
      ) {
        return { status: 'PRIVATE' };
      }
      currentUrl = nextUrl;
      continue;
    }

    if (res.status === 401 || res.status === 403) {
      return { status: 'PRIVATE' };
    }
    if (res.status === 404) {
      return { status: 'NOT_FOUND' };
    }
    if (!res.ok) {
      return { status: 'ERROR' };
    }

    const contentType = normalizeMime(res.headers.get('content-type'));
    const reader = res.body?.getReader();
    let sample = Buffer.alloc(0);
    if (reader) {
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (total < 4096) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        chunks.push(value);
        total += value.byteLength;
      }
      void reader.cancel().catch(() => {});
      sample = Buffer.concat(chunks);
    }

    if (contentType.startsWith('text/html') || contentType.startsWith('application/xhtml')) {
      const snippet = sample.toString('utf8', 0, Math.min(sample.length, 1024)).toLowerCase();
      if (
        snippet.includes('servicelogin') ||
        snippet.includes('accounts.google.com') ||
        snippet.includes('request access') ||
        snippet.includes('minta akses') ||
        snippet.includes('you need access')
      ) {
        return { status: 'PRIVATE' };
      }
      return { status: 'NON_MEDIA', mimeType: contentType };
    }

    const sniffed = detectMagicMime(sample, kind);
    const resolvedMime =
      ALLOWED_IMAGE_MIMES.has(contentType) || ALLOWED_AUDIO_MIMES.has(contentType)
        ? contentType
        : sniffed || contentType;

    if (ALLOWED_IMAGE_MIMES.has(resolvedMime) || ALLOWED_AUDIO_MIMES.has(resolvedMime)) {
      return { status: 'OK', mimeType: resolvedMime };
    }

    return { status: 'NON_MEDIA', mimeType: resolvedMime };
  }

  return { status: 'ERROR' };
}

export async function POST(request: NextRequest) {
  const rateLimitResponse = await enforceProxyRateLimit(request, 'drive-validate', {
    ttlSeconds: 60,
    maxRequests: 90,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  const session = await getCurrentUserWithRoles().catch(() => null);
  if (!session) {
    return NextResponse.json(
      { error: 'Sesi login portal diperlukan untuk memvalidasi tautan media.' },
      { status: 401 }
    );
  }

  let body: { url?: string; kind?: string };
  try {
    body = (await request.json()) as { url?: string; kind?: string };
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 });
  }

  const rawUrl = String(body.url || '').trim();
  const kind = String(body.kind || 'IMAGE').toUpperCase();

  if (!rawUrl) {
    return NextResponse.json({
      ok: true,
      valid: false,
      code: 'NOT_GOOGLE_DRIVE',
      message: 'URL media tidak boleh kosong.',
    });
  }

  const driveId = extractGoogleDriveFileId(rawUrl);

  // Jika bukan Google Drive, cek apakah termasuk R2 / path internal yang diizinkan
  if (!driveId) {
    if (isAllowedMediaSourceUrl(rawUrl)) {
      return NextResponse.json({
        ok: true,
        valid: true,
        source: 'R2',
        message: 'Media Cloudflare R2 / internal valid dan siap digunakan.',
        normalizedUrl: rawUrl,
      });
    }
    return NextResponse.json({
      ok: true,
      valid: false,
      code: 'NOT_GOOGLE_DRIVE',
      message:
        'URL eksternal hanya mendukung tautan Google Drive (drive.google.com/file/d/...) atau unggahan Cloudflare R2.',
    });
  }

  const candidates =
    kind === 'AUDIO'
      ? [
          `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`,
          `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}&confirm=t`,
        ]
      : [
          `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w1600`,
          `https://lh3.googleusercontent.com/d/${encodeURIComponent(driveId)}=w1600`,
          `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`,
        ];

  let sawPrivate = false;
  let sawNotFound = false;
  let sawWrongType = false;

  for (const candidate of candidates) {
    try {
      const result = await probeDriveCandidate(candidate, kind);
      if (result.status === 'OK') {
        const isImg = ALLOWED_IMAGE_MIMES.has(result.mimeType);
        const isAud = ALLOWED_AUDIO_MIMES.has(result.mimeType);

        if (kind === 'IMAGE' && !isImg) {
          sawWrongType = true;
          continue;
        }
        if (kind === 'AUDIO' && !isAud) {
          sawWrongType = true;
          continue;
        }

        return NextResponse.json({
          ok: true,
          valid: true,
          source: 'GOOGLE_DRIVE',
          fileId: driveId,
          mimeType: result.mimeType,
          normalizedUrl:
            kind === 'IMAGE'
              ? normalizeSafeImageUrl(rawUrl, 1600) || rawUrl
              : rawUrl,
          message: 'Tautan Google Drive valid dan dapat diakses publik.',
        });
      }
      if (result.status === 'PRIVATE') sawPrivate = true;
      else if (result.status === 'NOT_FOUND') sawNotFound = true;
    } catch {
      continue;
    }
  }

  if (sawWrongType) {
    return NextResponse.json({
      ok: true,
      valid: false,
      code: 'WRONG_MEDIA_TYPE',
      message:
        kind === 'AUDIO'
          ? 'File Google Drive dapat diakses publik, tetapi bukan berkas audio yang didukung (gunakan MP3, WAV, OGG, M4A, atau WEBM).'
          : 'File Google Drive dapat diakses publik, tetapi bukan berkas gambar yang didukung (gunakan JPG, PNG, WEBP, GIF, atau SVG).',
    });
  }

  if (sawNotFound && !sawPrivate) {
    return NextResponse.json({
      ok: true,
      valid: false,
      code: 'NOT_FOUND',
      message:
        'File Google Drive tidak ditemukan atau telah dihapus. Pastikan tautan file sudah benar.',
    });
  }

  return NextResponse.json({
    ok: true,
    valid: false,
    code: 'PRIVATE_OR_RESTRICTED',
    message:
      'File Google Drive tidak dapat diakses publik (masih privat/terbatas). Buka file di Google Drive → klik "Bagikan" → ubah Akses Umum menjadi "Siapa saja yang memiliki link" (Pelihat/Viewer), lalu coba lagi.',
  });
}
