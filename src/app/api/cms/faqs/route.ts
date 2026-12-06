import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';

const FaqCreateSchema = z.object({
  question: z.string().trim().min(5, 'Pertanyaan minimal 5 karakter.').max(500),
  answer: z.string().trim().min(5, 'Jawaban minimal 5 karakter.').max(5000),
  sort_order: z.coerce.number().int().min(0).max(100000).default(0),
  is_published: z.boolean().default(true),
});

const FaqBatchImportSchema = z.object({
  action: z.literal('BATCH_IMPORT'),
  items: z.array(FaqCreateSchema).min(1, 'Minimal 1 FAQ untuk diimpor.').max(200),
});

const FaqBatchDeleteSchema = z.object({
  ids: z.array(z.string().uuid()).min(1, 'Pilih minimal 1 FAQ untuk dihapus.').max(200),
});

const FaqUpdateSchema = FaqCreateSchema.extend({
  id: z.string().uuid(),
});

export async function GET() {
  const guard = await requireApiRoles(PERMISSIONS.CMS_VIEW);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) return NextResponse.json({ faqs: [] });

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from('faqs')
    .select('*')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: false });

  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json(
    { faqs: data || [] },
    {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    }
  );
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();

    if (body?.action === 'BATCH_IMPORT') {
      const parsedBatch = FaqBatchImportSchema.safeParse(body);
      if (!parsedBatch.success) {
        return NextResponse.json(
          { error: parsedBatch.error.issues[0]?.message || 'Data impor FAQ tidak valid.' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('faqs')
        .insert(parsedBatch.data.items)
        .select('*');

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ faqs: data || [], importedCount: (data || []).length });
    }

    const parsed = FaqCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data FAQ tidak valid.' },
        { status: 400 }
      );
    }

    const { data, error } = await supabase
      .from('faqs')
      .insert(parsed.data)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ faq: data });
  } catch {
    return NextResponse.json({ error: 'Gagal menambahkan FAQ.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = FaqUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data pembaruan FAQ tidak valid.' },
        { status: 400 }
      );
    }

    const { id, ...fields } = parsed.data;
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('faqs')
      .update(fields)
      .eq('id', id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ faq: data });
  } catch {
    return NextResponse.json({ error: 'Gagal memperbarui FAQ.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const supabase = createSupabaseAdminClient();
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');

  if (id) {
    if (!z.string().uuid().safeParse(id).success) {
      return NextResponse.json({ error: 'ID FAQ tidak valid.' }, { status: 400 });
    }
    const { error } = await supabase.from('faqs').delete().eq('id', id);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ ok: true, deletedCount: 1 });
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = FaqBatchDeleteSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'ID FAQ wajib diisi.' },
        { status: 400 }
      );
    }
    const uniqueIds = Array.from(new Set(parsed.data.ids));
    const { error } = await supabase.from('faqs').delete().in('id', uniqueIds);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ ok: true, deletedCount: uniqueIds.length });
  } catch {
    return NextResponse.json({ error: 'Gagal menghapus FAQ terpilih.' }, { status: 500 });
  }
}
