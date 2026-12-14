import crypto from 'node:crypto';
import { createKoperasiSupabaseAdminClient, isKoperasiSupabaseConfigured } from '@/lib/supabase/koperasi-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { calculateWithdrawalFee } from '@/lib/domain/tabungan-fee';
import { enqueueFinancePosting } from '@/lib/domain/finance-posting-queue';
import { getKoperasiConfig } from './config';
import { awardKoperasiPoints, getDb1WithdrawalFeeTiers } from './savings-payment';

export function normalizePhoneDigits(phone: string | null | undefined): string {
  return String(phone || '').replace(/\D/g, '').replace(/^62/, '0');
}

function generateSavingsAccountNumber(prefix: string): string {
  const ym = new Date().toISOString().slice(2, 7).replace('-', '');
  const rand = crypto.randomInt(1000, 9999);
  return `TAB-${prefix}-${ym}-${rand}`;
}

/**
 * Menemukan atau (untuk non-UMUM) otomatis membuat rekening Tabungan di DB-1.
 * - SISWA: tautkan via student_id (auto-create jika belum ada)
 * - GURU/TU: tautkan via teacher_id (auto-create jika belum ada)
 * - ORANG_TUA: rekening pribadi owner_type='UMUM' (auto-create jika belum ada, terpisah dari anaknya)
 * - UMUM: TIDAK auto-create, namun otomatis ditautkan jika sudah ada rekening UMUM DB-1 yang cocok No. HP
 */
export async function resolveOrLinkDb1SavingsAccount(memberId: string): Promise<string | null> {
  if (!isKoperasiSupabaseConfigured() || !isSupabaseAdminConfigured()) return null;

  const db5 = createKoperasiSupabaseAdminClient();
  const db1 = createSupabaseAdminClient();

  const { data: member } = await db5
    .from('koperasi_members')
    .select('*')
    .eq('id', memberId)
    .maybeSingle();

  if (!member) return null;
  if (member.linked_savings_account_id) {
    return String(member.linked_savings_account_id);
  }

  const simmsRole = String(member.simms_primary_role || 'UMUM').toUpperCase();
  const userId = String(member.user_id);
  let matchedAccountId: string | null = null;

  if (simmsRole === 'SISWA') {
    const { data: student } = await db1
      .from('students')
      .select('id, full_name, phone')
      .eq('profile_id', userId)
      .maybeSingle();

    if (student?.id) {
      const { data: existing } = await db1
        .from('savings_accounts')
        .select('id')
        .eq('student_id', student.id)
        .limit(1)
        .maybeSingle();

      if (existing?.id) {
        matchedAccountId = String(existing.id);
      } else {
        const { data: created } = await db1
          .from('savings_accounts')
          .insert({
            account_number: generateSavingsAccountNumber('S'),
            owner_type: 'SISWA',
            student_id: student.id,
            owner_name: student.full_name || member.full_name,
            owner_phone: student.phone || member.phone || null,
            balance: Number(member.simpanan_sukarela || 0),
            is_active: true,
          })
          .select('id')
          .single();
        if (created?.id) matchedAccountId = String(created.id);
      }
    }
  } else if (simmsRole === 'ORANG_TUA') {
    const phone = String(member.phone || '').trim();
    if (phone) {
      const { data: existing } = await db1
        .from('savings_accounts')
        .select('id')
        .eq('owner_type', 'UMUM')
        .eq('owner_phone', phone)
        .limit(1)
        .maybeSingle();
      if (existing?.id) matchedAccountId = String(existing.id);
    }
    if (!matchedAccountId) {
      // Auto-create rekening pribadi UMUM untuk Orang Tua (terpisah dari anaknya)
      const { data: created } = await db1
        .from('savings_accounts')
        .insert({
          account_number: generateSavingsAccountNumber('W'),
          owner_type: 'UMUM',
          owner_name: member.full_name,
          owner_phone: phone || null,
          balance: Number(member.simpanan_sukarela || 0),
          is_active: true,
        })
        .select('id')
        .single();
      if (created?.id) matchedAccountId = String(created.id);
    }
  } else if (simmsRole === 'UMUM') {
    // Peran UMUM: TIDAK auto-create, hanya otomatis tautkan jika sudah ada rekening UMUM DB-1 yang cocok No. HP
    const normPhone = normalizePhoneDigits(member.phone);
    if (normPhone) {
      const { data: candidates } = await db1
        .from('savings_accounts')
        .select('id, owner_phone')
        .eq('owner_type', 'UMUM')
        .not('owner_phone', 'is', null)
        .limit(200);
      const found = (candidates || []).find(
        (c) => normalizePhoneDigits(String(c.owner_phone)) === normPhone
      );
      if (found?.id) matchedAccountId = String(found.id);
    }
  } else {
    // GTK / GURU / TU / ADMIN / OPERATOR
    const { data: teacher } = await db1
      .from('teachers_staff')
      .select('id, full_name, phone')
      .eq('profile_id', userId)
      .maybeSingle();

    if (teacher?.id) {
      const { data: existing } = await db1
        .from('savings_accounts')
        .select('id')
        .eq('teacher_id', teacher.id)
        .limit(1)
        .maybeSingle();

      if (existing?.id) {
        matchedAccountId = String(existing.id);
      } else {
        const ownerType = simmsRole.includes('TU') ? 'TU' : 'GURU';
        const { data: created } = await db1
          .from('savings_accounts')
          .insert({
            account_number: generateSavingsAccountNumber('G'),
            owner_type: ownerType,
            teacher_id: teacher.id,
            owner_name: teacher.full_name || member.full_name,
            owner_phone: teacher.phone || member.phone || null,
            balance: Number(member.simpanan_sukarela || 0),
            is_active: true,
          })
          .select('id')
          .single();
        if (created?.id) matchedAccountId = String(created.id);
      }
    }
  }

  if (matchedAccountId) {
    await db5
      .from('koperasi_members')
      .update({
        linked_savings_account_id: matchedAccountId,
        updated_at: new Date().toISOString(),
      })
      .eq('id', member.id);
  }

  return matchedAccountId;
}

/**
 * Setor Simpanan dari Koperasi (Pokok 1x / Wajib / Sukarela).
 * Jika Sukarela → otomatis sinkron ke DB-1 (jika tertaut / auto-created) + beri Poin Loyalitas.
 */
export async function executeKoperasiDeposit(params: {
  memberId: string;
  savingsType: 'Pokok' | 'Wajib' | 'Sukarela';
  amount: number;
  notes: string;
  actorUserId: string;
  source?: 'KOPERASI_ADMIN' | 'KOPERASI_POIN';
}): Promise<{ ok: true; newBalance: number; earnedPoints: number } | { ok: false; error: string }> {
  const { memberId, savingsType, notes, actorUserId, source = 'KOPERASI_ADMIN' } = params;
  const amount = Math.round(params.amount);

  if (amount < 1000 || amount % 1000 !== 0) {
    return { ok: false, error: 'Nominal setoran minimal Rp 1.000 dan harus kelipatan Rp 1.000.' };
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: member } = await db5
    .from('koperasi_members')
    .select('*')
    .eq('id', memberId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!member) return { ok: false, error: 'Anggota tidak ditemukan.' };

  if (savingsType === 'Pokok' && Number(member.simpanan_pokok || 0) > 0) {
    return { ok: false, error: 'Simpanan Pokok hanya dapat disetor 1 kali seumur hidup.' };
  }

  const col =
    savingsType === 'Pokok'
      ? 'simpanan_pokok'
      : savingsType === 'Wajib'
        ? 'simpanan_wajib'
        : 'simpanan_sukarela';

  const prevBal = Number(member[col] || 0);
  const nextBal = prevBal + amount;
  const ref = `KOP-DEP-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  await db5
    .from('koperasi_members')
    .update({ [col]: nextBal, updated_at: new Date().toISOString() })
    .eq('id', memberId);

  await db5.from('koperasi_savings_ledger').insert({
    member_id: memberId,
    savings_type: savingsType,
    direction: 'IN',
    amount,
    fee_percentage: 0,
    fee_amount: 0,
    net_amount: amount,
    balance_after: nextBal,
    source,
    external_ref: ref,
    notes: notes || `Setoran Simpanan ${savingsType}`,
    actor_user_id: actorUserId,
  });

  // Sinkronisasi ke DB-1 khusus Simpanan Sukarela
  if (savingsType === 'Sukarela' && isSupabaseAdminConfigured()) {
    const linkedAccId = await resolveOrLinkDb1SavingsAccount(memberId);
    if (linkedAccId) {
      try {
        const db1 = createSupabaseAdminClient();
        const { data: acc } = await db1
          .from('savings_accounts')
          .select('id, balance')
          .eq('id', linkedAccId)
          .maybeSingle();
        if (acc) {
          const db1Next = Number(acc.balance || 0) + amount;
          await db1
            .from('savings_accounts')
            .update({ balance: db1Next, updated_at: new Date().toISOString() })
            .eq('id', linkedAccId);
          await db1.from('savings_transactions').insert({
            account_id: linkedAccId,
            transaction_type: 'SETOR',
            amount,
            fee_percentage: 0,
            fee_amount: 0,
            net_amount: amount,
            balance_after: db1Next,
            reference_number: ref,
            notes: `[Koperasi] ${notes || 'Setoran Simpanan Sukarela'}`,
            recorded_by: actorUserId,
          });
        }
      } catch (err) {
        await db5.from('koperasi_sync_outbox').insert({
          direction: 'KOP_TO_SIMMS',
          payload: { type: 'SETOR', memberId, linkedAccId, amount, ref },
          status: 'FAILED',
          last_error: String(err),
        });
      }
    }
  }

  // Berikan Poin Loyalitas untuk setoran Simpanan (kecuali dari tukar poin itu sendiri)
  let earnedPoints = 0;
  if (source !== 'KOPERASI_POIN') {
    const config = await getKoperasiConfig();
    earnedPoints = await awardKoperasiPoints({
      memberId,
      netBillAmount: amount,
      rasioPoin: config.rasio_poin,
      sourceType: 'SIMPANAN',
      refId: ref,
      notes: `Setoran Simpanan ${savingsType}`,
    });
  }

  return { ok: true, newBalance: nextBal, earnedPoints };
}

/**
 * Tarik Simpanan Sukarela dari Koperasi (mengikuti savings_withdrawal_fee_tiers DB-1 + sinkron DB-1 + Kas/RKAS).
 */
export async function executeKoperasiWithdrawal(params: {
  memberId: string;
  amount: number;
  notes: string;
  actorUserId: string;
}): Promise<
  | { ok: true; newBalance: number; feeAmount: number; netAmount: number }
  | { ok: false; error: string }
> {
  const { memberId, notes, actorUserId } = params;
  const amount = Math.round(params.amount);

  if (amount < 1000 || amount % 1000 !== 0) {
    return { ok: false, error: 'Nominal penarikan minimal Rp 1.000 dan harus kelipatan Rp 1.000.' };
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: member } = await db5
    .from('koperasi_members')
    .select('*')
    .eq('id', memberId)
    .is('deleted_at', null)
    .maybeSingle();

  if (!member) return { ok: false, error: 'Anggota tidak ditemukan.' };
  const prevBal = Number(member.simpanan_sukarela || 0);
  if (prevBal < amount) {
    return { ok: false, error: 'Saldo Simpanan Sukarela tidak mencukupi.' };
  }

  const feeTiers = await getDb1WithdrawalFeeTiers();
  const feeCalc = calculateWithdrawalFee(amount, feeTiers);
  const nextBal = prevBal - amount;
  const ref = `KOP-WDR-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  await db5
    .from('koperasi_members')
    .update({ simpanan_sukarela: nextBal, updated_at: new Date().toISOString() })
    .eq('id', memberId);

  await db5.from('koperasi_savings_ledger').insert({
    member_id: memberId,
    savings_type: 'Tarik_Sukarela',
    direction: 'OUT',
    amount,
    fee_percentage: feeCalc.feePercentage,
    fee_amount: feeCalc.feeAmount,
    net_amount: feeCalc.netAmount,
    balance_after: nextBal,
    source: 'KOPERASI_ADMIN',
    external_ref: ref,
    notes: notes || 'Penarikan Simpanan Sukarela',
    actor_user_id: actorUserId,
  });

  if (isSupabaseAdminConfigured()) {
    const linkedAccId = await resolveOrLinkDb1SavingsAccount(memberId);
    if (linkedAccId) {
      try {
        const db1 = createSupabaseAdminClient();
        const { data: acc } = await db1
          .from('savings_accounts')
          .select('id, balance')
          .eq('id', linkedAccId)
          .maybeSingle();
        if (acc) {
          const db1Next = Math.max(0, Number(acc.balance || 0) - amount);
          await db1
            .from('savings_accounts')
            .update({ balance: db1Next, updated_at: new Date().toISOString() })
            .eq('id', linkedAccId);
          const { data: trxRow } = await db1
            .from('savings_transactions')
            .insert({
              account_id: linkedAccId,
              transaction_type: 'TARIK',
              amount,
              fee_percentage: feeCalc.feePercentage,
              fee_amount: feeCalc.feeAmount,
              net_amount: feeCalc.netAmount,
              balance_after: db1Next,
              reference_number: ref,
              notes: `[Koperasi] ${notes || 'Penarikan Simpanan Sukarela'}`,
              recorded_by: actorUserId,
            })
            .select('id')
            .single();

          if (feeCalc.feeAmount > 0 && trxRow?.id) {
            await enqueueFinancePosting({
              sourceModule: 'TABUNGAN_FEE',
              sourceRefId: String(trxRow.id),
              entryType: 'MASUK',
              suggestedFundingSource: 'MANDIRI',
              suggestedCategory: 'Biaya Administrasi Penarikan Tabungan (Koperasi)',
              amount: feeCalc.feeAmount,
              paymentChannel: 'TUNAI',
              referenceNo: ref,
              description: `[Koperasi] Biaya penarikan simpanan sukarela ${ref}`,
              createdBy: actorUserId,
            }).catch(() => {});
          }
        }
      } catch (err) {
        await db5.from('koperasi_sync_outbox').insert({
          direction: 'KOP_TO_SIMMS',
          payload: { type: 'TARIK', memberId, linkedAccId, amount, ref },
          status: 'FAILED',
          last_error: String(err),
        });
      }
    }
  }

  return {
    ok: true,
    newBalance: nextBal,
    feeAmount: feeCalc.feeAmount,
    netAmount: feeCalc.netAmount,
  };
}

/**
 * Hook non-blocking Arah DB-1 → Koperasi:
 * Dipanggil saat transaksi Tabungan terjadi di Portal SIMMS.
 * - Menggunakan external_ref `SIMMS-<trxId>` untuk idempotency anti-loop.
 * - Jika transaksi adalah SETOR, otomatis memberikan Poin Loyalitas Koperasi!
 */
export async function syncSimmsSavingsTransactionToKoperasi(params: {
  savingsAccountId: string;
  simmsTrxId: string;
  transactionType: 'SETOR' | 'TARIK';
  amount: number;
  feePercentage?: number;
  feeAmount?: number;
  netAmount?: number;
  newDb1Balance: number;
  notes?: string | null;
  actorUserId?: string | null;
}): Promise<void> {
  if (!isKoperasiSupabaseConfigured()) return;

  try {
    const db5 = createKoperasiSupabaseAdminClient();
    const externalRef = `SIMMS-${params.simmsTrxId}`;

    // Idempotency check
    const { data: dup } = await db5
      .from('koperasi_savings_ledger')
      .select('id')
      .eq('external_ref', externalRef)
      .maybeSingle();
    if (dup) return;

    // Cari anggota Koperasi yang tertaut dengan savingsAccountId
    let { data: member } = await db5
      .from('koperasi_members')
      .select('id, user_id')
      .eq('linked_savings_account_id', params.savingsAccountId)
      .is('deleted_at', null)
      .maybeSingle();

    // Jika belum tertaut, coba temukan pemiliknya di DB-1 (siswa/guru/HP UMUM)
    if (!member && isSupabaseAdminConfigured()) {
      const db1 = createSupabaseAdminClient();
      const { data: acc } = await db1
        .from('savings_accounts')
        .select('id, owner_type, student_id, teacher_id, owner_phone')
        .eq('id', params.savingsAccountId)
        .maybeSingle();

      if (acc) {
        let profileId: string | null = null;
        if (acc.student_id) {
          const { data: st } = await db1.from('students').select('profile_id').eq('id', acc.student_id).maybeSingle();
          profileId = st?.profile_id ? String(st.profile_id) : null;
        } else if (acc.teacher_id) {
          const { data: tc } = await db1.from('teachers_staff').select('profile_id').eq('id', acc.teacher_id).maybeSingle();
          profileId = tc?.profile_id ? String(tc.profile_id) : null;
        }
        if (profileId) {
          const { data: mFound } = await db5
            .from('koperasi_members')
            .select('id, user_id')
            .eq('user_id', profileId)
            .is('deleted_at', null)
            .maybeSingle();
          if (mFound) {
            member = mFound;
            await db5
              .from('koperasi_members')
              .update({ linked_savings_account_id: params.savingsAccountId })
              .eq('id', mFound.id);
          }
        }
      }
    }

    if (!member) return;

    await db5
      .from('koperasi_members')
      .update({
        simpanan_sukarela: Math.max(0, Math.round(params.newDb1Balance)),
        updated_at: new Date().toISOString(),
      })
      .eq('id', member.id);

    await db5.from('koperasi_savings_ledger').insert({
      member_id: member.id,
      savings_type: params.transactionType === 'SETOR' ? 'Sukarela' : 'Tarik_Sukarela',
      direction: params.transactionType === 'SETOR' ? 'IN' : 'OUT',
      amount: Math.round(params.amount),
      fee_percentage: Number(params.feePercentage || 0),
      fee_amount: Math.round(Number(params.feeAmount || 0)),
      net_amount: Math.round(Number(params.netAmount ?? params.amount)),
      balance_after: Math.max(0, Math.round(params.newDb1Balance)),
      source: 'SIMMS_SYNC',
      external_ref: externalRef,
      notes: `[Sinkron Tabungan SiM-M] ${params.notes || params.transactionType}`,
      actor_user_id: params.actorUserId || null,
    });

    // Setoran Tabungan dari Portal SIMMS otomatis memberi Poin Loyalitas Koperasi!
    if (params.transactionType === 'SETOR' && params.amount > 0) {
      const config = await getKoperasiConfig();
      await awardKoperasiPoints({
        memberId: String(member.id),
        netBillAmount: Math.round(params.amount),
        rasioPoin: config.rasio_poin,
        sourceType: 'SIMPANAN',
        refId: externalRef,
        notes: 'Setoran Tabungan SiM-M (Tersinkron)',
      });
    }
  } catch (err) {
    console.error('[koperasi/savings-sync] SIMMS->KOP non-blocking sync error:', err);
  }
}
