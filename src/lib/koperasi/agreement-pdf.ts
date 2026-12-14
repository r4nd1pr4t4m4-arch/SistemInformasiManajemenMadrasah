import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { KoperasiStampBoxMm } from '@/lib/koperasi/document-stamper';

export interface InstallmentAgreementPdfInput {
  namaKoperasi: string;
  alamatKoperasi: string;
  installmentCode: string;
  memberCode: string;
  memberName: string;
  memberCategory: string;
  memberPhone: string;
  productName: string;
  cashPrice: number;
  tenorMonths: number;
  monthlyAmount: number;
  totalAmount: number;
  approvedAt: string;
  schedules: {
    installment_number: number;
    due_date: string;
    base_amount: number;
  }[];
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

/**
 * Membangun PDF Surat Perjanjian Cicilan 0% beserta koordinat presisi kotak stempel
 * QR/TTE pada area tanda tangan Pihak Pertama (Pengurus Koperasi).
 */
export function buildInstallmentAgreementPdfWithLayout(input: InstallmentAgreementPdfInput): {
  buffer: Buffer;
  stampBoxMm: KoperasiStampBoxMm;
} {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(input.namaKoperasi.toUpperCase(), 105, 18, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  if (input.alamatKoperasi) {
    doc.text(input.alamatKoperasi, 105, 24, { align: 'center' });
  }

  doc.setDrawColor(16, 185, 129);
  doc.setLineWidth(0.7);
  doc.line(15, 28, 195, 28);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('SURAT PERJANJIAN CICILAN 0% ANGGOTA KOPERASI', 105, 36, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Nomor Kontrak: ${input.installmentCode}`, 105, 42, { align: 'center' });

  let y = 52;
  doc.setFontSize(10);
  doc.text(
    'Pada hari ini disepakati perjanjian fasilitas cicilan 0% (tanpa bunga & tanpa denda) antara:',
    15,
    y
  );
  y += 7;

  const infoRows = [
    ['Pihak Pertama (Koperasi)', input.namaKoperasi],
    ['Pihak Kedua (Anggota)', `${input.memberName} (${input.memberCode})`],
    ['Kategori / No. HP', `${input.memberCategory} / ${input.memberPhone || '-'}`],
    ['Objek Produk', input.productName],
    ['Harga Tunai', fmtRp(input.cashPrice)],
    ['Skema Cicilan', `${input.tenorMonths} Bulan x ${fmtRp(input.monthlyAmount)} / bulan`],
    ['Total Nilai Cicilan', fmtRp(input.totalAmount)],
    ['Tanggal Disetujui', new Date(input.approvedAt).toLocaleDateString('id-ID')],
  ];

  autoTable(doc, {
    startY: y,
    body: infoRows,
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 2.5 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 55 } },
    margin: { left: 15, right: 15 },
  });

  const afterInfoY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 50;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Jadwal Angsuran Bulanan:', 15, afterInfoY + 8);

  autoTable(doc, {
    startY: afterInfoY + 11,
    head: [['Angsuran Ke-', 'Tanggal Jatuh Tempo', 'Nominal Angsuran']],
    body: input.schedules.map((s) => [
      `Bulan ke-${s.installment_number}`,
      new Date(s.due_date).toLocaleDateString('id-ID'),
      fmtRp(s.base_amount),
    ]),
    theme: 'striped',
    headStyles: { fillColor: [5, 150, 105] },
    styles: { fontSize: 8.5, cellPadding: 2 },
    margin: { left: 15, right: 15, bottom: 18 },
  });

  let afterSchedY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 210;

  // Jika ruang di halaman terakhir kurang dari 48mm untuk blok tanda tangan + footer, buat halaman baru
  if (afterSchedY > 236) {
    doc.addPage();
    afterSchedY = 20;
  }

  const sigY = afterSchedY + 12;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(
    'Ketentuan: Pembayaran tepat waktu berhak mendapatkan Poin Loyalitas. Keterlambatan tidak dikenakan denda uang.',
    15,
    sigY - 4
  );

  // Area Pihak Pertama (kiri) — disiapkan ruang kotak stempel QR/TTE presisi
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text('Pihak Pertama (Pengurus Koperasi)', 15, sigY + 4);

  // Area Pihak Kedua (kanan) — tanda tangan manual anggota sendiri
  doc.text('Pihak Kedua (Anggota)', 160, sigY + 4, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.text('( ........................................ )', 160, sigY + 28, { align: 'center' });
  doc.text(input.memberName, 160, sigY + 33, { align: 'center' });

  const stampBoxMm: KoperasiStampBoxMm = {
    xMm: 15,
    yMm: sigY + 7,
    widthMm: 92,
    heightMm: 27,
  };

  const arrayBuffer = doc.output('arraybuffer');
  return {
    buffer: Buffer.from(arrayBuffer),
    stampBoxMm,
  };
}
