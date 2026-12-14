import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { createKoperasiSupabaseAdminClient, isKoperasiSupabaseConfigured } from '@/lib/supabase/koperasi-admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { getCurrentKoperasiSession } from '@/lib/koperasi/session';
import { toKoperasiMediaProxyUrl } from '@/lib/storage/koperasi-r2';
import { normalizeProductImageKeys } from '@/lib/koperasi/media-utils';

function jsonNoStore(body: unknown, init?: { status?: number }) {
  const res = NextResponse.json(body, init);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const isApi = searchParams.get('api') === 'true';
  const apiKey = searchParams.get('key')?.trim() || '';
  const resource = searchParams.get('resource')?.trim() || '';

  const config = await getKoperasiConfig();

  // REST API Publik: GET /api/koperasi/public?api=true&key=<API_KEY>&resource=produk|kategori
  if (isApi) {
    const keyBuf = Buffer.from(apiKey, 'utf8');
    const cfgBuf = Buffer.from(config.api_key_publik || '', 'utf8');
    const isValidKey =
      Boolean(config.api_key_publik) &&
      keyBuf.length === cfgBuf.length &&
      crypto.timingSafeEqual(keyBuf, cfgBuf);
    if (!isValidKey) {
      return NextResponse.json({ success: false, error: 'API key tidak valid.' }, { status: 401 });
    }
    if (!isKoperasiSupabaseConfigured()) {
      return NextResponse.json({ success: false, error: 'DB Koperasi belum dikonfigurasi.' }, { status: 503 });
    }
    const db5 = createKoperasiSupabaseAdminClient();
    if (resource === 'kategori') {
      const { data } = await db5
        .from('koperasi_categories')
        .select('id, name, slug, sort_order')
        .eq('is_active', true)
        .order('sort_order', { ascending: true });
      return NextResponse.json({
        success: true,
        data: data || [],
        total: (data || []).length,
        timestamp: new Date().toISOString(),
      });
    }
    if (resource === 'produk') {
      const prodRes = await db5
        .from('koperasi_products')
        .select('id, sku, name, category_id, description, price, stock, image_key, image_keys, is_installment_allowed, installment_tenors')
        .eq('is_active', true)
        .order('name', { ascending: true });
      let prodRows: Record<string, unknown>[] = (prodRes.data || []) as unknown as Record<string, unknown>[];
      if (prodRes.error) {
        const fallbackRes = await db5
          .from('koperasi_products')
          .select('id, sku, name, category_id, description, price, stock, image_key, is_installment_allowed, installment_tenors')
          .eq('is_active', true)
          .order('name', { ascending: true });
        prodRows = (fallbackRes.data || []).map((row) => ({
          ...(row as unknown as Record<string, unknown>),
          image_keys: null,
        }));
      }
      const formatted = prodRows.map((p) => {
        const imageKeys = normalizeProductImageKeys(
          p.image_keys,
          p.image_key ? String(p.image_key) : null
        );
        const imageUrls = imageKeys.map((k) => toKoperasiMediaProxyUrl(k)).filter(Boolean);
        return {
          ...p,
          image_key: imageKeys[0] ?? null,
          image_keys: imageKeys,
          image_url: imageUrls[0] || '',
          image_urls: imageUrls,
        };
      });
      return NextResponse.json({
        success: true,
        data: formatted,
        total: formatted.length,
        timestamp: new Date().toISOString(),
      });
    }
    return NextResponse.json(
      { success: false, error: 'Parameter resource harus produk atau kategori.' },
      { status: 400 }
    );
  }

  // Data Landing Publik
  const session = await getCurrentKoperasiSession();

  const publicConfig = {
    nama_koperasi: config.nama_koperasi,
    tagline: config.tagline,
    deskripsi: config.deskripsi,
    alamat: config.alamat,
    no_wa: config.no_wa,
    email_koperasi: config.email_koperasi,
    jam_operasional: config.jam_operasional,
    tahun_berdiri: config.tahun_berdiri,
    jumlah_anggota_display: config.jumlah_anggota_display,
    logo_url: config.logo_url,
    stok_kritis_threshold: config.stok_kritis_threshold,
  };

  if (!isKoperasiSupabaseConfigured()) {
    return jsonNoStore({
      db5Configured: false,
      config: publicConfig,
      sessionUser: session ? { userId: session.userId, fullName: session.fullName, isStaff: session.isStaff } : null,
      stats: { totalAnggota: 0, totalProduk: 0, tahunBerdiri: config.tahun_berdiri },
      announcements: [],
      categories: [],
      products: [],
    });
  }

  try {
    const db5 = createKoperasiSupabaseAdminClient();
    const nowIso = new Date().toISOString();

    const [
      { count: activeMembersCount },
      { data: categories },
      { data: products },
      { data: announcements },
      { data: wishlists },
    ] = await Promise.all([
      db5
        .from('koperasi_members')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Aktif')
        .is('deleted_at', null),
      db5
        .from('koperasi_categories')
        .select('id, name, slug, sort_order')
        .eq('is_active', true)
        .order('sort_order', { ascending: true }),
      db5
        .from('koperasi_products')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: false }),
      db5
        .from('koperasi_announcements')
        .select('id, title, content, priority, audience, expires_at, created_at')
        .eq('is_active', true)
        .eq('audience', 'SEMUA')
        .or(`expires_at.is.null,expires_at.gte.${nowIso}`)
        .order('created_at', { ascending: false })
        .limit(10),
      db5.from('koperasi_wishlists').select('product_id, member_id'),
    ]);

    const catMap = new Map((categories || []).map((c) => [String(c.id), String(c.name)]));
    const wishCountMap = new Map<string, number>();
    const myWishSet = new Set<string>();
    for (const w of wishlists || []) {
      const pid = String(w.product_id);
      wishCountMap.set(pid, (wishCountMap.get(pid) || 0) + 1);
      if (session && String(w.member_id) === session.memberId) {
        myWishSet.add(pid);
      }
    }

    const priorityRank: Record<string, number> = { MENDESAK: 0, PENTING: 1, BIASA: 2 };
    const sortedAnnouncements = (announcements || [])
      .sort((a, b) => (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9))
      .slice(0, 3);

    const formattedProducts = (products || []).map((p) => {
      const imageKeys = normalizeProductImageKeys(
        (p as Record<string, unknown>).image_keys,
        p.image_key ? String(p.image_key) : null
      );
      const imageUrls = imageKeys.map((k) => toKoperasiMediaProxyUrl(k)).filter(Boolean);
      return {
        id: String(p.id),
        sku: String(p.sku),
        name: String(p.name),
        category_id: p.category_id ? String(p.category_id) : null,
        category_name: p.category_id ? catMap.get(String(p.category_id)) || 'Lainnya' : 'Lainnya',
        description: String(p.description || ''),
        price: Number(p.price || 0),
        stock: Number(p.stock || 0),
        image_key: imageKeys[0] ?? null,
        image_keys: imageKeys,
        image_url: imageUrls[0] || '',
        image_urls: imageUrls,
        is_installment_allowed: Boolean(p.is_installment_allowed),
        installment_tenors: Array.isArray(p.installment_tenors) ? p.installment_tenors : [],
        is_active: Boolean(p.is_active),
        wishlist_count: wishCountMap.get(String(p.id)) || 0,
        is_wishlisted: myWishSet.has(String(p.id)),
        created_at: String(p.created_at),
        updated_at: String(p.updated_at),
      };
    });

    return jsonNoStore({
      db5Configured: true,
      dbError: false,
      config: publicConfig,
      sessionUser: session ? { userId: session.userId, fullName: session.fullName, isStaff: session.isStaff } : null,
      stats: {
        totalAnggota:
          config.jumlah_anggota_display && Number(config.jumlah_anggota_display) > 0
            ? Number(config.jumlah_anggota_display)
            : activeMembersCount || 0,
        totalProduk: formattedProducts.length,
        tahunBerdiri: config.tahun_berdiri,
      },
      announcements: sortedAnnouncements,
      categories: categories || [],
      products: formattedProducts,
    });
  } catch (err) {
    console.error('[koperasi/public] error:', err);
    return jsonNoStore({
      db5Configured: true,
      dbError: true,
      config: publicConfig,
      sessionUser: session ? { userId: session.userId, fullName: session.fullName, isStaff: session.isStaff } : null,
      stats: { totalAnggota: 0, totalProduk: 0, tahunBerdiri: config.tahun_berdiri },
      announcements: [],
      categories: [],
      products: [],
    });
  }
}
