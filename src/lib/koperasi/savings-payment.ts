import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { DEFAULT_WITHDRAWAL_FEE_TIERS, type SavingsFeeTier } from '@/lib/domain/tabungan-fee';
import { enqueueFinancePosting } from '@/lib/domain/finance-posting-queue';
import { calculateEarnedPoints, type PaymentBreakdown } from './payment-calc';

export async function getDb1WithdrawalFeeTiers(): Promise<SavingsFeeTier[]> {
  if (!isSupabaseAdminConfigured()) return DEFAULT_WITHDRAWAL_FEE_TIERS;
  try {
    const db1 = createSupabaseAdminClient();
    const { data } = await db1
      .from('savings_withdrawal_fee_tiers')
      .select('*')
      .order('tier_order', { ascending: true });
    if (data && data.length > 0) {
      return data as SavingsFeeTier[];
    }
  } catch {
    // fallback default
  }
  return DEFAULT_WITHDRAWAL_FEE_TIERS;
}

/**
 * Mengeksekusi pemotongan Saldo Simpanan Sukarela untuk pembayaran Belanja / Angsuran:
 * 1. Validasi saldo cukup >= withdrawalGrossAmount (kelipatan Rp 1.000)
 * 2. Catat TARIK (W) di DB-5 + kembalian SETOR (change) jika > 0
 * 3. Jika anggota tertaut ke savings_accounts DB-1, sinkronkan TARIK & kembalian + enqueueFinancePosting('TABUNGAN_FEE')
 */
export async function executeSavingsPaymentDeduction(params: {
  memberId: string;
  actorUserId: string;
  breakdown: PaymentBreakdown;
  source: 'KOPERASI_CHECKOUT' | 'KOPERASI_ANGSURAN';
  refCode: string;
  notes: string;
}): Promise<{ ok: true; newBalance: number } | { ok: false; error: string }> {
  const { memberId, actorUserId, breakdown, source, refCode, notes } = params;
  const gross = breakdown.withdrawalGrossAmount ?? 0;
  const feeAmount = breakdown.withdrawalFeeAmount ?? 0;
  const changeAmount = breakdown.withdrawalChangeAmount ?? 0;
  const netWithdrawn = gross - feeAmount;

  if (gross <= 0) {
    return { ok: true, newBalance: 0 };
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: member, error: mErr } = await db5
    .from('koperasi_members')
    .select('id, user_id, simpanan_sukarela, linked_savings_account_id')
    .eq('id', memberId)
    .single();

  if (mErr || !member) {
    return { ok: false, error: 'Data anggota Koperasi tidak ditemukan.' };
  }

  const currentBalance = Number(member.simpanan_sukarela || 0);
  if (currentBalance < gross) {
    return {
      ok: false,
      error: `Saldo Simpanan Sukarela tidak mencukupi. Dibutuhkan Rp ${gross.toLocaleString('id-ID')} (termasuk biaya tarik), saldo tersedia Rp ${currentBalance.toLocaleString('id-ID')}.`,
    };
  }

  const afterWithdraw = currentBalance - gross;
  const finalBalance = afterWithdraw + changeAmount;

  // Optimistic lock di DB-5
  const { data: updated, error: updErr } = await db5
    .from('koperasi_members')
    .update({
      simpanan_sukarela: finalBalance,
      updated_at: new Date().toISOString(),
    })
    .eq('id', memberId)
    .eq('simpanan_sukarela', currentBalance)
    .select('id')
    .maybeSingle();

  if (updErr || !updated) {
    return { ok: false, error: 'Saldo berubah karena transaksi bersamaan. Silakan coba lagi.' };
  }

  // Ledger DB-5: TARIK W
  await db5.from('koperasi_savings_ledger').insert({
    member_id: memberId,
    savings_type: 'Tarik_Sukarela',
    direction: 'OUT',
    amount: gross,
    fee_percentage: breakdown.withdrawalFeePercentage,
    fee_amount: feeAmount,
    net_amount: netWithdrawn,
    balance_after: afterWithdraw,
    source,
    external_ref: `KOP-PAY-${refCode}`,
    notes: `${notes} (Potong Saldo Sukarela)`,
    actor_user_id: actorUserId,
  });

  // Ledger DB-5: Kembalian kelebihan kelipatan Rp 1.000
  if (changeAmount > 0) {
    await db5.from('koperasi_savings_ledger').insert({
      member_id: memberId,
      savings_type: 'Kembalian_Sukarela',
      direction: 'IN',
      amount: changeAmount,
      fee_percentage: 0,
      fee_amount: 0,
      net_amount: changeAmount,
      balance_after: finalBalance,
      source,
      external_ref: `KOP-CHG-${refCode}`,
      notes: `Pengembalian kelebihan pembulatan ${refCode}`,
      actor_user_id: actorUserId,
    });
  }

  // Sinkronisasi ke DB-1 jika rekening tertaut
  if (member.linked_savings_account_id && isSupabaseAdminConfigured()) {
    try {
      const db1 = createSupabaseAdminClient();
      const accId = String(member.linked_savings_account_id);
      const { data: acc } = await db1
        .from('savings_accounts')
        .select('id, balance')
        .eq('id', accId)
        .maybeSingle();

      if (acc) {
        const db1Before = Number(acc.balance || 0);
        const db1AfterWithdraw = Math.max(0, db1Before - gross);
        const db1Final = db1AfterWithdraw + changeAmount;

        await db1
          .from('savings_accounts')
          .update({ balance: db1Final, updated_at: new Date().toISOString() })
          .eq('id', accId);

        const { data: trxRow } = await db1
          .from('savings_transactions')
          .insert({
            account_id: accId,
            transaction_type: 'TARIK',
            amount: gross,
            fee_percentage: breakdown.withdrawalFeePercentage,
            fee_amount: feeAmount,
            net_amount: netWithdrawn,
            balance_after: db1AfterWithdraw,
            reference_number: `KOP-${refCode}`,
            notes: `[Koperasi] ${notes}`,
            recorded_by: actorUserId,
          })
          .select('id')
          .single();

        if (changeAmount > 0) {
          await db1.from('savings_transactions').insert({
            account_id: accId,
            transaction_type: 'SETOR',
            amount: changeAmount,
            fee_percentage: 0,
            fee_amount: 0,
            net_amount: changeAmount,
            balance_after: db1Final,
            reference_number: `KOP-CHG-${refCode}`,
            notes: `[Koperasi] Kembalian pembulatan ${refCode}`,
            recorded_by: actorUserId,
          });
        }

        if (feeAmount > 0 && trxRow?.id) {
          await enqueueFinancePosting({
            sourceModule: 'TABUNGAN_FEE',
            sourceRefId: String(trxRow.id),
            entryType: 'MASUK',
            suggestedFundingSource: 'MANDIRI',
            suggestedCategory: 'Biaya Administrasi Penarikan Tabungan (Koperasi)',
            amount: feeAmount,
            paymentChannel: 'TUNAI',
            referenceNo: `KOP-${refCode}`,
            description: `[Koperasi] Biaya penarikan potong saldo ${refCode}`,
            createdBy: actorUserId,
          }).catch(() => {});
        }
      }
    } catch (syncErr) {
      await db5.from('koperasi_sync_outbox').insert({
        direction: 'KOP_TO_SIMMS',
        payload: { type: 'PAYMENT_DEDUCTION', memberId, refCode, gross, feeAmount, changeAmount },
        status: 'FAILED',
        last_error: String(syncErr),
      });
    }
  }

  return { ok: true, newBalance: finalBalance };
}

/**
 * Refund Pembatalan Transaksi Potong Saldo (Opsi B: hanya mengembalikan nilai tagihan netBillAmount).
 */
export async function executeSavingsRefundOptionB(params: {
  memberId: string;
  actorUserId: string;
  refundAmount: number;
  refCode: string;
  notes: string;
}): Promise<void> {
  const amount = Math.max(0, Math.round(params.refundAmount));
  if (amount <= 0) return;

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: member } = await db5
    .from('koperasi_members')
    .select('id, simpanan_sukarela, linked_savings_account_id')
    .eq('id', params.memberId)
    .single();

  if (!member) return;

  const nextBalance = Number(member.simpanan_sukarela || 0) + amount;
  await db5
    .from('koperasi_members')
    .update({ simpanan_sukarela: nextBalance, updated_at: new Date().toISOString() })
    .eq('id', params.memberId);

  await db5.from('koperasi_savings_ledger').insert({
    member_id: params.memberId,
    savings_type: 'Refund_Sukarela',
    direction: 'IN',
    amount,
    fee_percentage: 0,
    fee_amount: 0,
    net_amount: amount,
    balance_after: nextBalance,
    source: 'KOPERASI_CHECKOUT',
    external_ref: `KOP-REF-${params.refCode}`,
    notes: `${params.notes} (Refund Tagihan Saja — Opsi B)`,
    actor_user_id: params.actorUserId,
  });

  if (member.linked_savings_account_id && isSupabaseAdminConfigured()) {
    try {
      const db1 = createSupabaseAdminClient();
      const accId = String(member.linked_savings_account_id);
      const { data: acc } = await db1
        .from('savings_accounts')
        .select('id, balance')
        .eq('id', accId)
        .maybeSingle();
      if (acc) {
        const db1Next = Number(acc.balance || 0) + amount;
        await db1
          .from('savings_accounts')
          .update({ balance: db1Next, updated_at: new Date().toISOString() })
          .eq('id', accId);
        await db1.from('savings_transactions').insert({
          account_id: accId,
          transaction_type: 'SETOR',
          amount,
          fee_percentage: 0,
          fee_amount: 0,
          net_amount: amount,
          balance_after: db1Next,
          reference_number: `KOP-REF-${params.refCode}`,
          notes: `[Koperasi] Refund pembatalan ${params.refCode}`,
          recorded_by: params.actorUserId,
        });
      }
    } catch {
      // catat di outbox jika gagal
    }
  }
}

/**
 * Memberikan Poin Loyalitas dari transaksi selesai / angsuran tepat waktu / simpanan.
 */
export async function awardKoperasiPoints(params: {
  memberId: string;
  netBillAmount: number;
  rasioPoin: number;
  sourceType: 'BELANJA' | 'ANGSURAN_TEPAT_WAKTU' | 'SIMPANAN';
  refId: string;
  notes: string;
}): Promise<number> {
  const db5 = createKoperasiSupabaseAdminClient();
  const { data: member } = await db5
    .from('koperasi_members')
    .select('id, poin_balance')
    .eq('id', params.memberId)
    .single();
  if (!member) return 0;

  const currentPts = Number(member.poin_balance || 0);
  const calc = calculateEarnedPoints(params.netBillAmount, params.rasioPoin, currentPts);
  if (calc.points <= 0) return 0;

  const nextPts = Math.round((currentPts + calc.points) * 100) / 100;
  await db5
    .from('koperasi_members')
    .update({ poin_balance: nextPts, updated_at: new Date().toISOString() })
    .eq('id', params.memberId);

  await db5.from('koperasi_point_ledger').insert({
    member_id: params.memberId,
    direction: 'IN',
    points: calc.points,
    multiplier: calc.multiplier,
    balance_after: nextPts,
    source_type: params.sourceType,
    ref_id: params.refId,
    notes: `${params.notes} (Level ${calc.levelName} ${calc.multiplier}x)`,
  });

  return calc.points;
}

/**
 * Menarik kembali poin loyalitas yang sebelumnya diberikan untuk suatu refId (saat transaksi Selesai dibatalkan).
 */
export async function revokeKoperasiPoints(params: {
  memberId: string;
  refId: string;
  notes: string;
}): Promise<number> {
  const db5 = createKoperasiSupabaseAdminClient();
  const { data: awarded } = await db5
    .from('koperasi_point_ledger')
    .select('points')
    .eq('member_id', params.memberId)
    .eq('ref_id', params.refId)
    .eq('direction', 'IN');

  const totalAwarded = (awarded || []).reduce((s, r) => s + Number(r.points || 0), 0);
  if (totalAwarded <= 0) return 0;

  const { data: member } = await db5
    .from('koperasi_members')
    .select('id, poin_balance')
    .eq('id', params.memberId)
    .single();
  if (!member) return 0;

  const nextPts = Math.max(0, Math.round((Number(member.poin_balance || 0) - totalAwarded) * 100) / 100);
  await db5
    .from('koperasi_members')
    .update({ poin_balance: nextPts, updated_at: new Date().toISOString() })
    .eq('id', params.memberId);

  await db5.from('koperasi_point_ledger').insert({
    member_id: params.memberId,
    direction: 'OUT',
    points: totalAwarded,
    multiplier: 1,
    balance_after: nextPts,
    source_type: 'ADMIN',
    ref_id: params.refId,
    notes: params.notes,
  });

  return totalAwarded;
}
