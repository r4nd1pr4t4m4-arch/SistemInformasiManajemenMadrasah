import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import type { KelulusanStudent } from './types';

export interface KelulusanCardPngInput {
  institutionName: string;
  periodTitle: string;
  academicYearLabel: string;
  fullName: string;
  nisn: string;
  nis?: string | null;
  examNumber?: string | null;
  className: string;
  photoProxyUrl: string;
  status: 'LULUS' | 'TIDAK_LULUS';
  averageScore?: number | null;
  predicate?: string | null;
  statusMessage: string;
  announcementNotice: string;
  verificationCode: string;
  verificationUrl: string;
}

function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

/**
 * Menghasilkan Kartu Pengumuman Kelulusan (PNG) beresolusi tinggi (1080x1350)
 * lengkap dengan Pas Foto Siswa (same-origin proxy, anti broken-image & anti CORS taint)
 * dan QR Code validasi resmi menuju /verifikasi.
 */
export async function generateKelulusanCardPngBlob(
  input: KelulusanCardPngInput
): Promise<Blob> {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak didukung pada browser ini.');

  const isPass = input.status === 'LULUS';

  // Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  if (isPass) {
    bgGrad.addColorStop(0, '#064e3b');
    bgGrad.addColorStop(0.5, '#047857');
    bgGrad.addColorStop(1, '#065f46');
  } else {
    bgGrad.addColorStop(0, '#1e293b');
    bgGrad.addColorStop(0.5, '#334155');
    bgGrad.addColorStop(1, '#0f172a');
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Decorative subtle circles
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  ctx.beginPath();
  ctx.arc(W - 80, 120, 240, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(100, H - 120, 200, 0, Math.PI * 2);
  ctx.fill();

  // Main white card surface
  drawRoundedRect(ctx, 56, 56, W - 112, H - 112, 36);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  // Header band inside card
  ctx.save();
  drawRoundedRect(ctx, 56, 56, W - 112, 210, 36);
  ctx.clip();
  const hdrGrad = ctx.createLinearGradient(56, 56, W - 56, 266);
  if (isPass) {
    hdrGrad.addColorStop(0, '#059669');
    hdrGrad.addColorStop(1, '#047857');
  } else {
    hdrGrad.addColorStop(0, '#334155');
    hdrGrad.addColorStop(1, '#1e293b');
  }
  ctx.fillStyle = hdrGrad;
  ctx.fillRect(56, 56, W - 112, 210);
  ctx.restore();

  // Header text
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(input.institutionName.toUpperCase(), W / 2, 118);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 38px system-ui, -apple-system, sans-serif';
  const titleLines = wrapCanvasText(ctx, input.periodTitle, W - 180, 2);
  titleLines.forEach((line, i) => {
    ctx.fillText(line, W / 2, 168 + i * 44);
  });

  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.font = '600 22px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Tahun Pelajaran ${input.academicYearLabel}`, W / 2, 240);

  // Status Badge Pill
  const badgeW = 420;
  const badgeH = 74;
  const badgeX = (W - badgeW) / 2;
  const badgeY = 296;
  drawRoundedRect(ctx, badgeX, badgeY, badgeW, badgeH, 37);
  ctx.fillStyle = isPass ? '#d1fae5' : '#e2e8f0';
  ctx.fill();
  ctx.strokeStyle = isPass ? '#10b981' : '#64748b';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.fillStyle = isPass ? '#065f46' : '#1e293b';
  ctx.font = '800 34px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(isPass ? 'DINYATAKAN LULUS' : 'TIDAK LULUS', W / 2, badgeY + 49);

  // Pas Foto Siswa (3:4 ratio) + Identity Block
  const photoX = 104;
  const photoY = 408;
  const photoW = 216;
  const photoH = 288;

  // Frame
  drawRoundedRect(ctx, photoX - 6, photoY - 6, photoW + 12, photoH + 12, 22);
  ctx.fillStyle = '#f1f5f9';
  ctx.fill();
  ctx.strokeStyle = isPass ? '#a7f3d0' : '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.stroke();

  const photoImg = await loadImageSafe(input.photoProxyUrl);
  ctx.save();
  drawRoundedRect(ctx, photoX, photoY, photoW, photoH, 16);
  ctx.clip();
  if (photoImg && photoImg.naturalWidth > 0 && photoImg.naturalHeight > 0) {
    // Object-cover center crop
    const imgRatio = photoImg.naturalWidth / photoImg.naturalHeight;
    const boxRatio = photoW / photoH;
    let drawW = photoW;
    let drawH = photoH;
    let offsetX = photoX;
    let offsetY = photoY;
    if (imgRatio > boxRatio) {
      drawW = photoH * imgRatio;
      offsetX = photoX - (drawW - photoW) / 2;
    } else {
      drawH = photoW / imgRatio;
      offsetY = photoY - (drawH - photoH) / 2;
    }
    ctx.drawImage(photoImg, offsetX, offsetY, drawW, drawH);
  } else {
    // Fallback initials on canvas
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(photoX, photoY, photoW, photoH);
    const initials = input.fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');
    ctx.fillStyle = '#065f46';
    ctx.font = 'bold 64px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(initials || 'S', photoX + photoW / 2, photoY + photoH / 2 + 22);
  }
  ctx.restore();

  // Identity text right of photo
  const infoX = 356;
  const infoMaxW = W - infoX - 100;
  ctx.textAlign = 'left';

  ctx.fillStyle = '#64748b';
  ctx.font = '600 19px system-ui, -apple-system, sans-serif';
  ctx.fillText('NAMA PESERTA DIDIK', infoX, 434);

  ctx.fillStyle = '#0f172a';
  ctx.font = '800 32px system-ui, -apple-system, sans-serif';
  const nameLines = wrapCanvasText(ctx, input.fullName, infoMaxW, 2);
  nameLines.forEach((line, idx) => {
    ctx.fillText(line, infoX, 474 + idx * 38);
  });

  const metaStartY = 474 + nameLines.length * 38 + 20;
  const metaRows: Array<[string, string]> = [
    ['NISN', input.nisn],
    ['NIS', input.nis || '-'],
    ['Nomor Peserta', input.examNumber || '-'],
    ['Kelas', input.className],
  ];

  metaRows.forEach(([label, val], idx) => {
    const y = metaStartY + idx * 42;
    ctx.fillStyle = '#64748b';
    ctx.font = '600 20px system-ui, -apple-system, sans-serif';
    ctx.fillText(label, infoX, y);
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 22px system-ui, -apple-system, sans-serif';
    ctx.fillText(`:  ${val}`, infoX + 165, y);
  });

  // Score & Predicate Box (if available)
  let currentY = 736;
  if (input.averageScore !== null && input.averageScore !== undefined || input.predicate) {
    drawRoundedRect(ctx, 104, currentY, W - 208, 112, 22);
    ctx.fillStyle = isPass ? '#f0fdf4' : '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = isPass ? '#bbf7d0' : '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.fillStyle = '#64748b';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.fillText('NILAI RATA-RATA UJIAN', 320, currentY + 40);
    ctx.fillText('PREDIKAT', 760, currentY + 40);

    ctx.fillStyle = '#0f172a';
    ctx.font = '800 36px system-ui, -apple-system, sans-serif';
    ctx.fillText(
      input.averageScore !== null && input.averageScore !== undefined
        ? String(input.averageScore)
        : '-',
      320,
      currentY + 86
    );
    ctx.fillText(input.predicate || '-', 760, currentY + 86);
    currentY += 136;
  }

  // Status message box
  drawRoundedRect(ctx, 104, currentY, W - 208, 134, 22);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.textAlign = 'left';
  ctx.fillStyle = '#1e293b';
  ctx.font = '600 21px system-ui, -apple-system, sans-serif';
  const msgLines = wrapCanvasText(ctx, input.statusMessage, W - 256, 4);
  msgLines.forEach((line, idx) => {
    ctx.fillText(line, 130, currentY + 40 + idx * 29);
  });

  // Footer with QR Code Validation (/verifikasi)
  const footerY = 1042;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(104, footerY - 18);
  ctx.lineTo(W - 104, footerY - 18);
  ctx.stroke();

  const qrDataUrl = await QRCode.toDataURL(input.verificationUrl, {
    width: 240,
    margin: 1,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  const qrImg = await loadImageSafe(qrDataUrl);
  if (qrImg) {
    ctx.drawImage(qrImg, 104, footerY, 196, 196);
  }

  ctx.textAlign = 'left';
  ctx.fillStyle = '#0f172a';
  ctx.font = '800 24px system-ui, -apple-system, sans-serif';
  ctx.fillText('Verifikasi Keabsahan Kartu Pengumuman', 328, footerY + 42);

  ctx.fillStyle = '#475569';
  ctx.font = '500 19px system-ui, -apple-system, sans-serif';
  const verDesc = wrapCanvasText(
    ctx,
    'Pindai QR Code di samping atau kunjungi halaman /verifikasi untuk memeriksa keabsahan data pengumuman ini.',
    W - 436,
    3
  );
  verDesc.forEach((line, idx) => {
    ctx.fillText(line, 328, footerY + 80 + idx * 28);
  });

  ctx.fillStyle = isPass ? '#065f46' : '#334155';
  ctx.font = '700 22px monospace';
  ctx.fillText(`Kode: ${input.verificationCode}`, 328, footerY + 178);

  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal menghasilkan gambar PNG kartu pengumuman.'));
      },
      'image/png',
      1
    );
  });
}

export function downloadKelulusanTemplateExcel(): void {
  const sample = [
    {
      NISN: '0091234567',
      NIS: '2023001',
      'Nomor Peserta': '26-01-001',
      'Nama Lengkap': 'Ahmad Zaki Ramadhan',
      Kelas: 'IX-A',
      Status: 'LULUS',
      'Alasan Ditunda': '',
      'Nilai Rata-Rata': 91.5,
      Predikat: '',
      Catatan: 'Selamat atas kelulusan Anda.',
    },
    {
      NISN: '0097654321',
      NIS: '2023002',
      'Nomor Peserta': '26-01-002',
      'Nama Lengkap': 'Siti Nurhaliza',
      Kelas: 'IX-A',
      Status: 'DITUNDA',
      'Alasan Ditunda': 'Mohon menyelesaikan administrasi perpustakaan di TU.',
      'Nilai Rata-Rata': '',
      Predikat: '',
      Catatan: '',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(sample);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template Kelulusan');
  XLSX.writeFile(wb, 'template-impor-kelulusan.xlsx');
}

export function exportKelulusanExcel(students: KelulusanStudent[], periodTitle: string): void {
  const rows = students.map((s, idx) => ({
    No: idx + 1,
    NISN: s.nisn,
    NIS: s.nis || '-',
    'Nomor Peserta': s.exam_number || '-',
    'Nama Lengkap': s.full_name,
    Kelas: s.class_name,
    Status: s.status,
    'Alasan Ditunda': s.pending_reason || '-',
    'Nilai Rata-Rata': s.average_score ?? '-',
    Predikat: s.predicate || '-',
    'Kode Verifikasi': s.verification_code,
    'Sudah Cek': s.check_count > 0 ? 'Sudah' : 'Belum',
    'Jumlah Cek': s.check_count,
    'Cek Pertama': s.first_checked_at || '-',
    'Cek Terakhir': s.last_checked_at || '-',
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Rekap Kelulusan');
  const safeSlug = periodTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
  XLSX.writeFile(wb, `rekap-kelulusan-${safeSlug || 'simms'}.xlsx`);
}

export function exportKelulusanPdf(params: {
  students: KelulusanStudent[];
  periodTitle: string;
  academicYearLabel: string;
  institutionName?: string;
}): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const w = doc.internal.pageSize.getWidth();

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text((params.institutionName || 'MADRASAH').toUpperCase(), w / 2, 14, { align: 'center' });
  doc.setFontSize(11);
  doc.text(`REKAP PENGUMUMAN KELULUSAN — ${params.periodTitle}`, w / 2, 20.5, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const checkedCount = params.students.filter((s) => s.check_count > 0).length;
  doc.text(
    `Tahun Pelajaran ${params.academicYearLabel}  •  Total Peserta: ${params.students.length}  •  Sudah Mengecek: ${checkedCount}`,
    w / 2,
    26,
    { align: 'center' }
  );

  autoTable(doc, {
    startY: 30,
    head: [
      [
        'No',
        'NISN / NIS',
        'No. Peserta',
        'Nama Lengkap',
        'Kelas',
        'Status',
        'Nilai / Predikat',
        'Kode Verifikasi',
        'Progres Cek',
      ],
    ],
    body: params.students.map((s, idx) => [
      String(idx + 1),
      `${s.nisn}\n${s.nis ? `NIS: ${s.nis}` : ''}`,
      s.exam_number || '-',
      s.full_name,
      s.class_name,
      s.status === 'DITUNDA' && s.pending_reason
        ? `DITUNDA\n(${s.pending_reason})`
        : s.status,
      `${s.average_score ?? '-'}\n${s.predicate || '-'}`,
      s.verification_code,
      s.check_count > 0 ? `Sudah (${s.check_count}x)` : 'Belum Cek',
    ]),
    theme: 'grid',
    styles: { fontSize: 7.5, cellPadding: 2, valign: 'top' },
    headStyles: { fillColor: [16, 122, 87], textColor: 255, fontStyle: 'bold' },
  });

  doc.save(`rekap-kelulusan-${new Date().toISOString().slice(0, 10)}.pdf`);
}
