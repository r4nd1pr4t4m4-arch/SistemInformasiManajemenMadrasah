import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { isCbtCryptoConfigured } from '@/lib/cbt/crypto';

function isValidCronSecret(request: NextRequest): boolean {
  const expected =
    process.env.CBT_CRON_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  if (!expected) return false;

  const headerSecret = request.headers.get('x-cbt-cron-secret')?.trim();
  const authHeader = request.headers.get('authorization')?.trim();
  const bearerSecret = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : undefined;

  const provided = headerSecret || bearerSecret;
  if (!provided) return false;

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * GET /api/cbt/health
 * Healthcheck konektivitas Database CBT (DB-3) & keep-alive Supabase Free Tier.
 */
export async function GET(request: NextRequest) {
  const authorizedByCron = isValidCronSecret(request);
  if (!authorizedByCron) {
    const { errorResponse } = await requireApiRoles(['SUPERADMIN', 'OPERATOR']);
    if (errorResponse) return errorResponse;
  }

  const keyDiag = diagnoseCbtSupabaseKey();
  const cryptoDiag = isCbtCryptoConfigured();

  if (!keyDiag.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reason: keyDiag.reason,
        ...cryptoDiag,
        message: keyDiag.message,
      },
      { status: 503 }
    );
  }

  try {
    const startedAt = Date.now();
    const cbtDb = createCbtSupabaseAdminClient();

    const [configRes, examsRes, accountsRes] = await Promise.all([
      cbtDb.from('cbt_config').select('id', { count: 'exact', head: true }),
      cbtDb.from('cbt_exams').select('id', { count: 'exact', head: true }).eq('status', 'ACTIVE'),
      cbtDb.from('cbt_student_accounts').select('id', { count: 'exact', head: true }),
    ]);

    if (configRes.error) {
      return apiErrorResponse(
        configRes.error,
        'Gagal terhubung ke tabel cbt_config pada DB CBT (DB-3). Pastikan migrasi supabase-cbt/migrations/0001_cbt_init.sql sudah dijalankan.',
        503,
        'GET /api/cbt/health (cbt_config)'
      );
    }

    return NextResponse.json({
      ok: true,
      configured: true,
      ...cryptoDiag,
      latencyMs: Date.now() - startedAt,
      activeExamsCount: examsRes.count ?? 0,
      studentAccountsCount: accountsRes.count ?? 0,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal menghubungi Database CBT (DB-3).',
      503,
      'GET /api/cbt/health'
    );
  }
}
