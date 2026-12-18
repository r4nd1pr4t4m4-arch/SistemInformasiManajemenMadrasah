import {
  Activity,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  BookOpenCheck,
  Briefcase,
  Building2,
  Calculator,
  Calendar,
  CalendarRange,
  ClipboardCheck,
  FileCheck2,
  FileText,
  GraduationCap,
  HeartHandshake,
  IdCard,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  LayoutDashboard,
  Library,
  LogOut,
  MapPin,
  Megaphone,
  MessageSquare,
  Newspaper,
  Percent,
  PiggyBank,
  QrCode,
  Receipt,
  Settings,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  User,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import type { AppRole } from '@/types/database';
import { PERMISSIONS, hasRolePermission } from '@/lib/auth/rbac';
import {
  formatChapterLabel,
  sortClassroomsAsc,
  type TaughtSubjectMenu,
} from '@/lib/domain/penilaian';

export const MANDATORY_MOBILE_PWA_ROLES: AppRole[] = [
  'GURU',
  'WALI_KELAS',
  'GURU_WALI',
  'GURU_BK',
  'SISWA',
  'ORANG_TUA',
];

export type TeacherDutyRequirement =
  | 'PICKET'
  | 'EXAM_SUPERVISOR'
  | 'EXAM_COMMITTEE'
  | 'PICKET_OR_COMMITTEE'
  | 'SUPERVISOR_OR_COMMITTEE';

export type SidebarSectionId =
  | 'pribadi'
  | 'penilaian'
  | 'tugas_tambahan'
  | 'manajemen'
  | 'layanan'
  | 'akun';

export interface SidebarSectionMeta {
  id: SidebarSectionId;
  label: string;
}

export const SIDEBAR_SECTION_META: ReadonlyArray<SidebarSectionMeta> = [
  { id: 'pribadi', label: 'Ruang Pribadi & Aktivitas' },
  { id: 'penilaian', label: 'Penilaian Mata Pelajaran' },
  { id: 'tugas_tambahan', label: 'Tugas Tambahan & Operasional' },
  { id: 'manajemen', label: 'Manajemen Lembaga' },
  { id: 'layanan', label: 'Layanan & Informasi' },
  { id: 'akun', label: 'Akun & Keamanan' },
];

export interface NavAccessRule {
  allowedRoles?: AppRole[];
  requireTeacherDuty?: TeacherDutyRequirement;
}

export interface NavItem extends NavAccessRule {
  id?: string;
  href?: string;
  path?: string;
  label: string;
  icon: React.ReactNode;
  children?: NavItem[];
}

export interface AccordionGroup extends NavAccessRule {
  id: string;
  section: SidebarSectionId;
  label: string;
  badge?: string;
  icon: React.ReactNode;
  items: NavItem[];
}

export interface SidebarSection {
  id: SidebarSectionId;
  label: string;
  groups: AccordionGroup[];
}

export interface TeacherDutyContext {
  isPicketTeacher?: boolean;
  isExamSupervisor?: boolean;
  isExamCommittee?: boolean;
  taughtSubjects?: TaughtSubjectMenu[];
}

const ADMIN_OPS_ROLES: AppRole[] = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'WAKA_KURIKULUM',
  'WAKA_KESISWAAN',
  'KEPALA_TU',
  'STAF_TU',
];

const SURVEI_MONITOR_NON_WALI_ROLES: AppRole[] =
  PERMISSIONS.SURVEI_MONITOR_PARTICIPATION.filter((role) => role !== 'WALI_KELAS');

const PIKET_KELAS_NON_WALI_ROLES: AppRole[] =
  PERMISSIONS.PIKET_KELAS_MANAGE.filter((role) => role !== 'WALI_KELAS');

export const ACCORDION_GROUPS: AccordionGroup[] = [
  // =========================================================================
  // 1. RUANG PRIBADI & AKTIVITAS UTAMA (Sesuai Peran Utama Pengguna)
  // =========================================================================
  {
    id: 'gtk-mengajar',
    section: 'pribadi',
    label: 'Pengajaran & KBM',
    icon: <BookOpenCheck className="w-4 h-4" />,
    allowedRoles: Array.from(
      new Set([
        ...PERMISSIONS.PRESENSI_VIEW,
        ...PERMISSIONS.PENILAIAN_TEACHER,
        ...PERMISSIONS.JURNAL_ACARA_VIEW,
      ])
    ),
    items: [
      {
        href: '/portal/akademik/presensi/gps',
        path: '/portal/akademik/presensi/gps',
        label: 'Presensi Guru (GPS)',
        icon: <MapPin className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PRESENSI_VIEW,
      },
      {
        href: '/portal/akademik/presensi/jurnal',
        path: '/portal/akademik/presensi/jurnal',
        label: 'Jurnal Pembelajaran',
        icon: <BookOpen className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PRESENSI_VIEW,
      },
      {
        href: '/portal/pembelajaran',
        path: '/portal/pembelajaran',
        label: 'Ruang Belajar (LMS & CBT)',
        icon: <BookOpenCheck className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PENILAIAN_TEACHER,
      },
      {
        href: '/portal/akademik/jurnal-acara',
        path: '/portal/akademik/jurnal-acara',
        label: 'Input Jurnal Acara',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.JURNAL_ACARA_VIEW,
      },
      {
        href: '/portal/akademik/presensi/qr-gerbang',
        path: '/portal/akademik/presensi/qr-gerbang',
        label: 'Scanner QR Gerbang',
        icon: <QrCode className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PRESENSI_VIEW,
      },
    ],
  },
  {
    id: 'portal-gtk',
    section: 'pribadi',
    label: 'Aktivitas & Hak GTK',
    icon: <Briefcase className="w-4 h-4" />,
    allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
    items: [
      {
        href: '/portal/gtk/jadwal-mengajar',
        path: '/portal/gtk/jadwal-mengajar',
        label: 'Jadwal Mengajar Saya',
        icon: <Calendar className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
      },
      {
        href: '/portal/gtk/jadwal-piket',
        path: '/portal/gtk/jadwal-piket',
        label: 'Jadwal Piket GTK Saya',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
      },
      {
        href: '/portal/gtk/presensi-saya',
        path: '/portal/gtk/presensi-saya',
        label: 'Riwayat Presensi Saya',
        icon: <MapPin className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
      },
      {
        href: '/portal/sdm/gtk-kinerja',
        path: '/portal/sdm/gtk-kinerja',
        label: 'Cuti, PKG & ID Card GTK',
        icon: <UserCheck className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
      },
      {
        href: '/portal/gtk/tabungan',
        path: '/portal/gtk/tabungan',
        label: 'Tabungan Digital Saya',
        icon: <PiggyBank className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
      },
      {
        href: '/portal/gtk/honorarium',
        path: '/portal/gtk/honorarium',
        label: 'Slip Honorarium Saya',
        icon: <Wallet className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
      },
      {
        href: '/portal/gtk/persuratan',
        path: '/portal/gtk/persuratan',
        label: 'Layanan Surat & SK Saya',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
      },
      {
        href: '/portal/gtk/survei',
        path: '/portal/gtk/survei',
        label: 'Survei Evaluasi Semester',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_PERSONAL_VIEW,
      },
    ],
  },
  {
    id: 'portal-siswa-akademik',
    section: 'pribadi',
    label: 'Akademik & Belajar',
    icon: <GraduationCap className="w-4 h-4" />,
    allowedRoles: ['SISWA'],
    items: [
      {
        href: '/portal/pembelajaran',
        path: '/portal/pembelajaran',
        label: 'Ruang Belajar (LMS & CBT)',
        icon: <BookOpenCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/jadwal-pelajaran',
        path: '/portal/siswa/jadwal-pelajaran',
        label: 'Jadwal Pelajaran',
        icon: <Calendar className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/jadwal-piket',
        path: '/portal/siswa/jadwal-piket',
        label: 'Jadwal Piket Kelas',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/ujian',
        path: '/portal/siswa/ujian',
        label: 'Jadwal & Ruang Ujian',
        icon: <FileCheck2 className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/nilai',
        path: '/portal/siswa/nilai',
        label: 'Nilai & Penilaian',
        icon: <Award className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/absensi',
        path: '/portal/siswa/absensi',
        label: 'Riwayat Absensi',
        icon: <UserCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/survei',
        path: '/portal/siswa/survei',
        label: 'Survei Evaluasi Semester',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
    ],
  },
  {
    id: 'portal-siswa-layanan',
    section: 'pribadi',
    label: 'Keuangan & Pembinaan',
    icon: <Wallet className="w-4 h-4" />,
    allowedRoles: ['SISWA'],
    items: [
      {
        href: '/portal/siswa/spp',
        path: '/portal/siswa/spp',
        label: 'Tagihan & SPP',
        icon: <Receipt className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/tabungan',
        path: '/portal/siswa/tabungan',
        label: 'Tabungan Digital',
        icon: <PiggyBank className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/guru-wali',
        path: '/portal/siswa/guru-wali',
        label: 'Bimbingan Guru Wali',
        icon: <HeartHandshake className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/bk',
        path: '/portal/siswa/bk',
        label: 'Catatan BK',
        icon: <ShieldAlert className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
      {
        href: '/portal/siswa/persuratan',
        path: '/portal/siswa/persuratan',
        label: 'Layanan Surat & Izin',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA'],
      },
    ],
  },
  {
    id: 'portal-orang-tua-akademik',
    section: 'pribadi',
    label: 'Pemantauan Akademik Anak',
    icon: <GraduationCap className="w-4 h-4" />,
    allowedRoles: ['ORANG_TUA'],
    items: [
      {
        href: '/portal/orang-tua/jadwal-pelajaran',
        path: '/portal/orang-tua/jadwal-pelajaran',
        label: 'Jadwal Pelajaran Anak',
        icon: <Calendar className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/orang-tua/jadwal-piket',
        path: '/portal/orang-tua/jadwal-piket',
        label: 'Jadwal Piket Kelas Anak',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/orang-tua/absensi',
        path: '/portal/orang-tua/absensi',
        label: 'Riwayat Absensi Anak',
        icon: <UserCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/orang-tua/nilai',
        path: '/portal/orang-tua/nilai',
        label: 'Nilai & Penilaian Anak',
        icon: <Award className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/orang-tua/survei',
        path: '/portal/orang-tua/survei',
        label: 'Survei Evaluasi Semester',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
    ],
  },
  {
    id: 'portal-orang-tua-layanan',
    section: 'pribadi',
    label: 'Keuangan, Pembinaan & Komunikasi',
    icon: <HeartHandshake className="w-4 h-4" />,
    allowedRoles: ['ORANG_TUA'],
    items: [
      {
        href: '/portal/orang-tua/spp',
        path: '/portal/orang-tua/spp',
        label: 'Tagihan & SPP Anak',
        icon: <Receipt className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/orang-tua/tabungan',
        path: '/portal/orang-tua/tabungan',
        label: 'Tabungan Digital Anak',
        icon: <PiggyBank className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/orang-tua/guru-wali',
        path: '/portal/orang-tua/guru-wali',
        label: 'Bimbingan Guru Wali Anak',
        icon: <HeartHandshake className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/orang-tua/bk',
        path: '/portal/orang-tua/bk',
        label: 'Catatan BK Anak',
        icon: <ShieldAlert className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/komunikasi',
        path: '/portal/komunikasi',
        label: 'Pesan Guru & Izin Cepat Anak',
        icon: <MessageSquare className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
      {
        href: '/portal/orang-tua/persuratan',
        path: '/portal/orang-tua/persuratan',
        label: 'Surat, Izin Anak & Edaran',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: ['ORANG_TUA'],
      },
    ],
  },

  // =========================================================================
  // 2. TUGAS TAMBAHAN & OPERASIONAL HARIAN
  // =========================================================================
  {
    id: 'tugas-piket',
    section: 'tugas_tambahan',
    label: 'Operasional Piket Harian',
    badge: 'Piket',
    icon: <ShieldCheck className="w-4 h-4" />,
    allowedRoles: ADMIN_OPS_ROLES,
    requireTeacherDuty: 'PICKET_OR_COMMITTEE',
    items: [
      {
        href: '/portal/akademik/presensi/konfirmasi',
        path: '/portal/akademik/presensi/konfirmasi',
        label: 'Konfirmasi Kehadiran Guru',
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'PICKET',
      },
      {
        href: '/portal/akademik/presensi/pengganti',
        path: '/portal/akademik/presensi/pengganti',
        label: 'Guru Pengganti',
        icon: <Users className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'PICKET',
      },
      {
        href: '/portal/akademik/presensi/absensi-siswa',
        path: '/portal/akademik/presensi/absensi-siswa',
        label: 'Absensi Siswa Reguler',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'PICKET',
      },
      {
        href: '/portal/akademik/presensi/jam-manual',
        path: '/portal/akademik/presensi/jam-manual',
        label: 'Jam Masuk & Pulang',
        icon: <Calendar className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'PICKET_OR_COMMITTEE',
      },
      {
        href: '/portal/akademik/presensi/izin-keluar',
        path: '/portal/akademik/presensi/izin-keluar',
        label: 'Izin Keluar Sebentar',
        icon: <LogOut className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'PICKET_OR_COMMITTEE',
      },
      {
        href: '/portal/akademik/acara/konfirmasi',
        path: '/portal/akademik/acara/konfirmasi',
        label: 'Konfirmasi Kehadiran Acara',
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'PICKET',
      },
      {
        href: '/portal/akademik/presensi/laporan-piket',
        path: '/portal/akademik/presensi/laporan-piket',
        label: 'Laporan Harian Piket',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'PICKET',
      },
      {
        href: '/portal/akademik/presensi/buku-tamu',
        path: '/portal/akademik/presensi/buku-tamu',
        label: 'Buku Tamu Hari Ini',
        icon: <BookOpenCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['SUPERADMIN', 'OPERATOR', 'KEPALA_LEMBAGA', 'KEPALA_TU', 'STAF_TU'],
        requireTeacherDuty: 'PICKET',
      },
      {
        href: '/portal/akademik/rekap-absensi/siswa-harian',
        path: '/portal/akademik/rekap-absensi/siswa-harian',
        label: 'Rekap Siswa Harian',
        icon: <Users className="w-3.5 h-3.5" />,
        requireTeacherDuty: 'PICKET',
      },
    ],
  },
  {
    id: 'tugas-wali-kelas',
    section: 'tugas_tambahan',
    label: 'Tugas Wali Kelas',
    badge: 'Wali Kelas',
    icon: <UserCheck className="w-4 h-4" />,
    allowedRoles: ['WALI_KELAS'],
    items: [
      {
        href: '/portal/akademik/presensi/absensi-siswa',
        path: '/portal/akademik/presensi/absensi-siswa',
        label: 'Absensi Siswa Reguler',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['WALI_KELAS'],
      },
      {
        href: '/portal/akademik/rekap-absensi/siswa-harian',
        path: '/portal/akademik/rekap-absensi/siswa-harian',
        label: 'Rekap Siswa Harian',
        icon: <Users className="w-3.5 h-3.5" />,
        allowedRoles: ['WALI_KELAS'],
      },
      {
        href: '/portal/akademik/kelas-jadwal/piket-kelas',
        path: '/portal/akademik/kelas-jadwal/piket-kelas',
        label: 'Jadwal Piket Kelas',
        icon: <Calendar className="w-3.5 h-3.5" />,
        allowedRoles: ['WALI_KELAS'],
      },
      {
        href: '/portal/penilaian/leger',
        path: '/portal/penilaian/leger',
        label: 'Leger & E-Raport Kelas',
        icon: <FileCheck2 className="w-3.5 h-3.5" />,
        allowedRoles: ['WALI_KELAS'],
      },
      {
        href: '/portal/survei/monitoring',
        path: '/portal/survei/monitoring',
        label: 'Monitoring Survei Kelas',
        icon: <Award className="w-3.5 h-3.5" />,
        allowedRoles: ['WALI_KELAS'],
      },
    ],
  },
  {
    id: 'akademik-ujian',
    section: 'tugas_tambahan',
    label: 'Ujian & Kepanitiaan',
    badge: 'Ujian',
    icon: <ClipboardCheck className="w-4 h-4" />,
    allowedRoles: [...PERMISSIONS.UJIAN_VIEW, 'WAKA_KESISWAAN'],
    requireTeacherDuty: 'SUPERVISOR_OR_COMMITTEE',
    items: [
      {
        href: '/portal/akademik/ujian/periode',
        path: '/portal/akademik/ujian/periode',
        label: 'Periode Ujian',
        icon: <CalendarRange className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.UJIAN_VIEW,
      },
      {
        href: '/portal/akademik/ujian/pengawas',
        path: '/portal/akademik/ujian/pengawas',
        label: 'Pengawas Ruang',
        icon: <Users className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.UJIAN_VIEW,
      },
      {
        href: '/portal/akademik/ujian/panitia',
        path: '/portal/akademik/ujian/panitia',
        label: 'Panitia Ujian',
        icon: <Users className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.UJIAN_VIEW,
      },
      {
        href: '/portal/akademik/ujian/konfirmasi-pengawas',
        path: '/portal/akademik/ujian/konfirmasi-pengawas',
        label: 'Konfirmasi Pengawas',
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'EXAM_COMMITTEE',
      },
      {
        href: '/portal/akademik/ujian/bap',
        path: '/portal/akademik/ujian/bap',
        label: 'Berita Acara (BAP)',
        icon: <FileCheck2 className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'SUPERVISOR_OR_COMMITTEE',
      },
      {
        href: '/portal/akademik/ujian/pengganti',
        path: '/portal/akademik/ujian/pengganti',
        label: 'Pengawas & Panitia Pengganti',
        icon: <User className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'EXAM_COMMITTEE',
      },
      {
        href: '/portal/akademik/ujian/absensi-siswa',
        path: '/portal/akademik/ujian/absensi-siswa',
        label: 'Absensi Siswa Ujian',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: [...ADMIN_OPS_ROLES, 'WALI_KELAS'],
        requireTeacherDuty: 'SUPERVISOR_OR_COMMITTEE',
      },
      {
        href: '/portal/akademik/ujian/lpj-panitia',
        path: '/portal/akademik/ujian/lpj-panitia',
        label: 'LPJ Harian Panitia',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: ADMIN_OPS_ROLES,
        requireTeacherDuty: 'EXAM_COMMITTEE',
      },
    ],
  },

  // =========================================================================
  // 3. MANAJEMEN LEMBAGA (Dikelompokkan per Bidang / Fungsi Manajemen)
  // =========================================================================
  {
    id: 'kurikulum-akademik',
    section: 'manajemen',
    label: 'Kurikulum & Akademik',
    icon: <BookOpenCheck className="w-4 h-4" />,
    items: [
      {
        id: 'akademik-buku-induk',
        label: 'Buku Induk Digital',
        icon: <Users className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.BUKU_INDUK_PAGE_VIEW,
        children: [
          {
            href: '/portal/akademik/buku-induk/siswa',
            path: '/portal/akademik/buku-induk/siswa',
            label: 'Daftar Siswa',
            icon: <Users className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.BUKU_INDUK_SISWA_VIEW,
          },
          {
            href: '/portal/akademik/buku-induk/gtk',
            path: '/portal/akademik/buku-induk/gtk',
            label: 'Daftar GTK',
            icon: <User className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.BUKU_INDUK_GTK_VIEW,
          },
          {
            href: '/portal/akademik/buku-induk/penempatan-akun',
            path: '/portal/akademik/buku-induk/penempatan-akun',
            label: 'Penempatan Akun Aktif',
            icon: <User className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.BUKU_INDUK_MANAGE,
          },
        ],
      },
      {
        id: 'akademik-kelas-jadwal',
        label: 'Kelas & Jadwal',
        icon: <Calendar className="w-3.5 h-3.5" />,
        allowedRoles: [...PERMISSIONS.KELAS_JADWAL_VIEW, 'WAKA_KESISWAAN'],
        children: [
          {
            href: '/portal/akademik/kelas-jadwal/rombel',
            path: '/portal/akademik/kelas-jadwal/rombel',
            label: 'Rombel & Wali Kelas',
            icon: <Users className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.KELAS_JADWAL_VIEW,
          },
          {
            href: '/portal/akademik/kelas-jadwal/mapel',
            path: '/portal/akademik/kelas-jadwal/mapel',
            label: 'Mata Pelajaran',
            icon: <BookOpen className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.KELAS_JADWAL_VIEW,
          },
          {
            href: '/portal/akademik/kelas-jadwal/jadwal',
            path: '/portal/akademik/kelas-jadwal/jadwal',
            label: 'Jadwal Pelajaran',
            icon: <Calendar className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.KELAS_JADWAL_VIEW,
          },
          {
            href: '/portal/akademik/kelas-jadwal/piket-kelas',
            path: '/portal/akademik/kelas-jadwal/piket-kelas',
            label: 'Jadwal Piket Kelas',
            icon: <ClipboardCheck className="w-3 h-3" />,
            allowedRoles: PIKET_KELAS_NON_WALI_ROLES,
          },
        ],
      },
      {
        href: '/portal/akademik/tahun-ajaran',
        path: '/portal/akademik/tahun-ajaran',
        label: 'Tahun Ajaran & Kenaikan',
        icon: <CalendarRange className="w-3.5 h-3.5" />,
        allowedRoles: ['SUPERADMIN', 'OPERATOR', 'KEPALA_LEMBAGA', 'WAKA_KURIKULUM', 'KEPALA_TU'],
      },
      {
        href: '/portal/akademik/kkm',
        path: '/portal/akademik/kkm',
        label: 'Pengaturan KKM',
        icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.KKM_MANAGE,
      },
      {
        href: '/portal/penilaian/monitoring',
        path: '/portal/penilaian/monitoring',
        label: 'Monitoring Penilaian',
        icon: <Award className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PENILAIAN_ADMIN_READ,
      },
      {
        href: '/portal/penilaian/leger',
        path: '/portal/penilaian/leger',
        label: 'Leger & E-Raport Kelas',
        icon: <FileCheck2 className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PENILAIAN_ADMIN_READ,
      },
      {
        id: 'akademik-rekap-absensi',
        label: 'Rekapitulasi Absensi',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.REKAP_ABSENSI_VIEW,
        children: [
          {
            href: '/portal/akademik/rekap-absensi/guru',
            path: '/portal/akademik/rekap-absensi/guru',
            label: 'Rekap Absensi Guru',
            icon: <User className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.REKAP_ABSENSI_VIEW,
          },
          {
            href: '/portal/akademik/rekap-absensi/siswa-harian',
            path: '/portal/akademik/rekap-absensi/siswa-harian',
            label: 'Rekap Siswa Harian',
            icon: <Users className="w-3 h-3" />,
            allowedRoles: [...ADMIN_OPS_ROLES, 'GURU_BK'],
          },
          {
            href: '/portal/akademik/rekap-absensi/siswa-mapel',
            path: '/portal/akademik/rekap-absensi/siswa-mapel',
            label: 'Rekap Siswa per Mapel',
            icon: <BookOpenCheck className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.REKAP_ABSENSI_VIEW,
          },
        ],
      },
    ],
  },
  {
    id: 'kesiswaan-pembinaan',
    section: 'manajemen',
    label: 'Kesiswaan & Pembinaan',
    icon: <HeartHandshake className="w-4 h-4" />,
    items: [
      {
        id: 'kesiswaan-bk',
        label: 'Bimbingan Konseling (BK)',
        icon: <ShieldAlert className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.BK_VIEW,
        children: [
          {
            href: '/portal/layanan/bk',
            path: '/portal/layanan/bk',
            label: 'Poin & Catatan BK',
            icon: <ShieldAlert className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.BK_VIEW,
          },
          {
            href: '/portal/layanan/bk/kasus',
            path: '/portal/layanan/bk/kasus',
            label: 'Kasus BK, SP1–SP3 & Home Visit',
            icon: <FileText className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.BK_KASUS_ACCESS,
          },
        ],
      },
      {
        id: 'kesiswaan-guru-wali',
        label: 'Guru Wali & Tahfidz',
        icon: <HeartHandshake className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GURU_WALI_VIEW,
        children: [
          {
            href: '/portal/layanan/guru-wali',
            path: '/portal/layanan/guru-wali',
            label: 'Manajemen Guru Wali',
            icon: <HeartHandshake className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.GURU_WALI_VIEW,
          },
          {
            href: '/portal/layanan/guru-wali/tahfidz',
            path: '/portal/layanan/guru-wali/tahfidz',
            label: "Tracker Tahfidz & Tasmi'",
            icon: <BookOpenCheck className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.GURU_WALI_VIEW,
          },
          {
            href: '/portal/akademik/rekap-absensi/siswa-harian',
            path: '/portal/akademik/rekap-absensi/siswa-harian',
            label: 'Rekap Siswa Harian',
            icon: <Users className="w-3 h-3" />,
            allowedRoles: ['GURU_WALI'],
          },
        ],
      },
      {
        id: 'kesiswaan-acara-ekskul',
        label: 'Acara, OSIM & Ekskul',
        icon: <CalendarRange className="w-3.5 h-3.5" />,
        allowedRoles: Array.from(
          new Set([
            ...PERMISSIONS.ACARA_VIEW,
            ...PERMISSIONS.EKSTRAKURIKULER_STAFF_VIEW,
          ])
        ),
        children: [
          {
            href: '/portal/akademik/acara/kegiatan',
            path: '/portal/akademik/acara/kegiatan',
            label: 'Daftar & Tambah Acara',
            icon: <CalendarRange className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.ACARA_VIEW,
          },
          {
            href: '/portal/akademik/acara/konfirmasi',
            path: '/portal/akademik/acara/konfirmasi',
            label: 'Konfirmasi Kehadiran Acara',
            icon: <ShieldCheck className="w-3 h-3" />,
            allowedRoles: ['PEMBINA_OSIM', 'PEMBINA_EKSTRAKURIKULER'],
          },
          {
            href: '/portal/akademik/acara/upacara',
            path: '/portal/akademik/acara/upacara',
            label: 'Upacara Bendera Senin',
            icon: <Users className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.ACARA_VIEW,
          },
          {
            href: '/portal/layanan/ekstrakurikuler',
            path: '/portal/layanan/ekstrakurikuler',
            label: 'Ekskul & Portofolio Prestasi',
            icon: <Award className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.EKSTRAKURIKULER_STAFF_VIEW,
          },
        ],
      },
    ],
  },
  {
    id: 'sdm',
    section: 'manajemen',
    label: 'SDM & Kepegawaian',
    icon: <Users className="w-4 h-4" />,
    items: [
      {
        label: 'Manajemen GTK',
        href: '/portal/sdm/gtk',
        path: '/portal/sdm/gtk',
        icon: <User className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.SDM_GTK_VIEW,
      },
      {
        href: '/portal/sdm/gtk-kinerja',
        path: '/portal/sdm/gtk-kinerja',
        label: 'Cuti, PKG & ID Card GTK',
        icon: <UserCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['SUPERADMIN', 'OPERATOR'],
      },
      {
        label: 'Manajemen Siswa',
        href: '/portal/sdm/siswa',
        path: '/portal/sdm/siswa',
        icon: <Users className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.SDM_SISWA_VIEW,
      },
      {
        label: 'Manajemen Orang Tua / Wali',
        href: '/portal/sdm/orang-tua',
        path: '/portal/sdm/orang-tua',
        icon: <HeartHandshake className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.SDM_ORTU_VIEW,
      },
      {
        id: 'sdm-alumni',
        label: 'Manajemen Alumni',
        icon: <GraduationCap className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.SDM_ALUMNI_VIEW,
        children: [
          {
            href: '/portal/sdm/alumni/lulusan',
            path: '/portal/sdm/alumni/lulusan',
            label: 'Daftar Lulusan',
            icon: <GraduationCap className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.SDM_ALUMNI_VIEW,
          },
          {
            href: '/portal/sdm/alumni/tracer',
            path: '/portal/sdm/alumni/tracer',
            label: 'Tracer Study',
            icon: <FileText className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.SDM_ALUMNI_VIEW,
          },
        ],
      },
    ],
  },
  {
    id: 'keuangan',
    section: 'manajemen',
    label: 'Keuangan & Honorarium',
    icon: <Wallet className="w-4 h-4" />,
    items: [
      {
        id: 'keuangan-spp',
        label: 'SPP & Iuran Komite',
        icon: <Receipt className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.SPP_VIEW,
        children: [
          {
            href: '/portal/keuangan/spp/jenis-biaya',
            path: '/portal/keuangan/spp/jenis-biaya',
            label: 'Jenis Biaya',
            icon: <Settings className="w-3 h-3" />,
          },
          {
            href: '/portal/keuangan/spp/terbitkan',
            path: '/portal/keuangan/spp/terbitkan',
            label: 'Terbitkan Tagihan',
            icon: <FileText className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.SPP_MANAGE,
          },
          {
            href: '/portal/keuangan/spp/pembayaran',
            path: '/portal/keuangan/spp/pembayaran',
            label: 'Pembayaran & Tagihan',
            icon: <Receipt className="w-3 h-3" />,
          },
          {
            href: '/portal/keuangan/spp/kelompok-saudara',
            path: '/portal/keuangan/spp/kelompok-saudara',
            label: 'Kelompok Saudara',
            icon: <Users className="w-3 h-3" />,
          },
          {
            href: '/portal/keuangan/spp/pengayaan',
            path: '/portal/keuangan/spp/pengayaan',
            label: 'Beasiswa, Batch & Dispensasi',
            icon: <Receipt className="w-3 h-3" />,
          },
          {
            href: '/portal/keuangan/spp/verifikasi-bukti',
            path: '/portal/keuangan/spp/verifikasi-bukti',
            label: 'Verifikasi Bukti Transfer',
            icon: <ShieldCheck className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.SPP_MANAGE,
          },
        ],
      },
      {
        id: 'keuangan-tabungan',
        label: 'Tabungan Digital',
        icon: <PiggyBank className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.TABUNGAN_VIEW,
        children: [
          {
            href: '/portal/keuangan/tabungan/buka-rekening',
            path: '/portal/keuangan/tabungan/buka-rekening',
            label: 'Buka Rekening',
            icon: <User className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.TABUNGAN_MANAGE,
          },
          {
            href: '/portal/keuangan/tabungan/transaksi',
            path: '/portal/keuangan/tabungan/transaksi',
            label: 'Transaksi Setor / Tarik',
            icon: <Wallet className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.TABUNGAN_MANAGE,
          },
          {
            href: '/portal/keuangan/tabungan/rekap',
            path: '/portal/keuangan/tabungan/rekap',
            label: 'Rekapitulasi Tabungan',
            icon: <PiggyBank className="w-3 h-3" />,
          },
          {
            href: '/portal/keuangan/tabungan/aturan-fee',
            path: '/portal/keuangan/tabungan/aturan-fee',
            label: 'Aturan Fee Penarikan',
            icon: <Percent className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.TABUNGAN_MANAGE,
          },
          {
            href: '/portal/keuangan/tabungan/pengayaan',
            path: '/portal/keuangan/tabungan/pengayaan',
            label: 'Setoran Kolektif & Tutup Kas',
            icon: <Wallet className="w-3 h-3" />,
            allowedRoles: [...PERMISSIONS.TABUNGAN_VIEW, 'WALI_KELAS'],
          },
        ],
      },
      {
        id: 'keuangan-honorarium',
        label: 'Honorarium Guru',
        icon: <Calculator className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.HONORARIUM_VIEW,
        children: [
          {
            href: '/portal/keuangan/honorarium/tarif-jam',
            path: '/portal/keuangan/honorarium/tarif-jam',
            label: 'Tarif JTM & Jam Sekolah',
            icon: <Settings className="w-3 h-3" />,
          },
          {
            href: '/portal/keuangan/honorarium/jarak-guru',
            path: '/portal/keuangan/honorarium/jarak-guru',
            label: 'Jarak Rumah Guru',
            icon: <MapPin className="w-3 h-3" />,
          },
          {
            href: '/portal/keuangan/honorarium/tugas-tambahan',
            path: '/portal/keuangan/honorarium/tugas-tambahan',
            label: 'Tugas Tambahan & Tunjangan',
            icon: <Users className="w-3 h-3" />,
          },
          {
            href: '/portal/keuangan/honorarium/rekap',
            path: '/portal/keuangan/honorarium/rekap',
            label: 'Generate & Rekap Slip',
            icon: <Calculator className="w-3 h-3" />,
          },
        ],
      },
      {
        href: '/portal/keuangan/kas-rkas',
        path: '/portal/keuangan/kas-rkas',
        label: 'Buku Kas Umum & BOS/RKAS',
        icon: <Wallet className="w-3.5 h-3.5" />,
        allowedRoles: [
          'SUPERADMIN',
          'OPERATOR',
          'KEPALA_LEMBAGA',
          'BENDAHARA',
          'BENDAHARA_KOMITE',
          'KEPALA_TU',
        ],
      },
      {
        href: '/portal/keuangan/rab',
        path: '/portal/keuangan/rab',
        label: 'Pengajuan RAB & Pencairan',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.RAB_ACCESS,
      },
    ],
  },
  {
    id: 'persuratan',
    section: 'manajemen',
    label: 'Tata Usaha & Persuratan',
    icon: <FileText className="w-4 h-4" />,
    allowedRoles: PERMISSIONS.PERSURATAN_VIEW,
    items: [
      {
        href: '/portal/layanan/persuratan',
        path: '/portal/layanan/persuratan',
        label: 'Persuratan & Kartu',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PERSURATAN_VIEW,
      },
      {
        href: '/portal/layanan/persuratan/template',
        path: '/portal/layanan/persuratan/template',
        label: 'Template & Mail Merge Surat',
        icon: <FileCheck2 className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PERSURATAN_MANAGE,
      },
      {
        href: '/portal/layanan/persuratan/tte',
        path: '/portal/layanan/persuratan/tte',
        label: 'TTE QR Code PDF',
        icon: <QrCode className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.TTE_VIEW,
      },
    ],
  },
  {
    id: 'publikasi',
    section: 'manajemen',
    label: 'Humas, Publikasi & PPDB',
    icon: <Newspaper className="w-4 h-4" />,
    items: [
      {
        id: 'cms-ppdb-group',
        label: 'PPDB Online',
        icon: <Users className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CMS_PPDB_VIEW,
        children: [
          {
            href: '/portal/cms/ppdb',
            path: '/portal/cms/ppdb',
            label: 'Verifikasi PPDB',
            icon: <Users className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.CMS_PPDB_VIEW,
          },
          {
            href: '/portal/cms/manajemen-ppdb',
            path: '/portal/cms/manajemen-ppdb',
            label: 'Manajemen Periode PPDB',
            icon: <CalendarRange className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.CMS_PPDB_VIEW,
          },
        ],
      },
      {
        href: '/portal/cms/profil',
        path: '/portal/cms/profil',
        label: 'Profil & Lembaga',
        icon: <Settings className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CMS_VIEW,
      },
      {
        href: '/portal/cms/berita',
        path: '/portal/cms/berita',
        label: 'Berita & Artikel',
        icon: <Newspaper className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CMS_BERITA_PORTAL_ACCESS,
      },
      {
        href: '/portal/cms/galeri',
        path: '/portal/cms/galeri',
        label: 'Galeri & Multimedia',
        icon: <BookOpen className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CMS_VIEW,
      },
      {
        href: '/portal/cms/prestasi',
        path: '/portal/cms/prestasi',
        label: 'Prestasi & Penghargaan',
        icon: <Award className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CMS_VIEW,
      },
      {
        href: '/portal/cms/faq',
        path: '/portal/cms/faq',
        label: 'Manajemen FAQ',
        icon: <FileText className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CMS_VIEW,
      },
      {
        href: '/portal/cms/pengaduan',
        path: '/portal/cms/pengaduan',
        label: 'Pengaduan & Aspirasi',
        icon: <ShieldAlert className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CMS_VIEW,
      },
    ],
  },
  {
    id: 'sarpras',
    section: 'manajemen',
    label: 'Sarana & Prasarana',
    icon: <Building2 className="w-4 h-4" />,
    allowedRoles: PERMISSIONS.CMS_SARPRAS_VIEW,
    items: [
      {
        href: '/portal/cms/sarana-prasarana',
        path: '/portal/cms/sarana-prasarana',
        label: 'Inventaris Sarana & Prasarana',
        icon: <Building2 className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CMS_SARPRAS_VIEW,
      },
    ],
  },
  {
    id: 'ujian-cbt',
    section: 'manajemen',
    label: 'Ujian & CBT',
    icon: <Laptop className="w-4 h-4" />,
    items: [
      {
        href: '/portal/cbt',
        path: '/portal/cbt',
        label: 'Dashboard CBT',
        icon: <LayoutDashboard className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_DASHBOARD_VIEW,
      },
      {
        href: '/portal/cbt/peserta',
        path: '/portal/cbt/peserta',
        label: 'Peserta & Kartu Ujian',
        icon: <IdCard className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_PESERTA_MANAGE,
      },
      {
        href: '/portal/cbt/ujian',
        path: '/portal/cbt/ujian',
        label: 'Jadwal Ujian & Kuis',
        icon: <CalendarRange className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_TEACHER_MANAGE,
      },
      {
        href: '/portal/cbt/bank-soal',
        path: '/portal/cbt/bank-soal',
        label: 'Bank Soal & Progress',
        icon: <BookOpenCheck className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_TEACHER_MANAGE,
      },
      {
        href: '/portal/cbt/media',
        path: '/portal/cbt/media',
        label: 'Galeri Gambar & Audio',
        icon: <ImageIcon className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_TEACHER_MANAGE,
      },
      {
        href: '/portal/cbt/monitoring',
        path: '/portal/cbt/monitoring',
        label: 'Live Monitoring & Pengawas',
        icon: <Activity className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_MONITOR_VIEW,
      },
      {
        href: '/portal/cbt/nilai',
        path: '/portal/cbt/nilai',
        label: 'Hasil, Esai & Sinkron Nilai',
        icon: <Award className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_TEACHER_MANAGE,
      },
      {
        href: '/portal/cbt/analisis',
        path: '/portal/cbt/analisis',
        label: 'Analisis Butir Soal',
        icon: <BarChart3 className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_TEACHER_MANAGE,
      },
      {
        href: '/portal/cbt/pengaturan',
        path: '/portal/cbt/pengaturan',
        label: 'Konfigurasi & Log CBT',
        icon: <Settings className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.CBT_DASHBOARD_VIEW,
      },
    ],
  },
  {
    id: 'survei-evaluasi',
    section: 'manajemen',
    label: 'Survei Evaluasi 360°',
    icon: <ClipboardCheck className="w-4 h-4" />,
    items: [
      {
        href: '/portal/survei/manajemen',
        path: '/portal/survei/manajemen',
        label: 'Manajemen Periode Survei',
        icon: <Settings className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.SURVEI_MANAGE,
      },
      {
        href: '/portal/survei/monitoring',
        path: '/portal/survei/monitoring',
        label: 'Monitoring Ketuntasan',
        icon: <UserCheck className="w-3.5 h-3.5" />,
        allowedRoles: SURVEI_MONITOR_NON_WALI_ROLES,
      },
      {
        href: '/portal/survei/laporan',
        path: '/portal/survei/laporan',
        label: 'Laporan Mutu & Triangulasi',
        icon: <Award className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.SURVEI_REPORT_VIEW,
      },
    ],
  },
  {
    id: 'evoting',
    section: 'manajemen',
    label: 'eVoting Madrasah',
    icon: <Award className="w-4 h-4" />,
    items: [
      {
        href: '/portal/evoting',
        path: '/portal/evoting',
        label: 'Dashboard eVoting',
        icon: <LayoutDashboard className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/evoting/pemilihan',
        path: '/portal/evoting/pemilihan',
        label: 'Manajemen Pemilihan',
        icon: <CalendarRange className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/evoting/kandidat',
        path: '/portal/evoting/kandidat',
        label: 'Manajemen Kandidat',
        icon: <UserCheck className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/evoting/pemilih',
        path: '/portal/evoting/pemilih',
        label: 'Manajemen Pemilih & PIN',
        icon: <IdCard className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/evoting/hasil',
        path: '/portal/evoting/hasil',
        label: 'Hasil, Grafik & Berita Acara',
        icon: <BarChart3 className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/evoting/log',
        path: '/portal/evoting/log',
        label: 'Log Aktivitas eVoting',
        icon: <Activity className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/evoting/pengaturan',
        path: '/portal/evoting/pengaturan',
        label: 'Pengaturan Global eVoting',
        icon: <Settings className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.EVOTING_GLOBAL_MANAGE,
      },
    ],
  },
  {
    id: 'administrasi-sistem',
    section: 'manajemen',
    label: 'Administrasi & Sistem',
    icon: <Settings className="w-4 h-4" />,
    items: [
      {
        href: '/portal/akun/manajemen-pengguna',
        path: '/portal/akun/manajemen-pengguna',
        label: 'Manajemen Pengguna',
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.USER_MANAGEMENT_VIEW,
      },
      {
        href: '/portal/koperasi-akses',
        path: '/portal/koperasi-akses',
        label: 'Akses Modul Koperasi',
        icon: <ShoppingBag className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.KOPERASI_PORTAL_ACCESS_MANAGE,
      },
      {
        href: '/portal/notifikasi/kelola',
        path: '/portal/notifikasi/kelola',
        label: 'Broadcast & Analitik Push',
        icon: <Megaphone className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.NOTIFIKASI_DASHBOARD,
      },
      {
        href: '/portal/akun/monitoring-pwa',
        path: '/portal/akun/monitoring-pwa',
        label: 'Monitoring Instalasi PWA',
        icon: <Smartphone className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.PWA_MONITORING_VIEW,
      },
    ],
  },

  // =========================================================================
  // 4. LAYANAN & INFORMASI UMUM (Lintas Peran)
  // =========================================================================
  {
    id: 'koperasi-pintasan',
    section: 'layanan',
    label: 'Koperasi Madrasah',
    icon: <ShoppingBag className="w-4 h-4" />,
    items: [
      {
        href: '/api/koperasi/auth/portal-sso',
        path: '/api/koperasi/auth/portal-sso',
        label: 'Masuk ke Koperasi',
        icon: <ShoppingBag className="w-3.5 h-3.5" />,
      },
      {
        href: '/koperasi',
        path: '/koperasi',
        label: 'Katalog Publik Koperasi',
        icon: <LayoutDashboard className="w-3.5 h-3.5" />,
      },
    ],
  },
  {
    id: 'perpustakaan',
    section: 'layanan',
    label: 'Perpustakaan (E-Library)',
    icon: <Library className="w-4 h-4" />,
    allowedRoles: PERMISSIONS.PERPUSTAKAAN_VIEW,
    items: [
      {
        href: '/portal/layanan/perpustakaan/katalog',
        path: '/portal/layanan/perpustakaan/katalog',
        label: 'Katalog & Tambah Buku',
        icon: <BookOpen className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/layanan/perpustakaan/sirkulasi',
        path: '/portal/layanan/perpustakaan/sirkulasi',
        label: 'Sirkulasi Buku Fisik',
        icon: <ClipboardCheck className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/layanan/perpustakaan/anggota',
        path: '/portal/layanan/perpustakaan/anggota',
        label: 'Kartu & Anggota E-Library',
        icon: <Users className="w-3.5 h-3.5" />,
      },
    ],
  },
  {
    id: 'informasi-komunikasi',
    section: 'layanan',
    label: 'Informasi & Komunikasi',
    icon: <Calendar className="w-4 h-4" />,
    items: [
      {
        id: 'akademik-kalender',
        label: 'Kalender Pendidikan',
        icon: <Calendar className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.KALENDER_VIEW,
        children: [
          {
            href: '/portal/akademik/kalender/agenda',
            path: '/portal/akademik/kalender/agenda',
            label: 'Agenda Kalender',
            icon: <Calendar className="w-3 h-3" />,
          },
          {
            href: '/portal/akademik/kalender/log-jtm',
            path: '/portal/akademik/kalender/log-jtm',
            label: 'Log JTM Libur Berbayar',
            icon: <Calculator className="w-3 h-3" />,
            allowedRoles: PERMISSIONS.KALENDER_LOG_JTM_VIEW,
          },
        ],
      },
      {
        href: '/portal/layanan/ekstrakurikuler',
        path: '/portal/layanan/ekstrakurikuler',
        label: 'Ekskul & Portofolio Prestasi',
        icon: <Award className="w-3.5 h-3.5" />,
        allowedRoles: ['SISWA', 'ORANG_TUA'],
      },
      {
        href: '/portal/komunikasi',
        path: '/portal/komunikasi',
        label: 'Komunikasi & Izin Cepat',
        icon: <MessageSquare className="w-3.5 h-3.5" />,
        allowedRoles: [...PERMISSIONS.KOMUNIKASI_STAFF, 'SISWA'],
      },
      {
        href: '/portal/layanan/alumni',
        path: '/portal/layanan/alumni',
        label: 'Tracer Study Alumni',
        icon: <GraduationCap className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.ALUMNI_VIEW,
      },
      {
        href: '/portal/tabungan-saya',
        path: '/portal/tabungan-saya',
        label: 'Tabungan Digital Saya',
        icon: <PiggyBank className="w-3.5 h-3.5" />,
        allowedRoles: ['UMUM', 'ALUMNI'],
      },
    ],
  },

  // =========================================================================
  // 5. AKUN & KEAMANAN (Pengaturan Pribadi Pengguna)
  // =========================================================================
  {
    id: 'akun',
    section: 'akun',
    label: 'Akun & Keamanan',
    icon: <User className="w-4 h-4" />,
    items: [
      {
        href: '/portal/akun/profil',
        path: '/portal/akun/profil',
        label: 'Profil Akun',
        icon: <User className="w-3.5 h-3.5" />,
      },
      {
        id: 'gtk-biodata-dokumen',
        label: 'Biodata & Dokumen GTK',
        icon: <UserCheck className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.GTK_BIODATA_VIEW,
        children: [
          {
            href: '/portal/gtk/biodata-dokumen/biodata',
            path: '/portal/gtk/biodata-dokumen/biodata',
            label: 'Biodata Lengkap',
            icon: <User className="w-3 h-3" />,
          },
          {
            href: '/portal/gtk/biodata-dokumen/dokumen',
            path: '/portal/gtk/biodata-dokumen/dokumen',
            label: 'Scan Dokumen Pribadi',
            icon: <FileText className="w-3 h-3" />,
          },
        ],
      },
      {
        id: 'siswa-biodata-dokumen',
        label: 'Biodata & Kartu Siswa',
        icon: <GraduationCap className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.SISWA_BIODATA_VIEW,
        children: [
          {
            href: '/portal/siswa/biodata-dokumen/biodata',
            path: '/portal/siswa/biodata-dokumen/biodata',
            label: 'Biodata Lengkap',
            icon: <User className="w-3 h-3" />,
          },
          {
            href: '/portal/siswa/biodata-dokumen/dokumen',
            path: '/portal/siswa/biodata-dokumen/dokumen',
            label: 'Scan Dokumen Pribadi',
            icon: <FileText className="w-3 h-3" />,
          },
        ],
      },
      {
        id: 'ortu-biodata-dokumen',
        label: 'Biodata & Dokumen Wali',
        icon: <HeartHandshake className="w-3.5 h-3.5" />,
        allowedRoles: PERMISSIONS.ORTU_BIODATA_VIEW,
        children: [
          {
            href: '/portal/orang-tua/biodata-dokumen/biodata',
            path: '/portal/orang-tua/biodata-dokumen/biodata',
            label: 'Biodata Lengkap',
            icon: <User className="w-3 h-3" />,
          },
          {
            href: '/portal/orang-tua/biodata-dokumen/dokumen',
            path: '/portal/orang-tua/biodata-dokumen/dokumen',
            label: 'Scan Dokumen Pribadi',
            icon: <FileText className="w-3 h-3" />,
          },
        ],
      },
      {
        href: '/portal/akun/notifikasi',
        path: '/portal/akun/notifikasi',
        label: 'Notifikasi & Preferensi',
        icon: <Bell className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/akun/kata-sandi',
        path: '/portal/akun/kata-sandi',
        label: 'Ganti Kata Sandi',
        icon: <KeyRound className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/akun/mfa',
        path: '/portal/akun/mfa',
        label: 'Manajemen MFA',
        icon: <Smartphone className="w-3.5 h-3.5" />,
      },
      {
        href: '/portal/akun/keamanan',
        path: '/portal/akun/keamanan',
        label: 'Sesi & Log Audit',
        icon: <ShieldCheck className="w-3.5 h-3.5" />,
      },
    ],
  },
  {
    id: 'layanan-publik',
    section: 'manajemen',
    label: 'Layanan Publik',
    badge: 'Publik',
    icon: <BookOpenCheck className="w-4 h-4" />,
    allowedRoles: ['SUPERADMIN', 'OPERATOR', 'KEPALA_TU', 'STAF_TU', 'KEPALA_LEMBAGA', 'WALI_KELAS'],
    items: [
      {
        href: '/portal/layanan/buku-tamu',
        path: '/portal/layanan/buku-tamu',
        label: 'Buku Tamu Digital',
        icon: <BookOpenCheck className="w-3.5 h-3.5" />,
        allowedRoles: ['SUPERADMIN', 'OPERATOR', 'KEPALA_TU', 'STAF_TU', 'KEPALA_LEMBAGA'],
      },
      {
        href: '/portal/layanan/kelulusan',
        path: '/portal/layanan/kelulusan',
        label: 'Pengumuman Kelulusan',
        icon: <GraduationCap className="w-3.5 h-3.5" />,
        allowedRoles: ['SUPERADMIN', 'OPERATOR', 'KEPALA_TU', 'STAF_TU', 'KEPALA_LEMBAGA', 'WALI_KELAS'],
      },
    ],
  },
];

export const PAGE_TITLES: Record<string, string> = {
  '/portal': 'Dashboard',
  '/portal/cms/profil': 'Profil & Identitas Lembaga',
  '/portal/cms/berita': 'Berita, Artikel & Pengumuman',
  '/portal/cms/ppdb': 'Verifikasi & Kelulusan PPDB Online',
  '/portal/cms/manajemen-ppdb': 'Manajemen Periode Pembukaan PPDB',
  '/portal/cms/sarana-prasarana': 'Manajemen Sarana & Prasarana',
  '/portal/cms/galeri': 'Manajemen Galeri Foto & Multimedia',
  '/portal/cms/prestasi': 'Manajemen Prestasi Siswa & Lembaga',
  '/portal/cms/faq': 'Manajemen FAQ Publik',
  '/portal/cms/pengaduan': 'Kotak Masuk Pengaduan & Aspirasi Publik',
  '/portal/akademik/buku-induk': 'Buku Induk Digital (Siswa & GTK)',
  '/portal/akademik/buku-induk/siswa': 'Buku Induk Digital — Daftar Siswa',
  '/portal/akademik/buku-induk/gtk': 'Buku Induk Digital — Daftar GTK',
  '/portal/akademik/buku-induk/penempatan-akun': 'Buku Induk Digital — Penempatan Akun Aktif',
  '/portal/akademik/kelas-jadwal': 'Manajemen Kelas & Jadwal Pelajaran',
  '/portal/akademik/kelas-jadwal/rombel': 'Kelas & Jadwal — Rombel & Wali Kelas',
  '/portal/akademik/kelas-jadwal/mapel': 'Kelas & Jadwal — Mata Pelajaran',
  '/portal/akademik/kelas-jadwal/jadwal': 'Kelas & Jadwal — Jadwal Pelajaran',
  '/portal/akademik/presensi': 'Presensi GPS & Delegasi Guru Pengganti',
  '/portal/akademik/presensi/gps': 'Presensi Guru (GPS Geofencing)',
  '/portal/akademik/presensi/jurnal': 'Jurnal Pembelajaran (Hitung JTM)',
  '/portal/akademik/presensi/konfirmasi': 'Konfirmasi Kehadiran (Admin / Guru Piket)',
  '/portal/akademik/presensi/pengganti': 'Penunjukkan Guru Pengganti',
  '/portal/akademik/presensi/absensi-siswa': 'Absensi Siswa Reguler (Guru Piket)',
  '/portal/akademik/presensi/laporan-piket': 'Laporan Harian Guru Piket',
  '/portal/akademik/presensi/buku-tamu': 'Buku Tamu Hari Ini (Operasional Piket)',
  '/portal/layanan/buku-tamu': 'Manajemen Buku Tamu Digital',
  '/portal/layanan/kelulusan': 'Pengumuman Kelulusan Peserta Didik',
  '/portal/akademik/presensi/jam-manual': 'Input Manual Jam Masuk & Pulang',
  '/portal/akademik/presensi/izin-keluar': 'Izin Keluar Sebentar',
  '/portal/akademik/presensi/qr-gerbang': 'Presensi QR Gerbang (Scan Kartu Pelajar)',
  '/portal/pembelajaran': 'Ruang Belajar Digital (LMS & CBT)',
  '/portal/komunikasi': 'Komunikasi Orang Tua–Guru, Izin Cepat & WhatsApp Gateway',
  '/portal/akademik/ujian': 'Periode Ujian (Pengawas & Panitia JTM)',
  '/portal/akademik/ujian/periode': 'Ujian — Periode Ujian',
  '/portal/akademik/ujian/pengawas': 'Ujian — Pengawas Ruang Ujian',
  '/portal/akademik/ujian/panitia': 'Ujian — Panitia Ujian',
  '/portal/akademik/ujian/konfirmasi-pengawas': 'Ujian — Konfirmasi Kehadiran Pengawas',
  '/portal/akademik/ujian/bap': 'Ujian — Berita Acara Pengawasan (BAP)',
  '/portal/akademik/ujian/pengganti': 'Ujian — Pengawas & Panitia Pengganti',
  '/portal/akademik/ujian/absensi-siswa': 'Ujian — Absensi Siswa Ujian',
  '/portal/akademik/ujian/lpj-panitia': 'Ujian — LPJ Harian Panitia Ujian',
  '/portal/akademik/acara': 'Manajemen Acara & Kegiatan Lembaga',
  '/portal/akademik/acara/kegiatan': 'Acara & Kegiatan — Daftar & Tambah',
  '/portal/akademik/acara/konfirmasi': 'Acara & Kegiatan — Konfirmasi Kehadiran',
  '/portal/akademik/acara/upacara': 'Acara & Kegiatan — Upacara Bendera Senin',
  '/portal/akademik/jurnal-acara': 'Input Jurnal Acara Guru',
  '/portal/akademik/kalender': 'Kalender Pendidikan & Libur Berbayar',
  '/portal/akademik/kalender/agenda': 'Kalender Pendidikan — Agenda & Tanggal',
  '/portal/akademik/kalender/log-jtm': 'Kalender Pendidikan — Log JTM Libur Berbayar',
  '/portal/akademik/rekap-absensi': 'Rekapitulasi Absensi Guru & Siswa',
  '/portal/akademik/rekap-absensi/guru': 'Rekapitulasi Absensi Guru',
  '/portal/akademik/rekap-absensi/siswa-harian': 'Rekapitulasi Absensi Siswa Harian',
  '/portal/akademik/rekap-absensi/siswa-mapel': 'Rekapitulasi Absensi Siswa per Mapel',
  '/portal/sdm/gtk': 'Manajemen GTK',
  '/portal/sdm/siswa': 'Manajemen Siswa',
  '/portal/sdm/orang-tua': 'Manajemen Orang Tua / Wali Siswa',
  '/portal/sdm/alumni': 'Manajemen Alumni',
  '/portal/sdm/alumni/lulusan': 'Manajemen Alumni — Daftar Lulusan',
  '/portal/sdm/alumni/tracer': 'Manajemen Alumni — Tracer Study',
  '/portal/keuangan/spp': 'Keuangan SPP & Iuran Komite',
  '/portal/keuangan/spp/jenis-biaya': 'SPP & Komite — Jenis Biaya',
  '/portal/keuangan/spp/terbitkan': 'SPP & Komite — Terbitkan Tagihan',
  '/portal/keuangan/spp/pembayaran': 'SPP & Komite — Pembayaran & Daftar Tagihan',
  '/portal/keuangan/spp/kelompok-saudara': 'SPP & Komite — Kelompok Saudara',
  '/portal/keuangan/spp/pengayaan': 'SPP & Komite — Beasiswa, Batch Billing, Dispensasi & EWS',
  '/portal/keuangan/spp/verifikasi-bukti': 'SPP & Komite — Verifikasi Bukti Transfer & Tagihan Massal',
  '/portal/keuangan/tabungan': 'Tabungan Digital Warga & Umum',
  '/portal/keuangan/tabungan/buka-rekening': 'Tabungan Digital — Buka Rekening',
  '/portal/keuangan/tabungan/transaksi': 'Tabungan Digital — Transaksi Setor / Tarik',
  '/portal/keuangan/tabungan/rekap': 'Tabungan Digital — Rekapitulasi Buku',
  '/portal/keuangan/tabungan/aturan-fee': 'Tabungan Digital — Aturan Fee Penarikan',
  '/portal/keuangan/tabungan/pengayaan': 'Tabungan Digital — Setoran Kolektif, Penarikan & Tutup Kas',
  '/portal/keuangan/honorarium': 'Manajemen Honorarium Guru',
  '/portal/keuangan/honorarium/tarif-jam': 'Honorarium — Tarif JTM & Jam Sekolah',
  '/portal/keuangan/honorarium/jarak-guru': 'Honorarium — Jarak Rumah Guru',
  '/portal/keuangan/honorarium/tugas-tambahan': 'Honorarium — Tugas Tambahan & Tunjangan',
  '/portal/keuangan/honorarium/rekap': 'Honorarium — Generate & Rekap Slip',
  '/portal/layanan/persuratan': 'Persuratan, Arsip Digital & Kartu Pelajar',
  '/portal/layanan/persuratan/template': 'Persuratan — Custom Template & Mail Merge Massal',
  '/portal/layanan/persuratan/tte': 'Persuratan — TTE QR Code PDF & Audit Log',
  '/portal/keuangan/kas-rkas': 'Buku Kas Umum (BKU) & Anggaran BOS / RKAS',
  '/portal/keuangan/rab': 'Pengajuan RAB & Pencairan Dana Internal (2-Tahap)',
  '/portal/sdm/gtk-kinerja': 'SDM GTK — Cuti, Riwayat, PKG & ID Card Digital',
  '/portal/layanan/bk/kasus': 'BK — Akumulasi Poin, SP1–SP3, Konseling & Home Visit',
  '/portal/layanan/guru-wali/tahfidz': "Guru Wali — Progress Tracker Tahfidz & Ujian Tasmi'",
  '/portal/layanan/ekstrakurikuler': 'Ekstrakurikuler & Portofolio Prestasi Siswa',
  '/portal/layanan/perpustakaan': 'Perpustakaan Digital (E-Library)',
  '/portal/layanan/perpustakaan/katalog': 'E-Library — Katalog & Tambah Buku',
  '/portal/layanan/perpustakaan/sirkulasi': 'E-Library — Sirkulasi Buku Fisik',
  '/portal/layanan/perpustakaan/anggota': 'E-Library — Anggota & Kartu Perpustakaan',
  '/portal/layanan/bk': 'Bimbingan Konseling (BK) & Poin Siswa',
  '/portal/layanan/guru-wali': 'Manajemen Guru Wali',
  '/portal/layanan/alumni': 'Tracer Study / Portal Alumni',
  '/portal/siswa/biodata-dokumen': 'Biodata & Dokumen Siswa',
  '/portal/siswa/biodata-dokumen/biodata': 'Biodata Lengkap Siswa',
  '/portal/siswa/biodata-dokumen/dokumen': 'Scan Dokumen Pribadi Siswa',
  '/portal/siswa/jadwal-pelajaran': 'Jadwal Pelajaran Sepekan',
  '/portal/siswa/jadwal-piket': 'Jadwal Piket Kelas',
  '/portal/siswa/tabungan': 'Tabungan Digital Siswa',
  '/portal/siswa/absensi': 'Riwayat Absensi Siswa',
  '/portal/siswa/spp': 'Tagihan & Pembayaran SPP',
  '/portal/siswa/ujian': 'Jadwal & Ruang Ujian',
  '/portal/siswa/bk': 'Catatan Bimbingan Konseling (BK)',
  '/portal/siswa/guru-wali': 'Rekam Jejak Bimbingan Guru Wali',
  '/portal/gtk/biodata-dokumen': 'Biodata & Dokumen GTK',
  '/portal/gtk/biodata-dokumen/biodata': 'Biodata Lengkap GTK',
  '/portal/gtk/biodata-dokumen/dokumen': 'Scan Dokumen Pribadi GTK',
  '/portal/gtk/jadwal-mengajar': 'Jadwal Mengajar Saya',
  '/portal/gtk/jadwal-piket': 'Jadwal Piket GTK Saya',
  '/portal/gtk/presensi-saya': 'Riwayat Presensi GTK Saya',
  '/portal/gtk/tabungan': 'Tabungan Digital GTK',
  '/portal/gtk/honorarium': 'Slip Honorarium Saya',
  '/portal/orang-tua/biodata-dokumen': 'Biodata & Dokumen Orang Tua/Wali',
  '/portal/orang-tua/biodata-dokumen/biodata': 'Biodata Lengkap Orang Tua/Wali',
  '/portal/orang-tua/biodata-dokumen/dokumen': 'Scan Dokumen Pribadi Orang Tua/Wali',
  '/portal/orang-tua/jadwal-pelajaran': 'Jadwal Pelajaran Anak',
  '/portal/orang-tua/jadwal-piket': 'Jadwal Piket Kelas Anak',
  '/portal/orang-tua/tabungan': 'Tabungan Digital Anak',
  '/portal/orang-tua/absensi': 'Riwayat Absensi Anak',
  '/portal/orang-tua/spp': 'Tagihan & Pembayaran SPP Anak',
  '/portal/orang-tua/bk': 'Catatan BK Anak',
  '/portal/orang-tua/guru-wali': 'Rekam Jejak Bimbingan Guru Wali Anak',
  '/portal/akademik/kelas-jadwal/piket-kelas': 'Manajemen Jadwal Piket Kelas',
  '/portal/akademik/kkm': 'Pengaturan Nilai Minimal Ketuntasan (KKM)',
  '/portal/penilaian/monitoring': 'Monitoring Penilaian Seluruh Mapel',
  '/portal/penilaian/leger': 'Leger Nilai Kelas & E-Raport Konsolidasi',
  '/portal/akademik/tahun-ajaran': 'Manajemen Tahun Ajaran, Kenaikan Kelas & Mutasi',
  '/portal/siswa/nilai': 'Rekap Nilai & Penilaian Saya',
  '/portal/orang-tua/nilai': 'Rekap Nilai & Penilaian Anak',
  '/portal/siswa/persuratan': 'Layanan Persuratan & Izin Siswa',
  '/portal/orang-tua/persuratan': 'Layanan Surat, Izin Anak & Edaran',
  '/portal/gtk/persuratan': 'Layanan Persuratan, Surat Tugas & SK GTK',
  '/portal/tabungan-saya': 'Tabungan Digital Saya',
  '/portal/akun/profil': 'Profil Akun',
  '/portal/akun/notifikasi': 'Pusat Notifikasi & Preferensi',
  '/portal/notifikasi/kelola': 'Broadcast, Antrean & Analitik Web Push',
  '/portal/akun/manajemen-pengguna': 'Manajemen Pengguna & Persetujuan Akun',
  '/portal/koperasi-akses': 'Kontrol Akses Modul Koperasi',
  '/portal/akun/monitoring-pwa': 'Monitoring Instalasi PWA',
  '/portal/akun/kata-sandi': 'Ganti Kata Sandi',
  '/portal/akun/mfa': 'Manajemen MFA',
  '/portal/akun/keamanan': 'Keamanan Sesi & Log Audit',
  '/portal/survei/manajemen': 'Survei Evaluasi 360° — Manajemen Periode',
  '/portal/survei/monitoring': 'Survei Evaluasi 360° — Monitoring Ketuntasan',
  '/portal/survei/laporan': 'Survei Evaluasi 360° — Laporan Mutu & Triangulasi',
  '/portal/siswa/survei': 'Survei Evaluasi Akhir Semester (Siswa)',
  '/portal/orang-tua/survei': 'Survei Evaluasi Akhir Semester (Orang Tua / Wali)',
  '/portal/gtk/survei': 'Survei Evaluasi Akhir Semester (GTK)',
  '/portal/cbt': 'Ujian & CBT — Dashboard Overview',
  '/portal/cbt/peserta': 'Ujian & CBT — Peserta & Kartu Ujian',
  '/portal/cbt/ujian': 'Ujian & CBT — Jadwal Ujian & Kuis Harian',
  '/portal/cbt/bank-soal': 'Ujian & CBT — Bank Soal & Progress',
  '/portal/cbt/media': 'Ujian & CBT — Galeri Gambar & Audio R2',
  '/portal/cbt/monitoring': 'Ujian & CBT — Live Monitoring & Pengawasan',
  '/portal/cbt/nilai': 'Ujian & CBT — Hasil, Koreksi Esai & Sinkronisasi Nilai',
  '/portal/cbt/analisis': 'Ujian & CBT — Analisis Butir Soal',
  '/portal/cbt/pengaturan': 'Ujian & CBT — Konfigurasi Sistem & Log Aktivitas',
};

export function matchesTeacherDutyRequirement(
  req?: TeacherDutyRequirement,
  teacherAssignments?: TeacherDutyContext | null
): boolean {
  if (!req || !teacherAssignments) return false;
  switch (req) {
    case 'PICKET':
      return Boolean(teacherAssignments.isPicketTeacher);
    case 'EXAM_SUPERVISOR':
      return Boolean(teacherAssignments.isExamSupervisor);
    case 'EXAM_COMMITTEE':
      return Boolean(teacherAssignments.isExamCommittee);
    case 'PICKET_OR_COMMITTEE':
      return Boolean(
        teacherAssignments.isPicketTeacher || teacherAssignments.isExamCommittee
      );
    case 'SUPERVISOR_OR_COMMITTEE':
      return Boolean(
        teacherAssignments.isExamSupervisor || teacherAssignments.isExamCommittee
      );
    default:
      return false;
  }
}

export function hasNavRuleAccess(
  rule: NavAccessRule,
  userRoles: readonly AppRole[],
  teacherAssignments?: TeacherDutyContext | null
): boolean {
  if (userRoles.length === 0) return false;
  if (!rule.allowedRoles && !rule.requireTeacherDuty) return true;
  if (rule.allowedRoles && hasRolePermission(userRoles, rule.allowedRoles)) {
    return true;
  }
  if (
    rule.requireTeacherDuty &&
    matchesTeacherDutyRequirement(rule.requireTeacherDuty, teacherAssignments)
  ) {
    return true;
  }
  return false;
}

export function canAccessNavPathByRules(
  targetPath: string,
  userRoles: readonly AppRole[],
  teacherAssignments?: TeacherDutyContext | null
): boolean {
  let matchedAnyNavRule = false;
  for (const grp of ACCORDION_GROUPS) {
    const grpAllowed = hasNavRuleAccess(grp, userRoles, teacherAssignments);
    for (const it of grp.items) {
      if (it.path === targetPath) {
        matchedAnyNavRule = true;
        if (grpAllowed && hasNavRuleAccess(it, userRoles, teacherAssignments)) {
          return true;
        }
      }
      if (it.children) {
        const itAllowed = grpAllowed && hasNavRuleAccess(it, userRoles, teacherAssignments);
        for (const ch of it.children) {
          if (ch.path === targetPath) {
            matchedAnyNavRule = true;
            if (itAllowed && hasNavRuleAccess(ch, userRoles, teacherAssignments)) {
              return true;
            }
          }
        }
      }
    }
  }
  return !matchedAnyNavRule;
}

export function buildDynamicPenilaianGroups(
  taughtSubjects: TaughtSubjectMenu[] = []
): AccordionGroup[] {
  return taughtSubjects.map((sub) => {
    const sortedClassrooms = sortClassroomsAsc(sub.classrooms);
    const formatifChildren: NavItem[] = [];

    for (const cls of sortedClassrooms) {
      const gradeChapters = [...sub.chapters]
        .filter((ch) => ch.gradeLevel === cls.gradeLevel)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.chapterNumber - b.chapterNumber);

      for (const ch of gradeChapters) {
        formatifChildren.push({
          href: `/portal/penilaian/${sub.subjectId}/formatif?chapterId=${ch.id}&classroomId=${cls.id}`,
          path: `/portal/penilaian/${sub.subjectId}/formatif`,
          label: `(${cls.name}) ${formatChapterLabel(ch.chapterNumber, ch.title)}`,
          icon: <BookOpen className="w-3 h-3" />,
        });
      }
    }

    if (formatifChildren.length === 0) {
      formatifChildren.push({
        href: `/portal/penilaian/${sub.subjectId}/formatif`,
        path: `/portal/penilaian/${sub.subjectId}/formatif`,
        label: 'Kelola BAB (Formatif)',
        icon: <BookOpen className="w-3 h-3" />,
      });
    }

    return {
      id: `penilaian-${sub.subjectId}`,
      section: 'penilaian',
      label: `Penilaian ${sub.subjectName}`,
      badge: 'Mapel',
      icon: <Award className="w-4 h-4" />,
      items: [
        {
          id: `penilaian-${sub.subjectId}-formatif`,
          label: 'Formatif (Lingkup BAB)',
          icon: <BookOpen className="w-3.5 h-3.5" />,
          children: formatifChildren,
        },
        {
          href: `/portal/penilaian/${sub.subjectId}/sumatif`,
          path: `/portal/penilaian/${sub.subjectId}/sumatif`,
          label: 'Sumatif (Lingkup Materi)',
          icon: <ClipboardCheck className="w-3.5 h-3.5" />,
        },
        {
          href: `/portal/penilaian/${sub.subjectId}/sts`,
          path: `/portal/penilaian/${sub.subjectId}/sts`,
          label: 'STS (Sumatif Tengah Semester)',
          icon: <FileCheck2 className="w-3.5 h-3.5" />,
        },
        {
          href: `/portal/penilaian/${sub.subjectId}/sas`,
          path: `/portal/penilaian/${sub.subjectId}/sas`,
          label: 'SAS (Sumatif Akhir Semester)',
          icon: <FileText className="w-3.5 h-3.5" />,
        },
        {
          href: `/portal/penilaian/${sub.subjectId}/praktik`,
          path: `/portal/penilaian/${sub.subjectId}/praktik`,
          label: 'Praktik',
          icon: <Award className="w-3.5 h-3.5" />,
        },
        {
          href: `/portal/penilaian/${sub.subjectId}/raport`,
          path: `/portal/penilaian/${sub.subjectId}/raport`,
          label: 'Raport',
          icon: <GraduationCap className="w-3.5 h-3.5" />,
        },
      ],
    };
  });
}

export function buildVisibleAccordionGroups(params: {
  userRoles: readonly AppRole[];
  teacherAssignments?: TeacherDutyContext | null;
  canAccessHref: (href?: string) => boolean;
}): AccordionGroup[] {
  const { userRoles, teacherAssignments, canAccessHref } = params;
  if (userRoles.length === 0) return [];

  const staticVisible = ACCORDION_GROUPS.filter((group) =>
    hasNavRuleAccess(group, userRoles, teacherAssignments)
  )
    .map((group) => ({
      ...group,
      items: group.items
        .filter(
          (item) =>
            hasNavRuleAccess(item, userRoles, teacherAssignments) &&
            (!item.href || canAccessHref(item.href))
        )
        .map((item) =>
          item.children
            ? {
                ...item,
                children: item.children.filter(
                  (ch) =>
                    hasNavRuleAccess(ch, userRoles, teacherAssignments) &&
                    (!ch.href || canAccessHref(ch.href))
                ),
              }
            : item
        )
        .filter((item) => !item.children || item.children.length > 0),
    }))
    .filter((group) => group.items.length > 0);

  const dynamicPenilaian = buildDynamicPenilaianGroups(
    teacherAssignments?.taughtSubjects || []
  );

  return [...staticVisible, ...dynamicPenilaian];
}

export function groupAccordionsBySection(
  groups: readonly AccordionGroup[]
): SidebarSection[] {
  return SIDEBAR_SECTION_META.map((meta) => ({
    id: meta.id,
    label: meta.label,
    groups: groups.filter((group) => group.section === meta.id),
  })).filter((section) => section.groups.length > 0);
}
