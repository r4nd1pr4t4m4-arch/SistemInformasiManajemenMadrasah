import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';

import {
  DEFAULT_PATHWAY_QUOTAS,
  normalizePathwayDocumentsConfig,
} from '@/lib/ppdb/pathways';
import {
  computePeriodSchedule,
  getWibTodayIso,
  loadPpdbPathwayDocuments,
  savePpdbPathwayDocuments,
  syncPpdbPeriodsBySchedule,
} from '@/lib/ppdb/period-sync';
import { sanitizeApiError } from '@/lib/security/api-error';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const PathwayQuotasSchema = z.object({
  DOMISILI: z.number().int().min(0).max(100000),
  AFIRMASI: z.number().int().min(0).max(100000),
  PRESTASI: z.number().int().min(0).max(100000),
});

const CreatePeriodSchema = z
  .object({
    name: z.string().trim().min(3).max(150),
    open_date: z.string().regex(ISO_DATE_REGEX, 'Format tanggal buka harus YYYY-MM-DD.'),
    close_date: z.string().regex(ISO_DATE_REGEX, 'Format tanggal tutup harus YYYY-MM-DD.'),
    announcement_date: z
      .string()
      .regex(ISO_DATE_REGEX, 'Format tanggal pengumuman harus YYYY-MM-DD.')
      .optional()
      .nullable(),
    quota: z.number().int().min(1).max(300000).optional().nullable(),
    pathway_quotas: PathwayQuotasSchema.optional(),
    is_active: z.boolean().default(true),
  })
  .refine((val) => val.close_date >= val.open_date, {
    message: 'Tanggal tutup tidak boleh lebih awal dari tanggal buka.',
  });

const UpdatePeriodSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().trim().min(3).max(150).optional(),
    open_date: z.string().regex(ISO_DATE_REGEX).optional(),
    close_date: z.string().regex(ISO_DATE_REGEX).optional(),
    announcement_date: z.string().regex(ISO_DATE_REGEX).optional().nullable(),
    quota: z.number().int().min(1).max(300000).optional().nullable(),
    pathway_quotas: PathwayQuotasSchema.optional(),
    is_active: z.boolean().optional(),
  })
  .refine(
    (val) => !val.open_date || !val.close_date || val.close_date >= val.open_date,
    { message: 'Tanggal tutup tidak boleh lebih awal dari tanggal buka.' }
  );

export async function GET() {
  const guard = await requireApiRoles(PERMISSIONS.CMS_PPDB_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      periods: [],
      pathwayDocuments: normalizePathwayDocumentsConfig(null),
      todayWib: getWibTodayIso(),
    });
  }

  const supabase = createSupabaseAdminClient();
  const [{ periods, todayWib }, pathwayDocuments] = await Promise.all([
    syncPpdbPeriodsBySchedule(supabase),
    loadPpdbPathwayDocuments(supabase),
  ]);

  return NextResponse.json(
    { periods, pathwayDocuments, todayWib },
    {
      headers: {
        'Cache-Control': 'private, no-store',
      },
    }
  );
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_PPDB_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum siap.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = CreatePeriodSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Data periode PPDB tidak valid.' }, { status: 400 });
    }

    const supabase = createSupabaseAdminClient();
    const todayWib = getWibTodayIso();
    const { shouldBeActive } = computePeriodSchedule(
      {
        open_date: parsed.data.open_date,
        close_date: parsed.data.close_date,
        announcement_date: parsed.data.announcement_date || null,
      },
      todayWib
    );

    if (shouldBeActive) {
      await supabase.from('ppdb_periods').update({ is_active: false }).eq('is_active', true);
    }

    const pathwayQuotas = parsed.data.pathway_quotas || DEFAULT_PATHWAY_QUOTAS;
    const totalQuota =
      parsed.data.quota ||
      pathwayQuotas.DOMISILI + pathwayQuotas.AFIRMASI + pathwayQuotas.PRESTASI;

    let { data, error } = await supabase
      .from('ppdb_periods')
      .insert({
        name: parsed.data.name,
        open_date: parsed.data.open_date,
        close_date: parsed.data.close_date,
        announcement_date: parsed.data.announcement_date || null,
        quota: totalQuota,
        pathway_quotas: pathwayQuotas,
        is_active: shouldBeActive,
      })
      .select('*')
      .single();

    // Fallback jika kolom pathway_quotas belum dimigrasi di Supabase
    if (error && error.message.includes('pathway_quotas')) {
      const retry = await supabase
        .from('ppdb_periods')
        .insert({
          name: parsed.data.name,
          open_date: parsed.data.open_date,
          close_date: parsed.data.close_date,
          announcement_date: parsed.data.announcement_date || null,
          quota: totalQuota,
          is_active: shouldBeActive,
        })
        .select('*')
        .single();
      data = retry.data;
      error = retry.error;
    }

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    await syncPpdbPeriodsBySchedule(supabase);
    return NextResponse.json({ period: data });
  } catch {
    return NextResponse.json({ error: 'Gagal membuat periode PPDB.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_PPDB_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum siap.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();

    if (body?.action === 'UPDATE_PATHWAY_DOCUMENTS') {
      const normalized = normalizePathwayDocumentsConfig(body.pathway_documents);
      const saved = await savePpdbPathwayDocuments(supabase, normalized);
      if (!saved.ok) {
        return NextResponse.json(
          { error: sanitizeApiError(saved.error, 'Gagal menyimpan standar dokumen persyaratan.') },
          { status: 500 }
        );
      }
      return NextResponse.json({ pathwayDocuments: normalized });
    }

    const parsed = UpdatePeriodSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Data pembaruan periode tidak valid.' }, { status: 400 });
    }

    if (parsed.data.is_active === true) {
      await supabase.from('ppdb_periods').update({ is_active: false }).eq('is_active', true);
    }

    const { id, ...updates } = parsed.data;
    const { data, error } = await supabase
      .from('ppdb_periods')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ period: data });
  } catch {
    return NextResponse.json({ error: 'Gagal memperbarui periode PPDB.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_PPDB_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  if (!id || !z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID periode tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.from('ppdb_periods').delete().eq('id', id);
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ deleted: true });
}
