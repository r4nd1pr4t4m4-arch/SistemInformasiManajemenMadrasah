import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  createSurveySupabaseAdminClient,
  diagnoseSurveySupabaseKey,
} from '@/lib/supabase/survey-admin';
import { syncSurveyPeriodSchedules } from '@/lib/survei/server-service';

function isValidCronSecret(request: NextRequest): boolean {
  const expected =
    process.env.SURVEY_CRON_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  if (!expected) return false;

  const headerSecret = request.headers.get('x-survey-cron-secret')?.trim();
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
 * GET /api/survei/health
 * - Berfungsi sebagai healthcheck konektivitas DB Survei (DB-2), verifikasi seed bank instrumen,
 *   sekaligus keep-alive ringan untuk mencegah auto-pause pada Supabase Free Tier.
 * - Akses: Header cron secret (SURVEY_CRON_SECRET / CRON_SECRET) atau login SUPERADMIN / OPERATOR.
 */
export async function GET(request: NextRequest) {
  const authorizedByCron = isValidCronSecret(request);

  if (!authorizedByCron) {
    const { errorResponse } = await requireApiRoles(['SUPERADMIN', 'OPERATOR']);
    if (errorResponse) return errorResponse;
  }

  const keyDiag = diagnoseSurveySupabaseKey();
  const pepperConfigured =
    (process.env.SURVEY_ANONYMITY_PEPPER?.trim().length ?? 0) >= 16;

  if (!keyDiag.ok) {
    return NextResponse.json(
      {
        ok: false,
        configured: false,
        reason: keyDiag.reason,
        pepperConfigured,
        message: keyDiag.message,
      },
      { status: 503 }
    );
  }

  try {
    const startedAt = Date.now();
    const surveyDb = createSurveySupabaseAdminClient();
    const scheduleSync = await syncSurveyPeriodSchedules(surveyDb);

    const [questionResult, periodResult] = await Promise.all([
      surveyDb
        .from('survey_question_bank')
        .select('code', { count: 'exact', head: true }),
      surveyDb
        .from('survey_periods')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'OPEN'),
    ]);

    if (questionResult.error) {
      return apiErrorResponse(
        questionResult.error,
        'Gagal terhubung ke tabel survey_question_bank pada DB Survei. Pastikan migrasi SQL sudah dijalankan.',
        503,
        'GET /api/survei/health (question_bank)'
      );
    }

    if (periodResult.error) {
      return apiErrorResponse(
        periodResult.error,
        'Gagal terhubung ke tabel survey_periods pada DB Survei.',
        503,
        'GET /api/survei/health (periods)'
      );
    }

    const latencyMs = Date.now() - startedAt;

    return NextResponse.json({
      ok: true,
      configured: true,
      pepperConfigured,
      latencyMs,
      questionBankCount: questionResult.count ?? 0,
      expectedQuestionBankCount: 108,
      openPeriodsCount: periodResult.count ?? 0,
      scheduleSync,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal menghubungi Database Survei (DB-2).',
      503,
      'GET /api/survei/health'
    );
  }
}
