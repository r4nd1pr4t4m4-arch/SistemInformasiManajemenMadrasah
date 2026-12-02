import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedSession } from '@/lib/auth/session';

export interface LogCbtActivityInput {
  session: AuthenticatedSession;
  action: string;
  targetType: string;
  targetId?: string | null;
  summary: string;
  metadata?: Record<string, unknown>;
}

/**
 * Mencatat aktivitas penting modul CBT ke tabel cbt_admin_logs di DB-3.
 * Bersifat best-effort agar tidak menggagalkan transaksi utama jika logging gagal.
 */
export async function logCbtAdminActivity(
  cbtDb: SupabaseClient,
  input: LogCbtActivityInput
): Promise<void> {
  try {
    await cbtDb.from('cbt_admin_logs').insert({
      actor_user_id: input.session.userId,
      actor_name: input.session.fullName || input.session.email || 'Pengguna',
      actor_role: input.session.primaryRole,
      action: input.action,
      target_type: input.targetType,
      target_id: input.targetId ?? null,
      summary: input.summary,
      metadata_json: input.metadata ?? {},
    });
  } catch (err) {
    console.error('[CBT] Gagal mencatat cbt_admin_logs:', err);
  }
}
