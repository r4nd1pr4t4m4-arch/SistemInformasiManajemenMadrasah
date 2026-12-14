import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import {
  getEvotingGlobalConfig,
  getEvotingInstitutionInfo,
  toPublicEvotingConfig,
} from '@/lib/evoting/config';
import { isValidEvotingUuid } from '@/lib/evoting/crypto';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { fetchElectionResultSummary } from '@/lib/evoting/results';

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

  // Lapis 1: toggle global ALLOW_PUBLIC_RESULT
  if (!config.ALLOW_PUBLIC_RESULT) {
    return NextResponse.json(
      {
        available: false,
        reason: 'Hasil pemilihan belum dipublikasikan oleh panitia.',
        config: publicConfig,
        institution,
        elections: [],
        summary: null,
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  // Lapis 2: toggle per pemilihan show_result_public + wajib is_active = true
  const { data: electionsRaw, error: electionsError } = await db
    .from('evoting_elections')
    .select('id, title, status, end_date')
    .eq('is_active', true)
    .eq('show_result_public', true)
    .in('status', ['active', 'ended'])
    .order('end_date', { ascending: false });

  if (electionsError) {
    console.error('[eVoting] public/results elections query error:', electionsError.message);
    return NextResponse.json(
      { error: 'Gagal memuat hasil pemilihan saat ini. Silakan coba lagi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const elections = electionsRaw || [];
  if (elections.length === 0) {
    return NextResponse.json(
      {
        available: false,
        reason: 'Belum ada pemilihan yang hasil resminya dipublikasikan.',
        config: publicConfig,
        institution,
        elections: [],
        summary: null,
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const rawRequestedId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  const requestedId = isValidEvotingUuid(rawRequestedId) ? rawRequestedId : '';
  const selected =
    (requestedId ? elections.find((e) => e.id === requestedId) : null) || elections[0];

  const summary = await fetchElectionResultSummary(db, selected.id);
  if (!summary) {
    return NextResponse.json(
      {
        available: false,
        reason: 'Ringkasan hasil pemilihan tidak tersedia saat ini.',
        config: publicConfig,
        institution,
        elections,
        summary: null,
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  // Data minimization publik: sembunyikan breakdown per kelas pada endpoint publik
  // demi menjaga kerahasiaan suara pada kelas beranggotakan sedikit pemilih.
  const publicSummary = {
    ...summary,
    classBreakdown: [],
  };

  return NextResponse.json(
    {
      available: true,
      config: publicConfig,
      institution,
      elections,
      summary: publicSummary,
    },
    { headers: NO_STORE_HEADERS }
  );
}
