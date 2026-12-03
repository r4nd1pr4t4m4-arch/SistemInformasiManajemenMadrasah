import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';

export interface CbtCardStudent {
  full_name: string;
  nis: string | null;
  classroom_name: string;
  participant_number: string | null;
  username: string;
  plain_password: string;
  exam_room_name?: string | null;
  seat_number?: string | null;
}

export interface CbtCardMeta {
  institutionName: string;
  institutionAddress?: string | null;
  examTitle: string;
  academicYear?: string | null;
  headTitleLabel?: string | null;
  principalName?: string | null;
  principalNip?: string | null;
  loginBaseUrl: string;
}

/**
 * Menghasilkan PDF Kartu Peserta Ujian CBT (A4 portrait, grid 2x3 = 6 kartu per halaman)
 * lengkap dengan kredensial login & QR Code pintasan ke /cbt/login.
 */
export async function generateCbtExamCardsPdf(
  students: CbtCardStudent[],
  meta: CbtCardMeta
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const marginX = 10;
  const marginY = 10;
  const gapX = 6;
  const gapY = 6;
  const cardW = (pageW - marginX * 2 - gapX) / 2; // 92mm
  const cardH = 88; // 3 rows * 88 + 2*6 + 20 = 296mm (fits A4 297mm)

  for (let i = 0; i < students.length; i += 1) {
    const posOnPage = i % 6;
    if (i > 0 && posOnPage === 0) {
      doc.addPage();
    }

    const col = posOnPage % 2;
    const row = Math.floor(posOnPage / 2);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + row * (cardH + gapY);
    const st = students[i];

    // Border kartu
    doc.setDrawColor(15, 118, 110);
    doc.setLineWidth(0.45);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5);

    // Header hijau
    doc.setFillColor(6, 95, 70);
    doc.roundedRect(x, y, cardW, 15, 2.5, 2.5, 'F');
    doc.rect(x, y + 12, cardW, 3, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('KARTU PESERTA UJIAN CBT', x + cardW / 2, y + 5.5, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(
      (meta.institutionName || 'SiM-M').slice(0, 44),
      x + cardW / 2,
      y + 10,
      { align: 'center' }
    );
    doc.setFontSize(6.5);
    doc.text(
      `${meta.examTitle}${meta.academicYear ? ` • TA ${meta.academicYear}` : ''}`.slice(0, 52),
      x + cardW / 2,
      y + 13.5,
      { align: 'center' }
    );

    // Identitas siswa
    doc.setTextColor(15, 23, 42);
    const leftX = x + 3.5;
    let curY = y + 20.5;
    const rows: Array<[string, string]> = [
      ['Nama', st.full_name.slice(0, 28)],
      ['No. Peserta', st.participant_number || st.nis || '-'],
      ['Kelas', st.classroom_name || '-'],
      [
        'Ruang / Kursi',
        st.exam_room_name
          ? `${st.exam_room_name}${st.seat_number ? ` / ${st.seat_number}` : ''}`
          : 'Sesuai Jadwal',
      ],
    ];

    doc.setFontSize(7.5);
    for (const [label, val] of rows) {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(label, leftX, curY);
      doc.text(':', leftX + 20, curY);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(val, leftX + 22, curY);
      curY += 4.8;
    }

    // Kotak Kredensial Login + QR Code
    const boxY = y + 41;
    const boxH = 26;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(leftX, boxY, cardW - 7, boxH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(6, 95, 70);
    doc.text('AKUN LOGIN CBT SISWA', leftX + 3, boxY + 5);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    doc.text('Username', leftX + 3, boxY + 11.5);
    doc.setFont('courier', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(st.username, leftX + 20, boxY + 11.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text('Password', leftX + 3, boxY + 18.5);
    doc.setFont('courier', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(185, 28, 28);
    doc.text(st.plain_password, leftX + 20, boxY + 18.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    const shortUrl = meta.loginBaseUrl.replace(/^https?:\/\//, '');
    doc.text(`URL: ${shortUrl}/cbt/login`.slice(0, 38), leftX + 3, boxY + 23.8);

    // QR Code di kanan kotak kredensial
    const loginUrl = `${meta.loginBaseUrl}/cbt/login?u=${encodeURIComponent(st.username)}`;
    const qrDataUrl = await QRCode.toDataURL(loginUrl, {
      width: 140,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
    doc.addImage(qrDataUrl, 'PNG', x + cardW - 25.5, boxY + 2.5, 20.5, 20.5);

    // Footer & Tanda Tangan
    const footY = y + 73;
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text('Jaga kerahasiaan akun. Bawa kartu ini saat ujian.', leftX, footY);

    if (meta.principalName) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.setTextColor(15, 23, 42);
      doc.text(`${meta.headTitleLabel || 'Kepala Lembaga'},`, x + cardW - 3.5, footY + 1, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.text(meta.principalName.slice(0, 28), x + cardW - 3.5, footY + 9, { align: 'right' });
      if (meta.principalNip) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6);
        doc.text(`NIP. ${meta.principalNip}`, x + cardW - 3.5, footY + 12, { align: 'right' });
      }
    }
  }

  const safeDate = new Date().toISOString().slice(0, 10);
  doc.save(`kartu-peserta-cbt-${safeDate}.pdf`);
}
