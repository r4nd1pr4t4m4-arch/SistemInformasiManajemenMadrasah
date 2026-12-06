import { NextResponse } from 'next/server';
import { connection } from 'next/server';
import { z } from 'zod';
import { decimalNumber } from '@/lib/validation/decimal-schema';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import type { InstitutionSettings } from '@/types/database';

function isSafeOptionalHttpUrl(val: string | null | undefined): boolean {
  if (!val || !val.trim()) return true;
  return /^https?:\/\//i.test(val.trim());
}

function isSafeLogoUrl(val: string | null | undefined): boolean {
  if (!val || !val.trim()) return true;
  const trimmed = val.trim();
  return (
    (trimmed.startsWith('/') && !trimmed.startsWith('//')) ||
    trimmed.startsWith('institution-logos/') ||
    trimmed.startsWith('data:image/') ||
    /^https:\/\//i.test(trimmed)
  );
}

const VALID_EDUCATION_LEVELS = ['MI', 'SD', 'MTS', 'SMP', 'MA', 'SMA', 'SMK', 'MAK'] as const;

const FIELD_LABELS: Record<string, string> = {
  institution_type: 'Tipe Lembaga',
  education_level: 'Jenjang Pendidikan',
  name: 'Nama Resmi Lembaga',
  short_name: 'Nama Singkat',
  npsn: 'NPSN',
  nsm: 'NSM',
  accreditation: 'Akreditasi',
  logo_url: 'Logo Lembaga',
  student_org_label: 'Label Organisasi Siswa',
  head_title_label: 'Label Kepala Lembaga',
  headmaster_name: 'Nama Kepala Lembaga',
  headmaster_greeting: 'Sambutan Kepala Lembaga',
  history: 'Profil & Sejarah Lembaga',
  vision: 'Visi',
  mission: 'Misi Lembaga',
  address: 'Alamat Lengkap',
  phone: 'No. Telepon / WhatsApp',
  email: 'Email Resmi',
  geofence_enabled: 'Status Geofencing',
  geofence_lat: 'Latitude Sekolah',
  geofence_lng: 'Longitude Sekolah',
  geofence_radius_meters: 'Radius Geofencing',
  social_links: 'Media Sosial Resmi',
};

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

const OptionalSocialUrlSchema = z
  .string()
  .trim()
  .max(300, 'URL media sosial maksimal 300 karakter.')
  .optional()
  .nullable()
  .transform((val) => val || '')
  .refine((val) => isSafeOptionalHttpUrl(val), {
    message: 'URL media sosial harus diawali http:// atau https://.',
  });

const SettingsUpdateSchema = z.object({
  institution_type: z.enum(['MADRASAH', 'SEKOLAH']),
  education_level: z
    .preprocess(
      (val) => (typeof val === 'string' && val.trim() ? val.trim().toUpperCase() : 'MA'),
      z.enum(VALID_EDUCATION_LEVELS)
    )
    .optional()
    .default('MA'),
  name: z.string().trim().min(3, 'Nama resmi lembaga minimal 3 karakter.').max(160),
  short_name: z.string().trim().max(80).optional().nullable(),
  npsn: z.string().trim().max(32).optional().nullable(),
  nsm: z.string().trim().max(32).optional().nullable(),
  accreditation: z.string().trim().max(60).optional().nullable(),
  logo_url: z
    .string()
    .max(3_000_000)
    .optional()
    .nullable()
    .refine((val) => isSafeLogoUrl(val), { message: 'URL logo tidak valid.' }),
  student_org_label: z.string().trim().min(2).max(40),
  head_title_label: z.string().trim().min(2).max(60),
  headmaster_name: z.string().trim().max(120).optional().nullable(),
  headmaster_greeting: z.string().max(4000).optional().nullable(),
  history: z.string().max(10000).optional().nullable(),
  vision: z.string().max(2000).optional().nullable(),
  mission: z.array(z.string().max(500)).max(30).optional(),
  address: z.string().max(500).optional().nullable(),
  phone: z.string().trim().max(60).optional().nullable(),
  email: z.string().trim().max(150).optional().nullable(),
  geofence_enabled: z.boolean().optional().default(true),
  geofence_lat: decimalNumber({ min: -90, max: 90, maxDecimals: 8, label: 'Latitude' })
    .optional()
    .nullable(),
  geofence_lng: decimalNumber({ min: -180, max: 180, maxDecimals: 8, label: 'Longitude' })
    .optional()
    .nullable(),
  geofence_radius_meters: z
    .number()
    .finite('Radius geofencing harus berupa angka.')
    .min(20, 'Radius geofencing minimal 20 meter.')
    .max(5000, 'Radius geofencing maksimal 5.000 meter.'),
  social_links: z
    .object({
      facebook: OptionalSocialUrlSchema,
      instagram: OptionalSocialUrlSchema,
      youtube: OptionalSocialUrlSchema,
      tiktok: OptionalSocialUrlSchema,
    })
    .optional()
    .nullable()
    .transform((val) => val || {}),
});

export async function GET() {
  await connection();
  const [settings, session] = await Promise.all([
    getInstitutionSettings(),
    getCurrentUserWithRoles().catch(() => null),
  ]);
  const canReadInternalSettings = Boolean(
    session &&
      (hasAnyRole(session, PERMISSIONS.CMS_VIEW) ||
        hasAnyRole(session, PERMISSIONS.GTK_PERSONAL_VIEW))
  );
  return NextResponse.json(
    {
      settings: canReadInternalSettings ? settings : toPublicInstitutionSettings(settings),
    },
    {
      headers: canReadInternalSettings ? { 'Cache-Control': 'private, no-store' } : undefined,
    }
  );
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
      const firstIssue = parsed.error.issues[0];
      const fieldKey = firstIssue?.path?.[0] ? String(firstIssue.path[0]) : '';
      const fieldLabel = FIELD_LABELS[fieldKey];
      const issueMsg = firstIssue?.message || '';
      const friendlyError =
        issueMsg && !issueMsg.startsWith('Invalid ') && !issueMsg.startsWith('Too ')
          ? issueMsg
          : fieldLabel
            ? `${fieldLabel} tidak valid. Periksa kembali isian Anda.`
            : 'Data pengaturan lembaga tidak valid.';

      return NextResponse.json(
        { error: friendlyError, details: parsed.error.flatten() },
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
