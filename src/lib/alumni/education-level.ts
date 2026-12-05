import type { EducationLevel } from '@/types/database';

export type EducationStageGroup = 'DASAR' | 'MENENGAH_PERTAMA' | 'MENENGAH_ATAS';

export const ALL_ALUMNI_ACTIVITIES = [
  'LANJUT_MTS',
  'LANJUT_SMP',
  'LANJUT_MA',
  'LANJUT_SMA',
  'LANJUT_SMK_MAK',
  'KESETARAAN',
  'TIDAK_LANJUT',
  'KULIAH',
  'BEKERJA',
  'WIRAUSAHA',
  'PESANTREN',
  'MENCARI_KERJA',
  'LAINNYA',
] as const;

export type AlumniActivityType = (typeof ALL_ALUMNI_ACTIVITIES)[number];

export const ALL_ENTRY_PATHWAYS = [
  'PRESTASI',
  'ZONASI_DOMISILI',
  'AFIRMASI',
  'TES_MANDIRI',
  'BEASISWA',
  'LAINNYA',
] as const;

export type AlumniEntryPathway = (typeof ALL_ENTRY_PATHWAYS)[number];

export const ACTIVITY_LABELS: Record<AlumniActivityType, string> = {
  LANJUT_MTS: 'Lanjut ke MTs',
  LANJUT_SMP: 'Lanjut ke SMP',
  LANJUT_MA: 'Lanjut ke MA',
  LANJUT_SMA: 'Lanjut ke SMA',
  LANJUT_SMK_MAK: 'Lanjut ke SMK / MAK',
  KESETARAAN: 'Pendidikan Kesetaraan (Paket B/C)',
  TIDAK_LANJUT: 'Tidak Melanjutkan',
  KULIAH: 'Kuliah',
  BEKERJA: 'Bekerja',
  WIRAUSAHA: 'Wirausaha',
  PESANTREN: 'Pondok Pesantren',
  MENCARI_KERJA: 'Mencari Kerja',
  LAINNYA: 'Lainnya',
};

export const ENTRY_PATHWAY_LABELS: Record<AlumniEntryPathway, string> = {
  PRESTASI: 'Jalur Prestasi',
  ZONASI_DOMISILI: 'Zonasi / Domisili',
  AFIRMASI: 'Jalur Afirmasi',
  TES_MANDIRI: 'Tes / Seleksi Mandiri',
  BEASISWA: 'Beasiswa',
  LAINNYA: 'Lainnya',
};

export const EDUCATION_LEVEL_LABELS: Record<EducationLevel, string> = {
  MI: 'MI (Madrasah Ibtidaiyah)',
  SD: 'SD (Sekolah Dasar)',
  MTS: 'MTs (Madrasah Tsanawiyah)',
  SMP: 'SMP (Sekolah Menengah Pertama)',
  MA: 'MA (Madrasah Aliyah)',
  SMA: 'SMA (Sekolah Menengah Atas)',
  SMK: 'SMK (Sekolah Menengah Kejuruan)',
  MAK: 'MAK (Madrasah Aliyah Kejuruan)',
};

export function getEducationStageGroup(level?: string | null): EducationStageGroup {
  const norm = (level || 'MA').toUpperCase();
  if (norm === 'MI' || norm === 'SD') return 'DASAR';
  if (norm === 'MTS' || norm === 'SMP') return 'MENENGAH_PERTAMA';
  return 'MENENGAH_ATAS';
}

export function getActivitiesForEducationLevel(level?: string | null): AlumniActivityType[] {
  const group = getEducationStageGroup(level);
  if (group === 'DASAR') {
    return ['LANJUT_MTS', 'LANJUT_SMP', 'PESANTREN', 'KESETARAAN', 'TIDAK_LANJUT', 'LAINNYA'];
  }
  if (group === 'MENENGAH_PERTAMA') {
    return [
      'LANJUT_MA',
      'LANJUT_SMA',
      'LANJUT_SMK_MAK',
      'PESANTREN',
      'KESETARAAN',
      'TIDAK_LANJUT',
      'BEKERJA',
      'LAINNYA',
    ];
  }
  return ['KULIAH', 'BEKERJA', 'WIRAUSAHA', 'PESANTREN', 'MENCARI_KERJA', 'LAINNYA'];
}

export function getActivityFieldLabels(level?: string | null): {
  institutionLabel: string;
  institutionPlaceholder: string;
  majorLabel: string;
  majorPlaceholder: string;
} {
  const group = getEducationStageGroup(level);
  if (group === 'DASAR') {
    return {
      institutionLabel: 'Nama MTs / SMP / Pesantren Tujuan',
      institutionPlaceholder: 'Mis. MTsN 1 Kota / SMPN 2 / Ponpes Al-Hikmah',
      majorLabel: 'Program / Kelas Unggulan',
      majorPlaceholder: 'Mis. Kelas Tahfidz / Reguler / Bilingual',
    };
  }
  if (group === 'MENENGAH_PERTAMA') {
    return {
      institutionLabel: 'Nama MA / SMA / SMK / Pesantren Tujuan',
      institutionPlaceholder: 'Mis. MAN Insan Cendekia / SMAN 1 / SMKN 2',
      majorLabel: 'Peminatan / Kompetensi Keahlian',
      majorPlaceholder: 'Mis. IPA / Keagamaan / TKJ / Tata Busana',
    };
  }
  return {
    institutionLabel: 'Nama Kampus / Perusahaan / Usaha / Pesantren',
    institutionPlaceholder: 'Mis. UIN Jakarta / PT Telkom / Ponpes Lirboyo',
    majorLabel: 'Program Studi / Jabatan / Bidang Usaha',
    majorPlaceholder: 'Mis. Teknik Informatika / Staff Admin / Kuliner',
  };
}

export function isContinuingStudyActivity(activity: string): boolean {
  return [
    'LANJUT_MTS',
    'LANJUT_SMP',
    'LANJUT_MA',
    'LANJUT_SMA',
    'LANJUT_SMK_MAK',
    'KESETARAAN',
    'KULIAH',
    'PESANTREN',
  ].includes(activity);
}
