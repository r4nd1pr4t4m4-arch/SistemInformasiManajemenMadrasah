import { NextResponse } from 'next/server';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession();
    if (errorResponse) return errorResponse;

    const body = (await request.json().catch(() => null)) as { id?: string; markAll?: boolean } | null;
    if (!body || (!body.markAll && typeof body.id !== 'string')) {
      return NextResponse.json(
        { error: 'Parameter notifikasi tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const db5 = createKoperasiSupabaseAdminClient();

    if (body.markAll) {
      const { error } = await db5
        .from('koperasi_notifications')
        .update({ is_read: true })
        .eq('member_id', session.memberId)
        .eq('is_read', false);
      if (error) {
        return NextResponse.json(
          { error: 'Gagal menandai semua notifikasi sebagai dibaca.' },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }
      return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
    }

    const notifId = body.id?.trim() ?? '';
    if (!UUID_REGEX.test(notifId)) {
      return NextResponse.json(
        { error: 'ID notifikasi tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { error } = await db5
      .from('koperasi_notifications')
      .update({ is_read: true })
      .eq('id', notifId)
      .eq('member_id', session.memberId);

    if (error) {
      return NextResponse.json(
        { error: 'Gagal memperbarui status notifikasi.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
  } catch (err) {
    console.error('[koperasi/notifications POST] error:', err);
    return NextResponse.json(
      { error: 'Terjadi kesalahan saat memproses notifikasi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
