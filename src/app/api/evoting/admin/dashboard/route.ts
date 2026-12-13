import { NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  canViewResultsVotes,
  getScopedElectionIds,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { fetchElectionResultSummary } from '@/lib/evoting/results';
import { getEvotingGlobalConfig } from '@/lib/evoting/config';
import type { EvotingElectionRow } from '@/lib/evoting/types';

export async function GET() {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  await syncEvotingElectionStatusesIfNeeded();
  const db = createEvotingSupabaseAdminClient();

  const scopedIds = getScopedElectionIds(ctx);
  let query = db
    .from('evoting_elections')
    .select('*')
    .order('created_at', { ascending: false });

  if (scopedIds !== null) {
    if (scopedIds.length === 0) {
      const config = await getEvotingGlobalConfig();
      return NextResponse.json({
        access: {
          isSuperAdmin: ctx.isSuperAdmin,
          isGlobalAdmin: ctx.isGlobalAdmin,
          canManageGlobal: ctx.canManageGlobal,
          canSuperManage: ctx.canSuperManage,
        },
        config,
        elections: [],
        featuredElection: null,
        featuredSummary: null,
      });
    }
    query = query.in('id', scopedIds);
  }

  const [{ data: electionsRaw }, config] = await Promise.all([query, getEvotingGlobalConfig()]);
  const elections = ((electionsRaw || []) as EvotingElectionRow[]).map((el) => {
    const role = resolveEffectiveRoleForElection(ctx, el.id);
    return {
      ...el,
      effectiveRole: role,
      canManage: canManageElection(role),
      canViewVotes: canViewResultsVotes(role),
    };
  });

  // Pilih pemilihan unggulan: active+is_active -> active -> upcoming -> terbaru
  const featured =
    elections.find((e) => e.status === 'active' && e.is_active) ||
    elections.find((e) => e.status === 'active') ||
    elections.find((e) => e.status === 'upcoming') ||
    elections[0] ||
    null;

  let featuredSummary = null;
  if (featured) {
    const summary = await fetchElectionResultSummary(db, featured.id);
    if (summary) {
      featuredSummary = featured.canViewVotes
        ? summary
        : {
            ...summary,
            candidates: [],
            winner: null,
            isTie: false,
            tiedCandidates: [],
          };
    }
  }

  return NextResponse.json({
    access: {
      isSuperAdmin: ctx.isSuperAdmin,
      isGlobalAdmin: ctx.isGlobalAdmin,
      canManageGlobal: ctx.canManageGlobal,
      canSuperManage: ctx.canSuperManage,
    },
    config,
    elections,
    featuredElection: featured,
    featuredSummary,
  });
}
