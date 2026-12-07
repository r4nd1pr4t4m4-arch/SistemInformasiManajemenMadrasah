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

const STAFF_MANAGERS = [
  'SUPERADMIN',
  'OPERATOR',
  'WAKA_HUMAS',
  'GURU_BK',
  'KEPALA_TU',
  'STAF_TU',
] as const;

const HistoryCreateSchema = z.object({
  alumni_tracer_id: z.string().uuid(),
  stage_label: z.string().trim().min(2, 'Label tahap minimal 2 karakter.'),
  activity_type: z.enum(ALL_ALUMNI_ACTIVITIES),
  institution_or_company: z.string().trim().optional().nullable(),
  major_or_position: z.string().trim().optional().nullable(),
  entry_pathway: z.enum(ALL_ENTRY_PATHWAYS).optional().nullable(),
  city: z.string().trim().optional().nullable(),
  start_year: z.coerce.number().int().min(1980).max(2100).optional().nullable(),
  end_year: z.coerce.number().int().min(1980).max(2100).optional().nullable(),
  is_current: z.boolean().optional().default(false),
});

async function canModifyTracer(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  session: { userId: string; email: string | null; fullName: string; roles: string[] },
  tracerId: string
): Promise<boolean> {
  if (hasAnyRole(session as never, [...STAFF_MANAGERS])) return true;
  if (!session.roles.includes('ALUMNI')) return false;

  const { data: tracer } = await supabase
    .from('alumni_tracers')
    .select('id, claimed_by_user_id, email')
    .eq('id', tracerId)
    .maybeSingle();

  if (!tracer) return false;
  if (tracer.claimed_by_user_id === session.userId) return true;
  const emailLower = (session.email || '').trim().toLowerCase();
  if (emailLower && String(tracer.email || '').trim().toLowerCase() === emailLower) {
    return true;
  }
  return false;
}

export async function GET(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.ALUMNI_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ histories: [] });
  }

  const { searchParams } = new URL(request.url);
  const tracerId = searchParams.get('tracerId')?.trim() || '';
  if (!z.string().uuid().safeParse(tracerId).success) {
    return NextResponse.json({ error: 'Parameter tracerId tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const isStaffViewer = hasAnyRole(guard.session, [...STAFF_MANAGERS, 'KEPALA_LEMBAGA']);
  if (!isStaffViewer) {
    const allowed = await canModifyTracer(supabase, guard.session, tracerId);
    if (!allowed) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin melihat riwayat profil alumni ini.' },
        { status: 403 }
      );
    }
  }

  const { data, error } = await supabase
    .from('alumni_histories')
    .select('*')
    .eq('alumni_tracer_id', tracerId)
    .order('start_year', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false });

  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ histories: data || [] });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.ALUMNI_SUBMIT);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = HistoryCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data riwayat alumni tidak valid.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const allowed = await canModifyTracer(supabase, guard.session, parsed.data.alumni_tracer_id);
    if (!allowed) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin menambahkan riwayat pada profil alumni ini.' },
        { status: 403 }
      );
    }

    if (parsed.data.is_current) {
      await supabase
        .from('alumni_histories')
        .update({ is_current: false })
        .eq('alumni_tracer_id', parsed.data.alumni_tracer_id);
    }

    const { data, error } = await supabase
      .from('alumni_histories')
      .insert({
        ...parsed.data,
        institution_or_company: parsed.data.institution_or_company || null,
        major_or_position: parsed.data.major_or_position || null,
        entry_pathway: parsed.data.entry_pathway || null,
        city: parsed.data.city || null,
        start_year: parsed.data.start_year ?? null,
        end_year: parsed.data.end_year ?? null,
      })
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

    if (parsed.data.is_current) {
      await supabase
        .from('alumni_tracers')
        .update({
          current_activity: parsed.data.activity_type,
          institution_or_company: parsed.data.institution_or_company || null,
          major_or_position: parsed.data.major_or_position || null,
          entry_pathway: parsed.data.entry_pathway || null,
          city: parsed.data.city || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', parsed.data.alumni_tracer_id);
    }

    return NextResponse.json({ history: data }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan riwayat alumni.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.ALUMNI_SUBMIT);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() || '';
  if (!z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID riwayat tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const { data: existing } = await supabase
    .from('alumni_histories')
    .select('id, alumni_tracer_id')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Riwayat tidak ditemukan.' }, { status: 404 });
  }

  const allowed = await canModifyTracer(
    supabase,
    guard.session,
    String(existing.alumni_tracer_id)
  );
  if (!allowed) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin menghapus riwayat ini.' },
      { status: 403 }
    );
  }

  const { error } = await supabase.from('alumni_histories').delete().eq('id', id);
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  return NextResponse.json({ deleted: true });
}
