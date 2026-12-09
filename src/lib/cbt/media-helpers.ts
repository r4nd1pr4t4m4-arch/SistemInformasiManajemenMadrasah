export interface CbtMediaAssetRow {
  id: string;
  asset_type: 'IMAGE' | 'AUDIO';
  title: string;
  file_url: string;
  public_url?: string;
  mime_type: string;
  file_size: number;
  uploaded_by?: string | null;
  uploaded_by_name: string | null;
  created_at: string;
}

export const CBT_MEDIA_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const CBT_MEDIA_MAX_AUDIO_BYTES = 15 * 1024 * 1024;
export const CBT_MEDIA_MAX_BATCH_FILES = 20;

const CLIENT_IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'svg']);
const CLIENT_AUDIO_EXTS = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'mp4', 'webm']);

export function formatMediaBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function canDeleteMediaAsset(
  asset: { uploaded_by?: string | null },
  currentUserId: string | null | undefined,
  isAdmin: boolean
): boolean {
  if (isAdmin) return true;
  if (!currentUserId) return false;
  return asset.uploaded_by === currentUserId;
}

/**
 * Menolak SVG yang berpotensi mengandung skrip aktif, event handler inline,
 * foreignObject HTML, atau skema berbahaya (`javascript:` / `data:text/html`).
 */
export function isUnsafeSvgContent(svgText: string): boolean {
  const lower = svgText.toLowerCase();
  if (/<script\b/i.test(lower)) return true;
  if (/<\s*foreignobject\b/i.test(lower)) return true;
  if (/javascript\s*:/i.test(lower)) return true;
  if (/data\s*:\s*text\/html/i.test(lower)) return true;
  if (/\son[a-z]+\s*=/i.test(lower)) return true;
  return false;
}

export function validateClientMediaFile(
  file: { name: string; type: string; size: number },
  expectedKind: 'IMAGE' | 'AUDIO'
): string | null {
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return `Berkas "${file.name}" kosong (0 B).`;
  }

  const maxBytes =
    expectedKind === 'IMAGE' ? CBT_MEDIA_MAX_IMAGE_BYTES : CBT_MEDIA_MAX_AUDIO_BYTES;
  const maxLabel = expectedKind === 'IMAGE' ? '5 MB' : '15 MB';
  if (file.size > maxBytes) {
    return `Ukuran berkas "${file.name}" melebihi batas maksimal (${maxLabel}).`;
  }

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = (file.type || '').split(';')[0]?.trim().toLowerCase() || '';

  if (expectedKind === 'IMAGE') {
    const okMime = mime.startsWith('image/') && !mime.includes('tiff');
    const okExt = CLIENT_IMAGE_EXTS.has(ext);
    if (!okMime && !okExt) {
      return `Format berkas "${file.name}" bukan gambar yang didukung (JPG, PNG, WEBP, GIF, SVG).`;
    }
    return null;
  }

  const okAudioMime = mime.startsWith('audio/') || mime === 'video/webm' || mime === 'video/mp4';
  const okAudioExt = CLIENT_AUDIO_EXTS.has(ext);
  if (!okAudioMime && !okAudioExt) {
    return `Format berkas "${file.name}" bukan audio yang didukung (MP3, WAV, OGG, M4A, WEBM).`;
  }
  return null;
}

export function filterMediaAssetsByScope(
  assets: readonly CbtMediaAssetRow[],
  scope: 'ALL' | 'MINE',
  currentUserId: string | null | undefined
): CbtMediaAssetRow[] {
  if (scope === 'ALL') return [...assets];
  if (!currentUserId) return [];
  return assets.filter((a) => a.uploaded_by === currentUserId);
}

export function computeMediaFolderStats(
  assets: readonly CbtMediaAssetRow[],
  currentUserId: string | null | undefined
): { totalCount: number; totalBytes: number; ownedCount: number } {
  let totalBytes = 0;
  let ownedCount = 0;
  for (const a of assets) {
    if (Number.isFinite(a.file_size) && a.file_size > 0) {
      totalBytes += a.file_size;
    }
    if (currentUserId && a.uploaded_by === currentUserId) {
      ownedCount += 1;
    }
  }
  return {
    totalCount: assets.length,
    totalBytes,
    ownedCount,
  };
}
