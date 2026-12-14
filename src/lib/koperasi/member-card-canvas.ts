import QRCode from 'qrcode';
import { buildVerificationUrl } from '@/lib/verification/document-verify';
import {
  combineFrontBackCanvases,
  downloadCanvasAsPng,
} from '@/lib/cards/card-png-renderer';

export { combineFrontBackCanvases, downloadCanvasAsPng };

export interface KoperasiMemberCardData {
  memberCode: string;
  fullName: string;
  memberCategory: string;
  classOrPosition?: string | null;
  staffRole?: string | null;
  status?: string | null;
  joinedAt?: string | null;
  avatarUrl?: string | null;
  isUmum?: boolean;
}

export interface KoperasiCardBranding {
  namaKoperasi: string;
  logoUrl?: string | null;
  alamat?: string | null;
  noWa?: string | null;
  emailKoperasi?: string | null;
  jamOperasional?: string | null;
}

const CARD_WIDTH = 1012;
const CARD_HEIGHT = 638;

function formatDateId(dateStr?: string | null): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function formatStaffRoleLabel(role?: string | null): string {
  if (!role) return '';
  return role
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());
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

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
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
    while (last.length > 3 && ctx.measureText(last).width > maxWidth) {
      last = `${last.slice(0, -2)}…`;
    }
    lines[idx] = last;
  }
  return lines;
}

function loadImageElement(src?: string | null): Promise<HTMLImageElement | null> {
  const clean = (src || '').trim();
  if (!clean) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (!clean.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = clean;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
  const boxRatio = w / Math.max(1, h);
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (imgRatio > boxRatio) {
    sw = img.naturalHeight * boxRatio;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / boxRatio;
    sy = (img.naturalHeight - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

export function buildKoperasiMemberQrPayload(memberCode: string): string {
  return buildVerificationUrl({
    ref: memberCode,
    type: 'KOPERASI_ANGGOTA',
  });
}

/**
 * Merender Sisi Depan Kartu Anggota Koperasi (Landscape 1012x638 px, Emerald Executive).
 */
export async function renderKoperasiCardFrontCanvas(
  member: KoperasiMemberCardData,
  branding: KoperasiCardBranding
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak didukung pada browser ini.');

  const qrUrl = await QRCode.toDataURL(buildKoperasiMemberQrPayload(member.memberCode), {
    width: 260,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#064e3b', light: '#ffffff' },
  });

  const [avatarImg, logoImg, qrImg] = await Promise.all([
    loadImageElement(member.avatarUrl),
    loadImageElement(branding.logoUrl),
    loadImageElement(qrUrl),
  ]);

  if (!avatarImg) {
    throw new Error(
      'Foto profil gagal dimuat untuk ekspor kartu PNG. Pastikan foto profil anggota tersedia dan dapat diakses.'
    );
  }

  // Clip seluruh kartu dengan sudut membulat
  ctx.save();
  drawRoundedRect(ctx, 0, 0, CARD_WIDTH, CARD_HEIGHT, 34);
  ctx.clip();

  // Background gradasi Emerald Executive
  const bg = ctx.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT);
  bg.addColorStop(0, '#022c22');
  bg.addColorStop(0.5, '#065f46');
  bg.addColorStop(1, '#115e59');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Dekorasi lingkaran geometris halus
  ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.beginPath();
  ctx.arc(CARD_WIDTH - 90, 90, 220, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(120, CARD_HEIGHT - 40, 180, 0, Math.PI * 2);
  ctx.fill();

  // Strip emas tipis di tepi atas
  const goldGrad = ctx.createLinearGradient(0, 0, CARD_WIDTH, 0);
  goldGrad.addColorStop(0, '#d97706');
  goldGrad.addColorStop(0.5, '#fcd34d');
  goldGrad.addColorStop(1, '#b45309');
  ctx.fillStyle = goldGrad;
  ctx.fillRect(0, 0, CARD_WIDTH, 10);

  // Header Logo + Nama Koperasi
  const logoX = 48;
  const logoY = 42;
  const logoSize = 78;
  drawRoundedRect(ctx, logoX, logoY, logoSize, logoSize, 18);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.fill();
  if (logoImg) {
    ctx.save();
    drawRoundedRect(ctx, logoX + 6, logoY + 6, logoSize - 12, logoSize - 12, 12);
    ctx.clip();
    drawCoverImage(ctx, logoImg, logoX + 6, logoY + 6, logoSize - 12, logoSize - 12);
    ctx.restore();
  } else {
    ctx.fillStyle = '#065f46';
    ctx.font = 'bold 30px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('KOP', logoX + logoSize / 2, logoY + logoSize / 2 + 1);
  }

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fcd34d';
  ctx.font = 'bold 17px system-ui, -apple-system, sans-serif';
  ctx.fillText('KARTU ANGGOTA RESMI', 146, 68);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 30px system-ui, -apple-system, sans-serif';
  const kopNameLines = wrapText(ctx, branding.namaKoperasi || 'Koperasi Madrasah', 560, 1);
  ctx.fillText(kopNameLines[0] || 'Koperasi Madrasah', 146, 106);

  // Badge Kategori & Status (kanan atas)
  const statusText = (member.status || 'Aktif').toUpperCase();
  const isActive = statusText === 'AKTIF';
  const badgeText = `${member.memberCategory.toUpperCase()}  •  ${statusText}`;
  ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
  const badgeW = Math.min(270, ctx.measureText(badgeText).width + 36);
  const badgeX = CARD_WIDTH - 48 - badgeW;
  drawRoundedRect(ctx, badgeX, 52, badgeW, 40, 20);
  ctx.fillStyle = isActive ? 'rgba(16, 185, 129, 0.25)' : 'rgba(244, 63, 94, 0.28)';
  ctx.fill();
  ctx.strokeStyle = isActive ? 'rgba(110, 231, 183, 0.65)' : 'rgba(253, 164, 175, 0.7)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, badgeX + badgeW / 2, 73);

  // Garis pemisah emas halus
  ctx.fillStyle = 'rgba(252, 211, 77, 0.35)';
  ctx.fillRect(48, 142, CARD_WIDTH - 96, 2);

  // Foto Profil Anggota (kiri)
  const photoX = 48;
  const photoY = 176;
  const photoW = 200;
  const photoH = 250;

  drawRoundedRect(ctx, photoX - 4, photoY - 4, photoW + 8, photoH + 8, 24);
  ctx.fillStyle = 'rgba(252, 211, 77, 0.55)';
  ctx.fill();

  ctx.save();
  drawRoundedRect(ctx, photoX, photoY, photoW, photoH, 20);
  ctx.clip();
  if (avatarImg) {
    drawCoverImage(ctx, avatarImg, photoX, photoY, photoW, photoH);
  } else {
    ctx.fillStyle = '#0f766e';
    ctx.fillRect(photoX, photoY, photoW, photoH);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 64px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const initials = (member.fullName || 'A')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');
    ctx.fillText(initials || 'A', photoX + photoW / 2, photoY + photoH / 2);
  }
  ctx.restore();

  // Identitas Anggota (tengah)
  const infoX = 282;
  const infoMaxW = 430;
  let infoY = 210;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#a7f3d0';
  ctx.font = '600 15px system-ui, -apple-system, sans-serif';
  ctx.fillText('NAMA ANGGOTA', infoX, infoY);
  infoY += 36;

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 32px system-ui, -apple-system, sans-serif';
  const nameLines = wrapText(ctx, member.fullName || '-', infoMaxW, 2);
  for (const line of nameLines) {
    ctx.fillText(line, infoX, infoY);
    infoY += 38;
  }

  if (member.classOrPosition) {
    ctx.fillStyle = '#d1fae5';
    ctx.font = '500 20px system-ui, -apple-system, sans-serif';
    const posLines = wrapText(ctx, member.classOrPosition, infoMaxW, 1);
    ctx.fillText(posLines[0] || '', infoX, infoY + 2);
    infoY += 32;
  }

  if (member.staffRole) {
    const roleLabel = formatStaffRoleLabel(member.staffRole);
    ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
    const roleW = Math.min(infoMaxW, ctx.measureText(roleLabel).width + 28);
    drawRoundedRect(ctx, infoX, infoY - 6, roleW, 30, 15);
    ctx.fillStyle = 'rgba(252, 211, 77, 0.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(252, 211, 77, 0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#fde68a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(roleLabel, infoX + roleW / 2, infoY + 9);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    infoY += 42;
  } else {
    infoY += 12;
  }

  // Pill Kode Anggota
  const codeBoxY = Math.max(infoY + 4, 345);
  drawRoundedRect(ctx, infoX, codeBoxY, 310, 50, 14);
  ctx.fillStyle = 'rgba(2, 44, 34, 0.65)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(110, 231, 183, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#fcd34d';
  ctx.font = 'bold 24px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(member.memberCode, infoX + 18, codeBoxY + 33);

  ctx.fillStyle = '#a7f3d0';
  ctx.font = '500 16px system-ui, -apple-system, sans-serif';
  ctx.fillText(`Bergabung sejak: ${formatDateId(member.joinedAt)}`, infoX, codeBoxY + 80);

  // Panel QR Code (kanan)
  const qrBoxW = 224;
  const qrBoxH = 266;
  const qrBoxX = CARD_WIDTH - 48 - qrBoxW;
  const qrBoxY = 176;

  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxW, qrBoxH, 22);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  if (qrImg) {
    ctx.drawImage(qrImg, qrBoxX + 18, qrBoxY + 16, 188, 188);
  }
  ctx.fillStyle = '#064e3b';
  ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SCAN QR VERIFIKASI', qrBoxX + qrBoxW / 2, qrBoxY + 228);
  ctx.fillStyle = '#475569';
  ctx.font = '500 12px system-ui, -apple-system, sans-serif';
  ctx.fillText('Cek keabsahan di /verifikasi', qrBoxX + qrBoxW / 2, qrBoxY + 247);

  // Footer strip bawah
  ctx.fillStyle = 'rgba(2, 44, 34, 0.55)';
  ctx.fillRect(0, CARD_HEIGHT - 64, CARD_WIDTH, 64);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#d1fae5';
  ctx.font = '500 16px system-ui, -apple-system, sans-serif';
  ctx.fillText(
    'Kartu identitas digital resmi anggota koperasi • Berlaku selama status keanggotaan aktif',
    48,
    CARD_HEIGHT - 26
  );

  ctx.restore();
  return canvas;
}

/**
 * Merender Sisi Belakang Kartu Anggota Koperasi (Landscape 1012x638 px, Emerald Executive).
 */
export async function renderKoperasiCardBackCanvas(
  member: KoperasiMemberCardData,
  branding: KoperasiCardBranding
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak didukung pada browser ini.');

  const qrUrl = await QRCode.toDataURL(buildKoperasiMemberQrPayload(member.memberCode), {
    width: 220,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: { dark: '#064e3b', light: '#ffffff' },
  });
  const qrImg = await loadImageElement(qrUrl);

  ctx.save();
  drawRoundedRect(ctx, 0, 0, CARD_WIDTH, CARD_HEIGHT, 34);
  ctx.clip();

  // Latar bersih terang dengan sentuhan emerald
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // Header gelap Emerald Executive
  const headerGrad = ctx.createLinearGradient(0, 0, CARD_WIDTH, 0);
  headerGrad.addColorStop(0, '#022c22');
  headerGrad.addColorStop(0.6, '#065f46');
  headerGrad.addColorStop(1, '#115e59');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(0, 0, CARD_WIDTH, 96);

  // Garis emas di bawah header
  const goldGrad = ctx.createLinearGradient(0, 0, CARD_WIDTH, 0);
  goldGrad.addColorStop(0, '#d97706');
  goldGrad.addColorStop(0.5, '#fcd34d');
  goldGrad.addColorStop(1, '#b45309');
  ctx.fillStyle = goldGrad;
  ctx.fillRect(0, 96, CARD_WIDTH, 6);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#fcd34d';
  ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
  ctx.fillText('KETENTUAN & VALIDASI KARTU ANGGOTA KOPERASI', 48, 46);
  ctx.fillStyle = '#d1fae5';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(branding.namaKoperasi || 'Koperasi Madrasah', 48, 76);

  // Kolom Kiri: 4 Poin Ketentuan + Kontak Koperasi
  const leftX = 48;
  const leftW = 580;
  let y = 148;

  ctx.fillStyle = '#064e3b';
  ctx.font = 'bold 20px system-ui, -apple-system, sans-serif';
  ctx.fillText('Ketentuan Keanggotaan:', leftX, y);
  y += 32;

  const rules = [
    '1. Kartu ini merupakan identitas resmi anggota koperasi dan tidak dapat dipindahtangankan.',
    '2. Tunjukkan kartu atau kode anggota saat bertransaksi, setor/tarik simpanan, cicilan 0%, maupun klaim poin.',
    '3. Status keabsahan kartu dapat diverifikasi kapan saja dengan memindai QR Code melalui halaman /verifikasi.',
    '4. Apabila kartu ini ditemukan oleh pihak lain, mohon dikembalikan kepada Pengurus Koperasi.',
  ];

  ctx.fillStyle = '#334155';
  ctx.font = '500 17px system-ui, -apple-system, sans-serif';
  for (const rule of rules) {
    const lines = wrapText(ctx, rule, leftW, 2);
    for (const line of lines) {
      ctx.fillText(line, leftX, y);
      y += 25;
    }
    y += 8;
  }

  // Kotak Kontak Koperasi
  const contactY = 426;
  drawRoundedRect(ctx, leftX, contactY, leftW, 152, 18);
  ctx.fillStyle = '#ecfdf5';
  ctx.fill();
  ctx.strokeStyle = '#a7f3d0';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#065f46';
  ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
  ctx.fillText('KONTAK & LAYANAN KOPERASI', leftX + 20, contactY + 30);

  ctx.fillStyle = '#1e293b';
  ctx.font = '500 15px system-ui, -apple-system, sans-serif';
  const contactLines = [
    `Alamat: ${branding.alamat || '-'}`,
    `WhatsApp: ${branding.noWa || '-'}   •   Email: ${branding.emailKoperasi || '-'}`,
    `Jam Layanan: ${branding.jamOperasional || '-'}`,
  ];
  let cy = contactY + 60;
  for (const cLine of contactLines) {
    const wrapped = wrapText(ctx, cLine, leftW - 40, 2);
    for (const w of wrapped) {
      ctx.fillText(w, leftX + 20, cy);
      cy += 22;
    }
  }

  // Kolom Kanan: Blok Validasi & Pengesahan Pengurus
  const rightX = 668;
  const rightW = CARD_WIDTH - rightX - 48;
  const rightY = 140;
  const rightH = 438;

  drawRoundedRect(ctx, rightX, rightY, rightW, rightH, 22);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const centerX = rightX + rightW / 2;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#065f46';
  ctx.font = 'bold 16px system-ui, -apple-system, sans-serif';
  ctx.fillText('PENGESAHAN RESMI', centerX, rightY + 38);

  ctx.fillStyle = '#64748b';
  ctx.font = '500 15px system-ui, -apple-system, sans-serif';
  ctx.fillText('Pengurus Koperasi', centerX, rightY + 64);

  if (qrImg) {
    ctx.drawImage(qrImg, centerX - 96, rightY + 86, 192, 192);
  }

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 18px system-ui, -apple-system, sans-serif';
  const kopBackLines = wrapText(ctx, branding.namaKoperasi || 'Koperasi Madrasah', rightW - 28, 2);
  let ky = rightY + 312;
  for (const line of kopBackLines) {
    ctx.fillText(line, centerX, ky);
    ky += 24;
  }

  ctx.fillStyle = '#059669';
  ctx.font = 'bold 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(member.memberCode, centerX, rightY + 382);

  ctx.fillStyle = '#64748b';
  ctx.font = '500 13px system-ui, -apple-system, sans-serif';
  ctx.fillText('Verifikasi daring di /verifikasi', centerX, rightY + 410);

  // Border kartu luar
  drawRoundedRect(ctx, 1, 1, CARD_WIDTH - 2, CARD_HEIGHT - 2, 34);
  ctx.strokeStyle = 'rgba(6, 95, 70, 0.25)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.restore();
  return canvas;
}
