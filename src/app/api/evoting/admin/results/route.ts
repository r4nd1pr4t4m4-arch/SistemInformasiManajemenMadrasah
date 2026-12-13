import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canViewResultsVotes,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { fetchElectionResultSummary } from '@/lib/evoting/results';
import { getEvotingInstitutionInfo } from '@/lib/evoting/config';

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const electionId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  if (!electionId) {
    return NextResponse.json({ error: 'electionId wajib diisi.' }, { status: 400 });
  }

  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!role) {
    return NextResponse.json({ error: 'Anda tidak memiliki akses ke pemilihan ini.' }, { status: 403 });
  }

  await syncEvotingElectionStatusesIfNeeded();
  const db = createEvotingSupabaseAdminClient();
  const [summary, institution] = await Promise.all([
    fetchElectionResultSummary(db, electionId),
    getEvotingInstitutionInfo(),
  ]);

  if (!summary) {
    return NextResponse.json({ error: 'Pemilihan tidak ditemukan.' }, { status: 404 });
  }

  const canViewVotes = canViewResultsVotes(role);

  return NextResponse.json({
    summary: canViewVotes
      ? summary
      : {
          ...summary,
          candidates: [],
          winner: null,
          isTie: false,
          tiedCandidates: [],
          classBreakdown: summary.classBreakdown.map((cls) => ({
            ...cls,
            candidateVotes: {},
            candidatePoints: {},
          })),
        },
    permissions: {
      effectiveRole: role,
      canViewVotes,
      canPrintBap: canViewVotes,
    },
    institution,
  });
}
