import type { EducationLevel, InstitutionType } from '@/types/database';

export type FinanceFundingSource =
  | 'BOS'
  | 'BOSP_REGULER'
  | 'BOSP_KINERJA'
  | 'BOSDA'
  | 'KOMITE'
  | 'YAYASAN'
  | 'ZIS_WAKAF'
  | 'UNIT_PRODUKSI'
  | 'HIBAH'
  | 'LAINNYA';

export type SnpStandardCode =
  | 'SNP_1_KOMPETENSI_LULUSAN'
  | 'SNP_2_ISI'
  | 'SNP_3_PROSES'
  | 'SNP_4_PTK'
  | 'SNP_5_SARPRAS'
  | 'SNP_6_PENGELOLAAN'
  | 'SNP_7_PEMBIAYAAN'
  | 'SNP_8_PENILAIAN';

export type CashbookPaymentChannel = 'TUNAI' | 'BANK' | 'NON_TUNAI';

export type CashbookTaxType =
  | 'NONE'
  | 'PPN'
  | 'PPH_21'
  | 'PPH_22'
  | 'PPH_23'
  | 'PAJAK_DAERAH';

export type CashbookTaxStatus = 'TIDAK_ADA' | 'BELUM_SETOR' | 'SUDAH_SETOR';

export interface SpjChecklist {
  kuitansi: boolean;
  nota_faktur: boolean;
  bukti_pajak: boolean;
  dokumentasi_foto: boolean;
  bast: boolean;
}

export const DEFAULT_SPJ_CHECKLIST: SpjChecklist = {
  kuitansi: false,
  nota_faktur: false,
  bukti_pajak: false,
  dokumentasi_foto: false,
  bast: false,
};

export const SPJ_CHECKLIST_ITEMS: { key: keyof SpjChecklist; label: string }[] = [
  { key: 'kuitansi', label: 'Kuitansi Sah' },
  { key: 'nota_faktur', label: 'Nota / Faktur' },
  { key: 'bukti_pajak', label: 'Bukti Setor Pajak' },
  { key: 'dokumentasi_foto', label: 'Foto Dokumentasi' },
  { key: 'bast', label: 'BAST / Daftar Hadir' },
];

export const SNP_STANDARDS: { code: SnpStandardCode; number: number; shortLabel: string; label: string }[] = [
  {
    code: 'SNP_1_KOMPETENSI_LULUSAN',
    number: 1,
    shortLabel: '1. SKL',
    label: '1. Pengembangan Standar Kompetensi Lulusan',
  },
  {
    code: 'SNP_2_ISI',
    number: 2,
    shortLabel: '2. Isi',
    label: '2. Pengembangan Standar Isi',
  },
  {
    code: 'SNP_3_PROSES',
    number: 3,
    shortLabel: '3. Proses',
    label: '3. Pengembangan Standar Proses',
  },
  {
    code: 'SNP_4_PTK',
    number: 4,
    shortLabel: '4. PTK',
    label: '4. Pengembangan Pendidik & Tenaga Kependidikan',
  },
  {
    code: 'SNP_5_SARPRAS',
    number: 5,
    shortLabel: '5. Sarpras',
    label: '5. Pengembangan Sarana & Prasarana',
  },
  {
    code: 'SNP_6_PENGELOLAAN',
    number: 6,
    shortLabel: '6. Pengelolaan',
    label: '6. Pengembangan Standar Pengelolaan',
  },
  {
    code: 'SNP_7_PEMBIAYAAN',
    number: 7,
    shortLabel: '7. Pembiayaan',
    label: '7. Pengembangan Standar Pembiayaan',
  },
  {
    code: 'SNP_8_PENILAIAN',
    number: 8,
    shortLabel: '8. Penilaian',
    label: '8. Pengembangan & Implementasi Penilaian',
  },
];

export const BOS_COMPONENTS: { code: string; label: string }[] = [
  { code: 'PPDB', label: 'Penerimaan Peserta Didik Baru (PPDB)' },
  { code: 'PERPUSTAKAAN', label: 'Pengembangan Perpustakaan & Literasi' },
  { code: 'PEMBELAJARAN_EKSKUL', label: 'Kegiatan Pembelajaran & Ekstrakurikuler' },
  { code: 'ASESMEN_EVALUASI', label: 'Asesmen & Evaluasi Pembelajaran' },
  { code: 'ADMINISTRASI', label: 'Administrasi Kegiatan Satuan Pendidikan' },
  { code: 'PENGEMBANGAN_PROFESI', label: 'Pengembangan Profesi GTK' },
  { code: 'DAYA_JASA', label: 'Langganan Daya & Jasa (Listrik/Internet/Air)' },
  { code: 'PEMELIHARAAN_SARPRAS', label: 'Pemeliharaan Sarana & Prasarana' },
  { code: 'MULTIMEDIA_TIK', label: 'Penyediaan Alat Multimedia / TIK' },
  { code: 'HONORARIUM', label: 'Pembayaran Honorarium GTK Non-ASN' },
  { code: 'OPERASIONAL_LAINNYA', label: 'Operasional & Dukungan Mutu Lainnya' },
];

export const TAX_TYPE_OPTIONS: { code: CashbookTaxType; label: string }[] = [
  { code: 'NONE', label: 'Tanpa Pajak' },
  { code: 'PPN', label: 'PPN' },
  { code: 'PPH_21', label: 'PPh Pasal 21' },
  { code: 'PPH_22', label: 'PPh Pasal 22' },
  { code: 'PPH_23', label: 'PPh Pasal 23' },
  { code: 'PAJAK_DAERAH', label: 'Pajak Daerah / Restoran' },
];

export const PAYMENT_CHANNEL_OPTIONS: { code: CashbookPaymentChannel; label: string }[] = [
  { code: 'TUNAI', label: 'Kas Tunai' },
  { code: 'BANK', label: 'Rekening Bank' },
  { code: 'NON_TUNAI', label: 'Non-Tunai / QRIS / VA' },
];

export const ALL_FUNDING_SOURCES: FinanceFundingSource[] = [
  'BOS',
  'BOSP_REGULER',
  'BOSP_KINERJA',
  'BOSDA',
  'KOMITE',
  'YAYASAN',
  'ZIS_WAKAF',
  'UNIT_PRODUKSI',
  'HIBAH',
  'LAINNYA',
];

export interface FinanceTerminology {
  isMadrasah: boolean;
  institutionType: InstitutionType;
  educationLevel: EducationLevel;
  planShort: 'RKAM' | 'RKAS';
  planFull: string;
  grantShort: string;
  grantFull: string;
  moduleNavLabel: string;
  modulePageTitle: string;
  externalSystemLabel: string;
  committeeLabel: string;
  headLabel: string;
  fundingSources: { code: FinanceFundingSource; label: string }[];
}

export function resolveFinanceTerminology(
  institutionType?: InstitutionType | string | null,
  educationLevel?: EducationLevel | string | null
): FinanceTerminology {
  const normalizedType: InstitutionType =
    String(institutionType || 'MADRASAH').toUpperCase() === 'SEKOLAH' ? 'SEKOLAH' : 'MADRASAH';
  const isMadrasah = normalizedType === 'MADRASAH';
  const normalizedLevel = (
    educationLevel ? String(educationLevel).toUpperCase() : isMadrasah ? 'MA' : 'SMA'
  ) as EducationLevel;

  if (isMadrasah) {
    return {
      isMadrasah: true,
      institutionType: 'MADRASAH',
      educationLevel: normalizedLevel,
      planShort: 'RKAM',
      planFull: 'Rencana Kerja dan Anggaran Madrasah',
      grantShort: 'BOS Madrasah',
      grantFull: 'Bantuan Operasional Sekolah Madrasah',
      moduleNavLabel: 'Buku Kas Umum & BOS/RKAM',
      modulePageTitle: 'Buku Kas Umum (BKU) & Anggaran BOS / RKAM',
      externalSystemLabel: 'e-RKAM & EDM (Kemenag)',
      committeeLabel: 'Komite Madrasah',
      headLabel: 'Kepala Madrasah',
      fundingSources: [
        { code: 'BOS', label: 'BOS Madrasah' },
        { code: 'KOMITE', label: 'Dana Komite Madrasah' },
        { code: 'YAYASAN', label: 'Dana Yayasan' },
        { code: 'ZIS_WAKAF', label: 'Infaq / ZIS / Wakaf Pendidikan' },
        { code: 'HIBAH', label: 'Hibah / Bantuan Khusus' },
        { code: 'LAINNYA', label: 'Sumber Dana Lainnya' },
      ],
    };
  }

  const isVocational = normalizedLevel === 'SMK';
  const schoolSources: { code: FinanceFundingSource; label: string }[] = [
    { code: 'BOS', label: 'BOSP Reguler (BOS)' },
    { code: 'BOSP_KINERJA', label: 'BOSP Kinerja' },
    { code: 'BOSDA', label: 'BOSDA / Bantuan Daerah' },
    { code: 'KOMITE', label: 'Dana Komite Sekolah' },
    { code: 'YAYASAN', label: 'Dana Yayasan' },
    ...(isVocational ? [{ code: 'UNIT_PRODUKSI' as FinanceFundingSource, label: 'Unit Produksi / TEFA' }] : []),
    { code: 'HIBAH', label: 'Hibah / CSR' },
    { code: 'LAINNYA', label: 'Sumber Dana Lainnya' },
  ];

  return {
    isMadrasah: false,
    institutionType: 'SEKOLAH',
    educationLevel: normalizedLevel,
    planShort: 'RKAS',
    planFull: 'Rencana Kegiatan dan Anggaran Sekolah',
    grantShort: 'BOSP',
    grantFull: 'Bantuan Operasional Satuan Pendidikan',
    moduleNavLabel: 'Buku Kas Umum & BOSP/RKAS',
    modulePageTitle: 'Buku Kas Umum (BKU) & Anggaran BOSP / RKAS',
    externalSystemLabel: 'ARKAS & Rapor Pendidikan (Kemendikdasmen)',
    committeeLabel: 'Komite Sekolah',
    headLabel: 'Kepala Sekolah',
    fundingSources: schoolSources,
  };
}

export function getFundingSourceLabel(
  source: string | null | undefined,
  terminology: FinanceTerminology
): string {
  const code = String(source || 'LAINNYA').toUpperCase();
  const matched = terminology.fundingSources.find((s) => s.code === code);
  if (matched) return matched.label;
  const fallbackMap: Record<string, string> = {
    BOS: terminology.isMadrasah ? 'BOS Madrasah' : 'BOSP Reguler (BOS)',
    BOSP_REGULER: 'BOSP Reguler',
    BOSP_KINERJA: 'BOSP Kinerja',
    BOSDA: 'BOSDA',
    KOMITE: terminology.committeeLabel,
    YAYASAN: 'Yayasan',
    ZIS_WAKAF: 'Infaq / ZIS / Wakaf',
    UNIT_PRODUKSI: 'Unit Produksi / TEFA',
    HIBAH: 'Hibah',
    LAINNYA: 'Lainnya',
  };
  return fallbackMap[code] || code;
}

export function getSnpLabel(code: string | null | undefined): string {
  if (!code) return 'Belum Dipetakan (SNP)';
  const found = SNP_STANDARDS.find((s) => s.code === code);
  return found ? found.label : code;
}

export function normalizeSpjChecklist(raw: unknown): SpjChecklist {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SPJ_CHECKLIST };
  const obj = raw as Record<string, unknown>;
  return {
    kuitansi: Boolean(obj.kuitansi),
    nota_faktur: Boolean(obj.nota_faktur),
    bukti_pajak: Boolean(obj.bukti_pajak),
    dokumentasi_foto: Boolean(obj.dokumentasi_foto),
    bast: Boolean(obj.bast),
  };
}

export function computeSpjReadiness(
  checklist: SpjChecklist,
  hasTax: boolean
): { completed: number; total: number; pct: number; isComplete: boolean } {
  const requiredKeys: (keyof SpjChecklist)[] = hasTax
    ? ['kuitansi', 'nota_faktur', 'bukti_pajak', 'dokumentasi_foto', 'bast']
    : ['kuitansi', 'nota_faktur', 'dokumentasi_foto', 'bast'];
  const completed = requiredKeys.filter((k) => checklist[k]).length;
  const total = requiredKeys.length;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 100;
  return { completed, total, pct, isComplete: completed === total };
}

export function evaluateBudgetGuardrail(
  allocatedAmount: number,
  currentSpent: number,
  additionalExpense: number
): {
  projectedSpent: number;
  projectedPct: number;
  level: 'OK' | 'WARNING' | 'EXCEEDED';
  exceededBy: number;
} {
  const allocated = Math.max(0, Number(allocatedAmount) || 0);
  const projectedSpent = Math.max(0, Number(currentSpent) || 0) + Math.max(0, Number(additionalExpense) || 0);
  if (allocated <= 0) {
    return {
      projectedSpent,
      projectedPct: projectedSpent > 0 ? 100 : 0,
      level: projectedSpent > 0 ? 'EXCEEDED' : 'OK',
      exceededBy: projectedSpent,
    };
  }
  const projectedPct = Math.round((projectedSpent / allocated) * 100);
  if (projectedSpent > allocated) {
    return {
      projectedSpent,
      projectedPct,
      level: 'EXCEEDED',
      exceededBy: projectedSpent - allocated,
    };
  }
  if (projectedPct >= 90) {
    return {
      projectedSpent,
      projectedPct,
      level: 'WARNING',
      exceededBy: 0,
    };
  }
  return {
    projectedSpent,
    projectedPct,
    level: 'OK',
    exceededBy: 0,
  };
}

export function isMonthClosedForFundingSource(
  closings: Array<{
    fiscal_year: number;
    month: number;
    funding_source: string;
    status: string;
  }>,
  fiscalYear: number,
  month: number,
  fundingSource: string
): boolean {
  const normalizedSource = String(fundingSource || 'BOS').toUpperCase();
  return closings.some(
    (c) =>
      Number(c.fiscal_year) === fiscalYear &&
      Number(c.month) === month &&
      c.status === 'CLOSED' &&
      (c.funding_source === 'ALL' || c.funding_source === normalizedSource)
  );
}

export const INDONESIAN_MONTHS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

export interface FinanceTransparencyConfig {
  enabled: boolean;
  show_rkam_rkas: boolean;
  show_komite_spp: boolean;
  show_savings_stats: boolean;
  show_savings_aum: boolean;
  show_philanthropy_summary: boolean;
  public_note: string;
}

export const DEFAULT_TRANSPARENCY_CONFIG: FinanceTransparencyConfig = {
  enabled: false,
  show_rkam_rkas: true,
  show_komite_spp: true,
  show_savings_stats: true,
  show_savings_aum: false,
  show_philanthropy_summary: false,
  public_note: '',
};

export function normalizeTransparencyConfig(raw: unknown): FinanceTransparencyConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_TRANSPARENCY_CONFIG };
  const obj = raw as Record<string, unknown>;
  return {
    enabled: Boolean(obj.enabled),
    show_rkam_rkas: obj.show_rkam_rkas !== undefined ? Boolean(obj.show_rkam_rkas) : true,
    show_komite_spp: obj.show_komite_spp !== undefined ? Boolean(obj.show_komite_spp) : true,
    show_savings_stats:
      obj.show_savings_stats !== undefined ? Boolean(obj.show_savings_stats) : true,
    show_savings_aum: Boolean(obj.show_savings_aum),
    show_philanthropy_summary: Boolean(obj.show_philanthropy_summary),
    public_note: typeof obj.public_note === 'string' ? obj.public_note.slice(0, 600) : '',
  };
}

export interface MonthlyCashflowPoint {
  month: number;
  label: string;
  totalIn: number;
  totalOut: number;
  net: number;
}

export function computeMonthlyCashflowSeries(
  entries: Array<{ entry_date: string; entry_type: string; amount: number }>,
  fiscalYear: number
): MonthlyCashflowPoint[] {
  const buckets: MonthlyCashflowPoint[] = INDONESIAN_MONTHS.map((label, idx) => ({
    month: idx + 1,
    label: label.slice(0, 3),
    totalIn: 0,
    totalOut: 0,
    net: 0,
  }));

  for (const e of entries) {
    if (!e.entry_date || Number(e.entry_date.slice(0, 4)) !== fiscalYear) continue;
    const mIdx = Number(e.entry_date.slice(5, 7)) - 1;
    if (mIdx < 0 || mIdx > 11) continue;
    const amt = Math.max(0, Number(e.amount) || 0);
    if (e.entry_type === 'MASUK') buckets[mIdx].totalIn += amt;
    else buckets[mIdx].totalOut += amt;
  }

  for (const b of buckets) {
    b.net = b.totalIn - b.totalOut;
  }
  return buckets;
}
