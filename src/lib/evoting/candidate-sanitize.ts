import { z } from 'zod';
import {
  prepareRichTextHtmlForEditor,
  sanitizeRichTextHtml,
  stripHtmlToPlainText,
} from '@/lib/security/rich-text';

/**
 * Validasi URL foto kandidat yang aman:
 * hanya izinkan string kosong, HTTPS, atau path internal aplikasi (/...) tanpa protocol-relative (//...).
 */
export const safeCandidatePhotoUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (v) =>
      v === '' ||
      v.startsWith('https://') ||
      (v.startsWith('/') && !v.startsWith('//')),
    'URL foto kandidat tidak valid (gunakan unggahan R2 atau HTTPS).'
  );

export const safeCandidateR2KeySchema = z
  .string()
  .trim()
  .max(512)
  .refine(
    (v) => v === '' || (v.startsWith('evoting-candidates/') && !v.includes('..') && !v.includes('\\')),
    'Key penyimpanan foto tidak valid'
  );

export function isOwnedCandidateR2Key(key: string): boolean {
  return key.startsWith('evoting-candidates/') && !key.includes('..') && !key.includes('\\');
}

/**
 * Menormalkan & mensanitasi input HTML kaya (Visi, Misi, Program Kerja, Info Tambahan)
 * serta memastikan HTML kosong (<p></p>) tersimpan sebagai string kosong ''.
 */
export function sanitizeCandidateRichField(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const prepared = prepareRichTextHtmlForEditor(trimmed, 'block');
  const clean = sanitizeRichTextHtml(prepared, 'block');
  return stripHtmlToPlainText(clean).trim() ? clean : '';
}
