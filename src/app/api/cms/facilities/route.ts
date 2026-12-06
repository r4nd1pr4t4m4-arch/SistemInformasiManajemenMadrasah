import { NextResponse } from 'next/server';
import { connection } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';

function isSafeFacilityImageUrl(val: string | null | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  if (!trimmed) return true;
  return (
    /^https?:\/\//i.test(trimmed) ||
    (trimmed.startsWith('/') && !trimmed.startsWith('//'))
  );
}

const FacilitySchema = z.object({
  name: z.string().trim().min(2, 'Nama sarana/prasarana minimal 2 karakter.').max(150),
  category: z.string().trim().max(100).optional().nullable(),
  quantity: z.coerce.number().int().min(1, 'Jumlah minimal 1.').max(100000),
  condition: z.enum(['BAIK', 'RUSAK_RINGAN', 'RUSAK_BERAT', 'DALAM_PERBAIKAN']).default('BAIK'),
  description: z.string().trim().max(2000).optional().nullable(),
  image_url: z
    .string()
    .trim()
    .max(2048)
    .optional()
    .nullable()
    .refine((val) => isSafeFacilityImageUrl(val), {
      message: 'URL foto harus diawali http://, https://, atau /.',
    }),
});

export async function GET() {
  await connection();
  const guard = await requireApiRoles(PERMISSIONS.CMS_SARPRAS_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from('facilities')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }

  const facilities = (data || []).map((item) => ({
    ...item,
    image_url: item.image_url ? toPublicMediaProxyUrl(item.image_url) : null,
  }));

  return NextResponse.json(
    { facilities },
    {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    }
  );
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_SARPRAS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = FacilitySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data sarana/prasarana tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('facilities')
      .insert({
        name: parsed.data.name.trim(),
        category: parsed.data.category?.trim() || 'Umum',
        quantity: parsed.data.quantity,
        condition: parsed.data.condition,
        description: parsed.data.description?.trim() || null,
        image_url: parsed.data.image_url?.trim() || null,
      })
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    return NextResponse.json({ facility: data });
  } catch {
    return NextResponse.json({ error: 'Gagal menambahkan sarana/prasarana.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_SARPRAS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const id = typeof body?.id === 'string' ? body.id.trim() : '';
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: 'ID sarana/prasarana tidak valid.' }, { status: 400 });
    }

    const parsed = FacilitySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data pembaruan tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('facilities')
      .update({
        name: parsed.data.name.trim(),
        category: parsed.data.category?.trim() || 'Umum',
        quantity: parsed.data.quantity,
        condition: parsed.data.condition,
        description: parsed.data.description?.trim() || null,
        image_url: parsed.data.image_url?.trim() || null,
      })
      .eq('id', id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    return NextResponse.json({ facility: data });
  } catch {
    return NextResponse.json({ error: 'Gagal memperbarui sarana/prasarana.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_SARPRAS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() || '';
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'Parameter id tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.from('facilities').delete().eq('id', id);
  if (error) {
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }

  return NextResponse.json({ deleted: true });
}
