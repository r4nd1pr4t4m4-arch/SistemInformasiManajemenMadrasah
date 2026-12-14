import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import {
  deleteKoperasiR2Object,
  getKoperasiR2Object,
  isKoperasiR2Configured,
  toKoperasiMediaProxyUrl,
  uploadBufferToKoperasiR2,
} from '@/lib/storage/koperasi-r2';
import {
  fetchKoperasiSignatoryOptions,
  getKoperasiTteAuthCapabilities,
  verifyKoperasiTteCredential,
} from '@/lib/koperasi/document-auth';
import {
  generateKoperasiDocReferenceCode,
  stampKoperasiPdfVerification,
  type KoperasiStampBoxMm,
} from '@/lib/koperasi/document-stamper';
import {
  buildKoperasiReportPdfWithLayout,
  getKoperasiReportDisplayTitle,
} from '@/lib/koperasi/report-pdf';
import type { KoperasiReportSubType } from '@/lib/koperasi/types';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private' },
  });
}

function toWibDate(iso: string): Date | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(d.getTime() + 7 * 60 * 60 * 1000);
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

function isMissingDocTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    String(err.message || '').toLowerCase().includes('koperasi_document_verifications')
  );
}

const GenerateReportSchema = z.object({
  action: z.literal('GENERATE_REPORT_PDF'),
  reportType: z.enum(['RINGKASAN', 'SIMPANAN', 'TRANSAKSI', 'CICILAN']),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(0).max(12),
  signImmediately: z.boolean().optional().default(false),
  signatoryName: z.string().trim().max(160).optional(),
  signatoryTitle: z.string().trim().max(160).optional(),
  signatoryNip: z.string().trim().max(60).optional().nullable(),
  approvalMethod: z.enum(['PASSPHRASE', 'PASSWORD']).optional(),
  credential: z.string().max(200).optional(),
});

const SignTteSchema = z.object({
  action: z.literal('SIGN_TTE'),
  documentId: z.string().uuid('ID dokumen tidak valid.'),
  signatoryName: z.string().trim().min(2, 'Nama penandatangan wajib diisi.').max(160),
  signatoryTitle: z.string().trim().min(2, 'Jabatan penandatangan wajib diisi.').max(160),
  signatoryNip: z.string().trim().max(60).optional().nullable(),
  approvalMethod: z.enum(['PASSPHRASE', 'PASSWORD']),
  credential: z.string().min(1, 'Kredensial verifikasi wajib diisi.').max(200),
});

const RevokeDocSchema = z.object({
  action: z.literal('REVOKE'),
  documentId: z.string().uuid('ID dokumen tidak valid.'),
  reason: z.string().trim().min(3, 'Alasan pencabutan minimal 3 karakter.').max(300),
});

export async function GET(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const canApproveCicilan = session.permissions.includes('approve_cicilan');
    const canLihatLaporan = session.permissions.includes('lihat_laporan');
    if (!canApproveCicilan && !canLihatLaporan) {
      return jsonNoStore({ error: 'Akses ditolak.' }, 403);
    }

    const { searchParams } = new URL(request.url);
    const docType = searchParams.get('docType')?.trim().toUpperCase() || '';
    const sourceId = searchParams.get('sourceId')?.trim() || '';
    const includeMeta = searchParams.get('meta') !== '0';

    const db5 = createKoperasiSupabaseAdminClient();
    let query = db5
      .from('koperasi_document_verifications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);

    if (docType === 'KOPERASI_LAPORAN') {
      if (!canLihatLaporan) return jsonNoStore({ error: 'Izin lihat_laporan diperlukan.' }, 403);
      query = query.eq('doc_type', 'KOPERASI_LAPORAN');
    } else if (docType === 'KOPERASI_PERJANJIAN') {
      if (!canApproveCicilan) return jsonNoStore({ error: 'Izin approve_cicilan diperlukan.' }, 403);
      query = query.eq('doc_type', 'KOPERASI_PERJANJIAN');
    } else if (!canLihatLaporan && canApproveCicilan) {
      query = query.eq('doc_type', 'KOPERASI_PERJANJIAN');
    } else if (canLihatLaporan && !canApproveCicilan) {
      query = query.eq('doc_type', 'KOPERASI_LAPORAN');
    }

    if (sourceId && UUID_REGEX.test(sourceId)) {
      query = query.eq('source_id', sourceId);
    }

    const [docRes, signatories, capabilities] = await Promise.all([
      query,
      includeMeta ? fetchKoperasiSignatoryOptions(session) : Promise.resolve([]),
      includeMeta ? getKoperasiTteAuthCapabilities(session.userId) : Promise.resolve({ hasPassphrase: false }),
    ]);

    if (docRes.error) {
      if (isMissingDocTableError(docRes.error)) {
        return jsonNoStore({
          documents: [],
          signatories,
          capabilities,
          migrationPending: true,
        });
      }
      return jsonNoStore({ error: 'Gagal memuat riwayat dokumen verifikasi Koperasi.' }, 500);
    }

    const documents = (docRes.data || []).map((row) => ({
      ...row,
      pdf_url: row.pdf_key ? toKoperasiMediaProxyUrl(String(row.pdf_key)) : null,
    }));

    return jsonNoStore({
      documents,
      signatories,
      capabilities,
      migrationPending: false,
    });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memuat dokumen Koperasi.' }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const rawBody = await request.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object') {
      return jsonNoStore({ error: 'Payload tidak valid.' }, 400);
    }

    const action = String((rawBody as { action?: string }).action || '');
    const db5 = createKoperasiSupabaseAdminClient();
    const config = await getKoperasiConfig();

    // =========================================================================
    // 1. GENERATE_REPORT_PDF (Server-side PDF untuk 4 Laporan + opsional TTE langsung)
    // =========================================================================
    if (action === 'GENERATE_REPORT_PDF') {
      if (!session.permissions.includes('lihat_laporan')) {
        return jsonNoStore({ error: 'Izin lihat_laporan diperlukan.' }, 403);
      }
      if (!isKoperasiR2Configured()) {
        return jsonNoStore({ error: 'R2 Koperasi belum dikonfigurasi.' }, 503);
      }

      const parsed = GenerateReportSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonNoStore(
          { error: parsed.error.issues[0]?.message || 'Parameter laporan PDF tidak valid.' },
          400
        );
      }

      const input = parsed.data;
      const reportType: KoperasiReportSubType = input.reportType;
      const year = input.year;
      const month = input.month;
      const periodLabel = month > 0 ? `${year}-${String(month).padStart(2, '0')}` : `${year}`;

      if (input.signImmediately) {
        if (!input.signatoryName?.trim() || !input.signatoryTitle?.trim()) {
          return jsonNoStore({ error: 'Nama dan jabatan penandatangan TTE wajib dipilih.' }, 400);
        }
        if (!input.approvalMethod || !input.credential?.trim()) {
          return jsonNoStore({ error: 'Metode dan kredensial verifikasi TTE wajib diisi.' }, 400);
        }
        const authRes = await verifyKoperasiTteCredential({
          session,
          method: input.approvalMethod,
          credential: input.credential,
        });
        if (!authRes.ok) {
          return jsonNoStore(
            { error: authRes.error || 'Verifikasi TTE gagal.' },
            authRes.rateLimited ? 429 : 403
          );
        }
      }

      // Ambil data laporan langsung dari DB-5 agar terjamin keabsahannya
      const [
        { data: trxRows },
        { data: instRows },
        { data: schedRows },
        { data: savRows },
        { data: members },
      ] = await Promise.all([
        db5.from('koperasi_transactions').select('*').order('created_at', { ascending: false }),
        db5.from('koperasi_installments').select('*').order('created_at', { ascending: false }),
        db5.from('koperasi_installment_schedules').select('grand_total, status, paid_at'),
        db5.from('koperasi_savings_ledger').select('*').order('created_at', { ascending: false }),
        db5
          .from('koperasi_members')
          .select('status, simpanan_pokok, simpanan_wajib, simpanan_sukarela')
          .is('deleted_at', null),
      ]);

      const inPeriod = (iso: string | null | undefined) => {
        if (!iso) return false;
        const d = toWibDate(iso);
        if (!d) return false;
        if (d.getUTCFullYear() !== year) return false;
        if (month > 0 && d.getUTCMonth() + 1 !== month) return false;
        return true;
      };

      const periodTrx = (trxRows || []).filter((t) => inPeriod(t.created_at));
      const selesaiTrx = periodTrx.filter((t) => t.status === 'Selesai');
      const totalOmzet = selesaiTrx.reduce((s, t) => s + Number(t.grand_total || 0), 0);
      const periodSav = (savRows || []).filter((s) => inPeriod(s.created_at));
      const periodSavIn = periodSav
        .filter((s) => s.direction === 'IN')
        .reduce((acc, s) => acc + Number(s.amount || 0), 0);
      const totalSimpananKumulatif = (members || []).reduce(
        (s, m) =>
          s +
          Number(m.simpanan_pokok || 0) +
          Number(m.simpanan_wajib || 0) +
          Number(m.simpanan_sukarela || 0),
        0
      );
      const periodAngsuran = (schedRows || [])
        .filter((s) => s.status === 'Lunas' && inPeriod(s.paid_at))
        .reduce((acc, s) => acc + Number(s.grand_total || 0), 0);
      const cicilanBerjalan = (instRows || []).filter((i) => i.status === 'Berjalan').length;
      const anggotaAktif = (members || []).filter((m) => m.status === 'Aktif').length;

      let rows: Record<string, unknown>[] = [];
      let summaryMetrics: { label: string; value: string }[] = [];

      if (reportType === 'RINGKASAN') {
        rows = [
          { Metrik: 'Total Transaksi Periode', Nilai: `${periodTrx.length} transaksi` },
          { Metrik: 'Total Omzet Selesai', Nilai: fmtRp(totalOmzet) },
          { Metrik: 'Kontrak Cicilan Berjalan', Nilai: `${cicilanBerjalan} kontrak` },
          { Metrik: 'Anggota Aktif', Nilai: `${anggotaAktif} anggota` },
          { Metrik: 'Simpanan Masuk Periode', Nilai: fmtRp(periodSavIn) },
          { Metrik: 'Total Simpanan Kumulatif', Nilai: fmtRp(totalSimpananKumulatif) },
          { Metrik: 'Angsuran Diterima Periode', Nilai: fmtRp(periodAngsuran) },
        ];
      } else if (reportType === 'TRANSAKSI') {
        summaryMetrics = [
          { label: 'Total Transaksi Periode', value: `${periodTrx.length} transaksi` },
          { label: 'Total Omzet Selesai', value: fmtRp(totalOmzet) },
        ];
        rows = periodTrx.slice(0, 150).map((t) => ({
          Kode: String(t.trx_code || '-'),
          Tanggal: t.created_at ? new Date(String(t.created_at)).toLocaleDateString('id-ID') : '-',
          Metode: String(t.payment_method || '-').replace(/_/g, ' '),
          Status: String(t.status || '-'),
          Total: fmtRp(Number(t.grand_total || 0)),
        }));
      } else if (reportType === 'SIMPANAN') {
        summaryMetrics = [
          { label: 'Simpanan Masuk Periode', value: fmtRp(periodSavIn) },
          { label: 'Total Simpanan Kumulatif', value: fmtRp(totalSimpananKumulatif) },
        ];
        rows = periodSav.slice(0, 150).map((s) => ({
          Tanggal: s.created_at ? new Date(String(s.created_at)).toLocaleDateString('id-ID') : '-',
          Jenis: String(s.savings_type || '-'),
          Arah: s.direction === 'IN' ? 'Setor' : 'Tarik',
          Nominal: fmtRp(Number(s.amount || 0)),
          SaldoAkhir: fmtRp(Number(s.balance_after || 0)),
          Catatan: String(s.notes || '-').slice(0, 40),
        }));
      } else {
        summaryMetrics = [
          { label: 'Total Kontrak Cicilan', value: `${(instRows || []).length} kontrak` },
          { label: 'Cicilan Berjalan', value: `${cicilanBerjalan} kontrak` },
          { label: 'Angsuran Diterima Periode', value: fmtRp(periodAngsuran) },
        ];
        rows = (instRows || []).slice(0, 150).map((i) => ({
          Kode: String(i.installment_code || '-'),
          Produk: String(i.product_name_snapshot || '-').slice(0, 32),
          Tenor: `${Number(i.tenor_months || 0)} bln`,
          Total: fmtRp(Number(i.total_amount || 0)),
          Status: String(i.status || '-'),
        }));
      }

      const now = new Date();
      const referenceCode = generateKoperasiDocReferenceCode('KOPERASI_LAPORAN', now);
      const title = getKoperasiReportDisplayTitle(reportType, periodLabel);

      const { buffer: basePdf, stampBoxMm } = buildKoperasiReportPdfWithLayout({
        namaKoperasi: config.nama_koperasi,
        alamatKoperasi: config.alamat,
        reportType,
        periodLabel,
        generatedAt: now,
        rows,
        summaryMetrics,
      });

      const stamped = await stampKoperasiPdfVerification({
        pdfBytes: basePdf,
        docType: 'KOPERASI_LAPORAN',
        referenceCode,
        status: input.signImmediately ? 'SIGNED' : 'ISSUED',
        namaKoperasi: config.nama_koperasi,
        logoKey: config.logo_key,
        logoUrl: config.logo_url,
        stampBoxMm,
        signatoryName: input.signImmediately ? input.signatoryName : null,
        signatoryTitle: input.signImmediately ? input.signatoryTitle : null,
        signatoryNip: input.signImmediately ? input.signatoryNip : null,
        signedAt: now,
      });

      const uploaded = await uploadBufferToKoperasiR2({
        folder: 'koperasi-reports',
        fileName: `laporan-${reportType.toLowerCase()}-${periodLabel}-${referenceCode}.pdf`,
        contentType: 'application/pdf',
        body: stamped.buffer,
      });

      const nowIso = now.toISOString();
      const { data: inserted, error: insErr } = await db5
        .from('koperasi_document_verifications')
        .insert({
          reference_code: referenceCode,
          doc_type: 'KOPERASI_LAPORAN',
          sub_type: reportType,
          source_id: null,
          title,
          period_label: periodLabel,
          status: input.signImmediately ? 'SIGNED' : 'ISSUED',
          pdf_key: uploaded.objectKey,
          pdf_sha256: stamped.sha256,
          signatory_name: input.signImmediately ? input.signatoryName?.trim() || null : null,
          signatory_title: input.signImmediately ? input.signatoryTitle?.trim() || null : null,
          signatory_nip: input.signImmediately ? input.signatoryNip?.trim() || null : null,
          signed_by_user_id: input.signImmediately ? session.userId : null,
          signed_by_name: input.signImmediately ? session.fullName : null,
          signed_at: input.signImmediately ? nowIso : null,
          approval_method: input.signImmediately ? input.approvalMethod || null : null,
          metadata: {
            namaKoperasi: config.nama_koperasi,
            reportType,
            periodLabel,
            rowCount: rows.length,
            stampBoxMm,
          },
          created_by_user_id: session.userId,
          created_by_name: session.fullName,
          updated_at: nowIso,
        })
        .select('*')
        .single();

      if (insErr) {
        if (isMissingDocTableError(insErr)) {
          return jsonNoStore(
            {
              error:
                'Tabel koperasi_document_verifications belum dibuat di DB-5. Jalankan migrasi 003_document_verifications_tte.sql terlebih dahulu.',
            },
            503
          );
        }
        return jsonNoStore({ error: 'Gagal menyimpan catatan verifikasi laporan PDF.' }, 500);
      }

      return jsonNoStore({
        ok: true,
        document: {
          ...inserted,
          pdf_url: uploaded.proxyUrl,
        },
        message: input.signImmediately
          ? `Laporan PDF (${referenceCode}) berhasil diterbitkan dan dibubuhi TTE.`
          : `Laporan PDF (${referenceCode}) berhasil diterbitkan dengan QR Verifikasi.`,
      });
    }

    // =========================================================================
    // 2. SIGN_TTE (Bubuhi TTE Langsung pada Dokumen ISSUED)
    // =========================================================================
    if (action === 'SIGN_TTE') {
      if (!isKoperasiR2Configured()) {
        return jsonNoStore({ error: 'R2 Koperasi belum dikonfigurasi.' }, 503);
      }

      const parsed = SignTteSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonNoStore(
          { error: parsed.error.issues[0]?.message || 'Data penandatanganan TTE tidak valid.' },
          400
        );
      }

      const input = parsed.data;
      const { data: docRow, error: fetchErr } = await db5
        .from('koperasi_document_verifications')
        .select('*')
        .eq('id', input.documentId)
        .maybeSingle();

      if (fetchErr) {
        if (isMissingDocTableError(fetchErr)) {
          return jsonNoStore(
            { error: 'Tabel koperasi_document_verifications belum tersedia di DB-5.' },
            503
          );
        }
        return jsonNoStore({ error: 'Gagal memuat dokumen target TTE.' }, 500);
      }
      if (!docRow) {
        return jsonNoStore({ error: 'Dokumen tidak ditemukan.' }, 404);
      }

      const requiredPerm =
        docRow.doc_type === 'KOPERASI_PERJANJIAN' ? 'approve_cicilan' : 'lihat_laporan';
      if (!session.permissions.includes(requiredPerm)) {
        return jsonNoStore({ error: `Izin ${requiredPerm} diperlukan untuk membubuhi TTE.` }, 403);
      }

      if (docRow.status === 'SIGNED') {
        return jsonNoStore({ error: 'Dokumen ini sudah dibubuhi TTE.' }, 400);
      }
      if (docRow.status === 'REVOKED') {
        return jsonNoStore({ error: 'Dokumen yang sudah dicabut tidak dapat dibubuhi TTE.' }, 400);
      }
      if (!docRow.pdf_key) {
        return jsonNoStore({ error: 'File PDF dokumen tidak ditemukan di R2 Koperasi.' }, 404);
      }

      // Verifikasi Passphrase TTE / Password akun pengurus yang sedang login
      const authRes = await verifyKoperasiTteCredential({
        session,
        method: input.approvalMethod,
        credential: input.credential,
      });
      if (!authRes.ok) {
        return jsonNoStore(
          { error: authRes.error || 'Verifikasi kredensial TTE gagal.' },
          authRes.rateLimited ? 429 : 403
        );
      }

      // Ambil PDF saat ini dari R2 dan stempel ulang area tanda tangan menjadi TTE Resmi
      const r2Obj = await getKoperasiR2Object(String(docRow.pdf_key));
      const meta = (docRow.metadata || {}) as Record<string, unknown>;
      const rawBox = meta.stampBoxMm as Partial<KoperasiStampBoxMm> | undefined;
      const stampBoxMm: KoperasiStampBoxMm =
        rawBox &&
        typeof rawBox.xMm === 'number' &&
        typeof rawBox.yMm === 'number' &&
        typeof rawBox.widthMm === 'number' &&
        typeof rawBox.heightMm === 'number'
          ? {
              xMm: rawBox.xMm,
              yMm: rawBox.yMm,
              widthMm: rawBox.widthMm,
              heightMm: rawBox.heightMm,
            }
          : docRow.doc_type === 'KOPERASI_PERJANJIAN'
            ? { xMm: 15, yMm: 220, widthMm: 92, heightMm: 27 }
            : { xMm: 104, yMm: 220, widthMm: 92, heightMm: 27 };

      const now = new Date();
      const stamped = await stampKoperasiPdfVerification({
        pdfBytes: r2Obj.body,
        docType: docRow.doc_type,
        referenceCode: String(docRow.reference_code),
        status: 'SIGNED',
        namaKoperasi: config.nama_koperasi,
        logoKey: config.logo_key,
        logoUrl: config.logo_url,
        stampBoxMm,
        signatoryName: input.signatoryName,
        signatoryTitle: input.signatoryTitle,
        signatoryNip: input.signatoryNip || null,
        signedAt: now,
      });

      const targetFolder =
        docRow.doc_type === 'KOPERASI_PERJANJIAN' ? 'koperasi-agreements' : 'koperasi-reports';
      const uploaded = await uploadBufferToKoperasiR2({
        folder: targetFolder,
        fileName: `tte-${docRow.reference_code}.pdf`,
        contentType: 'application/pdf',
        body: stamped.buffer,
      });

      const nowIso = now.toISOString();
      const { data: updated, error: updErr } = await db5
        .from('koperasi_document_verifications')
        .update({
          status: 'SIGNED',
          pdf_key: uploaded.objectKey,
          pdf_sha256: stamped.sha256,
          signatory_name: input.signatoryName,
          signatory_title: input.signatoryTitle,
          signatory_nip: input.signatoryNip || null,
          signed_by_user_id: session.userId,
          signed_by_name: session.fullName,
          signed_at: nowIso,
          approval_method: input.approvalMethod,
          updated_at: nowIso,
        })
        .eq('id', docRow.id)
        .eq('status', 'ISSUED')
        .select('*')
        .maybeSingle();

      if (updErr || !updated) {
        deleteKoperasiR2Object(uploaded.objectKey).catch(() => {});
        return jsonNoStore(
          { error: 'Gagal memperbarui status TTE dokumen (status mungkin sudah berubah).' },
          409
        );
      }

      // Bersihkan PDF versi ISSUED lama dari R2 agar tidak ada file yatim
      if (docRow.pdf_key && String(docRow.pdf_key) !== uploaded.objectKey) {
        deleteKoperasiR2Object(String(docRow.pdf_key)).catch(() => {});
      }

      // Sinkronkan agreement_pdf_key pada koperasi_installments agar tombol Buka PDF langsung menampilkan PDF ber-TTE
      if (docRow.doc_type === 'KOPERASI_PERJANJIAN' && docRow.source_id) {
        await db5
          .from('koperasi_installments')
          .update({ agreement_pdf_key: uploaded.objectKey, updated_at: nowIso })
          .eq('id', docRow.source_id);
      }

      // Catat audit trail ke koperasi_activity_logs (best-effort)
      Promise.resolve(
        db5.from('koperasi_activity_logs').insert({
          actor_user_id: session.userId,
          action: 'KOPERASI_DOC_SIGNED_TTE',
          entity_type: docRow.doc_type,
          entity_id: String(docRow.id),
          details: {
            reference_code: docRow.reference_code,
            signatory_name: input.signatoryName,
            signatory_title: input.signatoryTitle,
            approval_method: input.approvalMethod,
          },
        })
      ).catch(() => {});

      return jsonNoStore({
        ok: true,
        document: {
          ...updated,
          pdf_url: uploaded.proxyUrl,
        },
        message: `TTE resmi berhasil dibubuhkan pada dokumen ${docRow.reference_code}.`,
      });
    }

    // =========================================================================
    // 3. REVOKE (Cabut Dokumen + Alasan Pencabutan)
    // =========================================================================
    if (action === 'REVOKE') {
      const parsed = RevokeDocSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonNoStore(
          { error: parsed.error.issues[0]?.message || 'Data pencabutan dokumen tidak valid.' },
          400
        );
      }

      const input = parsed.data;
      const { data: docRow, error: fetchErr } = await db5
        .from('koperasi_document_verifications')
        .select('*')
        .eq('id', input.documentId)
        .maybeSingle();

      if (fetchErr || !docRow) {
        return jsonNoStore({ error: 'Dokumen tidak ditemukan.' }, 404);
      }

      const requiredPerm =
        docRow.doc_type === 'KOPERASI_PERJANJIAN' ? 'approve_cicilan' : 'lihat_laporan';
      if (!session.permissions.includes(requiredPerm)) {
        return jsonNoStore({ error: `Izin ${requiredPerm} diperlukan untuk mencabut dokumen.` }, 403);
      }

      if (docRow.status === 'REVOKED') {
        return jsonNoStore({ error: 'Dokumen ini sudah dalam status dicabut.' }, 400);
      }

      const nowIso = new Date().toISOString();
      const { data: revoked, error: revErr } = await db5
        .from('koperasi_document_verifications')
        .update({
          status: 'REVOKED',
          revoked_by_user_id: session.userId,
          revoked_by_name: session.fullName,
          revoked_at: nowIso,
          revocation_reason: input.reason,
          updated_at: nowIso,
        })
        .eq('id', docRow.id)
        .neq('status', 'REVOKED')
        .select('*')
        .maybeSingle();

      if (revErr || !revoked) {
        return jsonNoStore({ error: 'Gagal mencabut dokumen (status mungkin sudah berubah).' }, 409);
      }

      // Catat audit trail pencabutan dokumen (best-effort)
      Promise.resolve(
        db5.from('koperasi_activity_logs').insert({
          actor_user_id: session.userId,
          action: 'KOPERASI_DOC_REVOKED',
          entity_type: docRow.doc_type,
          entity_id: String(docRow.id),
          details: {
            reference_code: docRow.reference_code,
            reason: input.reason,
          },
        })
      ).catch(() => {});

      return jsonNoStore({
        ok: true,
        document: {
          ...revoked,
          pdf_url: revoked.pdf_key ? toKoperasiMediaProxyUrl(String(revoked.pdf_key)) : null,
        },
        message: `Dokumen ${docRow.reference_code} berhasil dicabut.`,
      });
    }

    return jsonNoStore({ error: 'Aksi dokumen tidak dikenali.' }, 400);
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memproses dokumen Koperasi.' }, 500);
  }
}
