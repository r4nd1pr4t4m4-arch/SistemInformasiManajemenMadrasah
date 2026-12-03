import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { getCurrentCbtStudent } from '@/lib/cbt/session';
import { getR2ObjectBuffer, isR2Configured } from '@/lib/storage/r2';
import {
  extractGoogleDriveFileId,
  PUBLIC_R2_MEDIA_PREFIXES,
} from '@/lib/storage/r2-url-helper';
import {
  enforceProxyRateLimit,
  extractR2KeyFromUrl,
  inferMimeType,
  isDisallowedHost,
  isSafeR2Key,
  normalizeMime,
} from '@/lib/storage/safe-file-proxy';

const ALLOWED_CBT_R2_PREFIXES = [
  'cbt-images/',
  'cbt-audio/',
  ...PUBLIC_R2_MEDIA_PREFIXES,
] as const;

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

const MAX_CBT_MEDIA_BYTES = 16 * 1024 * 1024; // 16 MB
const MAX_REDIRECTS = 5;

function detectMediaMimeFromBytes(buf: Buffer, fallbackHint?: string): string | null {
  if (buf.length < 4) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return 'image/png';
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
    return 'image/gif';
  }
  // WEBP (RIFF....WEBP)
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  // WAV (RIFF....WAVE)
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WAVE'
  ) {
    return 'audio/wav';
  }
  // OGG (OggS)
  if (buf.toString('ascii', 0, 4) === 'OggS') {
    return 'audio/ogg';
  }
  // MP3 (ID3 tag or MPEG sync word)
  if (
    buf.toString('ascii', 0, 3) === 'ID3' ||
    (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
  ) {
    return 'audio/mpeg';
  }
  // M4A / MP4 (....ftyp)
  if (buf.length >= 8 && buf.toString('ascii', 4, 8) === 'ftyp') {
    return fallbackHint === 'audio' ? 'audio/mp4' : 'image/avif';
  }
  // WEBM / MKV
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return 'audio/webm';
  }
  // FLAC
  if (buf.toString('ascii', 0, 4) === 'fLaC') {
    return 'audio/flac';
  }
  // SVG
  const headText = buf.toString('utf8', 0, Math.min(buf.length, 256)).trimStart();
  if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
    return 'image/svg+xml';
  }
  return null;
}

function buildStreamableMediaResponse(
  request: NextRequest,
  buffer: Buffer,
  mime: string,
  cacheControl = 'private, max-age=3600'
): NextResponse {
  if (buffer.byteLength > MAX_CBT_MEDIA_BYTES) {
    return NextResponse.json(
      { error: 'Ukuran berkas media melebihi batas yang diizinkan.' },
      { status: 413 }
    );
  }

  const normalizedMime = normalizeMime(mime);
  const isAudio = normalizedMime.startsWith('audio/');
  const baseHeaders: Record<string, string> = {
    'Content-Type': normalizedMime,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': cacheControl,
    'Content-Security-Policy': "sandbox; default-src 'none'",
  };

  if (isAudio) {
    const totalLength = buffer.byteLength;
    const rangeHeader = request.headers.get('range');
    baseHeaders['Accept-Ranges'] = 'bytes';

    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
      if (match) {
        const start = match[1] ? Number.parseInt(match[1], 10) : 0;
        const end = match[2]
          ? Math.min(Number.parseInt(match[2], 10), totalLength - 1)
          : totalLength - 1;
        if (
          Number.isFinite(start) &&
          Number.isFinite(end) &&
          start >= 0 &&
          start <= end &&
          end < totalLength
        ) {
          const chunk = buffer.subarray(start, end + 1);
          return new NextResponse(new Uint8Array(chunk), {
            status: 206,
            headers: {
              ...baseHeaders,
              'Content-Range': `bytes ${start}-${end}/${totalLength}`,
              'Content-Length': String(chunk.byteLength),
            },
          });
        }
        return new NextResponse(null, {
          status: 416,
          headers: { 'Content-Range': `bytes */${totalLength}` },
        });
      }
    }

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(totalLength),
      },
    });
  }

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Length': String(buffer.byteLength),
    },
  });
}

async function fetchExternalWithSafeRedirects(
  targetUrl: string
): Promise<{ buffer: Buffer; contentType: string; finalUrl: string } | null> {
  let currentUrl = targetUrl;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(currentUrl);
    } catch {
      return null;
    }

    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      isDisallowedHost(parsed.hostname)
    ) {
      return null;
    }

    const res = await fetch(currentUrl, {
      redirect: 'manual',
      signal: AbortSignal.timeout(12_000),
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; SIMMS-CBT-MediaProxy/1.0)',
        Accept: 'image/*,audio/*,*/*;q=0.8',
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) return null;
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    if (!res.ok) return null;

    const declaredLen = Number(res.headers.get('content-length') || 0);
    if (declaredLen > MAX_CBT_MEDIA_BYTES) return null;

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > MAX_CBT_MEDIA_BYTES) {
      return null;
    }

    return {
      buffer: Buffer.from(arrayBuf),
      contentType: normalizeMime(res.headers.get('content-type')),
      finalUrl: currentUrl,
    };
  }

  return null;
}

export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceProxyRateLimit(request, 'cbt-media-proxy', {
    ttlSeconds: 60,
    maxRequests: 300,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  // Wajib terautentikasi sebagai pengguna Portal (guru/admin/siswa) ATAU peserta ujian CBT aktif
  const [portalSession, cbtStudent] = await Promise.all([
    getCurrentUserWithRoles().catch(() => null),
    getCurrentCbtStudent().catch(() => null),
  ]);
  if (!portalSession && !cbtStudent) {
    return NextResponse.json(
      { error: 'Sesi tidak valid. Silakan masuk terlebih dahulu.' },
      { status: 401 }
    );
  }

  const rawKey = request.nextUrl.searchParams.get('key')?.trim() || '';
  const rawUrl = request.nextUrl.searchParams.get('url')?.trim() || '';
  const kind = (request.nextUrl.searchParams.get('kind') || '').toLowerCase();

  // Mode 1: Ambil langsung dari Cloudflare R2 via object key
  const r2KeyFromParam =
    rawKey && isSafeR2Key(rawKey, ALLOWED_CBT_R2_PREFIXES) ? rawKey : null;
  const r2KeyFromUrl =
    !r2KeyFromParam && rawUrl
      ? extractR2KeyFromUrl(rawUrl, ALLOWED_CBT_R2_PREFIXES)
      : null;
  const resolvedR2Key = r2KeyFromParam || r2KeyFromUrl;

  if (resolvedR2Key) {
    if (!isR2Configured()) {
      return NextResponse.json(
        { error: 'Penyimpanan Cloudflare R2 belum dikonfigurasi.' },
        { status: 503 }
      );
    }

    try {
      const bytes = await getR2ObjectBuffer(resolvedR2Key);
      const buffer = Buffer.from(bytes);
      const inferred = normalizeMime(inferMimeType(resolvedR2Key));
      const sniffed = detectMediaMimeFromBytes(
        buffer,
        resolvedR2Key.startsWith('cbt-audio/') ? 'audio' : 'image'
      );
      const mime =
        ALLOWED_IMAGE_MIMES.has(inferred) || ALLOWED_AUDIO_MIMES.has(inferred)
          ? inferred
          : sniffed || inferred;

      if (!ALLOWED_IMAGE_MIMES.has(mime) && !ALLOWED_AUDIO_MIMES.has(mime)) {
        return NextResponse.json({ error: 'Format media CBT tidak diizinkan.' }, { status: 400 });
      }

      return buildStreamableMediaResponse(request, buffer, mime);
    } catch {
      return NextResponse.json({ error: 'Berkas media R2 tidak ditemukan.' }, { status: 404 });
    }
  }

  // Mode 2: Proxy URL eksternal — HANYA Google Drive yang diizinkan
  if (!rawUrl) {
    return NextResponse.json({ error: 'Parameter key atau url wajib diisi.' }, { status: 400 });
  }

  const driveId = extractGoogleDriveFileId(rawUrl);
  if (!driveId) {
    return NextResponse.json(
      {
        error:
          'URL eksternal hanya mendukung tautan Google Drive (drive.google.com) atau berkas Cloudflare R2.',
      },
      { status: 400 }
    );
  }

  const candidateUrls: string[] = [];
  if (kind === 'audio') {
    candidateUrls.push(
      `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`,
      `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}&confirm=t`
    );
  } else {
    candidateUrls.push(
      `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w1600`,
      `https://lh3.googleusercontent.com/d/${encodeURIComponent(driveId)}=w1600`,
      `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`
    );
  }

  for (const candidate of candidateUrls) {
    try {
      const fetched = await fetchExternalWithSafeRedirects(candidate);
      if (!fetched) continue;

      const sniffed = detectMediaMimeFromBytes(fetched.buffer, kind || undefined);
      const inferred = normalizeMime(inferMimeType(fetched.finalUrl));
      let finalMime = fetched.contentType;

      // Jangan pernah layani halaman HTML (mis. halaman login/viewer Google Drive) sebagai media
      if (finalMime.startsWith('text/html') || finalMime.startsWith('application/xhtml')) {
        continue;
      }

      if (!ALLOWED_IMAGE_MIMES.has(finalMime) && !ALLOWED_AUDIO_MIMES.has(finalMime)) {
        if (sniffed && (ALLOWED_IMAGE_MIMES.has(sniffed) || ALLOWED_AUDIO_MIMES.has(sniffed))) {
          finalMime = sniffed;
        } else if (ALLOWED_IMAGE_MIMES.has(inferred) || ALLOWED_AUDIO_MIMES.has(inferred)) {
          finalMime = inferred;
        } else {
          continue;
        }
      }

      if (kind === 'audio' && !ALLOWED_AUDIO_MIMES.has(finalMime)) {
        continue;
      }
      if (kind === 'image' && !ALLOWED_IMAGE_MIMES.has(finalMime)) {
        continue;
      }

      return buildStreamableMediaResponse(
        request,
        fetched.buffer,
        finalMime,
        'private, max-age=1800'
      );
    } catch {
      continue;
    }
  }

  return NextResponse.json(
    {
      error:
        'Media tidak dapat dimuat dari sumber eksternal. Pastikan tautan dapat diakses publik (Untuk Google Drive, ubah akses menjadi "Siapa saja yang memiliki link").',
    },
    { status: 502 }
  );
}
