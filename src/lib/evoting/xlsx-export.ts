import * as XLSX from 'xlsx';
import type { EvotingElectionResultSummary } from '@/lib/evoting/types';

export interface VoterXlsxRow {
  identifier: string;
  identifierType: string;
  name: string;
  className: string;
  birthPlace: string;
  birthDate: string;
  pin?: string;
  hasVoted: boolean;
  votedAt: string;
  isActive: boolean;
}

export function buildVotersXlsxBuffer(rows: VoterXlsxRow[], includePin: boolean): Buffer {
  const sheetRows = rows.map((r, idx) => {
    const base: Record<string, string | number> = {
      No: idx + 1,
      'ID Pemilih (NISN/NIP/Kustom)': r.identifier,
      'Jenis ID': r.identifierType,
      'Nama Lengkap': r.name,
      'Kelas / Unit': r.className,
      'Tempat Lahir': r.birthPlace || '-',
      'Tanggal Lahir': r.birthDate || '-',
    };
    if (includePin) {
      base.PIN = r.pin || '';
    }
    base['Status Voting'] = r.hasVoted ? 'Sudah Memilih' : 'Belum Memilih';
    base['Waktu Memilih'] = r.votedAt ? new Date(r.votedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) : '-';
    base['Status Akun'] = r.isActive ? 'Aktif' : 'Nonaktif';
    return base;
  });

  const ws = XLSX.utils.json_to_sheet(sheetRows);
  ws['!cols'] = [
    { wch: 5 },
    { wch: 24 },
    { wch: 12 },
    { wch: 28 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    ...(includePin ? [{ wch: 10 }] : []),
    { wch: 15 },
    { wch: 20 },
    { wch: 12 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Daftar Pemilih');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

export function buildVoterImportTemplateXlsxBuffer(): Buffer {
  const sample = [
    {
      identifier: '0012345678',
      name: 'Ahmad Fauzi',
      className: 'X-A',
      birthPlace: 'Bandung',
      birthDate: '2010-05-14',
      pin: '12345',
      identifierType: 'nisn',
    },
    {
      identifier: '198501012010011001',
      name: 'Siti Rahmawati, S.Pd',
      className: 'GTK',
      birthPlace: 'Garut',
      birthDate: '1985-01-01',
      pin: '',
      identifierType: 'nip_nuptk',
    },
    {
      identifier: 'KMT-001',
      name: 'H. Abdullah',
      className: 'Komite',
      birthPlace: '',
      birthDate: '',
      pin: '',
      identifierType: 'custom',
    },
  ];

  const ws = XLSX.utils.json_to_sheet(sample);
  ws['!cols'] = [
    { wch: 22 },
    { wch: 28 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 10 },
    { wch: 14 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Template Pemilih');
  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}

export function buildResultsXlsxBuffer(summary: EvotingElectionResultSummary): Buffer {
  const usePoints = summary.election.useClassPoints;

  const rankingRows = summary.candidates.map((c) => {
    const label = c.isEmptyBox
      ? `${c.name} (Kotak Kosong)`
      : c.pairName
        ? `${c.name} & ${c.pairName}`
        : c.name;
    const row: Record<string, string | number> = {
      Peringkat: c.rank,
      'No. Urut': c.orderNumber,
      'Nama Kandidat / Paslon': label,
      'Kelas / Unit': c.isEmptyBox ? '-' : c.pairClassName ? `${c.className} / ${c.pairClassName}` : c.className || '-',
      'Jumlah Suara': c.voteCount,
      'Persentase Suara (%)': c.votePercentage,
    };
    if (usePoints) {
      row['Total Poin'] = c.pointTotal;
      row['Persentase Poin (%)'] = c.pointPercentage;
    }
    return row;
  });

  const statRows: Array<Record<string, string | number>> = [
    { Keterangan: 'Judul Pemilihan', Nilai: summary.election.title },
    { Keterangan: 'Status', Nilai: summary.election.status.toUpperCase() },
    { Keterangan: 'Sistem Bobot Poin', Nilai: usePoints ? 'Aktif (Poin per Kelas/Unit)' : 'Standar (1 Suara = 1 Poin)' },
    { Keterangan: 'Total Pemilih Terdaftar', Nilai: summary.stats.totalVoters },
    { Keterangan: 'Sudah Memilih', Nilai: summary.stats.votedCount },
    { Keterangan: 'Belum Memilih', Nilai: summary.stats.notVotedCount },
    { Keterangan: 'Tingkat Partisipasi (%)', Nilai: summary.stats.participationRate },
    { Keterangan: 'Total Suara Masuk', Nilai: summary.stats.totalVotes },
  ];
  if (usePoints) {
    statRows.push({ Keterangan: 'Total Poin Terkumpul', Nilai: summary.stats.totalPoints });
  }

  const classRows = summary.classBreakdown.map((cls) => {
    const row: Record<string, string | number> = {
      'Kelas / Unit': cls.className,
      'Total Pemilih': cls.totalVoters,
      'Sudah Memilih': cls.votedCount,
      'Belum Memilih': cls.notVotedCount,
      'Partisipasi (%)': cls.participationRate,
    };
    if (usePoints) {
      row['Bobot Poin/Suara'] = cls.pointWeight;
      row['Total Poin'] = cls.totalPoints;
    }
    for (const cand of summary.candidates) {
      row[`Suara No.${cand.orderNumber}`] = cls.candidateVotes[cand.candidateId] || 0;
    }
    return row;
  });

  const wb = XLSX.utils.book_new();
  const wsRank = XLSX.utils.json_to_sheet(rankingRows);
  wsRank['!cols'] = [{ wch: 10 }, { wch: 10 }, { wch: 36 }, { wch: 18 }, { wch: 14 }, { wch: 18 }, { wch: 14 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsRank, 'Perolehan Suara');

  const wsClass = XLSX.utils.json_to_sheet(classRows);
  XLSX.utils.book_append_sheet(wb, wsClass, 'Partisipasi per Kelas');

  const wsStat = XLSX.utils.json_to_sheet(statRows);
  wsStat['!cols'] = [{ wch: 28 }, { wch: 40 }];
  XLSX.utils.book_append_sheet(wb, wsStat, 'Ringkasan Statistik');

  return Buffer.from(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
}
