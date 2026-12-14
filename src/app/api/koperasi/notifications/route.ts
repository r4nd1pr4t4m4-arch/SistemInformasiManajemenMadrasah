import { NextResponse } from 'next/server';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const body = (await request.json().catch(() => null)) as { id?: string; markAll?: boolean } | null;
  const db5 = createKoperasiSupabaseAdminClient();

  if (body?.markAll) {
    await db5
      .from('koperasi_notifications')
      .update({ is_read: true })
      .eq('member_id', session.memberId)
      .eq('is_read', false);
    return NextResponse.json({ ok: true });
  }

  if (body?.id) {
    await db5
      .from('koperasi_notifications')
      .update({ is_read: true })
      .eq('id', body.id)
      .eq('member_id', session.memberId);
  }

  return NextResponse.json({ ok: true });
}
