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
import {
  MAX_KOPERASI_PRODUCT_IMAGES,
  normalizeProductImageKeys,
} from '@/lib/koperasi/media-utils';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
  image_keys: z.array(z.string().trim().max(300)).max(MAX_KOPERASI_PRODUCT_IMAGES).optional(),
  is_installment_allowed: z.boolean().default(false),
  installment_tenors: z.array(TenorSchema).max(12).default([]),
  is_active: z.boolean().default(true),
  stock_note: z.string().trim().max(200).optional(),
});

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private' },
  });
}

export async function GET(request: Request) {
  try {
    const { errorResponse } = await requireKoperasiApiSession('lihat_stok');
    if (errorResponse) return errorResponse;

    const { searchParams } = new URL(request.url);
    const productIdForLogs = searchParams.get('logsFor')?.trim();
    const db5 = createKoperasiSupabaseAdminClient();

    if (productIdForLogs) {
      if (!UUID_REGEX.test(productIdForLogs)) {
        return jsonNoStore({ error: 'ID produk untuk riwayat stok tidak valid.' }, 400);
      }
      const { data: logs, error: logErr } = await db5
        .from('koperasi_stock_logs')
        .select('*')
        .eq('product_id', productIdForLogs)
        .order('created_at', { ascending: false })
        .limit(20);
      if (logErr) {
        return jsonNoStore({ error: 'Gagal memuat riwayat stok produk.' }, 500);
      }
      return jsonNoStore({ logs: logs || [] });
    }

    const [config, catRes, prodRes] = await Promise.all([
      getKoperasiConfig(),
      db5.from('koperasi_categories').select('*').order('sort_order', { ascending: true }),
      db5.from('koperasi_products').select('*').order('created_at', { ascending: false }),
    ]);

    if (catRes.error || prodRes.error) {
      return jsonNoStore({ error: 'Gagal memuat katalog produk koperasi.' }, 500);
    }

    const categories = catRes.data || [];
    const products = prodRes.data || [];
    const catMap = new Map(categories.map((c) => [String(c.id), String(c.name)]));
    const list = products.map((p) => {
      const imageKeys = normalizeProductImageKeys(
        (p as Record<string, unknown>).image_keys,
        p.image_key ? String(p.image_key) : null
      );
      const imageUrls = imageKeys.map((k) => toKoperasiMediaProxyUrl(k)).filter(Boolean);
      return {
        ...p,
        category_name: p.category_id ? catMap.get(String(p.category_id)) || 'Lainnya' : 'Lainnya',
        image_key: imageKeys[0] ?? null,
        image_keys: imageKeys,
        image_url: imageUrls[0] || '',
        image_urls: imageUrls,
      };
    });

    const criticalProducts = list.filter(
      (p) => p.is_active && Number(p.stock) < config.stok_kritis_threshold
    );

    return jsonNoStore({
      categories,
      products: list,
      criticalProducts,
      threshold: config.stok_kritis_threshold,
    });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memuat data produk.' }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession('kelola_produk');
    if (errorResponse) return errorResponse;

    const contentType = request.headers.get('content-type') || '';

    // Upload gambar produk ke R2 Koperasi via multipart/form-data
    if (contentType.includes('multipart/form-data')) {
      if (!isKoperasiR2Configured()) {
        return jsonNoStore({ error: 'R2 Koperasi belum dikonfigurasi.' }, 503);
      }
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return jsonNoStore({ error: 'File gambar wajib dipilih.' }, 400);
      }
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        return jsonNoStore({ error: 'Format gambar harus JPG, PNG, atau WebP.' }, 400);
      }
      if (file.size > 5 * 1024 * 1024) {
        return jsonNoStore({ error: 'Ukuran gambar maksimal 5 MB.' }, 400);
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const uploaded = await uploadBufferToKoperasiR2({
        folder: 'koperasi-products',
        fileName: file.name,
        contentType: file.type,
        body: buffer,
      });
      return jsonNoStore({ ok: true, image_key: uploaded.objectKey, image_url: uploaded.proxyUrl });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonNoStore({ error: 'Payload tidak valid.' }, 400);
    }

    const parsed = SaveProductSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        { error: parsed.error.issues[0]?.message || 'Data produk tidak valid.' },
        400
      );
    }

    const db5 = createKoperasiSupabaseAdminClient();
    const data = parsed.data;
    if (data.is_installment_allowed && data.installment_tenors.length === 0) {
      return jsonNoStore(
        { error: 'Tambahkan minimal 1 pilihan tenor jika cicilan 0% diaktifkan.' },
        400
      );
    }

    const hasExplicitImageKeys = Array.isArray(data.image_keys);
    const normalizedInputKeys = hasExplicitImageKeys
      ? normalizeProductImageKeys(data.image_keys, null)
      : data.image_key
        ? normalizeProductImageKeys([data.image_key], null)
        : [];

    for (const k of normalizedInputKeys) {
      if (!k.startsWith('koperasi-products/') || k.includes('..')) {
        return jsonNoStore({ error: 'Path gambar produk tidak valid.' }, 400);
      }
    }

    const sku =
      data.sku && data.sku.length > 0
        ? data.sku.toUpperCase()
        : `PRD-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const isMissingImageKeysCol = (err: { code?: string; message?: string } | null | undefined) =>
      Boolean(
        err &&
          (err.code === '42703' ||
            err.code === 'PGRST204' ||
            String(err.message || '').toLowerCase().includes('image_keys'))
      );

    if (data.id) {
      let prevRes = await db5
        .from('koperasi_products')
        .select('id, stock, image_key, image_keys')
        .eq('id', data.id)
        .maybeSingle();

      if (isMissingImageKeysCol(prevRes.error)) {
        const fallbackPrev = await db5
          .from('koperasi_products')
          .select('id, stock, image_key')
          .eq('id', data.id)
          .maybeSingle();
        prevRes = {
          ...fallbackPrev,
          data: fallbackPrev.data ? { ...fallbackPrev.data, image_keys: null } : null,
        } as typeof prevRes;
      }

      const { data: prev, error: prevErr } = prevRes;
      if (prevErr) {
        return jsonNoStore({ error: 'Gagal memeriksa data produk.' }, 500);
      }
      if (!prev) {
        return jsonNoStore({ error: 'Produk tidak ditemukan.' }, 404);
      }

      const prevKeys = normalizeProductImageKeys(
        (prev as Record<string, unknown>).image_keys,
        prev.image_key ? String(prev.image_key) : null
      );
      const nextImageKeys = hasExplicitImageKeys
        ? normalizedInputKeys
        : normalizedInputKeys.length > 0
          ? normalizedInputKeys
          : prevKeys;
      const nextPrimaryKey = nextImageKeys[0] ?? null;

      const baseUpdatePayload = {
        sku,
        name: data.name,
        category_id: data.category_id || null,
        description: data.description,
        price: data.price,
        stock: data.stock,
        image_key: nextPrimaryKey,
        is_installment_allowed: data.is_installment_allowed,
        installment_tenors: data.is_installment_allowed ? data.installment_tenors : [],
        is_active: data.is_active,
        updated_at: new Date().toISOString(),
      };

      let { error: updErr } = await db5
        .from('koperasi_products')
        .update({ ...baseUpdatePayload, image_keys: nextImageKeys })
        .eq('id', data.id);

      if (isMissingImageKeysCol(updErr)) {
        const retry = await db5
          .from('koperasi_products')
          .update(baseUpdatePayload)
          .eq('id', data.id);
        updErr = retry.error;
      }

      if (updErr) {
        return jsonNoStore(
          { error: 'Gagal memperbarui produk (SKU mungkin sudah dipakai produk lain).' },
          400
        );
      }

      // Hapus objek R2 lama yang tidak lagi dipakai oleh produk ini
      const nextKeySet = new Set(nextImageKeys);
      for (const oldKey of prevKeys) {
        if (oldKey && !nextKeySet.has(oldKey)) {
          deleteKoperasiR2Object(oldKey).catch(() => {});
        }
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

      return jsonNoStore({ ok: true, message: 'Produk berhasil diperbarui.' });
    }

    const baseInsertPayload = {
      sku,
      name: data.name,
      category_id: data.category_id || null,
      description: data.description,
      price: data.price,
      stock: data.stock,
      image_key: normalizedInputKeys[0] ?? null,
      is_installment_allowed: data.is_installment_allowed,
      installment_tenors: data.is_installment_allowed ? data.installment_tenors : [],
      is_active: data.is_active,
    };

    let insertRes = await db5
      .from('koperasi_products')
      .insert({ ...baseInsertPayload, image_keys: normalizedInputKeys })
      .select('id')
      .single();

    if (isMissingImageKeysCol(insertRes.error)) {
      insertRes = await db5
        .from('koperasi_products')
        .insert(baseInsertPayload)
        .select('id')
        .single();
    }

    const { data: created, error: insErr } = insertRes;

    if (insErr || !created) {
      return jsonNoStore(
        { error: 'Gagal menambahkan produk (SKU mungkin sudah dipakai).' },
        400
      );
    }

    if (data.stock > 0) {
      await db5.from('koperasi_stock_logs').insert({
        product_id: created.id,
        change_type: 'RESTOCK',
        delta: data.stock,
        stock_before: 0,
        stock_after: data.stock,
        notes: data.stock_note || 'Stok awal produk baru',
        actor_user_id: session.userId,
      });
    }

    return jsonNoStore({ ok: true, id: created.id, message: 'Produk baru berhasil ditambahkan.' });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat menyimpan produk.' }, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const { errorResponse } = await requireKoperasiApiSession('kelola_produk');
    if (errorResponse) return errorResponse;

    const body = (await request.json().catch(() => null)) as { id?: string; is_active?: boolean } | null;
    if (!body?.id || !UUID_REGEX.test(body.id) || typeof body.is_active !== 'boolean') {
      return jsonNoStore({ error: 'Payload toggle status produk tidak valid.' }, 400);
    }

    const db5 = createKoperasiSupabaseAdminClient();
    const { error } = await db5
      .from('koperasi_products')
      .update({ is_active: body.is_active, updated_at: new Date().toISOString() })
      .eq('id', body.id);

    if (error) {
      return jsonNoStore({ error: 'Gagal mengubah status produk.' }, 500);
    }

    return jsonNoStore({
      ok: true,
      message: body.is_active ? 'Produk diaktifkan.' : 'Produk dinonaktifkan.',
    });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat mengubah status produk.' }, 500);
  }
}
