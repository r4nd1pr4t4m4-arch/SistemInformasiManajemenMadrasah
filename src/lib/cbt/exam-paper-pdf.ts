import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
  type CbtQuestionType,
} from '@/lib/cbt/types';
import { stripHtmlToPlainText } from '@/lib/security/rich-text';
import { extractClozeBlanksFromOptions } from '@/lib/domain/cbt';
import {
  drawLogoInBox,
  loadInstitutionLogoForPdf,
  type LoadedPdfLogo,
} from '@/lib/domain/pdf-logo-helper';
import {
  createLatexAutoTableHooks,
  drawRichLatexBlock,
  formatLatexForPdfFallback,
} from '@/lib/cbt/latex-pdf';
import {
  ensureArabicPdfFontLoaded,
  hasPdfArabicText,
} from '@/lib/cbt/arabic-pdf';
import { extractInlineMediaFromHtml } from '@/lib/cbt/media-url';
import {
  collectQuestionMediaForPdf,
  drawPdfAudioBadge,
  drawPdfImageBlock,
  fitPdfImageDimensions,
  preloadCbtPdfImages,
} from '@/lib/cbt/pdf-media-helper';

export interface CbtInstitutionKopMeta {
  name?: string | null;
  short_name?: string | null;
  npsn?: string | null;
  nsm?: string | null;
  accreditation?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  website_url?: string | null;
  logo_url?: string | null;
  head_title_label?: string | null;
  headmaster_name?: string | null;
  headmaster_nip?: string | null;
}

export interface ExamPaperQuestionItem {
  order_no: number;
  question_type: CbtQuestionType;
  content_html: string;
  media_url?: string | null;
  audio_url?: string | null;
  options_json: unknown;
  answer_key_json: Record<string, unknown>;
  essay_rubric: string | null;
  weight: number;
}

export interface ExamPaperPdfMeta {
  examTitle: string;
  subjectName?: string | null;
  classroomsLabel?: string | null;
  academicYear?: string | null;
  semester?: string | null;
  durationMinutes?: number | null;
  startAt?: string | null;
  authorName?: string | null;
  institution?: CbtInstitutionKopMeta | null;
}

/**
 * Menggambar Kop & Logo Institusi yang identik dengan Modul Persuratan (official-letter-pdf.ts).
 * Mendukung halaman A4 Portrait (210mm) maupun A4 Landscape (297mm).
 * Mengembalikan koordinat Y tepat di bawah garis ganda kop surat.
 */
export function drawInstitutionalKopPdf(
  doc: jsPDF,
  params: {
    marginX: number;
    institution?: CbtInstitutionKopMeta | null;
    loadedLogo?: LoadedPdfLogo | null;
  }
): number {
  const { marginX, institution, loadedLogo } = params;
  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - marginX * 2;
  const instName = (institution?.name?.trim() || 'MADRASAH / SATUAN PENDIDIKAN').toUpperCase();

  // Logo Kiri (identik Modul Persuratan)
  if (loadedLogo) {
    drawLogoInBox(doc, loadedLogo, marginX, 11.5, 18, 18);
  } else {
    doc.setFillColor(6, 95, 70);
    doc.roundedRect(marginX, 11.5, 18, 18, 2.5, 2.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    const acronym = instName
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join('')
      .slice(0, 4)
      .toUpperCase();
    doc.text(acronym || 'SIMM', marginX + 9, 22.3, { align: 'center' });
  }

  const kopCenterX = pageWidth / 2 + 8;
  doc.setTextColor(15, 23, 42);
  doc.setFont('times', 'bold');
  doc.setFontSize(13.5);
  const wrappedInstName = doc.splitTextToSize(instName, contentWidth - 26);
  doc.text(wrappedInstName, kopCenterX, 15, { align: 'center' });

  let kopY = 15 + wrappedInstName.length * 5;

  // Baris NSM / NPSN / Akreditasi
  const idParts = [
    institution?.nsm ? `NSM: ${institution.nsm}` : null,
    institution?.npsn ? `NPSN: ${institution.npsn}` : null,
    institution?.accreditation ? `Terakreditasi: ${institution.accreditation}` : null,
  ].filter(Boolean);

  if (idParts.length > 0) {
    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.text(idParts.join('   •   '), kopCenterX, kopY, { align: 'center' });
    kopY += 4.3;
  }

  // Baris Alamat & Kontak
  doc.setFont('times', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  if (institution?.address?.trim()) {
    const addrLines = doc.splitTextToSize(institution.address.trim(), contentWidth - 24);
    doc.text(addrLines, kopCenterX, kopY, { align: 'center' });
    kopY += addrLines.length * 3.7;
  }

  const contactParts = [
    institution?.phone ? `Telp: ${institution.phone}` : null,
    institution?.email ? `Email: ${institution.email}` : null,
    institution?.website_url ? `Web: ${institution.website_url}` : null,
  ].filter(Boolean);

  if (contactParts.length > 0) {
    doc.text(contactParts.join('  |  '), kopCenterX, kopY, { align: 'center' });
    kopY += 3.5;
  }

  const dividerY = Math.max(kopY + 1.8, 32.5);
  // Garis Ganda Kop Surat Standar Tata Naskah Dinas
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.8);
  doc.line(marginX, dividerY, pageWidth - marginX, dividerY);
  doc.setLineWidth(0.25);
  doc.line(marginX, dividerY + 1.1, pageWidth - marginX, dividerY + 1.1);

  doc.setTextColor(15, 23, 42);
  return dividerY + 6.5;
}

export function formatSemesterLabel(semester?: string | null): string {
  if (!semester) return '-';
  const up = semester.toUpperCase();
  if (up === 'GANJIL') return 'Ganjil';
  if (up === 'GENAP') return 'Genap';
  return semester;
}

function summarizeAnswerKeyForPaper(q: ExamPaperQuestionItem): string {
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
    return (
      statements
        .map(
          (st, idx) =>
            `#${idx + 1}: ${stMap[st.id] === true ? 'Benar' : stMap[st.id] === false ? 'Salah' : '-'}`
        )
        .join(', ') || '-'
    );
  }
  if (q.question_type === 'MENJODOHKAN') {
    const pairs = (key.pairs || {}) as Record<string, string>;
    const items = Array.isArray(q.options_json)
      ? (
          q.options_json as Array<{
            id: string;
            left?: string;
            right?: string;
            isDistractor?: boolean;
          }>
        ).filter((p) => !p.isDistractor)
      : [];
    return (
      items
        .map((p, idx) => {
          const l = stripHtmlToPlainText(p.left || '') || `Item ${idx + 1}`;
          const r = stripHtmlToPlainText(pairs[p.id] || p.right || '') || '-';
          return `${idx + 1}. ${l} -> ${r}`;
        })
        .join('; ') || '-'
    );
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
    : 'Dikoreksi manual oleh guru berdasarkan rubrik penilaian.';
}

const ROMAN_NUMERALS = ['I', 'II', 'III', 'IV', 'V', 'VI'];

const SECTION_INSTRUCTIONS: Record<CbtQuestionType, string> = {
  PG: 'Pilihlah salah satu jawaban yang paling tepat (A, B, C, D, atau E)!',
  PG_KOMPLEKS: 'Pilihlah lebih dari satu jawaban yang benar (minimal 2 pilihan, tidak boleh memilih semua opsi)!',
  BENAR_SALAH: 'Tentukan apakah setiap pernyataan berikut BENAR atau SALAH dengan memberi tanda centang (v)!',
  MENJODOHKAN: 'Pasangkanlah setiap pernyataan di kolom kiri dengan pilihan jawaban yang tepat di kolom kanan!',
  ISIAN_SINGKAT: 'Isilah titik-titik atau kolom jawaban berikut dengan jawaban yang singkat dan tepat!',
  ESAI: 'Jawablah pertanyaan uraian berikut secara jelas, runtut, dan lengkap!',
};

/**
 * Menghasilkan Lembar Soal PDF standar administrasi penilaian nasional (A4 Portrait)
 * lengkap dengan Kop & Logo Institusi (identik Modul Persuratan), Identitas, Petunjuk Umum,
 * pengelompokan soal per tipe, serta Halaman Kunci Jawaban terpisah di halaman terakhir.
 */
export async function generateCbtExamPaperPdf(
  questions: ExamPaperQuestionItem[],
  meta: ExamPaperPdfMeta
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
  const mediaMap = new Map<ExamPaperQuestionItem, ReturnType<typeof collectQuestionMediaForPdf>>();
  questions.forEach((q, idx) => mediaMap.set(q, mediaByQuestion[idx]));

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = 210;
  const pageH = 297;
  const marginX = 15;
  const contentW = pageW - marginX * 2;

  let y = drawInstitutionalKopPdf(doc, {
    marginX,
    institution: meta.institution,
    loadedLogo,
  });

  // Judul Naskah Soal
  const examTitleHeading = `NASKAH SOAL ${meta.examTitle.toUpperCase()}`;
  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  if (hasPdfArabicText(examTitleHeading)) {
    y =
      drawRichLatexBlock(doc, examTitleHeading, marginX, y, contentW, {
        fontName: 'times',
        fontStyle: 'bold',
        fontSize: 12,
        lineHeightMm: 5.5,
        defaultAlign: 'center',
      }) + 0.5;
  } else {
    doc.text(examTitleHeading, pageW / 2, y, { align: 'center' });
    y += 5;
  }
  doc.setFont('times', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    `Tahun Pelajaran ${meta.academicYear || '-'}  •  Semester ${formatSemesterLabel(meta.semester)}`,
    pageW / 2,
    y,
    { align: 'center' }
  );
  y += 4;

  const dateLabel = meta.startAt
    ? new Intl.DateTimeFormat('id-ID', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
      }).format(new Date(meta.startAt))
    : '-';

  // Tabel Identitas Ujian 2-Kolom
  const identityRows = [
    ['Mata Pelajaran', meta.subjectName || '-', 'Hari / Tanggal', dateLabel],
    [
      'Kelas / Rombel',
      meta.classroomsLabel || '-',
      'Alokasi Waktu',
      meta.durationMinutes ? `${meta.durationMinutes} Menit` : '-',
    ],
    ['Guru Penyusun', meta.authorName || '-', 'Jumlah Soal', `${questions.length} Butir`],
    [
      'Nama Peserta',
      '...............................................',
      'No. Peserta',
      '...............................................',
    ],
  ];
  const identityHooks = createLatexAutoTableHooks({
    doc,
    rawMatrix: identityRows,
    fontName: 'times',
    fontSize: 9,
    columnWidths: { 1: 58, 3: 58 },
  });
  autoTable(doc, {
    startY: y,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    styles: {
      font: 'times',
      fontSize: 9,
      cellPadding: 1.8,
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { cellWidth: 32, fontStyle: 'bold', fillColor: [248, 250, 252] },
      1: { cellWidth: 58 },
      2: { cellWidth: 32, fontStyle: 'bold', fillColor: [248, 250, 252] },
      3: { cellWidth: 58 },
    },
    body: identityRows,
    ...identityHooks,
  });

  y =
    ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y + 24) +
    3.5;

  // Kotak Petunjuk Umum
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, y, contentW, 21.5, 1.5, 1.5, 'FD');
  doc.setFont('times', 'bold');
  doc.setFontSize(8.8);
  doc.text('PETUNJUK UMUM:', marginX + 3, y + 4.5);
  doc.setFont('times', 'normal');
  doc.setFontSize(8.3);
  doc.text('1. Berdoalah sebelum mulai mengerjakan soal dan tulislah identitas Anda dengan jelas.', marginX + 3, y + 9);
  doc.text('2. Periksa dan bacalah setiap butir soal dengan teliti sebelum menjawab.', marginX + 3, y + 13);
  doc.text('3. Dahulukan menjawab soal-soal yang Anda anggap paling mudah.', marginX + 3, y + 17);
  doc.text('4. Periksa kembali seluruh pekerjaan Anda sebelum diserahkan / dikumpulkan.', marginX + 3, y + 20.5);

  y += 26;

  // Kelompokkan soal sesuai urutan tipe baku
  const orderedWithNum: Array<{ no: number; q: ExamPaperQuestionItem }> = [];
  const groupedSections: Array<{
    type: CbtQuestionType;
    items: Array<{ no: number; q: ExamPaperQuestionItem }>;
  }> = [];

  let runningNo = 1;
  for (const qt of CBT_QUESTION_TYPE_ORDER) {
    const ofType = questions.filter((q) => q.question_type === qt);
    if (ofType.length === 0) continue;
    const mapped = ofType.map((q) => {
      const entry = { no: runningNo++, q };
      orderedWithNum.push(entry);
      return entry;
    });
    groupedSections.push({ type: qt, items: mapped });
  }

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageH - 18) {
      doc.addPage('a4', 'portrait');
      y = 18;
    }
  };

  const handleLinePageBreak = (neededMm: number, currentY: number): number => {
    if (currentY + neededMm > pageH - 18) {
      doc.addPage('a4', 'portrait');
      return 18;
    }
    return currentY;
  };

  // Render setiap bagian tipe soal
  groupedSections.forEach((sec, secIdx) => {
    ensureSpace(18);
    doc.setFillColor(236, 253, 245);
    doc.setDrawColor(6, 95, 70);
    doc.setLineWidth(0.25);
    doc.rect(marginX, y, contentW, 6.5, 'FD');
    doc.setFont('times', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(6, 95, 70);
    doc.text(
      `${ROMAN_NUMERALS[secIdx] || secIdx + 1}. ${CBT_QUESTION_TYPE_LABELS[sec.type].toUpperCase()} (${sec.items.length} Soal)`,
      marginX + 2.5,
      y + 4.5
    );
    y += 9;
    doc.setFont('times', 'italic');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(SECTION_INSTRUCTIONS[sec.type], marginX, y);
    y += 5;
    doc.setTextColor(15, 23, 42);

    for (const { no, q } of sec.items) {
      const hasStemPlain = Boolean(stripHtmlToPlainText(q.content_html || ''));
      const stemSource = hasStemPlain
        ? q.content_html || ''
        : '(Perhatikan gambar/audio pada soal)';
      const stemHasArabic = hasPdfArabicText(stemSource);
      // Pastikan nomor soal + minimal 2 baris awal tidak terpisah di ujung halaman
      ensureSpace(stemHasArabic ? 16 : 12);

      doc.setFont('times', 'bold');
      doc.setFontSize(10);
      doc.text(`${no}.`, marginX, y);
      y =
        drawRichLatexBlock(doc, stemSource, marginX + 7, y, contentW - 7, {
          fontName: 'times',
          fontStyle: 'normal',
          fontSize: 10,
          lineHeightMm: 4.5,
          isHtml: hasStemPlain,
          questionType: q.question_type,
          optionsJson: q.options_json,
          onBeforeLine: handleLinePageBreak,
        }) + 1.5;

      const qMedia = mediaMap.get(q);
      if (qMedia?.hasStemAudio) {
        ensureSpace(8);
        y += drawPdfAudioBadge(doc, marginX + 7, y);
      }
      if (qMedia && qMedia.stemImages.length > 0) {
        for (const imgUrl of qMedia.stemImages) {
          const loadedImg = imageCache.get(imgUrl);
          if (!loadedImg) continue;
          const { drawH } = fitPdfImageDimensions(loadedImg, 110, 52);
          ensureSpace(drawH + 4);
          y += drawPdfImageBlock(doc, loadedImg, marginX + 7, y, 110, 52) + 2.5;
        }
      }

      if (
        (q.question_type === 'PG' || q.question_type === 'PG_KOMPLEKS') &&
        Array.isArray(q.options_json)
      ) {
        const opts = q.options_json as Array<{
          id?: string;
          text?: string;
          imageUrl?: string | null;
          audioUrl?: string | null;
        }>;
        opts.forEach((opt, oi) => {
          const letter = opt.id || String.fromCharCode(65 + oi);
          const inlineOpt = extractInlineMediaFromHtml(opt.text);
          const hasOptAudio = Boolean(opt.audioUrl?.trim()) || inlineOpt.hasAudio;
          const optImgUrls = Array.from(
            new Set([
              ...inlineOpt.imageUrls,
              ...(opt.imageUrl?.trim() ? [opt.imageUrl.trim()] : []),
            ])
          );
          const optBasePlain = stripHtmlToPlainText(opt.text || '');
          const optHasHtml = Boolean(optBasePlain);
          const optFallback =
            optImgUrls.length > 0 ? '(Lihat gambar)' : hasOptAudio ? '' : '(Media)';
          const optSource = optHasHtml
            ? hasOptAudio
              ? `${opt.text || ''} [Lampiran Audio Listening]`
              : opt.text || ''
            : hasOptAudio
            ? `${optFallback ? `${optFallback} ` : ''}[Lampiran Audio Listening]`
            : optFallback;

          const optHasArabic = hasPdfArabicText(optSource);
          ensureSpace(optHasArabic ? 9 : 6.5);
          doc.setFont('times', 'normal');
          doc.setFontSize(9.5);
          doc.setTextColor(15, 23, 42);
          doc.text(`${letter}.`, marginX + 9, y);
          y =
            drawRichLatexBlock(doc, optSource, marginX + 14.5, y, contentW - 15.5, {
              fontName: 'times',
              fontStyle: 'normal',
              fontSize: 9.5,
              lineHeightMm: 4.2,
              isHtml: optHasHtml,
              forceLeftAlign: true,
              onBeforeLine: handleLinePageBreak,
            }) + 0.8;

          for (const optImgUrl of optImgUrls) {
            const loadedOptImg = imageCache.get(optImgUrl);
            if (!loadedOptImg) continue;
            const { drawH } = fitPdfImageDimensions(loadedOptImg, 68, 34);
            ensureSpace(drawH + 3);
            y += drawPdfImageBlock(doc, loadedOptImg, marginX + 14, y, 68, 34) + 2;
          }
        });
        y += 2;
      } else if (q.question_type === 'BENAR_SALAH' && Array.isArray(q.options_json)) {
        const stmts = q.options_json as Array<{
          text?: string;
          imageUrl?: string | null;
          audioUrl?: string | null;
        }>;
        const rawBsRows = stmts.map((s, si) => {
          const inlineSt = extractInlineMediaFromHtml(s.text);
          const hasAudio = Boolean(s.audioUrl?.trim()) || inlineSt.hasAudio;
          const hasText = Boolean(stripHtmlToPlainText(s.text || ''));
          const baseHtml = hasText ? s.text || '' : '(Media)';
          return [
            String(si + 1),
            hasAudio ? `${baseHtml} [Lampiran Audio Listening]` : baseHtml,
            '[   ]',
            '[   ]',
          ];
        });
        const bsHooks = createLatexAutoTableHooks({
          doc,
          rawMatrix: rawBsRows,
          fontName: 'times',
          fontSize: 8.8,
          isHtml: true,
          columnWidths: { 1: contentW - 43 },
        });
        autoTable(doc, {
          startY: y,
          margin: { left: marginX + 7, right: marginX, bottom: 18 },
          theme: 'grid',
          headStyles: {
            fillColor: [241, 245, 249],
            textColor: [15, 23, 42],
            font: 'times',
            fontStyle: 'bold',
            fontSize: 8.5,
            halign: 'center',
          },
          styles: {
            font: 'times',
            fontSize: 8.8,
            cellPadding: 1.8,
            textColor: [15, 23, 42],
            lineColor: [148, 163, 184],
            lineWidth: 0.2,
          },
          columnStyles: {
            0: { cellWidth: 10, halign: 'center' },
            1: { cellWidth: contentW - 43 },
            2: { cellWidth: 13, halign: 'center' },
            3: { cellWidth: 13, halign: 'center' },
          },
          head: [['No', 'Pernyataan', 'Benar', 'Salah']],
          body: rawBsRows.map((r) => [
            r[0],
            formatLatexForPdfFallback(stripHtmlToPlainText(r[1])),
            r[2],
            r[3],
          ]),
          ...bsHooks,
        });
        y =
          ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y) +
          4;

        if (qMedia && qMedia.itemImages.length > 0) {
          for (const item of qMedia.itemImages) {
            const loaded = imageCache.get(item.url);
            if (!loaded) continue;
            const { drawH } = fitPdfImageDimensions(loaded, 66, 32);
            ensureSpace(drawH + 7);
            y += drawPdfImageBlock(doc, loaded, marginX + 7, y, 66, 32, `Gambar ${item.label}`) + 2;
          }
        }
      } else if (q.question_type === 'MENJODOHKAN' && Array.isArray(q.options_json)) {
        const raw = q.options_json as Array<{
          id: string;
          left?: string;
          right?: string;
          isDistractor?: boolean;
          leftAudioUrl?: string | null;
          rightAudioUrl?: string | null;
        }>;
        const lefts = raw.filter((p) => !p.isDistractor);
        const rights = raw
          .map((p, idx) => {
            const hasAudio = Boolean(p.rightAudioUrl?.trim()) || extractInlineMediaFromHtml(p.right).hasAudio;
            const base = stripHtmlToPlainText(p.right || '') || `Pilihan ${idx + 1}`;
            return hasAudio ? `${base} [Lampiran Audio Listening]` : base;
          })
          .sort((a, b) => a.localeCompare(b, 'id'));
        const maxRows = Math.max(lefts.length, rights.length);
        const rawJodohRows = Array.from({ length: maxRows }, (_, ri) => {
          const leftItem = lefts[ri];
          const leftHasAudio =
            leftItem &&
            (Boolean(leftItem.leftAudioUrl?.trim()) || extractInlineMediaFromHtml(leftItem.left).hasAudio);
          const leftBase = leftItem ? stripHtmlToPlainText(leftItem.left || '') || '(Media)' : '';
          return [
            leftItem
              ? `${ri + 1}. ${leftHasAudio ? `${leftBase} [Lampiran Audio Listening]` : leftBase}`
              : '',
            rights[ri] ? `${String.fromCharCode(65 + (ri % 26))}. ${rights[ri]}` : '',
          ];
        });
        const jodohColW = (contentW - 7) / 2;
        const jodohHooks = createLatexAutoTableHooks({
          doc,
          rawMatrix: rawJodohRows,
          fontName: 'times',
          fontSize: 8.8,
          columnWidths: { 0: jodohColW, 1: jodohColW },
          forceLeftColumns: [0, 1],
        });
        autoTable(doc, {
          startY: y,
          margin: { left: marginX + 7, right: marginX, bottom: 18 },
          theme: 'grid',
          headStyles: {
            fillColor: [241, 245, 249],
            textColor: [15, 23, 42],
            font: 'times',
            fontStyle: 'bold',
            fontSize: 8.5,
          },
          styles: {
            font: 'times',
            fontSize: 8.8,
            cellPadding: 1.8,
            textColor: [15, 23, 42],
            lineColor: [148, 163, 184],
            lineWidth: 0.2,
          },
          head: [['Pernyataan (Kiri)', 'Pilihan Pasangan (Kanan)']],
          body: rawJodohRows.map((r) => [
            formatLatexForPdfFallback(r[0]),
            formatLatexForPdfFallback(r[1]),
          ]),
          ...jodohHooks,
        });
        y =
          ((doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY ?? y) +
          4;

        if (qMedia && qMedia.itemImages.length > 0) {
          for (const item of qMedia.itemImages) {
            const loaded = imageCache.get(item.url);
            if (!loaded) continue;
            const { drawH } = fitPdfImageDimensions(loaded, 60, 30);
            ensureSpace(drawH + 7);
            y += drawPdfImageBlock(doc, loaded, marginX + 7, y, 60, 30, `Gambar ${item.label}`) + 2;
          }
        }
      } else if (q.question_type === 'ISIAN_SINGKAT') {
        const clozeBlanks = extractClozeBlanksFromOptions(q.options_json);
        if (clozeBlanks.length > 1) {
          const colCount = 2;
          const rowCount = Math.ceil(clozeBlanks.length / colCount);
          const colW = (contentW - 10) / colCount;
          ensureSpace(rowCount * 6.5 + 3);
          doc.setFont('times', 'normal');
          doc.setFontSize(9);
          const dotW = Math.max(doc.getTextWidth('.'), 0.4);
          for (let bi = 0; bi < clozeBlanks.length; bi += 1) {
            const col = bi % colCount;
            const row = Math.floor(bi / colCount);
            const cellX = marginX + 7 + col * (colW + 3);
            const cellY = y + 1 + row * 6.5;
            const prefix = `(${bi + 1}) `;
            const availW = Math.max(colW - 2 - doc.getTextWidth(prefix), 12);
            const dotCount = Math.max(12, Math.floor(availW / dotW));
            doc.text(`${prefix}${'.'.repeat(dotCount)}`, cellX, cellY);
          }
          y += rowCount * 6.5 + 2;
        } else {
          ensureSpace(8);
          doc.setFontSize(9);
          doc.text(
            'Jawaban: ............................................................................................................',
            marginX + 7,
            y + 1
          );
          y += 7;
        }
      } else {
        // ESAI
        ensureSpace(18);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.2);
        for (let ln = 0; ln < 3; ln += 1) {
          doc.line(marginX + 7, y + 3 + ln * 5, pageW - marginX, y + 3 + ln * 5);
        }
        y += 18;
      }
    }
  });

  // =========================================================================
  // HALAMAN TERAKHIR TERPISAH: KUNCI JAWABAN & PEDOMAN PENSKORAN
  // =========================================================================
  doc.addPage('a4', 'portrait');
  const keyStartY = drawInstitutionalKopPdf(doc, {
    marginX,
    institution: meta.institution,
    loadedLogo,
  });

  doc.setFont('times', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(6, 95, 70);
  doc.text('KUNCI JAWABAN & PEDOMAN PENSKORAN', pageW / 2, keyStartY, { align: 'center' });
  doc.setFont('times', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  const keySubtitle = `${meta.examTitle}  •  Mata Pelajaran: ${meta.subjectName || '-'}  •  Kelas: ${meta.classroomsLabel || '-'}`;
  let keyTableStartY = keyStartY + 9;
  if (hasPdfArabicText(keySubtitle)) {
    keyTableStartY =
      drawRichLatexBlock(doc, keySubtitle, marginX, keyStartY + 5, contentW, {
        fontName: 'times',
        fontStyle: 'normal',
        fontSize: 9.5,
        lineHeightMm: 4.5,
        defaultAlign: 'center',
      }) + 3;
  } else {
    doc.text(keySubtitle, pageW / 2, keyStartY + 5, { align: 'center' });
  }

  const totalWeight = orderedWithNum.reduce((acc, item) => acc + (Number(item.q.weight) || 0), 0);

  const rawKeyRows = orderedWithNum.map(({ no, q }) => [
    String(no),
    CBT_QUESTION_TYPE_LABELS[q.question_type],
    String(q.weight),
    summarizeAnswerKeyForPaper(q),
  ]);
  const keyHooks = createLatexAutoTableHooks({
    doc,
    rawMatrix: rawKeyRows,
    fontName: 'times',
    fontSize: 8.8,
    columnWidths: { 3: contentW - 60 },
  });

  autoTable(doc, {
    startY: keyTableStartY,
    margin: { left: marginX, right: marginX, bottom: 18 },
    theme: 'grid',
    headStyles: {
      fillColor: [6, 95, 70],
      textColor: [255, 255, 255],
      font: 'times',
      fontStyle: 'bold',
      fontSize: 8.8,
      halign: 'center',
    },
    styles: {
      font: 'times',
      fontSize: 8.8,
      cellPadding: 2,
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.2,
      valign: 'top',
    },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: 32 },
      2: { cellWidth: 16, halign: 'center' },
      3: { cellWidth: contentW - 60 },
    },
    head: [['No', 'Bentuk Soal', 'Bobot', 'Kunci Jawaban / Pedoman Penskoran']],
    body: rawKeyRows.map((r) => [r[0], r[1], r[2], formatLatexForPdfFallback(r[3])]),
    ...keyHooks,
    foot: [['', 'TOTAL BOBOT POIN', String(totalWeight), `${orderedWithNum.length} Butir Soal`]],
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      font: 'times',
      fontStyle: 'bold',
      fontSize: 8.8,
    },
  });

  // Footer Nomor Halaman pada seluruh halaman
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Naskah Soal CBT — ${meta.institution?.name || 'SiM-M'}`,
      marginX,
      pageH - 8
    );
    doc.text(`Halaman ${p} dari ${totalPages}`, pageW - marginX, pageH - 8, { align: 'right' });
  }

  const safeName = meta.examTitle
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50);
  doc.save(`lembar-soal-${safeName || 'cbt'}.pdf`);
}
