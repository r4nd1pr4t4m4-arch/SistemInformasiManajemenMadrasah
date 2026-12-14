import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { computeKoperasiPayment } from '@/lib/koperasi/payment-calc';
import {
  awardKoperasiPoints,
  executeSavingsPaymentDeduction,
  getDb1WithdrawalFeeTiers,
} from '@/lib/koperasi/savings-payment';
import { isKoperasiR2Configured, uploadBufferToKoperasiR2 } from '@/lib/storage/koperasi-r2';

const CheckoutSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().uuid(),
        qty: z.number().int().min(1).max(999),
      })
    )
    .min(1, 'Minimal pilih 1 produk untuk checkout.')
    .max(20, 'Maksimal 20 jenis produk dalam 1 transaksi.'),
  paymentMethod: z.enum(['TUNAI', 'QRIS', 'TRANSFER_BANK', 'SALDO_SUKARELA']),
  paymentProofKey: z.string().trim().max(300).optional().nullable(),
  voucherCode: z.string().trim().max(60).optional().nullable(),
  notes: z.string().trim().max(500).optional().default(''),
});

function jsonNoStore(body: unknown, init?: { status?: number }) {
  const res = NextResponse.json(body, init);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

/**
 * GET: Mengembalikan konfigurasi pembayaran aktif (4 metode, rekening bank, QRIS, fee tiers DB-1, saldo sukarela)
 */
export async function GET() {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  try {
    const [config, feeTiers] = await Promise.all([getKoperasiConfig(), getDb1WithdrawalFeeTiers()]);

    return jsonNoStore({
      paymentConfig: {
        pay_enable_tunai: config.pay_enable_tunai,
        pay_enable_qris: config.pay_enable_qris,
        pay_enable_transfer: config.pay_enable_transfer,
        pay_enable_saldo: config.pay_enable_saldo,
        qris_max_amount: config.qris_max_amount,
        fee_cash: config.fee_cash,
        fee_qris_percent: config.fee_qris_percent,
        fee_transfer_flat: config.fee_transfer_flat,
        qris_image_url: config.qris_image_url,
        bank_accounts: config.bank_accounts.filter((b) => b.is_active),
      },
      feeTiers,
      saldoSukarela: session.simpananSukarela,
    });
  } catch (err) {
    console.error('[koperasi/cart-checkout GET] error:', err);
    return jsonNoStore({ error: 'Gagal memuat konfigurasi pembayaran Koperasi.' }, { status: 500 });
  }
}

/**
 * POST multipart/form-data: Upload bukti Transfer Bank / QRIS ke R2 Koperasi (folder privat)
 * POST application/json: Eksekusi Checkout Belanja
 */
export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  const contentType = request.headers.get('content-type') || '';

  if (contentType.includes('multipart/form-data')) {
    if (!isKoperasiR2Configured()) {
      return jsonNoStore({ error: 'R2 Koperasi belum dikonfigurasi.' }, { status: 503 });
    }
    try {
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return jsonNoStore({ error: 'File bukti pembayaran wajib dipilih.' }, { status: 400 });
      }
      if (file.size <= 0) {
        return jsonNoStore({ error: 'File bukti pembayaran tidak boleh kosong.' }, { status: 400 });
      }
      if (!['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(file.type)) {
        return jsonNoStore(
          { error: 'Bukti bayar harus berformat JPG, PNG, WebP, atau PDF.' },
          { status: 400 }
        );
      }
      if (file.size > 5 * 1024 * 1024) {
        return jsonNoStore({ error: 'Ukuran file bukti bayar maksimal 5 MB.' }, { status: 400 });
      }

      const uploaded = await uploadBufferToKoperasiR2({
        folder: 'koperasi-payment-proofs',
        fileName: file.name,
        contentType: file.type,
        body: Buffer.from(await file.arrayBuffer()),
      });

      return jsonNoStore({
        ok: true,
        proofKey: uploaded.objectKey,
        proofUrl: uploaded.proxyUrl,
      });
    } catch (err) {
      console.error('[koperasi/cart-checkout upload] error:', err);
      return jsonNoStore({ error: 'Gagal mengunggah bukti pembayaran.' }, { status: 500 });
    }
  }

  const body = await request.json().catch(() => null);
  const parsed = CheckoutSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message || 'Data checkout tidak valid.' },
      { status: 400 }
    );
  }

  // Gabungkan item dengan productId yang sama agar validasi & pengurangan stok tidak bisa di-bypass
  const mergedQtyMap = new Map<string, number>();
  for (const item of parsed.data.items) {
    const nextQty = (mergedQtyMap.get(item.productId) || 0) + item.qty;
    if (nextQty > 999) {
      return jsonNoStore({ error: 'Jumlah pembelian per produk melebihi batas maksimal.' }, { status: 400 });
    }
    mergedQtyMap.set(item.productId, nextQty);
  }
  const normalizedItems = Array.from(mergedQtyMap.entries()).map(([productId, qty]) => ({
    productId,
    qty,
  }));

  const db5 = createKoperasiSupabaseAdminClient();
  const [config, feeTiers] = await Promise.all([getKoperasiConfig(), getDb1WithdrawalFeeTiers()]);

  // 1. Validasi produk & stok
  const productIds = normalizedItems.map((i) => i.productId);
  const { data: products } = await db5
    .from('koperasi_products')
    .select('id, name, price, stock, is_active')
    .in('id', productIds);

  const prodMap = new Map((products || []).map((p) => [String(p.id), p]));
  let subtotal = 0;
  const lineItems: {
    productId: string;
    name: string;
    unitPrice: number;
    qty: number;
    lineTotal: number;
    prevStock: number;
  }[] = [];

  for (const item of normalizedItems) {
    const prod = prodMap.get(item.productId);
    if (!prod || !prod.is_active) {
      return jsonNoStore(
        { error: 'Salah satu produk tidak ditemukan atau sudah nonaktif.' },
        { status: 400 }
      );
    }
    if (Number(prod.stock) < item.qty) {
      return jsonNoStore(
        { error: `Stok produk "${prod.name}" tidak mencukupi (tersisa ${prod.stock}).` },
        { status: 400 }
      );
    }
    const unitPrice = Number(prod.price);
    const lineTotal = unitPrice * item.qty;
    subtotal += lineTotal;
    lineItems.push({
      productId: String(prod.id),
      name: String(prod.name),
      unitPrice,
      qty: item.qty,
      lineTotal,
      prevStock: Number(prod.stock),
    });
  }

  // 2. Validasi voucher opsional (jika ada)
  let voucherId: string | null = null;
  let discountAmount = 0;
  const cleanVoucher = parsed.data.voucherCode?.trim().toUpperCase() || '';

  if (cleanVoucher) {
    const { data: v } = await db5
      .from('koperasi_vouchers')
      .select('*')
      .eq('code', cleanVoucher)
      .eq('status', 'Aktif')
      .eq('voucher_type', 'DISKON')
      .maybeSingle();

    if (!v || new Date(v.expires_at).getTime() <= Date.now()) {
      return NextResponse.json({ error: 'Voucher tidak valid atau sudah kedaluwarsa.' }, { status: 400 });
    }
    if (v.scope === 'PERSONAL' && String(v.member_id) !== session.memberId) {
      return NextResponse.json({ error: 'Voucher ini bukan milik akun Anda.' }, { status: 403 });
    }
    if (subtotal < Number(v.min_purchase || 0)) {
      return NextResponse.json(
        { error: `Minimal belanja untuk voucher ini adalah Rp ${Number(v.min_purchase).toLocaleString('id-ID')}.` },
        { status: 400 }
      );
    }
    if (Number(v.used_count) >= Number(v.max_total_uses)) {
      return NextResponse.json({ error: 'Kuota voucher sudah habis.' }, { status: 400 });
    }
    const { count: memberUses } = await db5
      .from('koperasi_voucher_usages')
      .select('id', { count: 'exact', head: true })
      .eq('voucher_id', v.id)
      .eq('member_id', session.memberId)
      .is('rolled_back_at', null);
    if ((memberUses ?? 0) >= Number(v.max_uses_per_member || 1)) {
      return NextResponse.json({ error: 'Anda sudah mencapai batas pemakaian voucher ini.' }, { status: 400 });
    }
    voucherId = String(v.id);
    discountAmount = Math.min(subtotal, Number(v.value || 0));
  }

  // 3. Hitung rincian pembayaran (4 metode, batas QRIS ≤ 500k, biaya layanan, rumus potong saldo)
  const calc = computeKoperasiPayment({
    method: parsed.data.paymentMethod,
    subtotal,
    discountAmount,
    config,
    feeTiers,
  });

  if (!calc.ok) {
    return NextResponse.json({ error: calc.error }, { status: 400 });
  }

  const bd = calc.breakdown;
  if (
    parsed.data.paymentProofKey &&
    (!parsed.data.paymentProofKey.startsWith('koperasi-payment-proofs/') ||
      parsed.data.paymentProofKey.includes('..'))
  ) {
    return NextResponse.json({ error: 'Path bukti pembayaran tidak valid.' }, { status: 400 });
  }
  if (bd.requiresProofUpload && !parsed.data.paymentProofKey) {
    return NextResponse.json(
      { error: 'Bukti pembayaran Transfer Bank / QRIS wajib diunggah terlebih dahulu.' },
      { status: 400 }
    );
  }

  const trxCode = `TRX-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  // 4. Jika SALDO_SUKARELA, potong saldo dulu (validasi kecukupan saldo + sinkron DB-1)
  if (bd.method === 'SALDO_SUKARELA') {
    const payRes = await executeSavingsPaymentDeduction({
      memberId: session.memberId,
      actorUserId: session.userId,
      breakdown: bd,
      source: 'KOPERASI_CHECKOUT',
      refCode: trxCode,
      notes: `Pembayaran belanja ${trxCode}`,
    });
    if (!payRes.ok) {
      return NextResponse.json({ error: payRes.error }, { status: 400 });
    }
  }

  // 5. Potong stok setiap produk & catat Log_Stok
  for (const li of lineItems) {
    const nextStock = li.prevStock - li.qty;
    await db5
      .from('koperasi_products')
      .update({ stock: nextStock, updated_at: new Date().toISOString() })
      .eq('id', li.productId);
    await db5.from('koperasi_stock_logs').insert({
      product_id: li.productId,
      change_type: 'CHECKOUT',
      delta: -li.qty,
      stock_before: li.prevStock,
      stock_after: nextStock,
      ref_id: trxCode,
      notes: `Checkout ${trxCode}`,
      actor_user_id: session.userId,
    });
  }

  // 6. Simpan transaksi & item
  const trxStatus = bd.autoComplete ? 'Selesai' : 'Menunggu Konfirmasi';
  const nowIso = new Date().toISOString();

  const { data: trx, error: trxErr } = await db5
    .from('koperasi_transactions')
    .insert({
      trx_code: trxCode,
      member_id: session.memberId,
      subtotal: bd.subtotal,
      voucher_id: voucherId,
      voucher_code: cleanVoucher || null,
      discount_amount: bd.discountAmount,
      net_bill_amount: bd.netBillAmount,
      payment_method: bd.method,
      service_fee: bd.serviceFee,
      withdrawal_gross_amount: bd.withdrawalGrossAmount,
      withdrawal_fee_amount: bd.withdrawalFeeAmount,
      withdrawal_change_amount: bd.withdrawalChangeAmount,
      grand_total: bd.grandTotal,
      payment_proof_key: parsed.data.paymentProofKey || null,
      status: trxStatus,
      cashier_notes: parsed.data.notes || '',
      verified_by: bd.autoComplete ? session.userId : null,
      verified_at: bd.autoComplete ? nowIso : null,
    })
    .select('id')
    .single();

  if (trxErr || !trx) {
    return NextResponse.json({ error: 'Gagal menyimpan transaksi checkout.' }, { status: 500 });
  }

  await db5.from('koperasi_transaction_items').insert(
    lineItems.map((li) => ({
      transaction_id: trx.id,
      product_id: li.productId,
      product_name_snapshot: li.name,
      unit_price: li.unitPrice,
      qty: li.qty,
      line_total: li.lineTotal,
    }))
  );

  // 7. Tandai pemakaian voucher bila ada
  if (voucherId) {
    const { data: vRow } = await db5
      .from('koperasi_vouchers')
      .select('used_count, max_total_uses')
      .eq('id', voucherId)
      .single();
    if (vRow) {
      const nextUsed = Number(vRow.used_count) + 1;
      await db5
        .from('koperasi_vouchers')
        .update({
          used_count: nextUsed,
          status: nextUsed >= Number(vRow.max_total_uses) ? 'Terpakai' : 'Aktif',
          updated_at: nowIso,
        })
        .eq('id', voucherId);
      await db5.from('koperasi_voucher_usages').insert({
        voucher_id: voucherId,
        member_id: session.memberId,
        ref_type: 'TRANSACTION',
        ref_id: trx.id,
        discount_applied: bd.discountAmount,
      });
    }
  }

  // 8. Jika auto-complete (SALDO_SUKARELA), langsung berikan Poin Loyalitas!
  let earnedPoints = 0;
  if (bd.autoComplete) {
    earnedPoints = await awardKoperasiPoints({
      memberId: session.memberId,
      netBillAmount: bd.netBillAmount,
      rasioPoin: config.rasio_poin,
      sourceType: 'BELANJA',
      refId: trxCode,
      notes: `Belanja ${trxCode}`,
    });
  }

  return jsonNoStore({
    ok: true,
    transactionId: trx.id,
    trxCode,
    status: trxStatus,
    breakdown: bd,
    earnedPoints,
    message: bd.autoComplete
      ? `Pembayaran via Saldo Simpanan Sukarela berhasil! Transaksi ${trxCode} langsung Selesai (+${earnedPoints} poin).`
      : `Pesanan ${trxCode} berhasil dibuat dan menunggu konfirmasi kasir/bendahara.`,
  });
}
