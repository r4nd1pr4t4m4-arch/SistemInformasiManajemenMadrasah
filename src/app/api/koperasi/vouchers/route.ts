import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const CODE_REGEX = /^[A-Z0-9_-]{3,32}$/;

const VALID_MECHANISMS = new Set(['KLAIM_MANDIRI', 'DISTRIBUSI_LANGSUNG', 'EVENT_OTOMATIS']);
const VALID_PROGRAM_STATUSES = new Set(['Draft', 'Aktif', 'Nonaktif']);

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private' },
  });
}

function getTodayWibDate(): string {
  const wibMs = Date.now() + 7 * 60 * 60 * 1000;
  return new Date(wibMs).toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) return errorResponse;

    const { searchParams } = new URL(request.url);
    const view = searchParams.get('view') || 'my';
    const db5 = createKoperasiSupabaseAdminClient();

    if (view === 'promo') {
      const today = getTodayWibDate();
      const { data: programs, error: progErr } = await db5
        .from('koperasi_voucher_programs')
        .select('*')
        .eq('status', 'Aktif')
        .eq('mechanism', 'KLAIM_MANDIRI')
        .lte('start_date', today)
        .gte('end_date', today)
        .order('created_at', { ascending: false });

      if (progErr) {
        return jsonNoStore({ error: 'Gagal memuat daftar promo aktif.' }, 500);
      }

      const { data: myClaimed, error: claimErr } = await db5
        .from('koperasi_vouchers')
        .select('program_id')
        .eq('member_id', session.memberId)
        .not('program_id', 'is', null);

      if (claimErr) {
        return jsonNoStore({ error: 'Gagal memuat status klaim promo.' }, 500);
      }

      const claimedSet = new Set((myClaimed || []).map((v) => String(v.program_id)));

      return jsonNoStore({
        programs: (programs || []).map((p) => ({
          ...p,
          alreadyClaimed: claimedSet.has(String(p.id)),
        })),
      });
    }

    if (view === 'admin') {
      if (!session.permissions.includes('kelola_voucher')) {
        return jsonNoStore({ error: 'Izin kelola_voucher diperlukan.' }, 403);
      }
      const { data: vouchers, error: vErr } = await db5
        .from('koperasi_vouchers')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(200);
      if (vErr) {
        return jsonNoStore({ error: 'Gagal memuat daftar voucher.' }, 500);
      }
      return jsonNoStore({ vouchers: vouchers || [] });
    }

    if (view === 'programs') {
      if (!session.permissions.includes('kelola_voucher')) {
        return jsonNoStore({ error: 'Izin kelola_voucher diperlukan.' }, 403);
      }
      const { data: programs, error: pErr } = await db5
        .from('koperasi_voucher_programs')
        .select('*')
        .order('created_at', { ascending: false });
      if (pErr) {
        return jsonNoStore({ error: 'Gagal memuat daftar program promo.' }, 500);
      }
      return jsonNoStore({ programs: programs || [] });
    }

    // Voucher Saya (Personal + Bersama)
    if (!UUID_REGEX.test(session.memberId)) {
      return jsonNoStore({ error: 'Identitas anggota pada sesi tidak valid.' }, 401);
    }

    const { data: vouchers, error: myErr } = await db5
      .from('koperasi_vouchers')
      .select('*')
      .or(`member_id.eq.${session.memberId},scope.eq.BERSAMA`)
      .order('created_at', { ascending: false })
      .limit(100);

    if (myErr) {
      return jsonNoStore({ error: 'Gagal memuat daftar voucher Anda.' }, 500);
    }

    const { data: myUsages } = await db5
      .from('koperasi_voucher_usages')
      .select('voucher_id')
      .eq('member_id', session.memberId)
      .is('rolled_back_at', null);

    const usageCountMap = new Map<string, number>();
    for (const u of myUsages || []) {
      const vid = String(u.voucher_id || '');
      if (vid) usageCountMap.set(vid, (usageCountMap.get(vid) || 0) + 1);
    }

    return jsonNoStore({
      vouchers: (vouchers || []).map((v) => {
        const myUsedCount = usageCountMap.get(String(v.id)) || 0;
        const maxPerMember = Math.max(1, Number(v.max_uses_per_member || 1));
        return {
          ...v,
          member_used_count: myUsedCount,
          usedByMe: v.status === 'Terpakai' || myUsedCount >= maxPerMember,
        };
      }),
    });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memuat data promo/voucher.' }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) return errorResponse;

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return jsonNoStore({ error: 'Payload permintaan tidak valid.' }, 400);
    }

    const action = String(body.action || '');
    const db5 = createKoperasiSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    // 1. Anggota Klaim Mandiri Program Promo
    if (action === 'CLAIM_PROGRAM') {
      const programId = String(body.programId || '').trim();
      if (!UUID_REGEX.test(programId)) {
        return jsonNoStore({ error: 'ID program promo tidak valid.' }, 400);
      }

      const { data: prog, error: progErr } = await db5
        .from('koperasi_voucher_programs')
        .select('*')
        .eq('id', programId)
        .eq('status', 'Aktif')
        .eq('mechanism', 'KLAIM_MANDIRI')
        .maybeSingle();

      if (progErr) {
        return jsonNoStore({ error: 'Gagal memeriksa program promo.' }, 500);
      }

      const today = getTodayWibDate();
      if (!prog || today < String(prog.start_date) || today > String(prog.end_date)) {
        return jsonNoStore({ error: 'Program promo tidak aktif atau di luar periode.' }, 404);
      }

      const currentIssued = Number(prog.issued_count || 0);
      const quotaTotal = Number(prog.quota_total || 0);
      if (quotaTotal > 0 && currentIssued >= quotaTotal) {
        return jsonNoStore({ error: 'Kuota program promo ini sudah habis.' }, 400);
      }

      const { data: existing, error: existErr } = await db5
        .from('koperasi_vouchers')
        .select('id')
        .eq('program_id', prog.id)
        .eq('member_id', session.memberId)
        .maybeSingle();

      if (existErr) {
        return jsonNoStore({ error: 'Gagal memverifikasi riwayat klaim.' }, 500);
      }
      if (existing) {
        return jsonNoStore({ error: 'Anda sudah pernah mengklaim program promo ini.' }, 400);
      }

      // Optimistic concurrency lock on issued_count to prevent quota oversell
      const nextIssued = currentIssued + 1;
      const { data: lockedProg, error: lockErr } = await db5
        .from('koperasi_voucher_programs')
        .update({ issued_count: nextIssued, updated_at: nowIso })
        .eq('id', prog.id)
        .eq('issued_count', currentIssued)
        .select('id')
        .maybeSingle();

      if (lockErr || !lockedProg) {
        return jsonNoStore(
          { error: 'Klaim sedang diproses atau kuota berubah. Silakan muat ulang dan coba lagi.' },
          409
        );
      }

      const code = `PRM-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const expiresAt = new Date(Date.now() + Math.max(1, Number(prog.validity_days || 30)) * 86400000).toISOString();

      const { error: insertErr } = await db5.from('koperasi_vouchers').insert({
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

      if (insertErr) {
        // Rollback issued_count if voucher insert fails
        await db5
          .from('koperasi_voucher_programs')
          .update({ issued_count: currentIssued, updated_at: new Date().toISOString() })
          .eq('id', prog.id)
          .eq('issued_count', nextIssued);
        return jsonNoStore({ error: 'Gagal menerbitkan voucher klaim. Silakan coba lagi.' }, 500);
      }

      return jsonNoStore({ ok: true, code, message: `Voucher ${code} berhasil diklaim!` });
    }

    // Admin Voucher & Program actions
    if (!session.permissions.includes('kelola_voucher')) {
      return jsonNoStore({ error: 'Izin kelola_voucher diperlukan.' }, 403);
    }

    if (action === 'ISSUE_MANUAL') {
      const scope = body.scope === 'BERSAMA' ? 'BERSAMA' : 'PERSONAL';
      const voucherType = body.voucherType === 'DISKON_ANGSURAN' ? 'DISKON_ANGSURAN' : 'DISKON';
      const value = Math.max(1000, Math.round(Number(body.value || 0)));
      const validityDays = Math.min(3650, Math.max(1, Math.round(Number(body.validityDays || 30))));
      const minPurchase = Math.max(0, Math.round(Number(body.minPurchase || 0)));
      const maxTotalUses = Math.max(1, Math.round(Number(body.maxTotalUses || 1)));
      const memberId = scope === 'PERSONAL' ? String(body.memberId || '').trim() : null;

      if (scope === 'PERSONAL') {
        if (!memberId || !UUID_REGEX.test(memberId)) {
          return jsonNoStore(
            { error: 'Masukkan ID anggota (UUID) yang valid untuk voucher Personal.' },
            400
          );
        }
      }

      const rawCustomCode = String(body.customCode || '').trim().toUpperCase();
      if (rawCustomCode && !CODE_REGEX.test(rawCustomCode)) {
        return jsonNoStore(
          { error: 'Kode kustom hanya boleh berisi huruf, angka, tanda hubung (-), atau garis bawah (_) sepanjang 3-32 karakter.' },
          400
        );
      }

      const code = rawCustomCode || `KOP-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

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
        terms_text: String(body.termsText || '').trim().slice(0, 500),
        expires_at: new Date(Date.now() + validityDays * 86400000).toISOString(),
        created_by: session.userId,
      });

      if (error) {
        return jsonNoStore(
          { error: 'Gagal menerbitkan voucher (kode mungkin sudah dipakai atau ID anggota tidak ditemukan).' },
          400
        );
      }
      return jsonNoStore({ ok: true, code, message: `Voucher ${code} berhasil diterbitkan.` });
    }

    if (action === 'CANCEL_VOUCHER') {
      const id = String(body.id || '').trim();
      const reason = String(body.reason || '').trim();
      if (!UUID_REGEX.test(id)) {
        return jsonNoStore({ error: 'ID voucher tidak valid.' }, 400);
      }
      if (reason.length < 3) {
        return jsonNoStore({ error: 'Alasan pembatalan wajib diisi minimal 3 karakter.' }, 400);
      }
      const { error } = await db5
        .from('koperasi_vouchers')
        .update({ status: 'Dibatalkan', cancel_reason: reason.slice(0, 300), updated_at: nowIso })
        .eq('id', id)
        .eq('status', 'Aktif');
      if (error) {
        return jsonNoStore({ error: 'Gagal membatalkan voucher.' }, 500);
      }
      return jsonNoStore({ ok: true, message: 'Voucher dibatalkan.' });
    }

    if (action === 'DELETE_VOUCHER') {
      const id = String(body.id || '').trim();
      if (!UUID_REGEX.test(id)) {
        return jsonNoStore({ error: 'ID voucher tidak valid.' }, 400);
      }
      const { data: v, error: fetchErr } = await db5
        .from('koperasi_vouchers')
        .select('id, status, source')
        .eq('id', id)
        .maybeSingle();
      if (fetchErr) return jsonNoStore({ error: 'Gagal memeriksa data voucher.' }, 500);
      if (!v) return jsonNoStore({ error: 'Voucher tidak ditemukan.' }, 404);
      if (v.status === 'Terpakai' || v.source === 'PENUKARAN_POIN') {
        return jsonNoStore(
          { error: 'Voucher yang sudah terpakai atau berasal dari Penukaran Poin tidak boleh dihapus.' },
          400
        );
      }
      const { error: delErr } = await db5.from('koperasi_vouchers').delete().eq('id', id);
      if (delErr) return jsonNoStore({ error: 'Gagal menghapus voucher.' }, 500);
      return jsonNoStore({ ok: true, message: 'Voucher dihapus permanen.' });
    }

    if (action === 'SAVE_PROGRAM') {
      const name = String(body.name || '').trim();
      if (name.length < 3) {
        return jsonNoStore({ error: 'Nama program minimal 3 karakter.' }, 400);
      }
      const mechanism = String(body.mechanism || 'KLAIM_MANDIRI');
      if (!VALID_MECHANISMS.has(mechanism)) {
        return jsonNoStore({ error: 'Mekanisme program tidak valid.' }, 400);
      }

      const todayWib = getTodayWibDate();
      const startDate = String(body.startDate || todayWib);
      const endDate = String(body.endDate || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10));
      if (!DATE_REGEX.test(startDate) || !DATE_REGEX.test(endDate)) {
        return jsonNoStore({ error: 'Format tanggal mulai/berakhir tidak valid (YYYY-MM-DD).' }, 400);
      }
      if (endDate < startDate) {
        return jsonNoStore({ error: 'Tanggal berakhir tidak boleh lebih awal dari tanggal mulai.' }, 400);
      }

      const { error: insErr } = await db5.from('koperasi_voucher_programs').insert({
        name: name.slice(0, 150),
        mechanism,
        event_trigger: body.eventTrigger ? String(body.eventTrigger).slice(0, 100) : null,
        voucher_type: body.voucherType === 'DISKON_ANGSURAN' ? 'DISKON_ANGSURAN' : 'DISKON',
        voucher_value: Math.max(1000, Math.round(Number(body.voucherValue || 5000))),
        validity_days: Math.min(3650, Math.max(1, Math.round(Number(body.validityDays || 30)))),
        min_purchase: Math.max(0, Math.round(Number(body.minPurchase || 0))),
        quota_total: Math.max(0, Math.round(Number(body.quotaTotal || 100))),
        start_date: startDate,
        end_date: endDate,
        terms_text: String(body.termsText || '').trim().slice(0, 500),
        status: 'Draft',
        created_by: session.userId,
      });

      if (insErr) {
        return jsonNoStore({ error: 'Gagal menyimpan program promo baru.' }, 500);
      }
      return jsonNoStore({ ok: true, message: 'Program promo voucher berhasil dibuat (Draft).' });
    }

    if (action === 'SET_PROGRAM_STATUS') {
      const id = String(body.id || '').trim();
      const status = String(body.status || 'Aktif');
      if (!UUID_REGEX.test(id)) {
        return jsonNoStore({ error: 'ID program tidak valid.' }, 400);
      }
      if (!VALID_PROGRAM_STATUSES.has(status)) {
        return jsonNoStore({ error: 'Status program tidak valid.' }, 400);
      }
      const { error } = await db5
        .from('koperasi_voucher_programs')
        .update({ status, updated_at: nowIso })
        .eq('id', id);
      if (error) {
        return jsonNoStore({ error: 'Gagal memperbarui status program.' }, 500);
      }
      return jsonNoStore({ ok: true, message: `Status program diubah menjadi ${status}.` });
    }

    if (action === 'DISTRIBUTE_PROGRAM') {
      const id = String(body.id || '').trim();
      if (!UUID_REGEX.test(id)) {
        return jsonNoStore({ error: 'ID program tidak valid.' }, 400);
      }
      const { data: prog, error: progErr } = await db5
        .from('koperasi_voucher_programs')
        .select('*')
        .eq('id', id)
        .maybeSingle();
      if (progErr) return jsonNoStore({ error: 'Gagal memeriksa data program.' }, 500);
      if (!prog) return jsonNoStore({ error: 'Program tidak ditemukan.' }, 404);
      if (prog.status !== 'Aktif' || prog.mechanism !== 'DISTRIBUSI_LANGSUNG') {
        return jsonNoStore(
          { error: 'Distribusi massal hanya dapat dilakukan pada program Distribusi Langsung yang Aktif.' },
          400
        );
      }

      const { data: activeMembers, error: memErr } = await db5
        .from('koperasi_members')
        .select('id')
        .eq('status', 'Aktif')
        .is('deleted_at', null)
        .limit(1000);
      if (memErr) return jsonNoStore({ error: 'Gagal memuat daftar anggota aktif.' }, 500);

      // Avoid duplicating vouchers for members who already received this program
      const { data: alreadyIssued } = await db5
        .from('koperasi_vouchers')
        .select('member_id')
        .eq('program_id', prog.id)
        .not('member_id', 'is', null);
      const issuedMemberIds = new Set((alreadyIssued || []).map((v) => String(v.member_id)));

      let eligibleMembers = (activeMembers || []).filter((m) => !issuedMemberIds.has(String(m.id)));
      const currentIssued = Number(prog.issued_count || 0);
      const quotaTotal = Number(prog.quota_total || 0);
      if (quotaTotal > 0) {
        const remainingQuota = Math.max(0, quotaTotal - currentIssued);
        if (remainingQuota === 0) {
          return jsonNoStore({ error: 'Kuota program promo ini sudah habis.' }, 400);
        }
        eligibleMembers = eligibleMembers.slice(0, remainingQuota);
      }

      if (eligibleMembers.length === 0) {
        return jsonNoStore({
          ok: true,
          issued: 0,
          message: 'Seluruh anggota aktif sudah menerima voucher program ini.',
        });
      }

      const expiresAt = new Date(
        Date.now() + Math.max(1, Number(prog.validity_days || 30)) * 86400000
      ).toISOString();
      const rows = eligibleMembers.map((m) => ({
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

      const { error: insErr } = await db5.from('koperasi_vouchers').insert(rows);
      if (insErr) {
        return jsonNoStore({ error: 'Gagal mendistribusikan voucher massal.' }, 500);
      }
      await db5
        .from('koperasi_voucher_programs')
        .update({ issued_count: currentIssued + rows.length, updated_at: nowIso })
        .eq('id', prog.id);

      return jsonNoStore({
        ok: true,
        issued: rows.length,
        message: `${rows.length} voucher berhasil didistribusikan ke anggota aktif.`,
      });
    }

    return jsonNoStore({ error: 'Aksi tidak dikenali.' }, 400);
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memproses permintaan promo/voucher.' }, 500);
  }
}
