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
import { formatClozePlainTextForDisplay } from '@/lib/domain/cbt';
import { loadInstitutionLogoForPdf } from '@/lib/domain/pdf-logo-helper';
import {
  drawInstitutionalKopPdf,
  formatSemesterLabel,
  type CbtInstitutionKopMeta,
} from '@/lib/cbt/exam-paper-pdf';
import {
  createLatexAutoTableHooks,
  drawRichLatexBlock,
  formatLatexForPdfFallback,
  needsRichPdfCellRender,
  resolveAutoTableCellPadding,
} from '@/lib/cbt/latex-pdf';
import {
  ensureArabicPdfFontLoaded,
  hasPdfArabicText,
} from '@/lib/cbt/arabic-pdf';
import { extractInlineMediaFromHtml } from '@/lib/cbt/media-url';
import {
  collectQuestionMediaForPdf,
  drawPdfImageBlock,
  fitPdfImageDimensions,
  preloadCbtPdfImages,
} from '@/lib/cbt/pdf-media-helper';

export interface BlueprintQuestionItem {
  order_no: number;
  question_type: CbtQuestionType;
  content_html: string;
  media_url?: string | null;
  audio_url?: string | null;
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
  institution?: CbtInstitutionKopMeta | null;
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

interface CardBodySubRow {
  raw: string;
  fallbackText: string;
  isHtml: boolean;
  forceLeftAlign?: boolean;
  prefixLabel?: string;
  questionType?: CbtQuestionType;
  optionsJson?: unknown;
  topSpacing?: number;
}

/**
 * Memecah HTML soal menjadi potongan per blok paragraf/elemen agar Kartu Soal
 * bisa berpindah halaman dengan mulus di antara paragraf saat soal sangat panjang,
 * sembari menjaga penomoran `<ol>` / bullet `<ul>` dan `<blockquote>` tetap utuh.
 */
function splitHtmlIntoCardChunks(html: string): string[] {
  const trimmed = (html || '').trim();
  if (!trimmed) return [];
  if (!/<\/?[a-z][\w-]*(\s[^>]*)?>/i.test(trimmed)) {
    return trimmed
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  const chunks: string[] = [];
  const blockRe = /<(ul|ol|blockquote|p|div|h[1-6])\b[^>]*>[\s\S]*?<\/\1>/gi;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(trimmed)) !== null) {
    const before = trimmed.slice(lastIdx, m.index).trim();
    if (before && stripHtmlToPlainText(before)) chunks.push(before);
    const tag = m[1].toLowerCase();
    const full = m[0].trim();
    if (tag === 'ul' || tag === 'ol') {
      const liRe = /<li\b[^>]*>[\s\S]*?<\/li>/gi;
      let liMatch: RegExpExecArray | null;
      let liIdx = 0;
      while ((liMatch = liRe.exec(full)) !== null) {
        liIdx += 1;
        if (!stripHtmlToPlainText(liMatch[0])) continue;
        chunks.push(
          tag === 'ol'
            ? `<ol start="${liIdx}">${liMatch[0]}</ol>`
            : `<ul>${liMatch[0]}</ul>`
        );
      }
      if (liIdx === 0 && stripHtmlToPlainText(full)) {
        chunks.push(full);
      }
    } else if (stripHtmlToPlainText(full)) {
      chunks.push(full);
    }
    lastIdx = m.index + m[0].length;
  }
  const tail = trimmed.slice(lastIdx).trim();
  if (tail && stripHtmlToPlainText(tail)) chunks.push(tail);
  return chunks.length > 0 ? chunks : [trimmed];
}

function buildCardBodySubRows(q: BlueprintQuestionItem): CardBodySubRow[] {
  const rows: CardBodySubRow[] = [];
  const hasStemText = Boolean(stripHtmlToPlainText(q.content_html || ''));
  if (hasStemText) {
    const stemChunks = splitHtmlIntoCardChunks(q.content_html || '');
    for (const chunk of stemChunks) {
      const plain = formatClozePlainTextForDisplay(
        stripHtmlToPlainText(chunk),
        q.question_type,
        q.options_json
      );
      rows.push({
        raw: chunk,
        fallbackText: formatLatexForPdfFallback(plain),
        isHtml: true,
        questionType: q.question_type,
        optionsJson: q.options_json,
      });
    }
  } else {
    rows.push({
      raw: '(Soal berbasis media gambar/audio)',
      fallbackText: '(Soal berbasis media gambar/audio)',
      isHtml: false,
    });
  }

  const stemInline = extractInlineMediaFromHtml(q.content_html);
  if (q.audio_url?.trim() || stemInline.hasAudio) {
    rows.push({
      raw: '[Lampiran Audio Listening]',
      fallbackText: '[Lampiran Audio Listening]',
      isHtml: false,
    });
  }

  if (
    (q.question_type === 'PG' || q.question_type === 'PG_KOMPLEKS') &&
    Array.isArray(q.options_json)
  ) {
    const opts = q.options_json as Array<{ id?: string; text?: string; audioUrl?: string | null }>;
    opts.forEach((o, i) => {
      const letter = o.id || String.fromCharCode(65 + i);
      const hasAudio = Boolean(o.audioUrl?.trim()) || extractInlineMediaFromHtml(o.text).hasAudio;
      const plain = stripHtmlToPlainText(o.text || '');
      const hasHtml = Boolean(plain);
      const rawOpt = hasHtml
        ? hasAudio
          ? `${o.text || ''} [Lampiran Audio Listening]`
          : o.text || ''
        : hasAudio
        ? '(Media gambar/audio) [Lampiran Audio Listening]'
        : '(Media gambar/audio)';
      rows.push({
        raw: rawOpt,
        fallbackText: `${letter}. ${formatLatexForPdfFallback(plain || '(Media gambar/audio)')}`,
        isHtml: hasHtml,
        forceLeftAlign: true,
        prefixLabel: `${letter}.`,
        topSpacing: i === 0 ? 2 : 0,
      });
    });
  } else if (q.question_type === 'BENAR_SALAH' && Array.isArray(q.options_json)) {
    rows.push({
      raw: 'Pernyataan:',
      fallbackText: 'Pernyataan:',
      isHtml: false,
      topSpacing: 2,
    });
    const stmts = q.options_json as Array<{ text?: string; audioUrl?: string | null }>;
    stmts.forEach((s, i) => {
      const hasAudio = Boolean(s.audioUrl?.trim()) || extractInlineMediaFromHtml(s.text).hasAudio;
      const plain = stripHtmlToPlainText(s.text || '');
      const hasHtml = Boolean(plain);
      const suffix = `${hasAudio ? ' [Lampiran Audio Listening]' : ''}   [ Benar / Salah ]`;
      rows.push({
        raw: hasHtml ? `${s.text || ''}${suffix}` : `(Media)${suffix}`,
        fallbackText: `${i + 1}. ${formatLatexForPdfFallback(plain || '(Media)')}${suffix}`,
        isHtml: hasHtml,
        forceLeftAlign: true,
        prefixLabel: `${i + 1}.`,
      });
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
    rows.push({
      raw: 'Pernyataan Kiri:',
      fallbackText: 'Pernyataan Kiri:',
      isHtml: false,
      topSpacing: 2,
    });
    lefts.forEach((p, i) => {
      const plain = stripHtmlToPlainText(p.left || '') || '(Media)';
      rows.push({
        raw: plain,
        fallbackText: `${i + 1}. ${formatLatexForPdfFallback(plain)}`,
        isHtml: false,
        forceLeftAlign: true,
        prefixLabel: `${i + 1}.`,
      });
    });
    rows.push({
      raw: 'Pilihan Pasangan Kanan:',
      fallbackText: 'Pilihan Pasangan Kanan:',
      isHtml: false,
      topSpacing: 2,
    });
    rights.forEach((r, i) => {
      const ch = String.fromCharCode(65 + (i % 26));
      rows.push({
        raw: r,
        fallbackText: `${ch}. ${formatLatexForPdfFallback(r)}`,
        isHtml: false,
        forceLeftAlign: true,
        prefixLabel: `${ch}.`,
      });
    });
  }

  return rows;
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

/**
 * Menghasilkan PDF Kisi-Kisi Penulisan Soal (A4 Landscape) & Kartu Soal (A4 Portrait)
 * dengan Kop & Logo Institusi (identik Modul Persuratan) sesuai standar administrasi penilaian nasional.
 */
export async function generateCbtBlueprintPdf(
  questions: BlueprintQuestionItem[],
  meta: BlueprintPdfMeta
): Promise<void> {
  if (questions.length === 0) return;

  const mediaByQuestion = questions.map((q) => collectQuestionMediaForPdf(q));
  const allImageUrls = mediaByQuestion.flatMap((m) => [
    ...m.stemImages,
    ...m.itemImages.map((item) => item.url),
  ]);
  const [loadedLogo, imageCache] = await Promise.all([
    loadInstitutionLogoForPdf(meta.institution?.logo_url),
    preloadCbtPdfImages(allImageUrls),
    ensureArabicPdfFontLoaded(),
  ]);
  const instName = meta.institution?.name?.trim() || 'Madrasah / Satuan Pendidikan';

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const landW = 297;
  const landH = 210;
  const marginX = 14;

  // =========================================================================
  // BAGIAN I: KISI-KISI PENULISAN SOAL (A4 LANDSCAPE)
  // =========================================================================
  const kopEndY = drawInstitutionalKopPdf(doc, {
    marginX,
    institution: meta.institution,
    loadedLogo,
  });

  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(6, 95, 70);
  doc.text('KISI-KISI PENULISAN SOAL', landW / 2, kopEndY, { align: 'center' });
  doc.setTextColor(15, 23, 42);
  const afterKopY = kopEndY + 4;

  const totalWeight = questions.reduce((sum, q) => sum + (Number(q.weight) || 0), 0);
  const semesterLabel = formatSemesterLabel(meta.semester);

  // Tabel Identitas 2-Kolom
  const kisiIdentityRows = [
    [
      'Satuan Pendidikan',
      `: ${instName}`,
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
  ];
  const kisiIdentityHooks = createLatexAutoTableHooks({
    doc,
    rawMatrix: kisiIdentityRows,
    fontName: 'helvetica',
    fontSize: 8.5,
    columnWidths: { 1: 96, 3: 99 },
    forceLeftColumns: [1, 3],
  });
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
    body: kisiIdentityRows,
    ...kisiIdentityHooks,
  });

  const lastIdentityY =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? afterKopY + 20) + 3;

  // Tabel Kisi-Kisi Standar Nasional
  const rawKisiRows = questions.map((q, idx) => [
    String(idx + 1),
    q.kd_tp?.trim() || '(Belum diisi)',
    meta.classroomsLabel || '-',
    q.cognitive_level ? CBT_COGNITIVE_LEVEL_LABELS[q.cognitive_level] : '-',
    CBT_QUESTION_TYPE_LABELS[q.question_type],
    String(q.weight),
    String(idx + 1),
    summarizeAnswerKeyClean(q),
  ]);
  const kisiHooks = createLatexAutoTableHooks({
    doc,
    rawMatrix: rawKisiRows,
    fontName: 'helvetica',
    fontSize: 8,
    columnWidths: { 1: 74, 7: 73 },
  });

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
    body: rawKisiRows.map((r) => [
      r[0],
      formatLatexForPdfFallback(r[1]),
      r[2],
      r[3],
      r[4],
      r[5],
      r[6],
      formatLatexForPdfFallback(r[7]),
    ]),
    ...kisiHooks,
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
  doc.text(meta.institution?.head_title_label || 'Kepala Madrasah', marginX + 12, signY + 4.5);

  const rightSignX = landW - marginX - 74;
  doc.text(`Dicetak tanggal, ${dateStr}`, rightSignX, signY);
  doc.text('Guru Mata Pelajaran / Penyusun,', rightSignX, signY + 4.5);

  doc.setFont('helvetica', 'bold');
  doc.text(meta.institution?.headmaster_name || '______________________________', marginX + 12, signY + 22);
  doc.text(meta.authorName || '______________________________', rightSignX, signY + 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  if (meta.institution?.headmaster_nip) {
    doc.text(`NIP. ${meta.institution.headmaster_nip}`, marginX + 12, signY + 26.5);
  }

  // =========================================================================
  // BAGIAN II: KARTU SOAL STANDAR NASIONAL (A4 PORTRAIT)
  // =========================================================================
  const portW = 210;
  const portMarginX = 14;

  questions.forEach((q, idx) => {
    doc.addPage('a4', 'portrait');
    const kopYPort = drawInstitutionalKopPdf(doc, {
      marginX: portMarginX,
      institution: meta.institution,
      loadedLogo,
    });
    doc.setFont('times', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(6, 95, 70);
    doc.text(`KARTU SOAL NOMOR ${idx + 1}`, portW / 2, kopYPort, { align: 'center' });
    doc.setTextColor(15, 23, 42);
    const startY = kopYPort + 4;

    const cardWidth = portW - portMarginX * 2;
    const rawKdTp = q.kd_tp?.trim() || '(Belum diisi)';
    const bodySubRows = buildCardBodySubRows(q);
    const rawKey = summarizeAnswerKeyClean(q);

    interface CardRichCellSpec {
      raw: string;
      fontSize: number;
      bold?: boolean;
      isHtml?: boolean;
      forceLeftAlign?: boolean;
      prefixLabel?: string;
      questionType?: CbtQuestionType;
      optionsJson?: unknown;
      colWidthMm: number;
    }

    const cardRichCells: Record<string, CardRichCellSpec> = {
      '0:1': { raw: meta.examTitle, fontSize: 8.5, colWidthMm: cardWidth / 2 - 42 },
      '1:1': { raw: meta.subjectName || '-', fontSize: 8.5, colWidthMm: cardWidth / 2 - 42 },
      '4:1': { raw: rawKdTp, fontSize: 8.5, colWidthMm: cardWidth - 42 },
    };

    const bodyStartRowIdx = 6;
    const bodyTableRows = bodySubRows.map((sub, subIdx) => {
      const rowIdx = bodyStartRowIdx + subIdx;
      const isFirst = subIdx === 0;
      const isLast = subIdx === bodySubRows.length - 1;
      const padTop = isFirst ? 3.5 : sub.topSpacing ? 2.5 : 1.0;
      const padBottom = isLast ? 3.5 : 1.0;

      cardRichCells[`${rowIdx}:0`] = {
        raw: sub.raw,
        fontSize: 9,
        isHtml: sub.isHtml,
        forceLeftAlign: sub.forceLeftAlign,
        prefixLabel: sub.prefixLabel,
        questionType: sub.questionType,
        optionsJson: sub.optionsJson,
        colWidthMm: cardWidth,
      };

      return [
        {
          content: sub.fallbackText,
          colSpan: 4,
          styles: {
            minCellHeight: isLast && bodySubRows.length <= 2 ? 26 : 0,
            fontSize: 9,
            cellPadding: { top: padTop, right: 3.5, bottom: padBottom, left: 3.5 },
            lineWidth: {
              top: isFirst ? 0.25 : 0,
              right: 0.25,
              bottom: isLast ? 0.25 : 0,
              left: 0.25,
            },
          },
        },
      ];
    });

    const keyRowIdx = bodyStartRowIdx + bodySubRows.length + 1;
    cardRichCells[`${keyRowIdx}:1`] = {
      raw: rawKey,
      fontSize: 8.5,
      bold: true,
      colWidthMm: cardWidth - 42,
    };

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
          { content: formatLatexForPdfFallback(rawKdTp), colSpan: 3 },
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
        ...bodyTableRows,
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
          { content: formatLatexForPdfFallback(rawKey), colSpan: 3, styles: { fontStyle: 'bold' } },
        ],
        [
          { content: 'Pedoman Penskoran', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
          { content: formatScoringGuide(q), colSpan: 3 },
        ],
      ],
      didParseCell(data) {
        if (data.section !== 'body') return;
        const spec = cardRichCells[`${data.row.index}:${data.column.index}`];
        if (!spec) return;
        const isBodySubRow = data.row.index >= bodyStartRowIdx && data.row.index < keyRowIdx - 1;
        if (!isBodySubRow && !needsRichPdfCellRender(spec.raw, spec.isHtml)) return;

        const pad = resolveAutoTableCellPadding(data.cell.styles.cellPadding, 2.5);
        const prefixW = spec.prefixLabel ? 6 : 0;
        const innerW = Math.max(20, spec.colWidthMm - pad.left - pad.right - prefixW);
        const measuredH = drawRichLatexBlock(doc, spec.raw, 0, 0, innerW, {
          fontName: 'helvetica',
          fontStyle: spec.bold ? 'bold' : 'normal',
          fontSize: spec.fontSize,
          lineHeightMm: spec.fontSize * 0.46,
          measureOnly: true,
          isHtml: spec.isHtml,
          forceLeftAlign: spec.forceLeftAlign,
          questionType: spec.questionType,
          optionsJson: spec.optionsJson,
        });
        const existingMin = Number(data.cell.styles.minCellHeight || 0);
        data.cell.styles.minCellHeight = Math.max(
          existingMin,
          measuredH + pad.top + pad.bottom + 1.0
        );
      },
      willDrawCell(data) {
        if (data.section !== 'body') return;
        const spec = cardRichCells[`${data.row.index}:${data.column.index}`];
        if (!spec) return;
        const isBodySubRow = data.row.index >= bodyStartRowIdx && data.row.index < keyRowIdx - 1;
        if (isBodySubRow || needsRichPdfCellRender(spec.raw, spec.isHtml)) {
          data.cell.text = [];
        }
      },
      didDrawCell(data) {
        if (data.section !== 'body') return;
        const spec = cardRichCells[`${data.row.index}:${data.column.index}`];
        if (!spec) return;
        const isBodySubRow = data.row.index >= bodyStartRowIdx && data.row.index < keyRowIdx - 1;
        if (!isBodySubRow && !needsRichPdfCellRender(spec.raw, spec.isHtml)) return;

        const pad = resolveAutoTableCellPadding(data.cell.styles.cellPadding, 2.5);
        const isAr = hasPdfArabicText(spec.raw);
        const startOffsetY = isAr ? spec.fontSize * 0.48 : spec.fontSize * 0.34;
        const baseY = data.cell.y + pad.top + startOffsetY;
        const prefixW = spec.prefixLabel ? 6 : 0;

        doc.setTextColor(15, 23, 42);
        if (spec.prefixLabel) {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(spec.fontSize);
          doc.text(spec.prefixLabel, data.cell.x + pad.left, baseY);
        }

        drawRichLatexBlock(
          doc,
          spec.raw,
          data.cell.x + pad.left + prefixW,
          baseY,
          Math.max(20, data.cell.width - pad.left - pad.right - prefixW),
          {
            fontName: 'helvetica',
            fontStyle: spec.bold ? 'bold' : 'normal',
            fontSize: spec.fontSize,
            lineHeightMm: spec.fontSize * 0.46,
            isHtml: spec.isHtml,
            forceLeftAlign: spec.forceLeftAlign,
            questionType: spec.questionType,
            optionsJson: spec.optionsJson,
          }
        );
      },
    });

    // Lampiran Gambar Butir Soal (Gambar Utama / Inline + Opsi / Pernyataan / Pasangan)
    const qMedia = mediaByQuestion[idx];
    const cardAttachments: Array<{ label: string; url: string }> = [
      ...(qMedia?.stemImages || []).map((url, si) => ({
        label: qMedia.stemImages.length > 1 ? `Gambar Soal ${si + 1}` : 'Gambar Soal',
        url,
      })),
      ...(qMedia?.itemImages || []).map((item) => ({
        label: `Gambar ${item.label}`,
        url: item.url,
      })),
    ];
    const loadedAttachments = cardAttachments
      .map((att) => ({ label: att.label, img: imageCache.get(att.url) || null }))
      .filter((att): att is { label: string; img: NonNullable<typeof att.img> } => Boolean(att.img));

    if (loadedAttachments.length > 0) {
      let mediaY =
        ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? 180) +
        5;
      if (mediaY > 250) {
        doc.addPage('a4', 'portrait');
        mediaY = 18;
      }

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.2);
      doc.rect(portMarginX, mediaY, cardWidth, 6, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(6, 95, 70);
      doc.text(`LAMPIRAN GAMBAR SOAL NOMOR ${idx + 1}`, portMarginX + 2.5, mediaY + 4.1);
      doc.setTextColor(15, 23, 42);
      mediaY += 8.5;

      const colGap = 6;
      const colW = (cardWidth - colGap) / 2;
      const maxImgH = 42;

      for (let i = 0; i < loadedAttachments.length; i += 2) {
        const leftAtt = loadedAttachments[i];
        const rightAtt = loadedAttachments[i + 1];
        const leftDim = fitPdfImageDimensions(leftAtt.img, colW, maxImgH);
        const rightDim = rightAtt
          ? fitPdfImageDimensions(rightAtt.img, colW, maxImgH)
          : { drawW: 0, drawH: 0 };
        const rowH = Math.max(leftDim.drawH, rightDim.drawH) + 6;

        if (mediaY + rowH > 280) {
          doc.addPage('a4', 'portrait');
          mediaY = 18;
        }

        drawPdfImageBlock(doc, leftAtt.img, portMarginX, mediaY, colW, maxImgH, leftAtt.label);
        if (rightAtt) {
          drawPdfImageBlock(
            doc,
            rightAtt.img,
            portMarginX + colW + colGap,
            mediaY,
            colW,
            maxImgH,
            rightAtt.label
          );
        }
        mediaY += rowH + 2;
      }
    }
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
      `Dokumen Administrasi Penilaian CBT — ${instName}`,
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
