import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import type { EvotingCardLogoLayout } from '@/lib/evoting/types';
import type { EvotingInstitutionInfo } from '@/lib/evoting/config';
import {
  drawInstitutionInitialsBadge,
  drawOfficialEvotingKop,
  drawPdfImageContain,
  inferCityFromInstitutionAddress,
  type LoadedServerPdfImage,
} from '@/lib/evoting/pdf-image-helper';

export interface VoterCardItem {
  identifier: string;
  name: string;
  className: string;
  pin: string;
  hasVoted: boolean;
}

export interface VoterCardsPdfParams {
  electionTitle: string;
  electionStartDate?: string | null;
  electionEndDate?: string | null;
  institution: EvotingInstitutionInfo;
  institutionLogo?: LoadedServerPdfImage | null;
  secondaryLogo?: LoadedServerPdfImage | null;
  kopTopLines?: string;
  cardLogoLayout?: EvotingCardLogoLayout;
  ketuaPanitiaName?: string;
  printedByName?: string;
  filterSummary?: {
    classes?: string[];
    statusFilter?: 'all' | 'voted' | 'not_voted';
    search?: string;
  };
  appBaseUrl: string;
  mode: 'cards' | 'pin_list';
  voters: VoterCardItem[];
}

function formatWibShort(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatScheduleRange(startIso?: string | null, endIso?: string | null): string {
  const s = formatWibShort(startIso);
  const e = formatWibShort(endIso);
  if (s && e) return `${s} – ${e} WIB`;
  if (s) return `Mulai ${s} WIB`;
  if (e) return `Hingga ${e} WIB`;
  return '-';
}

function formatShortPortalDisplayUrl(appBaseUrl: string): string {
  const clean = appBaseUrl.replace(/\/$/, '');
  try {
    const u = new URL(clean);
    return `${u.host}/evoting`;
  } catch {
    return `${clean.replace(/^https?:\/\//i, '')}/evoting`;
  }
}

function formatDateIdLong(date: Date): string {
  return date.toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatFilterLabel(filterSummary?: VoterCardsPdfParams['filterSummary']): string {
  const parts: string[] = [];
  const classes = (filterSummary?.classes || []).filter(Boolean);
  if (classes.length === 0) {
    parts.push('Kelas: Semua');
  } else if (classes.length <= 3) {
    parts.push(`Kelas: ${classes.join(', ')}`);
  } else {
    parts.push(`Kelas: ${classes.slice(0, 2).join(', ')} (+${classes.length - 2} lainnya)`);
  }

  const st = filterSummary?.statusFilter || 'all';
  parts.push(
    st === 'not_voted'
      ? 'Status: Belum Memilih'
      : st === 'voted'
        ? 'Status: Sudah Memilih'
        : 'Status: Semua'
  );

  if (filterSummary?.search?.trim()) {
    parts.push(`Cari: "${filterSummary.search.trim().slice(0, 24)}"`);
  }
  return parts.join('  •  ');
}

function drawCutGuidesForPage(
  doc: jsPDF,
  marginX: number,
  marginY: number,
  cardW: number,
  cardH: number,
  gapX: number,
  gapY: number
): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.2);
  doc.setLineDashPattern([2, 2], 0);

  // Garis potong vertikal di tengah antar 2 kolom
  const midX = marginX + cardW + gapX / 2;
  doc.line(midX, marginY - 3, midX, pageH - marginY + 3);

  // Garis potong horizontal di sela antar 4 baris
  for (let r = 1; r <= 3; r += 1) {
    const midY = marginY + r * cardH + (r - 0.5) * gapY;
    doc.line(marginX - 3, midY, pageW - marginX + 3, midY);
  }

  doc.setLineDashPattern([], 0);
}

export async function generateVoterCardsPdfBuffer(params: VoterCardsPdfParams): Promise<Buffer> {
  const {
    electionTitle,
    electionStartDate,
    electionEndDate,
    institution,
    institutionLogo = null,
    secondaryLogo = null,
    kopTopLines = '',
    cardLogoLayout = 'inst_left_sec_right',
    ketuaPanitiaName = '',
    printedByName = '',
    filterSummary,
    appBaseUrl,
    mode,
    voters,
  } = params;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const now = new Date();
  const printedAtWib = now.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  if (mode === 'pin_list') {
    const marginX = 14;
    const pageW = doc.internal.pageSize.getWidth();
    const contentW = pageW - marginX * 2;

    // 1. KOP Resmi Instansi (1 Logo Instansi + Teks Baris Atas KOP opsional, Hemat Tinta)
    let y = drawOfficialEvotingKop(doc, {
      institution,
      institutionLogo,
      kopTopLines,
      marginX,
    });

    // 2. Judul Dokumen + Badge Kerahasiaan (Outline hemat tinta)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('DAFTAR PEMILIH TETAP (DPT) & KREDENSIAL PIN eVOTING', pageW / 2, y, {
      align: 'center',
    });
    y += 4.5;

    // Badge outline rahasia
    const badgeText = 'DOKUMEN RAHASIA — KHUSUS PANITIA';
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    const badgeW = doc.getTextWidth(badgeText) + 8;
    const badgeX = (pageW - badgeW) / 2;
    doc.setDrawColor(51, 65, 85);
    doc.setFillColor(248, 250, 252);
    doc.setLineWidth(0.35);
    doc.roundedRect(badgeX, y - 3.3, badgeW, 5, 1, 1, 'FD');
    doc.setTextColor(15, 23, 42);
    doc.text(badgeText, pageW / 2, y, { align: 'center' });
    y += 4.5;

    // 3. Kotak Ringkasan Metadata (Hemat tinta)
    const votedCount = voters.filter((v) => v.hasVoted).length;
    const notVotedCount = voters.length - votedCount;
    const scheduleStr = formatScheduleRange(electionStartDate, electionEndDate);
    const filterStr = formatFilterLabel(filterSummary);

    doc.setDrawColor(148, 163, 184);
    doc.setFillColor(248, 250, 252);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX, y, contentW, 17.5, 1.5, 1.5, 'FD');

    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    doc.setFont('helvetica', 'normal');
    doc.text('Agenda Pemilihan', marginX + 3, y + 4.8);
    doc.text(':', marginX + 29, y + 4.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    const titleLines = doc.splitTextToSize(electionTitle, contentW - 35) as string[];
    doc.text(titleLines[0] || electionTitle, marginX + 31.5, y + 4.8);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text('Jadwal Pelaksanaan', marginX + 3, y + 9.4);
    doc.text(':', marginX + 29, y + 9.4);
    doc.setTextColor(15, 23, 42);
    doc.text(scheduleStr, marginX + 31.5, y + 9.4);

    doc.setTextColor(51, 65, 85);
    doc.text('Cakupan & Statistik', marginX + 3, y + 14);
    doc.text(':', marginX + 29, y + 14);
    doc.setTextColor(15, 23, 42);
    const metaRight = `${filterStr}  |  Total: ${voters.length} (Sudah: ${votedCount}, Belum: ${notVotedCount})`;
    const metaLines = doc.splitTextToSize(metaRight, contentW - 35) as string[];
    doc.text(metaLines[0] || metaRight, marginX + 31.5, y + 14);

    y += 21;

    // 4. Tabel 6 Kolom (Header abu-abu muda berulang tiap halaman, urut Nama Lengkap A-Z)
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, top: 14, bottom: 18 },
      showHead: 'everyPage',
      theme: 'grid',
      head: [['No', 'ID Pemilih', 'Nama Lengkap', 'Kelas / Unit', 'PIN 5-Digit', 'Status']],
      body: voters.map((v, idx) => [
        String(idx + 1),
        v.identifier,
        v.name,
        v.className,
        v.pin.split('').join(' '),
        v.hasVoted ? 'Sudah Memilih' : 'Belum Memilih',
      ]),
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        cellPadding: 2.2,
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2,
        valign: 'middle',
      },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        lineColor: [71, 85, 105],
        lineWidth: 0.3,
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      columnStyles: {
        0: { cellWidth: 10, halign: 'center' },
        1: { cellWidth: 32 },
        2: { cellWidth: 56 },
        3: { cellWidth: 32 },
        4: { cellWidth: 26, halign: 'center', font: 'courier', fontStyle: 'bold', fontSize: 9 },
        5: { cellWidth: 26, halign: 'center', fontSize: 7.8 },
      },
    });

    // 5. Blok Tanda Tangan di akhir dokumen (Kiri: Kepala & NIP, Kanan: Kota, Tanggal & Ketua Panitia)
    let sigY =
      ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 20) +
      10;
    if (sigY + 34 > 278) {
      doc.addPage();
      sigY = 22;
    }

    const city = inferCityFromInstitutionAddress(institution.address);
    const dateLong = formatDateIdLong(now);
    const leftSigX = marginX + 42;
    const rightSigX = pageW - marginX - 42;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);

    // Kiri: Kepala Madrasah / Sekolah
    doc.text('Mengetahui,', leftSigX, sigY, { align: 'center' });
    doc.text(`${institution.headTitleLabel || 'Kepala Madrasah'},`, leftSigX, sigY + 4.3, {
      align: 'center',
    });
    doc.setFont('helvetica', 'bold');
    doc.text(
      institution.headmasterName?.trim() || '__________________________',
      leftSigX,
      sigY + 23,
      { align: 'center' }
    );
    if (institution.headmasterNip?.trim()) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      doc.text(`NIP. ${institution.headmasterNip.trim()}`, leftSigX, sigY + 27, {
        align: 'center',
      });
    }

    // Kanan: Ketua Panitia Pemilihan
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`${city}, ${dateLong}`, rightSigX, sigY, { align: 'center' });
    doc.text('Ketua Panitia Pemilihan,', rightSigX, sigY + 4.3, { align: 'center' });
    doc.setFont('helvetica', 'bold');
    doc.text(ketuaPanitiaName.trim() || '__________________________', rightSigX, sigY + 23, {
      align: 'center',
    });

    // 6. Footer resmi di setiap halaman
    const totalPages = doc.getNumberOfPages();
    for (let p = 1; p <= totalPages; p += 1) {
      doc.setPage(p);
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.25);
      doc.line(marginX, 284, pageW - marginX, 284);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      const footerLeft = `DOKUMEN RAHASIA PANITIA  •  Dicetak ${printedAtWib} WIB${
        printedByName.trim() ? ` oleh ${printedByName.trim()}` : ''
      }`;
      doc.text(footerLeft, marginX, 288.5);
      doc.text(`Halaman ${p} dari ${totalPages}`, pageW - marginX, 288.5, { align: 'right' });
    }

    return Buffer.from(doc.output('arraybuffer'));
  }

  // =========================================================================
  // Mode 'cards': 8 kartu per halaman A4 (2 kolom × 4 baris), Hemat Tinta
  // =========================================================================
  const marginX = 10;
  const marginY = 10;
  const gapX = 6;
  const gapY = 6;
  const cardW = (210 - marginX * 2 - gapX) / 2; // 92mm
  const cardH = (297 - marginY * 2 - gapY * 3) / 4; // 64.75mm
  const cleanBase = appBaseUrl.replace(/\/$/, '');
  const shortPortalUrl = formatShortPortalDisplayUrl(cleanBase);
  const scheduleBrief = formatScheduleRange(electionStartDate, electionEndDate);

  const hasSecondary = Boolean(secondaryLogo) && cardLogoLayout !== 'inst_left_only';

  for (let i = 0; i < voters.length; i += 1) {
    const idxOnPage = i % 8;
    if (i > 0 && idxOnPage === 0) {
      doc.addPage();
    }
    if (idxOnPage === 0) {
      drawCutGuidesForPage(doc, marginX, marginY, cardW, cardH, gapX, gapY);
    }

    const col = idxOnPage % 2;
    const row = Math.floor(idxOnPage / 2);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + row * (cardH + gapY);
    const v = voters[i];

    // Border luar kartu (hemat tinta, tegas)
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(51, 65, 85);
    doc.setLineWidth(0.45);
    doc.roundedRect(x, y, cardW, cardH, 2, 2, 'FD');

    // KOP Mini Kartu (latar abu-abu sangat muda, garis bawah tegas)
    const headerH = 12.2;
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(x + 0.25, y + 0.25, cardW - 0.5, headerH, 1.8, 1.8, 'F');
    doc.rect(x + 0.25, y + headerH - 2, cardW - 0.5, 2, 'F');
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.45);
    doc.line(x, y + headerH, x + cardW, y + headerH);

    // Logo Kiri / Kanan sesuai cardLogoLayout
    const logoSize = 8.4;
    const logoY = y + (headerH - logoSize) / 2;
    const leftLogoX = x + 2.4;
    const rightLogoX = x + cardW - 2.4 - logoSize;

    const drawInstLogoAt = (lx: number) => {
      if (institutionLogo) {
        drawPdfImageContain(doc, institutionLogo, lx, logoY, logoSize, logoSize);
      } else {
        drawInstitutionInitialsBadge(
          doc,
          institution.name,
          institution.shortName,
          lx,
          logoY,
          logoSize,
          logoSize
        );
      }
    };

    const drawSecLogoAt = (lx: number) => {
      if (secondaryLogo) {
        drawPdfImageContain(doc, secondaryLogo, lx, logoY, logoSize, logoSize);
      }
    };

    let headerCenterX = x + cardW / 2;
    let headerTextMaxW = cardW - 14;

    if (hasSecondary) {
      if (cardLogoLayout === 'sec_left_inst_right') {
        drawSecLogoAt(leftLogoX);
        drawInstLogoAt(rightLogoX);
      } else {
        drawInstLogoAt(leftLogoX);
        drawSecLogoAt(rightLogoX);
      }
      headerCenterX = x + cardW / 2;
      headerTextMaxW = cardW - logoSize * 2 - 8;
    } else {
      drawInstLogoAt(leftLogoX);
      headerCenterX = x + logoSize + 3 + (cardW - logoSize - 5.5) / 2;
      headerTextMaxW = cardW - logoSize - 7;
    }

    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.text('KARTU PEMILIH eVOTING', headerCenterX, y + 5.1, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(51, 65, 85);
    const instLine = (doc.splitTextToSize(institution.name.toUpperCase(), headerTextMaxW) as string[])[0] || institution.name;
    doc.text(instLine, headerCenterX, y + 9.4, { align: 'center' });

    // Judul Pemilihan & Jadwal Ringkas
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    const titleLines = doc.splitTextToSize(electionTitle, cardW - 6) as string[];
    doc.text(titleLines[0] || electionTitle, x + 3, y + 16.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.8);
    doc.setTextColor(71, 85, 105);
    const schedLine = (doc.splitTextToSize(`Jadwal: ${scheduleBrief}`, cardW - 6) as string[])[0] || '';
    doc.text(schedLine, x + 3, y + 19.6);

    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(x + 3, y + 21.1, x + cardW - 3, y + 21.1);

    // Info Pemilih (sisi kiri)
    const infoX = x + 3;
    const qrSize = 21;
    const infoW = cardW - qrSize - 9;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.8);
    doc.setTextColor(100, 116, 139);
    doc.text('NAMA PEMILIH', infoX, y + 24.8);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    const nameLines = doc.splitTextToSize(v.name, infoW) as string[];
    doc.text(nameLines[0] || v.name, infoX, y + 28.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.8);
    doc.setTextColor(100, 116, 139);
    doc.text('KELAS / UNIT', infoX, y + 32.6);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(15, 23, 42);
    const clsLines = doc.splitTextToSize(v.className || '-', infoW) as string[];
    doc.text(clsLines[0] || '-', infoX, y + 36);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.8);
    doc.setTextColor(100, 116, 139);
    doc.text('ID PEMILIH', infoX, y + 40.2);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(v.identifier.slice(0, 26), infoX, y + 43.6);

    // Kotak PIN (Outline tegas, latar sangat muda, font Courier berjarak)
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.4);
    doc.roundedRect(infoX, y + 45.8, infoW - 1, 11.4, 1.3, 1.3, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.6);
    doc.setTextColor(51, 65, 85);
    doc.text('PIN BILIK SUARA (RAHASIA)', infoX + 2.2, y + 49.4);

    doc.setFont('courier', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(15, 23, 42);
    doc.text(v.pin.split('').join(' '), infoX + 2.2, y + 55.2);

    // QR Code di kanan (hanya pre-fill ID, tanpa PIN)
    const loginUrl = `${cleanBase}/evoting?id=${encodeURIComponent(v.identifier)}`;
    const qrDataUrl = await QRCode.toDataURL(loginUrl, {
      margin: 1,
      width: 140,
      errorCorrectionLevel: 'M',
    });
    const qrX = x + cardW - qrSize - 3;
    const qrY = y + 23.2;

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.roundedRect(qrX - 0.8, qrY - 0.8, qrSize + 1.6, qrSize + 1.6, 1.2, 1.2, 'S');
    doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.setTextColor(15, 23, 42);
    doc.text('Scan untuk Login', qrX + qrSize / 2, qrY + qrSize + 3.4, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.1);
    doc.setTextColor(71, 85, 105);
    const shortUrlLine =
      (doc.splitTextToSize(shortPortalUrl, qrSize + 4) as string[])[0] || shortPortalUrl;
    doc.text(shortUrlLine, qrX + qrSize / 2, qrY + qrSize + 6.4, { align: 'center' });

    // 1 baris panduan singkat di bagian bawah kartu
    const footerLineY = y + cardH - 5;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.line(x + 3, footerLineY, x + cardW - 3, footerLineY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.4);
    doc.setTextColor(71, 85, 105);
    doc.text(
      '1. Scan QR / buka link   •   2. Masukkan ID & PIN   •   3. Pilih Kandidat',
      x + cardW / 2,
      y + cardH - 1.9,
      { align: 'center' }
    );
  }

  return Buffer.from(doc.output('arraybuffer'));
}
