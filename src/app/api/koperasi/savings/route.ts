import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  executeKoperasiDeposit,
  executeKoperasiWithdrawal,
  resolveOrLinkDb1SavingsAccount,
} from '@/lib/koperasi/savings-sync';
import { getDb1WithdrawalFeeTiers } from '@/lib/koperasi/savings-payment';

const SetorSchema = z.object({
  action: z.literal('SETOR'),
  memberId: z.string().uuid(),
  savingsType: z.enum(['Pokok', 'Wajib', 'Sukarela']),
  amount: z.number().int().min(1000),
  notes: z.string().trim().max(300).optional().default(''),
});

const TarikSchema = z.object({
  action: z.literal('TARIK'),
  memberId: z.string().uuid(),
  amount: z.number().int().min(1000),
  notes: z.string().trim().max(300).optional().default(''),
});

export async function GET(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const scope = searchParams.get('scope');
  const memberIdParam = searchParams.get('memberId')?.trim();
  const db5 = createKoperasiSupabaseAdminClient();

  if (memberIdParam) {
    if (!session.permissions.includes('kelola_simpanan') && memberIdParam !== session.memberId) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
    }
    const { data: history } = await db5
      .from('koperasi_savings_ledger')
      .select('*')
      .eq('member_id', memberIdParam)
      .order('created_at', { ascending: false })
      .limit(30);
    return NextResponse.json({ history: history || [] });
  }

  const feeTiers = await getDb1WithdrawalFeeTiers();

  if (scope === 'all') {
    if (!session.permissions.includes('kelola_simpanan')) {
      return NextResponse.json({ error: 'Izin kelola_simpanan diperlukan.' }, { status: 403 });
    }
    const { data: members } = await db5
      .from('koperasi_members')
      .select(
        'id, member_code, full_name, member_category, simpanan_pokok, simpanan_wajib, simpanan_sukarela, linked_savings_account_id'
      )
      .is('deleted_at', null)
      .order('full_name', { ascending: true });

    const list = members || [];
    const totals = list.reduce(
      (acc, m) => ({
        pokok: acc.pokok + Number(m.simpanan_pokok || 0),
        wajib: acc.wajib + Number(m.simpanan_wajib || 0),
        sukarela: acc.sukarela + Number(m.simpanan_sukarela || 0),
      }),
      { pokok: 0, wajib: 0, sukarela: 0 }
    );

    return NextResponse.json({
      totals: { ...totals, total: totals.pokok + totals.wajib + totals.sukarela },
      members: list,
      feeTiers,
    });
  }

  // Simpanan Saya (Anggota)
  const [{ data: member }, { data: history }] = await Promise.all([
    db5
      .from('koperasi_members')
      .select('simpanan_pokok, simpanan_wajib, simpanan_sukarela, linked_savings_account_id')
      .eq('id', session.memberId)
      .single(),
    db5
      .from('koperasi_savings_ledger')
      .select('*')
      .eq('member_id', session.memberId)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  const pokok = Number(member?.simpanan_pokok || 0);
  const wajib = Number(member?.simpanan_wajib || 0);
  const sukarela = Number(member?.simpanan_sukarela || 0);

  return NextResponse.json({
    summary: {
      pokok,
      wajib,
      sukarela,
      total: pokok + wajib + sukarela,
      isLinkedToDb1: Boolean(member?.linked_savings_account_id),
    },
    history: history || [],
    feeTiers,
  });
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession('kelola_simpanan');
  if (errorResponse) return errorResponse;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = String(body?.action || '');

  if (action === 'SETOR') {
    const parsed = SetorSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Data setoran tidak valid.' }, { status: 400 });
    }
    const res = await executeKoperasiDeposit({
      memberId: parsed.data.memberId,
      savingsType: parsed.data.savingsType,
      amount: parsed.data.amount,
      notes: parsed.data.notes,
      actorUserId: session.userId,
    });
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
    return NextResponse.json({
      ok: true,
      newBalance: res.newBalance,
      earnedPoints: res.earnedPoints,
      message: `Setoran Simpanan ${parsed.data.savingsType} berhasil (+${res.earnedPoints} poin).`,
    });
  }

  if (action === 'TARIK') {
    const parsed = TarikSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Data penarikan tidak valid.' }, { status: 400 });
    }
    const res = await executeKoperasiWithdrawal({
      memberId: parsed.data.memberId,
      amount: parsed.data.amount,
      notes: parsed.data.notes,
      actorUserId: session.userId,
    });
    if (!res.ok) return NextResponse.json({ error: res.error }, { status: 400 });
    return NextResponse.json({
      ...res,
      message: `Penarikan berhasil! Biaya tarik Rp ${res.feeAmount.toLocaleString('id-ID')}, uang diterima Rp ${res.netAmount.toLocaleString('id-ID')}.`,
    });
  }

  if (action === 'RECONCILE') {
    const memberId = String(body?.memberId || '');
    if (!memberId || !isSupabaseAdminConfigured()) {
      return NextResponse.json({ error: 'Rekonsiliasi membutuhkan memberId & DB-1 aktif.' }, { status: 400 });
    }
    const linkedAccId = await resolveOrLinkDb1SavingsAccount(memberId);
    if (!linkedAccId) {
      return NextResponse.json({ error: 'Anggota ini tidak memiliki rekening Tabungan tertaut di DB-1.' }, { status: 404 });
    }
    const db1 = createSupabaseAdminClient();
    const db5 = createKoperasiSupabaseAdminClient();
    const { data: acc } = await db1.from('savings_accounts').select('balance').eq('id', linkedAccId).maybeSingle();
    if (!acc) return NextResponse.json({ error: 'Rekening DB-1 tidak ditemukan.' }, { status: 404 });

    const db1Bal = Math.max(0, Math.round(Number(acc.balance || 0)));
    await db5
      .from('koperasi_members')
      .update({ simpanan_sukarela: db1Bal, updated_at: new Date().toISOString() })
      .eq('id', memberId);

    return NextResponse.json({
      ok: true,
      syncedBalance: db1Bal,
      message: `Saldo Simpanan Sukarela diselaraskan dengan Tabungan DB-1 (Rp ${db1Bal.toLocaleString('id-ID')}).`,
    });
  }

  return NextResponse.json({ error: 'Aksi tidak dikenali.' }, { status: 400 });
}
