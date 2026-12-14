import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_KOPERASI_PRODUCT_IMAGES,
  buildLightboxDownloadFileName,
  buildProductLightboxSlides,
  isPdfMediaUrl,
  normalizeProductImageKeys,
} from '@/lib/koperasi/media-utils';
import {
  buildKoperasiDocVerificationUrl,
  computeKoperasiPdfSha256,
  generateKoperasiDocReferenceCode,
  stampKoperasiPdfVerification,
} from '@/lib/koperasi/document-stamper';
import { buildInstallmentAgreementPdfWithLayout } from '@/lib/koperasi/agreement-pdf';
import { buildKoperasiReportPdfWithLayout } from '@/lib/koperasi/report-pdf';

test('normalizeProductImageKeys menormalkan array, dedupe, batas maks. 8, dan fallback legacy image_key', () => {
  const many = Array.from({ length: 12 }, (_, i) => `koperasi-products/img-${i + 1}.jpg`);
  const capped = normalizeProductImageKeys(many, null);
  assert.equal(capped.length, MAX_KOPERASI_PRODUCT_IMAGES);
  assert.equal(capped[0], 'koperasi-products/img-1.jpg');
  assert.equal(capped[7], 'koperasi-products/img-8.jpg');

  const deduped = normalizeProductImageKeys(
    ['koperasi-products/a.jpg', ' koperasi-products/a.jpg ', '', 'koperasi-products/b.png'],
    null
  );
  assert.deepEqual(deduped, ['koperasi-products/a.jpg', 'koperasi-products/b.png']);

  const fallback = normalizeProductImageKeys([], 'koperasi-products/legacy.webp');
  assert.deepEqual(fallback, ['koperasi-products/legacy.webp']);

  const cleared = normalizeProductImageKeys([], null);
  assert.deepEqual(cleared, []);
});

test('isPdfMediaUrl mendeteksi URL PDF secara akurat termasuk query string dan hash', () => {
  assert.equal(isPdfMediaUrl('/api/koperasi/media/koperasi-payment-proofs/bukti.pdf'), true);
  assert.equal(isPdfMediaUrl('/api/koperasi/media/koperasi-payment-proofs/BUKTI.PDF?v=2#page=1'), true);
  assert.equal(isPdfMediaUrl('data:application/pdf;base64,JVBERi0x'), true);
  assert.equal(isPdfMediaUrl('/api/koperasi/media/koperasi-payment-proofs/struk.jpg'), false);
  assert.equal(isPdfMediaUrl('/api/koperasi/media/koperasi-payment-proofs/struk.webp?pdf=1'), false);
  assert.equal(isPdfMediaUrl(''), false);
});

test('buildLightboxDownloadFileName dan buildProductLightboxSlides menyusun nama file & slide rapi', () => {
  assert.equal(
    buildLightboxDownloadFileName('QRIS Koperasi Madrasah!', '/api/koperasi/media/koperasi-qris/q.png'),
    'qris-koperasi-madrasah.png'
  );
  assert.equal(
    buildLightboxDownloadFileName('Bukti TRX-001', '/api/koperasi/media/x', 'image/webp'),
    'bukti-trx-001.webp'
  );

  const slides = buildProductLightboxSlides({
    name: 'Seragam Pramuka',
    categoryName: 'Seragam',
    priceLabel: 'Rp 150.000',
    imageUrls: ['/a.jpg', '/b.jpg', '/a.jpg'],
  });
  assert.equal(slides.length, 2);
  assert.equal(slides[0].subtitle, 'Seragam • Rp 150.000');
  assert.equal(slides[0].downloadFileName, 'Seragam Pramuka-foto-1');
  assert.equal(slides[1].downloadFileName, 'Seragam Pramuka-foto-2');
});

test('generateKoperasiDocReferenceCode dan buildKoperasiDocVerificationUrl sesuai format /verifikasi', () => {
  const fixedDate = new Date('2026-12-14T10:00:00Z');
  const prjRef = generateKoperasiDocReferenceCode('KOPERASI_PERJANJIAN', fixedDate);
  const lapRef = generateKoperasiDocReferenceCode('KOPERASI_LAPORAN', fixedDate);

  assert.match(prjRef, /^KOP-PRJ-202612-[A-F0-9]{6}$/);
  assert.match(lapRef, /^KOP-LAP-202612-[A-F0-9]{6}$/);

  const url = buildKoperasiDocVerificationUrl('KOPERASI_LAPORAN', lapRef);
  assert.ok(url.includes('/verifikasi?'));
  assert.ok(url.includes(`ref=${lapRef}`));
  assert.ok(url.includes('type=KOPERASI_LAPORAN'));
});

test('PDF generator & stamper Koperasi menghasilkan buffer PDF valid untuk ISSUED dan SIGNED dengan SHA-256 berbeda', async () => {
  const { buffer: baseAgreement, stampBoxMm } = buildInstallmentAgreementPdfWithLayout({
    namaKoperasi: 'Koperasi Madrasah Al-Ikhlas',
    alamatKoperasi: 'Jl. Pendidikan No. 1',
    installmentCode: 'CCL-2026-001',
    memberCode: 'KOP-2026-0001',
    memberName: 'Ahmad Fauzi',
    memberCategory: 'Guru',
    memberPhone: '081234567890',
    productName: 'Laptop Kerja',
    cashPrice: 6000000,
    tenorMonths: 6,
    monthlyAmount: 1000000,
    totalAmount: 6000000,
    approvedAt: '2026-12-14T00:00:00Z',
    schedules: [
      { installment_number: 1, due_date: '2027-01-14', base_amount: 1000000 },
      { installment_number: 2, due_date: '2027-02-14', base_amount: 1000000 },
    ],
  });

  const issued = await stampKoperasiPdfVerification({
    pdfBytes: baseAgreement,
    docType: 'KOPERASI_PERJANJIAN',
    referenceCode: 'KOP-PRJ-202612-ABCDEF',
    status: 'ISSUED',
    namaKoperasi: 'Koperasi Madrasah Al-Ikhlas',
    stampBoxMm,
  });

  const signed = await stampKoperasiPdfVerification({
    pdfBytes: issued.buffer,
    docType: 'KOPERASI_PERJANJIAN',
    referenceCode: 'KOP-PRJ-202612-ABCDEF',
    status: 'SIGNED',
    namaKoperasi: 'Koperasi Madrasah Al-Ikhlas',
    stampBoxMm,
    signatoryName: 'H. Budi Santoso',
    signatoryTitle: 'Ketua Koperasi',
    signatoryNip: '198001012005011001',
    signedAt: new Date('2026-12-14T12:00:00Z'),
  });

  assert.equal(issued.buffer.subarray(0, 4).toString('ascii'), '%PDF');
  assert.equal(signed.buffer.subarray(0, 4).toString('ascii'), '%PDF');
  assert.equal(issued.sha256, computeKoperasiPdfSha256(issued.buffer));
  assert.equal(signed.sha256, computeKoperasiPdfSha256(signed.buffer));
  assert.notEqual(issued.sha256, signed.sha256);

  const { buffer: baseReport, stampBoxMm: reportBox } = buildKoperasiReportPdfWithLayout({
    namaKoperasi: 'Koperasi Madrasah Al-Ikhlas',
    alamatKoperasi: 'Jl. Pendidikan No. 1',
    reportType: 'RINGKASAN',
    periodLabel: '2026-12',
    generatedAt: new Date('2026-12-14T12:00:00Z'),
    rows: [{ Metrik: 'Total Omzet', Nilai: 'Rp 10.000.000' }],
  });

  const stampedReport = await stampKoperasiPdfVerification({
    pdfBytes: baseReport,
    docType: 'KOPERASI_LAPORAN',
    referenceCode: 'KOP-LAP-202612-123456',
    status: 'SIGNED',
    namaKoperasi: 'Koperasi Madrasah Al-Ikhlas',
    stampBoxMm: reportBox,
    signatoryName: 'Siti Aminah',
    signatoryTitle: 'Bendahara Koperasi',
  });
  assert.equal(stampedReport.buffer.subarray(0, 4).toString('ascii'), '%PDF');
  assert.equal(stampedReport.sha256.length, 64);
});
