import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { toKoperasiMediaProxyUrl } from '@/lib/storage/koperasi-r2';

const ToggleWishlistSchema = z.object({
  productId: z.string().uuid('ID produk tidak valid.'),
});

export async function GET() {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: rows } = await db5
    .from('koperasi_wishlists')
    .select('product_id, created_at')
    .eq('member_id', session.memberId)
    .order('created_at', { ascending: false });

  const productIds = (rows || []).map((r) => String(r.product_id));
  if (productIds.length === 0) {
    return NextResponse.json({ items: [] });
  }

  const [{ data: products }, { data: categories }] = await Promise.all([
    db5.from('koperasi_products').select('*').in('id', productIds).eq('is_active', true),
    db5.from('koperasi_categories').select('id, name'),
  ]);

  const catMap = new Map((categories || []).map((c) => [String(c.id), String(c.name)]));
  const items = (products || []).map((p) => ({
    ...p,
    category_name: p.category_id ? catMap.get(String(p.category_id)) || 'Lainnya' : 'Lainnya',
    image_url: p.image_key ? toKoperasiMediaProxyUrl(String(p.image_key)) : '',
  }));

  return NextResponse.json({ items });
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = ToggleWishlistSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'ID produk tidak valid.' }, { status: 400 });
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: existing } = await db5
    .from('koperasi_wishlists')
    .select('product_id')
    .eq('member_id', session.memberId)
    .eq('product_id', parsed.data.productId)
    .maybeSingle();

  if (existing) {
    await db5
      .from('koperasi_wishlists')
      .delete()
      .eq('member_id', session.memberId)
      .eq('product_id', parsed.data.productId);
    return NextResponse.json({ ok: true, wishlisted: false, message: 'Dihapus dari Wishlist.' });
  }

  await db5.from('koperasi_wishlists').insert({
    member_id: session.memberId,
    product_id: parsed.data.productId,
  });
  return NextResponse.json({ ok: true, wishlisted: true, message: 'Disimpan ke Wishlist.' });
}
