import { NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import { clearVoterSessionCookie, getCurrentEvotingVoterSession } from '@/lib/evoting/session';
import {
  getEvotingGlobalConfig,
  getEvotingInstitutionInfo,
  toPublicEvotingConfig,
} from '@/lib/evoting/config';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export async function GET() {
  const session = await getCurrentEvotingVoterSession();
  if (!session) {
    const res = NextResponse.json(
      { authenticated: false, error: 'Sesi bilik suara tidak ditemukan atau telah berakhir.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
    return clearVoterSessionCookie(res);
  }

  await syncEvotingElectionStatusesIfNeeded();
  const [config, institution] = await Promise.all([
    getEvotingGlobalConfig(),
    getEvotingInstitutionInfo(),
  ]);
  const publicConfig = toPublicEvotingConfig(config);

  if (config.MAINTENANCE_MODE) {
    return NextResponse.json(
      {
        error: 'Sistem eVoting sedang dalam mode pemeliharaan.',
        maintenance: true,
        config: publicConfig,
        institution,
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const [
    { data: voters, error: votersError },
    { data: elections, error: electionsError },
    { data: candidates, error: candidatesError },
  ] = await Promise.all([
    db
      .from('evoting_voters')
      .select('id, election_id, identifier, name, class_name, has_voted, voted_at')
      .in('id', session.voterIds)
      .eq('is_active', true),
    db
      .from('evoting_elections')
      .select('id, title, description, start_date, end_date, status, candidate_mode')
      .in('id', session.electionIds)
      .eq('is_active', true)
      .order('end_date', { ascending: true }),
    db
      .from('evoting_candidates')
      .select(
        'id, election_id, order_number, is_empty_box, name, photo_url, class_name, pair_name, pair_photo_url, pair_class_name, vision, mission, programs, additional_info'
      )
      .in('election_id', session.electionIds)
      .eq('is_active', true)
      .order('order_number', { ascending: true }),
  ]);

  if (votersError || electionsError || candidatesError) {
    console.error('[eVoting] voter/status DB query error:', {
      votersError: votersError?.message,
      electionsError: electionsError?.message,
      candidatesError: candidatesError?.message,
    });
    return NextResponse.json(
      { error: 'Gagal memuat data bilik suara saat ini. Silakan coba lagi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (!voters || voters.length === 0) {
    await db
      .from('evoting_voter_sessions')
      .update({ is_revoked: true })
      .eq('id', session.sessionId);
    const res = NextResponse.json(
      { authenticated: false, error: 'Akun pemilih Anda sudah tidak aktif. Silakan hubungi panitia.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
    return clearVoterSessionCookie(res);
  }

  const voterByElection = new Map<string, (typeof voters)[number]>();
  for (const v of voters) {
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

  const primaryVoter = voters[0];
  const items = (elections || [])
    .filter((el) => voterByElection.has(String(el.id)))
    .map((el) => {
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

  return NextResponse.json(
    {
      authenticated: true,
      config: publicConfig,
      institution,
      voter: {
        identifier: primaryVoter.identifier,
        name: primaryVoter.name,
        className: primaryVoter.class_name,
      },
      isMultiElection: items.length > 1,
      allVoted,
      elections: items,
    },
    { headers: NO_STORE_HEADERS }
  );
}
