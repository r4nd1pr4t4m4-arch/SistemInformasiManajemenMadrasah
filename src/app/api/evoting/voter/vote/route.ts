import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import { clearVoterSessionCookie, getCurrentEvotingVoterSession } from '@/lib/evoting/session';
import { getEvotingGlobalConfig } from '@/lib/evoting/config';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { logEvotingActivity } from '@/lib/evoting/audit';

const castVoteSchema = z.object({
  electionId: z.string().uuid(),
  candidateId: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  const session = await getCurrentEvotingVoterSession();
  if (!session) {
    return NextResponse.json(
      { error: 'Sesi bilik suara tidak valid atau telah berakhir. Silakan login kembali.' },
      { status: 401 }
    );
  }

  await syncEvotingElectionStatusesIfNeeded();
  const config = await getEvotingGlobalConfig();
  if (config.MAINTENANCE_MODE) {
    return NextResponse.json({ error: 'Sistem eVoting sedang dalam mode pemeliharaan.' }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = castVoteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Pilihan kandidat tidak valid.' }, { status: 400 });
  }

  const { electionId, candidateId } = parsed.data;
  if (!session.electionIds.includes(electionId)) {
    return NextResponse.json(
      { error: 'Anda tidak terdaftar pada pemilihan ini dalam sesi aktif.' },
      { status: 403 }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: voter } = await db
    .from('evoting_voters')
    .select('id, name')
    .eq('election_id', electionId)
    .in('id', session.voterIds)
    .maybeSingle();

  if (!voter) {
    return NextResponse.json({ error: 'Data pemilih untuk pemilihan ini tidak ditemukan.' }, { status: 404 });
  }

  // Eksekusi transaksi atomik di PostgreSQL dengan SELECT ... FOR UPDATE
  const { data: rpcRes, error } = await db.rpc('evoting_cast_vote', {
    p_election_id: electionId,
    p_voter_id: voter.id,
    p_candidate_id: candidateId,
    p_session_id: session.sessionId,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  const result = rpcRes as {
    ok?: boolean;
    code?: string;
    message?: string;
    voteId?: string;
    votedAt?: string;
    electionTitle?: string;
    candidateOrder?: number;
    candidateName?: string;
    candidatePairName?: string;
    isEmptyBox?: boolean;
  };

  if (!result?.ok) {
    return NextResponse.json(
      { error: result?.message || 'Gagal mengirim suara.', code: result?.code },
      { status: result?.code === 'ALREADY_VOTED' ? 409 : 400 }
    );
  }

  // Cek apakah semua pemilihan dalam sesi ini sudah selesai dipilih
  const { data: remainingVoters } = await db
    .from('evoting_voters')
    .select('id, has_voted')
    .in('id', session.voterIds);

  const allVoted = (remainingVoters || []).every((v) => Boolean(v.has_voted));

  // Jika semua pemilihan dalam sesi selesai dipilih, segera cabut sesi di DB (anti-replay)
  if (allVoted) {
    await db
      .from('evoting_voter_sessions')
      .update({ is_revoked: true })
      .eq('id', session.sessionId);
  }

  await logEvotingActivity({
    electionId,
    action: 'VOTE_CAST',
    actorId: voter.id,
    actorType: 'voter',
    actorName: String(voter.name),
    detail: { voteId: result.voteId, allVoted },
  });

  const res = NextResponse.json({
    ok: true,
    receipt: {
      voteId: result.voteId,
      votedAt: result.votedAt,
      electionId,
      electionTitle: result.electionTitle,
      candidateOrder: result.candidateOrder,
      candidateName: result.candidateName,
      candidatePairName: result.candidatePairName,
      isEmptyBox: result.isEmptyBox,
    },
    allVoted,
  });

  return allVoted ? clearVoterSessionCookie(res) : res;
}
