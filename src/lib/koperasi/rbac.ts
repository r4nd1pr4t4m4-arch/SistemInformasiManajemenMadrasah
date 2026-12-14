import type { AppRole } from '@/types/database';
import type {
  KoperasiAccessOverride,
  KoperasiGlobalRolePolicies,
  KoperasiMemberCategory,
  KoperasiPermission,
  KoperasiSimmsRoleGroup,
  KoperasiStaffRole,
} from './types';

export const KOPERASI_STAFF_ROLES: readonly KoperasiStaffRole[] = [
  'Super_Admin',
  'Admin',
  'Bendahara',
  'Operator',
] as const;

export const KOPERASI_ALL_PERMISSIONS: readonly {
  key: KoperasiPermission;
  label: string;
  group: string;
}[] = [
  { key: 'proses_transaksi', label: 'Proses Transaksi', group: 'Operasional' },
  { key: 'lihat_stok', label: 'Lihat Produk & Stok', group: 'Operasional' },
  { key: 'approve_cicilan', label: 'Approval Cicilan & Verifikasi Bayar', group: 'Keuangan' },
  { key: 'kelola_simpanan', label: 'Kelola Simpanan Anggota', group: 'Keuangan' },
  { key: 'lihat_laporan', label: 'Lihat Laporan Keuangan', group: 'Laporan & BI' },
  { key: 'lihat_analitik', label: 'Lihat Analitik BI', group: 'Laporan & BI' },
  { key: 'kirim_wa', label: 'Kelola WA Gateway', group: 'Integrasi' },
  { key: 'export_data', label: 'Ekspor Data PDF/XLSX', group: 'Laporan & BI' },
  { key: 'kelola_anggota', label: 'Kelola Anggota Koperasi', group: 'Manajemen' },
  { key: 'kelola_produk', label: 'Kelola Produk & Stok', group: 'Manajemen' },
  { key: 'kelola_poin', label: 'Kelola Poin & Katalog Tukar Poin', group: 'Loyalitas' },
  { key: 'kelola_voucher', label: 'Kelola Voucher & Program Promo', group: 'Loyalitas' },
  { key: 'kelola_pengumuman', label: 'Kelola Pengumuman', group: 'Konten' },
  { key: 'backup_data', label: 'Backup Data ke R2', group: 'Sistem' },
  { key: 'kelola_pengaturan', label: 'Kelola Pengaturan Koperasi', group: 'Sistem' },
  { key: 'hapus_anggota', label: 'Hapus Keanggotaan Koperasi', group: 'Super Admin' },
  { key: 'lihat_role', label: 'Lihat Matriks Role & Log Akses', group: 'Super Admin' },
] as const;

/**
 * Matriks izin tunggal (UI & Backend 100% sinkron — memperbaiki ketidakkonsistenan referensi GAS).
 */
export const KOPERASI_PERMISSION_MATRIX: Record<KoperasiPermission, readonly KoperasiStaffRole[]> = {
  proses_transaksi: ['Super_Admin', 'Admin', 'Bendahara', 'Operator'],
  lihat_stok: ['Super_Admin', 'Admin', 'Bendahara', 'Operator'],
  approve_cicilan: ['Super_Admin', 'Admin', 'Bendahara'],
  kelola_simpanan: ['Super_Admin', 'Admin', 'Bendahara'],
  lihat_laporan: ['Super_Admin', 'Admin', 'Bendahara'],
  lihat_analitik: ['Super_Admin', 'Admin', 'Bendahara'],
  kirim_wa: ['Super_Admin', 'Admin', 'Bendahara'],
  export_data: ['Super_Admin', 'Admin', 'Bendahara'],
  kelola_anggota: ['Super_Admin', 'Admin'],
  kelola_produk: ['Super_Admin', 'Admin'],
  kelola_poin: ['Super_Admin', 'Admin'],
  kelola_voucher: ['Super_Admin', 'Admin'],
  kelola_pengumuman: ['Super_Admin', 'Admin'],
  backup_data: ['Super_Admin', 'Admin'],
  kelola_pengaturan: ['Super_Admin', 'Admin'],
  hapus_anggota: ['Super_Admin'],
  lihat_role: ['Super_Admin'],
};

export const DEFAULT_GLOBAL_ROLE_POLICIES: KoperasiGlobalRolePolicies = {
  SISWA: true,
  GTK: true,
  ORANG_TUA: true,
  ALUMNI: false,
  UMUM: true,
};

export const PORTAL_KOPERASI_MANAGER_ROLES: readonly AppRole[] = ['SUPERADMIN', 'OPERATOR'];

export function mapSimmsRoleToPolicyGroup(simmsRole: string): KoperasiSimmsRoleGroup {
  const role = String(simmsRole || 'UMUM').toUpperCase();
  if (role === 'SISWA') return 'SISWA';
  if (role === 'ORANG_TUA') return 'ORANG_TUA';
  if (role === 'ALUMNI') return 'ALUMNI';
  if (role === 'UMUM') return 'UMUM';
  return 'GTK';
}

export function mapSimmsRoleToMemberCategory(simmsRole: string): KoperasiMemberCategory {
  const group = mapSimmsRoleToPolicyGroup(simmsRole);
  if (group === 'SISWA') return 'Siswa';
  if (group === 'ORANG_TUA') return 'Ortu_Wali';
  if (group === 'GTK') return 'Guru';
  return 'Masyarakat';
}

export function resolveEffectivePermissions(
  staffRole: KoperasiStaffRole | null | undefined,
  customPermissions?: readonly string[] | null
): KoperasiPermission[] {
  const set = new Set<KoperasiPermission>();

  if (staffRole) {
    for (const [perm, roles] of Object.entries(KOPERASI_PERMISSION_MATRIX) as [
      KoperasiPermission,
      readonly KoperasiStaffRole[],
    ][]) {
      if (roles.includes(staffRole)) {
        set.add(perm);
      }
    }
  }

  if (Array.isArray(customPermissions)) {
    for (const raw of customPermissions) {
      if (raw in KOPERASI_PERMISSION_MATRIX) {
        set.add(raw as KoperasiPermission);
      }
    }
  }

  return Array.from(set);
}

export function hasKoperasiPermission(
  permissions: readonly KoperasiPermission[],
  required: KoperasiPermission
): boolean {
  return permissions.includes(required);
}

export function evaluateKoperasiLoginAccess(params: {
  simmsPrimaryRole: string;
  simmsRoles?: readonly string[];
  globalPolicies: KoperasiGlobalRolePolicies;
  memberRecord?: {
    access_override: KoperasiAccessOverride;
    staff_role: KoperasiStaffRole | null;
    status: string;
    deleted_at?: string | null;
  } | null;
}): { allowed: boolean; reason?: string } {
  const { simmsPrimaryRole, simmsRoles = [], globalPolicies, memberRecord } = params;

  if (memberRecord) {
    if (memberRecord.deleted_at) {
      return { allowed: false, reason: 'Keanggotaan Koperasi Anda telah dinonaktifkan.' };
    }
    if (memberRecord.access_override === 'DENY') {
      return { allowed: false, reason: 'Akses Anda ke Modul Koperasi dibatasi oleh Administrator.' };
    }
    if (memberRecord.status === 'Pending') {
      return {
        allowed: false,
        reason: 'Pendaftaran Anda masih menunggu persetujuan & aktivasi dari Admin Koperasi.',
      };
    }
    if (memberRecord.status === 'Nonaktif') {
      return { allowed: false, reason: 'Status keanggotaan Koperasi Anda sedang nonaktif.' };
    }
    if (memberRecord.access_override === 'ALLOW' || memberRecord.staff_role) {
      return { allowed: true };
    }
  }

  // SUPERADMIN & OPERATOR SIMMS selalu bisa masuk jika tidak di-DENY secara eksplisit
  const allRoles = new Set([simmsPrimaryRole, ...simmsRoles].map((r) => String(r).toUpperCase()));
  if (allRoles.has('SUPERADMIN') || allRoles.has('OPERATOR')) {
    return { allowed: true };
  }

  const group = mapSimmsRoleToPolicyGroup(simmsPrimaryRole);
  if (globalPolicies[group]) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'Akun Anda belum memiliki izin akses ke Modul Koperasi. Hubungi Operator/Superadmin Madrasah.',
  };
}
