import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { computeKoperasiPayment, type KoperasiPaymentMethod } from '@/lib/koperasi/payment-calc';
import {
  awardKoperasiPoints,
  executeSavingsPaymentDeduction,
  getDb1WithdrawalFeeTiers,
} from '@/lib/koperasi/savings-payment';
import { buildInstallmentAgreementPdfWithLayout } from '@/lib/koperasi/agreement-pdf';
import {
  generateKoperasiDocReferenceCode,
  stampKoperasiPdfVerification,
} from '@/lib/koperasi/document-stamper';
import {
  deleteKoperasiR2Object,
  isKoperasiR2Configured,
  toKoperasiMediaProxyUrl,
  uploadBufferToKoperasiR2,
} from '@/lib/storage/koperasi-r2';

const ApplyInstallmentSchema = z.object({
  productId: z.string().uuid('ID produk tidak valid.'),
  tenorMonths: z.number().int().min(1).max(36),
  notes: z.string().trim().max(500).optional().default(''),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_PAYMENT_METHODS = new Set<KoperasiPaymentMethod>([
  'TUNAI',
  'QRIS',
  'TRANSFER_BANK',
  'SALDO_SUKARELA',
]);

function jsonNoStore(body: unknown, init?: { status?: number }) {
  const res = NextResponse.json(body, init);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

function getTodayWibDate(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id')?.trim();
    const scope = searchParams.get('scope')?.trim();
    const pendingVerifications = searchParams.get('pendingVerifications') === 'true';

    const db5 = createKoperasiSupabaseAdminClient();

    // Daftar antrean verifikasi angsuran (untuk halaman Verifikasi Pembayaran Admin/Bendahara)
    if (pendingVerifications) {
      if (!session.permissions.includes('approve_cicilan')) {
        return jsonNoStore({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const { data: scheds } = await db5
        .from('koperasi_installment_schedules')
        .select('*')
        .eq('status', 'Menunggu Verifikasi')
        .order('updated_at', { ascending: false });

      const instIds = Array.from(new Set((scheds || []).map((s) => String(s.installment_id))));
      const { data: insts } =
        instIds.length > 0
          ? await db5.from('koperasi_installments').select('*').in('id', instIds)
          : { data: [] };
      const memIds = Array.from(new Set((insts || []).map((i) => String(i.member_id))));
      const { data: mems } =
        memIds.length > 0
          ? await db5.from('koperasi_members').select('id, full_name, member_code').in('id', memIds)
          : { data: [] };

      const instMap = new Map((insts || []).map((i) => [String(i.id), i]));
      const memMap = new Map((mems || []).map((m) => [String(m.id), m]));

      const items = (scheds || []).map((s) => {
        const inst = instMap.get(String(s.installment_id));
        const mem = inst ? memMap.get(String(inst.member_id)) : null;
        return {
          ...s,
          installment_code: inst?.installment_code || '-',
          product_name: inst?.product_name_snapshot || '-',
          member_name: mem?.full_name || '-',
          member_code: mem?.member_code || '-',
          payment_proof_url: s.payment_proof_key ? toKoperasiMediaProxyUrl(String(s.payment_proof_key)) : null,
        };
      });

      return jsonNoStore({ pendingSchedules: items });
    }

  // Detail jadwal angsuran 1 cicilan
  if (id) {
    if (!UUID_REGEX.test(id)) {
      return jsonNoStore({ error: 'ID cicilan tidak valid.' }, { status: 400 });
    }
    const { data: inst } = await db5.from('koperasi_installments').select('*').eq('id', id).maybeSingle();
    if (!inst) {
      return jsonNoStore({ error: 'Data cicilan tidak ditemukan.' }, { status: 404 });
    }
    if (!session.permissions.includes('approve_cicilan') && String(inst.member_id) !== session.memberId) {
      return jsonNoStore({ error: 'Akses ditolak.' }, { status: 403 });
    }
    const { data: schedules } = await db5
      .from('koperasi_installment_schedules')
      .select('*')
      .eq('installment_id', inst.id)
      .order('installment_number', { ascending: true });

    let agreementDocument: Record<string, unknown> | null = null;
    try {
      const { data: docRow } = await db5
        .from('koperasi_document_verifications')
        .select('*')
        .eq('doc_type', 'KOPERASI_PERJANJIAN')
        .eq('source_id', inst.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (docRow) {
        agreementDocument = {
          id: docRow.id,
          reference_code: docRow.reference_code,
          doc_type: docRow.doc_type,
          title: docRow.title,
          status: docRow.status,
          pdf_url: docRow.pdf_key ? toKoperasiMediaProxyUrl(String(docRow.pdf_key)) : null,
          pdf_sha256: docRow.pdf_sha256 || null,
          signatory_name: docRow.signatory_name || null,
          signatory_title: docRow.signatory_title || null,
          signatory_nip: docRow.signatory_nip || null,
          signed_at: docRow.signed_at || null,
          revoked_at: docRow.revoked_at || null,
          revocation_reason: docRow.revocation_reason || null,
          created_at: docRow.created_at,
        };
      }
    } catch {
      agreementDocument = null;
    }

    return jsonNoStore({
      installment: {
        ...inst,
        agreement_pdf_url: inst.agreement_pdf_key ? toKoperasiMediaProxyUrl(String(inst.agreement_pdf_key)) : null,
      },
      agreementDocument,
      schedules: (schedules || []).map((s) => ({
        ...s,
        payment_proof_url: s.payment_proof_key ? toKoperasiMediaProxyUrl(String(s.payment_proof_key)) : null,
      })),
    });
  }

  const isStaffView = scope === 'all' && session.permissions.includes('approve_cicilan');
  let query = db5.from('koperasi_installments').select('*').order('created_at', { ascending: false }).limit(150);
  if (!isStaffView) {
    query = query.eq('member_id', session.memberId);
  }
  const { data: rows } = await query;

  const memIds = Array.from(new Set((rows || []).map((r) => String(r.member_id))));
  const { data: mems } =
    memIds.length > 0
      ? await db5.from('koperasi_members').select('id, full_name, member_code').in('id', memIds)
      : { data: [] };
  const memMap = new Map((mems || []).map((m) => [String(m.id), m]));

  return jsonNoStore({
    installments: (rows || []).map((r) => {
      const m = memMap.get(String(r.member_id));
      return {
        ...r,
        member_name: m?.full_name || '-',
        member_code: m?.member_code || '-',
        agreement_pdf_url: r.agreement_pdf_key ? toKoperasiMediaProxyUrl(String(r.agreement_pdf_key)) : null,
      };
    }),
  });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memuat data cicilan.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = ApplyInstallmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Data pengajuan cicilan tidak valid.' }, { status: 400 });
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: prod } = await db5
    .from('koperasi_products')
    .select('*')
    .eq('id', parsed.data.productId)
    .eq('is_active', true)
    .maybeSingle();

  if (!prod || !prod.is_installment_allowed) {
    return NextResponse.json({ error: 'Produk ini tidak mendukung fasilitas cicilan.' }, { status: 400 });
  }
  if (Number(prod.stock) <= 0) {
    return NextResponse.json({ error: 'Stok produk sedang habis.' }, { status: 400 });
  }

  const tenors = Array.isArray(prod.installment_tenors)
    ? (prod.installment_tenors as { months: number; monthly_amount: number }[])
    : [];
  const chosen = tenors.find((t) => Number(t.months) === parsed.data.tenorMonths);
  if (!chosen) {
    return NextResponse.json({ error: 'Pilihan tenor cicilan tidak tersedia untuk produk ini.' }, { status: 400 });
  }

  const code = `CCL-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const { data: created, error } = await db5
    .from('koperasi_installments')
    .insert({
      installment_code: code,
      member_id: session.memberId,
      product_id: prod.id,
      product_name_snapshot: prod.name,
      cash_price: Number(prod.price),
      tenor_months: chosen.months,
      monthly_amount: chosen.monthly_amount,
      total_amount: chosen.months * chosen.monthly_amount,
      status: 'Pending',
      applicant_notes: parsed.data.notes || '',
    })
    .select('id')
    .single();

  if (error || !created) {
    return NextResponse.json({ error: 'Gagal mengirim pengajuan cicilan.' }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    id: created.id,
    installmentCode: code,
    message: `Pengajuan cicilan ${code} berhasil dikirim dan menunggu review Admin/Bendahara.`,
  });
}

async function checkAndCompleteInstallment(db5: ReturnType<typeof createKoperasiSupabaseAdminClient>, installmentId: string) {
  const { count } = await db5
    .from('koperasi_installment_schedules')
    .select('id', { count: 'exact', head: true })
    .eq('installment_id', installmentId)
    .neq('status', 'Lunas');

  if ((count ?? 1) === 0) {
    await db5
      .from('koperasi_installments')
      .update({ status: 'Lunas', updated_at: new Date().toISOString() })
      .eq('id', installmentId);
  }
}

export async function PATCH(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return jsonNoStore({ error: 'Payload permintaan tidak valid.' }, { status: 400 });
    }
    const action = String(body.action || '');
    const db5 = createKoperasiSupabaseAdminClient();
    const config = await getKoperasiConfig();
    const nowIso = new Date().toISOString();

    // 1. APPROVE / REJECT pengajuan cicilan (Admin/Bendahara)
    if (action === 'APPROVE' || action === 'REJECT_APPLICATION') {
      if (!session.permissions.includes('approve_cicilan')) {
        return jsonNoStore({ error: 'Izin approve_cicilan diperlukan.' }, { status: 403 });
      }
      const instId = String(body.id || '').trim();
      if (!UUID_REGEX.test(instId)) {
        return jsonNoStore({ error: 'ID cicilan tidak valid.' }, { status: 400 });
      }
      const adminNotes = String(body.adminNotes || '').trim().slice(0, 500);
      const { data: inst } = await db5.from('koperasi_installments').select('*').eq('id', instId).maybeSingle();
      if (!inst || inst.status !== 'Pending') {
        return jsonNoStore({ error: 'Pengajuan cicilan tidak ditemukan atau tidak berstatus Pending.' }, { status: 400 });
      }

      if (action === 'REJECT_APPLICATION') {
        await db5
          .from('koperasi_installments')
          .update({ status: 'Ditolak', admin_notes: adminNotes, updated_at: nowIso })
          .eq('id', inst.id)
          .eq('status', 'Pending');
        await db5.from('koperasi_notifications').insert({
          member_id: inst.member_id,
          title: 'Pengajuan Cicilan Ditolak',
          message: `Pengajuan ${inst.installment_code} ditolak. ${adminNotes}`,
          type: 'warning',
        });
        return jsonNoStore({ ok: true, message: 'Pengajuan cicilan ditolak.' });
      }

    // Kunci transisi status secara atomik sebelum memotong stok & membuat jadwal angsuran
    const { data: lockedInst } = await db5
      .from('koperasi_installments')
      .update({
        status: 'Berjalan',
        admin_notes: adminNotes,
        approved_by: session.userId,
        approved_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', inst.id)
      .eq('status', 'Pending')
      .select('id')
      .maybeSingle();

    if (!lockedInst) {
      return jsonNoStore(
        { error: 'Pengajuan cicilan ini sudah diproses oleh permintaan lain.' },
        { status: 409 }
      );
    }

    // Potong stok 1 unit produk
    if (inst.product_id) {
      const { data: prod } = await db5.from('koperasi_products').select('id, stock').eq('id', inst.product_id).maybeSingle();
      if (!prod || Number(prod.stock) <= 0) {
        await db5
          .from('koperasi_installments')
          .update({ status: 'Pending', approved_by: null, approved_at: null, updated_at: nowIso })
          .eq('id', inst.id);
        return jsonNoStore({ error: 'Stok produk habis; tidak dapat menyetujui cicilan.' }, { status: 400 });
      }
      const prev = Number(prod.stock);
      await db5.from('koperasi_products').update({ stock: prev - 1, updated_at: nowIso }).eq('id', prod.id);
      await db5.from('koperasi_stock_logs').insert({
        product_id: prod.id,
        change_type: 'CICILAN',
        delta: -1,
        stock_before: prev,
        stock_after: prev - 1,
        ref_id: String(inst.installment_code),
        notes: `Approval cicilan ${inst.installment_code}`,
        actor_user_id: session.userId,
      });
    }

    // Generate N jadwal angsuran bulanan
    const schedules = [];
    const baseDate = new Date();
    for (let i = 1; i <= Number(inst.tenor_months); i++) {
      const due = new Date(baseDate.getFullYear(), baseDate.getMonth() + i, baseDate.getDate());
      schedules.push({
        installment_id: inst.id,
        installment_number: i,
        due_date: due.toISOString().slice(0, 10),
        base_amount: Number(inst.monthly_amount),
        net_bill_amount: Number(inst.monthly_amount),
        grand_total: Number(inst.monthly_amount),
        status: 'Belum Lunas',
      });
    }
    await db5.from('koperasi_installment_schedules').insert(schedules);

    await db5.from('koperasi_notifications').insert({
      member_id: inst.member_id,
      title: 'Pengajuan Cicilan Disetujui!',
      message: `Cicilan ${inst.installment_code} telah disetujui dan jadwal angsuran sudah aktif.`,
      type: 'success',
    });

    return jsonNoStore({ ok: true, message: `Cicilan ${inst.installment_code} disetujui & jadwal angsuran dibuat.` });
  }

  // 2. CANCEL cicilan (Anggota saat Pending atau Staff)
  if (action === 'CANCEL') {
    const instId = String(body.id || '').trim();
    const reason = String(body.reason || '').trim();
    if (!UUID_REGEX.test(instId)) {
      return jsonNoStore({ error: 'ID cicilan tidak valid.' }, { status: 400 });
    }
    if (reason.length < 5) {
      return jsonNoStore({ error: 'Alasan pembatalan minimal 5 karakter.' }, { status: 400 });
    }
    const { data: inst } = await db5.from('koperasi_installments').select('*').eq('id', instId).maybeSingle();
    if (!inst) return jsonNoStore({ error: 'Cicilan tidak ditemukan.' }, { status: 404 });
    if (inst.status === 'Lunas' || inst.status === 'Dibatalkan' || inst.status === 'Ditolak') {
      return jsonNoStore(
        { error: `Cicilan berstatus ${inst.status} tidak dapat dibatalkan.` },
        { status: 400 }
      );
    }

    const isOwner = String(inst.member_id) === session.memberId;
    const isStaff = session.permissions.includes('approve_cicilan');
    if (!isStaff && (!isOwner || inst.status !== 'Pending')) {
      return jsonNoStore({ error: 'Anda hanya dapat membatalkan cicilan yang masih Pending.' }, { status: 403 });
    }

    await db5
      .from('koperasi_installments')
      .update({ status: 'Dibatalkan', cancel_reason: reason.slice(0, 500), updated_at: nowIso })
      .eq('id', inst.id);

    return jsonNoStore({ ok: true, message: `Cicilan ${inst.installment_code} dibatalkan.` });
  }

  // 3. PAY_SCHEDULE (Anggota bayar angsuran dengan 4 metode pembayaran)
  if (action === 'PAY_SCHEDULE') {
    const scheduleId = String(body.scheduleId || '').trim();
    if (!UUID_REGEX.test(scheduleId)) {
      return jsonNoStore({ error: 'ID jadwal angsuran tidak valid.' }, { status: 400 });
    }
    const rawMethod = String(body?.paymentMethod || 'TUNAI') as KoperasiPaymentMethod;
    if (!VALID_PAYMENT_METHODS.has(rawMethod)) {
      return jsonNoStore({ error: 'Metode pembayaran tidak valid.' }, { status: 400 });
    }
    const paymentMethod = rawMethod;
    const paymentProofKey = body?.paymentProofKey ? String(body.paymentProofKey) : null;

    const { data: sched } = await db5
      .from('koperasi_installment_schedules')
      .select('*')
      .eq('id', scheduleId)
      .maybeSingle();
    if (!sched || (sched.status !== 'Belum Lunas' && sched.status !== 'Terlambat')) {
      return NextResponse.json({ error: 'Jadwal angsuran tidak dapat dibayar.' }, { status: 400 });
    }

    const { data: inst } = await db5
      .from('koperasi_installments')
      .select('*')
      .eq('id', sched.installment_id)
      .single();
    if (!inst || String(inst.member_id) !== session.memberId) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    }

    // Validasi aturan bayar lebih awal: maks 3 angsuran Menunggu Verifikasi & bulan sebelumnya harus Lunas/Menunggu Verifikasi
    const { data: allScheds } = await db5
      .from('koperasi_installment_schedules')
      .select('installment_number, status')
      .eq('installment_id', inst.id)
      .order('installment_number', { ascending: true });

    const pendingCount = (allScheds || []).filter((s) => s.status === 'Menunggu Verifikasi').length;
    if (paymentMethod !== 'SALDO_SUKARELA' && pendingCount >= 3) {
      return NextResponse.json(
        { error: 'Maksimal 3 angsuran berturut-turut dalam status Menunggu Verifikasi.' },
        { status: 400 }
      );
    }

    const prevUnpaid = (allScheds || []).find(
      (s) => Number(s.installment_number) < Number(sched.installment_number) && s.status !== 'Lunas' && s.status !== 'Menunggu Verifikasi'
    );
    if (prevUnpaid) {
      return NextResponse.json(
        { error: `Harap selesaikan angsuran bulan ke-${prevUnpaid.installment_number} terlebih dahulu.` },
        { status: 400 }
      );
    }

    const feeTiers = await getDb1WithdrawalFeeTiers();
    const calc = computeKoperasiPayment({
      method: paymentMethod,
      subtotal: Number(sched.base_amount),
      discountAmount: 0,
      config,
      feeTiers,
    });
    if (!calc.ok) return NextResponse.json({ error: calc.error }, { status: 400 });

    const bd = calc.breakdown;
    if (
      paymentProofKey &&
      (!paymentProofKey.startsWith('koperasi-payment-proofs/') || paymentProofKey.includes('..'))
    ) {
      return NextResponse.json({ error: 'Path bukti pembayaran tidak valid.' }, { status: 400 });
    }
    if (bd.requiresProofUpload && !paymentProofKey) {
      return NextResponse.json({ error: 'Bukti Transfer/QRIS wajib diunggah.' }, { status: 400 });
    }

    const refCode = `${inst.installment_code}-B${sched.installment_number}`;
    if (bd.method === 'SALDO_SUKARELA') {
      const payRes = await executeSavingsPaymentDeduction({
        memberId: session.memberId,
        actorUserId: session.userId,
        breakdown: bd,
        source: 'KOPERASI_ANGSURAN',
        refCode,
        notes: `Angsuran ke-${sched.installment_number} (${inst.installment_code})`,
      });
      if (!payRes.ok) return NextResponse.json({ error: payRes.error }, { status: 400 });
    }

    const isOnTime = getTodayWibDate() <= String(sched.due_date);
    const nextStatus = bd.autoComplete ? 'Lunas' : 'Menunggu Verifikasi';

    const { data: updatedSched } = await db5
      .from('koperasi_installment_schedules')
      .update({
        net_bill_amount: bd.netBillAmount,
        payment_method: bd.method,
        service_fee: bd.serviceFee,
        withdrawal_gross_amount: bd.withdrawalGrossAmount,
        withdrawal_fee_amount: bd.withdrawalFeeAmount,
        withdrawal_change_amount: bd.withdrawalChangeAmount,
        grand_total: bd.grandTotal,
        payment_proof_key: paymentProofKey,
        status: nextStatus,
        paid_at: bd.autoComplete ? nowIso : null,
        verified_by: bd.autoComplete ? session.userId : null,
        verified_at: bd.autoComplete ? nowIso : null,
        on_time_point_awarded: bd.autoComplete && isOnTime,
        updated_at: nowIso,
      })
      .eq('id', sched.id)
      .in('status', ['Belum Lunas', 'Terlambat'])
      .select('id')
      .maybeSingle();

    if (!updatedSched) {
      return jsonNoStore({ error: 'Jadwal angsuran sudah dibayar atau sedang diverifikasi.' }, { status: 409 });
    }

    let earned = 0;
    if (bd.autoComplete) {
      if (isOnTime) {
        earned = await awardKoperasiPoints({
          memberId: session.memberId,
          netBillAmount: bd.netBillAmount,
          rasioPoin: config.rasio_poin,
          sourceType: 'ANGSURAN_TEPAT_WAKTU',
          refId: refCode,
          notes: `Angsuran tepat waktu ${refCode}`,
        });
      }
      await checkAndCompleteInstallment(db5, inst.id);
    }

    return NextResponse.json({
      ok: true,
      status: nextStatus,
      message: bd.autoComplete
        ? `Angsuran ke-${sched.installment_number} langsung Lunas via Saldo Sukarela (+${earned} poin).`
        : `Pembayaran angsuran ke-${sched.installment_number} dikirim dan menunggu verifikasi Bendahara.`,
    });
  }

  // 4. VERIFY_SCHEDULE (Admin/Bendahara: Setujui → Lunas + Poin Tepat Waktu; Tolak → Cascade Revert!)
  if (action === 'VERIFY_SCHEDULE' || action === 'ADMIN_DIRECT_PAY') {
    if (!session.permissions.includes('approve_cicilan')) {
      return jsonNoStore({ error: 'Izin approve_cicilan diperlukan.' }, { status: 403 });
    }
    const scheduleId = String(body.scheduleId || '').trim();
    if (!UUID_REGEX.test(scheduleId)) {
      return jsonNoStore({ error: 'ID jadwal angsuran tidak valid.' }, { status: 400 });
    }
    const approve = action === 'ADMIN_DIRECT_PAY' ? true : Boolean(body.approve);
    const reason = String(body.reason || '').trim();

    const { data: sched } = await db5
      .from('koperasi_installment_schedules')
      .select('*')
      .eq('id', scheduleId)
      .maybeSingle();
    if (!sched) return jsonNoStore({ error: 'Jadwal angsuran tidak ditemukan.' }, { status: 404 });
    if (sched.status === 'Lunas') {
      return jsonNoStore({ error: 'Angsuran ini sudah berstatus Lunas.' }, { status: 400 });
    }
    if (action === 'VERIFY_SCHEDULE' && sched.status !== 'Menunggu Verifikasi') {
      return jsonNoStore(
        { error: 'Angsuran ini tidak sedang dalam status Menunggu Verifikasi.' },
        { status: 400 }
      );
    }

    const { data: inst } = await db5
      .from('koperasi_installments')
      .select('*')
      .eq('id', sched.installment_id)
      .maybeSingle();
    if (!inst) {
      return jsonNoStore({ error: 'Data induk cicilan tidak ditemukan.' }, { status: 404 });
    }

    if (approve) {
      const isOnTime = getTodayWibDate() <= String(sched.due_date);
      const { data: lockedSched } = await db5
        .from('koperasi_installment_schedules')
        .update({
          status: 'Lunas',
          paid_at: nowIso,
          verified_by: session.userId,
          verified_at: nowIso,
          on_time_point_awarded: isOnTime,
          updated_at: nowIso,
        })
        .eq('id', sched.id)
        .neq('status', 'Lunas')
        .select('id')
        .maybeSingle();

      if (!lockedSched) {
        return jsonNoStore({ error: 'Angsuran ini sudah diproses menjadi Lunas oleh permintaan lain.' }, { status: 409 });
      }

      // Perbaikan audit #5: pemberian poin ketepatan waktu juga aktif pada verifikasiPembayaranAngsuran!
      let earned = 0;
      if (isOnTime && !sched.on_time_point_awarded) {
        earned = await awardKoperasiPoints({
          memberId: String(inst.member_id),
          netBillAmount: Number(sched.net_bill_amount || sched.base_amount),
          rasioPoin: config.rasio_poin,
          sourceType: 'ANGSURAN_TEPAT_WAKTU',
          refId: `${inst.installment_code}-B${sched.installment_number}`,
          notes: `Angsuran tepat waktu ke-${sched.installment_number} (${inst.installment_code})`,
        });
      }

      await checkAndCompleteInstallment(db5, inst.id);
      return jsonNoStore({
        ok: true,
        message: `Angsuran ke-${sched.installment_number} diverifikasi Lunas${earned > 0 ? ` (+${earned} poin tepat waktu)` : ''}.`,
      });
    }

    // Tolak angsuran (wajib alasan ≥ 10 karakter) + Cascade Revert angsuran berikutnya yang Menunggu Verifikasi
    if (reason.length < 10) {
      return jsonNoStore({ error: 'Alasan penolakan angsuran minimal 10 karakter.' }, { status: 400 });
    }

    await db5
      .from('koperasi_installment_schedules')
      .update({
        status: 'Belum Lunas',
        reject_reason: reason.slice(0, 500),
        payment_proof_key: null,
        updated_at: nowIso,
      })
      .eq('id', sched.id);

    // Cascade Revert bulan berikutnya yang ikut Menunggu Verifikasi
    await db5
      .from('koperasi_installment_schedules')
      .update({
        status: 'Belum Lunas',
        reject_reason: `Dibatalkan otomatis (cascade) karena penolakan bulan ke-${sched.installment_number}`,
        payment_proof_key: null,
        updated_at: nowIso,
      })
      .eq('installment_id', inst.id)
      .gt('installment_number', sched.installment_number)
      .eq('status', 'Menunggu Verifikasi');

    return jsonNoStore({
      ok: true,
      message: `Angsuran ke-${sched.installment_number} ditolak dan antrean bulan berikutnya telah di-cascade revert.`,
    });
  }

  // 5. GENERATE_AGREEMENT (Generate PDF Surat Perjanjian Cicilan → R2 Koperasi)
  if (action === 'GENERATE_AGREEMENT') {
    if (!session.permissions.includes('approve_cicilan')) {
      return jsonNoStore({ error: 'Akses ditolak.' }, { status: 403 });
    }
    if (!isKoperasiR2Configured()) {
      return jsonNoStore({ error: 'R2 Koperasi belum dikonfigurasi.' }, { status: 503 });
    }
    const instId = String(body.id || '').trim();
    if (!UUID_REGEX.test(instId)) {
      return jsonNoStore({ error: 'ID cicilan tidak valid.' }, { status: 400 });
    }
    const { data: inst } = await db5.from('koperasi_installments').select('*').eq('id', instId).maybeSingle();
    if (!inst) return jsonNoStore({ error: 'Cicilan tidak ditemukan.' }, { status: 404 });

    // Proteksi pasca-TTE: kunci Generate Ulang PDF jika sudah ada dokumen berstatus SIGNED
    const { data: signedDoc } = await db5
      .from('koperasi_document_verifications')
      .select('id, reference_code, status')
      .eq('doc_type', 'KOPERASI_PERJANJIAN')
      .eq('source_id', inst.id)
      .eq('status', 'SIGNED')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (signedDoc) {
      return jsonNoStore(
        {
          error: `Surat perjanjian (${signedDoc.reference_code}) sudah dibubuhi TTE resmi. Cabut (Revoke) dokumen terlebih dahulu sebelum men-generate ulang PDF.`,
        },
        { status: 409 }
      );
    }

    const [{ data: member }, { data: schedules }] = await Promise.all([
      db5.from('koperasi_members').select('*').eq('id', inst.member_id).maybeSingle(),
      db5
        .from('koperasi_installment_schedules')
        .select('installment_number, due_date, base_amount')
        .eq('installment_id', inst.id)
        .order('installment_number', { ascending: true }),
    ]);

    if (!member) {
      return jsonNoStore({ error: 'Data anggota pemohon tidak ditemukan.' }, { status: 404 });
    }

    const now = new Date();
    const referenceCode = generateKoperasiDocReferenceCode('KOPERASI_PERJANJIAN', now);

    const { buffer: rawPdfBuf, stampBoxMm } = buildInstallmentAgreementPdfWithLayout({
      namaKoperasi: config.nama_koperasi,
      alamatKoperasi: config.alamat,
      installmentCode: String(inst.installment_code),
      memberCode: String(member.member_code),
      memberName: String(member.full_name),
      memberCategory: String(member.member_category),
      memberPhone: String(member.phone || '-'),
      productName: String(inst.product_name_snapshot),
      cashPrice: Number(inst.cash_price),
      tenorMonths: Number(inst.tenor_months),
      monthlyAmount: Number(inst.monthly_amount),
      totalAmount: Number(inst.total_amount),
      approvedAt: String(inst.approved_at || inst.created_at),
      schedules: (schedules || []).map((s) => ({
        installment_number: Number(s.installment_number),
        due_date: String(s.due_date),
        base_amount: Number(s.base_amount),
      })),
    });

    const stamped = await stampKoperasiPdfVerification({
      pdfBytes: rawPdfBuf,
      docType: 'KOPERASI_PERJANJIAN',
      referenceCode,
      status: 'ISSUED',
      namaKoperasi: config.nama_koperasi,
      logoKey: config.logo_key,
      logoUrl: config.logo_url,
      stampBoxMm,
    });

    const uploaded = await uploadBufferToKoperasiR2({
      folder: 'koperasi-agreements',
      fileName: `perjanjian-${inst.installment_code}-${referenceCode}.pdf`,
      contentType: 'application/pdf',
      body: stamped.buffer,
    });

    await db5
      .from('koperasi_installments')
      .update({ agreement_pdf_key: uploaded.objectKey, updated_at: nowIso })
      .eq('id', inst.id);

    // Cabut otomatis versi ISSUED sebelumnya & bersihkan PDF R2 lama agar hanya 1 QR aktif per kontrak
    try {
      const { data: prevIssuedDocs } = await db5
        .from('koperasi_document_verifications')
        .select('id, pdf_key')
        .eq('doc_type', 'KOPERASI_PERJANJIAN')
        .eq('source_id', inst.id)
        .eq('status', 'ISSUED');

      if (prevIssuedDocs && prevIssuedDocs.length > 0) {
        const oldIds = prevIssuedDocs.map((d) => String(d.id));
        await db5
          .from('koperasi_document_verifications')
          .update({
            status: 'REVOKED',
            revoked_by_user_id: session.userId,
            revoked_by_name: session.fullName,
            revoked_at: nowIso,
            revocation_reason: 'Digantikan oleh versi PDF terbaru',
            updated_at: nowIso,
          })
          .in('id', oldIds);

        for (const oldDoc of prevIssuedDocs) {
          if (oldDoc.pdf_key && String(oldDoc.pdf_key) !== uploaded.objectKey) {
            deleteKoperasiR2Object(String(oldDoc.pdf_key)).catch(() => {});
          }
        }
      }
    } catch {
      // Abaikan bila tabel belum dimigrasi
    }

    // Catat di ledger verifikasi dokumen DB-5 (graceful bila migrasi 003 belum dijalankan)
    let agreementDocument: Record<string, unknown> | null = null;
    try {
      const { data: insertedDoc } = await db5
        .from('koperasi_document_verifications')
        .insert({
          reference_code: referenceCode,
          doc_type: 'KOPERASI_PERJANJIAN',
          sub_type: null,
          source_id: inst.id,
          title: `Surat Perjanjian Cicilan 0% — ${inst.installment_code}`,
          period_label: null,
          status: 'ISSUED',
          pdf_key: uploaded.objectKey,
          pdf_sha256: stamped.sha256,
          metadata: {
            namaKoperasi: config.nama_koperasi,
            installmentCode: String(inst.installment_code),
            memberName: String(member.full_name),
            memberCode: String(member.member_code),
            productName: String(inst.product_name_snapshot),
            tenorMonths: Number(inst.tenor_months),
            stampBoxMm,
          },
          created_by_user_id: session.userId,
          created_by_name: session.fullName,
          updated_at: nowIso,
        })
        .select('*')
        .single();
      if (insertedDoc) {
        agreementDocument = {
          ...insertedDoc,
          pdf_url: uploaded.proxyUrl,
        };
      }
    } catch {
      agreementDocument = null;
    }

    return jsonNoStore({
      ok: true,
      agreementUrl: uploaded.proxyUrl,
      referenceCode,
      agreementDocument,
      message: `PDF Surat Perjanjian (${referenceCode}) berhasil dibuat dengan QR Verifikasi.`,
    });
  }

  return jsonNoStore({ error: 'Aksi tidak dikenali.' }, { status: 400 });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memproses aksi cicilan.' }, { status: 500 });
  }
}
