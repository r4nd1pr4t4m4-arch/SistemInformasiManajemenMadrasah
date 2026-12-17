import type { AppRole } from '@/types/database';

export interface MinimalLayananSession {
  userId: string;
  fullName: string;
  roles: AppRole[];
  isPicketToday: boolean;
  isHomeroomTeacher: boolean;
  homeroomClassIds: string[];
}

export interface LayananAccessFlags {
  isAdmin: boolean;
  isTu: boolean;
  isKepalaMadrasah: boolean;
  isPicketToday: boolean;
  isHomeroomTeacher: boolean;
  homeroomClassIds: string[];
  // Buku Tamu permissions
  canOperateBukuTamuToday: boolean;
  canViewAllBukuTamu: boolean;
  canOperateAllBukuTamu: boolean;
  canManageBukuTamuSettings: boolean;
  canTogglePublicFeedback: boolean;
  canDeleteBukuTamuPermanent: boolean;
  // Pengumuman Kelulusan permissions
  canManageKelulusan: boolean;
  canViewAllKelulusan: boolean;
  canViewClassKelulusan: boolean;
  canDeleteKelulusanPermanent: boolean;
}

export function computeLayananAccessFlags(session: MinimalLayananSession): LayananAccessFlags {
  const roles = new Set(session.roles);
  const isAdmin = roles.has('SUPERADMIN') || roles.has('OPERATOR');
  const isTu = roles.has('KEPALA_TU') || roles.has('STAF_TU');
  const isKepalaMadrasah = roles.has('KEPALA_LEMBAGA');
  const isPicketToday = Boolean(session.isPicketToday);
  const homeroomClassIds = Array.isArray(session.homeroomClassIds)
    ? session.homeroomClassIds.filter(Boolean)
    : [];
  const isHomeroomTeacher = Boolean(session.isHomeroomTeacher) || homeroomClassIds.length > 0;

  return {
    isAdmin,
    isTu,
    isKepalaMadrasah,
    isPicketToday,
    isHomeroomTeacher,
    homeroomClassIds,
    // Buku Tamu
    canOperateBukuTamuToday: isAdmin || isTu || isPicketToday,
    canViewAllBukuTamu: isAdmin || isTu || isKepalaMadrasah,
    canOperateAllBukuTamu: isAdmin || isTu,
    canManageBukuTamuSettings: isAdmin || isTu,
    canTogglePublicFeedback: isAdmin,
    canDeleteBukuTamuPermanent: isAdmin,
    // Kelulusan
    canManageKelulusan: isAdmin || isTu,
    canViewAllKelulusan: isAdmin || isTu || isKepalaMadrasah,
    canViewClassKelulusan: isAdmin || isTu || isKepalaMadrasah || isHomeroomTeacher,
    canDeleteKelulusanPermanent: isAdmin,
  };
}
