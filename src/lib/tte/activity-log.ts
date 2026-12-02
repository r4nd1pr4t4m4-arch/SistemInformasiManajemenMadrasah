import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getRequestClientIp } from '@/lib/security/captcha-server';
import { recordAuditLog } from '@/lib/security/audit-log';
import type { AuthenticatedSession } from '@/lib/auth/session';
import type { TteActivityAction } from '@/lib/domain/tte';

export interface RecordTteActivityInput {
  session: AuthenticatedSession;
  request?: Request;
  tteDocumentId?: string | null;
  referenceCode?: string | null;
  action: TteActivityAction;
  summary: string;
  metadata?: Record<string, unknown>;
}

/**
 * Mencatat aktivitas TTE ke `tte_activity_logs` sekaligus ke `security_audit_logs`
 * untuk kebutuhan audit trail lengkap (siapa mengajukan, menyetujui, menolak, mencabut, dll.).
 */
export async function recordTteActivity(input: RecordTteActivityInput): Promise<void> {
  if (!isSupabaseAdminConfigured()) return;

  const ipAddress = input.request ? getRequestClientIp(input.request) : null;
  const userAgent = input.request
    ? (input.request.headers.get('user-agent') || '').slice(0, 280) || null
    : null;

  try {
    const supabase = createSupabaseAdminClient();
    const { error } = await supabase.from('tte_activity_logs').insert({
      tte_document_id: input.tteDocumentId ?? null,
      reference_code: input.referenceCode ?? null,
      action: input.action,
      actor_id: input.session.userId,
      actor_name: input.session.fullName || input.session.email || 'Pengguna',
      actor_email: input.session.email ?? null,
      actor_roles: input.session.roles,
      summary: input.summary,
      metadata: input.metadata ?? {},
      ip_address: ipAddress,
      user_agent: userAgent,
    });

    if (error) {
      console.error('[TTE ActivityLog] insert failed:', error.code, error.message);
    }
  } catch (err) {
    console.error('[TTE ActivityLog] unexpected error:', err);
  }

  await recordAuditLog({
    session: input.session,
    request: input.request,
    module: 'PERSURATAN_TTE',
    action: input.action,
    entityType: 'tte_documents',
    entityId: input.tteDocumentId ?? input.referenceCode ?? null,
    summary: input.summary,
    metadata: {
      referenceCode: input.referenceCode ?? null,
      ...(input.metadata ?? {}),
    },
  });
}

export async function recordPublicTteActivity(params: {
  request?: Request;
  tteDocumentId: string;
  referenceCode: string;
  action: 'PUBLIC_PDF_DOWNLOADED';
  summary: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  if (!isSupabaseAdminConfigured()) return;

  try {
    const supabase = createSupabaseAdminClient();
    const ipAddress = params.request ? getRequestClientIp(params.request) : null;
    const userAgent = params.request
      ? (params.request.headers.get('user-agent') || '').slice(0, 280) || null
      : null;

    await supabase.from('tte_activity_logs').insert({
      tte_document_id: params.tteDocumentId,
      reference_code: params.referenceCode,
      action: params.action,
      actor_id: null,
      actor_name: 'Publik (Verifikasi)',
      actor_email: null,
      actor_roles: ['UMUM'],
      summary: params.summary,
      metadata: params.metadata ?? {},
      ip_address: ipAddress,
      user_agent: userAgent,
    });
  } catch (err) {
    console.error('[TTE PublicActivityLog] unexpected error:', err);
  }
}
