import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { getEvotingGlobalConfig, getEvotingInstitutionInfo } from '@/lib/evoting/config';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export async function GET(req: NextRequest) {
  if (!isEvotingSupabaseConfigured()) {
    return NextResponse.json({ error: 'Modul eVoting belum dikonfigurasi.' }, { status: 503 });
  }

  await syncEvotingElectionStatusesIfNeeded();
  const [config, institution] = await Promise.all([
    getEvotingGlobalConfig(),
    getEvotingInstitutionInfo(),
  ]);

  if (config.MAINTENANCE_MODE) {
    return NextResponse.json(
      { error: 'Sistem eVoting sedang dalam mode pemeliharaan.', maintenance: true },
      { status: 503 }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: electionsRaw } = await db
    .from('evoting_elections')
    .select('id, title, description, start_date, end_date, status, is_active, candidate_mode')
    .eq('is_active', true)
    .in('status', ['active', 'upcoming'])
    .order('start_date', { ascending: true });

  const now = Date.now();
  // Aturan H-7: active selalu tampil; upcoming tampil mulai 7 hari sebelum start_date
  const eligibleElections = (electionsRaw || []).filter((e) => {
    if (e.status === 'active') return true;
    const startMs = new Date(e.start_date).getTime();
    return startMs - now <= SEVEN_DAYS_MS;
  });

  if (eligibleElections.length === 0) {
    return NextResponse.json({
      config,
      institution,
      elections: [],
      selectedElection: null,
      candidates: [],
    });
  }

  const requestedId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  const selected =
    (requestedId ? eligibleElections.find((e) => e.id === requestedId) : null) ||
    eligibleElections.find((e) => e.status === 'active') ||
    eligibleElections[0];

  const { data: candidates } = await db
    .from('evoting_candidates')
    .select('id, election_id, order_number, is_empty_box, name, photo_url, class_name, pair_name, pair_photo_url, pair_class_name, vision, mission, programs, additional_info')
    .eq('election_id', selected.id)
    .eq('is_active', true)
    .order('order_number', { ascending: true });

  const normalizedCandidates = (candidates || []).map((c) => ({
    ...c,
    photo_url: toPublicMediaProxyUrl(c.photo_url),
    pair_photo_url: toPublicMediaProxyUrl(c.pair_photo_url),
  }));

  return NextResponse.json({
    config,
    institution,
    elections: eligibleElections,
    selectedElection: selected,
    candidates: normalizedCandidates,
  });
}
