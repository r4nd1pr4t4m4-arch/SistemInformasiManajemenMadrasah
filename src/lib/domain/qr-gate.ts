import { PERMISSIONS } from '@/lib/auth/rbac';
import { extractVerificationParams } from '@/lib/verification/document-verify';
import type { AppRole } from '@/types/database';

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const SAFE_GATE_REF_RE = /^[A-Za-z0-9._:@/\- ]{2,120}$/;

const ADMIN_CONFIRM_ROLE_SET = new Set<AppRole>(PERMISSIONS.ADMIN_CONFIRM);

export interface NormalizedGateRef {
  valid: boolean;
  cleanRef: string;
  compactRef: string;
  isUuid: boolean;
  typeHint?: string;
}

/**
 * Menormalkan kode QR / nomor induk dari scanner kamera maupun USB scanner.
 * Mendukung URL `/verifikasi?ref=...&type=...`, payload legacy `SIMMS:...`, maupun NIP/NPK/PegID/NUPTK/NIS/NISN mentah.
 */
export function normalizeGateRef(rawCode: string): NormalizedGateRef {
  const { ref, type } = extractVerificationParams(rawCode);
  const cleanRef = ref.replace(/\s+/g, ' ').trim();
  if (!cleanRef || !SAFE_GATE_REF_RE.test(cleanRef)) {
    return {
      valid: false,
      cleanRef,
      compactRef: cleanRef.replace(/\s+/g, ''),
      isUuid: false,
      typeHint: type ? type.toUpperCase() : undefined,
    };
  }

  return {
    valid: true,
    cleanRef,
    compactRef: cleanRef.replace(/\s+/g, ''),
    isUuid: UUID_RE.test(cleanRef),
    typeHint: type ? type.toUpperCase() : undefined,
  };
}

/**
 * Memetakan peran petugas scanner ke constraint `confirmed_by_role` pada tabel `teacher_attendances`.
 */
export function resolveGateConfirmedByRole(roles: readonly AppRole[]): 'ADMIN' | 'GURU_PIKET' {
  for (const role of roles) {
    if (ADMIN_CONFIRM_ROLE_SET.has(role)) {
      return 'ADMIN';
    }
  }
  return 'GURU_PIKET';
}

/**
 * Menggabungkan catatan kehadiran secara idempoten agar tidak terjadi duplikasi teks.
 */
export function buildGateAttendanceNotes(
  existingNotes: string | null | undefined,
  addition: string
): string {
  const trimmedAddition = addition.trim();
  const base = existingNotes?.trim() || '';
  if (!base) return trimmedAddition;
  if (!trimmedAddition || base.includes(trimmedAddition)) return base;
  return `${base} | ${trimmedAddition}`;
}
