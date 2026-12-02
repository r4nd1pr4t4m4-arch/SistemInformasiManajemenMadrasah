import type { AppRole } from '@/types/database';

export type TteSignatoryScope = 'KEPALA_LEMBAGA' | 'KEPALA_TU' | 'PEJABAT_LAIN';

export type TteStatus = 'PENDING_APPROVAL' | 'SIGNED' | 'REJECTED' | 'REVOKED';

export type TteApprovalMethod = 'PASSWORD' | 'OTP' | 'MFA' | 'PASSPHRASE';

export type TteActivityAction =
  | 'REQUEST_CREATED'
  | 'STAMP_UPDATED'
  | 'SIGNER_APPROVED'
  | 'APPROVED_AND_SIGNED'
  | 'REJECTED'
  | 'REVOKED'
  | 'VISIBILITY_UPDATED'
  | 'PASSPHRASE_UPDATED'
  | 'APPROVAL_VERIFY_FAILED'
  | 'SIGNED_PDF_DOWNLOADED'
  | 'PUBLIC_PDF_DOWNLOADED';

export type TteFooterMode = 'STAMPED_PAGES' | 'ALL_PAGES';

export type TteSignerStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface TteSignerInput {
  signatoryScope: TteSignatoryScope;
  signatoryTeacherId?: string | null;
  signatoryName: string;
  signatoryTitle: string;
  signatoryNip?: string | null;
}

export interface TteStampPlacement {
  id: string;
  /** Indeks pejabat penandatangan (0-based) pada daftar penandatangan dokumen */
  signerIndex?: number;
  /** Nomor halaman 1-based tempat stempel TTE ditempatkan */
  pageNumber: number;
  /** Posisi horizontal kiri dalam persen (0-100) dari lebar halaman */
  xPct: number;
  /** Posisi vertikal atas dalam persen (0-100) dari tinggi halaman */
  yPct: number;
  /** Lebar blok stempel dalam persen (18-70) dari lebar halaman */
  widthPct: number;
  /** Tinggi blok stempel dalam persen (8-36) dari tinggi halaman */
  heightPct: number;
}

export interface TteStampConfig {
  /** Nomor halaman 1-based (disinkronkan dengan placements[0] untuk kompatibilitas mundur) */
  pageNumber: number;
  /** Posisi horizontal kiri dalam persen (0-100) dari lebar halaman */
  xPct: number;
  /** Posisi vertikal atas dalam persen (0-100) dari tinggi halaman */
  yPct: number;
  /** Lebar blok stempel dalam persen (18-70) dari lebar halaman */
  widthPct: number;
  /** Tinggi blok stempel dalam persen (8-36) dari tinggi halaman */
  heightPct: number;
  /** Tampilkan catatan kaki verifikasi di margin bawah halaman */
  showFooter: boolean;
  /** Mode catatan kaki: hanya di halaman berstempel atau di semua halaman */
  footerMode?: TteFooterMode;
  /** URL halaman verifikasi kustom (default: https://sim-m.vercel.app/verifikasi) */
  verificationBaseUrl?: string;
  /** Tampilkan logo lembaga di tengah QR Code */
  showLogo: boolean;
  /** Daftar seluruh titik penempatan stempel TTE (mendukung multi-titik & multi-halaman) */
  placements?: TteStampPlacement[];
}

export const MAX_TTE_PLACEMENTS = 25;
export const DEFAULT_TTE_VERIFICATION_BASE_URL = 'https://sim-m.vercel.app/verifikasi';

export function normalizeTteVerificationBaseUrl(raw?: string | null): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return DEFAULT_TTE_VERIFICATION_BASE_URL;
  const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const withoutTrailingSlash = withProto.replace(/\/+$/, '');
  try {
    const parsed = new URL(withoutTrailingSlash);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');
    if (!cleanPath || cleanPath === '/') {
      return `${parsed.origin}/verifikasi`;
    }
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return DEFAULT_TTE_VERIFICATION_BASE_URL;
  }
}

export function buildTteVerificationLink(
  referenceCode: string,
  baseUrl?: string | null
): string {
  const normalizedBase = normalizeTteVerificationBaseUrl(baseUrl);
  const query = new URLSearchParams({
    type: 'TTE',
    ref: referenceCode.trim(),
  });
  return `${normalizedBase}?${query.toString()}`;
}

export const DEFAULT_TTE_STAMP_CONFIG: TteStampConfig = {
  pageNumber: 1,
  xPct: 54,
  yPct: 72,
  widthPct: 38,
  heightPct: 12,
  showFooter: true,
  footerMode: 'STAMPED_PAGES',
  verificationBaseUrl: DEFAULT_TTE_VERIFICATION_BASE_URL,
  showLogo: true,
  placements: [
    {
      id: 'stamp-1',
      pageNumber: 1,
      xPct: 54,
      yPct: 72,
      widthPct: 38,
      heightPct: 12,
    },
  ],
};

const TTE_REQUESTER_ROLES: ReadonlySet<AppRole> = new Set([
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'KEPALA_TU',
  'STAF_TU',
]);

const TTE_APPROVER_ROLES: ReadonlySet<AppRole> = new Set([
  'SUPERADMIN',
  'KEPALA_LEMBAGA',
  'KEPALA_TU',
]);

export function canUserRequestTte(roles: readonly AppRole[]): boolean {
  return roles.some((role) => TTE_REQUESTER_ROLES.has(role));
}

export function canUserManageTtePassphrase(roles: readonly AppRole[]): boolean {
  return roles.some((role) => TTE_APPROVER_ROLES.has(role));
}

/**
 * Aturan Persetujuan / Penolakan TTE:
 * - SUPERADMIN: akses penuh untuk semua jenis penandatangan.
 * - KEPALA_LEMBAGA: hanya boleh disetujui oleh SUPERADMIN atau KEPALA_LEMBAGA (KEPALA_TU tidak bisa).
 * - KEPALA_TU: hanya boleh disetujui oleh SUPERADMIN atau KEPALA_TU (KEPALA_LEMBAGA tidak bisa).
 * - PEJABAT_LAIN: boleh disetujui oleh SUPERADMIN, KEPALA_LEMBAGA, atau KEPALA_TU.
 */
export function canUserApproveTte(
  roles: readonly AppRole[],
  scope: TteSignatoryScope
): boolean {
  if (roles.includes('SUPERADMIN')) return true;
  if (scope === 'KEPALA_LEMBAGA') {
    return roles.includes('KEPALA_LEMBAGA');
  }
  if (scope === 'KEPALA_TU') {
    return roles.includes('KEPALA_TU');
  }
  return roles.includes('KEPALA_LEMBAGA') || roles.includes('KEPALA_TU');
}

/**
 * Aturan Pencabutan (Revoke) TTE:
 * - SUPERADMIN: akses penuh untuk semua jenis penandatangan.
 * - KEPALA_LEMBAGA: hanya boleh dicabut oleh SUPERADMIN atau KEPALA_LEMBAGA (KEPALA_TU tidak bisa).
 * - KEPALA_TU: boleh dicabut oleh SUPERADMIN, KEPALA_TU, atau KEPALA_LEMBAGA.
 * - PEJABAT_LAIN: boleh dicabut oleh SUPERADMIN, KEPALA_LEMBAGA, atau KEPALA_TU.
 */
export function canUserRevokeTte(
  roles: readonly AppRole[],
  scope: TteSignatoryScope
): boolean {
  if (roles.includes('SUPERADMIN')) return true;
  if (scope === 'KEPALA_LEMBAGA') {
    return roles.includes('KEPALA_LEMBAGA');
  }
  if (scope === 'KEPALA_TU') {
    return roles.includes('KEPALA_TU') || roles.includes('KEPALA_LEMBAGA');
  }
  return roles.includes('KEPALA_LEMBAGA') || roles.includes('KEPALA_TU');
}

/**
 * Aturan Pencabutan untuk dokumen Multi-Penandatangan:
 * - SUPERADMIN selalu boleh mencabut.
 * - Jika salah satu penandatangan pada dokumen adalah KEPALA_LEMBAGA,
 *   maka KEPALA_TU TIDAK boleh mencabut dokumen tersebut.
 * - Selain itu, KEPALA_LEMBAGA dan KEPALA_TU boleh mencabut.
 */
export function canUserRevokeMultiSignerTte(
  roles: readonly AppRole[],
  scopes: readonly TteSignatoryScope[]
): boolean {
  if (roles.includes('SUPERADMIN')) return true;
  if (scopes.length === 0) return false;
  if (scopes.includes('KEPALA_LEMBAGA')) {
    return roles.includes('KEPALA_LEMBAGA');
  }
  return roles.includes('KEPALA_LEMBAGA') || roles.includes('KEPALA_TU');
}

function normalizeSinglePlacement(
  input: Partial<TteStampPlacement> | null | undefined,
  fallbackId: string,
  maxPages = 999
): TteStampPlacement {
  const clamp = (val: number, min: number, max: number) =>
    Math.min(max, Math.max(min, Number.isFinite(val) ? val : min));

  const widthPct = clamp(
    Number(input?.widthPct ?? DEFAULT_TTE_STAMP_CONFIG.widthPct),
    18,
    70
  );
  const heightPct = clamp(
    Number(input?.heightPct ?? DEFAULT_TTE_STAMP_CONFIG.heightPct),
    8,
    36
  );
  const xPct = clamp(
    Number(input?.xPct ?? DEFAULT_TTE_STAMP_CONFIG.xPct),
    2,
    Math.max(2, 98 - widthPct)
  );
  const yPct = clamp(
    Number(input?.yPct ?? DEFAULT_TTE_STAMP_CONFIG.yPct),
    2,
    Math.max(2, 96 - heightPct)
  );
  const pageNumber = Math.round(
    clamp(
      Number(input?.pageNumber ?? DEFAULT_TTE_STAMP_CONFIG.pageNumber),
      1,
      Math.max(1, maxPages)
    )
  );

  const rawSignerIndex = Number(input?.signerIndex ?? 0);
  const signerIndex =
    Number.isFinite(rawSignerIndex) && rawSignerIndex >= 0
      ? Math.min(9, Math.floor(rawSignerIndex))
      : 0;

  return {
    id:
      typeof input?.id === 'string' && input.id.trim().length > 0
        ? input.id.trim().slice(0, 48)
        : fallbackId,
    signerIndex,
    pageNumber,
    xPct: Number(xPct.toFixed(2)),
    yPct: Number(yPct.toFixed(2)),
    widthPct: Number(widthPct.toFixed(2)),
    heightPct: Number(heightPct.toFixed(2)),
  };
}

export type TteStampConfigInput = Partial<Omit<TteStampConfig, 'placements'>> & {
  placements?: Array<Partial<TteStampPlacement>>;
};

export function getEffectiveStampPlacements(
  input?: TteStampConfigInput | null,
  maxPages = 999
): TteStampPlacement[] {
  if (Array.isArray(input?.placements) && input.placements.length > 0) {
    return input.placements
      .slice(0, MAX_TTE_PLACEMENTS)
      .map((item, idx) => normalizeSinglePlacement(item, `stamp-${idx + 1}`, maxPages));
  }
  return [normalizeSinglePlacement(input, 'stamp-1', maxPages)];
}

export function normalizeStampConfig(
  input?: TteStampConfigInput | null,
  maxPages = 999
): TteStampConfig {
  const placements = getEffectiveStampPlacements(input, maxPages);
  const primary = placements[0];

  return {
    pageNumber: primary.pageNumber,
    xPct: primary.xPct,
    yPct: primary.yPct,
    widthPct: primary.widthPct,
    heightPct: primary.heightPct,
    showFooter:
      typeof input?.showFooter === 'boolean'
        ? input.showFooter
        : DEFAULT_TTE_STAMP_CONFIG.showFooter,
    footerMode: input?.footerMode === 'ALL_PAGES' ? 'ALL_PAGES' : 'STAMPED_PAGES',
    verificationBaseUrl: normalizeTteVerificationBaseUrl(input?.verificationBaseUrl),
    showLogo:
      typeof input?.showLogo === 'boolean'
        ? input.showLogo
        : DEFAULT_TTE_STAMP_CONFIG.showLogo,
    placements,
  };
}

/**
 * Menyesuaikan `signerIndex` pada seluruh placements ketika salah satu pejabat
 * dihapus dari daftar penandatangan di form, agar tidak pernah out-of-bounds
 * atau salah menunjuk pejabat lain.
 */
export function remapPlacementsAfterSignerRemoved(
  config: TteStampConfig,
  removedIndex: number,
  nextSignerCount: number,
  maxPages = 999
): TteStampConfig {
  const safeCount = Math.max(1, nextSignerCount);
  const current = getEffectiveStampPlacements(config, maxPages);
  const remapped = current.map((p) => {
    const idx = p.signerIndex ?? 0;
    if (idx === removedIndex) {
      return { ...p, signerIndex: 0 };
    }
    if (idx > removedIndex) {
      return { ...p, signerIndex: Math.min(safeCount - 1, idx - 1) };
    }
    return { ...p, signerIndex: Math.min(safeCount - 1, idx) };
  });

  return normalizeStampConfig({ ...config, placements: remapped }, maxPages);
}

/**
 * Memastikan setiap pejabat pada dokumen multi-penandatangan memiliki minimal
 * 1 titik stempel yang valid di PDF.
 */
export function findMissingSignerIndices(
  config: Partial<TteStampConfig> | null | undefined,
  signerCount: number,
  maxPages = 999
): number[] {
  if (signerCount <= 1) return [];
  const placements = getEffectiveStampPlacements(config, maxPages);
  const covered = new Set(placements.map((p) => p.signerIndex ?? 0));
  const missing: number[] = [];
  for (let i = 0; i < signerCount; i++) {
    if (!covered.has(i)) missing.push(i);
  }
  return missing;
}

export function generateTteReferenceCode(date = new Date(), randomHex?: string): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const suffix = (
    randomHex ||
    Math.random().toString(16).slice(2, 10) + Date.now().toString(16).slice(-4)
  )
    .replace(/[^a-fA-F0-9]/g, '')
    .slice(0, 6)
    .padEnd(6, '0')
    .toUpperCase();
  return `TTE-${yyyy}${mm}-${suffix}`;
}

export function getSignatoryScopeLabel(scope: TteSignatoryScope): string {
  switch (scope) {
    case 'KEPALA_LEMBAGA':
      return 'Kepala Lembaga';
    case 'KEPALA_TU':
      return 'Kepala Tata Usaha';
    case 'PEJABAT_LAIN':
      return 'Pejabat Lainnya';
  }
}

export function getApprovalMethodLabel(method?: TteApprovalMethod | null): string {
  switch (method) {
    case 'PASSWORD':
      return 'Kata Sandi Akun';
    case 'OTP':
      return 'Kode OTP Email';
    case 'MFA':
      return 'Kode MFA (Authenticator)';
    case 'PASSPHRASE':
      return 'Passphrase TTE';
    default:
      return '-';
  }
}

export function getTteActionLabel(action: string): string {
  switch (action) {
    case 'REQUEST_CREATED':
      return 'Pengajuan TTE Dibuat';
    case 'STAMP_UPDATED':
      return 'Posisi Stempel Diperbarui';
    case 'SIGNER_APPROVED':
      return 'Sebagian Pejabat Menyetujui';
    case 'APPROVED_AND_SIGNED':
      return 'Disetujui & TTE Dibubuhkan';
    case 'REJECTED':
      return 'Pengajuan Ditolak';
    case 'REVOKED':
      return 'TTE Dicabut / Dibatalkan';
    case 'VISIBILITY_UPDATED':
      return 'Visibilitas PDF Publik Diubah';
    case 'PASSPHRASE_UPDATED':
      return 'Passphrase TTE Diperbarui';
    case 'APPROVAL_VERIFY_FAILED':
      return 'Verifikasi Persetujuan Gagal';
    case 'SIGNED_PDF_DOWNLOADED':
      return 'PDF TTE Diunduh (Portal)';
    case 'PUBLIC_PDF_DOWNLOADED':
      return 'PDF TTE Diunduh (Publik)';
    default:
      return action;
  }
}
