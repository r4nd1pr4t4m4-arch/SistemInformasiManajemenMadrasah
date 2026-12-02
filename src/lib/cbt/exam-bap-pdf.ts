import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

export interface BapMonitorRow {
  full_name: string;
  nis?: string | null;
  classroom_name: string;
  exam_room_name?: string | null;
  seat_number?: string | null;
  monitor_status: 'BELUM_LOGIN' | 'LOGIN' | 'MENGERJAKAN' | 'SELESAI' | 'CURANG';
  answered_count: number;
  total_questions: number;
  violation_count: number;
  logs: Array<{ id: string; event_type: string; created_at: string; actor_name?: string | null }>;
}

export interface BapPdfMeta {
  institutionName: string;
  institutionAddress?: string | null;
  headTitleLabel?: string | null;
  headmasterName?: string | null;
  examPeriodName?: string | null;
  examTitle?: string | null;
  subjectName?: string | null;
  academicYear?: string | null;
  selectedRoomName?: string | null;
  proctorNote?: string | null;
}

const NOTABLE_EVENTS = new Set([
  'TAB_SWITCH',
  'FULLSCREEN_EXIT',
  'PORTRAIT_VIOLATION',
  'LOCKED',
  'DISQUALIFIED',
  'UNLOCKED',
  'RESET',
  'FORCE_SUBMIT',
  'ADD_TIME',
]);

function isPresent(status: BapMonitorRow['monitor_status']): boolean {
  return status !== 'BELUM_LOGIN';
}

/**
 * Menghasilkan PDF Berita Acara Pelaksanaan Ujian (BAP) CBT per Ruang Ujian.
 * Otomatis merangkum jumlah terdaftar, hadir, tidak hadir, daftar peserta absen,
 * serta rekap kejadian pengawasan (pelanggaran/unlock/reset/force-submit).
 */
export function generateCbtRoomBapPdf(rows: BapMonitorRow[], meta: BapPdfMeta): number {
  const grouped = new Map<string, BapMonitorRow[]>();
  for (const row of rows) {
    const roomLabel = (row.exam_room_name || '').trim() || 'Belum Ditempatkan ke Ruang';
    if (meta.selectedRoomName && roomLabel !== meta.selectedRoomName) continue;
    const list = grouped.get(roomLabel) || [];
    list.push(row);
    grouped.set(roomLabel, list);
  }

  const roomEntries = Array.from(grouped.entries()).sort(([a], [b]) =>
    a.localeCompare(b, 'id', { numeric: true })
  );
  if (roomEntries.length === 0) return 0;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const marginX = 16;
  const contentW = pageW - marginX * 2;

  const now = new Date();
  const dateLong = now.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const timeStr = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  roomEntries.forEach(([roomName, roomRows], idx) => {
    if (idx > 0) doc.addPage();

    const totalRegistered = roomRows.length;
    const presentRows = roomRows.filter((r) => isPresent(r.monitor_status));
    const absentRows = roomRows.filter((r) => !isPresent(r.monitor_status));
    const finishedCount = roomRows.filter((r) => r.monitor_status === 'SELESAI').length;
    const lockedCount = roomRows.filter((r) => r.monitor_status === 'CURANG').length;

    // Kop Lembaga
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text((meta.institutionName || 'LEMBAGA PENDIDIKAN').toUpperCase(), pageW / 2, 16, {
      align: 'center',
    });
    if (meta.institutionAddress) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.text(meta.institutionAddress, pageW / 2, 21, { align: 'center', maxWidth: contentW });
    }
    doc.setLineWidth(0.7);
    doc.line(marginX, 24.5, pageW - marginX, 24.5);
    doc.setLineWidth(0.2);
    doc.line(marginX, 25.5, pageW - marginX, 25.5);

    // Judul BAP
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.text('BERITA ACARA PELAKSANAAN UJIAN CBT', pageW / 2, 33, { align: 'center' });
    if (meta.examPeriodName || meta.academicYear) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(
        [meta.examPeriodName, meta.academicYear ? `Tahun Pelajaran ${meta.academicYear}` : null]
          .filter(Boolean)
          .join(' — '),
        pageW / 2,
        38,
        { align: 'center' }
      );
    }

    // Paragraf Pembuka
    let y = 46;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    const intro = `Pada hari ini, ${dateLong} pukul ${timeStr} WIB, telah diselenggarakan Ujian Berbasis Komputer (CBT) dengan rincian pelaksanaan sebagai berikut:`;
    const introLines = doc.splitTextToSize(intro, contentW);
    doc.text(introLines, marginX, y);
    y += introLines.length * 4.8 + 2;

    // Tabel Identitas & Rekap Peserta
    autoTable(doc, {
      startY: y,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      styles: { fontSize: 8.8, cellPadding: 2.2, textColor: [15, 23, 42] },
      columnStyles: {
        0: { cellWidth: 52, fontStyle: 'bold', fillColor: [248, 250, 252] },
        1: { cellWidth: contentW - 52 },
      },
      body: [
        ['Nama Ujian / Sesi', meta.examTitle || '-'],
        ['Mata Pelajaran', meta.subjectName || '-'],
        ['Ruang Ujian', roomName],
        ['Jumlah Peserta Terdaftar', `${totalRegistered} peserta`],
        [
          'Jumlah Peserta Hadir',
          `${presentRows.length} peserta (Selesai: ${finishedCount}, Terkunci/Curang: ${lockedCount})`,
        ],
        ['Jumlah Peserta Tidak Hadir', `${absentRows.length} peserta`],
      ],
    });

    y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 40;
    y += 6;

    // Daftar Peserta Tidak Hadir
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('A. Daftar Peserta Tidak Hadir', marginX, y);
    y += 4;

    if (absentRows.length === 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.8);
      doc.text('Nihil — seluruh peserta terdaftar pada ruang ini hadir mengikuti ujian.', marginX + 2, y + 2);
      y += 8;
    } else {
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        headStyles: { fillColor: [15, 118, 110], fontSize: 8.2 },
        styles: { fontSize: 8.2, cellPadding: 1.8 },
        head: [['No', 'Nama Peserta', 'NIS', 'Kelas', 'Kursi', 'Keterangan']],
        body: absentRows.map((r, i) => [
          String(i + 1),
          r.full_name,
          r.nis || '-',
          r.classroom_name,
          r.seat_number || '-',
          'Belum Login / Tidak Hadir',
        ]),
      });
      y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 20;
      y += 6;
    }

    // Rekap Kejadian / Pelanggaran Pengawasan
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.text('B. Catatan Kejadian & Pengawasan Ujian', marginX, y);
    y += 4;

    const incidents: Array<[string, string, string, string]> = [];
    for (const r of roomRows) {
      for (const l of r.logs || []) {
        if (NOTABLE_EVENTS.has(l.event_type)) {
          incidents.push([
            new Date(l.created_at).toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
            }),
            r.full_name,
            l.event_type,
            l.actor_name ? `Oleh ${l.actor_name}` : 'Sistem Anti-Curang',
          ]);
        }
      }
    }

    if (incidents.length === 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.8);
      doc.text(
        'Pelaksanaan ujian berlangsung dengan tertib, aman, dan lancar tanpa pelanggaran berarti.',
        marginX + 2,
        y + 2
      );
      y += 8;
    } else {
      autoTable(doc, {
        startY: y,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        headStyles: { fillColor: [180, 83, 9], fontSize: 8.2 },
        styles: { fontSize: 8, cellPadding: 1.8 },
        head: [['Waktu', 'Nama Peserta', 'Jenis Kejadian', 'Tindakan / Sumber']],
        body: incidents.slice(0, 20),
      });
      y = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 20;
      y += 6;
    }

    if (meta.proctorNote && meta.proctorNote.trim()) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text('Catatan Tambahan Pengawas:', marginX, y);
      y += 4.5;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      const noteLines = doc.splitTextToSize(meta.proctorNote.trim(), contentW);
      doc.text(noteLines, marginX, y);
      y += noteLines.length * 4.5 + 4;
    }

    // Penutup & Blok Pengesahan
    if (y > 235) {
      doc.addPage();
      y = 24;
    }
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const closing =
      'Demikian Berita Acara Pelaksanaan Ujian CBT ini dibuat dengan sesungguhnya untuk dapat dipergunakan sebagaimana mestinya.';
    const closingLines = doc.splitTextToSize(closing, contentW);
    doc.text(closingLines, marginX, y);
    y += closingLines.length * 4.5 + 6;

    const colW = contentW / 3;
    const x1 = marginX + colW * 0.5;
    const x2 = marginX + colW * 1.5;
    const x3 = marginX + colW * 2.5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text('Pengawas Ruang 1,', x1, y, { align: 'center' });
    doc.text('Pengawas Ruang 2,', x2, y, { align: 'center' });
    doc.text(`Mengetahui,\n${meta.headTitleLabel || 'Kepala Madrasah/Sekolah'}`, x3, y, {
      align: 'center',
    });

    const signY = y + 22;
    doc.setFont('helvetica', 'bold');
    doc.text('( .............................. )', x1, signY, { align: 'center' });
    doc.text('( .............................. )', x2, signY, { align: 'center' });
    doc.text(
      meta.headmasterName ? meta.headmasterName : '( .............................. )',
      x3,
      signY,
      { align: 'center' }
    );
  });

  const slug = (meta.selectedRoomName || 'semua-ruang')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  doc.save(`berita-acara-cbt-${slug}-${new Date().toISOString().slice(0, 10)}.pdf`);
  return roomEntries.length;
}
