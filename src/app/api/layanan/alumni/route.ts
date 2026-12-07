import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import {
  ALL_ALUMNI_ACTIVITIES,
  ALL_ENTRY_PATHWAYS,
} from '@/lib/alumni/education-level';

const STAFF_ALUMNI_VIEWERS = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'WAKA_HUMAS',
  'GURU_BK',
  'KEPALA_TU',
  'STAF_TU',
] as const;

const STAFF_ALUMNI_MANAGERS = [
  'SUPERADMIN',
  'OPERATOR',
  'WAKA_HUMAS',
  'GURU_BK',
  'KEPALA_TU',
  'STAF_TU',
] as const;

const AlumniSchema = z.object({
  student_id: z.string().uuid().optional().nullable(),
  full_name: z.string().trim().min(2),
  nisn: z.string().trim().optional().nullable(),
  graduation_year: z.number().int().min(1980).max(2100),
  phone: z.string().trim().optional().nullable(),
  email: z.string().trim().optional().nullable(),
  current_activity: z.enum(ALL_ALUMNI_ACTIVITIES),
  institution_or_company: z.string().trim().optional().nullable(),
  major_or_position: z.string().trim().optional().nullable(),
  entry_pathway: z.enum(ALL_ENTRY_PATHWAYS).optional().nullable(),
  city: z.string().trim().optional().nullable(),
  testimonial: z.string().trim().optional().nullable(),
  is_public_consent: z.boolean().optional().default(true),
  feedback_rating: z.number().int().min(1).max(5).optional().nullable(),
  feedback_notes: z.string().trim().optional().nullable(),
});

const VerifySchema = z.object({
  id: z.string().uuid(),
  verification_status: z.enum(['PENDING_VERIFICATION', 'APPROVED', 'REJECTED']),
  verification_notes: z.string().optional().nullable(),
});

export async function GET() {
  const guard = await requireApiRoles(PERMISSIONS.ALUMNI_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ alumni: [], educationLevel: 'MA' });
  }

  const supabase = createSupabaseAdminClient();
  const [settingsRes, alumniRes] = await Promise.all([
    supabase.from('institution_settings').select('education_level').limit(1).maybeSingle(),
    supabase
      .from('alumni_tracers')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200),
  ]);

  if (alumniRes.error) {
    return NextResponse.json({ error: sanitizeApiError(alumniRes.error) }, { status: 500 });
  }

  const educationLevel = (settingsRes.data?.education_level as string) || 'MA';
  const session = guard.session;
  const isStaffAlumniViewer = hasAnyRole(session, [...STAFF_ALUMNI_VIEWERS]);

  if (!isStaffAlumniViewer && session.roles.includes('ALUMNI')) {
    const emailLower = (session.email || '').trim().toLowerCase();
    const nameLower = (session.fullName || '').trim().toLowerCase();
    const scoped = (alumniRes.data || []).filter(
      (a) =>
        a.claimed_by_user_id === session.userId ||
        (emailLower && String(a.email || '').toLowerCase() === emailLower) ||
        (nameLower && String(a.full_name || '').toLowerCase() === nameLower)
    );
    return NextResponse.json({ alumni: scoped, educationLevel });
  }

  return NextResponse.json({ alumni: alumniRes.data || [], educationLevel });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.ALUMNI_SUBMIT);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = AlumniSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Data tracer study alumni tidak valid.' }, { status: 400 });
    }

    const isStaff = hasAnyRole(guard.session, [...STAFF_ALUMNI_MANAGERS]);
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('alumni_tracers')
      .insert({
        ...parsed.data,
        claimed_by_user_id: !isStaff ? guard.session.userId : null,
        verification_status: isStaff ? 'APPROVED' : 'PENDING_VERIFICATION',
        verified_by: isStaff ? guard.session.userId : null,
        verified_at: isStaff ? new Date().toISOString() : null,
      })
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ alumni: data });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan data alumni.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const guard = await requireApiRoles([...STAFF_ALUMNI_MANAGERS]);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = VerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Data verifikasi alumni tidak valid.' }, { status: 400 });
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('alumni_tracers')
      .update({
        verification_status: parsed.data.verification_status,
        verification_notes: parsed.data.verification_notes || null,
        verified_by: guard.session.userId,
        verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsed.data.id)
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ alumni: data });
  } catch {
    return NextResponse.json({ error: 'Gagal memverifikasi data alumni.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const guard = await requireApiRoles([...STAFF_ALUMNI_MANAGERS]);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() || '';
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID alumni tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const { error } = await supabase.from('alumni_tracers').delete().eq('id', id);
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ deleted: true });
}
