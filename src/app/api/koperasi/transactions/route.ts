import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { computeSavingsCancelRefundOptionB } from '@/lib/koperasi/payment-calc';
import {
  awardKoperasiPoints,
  executeSavingsRefundOptionB,
  revokeKoperasiPoints,
} from '@/lib/koperasi/savings-payment';
import { toKoperasiMediaProxyUrl } from '@/lib/storage/koperasi-r2';

const ActionTrxSchema = z.object({
  id: z.string().uuid('ID transaksi tidak valid.'),
  action: z.enum(['CONFIRM', 'REJECT', 'CANCEL']),
  reason: z.string().trim().max(500).optional().default(''),
});

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VALID_TRX_STATUSES = new Set(['Menunggu Konfirmasi', 'Pending', 'Selesai', 'Dibatalkan']);

function jsonNoStore(body: unknown, init?: { status?: number }) {
  const res = NextResponse.json(body, init);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

export async function GET(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id')?.trim();
    const status = searchParams.get('status')?.trim();
    const scope = searchParams.get('scope')?.trim(); // 'all' untuk staff

    const db5 = createKoperasiSupabaseAdminClient();

    if (id) {
      if (!UUID_REGEX.test(id)) {
        return jsonNoStore({ error: 'ID transaksi tidak valid.' }, { status: 400 });
      }
      const { data: trx } = await db5
        .from('koperasi_transactions')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (!trx) {
        return jsonNoStore({ error: 'Transaksi tidak ditemukan.' }, { status: 404 });
      }
      if (!session.isStaff && String(trx.member_id) !== session.memberId) {
        return jsonNoStore({ error: 'Akses ditolak.' }, { status: 403 });
      }

      const [{ data: items }, { data: member }] = await Promise.all([
        db5.from('koperasi_transaction_items').select('*').eq('transaction_id', trx.id),
        db5
          .from('koperasi_members')
          .select('full_name, member_code, email')
          .eq('id', trx.member_id)
          .maybeSingle(),
      ]);

      return jsonNoStore({
        transaction: {
          ...trx,
          payment_proof_url: trx.payment_proof_key
            ? toKoperasiMediaProxyUrl(String(trx.payment_proof_key))
            : null,
          member_name: member?.full_name || '-',
          member_code: member?.member_code || '-',
        },
        items: items || [],
      });
    }

    const isStaffView = scope === 'all' && session.isStaff;
    let query = db5
      .from('koperasi_transactions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(150);

    if (!isStaffView) {
      query = query.eq('member_id', session.memberId);
    }
    if (status && status !== 'ALL' && VALID_TRX_STATUSES.has(status)) {
      query = query.eq('status', status);
    }

    const { data: rows } = await query;
    const memberIds = Array.from(new Set((rows || []).map((r) => String(r.member_id))));
    const { data: members } =
      memberIds.length > 0
        ? await db5.from('koperasi_members').select('id, full_name, member_code').in('id', memberIds)
        : { data: [] };

    const memMap = new Map((members || []).map((m) => [String(m.id), m]));
    const transactions = (rows || []).map((r) => {
      const m = memMap.get(String(r.member_id));
      return {
        ...r,
        member_name: m?.full_name || '-',
        member_code: m?.member_code || '-',
        payment_proof_url: r.payment_proof_key
          ? toKoperasiMediaProxyUrl(String(r.payment_proof_key))
          : null,
      };
    });

    return jsonNoStore({ transactions });
  } catch (err) {
    console.error('[koperasi/transactions GET] error:', err);
    return jsonNoStore({ error: 'Gagal memuat data transaksi Koperasi.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession('approve_cicilan');
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  const body = await request.json().catch(() => null);
  const parsed = ActionTrxSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore({ error: 'Payload aksi transaksi tidak valid.' }, { status: 400 });
  }

  const { id, action, reason } = parsed.data;
  if ((action === 'REJECT' || action === 'CANCEL') && reason.length < 5) {
    return jsonNoStore(
      { error: 'Alasan penolakan/pembatalan minimal 5 karakter.' },
      { status: 400 }
    );
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: trx } = await db5
    .from('koperasi_transactions')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (!trx) {
    return jsonNoStore({ error: 'Transaksi tidak ditemukan.' }, { status: 404 });
  }

  const config = await getKoperasiConfig();
  const nowIso = new Date().toISOString();

  if (action === 'CONFIRM') {
    if (trx.status !== 'Menunggu Konfirmasi' && trx.status !== 'Pending') {
      return jsonNoStore({ error: 'Transaksi tidak sedang menunggu konfirmasi.' }, { status: 400 });
    }

    // Guard atomik mencegah double-confirm & double-award poin jika request bersamaan
    const { data: updatedRow } = await db5
      .from('koperasi_transactions')
      .update({
        status: 'Selesai',
        verified_by: session.userId,
        verified_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', trx.id)
      .in('status', ['Menunggu Konfirmasi', 'Pending'])
      .select('id')
      .maybeSingle();

    if (!updatedRow) {
      return jsonNoStore(
        { error: 'Transaksi sudah diproses oleh permintaan lain.' },
        { status: 409 }
      );
    }

    const earned = await awardKoperasiPoints({
      memberId: String(trx.member_id),
      netBillAmount: Number(trx.net_bill_amount || 0),
      rasioPoin: config.rasio_poin,
      sourceType: 'BELANJA',
      refId: String(trx.trx_code),
      notes: `Pembelian ${trx.trx_code}`,
    });

    await db5.from('koperasi_notifications').insert({
      member_id: trx.member_id,
      title: 'Pembayaran Pembelian Dikonfirmasi',
      message: `Pesanan ${trx.trx_code} telah selesai dikonfirmasi. Anda memperoleh +${earned} poin loyalitas.`,
      type: 'success',
      link_section: 'riwayat-transaksi',
    });

    return jsonNoStore({
      ok: true,
      message: `Transaksi ${trx.trx_code} dikonfirmasi Selesai (+${earned} poin diberikan).`,
    });
  }

  // REJECT atau CANCEL
  if (trx.status === 'Dibatalkan') {
    return jsonNoStore({ error: 'Transaksi sudah berstatus Dibatalkan.' }, { status: 400 });
  }

  // Guard atomik mencegah double-cancel, double-restock, & double-refund
  const { data: cancelledRow } = await db5
    .from('koperasi_transactions')
    .update({
      status: 'Dibatalkan',
      reject_reason: reason,
      verified_by: session.userId,
      verified_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', trx.id)
    .neq('status', 'Dibatalkan')
    .select('id')
    .maybeSingle();

  if (!cancelledRow) {
    return jsonNoStore({ error: 'Transaksi sudah dibatalkan sebelumnya.' }, { status: 409 });
  }

  // Kembalikan stok produk + catat KOREKSI
  const { data: items } = await db5
    .from('koperasi_transaction_items')
    .select('product_id, qty')
    .eq('transaction_id', trx.id);

  for (const item of items || []) {
    if (!item.product_id) continue;
    const { data: prod } = await db5
      .from('koperasi_products')
      .select('id, stock')
      .eq('id', item.product_id)
      .maybeSingle();
    if (prod) {
      const prevStock = Number(prod.stock);
      const nextStock = prevStock + Number(item.qty);
      await db5
        .from('koperasi_products')
        .update({ stock: nextStock, updated_at: nowIso })
        .eq('id', prod.id);
      await db5.from('koperasi_stock_logs').insert({
        product_id: prod.id,
        change_type: 'KOREKSI',
        delta: Number(item.qty),
        stock_before: prevStock,
        stock_after: nextStock,
        ref_id: String(trx.trx_code),
        notes: `Pengembalian stok pembatalan ${trx.trx_code}: ${reason}`,
        actor_user_id: session.userId,
      });
    }
  }

  // Rollback voucher bila digunakan
  if (trx.voucher_id) {
    const { data: vRow } = await db5
      .from('koperasi_vouchers')
      .select('used_count')
      .eq('id', trx.voucher_id)
      .maybeSingle();
    if (vRow) {
      await db5
        .from('koperasi_vouchers')
        .update({
          used_count: Math.max(0, Number(vRow.used_count) - 1),
          status: 'Aktif',
          updated_at: nowIso,
        })
        .eq('id', trx.voucher_id);
      await db5
        .from('koperasi_voucher_usages')
        .update({ rolled_back_at: nowIso })
        .eq('ref_id', trx.id);
    }
  }

  // Jika transaksi sebelumnya sudah Selesai, tarik kembali poin loyalitas yang sempat diberikan
  if (trx.status === 'Selesai') {
    await revokeKoperasiPoints({
      memberId: String(trx.member_id),
      refId: String(trx.trx_code),
      notes: `Pembatalan transaksi selesai ${trx.trx_code}`,
    });
  }

  // Jika transaksi dibayar via SALDO_SUKARELA → Refund Opsi B (hanya nilai tagihan net_bill_amount; biaya tarik hangus)
  if (trx.payment_method === 'SALDO_SUKARELA') {
    const refundAmount = computeSavingsCancelRefundOptionB(Number(trx.net_bill_amount || 0));
    await executeSavingsRefundOptionB({
      memberId: String(trx.member_id),
      actorUserId: session.userId,
      refundAmount,
      refCode: String(trx.trx_code),
      notes: `Pembatalan transaksi ${trx.trx_code}`,
    });
  }

  await db5.from('koperasi_notifications').insert({
    member_id: trx.member_id,
    title: 'Transaksi Dibatalkan',
    message: `Pesanan ${trx.trx_code} dibatalkan. Alasan: ${reason}`,
    type: 'warning',
    link_section: 'riwayat-transaksi',
  });

  return jsonNoStore({
    ok: true,
    message:
      trx.payment_method === 'SALDO_SUKARELA'
        ? `Transaksi ${trx.trx_code} dibatalkan. Stok dikembalikan & tagihan Rp ${Number(trx.net_bill_amount).toLocaleString('id-ID')} di-refund (biaya tarik tidak dikembalikan).`
        : `Transaksi ${trx.trx_code} dibatalkan & stok telah dikembalikan.`,
  });
}
