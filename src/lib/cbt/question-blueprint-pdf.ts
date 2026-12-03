import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CBT_COGNITIVE_LEVEL_LABELS,
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
  type CbtCognitiveLevel,
  type CbtQuestionType,
} from '@/lib/cbt/types';
import { stripHtmlToPlainText } from '@/lib/security/rich-text';

export interface BlueprintQuestionItem {
  order_no: number;
  question_type: CbtQuestionType;
  content_html: string;
  options_json: unknown;
  answer_key_json: Record<string, unknown>;
  essay_rubric: string | null;
  weight: number;
  kd_tp?: string | null;
  cognitive_level?: CbtCognitiveLevel | null;
}

export interface BlueprintPdfMeta {
  examTitle: string;
  subjectName?: string | null;
  classroomsLabel?: string | null;
  academicYear?: string | null;
  semester?: string | null;
  durationMinutes?: number | null;
  authorName?: string | null;
  institutionName?: string | null;
  institutionNpsn?: string | null;
  institutionAddress?: string | null;
  headTitleLabel?: string | null;
  headmasterName?: string | null;
  headmasterNip?: string | null;
}

function summarizeAnswerKeyClean(q: BlueprintQuestionItem): string {
  const key = q.answer_key_json || {};
  if (q.question_type === 'PG') {
    const cid = String(key.correctOptionId || '').trim().toUpperCase();
    const opts = Array.isArray(q.options_json)
      ? (q.options_json as Array<{ id?: string; text?: string }>)
      : [];
    const matched = opts.find((o) => String(o.id || '').toUpperCase() === cid);
    const txt = matched ? stripHtmlToPlainText(matched.text || '') : '';
    return txt ? `Opsi ${cid} (${txt})` : `Opsi ${cid || '-'}`;
  }
  if (q.question_type === 'PG_KOMPLEKS') {
    const ids = Array.isArray(key.correctOptionIds)
      ? (key.correctOptionIds as string[]).map((s) => String(s).toUpperCase())
      : [];
    return ids.length > 0 ? `Opsi ${ids.join(', ')}` : '-';
  }
  if (q.question_type === 'BENAR_SALAH') {
    const stMap = (key.statements || {}) as Record<string, boolean>;
    const statements = Array.isArray(q.options_json)
      ? (q.options_json as Array<{ id: string }>)
      : [];
    if (statements.length === 0) return '-';
    return statements
      .map((st, idx) => `#${idx + 1}:${stMap[st.id] === true ? 'Benar' : stMap[st.id] === false ? 'Salah' : '-'}`)
      .join(', ');
  }
  if (q.question_type === 'MENJODOHKAN') {
    const pairs = (key.pairs || {}) as Record<string, string>;
    const items = Array.isArray(q.options_json)
      ? (q.options_json as Array<{ id: string; left?: string; right?: string; isDistractor?: boolean }>).filter(
          (p) => !p.isDistractor
        )
      : [];
    if (items.length === 0) return '-';
    return items
      .map((p, idx) => {
        const l = stripHtmlToPlainText(p.left || '') || `Item ${idx + 1}`;
        const r = stripHtmlToPlainText(pairs[p.id] || p.right || '') || '-';
        return `${idx + 1}. ${l} -> ${r}`;
      })
      .join('; ');
  }
  if (q.question_type === 'ISIAN_SINGKAT') {
    if (Array.isArray(key.blanks) && key.blanks.length > 0) {
      return (key.blanks as Array<{ label?: string; acceptedAnswers?: string[] }>)
        .map(
          (b, i) =>
            `${b.label || `Isian ${i + 1}`}: ${(b.acceptedAnswers || [])
              .map((a) => stripHtmlToPlainText(String(a)))
              .filter(Boolean)
              .join(' / ')}`
        )
        .join(' | ');
    }
    const acc = Array.isArray(key.acceptedAnswers)
      ? (key.acceptedAnswers as string[]).map((a) => stripHtmlToPlainText(String(a))).filter(Boolean)
      : [];
    return acc.join(' / ') || '-';
  }
  return q.essay_rubric
    ? stripHtmlToPlainText(q.essay_rubric)
    : 'Dikoreksi manual oleh guru berdasarkan rubrik penskoran.';
}

function formatQuestionBodyForCard(q: BlueprintQuestionItem): string {
  const stem = stripHtmlToPlainText(q.content_html || '') || '(Soal berbasis media gambar/audio)';
  const lines: string[] = [stem];

  if (
    (q.question_type === 'PG' || q.question_type === 'PG_KOMPLEKS') &&
    Array.isArray(q.options_json)
  ) {
    lines.push('');
    const opts = q.options_json as Array<{ id?: string; text?: string }>;
    opts.forEach((o, i) => {
      const letter = o.id || String.fromCharCode(65 + i);
      const txt = stripHtmlToPlainText(o.text || '') || '(Media gambar/audio)';
      lines.push(`${letter}. ${txt}`);
    });
  } else if (q.question_type === 'BENAR_SALAH' && Array.isArray(q.options_json)) {
    lines.push('');
    lines.push('Pernyataan:');
    const stmts = q.options_json as Array<{ text?: string }>;
    stmts.forEach((s, i) => {
      lines.push(`${i + 1}. ${stripHtmlToPlainText(s.text || '') || '(Media)'}   [ Benar / Salah ]`);
    });
  } else if (q.question_type === 'MENJODOHKAN' && Array.isArray(q.options_json)) {
    const items = q.options_json as Array<{
      id: string;
      left?: string;
      right?: string;
      isDistractor?: boolean;
    }>;
    const lefts = items.filter((p) => !p.isDistractor);
    const rights = items
      .map((p, idx) => stripHtmlToPlainText(p.right || '') || `Pilihan ${idx + 1}`)
      .sort((a, b) => a.localeCompare(b, 'id'));
    lines.push('');
    lines.push('Pernyataan Kiri:');
    lefts.forEach((p, i) => {
      lines.push(`${i + 1}. ${stripHtmlToPlainText(p.left || '') || '(Media)'}`);
    });
    lines.push('');
    lines.push('Pilihan Pasangan Kanan:');
    rights.forEach((r, i) => {
      const ch = String.fromCharCode(65 + (i % 26));
      lines.push(`${ch}. ${r}`);
    });
  }

  return lines.join('\n');
}

function formatScoringGuide(q: BlueprintQuestionItem): string {
  const maxScore = Number(q.weight) || 1;
  if (q.question_type === 'PG') {
    return `Benar = ${maxScore} poin; Salah / Tidak dijawab = 0 poin.`;
  }
  if (q.question_type === 'PG_KOMPLEKS') {
    return `Skor maksimal ${maxScore} poin (proporsional sesuai ketepatan pilihan benar tanpa memilih pengecoh).`;
  }
  if (q.question_type === 'BENAR_SALAH') {
    const count = Array.isArray(q.options_json) ? q.options_json.length : 0;
    return `Skor maksimal ${maxScore} poin (${count > 0 ? `proporsional dari ${count} pernyataan` : 'proporsional'}).`;
  }
  if (q.question_type === 'MENJODOHKAN') {
    const count = Array.isArray(q.options_json)
      ? (q.options_json as Array<{ isDistractor?: boolean }>).filter((p) => !p.isDistractor).length
      : 0;
    return `Skor maksimal ${maxScore} poin (${count > 0 ? `proporsional dari ${count} pasangan` : 'proporsional'}).`;
  }
  if (q.question_type === 'ISIAN_SINGKAT') {
    return `Skor maksimal ${maxScore} poin (penilaian otomatis sesuai variasi kunci jawaban; proporsional jika multi-isian).`;
  }
  return `Skor maksimal ${maxScore} poin (dinilai manual oleh guru sesuai rubrik & kelengkapan uraian).`;
}

function drawKopHeader(
  doc: jsPDF,
  pageW: number,
  marginX: number,
  meta: BlueprintPdfMeta,
  subtitle: string
): number {
  const instName = (meta.institutionName || 'MADRASAH / SATUAN PENDIDIKAN').toUpperCase();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(instName, pageW / 2, 13, { align: 'center' });

  const subInfoParts: string[] = [];
  if (meta.institutionNpsn) subInfoParts.push(`NPSN: ${meta.institutionNpsn}`);
  if (meta.institutionAddress) subInfoParts.push(meta.institutionAddress);
  if (subInfoParts.length > 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(subInfoParts.join('  |  '), pageW / 2, 18, { align: 'center' });
  }

  const lineY = subInfoParts.length > 0 ? 21 : 16.5;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.75);
  doc.line(marginX, lineY, pageW - marginX, lineY);
  doc.setLineWidth(0.25);
  doc.line(marginX, lineY + 1.1, pageW - marginX, lineY + 1.1);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(6, 95, 70);
  doc.text(subtitle, pageW / 2, lineY + 7.5, { align: 'center' });
  doc.setTextColor(15, 23, 42);
  return lineY + 11;
}

/**
 * Menghasilkan PDF Kisi-Kisi Penulisan Soal (A4 Landscape) & Kartu Soal (A4 Portrait)
 * sesuai standar administrasi penilaian nasional (Kemendikbudristek / Kemenag).
 */
export function generateCbtBlueprintPdf(
  questions: BlueprintQuestionItem[],
  meta: BlueprintPdfMeta
) {
  if (questions.length === 0) return;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const landW = 297;
  const landH = 210;
  const marginX = 14;

  // =========================================================================
  // BAGIAN I: KISI-KISI PENULISAN SOAL (A4 LANDSCAPE)
  // =========================================================================
  const afterKopY = drawKopHeader(doc, landW, marginX, meta, 'KISI-KISI PENULISAN SOAL');

  const totalWeight = questions.reduce((sum, q) => sum + (Number(q.weight) || 0), 0);
  const semesterLabel = meta.semester
    ? meta.semester.toUpperCase() === 'GANJIL'
      ? 'Ganjil'
      : meta.semester.toUpperCase() === 'GENAP'
      ? 'Genap'
      : meta.semester
    : '-';

  // Tabel Identitas 2-Kolom
  autoTable(doc, {
    startY: afterKopY,
    margin: { left: marginX, right: marginX },
    theme: 'plain',
    styles: { fontSize: 8.5, cellPadding: 1.2, textColor: [15, 23, 42] },
    columnStyles: {
      0: { cellWidth: 36, fontStyle: 'bold' },
      1: { cellWidth: 96 },
      2: { cellWidth: 38, fontStyle: 'bold' },
      3: { cellWidth: 99 },
    },
    body: [
      [
        'Satuan Pendidikan',
        `: ${meta.institutionName || '-'}`,
        'Tahun Pelajaran / Sem.',
        `: ${meta.academicYear || '-'} / ${semesterLabel}`,
      ],
      [
        'Mata Pelajaran',
        `: ${meta.subjectName || '-'}`,
        'Nama Penilaian / Ujian',
        `: ${meta.examTitle}`,
      ],
      [
        'Kelas / Rombel',
        `: ${meta.classroomsLabel || '-'}`,
        'Alokasi Waktu / Jumlah',
        `: ${meta.durationMinutes ? `${meta.durationMinutes} Menit` : '-'} / ${questions.length} Butir (Total Bobot: ${totalWeight})`,
      ],
      [
        'Guru Penyusun',
        `: ${meta.authorName || '-'}`,
        'Bentuk Pelaksanaan',
        ': Computer Based Test (CBT)',
      ],
    ],
  });

  const lastIdentityY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? afterKopY + 20) + 3;

  // Tabel Kisi-Kisi Standar Nasional
  autoTable(doc, {
    startY: lastIdentityY,
    margin: { left: marginX, right: marginX, bottom: 18 },
    theme: 'grid',
    headStyles: {
      fillColor: [6, 95, 70],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 8.2,
      halign: 'center',
      valign: 'middle',
    },
    styles: {
      fontSize: 8,
      cellPadding: 2,
      valign: 'top',
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 10, halign: 'center' },
      1: { cellWidth: 74 },
      2: { cellWidth: 22, halign: 'center' },
      3: { cellWidth: 34 },
      4: { cellWidth: 28 },
      5: { cellWidth: 14, halign: 'center' },
      6: { cellWidth: 14, halign: 'center' },
      7: { cellWidth: 73 },
    },
    head: [
      [
        'No',
        'KD / Tujuan Pembelajaran (TP)',
        'Kelas',
        'Level Kognitif',
        'Bentuk Soal',
        'Bobot',
        'No. Soal',
        'Ringkasan Kunci / Indikator',
      ],
    ],
    body: questions.map((q, idx) => [
      String(idx + 1),
      q.kd_tp?.trim() || '(Belum diisi)',
      meta.classroomsLabel || '-',
      q.cognitive_level ? CBT_COGNITIVE_LEVEL_LABELS[q.cognitive_level] : '-',
      CBT_QUESTION_TYPE_LABELS[q.question_type],
      String(q.weight),
      String(idx + 1),
      summarizeAnswerKeyClean(q),
    ]),
  });

  // Ringkasan Distribusi Bentuk Soal & Level Kognitif
  let curY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 120) + 6;
  if (curY > landH - 58) {
    doc.addPage('a4', 'landscape');
    curY = 18;
  }

  const typeDist = CBT_QUESTION_TYPE_ORDER.map((qt) => {
    const cnt = questions.filter((q) => q.question_type === qt).length;
    return cnt > 0 ? `${CBT_QUESTION_TYPE_LABELS[qt]}: ${cnt}` : null;
  })
    .filter(Boolean)
    .join('  |  ');

  const l1 = questions.filter((q) => q.cognitive_level === 'L1').length;
  const l2 = questions.filter((q) => q.cognitive_level === 'L2').length;
  const l3 = questions.filter((q) => q.cognitive_level === 'L3').length;
  const lUnset = questions.length - l1 - l2 - l3;

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(marginX, curY, landW - marginX * 2, 14, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('Rekapitulasi Sebaran Soal:', marginX + 3, curY + 5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Bentuk Soal -> ${typeDist || '-'}`, marginX + 44, curY + 5);
  doc.text(
    `Level Kognitif -> L1 (Pemahaman): ${l1}  |  L2 (Aplikasi): ${l2}  |  L3 (Penalaran/HOTS): ${l3}${
      lUnset > 0 ? `  |  Belum diisi: ${lUnset}` : ''
    }  |  Total Bobot: ${totalWeight} poin`,
    marginX + 3,
    curY + 10.5
  );

  // Blok Pengesahan Tanda Tangan (Kepala Madrasah & Guru Penyusun)
  const signY = curY + 21;
  const dateStr = new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(new Date());

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.text('Mengetahui,', marginX + 12, signY);
  doc.text(meta.headTitleLabel || 'Kepala Madrasah', marginX + 12, signY + 4.5);

  const rightSignX = landW - marginX - 74;
  doc.text(`Dicetak tanggal, ${dateStr}`, rightSignX, signY);
  doc.text('Guru Mata Pelajaran / Penyusun,', rightSignX, signY + 4.5);

  doc.setFont('helvetica', 'bold');
  doc.text(meta.headmasterName || '______________________________', marginX + 12, signY + 22);
  doc.text(meta.authorName || '______________________________', rightSignX, signY + 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  if (meta.headmasterNip) {
    doc.text(`NIP. ${meta.headmasterNip}`, marginX + 12, signY + 26.5);
  }

  // =========================================================================
  // BAGIAN II: KARTU SOAL STANDAR NASIONAL (A4 PORTRAIT)
  // =========================================================================
  const portW = 210;
  const portMarginX = 14;

  questions.forEach((q, idx) => {
    doc.addPage('a4', 'portrait');
    const startY = drawKopHeader(
      doc,
      portW,
      portMarginX,
      meta,
      `KARTU SOAL NOMOR ${idx + 1}`
    );

    const cardWidth = portW - portMarginX * 2;

    // Tabel Metadata & Struktur Resmi Kartu Soal
    autoTable(doc, {
      startY,
      margin: { left: portMarginX, right: portMarginX, bottom: 18 },
      theme: 'grid',
      styles: {
        fontSize: 8.5,
        cellPadding: 2.5,
        textColor: [15, 23, 42],
        lineColor: [100, 116, 139],
        lineWidth: 0.25,
        valign: 'top',
      },
      columnStyles: {
        0: { cellWidth: 42, fontStyle: 'bold', fillColor: [248, 250, 252] },
        1: { cellWidth: cardWidth / 2 - 42 },
        2: { cellWidth: 36, fontStyle: 'bold', fillColor: [248, 250, 252] },
        3: { cellWidth: cardWidth / 2 - 36 },
      },
      body: [
        [
          'Jenis / Nama Ujian',
          meta.examTitle,
          'Tahun Pelajaran',
          `${meta.academicYear || '-'} (${semesterLabel})`,
        ],
        [
          'Mata Pelajaran',
          meta.subjectName || '-',
          'Kelas / Rombel',
          meta.classroomsLabel || '-',
        ],
        [
          'Bentuk Soal',
          CBT_QUESTION_TYPE_LABELS[q.question_type],
          'Nomor / Bobot Soal',
          `No. ${idx + 1}  /  ${q.weight} Poin`,
        ],
        [
          'Level Kognitif',
          q.cognitive_level ? CBT_COGNITIVE_LEVEL_LABELS[q.cognitive_level] : '(Belum diisi)',
          'Guru Penyusun',
          meta.authorName || '-',
        ],
        [
          { content: 'KD / Tujuan Pembelajaran (TP)', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: q.kd_tp?.trim() || '(Belum diisi)', colSpan: 3 },
        ],
        [
          {
            content: 'RUMUSAN BUTIR SOAL',
            colSpan: 4,
            styles: {
              fontStyle: 'bold',
              fillColor: [6, 95, 70],
              textColor: [255, 255, 255],
              halign: 'left',
            },
          },
        ],
        [
          {
            content: formatQuestionBodyForCard(q),
            colSpan: 4,
            styles: { minCellHeight: 48, fontSize: 9, cellPadding: 3.5 },
          },
        ],
        [
          {
            content: 'KUNCI JAWABAN & PEDOMAN PENSKORAN',
            colSpan: 4,
            styles: {
              fontStyle: 'bold',
              fillColor: [236, 253, 245],
              textColor: [6, 95, 70],
            },
          },
        ],
        [
          { content: 'Kunci Jawaban', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: summarizeAnswerKeyClean(q), colSpan: 3, styles: { fontStyle: 'bold' } },
        ],
        [
          { content: 'Pedoman Penskoran', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: formatScoringGuide(q), colSpan: 3 },
        ],
      ],
    });
  });

  // Footer Nomor Halaman pada seluruh halaman (Landscape & Portrait)
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    const curW = doc.internal.pageSize.getWidth();
    const curH = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Dokumen Administrasi Penilaian CBT — ${meta.institutionName || 'SIMMS'}`,
      14,
      curH - 8
    );
    doc.text(`Halaman ${p} dari ${totalPages}`, curW - 14, curH - 8, { align: 'right' });
  }

  const safeName = meta.examTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);
  doc.save(`kisi-kisi-kartu-soal-${safeName || 'cbt'}.pdf`);
}
