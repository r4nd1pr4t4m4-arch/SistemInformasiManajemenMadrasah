import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import type { BukuTamuVisit } from './types';

export interface InstitutionHeaderInfo {
  name?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  principalName?: string | null;
  principalNip?: string | null;
  city?: string | null;
}

function formatWibShort(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function formatStatusLabel(status: string): string {
  switch (status) {
    case 'MENUNGGU_VERIFIKASI':
      return 'Menunggu Verifikasi';
    case 'SEDANG_BERKUNJUNG':
      return 'Sedang Berkunjung';
    case 'SELESAI':
      return 'Selesai';
    case 'DITOLAK':
      return 'Ditolak';
    default:
      return status;
  }
}

async function fetchSignatureDataUrl(visitId: string): Promise<string | null> {
  try {
    const res = await fetch(`/api/layanan/buku-tamu/ttd/${encodeURIComponent(visitId)}`, {
      credentials: 'include',
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function exportBukuTamuPdf(params: {
  visits: BukuTamuVisit[];
  institution: InstitutionHeaderInfo;
  periodLabel: string;
}): Promise<void> {
  const { visits, institution, periodLabel } = params;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();

  // Muat gambar TTD privat secara paralel (batasi 120 baris pertama yang punya TTD agar tetap cepat)
  const signatureMap = new Map<string, string>();
  const withSig = visits.filter((v) => Boolean(v.signature_r2_key)).slice(0, 120);
  await Promise.all(
    withSig.map(async (v) => {
      const dataUrl = await fetchSignatureDataUrl(v.id);
      if (dataUrl) signatureMap.set(v.id, dataUrl);
    })
  );

  // Kop Madrasah
  const instName = (institution.name || 'MADRASAH / LEMBAGA PENDIDIKAN').toUpperCase();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(instName, pageWidth / 2, 14, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  const subLine = [institution.address, institution.phone ? `Telp. ${institution.phone}` : null, institution.website]
    .filter(Boolean)
    .join(' | ');
  if (subLine) {
    doc.text(subLine, pageWidth / 2, 19.5, { align: 'center' });
  }
  doc.setLineWidth(0.7);
  doc.line(14, 22.5, pageWidth - 14, 22.5);
  doc.setLineWidth(0.2);
  doc.line(14, 23.4, pageWidth - 14, 23.4);

  // Judul Laporan
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('BUKU TAMU DIGITAL', pageWidth / 2, 30, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const totalPeople = visits.reduce((s, v) => s + Math.max(1, Number(v.total_guests) || 1), 0);
  doc.text(
    `Periode: ${periodLabel}  •  Total: ${visits.length} Kunjungan (${totalPeople} Orang)`,
    pageWidth / 2,
    35.2,
    { align: 'center' }
  );

  const tableBody = visits.map((v, idx) => {
    const memberLines =
      v.visit_type === 'ROMBONGAN' && v.members && v.members.length > 0
        ? '\nAnggota:\n' +
          v.members
            .map((m, mi) => {
              const extra = [
                m.role_or_note,
                !m.same_institution_as_leader && m.institution_name ? m.institution_name : null,
              ]
                .filter(Boolean)
                .join(' - ');
              return `${mi + 1}. ${m.full_name}${extra ? ` (${extra})` : ''}`;
            })
            .join('\n')
        : '';

    const guestLabel =
      v.visit_type === 'ROMBONGAN'
        ? `${v.guest_name}\n[Rombongan: ${v.total_guests} orang]${memberLines}`
        : v.guest_name;

    const targetLabel = [
      v.unit_name_snapshot,
      v.target_gtk_name_snapshot ? `GTK: ${v.target_gtk_name_snapshot}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    const timeLabel = `Masuk: ${formatWibShort(v.verified_at || v.submitted_at)}\nKeluar: ${formatWibShort(v.checked_out_at)}`;

    return [
      String(idx + 1),
      `${v.visit_date}\n${v.visit_code}`,
      guestLabel,
      `${v.institution_name}\n(${v.category_name_snapshot})\nHP: ${v.phone_number}`,
      targetLabel,
      v.purpose,
      `${formatStatusLabel(v.status)}\n${timeLabel}`,
      '', // Kolom TTD dirender di didDrawCell
    ];
  });

  autoTable(doc, {
    startY: 39,
    head: [
      [
        'No',
        'Tanggal & Kode',
        'Nama Tamu / Rombongan',
        'Asal Instansi & Kontak',
        'Pihak Ditemui',
        'Keperluan',
        'Status & Waktu',
        'Tanda Tangan',
      ],
    ],
    body: tableBody,
    theme: 'grid',
    styles: {
      fontSize: 7.5,
      cellPadding: 2,
      valign: 'top',
      overflow: 'linebreak',
      minCellHeight: 15,
    },
    headStyles: {
      fillColor: [16, 122, 87],
      textColor: 255,
      fontStyle: 'bold',
      halign: 'center',
    },
    columnStyles: {
      0: { cellWidth: 9, halign: 'center' },
      1: { cellWidth: 25 },
      2: { cellWidth: 46 },
      3: { cellWidth: 42 },
      4: { cellWidth: 34 },
      5: { cellWidth: 44 },
      6: { cellWidth: 39 },
      7: { cellWidth: 30, halign: 'center', valign: 'middle' },
    },
    didDrawCell: (data) => {
      if (data.section === 'body' && data.column.index === 7) {
        const visit = visits[data.row.index];
        if (!visit) return;
        const sigDataUrl = signatureMap.get(visit.id);
        if (sigDataUrl) {
          try {
            const pad = 1.5;
            const imgW = Math.min(26, data.cell.width - pad * 2);
            const imgH = Math.min(12, data.cell.height - pad * 2);
            const x = data.cell.x + (data.cell.width - imgW) / 2;
            const y = data.cell.y + (data.cell.height - imgH) / 2;
            doc.addImage(sigDataUrl, 'PNG', x, y, imgW, imgH);
          } catch {
            // Abaikan jika gambar korup
          }
        } else {
          doc.setFontSize(6.5);
          doc.setTextColor(120);
          doc.text(
            visit.source === 'MANUAL' ? '(Input Manual)' : '-',
            data.cell.x + data.cell.width / 2,
            data.cell.y + data.cell.height / 2,
            { align: 'center' }
          );
          doc.setTextColor(0);
        }
      }
    },
  });

  // Blok Pengesahan "Mengetahui, Kepala Madrasah"
  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 160;
  const pageHeight = doc.internal.pageSize.getHeight();
  let signY = finalY + 10;
  if (signY + 34 > pageHeight - 10) {
    doc.addPage();
    signY = 22;
  }

  const todayId = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  const rightX = pageWidth - 65;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(`${institution.city ? `${institution.city}, ` : ''}${todayId}`, rightX, signY, {
    align: 'center',
  });
  doc.text('Mengetahui,', rightX, signY + 5, { align: 'center' });
  doc.text('Kepala Madrasah', rightX, signY + 10, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.text(institution.principalName || '____________________________', rightX, signY + 29, {
    align: 'center',
  });
  if (institution.principalNip) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`NIP. ${institution.principalNip}`, rightX, signY + 33.5, { align: 'center' });
  }

  doc.save(`buku-tamu-${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function exportBukuTamuExcel(visits: BukuTamuVisit[]): void {
  const rows = visits.map((v, idx) => {
    const anggotaText =
      v.visit_type === 'ROMBONGAN' && v.members && v.members.length > 0
        ? v.members
            .map((m, mi) => {
              const parts = [
                m.role_or_note,
                !m.same_institution_as_leader && m.institution_name ? m.institution_name : null,
                m.phone_number ? `HP: ${m.phone_number}` : null,
              ].filter(Boolean);
              return `${mi + 1}. ${m.full_name}${parts.length > 0 ? ` (${parts.join(' | ')})` : ''}`;
            })
            .join('; ')
        : '-';

    return {
      No: idx + 1,
      'Kode Kunjungan': v.visit_code,
      Tanggal: v.visit_date,
      Tipe: v.visit_type,
      Sumber: v.source,
      'Nama Tamu / Ketua': v.guest_name,
      'Jumlah Orang': v.total_guests,
      'Anggota Rombongan': anggotaText,
      'Asal Instansi': v.institution_name,
      'No. HP/WA': v.phone_number,
      Kategori: v.category_name_snapshot,
      'Unit Tujuan': v.unit_name_snapshot,
      'GTK Ditemui': v.target_gtk_name_snapshot || '-',
      Keperluan: v.purpose,
      Status: formatStatusLabel(v.status),
      'Waktu Submit (WIB)': formatWibShort(v.submitted_at),
      'Waktu Verifikasi (WIB)': formatWibShort(v.verified_at),
      Verifikator: v.verified_by_name || '-',
      'Waktu Check-Out (WIB)': formatWibShort(v.checked_out_at),
      'Rating (1-5)': v.rating ?? '-',
      'Kesan / Pesan': v.feedback_text || '-',
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Buku Tamu');
  XLSX.writeFile(wb, `buku-tamu-${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export async function exportBukuTamuQrPosterPdf(params: {
  institution: InstitutionHeaderInfo;
  publicUrl: string;
}): Promise<void> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const w = doc.internal.pageSize.getWidth();
  const qrDataUrl = await QRCode.toDataURL(params.publicUrl, {
    width: 640,
    margin: 2,
    color: { dark: '#064e3b', light: '#ffffff' },
  });

  // Frame
  doc.setDrawColor(16, 122, 87);
  doc.setLineWidth(1.2);
  doc.roundedRect(12, 12, w - 24, 273, 6, 6);

  // Header
  doc.setFillColor(16, 122, 87);
  doc.roundedRect(12, 12, w - 24, 42, 6, 6, 'F');
  doc.setTextColor(255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text((params.institution.name || 'MADRASAH').toUpperCase(), w / 2, 26, { align: 'center' });
  doc.setFontSize(22);
  doc.text('BUKU TAMU DIGITAL', w / 2, 39, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('Layanan Penerimaan Tamu Resmi', w / 2, 47, { align: 'center' });

  // QR Box
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Pindai (Scan) QR Code di Bawah Ini Menggunakan Kamera HP Anda', w / 2, 70, {
    align: 'center',
  });

  const qrSize = 104;
  doc.addImage(qrDataUrl, 'PNG', (w - qrSize) / 2, 78, qrSize, qrSize);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(params.publicUrl, w / 2, 190, { align: 'center' });

  // 3-Step Guide
  doc.setFillColor(240, 253, 244);
  doc.roundedRect(24, 200, w - 48, 66, 4, 4, 'F');
  doc.setTextColor(6, 78, 59);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Panduan Singkat Pengisian Buku Tamu (3 Langkah)', w / 2, 211, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(30, 41, 59);
  const steps = [
    '1. Pindai QR Code di atas, lalu isi data diri/rombongan, tujuan, dan bubuhkan tanda tangan digital.',
    '2. Tunjukkan Kode Kunjungan yang muncul kepada Guru Piket untuk proses verifikasi kehadiran.',
    '3. Setelah selesai berkunjung, klik "Check-Out" pada halaman cek status atau lapor ke Guru Piket.',
  ];
  let sy = 223;
  for (const st of steps) {
    const wrapped = doc.splitTextToSize(st, w - 62);
    doc.text(wrapped, 31, sy);
    sy += wrapped.length * 6 + 4;
  }

  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    params.institution.address || 'Terima kasih atas kunjungan Anda.',
    w / 2,
    278,
    { align: 'center' }
  );

  doc.save('poster-qr-buku-tamu.pdf');
}
