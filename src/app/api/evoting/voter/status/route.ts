import { NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import { getCurrentEvotingVoterSession } from '@/lib/evoting/session';
import { getEvotingGlobalConfig, getEvotingInstitutionInfo } from '@/lib/evoting/config';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';

export async function GET() {
  const session = await getCurrentEvotingVoterSession();
  if (!session) {
    return NextResponse.json({ authenticated: false, error: 'Sesi bilik suara tidak ditemukan atau telah berakhir.' }, { status: 401 });
  }

  await syncEvotingElectionStatusesIfNeeded();
  const [config, institution] = await Promise.all([
    getEvotingGlobalConfig(),
    getEvotingInstitutionInfo(),
  ]);

  if (config.MAINTENANCE_MODE) {
    return NextResponse.json({ error: 'Sistem eVoting sedang dalam mode pemeliharaan.' }, { status: 503 });
  }

  const db = createEvotingSupabaseAdminClient();
  const [{ data: voters }, { data: elections }, { data: candidates }] = await Promise.all([
    db.from('evoting_voters').select('*').in('id', session.voterIds),
    db
      .from('evoting_elections')
      .select('id, title, description, start_date, end_date, status, is_active, candidate_mode')
      .in('id', session.electionIds)
      .order('end_date', { ascending: true }),
    db
      .from('evoting_candidates')
      .select('id, election_id, order_number, is_empty_box, name, photo_url, class_name, pair_name, pair_photo_url, pair_class_name, vision, mission, programs, additional_info')
      .in('election_id', session.electionIds)
      .eq('is_active', true)
      .order('order_number', { ascending: true }),
  ]);

  const voterByElection = new Map<string, (typeof voters extends Array<infer T> | null ? T : never)>();
  for (const v of voters || []) {
    voterByElection.set(String(v.election_id), v);
  }

  const candidatesByElection = new Map<string, typeof candidates>();
  for (const c of candidates || []) {
    const eid = String(c.election_id);
    const arr = candidatesByElection.get(eid) || [];
    arr.push({
      ...c,
      photo_url: toPublicMediaProxyUrl(c.photo_url),
      pair_photo_url: toPublicMediaProxyUrl(c.pair_photo_url),
    });
    candidatesByElection.set(eid, arr);
  }

  const primaryVoter = (voters || [])[0];
  const items = (elections || []).map((el) => {
    const v = voterByElection.get(String(el.id));
    return {
      election: el,
      voterId: v?.id || null,
      hasVoted: Boolean(v?.has_voted),
      votedAt: v?.voted_at || null,
      candidates: candidatesByElection.get(String(el.id)) || [],
    };
  });

  const allVoted = items.length > 0 && items.every((i) => i.hasVoted);

  return NextResponse.json({
    authenticated: true,
    config,
    institution,
    voter: primaryVoter
      ? {
          identifier: primaryVoter.identifier,
          name: primaryVoter.name,
          className: primaryVoter.class_name,
        }
      : { identifier: session.identifier, name: 'Pemilih', className: '' },
    isMultiElection: items.length > 1,
    allVoted,
    elections: items,
  });
}
