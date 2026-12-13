import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { getEvotingGlobalConfig, getEvotingInstitutionInfo } from '@/lib/evoting/config';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { fetchElectionResultSummary } from '@/lib/evoting/results';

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

  // Lapis 1: toggle global ALLOW_PUBLIC_RESULT
  if (!config.ALLOW_PUBLIC_RESULT) {
    return NextResponse.json({
      available: false,
      reason: 'Hasil pemilihan belum dipublikasikan oleh panitia.',
      config,
      institution,
      elections: [],
      summary: null,
    });
  }

  const db = createEvotingSupabaseAdminClient();
  // Lapis 2: toggle per pemilihan show_result_public
  const { data: electionsRaw } = await db
    .from('evoting_elections')
    .select('id, title, status, start_date, end_date')
    .eq('show_result_public', true)
    .in('status', ['active', 'ended'])
    .order('end_date', { ascending: false });

  const elections = electionsRaw || [];
  if (elections.length === 0) {
    return NextResponse.json({
      available: false,
      reason: 'Belum ada pemilihan yang hasil resminya dipublikasikan.',
      config,
      institution,
      elections: [],
      summary: null,
    });
  }

  const requestedId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  const selected =
    (requestedId ? elections.find((e) => e.id === requestedId) : null) || elections[0];

  const summary = await fetchElectionResultSummary(db, selected.id);

  return NextResponse.json({
    available: Boolean(summary),
    config,
    institution,
    elections,
    summary,
  });
}
