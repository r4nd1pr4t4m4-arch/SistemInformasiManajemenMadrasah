import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';

let lastSyncAtMs = 0;
const SYNC_THROTTLE_MS = 30_000;

/**
 * Lazy auto-sync status pemilihan (upcoming -> active, active -> ended)
 * yang di-throttle 30 detik agar hemat query sekaligus tepat waktu di Vercel Hobby.
 */
export async function syncEvotingElectionStatusesIfNeeded(force = false): Promise<{
  synced: boolean;
  activated: number;
  ended: number;
}> {
  if (!isEvotingSupabaseConfigured()) {
    return { synced: false, activated: 0, ended: 0 };
  }

  const now = Date.now();
  if (!force && now - lastSyncAtMs < SYNC_THROTTLE_MS) {
    return { synced: false, activated: 0, ended: 0 };
  }

  lastSyncAtMs = now;
  try {
    const db = createEvotingSupabaseAdminClient();
    const { data, error } = await db.rpc('evoting_sync_election_statuses');
    if (error || !data) {
      return { synced: false, activated: 0, ended: 0 };
    }
    const payload = data as { activated?: number; ended?: number };
    return {
      synced: true,
      activated: Number(payload.activated || 0),
      ended: Number(payload.ended || 0),
    };
  } catch {
    return { synced: false, activated: 0, ended: 0 };
  }
}
