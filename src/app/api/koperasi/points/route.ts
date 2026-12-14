import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { KOPERASI_LOYALTY_LEVELS, resolveLoyaltyLevel } from '@/lib/koperasi/payment-calc';
import { executeKoperasiDeposit } from '@/lib/koperasi/savings-sync';

const CatalogItemSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  name: z.string().trim().min(2).max(120),
  reward_type: z.enum(['DISKON_PEMBELIAN', 'DISKON_ANGSURAN', 'SALDO_SUKARELA']),
  points_required: z.number().int().min(1),
  reward_value: z.number().int().min(1000),
  validity_days: z.number().int().min(1).max(365).default(30),
  min_purchase: z.number().int().min(0).default(0),
  terms_text: z.string().trim().max(1000).default(''),
  is_active: z.boolean().default(true),
});

export async function GET(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const view = searchParams.get('view') || 'member';
  const db5 = createKoperasiSupabaseAdminClient();

  if (view === 'catalog') {
    if (!session.permissions.includes('kelola_poin')) {
      return NextResponse.json({ error: 'Izin kelola_poin diperlukan.' }, { status: 403 });
    }
    const { data } = await db5
      .from('koperasi_point_catalog')
      .select('*')
      .order('updated_at', { ascending: false });
    return NextResponse.json({ catalog: data || [] });
  }

  if (view === 'admin') {
    if (!session.permissions.includes('kelola_poin')) {
      return NextResponse.json({ error: 'Izin kelola_poin diperlukan.' }, { status: 403 });
    }
    const { data: members } = await db5
      .from('koperasi_members')
      .select('id, member_code, full_name, member_category, poin_balance')
      .is('deleted_at', null)
      .order('poin_balance', { ascending: false })
      .limit(200);

    const list = (members || []).map((m) => ({
      ...m,
      level: resolveLoyaltyLevel(Number(m.poin_balance || 0)),
    }));
    const totalPoints = list.reduce((s, m) => s + Number(m.poin_balance || 0), 0);
    const levelDistribution = KOPERASI_LOYALTY_LEVELS.map((lv) => ({
      name: lv.name,
      multiplier: lv.multiplier,
      count: list.filter((m) => m.level.name === lv.name).length,
    }));

    return NextResponse.json({
      totalPoints: Math.round(totalPoints * 100) / 100,
      totalMembers: list.length,
      topMember: list[0] || null,
      levelDistribution,
      leaderboard: list,
    });
  }

  // Poin Saya (Anggota)
  const [{ data: member }, { data: catalog }, { data: history }] = await Promise.all([
    db5.from('koperasi_members').select('poin_balance').eq('id', session.memberId).single(),
    db5
      .from('koperasi_point_catalog')
      .select('*')
      .eq('is_active', true)
      .order('points_required', { ascending: true }),
    db5
      .from('koperasi_point_ledger')
      .select('*')
      .eq('member_id', session.memberId)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);

  const balance = Number(member?.poin_balance || 0);
  const currentLevel = resolveLoyaltyLevel(balance);
  const nextLevel = KOPERASI_LOYALTY_LEVELS.find((l) => l.minPoints > balance) || null;

  return NextResponse.json({
    balance,
    currentLevel,
    nextLevel,
    levels: KOPERASI_LOYALTY_LEVELS,
    catalog: catalog || [],
    history: history || [],
  });
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = String(body?.action || '');
  const db5 = createKoperasiSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  // 1. REDEEM (Anggota menukar poin → Voucher / Saldo Simpanan Sukarela)
  if (action === 'REDEEM' || action === 'ADMIN_REDEEM') {
    const targetMemberId =
      action === 'ADMIN_REDEEM' && session.permissions.includes('kelola_poin')
        ? String(body?.memberId || '')
        : session.memberId;
    const catalogId = String(body?.catalogId || '');

    const [{ data: member }, { data: item }] = await Promise.all([
      db5.from('koperasi_members').select('id, poin_balance').eq('id', targetMemberId).maybeSingle(),
      db5.from('koperasi_point_catalog').select('*').eq('id', catalogId).eq('is_active', true).maybeSingle(),
    ]);

    if (!member || !item) {
      return NextResponse.json({ error: 'Item katalog atau anggota tidak ditemukan.' }, { status: 404 });
    }

    const currentPts = Number(member.poin_balance || 0);
    const reqPts = Number(item.points_required);
    if (currentPts < reqPts) {
      return NextResponse.json({ error: 'Saldo poin tidak mencukupi untuk penukaran ini.' }, { status: 400 });
    }

    const nextPts = Math.round((currentPts - reqPts) * 100) / 100;
    await db5
      .from('koperasi_members')
      .update({ poin_balance: nextPts, updated_at: nowIso })
      .eq('id', member.id);

    await db5.from('koperasi_point_ledger').insert({
      member_id: member.id,
      direction: 'OUT',
      points: reqPts,
      multiplier: 1,
      balance_after: nextPts,
      source_type: 'TUKAR_POIN',
      ref_id: item.id,
      notes: `Tukar poin: ${item.name}`,
    });

    await db5
      .from('koperasi_point_catalog')
      .update({ redeemed_count: Number(item.redeemed_count || 0) + 1 })
      .eq('id', item.id);

    if (item.reward_type === 'SALDO_SUKARELA') {
      const dep = await executeKoperasiDeposit({
        memberId: member.id,
        savingsType: 'Sukarela',
        amount: Number(item.reward_value),
        notes: `Penukaran poin: ${item.name}`,
        actorUserId: session.userId,
        source: 'KOPERASI_POIN',
      });
      if (!dep.ok) {
        return NextResponse.json({ error: dep.error }, { status: 400 });
      }
      return NextResponse.json({
        ok: true,
        rewardType: 'SALDO_SUKARELA',
        rewardValue: Number(item.reward_value),
        remainingPoints: nextPts,
        message: `Saldo Simpanan Sukarela bertambah Rp ${Number(item.reward_value).toLocaleString('id-ID')}!`,
      });
    }

    const code = `KOP-PNT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const expiresAt = new Date(Date.now() + Number(item.validity_days || 30) * 86400000).toISOString();
    await db5.from('koperasi_vouchers').insert({
      code,
      scope: 'PERSONAL',
      member_id: member.id,
      voucher_type: item.reward_type === 'DISKON_ANGSURAN' ? 'DISKON_ANGSURAN' : 'DISKON',
      value: Number(item.reward_value),
      min_purchase: Number(item.min_purchase || 0),
      max_total_uses: 1,
      max_uses_per_member: 1,
      source: 'PENUKARAN_POIN',
      status: 'Aktif',
      terms_text: item.terms_text || '',
      expires_at: expiresAt,
      created_by: session.userId,
    });

    return NextResponse.json({
      ok: true,
      rewardType: item.reward_type,
      voucherCode: code,
      rewardValue: Number(item.reward_value),
      expiresAt,
      remainingPoints: nextPts,
      message: `Voucher ${code} berhasil diterbitkan!`,
    });
  }

  // 2. CRUD Katalog Tukar Poin (Admin)
  if (!session.permissions.includes('kelola_poin')) {
    return NextResponse.json({ error: 'Izin kelola_poin diperlukan.' }, { status: 403 });
  }

  if (action === 'SAVE_CATALOG') {
    const parsed = CatalogItemSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Data katalog tidak valid.' }, { status: 400 });
    }
    const d = parsed.data;
    // Validasi kelipatan Rp 1.000 untuk SALDO_SUKARELA agar sinkron mulus ke DB-1
    if (d.reward_type === 'SALDO_SUKARELA' && d.reward_value % 1000 !== 0) {
      return NextResponse.json(
        { error: 'Nilai manfaat Saldo Sukarela harus kelipatan Rp 1.000 agar sinkron dengan Tabungan DB-1.' },
        { status: 400 }
      );
    }

    if (d.id) {
      await db5
        .from('koperasi_point_catalog')
        .update({
          name: d.name,
          reward_type: d.reward_type,
          points_required: d.points_required,
          reward_value: d.reward_value,
          validity_days: d.validity_days,
          min_purchase: d.min_purchase,
          terms_text: d.terms_text,
          is_active: d.is_active,
          updated_at: nowIso,
        })
        .eq('id', d.id);
      return NextResponse.json({ ok: true, message: 'Item katalog berhasil diperbarui.' });
    }

    await db5.from('koperasi_point_catalog').insert({
      name: d.name,
      reward_type: d.reward_type,
      points_required: d.points_required,
      reward_value: d.reward_value,
      validity_days: d.validity_days,
      min_purchase: d.min_purchase,
      terms_text: d.terms_text,
      is_active: d.is_active,
    });
    return NextResponse.json({ ok: true, message: 'Item katalog baru berhasil ditambahkan.' });
  }

  if (action === 'DELETE_CATALOG') {
    const id = String(body?.id || '');
    const { data: item } = await db5
      .from('koperasi_point_catalog')
      .select('redeemed_count')
      .eq('id', id)
      .maybeSingle();
    if (!item) return NextResponse.json({ error: 'Item tidak ditemukan.' }, { status: 404 });
    if (Number(item.redeemed_count || 0) > 0) {
      return NextResponse.json(
        { error: 'Item sudah pernah ditukar anggota; nonaktifkan saja sebagai gantinya.' },
        { status: 400 }
      );
    }
    await db5.from('koperasi_point_catalog').delete().eq('id', id);
    return NextResponse.json({ ok: true, message: 'Item katalog dihapus.' });
  }

  return NextResponse.json({ error: 'Aksi tidak dikenali.' }, { status: 400 });
}
