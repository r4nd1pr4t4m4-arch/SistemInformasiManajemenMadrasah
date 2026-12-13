import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import QRCode from 'qrcode';
import type { EvotingElectionResultSummary } from '@/lib/evoting/types';
import type { EvotingInstitutionInfo } from '@/lib/evoting/config';
import {
  drawOfficialEvotingKop,
  type LoadedServerPdfImage,
} from '@/lib/evoting/pdf-image-helper';

export interface BapSignerInfo {
  ketuaPanitiaName: string;
  pembinaName: string;
  headmasterName: string;
  headmasterNip?: string;
}

export async function generateBapPdfBuffer(params: {
  summary: EvotingElectionResultSummary;
  institution?: EvotingInstitutionInfo;
  institutionLogo?: LoadedServerPdfImage | null;
  kopTopLines?: string;
  institutionName?: string;
  institutionAddress?: string;
  letterNumber: string;
  verificationCode: string;
  verificationUrl: string;
  signers: BapSignerInfo;
}): Promise<Buffer> {
  const {
    summary,
    institution,
    institutionLogo = null,
    kopTopLines = '',
    institutionName,
    institutionAddress,
    letterNumber,
    verificationCode,
    verificationUrl,
    signers,
  } = params;

  const resolvedInstitution: EvotingInstitutionInfo = institution ?? {
    name: institutionName || 'Madrasah',
    shortName: '',
    logoUrl: null,
    address: institutionAddress || '',
    phone: '',
    email: '',
    websiteUrl: '',
    nsm: '',
    npsn: '',
    headmasterName: signers.headmasterName || '',
    headmasterNip: signers.headmasterNip || '',
    headTitleLabel: 'Kepala Madrasah',
  };

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const contentW = pageW - marginX * 2;
  const usePoints = summary.election.useClassPoints;

  // 1. KOP Resmi Instansi (1 Logo Instansi + Teks Baris Atas KOP opsional, Hemat Tinta)
  let y = drawOfficialEvotingKop(doc, {
    institution: resolvedInstitution,
    institutionLogo,
    kopTopLines,
    marginX,
  });

  // 2. Judul Berita Acara
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('BERITA ACARA HASIL PEMILIHAN ELEKTRONIK (eVOTING)', pageW / 2, y, {
    align: 'center',
  });

  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(51, 65, 85);
  doc.text(`Nomor: ${letterNumber || '-'}`, pageW / 2, y, { align: 'center' });

  // 3. Informasi Pelaksanaan
  const startFmt = new Date(summary.election.startDate).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
  });
  const endFmt = new Date(summary.election.endDate).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
  });

  y += 7;
  doc.setFontSize(9.2);
  doc.setTextColor(15, 23, 42);
  const intro = `Pada hari ini telah dilaksanakan rekapitulasi resmi hasil pemungutan suara elektronik untuk kegiatan "${summary.election.title}" yang berlangsung pada ${startFmt} WIB sampai dengan ${endFmt} WIB dengan rincian sebagai berikut:`;
  const introLines = doc.splitTextToSize(intro, contentW) as string[];
  doc.text(introLines, marginX, y);

  y += introLines.length * 4.5 + 2.5;

  const inkTableHeadStyles = {
    fillColor: [241, 245, 249] as [number, number, number],
    textColor: [15, 23, 42] as [number, number, number],
    fontStyle: 'bold' as const,
    lineColor: [71, 85, 105] as [number, number, number],
    lineWidth: 0.3,
  };

  const inkTableBaseStyles = {
    font: 'helvetica' as const,
    textColor: [15, 23, 42] as [number, number, number],
    lineColor: [148, 163, 184] as [number, number, number],
    lineWidth: 0.2,
  };

  // Tabel 1: Ringkasan Partisipasi
  const statBody: string[][] = [
    ['Total Pemilih Terdaftar (DPT)', String(summary.stats.totalVoters)],
    ['Pemilih Menggunakan Hak Suara', `${summary.stats.votedCount} (${summary.stats.participationRate}%)`],
    ['Pemilih Tidak Menggunakan Hak Suara', String(summary.stats.notVotedCount)],
    ['Total Suara Sah Masuk', String(summary.stats.totalVotes)],
  ];
  if (usePoints) {
    statBody.push(['Sistem Penghitungan', 'Bobot Poin per Kelas / Unit (Aktif)']);
    statBody.push(['Total Poin Terkumpul', String(summary.stats.totalPoints)]);
  } else {
    statBody.push(['Sistem Penghitungan', 'Standar (1 Pemilih = 1 Suara)']);
  }

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 18 },
    head: [['Ringkasan Partisipasi Pemilih', 'Jumlah']],
    body: statBody,
    theme: 'grid',
    styles: { ...inkTableBaseStyles, fontSize: 8.8, cellPadding: 2.2 },
    headStyles: inkTableHeadStyles,
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 1: { halign: 'right', fontStyle: 'bold', cellWidth: 55 } },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 35) + 6;

  // Tabel 2: Perolehan Suara / Poin Kandidat
  const candHead = usePoints
    ? [['Peringkat', 'No. Urut', 'Nama Kandidat / Paslon', 'Suara', '% Suara', 'Total Poin', '% Poin']]
    : [['Peringkat', 'No. Urut', 'Nama Kandidat / Paslon', 'Jumlah Suara', 'Persentase']];

  const candBody = summary.candidates.map((c) => {
    const label = c.isEmptyBox
      ? `${c.name} (Kotak Kosong)`
      : c.pairName
        ? `${c.name} & ${c.pairName}`
        : c.name;
    if (usePoints) {
      return [
        `#${c.rank}`,
        String(c.orderNumber),
        label,
        String(c.voteCount),
        `${c.votePercentage}%`,
        String(c.pointTotal),
        `${c.pointPercentage}%`,
      ];
    }
    return [`#${c.rank}`, String(c.orderNumber), label, String(c.voteCount), `${c.votePercentage}%`];
  });

  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX, bottom: 18 },
    showHead: 'everyPage',
    head: candHead,
    body: candBody,
    theme: 'grid',
    styles: { ...inkTableBaseStyles, fontSize: 8.6, cellPadding: 2.3 },
    headStyles: inkTableHeadStyles,
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { halign: 'center', cellWidth: 18 },
      1: { halign: 'center', cellWidth: 18 },
    },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 30) + 6;

  // Jika sistem bobot poin aktif, tampilkan rincian bobot poin per kelas/unit
  if (usePoints && summary.classBreakdown.length > 0) {
    if (y > 240) {
      doc.addPage();
      y = 20;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text('Rincian Bobot Poin & Partisipasi per Kelas / Unit:', marginX, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX, bottom: 18 },
      showHead: 'everyPage',
      head: [['Kelas / Unit', 'Pemilih', 'Memilih', 'Partisipasi', 'Bobot Poin/Suara', 'Total Poin']],
      body: summary.classBreakdown.map((cls) => [
        cls.className,
        String(cls.totalVoters),
        String(cls.votedCount),
        `${cls.participationRate}%`,
        `${cls.pointWeight} poin`,
        String(cls.totalPoints),
      ]),
      theme: 'grid',
      styles: { ...inkTableBaseStyles, fontSize: 8.1, cellPadding: 2 },
      headStyles: inkTableHeadStyles,
      alternateRowStyles: { fillColor: [248, 250, 252] },
    });

    y = ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 25) + 6;
  }

  // Penetapan Pemenang / Seri
  if (y > 225) {
    doc.addPage();
    y = 20;
  }

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(71, 85, 105);
  doc.setLineWidth(0.35);
  doc.roundedRect(marginX, y, contentW, 18, 1.8, 1.8, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(15, 23, 42);
  doc.text('PENETAPAN HASIL:', marginX + 4, y + 6.3);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);

  let conclusion = 'Belum ada suara masuk pada pemilihan ini.';
  if (summary.isTie && summary.tiedCandidates.length > 0) {
    const names = summary.tiedCandidates.map((c) => `No. ${c.orderNumber} ${c.name}`).join(', ');
    conclusion = `Hasil perolehan suara SERI antara: ${names}.`;
  } else if (summary.winner) {
    const w = summary.winner;
    const wName = w.pairName ? `${w.name} & ${w.pairName}` : w.name;
    const metric = usePoints
      ? `${w.pointTotal} poin (${w.pointPercentage}%) / ${w.voteCount} suara`
      : `${w.voteCount} suara (${w.votePercentage}%)`;
    conclusion = `Perolehan tertinggi diraih oleh No. Urut ${w.orderNumber} — ${wName} dengan ${metric}.`;
  }
  doc.text(doc.splitTextToSize(conclusion, contentW - 8), marginX + 4, y + 11.8);

  y += 25;
  if (y > 225) {
    doc.addPage();
    y = 22;
  }

  // Kolom Tanda Tangan + QR Verifikasi
  const qrDataUrl = await QRCode.toDataURL(verificationUrl, {
    margin: 1,
    width: 160,
    errorCorrectionLevel: 'M',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);

  // Kiri: Ketua Panitia
  doc.text('Ketua Panitia Pemilihan,', 42, y, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.text(signers.ketuaPanitiaName || '__________________________', 42, y + 22, {
    align: 'center',
  });

  // Tengah: Pembina OSIM / Penanggung Jawab
  doc.setFont('helvetica', 'normal');
  doc.text('Pembina / Penanggung Jawab,', 105, y, { align: 'center' });
  doc.setFont('helvetica', 'bold');
  doc.text(signers.pembinaName || '__________________________', 105, y + 22, { align: 'center' });

  // Kanan: Kepala Madrasah
  doc.setFont('helvetica', 'normal');
  doc.text(`Mengetahui, ${resolvedInstitution.headTitleLabel || 'Kepala Madrasah'},`, 168, y, {
    align: 'center',
  });
  doc.setFont('helvetica', 'bold');
  doc.text(signers.headmasterName || '__________________________', 168, y + 22, {
    align: 'center',
  });
  if (signers.headmasterNip) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`NIP. ${signers.headmasterNip}`, 168, y + 26, { align: 'center' });
  }

  // Blok QR Verifikasi di bawah
  let qrY = y + 32;
  if (qrY + 24 > 280) {
    doc.addPage();
    qrY = 20;
  }
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.line(marginX, qrY - 2, pageW - marginX, qrY - 2);
  doc.addImage(qrDataUrl, 'PNG', marginX, qrY, 21, 21);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text('VERIFIKASI KEASLIAN DOKUMEN', marginX + 24, qrY + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Kode Verifikasi: ${verificationCode}`, marginX + 24, qrY + 9.8);
  doc.text(
    'Pindai QR Code untuk memverifikasi keaslian Berita Acara ini secara daring.',
    marginX + 24,
    qrY + 14.3
  );
  const printedAt = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
  doc.text(`Dicetak: ${printedAt} WIB`, marginX + 24, qrY + 18.8);

  // Footer nomor halaman di setiap halaman
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.2);
    doc.line(marginX, 285, pageW - marginX, 285);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(`Berita Acara eVoting • ${summary.election.title.slice(0, 60)}`, marginX, 289.2);
    doc.text(`Halaman ${p} dari ${totalPages}`, pageW - marginX, 289.2, { align: 'right' });
  }

  return Buffer.from(doc.output('arraybuffer'));
}
