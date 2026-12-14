import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';

export async function GET(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const view = searchParams.get('view') || 'my';
  const db5 = createKoperasiSupabaseAdminClient();

  if (view === 'promo') {
    const today = new Date().toISOString().slice(0, 10);
    const { data: programs } = await db5
      .from('koperasi_voucher_programs')
      .select('*')
      .eq('status', 'Aktif')
      .eq('mechanism', 'KLAIM_MANDIRI')
      .lte('start_date', today)
      .gte('end_date', today)
      .order('created_at', { ascending: false });

    const { data: myClaimed } = await db5
      .from('koperasi_vouchers')
      .select('program_id')
      .eq('member_id', session.memberId)
      .not('program_id', 'is', null);

    const claimedSet = new Set((myClaimed || []).map((v) => String(v.program_id)));

    return NextResponse.json({
      programs: (programs || []).map((p) => ({
        ...p,
        alreadyClaimed: claimedSet.has(String(p.id)),
      })),
    });
  }

  if (view === 'admin') {
    if (!session.permissions.includes('kelola_voucher')) {
      return NextResponse.json({ error: 'Izin kelola_voucher diperlukan.' }, { status: 403 });
    }
    const { data: vouchers } = await db5
      .from('koperasi_vouchers')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200);
    return NextResponse.json({ vouchers: vouchers || [] });
  }

  if (view === 'programs') {
    if (!session.permissions.includes('kelola_voucher')) {
      return NextResponse.json({ error: 'Izin kelola_voucher diperlukan.' }, { status: 403 });
    }
    const { data: programs } = await db5
      .from('koperasi_voucher_programs')
      .select('*')
      .order('created_at', { ascending: false });
    return NextResponse.json({ programs: programs || [] });
  }

  // Voucher Saya (Personal + Bersama)
  const { data: vouchers } = await db5
    .from('koperasi_vouchers')
    .select('*')
    .or(`member_id.eq.${session.memberId},scope.eq.BERSAMA`)
    .order('created_at', { ascending: false })
    .limit(100);

  return NextResponse.json({ vouchers: vouchers || [] });
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const action = String(body?.action || '');
  const db5 = createKoperasiSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  // 1. Anggota Klaim Mandiri Program Promo
  if (action === 'CLAIM_PROGRAM') {
    const programId = String(body?.programId || '');
    const { data: prog } = await db5
      .from('koperasi_voucher_programs')
      .select('*')
      .eq('id', programId)
      .eq('status', 'Aktif')
      .eq('mechanism', 'KLAIM_MANDIRI')
      .maybeSingle();

    const today = new Date().toISOString().slice(0, 10);
    if (!prog || today < String(prog.start_date) || today > String(prog.end_date)) {
      return NextResponse.json({ error: 'Program promo tidak aktif atau di luar periode.' }, { status: 404 });
    }
    if (Number(prog.quota_total) > 0 && Number(prog.issued_count) >= Number(prog.quota_total)) {
      return NextResponse.json({ error: 'Kuota program promo ini sudah habis.' }, { status: 400 });
    }

    const { data: existing } = await db5
      .from('koperasi_vouchers')
      .select('id')
      .eq('program_id', prog.id)
      .eq('member_id', session.memberId)
      .maybeSingle();
    if (existing) {
      return NextResponse.json({ error: 'Anda sudah pernah mengklaim program promo ini.' }, { status: 400 });
    }

    const code = `PRM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const expiresAt = new Date(Date.now() + Number(prog.validity_days || 30) * 86400000).toISOString();

    await db5.from('koperasi_vouchers').insert({
      code,
      scope: 'PERSONAL',
      member_id: session.memberId,
      voucher_type: prog.voucher_type,
      value: Number(prog.voucher_value),
      min_purchase: Number(prog.min_purchase || 0),
      source: 'PROGRAM',
      program_id: prog.id,
      status: 'Aktif',
      terms_text: prog.terms_text || '',
      expires_at: expiresAt,
      created_by: session.userId,
    });

    await db5
      .from('koperasi_voucher_programs')
      .update({ issued_count: Number(prog.issued_count || 0) + 1, updated_at: nowIso })
      .eq('id', prog.id);

    return NextResponse.json({ ok: true, code, message: `Voucher ${code} berhasil diklaim!` });
  }

  // Admin Voucher & Program actions
  if (!session.permissions.includes('kelola_voucher')) {
    return NextResponse.json({ error: 'Izin kelola_voucher diperlukan.' }, { status: 403 });
  }

  if (action === 'ISSUE_MANUAL') {
    const scope = body?.scope === 'BERSAMA' ? 'BERSAMA' : 'PERSONAL';
    const voucherType = body?.voucherType === 'DISKON_ANGSURAN' ? 'DISKON_ANGSURAN' : 'DISKON';
    const value = Math.max(1000, Math.round(Number(body?.value || 0)));
    const validityDays = Math.max(1, Math.round(Number(body?.validityDays || 30)));
    const minPurchase = Math.max(0, Math.round(Number(body?.minPurchase || 0)));
    const maxTotalUses = Math.max(1, Math.round(Number(body?.maxTotalUses || 1)));
    const memberId = scope === 'PERSONAL' ? String(body?.memberId || '') : null;

    if (scope === 'PERSONAL' && !memberId) {
      return NextResponse.json({ error: 'Pilih anggota penerima untuk voucher Personal.' }, { status: 400 });
    }

    const code =
      String(body?.customCode || '').trim().toUpperCase() ||
      `KOP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const { error } = await db5.from('koperasi_vouchers').insert({
      code,
      scope,
      member_id: memberId,
      voucher_type: voucherType,
      value,
      min_purchase: minPurchase,
      max_total_uses: maxTotalUses,
      max_uses_per_member: 1,
      source: 'ADMIN_MANUAL',
      status: 'Aktif',
      terms_text: String(body?.termsText || ''),
      expires_at: new Date(Date.now() + validityDays * 86400000).toISOString(),
      created_by: session.userId,
    });

    if (error) return NextResponse.json({ error: 'Gagal menerbitkan voucher (kode mungkin sudah dipakai).' }, { status: 400 });
    return NextResponse.json({ ok: true, code, message: `Voucher ${code} berhasil diterbitkan.` });
  }

  if (action === 'CANCEL_VOUCHER') {
    const id = String(body?.id || '');
    const reason = String(body?.reason || '').trim();
    if (reason.length < 3) return NextResponse.json({ error: 'Alasan pembatalan wajib diisi.' }, { status: 400 });
    await db5
      .from('koperasi_vouchers')
      .update({ status: 'Dibatalkan', cancel_reason: reason, updated_at: nowIso })
      .eq('id', id);
    return NextResponse.json({ ok: true, message: 'Voucher dibatalkan.' });
  }

  if (action === 'DELETE_VOUCHER') {
    const id = String(body?.id || '');
    const { data: v } = await db5
      .from('koperasi_vouchers')
      .select('id, status, source')
      .eq('id', id)
      .maybeSingle();
    if (!v) return NextResponse.json({ error: 'Voucher tidak ditemukan.' }, { status: 404 });
    if (v.status === 'Terpakai' || v.source === 'PENUKARAN_POIN') {
      return NextResponse.json(
        { error: 'Voucher yang sudah terpakai atau berasal dari Penukaran Poin tidak boleh dihapus.' },
        { status: 400 }
      );
    }
    await db5.from('koperasi_vouchers').delete().eq('id', id);
    return NextResponse.json({ ok: true, message: 'Voucher dihapus permanen.' });
  }

  if (action === 'SAVE_PROGRAM') {
    const name = String(body?.name || '').trim();
    if (name.length < 3) return NextResponse.json({ error: 'Nama program minimal 3 karakter.' }, { status: 400 });

    await db5.from('koperasi_voucher_programs').insert({
      name,
      mechanism: String(body?.mechanism || 'KLAIM_MANDIRI'),
      event_trigger: body?.eventTrigger ? String(body.eventTrigger) : null,
      voucher_type: body?.voucherType === 'DISKON_ANGSURAN' ? 'DISKON_ANGSURAN' : 'DISKON',
      voucher_value: Math.max(1000, Math.round(Number(body?.voucherValue || 5000))),
      validity_days: Math.max(1, Math.round(Number(body?.validityDays || 30))),
      min_purchase: Math.max(0, Math.round(Number(body?.minPurchase || 0))),
      quota_total: Math.max(0, Math.round(Number(body?.quotaTotal || 100))),
      start_date: String(body?.startDate || new Date().toISOString().slice(0, 10)),
      end_date: String(body?.endDate || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)),
      terms_text: String(body?.termsText || ''),
      status: 'Draft',
      created_by: session.userId,
    });
    return NextResponse.json({ ok: true, message: 'Program promo voucher berhasil dibuat (Draft).' });
  }

  if (action === 'SET_PROGRAM_STATUS') {
    const id = String(body?.id || '');
    const status = String(body?.status || 'Aktif');
    await db5
      .from('koperasi_voucher_programs')
      .update({ status, updated_at: nowIso })
      .eq('id', id);
    return NextResponse.json({ ok: true, message: `Status program diubah menjadi ${status}.` });
  }

  if (action === 'DISTRIBUTE_PROGRAM') {
    const id = String(body?.id || '');
    const { data: prog } = await db5.from('koperasi_voucher_programs').select('*').eq('id', id).maybeSingle();
    if (!prog) return NextResponse.json({ error: 'Program tidak ditemukan.' }, { status: 404 });

    const { data: activeMembers } = await db5
      .from('koperasi_members')
      .select('id')
      .eq('status', 'Aktif')
      .is('deleted_at', null)
      .limit(1000);

    const expiresAt = new Date(Date.now() + Number(prog.validity_days || 30) * 86400000).toISOString();
    const rows = (activeMembers || []).map((m) => ({
      code: `DST-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
      scope: 'PERSONAL',
      member_id: m.id,
      voucher_type: prog.voucher_type,
      value: Number(prog.voucher_value),
      min_purchase: Number(prog.min_purchase || 0),
      source: 'PROGRAM',
      program_id: prog.id,
      status: 'Aktif',
      terms_text: prog.terms_text || '',
      expires_at: expiresAt,
      created_by: session.userId,
    }));

    if (rows.length > 0) {
      await db5.from('koperasi_vouchers').insert(rows);
      await db5
        .from('koperasi_voucher_programs')
        .update({ issued_count: Number(prog.issued_count || 0) + rows.length, updated_at: nowIso })
        .eq('id', prog.id);
    }

    return NextResponse.json({
      ok: true,
      issued: rows.length,
      message: `${rows.length} voucher berhasil didistribusikan ke anggota aktif.`,
    });
  }

  return NextResponse.json({ error: 'Aksi tidak dikenali.' }, { status: 400 });
}
