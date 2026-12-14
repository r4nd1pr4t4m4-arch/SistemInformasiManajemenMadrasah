import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { toKoperasiMediaProxyUrl } from '@/lib/storage/koperasi-r2';

const ToggleWishlistSchema = z.object({
  productId: z.string().uuid('ID produk tidak valid.'),
});

function jsonNoStore(body: unknown, init?: { status?: number }) {
  const res = NextResponse.json(body, init);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

export async function GET() {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  try {
    const db5 = createKoperasiSupabaseAdminClient();
    const { data: rows } = await db5
      .from('koperasi_wishlists')
      .select('product_id, created_at')
      .eq('member_id', session.memberId)
      .order('created_at', { ascending: false });

    const productIds = (rows || []).map((r) => String(r.product_id));
    if (productIds.length === 0) {
      return jsonNoStore({ items: [] });
    }

    const [{ data: products }, { data: categories }] = await Promise.all([
      db5.from('koperasi_products').select('*').in('id', productIds).eq('is_active', true),
      db5.from('koperasi_categories').select('id, name'),
    ]);

    const catMap = new Map((categories || []).map((c) => [String(c.id), String(c.name)]));
    const orderMap = new Map(productIds.map((pid, idx) => [pid, idx]));

    const items = (products || [])
      .map((p) => ({
        ...p,
        category_name: p.category_id ? catMap.get(String(p.category_id)) || 'Lainnya' : 'Lainnya',
        image_url: p.image_key ? toKoperasiMediaProxyUrl(String(p.image_key)) : '',
      }))
      .sort((a, b) => (orderMap.get(String(a.id)) ?? 9999) - (orderMap.get(String(b.id)) ?? 9999));

    return jsonNoStore({ items });
  } catch (err) {
    console.error('[koperasi/wishlist GET] error:', err);
    return jsonNoStore({ error: 'Gagal memuat daftar wishlist.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  const body = await request.json().catch(() => null);
  const parsed = ToggleWishlistSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore({ error: 'ID produk tidak valid.' }, { status: 400 });
  }

  try {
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
      return jsonNoStore({ ok: true, wishlisted: false, message: 'Dihapus dari Wishlist.' });
    }

    // Pastikan produk valid dan aktif sebelum disimpan ke wishlist
    const { data: prod } = await db5
      .from('koperasi_products')
      .select('id')
      .eq('id', parsed.data.productId)
      .eq('is_active', true)
      .maybeSingle();

    if (!prod) {
      return jsonNoStore({ error: 'Produk tidak ditemukan atau sudah nonaktif.' }, { status: 404 });
    }

    const { error: insertErr } = await db5.from('koperasi_wishlists').insert({
      member_id: session.memberId,
      product_id: parsed.data.productId,
    });
    if (insertErr) {
      return jsonNoStore({ error: 'Gagal menyimpan produk ke Wishlist.' }, { status: 500 });
    }

    return jsonNoStore({ ok: true, wishlisted: true, message: 'Disimpan ke Wishlist.' });
  } catch (err) {
    console.error('[koperasi/wishlist POST] error:', err);
    return jsonNoStore({ error: 'Gagal memperbarui Wishlist.' }, { status: 500 });
  }
}
