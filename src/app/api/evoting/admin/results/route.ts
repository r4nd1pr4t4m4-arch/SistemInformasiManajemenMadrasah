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
import { isValidEvotingUuid } from '@/lib/evoting/crypto';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const electionId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  if (!electionId || !isValidEvotingUuid(electionId)) {
    return NextResponse.json(
      { error: 'electionId tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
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

  return NextResponse.json(
    {
      summary: canViewVotes
        ? summary
        : {
            ...summary,
            stats: {
              ...summary.stats,
              totalPoints: 0,
            },
            candidates: [],
            winner: null,
            isTie: false,
            tiedCandidates: [],
            classBreakdown: summary.classBreakdown.map((cls) => ({
              ...cls,
              totalPoints: 0,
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
    },
    { headers: NO_STORE_HEADERS }
  );
}
