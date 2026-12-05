import { NextResponse } from 'next/server';
import { connection } from 'next/server';
import { z } from 'zod';
import { decimalNumber } from '@/lib/validation/decimal-schema';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import type { InstitutionSettings } from '@/types/database';

function toPublicInstitutionSettings(settings: InstitutionSettings) {
  return {
    id: settings.id,
    institution_type: settings.institution_type,
    education_level: settings.education_level || 'MA',
    name: settings.name,
    short_name: settings.short_name,
    npsn: settings.npsn,
    nsm: settings.nsm,
    accreditation: settings.accreditation,
    accreditation_year: settings.accreditation_year,
    student_org_label: settings.student_org_label,
    head_title_label: settings.head_title_label,
    logo_url: settings.logo_url,
    hero_image_url: settings.hero_image_url,
    history: settings.history,
    vision: settings.vision,
    mission: settings.mission,
    org_structure_url: settings.org_structure_url,
    headmaster_name: settings.headmaster_name,
    headmaster_photo_url: settings.headmaster_photo_url,
    headmaster_greeting: settings.headmaster_greeting,
    address: settings.address,
    phone: settings.phone,
    whatsapp: settings.whatsapp,
    email: settings.email,
    website_url: settings.website_url,
    google_maps_embed_url: settings.google_maps_embed_url,
    social_links: settings.social_links,
  };
}

const SettingsUpdateSchema = z.object({
  institution_type: z.enum(['MADRASAH', 'SEKOLAH']),
  education_level: z.enum(['MI', 'SD', 'MTS', 'SMP', 'MA', 'SMA', 'SMK', 'MAK']).optional().default('MA'),
  name: z.string().min(3),
  short_name: z.string().optional().nullable(),
  npsn: z.string().optional().nullable(),
  nsm: z.string().optional().nullable(),
  accreditation: z.string().optional().nullable(),
  logo_url: z.string().optional().nullable(),
  student_org_label: z.string().min(2),
  head_title_label: z.string().min(2),
  headmaster_name: z.string().optional().nullable(),
  headmaster_greeting: z.string().optional().nullable(),
  history: z.string().optional().nullable(),
  vision: z.string().optional().nullable(),
  mission: z.array(z.string()).optional(),
  address: z.string().optional().nullable(),
  phone: z.string().optional().nullable(),
  email: z.string().optional().nullable(),
  geofence_enabled: z.boolean().optional().default(true),
  geofence_lat: decimalNumber({ min: -90, max: 90, maxDecimals: 6, label: 'Latitude' }).optional().nullable(),
  geofence_lng: decimalNumber({ min: -180, max: 180, maxDecimals: 6, label: 'Longitude' }).optional().nullable(),
  geofence_radius_meters: z.number().min(20).max(5000),
  social_links: z
    .object({
      facebook: z.string().optional(),
      instagram: z.string().optional(),
      youtube: z.string().optional(),
      tiktok: z.string().optional(),
    })
    .optional(),
});

export async function GET() {
  await connection();
  const [settings, session] = await Promise.all([
    getInstitutionSettings(),
    getCurrentUserWithRoles().catch(() => null),
  ]);
  return NextResponse.json({
    settings: session ? settings : toPublicInstitutionSettings(settings),
  });
}

export async function PATCH(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.CMS_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Supabase belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  try {
    const body = await request.json();
    const parsed = SettingsUpdateSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data pengaturan lembaga tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data: existing } = await supabase
      .from('institution_settings')
      .select('id')
      .limit(1)
      .maybeSingle();

    if (!existing) {
      const { data, error } = await supabase
        .from('institution_settings')
        .insert(parsed.data)
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ settings: data });
    }

    const { data, error } = await supabase
      .from('institution_settings')
      .update({ ...parsed.data, updated_at: new Date().toISOString() })
      .eq('id', existing.id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ settings: data });
  } catch {
    return NextResponse.json(
      { error: 'Gagal memperbarui pengaturan lembaga.' },
      { status: 500 }
    );
  }
}
