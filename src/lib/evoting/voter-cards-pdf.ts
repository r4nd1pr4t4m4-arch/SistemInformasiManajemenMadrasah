import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';

export interface VoterCardItem {
  identifier: string;
  name: string;
  className: string;
  pin: string;
  hasVoted: boolean;
}

export async function generateVoterCardsPdfBuffer(params: {
  electionTitle: string;
  institutionName: string;
  appBaseUrl: string;
  mode: 'cards' | 'pin_list';
  voters: VoterCardItem[];
}): Promise<Buffer> {
  const { electionTitle, institutionName, appBaseUrl, mode, voters } = params;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  if (mode === 'pin_list') {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13);
    doc.text(institutionName.toUpperCase(), 105, 14, { align: 'center' });
    doc.setFontSize(11);
    doc.text(`DAFTAR PEMILIH & PIN — ${electionTitle}`, 105, 20, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(
      `Dicetak: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB | Total: ${voters.length} pemilih`,
      105,
      25,
      { align: 'center' }
    );

    autoTable(doc, {
      startY: 30,
      head: [['No', 'ID Pemilih', 'Nama Lengkap', 'Kelas / Unit', 'PIN 5-Digit', 'Status']],
      body: voters.map((v, idx) => [
        String(idx + 1),
        v.identifier,
        v.name,
        v.className,
        v.pin,
        v.hasVoted ? 'Sudah Memilih' : 'Belum Memilih',
      ]),
      styles: { fontSize: 8.5, cellPadding: 2.2 },
      headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: 'bold' },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center' },
        1: { cellWidth: 34 },
        4: { cellWidth: 22, halign: 'center', fontStyle: 'bold' },
        5: { cellWidth: 28, halign: 'center' },
      },
    });

    return Buffer.from(doc.output('arraybuffer'));
  }

  // Mode 'cards': 8 kartu per halaman A4 (2 kolom × 4 baris)
  const marginX = 10;
  const marginY = 10;
  const gapX = 6;
  const gapY = 6;
  const cardW = (210 - marginX * 2 - gapX) / 2; // 92mm
  const cardH = (297 - marginY * 2 - gapY * 3) / 4; // 64.75mm
  const cleanBase = appBaseUrl.replace(/\/$/, '');

  for (let i = 0; i < voters.length; i += 1) {
    if (i > 0 && i % 8 === 0) {
      doc.addPage();
    }
    const idxOnPage = i % 8;
    const col = idxOnPage % 2;
    const row = Math.floor(idxOnPage / 2);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + row * (cardH + gapY);
    const v = voters[i];

    // Border kartu
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.35);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'S');

    // Header biru
    doc.setFillColor(37, 99, 235);
    doc.roundedRect(x, y, cardW, 13, 2.5, 2.5, 'F');
    doc.rect(x, y + 9, cardW, 4, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('KARTU PEMILIH eVOTING', x + 3.5, y + 5.3);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(institutionName.slice(0, 42), x + 3.5, y + 9.5);

    // Judul pemilihan
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    const titleLines = doc.splitTextToSize(electionTitle, cardW - 7);
    doc.text(titleLines[0] || electionTitle, x + 3.5, y + 18);

    // Info pemilih (kiri)
    const infoX = x + 3.5;
    const infoW = cardW - 31;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Nama Pemilih', infoX, y + 23.5);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    const nameLines = doc.splitTextToSize(v.name, infoW);
    doc.text(nameLines[0] || v.name, infoX, y + 27.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('Kelas / Unit', infoX, y + 32.5);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text(v.className.slice(0, 26), infoX, y + 36.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text('ID Pemilih', infoX, y + 41.2);
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text(v.identifier, infoX, y + 45);

    // Kotak PIN
    doc.setFillColor(239, 246, 255);
    doc.setDrawColor(147, 197, 253);
    doc.roundedRect(infoX, y + 48, infoW - 2, 11, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(30, 64, 175);
    doc.text('PIN BILIK SUARA', infoX + 2.5, y + 52);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(v.pin.split('').join(' '), infoX + 2.5, y + 57.5);

    // QR Code di kanan bawah
    const loginUrl = `${cleanBase}/evoting?id=${encodeURIComponent(v.identifier)}`;
    const qrDataUrl = await QRCode.toDataURL(loginUrl, {
      margin: 1,
      width: 140,
      errorCorrectionLevel: 'M',
    });
    const qrSize = 23;
    const qrX = x + cardW - qrSize - 3.5;
    const qrY = y + 25;
    doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text('Scan untuk Login', qrX + qrSize / 2, qrY + qrSize + 3.2, { align: 'center' });
  }

  return Buffer.from(doc.output('arraybuffer'));
}
