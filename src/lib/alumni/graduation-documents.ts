import crypto from 'node:crypto';
import type { AppRole } from '@/types/database';

export const ALUMNI_GRADUATION_DOC_TYPES = [
  'SKL',
  'IJAZAH',
  'TRANSKRIP_NILAI',
] as const;

export type AlumniGraduationDocType = (typeof ALUMNI_GRADUATION_DOC_TYPES)[number];

export const ALUMNI_GRADUATION_DOC_LABELS: Record<AlumniGraduationDocType, string> = {
  SKL: 'Surat Keterangan Lulus (SKL)',
  IJAZAH: 'Ijazah Kelulusan',
  TRANSKRIP_NILAI: 'Transkrip Nilai',
};

export const ALUMNI_GRADUATION_DOC_SHORT_LABELS: Record<AlumniGraduationDocType, string> = {
  SKL: 'SKL',
  IJAZAH: 'Ijazah',
  TRANSKRIP_NILAI: 'Transkrip',
};

/**
 * Peran yang berwenang mengunggah, mengganti, menghapus dokumen kelulusan alumni,
 * serta mengatur izin akses dokumen per alumni / massal.
 */
export const ALUMNI_DOC_MANAGER_ROLES: readonly AppRole[] = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_TU',
  'STAF_TU',
] as const;

export const ALUMNI_PUBLIC_DOC_TOKEN_TTL_SECONDS = 15 * 60; // 15 menit

export const ALUMNI_ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);

export const ALUMNI_MAX_DOC_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB (standar dokumen siswa)

export function isAlumniGraduationDocType(value: string): value is AlumniGraduationDocType {
  return (ALUMNI_GRADUATION_DOC_TYPES as readonly string[]).includes(value);
}

/**
 * Normalisasi teks identitas (Nama Lengkap / Nama Ibu Kandung) untuk pencocokan
 * exact case-insensitive tanpa sensitivitas spasi berlebih.
 */
export function normalizeAlumniIdentityText(value: string | null | undefined): string {
  return String(value || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export interface AlumniPublicDocTokenPayload {
  studentId: string;
  exp: number;
  scope: 'alumni_grad_docs';
}

function getAlumniDocTokenSecret(): Buffer {
  const raw =
    process.env.ALUMNI_DOC_TOKEN_SECRET?.trim() ||
    process.env.CBT_SESSION_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    '';

  if (!raw || raw.length < 16) {
    throw new Error(
      'Secret token dokumen alumni belum tersedia di environment server.'
    );
  }

  return crypto
    .createHash('sha256')
    .update(`simms:alumni-grad-doc-token:v1:${raw}`)
    .digest();
}

export function signAlumniPublicDocToken(
  studentId: string,
  ttlSeconds = ALUMNI_PUBLIC_DOC_TOKEN_TTL_SECONDS
): { token: string; expiresAt: string } {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload: AlumniPublicDocTokenPayload = {
    studentId,
    exp,
    scope: 'alumni_grad_docs',
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAlumniDocTokenSecret())
    .update(body)
    .digest('base64url');

  return {
    token: `${body}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  };
}

export function verifyAlumniPublicDocToken(
  rawToken: string | null | undefined
): AlumniPublicDocTokenPayload | null {
  if (!rawToken) return null;
  const parts = rawToken.trim().split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getAlumniDocTokenSecret())
      .update(body)
      .digest('base64url');

    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const decoded = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as AlumniPublicDocTokenPayload;

    if (
      decoded?.scope !== 'alumni_grad_docs' ||
      typeof decoded?.studentId !== 'string' ||
      !decoded.studentId ||
      typeof decoded?.exp !== 'number' ||
      decoded.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }

    return decoded;
  } catch {
    return null;
  }
}
