import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';

function isValidAchievementImageUrl(val: string | null | undefined): boolean {
  if (!val || !val.trim()) return true;
  const trimmed = val.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return true;
  if (/^(?:gallery|cms-posts|avatars|ebooks|institution-logos)\//i.test(trimmed) && !trimmed.includes('..')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const AchievementCreateSchema = z.object({
  title: z.string().trim().min(3, 'Judul prestasi minimal 3 karakter.').max(200),
  level: z.enum(['SEKOLAH', 'KECAMATAN', 'KABUPATEN', 'PROVINSI', 'NASIONAL', 'INTERNASIONAL']),
  rank: z.string().trim().max(100).optional().nullable(),
  participant_name: z.string().trim().min(2, 'Nama peserta / tim wajib diisi.').max(150),
  achieved_at: z
    .string()
    .trim()
    .regex(ISO_DATE_REGEX, 'Format tanggal prestasi harus YYYY-MM-DD.'),
  organizer: z.string().trim().max(150).optional().nullable(),
  image_url: z
    .string()
    .trim()
    .max(2048, 'URL gambar prestasi terlalu panjang.')
    .optional()
    .nullable()
    .refine((val) => isValidAchievementImageUrl(val), {
      message: 'URL gambar prestasi tidak valid.',
    }),
  description: z.string().trim().max(2000).optional().nullable(),
});

const AchievementUpdateSchema = AchievementCreateSchema.extend({
  id: z.string().uuid(),
});

export async function GET() {
  const guard = await requireApiRoles(PERMISSIONS.CMS_VIEW);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) return NextResponse.json({ achievements: [] });

  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from('achievements')
    .select('*')
    .order('achieved_at', { ascending: false })
    .limit(200);

  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  const achievements = (data || []).map((item) => ({
    ...item,
    image_url: item.image_url ? toPublicMediaProxyUrl(item.image_url) : null,
  }));
  return NextResponse.json(
    { achievements },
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
    const parsed = AchievementCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data prestasi tidak valid.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('achievements')
      .insert({
        title: parsed.data.title,
        level: parsed.data.level,
        rank: parsed.data.rank || null,
        participant_name: parsed.data.participant_name,
        achieved_at: parsed.data.achieved_at,
        organizer: parsed.data.organizer || null,
        image_url: parsed.data.image_url || null,
        description: parsed.data.description || null,
      })
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({
      achievement: data
        ? {
            ...data,
            image_url: data.image_url ? toPublicMediaProxyUrl(data.image_url) : null,
          }
        : data,
    });
  } catch {
    return NextResponse.json({ error: 'Gagal menambahkan data prestasi.' }, { status: 500 });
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
    const parsed = AchievementUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data pembaruan prestasi tidak valid.' },
        { status: 400 }
      );
    }

    const { id, ...fields } = parsed.data;
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('achievements')
      .update({
        title: fields.title,
        level: fields.level,
        rank: fields.rank || null,
        participant_name: fields.participant_name,
        achieved_at: fields.achieved_at,
        organizer: fields.organizer || null,
        image_url: fields.image_url || null,
        description: fields.description || null,
      })
      .eq('id', id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({
      achievement: data
        ? {
            ...data,
            image_url: data.image_url ? toPublicMediaProxyUrl(data.image_url) : null,
          }
        : data,
    });
  } catch {
    return NextResponse.json({ error: 'Gagal memperbarui data prestasi.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() || '';
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID prestasi tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.from('achievements').delete().eq('id', id);
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ ok: true });
}
