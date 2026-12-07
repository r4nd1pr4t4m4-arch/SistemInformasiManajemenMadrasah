import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { canUserAccessSavingsAccount } from '@/lib/auth/finance-ownership';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';
import { notifyStudentFamilyEvent, notifyUserDirect } from '@/lib/notifications/event-hooks';
import {
  calculateWithdrawalFee,
  DEFAULT_WITHDRAWAL_FEE_TIERS,
  type SavingsFeeTier,
} from '@/lib/domain/tabungan-fee';
import { enqueueFinancePosting } from '@/lib/domain/finance-posting-queue';
import { computeDailyTellerReconciliation } from '@/lib/domain/savings-enrichment';

function getTodayWibIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
}

export async function GET(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const canManageSavings = hasAnyRole(session, PERMISSIONS.TABUNGAN_MANAGE);
  const canViewSavings = hasAnyRole(session, PERMISSIONS.TABUNGAN_VIEW);
  const canManageHonor = hasAnyRole(session, PERMISSIONS.HONORARIUM_MANAGE);
  const isWaliKelas = session.roles.includes('WALI_KELAS');

  const { searchParams } = new URL(request.url);
  const accountIdParam = searchParams.get('accountId');

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      permissions: { canManageSavings, canViewSavings, canManageHonor, isWaliKelas },
      goals: [],
      batchDeposits: [],
      withdrawalRequests: [],
      dailyClosings: [],
      todaySummary: { totalDeposit: 0, totalWithdrawal: 0, totalFee: 0, netCashFlow: 0 },
      gtkAutoSaveAccounts: [],
      studentSavingsAccounts: [],
      activeAccounts: [],
      classrooms: [],
    });
  }

  const supabase = createSupabaseAdminClient();
  const todayIso = getTodayWibIso();

  // Jika dipanggil dari Portal Personal untuk 1 rekening spesifik (verifikasi kepemilikan anti-IDOR)
  if (accountIdParam) {
    if (!UUID_REGEX.test(accountIdParam)) {
      return NextResponse.json({ error: 'ID rekening tidak valid.' }, { status: 400 });
    }
    const allowed = await canUserAccessSavingsAccount(
      supabase,
      session,
      accountIdParam,
      canViewSavings
    );
    if (!allowed) {
      return NextResponse.json({ error: 'Akses ditolak untuk rekening ini.' }, { status: 403 });
    }
    const [goalsRes, wReqRes, accRes] = await Promise.all([
      supabase
        .from('savings_goals')
        .select('*')
        .eq('account_id', accountIdParam)
        .order('created_at', { ascending: false }),
      supabase
        .from('savings_withdrawal_requests')
        .select('*')
        .eq('account_id', accountIdParam)
        .order('created_at', { ascending: false })
        .limit(20),
      supabase
        .from('savings_accounts')
        .select('id, owner_type, balance, auto_save_from_honorarium, auto_save_amount, is_active')
        .eq('id', accountIdParam)
        .maybeSingle(),
    ]);

    return NextResponse.json(
      {
        goals: goalsRes.error ? [] : goalsRes.data || [],
        withdrawalRequests: wReqRes.error ? [] : wReqRes.data || [],
        accountMeta: accRes.error ? null : accRes.data,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  if (!canViewSavings && !isWaliKelas && !canManageHonor) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }

  const [
    batchRes,
    wReqRes,
    closingsRes,
    todayTrxRes,
    accountsRes,
    classroomsRes,
  ] = await Promise.all([
    (() => {
      let q = supabase
        .from('savings_batch_deposits')
        .select('*, items:savings_batch_deposit_items(*)')
        .order('created_at', { ascending: false })
        .limit(80);
      if (!canViewSavings && isWaliKelas) {
        q = q.eq('submitted_by', session.userId);
      }
      return q;
    })(),
    canViewSavings
      ? supabase
          .from('savings_withdrawal_requests')
          .select('*, account:savings_accounts(id, account_number, owner_name, owner_type, balance, student_id)')
          .order('created_at', { ascending: false })
          .limit(100)
      : Promise.resolve({ data: [], error: null }),
    canViewSavings
      ? supabase
          .from('savings_daily_closings')
          .select('*')
          .order('closing_date', { ascending: false })
          .limit(30)
      : Promise.resolve({ data: [], error: null }),
    canViewSavings
      ? supabase
          .from('savings_transactions')
          .select('transaction_type, amount, fee_amount, transaction_date')
          .gte('transaction_date', `${todayIso}T00:00:00+07:00`)
          .lte('transaction_date', `${todayIso}T23:59:59+07:00`)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from('savings_accounts')
      .select('id, account_number, owner_type, owner_name, balance, is_active, student_id, teacher_id, auto_save_from_honorarium, auto_save_amount, student:students(id, classroom_id, status)')
      .eq('is_active', true)
      .order('owner_name')
      .limit(1000),
    supabase.from('classrooms').select('id, name').order('name'),
  ]);

  let totalDeposit = 0;
  let totalWithdrawal = 0;
  let totalFee = 0;
  for (const t of todayTrxRes.data || []) {
    const amt = Number(t.amount || 0);
    if (t.transaction_type === 'SETOR') totalDeposit += amt;
    else {
      totalWithdrawal += amt;
      totalFee += Number(t.fee_amount || 0);
    }
  }
  const recon = computeDailyTellerReconciliation({
    totalDeposit,
    totalWithdrawal,
    totalFee,
    physicalCashCounted: 0,
  });

  const allActive = (accountsRes.data || []).map((a) => {
    const stu = Array.isArray(a.student) ? a.student[0] : a.student;
    return {
      ...a,
      classroom_id: stu?.classroom_id || null,
    };
  });

  const studentSavingsAccounts = allActive.filter((a) => a.owner_type === 'SISWA');
  const gtkAutoSaveAccounts = allActive.filter(
    (a) => a.owner_type === 'GURU' || a.owner_type === 'TU'
  );

  return NextResponse.json({
    permissions: { canManageSavings, canViewSavings, canManageHonor, isWaliKelas },
    batchDeposits: batchRes.error ? [] : batchRes.data || [],
    withdrawalRequests: wReqRes.error ? [] : wReqRes.data || [],
    dailyClosings: closingsRes.error ? [] : closingsRes.data || [],
    todaySummary: {
      totalDeposit: recon.totalDeposit,
      totalWithdrawal: recon.totalWithdrawal,
      totalFee: recon.totalFee,
      netCashFlow: recon.netCashFlow,
    },
    gtkAutoSaveAccounts: canViewSavings || canManageHonor ? gtkAutoSaveAccounts : [],
    studentSavingsAccounts,
    activeAccounts: canViewSavings ? allActive : [],
    classrooms: classroomsRes.error ? [] : classroomsRes.data || [],
  });
}

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const canManageSavings = hasAnyRole(session, PERMISSIONS.TABUNGAN_MANAGE);
  const canManageHonor = hasAnyRole(session, PERMISSIONS.HONORARIUM_MANAGE);
  const isWaliKelas = session.roles.includes('WALI_KELAS');

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();
    const todayIso = getTodayWibIso();

    // 1. TARGET TABUNGAN (SAVINGS GOALS)
    if (body.action === 'CREATE_GOAL') {
      const p = z
        .object({
          account_id: z.string().uuid(),
          title: z
            .string()
            .trim()
            .min(2, 'Judul target tabungan minimal 2 karakter.')
            .max(120, 'Judul target tabungan maksimal 120 karakter.'),
          target_amount: z
            .number()
            .min(1000, 'Target nominal minimal Rp 1.000.')
            .max(10_000_000_000, 'Target nominal terlalu besar.'),
          target_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data target tabungan tidak valid.' },
          { status: 400 }
        );
      }

      const canAccessAcc = await canUserAccessSavingsAccount(
        supabase,
        session,
        p.data.account_id,
        canManageSavings
      );
      if (!canAccessAcc) {
        return NextResponse.json({ error: 'Akses ditolak untuk rekening ini.' }, { status: 403 });
      }

      const { data, error } = await supabase
        .from('savings_goals')
        .insert({
          account_id: p.data.account_id,
          title: p.data.title,
          target_amount: Math.round(p.data.target_amount),
          target_date: p.data.target_date || null,
          created_by: session.userId,
        })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ goal: data });
    }

    if (body.action === 'DELETE_GOAL') {
      const id = String(body.id || '').trim();
      if (!id || !UUID_REGEX.test(id)) {
        return NextResponse.json({ error: 'ID target tabungan tidak valid.' }, { status: 400 });
      }
      const { data: goalRow } = await supabase
        .from('savings_goals')
        .select('id, account_id')
        .eq('id', id)
        .maybeSingle();
      if (!goalRow) return NextResponse.json({ error: 'Target tabungan tidak ditemukan.' }, { status: 404 });

      const canDeleteGoal = await canUserAccessSavingsAccount(
        supabase,
        session,
        goalRow.account_id as string,
        canManageSavings
      );
      if (!canDeleteGoal) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const { error } = await supabase.from('savings_goals').delete().eq('id', id);
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ deleted: true });
    }

    // 2. SETORAN KOLEKTIF WALI KELAS (SUBMIT)
    if (body.action === 'SUBMIT_BATCH_DEPOSIT') {
      if (!isWaliKelas && !canManageSavings) {
        return NextResponse.json(
          { error: 'Hanya Wali Kelas atau Pengelola Tabungan yang dapat mengirim setoran kolektif.' },
          { status: 403 }
        );
      }
      const p = z
        .object({
          classroom_id: z.string().uuid().optional().nullable(),
          classroom_name: z.string().trim().min(2),
          deposit_date: z.string().default(todayIso),
          notes: z.string().trim().optional().nullable(),
          items: z
            .array(
              z.object({
                account_id: z.string().uuid(),
                student_id: z.string().uuid().optional().nullable(),
                owner_name: z.string().min(1),
                amount: z.number().int().min(1000).refine((v) => v % 1000 === 0, {
                  message: 'Nominal setoran harus kelipatan Rp 1.000.',
                }),
              })
            )
            .min(1, 'Minimal 1 siswa harus diisi nominal setorannya.'),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data setoran kolektif tidak valid.' },
          { status: 400 }
        );
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('id', session.userId)
        .maybeSingle();

      const totalAmount = p.data.items.reduce((s, it) => s + it.amount, 0);
      const batchCode = `BDP-${todayIso.replace(/-/g, '')}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const { data: batch, error: bErr } = await supabase
        .from('savings_batch_deposits')
        .insert({
          batch_code: batchCode,
          classroom_id: p.data.classroom_id || null,
          classroom_name: p.data.classroom_name,
          submitted_by: session.userId,
          submitted_by_name: profile?.full_name || session.email || 'Wali Kelas',
          deposit_date: p.data.deposit_date,
          total_amount: totalAmount,
          item_count: p.data.items.length,
          status: 'MENUNGGU_SETOR_TELLER',
          notes: p.data.notes || null,
        })
        .select('*')
        .single();

      if (bErr || !batch) {
        return NextResponse.json({ error: sanitizeApiError(bErr) }, { status: 500 });
      }

      await supabase.from('savings_batch_deposit_items').insert(
        p.data.items.map((it) => ({
          batch_id: batch.id,
          account_id: it.account_id,
          student_id: it.student_id || null,
          owner_name: it.owner_name,
          amount: it.amount,
        }))
      );

      return NextResponse.json({ batch });
    }

    // 3. VERIFIKASI SETORAN KOLEKTIF OLEH PENGELOLA TABUNGAN
    if (body.action === 'VERIFY_BATCH_DEPOSIT') {
      if (!canManageSavings) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const p = z
        .object({
          batch_id: z.string().uuid('ID setoran kolektif tidak valid.'),
          decision: z.enum(['DIVERIFIKASI', 'DITOLAK']),
          reason: z.string().trim().max(300, 'Alasan penolakan maksimal 300 karakter.').optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data verifikasi setoran kolektif tidak valid.' },
          { status: 400 }
        );
      }

      const { batch_id: batchId, decision, reason } = p.data;

      const { data: batch } = await supabase
        .from('savings_batch_deposits')
        .select('*, items:savings_batch_deposit_items(*)')
        .eq('id', batchId)
        .maybeSingle();

      if (!batch) return NextResponse.json({ error: 'Setoran kolektif tidak ditemukan.' }, { status: 404 });
      if (batch.status !== 'MENUNGGU_SETOR_TELLER') {
        return NextResponse.json({ error: 'Setoran kolektif ini sudah diproses.' }, { status: 409 });
      }

      if (decision === 'DITOLAK') {
        const { data: rejectedRow, error: rejErr } = await supabase
          .from('savings_batch_deposits')
          .update({
            status: 'DITOLAK',
            rejection_reason: reason || 'Nominal fisik tidak cocok',
            verified_by: session.userId,
            verified_at: new Date().toISOString(),
          })
          .eq('id', batchId)
          .eq('status', 'MENUNGGU_SETOR_TELLER')
          .select('id')
          .maybeSingle();

        if (rejErr) return NextResponse.json({ error: sanitizeApiError(rejErr) }, { status: 500 });
        if (!rejectedRow) {
          return NextResponse.json({ error: 'Setoran kolektif ini sudah diproses.' }, { status: 409 });
        }

        await recordAuditLog({
          session,
          request,
          module: 'KEUANGAN_TABUNGAN',
          action: 'REJECT_BATCH_DEPOSIT',
          entityType: 'savings_batch_deposits',
          entityId: batchId,
          summary: `Menolak setoran kolektif ${batch.batch_code} (${batch.classroom_name}). Alasan: ${reason || 'Nominal fisik tidak cocok'}`,
        });

        return NextResponse.json({ status: 'DITOLAK' });
      }

      // Klaim atomik status sebelum memproses kredit saldo untuk mencegah double-credit
      const { data: claimedBatch, error: claimErr } = await supabase
        .from('savings_batch_deposits')
        .update({
          status: 'DIVERIFIKASI',
          verified_by: session.userId,
          verified_at: new Date().toISOString(),
        })
        .eq('id', batchId)
        .eq('status', 'MENUNGGU_SETOR_TELLER')
        .select('id')
        .maybeSingle();

      if (claimErr) return NextResponse.json({ error: sanitizeApiError(claimErr) }, { status: 500 });
      if (!claimedBatch) {
        return NextResponse.json(
          { error: 'Setoran kolektif ini sudah diproses oleh petugas lain.' },
          { status: 409 }
        );
      }

      const items = Array.isArray(batch.items) ? batch.items : [];
      let processedCount = 0;

      for (const item of items) {
        const { data: acc } = await supabase
          .from('savings_accounts')
          .select('id, balance, student_id, owner_name')
          .eq('id', item.account_id)
          .maybeSingle();
        if (!acc) continue;

        const amt = Number(item.amount || 0);
        const newBalance = Number(acc.balance || 0) + amt;
        const refNo = `TRX-BDP-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

        const { data: trx } = await supabase
          .from('savings_transactions')
          .insert({
            account_id: acc.id,
            transaction_type: 'SETOR',
            amount: amt,
            fee_percentage: 0,
            fee_amount: 0,
            net_amount: amt,
            balance_after: newBalance,
            reference_number: refNo,
            notes: `Setoran kolektif ${batch.classroom_name} (${batch.batch_code})`,
            recorded_by: session.userId,
          })
          .select('id')
          .single();

        await supabase
          .from('savings_accounts')
          .update({ balance: newBalance, updated_at: new Date().toISOString() })
          .eq('id', acc.id);

        if (trx?.id) {
          await supabase
            .from('savings_batch_deposit_items')
            .update({ transaction_id: trx.id })
            .eq('id', item.id);
        }

        if (acc.student_id) {
          await notifyStudentFamilyEvent({
            studentId: acc.student_id as string,
            categoryKey: 'TABUNGAN',
            title: 'Setoran Tabungan Kolektif Kelas Tercatat',
            body: `Setoran tabungan {studentName} sebesar Rp${amt.toLocaleString('id-ID')} melalui Wali Kelas (${batch.classroom_name}) telah diverifikasi. Saldo terbaru: Rp${newBalance.toLocaleString('id-ID')}.`,
            url: '/portal/orang-tua',
            dedupeKey: `tab-batch-${refNo}`,
            createdBy: session.userId,
          });
        }
        processedCount += 1;
      }

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_TABUNGAN',
        action: 'VERIFY_BATCH_DEPOSIT',
        entityType: 'savings_batch_deposits',
        entityId: batchId,
        summary: `Verifikasi setoran kolektif ${batch.batch_code} (${batch.classroom_name}): ${processedCount} siswa, total Rp${Number(batch.total_amount).toLocaleString('id-ID')}.`,
      });

      return NextResponse.json({ status: 'DIVERIFIKASI', processedCount });
    }

    // 4. PENGAJUAN PENARIKAN TERENCANA (OLEH NASABAH / ORANG TUA)
    if (body.action === 'SUBMIT_WITHDRAWAL_REQUEST') {
      const p = z
        .object({
          account_id: z.string().uuid(),
          requested_amount: z.number().int().min(1000).refine((v) => v % 1000 === 0, {
            message: 'Nominal penarikan harus kelipatan Rp 1.000.',
          }),
          planned_date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal rencana tidak valid.')
            .default(todayIso),
          notes: z.string().trim().max(300, 'Catatan maksimal 300 karakter.').optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pengajuan penarikan tidak valid.' },
          { status: 400 }
        );
      }

      if (p.data.planned_date < todayIso) {
        return NextResponse.json(
          { error: 'Tanggal rencana penarikan tidak boleh lebih awal dari hari ini.' },
          { status: 400 }
        );
      }

      const canWithdrawAcc = await canUserAccessSavingsAccount(
        supabase,
        session,
        p.data.account_id,
        canManageSavings
      );
      if (!canWithdrawAcc) {
        return NextResponse.json({ error: 'Akses ditolak untuk rekening ini.' }, { status: 403 });
      }

      const { data: acc } = await supabase
        .from('savings_accounts')
        .select('id, owner_name, balance, is_active')
        .eq('id', p.data.account_id)
        .maybeSingle();

      if (!acc || !acc.is_active) {
        return NextResponse.json({ error: 'Rekening tabungan aktif tidak ditemukan.' }, { status: 404 });
      }
      if (p.data.requested_amount > Number(acc.balance)) {
        return NextResponse.json({ error: 'Nominal pengajuan melebihi saldo rekening.' }, { status: 400 });
      }

      const { data, error } = await supabase
        .from('savings_withdrawal_requests')
        .insert({
          account_id: acc.id,
          owner_name: acc.owner_name,
          requested_by: session.userId,
          requested_amount: p.data.requested_amount,
          planned_date: p.data.planned_date,
          notes: p.data.notes || null,
          status: 'MENUNGGU',
        })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ withdrawalRequest: data });
    }

    // 5. PROSES PENARIKAN TERENCANA (TELLER -> NOTIFIKASI REAL-TIME ORANG TUA)
    if (body.action === 'PROCESS_WITHDRAWAL_REQUEST') {
      if (!canManageSavings) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z
        .object({
          id: z.string().uuid(),
          decision: z.enum(['DICAIRKAN', 'DITOLAK']),
          reviewer_notes: z.string().trim().max(300, 'Catatan peninjau maksimal 300 karakter.').optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data keputusan penarikan tidak valid.' },
          { status: 400 }
        );
      }

      const { data: reqRow } = await supabase
        .from('savings_withdrawal_requests')
        .select('*')
        .eq('id', p.data.id)
        .maybeSingle();

      if (!reqRow || reqRow.status !== 'MENUNGGU') {
        return NextResponse.json(
          { error: 'Pengajuan penarikan tidak ditemukan atau sudah diproses.' },
          { status: 404 }
        );
      }

      if (p.data.decision === 'DITOLAK') {
        const { data: rejectedReq, error: rejErr } = await supabase
          .from('savings_withdrawal_requests')
          .update({
            status: 'DITOLAK',
            reviewer_notes: p.data.reviewer_notes || null,
            reviewed_by: session.userId,
            reviewed_at: new Date().toISOString(),
          })
          .eq('id', reqRow.id)
          .eq('status', 'MENUNGGU')
          .select('id')
          .maybeSingle();

        if (rejErr) return NextResponse.json({ error: sanitizeApiError(rejErr) }, { status: 500 });
        if (!rejectedReq) {
          return NextResponse.json({ error: 'Pengajuan penarikan ini sudah diproses.' }, { status: 409 });
        }

        await recordAuditLog({
          session,
          request,
          module: 'KEUANGAN_TABUNGAN',
          action: 'REJECT_WITHDRAWAL_REQUEST',
          entityType: 'savings_withdrawal_requests',
          entityId: reqRow.id,
          summary: `Menolak pengajuan penarikan ${reqRow.owner_name} sebesar Rp${Number(reqRow.requested_amount).toLocaleString('id-ID')}.`,
        });

        return NextResponse.json({ status: 'DITOLAK' });
      }

      const [{ data: acc }, { data: tiersData }] = await Promise.all([
        supabase
          .from('savings_accounts')
          .select('id, account_number, owner_type, owner_name, student_id, balance, is_active')
          .eq('id', reqRow.account_id)
          .maybeSingle(),
        supabase
          .from('savings_withdrawal_fee_tiers')
          .select('*')
          .eq('is_active', true)
          .order('tier_order'),
      ]);

      if (!acc || !acc.is_active) {
        return NextResponse.json({ error: 'Rekening tidak aktif.' }, { status: 400 });
      }

      const amt = Number(reqRow.requested_amount);
      if (amt > Number(acc.balance)) {
        return NextResponse.json({ error: 'Saldo rekening tidak mencukupi saat pencairan.' }, { status: 400 });
      }

      const activeTiers =
        tiersData && tiersData.length > 0
          ? (tiersData as SavingsFeeTier[])
          : DEFAULT_WITHDRAWAL_FEE_TIERS;
      const feeCalc = calculateWithdrawalFee(amt, activeTiers);
      const newBalance = Number(acc.balance) - amt;
      const refNo = `TRX-WDR-${Date.now().toString().slice(-7)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      // Optimistic lock pada saldo rekening + klaim atomik status pengajuan
      const { data: updatedAcc, error: balErr } = await supabase
        .from('savings_accounts')
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq('id', acc.id)
        .eq('balance', acc.balance)
        .select('id')
        .maybeSingle();

      if (balErr || !updatedAcc) {
        return NextResponse.json(
          { error: 'Saldo rekening berubah karena transaksi bersamaan. Muat ulang dan coba lagi.' },
          { status: 409 }
        );
      }

      const { data: claimedReq, error: claimReqErr } = await supabase
        .from('savings_withdrawal_requests')
        .update({
          status: 'DICAIRKAN',
          reviewer_notes: p.data.reviewer_notes || null,
          reviewed_by: session.userId,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', reqRow.id)
        .eq('status', 'MENUNGGU')
        .select('id')
        .maybeSingle();

      if (claimReqErr || !claimedReq) {
        await supabase
          .from('savings_accounts')
          .update({ balance: acc.balance, updated_at: new Date().toISOString() })
          .eq('id', acc.id)
          .eq('balance', newBalance);
        return NextResponse.json(
          { error: 'Pengajuan penarikan ini sudah diproses oleh petugas lain.' },
          { status: 409 }
        );
      }

      const { data: trx, error: trxErr } = await supabase
        .from('savings_transactions')
        .insert({
          account_id: acc.id,
          transaction_type: 'TARIK',
          amount: amt,
          fee_percentage: feeCalc.feePercentage,
          fee_amount: feeCalc.feeAmount,
          net_amount: feeCalc.netAmount,
          balance_after: newBalance,
          reference_number: refNo,
          notes: `Pencairan pengajuan penarikan terencana${reqRow.notes ? ` (${reqRow.notes})` : ''}`,
          recorded_by: session.userId,
        })
        .select('id')
        .single();

      if (trxErr) {
        await supabase
          .from('savings_accounts')
          .update({ balance: acc.balance, updated_at: new Date().toISOString() })
          .eq('id', acc.id)
          .eq('balance', newBalance);
        await supabase
          .from('savings_withdrawal_requests')
          .update({ status: 'MENUNGGU', reviewed_by: null, reviewed_at: null })
          .eq('id', reqRow.id);
        return NextResponse.json({ error: sanitizeApiError(trxErr) }, { status: 500 });
      }

      if (trx?.id) {
        await supabase
          .from('savings_withdrawal_requests')
          .update({ transaction_id: trx.id })
          .eq('id', reqRow.id);
      }

      if (feeCalc.feeAmount > 0 && trx?.id) {
        await enqueueFinancePosting({
          sourceModule: 'TABUNGAN_FEE',
          sourceRefId: trx.id,
          entryType: 'MASUK',
          suggestedFundingSource: 'LAINNYA',
          suggestedCategory: 'Pendapatan Fee Penarikan Tabungan',
          description: `Fee penarikan tabungan (${feeCalc.feePercentage}%) — Rek. ${acc.account_number} (${refNo})`,
          amount: feeCalc.feeAmount,
          paymentChannel: 'TUNAI',
          referenceNo: refNo,
          createdBy: session.userId,
        });
      }

      if (acc.student_id) {
        await notifyStudentFamilyEvent({
          studentId: acc.student_id as string,
          categoryKey: 'TABUNGAN',
          title: 'Penarikan Tabungan Siswa Dicairkan',
          body: `Penarikan tabungan {studentName} sebesar Rp${amt.toLocaleString('id-ID')} (diterima bersih Rp${feeCalc.netAmount.toLocaleString('id-ID')}, fee Rp${feeCalc.feeAmount.toLocaleString('id-ID')}) telah dicairkan (${refNo}). Sisa saldo: Rp${newBalance.toLocaleString('id-ID')}.`,
          url: '/portal/orang-tua',
          dedupeKey: `tab-wdr-${refNo}`,
          createdBy: session.userId,
        });
      } else if (reqRow.requested_by) {
        await notifyUserDirect({
          userId: reqRow.requested_by as string,
          categoryKey: 'TABUNGAN',
          title: 'Penarikan Tabungan Dicairkan',
          body: `Pengajuan penarikan Rp${amt.toLocaleString('id-ID')} telah dicairkan (${refNo}). Sisa saldo: Rp${newBalance.toLocaleString('id-ID')}.`,
          url: '/portal',
          createdBy: session.userId,
        });
      }

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_TABUNGAN',
        action: 'DISBURSE_WITHDRAWAL_REQUEST',
        entityType: 'savings_withdrawal_requests',
        entityId: reqRow.id,
        summary: `Mencairkan penarikan ${acc.owner_name} (${acc.account_number}) sebesar Rp${amt.toLocaleString('id-ID')} (fee Rp${feeCalc.feeAmount.toLocaleString('id-ID')}).`,
      });

      return NextResponse.json({ status: 'DICAIRKAN', newBalance, feeAmount: feeCalc.feeAmount });
    }

    // 6. PENGATURAN & EKSEKUSI POTONG SUKARELA HONORARIUM GTK -> TABUNGAN
    if (body.action === 'UPDATE_GTK_AUTO_SAVE') {
      const canUseGtkAutoSave =
        hasAnyRole(session, PERMISSIONS.GTK_PERSONAL_VIEW) || canManageSavings || canManageHonor;
      if (!canUseGtkAutoSave) {
        return NextResponse.json(
          { error: 'Fitur tabungan sukarela honorarium hanya tersedia untuk akun GTK atau pengelola.' },
          { status: 403 }
        );
      }
      const p = z
        .object({
          account_id: z.string().uuid(),
          auto_save_from_honorarium: z.boolean(),
          auto_save_amount: z.number().finite().min(0).max(100_000_000),
        })
        .superRefine((val, ctx) => {
          const rounded = Math.round(val.auto_save_amount);
          if (val.auto_save_from_honorarium) {
            if (rounded < 1000) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Nominal tabungan sukarela minimal Rp 1.000 saat diaktifkan.',
              });
            } else if (rounded % 1000 !== 0) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: 'Nominal tabungan sukarela harus kelipatan Rp 1.000.',
              });
            }
          }
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Pengaturan tabungan sukarela tidak valid.' },
          { status: 400 }
        );
      }
      const canUpdateAuto = await canUserAccessSavingsAccount(
        supabase,
        session,
        p.data.account_id,
        canManageSavings || canManageHonor
      );
      if (!canUpdateAuto) {
        return NextResponse.json({ error: 'Akses ditolak untuk rekening ini.' }, { status: 403 });
      }
      const { data: targetAcc } = await supabase
        .from('savings_accounts')
        .select('id, owner_type')
        .eq('id', p.data.account_id)
        .maybeSingle();
      if (!targetAcc || (targetAcc.owner_type !== 'GURU' && targetAcc.owner_type !== 'TU')) {
        return NextResponse.json(
          { error: 'Pengaturan potong honorarium hanya berlaku untuk rekening milik GTK.' },
          { status: 403 }
        );
      }
      const { error } = await supabase
        .from('savings_accounts')
        .update({
          auto_save_from_honorarium: p.data.auto_save_from_honorarium,
          auto_save_amount: Math.round(p.data.auto_save_amount),
          updated_at: new Date().toISOString(),
        })
        .eq('id', p.data.account_id);
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ updated: true });
    }

    if (body.action === 'EXECUTE_GTK_AUTO_SAVE_DEPOSIT') {
      if (!canManageSavings && !canManageHonor) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const p = z
        .object({
          account_id: z.string().uuid(),
          amount: z
            .number()
            .finite()
            .int()
            .min(1000, 'Nominal setoran minimal Rp 1.000.')
            .max(999_999_999_999, 'Nominal setoran melebihi batas maksimum.')
            .refine((v) => v % 1000 === 0, {
              message: 'Nominal setoran harus kelipatan Rp 1.000.',
            }),
          period_label: z.string().trim().min(3).max(40),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Parameter setoran honorarium tidak valid.' },
          { status: 400 }
        );
      }
      const { data: acc } = await supabase
        .from('savings_accounts')
        .select('id, account_number, owner_type, balance, owner_name, is_active')
        .eq('id', p.data.account_id)
        .maybeSingle();
      if (!acc || !acc.is_active || (acc.owner_type !== 'GURU' && acc.owner_type !== 'TU')) {
        return NextResponse.json({ error: 'Rekening GTK aktif tidak ditemukan.' }, { status: 404 });
      }
      const newBalance = Number(acc.balance) + p.data.amount;
      const refNo = `TRX-HON-${Date.now().toString().slice(-7)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const { error: trxErr } = await supabase.from('savings_transactions').insert({
        account_id: acc.id,
        transaction_type: 'SETOR',
        amount: p.data.amount,
        fee_percentage: 0,
        fee_amount: 0,
        net_amount: p.data.amount,
        balance_after: newBalance,
        reference_number: refNo,
        notes: `Setoran sukarela dari Honorarium GTK (${p.data.period_label})`,
        recorded_by: session.userId,
      });
      if (trxErr) return NextResponse.json({ error: sanitizeApiError(trxErr) }, { status: 500 });

      await supabase
        .from('savings_accounts')
        .update({ balance: newBalance, updated_at: new Date().toISOString() })
        .eq('id', acc.id);

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_TABUNGAN',
        action: 'GTK_AUTO_SAVE_DEPOSIT',
        entityType: 'savings_accounts',
        entityId: acc.id,
        summary: `Setoran sukarela honorarium GTK ${acc.owner_name} (${acc.account_number}) sebesar Rp${p.data.amount.toLocaleString('id-ID')} periode ${p.data.period_label}.`,
      });

      return NextResponse.json({ newBalance, referenceNumber: refNo });
    }

    // 7. TUTUP KAS HARIAN TELLER (REKONSILIASI FISIK)
    if (body.action === 'CLOSE_DAILY_TELLER') {
      if (!canManageSavings) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z
        .object({
          closing_date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal tutup kas tidak valid.')
            .default(todayIso),
          physical_cash_counted: z
            .number()
            .finite('Nominal uang fisik harus berupa angka valid.')
            .min(-999_999_999_999)
            .max(999_999_999_999),
          notes: z.string().trim().max(500, 'Catatan maksimal 500 karakter.').optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data tutup kas harian tidak valid.' },
          { status: 400 }
        );
      }

      const { data: dayTrx } = await supabase
        .from('savings_transactions')
        .select('transaction_type, amount, fee_amount')
        .gte('transaction_date', `${p.data.closing_date}T00:00:00+07:00`)
        .lte('transaction_date', `${p.data.closing_date}T23:59:59+07:00`);

      let totalDeposit = 0;
      let totalWithdrawal = 0;
      let totalFee = 0;
      for (const t of dayTrx || []) {
        const amt = Number(t.amount || 0);
        if (t.transaction_type === 'SETOR') totalDeposit += amt;
        else {
          totalWithdrawal += amt;
          totalFee += Number(t.fee_amount || 0);
        }
      }

      const recon = computeDailyTellerReconciliation({
        totalDeposit,
        totalWithdrawal,
        totalFee,
        physicalCashCounted: p.data.physical_cash_counted,
      });

      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('id', session.userId)
        .maybeSingle();

      const { data: closingRow, error: closeErr } = await supabase
        .from('savings_daily_closings')
        .upsert(
          {
            closing_date: p.data.closing_date,
            total_deposit: recon.totalDeposit,
            total_withdrawal: recon.totalWithdrawal,
            total_fee: recon.totalFee,
            net_cash_flow: recon.netCashFlow,
            physical_cash_counted: p.data.physical_cash_counted,
            cash_discrepancy: recon.cashDiscrepancy,
            notes: p.data.notes || null,
            closed_by: session.userId,
            closed_by_name: profile?.full_name || session.email || 'Pengelola Tabungan',
            closed_at: new Date().toISOString(),
          },
          { onConflict: 'closing_date' }
        )
        .select('*')
        .single();

      if (closeErr) return NextResponse.json({ error: sanitizeApiError(closeErr) }, { status: 500 });

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_TABUNGAN',
        action: 'DAILY_TELLER_CLOSING',
        entityType: 'savings_daily_closings',
        entityId: closingRow.id,
        summary: `Tutup Kas Harian Teller ${p.data.closing_date}: Setor Rp${recon.totalDeposit.toLocaleString('id-ID')}, Tarik Rp${recon.totalWithdrawal.toLocaleString('id-ID')}, Selisih Rp${recon.cashDiscrepancy.toLocaleString('id-ID')}.`,
      });

      return NextResponse.json({ closing: closingRow });
    }

    // 8. PENUTUPAN REKENING RESMI (LULUSAN / MUTASI / NASABAH BERHENTI)
    if (body.action === 'CLOSE_ACCOUNT') {
      if (!canManageSavings) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z
        .object({
          account_id: z.string().uuid(),
          reason: z
            .string()
            .trim()
            .min(5, 'Alasan penutupan rekening minimal 5 karakter.')
            .max(300, 'Alasan penutupan rekening maksimal 300 karakter.'),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data penutupan rekening tidak valid.' },
          { status: 400 }
        );
      }

      const { data: acc } = await supabase
        .from('savings_accounts')
        .select('id, account_number, owner_name, student_id, balance, is_active')
        .eq('id', p.data.account_id)
        .maybeSingle();

      if (!acc || !acc.is_active) {
        return NextResponse.json({ error: 'Rekening tidak ditemukan atau sudah ditutup.' }, { status: 404 });
      }

      const finalPayout = Number(acc.balance || 0);

      // Klaim atomik penutupan rekening untuk mencegah double-payout
      const { data: closedAcc, error: closeAccErr } = await supabase
        .from('savings_accounts')
        .update({
          balance: 0,
          is_active: false,
          closed_at: new Date().toISOString(),
          closed_reason: p.data.reason,
          updated_at: new Date().toISOString(),
        })
        .eq('id', acc.id)
        .eq('is_active', true)
        .select('id')
        .maybeSingle();

      if (closeAccErr) return NextResponse.json({ error: sanitizeApiError(closeAccErr) }, { status: 500 });
      if (!closedAcc) {
        return NextResponse.json(
          { error: 'Rekening ini sudah ditutup sebelumnya.' },
          { status: 409 }
        );
      }

      if (finalPayout > 0) {
        const refNo = `TRX-CLS-${Date.now().toString().slice(-7)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        await supabase.from('savings_transactions').insert({
          account_id: acc.id,
          transaction_type: 'TARIK',
          amount: finalPayout,
          fee_percentage: 0,
          fee_amount: 0,
          net_amount: finalPayout,
          balance_after: 0,
          reference_number: refNo,
          notes: `Pencairan penuh penutupan rekening (${p.data.reason})`,
          recorded_by: session.userId,
        });
      }

      if (acc.student_id) {
        await notifyStudentFamilyEvent({
          studentId: acc.student_id as string,
          categoryKey: 'TABUNGAN',
          title: 'Penutupan Rekening Tabungan Siswa',
          body: `Rekening tabungan {studentName} (${acc.account_number}) telah ditutup secara resmi (${p.data.reason}) dengan pencairan akhir Rp${finalPayout.toLocaleString('id-ID')}.`,
          url: '/portal/orang-tua',
          createdBy: session.userId,
        });
      }

      await recordAuditLog({
        session,
        request,
        module: 'KEUANGAN_TABUNGAN',
        action: 'CLOSE_SAVINGS_ACCOUNT',
        entityType: 'savings_accounts',
        entityId: acc.id,
        summary: `Penutupan rekening ${acc.account_number} (${acc.owner_name}), pencairan akhir Rp${finalPayout.toLocaleString('id-ID')}. Alasan: ${p.data.reason}`,
      });

      return NextResponse.json({ closed: true, finalPayout });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses pengayaan tabungan.' }, { status: 500 });
  }
}
