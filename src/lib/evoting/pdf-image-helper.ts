import type { jsPDF } from 'jspdf';
import { getR2ObjectBuffer, isR2Configured } from '@/lib/storage/r2';
import { PUBLIC_R2_MEDIA_PREFIXES } from '@/lib/storage/r2-url-helper';
import type { EvotingInstitutionInfo } from '@/lib/evoting/config';

export interface LoadedServerPdfImage {
  dataUrl: string;
  format: 'PNG' | 'JPEG';
  width: number;
  height: number;
}

export function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (
    buf.length < 24 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47 ||
    buf[4] !== 0x0d ||
    buf[5] !== 0x0a ||
    buf[6] !== 0x1a ||
    buf[7] !== 0x0a
  ) {
    return null;
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

export function parseJpegDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 4 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = buf[offset + 1];
    // Standalone markers without length
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      offset += 2;
      continue;
    }
    if (offset + 3 >= buf.length) break;
    const segLen = buf.readUInt16BE(offset + 2);
    if (segLen < 2) break;
    // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && offset + 8 < buf.length) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      if (width > 0 && height > 0) {
        return { width, height };
      }
      return null;
    }
    offset += 2 + segLen;
  }
  return null;
}

export function bufferToLoadedPdfImage(buf: Buffer): LoadedServerPdfImage | null {
  if (!buf || buf.length < 8) return null;

  const pngDim = parsePngDimensions(buf);
  if (pngDim) {
    return {
      dataUrl: `data:image/png;base64,${buf.toString('base64')}`,
      format: 'PNG',
      width: pngDim.width,
      height: pngDim.height,
    };
  }

  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    const jpegDim = parseJpegDimensions(buf) || { width: 256, height: 256 };
    return {
      dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
      format: 'JPEG',
      width: jpegDim.width,
      height: jpegDim.height,
    };
  }

  return null;
}

function isAllowedR2Key(key: string): boolean {
  const clean = key.trim().replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.includes('\\')) return false;
  return PUBLIC_R2_MEDIA_PREFIXES.some((prefix) => clean.startsWith(prefix));
}

export function extractR2KeyFromPdfImageUrl(rawUrl?: string | null): string | null {
  const trimmed = rawUrl?.trim() || '';
  if (!trimmed || trimmed.startsWith('data:')) return null;

  // Query param ?key=... pada proxy internal (/api/public/media?key=... atau /api/cms/logo?key=...)
  if (trimmed.startsWith('/api/public/media') || trimmed.startsWith('/api/cms/logo')) {
    try {
      const parsed = new URL(trimmed, 'https://local.invalid');
      const key = parsed.searchParams.get('key')?.trim() || '';
      if (isAllowedR2Key(key)) return key;
    } catch {
      return null;
    }
    return null;
  }

  // Raw R2 key langsung
  const cleanDirect = trimmed.split('?')[0] || '';
  if (isAllowedR2Key(cleanDirect)) {
    return cleanDirect;
  }

  // URL R2_PUBLIC_URL atau *.r2.dev / *.r2.cloudflarestorage.com
  const r2PublicBase = process.env.R2_PUBLIC_URL?.replace(/\/$/, '') || '';
  if (r2PublicBase && trimmed.startsWith(`${r2PublicBase}/`)) {
    const candidate = decodeURIComponent(trimmed.slice(r2PublicBase.length + 1).split('?')[0] || '');
    if (isAllowedR2Key(candidate)) return candidate;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const pathname = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
    if (
      (host.endsWith('.r2.dev') || host.endsWith('.r2.cloudflarestorage.com')) &&
      isAllowedR2Key(pathname)
    ) {
      return pathname;
    }
  } catch {
    // bukan URL absolut
  }

  return null;
}

function isSafeExternalHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (
      !host ||
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^(10\.|127\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|0\.)/.test(host) ||
      /^(fc|fd|fe80:|::ffff:127\.|::ffff:10\.|::ffff:192\.168\.|::ffff:169\.254\.)/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Memuat gambar PNG/JPEG untuk jsPDF di server (Node.js) secara stabil:
 * 1. Data URL PNG/JPEG
 * 2. Langsung dari Cloudflare R2 via getR2ObjectBuffer() (bebas SSL error *.r2.dev)
 * 3. HTTPS eksternal aman (dengan proteksi SSRF & timeout)
 */
export async function loadServerPdfImage(
  rawUrl?: string | null
): Promise<LoadedServerPdfImage | null> {
  const trimmed = rawUrl?.trim() || '';
  if (!trimmed) return null;

  if (trimmed.startsWith('data:')) {
    const match = /^data:image\/(png|jpeg|jpg);base64,(.+)$/i.exec(trimmed);
    if (!match) return null;
    try {
      const buf = Buffer.from(match[2], 'base64');
      return bufferToLoadedPdfImage(buf);
    } catch {
      return null;
    }
  }

  const r2Key = extractR2KeyFromPdfImageUrl(trimmed);
  if (r2Key && isR2Configured()) {
    try {
      const bytes = await getR2ObjectBuffer(r2Key);
      return bufferToLoadedPdfImage(Buffer.from(bytes));
    } catch {
      return null;
    }
  }

  if (isSafeExternalHttpsUrl(trimmed)) {
    try {
      const res = await fetch(trimmed, {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return null;
      const contentType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (contentType && contentType !== 'image/png' && contentType !== 'image/jpeg' && contentType !== 'image/jpg') {
        return null;
      }
      const arr = await res.arrayBuffer();
      if (arr.byteLength === 0 || arr.byteLength > 5 * 1024 * 1024) return null;
      return bufferToLoadedPdfImage(Buffer.from(arr));
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Menggambar gambar ke dalam kotak target (boxX, boxY, boxW, boxH)
 * dengan menjaga rasio aspek asli (object-contain) dan rata tengah.
 */
export function drawPdfImageContain(
  doc: jsPDF,
  image: LoadedServerPdfImage,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
): void {
  const ratio = image.width > 0 && image.height > 0 ? image.width / image.height : 1;
  let drawW = boxW;
  let drawH = boxW / ratio;
  if (drawH > boxH) {
    drawH = boxH;
    drawW = boxH * ratio;
  }
  const offsetX = boxX + (boxW - drawW) / 2;
  const offsetY = boxY + (boxH - drawH) / 2;
  doc.addImage(image.dataUrl, image.format, offsetX, offsetY, drawW, drawH);
}

/**
 * Fallback kotak inisial singkat instansi bergaya monokrom hemat tinta
 * apabila Logo Instansi kosong atau berformat non-PNG/JPEG.
 */
export function drawInstitutionInitialsBadge(
  doc: jsPDF,
  institutionName: string,
  shortName: string | undefined,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number
): void {
  const rawLabel = (shortName?.trim() || '').replace(/[^A-Za-z0-9]/g, '');
  let acronym = rawLabel.slice(0, 4).toUpperCase();
  if (!acronym) {
    const words = institutionName
      .trim()
      .split(/\s+/)
      .filter((w) => /[A-Za-z0-9]/.test(w));
    acronym =
      words.length >= 2
        ? words
            .slice(0, 3)
            .map((w) => w[0])
            .join('')
            .toUpperCase()
        : institutionName
            .replace(/[^A-Za-z0-9]/g, '')
            .slice(0, 3)
            .toUpperCase() || 'INS';
  }

  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(71, 85, 105);
  doc.setLineWidth(0.35);
  doc.roundedRect(boxX, boxY, boxW, boxH, 1.8, 1.8, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  const fontSize = Math.max(6, Math.min(10, boxW * 0.48));
  doc.setFontSize(fontSize);
  doc.text(acronym, boxX + boxW / 2, boxY + boxH / 2 + fontSize * 0.13, {
    align: 'center',
  });
}

export function inferCityFromInstitutionAddress(address?: string | null): string {
  if (!address?.trim()) return 'Tempat';
  const cleaned = address.trim();
  const kabKotaMatch = cleaned.match(/(?:Kab\.|Kabupaten|Kota)\s+([A-Za-z\s]{3,25})/i);
  if (kabKotaMatch?.[1]) {
    return kabKotaMatch[1].trim().replace(/[,.].*$/, '');
  }
  const parts = cleaned
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length >= 2) {
    const candidate = parts[parts.length - 2].replace(/\d+/g, '').trim();
    if (candidate.length >= 3 && candidate.length <= 28) return candidate;
  }
  return 'Tempat';
}

/**
 * Menggambar KOP Resmi Instansi bergaya hemat tinta (monokrom/abu-abu bersih, Helvetica)
 * dengan 1 Logo Instansi di kiri (fallback kotak inisial), Teks Baris Atas KOP opsional,
 * Nama Instansi, NSM/NPSN, Alamat, Kontak, serta garis ganda pemisah KOP.
 * Mengembalikan koordinat Y tepat di bawah garis ganda KOP.
 */
export function drawOfficialEvotingKop(
  doc: jsPDF,
  params: {
    institution: EvotingInstitutionInfo;
    institutionLogo: LoadedServerPdfImage | null;
    kopTopLines?: string;
    marginX?: number;
  }
): number {
  const { institution, institutionLogo, kopTopLines = '', marginX = 14 } = params;
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - marginX * 2;
  const logoBoxW = 18;
  const logoBoxH = 18;
  const logoY = 10.5;

  if (institutionLogo) {
    drawPdfImageContain(doc, institutionLogo, marginX, logoY, logoBoxW, logoBoxH);
  } else {
    drawInstitutionInitialsBadge(
      doc,
      institution.name,
      institution.shortName,
      marginX,
      logoY,
      logoBoxW,
      logoBoxH
    );
  }

  // Area teks KOP rata tengah dengan kompensasi lebar logo di kiri
  const textCenterX = marginX + logoBoxW + (contentWidth - logoBoxW) / 2;
  const textMaxW = contentWidth - logoBoxW - 6;
  let curY = 13;

  const topLines = kopTopLines
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 2);

  if (topLines.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    for (const line of topLines) {
      const wrapped = doc.splitTextToSize(line.toUpperCase(), textMaxW) as string[];
      doc.text(wrapped[0] || line.toUpperCase(), textCenterX, curY, { align: 'center' });
      curY += 3.9;
    }
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(15, 23, 42);
  const instTitle = (institution.name || 'MADRASAH / SEKOLAH').toUpperCase();
  const wrappedInst = doc.splitTextToSize(instTitle, textMaxW) as string[];
  doc.text(wrappedInst, textCenterX, curY + 0.5, { align: 'center' });
  curY += wrappedInst.length * 4.8 + 0.5;

  const idParts = [
    institution.nsm ? `NSM: ${institution.nsm}` : null,
    institution.npsn ? `NPSN: ${institution.npsn}` : null,
  ].filter(Boolean);
  if (idParts.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(idParts.join('  •  '), textCenterX, curY, { align: 'center' });
    curY += 3.6;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  if (institution.address?.trim()) {
    const addrLines = doc.splitTextToSize(institution.address.trim(), textMaxW) as string[];
    doc.text(addrLines.slice(0, 2), textCenterX, curY, { align: 'center' });
    curY += Math.min(addrLines.length, 2) * 3.4;
  }

  const contactParts = [
    institution.phone ? `Telp: ${institution.phone}` : null,
    institution.email ? `Email: ${institution.email}` : null,
    institution.websiteUrl ? `Web: ${institution.websiteUrl}` : null,
  ].filter(Boolean);
  if (contactParts.length > 0) {
    const contactLine = doc.splitTextToSize(contactParts.join('  |  '), textMaxW) as string[];
    doc.text(contactLine[0] || '', textCenterX, curY, { align: 'center' });
    curY += 3.3;
  }

  const dividerY = Math.max(curY + 1.5, logoY + logoBoxH + 2.5);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.75);
  doc.line(marginX, dividerY, pageWidth - marginX, dividerY);
  doc.setLineWidth(0.25);
  doc.line(marginX, dividerY + 1.1, pageWidth - marginX, dividerY + 1.1);

  return dividerY + 5.5;
}

function slugifyAscii(raw: string, maxLen = 40): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLen);
}

/**
 * Membangun nama file PDF yang informatif mengikuti jenis dokumen, nama pemilihan,
 * dan filter kelas/unit (jika ada).
 */
export function buildEvotingPdfFilename(params: {
  prefix: 'daftar-pin' | 'kartu-pemilih' | 'berita-acara';
  electionTitle: string;
  classes?: string[];
  statusFilter?: 'all' | 'voted' | 'not_voted';
}): string {
  const parts: string[] = [params.prefix];
  const titleSlug = slugifyAscii(params.electionTitle, 42);
  if (titleSlug) parts.push(titleSlug);

  const classes = (params.classes || []).map((c) => c.trim()).filter(Boolean);
  if (classes.length === 1) {
    const clsSlug = slugifyAscii(classes[0], 24);
    if (clsSlug) parts.push(`kelas-${clsSlug}`);
  } else if (classes.length > 1) {
    parts.push(`${classes.length}-kelas`);
  }

  if (params.statusFilter === 'not_voted') {
    parts.push('belum-memilih');
  } else if (params.statusFilter === 'voted') {
    parts.push('sudah-memilih');
  }

  return `${parts.join('-')}.pdf`;
}
