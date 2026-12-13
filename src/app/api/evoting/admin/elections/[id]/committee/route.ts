import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { isValidEvotingUuid, sanitizePostgrestSearch } from '@/lib/evoting/crypto';
import { logEvotingActivity } from '@/lib/evoting/audit';

const assignCommitteeSchema = z.object({
  userId: z.string().uuid('User ID tidak valid'),
  role: z.enum(['ketua_panitia', 'panitia', 'viewer']),
});

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID pemilihan tidak valid.' }, { status: 400 });
  }
  const role = resolveEffectiveRoleForElection(ctx, id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin melihat panitia pemilihan ini.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  const rawSearch = req.nextUrl.searchParams.get('searchUser') || '';
  const search = sanitizePostgrestSearch(rawSearch);

  if (search) {
    if (!isSupabaseAdminConfigured()) {
      return NextResponse.json({ users: [] });
    }
    const mainDb = createSupabaseAdminClient();
    const { data: profiles } = await mainDb
      .from('profiles')
      .select('id, full_name, email, primary_role')
      .eq('is_active', true)
      .or(`full_name.ilike.%${search}%,email.ilike.%${search}%`)
      .order('full_name', { ascending: true })
      .limit(20);

    return NextResponse.json(
      {
        users: (profiles || []).map((p) => ({
          userId: String(p.id),
          fullName: String(p.full_name || p.email || 'Tanpa Nama'),
          email: String(p.email || ''),
          primaryRole: String(p.primary_role || ''),
        })),
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const { data: assignments, error } = await db
    .from('evoting_committee_assignments')
    .select('*')
    .eq('election_id', id)
    .order('created_at', { ascending: false });

  if (error) {
    return NextResponse.json(
      { error: 'Gagal memuat daftar panitia.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ assignments: assignments || [] }, { headers: NO_STORE_HEADERS });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID pemilihan tidak valid.' }, { status: 400 });
  }
  const role = resolveEffectiveRoleForElection(ctx, id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin menugaskan panitia.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = assignCommitteeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data penugasan tidak valid.' },
      { status: 400 }
    );
  }

  let userName = '';
  let userRole = '';
  if (isSupabaseAdminConfigured()) {
    const mainDb = createSupabaseAdminClient();
    const { data: profile } = await mainDb
      .from('profiles')
      .select('id, full_name, email, primary_role, is_active')
      .eq('id', parsed.data.userId)
      .maybeSingle();
    if (!profile || !profile.is_active) {
      return NextResponse.json({ error: 'Akun SIMMS aktif tidak ditemukan.' }, { status: 404 });
    }
    userName = String(profile.full_name || profile.email || 'Pengguna SIMMS');
    userRole = String(profile.primary_role || '');
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: electionRow } = await db
    .from('evoting_elections')
    .select('id')
    .eq('id', id)
    .maybeSingle();

  if (!electionRow) {
    return NextResponse.json(
      { error: 'Pemilihan tidak ditemukan.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { data, error } = await db
    .from('evoting_committee_assignments')
    .upsert(
      {
        election_id: id,
        user_id: parsed.data.userId,
        user_name_snapshot: userName,
        user_role_snapshot: userRole,
        role: parsed.data.role,
        is_active: true,
        assigned_by: ctx.session.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'election_id,user_id' }
    )
    .select('*')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'Gagal menyimpan penugasan panitia.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await logEvotingActivity({
    electionId: id,
    action: 'COMMITTEE_ASSIGNED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { targetUserId: parsed.data.userId, targetName: userName, role: parsed.data.role },
  });

  return NextResponse.json({ assignment: data }, { status: 201, headers: NO_STORE_HEADERS });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID pemilihan tidak valid.' }, { status: 400 });
  }
  const role = resolveEffectiveRoleForElection(ctx, id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mencabut penugasan panitia.' }, { status: 403 });
  }

  const assignmentId = req.nextUrl.searchParams.get('assignmentId');
  if (!assignmentId || !isValidEvotingUuid(assignmentId)) {
    return NextResponse.json({ error: 'assignmentId tidak valid.' }, { status: 400 });
  }

  const db = createEvotingSupabaseAdminClient();
  const { error } = await db
    .from('evoting_committee_assignments')
    .delete()
    .eq('id', assignmentId)
    .eq('election_id', id);

  if (error) {
    return NextResponse.json(
      { error: 'Gagal mencabut penugasan panitia.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await logEvotingActivity({
    electionId: id,
    action: 'COMMITTEE_REMOVED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { assignmentId },
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
