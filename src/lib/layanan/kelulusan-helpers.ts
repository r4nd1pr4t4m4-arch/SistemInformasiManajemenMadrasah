import { createLayananSupabaseAdminClient } from '@/lib/supabase/layanan-admin';
import { DEFAULT_PREDICATE_RULES, type PredicateRule } from './types';

export const LAYANAN_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidLayananUuid(raw: string | null | undefined): boolean {
  return Boolean(raw && LAYANAN_UUID_RE.test(raw.trim()));
}

export function sanitizePredicateRules(raw: unknown): PredicateRule[] {
  if (!Array.isArray(raw) || raw.length === 0) return DEFAULT_PREDICATE_RULES;
  const cleaned: PredicateRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = String(rec.label || '').trim().slice(0, 60);
    const min = Number(rec.min);
    const max = Number(rec.max);
    if (!label || !Number.isFinite(min) || !Number.isFinite(max) || max < min) continue;
    cleaned.push({ label, min, max });
  }
  return cleaned.length > 0 ? cleaned : DEFAULT_PREDICATE_RULES;
}

export async function logKelulusanAudit(params: {
  periodId?: string | null;
  action: string;
  actorUserId?: string | null;
  actorName?: string | null;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    const db = createLayananSupabaseAdminClient();
    await db.from('kelulusan_audit_logs').insert({
      period_id: params.periodId || null,
      action: params.action,
      actor_user_id: params.actorUserId || null,
      actor_name: params.actorName || null,
      details_json: params.details || {},
    });
  } catch {
    // Non-blocking audit log
  }
}
