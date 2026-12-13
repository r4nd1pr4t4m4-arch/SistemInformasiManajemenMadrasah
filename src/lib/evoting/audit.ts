import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import type { EvotingLogLevel } from '@/lib/evoting/types';

export interface LogEvotingParams {
  electionId?: string | null;
  level?: EvotingLogLevel;
  action: string;
  actorId?: string | null;
  actorType?: 'admin' | 'voter' | 'system';
  actorName?: string;
  detail?: Record<string, unknown>;
}

export async function logEvotingActivity(params: LogEvotingParams): Promise<void> {
  if (!isEvotingSupabaseConfigured()) return;
  try {
    const db = createEvotingSupabaseAdminClient();
    await db.from('evoting_logs').insert({
      election_id: params.electionId || null,
      level: params.level || 'INFO',
      action: params.action,
      actor_id: params.actorId || null,
      actor_type: params.actorType || 'system',
      actor_name: params.actorName || '',
      detail: params.detail || {},
    });
  } catch {
    // Jangan ganggu alur utama jika pencatatan log gagal
  }
}
