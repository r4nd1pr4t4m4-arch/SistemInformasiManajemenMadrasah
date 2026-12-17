import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

export async function GET(request: NextRequest) {
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Layanan Publik belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-buku-tamu-status', {
    ttlSeconds: 60,
    maxRequests: 40,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  const code = String(request.nextUrl.searchParams.get('code') || '')
    .trim()
    .toUpperCase();

  if (!/^BT-\d{6}-[A-Z0-9]{4,8}$/.test(code)) {
    return NextResponse.json(
      { error: 'Format kode kunjungan tidak valid (contoh: BT-261217-K7M4).' },
      { status: 400 }
    );
  }

  const db = createLayananSupabaseAdminClient();
  // Privasi: No. HP & signature_r2_key TIDAK dikembalikan ke publik
  const { data, error } = await db
    .from('buku_tamu_visits')
    .select(
      'id, visit_code, visit_date, visit_type, guest_name, institution_name, total_guests, category_name_snapshot, unit_name_snapshot, target_gtk_name_snapshot, purpose, status, submitted_at, verified_at, verified_by_name, rejection_reason, checked_out_at, checked_out_by_type, rating, feedback_text, feedback_is_anonymous, feedback_submitted_at'
    )
    .eq('visit_code', code)
    .maybeSingle();

  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal memeriksa status kunjungan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  if (!data) {
    return NextResponse.json(
      { error: 'Kode kunjungan tidak ditemukan. Pastikan kode sudah benar.' },
      { status: 404 }
    );
  }

  return NextResponse.json({
    ok: true,
    visit: {
      ...data,
      canSelfCheckout: data.status === 'SEDANG_BERKUNJUNG',
      canSubmitFeedback: data.status === 'SELESAI' && data.rating === null,
    },
  });
}
