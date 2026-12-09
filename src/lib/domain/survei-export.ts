import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';

export interface SurveyExportPayload {
  periodTitle: string;
  academicYearLabel: string;
  semester: string;
  mode: 'clean' | 'raw';
  dataHealth: {
    totalResponses: number;
    validCount: number;
    suspectCount: number;
    excludedCount: number;
    validPct: number;
    suspectPct: number;
    excludedPct: number;
  };
  overallAvg: number | null;
  overallLabel: string;
  dimensionScores: Array<{
    respondentGroup: string;
    dimension: string;
    avg: number | null;
    responseCount: number;
    qualityLabel: string;
  }>;
  weeklyActivities: {
    upacaraAvg: number | null;
    rohisAvg: number | null;
    senamAvg: number | null;
  };
  subjectEvaluations: Array<{
    subjectName: string;
    teacherName: string;
    respondentCount: number;
    kAnonymityHidden: boolean;
    avgScore: number | null;
    qualityLabel: string;
  }>;
}

export function sanitizeExcelCell(value: string | number): string | number {
  if (typeof value === 'string' && /^[\t\r\n]*[=+\-@]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function buildSafeExportFilename(
  periodTitle: string,
  mode: 'clean' | 'raw',
  ext: 'xlsx' | 'pdf'
): string {
  const slug =
    periodTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'periode';
  return `laporan-survei-${slug}-${mode}.${ext}`;
}

export function exportSurveyReportToExcel(payload: SurveyExportPayload): void {
  const wb = XLSX.utils.book_new();
  const overallAvgFormatted =
    payload.overallAvg !== null ? Number(payload.overallAvg.toFixed(2)) : '-';

  // Sheet 1: Ringkasan & Kesehatan Data
  const summaryRows: Array<Array<string | number>> = [
    ['Laporan Evaluasi Akhir Semester 360° (Anonim)'],
    ['Periode', payload.periodTitle],
    ['Tahun Ajaran / Semester', `${payload.academicYearLabel} / ${payload.semester}`],
    ['Mode Filter', payload.mode === 'clean' ? 'Data Bersih (VALID)' : 'Seluruh Data Masuk (Mentah)'],
    ['Indeks Mutu Keseluruhan', overallAvgFormatted, payload.overallLabel],
    [],
    ['Kesehatan Data (Quality Control)', 'Jumlah', 'Persentase'],
    ['Total Respons Modul Masuk', payload.dataHealth.totalResponses, '100%'],
    ['Respons Valid (Dihitung)', payload.dataHealth.validCount, `${payload.dataHealth.validPct}%`],
    ['Respons Suspect (Tinjauan)', payload.dataHealth.suspectCount, `${payload.dataHealth.suspectPct}%`],
    ['Respons Excluded (Dikecualikan)', payload.dataHealth.excludedCount, `${payload.dataHealth.excludedPct}%`],
    [],
    ['Kegiatan Rutin Mingguan (Terpisah)', 'Skor Rata-Rata'],
    ['Upacara Bendera Hari Senin (S-K01..S-K04)', payload.weeklyActivities.upacaraAvg ?? '-'],
    ['Rohis Hari Jumat (S-K05..S-K08)', payload.weeklyActivities.rohisAvg ?? '-'],
    ['Senam Pagi Bersama Hari Sabtu (S-K09..S-K12)', payload.weeklyActivities.senamAvg ?? '-'],
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(
    summaryRows.map((row) => row.map(sanitizeExcelCell))
  );
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan Mutu');

  // Sheet 2: Skor per Dimensi
  const dimRows: Array<Array<string | number>> = [
    ['Kelompok Responden', 'Dimensi', 'Jumlah Respons', 'Skor Rata-Rata (1-4)', 'Kategori Mutu'],
    ...payload.dimensionScores.map((d) => [
      d.respondentGroup,
      d.dimension,
      d.responseCount,
      d.avg ?? '-',
      d.qualityLabel,
    ]),
  ];
  const wsDim = XLSX.utils.aoa_to_sheet(
    dimRows.map((row) => row.map(sanitizeExcelCell))
  );
  XLSX.utils.book_append_sheet(wb, wsDim, 'Skor Dimensi');

  // Sheet 3: Evaluasi Mapel (K-Anonymity)
  const mapelRows: Array<Array<string | number>> = [
    ['Mata Pelajaran', 'Guru Pengampu', 'Jumlah Penilai', 'Skor Rata-Rata (1-4)', 'Kategori Mutu'],
    ...payload.subjectEvaluations.map((s) => [
      s.subjectName,
      s.teacherName,
      s.respondentCount,
      s.kAnonymityHidden ? 'Tersembunyi (K-Anonymity)' : s.avgScore ?? '-',
      s.kAnonymityHidden ? 'Sampel < Ambang' : s.qualityLabel,
    ]),
  ];
  const wsMapel = XLSX.utils.aoa_to_sheet(
    mapelRows.map((row) => row.map(sanitizeExcelCell))
  );
  XLSX.utils.book_append_sheet(wb, wsMapel, 'Evaluasi Mapel');

  XLSX.writeFile(
    wb,
    buildSafeExportFilename(payload.periodTitle, payload.mode, 'xlsx')
  );
}

export function exportSurveyReportToPdf(payload: SurveyExportPayload): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFontSize(14);
  doc.setFont('helvetica', 'bold');
  doc.text('Laporan Evaluasi Akhir Semester 360° (Anonim)', 14, 16);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'normal');
  doc.text(
    `${payload.periodTitle} • TA ${payload.academicYearLabel} (${payload.semester})`,
    14,
    22
  );
  const overallAvgText =
    payload.overallAvg !== null ? payload.overallAvg.toFixed(2) : '-';
  doc.text(
    `Mode: ${payload.mode === 'clean' ? 'Data Bersih (VALID)' : 'Seluruh Data (Mentah)'} • Indeks Mutu: ${overallAvgText} (${payload.overallLabel})`,
    14,
    27
  );
  doc.text(
    `Data Health: Valid ${payload.dataHealth.validCount} (${payload.dataHealth.validPct}%), Suspect ${payload.dataHealth.suspectCount} (${payload.dataHealth.suspectPct}%), Excluded ${payload.dataHealth.excludedCount} (${payload.dataHealth.excludedPct}%)`,
    14,
    32
  );

  autoTable(doc, {
    startY: 38,
    head: [['Kelompok', 'Dimensi Evaluasi', 'Respons', 'Skor', 'Kategori Mutu']],
    body: payload.dimensionScores.map((d) => [
      d.respondentGroup,
      d.dimension,
      String(d.responseCount),
      d.avg !== null ? d.avg.toFixed(2) : '-',
      d.qualityLabel,
    ]),
    styles: { fontSize: 8.5 },
    headStyles: { fillColor: [5, 150, 105] },
  });

  const lastY =
    (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
      ?.finalY ?? 120;

  autoTable(doc, {
    startY: lastY + 8,
    head: [['Kegiatan Rutin Mingguan', 'Skor Rata-Rata (1–4)']],
    body: [
      [
        'Upacara Bendera Hari Senin (S-K01..S-K04)',
        payload.weeklyActivities.upacaraAvg?.toFixed(2) ?? '-',
      ],
      [
        'Rohis Hari Jumat (S-K05..S-K08)',
        payload.weeklyActivities.rohisAvg?.toFixed(2) ?? '-',
      ],
      [
        'Senam Pagi Bersama Hari Sabtu (S-K09..S-K12)',
        payload.weeklyActivities.senamAvg?.toFixed(2) ?? '-',
      ],
    ],
    styles: { fontSize: 8.5 },
    headStyles: { fillColor: [15, 118, 110] },
  });

  if (payload.subjectEvaluations.length > 0) {
    const afterWeeklyY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable
        ?.finalY ?? lastY + 42;

    autoTable(doc, {
      startY: afterWeeklyY + 8,
      head: [
        [
          'Mata Pelajaran',
          'Guru Pengampu',
          'Penilai',
          'Skor (1–4)',
          'Kategori Mutu',
        ],
      ],
      body: payload.subjectEvaluations.map((s) => [
        s.subjectName,
        s.teacherName,
        String(s.respondentCount),
        s.kAnonymityHidden
          ? 'Tersembunyi (K-Anonymity)'
          : s.avgScore !== null
            ? s.avgScore.toFixed(2)
            : '-',
        s.kAnonymityHidden ? 'Sampel < Ambang' : s.qualityLabel,
      ]),
      styles: { fontSize: 8 },
      headStyles: { fillColor: [30, 64, 175] },
    });
  }

  doc.save(buildSafeExportFilename(payload.periodTitle, payload.mode, 'pdf'));
}
