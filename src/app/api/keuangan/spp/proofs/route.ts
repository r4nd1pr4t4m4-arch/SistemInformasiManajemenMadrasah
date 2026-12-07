import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { notifyStudentFamilyEvent } from '@/lib/notifications/event-hooks';
import { canUserAccessStudentFinance } from '@/lib/auth/finance-ownership';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  enqueueFinancePosting,
  mapPaymentMethodToChannel,
} from '@/lib/domain/finance-posting-queue';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

function getTodayWibIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

const SubmitProofSchema = z.object({
  bill_id: z.string().uuid(),
  amount_claimed: z
    .number()
    .finite()
    .min(1000, 'Nominal transfer minimal Rp 1.000.')
    .max(999_999_999_999),
  payment_method: z.enum(['TRANSFER', 'QRIS']).default('TRANSFER'),
  transfer_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal transfer harus YYYY-MM-DD.')
    .refine((val) => {
      const parsed = Date.parse(`${val}T00:00:00Z`);
      return !Number.isNaN(parsed) && new Date(parsed).toISOString().slice(0, 10) === val;
    }, 'Tanggal transfer tidak valid.'),
  proof_file_url: z
    .string()
    .trim()
    .min(4, 'Tautan atau berkas bukti transfer wajib diisi.')
    .max(2048)
    .refine(
      (val) => /^https?:\/\//i.test(val) || val.startsWith('/api/'),
      'URL bukti transfer harus diawali https:// atau http://.'
    ),
  notes: z.string().max(500).optional().nullable(),
});

const ReviewProofSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(['DISETUJUI', 'DITOLAK']),
  reviewer_notes: z.string().max(500).optional().nullable(),
});

export async function GET() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ proofs: [] }, { headers: NO_STORE_HEADERS });
  }

  const supabase = createSupabaseAdminClient();
  const isSppStaff = hasAnyRole(session, PERMISSIONS.SPP_VIEW);

  if (isSppStaff) {
    const { data, error } = await supabase
      .from('spp_payment_proofs')
      .select(
        '*, student:students(id, full_name, nis), bill:student_bills(id, amount, paid_amount, status, billing_month, billing_year, fee_type:fee_types(name))'
      )
      .order('created_at', { ascending: false })
      .limit(150);

    if (error) {
      if (error.code === '42P01') return NextResponse.json({ proofs: [] }, { headers: NO_STORE_HEADERS });
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500, headers: NO_STORE_HEADERS });
    }
    return NextResponse.json({ proofs: data || [] }, { headers: NO_STORE_HEADERS });
  }

  // Siswa / Orang Tua: ambil bukti milik sendiri
  const { data, error } = await supabase
    .from('spp_payment_proofs')
    .select(
      '*, student:students(id, full_name, nis), bill:student_bills(id, amount, paid_amount, status, billing_month, billing_year, fee_type:fee_types(name))'
    )
    .eq('submitted_by', session.userId)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    if (error.code === '42P01') return NextResponse.json({ proofs: [] }, { headers: NO_STORE_HEADERS });
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500, headers: NO_STORE_HEADERS });
  }
  return NextResponse.json({ proofs: data || [] }, { headers: NO_STORE_HEADERS });
}

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503, headers: NO_STORE_HEADERS });
  }

  try {
    const body = await request.json();
    const parsed = SubmitProofSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data bukti transfer tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (parsed.data.transfer_date > getTodayWibIso()) {
      return NextResponse.json(
        { error: 'Tanggal transfer tidak boleh melebihi hari ini.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data: bill, error: billErr } = await supabase
      .from('student_bills')
      .select('id, student_id, amount, paid_amount, status')
      .eq('id', parsed.data.bill_id)
      .maybeSingle();

    if (billErr || !bill) {
      return NextResponse.json({ error: 'Tagihan SPP tidak ditemukan.' }, { status: 404 });
    }
    const canSubmitForStudent = await canUserAccessStudentFinance(
      supabase,
      session,
      bill.student_id as string,
      hasAnyRole(session, PERMISSIONS.SPP_MANAGE)
    );
    if (!canSubmitForStudent) {
      return NextResponse.json(
        { error: 'Akses ditolak. Anda hanya dapat mengirim bukti transfer untuk tagihan milik sendiri/putra-putri Anda.' },
        { status: 403 }
      );
    }
    if (bill.status === 'LUNAS') {
      return NextResponse.json({ error: 'Tagihan ini sudah berstatus LUNAS.' }, { status: 400 });
    }

    const { data, error } = await supabase
      .from('spp_payment_proofs')
      .insert({
        bill_id: bill.id,
        student_id: bill.student_id,
        submitted_by: session.userId,
        amount_claimed: parsed.data.amount_claimed,
        payment_method: parsed.data.payment_method,
        transfer_date: parsed.data.transfer_date,
        proof_file_url: parsed.data.proof_file_url,
        notes: parsed.data.notes || null,
        status: 'MENUNGGU_VERIFIKASI',
      })
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500, headers: NO_STORE_HEADERS });
    return NextResponse.json({ proof: data }, { headers: NO_STORE_HEADERS });
  } catch {
    return NextResponse.json({ error: 'Gagal mengirim bukti transfer.' }, { status: 500, headers: NO_STORE_HEADERS });
  }
}

export async function PATCH(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.' },
      { status: 401 }
    );
  }
  if (!hasAnyRole(session, PERMISSIONS.SPP_MANAGE)) {
    return NextResponse.json(
      { error: 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk memverifikasi bukti transfer.' },
      { status: 403 }
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = ReviewProofSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Data verifikasi tidak valid.' }, { status: 400 });
    }

    const supabase = createSupabaseAdminClient();
    const { data: proof, error: fetchErr } = await supabase
      .from('spp_payment_proofs')
      .select('*')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (fetchErr || !proof) {
      return NextResponse.json({ error: 'Bukti transfer tidak ditemukan.' }, { status: 404 });
    }
    if (proof.status !== 'MENUNGGU_VERIFIKASI') {
      return NextResponse.json(
        { error: 'Bukti transfer ini sudah diverifikasi sebelumnya.' },
        { status: 409 }
      );
    }

    const nowIso = new Date().toISOString();
    const trimmedNotes = parsed.data.reviewer_notes?.trim() || null;

    // Optimistic lock atomik untuk mencegah double-approval / double-payment bersamaan
    const { data: updated, error: updErr } = await supabase
      .from('spp_payment_proofs')
      .update({
        status: parsed.data.decision,
        reviewer_notes: trimmedNotes,
        reviewed_by: session.userId,
        reviewed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', proof.id)
      .eq('status', 'MENUNGGU_VERIFIKASI')
      .select('*')
      .maybeSingle();

    if (updErr) {
      return NextResponse.json({ error: sanitizeApiError(updErr) }, { status: 500 });
    }
    if (!updated) {
      return NextResponse.json(
        { error: 'Bukti transfer ini baru saja diproses oleh pengguna lain. Silakan segarkan halaman.' },
        { status: 409 }
      );
    }

    let receiptNumber: string | null = null;
    if (parsed.data.decision === 'DISETUJUI') {
      const { data: bill, error: billErr } = await supabase
        .from('student_bills')
        .select('id, amount, paid_amount, status, student_id')
        .eq('id', proof.bill_id)
        .maybeSingle();

      if (billErr || !bill) {
        await supabase
          .from('spp_payment_proofs')
          .update({
            status: 'MENUNGGU_VERIFIKASI',
            reviewer_notes: null,
            reviewed_by: null,
            reviewed_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', proof.id);
        return NextResponse.json({ error: 'Tagihan SPP terkait tidak ditemukan.' }, { status: 404 });
      }

      const nextPaid = Number(bill.paid_amount || 0) + Number(proof.amount_claimed || 0);
      const billAmount = Number(bill.amount || 0);
      const nextStatus = nextPaid >= billAmount ? 'LUNAS' : 'CICILAN';
      const receiptRand = Math.random().toString(36).slice(2, 6).toUpperCase();
      receiptNumber = `TRF-${Date.now().toString().slice(-8)}-${receiptRand}`;

      const { error: payErr } = await supabase.from('bill_payments').insert({
        bill_id: bill.id,
        amount_paid: Number(proof.amount_claimed),
        payment_method: proof.payment_method,
        payment_date: proof.transfer_date || nowIso.slice(0, 10),
        receipt_number: receiptNumber,
        recorded_by: session.userId,
        notes: `Verifikasi bukti transfer mandiri (${proof.id.slice(0, 8)})`,
      });

      if (payErr) {
        await supabase
          .from('spp_payment_proofs')
          .update({
            status: 'MENUNGGU_VERIFIKASI',
            reviewer_notes: null,
            reviewed_by: null,
            reviewed_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', proof.id);
        return NextResponse.json({ error: sanitizeApiError(payErr) }, { status: 500 });
      }

      const { error: billUpdErr } = await supabase
        .from('student_bills')
        .update({
          paid_amount: nextPaid,
          status: nextStatus,
        })
        .eq('id', bill.id);

      if (billUpdErr) {
        return NextResponse.json({ error: sanitizeApiError(billUpdErr) }, { status: 500 });
      }

      const { data: billMeta } = await supabase
        .from('student_bills')
        .select('student:students(full_name), fee_type:fee_types(name, category)')
        .eq('id', bill.id)
        .maybeSingle();
      const feeObj = Array.isArray(billMeta?.fee_type) ? billMeta.fee_type[0] : billMeta?.fee_type;
      const stuObj = Array.isArray(billMeta?.student) ? billMeta.student[0] : billMeta?.student;
      const isKomite = feeObj?.category === 'KOMITE';
      await enqueueFinancePosting({
        sourceModule: isKomite ? 'KOMITE_PAYMENT' : 'SPP_PAYMENT',
        sourceRefId: `proof-${proof.id}`,
        entryDate: proof.transfer_date || nowIso.slice(0, 10),
        entryType: 'MASUK',
        suggestedFundingSource: isKomite ? 'KOMITE' : 'LAINNYA',
        suggestedCategory: feeObj?.name || (isKomite ? 'Iuran Komite' : 'SPP Siswa'),
        description: `Verifikasi Bukti Transfer ${feeObj?.name || 'SPP'} — ${stuObj?.full_name || 'Siswa'} (${receiptNumber})`,
        amount: Number(proof.amount_claimed),
        paymentChannel: mapPaymentMethodToChannel(proof.payment_method),
        referenceNo: receiptNumber,
        receiptUrl: proof.proof_file_url || null,
        createdBy: session.userId,
      });
    }

    await recordAuditLog({
      session,
      request,
      module: 'KEUANGAN_SPP',
      action: parsed.data.decision === 'DISETUJUI' ? 'APPROVE_SPP_PROOF' : 'REJECT_SPP_PROOF',
      entityType: 'spp_payment_proof',
      entityId: proof.id,
      summary: `${parsed.data.decision === 'DISETUJUI' ? 'Menyetujui' : 'Menolak'} bukti transfer SPP sebesar Rp${Number(proof.amount_claimed).toLocaleString('id-ID')}${receiptNumber ? ` (${receiptNumber})` : ''}`,
      metadata: {
        proofId: proof.id,
        billId: proof.bill_id,
        studentId: proof.student_id,
        amountClaimed: Number(proof.amount_claimed),
        decision: parsed.data.decision,
        receiptNumber,
        reviewerNotes: trimmedNotes,
      },
    });

    await notifyStudentFamilyEvent({
      studentId: proof.student_id,
      categoryKey: 'KEUANGAN_SPP',
      title:
        parsed.data.decision === 'DISETUJUI'
          ? 'Bukti Transfer SPP Disetujui'
          : 'Bukti Transfer SPP Ditolak',
      body:
        parsed.data.decision === 'DISETUJUI'
          ? `Pembayaran sebesar Rp${Number(proof.amount_claimed).toLocaleString('id-ID')} telah diverifikasi Bendahara.`
          : `Bukti transfer ditolak.${trimmedNotes ? ` Catatan: ${trimmedNotes}` : ''}`,
      url: '/portal/orang-tua/spp',
    });

    return NextResponse.json({ proof: updated });
  } catch {
    return NextResponse.json({ error: 'Gagal memverifikasi bukti transfer.' }, { status: 500 });
  }
}
