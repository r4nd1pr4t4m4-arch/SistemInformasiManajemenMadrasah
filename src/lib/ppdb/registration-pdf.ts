import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { InstitutionSettings } from '@/types/database';
import { getPathwayLabel } from '@/lib/ppdb/pathways';
import {
  buildRegistrationPdfFileName,
  buildStatusCheckUrl,
  classifyRegistrationStatus,
  formatRegistrationDate,
  formatTargetGradeLabel,
  resolveTargetGrade,
  sanitizePdfText,
  type RegistrationCardData,
  type RegistrationStatusTone,
} from '@/lib/ppdb/registration-card-utils';

type RgbTuple = [number, number, number];

const COLORS = {
  emeraldDark: [6, 95, 70] as RgbTuple,       // #065f46
  emeraldPrimary: [5, 150, 105] as RgbTuple,  // #059669
  emeraldSoft: [236, 253, 245] as RgbTuple,   // #ecfdf5
  emeraldBorder: [167, 243, 208] as RgbTuple, // #a7f3d0
  tealAccent: [13, 148, 136] as RgbTuple,     // #0d9488
  slate900: [15, 23, 42] as RgbTuple,         // #0f172a
  slate700: [51, 65, 85] as RgbTuple,         // #334155
  slate500: [100, 116, 139] as RgbTuple,      // #64748b
  slate400: [148, 163, 184] as RgbTuple,      // #94a3b8
  slate200: [226, 232, 240] as RgbTuple,      // #e2e8f0
  slate50: [248, 250, 252] as RgbTuple,       // #f8fafc
  white: [255, 255, 255] as RgbTuple,
  skySoft: [240, 249, 255] as RgbTuple,
  skyBorder: [186, 230, 253] as RgbTuple,
  skyText: [12, 74, 110] as RgbTuple,
  skyAccent: [2, 132, 199] as RgbTuple,
  amberSoft: [255, 251, 235] as RgbTuple,
  amberBorder: [253, 230, 138] as RgbTuple,
  amberText: [146, 64, 14] as RgbTuple,
  roseSoft: [255, 241, 242] as RgbTuple,
  roseBorder: [254, 205, 211] as RgbTuple,
  roseText: [159, 18, 57] as RgbTuple,
};

const STATUS_PALETTES: Record<
  RegistrationStatusTone,
  { fill: RgbTuple; border: RgbTuple; text: RgbTuple }
> = {
  approved: {
    fill: COLORS.emeraldSoft,
    border: COLORS.emeraldBorder,
    text: COLORS.emeraldDark,
  },
  rejected: {
    fill: COLORS.roseSoft,
    border: COLORS.roseBorder,
    text: COLORS.roseText,
  },
  waitlist: {
    fill: COLORS.skySoft,
    border: COLORS.skyBorder,
    text: COLORS.skyText,
  },
  pending: {
    fill: COLORS.amberSoft,
    border: COLORS.amberBorder,
    text: COLORS.amberText,
  },
};

function formatPrintTimestamp(now: Date): string {
  const datePart = now.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
  const timePart = now.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Jakarta',
  });
  return `${datePart}, ${timePart} WIB`;
}

interface LoadedLogoAsset {
  dataUrl: string;
  width: number;
  height: number;
}

async function loadLogoAsset(url?: string | null): Promise<LoadedLogoAsset | null> {
  if (!url || typeof window === 'undefined') return null;
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';

    const loaded = await new Promise<boolean>((resolve) => {
      const timeout = window.setTimeout(() => resolve(false), 4500);
      img.onload = () => {
        window.clearTimeout(timeout);
        resolve(true);
      };
      img.onerror = () => {
        window.clearTimeout(timeout);
        resolve(false);
      };
      img.src = url;
    });

    if (!loaded || img.naturalWidth === 0 || img.naturalHeight === 0) {
      return null;
    }

    const maxDim = 256;
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, width, height);
    return {
      dataUrl: canvas.toDataURL('image/png'),
      width,
      height,
    };
  } catch {
    return null;
  }
}

function truncateText(doc: jsPDF, text: string, maxWidth: number): string {
  if (!text) return '-';
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && doc.getTextWidth(`${cut}...`) > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}...`;
}

function drawLabeledField(
  doc: jsPDF,
  label: string,
  rawValue: string,
  x: number,
  y: number,
  maxWidth: number,
  options?: { boldValue?: boolean; monoValue?: boolean; valueColor?: RgbTuple; maxLines?: number }
): void {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(...COLORS.slate500);
  doc.text(label, x, y);

  const fontFamily = options?.monoValue ? 'courier' : 'helvetica';
  const fontStyle = options?.boldValue ? 'bold' : 'normal';
  doc.setFont(fontFamily, fontStyle);
  doc.setFontSize(options?.boldValue ? 9 : 8.5);
  doc.setTextColor(...(options?.valueColor || COLORS.slate900));

  const cleanValue = sanitizePdfText(rawValue) || '-';
  const lines = doc.splitTextToSize(cleanValue, maxWidth) as string[];
  const maxLines = options?.maxLines ?? 2;
  const clamped = lines.slice(0, maxLines);
  if (lines.length > maxLines && clamped.length > 0) {
    clamped[clamped.length - 1] = truncateText(doc, clamped[clamped.length - 1], maxWidth - 2);
  }

  doc.text(clamped, x, y + 3.7);
}

export async function generateRegistrationPdf(
  data: RegistrationCardData,
  school: InstitutionSettings
): Promise<jsPDF> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = 210;
  const pageH = 297;
  const margin = 14;
  const contentW = pageW - margin * 2; // 182mm
  const isMutasi = data.pathway.toUpperCase() === 'MUTASI';
  const targetGrade = resolveTargetGrade(data);
  const formattedDate = formatRegistrationDate(data.createdAt);
  const now = new Date();
  const printTimestamp = formatPrintTimestamp(now);
  const safeRegNumber = sanitizePdfText(data.registrationNumber) || '-';
  const safeSchoolShort = sanitizePdfText(school.short_name || school.name) || 'sekolah/madrasah';

  // Preload logo & QR code in parallel
  const qrPayload = buildStatusCheckUrl(data, { websiteUrl: school.website_url });
  const [logoAsset, qrDataUrl] = await Promise.all([
    loadLogoAsset(school.logo_url),
    QRCode.toDataURL(qrPayload, {
      width: 180,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    }).catch(() => null),
  ]);

  // ---------------------------------------------------------------------------
  // 1. TOP ACCENT BAR
  // ---------------------------------------------------------------------------
  doc.setFillColor(...COLORS.emeraldDark);
  doc.rect(0, 0, pageW, 3.6, 'F');
  doc.setFillColor(...COLORS.tealAccent);
  doc.rect(0, 3.6, pageW, 0.8, 'F');

  // ---------------------------------------------------------------------------
  // 2. KOP LEMBAGA MODERN + QR VERIFIKASI
  // ---------------------------------------------------------------------------
  const kopTopY = 9.5;
  const logoSize = 21;
  const qrBoxSize = 22;
  const qrBoxX = pageW - margin - qrBoxSize;

  // Logo (aspect-ratio preserved) or Monogram Emblem
  if (logoAsset) {
    doc.setFillColor(...COLORS.white);
    doc.setDrawColor(...COLORS.slate200);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, kopTopY, logoSize, logoSize, 3, 3, 'FD');

    const innerMax = logoSize - 3;
    const ratio = logoAsset.width / logoAsset.height;
    const drawW = ratio >= 1 ? innerMax : innerMax * ratio;
    const drawH = ratio >= 1 ? innerMax / ratio : innerMax;
    const drawX = margin + (logoSize - drawW) / 2;
    const drawY = kopTopY + (logoSize - drawH) / 2;
    doc.addImage(logoAsset.dataUrl, 'PNG', drawX, drawY, drawW, drawH);
  } else {
    doc.setFillColor(...COLORS.emeraldSoft);
    doc.setDrawColor(...COLORS.emeraldBorder);
    doc.setLineWidth(0.35);
    doc.roundedRect(margin, kopTopY, logoSize, logoSize, 3, 3, 'FD');
    const initials = sanitizePdfText(school.short_name || school.name || 'LP')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...COLORS.emeraldDark);
    doc.text(initials || 'LP', margin + logoSize / 2, kopTopY + 12.5, { align: 'center' });
  }

  // Institution Identity Block
  const textX = margin + logoSize + 4.5;
  const textMaxW = qrBoxX - textX - 5;

  const schoolName = (sanitizePdfText(school.name) || 'LEMBAGA PENDIDIKAN').toUpperCase();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.2);
  doc.setTextColor(...COLORS.slate900);
  const nameLines = (doc.splitTextToSize(schoolName, textMaxW) as string[]).slice(0, 2);
  doc.text(nameLines, textX, kopTopY + 4.5);

  let metaY = kopTopY + 4.5 + nameLines.length * 4.6;

  const metaParts: string[] = [];
  if (school.npsn) metaParts.push(`NPSN: ${sanitizePdfText(school.npsn)}`);
  if (school.nsm) metaParts.push(`NSM: ${sanitizePdfText(school.nsm)}`);
  if (school.accreditation) {
    metaParts.push(
      `Akreditasi ${sanitizePdfText(school.accreditation)}${
        school.accreditation_year ? ` (${school.accreditation_year})` : ''
      }`
    );
  }
  if (metaParts.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(...COLORS.emeraldDark);
    doc.text(truncateText(doc, metaParts.join('  •  '), textMaxW), textX, metaY);
    metaY += 3.9;
  }

  const cleanAddress = sanitizePdfText(school.address);
  if (cleanAddress) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.slate700);
    const addrLines = (doc.splitTextToSize(cleanAddress, textMaxW) as string[]).slice(0, 2);
    doc.text(addrLines, textX, metaY);
    metaY += addrLines.length * 3.4;
  }

  const contactParts: string[] = [];
  if (school.phone) contactParts.push(`Telp: ${sanitizePdfText(school.phone)}`);
  if (school.email) contactParts.push(`Email: ${sanitizePdfText(school.email)}`);
  if (school.website_url) {
    contactParts.push(
      sanitizePdfText(school.website_url.replace(/^https?:\/\//i, '').replace(/\/$/, ''))
    );
  }
  if (contactParts.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    doc.setTextColor(...COLORS.slate500);
    doc.text(truncateText(doc, contactParts.join('  •  '), textMaxW), textX, metaY + 0.5);
  }

  // QR Code Frame (Top Right)
  if (qrDataUrl) {
    doc.setFillColor(...COLORS.white);
    doc.setDrawColor(...COLORS.slate200);
    doc.setLineWidth(0.35);
    doc.roundedRect(qrBoxX, kopTopY - 0.5, qrBoxSize, qrBoxSize + 3.8, 2.5, 2.5, 'FD');
    doc.addImage(qrDataUrl, 'PNG', qrBoxX + 1.5, kopTopY + 1, qrBoxSize - 3, qrBoxSize - 3);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.6);
    doc.setTextColor(...COLORS.slate500);
    doc.text('SCAN VERIFIKASI', qrBoxX + qrBoxSize / 2, kopTopY + qrBoxSize + 1.8, {
      align: 'center',
    });
  }

  // Divider below Kop
  const kopBottomY = Math.max(kopTopY + logoSize + 4.5, metaY + 4, 36.5);
  doc.setDrawColor(...COLORS.emeraldDark);
  doc.setLineWidth(0.6);
  doc.line(margin, kopBottomY, pageW - margin, kopBottomY);
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.25);
  doc.line(margin, kopBottomY + 1.1, pageW - margin, kopBottomY + 1.1);

  // ---------------------------------------------------------------------------
  // 3. BANNER JUDUL DOKUMEN & NOMOR REGISTRASI
  // ---------------------------------------------------------------------------
  const bannerY = kopBottomY + 4.2;
  const bannerH = 23;

  doc.setFillColor(...COLORS.emeraldSoft);
  doc.setDrawColor(...COLORS.emeraldBorder);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, bannerY, contentW, bannerH, 3, 3, 'FD');

  doc.setFillColor(...COLORS.emeraldPrimary);
  doc.roundedRect(margin, bannerY, 3.2, bannerH, 1.5, 1.5, 'F');

  const bannerLeftX = margin + 7;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7);
  doc.setTextColor(...COLORS.emeraldDark);
  doc.text(
    isMutasi
      ? 'DOKUMEN RESMI PENGAJUAN MUTASI MASUK'
      : 'DOKUMEN RESMI PENERIMAAN PESERTA DIDIK BARU',
    bannerLeftX,
    bannerY + 5.8
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.2);
  doc.setTextColor(...COLORS.slate900);
  doc.text(
    isMutasi ? 'BUKTI PENGAJUAN MUTASI MASUK' : 'KARTU BUKTI PENDAFTARAN PPDB',
    bannerLeftX,
    bannerY + 12
  );

  const cleanPeriod = sanitizePdfText(data.periodName);
  const pathwayLabel = sanitizePdfText(getPathwayLabel(data.pathway));
  const periodLabel = cleanPeriod
    ? `${cleanPeriod}  •  ${pathwayLabel}`
    : `Jalur: ${pathwayLabel}`;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.1);
  doc.setTextColor(...COLORS.slate700);
  doc.text(truncateText(doc, periodLabel, 110), bannerLeftX, bannerY + 17.8);

  // Right side: Registration Number & Status Pill
  const bannerRightX = pageW - margin - 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(...COLORS.slate500);
  doc.text('NOMOR PENDAFTARAN', bannerRightX, bannerY + 5.6, { align: 'right' });

  doc.setFont('courier', 'bold');
  doc.setFontSize(11.3);
  doc.setTextColor(...COLORS.emeraldDark);
  doc.text(safeRegNumber, bannerRightX, bannerY + 11.6, { align: 'right' });

  const statusText = sanitizePdfText(data.status.replace(/_/g, ' ')).toUpperCase() || 'TERDAFTAR';
  const statusPalette = STATUS_PALETTES[classifyRegistrationStatus(data.status)];
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  const statusW = Math.min(58, doc.getTextWidth(statusText) + 7);
  const statusX = bannerRightX - statusW;
  const statusY = bannerY + 14.3;
  doc.setFillColor(...statusPalette.fill);
  doc.setDrawColor(...statusPalette.border);
  doc.setLineWidth(0.3);
  doc.roundedRect(statusX, statusY, statusW, 5.4, 2.4, 2.4, 'FD');
  doc.setTextColor(...statusPalette.text);
  doc.text(truncateText(doc, statusText, statusW - 4), statusX + statusW / 2, statusY + 3.7, {
    align: 'center',
  });

  // ---------------------------------------------------------------------------
  // 4. BLOK DATA UTAMA (2 KARTU TERSTRUKTUR) + KOTAK TEMPEL PAS FOTO 3x4
  // ---------------------------------------------------------------------------
  const mainY = bannerY + bannerH + 4.8;
  const photoPanelW = 36;
  const photoGap = 4;
  const infoPanelW = contentW - photoPanelW - photoGap; // 142mm
  const colGap = 5;
  const halfInfoW = (infoPanelW - 10 - colGap) / 2;

  // Card 1: Identitas Calon Peserta Didik (height 36mm guarantees 2-line values never overflow)
  const card1H = 36;
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, mainY, infoPanelW, card1H, 2.8, 2.8, 'FD');

  doc.setFillColor(...COLORS.slate50);
  doc.roundedRect(margin + 0.3, mainY + 0.3, infoPanelW - 0.6, 7.2, 2.4, 2.4, 'F');
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.2);
  doc.line(margin, mainY + 7.6, margin + infoPanelW, mainY + 7.6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(...COLORS.emeraldDark);
  doc.text('A. IDENTITAS CALON PESERTA DIDIK', margin + 4.5, mainY + 5);

  const c1Col1X = margin + 4.5;
  const c1Col2X = c1Col1X + halfInfoW + colGap;

  drawLabeledField(doc, 'Nama Lengkap', data.fullName, c1Col1X, mainY + 12, halfInfoW, {
    boldValue: true,
    maxLines: 2,
  });
  drawLabeledField(
    doc,
    'Asal Sekolah / Madrasah',
    data.previousSchool || '-',
    c1Col1X,
    mainY + 24.4,
    halfInfoW,
    { maxLines: 2 }
  );

  drawLabeledField(doc, 'NISN', data.nisn || '-', c1Col2X, mainY + 12, halfInfoW, {
    monoValue: true,
    boldValue: true,
    maxLines: 1,
  });

  if (targetGrade) {
    drawLabeledField(
      doc,
      'Kelas / Tingkat Tujuan',
      formatTargetGradeLabel(targetGrade),
      c1Col2X,
      mainY + 24.4,
      halfInfoW,
      { boldValue: true, valueColor: COLORS.emeraldDark, maxLines: 1 }
    );
  } else {
    drawLabeledField(
      doc,
      'Jalur Pendaftaran',
      pathwayLabel,
      c1Col2X,
      mainY + 24.4,
      halfInfoW,
      { boldValue: true, valueColor: COLORS.emeraldDark, maxLines: 1 }
    );
  }

  // Card 2: Informasi Pendaftaran & Kontak Orang Tua / Wali
  const card2Y = mainY + card1H + 3.2;
  const card2H = 31;
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.35);
  doc.roundedRect(margin, card2Y, infoPanelW, card2H, 2.8, 2.8, 'FD');

  doc.setFillColor(...COLORS.slate50);
  doc.roundedRect(margin + 0.3, card2Y + 0.3, infoPanelW - 0.6, 7.2, 2.4, 2.4, 'F');
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.2);
  doc.line(margin, card2Y + 7.6, margin + infoPanelW, card2Y + 7.6);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(...COLORS.emeraldDark);
  doc.text('B. DATA PENDAFTARAN & ORANG TUA / WALI', margin + 4.5, card2Y + 5);

  drawLabeledField(
    doc,
    'Nama Orang Tua / Wali',
    data.parentName || '-',
    c1Col1X,
    card2Y + 12,
    halfInfoW,
    { boldValue: true, maxLines: 1 }
  );
  drawLabeledField(
    doc,
    'Tanggal Pendaftaran',
    formattedDate,
    c1Col1X,
    card2Y + 22.2,
    halfInfoW,
    { maxLines: 1 }
  );

  drawLabeledField(
    doc,
    'No. WhatsApp / Telepon',
    data.parentPhone || '-',
    c1Col2X,
    card2Y + 12,
    halfInfoW,
    { monoValue: true, maxLines: 1 }
  );
  drawLabeledField(
    doc,
    'Periode / Tahun Ajaran',
    cleanPeriod || (isMutasi ? `Mutasi Masuk ${now.getFullYear()}` : `PPDB ${now.getFullYear()}`),
    c1Col2X,
    card2Y + 22.2,
    halfInfoW,
    { maxLines: 1 }
  );

  // Right Sidebar: Kotak Tempel Pas Foto 3x4 cm (tepat 30mm x 40mm)
  const photoPanelX = margin + infoPanelW + photoGap;
  const totalCardsH = card1H + 3.2 + card2H;
  doc.setFillColor(...COLORS.slate50);
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.35);
  doc.roundedRect(photoPanelX, mainY, photoPanelW, totalCardsH, 2.8, 2.8, 'FD');

  const photoW = 30; // 3 cm
  const photoH = 40; // 4 cm
  const photoX = photoPanelX + (photoPanelW - photoW) / 2;
  const photoY = mainY + 4.5;

  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.slate400);
  doc.setLineWidth(0.4);
  doc.setLineDashPattern([1.8, 1.4], 0);
  doc.rect(photoX, photoY, photoW, photoH, 'FD');
  doc.setLineDashPattern([], 0);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...COLORS.slate500);
  doc.text('TEMPEL', photoX + photoW / 2, photoY + 16, { align: 'center' });
  doc.text('PAS FOTO', photoX + photoW / 2, photoY + 20.5, { align: 'center' });
  doc.setFontSize(9);
  doc.setTextColor(...COLORS.emeraldDark);
  doc.text('3 x 4 cm', photoX + photoW / 2, photoY + 25.8, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(...COLORS.slate500);
  const photoHint = doc.splitTextToSize(
    'Tempel pas foto berwarna terbaru sebelum verifikasi berkas.',
    photoPanelW - 5
  ) as string[];
  doc.text(photoHint, photoPanelX + photoPanelW / 2, photoY + photoH + 6, { align: 'center' });

  // ---------------------------------------------------------------------------
  // 5. CHECKLIST BERKAS PERSYARATAN TERUNGGAH
  // ---------------------------------------------------------------------------
  let cursorY = mainY + totalCardsH + 4.6;
  const docs = data.documents || [];

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(...COLORS.emeraldDark);
  doc.text(`C. BERKAS PERSYARATAN TERUNGGAH (${docs.length})`, margin, cursorY + 3);
  cursorY += 5.2;

  if (docs.length === 0) {
    doc.setFillColor(...COLORS.slate50);
    doc.setDrawColor(...COLORS.slate200);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, cursorY, contentW, 10.5, 2.2, 2.2, 'FD');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.8);
    doc.setTextColor(...COLORS.slate500);
    doc.text(
      'Belum ada berkas digital yang tercatat. Harap membawa berkas fisik asli saat verifikasi.',
      margin + 4,
      cursorY + 6.4
    );
    cursorY += 13.5;
  } else {
    const visibleDocs = docs.slice(0, 8);
    const docCols = 2;
    const docGapX = 3.5;
    const docColW = (contentW - docGapX) / docCols;
    const docRowH = visibleDocs.length > 6 ? 6.5 : 7.2;
    const docGapY = visibleDocs.length > 6 ? 1.5 : 1.8;

    visibleDocs.forEach((item, idx) => {
      const col = idx % docCols;
      const row = Math.floor(idx / docCols);
      const itemX = margin + col * (docColW + docGapX);
      const itemY = cursorY + row * (docRowH + docGapY);
      const isVerified = item.verified === true;

      doc.setFillColor(...(isVerified ? COLORS.emeraldSoft : COLORS.slate50));
      doc.setDrawColor(...(isVerified ? COLORS.emeraldBorder : COLORS.slate200));
      doc.setLineWidth(0.28);
      doc.roundedRect(itemX, itemY, docColW, docRowH, 1.8, 1.8, 'FD');

      doc.setFillColor(...(isVerified ? COLORS.emeraldPrimary : COLORS.slate400));
      doc.circle(itemX + 3.6, itemY + docRowH / 2, 1.1, 'F');

      const pillLabel =
        typeof item.verified === 'boolean'
          ? isVerified
            ? 'Terverifikasi'
            : 'Menunggu'
          : 'Terunggah';
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.1);
      const pillW = doc.getTextWidth(pillLabel) + 4.4;
      const pillX = itemX + docColW - pillW - 2;
      const pillY = itemY + (docRowH - 4.4) / 2;

      doc.setFillColor(...(isVerified ? COLORS.emeraldDark : COLORS.white));
      doc.setDrawColor(...(isVerified ? COLORS.emeraldDark : COLORS.slate200));
      doc.setLineWidth(0.2);
      doc.roundedRect(pillX, pillY, pillW, 4.4, 1.6, 1.6, 'FD');
      doc.setTextColor(...(isVerified ? COLORS.white : COLORS.slate700));
      doc.text(pillLabel, pillX + pillW / 2, pillY + 3.05, { align: 'center' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(...COLORS.slate900);
      const maxLabelW = pillX - (itemX + 7) - 2;
      const cleanDocLabel = sanitizePdfText(item.label) || 'Berkas Persyaratan';
      doc.text(
        truncateText(doc, `${idx + 1}. ${cleanDocLabel}`, maxLabelW),
        itemX + 6.5,
        itemY + docRowH / 2 + 1.1
      );
    });

    const totalRows = Math.ceil(visibleDocs.length / docCols);
    cursorY += totalRows * (docRowH + docGapY) + 1.2;

    if (docs.length > visibleDocs.length) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(...COLORS.slate500);
      doc.text(
        `+ ${docs.length - visibleDocs.length} berkas lainnya tersimpan di sistem.`,
        margin,
        cursorY + 2
      );
      cursorY += 4.2;
    }
  }

  // ---------------------------------------------------------------------------
  // 6. CATATAN PANITIA & PETUNJUK DAFTAR ULANG (DINAMIS, ANTI-OVERFLOW)
  // ---------------------------------------------------------------------------
  const cleanNote = sanitizePdfText(data.notes);
  if (cleanNote) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    const noteLines = (doc.splitTextToSize(cleanNote, contentW - 10) as string[]).slice(0, 2);
    const noteBoxH = 6.8 + noteLines.length * 3.5;

    doc.setFillColor(...COLORS.skySoft);
    doc.setDrawColor(...COLORS.skyBorder);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, cursorY, contentW, noteBoxH, 2.2, 2.2, 'FD');

    doc.setFillColor(...COLORS.skyAccent);
    doc.roundedRect(margin, cursorY, 2.2, noteBoxH, 1, 1, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(...COLORS.skyText);
    doc.text('KETERANGAN / CATATAN:', margin + 5, cursorY + 4.3);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.slate900);
    doc.text(noteLines, margin + 5, cursorY + 8.1);

    cursorY += noteBoxH + 2.8;
  }

  const guideItems = [
    `Bawa kartu bukti ini beserta pas foto 3x4 cm dan berkas asli saat verifikasi di ${safeSchoolShort}.`,
    'Pantau perkembangan status seleksi melalui portal resmi dengan Nomor Pendaftaran atau pindai QR Code di kanan atas.',
    'Dokumen ini merupakan bukti pendaftaran resmi dan syarat sah proses verifikasi berkas serta daftar ulang.',
  ];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  const wrappedGuides = guideItems.map((item, idx) =>
    (doc.splitTextToSize(`${idx + 1}. ${item}`, contentW - 9) as string[]).slice(0, 2)
  );
  const totalGuideLines = wrappedGuides.reduce((sum, lines) => sum + lines.length, 0);
  const guideBoxH = 8.4 + totalGuideLines * 3.25 + (wrappedGuides.length - 1) * 0.6 + 2.2;
  const guideStartY = cursorY;

  doc.setFillColor(...COLORS.slate50);
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, guideStartY, contentW, guideBoxH, 2.2, 2.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(...COLORS.slate700);
  doc.text('PETUNJUK VERIFIKASI & DAFTAR ULANG', margin + 4.5, guideStartY + 4.7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(...COLORS.slate700);
  let bulletY = guideStartY + 8.7;
  wrappedGuides.forEach((lines) => {
    doc.text(lines, margin + 4.5, bulletY);
    bulletY += lines.length * 3.25 + 0.6;
  });

  // ---------------------------------------------------------------------------
  // 7. BLOK TANDA TANGAN MANUAL (ORANG TUA/WALI & PANITIA VERIFIKATOR)
  // ---------------------------------------------------------------------------
  const signTopY = Math.min(Math.max(guideStartY + guideBoxH + 5.5, 236), 246);
  const leftSignCenterX = margin + 44;
  const rightSignCenterX = pageW - margin - 44;

  // Left: Orang Tua / Wali
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...COLORS.slate500);
  doc.text('Mengetahui,', leftSignCenterX, signTopY, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.3);
  doc.setTextColor(...COLORS.slate900);
  doc.text('Orang Tua / Wali Calon Peserta Didik', leftSignCenterX, signTopY + 4.3, {
    align: 'center',
  });

  const signLineY = signTopY + 25;
  doc.setDrawColor(...COLORS.slate400);
  doc.setLineWidth(0.3);
  doc.line(leftSignCenterX - 31, signLineY, leftSignCenterX + 31, signLineY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.1);
  doc.setTextColor(...COLORS.slate900);
  const cleanParent = sanitizePdfText(data.parentName);
  const parentDisplay = cleanParent
    ? truncateText(doc, cleanParent, 62)
    : '........................................';
  doc.text(parentDisplay, leftSignCenterX, signLineY + 4.1, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.7);
  doc.setTextColor(...COLORS.slate500);
  doc.text('Tanda Tangan & Nama Terang', leftSignCenterX, signLineY + 7.6, { align: 'center' });

  // Right: Panitia Verifikator
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...COLORS.slate500);
  doc.text('Tanggal Verifikasi: ____ / ____ / 20____', rightSignCenterX, signTopY, {
    align: 'center',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.3);
  doc.setTextColor(...COLORS.slate900);
  doc.text(
    isMutasi ? 'Panitia Verifikator Mutasi Masuk' : 'Panitia Verifikator PPDB',
    rightSignCenterX,
    signTopY + 4.3,
    { align: 'center' }
  );

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(6.6);
  doc.setTextColor(...COLORS.slate400);
  doc.text('Paraf & Stempel Lembaga', rightSignCenterX, signTopY + 15.8, { align: 'center' });

  doc.setDrawColor(...COLORS.slate400);
  doc.setLineWidth(0.3);
  doc.line(rightSignCenterX - 31, signLineY, rightSignCenterX + 31, signLineY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.1);
  doc.setTextColor(...COLORS.slate900);
  doc.text('( ........................................ )', rightSignCenterX, signLineY + 4.1, {
    align: 'center',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.7);
  doc.setTextColor(...COLORS.slate500);
  doc.text('Nama Petugas / NIP', rightSignCenterX, signLineY + 7.6, { align: 'center' });

  // ---------------------------------------------------------------------------
  // 8. FOOTER RESMI
  // ---------------------------------------------------------------------------
  const footerY = pageH - 10.5;
  doc.setDrawColor(...COLORS.slate200);
  doc.setLineWidth(0.3);
  doc.line(margin, footerY - 3.5, pageW - margin, footerY - 3.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(...COLORS.slate500);
  doc.text(
    `Dicetak melalui Portal Resmi ${safeSchoolShort}  •  ${printTimestamp}`,
    margin,
    footerY
  );
  doc.text(`ID Dokumen: ${safeRegNumber}  •  Hal. 1/1`, pageW - margin, footerY, {
    align: 'right',
  });

  return doc;
}

export async function downloadRegistrationPdf(
  data: RegistrationCardData,
  school: InstitutionSettings
): Promise<void> {
  const doc = await generateRegistrationPdf(data, school);
  doc.save(buildRegistrationPdfFileName(data));
}

export async function printRegistrationPdf(
  data: RegistrationCardData,
  school: InstitutionSettings
): Promise<void> {
  const doc = await generateRegistrationPdf(data, school);
  doc.autoPrint();
  const blob = doc.output('blob');
  const blobUrl = URL.createObjectURL(blob);

  const scheduleRevoke = () => {
    window.setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
    }, 60_000);
  };

  // Gunakan iframe tersembunyi agar tidak terblokir popup blocker browser setelah proses async
  if (typeof document !== 'undefined') {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    iframe.src = blobUrl;

    const cleanupIframe = () => {
      window.setTimeout(() => {
        iframe.remove();
        URL.revokeObjectURL(blobUrl);
      }, 60_000);
    };

    iframe.onload = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
        cleanupIframe();
      } catch {
        iframe.remove();
        const fallbackWin = window.open(blobUrl, '_blank', 'noopener,noreferrer');
        if (!fallbackWin) {
          doc.save(buildRegistrationPdfFileName(data));
        }
        scheduleRevoke();
      }
    };

    document.body.appendChild(iframe);
    return;
  }

  const printWindow = window.open(blobUrl, '_blank', 'noopener,noreferrer');
  if (!printWindow) {
    doc.save(buildRegistrationPdfFileName(data));
  }
  scheduleRevoke();
}
