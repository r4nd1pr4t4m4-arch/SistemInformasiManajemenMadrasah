import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';

export async function GET(req: NextRequest) {
  const expectedSecret = process.env.EVOTING_CRON_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (expectedSecret && bearer !== expectedSecret) {
    return NextResponse.json({ error: 'Unauthorized cron request.' }, { status: 401 });
  }

  if (!isEvotingSupabaseConfigured()) {
    return NextResponse.json({ ok: true, skipped: true, reason: 'EVOTING_SUPABASE_NOT_CONFIGURED' });
  }

  const db = createEvotingSupabaseAdminClient();
  const nowIso = new Date().toISOString();
  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  // 1. Keepalive & force sync jadwal pemilihan
  const syncResult = await syncEvotingElectionStatusesIfNeeded(true);

  // 2. Cleanup sesi kedaluwarsa, login attempt lama, dan log >90 hari
  const [sessionsDel, attemptsDel, logsDel] = await Promise.all([
    db.from('evoting_voter_sessions').delete().lt('expires_at', nowIso),
    db.from('evoting_login_attempts').delete().lt('updated_at', oneDayAgo),
    db.from('evoting_logs').delete().lt('created_at', ninetyDaysAgo),
  ]);

  return NextResponse.json({
    ok: true,
    keepalive: true,
    sync: syncResult,
    cleanup: {
      sessionsError: sessionsDel.error?.message || null,
      attemptsError: attemptsDel.error?.message || null,
      logsError: logsDel.error?.message || null,
    },
    ranAt: nowIso,
  });
}
