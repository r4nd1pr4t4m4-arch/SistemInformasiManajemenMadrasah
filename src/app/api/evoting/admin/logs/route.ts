import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  getScopedElectionIds,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const electionId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  const level = req.nextUrl.searchParams.get('level')?.trim() || '';
  const action = req.nextUrl.searchParams.get('action')?.trim() || '';
  const limitRaw = Number.parseInt(req.nextUrl.searchParams.get('limit') || '100', 10);
  const limit = Math.max(10, Math.min(300, Number.isFinite(limitRaw) ? limitRaw : 100));

  const db = createEvotingSupabaseAdminClient();
  let query = db
    .from('evoting_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (electionId) {
    const role = resolveEffectiveRoleForElection(ctx, electionId);
    if (!canManageElection(role)) {
      return NextResponse.json({ error: 'Anda tidak memiliki izin melihat log pemilihan ini.' }, { status: 403 });
    }
    query = query.eq('election_id', electionId);
  } else if (!ctx.canManageGlobal) {
    const scopedIds = getScopedElectionIds(ctx) || [];
    const manageableIds = scopedIds.filter((eid) =>
      canManageElection(resolveEffectiveRoleForElection(ctx, eid))
    );
    if (manageableIds.length === 0) {
      return NextResponse.json({ error: 'Anda tidak memiliki izin melihat log aktivitas.' }, { status: 403 });
    }
    query = query.in('election_id', manageableIds);
  }

  if (level === 'INFO' || level === 'WARN' || level === 'ERROR') {
    query = query.eq('level', level);
  }
  if (action) {
    query = query.ilike('action', `%${action}%`);
  }

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ logs: data || [] });
}
