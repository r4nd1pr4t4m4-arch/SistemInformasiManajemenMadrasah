import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export type AttendancePdfMode = 'SIGNATURE_FORM' | 'LIVE_RECAP';

export interface AttendanceRoomStudent {
  full_name: string;
  nis?: string | null;
  classroom_name: string;
  participant_number?: string | null;
  username?: string | null;
  exam_room_name?: string | null;
  seat_number?: string | null;
  // Khusus mode LIVE_RECAP
  monitor_status?: 'BELUM_LOGIN' | 'LOGIN' | 'MENGERJAKAN' | 'SELESAI' | 'CURANG' | null;
  answered_count?: number;
  total_questions?: number;
  last_login_at?: string | null;
}

export interface AttendancePdfMeta {
  mode: AttendancePdfMode;
  institutionName: string;
  institutionAddress?: string | null;
  headTitleLabel?: string | null;
  headmasterName?: string | null;
  examPeriodName?: string | null;
  examTitle?: string | null;
  subjectName?: string | null;
  examDateLabel?: string | null;
  academicYear?: string | null;
  selectedRoomName?: string | null; // null/empty = semua ruang
}

function formatMonitorStatusLabel(status: AttendanceRoomStudent['monitor_status']): string {
  switch (status) {
    case 'SELESAI':
      return 'HADIR (Selesai)';
    case 'MENGERJAKAN':
      return 'HADIR (Mengerjakan)';
    case 'LOGIN':
      return 'HADIR (Login)';
    case 'CURANG':
      return 'TERKUNCI / CURANG';
    default:
      return 'BELUM HADIR';
  }
}

function isPresentStatus(status: AttendanceRoomStudent['monitor_status']): boolean {
  return status === 'SELESAI' || status === 'MENGERJAKAN' || status === 'LOGIN' || status === 'CURANG';
}

/**
 * Menghasilkan PDF Daftar Hadir / Absensi Peserta Ujian per Ruang Ujian.
 * - Mendukung 2 mode: SIGNATURE_FORM (TTD fisik zig-zag) & LIVE_RECAP (status otomatis CBT).
 * - Setiap ruang dimulai di halaman baru dalam 1 file PDF multi-halaman.
 */
export function generateCbtRoomAttendancePdf(
  students: AttendanceRoomStudent[],
  meta: AttendancePdfMeta
): number {
  const grouped = new Map<string, AttendanceRoomStudent[]>();

  for (const st of students) {
    const roomLabel = (st.exam_room_name || '').trim() || 'Belum Ditempatkan ke Ruang';
    if (meta.selectedRoomName && roomLabel !== meta.selectedRoomName) {
      continue;
    }
    const list = grouped.get(roomLabel) || [];
    list.push(st);
    grouped.set(roomLabel, list);
  }

  const roomEntries = Array.from(grouped.entries()).sort(([a], [b]) =>
    a.localeCompare(b, 'id', { numeric: true })
  );

  if (roomEntries.length === 0) {
    return 0;
  }

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const marginX = 14;

  roomEntries.forEach(([roomName, roomStudents], roomIndex) => {
    if (roomIndex > 0) {
      doc.addPage();
    }

    // Urutkan peserta berdasarkan nomor kursi (jika ada), lalu nama
    const sorted = [...roomStudents].sort((a, b) => {
      const seatA = (a.seat_number || '').trim();
      const seatB = (b.seat_number || '').trim();
      if (seatA && seatB) {
        const cmp = seatA.localeCompare(seatB, 'id', { numeric: true });
        if (cmp !== 0) return cmp;
      } else if (seatA) {
        return -1;
      } else if (seatB) {
        return 1;
      }
      return a.full_name.localeCompare(b.full_name, 'id');
    });

    // Kop Lembaga
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(meta.institutionName ? meta.institutionName.toUpperCase() : 'SiM-M MADRASAH / SEKOLAH', pageW / 2, 14, {
      align: 'center',
    });

    if (meta.institutionAddress) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(meta.institutionAddress.slice(0, 95), pageW / 2, 19, { align: 'center' });
    }

    doc.setDrawColor(15, 118, 110);
    doc.setLineWidth(0.7);
    doc.line(marginX, 22, pageW - marginX, 22);
    doc.setLineWidth(0.2);
    doc.line(marginX, 23.2, pageW - marginX, 23.2);

    // Judul Dokumen
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    const titleText =
      meta.mode === 'LIVE_RECAP'
        ? 'REKAP KEHADIRAN LIVE PESERTA UJIAN CBT'
        : 'DAFTAR HADIR PESERTA UJIAN CBT';
    doc.text(titleText, pageW / 2, 29, { align: 'center' });

    // Metadata 2 Kolom
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    const leftMeta: Array<[string, string]> = [
      ['Ruang Ujian', roomName],
      ['Periode / Ujian', meta.examTitle || meta.examPeriodName || 'Ujian Berbasis Komputer'],
      ['Mata Pelajaran', meta.subjectName || '..............................................'],
    ];
    const rightMeta: Array<[string, string]> = [
      ['Tahun Ajaran', meta.academicYear || '-'],
      ['Hari / Tanggal', meta.examDateLabel || '..............................................'],
      ['Jumlah Peserta', `${sorted.length} siswa`],
    ];

    let metaY = 35.5;
    for (let i = 0; i < leftMeta.length; i += 1) {
      doc.setFont('helvetica', 'normal');
      doc.text(leftMeta[i][0], marginX, metaY);
      doc.text(':', marginX + 25, metaY);
      doc.setFont('helvetica', 'bold');
      doc.text(leftMeta[i][1].slice(0, 38), marginX + 27.5, metaY);

      doc.setFont('helvetica', 'normal');
      doc.text(rightMeta[i][0], 116, metaY);
      doc.text(':', 141, metaY);
      doc.setFont('helvetica', 'bold');
      doc.text(rightMeta[i][1].slice(0, 34), 143.5, metaY);
      metaY += 4.8;
    }

    // Tabel Absensi
    if (meta.mode === 'SIGNATURE_FORM') {
      autoTable(doc, {
        startY: metaY + 2,
        margin: { left: marginX, right: marginX },
        head: [['No', 'No. Peserta / User', 'Nama Peserta', 'Kelas', 'Kursi', 'Tanda Tangan', 'Ket.']],
        body: sorted.map((st, idx) => {
          const num = idx + 1;
          const sigCell = num % 2 === 1 ? `${num}. ....................` : `            ${num}. ....................`;
          return [
            String(num),
            st.participant_number || st.username || st.nis || '-',
            st.full_name,
            st.classroom_name,
            st.seat_number || '-',
            sigCell,
            '',
          ];
        }),
        styles: {
          fontSize: 8,
          cellPadding: 2.3,
          lineColor: [203, 213, 225],
          lineWidth: 0.2,
          textColor: [15, 23, 42],
        },
        headStyles: {
          fillColor: [6, 95, 70],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          halign: 'center',
        },
        columnStyles: {
          0: { halign: 'center', cellWidth: 9 },
          1: { cellWidth: 28, font: 'courier' },
          2: { cellWidth: 50 },
          3: { halign: 'center', cellWidth: 18 },
          4: { halign: 'center', cellWidth: 14 },
          5: { cellWidth: 46 },
          6: { cellWidth: 17 },
        },
      });
    } else {
      autoTable(doc, {
        startY: metaY + 2,
        margin: { left: marginX, right: marginX },
        head: [['No', 'Username', 'Nama Peserta', 'Kelas', 'Kursi', 'Status Kehadiran CBT', 'Progres']],
        body: sorted.map((st, idx) => [
          String(idx + 1),
          st.username || st.participant_number || st.nis || '-',
          st.full_name,
          st.classroom_name,
          st.seat_number || '-',
          formatMonitorStatusLabel(st.monitor_status),
          st.total_questions ? `${st.answered_count ?? 0}/${st.total_questions}` : '-',
        ]),
        styles: {
          fontSize: 8,
          cellPadding: 2.2,
          lineColor: [203, 213, 225],
          lineWidth: 0.2,
          textColor: [15, 23, 42],
        },
        headStyles: {
          fillColor: [6, 95, 70],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          halign: 'center',
        },
        columnStyles: {
          0: { halign: 'center', cellWidth: 9 },
          1: { cellWidth: 26, font: 'courier' },
          2: { cellWidth: 54 },
          3: { halign: 'center', cellWidth: 18 },
          4: { halign: 'center', cellWidth: 14 },
          5: { cellWidth: 41 },
          6: { halign: 'center', cellWidth: 20 },
        },
      });
    }

    // Ringkasan & Blok Tanda Tangan
    const finalY =
      ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 220) + 7;
    const footerY = finalY > 245 ? (doc.addPage(), 20) : finalY;

    const presentCount =
      meta.mode === 'LIVE_RECAP'
        ? sorted.filter((s) => isPresentStatus(s.monitor_status)).length
        : null;
    const absentCount = presentCount !== null ? sorted.length - presentCount : null;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`Jumlah Peserta Seharusnya : ${sorted.length} orang`, marginX, footerY);
    doc.text(
      `Jumlah Peserta Hadir      : ${presentCount !== null ? `${presentCount} orang` : '.......... orang'}`,
      marginX,
      footerY + 5
    );
    doc.text(
      `Jumlah Tidak Hadir        : ${absentCount !== null ? `${absentCount} orang` : '.......... orang'}`,
      marginX,
      footerY + 10
    );

    const signY = footerY + 18;
    doc.text('Mengetahui,', marginX, signY);
    doc.text(`${meta.headTitleLabel || 'Kepala Madrasah / Sekolah'},`, marginX, signY + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.text(meta.headmasterName || '..............................................', marginX, signY + 21);

    doc.setFont('helvetica', 'normal');
    doc.text('Pengawas Ruang Ujian,', 135, signY + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.text('..............................................', 135, signY + 21);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('NIP. ........................................', 135, signY + 25.5);
  });

  const slugMode = meta.mode === 'LIVE_RECAP' ? 'rekap-kehadiran-live' : 'daftar-hadir';
  const slugRoom = meta.selectedRoomName
    ? meta.selectedRoomName.toLowerCase().replace(/[^a-z0-9]+/g, '-')
    : 'semua-ruang';
  const safeDate = new Date().toISOString().slice(0, 10);
  doc.save(`absensi-cbt-${slugMode}-${slugRoom}-${safeDate}.pdf`);

  return roomEntries.length;
}
