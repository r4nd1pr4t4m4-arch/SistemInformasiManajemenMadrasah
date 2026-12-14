import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import {
  deleteKoperasiR2Object,
  isKoperasiR2Configured,
  toKoperasiMediaProxyUrl,
  uploadBufferToKoperasiR2,
} from '@/lib/storage/koperasi-r2';
import { getKoperasiConfig } from '@/lib/koperasi/config';

const TenorSchema = z.object({
  months: z.number().int().min(1).max(36),
  monthly_amount: z.number().int().min(1000),
});

const SaveProductSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  sku: z.string().trim().max(40).optional(),
  name: z.string().trim().min(2, 'Nama produk minimal 2 karakter.').max(140),
  category_id: z.string().uuid().optional().nullable(),
  description: z.string().trim().max(2000).default(''),
  price: z.number().int().min(0),
  stock: z.number().int().min(0),
  image_key: z.string().trim().max(300).optional().nullable(),
  is_installment_allowed: z.boolean().default(false),
  installment_tenors: z.array(TenorSchema).max(12).default([]),
  is_active: z.boolean().default(true),
  stock_note: z.string().trim().max(200).optional(),
});

export async function GET(request: Request) {
  const { errorResponse } = await requireKoperasiApiSession('lihat_stok');
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const productIdForLogs = searchParams.get('logsFor')?.trim();
  const db5 = createKoperasiSupabaseAdminClient();

  if (productIdForLogs) {
    const { data: logs } = await db5
      .from('koperasi_stock_logs')
      .select('*')
      .eq('product_id', productIdForLogs)
      .order('created_at', { ascending: false })
      .limit(15);
    return NextResponse.json({ logs: logs || [] });
  }

  const [config, { data: categories }, { data: products }] = await Promise.all([
    getKoperasiConfig(),
    db5.from('koperasi_categories').select('*').order('sort_order', { ascending: true }),
    db5.from('koperasi_products').select('*').order('created_at', { ascending: false }),
  ]);

  const catMap = new Map((categories || []).map((c) => [String(c.id), String(c.name)]));
  const list = (products || []).map((p) => ({
    ...p,
    category_name: p.category_id ? catMap.get(String(p.category_id)) || 'Lainnya' : 'Lainnya',
    image_url: p.image_key ? toKoperasiMediaProxyUrl(String(p.image_key)) : '',
  }));

  const criticalProducts = list.filter(
    (p) => p.is_active && Number(p.stock) < config.stok_kritis_threshold
  );

  return NextResponse.json({
    categories: categories || [],
    products: list,
    criticalProducts,
    threshold: config.stok_kritis_threshold,
  });
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession('kelola_produk');
  if (errorResponse) return errorResponse;

  const contentType = request.headers.get('content-type') || '';

  // Upload gambar produk ke R2 Koperasi via multipart/form-data
  if (contentType.includes('multipart/form-data')) {
    if (!isKoperasiR2Configured()) {
      return NextResponse.json({ error: 'R2 Koperasi belum dikonfigurasi.' }, { status: 503 });
    }
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'File gambar wajib dipilih.' }, { status: 400 });
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      return NextResponse.json({ error: 'Format gambar harus JPG, PNG, atau WebP.' }, { status: 400 });
    }
    if (file.size > 5 * 1024 * 1024) {
      return NextResponse.json({ error: 'Ukuran gambar maksimal 5 MB.' }, { status: 400 });
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const uploaded = await uploadBufferToKoperasiR2({
      folder: 'koperasi-products',
      fileName: file.name,
      contentType: file.type,
      body: buffer,
    });
    return NextResponse.json({ ok: true, image_key: uploaded.objectKey, image_url: uploaded.proxyUrl });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const parsed = SaveProductSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data produk tidak valid.' },
      { status: 400 }
    );
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const data = parsed.data;
  if (
    data.image_key &&
    (!data.image_key.startsWith('koperasi-products/') || data.image_key.includes('..'))
  ) {
    return NextResponse.json({ error: 'Path gambar produk tidak valid.' }, { status: 400 });
  }
  const sku =
    data.sku && data.sku.length > 0
      ? data.sku.toUpperCase()
      : `PRD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

  if (data.id) {
    const { data: prev } = await db5
      .from('koperasi_products')
      .select('id, stock, image_key')
      .eq('id', data.id)
      .maybeSingle();

    if (!prev) {
      return NextResponse.json({ error: 'Produk tidak ditemukan.' }, { status: 404 });
    }

    const { error: updErr } = await db5
      .from('koperasi_products')
      .update({
        sku,
        name: data.name,
        category_id: data.category_id || null,
        description: data.description,
        price: data.price,
        stock: data.stock,
        image_key: data.image_key ?? prev.image_key,
        is_installment_allowed: data.is_installment_allowed,
        installment_tenors: data.is_installment_allowed ? data.installment_tenors : [],
        is_active: data.is_active,
        updated_at: new Date().toISOString(),
      })
      .eq('id', data.id);

    if (updErr) {
      return NextResponse.json({ error: 'Gagal memperbarui produk.' }, { status: 500 });
    }

    if (prev.image_key && data.image_key !== undefined && data.image_key !== prev.image_key) {
      deleteKoperasiR2Object(String(prev.image_key)).catch(() => {});
    }

    const delta = data.stock - Number(prev.stock);
    if (delta !== 0) {
      await db5.from('koperasi_stock_logs').insert({
        product_id: data.id,
        change_type: delta > 0 ? 'RESTOCK' : 'KOREKSI',
        delta,
        stock_before: Number(prev.stock),
        stock_after: data.stock,
        notes: data.stock_note || 'Perubahan stok via Edit Produk',
        actor_user_id: session.userId,
      });
    }

    return NextResponse.json({ ok: true, message: 'Produk berhasil diperbarui.' });
  }

  const { data: created, error: insErr } = await db5
    .from('koperasi_products')
    .insert({
      sku,
      name: data.name,
      category_id: data.category_id || null,
      description: data.description,
      price: data.price,
      stock: data.stock,
      image_key: data.image_key || null,
      is_installment_allowed: data.is_installment_allowed,
      installment_tenors: data.is_installment_allowed ? data.installment_tenors : [],
      is_active: data.is_active,
    })
    .select('id')
    .single();

  if (insErr || !created) {
    return NextResponse.json({ error: 'Gagal menambahkan produk (SKU mungkin sudah dipakai).' }, { status: 400 });
  }

  if (data.stock > 0) {
    await db5.from('koperasi_stock_logs').insert({
      product_id: created.id,
      change_type: 'RESTOCK',
      delta: data.stock,
      stock_before: 0,
      stock_after: data.stock,
      notes: 'Stok awal produk baru',
      actor_user_id: session.userId,
    });
  }

  return NextResponse.json({ ok: true, id: created.id, message: 'Produk baru berhasil ditambahkan.' });
}

export async function PATCH(request: Request) {
  const { errorResponse } = await requireKoperasiApiSession('kelola_produk');
  if (errorResponse) return errorResponse;

  const body = (await request.json().catch(() => null)) as { id?: string; is_active?: boolean } | null;
  if (!body?.id || typeof body.is_active !== 'boolean') {
    return NextResponse.json({ error: 'Payload toggle status produk tidak valid.' }, { status: 400 });
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { error } = await db5
    .from('koperasi_products')
    .update({ is_active: body.is_active, updated_at: new Date().toISOString() })
    .eq('id', body.id);

  if (error) {
    return NextResponse.json({ error: 'Gagal mengubah status produk.' }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    message: body.is_active ? 'Produk diaktifkan.' : 'Produk dinonaktifkan.',
  });
}
