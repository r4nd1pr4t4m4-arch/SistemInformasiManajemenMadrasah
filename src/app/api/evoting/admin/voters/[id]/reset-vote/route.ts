import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import { requireEvotingApiAccess } from '@/lib/evoting/access';
import { logEvotingActivity } from '@/lib/evoting/audit';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  if (!ctx.canSuperManage) {
    return NextResponse.json(
      { error: 'Hanya Superadmin yang dapat melakukan Reset Status Voting.' },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  const db = createEvotingSupabaseAdminClient();
  const { data: voter } = await db
    .from('evoting_voters')
    .select('id, election_id, identifier, name, has_voted')
    .eq('id', id)
    .maybeSingle();

  if (!voter) {
    return NextResponse.json({ error: 'Pemilih tidak ditemukan.' }, { status: 404 });
  }

  const { data: rpcRes, error } = await db.rpc('evoting_reset_voter_vote', {
    p_election_id: voter.election_id,
    p_voter_id: voter.id,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const result = rpcRes as { ok?: boolean; message?: string; deletedVotes?: number };
  if (!result?.ok) {
    return NextResponse.json(
      { error: result?.message || 'Gagal mereset status voting.' },
      { status: 400 }
    );
  }

  await logEvotingActivity({
    electionId: voter.election_id,
    level: 'WARN',
    action: 'VOTER_VOTE_STATUS_RESET',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: {
      voterId: voter.id,
      identifier: voter.identifier,
      name: voter.name,
      deletedVotes: result.deletedVotes ?? 0,
    },
  });

  return NextResponse.json({ ok: true, deletedVotes: result.deletedVotes ?? 0 });
}
