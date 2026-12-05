import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import { buildVerificationUrl } from '@/lib/verification/document-verify';
import {
  getFundingSourceLabel,
  INDONESIAN_MONTHS,
  type CashbookPaymentChannel,
  type CashbookTaxStatus,
  type CashbookTaxType,
  type FinanceFundingSource,
  type FinanceTerminology,
  type SpjChecklist,
} from '@/lib/domain/finance-terminology';

export interface BudgetRow {
  id: string;
  fiscal_year: number;
  is_archived?: boolean;
  funding_source: FinanceFundingSource | string;
  snp_standard?: string | null;
  bos_component?: string | null;
  code: string;
  name: string;
  allocated_amount: number;
  q1_plan: number;
  q2_plan: number;
  q3_plan: number;
  q4_plan: number;
  stage1_plan: number;
  stage2_plan: number;
  spent_amount: number;
  remaining_amount: number;
  absorption_pct: number;
  notes?: string | null;
}

export interface CashbookRow {
  id: string;
  entry_date: string;
  fiscal_year?: number;
  entry_month?: number;
  is_archived?: boolean;
  entry_type: 'MASUK' | 'KELUAR';
  funding_source: FinanceFundingSource | string;
  payment_channel: CashbookPaymentChannel;
  category: string;
  description: string;
  amount: number;
  reference_no: string | null;
  receipt_url: string | null;
  tax_type: CashbookTaxType;
  tax_amount: number;
  tax_status: CashbookTaxStatus;
  tax_ntpn?: string | null;
  tax_paid_date?: string | null;
  spj_checklist: SpjChecklist;
  spj_readiness: {
    completed: number;
    total: number;
    pct: number;
    isComplete: boolean;
  };
  is_month_closed: boolean;
  source_module?: string;
  linked_facility_id?: string | null;
  budget?: {
    id?: string;
    code: string;
    name: string;
    fiscal_year?: number;
    snp_standard?: string | null;
  } | null;
}

export interface MonthlyClosingRow {
  id: string;
  fiscal_year: number;
  month: number;
  funding_source: string;
  opening_balance: number;
  total_in: number;
  total_out: number;
  closing_balance: number;
  cash_on_hand: number;
  bank_balance: number;
  tax_unpaid_amount: number;
  status: 'OPEN' | 'CLOSED';
  notes?: string | null;
  verification_code: string | null;
  closed_by_name?: string | null;
  closed_at: string;
  reopen_count: number;
  last_reopen_reason?: string | null;
  last_reopen_at?: string | null;
}

export interface SnpSummaryRow {
  code: string;
  number: number;
  shortLabel: string;
  label: string;
  allocated: number;
  spent: number;
  remaining: number;
  absorptionPct: number;
  budgetCount: number;
}

export interface SubsidiarySummary {
  tunai: { totalIn: number; totalOut: number; balance: number };
  bank: { totalIn: number; totalOut: number; balance: number };
  nonTunai: { totalIn: number; totalOut: number; balance: number };
  pajak: {
    totalCollected: number;
    totalPaid: number;
    totalUnpaid: number;
    unpaidCount: number;
  };
  spj: {
    totalExpenseEntries: number;
    completeCount: number;
    incompleteCount: number;
    readinessPct: number;
  };
}

export interface FinancePermissions {
  canManageAll: boolean;
  canManageKomiteOnly: boolean;
  canManageAny: boolean;
  canReopenClosing: boolean;
  canCloseMonth: boolean;
}

export interface InstitutionInfo {
  name: string;
  short_name?: string | null;
  address?: string | null;
  headmaster_name?: string | null;
  head_title_label?: string | null;
}

export function formatRupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n || 0);
}

export function getTodayWibIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

export function getCurrentWibYear(): number {
  const parsed = Number(getTodayWibIso().slice(0, 4));
  return Number.isFinite(parsed) && parsed >= 2020 ? parsed : new Date().getFullYear();
}

export function isSafeReceiptUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url.trim()) || url.trim().startsWith('/');
}

export async function exportMonthlyClosingCertificatePdf(params: {
  closing: MonthlyClosingRow;
  terminology: FinanceTerminology;
  institution: InstitutionInfo;
}) {
  const { closing, terminology, institution } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const monthLabel = INDONESIAN_MONTHS[(closing.month || 1) - 1] || String(closing.month);
  const sourceLabel =
    closing.funding_source === 'ALL'
      ? 'Semua Sumber Dana'
      : getFundingSourceLabel(closing.funding_source, terminology);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text(institution.name.toUpperCase(), 105, 18, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  if (institution.address) {
    doc.text(institution.address, 105, 24, { align: 'center' });
  }
  doc.setDrawColor(16, 185, 129);
  doc.setLineWidth(0.6);
  doc.line(14, 28, 196, 28);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('BERITA ACARA PEMERIKSAAN & TUTUP BUKU KAS UMUM (BKU)', 105, 37, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    `Periode: ${monthLabel} ${closing.fiscal_year}  •  Acuan: ${terminology.planShort} (${terminology.grantShort})`,
    105,
    43,
    { align: 'center' }
  );

  autoTable(doc, {
    startY: 50,
    theme: 'grid',
    headStyles: { fillColor: [6, 95, 70], textColor: 255, fontSize: 9 },
    bodyStyles: { fontSize: 9 },
    head: [['Komponen Pemeriksaan Kas', 'Keterangan / Nominal']],
    body: [
      ['Periode Tutup Buku', `${monthLabel} ${closing.fiscal_year}`],
      ['Sumber Dana', sourceLabel],
      ['Status Kunci Buku', closing.status === 'CLOSED' ? 'TERKUNCI (CLOSED)' : 'DIBUKA KEMBALI (OPEN)'],
      ['Saldo Awal Periode', formatRupiah(closing.opening_balance)],
      ['Total Penerimaan Bulan Ini', formatRupiah(closing.total_in)],
      ['Total Pengeluaran Bulan Ini', formatRupiah(closing.total_out)],
      ['Saldo Akhir Buku Kas Umum', formatRupiah(closing.closing_balance)],
      ['Rincian Kas Tunai (Cash on Hand)', formatRupiah(closing.cash_on_hand)],
      ['Rincian Saldo Bank & Non-Tunai', formatRupiah(closing.bank_balance)],
      ['Pajak Belum Disetor (Periode Ini)', formatRupiah(closing.tax_unpaid_amount)],
      ['Catatan Bendahara', closing.notes || '-'],
    ],
  });

  const lastY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 145) + 12;

  // QR Verifikasi
  if (closing.verification_code) {
    try {
      const verifyUrl = buildVerificationUrl({
        ref: closing.verification_code,
        type: 'BA_TUTUP_KAS_BKU',
      });
      const qrDataUrl = await QRCode.toDataURL(verifyUrl, { width: 120, margin: 1 });
      doc.addImage(qrDataUrl, 'PNG', 16, lastY, 26, 26);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'bold');
      doc.text('Verifikasi Keaslian Dokumen', 45, lastY + 6);
      doc.setFont('helvetica', 'normal');
      doc.text(`Kode Referensi: ${closing.verification_code}`, 45, lastY + 11);
      doc.text('Pindai QR atau kunjungi menu /verifikasi pada portal resmi lembaga.', 45, lastY + 16);
      doc.text(
        `Waktu Tutup Buku: ${new Date(closing.closed_at).toLocaleString('id-ID')}`,
        45,
        lastY + 21
      );
    } catch {
      // Abaikan jika QR gagal dirender
    }
  }

  const sigY = lastY + 36;
  doc.setFontSize(9);
  doc.setFont('helvetica', 'normal');
  doc.text('Mengetahui,', 30, sigY);
  doc.text(institution.head_title_label || terminology.headLabel, 30, sigY + 5);
  doc.setFont('helvetica', 'bold');
  doc.text(institution.headmaster_name || '________________________', 30, sigY + 24);

  doc.setFont('helvetica', 'normal');
  doc.text('Disusun & Disahkan oleh,', 130, sigY);
  doc.text(
    closing.funding_source === 'KOMITE' ? 'Bendahara Komite' : 'Bendahara Lembaga',
    130,
    sigY + 5
  );
  doc.setFont('helvetica', 'bold');
  doc.text(closing.closed_by_name || '________________________', 130, sigY + 24);

  doc.save(
    `BA-Tutup-Kas-${terminology.planShort}-${closing.fiscal_year}-${String(closing.month).padStart(2, '0')}.pdf`
  );
}
