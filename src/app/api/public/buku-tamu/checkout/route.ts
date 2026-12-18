import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { logBukuTamuAudit } from '@/lib/layanan/buku-tamu-helpers';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

export async function POST(request: NextRequest) {
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Layanan Publik belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-buku-tamu-checkout', {
    ttlSeconds: 60,
    maxRequests: 25,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  let body: { code?: string };
  try {
    body = (await request.json()) as { code?: string };
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const code = String(body.code || '')
    .trim()
    .toUpperCase();
  if (!/^BT-\d{6}-[A-Z0-9]{4,8}$/.test(code)) {
    return NextResponse.json({ error: 'Format kode kunjungan tidak valid.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  const { data: existing, error: findErr } = await db
    .from('buku_tamu_visits')
    .select('id, visit_code, guest_name, status')
    .eq('visit_code', code)
    .maybeSingle();

  if (findErr) {
    const resolved = resolveLayananDbError(findErr, 'Gagal memproses check-out.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }
  if (!existing) {
    return NextResponse.json({ error: 'Kode kunjungan tidak ditemukan.' }, { status: 404 });
  }
  if (existing.status !== 'SEDANG_BERKUNJUNG') {
    return NextResponse.json(
      {
        error:
          existing.status === 'SELESAI'
            ? 'Kunjungan ini sudah berstatus Selesai (Check-Out).'
            : 'Check-Out mandiri hanya dapat dilakukan setelah kunjungan diverifikasi oleh Guru Piket.',
      },
      { status: 400 }
    );
  }

  const nowIso = new Date().toISOString();
  const { data: updatedRow, error: updErr } = await db
    .from('buku_tamu_visits')
    .update({
      status: 'SELESAI',
      checked_out_at: nowIso,
      checked_out_by_type: 'TAMU',
      checked_out_by_name: existing.guest_name,
      updated_at: nowIso,
    })
    .eq('id', existing.id)
    .eq('status', 'SEDANG_BERKUNJUNG')
    .select('id')
    .maybeSingle();

  if (updErr) {
    const resolved = resolveLayananDbError(updErr, 'Gagal menyimpan status Check-Out.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }
  if (!updatedRow) {
    return NextResponse.json(
      { error: 'Kunjungan ini sudah berstatus Selesai (Check-Out).' },
      { status: 409 }
    );
  }

  await logBukuTamuAudit({
    visitId: existing.id,
    visitCodeSnapshot: existing.visit_code,
    action: 'CHECKOUT_SELF',
    actorName: existing.guest_name,
  });

  return NextResponse.json({
    ok: true,
    status: 'SELESAI',
    checked_out_at: nowIso,
  });
}
