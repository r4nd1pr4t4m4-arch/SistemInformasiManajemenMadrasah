const EXT_MIME_MAP: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogg: 'video/ogg',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
};

function normalizeMime(rawMime?: string | null): string {
  const cleaned = (rawMime || '').split(';')[0]?.trim().toLowerCase() || '';
  if (cleaned === 'image/jpg') return 'image/jpeg';
  return cleaned;
}

function inferMimeFromFilename(fileName: string): string {
  const clean = fileName.split('?')[0] || '';
  const ext = clean.split('.').pop()?.toLowerCase() || '';
  return EXT_MIME_MAP[ext] || 'application/octet-stream';
}

export type MediaMimeProfile =
  | 'CBT_IMAGE'
  | 'CBT_AUDIO'
  | 'CMS_IMAGE'
  | 'CMS_VIDEO'
  | 'DOCUMENT_PDF';

export interface MediaMimeRule {
  profile: MediaMimeProfile;
  allowedMimes: ReadonlySet<string>;
  label: string;
}

export const MEDIA_MIME_RULES: Record<MediaMimeProfile, MediaMimeRule> = {
  CBT_IMAGE: {
    profile: 'CBT_IMAGE',
    allowedMimes: new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'image/svg+xml',
    ]),
    label: 'gambar (JPG, PNG, WEBP, GIF, SVG)',
  },
  CBT_AUDIO: {
    profile: 'CBT_AUDIO',
    allowedMimes: new Set([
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
    ]),
    label: 'audio (MP3, WAV, OGG, M4A, WEBM)',
  },
  CMS_IMAGE: {
    profile: 'CMS_IMAGE',
    allowedMimes: new Set([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
    ]),
    label: 'gambar publik (JPG, PNG, WEBP, GIF)',
  },
  CMS_VIDEO: {
    profile: 'CMS_VIDEO',
    allowedMimes: new Set([
      'video/mp4',
      'video/webm',
      'video/ogg',
      'video/quicktime',
    ]),
    label: 'video (MP4, WEBM, OGG, MOV)',
  },
  DOCUMENT_PDF: {
    profile: 'DOCUMENT_PDF',
    allowedMimes: new Set(['application/pdf']),
    label: 'dokumen PDF (.pdf)',
  },
};

export function resolveMimeProfile(rawKind?: string | null): MediaMimeProfile {
  const upper = String(rawKind || 'CBT_IMAGE').trim().toUpperCase();
  if (upper === 'CBT_AUDIO' || upper === 'AUDIO') return 'CBT_AUDIO';
  if (upper === 'CMS_IMAGE') return 'CMS_IMAGE';
  if (upper === 'CMS_VIDEO' || upper === 'VIDEO') return 'CMS_VIDEO';
  if (upper === 'DOCUMENT_PDF' || upper === 'PDF') return 'DOCUMENT_PDF';
  return 'CBT_IMAGE';
}

export function extractFilenameFromContentDisposition(headerValue?: string | null): string | null {
  if (!headerValue) return null;
  // RFC 5987: filename*=UTF-8''encoded-name.ext
  const extMatch = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(headerValue);
  if (extMatch?.[1]) {
    try {
      return decodeURIComponent(extMatch[1].trim().replace(/^"|"$/g, ''));
    } catch {
      return extMatch[1].trim().replace(/^"|"$/g, '');
    }
  }
  const stdMatch = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i.exec(headerValue);
  const found = (stdMatch?.[1] || stdMatch?.[2] || '').trim();
  return found || null;
}

/**
 * Mendeteksi MIME type asli dari signature biner (magic bytes) 4 KB pertama berkas.
 * Mampu membedakan gambar, audio, video, PDF, dan arsip ZIP/DOCX/XLSX secara akurat.
 */
export function detectTrueMimeFromBytes(
  buf: Uint8Array,
  options?: { fileName?: string | null; headerMime?: string | null }
): string | null {
  if (!buf || buf.length < 4) return null;
  const b = Buffer.from(buf);
  const ext = (options?.fileName || '').split('.').pop()?.toLowerCase() || '';
  const headerMime = normalizeMime(options?.headerMime);

  // PDF: %PDF-
  if (b.length >= 5 && b.toString('ascii', 0, 5) === '%PDF-') {
    return 'application/pdf';
  }
  // PNG
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return 'image/png';
  }
  // JPEG
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) {
    return 'image/gif';
  }
  // WEBP / WAV (RIFF....)
  if (b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF') {
    const fourcc = b.toString('ascii', 8, 12);
    if (fourcc === 'WEBP') return 'image/webp';
    if (fourcc === 'WAVE') return 'audio/wav';
  }
  // ZIP / DOCX / XLSX / PPTX (PK\x03\x04)
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (ext === 'pptx') return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    return 'application/zip';
  }
  // OGG (audio/ogg vs video/ogg)
  if (b.toString('ascii', 0, 4) === 'OggS') {
    if (ext === 'ogv' || headerMime === 'video/ogg') return 'video/ogg';
    return 'audio/ogg';
  }
  // MP3 (ID3 tag atau frame sync MPEG)
  if (
    b.toString('ascii', 0, 3) === 'ID3' ||
    (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0)
  ) {
    return 'audio/mpeg';
  }
  // ISO Base Media File Format (....ftyp): M4A vs MP4 vs MOV vs AVIF
  if (b.length >= 12 && b.toString('ascii', 4, 8) === 'ftyp') {
    const brand = b.toString('ascii', 8, 12).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (brand === 'qt  ' || ext === 'mov') return 'video/quicktime';
    if (brand === 'm4a ' || ext === 'm4a' || headerMime === 'audio/mp4' || headerMime === 'audio/x-m4a') {
      return 'audio/mp4';
    }
    return 'video/mp4';
  }
  // EBML / WebM (audio/webm vs video/webm)
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) {
    if (headerMime === 'video/webm') return 'video/webm';
    if (headerMime === 'audio/webm' || ext === 'weba') return 'audio/webm';
    // Cek string "webm" dan trek audio/video dari header; default ke video/webm kecuali header/ext audio
    return headerMime.startsWith('audio/') ? 'audio/webm' : 'video/webm';
  }
  // FLAC
  if (b.toString('ascii', 0, 4) === 'fLaC') {
    return 'audio/flac';
  }
  // SVG
  const headText = b.toString('utf8', 0, Math.min(b.length, 320)).trimStart();
  if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
    return 'image/svg+xml';
  }

  return null;
}

/**
 * Menggabungkan inspeksi 3 lapis (magic bytes -> header Content-Type -> ekstensi Content-Disposition)
 * untuk menentukan MIME type final yang paling akurat.
 */
export function resolveDetectedMediaMime(params: {
  sampleBytes: Uint8Array;
  headerContentType?: string | null;
  fileName?: string | null;
}): string {
  const headerMime = normalizeMime(params.headerContentType);
  const magicMime = detectTrueMimeFromBytes(params.sampleBytes, {
    fileName: params.fileName,
    headerMime,
  });

  // Magic bytes memiliki prioritas tertinggi (mencegah spoofing & application/octet-stream)
  if (magicMime) {
    // Khusus WEBM: jika magic mengembalikan video/webm tetapi headerContentType jelas audio/webm, hormati audio/webm
    if (magicMime === 'video/webm' && headerMime === 'audio/webm') return 'audio/webm';
    return magicMime;
  }

  if (headerMime && headerMime !== 'application/octet-stream' && headerMime !== 'binary/octet-stream') {
    return headerMime;
  }

  if (params.fileName) {
    const inferred = normalizeMime(inferMimeFromFilename(params.fileName));
    if (inferred && inferred !== 'application/octet-stream') return inferred;
  }

  return headerMime || 'application/octet-stream';
}

export function isMimeAllowedForProfile(mime: string, profile: MediaMimeProfile): boolean {
  const normalized = normalizeMime(mime);
  const rule = MEDIA_MIME_RULES[profile];
  if (rule.allowedMimes.has(normalized)) return true;
  // Izinkan webm pada CBT_AUDIO jika magic bytes terdeteksi video/webm untuk rekaman audio .webm
  if (profile === 'CBT_AUDIO' && normalized === 'video/webm') return true;
  return false;
}
