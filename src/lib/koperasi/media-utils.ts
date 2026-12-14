export const MAX_KOPERASI_PRODUCT_IMAGES = 8;

export interface ProductLightboxSlideInput {
  name: string;
  categoryName?: string | null;
  priceLabel?: string | null;
  imageUrls: string[];
}

export interface KoperasiLightboxSlideLike {
  src: string;
  title: string;
  subtitle?: string;
  badge?: string;
  downloadFileName?: string;
}

/**
 * Menormalkan daftar key gambar produk dari kolom `image_keys` (JSONB)
 * dengan fallback ke kolom lama `image_key`, dedupe, dan batas maksimal 8 foto.
 */
export function normalizeProductImageKeys(
  rawImageKeys: unknown,
  legacyImageKey?: string | null
): string[] {
  const result: string[] = [];
  const seen = new Set<string>();

  const pushKey = (val: unknown) => {
    if (typeof val !== 'string') return;
    const trimmed = val.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    result.push(trimmed);
  };

  if (Array.isArray(rawImageKeys)) {
    for (const item of rawImageKeys) {
      pushKey(item);
      if (result.length >= MAX_KOPERASI_PRODUCT_IMAGES) break;
    }
  }

  if (result.length === 0 && legacyImageKey) {
    pushKey(legacyImageKey);
  }

  return result.slice(0, MAX_KOPERASI_PRODUCT_IMAGES);
}

/**
 * Mendeteksi apakah URL media merupakan dokumen PDF berdasarkan ekstensi path
 * (case-insensitive, mengabaikan query string dan hash).
 */
export function isPdfMediaUrl(rawUrl?: string | null): boolean {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase().startsWith('data:application/pdf')) return true;
  const withoutHash = trimmed.split('#')[0] || '';
  const withoutQuery = withoutHash.split('?')[0] || '';
  return /\.pdf$/i.test(withoutQuery);
}

/**
 * Membuat nama file unduhan yang bersih dari judul dan ekstensi asli URL / MIME.
 */
export function buildLightboxDownloadFileName(
  rawTitle: string,
  src: string,
  contentType?: string | null
): string {
  const slug =
    (rawTitle || 'gambar-koperasi')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'gambar-koperasi';

  const extFromMime = (() => {
    const ct = (contentType || '').toLowerCase();
    if (ct.includes('image/png')) return 'png';
    if (ct.includes('image/webp')) return 'webp';
    if (ct.includes('image/gif')) return 'gif';
    if (ct.includes('image/jpeg') || ct.includes('image/jpg')) return 'jpg';
    return '';
  })();

  if (extFromMime) return `${slug}.${extFromMime}`;

  const dataMatch = src.match(/^data:image\/(png|jpeg|jpg|webp|gif);/i);
  if (dataMatch) {
    const ext = dataMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : dataMatch[1].toLowerCase();
    return `${slug}.${ext}`;
  }

  const cleanPath = (src.split('#')[0] || '').split('?')[0] || '';
  const pathMatch = cleanPath.match(/\.(png|jpe?g|webp|gif)$/i);
  if (pathMatch) {
    const ext = pathMatch[1].toLowerCase() === 'jpeg' ? 'jpg' : pathMatch[1].toLowerCase();
    return `${slug}.${ext}`;
  }

  return `${slug}.jpg`;
}

/**
 * Menyusun array slide Lightbox khusus untuk satu produk (1 atau banyak foto).
 */
export function buildProductLightboxSlides(
  input: ProductLightboxSlideInput
): KoperasiLightboxSlideLike[] {
  const cleanUrls = input.imageUrls
    .map((u) => (u || '').trim())
    .filter((u, idx, arr) => Boolean(u) && arr.indexOf(u) === idx);

  const subtitleParts = [input.categoryName?.trim(), input.priceLabel?.trim()].filter(Boolean);
  const subtitle = subtitleParts.length > 0 ? subtitleParts.join(' • ') : undefined;

  return cleanUrls.map((src, idx) => ({
    src,
    title: input.name || 'Foto Produk',
    subtitle,
    downloadFileName:
      cleanUrls.length > 1 ? `${input.name || 'produk'}-foto-${idx + 1}` : input.name || 'produk',
  }));
}
