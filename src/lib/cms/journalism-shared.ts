export const SUBMISSION_CANCEL_WINDOW_MS = 15 * 60 * 1000;

export const STUDENT_ALLOWED_POST_CATEGORIES = [
  'BERITA',
  'ARTIKEL',
  'KARYA_SISWA',
] as const;

export const PRESET_CMS_TAGS = [
  'Liputan',
  'Prestasi',
  'Opini',
  'Buletin',
  'Kegiatan',
  'Sosok Alumni',
  'Keagamaan',
  'Literasi',
] as const;

export function canCancelSubmissionWithinWindow(
  submittedAt: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!submittedAt) return false;
  const parsed = Date.parse(submittedAt);
  if (Number.isNaN(parsed)) return false;
  const diff = nowMs - parsed;
  return diff >= 0 && diff < SUBMISSION_CANCEL_WINDOW_MS;
}

export function getRemainingCancelSeconds(
  submittedAt: string | null | undefined,
  nowMs: number = Date.now()
): number {
  if (!submittedAt) return 0;
  const parsed = Date.parse(submittedAt);
  if (Number.isNaN(parsed)) return 0;
  const remainingMs = SUBMISSION_CANCEL_WINDOW_MS - (nowMs - parsed);
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
}

export function normalizeCmsTags(rawTags?: string[] | null): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const tag of rawTags) {
    const clean = String(tag || '')
      .replace(/^#+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(clean);
    if (result.length >= 5) break;
  }
  return result;
}
