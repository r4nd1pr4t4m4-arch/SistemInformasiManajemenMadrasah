import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createKoperasiSupabaseAdminClient,
  isKoperasiSupabaseConfigured,
} from '@/lib/supabase/koperasi-admin';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
} from '@/lib/supabase/layanan-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { formatRupiah } from '@/lib/domain/honorarium';
import { extractVerificationParams } from '@/lib/verification/document-verify';
import { UUID_RE } from '@/lib/domain/qr-gate';
import { parseCaptchaHeader, verifyCaptchaToken } from '@/lib/security/captcha-server';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';
import { buildGtkIdentityRows } from '@/lib/domain/gtk-identity';

const RECEIPT_TICKET_REGEX = /^SM-\d{8}-[A-Z0-9]{4,}$/i;

function formatSafeDateTime(raw?: string | null): string {
  if (!raw) return '-';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return '-';
  return parsed.toLocaleString('id-ID');
}

function escapePostgrestLikeValue(raw: string): string {
  return raw
    .replace(/[\\%_]/g, '\\$&')
    .replace(/[(),.'"`:;]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripReceiptMetaPrefix(summary?: string | null): string {
  if (!summary) return '';
  return summary.replace(/^\[Resi:[^\]]+\]\s*/i, '').trim();
}

export async function GET(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-verify', {
    ttlSeconds: 60,
    maxRequests: 40,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  const rawRef = request.nextUrl.searchParams.get('ref') || '';
  const typeHint = request.nextUrl.searchParams.get('type') || undefined;
  const parsed = extractVerificationParams(rawRef);
  const ref = parsed.ref;
  const docType = (typeHint || parsed.type || '').toUpperCase();

  if (!ref) {
    return NextResponse.json(
      { valid: false, error: 'Masukkan nomor referensi atau scan QR Code dokumen.' },
      { status: 400 }
    );
  }

  const captchaPayload = parseCaptchaHeader(request);
  const captchaResult = await verifyCaptchaToken(captchaPayload, request, {
    action: 'verifikasi',
  });
  if (!captchaResult.success) {
    return NextResponse.json(
      {
        valid: false,
        error: captchaResult.error || 'Verifikasi keamanan (CAPTCHA) gagal.',
        turnstileUnavailable: Boolean(captchaResult.turnstileUnavailable),
      },
      { status: 403 }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { valid: false, error: 'Database belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  const supabase = createSupabaseAdminClient();

  // 0. PENGUMUMAN KELULUSAN (KLS-YYYY-XXXXXXXX di DB-6 Layanan Publik)
  if (
    (!docType || docType === 'PENGUMUMAN_KELULUSAN' || ref.toUpperCase().startsWith('KLS-')) &&
    isLayananSupabaseConfigured()
  ) {
    try {
      const layananDb = createLayananSupabaseAdminClient();
      const { data: grad } = await layananDb
        .from('kelulusan_students')
        .select(
          'id, verification_code, nisn, nis, exam_number, full_name, class_name, status, average_score, predicate, updated_at, period:kelulusan_periods(title, academic_year_label, is_active, is_archived, open_at)'
        )
        .ilike('verification_code', ref.toUpperCase())
        .maybeSingle();

      if (grad && (grad.status === 'LULUS' || grad.status === 'TIDAK_LULUS')) {
        const periodRaw = (grad as { period?: unknown }).period;
        const period = (Array.isArray(periodRaw) ? periodRaw[0] : periodRaw) as {
          title?: string;
          academic_year_label?: string;
          is_active?: boolean;
          is_archived?: boolean;
          open_at?: string;
        } | null;

        const statusText = grad.status === 'LULUS' ? 'LULUS' : 'TIDAK LULUS';
        const periodState = period?.is_archived
          ? 'Diarsipkan'
          : period?.is_active
            ? 'Aktif'
            : 'Nonaktif';

        return NextResponse.json({
          valid: true,
          documentType: 'PENGUMUMAN_KELULUSAN',
          reference: grad.verification_code,
          title: period?.title || 'Kartu Pengumuman Kelulusan Resmi',
          statusLabel: `TERVERIFIKASI SAH (${statusText})`,
          issuedAt: formatSafeDateTime(period?.open_at || grad.updated_at),
          details: [
            { label: 'Nama Peserta Didik', value: grad.full_name },
            { label: 'NISN', value: grad.nisn },
            ...(grad.nis ? [{ label: 'NIS', value: grad.nis }] : []),
            ...(grad.exam_number ? [{ label: 'Nomor Peserta', value: grad.exam_number }] : []),
            { label: 'Kelas', value: grad.class_name },
            {
              label: 'Tahun Pelajaran',
              value: `${period?.academic_year_label || '-'} (${periodState})`,
            },
            { label: 'Status Kelulusan', value: statusText },
            ...(grad.average_score !== null && grad.average_score !== undefined
              ? [{ label: 'Nilai Rata-Rata Ujian', value: String(grad.average_score) }]
              : []),
            ...(grad.predicate ? [{ label: 'Predikat', value: grad.predicate }] : []),
          ],
        });
      }
    } catch {
      // Lanjut ke pengecekan jenis dokumen lainnya
    }
  }

  // 1. TABUNGAN (TRX-...)
  if (!docType || docType === 'TABUNGAN' || ref.toUpperCase().startsWith('TRX-')) {
    const safeRefLike = ref.replace(/[\\%_]/g, '\\$&');
    const { data: trx } = await supabase
      .from('savings_transactions')
      .select(
        'id, reference_number, transaction_type, amount, fee_percentage, fee_amount, net_amount, balance_after, transaction_date, account:savings_accounts(account_number, owner_name, owner_type)'
      )
      .ilike('reference_number', safeRefLike)
      .maybeSingle();

    if (trx) {
      const acc = Array.isArray(trx.account) ? trx.account[0] : trx.account;
      const isTarik = trx.transaction_type === 'TARIK';
      return NextResponse.json({
        valid: true,
        documentType: 'TABUNGAN',
        reference: trx.reference_number,
        title: isTarik ? 'Slip Penarikan Tabungan Digital' : 'Slip Setoran Tabungan Digital',
        statusLabel: 'TERVERIFIKASI SAH',
        issuedAt: trx.transaction_date,
        details: [
          { label: 'Pemilik Rekening', value: acc?.owner_name || '-' },
          { label: 'Nomor Rekening', value: acc?.account_number || '-' },
          { label: 'Jenis Transaksi', value: trx.transaction_type },
          { label: 'Nominal Transaksi', value: formatRupiah(Number(trx.amount) || 0) },
          ...(isTarik
            ? [
                {
                  label: `Fee Penarikan (${Number(trx.fee_percentage) || 0}%)`,
                  value: formatRupiah(Number(trx.fee_amount) || 0),
                },
                {
                  label: 'Diterima Bersih Tunai',
                  value: formatRupiah(Number(trx.net_amount ?? trx.amount) || 0),
                },
              ]
            : []),
          { label: 'Saldo Akhir Rekening', value: formatRupiah(Number(trx.balance_after) || 0) },
        ],
      });
    }
  }

  // 2. HONORARIUM (HON-YYYYMM-XXXXXX or UUID)
  if (!docType || docType === 'HONORARIUM' || ref.toUpperCase().startsWith('HON-')) {
    let honorRow: Record<string, unknown> | null = null;
    const honMatch = ref.toUpperCase().match(/^HON-(\d{4})(\d{2})-([A-F0-9]{6})$/);
    if (honMatch) {
      const year = Number(honMatch[1]);
      const month = Number(honMatch[2]);
      const idPrefix = honMatch[3].toLowerCase();
      const { data: candidates } = await supabase
        .from('teacher_honorariums')
        .select('*, teacher:teachers_staff(full_name, nip)')
        .eq('period_year', year)
        .eq('period_month', month);
      honorRow =
        (candidates || []).find((c) => String(c.id).toLowerCase().startsWith(idPrefix)) || null;
    } else if (/^[0-9a-f-]{36}$/i.test(ref)) {
      const { data } = await supabase
        .from('teacher_honorariums')
        .select('*, teacher:teachers_staff(full_name, nip)')
        .eq('id', ref)
        .maybeSingle();
      honorRow = data;
    }

    if (honorRow) {
      const teacher = Array.isArray(honorRow.teacher) ? honorRow.teacher[0] : honorRow.teacher;
      const honorStatus = String(honorRow.status || 'DRAFT').toUpperCase();
      return NextResponse.json({
        valid: honorStatus !== 'DIBATALKAN' && honorStatus !== 'REJECTED',
        documentType: 'HONORARIUM',
        reference: ref.toUpperCase(),
        title: 'Slip Honorarium & Tunjangan GTK',
        statusLabel: `TERVERIFIKASI (${honorStatus})`,
        issuedAt: String(honorRow.created_at || ''),
        details: [
          { label: 'Nama Penerima (GTK)', value: teacher?.full_name || '-' },
          {
            label: 'Periode',
            value: `${String(honorRow.period_month)}/${String(honorRow.period_year)}`,
          },
          { label: 'Total JTM', value: `${Number(honorRow.total_jtm) || 0} JTM` },
          {
            label: 'Honorarium JTM',
            value: formatRupiah(Number(honorRow.jtm_honorarium_amount) || 0),
          },
          {
            label: 'Tunjangan Tugas Tambahan',
            value: formatRupiah(Number(honorRow.additional_duty_allowance) || 0),
          },
          {
            label: 'Tunjangan Transportasi',
            value: formatRupiah(Number(honorRow.transport_allowance) || 0),
          },
          {
            label: 'Total Honorarium Diterima',
            value: formatRupiah(Number(honorRow.total_amount) || 0),
          },
        ],
      });
    }
  }

  // 3. SPP & IURAN KOMITE (SPP-XXXXXXXX or bill_payments.reference_number or UUID)
  if (!docType || docType === 'SPP' || ref.toUpperCase().startsWith('SPP-')) {
    let billRow: Record<string, unknown> | null = null;
    const sppMatch = ref.toUpperCase().match(/^SPP-([A-F0-9]{8})$/);
    if (sppMatch) {
      const idPrefix = sppMatch[1].toLowerCase();
      const uuidLow = `${idPrefix}-0000-0000-0000-000000000000`;
      const uuidHigh = `${idPrefix}-ffff-ffff-ffff-ffffffffffff`;
      const { data: candidates } = await supabase
        .from('student_bills')
        .select('*, student:students(full_name, nis), fee_type:fee_types(name, category)')
        .gte('id', uuidLow)
        .lte('id', uuidHigh)
        .limit(5);
      billRow =
        (candidates || []).find((b) => String(b.id).toLowerCase().startsWith(idPrefix)) || null;
    } else {
      const { data: pay } = await supabase
        .from('bill_payments')
        .select(
          '*, bill:student_bills(*, student:students(full_name, nis), fee_type:fee_types(name, category))'
        )
        .ilike('receipt_number', ref.replace(/[\\%_]/g, '\\$&'))
        .maybeSingle();
      if (pay?.bill) {
        billRow = Array.isArray(pay.bill) ? pay.bill[0] : pay.bill;
      }
    }

    if (billRow) {
      const student = Array.isArray(billRow.student) ? billRow.student[0] : billRow.student;
      const feeType = Array.isArray(billRow.fee_type) ? billRow.fee_type[0] : billRow.fee_type;
      return NextResponse.json({
        valid: true,
        documentType: 'SPP',
        reference: ref.toUpperCase(),
        title: 'Slip Pembayaran SPP / Iuran Komite',
        statusLabel: `TERVERIFIKASI (${String(billRow.status || '-')})`,
        issuedAt: String(billRow.created_at || ''),
        details: [
          { label: 'Nama Siswa', value: student?.full_name || '-' },
          { label: 'NIS', value: student?.nis || '-' },
          { label: 'Jenis Biaya', value: feeType?.name || String(billRow.title || 'SPP / Komite') },
          { label: 'Nominal Tagihan', value: formatRupiah(Number(billRow.amount) || 0) },
          { label: 'Sudah Dibayar', value: formatRupiah(Number(billRow.paid_amount) || 0) },
          { label: 'Status Pembayaran', value: String(billRow.status || '-') },
        ],
      });
    }
  }

  // 4. KARTU PELAJAR (students: qr_token, nisn, nis, id)
  if ((!docType || docType === 'KARTU_SISWA') && /^[A-Za-z0-9._-]{3,80}$/.test(ref)) {
    const { data: student } = await supabase
      .from('students')
      .select('id, full_name, nis, nisn, status, qr_token')
      .or(`qr_token.eq.${ref},nisn.eq.${ref},nis.eq.${ref}`)
      .limit(1)
      .maybeSingle();

    if (student) {
      return NextResponse.json({
        valid: true,
        documentType: 'KARTU_SISWA',
        reference: ref,
        title: 'Kartu Pelajar Digital Resmi',
        statusLabel: `TERVERIFIKASI (${student.status || 'AKTIF'})`,
        details: [
          { label: 'Nama Siswa', value: student.full_name },
          { label: 'NIS', value: student.nis || '-' },
          { label: 'NISN', value: student.nisn || '-' },
          { label: 'Status Keaktifan', value: student.status || 'AKTIF' },
        ],
      });
    }
  }

  // 4b. KARTU IDENTITAS DIGITAL GTK (teachers_staff: nip, npk, peg_id, nuptk, id)
  if ((!docType || docType === 'KARTU_GTK') && /^[A-Za-z0-9._\- ]{2,80}$/.test(ref)) {
    const cleanGtkRef = ref.replace(/\s+/g, ' ').trim();
    const compactGtkRef = cleanGtkRef.replace(/\s+/g, '');
    if (cleanGtkRef.length >= 2) {
      const isUuidGtk = UUID_RE.test(cleanGtkRef);
      const gtkSel = 'id, full_name, nip, npk, peg_id, nuptk, staff_type, employment_status, is_active';

      const gtkLookups = [
        supabase.from('teachers_staff').select(gtkSel).eq('nip', cleanGtkRef).limit(1).maybeSingle(),
        supabase.from('teachers_staff').select(gtkSel).eq('npk', cleanGtkRef).limit(1).maybeSingle(),
        supabase.from('teachers_staff').select(gtkSel).eq('peg_id', cleanGtkRef).limit(1).maybeSingle(),
        supabase.from('teachers_staff').select(gtkSel).eq('nuptk', cleanGtkRef).limit(1).maybeSingle(),
      ];
      if (compactGtkRef !== cleanGtkRef) {
        gtkLookups.push(
          supabase.from('teachers_staff').select(gtkSel).eq('nip', compactGtkRef).limit(1).maybeSingle(),
          supabase.from('teachers_staff').select(gtkSel).eq('npk', compactGtkRef).limit(1).maybeSingle(),
          supabase.from('teachers_staff').select(gtkSel).eq('peg_id', compactGtkRef).limit(1).maybeSingle(),
          supabase.from('teachers_staff').select(gtkSel).eq('nuptk', compactGtkRef).limit(1).maybeSingle()
        );
      }
      if (isUuidGtk) {
        gtkLookups.push(
          supabase.from('teachers_staff').select(gtkSel).eq('id', cleanGtkRef).limit(1).maybeSingle()
        );
      }

      const [gtkResults, instSettingsRes] = await Promise.all([
        Promise.all(gtkLookups),
        supabase.from('institution_settings').select('institution_type').limit(1).maybeSingle(),
      ]);
      let teacher = gtkResults.find((r) => Boolean(r.data))?.data || null;

      if (!teacher && /^\d{8,24}$/.test(compactGtkRef)) {
        const { data: activeTeachers } = await supabase
          .from('teachers_staff')
          .select(gtkSel)
          .limit(500);
        teacher =
          (activeTeachers || []).find(
            (t) =>
              t.nip?.replace(/\s+/g, '') === compactGtkRef ||
              t.npk?.replace(/\s+/g, '') === compactGtkRef ||
              t.peg_id?.replace(/\s+/g, '') === compactGtkRef ||
              t.nuptk?.replace(/\s+/g, '') === compactGtkRef
          ) || null;
      }

      if (teacher) {
        const institutionType = instSettingsRes.data?.institution_type || 'MADRASAH';
        const categoryLabel =
          teacher.staff_type === 'GURU'
            ? 'Guru / Pendidik'
            : teacher.staff_type === 'TATA_USAHA'
              ? 'Staf Tata Usaha'
              : 'Tenaga Kependidikan';
        return NextResponse.json({
          valid: Boolean(teacher.is_active),
          documentType: 'KARTU_GTK',
          reference: cleanGtkRef,
          title: 'Kartu Identitas Digital GTK Resmi',
          statusLabel: teacher.is_active ? 'TERVERIFIKASI (GTK AKTIF)' : 'GTK NONAKTIF',
          details: [
            { label: 'Nama Lengkap', value: teacher.full_name },
            { label: 'Kategori GTK', value: categoryLabel },
            ...buildGtkIdentityRows(teacher, institutionType).map(([label, value]) => ({
              label,
              value,
            })),
            { label: 'Status Kepegawaian', value: teacher.employment_status || '-' },
            { label: 'Status Keaktifan', value: teacher.is_active ? 'AKTIF' : 'NONAKTIF' },
          ],
        });
      }
    }
  }

  // 5. KARTU ANGGOTA E-LIBRARY (LIB-...)
  if (!docType || docType === 'KARTU_PERPUSTAKAAN' || ref.toUpperCase().startsWith('LIB-')) {
    const { data: member } = await supabase
      .from('library_members')
      .select('id, member_code, member_type, full_name, status, joined_at')
      .ilike('member_code', ref.replace(/[\\%_]/g, '\\$&'))
      .maybeSingle();

    if (member) {
      return NextResponse.json({
        valid: true,
        documentType: 'KARTU_PERPUSTAKAAN',
        reference: member.member_code,
        title: 'Kartu Anggota E-Library Resmi',
        statusLabel: `TERVERIFIKASI (${member.status || 'AKTIF'})`,
        issuedAt: member.joined_at,
        details: [
          { label: 'Nama Anggota', value: member.full_name },
          { label: 'Kode Anggota', value: member.member_code },
          { label: 'Kategori', value: member.member_type },
          { label: 'Status Keanggotaan', value: member.status || 'AKTIF' },
        ],
      });
    }
  }

  // 6. SURAT RESMI MADRASAH & BUKU AGENDA PERSURATAN (letters / AGD-...)
  if (!docType || docType === 'SURAT' || ref.toUpperCase().startsWith('AGD-')) {
    const upperRef = ref.toUpperCase();
    const agdMatch = upperRef.match(/^AGD-(\d{8})-([A-Z0-9]+)$/);
    if (agdMatch) {
      const { data: ledgerRow } = await supabase
        .from('document_verification_ledger')
        .select('reference_code, title, issued_at, metadata, is_revoked')
        .eq('reference_code', upperRef)
        .maybeSingle();

      if (ledgerRow) {
        const meta = (ledgerRow.metadata || {}) as Record<string, unknown>;
        return NextResponse.json({
          valid: !ledgerRow.is_revoked,
          documentType: 'SURAT',
          reference: ledgerRow.reference_code,
          title: ledgerRow.title || 'Buku Agenda Arsip Persuratan Digital Resmi',
          statusLabel: ledgerRow.is_revoked
            ? 'DOKUMEN DICABUT / TIDAK BERLAKU'
            : 'TERVERIFIKASI SAH (LEDGER RESMI)',
          issuedAt: ledgerRow.issued_at,
          details: [
            { label: 'Kategori Dokumen', value: 'Rekapitulasi Buku Agenda Surat Masuk & Keluar' },
            { label: 'Kode Referensi Cetak', value: ledgerRow.reference_code },
            ...(meta.totalRows !== undefined
              ? [{ label: 'Jumlah Entri Surat', value: `${String(meta.totalRows)} surat` }]
              : []),
            {
              label: 'Waktu Terbit',
              value: formatSafeDateTime(ledgerRow.issued_at),
            },
          ],
        });
      }

      return NextResponse.json(
        {
          valid: false,
          reference: upperRef,
          error:
            'Kode Buku Agenda ini tidak tercatat pada ledger penerbitan dokumen resmi lembaga.',
        },
        { status: 404 }
      );
    }

    const safeLetterRef = escapePostgrestLikeValue(ref);
    const isReceiptTicket = RECEIPT_TICKET_REGEX.test(ref);
    const { data: letter } =
      safeLetterRef.length >= 4
        ? await supabase
            .from('letters')
            .select(
              '*, student:students(full_name, nis), teacher:teachers_staff(full_name, nip)'
            )
            .or(
              isReceiptTicket
                ? `letter_number.ilike.${safeLetterRef},summary.ilike.%[Resi: ${safeLetterRef} |%,summary.ilike.%[Resi: ${safeLetterRef}]%`
                : `letter_number.ilike.${safeLetterRef}`
            )
            .limit(1)
            .maybeSingle()
        : { data: null };

    if (letter) {
      const letterStatus = String((letter as Record<string, unknown>).status || 'TERBIT').toUpperCase();
      if (letterStatus !== 'DRAFT') {
        const student = Array.isArray(letter.student) ? letter.student[0] : letter.student;
        const teacher = Array.isArray(letter.teacher) ? letter.teacher[0] : letter.teacher;
        const isCancelled = letterStatus === 'DIBATALKAN';
        const cleanSummary = stripReceiptMetaPrefix(letter.summary as string | null);

        return NextResponse.json({
          valid: !isCancelled,
          documentType: 'SURAT',
          reference: letter.letter_number,
          title: 'Dokumen / Surat Resmi Lembaga',
          statusLabel: isCancelled
            ? 'DOKUMEN DIBATALKAN / TIDAK BERLAKU'
            : `TERVERIFIKASI SAH (${letterStatus})`,
          issuedAt: letter.letter_date || letter.created_at,
          details: [
            { label: 'Nomor Surat', value: letter.letter_number },
            {
              label: 'Jenis & Kategori',
              value: `${letter.direction} - ${String(letter.category || '').replace(/_/g, ' ')}`,
            },
            { label: 'Perihal', value: letter.subject || '-' },
            {
              label: letter.direction === 'MASUK' ? 'Pengirim / Asal' : 'Tujuan / Penerima',
              value: letter.counterparty || '-',
            },
            ...(student?.full_name
              ? [
                  {
                    label: 'Siswa Terkait',
                    value: `${student.full_name}${student.nis ? ` (NIS: ${student.nis})` : ''}`,
                  },
                ]
              : []),
            ...(teacher?.full_name
              ? [
                  {
                    label: 'GTK Terkait',
                    value: `${teacher.full_name}${teacher.nip ? ` (NIP: ${teacher.nip})` : ''}`,
                  },
                ]
              : []),
            ...(cleanSummary ? [{ label: 'Ringkasan Isi', value: cleanSummary }] : []),
            { label: 'Tanggal Surat', value: letter.letter_date || '-' },
          ],
        });
      }
    }
  }

  // 7. REKAP ABSENSI PDF (RKP-...) — Wajib Terdaftar di Ledger DB
  if (docType === 'REKAP_ABSENSI' || ref.toUpperCase().startsWith('RKP-')) {
    const upperRef = ref.toUpperCase();
    const { data: ledgerRow } = await supabase
      .from('document_verification_ledger')
      .select('reference_code, title, issued_at, metadata, is_revoked')
      .eq('reference_code', upperRef)
      .maybeSingle();

    if (ledgerRow) {
      const meta = (ledgerRow.metadata || {}) as Record<string, unknown>;
      return NextResponse.json({
        valid: !ledgerRow.is_revoked,
        documentType: 'REKAP_ABSENSI',
        reference: ledgerRow.reference_code,
        title: ledgerRow.title || 'Dokumen Rekapitulasi Absensi Resmi',
        statusLabel: ledgerRow.is_revoked
          ? 'DOKUMEN DICABUT / TIDAK BERLAKU'
          : 'TERVERIFIKASI SAH (LEDGER RESMI)',
        issuedAt: ledgerRow.issued_at,
        details: [
          { label: 'Jenis Rekap', value: String(meta.kind || upperRef.split('-')[1] || '-') },
          ...(meta.period ? [{ label: 'Periode', value: String(meta.period) }] : []),
          { label: 'Kode Referensi', value: ledgerRow.reference_code },
          {
            label: 'Waktu Terbit',
            value: formatSafeDateTime(ledgerRow.issued_at),
          },
        ],
      });
    }
  }

  // 8. PENILAIAN & RAPORT PDF (PNL-...) — Wajib Terdaftar di Ledger DB
  if (docType === 'PENILAIAN' || ref.toUpperCase().startsWith('PNL-')) {
    const upperRef = ref.toUpperCase();
    const { data: ledgerRow } = await supabase
      .from('document_verification_ledger')
      .select('reference_code, title, issued_at, metadata, is_revoked')
      .eq('reference_code', upperRef)
      .maybeSingle();

    if (ledgerRow) {
      const meta = (ledgerRow.metadata || {}) as Record<string, unknown>;
      return NextResponse.json({
        valid: !ledgerRow.is_revoked,
        documentType: 'PENILAIAN',
        reference: ledgerRow.reference_code,
        title: ledgerRow.title || 'Dokumen Penilaian Mata Pelajaran',
        statusLabel: ledgerRow.is_revoked
          ? 'DOKUMEN DICABUT / TIDAK BERLAKU'
          : 'TERVERIFIKASI SAH (LEDGER RESMI)',
        issuedAt: ledgerRow.issued_at,
        details: [
          { label: 'Kategori Dokumen', value: ledgerRow.title || '-' },
          ...(meta.subtitle ? [{ label: 'Keterangan', value: String(meta.subtitle) }] : []),
          { label: 'Kode Referensi', value: ledgerRow.reference_code },
          {
            label: 'Waktu Terbit',
            value: formatSafeDateTime(ledgerRow.issued_at),
          },
        ],
      });
    }
  }

  // 9. MUTASI REKENING TABUNGAN PDF (MUT-<ID8>-<YYYYMMDD>-<TS36>) — Query Indeks UUID
  if (docType === 'MUTASI_TABUNGAN' || ref.toUpperCase().startsWith('MUT-')) {
    const upperRef = ref.toUpperCase();
    const mutMatch = upperRef.match(/^MUT-([A-F0-9]{8})-(\d{8})-([A-Z0-9]+)$/);
    if (mutMatch) {
      const idPrefix = mutMatch[1].toLowerCase();
      const uuidLow = `${idPrefix}-0000-0000-0000-000000000000`;
      const uuidHigh = `${idPrefix}-ffff-ffff-ffff-ffffffffffff`;
      const dateCompact = mutMatch[2];
      const tsToken = mutMatch[3];
      const tsMs = Number.parseInt(tsToken, 36);
      const parsedDate =
        !Number.isNaN(tsMs) && tsMs >= 1577836800000 && tsMs <= 4102444800000
          ? new Date(tsMs).toISOString()
          : `${dateCompact.slice(0, 4)}-${dateCompact.slice(4, 6)}-${dateCompact.slice(6, 8)}`;

      const { data: accounts } = await supabase
        .from('savings_accounts')
        .select('id, account_number, owner_name, owner_type, balance, is_active')
        .gte('id', uuidLow)
        .lte('id', uuidHigh)
        .limit(5);

      const matchedAccount = (accounts || []).find((a) =>
        String(a.id).replace(/-/g, '').toLowerCase().startsWith(idPrefix)
      );

      if (matchedAccount) {
        return NextResponse.json({
          valid: true,
          documentType: 'MUTASI_TABUNGAN',
          reference: upperRef,
          title: 'Dokumen Mutasi Rekening Tabungan Digital',
          statusLabel: matchedAccount.is_active
            ? 'TERVERIFIKASI SAH (REKENING AKTIF)'
            : 'TERVERIFIKASI (REKENING NONAKTIF)',
          issuedAt: parsedDate,
          details: [
            { label: 'Pemilik Rekening', value: matchedAccount.owner_name || '-' },
            { label: 'Nomor Rekening', value: matchedAccount.account_number || '-' },
            { label: 'Kategori Nasabah', value: matchedAccount.owner_type || '-' },
            {
              label: 'Saldo Rekening Saat Ini',
              value: formatRupiah(Number(matchedAccount.balance) || 0),
            },
            { label: 'Kode Referensi Dokumen', value: upperRef },
            {
              label: 'Waktu Cetak Dokumen',
              value:
                new Date(parsedDate).toLocaleString('id-ID', {
                  timeZone: 'Asia/Jakarta',
                  day: '2-digit',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                }) + ' WIB',
            },
          ],
        });
      }
    }
  }

  // 10. TTE QR CODE PDF (TTE-YYYYMM-XXXXXX)
  if (!docType || docType === 'TTE' || ref.toUpperCase().startsWith('TTE-')) {
    const upperRef = ref.toUpperCase();
    const safeRefLike = escapePostgrestLikeValue(upperRef);
    const { data: tteDoc } = await supabase
      .from('tte_documents')
      .select(
        'id, reference_code, letter_number, letter_date, subject, category, counterparty, signatory_scope, signatory_name, signatory_title, signatory_nip, status, allow_public_pdf_download, signed_pdf_sha256, approved_at, approved_by_name, revoked_at, revoked_by_name, revocation_reason, page_count'
      )
      .ilike('reference_code', safeRefLike)
      .maybeSingle();

    if (tteDoc) {
      const { data: signerRows } = await supabase
        .from('tte_document_signers')
        .select('signer_order, signatory_name, signatory_title, signatory_nip, status, approved_at')
        .eq('tte_document_id', tteDoc.id)
        .order('signer_order', { ascending: true });

      const multiSigners = Array.isArray(signerRows) ? signerRows : [];
      const isSigned = tteDoc.status === 'SIGNED';
      const isRevoked = tteDoc.status === 'REVOKED';
      const statusLabel = isSigned
        ? 'TERVERIFIKASI SAH (TTE RESMI)'
        : isRevoked
          ? 'DOKUMEN DICABUT / TIDAK BERLAKU'
          : tteDoc.status === 'REJECTED'
            ? 'PENGAJUAN TTE DITOLAK'
            : 'MENUNGGU PERSETUJUAN TTE';

      const signerDetailRows =
        multiSigners.length > 1
          ? multiSigners.map((s, idx) => ({
              label: `Penandatangan #${idx + 1}`,
              value: `${s.signatory_name} — ${s.signatory_title}${
                s.signatory_nip ? ` (NIP. ${s.signatory_nip})` : ''
              }${s.approved_at ? ` • Disetujui ${formatSafeDateTime(s.approved_at)}` : ` • ${s.status}`}`,
            }))
          : [
              { label: 'Penandatangan', value: tteDoc.signatory_name || '-' },
              { label: 'Jabatan Penandatangan', value: tteDoc.signatory_title || '-' },
              ...(tteDoc.signatory_nip
                ? [{ label: 'NIP Penandatangan', value: tteDoc.signatory_nip }]
                : []),
            ];

      return NextResponse.json({
        valid: isSigned,
        documentType: 'TTE',
        reference: tteDoc.reference_code,
        title: `Surat Resmi Ber-TTE — ${tteDoc.subject}`,
        statusLabel,
        issuedAt: tteDoc.approved_at || tteDoc.letter_date,
        details: [
          { label: 'Kode Referensi TTE', value: tteDoc.reference_code },
          { label: 'Nomor Surat', value: tteDoc.letter_number || '-' },
          { label: 'Perihal', value: tteDoc.subject || '-' },
          { label: 'Tanggal Surat', value: tteDoc.letter_date || '-' },
          ...(tteDoc.counterparty
            ? [{ label: 'Tujuan / Pihak Terkait', value: tteDoc.counterparty }]
            : []),
          ...signerDetailRows,
          {
            label: 'Waktu Pembubuhan TTE',
            value: tteDoc.approved_at ? formatSafeDateTime(tteDoc.approved_at) : '-',
          },
          ...(isRevoked
            ? [
                {
                  label: 'Waktu Pencabutan',
                  value: formatSafeDateTime(tteDoc.revoked_at),
                },
                {
                  label: 'Dicabut Oleh',
                  value: tteDoc.revoked_by_name || '-',
                },
                {
                  label: 'Alasan Pencabutan',
                  value: tteDoc.revocation_reason || '-',
                },
              ]
            : []),
        ],
        tteMeta: {
          status: tteDoc.status,
          signedPdfSha256: tteDoc.signed_pdf_sha256 || null,
          allowPublicPdfDownload: Boolean(isSigned && tteDoc.allow_public_pdf_download),
          pdfProxyUrl:
            isSigned && tteDoc.allow_public_pdf_download
              ? `/api/public/verifikasi/tte-pdf?ref=${encodeURIComponent(tteDoc.reference_code)}`
              : null,
          revokedAt: tteDoc.revoked_at || null,
          revocationReason: tteDoc.revocation_reason || null,
          signatoryName: tteDoc.signatory_name || '-',
          signatoryTitle: tteDoc.signatory_title || '-',
          pageCount: Number(tteDoc.page_count) || 1,
        },
      });
    }
  }

  // 11. BERITA ACARA TUTUP KAS BKU (BKU-YYYYMM-XXXXXX)
  if (docType === 'BA_TUTUP_KAS_BKU' || ref.toUpperCase().startsWith('BKU-')) {
    const upperRef = ref.toUpperCase();
    const { data: closingRow } = await supabase
      .from('cashbook_monthly_closings')
      .select('*')
      .eq('verification_code', upperRef)
      .maybeSingle();

    if (closingRow) {
      const monthNames = [
        'Januari',
        'Februari',
        'Maret',
        'April',
        'Mei',
        'Juni',
        'Juli',
        'Agustus',
        'September',
        'Oktober',
        'November',
        'Desember',
      ];
      const monthLabel = monthNames[(Number(closingRow.month) || 1) - 1] || String(closingRow.month);
      const isClosed = closingRow.status === 'CLOSED';
      return NextResponse.json({
        valid: isClosed,
        documentType: 'BA_TUTUP_KAS_BKU',
        reference: closingRow.verification_code,
        title: `Berita Acara Tutup Kas BKU — ${monthLabel} ${closingRow.fiscal_year}`,
        statusLabel: isClosed
          ? 'TERVERIFIKASI SAH (TUTUP BUKU TERKUNCI)'
          : 'STATUS DIBUKA KEMBALI (REOPENED)',
        issuedAt: closingRow.closed_at,
        details: [
          { label: 'Periode Buku Kas', value: `${monthLabel} ${closingRow.fiscal_year}` },
          { label: 'Sumber Dana', value: closingRow.funding_source === 'ALL' ? 'Semua Sumber Dana' : closingRow.funding_source },
          { label: 'Saldo Awal Periode', value: formatRupiah(Number(closingRow.opening_balance) || 0) },
          { label: 'Total Penerimaan', value: formatRupiah(Number(closingRow.total_in) || 0) },
          { label: 'Total Pengeluaran', value: formatRupiah(Number(closingRow.total_out) || 0) },
          { label: 'Saldo Akhir Buku', value: formatRupiah(Number(closingRow.closing_balance) || 0) },
          { label: 'Kas Tunai / Bank', value: `Tunai ${formatRupiah(Number(closingRow.cash_on_hand) || 0)} • Bank ${formatRupiah(Number(closingRow.bank_balance) || 0)}` },
          { label: 'Disahkan Oleh', value: closingRow.closed_by_name || '-' },
          { label: 'Waktu Penutupan', value: formatSafeDateTime(closingRow.closed_at) },
        ],
      });
    }
  }

  // 12. SURAT KETERANGAN BEBAS TUNGGAKAN SPP (SBT-YYYYMM-XXXXXX)
  if (docType === 'SURAT_BEBAS_TUNGGAKAN' || ref.toUpperCase().startsWith('SBT-')) {
    const upperRef = ref.toUpperCase();
    const { data: ledgerRow } = await supabase
      .from('document_verification_ledger')
      .select('reference_code, title, issued_at, metadata, is_revoked')
      .eq('reference_code', upperRef)
      .maybeSingle();

    if (ledgerRow) {
      const meta = (ledgerRow.metadata || {}) as Record<string, unknown>;
      return NextResponse.json({
        valid: !ledgerRow.is_revoked,
        documentType: 'SURAT_BEBAS_TUNGGAKAN',
        reference: ledgerRow.reference_code,
        title: ledgerRow.title || 'Surat Keterangan Bebas Tunggakan SPP',
        statusLabel: ledgerRow.is_revoked
          ? 'DOKUMEN DICABUT / TIDAK BERLAKU'
          : 'TERVERIFIKASI SAH (BEBAS TUNGGAKAN)',
        issuedAt: ledgerRow.issued_at,
        details: [
          { label: 'Nama Siswa', value: String(meta.studentName || '-') },
          { label: 'NIS / NISN', value: `${String(meta.nis || '-')} / ${String(meta.nisn || '-')}` },
          { label: 'Kelas', value: String(meta.classroomName || '-') },
          { label: 'Tanggal Penerbitan', value: String(meta.issuedDate || '-') },
          { label: 'Status Administrasi', value: 'Lunas / Tidak Memiliki Tunggakan Jatuh Tempo' },
        ],
      });
    }
  }

  // 13. KARTU ANGGOTA KOPERASI (KOPERASI_ANGGOTA atau KOP-...)
  if (
    isKoperasiSupabaseConfigured() &&
    (docType === 'KOPERASI_ANGGOTA' ||
      (!docType &&
        ref.toUpperCase().startsWith('KOP-') &&
        !ref.toUpperCase().startsWith('KOP-PRJ-') &&
        !ref.toUpperCase().startsWith('KOP-LAP-')))
  ) {
    try {
      const db5 = createKoperasiSupabaseAdminClient();
      const safeRefLike = ref.replace(/[\\%_]/g, '\\$&');
      const { data: member } = await db5
        .from('koperasi_members')
        .select('member_code, full_name, member_category, class_or_position, staff_role, status, joined_at')
        .ilike('member_code', safeRefLike)
        .is('deleted_at', null)
        .maybeSingle();

      if (member) {
        const kopCfg = await getKoperasiConfig().catch(() => null);
        const isActive = String(member.status || '').toLowerCase() === 'aktif';
        return NextResponse.json({
          valid: isActive,
          documentType: 'KOPERASI_ANGGOTA',
          reference: String(member.member_code),
          title: `Kartu Anggota Resmi ${kopCfg?.nama_koperasi || 'Koperasi Madrasah'}`,
          statusLabel: isActive
            ? 'ANGGOTA AKTIF TERVERIFIKASI'
            : `STATUS ANGGOTA: ${String(member.status || 'NONAKTIF').toUpperCase()}`,
          issuedAt: member.joined_at || null,
          details: [
            { label: 'Nama Koperasi', value: kopCfg?.nama_koperasi || 'Koperasi Madrasah' },
            { label: 'Kode Anggota', value: String(member.member_code) },
            { label: 'Nama Lengkap', value: String(member.full_name || '-') },
            { label: 'Kategori Anggota', value: String(member.member_category || '-') },
            { label: 'Kelas / Jabatan', value: String(member.class_or_position || '-') },
            ...(member.staff_role
              ? [{ label: 'Peran Pengurus', value: String(member.staff_role).replace(/_/g, ' ') }]
              : []),
            { label: 'Status Keanggotaan', value: String(member.status || '-') },
          ],
        });
      }
    } catch {
      // Fallback aman bila DB-5 tidak terjangkau
    }
  }

  // 14. DOKUMEN KOPERASI (SURAT PERJANJIAN CICILAN & 4 LAPORAN PDF: KOP-PRJ-... / KOP-LAP-...)
  if (
    isKoperasiSupabaseConfigured() &&
    (docType === 'KOPERASI_PERJANJIAN' ||
      docType === 'KOPERASI_LAPORAN' ||
      ref.toUpperCase().startsWith('KOP-PRJ-') ||
      ref.toUpperCase().startsWith('KOP-LAP-'))
  ) {
    try {
      const db5 = createKoperasiSupabaseAdminClient();
      const upperRef = ref.toUpperCase();
      const { data: kopDoc } = await db5
        .from('koperasi_document_verifications')
        .select('*')
        .eq('reference_code', upperRef)
        .maybeSingle();

      if (kopDoc) {
        const isSigned = kopDoc.status === 'SIGNED';
        const isRevoked = kopDoc.status === 'REVOKED';
        const isLaporan = kopDoc.doc_type === 'KOPERASI_LAPORAN';
        const meta = (kopDoc.metadata || {}) as Record<string, unknown>;

        const statusLabel = isRevoked
          ? 'DOKUMEN DICABUT / TIDAK BERLAKU'
          : isSigned
            ? 'TERVERIFIKASI SAH (TERTANDATANGANI ELEKTRONIK)'
            : 'TERVERIFIKASI SAH — Menunggu TTE Pengurus';

        const details: Array<{ label: string; value: string }> = [
          {
            label: 'Nama Koperasi',
            value: String(meta.namaKoperasi || 'Koperasi Madrasah'),
          },
          {
            label: 'Jenis Dokumen',
            value: isLaporan
              ? `Laporan Koperasi (${String(kopDoc.sub_type || 'Umum')})`
              : 'Surat Perjanjian Cicilan 0%',
          },
          ...(kopDoc.period_label
            ? [{ label: 'Periode Laporan', value: String(kopDoc.period_label) }]
            : []),
          ...(meta.installmentCode
            ? [{ label: 'Nomor Kontrak', value: String(meta.installmentCode) }]
            : []),
          ...(meta.memberName
            ? [
                {
                  label: 'Anggota Terkait',
                  value: `${String(meta.memberName)}${meta.memberCode ? ` (${String(meta.memberCode)})` : ''}`,
                },
              ]
            : []),
          ...(meta.productName
            ? [{ label: 'Objek Produk', value: String(meta.productName) }]
            : []),
          {
            label: 'Status TTE',
            value: isRevoked
              ? 'Dicabut (Revoked)'
              : isSigned
                ? 'Sudah Dibubuhi TTE Resmi'
                : 'Menunggu TTE Pengurus',
          },
          ...(isSigned && kopDoc.signatory_name
            ? [
                {
                  label: 'Penandatangan TTE',
                  value: `${String(kopDoc.signatory_name)}${kopDoc.signatory_title ? ` — ${String(kopDoc.signatory_title)}` : ''}`,
                },
                ...(kopDoc.signatory_nip
                  ? [{ label: 'NIP Penandatangan', value: String(kopDoc.signatory_nip) }]
                  : []),
                {
                  label: 'Waktu TTE',
                  value: formatSafeDateTime(kopDoc.signed_at),
                },
              ]
            : []),
          ...(isRevoked
            ? [
                {
                  label: 'Waktu Pencabutan',
                  value: formatSafeDateTime(kopDoc.revoked_at),
                },
                {
                  label: 'Alasan Pencabutan',
                  value: String(kopDoc.revocation_reason || '-'),
                },
              ]
            : []),
        ];

        const allowPublicPdf = isLaporan && !isRevoked && Boolean(kopDoc.pdf_key);

        return NextResponse.json({
          valid: !isRevoked,
          documentType: String(kopDoc.doc_type),
          reference: String(kopDoc.reference_code),
          title: String(kopDoc.title || 'Dokumen Resmi Koperasi'),
          statusLabel,
          issuedAt: kopDoc.signed_at || kopDoc.created_at,
          details,
          tteMeta: {
            status: isRevoked ? 'REVOKED' : isSigned ? 'SIGNED' : 'PENDING_APPROVAL',
            signedPdfSha256: kopDoc.pdf_sha256 ? String(kopDoc.pdf_sha256) : null,
            allowPublicPdfDownload: allowPublicPdf,
            pdfProxyUrl: allowPublicPdf
              ? `/api/public/verifikasi/koperasi-pdf?ref=${encodeURIComponent(String(kopDoc.reference_code))}`
              : null,
            revokedAt: kopDoc.revoked_at || null,
            revocationReason: kopDoc.revocation_reason || null,
            signatoryName: kopDoc.signatory_name || '-',
            signatoryTitle: kopDoc.signatory_title || '-',
            pageCount: 1,
          },
        });
      }
    } catch {
      // Fallback aman bila tabel koperasi_document_verifications belum tersedia
    }
  }

  return NextResponse.json(
    {
      valid: false,
      reference: ref,
      error:
        'Dokumen atau nomor referensi tidak ditemukan di sistem. Pastikan nomor referensi atau QR Code benar dan berasal dari dokumen resmi lembaga.',
    },
    { status: 404 }
  );
}
