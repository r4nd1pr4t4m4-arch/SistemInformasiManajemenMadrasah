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

  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-buku-tamu-feedback', {
    ttlSeconds: 60,
    maxRequests: 20,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  let body: {
    code?: string;
    rating?: number;
    feedbackText?: string;
    isAnonymous?: boolean;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const code = String(body.code || '')
    .trim()
    .toUpperCase();
  const rating = Number(body.rating);
  const feedbackText = String(body.feedbackText || '').trim().slice(0, 500);
  const isAnonymous = Boolean(body.isAnonymous);

  if (!/^BT-\d{6}-[A-Z0-9]{4,8}$/.test(code)) {
    return NextResponse.json({ error: 'Format kode kunjungan tidak valid.' }, { status: 400 });
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return NextResponse.json({ error: 'Rating kepuasan harus bernilai 1 sampai 5.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  const { data: existing, error: findErr } = await db
    .from('buku_tamu_visits')
    .select('id, visit_code, guest_name, status, rating')
    .eq('visit_code', code)
    .maybeSingle();

  if (findErr) {
    const resolved = resolveLayananDbError(findErr, 'Gagal memproses ulasan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }
  if (!existing) {
    return NextResponse.json({ error: 'Kode kunjungan tidak ditemukan.' }, { status: 404 });
  }
  if (existing.status !== 'SELESAI') {
    return NextResponse.json(
      { error: 'Rating & kesan/pesan hanya dapat diisi setelah kunjungan berstatus Selesai.' },
      { status: 400 }
    );
  }
  if (existing.rating !== null) {
    return NextResponse.json(
      { error: 'Rating & kesan/pesan untuk kode kunjungan ini sudah pernah dikirim sebelumnya.' },
      { status: 409 }
    );
  }

  const nowIso = new Date().toISOString();
  const { data: updatedRow, error: updErr } = await db
    .from('buku_tamu_visits')
    .update({
      rating,
      feedback_text: feedbackText || null,
      feedback_is_anonymous: isAnonymous,
      feedback_submitted_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', existing.id)
    .eq('status', 'SELESAI')
    .is('rating', null)
    .select('id')
    .maybeSingle();

  if (updErr) {
    const resolved = resolveLayananDbError(updErr, 'Gagal menyimpan rating & kesan/pesan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }
  if (!updatedRow) {
    return NextResponse.json(
      { error: 'Rating & kesan/pesan untuk kode kunjungan ini sudah pernah dikirim sebelumnya.' },
      { status: 409 }
    );
  }

  await logBukuTamuAudit({
    visitId: existing.id,
    visitCodeSnapshot: existing.visit_code,
    action: 'FEEDBACK_SUBMIT',
    actorName: isAnonymous ? 'Tamu Anonim' : existing.guest_name,
    details: { rating, isAnonymous },
  });

  return NextResponse.json({ ok: true, rating, feedback_submitted_at: nowIso });
}
