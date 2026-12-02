import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CBT_COGNITIVE_LEVEL_LABELS,
  CBT_QUESTION_TYPE_LABELS,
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
}

function summarizeAnswerKey(q: BlueprintQuestionItem): string {
  const key = q.answer_key_json || {};
  if (q.question_type === 'PG') {
    return `Opsi ${String(key.correctOptionId || '-')}`;
  }
  if (q.question_type === 'PG_KOMPLEKS') {
    const ids = Array.isArray(key.correctOptionIds) ? (key.correctOptionIds as string[]) : [];
    return ids.length > 0 ? `Opsi ${ids.join(', ')}` : '-';
  }
  if (q.question_type === 'BENAR_SALAH') {
    const st = (key.statements || {}) as Record<string, boolean>;
    return Object.entries(st)
      .map(([k, v]) => `${k}:${v ? 'B' : 'S'}`)
      .join(', ') || '-';
  }
  if (q.question_type === 'MENJODOHKAN') {
    const pairs = (key.pairs || {}) as Record<string, string>;
    return Object.entries(pairs)
      .map(([k, v]) => `${k}->${stripHtmlToPlainText(v)}`)
      .join('; ') || '-';
  }
  if (q.question_type === 'ISIAN_SINGKAT') {
    if (Array.isArray(key.blanks) && key.blanks.length > 0) {
      return (key.blanks as Array<{ label?: string; acceptedAnswers?: string[] }>)
        .map((b, i) => `${b.label || `Isian ${i + 1}`}: ${(b.acceptedAnswers || []).join('/')}`)
        .join(' | ');
    }
    const acc = Array.isArray(key.acceptedAnswers) ? (key.acceptedAnswers as string[]) : [];
    return acc.join(' / ') || '-';
  }
  return q.essay_rubric ? `Rubrik: ${stripHtmlToPlainText(q.essay_rubric).slice(0, 140)}` : 'Penilaian Manual Esai';
}

/**
 * Menghasilkan PDF Kisi-Kisi Penulisan Soal & Kartu Soal CBT (siap cetak untuk administrasi/akreditasi).
 */
export function generateCbtBlueprintPdf(
  questions: BlueprintQuestionItem[],
  meta: BlueprintPdfMeta
) {
  if (questions.length === 0) return;

  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = 297;
  const marginX = 14;

  // Halaman 1+: Tabel Kisi-Kisi Soal
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('KISI-KISI PENULISAN SOAL UJIAN CBT', pageW / 2, 15, { align: 'center' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.text(
    `Ujian: ${meta.examTitle}  |  Mapel: ${meta.subjectName || '-'}${
      meta.classroomsLabel ? `  |  Kelas: ${meta.classroomsLabel}` : ''
    }  |  Total: ${questions.length} Butir`,
    pageW / 2,
    21,
    { align: 'center' }
  );

  autoTable(doc, {
    startY: 26,
    margin: { left: marginX, right: marginX },
    theme: 'grid',
    headStyles: { fillColor: [6, 95, 70], fontSize: 8.5 },
    styles: { fontSize: 8.2, cellPadding: 2, valign: 'top' },
    columnStyles: {
      0: { cellWidth: 12, halign: 'center' },
      1: { cellWidth: 72 },
      2: { cellWidth: 38 },
      3: { cellWidth: 32 },
      4: { cellWidth: 16, halign: 'center' },
      5: { cellWidth: 99 },
    },
    head: [['No', 'KD / Tujuan Pembelajaran (TP)', 'Level Kognitif', 'Bentuk Soal', 'Bobot', 'Ringkasan Indikator / Kunci']],
    body: questions.map((q, idx) => [
      String(idx + 1),
      q.kd_tp?.trim() || '(Belum diisi)',
      q.cognitive_level ? CBT_COGNITIVE_LEVEL_LABELS[q.cognitive_level] : '-',
      CBT_QUESTION_TYPE_LABELS[q.question_type],
      String(q.weight),
      summarizeAnswerKey(q),
    ]),
  });

  // Halaman Berikutnya: Kartu Soal (2 kartu per halaman landscape)
  questions.forEach((q, idx) => {
    const isTopCard = idx % 2 === 0;
    if (isTopCard) {
      doc.addPage('a4', 'landscape');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('KARTU SOAL UJIAN CBT', pageW / 2, 13, { align: 'center' });
    }
    const startY = isTopCard ? 18 : 112;
    const stemPlain = stripHtmlToPlainText(q.content_html).slice(0, 380);

    autoTable(doc, {
      startY,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      styles: { fontSize: 8.2, cellPadding: 2.2, textColor: [15, 23, 42] },
      columnStyles: {
        0: { cellWidth: 44, fontStyle: 'bold', fillColor: [248, 250, 252] },
        1: { cellWidth: 90 },
        2: { cellWidth: 38, fontStyle: 'bold', fillColor: [248, 250, 252] },
        3: { cellWidth: 97 },
      },
      body: [
        [
          `Kartu Soal No. ${idx + 1}`,
          `Ujian: ${meta.examTitle}`,
          'Bentuk & Bobot',
          `${CBT_QUESTION_TYPE_LABELS[q.question_type]} (${q.weight} poin)`,
        ],
        [
          'KD / Tujuan Pembelajaran',
          q.kd_tp?.trim() || '-',
          'Level Kognitif',
          q.cognitive_level ? CBT_COGNITIVE_LEVEL_LABELS[q.cognitive_level] : '-',
        ],
        [
          'Rumusan Butir Soal',
          { content: stemPlain || '(Media/Lampiran)', colSpan: 3 },
        ],
        [
          'Kunci / Pedoman Skor',
          { content: summarizeAnswerKey(q), colSpan: 3 },
        ],
      ],
    });
  });

  const slug = meta.examTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
  doc.save(`kisi-kisi-kartu-soal-${slug}-${new Date().toISOString().slice(0, 10)}.pdf`);
}
