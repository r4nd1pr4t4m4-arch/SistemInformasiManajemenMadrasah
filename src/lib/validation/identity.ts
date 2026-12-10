import { z } from 'zod';

/** Hanya digit, maksimal 16 (NIK / No. KK). */
export const NIK_MAX = 16;
/** Hanya digit, maksimal 12 (No. HP / WhatsApp). */
export const PHONE_MAX = 12;
/** Panjang tepat NPK (13 digit angka murni). */
export const NPK_LENGTH = 13;
/** Panjang tepat PegID (14 digit angka murni). */
export const PEG_ID_LENGTH = 14;
/** Panjang tepat NUPTK (16 digit angka murni). */
export const NUPTK_LENGTH = 16;
/** Jeda perubahan Nama Lengkap (hari). */
export const NAME_CHANGE_COOLDOWN_DAYS = 30;

export function digitsOnly(value: string, max: number): string {
  return (value || '').replace(/\D/g, '').slice(0, max);
}

const optionalDigits = (max: number, label: string) =>
  z
    .string()
    .regex(new RegExp(`^\\d{0,${max}}$`), `${label} hanya boleh berisi angka (maksimal ${max} digit).`)
    .optional()
    .nullable();

const optionalExactDigits = (length: number, label: string) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed === '' ? null : trimmed;
      }
      return val;
    },
    z
      .string()
      .regex(new RegExp(`^\\d{${length}}$`), `${label} harus terdiri dari tepat ${length} digit angka.`)
      .nullable()
      .optional()
  );

export const nikSchema = optionalDigits(NIK_MAX, 'NIK');
export const kkSchema = optionalDigits(NIK_MAX, 'Nomor KK');
export const phoneSchema = optionalDigits(PHONE_MAX, 'Nomor HP');
export const npkSchema = optionalExactDigits(NPK_LENGTH, 'NPK');
export const pegIdSchema = optionalExactDigits(PEG_ID_LENGTH, 'PegID');
export const nuptkSchema = optionalExactDigits(NUPTK_LENGTH, 'NUPTK');

/**
 * Mengubah error constraint unik PostgreSQL (23505) pada teachers_staff menjadi pesan ramah pengguna.
 */
export function formatGtkDuplicateKeyError(
  err: { code?: string; message?: string; details?: string } | null | undefined
): string | null {
  if (!err || err.code !== '23505') return null;
  const combined = `${err.message || ''} ${err.details || ''}`.toLowerCase();
  if (combined.includes('npk')) return 'NPK sudah digunakan oleh GTK lain.';
  if (combined.includes('peg_id')) return 'PegID sudah digunakan oleh GTK lain.';
  if (combined.includes('nuptk')) return 'NUPTK sudah digunakan oleh GTK lain.';
  return null;
}

export const RELIGION_OPTIONS = [
  'Islam',
  'Kristen Katolik',
  'Kristen Protestan',
  'Hindu',
  'Buddha',
  'Konghucu',
] as const;

export const COUNT_OPTIONS_1_TO_12 = Array.from({ length: 12 }, (_, i) => String(i + 1));

export const thesisArticleUrlSchema = z
  .string()
  .trim()
  .refine((val) => !val || /^https?:\/\//i.test(val), {
    message: 'URL artikel ilmiah harus diawali http:// atau https://',
  })
  .optional()
  .nullable();

export function normalizeThesisKeywords(
  value: string | string[] | null | undefined
): string[] {
  const rawList = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(',')
      : [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of rawList) {
    const cleaned = item.trim().replace(/^#+/, '').trim();
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase());
    normalized.push(cleaned);
  }
  return normalized;
}
