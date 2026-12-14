import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import {
  getEvotingGlobalConfig,
  getEvotingInstitutionInfo,
  toPublicEvotingConfig,
} from '@/lib/evoting/config';
import { isValidEvotingUuid } from '@/lib/evoting/crypto';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };

export async function GET(req: NextRequest) {
  if (!isEvotingSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Modul eVoting belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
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
  const { data: electionsRaw, error: electionsError } = await db
    .from('evoting_elections')
    .select('id, title, description, start_date, end_date, status, candidate_mode')
    .eq('is_active', true)
    .in('status', ['active', 'upcoming'])
    .order('start_date', { ascending: true });

  if (electionsError) {
    console.error('[eVoting] public/candidates elections query error:', electionsError.message);
    return NextResponse.json(
      { error: 'Gagal memuat daftar pemilihan saat ini. Silakan coba lagi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const now = Date.now();
  // Aturan H-7: active selalu tampil; upcoming tampil mulai 7 hari sebelum start_date
  const eligibleElections = (electionsRaw || []).filter((e) => {
    if (e.status === 'active') return true;
    const startMs = new Date(e.start_date).getTime();
    return Number.isFinite(startMs) && startMs - now <= SEVEN_DAYS_MS;
  });

  if (eligibleElections.length === 0) {
    return NextResponse.json(
      {
        config: publicConfig,
        institution,
        elections: [],
        selectedElection: null,
        candidates: [],
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const rawRequestedId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  const requestedId = isValidEvotingUuid(rawRequestedId) ? rawRequestedId : '';
  const selected =
    (requestedId ? eligibleElections.find((e) => e.id === requestedId) : null) ||
    eligibleElections.find((e) => e.status === 'active') ||
    eligibleElections[0];

  const { data: candidates, error: candidatesError } = await db
    .from('evoting_candidates')
    .select(
      'id, order_number, is_empty_box, name, photo_url, class_name, pair_name, pair_photo_url, pair_class_name, vision, mission, programs, additional_info'
    )
    .eq('election_id', selected.id)
    .eq('is_active', true)
    .order('order_number', { ascending: true });

  if (candidatesError) {
    console.error('[eVoting] public/candidates candidates query error:', candidatesError.message);
    return NextResponse.json(
      { error: 'Gagal memuat daftar kandidat saat ini. Silakan coba lagi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const normalizedCandidates = (candidates || []).map((c) => ({
    ...c,
    photo_url: toPublicMediaProxyUrl(c.photo_url),
    pair_photo_url: toPublicMediaProxyUrl(c.pair_photo_url),
  }));

  return NextResponse.json(
    {
      config: publicConfig,
      institution,
      elections: eligibleElections,
      selectedElection: selected,
      candidates: normalizedCandidates,
    },
    { headers: NO_STORE_HEADERS }
  );
}
