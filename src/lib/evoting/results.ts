import type { SupabaseClient } from '@supabase/supabase-js';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import type {
  EvotingCandidateResultItem,
  EvotingCandidateRow,
  EvotingClassBreakdownItem,
  EvotingElectionResultSummary,
  EvotingElectionRow,
} from '@/lib/evoting/types';

export interface PureResultInput {
  election: EvotingElectionRow;
  candidates: EvotingCandidateRow[];
  voters: Array<{
    id: string;
    class_name: string;
    has_voted: boolean;
    is_active: boolean;
  }>;
  votes: Array<{
    candidate_id: string;
    voter_class_snapshot: string;
    weight_points_snapshot: number;
  }>;
}

/**
 * Fungsi murni (pure function) untuk menghitung hasil pemilihan, bobot poin per kelas,
 * pemenang/seri, dan breakdown partisipasi + suara per kelas per kandidat.
 */
export function computeEvotingResultSummary(input: PureResultInput): EvotingElectionResultSummary {
  const { election, candidates, voters, votes } = input;
  const activeVoters = voters.filter((v) => v.is_active);
  const totalVoters = activeVoters.length;
  const votedCount = activeVoters.filter((v) => v.has_voted).length;
  const notVotedCount = Math.max(0, totalVoters - votedCount);
  const participationRate =
    totalVoters > 0 ? Number(((votedCount / totalVoters) * 100).toFixed(2)) : 0;

  const classPointsMap: Record<string, number> = {};
  if (election.class_points && typeof election.class_points === 'object') {
    for (const [cls, val] of Object.entries(election.class_points)) {
      const n = Number(val);
      if (Number.isFinite(n) && n >= 1) {
        classPointsMap[cls] = Math.min(9999, Math.round(n));
      }
    }
  }

  const voteCountByCand = new Map<string, number>();
  const pointTotalByCand = new Map<string, number>();

  // Class map
  const classStats = new Map<
    string,
    {
      totalVoters: number;
      votedCount: number;
      totalPoints: number;
      candidateVotes: Record<string, number>;
      candidatePoints: Record<string, number>;
    }
  >();

  const ensureClass = (className: string) => {
    const key = className.trim() || 'Umum';
    if (!classStats.has(key)) {
      classStats.set(key, {
        totalVoters: 0,
        votedCount: 0,
        totalPoints: 0,
        candidateVotes: {},
        candidatePoints: {},
      });
    }
    return classStats.get(key)!;
  };

  for (const v of activeVoters) {
    const entry = ensureClass(v.class_name);
    entry.totalVoters += 1;
    if (v.has_voted) entry.votedCount += 1;
  }

  let totalVotes = 0;
  let totalPoints = 0;

  for (const vote of votes) {
    const cid = String(vote.candidate_id);
    const cls = String(vote.voter_class_snapshot || '').trim() || 'Umum';
    const dynamicWeight = election.use_class_points ? classPointsMap[cls] ?? 1 : 1;
    const weight = election.use_class_points
      ? Math.max(1, dynamicWeight)
      : 1;

    totalVotes += 1;
    totalPoints += weight;

    voteCountByCand.set(cid, (voteCountByCand.get(cid) || 0) + 1);
    pointTotalByCand.set(cid, (pointTotalByCand.get(cid) || 0) + weight);

    const clsEntry = ensureClass(cls);
    clsEntry.totalPoints += weight;
    clsEntry.candidateVotes[cid] = (clsEntry.candidateVotes[cid] || 0) + 1;
    clsEntry.candidatePoints[cid] = (clsEntry.candidatePoints[cid] || 0) + weight;
  }

  const candidateItems: EvotingCandidateResultItem[] = candidates
    .filter((c) => c.is_active)
    .map((c) => {
      const vc = voteCountByCand.get(c.id) || 0;
      const pt = pointTotalByCand.get(c.id) || 0;
      return {
        candidateId: c.id,
        orderNumber: c.order_number,
        isEmptyBox: Boolean(c.is_empty_box),
        name: c.name,
        className: c.class_name || '',
        photoUrl: toPublicMediaProxyUrl(c.photo_url || ''),
        pairName: c.pair_name || '',
        pairClassName: c.pair_class_name || '',
        pairPhotoUrl: toPublicMediaProxyUrl(c.pair_photo_url || ''),
        voteCount: vc,
        votePercentage: totalVotes > 0 ? Number(((vc / totalVotes) * 100).toFixed(2)) : 0,
        pointTotal: pt,
        pointPercentage: totalPoints > 0 ? Number(((pt / totalPoints) * 100).toFixed(2)) : 0,
        rank: 1,
      };
    });

  // Sort by primary metric (points if use_class_points else votes), tie-break by votes then orderNumber
  candidateItems.sort((a, b) => {
    const primaryA = election.use_class_points ? a.pointTotal : a.voteCount;
    const primaryB = election.use_class_points ? b.pointTotal : b.voteCount;
    if (primaryB !== primaryA) return primaryB - primaryA;
    if (b.voteCount !== a.voteCount) return b.voteCount - a.voteCount;
    return a.orderNumber - b.orderNumber;
  });

  // Assign competition ranks
  for (let i = 0; i < candidateItems.length; i += 1) {
    if (i === 0) {
      candidateItems[i].rank = 1;
    } else {
      const prev = candidateItems[i - 1];
      const curr = candidateItems[i];
      const prevScore = election.use_class_points ? prev.pointTotal : prev.voteCount;
      const currScore = election.use_class_points ? curr.pointTotal : curr.voteCount;
      curr.rank = currScore === prevScore ? prev.rank : i + 1;
    }
  }

  let winner: EvotingCandidateResultItem | null = null;
  let isTie = false;
  let tiedCandidates: EvotingCandidateResultItem[] = [];

  if (candidateItems.length > 0 && totalVotes > 0) {
    const topScore = election.use_class_points
      ? candidateItems[0].pointTotal
      : candidateItems[0].voteCount;
    if (topScore > 0) {
      const leaders = candidateItems.filter(
        (c) => (election.use_class_points ? c.pointTotal : c.voteCount) === topScore
      );
      if (leaders.length === 1) {
        winner = leaders[0];
      } else if (leaders.length > 1) {
        isTie = true;
        tiedCandidates = leaders;
      }
    }
  }

  const classBreakdown: EvotingClassBreakdownItem[] = Array.from(classStats.entries())
    .map(([className, data]) => {
      const notVoted = Math.max(0, data.totalVoters - data.votedCount);
      const rate =
        data.totalVoters > 0 ? Number(((data.votedCount / data.totalVoters) * 100).toFixed(2)) : 0;
      const weight = election.use_class_points ? classPointsMap[className] ?? 1 : 1;
      return {
        className,
        totalVoters: data.totalVoters,
        votedCount: data.votedCount,
        notVotedCount: notVoted,
        participationRate: rate,
        pointWeight: weight,
        totalPoints: data.totalPoints,
        candidateVotes: data.candidateVotes,
        candidatePoints: data.candidatePoints,
      };
    })
    .sort((a, b) => a.className.localeCompare(b.className, 'id', { numeric: true }));

  return {
    election: {
      id: election.id,
      title: election.title,
      description: election.description || '',
      startDate: election.start_date,
      endDate: election.end_date,
      status: election.status,
      isActive: election.is_active,
      showResultPublic: election.show_result_public,
      candidateMode: election.candidate_mode,
      useClassPoints: election.use_class_points,
      classPoints: classPointsMap,
    },
    stats: {
      totalVoters,
      votedCount,
      notVotedCount,
      participationRate,
      totalVotes,
      totalPoints,
    },
    candidates: candidateItems,
    winner,
    isTie,
    tiedCandidates,
    classBreakdown,
    updatedAt: new Date().toISOString(),
  };
}

export async function fetchElectionResultSummary(
  db: SupabaseClient,
  electionId: string
): Promise<EvotingElectionResultSummary | null> {
  const { data: election } = await db
    .from('evoting_elections')
    .select('*')
    .eq('id', electionId)
    .maybeSingle();

  if (!election) return null;

  const [{ data: candidates }, { data: voters }, { data: votes }] = await Promise.all([
    db
      .from('evoting_candidates')
      .select('*')
      .eq('election_id', electionId)
      .order('order_number', { ascending: true }),
    db
      .from('evoting_voters')
      .select('id, class_name, has_voted, is_active')
      .eq('election_id', electionId),
    db
      .from('evoting_votes')
      .select('candidate_id, voter_class_snapshot, weight_points_snapshot')
      .eq('election_id', electionId),
  ]);

  return computeEvotingResultSummary({
    election: election as EvotingElectionRow,
    candidates: (candidates || []) as EvotingCandidateRow[],
    voters: (voters || []) as Array<{
      id: string;
      class_name: string;
      has_voted: boolean;
      is_active: boolean;
    }>,
    votes: (votes || []) as Array<{
      candidate_id: string;
      voter_class_snapshot: string;
      weight_points_snapshot: number;
    }>,
  });
}
