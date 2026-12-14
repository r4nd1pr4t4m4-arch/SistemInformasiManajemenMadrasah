import { NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import {
  getEvotingGlobalConfig,
  getEvotingInstitutionInfo,
  toPublicEvotingConfig,
} from '@/lib/evoting/config';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export async function GET() {
  const [config, institution] = await Promise.all([
    getEvotingGlobalConfig(),
    getEvotingInstitutionInfo(),
  ]);
  const publicConfig = toPublicEvotingConfig(config);

  if (!isEvotingSupabaseConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        config: publicConfig,
        institution,
        activeElections: [],
        upcomingElections: [],
        publicResultElections: [],
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  await syncEvotingElectionStatusesIfNeeded();
  const db = createEvotingSupabaseAdminClient();
  const { data: elections } = await db
    .from('evoting_elections')
    .select('id, title, description, start_date, end_date, status, show_result_public')
    .eq('is_active', true)
    .in('status', ['active', 'upcoming', 'ended'])
    .order('start_date', { ascending: true });

  const now = Date.now();
  const list = elections || [];
  const activeElections = list.filter((e) => e.status === 'active');
  const upcomingElections = list.filter((e) => {
    if (e.status !== 'upcoming') return false;
    const startMs = new Date(e.start_date).getTime();
    return Number.isFinite(startMs) && startMs - now <= SEVEN_DAYS_MS;
  });
  const publicResultElections = config.ALLOW_PUBLIC_RESULT
    ? list.filter((e) => e.show_result_public && (e.status === 'active' || e.status === 'ended'))
    : [];

  return NextResponse.json(
    {
      configured: true,
      config: publicConfig,
      institution,
      activeElections,
      upcomingElections,
      publicResultElections,
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
