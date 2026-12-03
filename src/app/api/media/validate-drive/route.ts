import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import {
  extractGoogleDriveFileId,
  isAllowedMediaSourceUrl,
  normalizeSafeImageUrl,
} from '@/lib/storage/r2-url-helper';
import {
  enforceProxyRateLimit,
  inferMimeType,
  isDisallowedHost,
  normalizeMime,
} from '@/lib/storage/safe-file-proxy';
import {
  extractFilenameFromContentDisposition,
  isMimeAllowedForProfile,
  MEDIA_MIME_RULES,
  resolveDetectedMediaMime,
  resolveMimeProfile,
  type MediaMimeProfile,
} from '@/lib/storage/media-mime';

const MAX_REDIRECTS = 5;

type DriveProbeResult =
  | { status: 'OK'; mimeType: string; fileName: string | null }
  | { status: 'PRIVATE' }
  | { status: 'NOT_FOUND' }
  | { status: 'GOOGLE_NATIVE_DOC' }
  | { status: 'ERROR' };

async function probeOriginalDriveFile(url: string): Promise<DriveProbeResult> {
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
        'User-Agent': 'Mozilla/5.0 (compatible; SIMMS-DriveMimeValidator/2.0)',
        Range: 'bytes=0-4095',
        Accept: '*/*',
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

    const headerContentType = normalizeMime(res.headers.get('content-type'));
    const fileName = extractFilenameFromContentDisposition(
      res.headers.get('content-disposition')
    );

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

    if (headerContentType.startsWith('text/html') || headerContentType.startsWith('application/xhtml')) {
      const snippet = sample.toString('utf8', 0, Math.min(sample.length, 2048)).toLowerCase();
      if (
        snippet.includes('servicelogin') ||
        snippet.includes('accounts.google.com') ||
        snippet.includes('request access') ||
        snippet.includes('minta akses') ||
        snippet.includes('you need access')
      ) {
        return { status: 'PRIVATE' };
      }
      if (
        snippet.includes('docs.google.com') ||
        snippet.includes('drive-viewer') ||
        snippet.includes('google docs') ||
        snippet.includes('google sheets')
      ) {
        return { status: 'GOOGLE_NATIVE_DOC' };
      }
      return { status: 'PRIVATE' };
    }

    const detectedMime = resolveDetectedMediaMime({
      sampleBytes: sample,
      headerContentType,
      fileName,
    });

    return { status: 'OK', mimeType: detectedMime, fileName };
  }

  return { status: 'ERROR' };
}

export async function POST(request: NextRequest) {
  const rateLimitResponse = await enforceProxyRateLimit(request, 'drive-validate', {
    ttlSeconds: 60,
    maxRequests: 120,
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

  let body: { url?: string; kind?: string; profile?: string };
  try {
    body = (await request.json()) as { url?: string; kind?: string; profile?: string };
  } catch {
    return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 });
  }

  const rawUrl = String(body.url || '').trim();
  const profile: MediaMimeProfile = resolveMimeProfile(body.profile || body.kind);
  const rule = MEDIA_MIME_RULES[profile];

  if (!rawUrl) {
    return NextResponse.json({
      ok: true,
      valid: false,
      code: 'NOT_GOOGLE_DRIVE',
      expectedLabel: rule.label,
      message: 'URL media tidak boleh kosong.',
    });
  }

  const driveId = extractGoogleDriveFileId(rawUrl);

  // Jika bukan Google Drive, cek apakah R2 / path internal yang diizinkan
  if (!driveId) {
    if (isAllowedMediaSourceUrl(rawUrl)) {
      const inferred = normalizeMime(inferMimeType(rawUrl));
      return NextResponse.json({
        ok: true,
        valid: true,
        source: 'R2',
        mimeType: inferred !== 'application/octet-stream' ? inferred : undefined,
        expectedLabel: rule.label,
        message: 'Media Cloudflare R2 / internal valid dan siap digunakan.',
        normalizedUrl: rawUrl,
      });
    }
    return NextResponse.json({
      ok: true,
      valid: false,
      code: 'NOT_GOOGLE_DRIVE',
      expectedLabel: rule.label,
      message:
        'URL eksternal hanya mendukung tautan Google Drive (drive.google.com/file/d/...) atau unggahan Cloudflare R2.',
    });
  }

  // Selalu inspeksi stream berkas ASLI terlebih dahulu (bukan /thumbnail)
  // agar file PDF/DOCX/MP4 di Google Drive tidak salah lolos sebagai gambar.
  const originalCandidates = [
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(driveId)}&export=download&confirm=t`,
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}&confirm=t`,
  ];

  let sawPrivate = false;
  let sawNotFound = false;
  let sawNativeDoc = false;

  for (const candidate of originalCandidates) {
    try {
      const result = await probeOriginalDriveFile(candidate);
      if (result.status === 'OK') {
        const { mimeType, fileName } = result;
        const fileHint = fileName ? ` ("${fileName}")` : '';

        if (!isMimeAllowedForProfile(mimeType, profile)) {
          return NextResponse.json({
            ok: true,
            valid: false,
            source: 'GOOGLE_DRIVE',
            fileId: driveId,
            mimeType,
            fileName: fileName || undefined,
            expectedLabel: rule.label,
            code: 'WRONG_MEDIA_TYPE',
            message: `Berkas Google Drive terdeteksi bertipe ${mimeType}${fileHint}, sedangkan kolom ini hanya menerima ${rule.label}.`,
          });
        }

        const isImageProfile = profile === 'CBT_IMAGE' || profile === 'CMS_IMAGE';
        return NextResponse.json({
          ok: true,
          valid: true,
          source: 'GOOGLE_DRIVE',
          fileId: driveId,
          mimeType,
          fileName: fileName || undefined,
          expectedLabel: rule.label,
          normalizedUrl: isImageProfile ? normalizeSafeImageUrl(rawUrl, 1600) || rawUrl : rawUrl,
          message: `Valid & publik — ${mimeType}${fileHint}`,
        });
      }

      if (result.status === 'PRIVATE') sawPrivate = true;
      else if (result.status === 'NOT_FOUND') sawNotFound = true;
      else if (result.status === 'GOOGLE_NATIVE_DOC') sawNativeDoc = true;
    } catch {
      continue;
    }
  }

  if (sawNativeDoc) {
    return NextResponse.json({
      ok: true,
      valid: false,
      expectedLabel: rule.label,
      code: 'WRONG_MEDIA_TYPE',
      message: `Tautan mengarah ke dokumen Google Docs/Sheets/Slides (bukan file media langsung). Unggah file ${rule.label} langsung ke Google Drive atau Cloudflare R2.`,
    });
  }

  if (sawNotFound && !sawPrivate) {
    return NextResponse.json({
      ok: true,
      valid: false,
      expectedLabel: rule.label,
      code: 'NOT_FOUND',
      message:
        'File Google Drive tidak ditemukan atau telah dihapus. Pastikan tautan file sudah benar.',
    });
  }

  return NextResponse.json({
    ok: true,
    valid: false,
    expectedLabel: rule.label,
    code: 'PRIVATE_OR_RESTRICTED',
    message:
      'File Google Drive tidak dapat diakses publik (masih privat/terbatas). Buka file di Google Drive → klik "Bagikan" → ubah Akses Umum menjadi "Siapa saja yang memiliki link" (Pelihat/Viewer), lalu coba lagi.',
  });
}
