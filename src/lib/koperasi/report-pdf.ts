import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { KoperasiReportSubType } from '@/lib/koperasi/types';
import type { KoperasiStampBoxMm } from '@/lib/koperasi/document-stamper';

export interface KoperasiReportPdfInput {
  namaKoperasi: string;
  alamatKoperasi: string;
  reportType: KoperasiReportSubType;
  periodLabel: string;
  generatedAt: Date;
  rows: Record<string, unknown>[];
  summaryMetrics?: { label: string; value: string }[];
}

const REPORT_TITLES: Record<KoperasiReportSubType, string> = {
  RINGKASAN: 'LAPORAN RINGKASAN KEUANGAN & OPERASIONAL KOPERASI',
  SIMPANAN: 'LAPORAN MUTASI SIMPANAN ANGGOTA KOPERASI',
  TRANSAKSI: 'LAPORAN TRANSAKSI PENJUALAN KOPERASI',
  CICILAN: 'LAPORAN KONTRAK CICILAN 0% KOPERASI',
};

export function getKoperasiReportDisplayTitle(
  reportType: KoperasiReportSubType,
  periodLabel: string
): string {
  const labelMap: Record<KoperasiReportSubType, string> = {
    RINGKASAN: 'Laporan Ringkasan Koperasi',
    SIMPANAN: 'Laporan Simpanan Koperasi',
    TRANSAKSI: 'Laporan Transaksi Koperasi',
    CICILAN: 'Laporan Cicilan Koperasi',
  };
  return `${labelMap[reportType] || 'Laporan Koperasi'} (${periodLabel})`;
}

/**
 * Membangun PDF Laporan Keuangan & Operasional Koperasi di server
 * lengkap dengan blok tanda tangan Pengurus Koperasi untuk stempel QR / TTE.
 */
export function buildKoperasiReportPdfWithLayout(input: KoperasiReportPdfInput): {
  buffer: Buffer;
  stampBoxMm: KoperasiStampBoxMm;
} {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // Kop Koperasi
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(input.namaKoperasi.toUpperCase(), 105, 16, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  if (input.alamatKoperasi) {
    doc.text(input.alamatKoperasi, 105, 22, { align: 'center' });
  }

  doc.setDrawColor(5, 150, 105);
  doc.setLineWidth(0.7);
  doc.line(14, 26, 196, 26);

  // Judul Laporan
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(REPORT_TITLES[input.reportType] || 'LAPORAN KOPERASI', 105, 33, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const dateStr = input.generatedAt.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  doc.text(`Periode: ${input.periodLabel}   |   Tanggal Terbit: ${dateStr}`, 105, 39, {
    align: 'center',
  });

  let startY = 45;

  if (input.summaryMetrics && input.summaryMetrics.length > 0 && input.reportType !== 'RINGKASAN') {
    autoTable(doc, {
      startY,
      body: input.summaryMetrics.map((m) => [m.label, m.value]),
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2 },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 65 } },
      margin: { left: 14, right: 14 },
    });
    startY =
      ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY) +
      6;
  }

  const cols =
    input.rows.length > 0 ? Object.keys(input.rows[0]).slice(0, 6) : ['Keterangan'];
  const body =
    input.rows.length > 0
      ? input.rows.slice(0, 150).map((r) => cols.map((c) => String(r[c] ?? '-')))
      : [['Tidak ada data untuk periode yang dipilih.']];

  autoTable(doc, {
    startY,
    head: [cols],
    body,
    theme: 'striped',
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [5, 150, 105] },
    margin: { left: 14, right: 14, bottom: 20 },
  });

  let afterTableY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 210;

  if (afterTableY > 232) {
    doc.addPage();
    afterTableY = 20;
  }

  const sigY = afterTableY + 12;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Diterbitkan pada ${dateStr}`, 110, sigY);
  doc.setFont('helvetica', 'bold');
  doc.text(`Pengurus ${input.namaKoperasi}`, 110, sigY + 5);

  const stampBoxMm: KoperasiStampBoxMm = {
    xMm: 104,
    yMm: sigY + 8,
    widthMm: 92,
    heightMm: 27,
  };

  const arrayBuffer = doc.output('arraybuffer');
  return {
    buffer: Buffer.from(arrayBuffer),
    stampBoxMm,
  };
}
