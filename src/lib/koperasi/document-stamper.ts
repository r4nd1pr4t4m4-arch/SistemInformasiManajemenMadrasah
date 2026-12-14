import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { buildVerificationUrl } from '@/lib/verification/document-verify';
import { getKoperasiR2Object, isKoperasiR2Configured } from '@/lib/storage/koperasi-r2';
import type { KoperasiDocumentStatus, KoperasiDocumentType } from '@/lib/koperasi/types';

export function computeKoperasiPdfSha256(bytes: Uint8Array | Buffer): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export function generateKoperasiDocReferenceCode(
  docType: KoperasiDocumentType,
  now = new Date()
): string {
  const prefix = docType === 'KOPERASI_PERJANJIAN' ? 'KOP-PRJ' : 'KOP-LAP';
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${y}${m}-${rand}`;
}

export function buildKoperasiDocVerificationUrl(
  docType: KoperasiDocumentType | 'KOPERASI_ANGGOTA',
  referenceCode: string
): string {
  return buildVerificationUrl({ ref: referenceCode, type: docType });
}

function sanitizePdfText(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number, maxLines: number): string[] {
  const clean = sanitizePdfText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) break;
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length > 0) {
    const idx = lines.length - 1;
    let last = lines[idx];
    while (last.length > 3 && font.widthOfTextAtSize(last, size) > maxWidth) {
      last = `${last.slice(0, -2)}...`;
    }
    lines[idx] = last;
  }
  return lines;
}

function formatWibStampDate(date: Date): string {
  try {
    return (
      new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
      }).format(date) + ' WIB'
    );
  } catch {
    return date.toISOString().slice(0, 16).replace('T', ' ') + ' WIB';
  }
}

async function loadKoperasiLogoBytes(params: {
  logoKey?: string | null;
  logoUrl?: string | null;
}): Promise<{ bytes: Uint8Array; kind: 'png' | 'jpg' } | null> {
  // 1. Coba langsung dari R2 Koperasi bila logoKey tersedia
  const key = (params.logoKey || '').trim();
  if (key && isKoperasiR2Configured()) {
    try {
      const obj = await getKoperasiR2Object(key);
      const ct = obj.contentType.toLowerCase();
      if (ct.includes('png')) return { bytes: obj.body, kind: 'png' };
      if (ct.includes('jpeg') || ct.includes('jpg')) return { bytes: obj.body, kind: 'jpg' };
      // Cek magic bytes
      if (obj.body.length >= 4 && obj.body[0] === 0x89 && obj.body[1] === 0x50) {
        return { bytes: obj.body, kind: 'png' };
      }
      if (obj.body.length >= 3 && obj.body[0] === 0xff && obj.body[1] === 0xd8) {
        return { bytes: obj.body, kind: 'jpg' };
      }
    } catch {
      // Fallback ke logoUrl / tanpa logo
    }
  }

  // 2. Fallback: coba fetch HTTP(S) bila logoUrl eksternal
  const url = (params.logoUrl || '').trim();
  if (url && /^https?:\/\//i.test(url)) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timeout);
      if (!res.ok) return null;
      const arr = new Uint8Array(await res.arrayBuffer());
      if (arr.byteLength < 32 || arr.byteLength > 4 * 1024 * 1024) return null;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('png') || (arr[0] === 0x89 && arr[1] === 0x50)) {
        return { bytes: arr, kind: 'png' };
      }
      if (ct.includes('jpeg') || ct.includes('jpg') || (arr[0] === 0xff && arr[1] === 0xd8)) {
        return { bytes: arr, kind: 'jpg' };
      }
    } catch {
      return null;
    }
  }

  return null;
}

export interface KoperasiStampBoxMm {
  /** Posisi X (mm) dari kiri halaman A4 */
  xMm: number;
  /** Posisi Y (mm) dari atas halaman A4 */
  yMm: number;
  /** Lebar kotak stempel (mm) */
  widthMm: number;
  /** Tinggi kotak stempel (mm) */
  heightMm: number;
}

const MM_TO_PT = 72 / 25.4;

export interface StampKoperasiPdfParams {
  pdfBytes: Uint8Array | Buffer;
  docType: KoperasiDocumentType;
  referenceCode: string;
  status: Extract<KoperasiDocumentStatus, 'ISSUED' | 'SIGNED'>;
  namaKoperasi: string;
  logoKey?: string | null;
  logoUrl?: string | null;
  stampBoxMm: KoperasiStampBoxMm;
  signatoryName?: string | null;
  signatoryTitle?: string | null;
  signatoryNip?: string | null;
  signedAt?: Date;
}

/**
 * Menstempel kotak QR Verifikasi (status ISSUED) atau Stempel TTE Resmi (status SIGNED)
 * berlogo Koperasi ke halaman terakhir PDF Koperasi secara presisi.
 */
export async function stampKoperasiPdfVerification(
  params: StampKoperasiPdfParams
): Promise<{ buffer: Buffer; sha256: string }> {
  const pdfDoc = await PDFDocument.load(params.pdfBytes, { ignoreEncryption: true });
  const pages = pdfDoc.getPages();
  const page = pages[pages.length - 1];
  const { width: pageW, height: pageH } = page.getSize();

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const verifyUrl = buildKoperasiDocVerificationUrl(params.docType, params.referenceCode);
  const qrPngBuffer = await QRCode.toBuffer(verifyUrl, {
    type: 'png',
    errorCorrectionLevel: 'H',
    width: 320,
    margin: 1,
    color: { dark: '#0f172a', light: '#ffffff' },
  });
  const qrImage = await pdfDoc.embedPng(qrPngBuffer);

  const logoRaw = await loadKoperasiLogoBytes({
    logoKey: params.logoKey,
    logoUrl: params.logoUrl,
  });
  const logoImage = logoRaw
    ? logoRaw.kind === 'png'
      ? await pdfDoc.embedPng(logoRaw.bytes).catch(() => null)
      : await pdfDoc.embedJpg(logoRaw.bytes).catch(() => null)
    : null;

  const boxX = params.stampBoxMm.xMm * MM_TO_PT;
  const boxW = params.stampBoxMm.widthMm * MM_TO_PT;
  const boxH = params.stampBoxMm.heightMm * MM_TO_PT;
  const boxY = Math.max(24, pageH - (params.stampBoxMm.yMm + params.stampBoxMm.heightMm) * MM_TO_PT);

  const isSigned = params.status === 'SIGNED';
  const accentColor = isSigned ? rgb(0.02, 0.59, 0.41) : rgb(0.39, 0.45, 0.55);
  const bgColor = isSigned ? rgb(0.95, 0.99, 0.97) : rgb(0.97, 0.98, 0.99);

  // Latar belakang kotak (menutupi stempel sebelumnya bila diperbarui dari ISSUED -> SIGNED)
  page.drawRectangle({
    x: boxX,
    y: boxY,
    width: boxW,
    height: boxH,
    color: bgColor,
    borderColor: accentColor,
    borderWidth: isSigned ? 1.1 : 0.8,
  });

  // Strip aksen kiri
  page.drawRectangle({
    x: boxX,
    y: boxY,
    width: 3.5,
    height: boxH,
    color: accentColor,
  });

  const pad = 5;
  const qrSize = Math.min(boxH - pad * 2, 54);
  const qrX = boxX + 6;
  const qrY = boxY + (boxH - qrSize) / 2;

  page.drawRectangle({
    x: qrX - 1,
    y: qrY - 1,
    width: qrSize + 2,
    height: qrSize + 2,
    color: rgb(1, 1, 1),
  });
  page.drawImage(qrImage, {
    x: qrX,
    y: qrY,
    width: qrSize,
    height: qrSize,
  });

  // Logo Koperasi di tengah QR Code (fallback tanpa logo bila belum diunggah)
  if (logoImage) {
    const logoSize = qrSize * 0.24;
    const logoX = qrX + (qrSize - logoSize) / 2;
    const logoY = qrY + (qrSize - logoSize) / 2;
    page.drawRectangle({
      x: logoX - 1.5,
      y: logoY - 1.5,
      width: logoSize + 3,
      height: logoSize + 3,
      color: rgb(1, 1, 1),
    });
    page.drawImage(logoImage, {
      x: logoX,
      y: logoY,
      width: logoSize,
      height: logoSize,
    });
  }

  const textX = qrX + qrSize + 7;
  const textMaxW = Math.max(40, boxX + boxW - textX - 5);
  let cursorY = boxY + boxH - 10;

  if (isSigned) {
    page.drawText('DITANDATANGANI SECARA ELEKTRONIK', {
      x: textX,
      y: cursorY,
      size: 6.2,
      font: fontBold,
      color: rgb(0.02, 0.47, 0.34),
    });
    cursorY -= 8.5;

    const titleLines = wrapText(
      params.signatoryTitle || 'Pengurus Koperasi',
      fontRegular,
      6.8,
      textMaxW,
      2
    );
    for (const line of titleLines) {
      page.drawText(line, {
        x: textX,
        y: cursorY,
        size: 6.8,
        font: fontRegular,
        color: rgb(0.28, 0.33, 0.41),
      });
      cursorY -= 8;
    }

    const nameLines = wrapText(
      params.signatoryName || 'Pengurus Koperasi',
      fontBold,
      7.6,
      textMaxW,
      2
    );
    for (const line of nameLines) {
      page.drawText(line, {
        x: textX,
        y: cursorY,
        size: 7.6,
        font: fontBold,
        color: rgb(0.06, 0.09, 0.16),
      });
      cursorY -= 8.5;
    }

    if (params.signatoryNip) {
      page.drawText(sanitizePdfText(`NIP. ${params.signatoryNip}`).slice(0, 36), {
        x: textX,
        y: cursorY,
        size: 6.2,
        font: fontRegular,
        color: rgb(0.35, 0.4, 0.48),
      });
      cursorY -= 7.5;
    }

    const ts = formatWibStampDate(params.signedAt || new Date());
    page.drawText(sanitizePdfText(`Ref: ${params.referenceCode} | ${ts}`), {
      x: textX,
      y: Math.max(boxY + 4, cursorY),
      size: 5.5,
      font: fontRegular,
      color: rgb(0.42, 0.48, 0.56),
    });
  } else {
    page.drawText('DOKUMEN TERVERIFIKASI QR', {
      x: textX,
      y: cursorY,
      size: 6.5,
      font: fontBold,
      color: rgb(0.2, 0.25, 0.33),
    });
    cursorY -= 9;

    page.drawText('Status: Menunggu TTE Pengurus', {
      x: textX,
      y: cursorY,
      size: 6.8,
      font: fontBold,
      color: rgb(0.71, 0.33, 0.04),
    });
    cursorY -= 9;

    const kopLines = wrapText(params.namaKoperasi, fontRegular, 6.5, textMaxW, 2);
    for (const line of kopLines) {
      page.drawText(line, {
        x: textX,
        y: cursorY,
        size: 6.5,
        font: fontRegular,
        color: rgb(0.35, 0.4, 0.48),
      });
      cursorY -= 8;
    }

    page.drawText(sanitizePdfText(`Ref: ${params.referenceCode}`), {
      x: textX,
      y: Math.max(boxY + 4, cursorY),
      size: 5.8,
      font: fontRegular,
      color: rgb(0.42, 0.48, 0.56),
    });
  }

  // Footer verifikasi di margin bawah halaman terakhir
  const footerText = sanitizePdfText(
    `Verifikasi keabsahan dokumen ini melalui /verifikasi dengan kode referensi: ${params.referenceCode}`
  );
  page.drawRectangle({
    x: 36,
    y: 12,
    width: pageW - 72,
    height: 12,
    color: rgb(1, 1, 1),
  });
  page.drawText(footerText, {
    x: 42,
    y: 15,
    size: 6.5,
    font: fontRegular,
    color: rgb(0.4, 0.45, 0.53),
  });

  const savedBytes = await pdfDoc.save();
  const buffer = Buffer.from(savedBytes);
  return {
    buffer,
    sha256: computeKoperasiPdfSha256(buffer),
  };
}
