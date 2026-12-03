import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getR2ObjectBuffer, isR2Configured, uploadBufferToR2 } from '@/lib/storage/r2';
import {
  getEffectiveStampPlacements,
  normalizeStampConfig,
  normalizeTteVerificationBaseUrl,
  type TteStampConfig,
} from '@/lib/domain/tte';

export function computeBufferSha256(bytes: Uint8Array | Buffer): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export async function inspectPdfPageCount(bytes: Uint8Array | Buffer): Promise<number> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return Math.max(1, doc.getPageCount());
}

function sanitizePdfWinAnsiText(raw: string): string {
  // StandardFonts (Helvetica) memakai WinAnsi; bersihkan karakter non-Latin agar tidak throw
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapTextToWidth(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
  maxLines: number
): string[] {
  const clean = sanitizePdfWinAnsiText(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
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

  // Potong elipsis jika baris terakhir masih kepanjangan
  if (lines.length > 0) {
    const lastIdx = lines.length - 1;
    let last = lines[lastIdx];
    while (last.length > 3 && font.widthOfTextAtSize(last, fontSize) > maxWidth) {
      last = `${last.slice(0, -2)}...`;
    }
    lines[lastIdx] = last;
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

async function fetchImageBytesSafely(url?: string | null): Promise<{
  bytes: Uint8Array;
  kind: 'png' | 'jpg';
} | null> {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  try {
    if (trimmed.startsWith('data:image/')) {
      const match = trimmed.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
      if (!match) return null;
      const kind = match[1].toLowerCase() === 'png' ? 'png' : 'jpg';
      return { bytes: Buffer.from(match[2], 'base64'), kind };
    }

    if (!/^https?:\/\//i.test(trimmed)) return null;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(trimmed, { signal: controller.signal });
    clearTimeout(timeout);
    if (!res.ok) return null;

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const arr = new Uint8Array(await res.arrayBuffer());
    if (arr.byteLength < 32 || arr.byteLength > 4 * 1024 * 1024) return null;

    const isPng =
      contentType.includes('png') ||
      (arr[0] === 0x89 && arr[1] === 0x50 && arr[2] === 0x4e && arr[3] === 0x47);
    const isJpg =
      contentType.includes('jpeg') ||
      contentType.includes('jpg') ||
      (arr[0] === 0xff && arr[1] === 0xd8);

    if (isPng) return { bytes: arr, kind: 'png' };
    if (isJpg) return { bytes: arr, kind: 'jpg' };
    return null;
  } catch {
    return null;
  }
}

export async function loadPdfBytesFromStorage(params: {
  pdfUrl: string;
  objectKey?: string | null;
}): Promise<Uint8Array> {
  const { pdfUrl, objectKey } = params;

  if (objectKey && isR2Configured()) {
    try {
      return await getR2ObjectBuffer(objectKey);
    } catch {
      // Lanjut fallback ke URL / Supabase Storage
    }
  }

  if (pdfUrl.startsWith('data:application/pdf;base64,')) {
    const b64 = pdfUrl.slice('data:application/pdf;base64,'.length);
    return Buffer.from(b64, 'base64');
  }

  if (objectKey && isSupabaseAdminConfigured()) {
    const supabase = createSupabaseAdminClient();
    for (const bucket of ['tte-documents', 'letters']) {
      const { data, error } = await supabase.storage.from(bucket).download(objectKey);
      if (!error && data) {
        return new Uint8Array(await data.arrayBuffer());
      }
    }
  }

  if (/^https?:\/\//i.test(pdfUrl)) {
    const res = await fetch(pdfUrl);
    if (!res.ok) {
      throw new Error(`Gagal mengunduh berkas PDF sumber (HTTP ${res.status}).`);
    }
    return new Uint8Array(await res.arrayBuffer());
  }

  throw new Error('Berkas PDF sumber tidak dapat diakses dari penyimpanan.');
}

export async function storeTtePdfBuffer(params: {
  buffer: Buffer;
  fileName: string;
  userId: string;
}): Promise<{ fileUrl: string; objectKey: string | null }> {
  if (isR2Configured()) {
    const uploaded = await uploadBufferToR2({
      folder: 'tte-documents',
      fileName: params.fileName,
      contentType: 'application/pdf',
      body: params.buffer,
    });
    return {
      fileUrl: uploaded.publicUrl,
      objectKey: uploaded.objectKey,
    };
  }

  if (isSupabaseAdminConfigured()) {
    const supabase = createSupabaseAdminClient();
    const bucketName = 'letters';
    const { data: buckets } = await supabase.storage.listBuckets();
    if (!buckets?.some((b) => b.name === bucketName)) {
      await supabase.storage.createBucket(bucketName, { public: true });
    }
    const objectKey = `tte/${params.userId}/${params.fileName}`;
    const { error } = await supabase.storage
      .from(bucketName)
      .upload(objectKey, params.buffer, {
        contentType: 'application/pdf',
        upsert: true,
      });

    if (!error) {
      const { data: pub } = supabase.storage.from(bucketName).getPublicUrl(objectKey);
      return {
        fileUrl: pub.publicUrl,
        objectKey,
      };
    }
  }

  if (params.buffer.byteLength <= 2 * 1024 * 1024) {
    return {
      fileUrl: `data:application/pdf;base64,${params.buffer.toString('base64')}`,
      objectKey: null,
    };
  }

  throw new Error('Penyimpanan file (R2 / Supabase Storage) belum terkonfigurasi.');
}

export interface StampSignerDescriptor {
  signatoryName: string;
  signatoryTitle: string;
  signatoryNip?: string | null;
  signedAt?: Date;
}

export interface StampPdfWithTteInput {
  sourcePdfBytes: Uint8Array;
  referenceCode: string;
  verificationUrl: string;
  institutionName: string;
  institutionLogoUrl?: string | null;
  signatoryName: string;
  signatoryTitle: string;
  signatoryNip?: string | null;
  signedAt: Date;
  /** Daftar penandatangan untuk mode multi-penandatangan (diacu oleh placement.signerIndex) */
  signers?: StampSignerDescriptor[];
  stampConfig: Partial<TteStampConfig>;
}

export async function stampPdfWithTte(input: StampPdfWithTteInput): Promise<{
  signedPdfBytes: Uint8Array;
  signedPdfSha256: string;
  pageCount: number;
  appliedConfig: TteStampConfig;
}> {
  const pdfDoc = await PDFDocument.load(input.sourcePdfBytes, {
    ignoreEncryption: true,
  });

  const pageCount = Math.max(1, pdfDoc.getPageCount());
  const config = normalizeStampConfig(input.stampConfig, pageCount);
  const placements = getEffectiveStampPlacements(config, pageCount);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  // Generate & embed QR Code PNG level H sekali saja (hemat ukuran PDF meski multi-titik)
  const qrPngBuffer = await QRCode.toBuffer(input.verificationUrl, {
    type: 'png',
    errorCorrectionLevel: 'H',
    margin: 1,
    width: 320,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
  const qrImage = await pdfDoc.embedPng(qrPngBuffer);

  // Embed logo lembaga sekali saja (opsional)
  let embeddedLogo: Awaited<ReturnType<typeof pdfDoc.embedPng>> | null = null;
  if (config.showLogo && input.institutionLogoUrl) {
    const logoAsset = await fetchImageBytesSafely(input.institutionLogoUrl);
    if (logoAsset) {
      try {
        embeddedLogo =
          logoAsset.kind === 'png'
            ? await pdfDoc.embedPng(logoAsset.bytes)
            : await pdfDoc.embedJpg(logoAsset.bytes);
      } catch {
        embeddedLogo = null;
      }
    }
  }

  const stampedPageIndices = new Set<number>();

  const defaultSigner: StampSignerDescriptor = {
    signatoryName: input.signatoryName,
    signatoryTitle: input.signatoryTitle,
    signatoryNip: input.signatoryNip ?? null,
    signedAt: input.signedAt,
  };
  const signerList =
    Array.isArray(input.signers) && input.signers.length > 0
      ? input.signers
      : [defaultSigner];

  // Gambar blok stempel TTE di setiap titik/halaman yang dipilih
  for (const placement of placements) {
    const activeSigner =
      signerList[placement.signerIndex ?? 0] || signerList[0] || defaultSigner;
    const pageIdx = Math.min(Math.max(0, placement.pageNumber - 1), pageCount - 1);
    stampedPageIndices.add(pageIdx);
    const page = pdfDoc.getPage(pageIdx);
    const { width: pageWidth, height: pageHeight } = page.getSize();

    // Koordinat kotak stempel (konversi top-down % ke bottom-up PDF points)
    const boxWidth = (placement.widthPct / 100) * pageWidth;
    const boxHeight = (placement.heightPct / 100) * pageHeight;
    const boxX = (placement.xPct / 100) * pageWidth;
    const boxY = Math.max(
      config.showFooter ? 26 : 6,
      pageHeight - ((placement.yPct + placement.heightPct) / 100) * pageHeight
    );

    // Latar belakang & border kotak blok TTE
    page.drawRectangle({
      x: boxX,
      y: boxY,
      width: boxWidth,
      height: boxHeight,
      color: rgb(1, 1, 1),
      opacity: 0.96,
      borderColor: rgb(0.06, 0.46, 0.36),
      borderWidth: 1,
    });

    // Strip aksen tipis di kiri blok
    page.drawRectangle({
      x: boxX,
      y: boxY,
      width: 3,
      height: boxHeight,
      color: rgb(0.04, 0.52, 0.39),
    });

    const pad = Math.max(4, Math.min(7, boxHeight * 0.08));
    const qrSize = Math.max(28, Math.min(boxHeight - pad * 2, boxWidth * 0.36));
    const qrX = boxX + pad + 3;
    const qrY = boxY + (boxHeight - qrSize) / 2;

    page.drawImage(qrImage, {
      x: qrX,
      y: qrY,
      width: qrSize,
      height: qrSize,
    });

    if (embeddedLogo) {
      const badgeSize = qrSize * 0.28;
      const badgeX = qrX + (qrSize - badgeSize) / 2;
      const badgeY = qrY + (qrSize - badgeSize) / 2;
      page.drawRectangle({
        x: badgeX - 1.5,
        y: badgeY - 1.5,
        width: badgeSize + 3,
        height: badgeSize + 3,
        color: rgb(1, 1, 1),
        borderColor: rgb(0.88, 0.91, 0.94),
        borderWidth: 0.5,
      });
      page.drawImage(embeddedLogo, {
        x: badgeX,
        y: badgeY,
        width: badgeSize,
        height: badgeSize,
      });
    }

    // Area teks keterangan di kanan QR Code
    const textX = qrX + qrSize + pad + 2;
    const textMaxWidth = Math.max(40, boxX + boxWidth - textX - pad);
    const scaleFactor = Math.max(0.72, Math.min(1.15, boxHeight / 80));
    const labelSize = 6.2 * scaleFactor;
    const nameSize = 8.0 * scaleFactor;
    const subSize = 6.5 * scaleFactor;
    const metaSize = 5.6 * scaleFactor;

    let cursorY = boxY + boxHeight - pad - labelSize - 1;

    page.drawText('Ditandatangani secara elektronik oleh:', {
      x: textX,
      y: cursorY,
      size: labelSize,
      font: fontRegular,
      color: rgb(0.32, 0.38, 0.45),
    });
    cursorY -= nameSize + 3;

    const nameLines = wrapTextToWidth(
      activeSigner.signatoryName,
      fontBold,
      nameSize,
      textMaxWidth,
      2
    );
    for (const line of nameLines) {
      if (cursorY < boxY + pad) break;
      page.drawText(line, {
        x: textX,
        y: cursorY,
        size: nameSize,
        font: fontBold,
        color: rgb(0.06, 0.1, 0.17),
      });
      cursorY -= nameSize + 1.8;
    }

    const titleLines = wrapTextToWidth(
      activeSigner.signatoryTitle,
      fontRegular,
      subSize,
      textMaxWidth,
      2
    );
    for (const line of titleLines) {
      if (cursorY < boxY + pad + metaSize) break;
      page.drawText(line, {
        x: textX,
        y: cursorY,
        size: subSize,
        font: fontRegular,
        color: rgb(0.18, 0.25, 0.34),
      });
      cursorY -= subSize + 1.5;
    }

    if (activeSigner.signatoryNip && cursorY >= boxY + pad + metaSize + 6) {
      const nipText = sanitizePdfWinAnsiText(`NIP. ${activeSigner.signatoryNip}`);
      page.drawText(nipText, {
        x: textX,
        y: cursorY,
        size: metaSize,
        font: fontRegular,
        color: rgb(0.35, 0.42, 0.5),
      });
      cursorY -= metaSize + 2;
    }

    // Baris tanggal & kode referensi di bagian bawah kotak
    const bottomMetaY = Math.max(boxY + pad + 1, Math.min(cursorY, boxY + pad + metaSize + 3));
    const dateText = sanitizePdfWinAnsiText(
      `${formatWibStampDate(activeSigner.signedAt || input.signedAt)} | ${input.referenceCode}`
    );
    const dateLines = wrapTextToWidth(dateText, fontRegular, metaSize, textMaxWidth, 1);
    if (dateLines[0]) {
      page.drawText(dateLines[0], {
        x: textX,
        y: bottomMetaY,
        size: metaSize,
        font: fontBold,
        color: rgb(0.04, 0.46, 0.35),
      });
    }
  }

  // Catatan kaki verifikasi di margin bawah halaman (halaman berstempel saja atau semua halaman)
  if (config.showFooter) {
    const footerPageIndices =
      config.footerMode === 'ALL_PAGES'
        ? Array.from({ length: pageCount }, (_, i) => i)
        : Array.from(stampedPageIndices);

    const normalizedBaseUrl = normalizeTteVerificationBaseUrl(config.verificationBaseUrl);
    const displayBaseUrl = normalizedBaseUrl.replace(/^https?:\/\//i, '');
    const footerMsg = sanitizePdfWinAnsiText(
      `Dokumen ini ditandatangani secara elektronik (${input.institutionName}). Verifikasi keaslian di ${displayBaseUrl} (Kode: ${input.referenceCode})`
    );

    for (const pageIdx of footerPageIndices) {
      const page = pdfDoc.getPage(pageIdx);
      const { width: pageWidth } = page.getSize();
      const marginX = 28;
      const footerLines = wrapTextToWidth(
        footerMsg,
        fontRegular,
        6.3,
        pageWidth - marginX * 2,
        2
      );
      const footerLineY = footerLines.length > 1 ? 26 : 22;

      page.drawLine({
        start: { x: marginX, y: footerLineY },
        end: { x: pageWidth - marginX, y: footerLineY },
        thickness: 0.5,
        color: rgb(0.8, 0.84, 0.88),
      });

      if (footerLines.length === 1) {
        page.drawText(footerLines[0], {
          x: marginX,
          y: 12,
          size: 6.3,
          font: fontRegular,
          color: rgb(0.35, 0.42, 0.5),
        });
      } else if (footerLines.length >= 2) {
        page.drawText(footerLines[0], {
          x: marginX,
          y: 16.5,
          size: 6.1,
          font: fontRegular,
          color: rgb(0.35, 0.42, 0.5),
        });
        page.drawText(footerLines[1], {
          x: marginX,
          y: 8.5,
          size: 6.1,
          font: fontBold,
          color: rgb(0.04, 0.46, 0.35),
        });
      }
    }
  }

  // Set metadata PDF
  pdfDoc.setSubject(`TTE Resmi ${input.referenceCode} - ${sanitizePdfWinAnsiText(input.signatoryName)}`);
  pdfDoc.setKeywords([input.referenceCode, 'TTE', 'SiM-M']);

  const signedPdfBytes = await pdfDoc.save();
  const signedPdfSha256 = computeBufferSha256(signedPdfBytes);

  return {
    signedPdfBytes,
    signedPdfSha256,
    pageCount,
    appliedConfig: config,
  };
}
