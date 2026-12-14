export type KoperasiStaffRole = 'Super_Admin' | 'Admin' | 'Bendahara' | 'Operator';
export type KoperasiMemberCategory = 'Siswa' | 'Guru' | 'Ortu_Wali' | 'Masyarakat';
export type KoperasiMemberStatus = 'Aktif' | 'Pending' | 'Nonaktif';
export type KoperasiAccessOverride = 'DEFAULT' | 'ALLOW' | 'DENY';
export type KoperasiSimmsRoleGroup = 'SISWA' | 'GTK' | 'ORANG_TUA' | 'ALUMNI' | 'UMUM';

export type KoperasiPermission =
  | 'proses_transaksi'
  | 'lihat_stok'
  | 'approve_cicilan'
  | 'kelola_simpanan'
  | 'lihat_laporan'
  | 'lihat_analitik'
  | 'kirim_wa'
  | 'export_data'
  | 'kelola_anggota'
  | 'kelola_produk'
  | 'kelola_poin'
  | 'kelola_voucher'
  | 'kelola_pengumuman'
  | 'backup_data'
  | 'kelola_pengaturan'
  | 'hapus_anggota'
  | 'lihat_role';

export interface KoperasiGlobalRolePolicies {
  SISWA: boolean;
  GTK: boolean;
  ORANG_TUA: boolean;
  ALUMNI: boolean;
  UMUM: boolean;
}

export interface KoperasiBankAccount {
  id: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  is_active: boolean;
}

export interface KoperasiConfig {
  nama_koperasi: string;
  tagline: string;
  deskripsi: string;
  alamat: string;
  no_wa: string;
  email_koperasi: string;
  email_admin: string;
  jam_operasional: string;
  tahun_berdiri: string;
  jumlah_anggota_display: string;
  logo_key: string;
  logo_url: string;
  stok_kritis_threshold: number;
  rasio_poin: number;
  poin_ultah: number;
  // Pembayaran
  pay_enable_tunai: boolean;
  pay_enable_qris: boolean;
  pay_enable_transfer: boolean;
  pay_enable_saldo: boolean;
  qris_max_amount: number;
  fee_cash: number;
  fee_qris_percent: number;
  fee_transfer_flat: number;
  qris_image_key: string;
  qris_image_url: string;
  bank_accounts: KoperasiBankAccount[];
  // Kebijakan Akses Global (Opsi B)
  global_role_policies: KoperasiGlobalRolePolicies;
  // WA & API Publik (Fase 4 ready)
  wa_provider: 'fonnte' | 'wablas';
  wa_admin_no: string;
  api_key_publik: string;
  laporan_eksekutif_email: string;
}

export interface KoperasiMemberRecord {
  id: string;
  member_code: string;
  user_id: string;
  simms_primary_role: string;
  member_category: KoperasiMemberCategory;
  staff_role: KoperasiStaffRole | null;
  custom_permissions: KoperasiPermission[];
  access_override: KoperasiAccessOverride;
  status: KoperasiMemberStatus;
  linked_savings_account_id: string | null;
  full_name: string;
  email: string;
  phone: string;
  class_or_position: string;
  birth_date: string | null;
  avatar_url: string | null;
  avatar_source: 'DB1' | 'KOPERASI_R2';
  edit_locks: Record<string, string>;
  poin_balance: number;
  simpanan_pokok: number;
  simpanan_wajib: number;
  simpanan_sukarela: number;
  joined_at: string;
  deleted_at: string | null;
}

export interface KoperasiSessionUser {
  memberId: string;
  memberCode: string;
  userId: string;
  simmsPrimaryRole: string;
  memberCategory: KoperasiMemberCategory;
  staffRole: KoperasiStaffRole | null;
  permissions: KoperasiPermission[];
  isStaff: boolean;
  isUmum: boolean;
  fullName: string;
  email: string;
  phone: string;
  classOrPosition: string;
  birthDate: string | null;
  avatarUrl: string | null;
  avatarSource: 'DB1' | 'KOPERASI_R2';
  status: KoperasiMemberStatus;
  poinBalance: number;
  simpananPokok: number;
  simpananWajib: number;
  simpananSukarela: number;
  joinedAt: string;
}

export interface KoperasiProductTenor {
  months: number;
  monthly_amount: number;
}

export interface KoperasiProduct {
  id: string;
  sku: string;
  name: string;
  category_id: string | null;
  category_name?: string;
  description: string;
  price: number;
  stock: number;
  image_key: string | null;
  image_keys?: string[];
  image_url: string;
  image_urls?: string[];
  is_installment_allowed: boolean;
  installment_tenors: KoperasiProductTenor[];
  is_active: boolean;
  wishlist_count?: number;
  is_wishlisted?: boolean;
  created_at: string;
  updated_at: string;
}

export type KoperasiDocumentType = 'KOPERASI_PERJANJIAN' | 'KOPERASI_LAPORAN';

export type KoperasiReportSubType = 'RINGKASAN' | 'SIMPANAN' | 'TRANSAKSI' | 'CICILAN';

export type KoperasiDocumentStatus = 'ISSUED' | 'SIGNED' | 'REVOKED';

export type KoperasiTteApprovalMethod = 'PASSPHRASE' | 'PASSWORD';

export interface KoperasiDocumentVerificationRecord {
  id: string;
  reference_code: string;
  doc_type: KoperasiDocumentType;
  sub_type: KoperasiReportSubType | string | null;
  source_id: string | null;
  title: string;
  period_label: string | null;
  status: KoperasiDocumentStatus;
  pdf_key: string | null;
  pdf_url?: string | null;
  pdf_sha256: string | null;
  signatory_name: string | null;
  signatory_title: string | null;
  signatory_nip: string | null;
  signed_by_user_id: string | null;
  signed_by_name: string | null;
  signed_at: string | null;
  approval_method: KoperasiTteApprovalMethod | null;
  revoked_by_user_id: string | null;
  revoked_by_name: string | null;
  revoked_at: string | null;
  revocation_reason: string | null;
  metadata: Record<string, unknown>;
  created_by_user_id: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface KoperasiSignatoryOption {
  id: string;
  name: string;
  title: string;
  nip: string | null;
  source: 'KOPERASI' | 'SIMMS';
}
