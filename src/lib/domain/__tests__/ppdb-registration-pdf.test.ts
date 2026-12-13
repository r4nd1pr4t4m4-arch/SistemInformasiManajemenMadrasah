import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildRegistrationPdfFileName,
  buildStatusCheckUrl,
  classifyRegistrationStatus,
  extractTargetGradeFromNotes,
  formatTargetGradeLabel,
  resolveTargetGrade,
  sanitizePdfText,
} from '@/lib/ppdb/registration-card-utils';
import { generateRegistrationPdf } from '@/lib/ppdb/registration-pdf';
import { DEFAULT_INSTITUTION_SETTINGS } from '@/lib/data/demo-seed';

test('classifyRegistrationStatus prioritizes negative statuses over LULUS', () => {
  assert.equal(classifyRegistrationStatus('TIDAK_LULUS'), 'rejected');
  assert.equal(classifyRegistrationStatus('DITOLAK'), 'rejected');
  assert.equal(classifyRegistrationStatus('GUGUR'), 'rejected');
  assert.equal(classifyRegistrationStatus('LULUS'), 'approved');
  assert.equal(classifyRegistrationStatus('DITERIMA'), 'approved');
  assert.equal(classifyRegistrationStatus('TERVERIFIKASI'), 'approved');
  assert.equal(classifyRegistrationStatus('CADANGAN'), 'waitlist');
  assert.equal(classifyRegistrationStatus('MENUNGGU_VERIFIKASI'), 'pending');
  assert.equal(classifyRegistrationStatus('PERLU_PERBAIKAN'), 'pending');
});

test('extractTargetGradeFromNotes & resolveTargetGrade handle mutasi notes cleanly', () => {
  assert.equal(
    extractTargetGradeFromNotes('Kelas Tujuan: VIII | Alasan Mutasi: Mutasi Kerja'),
    'VIII'
  );
  assert.equal(extractTargetGradeFromNotes('Catatan biasa tanpa kelas'), null);
  assert.equal(
    resolveTargetGrade({
      pathway: 'MUTASI',
      targetGrade: null,
      notes: 'Kelas Tujuan: Kelas VII | Alasan: Pindah Domisili',
    }),
    'Kelas VII'
  );
  assert.equal(
    resolveTargetGrade({
      pathway: 'DOMISILI',
      targetGrade: 'VII',
      notes: 'Kelas Tujuan: VII',
    }),
    null
  );
  assert.equal(formatTargetGradeLabel('Kelas VIII'), 'Kelas VIII');
  assert.equal(formatTargetGradeLabel('VIII'), 'Kelas VIII');
});

test('sanitizePdfText strips emojis and normalizes curly quotes for WinAnsi safety', () => {
  assert.equal(
    sanitizePdfText('  Budi “Santoso” — Lulus 🎓✅\nSelamat!  '),
    'Budi "Santoso" - Lulus Selamat!'
  );
  assert.equal(sanitizePdfText('NPSN: 12345 • Akreditasi A'), 'NPSN: 12345 • Akreditasi A');
});

test('buildRegistrationPdfFileName & buildStatusCheckUrl generate distinct PPDB and Mutasi outputs', () => {
  assert.equal(
    buildRegistrationPdfFileName({
      pathway: 'DOMISILI',
      registrationNumber: 'PPDB-2026-123456',
      fullName: 'Aisyah Putri Ramadhani',
    }),
    'Kartu-Bukti-PPDB-PPDB-2026-123456-Aisyah-Putri-Ramadhani.pdf'
  );
  assert.equal(
    buildRegistrationPdfFileName({
      pathway: 'MUTASI',
      registrationNumber: 'MUTASI-2026-654321',
      fullName: 'Ahmad Fauzi',
    }),
    'Bukti-Mutasi-MUTASI-2026-654321-Ahmad-Fauzi.pdf'
  );
  assert.equal(
    buildStatusCheckUrl(
      { pathway: 'DOMISILI', registrationNumber: 'PPDB-2026-123456' },
      { origin: 'https://sekolah.sch.id' }
    ),
    'https://sekolah.sch.id/ppdb?code=PPDB-2026-123456'
  );
  assert.equal(
    buildStatusCheckUrl(
      { pathway: 'MUTASI', registrationNumber: 'MUTASI-2026-654321' },
      { websiteUrl: 'sekolah.sch.id/' }
    ),
    'https://sekolah.sch.id/ppdb/mutasi?code=MUTASI-2026-654321'
  );
});

test('generateRegistrationPdf renders valid single-page A4 PDF for PPDB and Mutasi edge cases', async () => {
  const school = {
    ...DEFAULT_INSTITUTION_SETTINGS,
    name: 'MADRASAH TSANAWIYAH NEGERI CONTOH KOTA NUSANTARA RAYA',
    short_name: 'MTsN Contoh Nusantara',
    npsn: '20201234',
    nsm: '121132010001',
    accreditation: 'A',
    accreditation_year: 2025,
    address: 'Jl. Pendidikan Modern No. 123, Kecamatan Cendekia, Kota Nusantara 12345',
    phone: '(021) 555-0199',
    email: 'info@mtsncontoh.sch.id',
    website_url: 'https://mtsncontoh.sch.id',
    logo_url: null,
  };

  const ppdbDoc = await generateRegistrationPdf(
    {
      registrationNumber: 'PPDB-2026-908172',
      fullName: 'Muhammad Fathurrahman Al-Fatih Ramadhani 🎓',
      nisn: '0123456789',
      pathway: 'PRESTASI',
      previousSchool: 'SD Negeri Percontohan Nusantara 01 Pagi',
      parentName: 'H. Abdullah Rahman, S.Pd',
      parentPhone: '081234567890',
      status: 'TIDAK_LULUS',
      createdAt: '2026-06-15T08:30:00.000Z',
      periodName: 'PPDB Tahun Ajaran 2026/2027 - Gelombang 1',
      notes: 'Berkas lengkap ✅. Silakan mengikuti seleksi gelombang berikutnya jika tersedia.',
      documents: Array.from({ length: 10 }, (_, idx) => ({
        label: `Dokumen Persyaratan Ke-${idx + 1} (Scan Asli Berwarna).pdf`,
        verified: idx % 2 === 0,
      })),
    },
    school
  );

  assert.equal(ppdbDoc.getNumberOfPages(), 1);
  assert.ok(ppdbDoc.output('arraybuffer').byteLength > 2000);

  const mutasiDoc = await generateRegistrationPdf(
    {
      registrationNumber: 'MUTASI-2026-554433',
      fullName: 'Siti Aisyah',
      nisn: '0987654321',
      pathway: 'MUTASI',
      previousSchool: 'SMP Negeri 2 Bandung',
      parentName: 'Ibu Kartini',
      parentPhone: '085612345678',
      status: 'MENUNGGU_VERIFIKASI',
      createdAt: '2026-07-02T10:00:00.000Z',
      periodName: 'PPDB Tahun Ajaran 2026/2027',
      targetGrade: 'VIII',
      notes: 'Kelas Tujuan: VIII | Alasan: Mutasi Kerja Orang Tua',
      documents: [
        { label: 'Surat Keterangan Pindah', verified: true },
        { label: 'Rapor Semester Terakhir', verified: false },
      ],
    },
    school
  );

  assert.equal(mutasiDoc.getNumberOfPages(), 1);
  assert.ok(mutasiDoc.output('arraybuffer').byteLength > 2000);
});
