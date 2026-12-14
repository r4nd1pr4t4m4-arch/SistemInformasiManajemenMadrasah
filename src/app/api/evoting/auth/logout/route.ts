import { NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { clearVoterSessionCookie, getCurrentEvotingVoterSession } from '@/lib/evoting/session';

export async function POST() {
  try {
    const session = await getCurrentEvotingVoterSession();
    if (session && isEvotingSupabaseConfigured()) {
      const db = createEvotingSupabaseAdminClient();
      await db
        .from('evoting_voter_sessions')
        .update({ is_revoked: true })
        .eq('id', session.sessionId);
    }
  } catch (err) {
    console.error('[eVoting] auth/logout revoke error:', err instanceof Error ? err.message : err);
  }

  const res = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  return clearVoterSessionCookie(res);
}
