const SAFE_DATA_IMAGE_REGEX =
  /^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,/i;

/**
 * Validates image sources used in public UI components, allowing local relative paths,
 * safe base64 image data URIs, and http(s) URLs while rejecting protocol-relative or script URIs.
 */
export function toSafeImageSrc(rawUrl?: string | null): string | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  if (
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    SAFE_DATA_IMAGE_REGEX.test(trimmed)
  ) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}
