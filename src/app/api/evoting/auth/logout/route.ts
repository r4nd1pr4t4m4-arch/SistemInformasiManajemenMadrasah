import { NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { clearVoterSessionCookie, getCurrentEvotingVoterSession } from '@/lib/evoting/session';

export async function POST() {
  const session = await getCurrentEvotingVoterSession();
  if (session && isEvotingSupabaseConfigured()) {
    const db = createEvotingSupabaseAdminClient();
    await db
      .from('evoting_voter_sessions')
      .update({ is_revoked: true })
      .eq('id', session.sessionId);
  }

  const res = NextResponse.json({ ok: true });
  return clearVoterSessionCookie(res);
}
