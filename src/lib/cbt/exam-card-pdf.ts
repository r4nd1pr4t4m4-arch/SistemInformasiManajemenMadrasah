import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import {
  getStudentAvatarPalette,
  getStudentInitials,
} from '@/lib/cbt/student-avatar';

export interface CbtCardStudent {
  student_id?: string | null;
  full_name: string;
  avatar_url?: string | null;
  nis: string | null;
  classroom_name: string;
  participant_number: string | null;
  username: string;
  plain_password: string;
  qr_login_token?: string | null;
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
  includeQrCode?: boolean;
}

const PASSPORT_CANVAS_W = 180;
const PASSPORT_CANVAS_H = 240; // Rasio 3:4 pas foto

function rasterizePassportCoverToJpeg(src: string): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 0;
        const natH = img.naturalHeight || 0;
        if (natW <= 0 || natH <= 0) {
          resolve(null);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = PASSPORT_CANVAS_W;
        canvas.height = PASSPORT_CANVAS_H;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }

        // Latar putih untuk PNG/WebP transparan
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, PASSPORT_CANVAS_W, PASSPORT_CANVAS_H);

        // Center-cover crop (sedikit bias ke atas 35% agar wajah/kepala tidak terpotong)
        const targetRatio = PASSPORT_CANVAS_W / PASSPORT_CANVAS_H;
        const srcRatio = natW / natH;
        let sx = 0;
        let sy = 0;
        let sw = natW;
        let sh = natH;
        if (srcRatio > targetRatio) {
          sw = natH * targetRatio;
          sx = (natW - sw) / 2;
        } else {
          sh = natW / targetRatio;
          sy = Math.max(0, (natH - sh) * 0.35);
        }

        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, PASSPORT_CANVAS_W, PASSPORT_CANVAS_H);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function preparePassportAvatarForPdf(url: string | null | undefined): Promise<string | null> {
  const trimmed = url?.trim();
  if (!trimmed || typeof window === 'undefined') return null;

  if (trimmed.startsWith('data:image/')) {
    return rasterizePassportCoverToJpeg(trimmed);
  }

  try {
    const res = await fetch(trimmed, { credentials: 'include' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return null;
    const objectUrl = URL.createObjectURL(blob);
    try {
      return await rasterizePassportCoverToJpeg(objectUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return null;
  }
}

async function preloadPassportAvatars(
  students: CbtCardStudent[],
  concurrency = 5
): Promise<Array<string | null>> {
  const results: Array<string | null> = new Array(students.length).fill(null);
  let cursor = 0;

  async function worker() {
    while (cursor < students.length) {
      const idx = cursor++;
      const url = students[idx]?.avatar_url;
      if (url) {
        results[idx] = await preparePassportAvatarForPdf(url);
      }
    }
  }

  const workerCount = Math.min(concurrency, Math.max(1, students.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

/**
 * Menghasilkan PDF Kartu Peserta Ujian CBT (A4 portrait, grid 2x3 = 6 kartu per halaman)
 * lengkap dengan pas foto/inisial, kredensial login & QR Code pintasan ke /cbt/login.
 */
export async function generateCbtExamCardsPdf(
  students: CbtCardStudent[],
  meta: CbtCardMeta
): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const preloadedAvatars = await preloadPassportAvatars(students, 5);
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

    // Identitas siswa (kiri) + Pas Foto / Inisial (kanan)
    doc.setTextColor(15, 23, 42);
    const leftX = x + 3.5;
    let curY = y + 20.5;
    const rows: Array<[string, string]> = [
      ['Nama', st.full_name.slice(0, 22)],
      ['No. Peserta', (st.participant_number || st.nis || '-').slice(0, 22)],
      ['Kelas', (st.classroom_name || '-').slice(0, 22)],
      [
        'Ruang / Kursi',
        (st.exam_room_name
          ? `${st.exam_room_name}${st.seat_number ? ` / ${st.seat_number}` : ''}`
          : 'Sesuai Jadwal'
        ).slice(0, 22),
      ],
    ];

    doc.setFontSize(7.2);
    for (const [label, val] of rows) {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
      doc.text(label, leftX, curY);
      doc.text(':', leftX + 18.5, curY);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(val, leftX + 20.5, curY);
      curY += 4.8;
    }

    // Kotak Pas Foto 3x4 (15x20mm) di kanan atas area identitas; fallback ke inisial berwarna stabil
    const photoW = 15;
    const photoH = 20;
    const photoX = x + cardW - 3.5 - photoW;
    const photoY = y + 17.5;
    const avatarJpeg = preloadedAvatars[i];

    const drawInitialsBox = () => {
      const palette = getStudentAvatarPalette(st.student_id || st.full_name);
      doc.setFillColor(...palette.rgb);
      doc.setDrawColor(...palette.borderRgb);
      doc.setLineWidth(0.3);
      doc.roundedRect(photoX, photoY, photoW, photoH, 1.5, 1.5, 'FD');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text(getStudentInitials(st.full_name), photoX + photoW / 2, photoY + photoH / 2 + 1.5, {
        align: 'center',
      });
    };

    if (avatarJpeg) {
      try {
        doc.addImage(avatarJpeg, 'JPEG', photoX, photoY, photoW, photoH);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.roundedRect(photoX, photoY, photoW, photoH, 1.2, 1.2, 'S');
      } catch {
        drawInitialsBox();
      }
    } else {
      drawInitialsBox();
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

    const showQrOnPdf = Boolean(meta.includeQrCode && st.qr_login_token);
    const cleanBaseUrl = meta.loginBaseUrl.replace(/\/+$/, '');
    const shortUrl = cleanBaseUrl.replace(/^https?:\/\//, '');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `URL: ${shortUrl}/cbt/login`.slice(0, showQrOnPdf ? 38 : 56),
      leftX + 3,
      boxY + 23.8
    );

    if (showQrOnPdf && st.qr_login_token) {
      // QR Code di kanan kotak kredensial (hanya ditampilkan jika fitur Login QR diaktifkan)
      const loginUrl = `${cleanBaseUrl}/cbt/login?qt=${encodeURIComponent(st.qr_login_token)}`;
      const qrDataUrl = await QRCode.toDataURL(loginUrl, {
        width: 160,
        margin: 1,
        errorCorrectionLevel: 'M',
      });
      const qrX = x + cardW - 25.5;
      const qrY = boxY + 2.5;
      const qrSize = 20.5;
      doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(5.2);
      doc.setTextColor(100, 116, 139);
      doc.text('Scan untuk Login', qrX + qrSize / 2, qrY + qrSize + 2.1, { align: 'center' });
    }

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
