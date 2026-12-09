import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { PERMISSIONS, requireApiRoles } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  createSurveySupabaseAdminClient,
  isSurveySupabaseConfigured,
} from '@/lib/supabase/survey-admin';
import { UUID_REGEX } from '@/lib/survei/server-service';

const overrideSchema = z.object({
  responseId: z.string().uuid('ID respons tidak valid.'),
  nextStatus: z.enum(['VALID', 'EXCLUDED']),
  reason: z
    .string()
    .trim()
    .min(5, 'Tuliskan alasan singkat peninjauan (minimal 5 karakter).')
    .max(300, 'Alasan maksimal 300 karakter.'),
});

/**
 * GET /api/survei/reports/qc-review?periodId=<uuid>&status=SUSPECT|EXCLUDED|ALL
 * Menampilkan antrean tinjauan kualitas secara 100% ANONIM (tanpa identitas responden).
 */
export async function GET(request: NextRequest) {
  const { errorResponse } = await requireApiRoles(PERMISSIONS.SURVEI_QC_REVIEW);
  if (errorResponse) return errorResponse;

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json({ configured: false, items: [] });
  }

  try {
    const periodId = request.nextUrl.searchParams.get('periodId');
    if (!periodId || !UUID_REGEX.test(periodId)) {
      return NextResponse.json(
        { error: 'Parameter periodId wajib berupa UUID yang valid.' },
        { status: 400 }
      );
    }

    const statusParam = (
      request.nextUrl.searchParams.get('status') || 'SUSPECT'
    ).toUpperCase();

    const surveyDb = createSurveySupabaseAdminClient();
    let query = surveyDb
      .from('survey_responses')
      .select(
        'id, respondent_group, module_code, classroom_name_snapshot, gtk_category_snapshot, target_subject_name_snapshot, target_gtk_name_snapshot, numeric_avg, duration_seconds, score_min, score_max, score_std_dev, attention_check_passed, qc_flags, qc_penalty_score, quality_status, qc_overridden_by_name_snapshot, qc_override_reason, qc_overridden_at, submitted_date'
      )
      .eq('period_id', periodId)
      .order('qc_penalty_score', { ascending: false })
      .limit(150);

    if (statusParam === 'SUSPECT' || statusParam === 'EXCLUDED') {
      query = query.eq('quality_status', statusParam);
    } else {
      query = query.in('quality_status', ['SUSPECT', 'EXCLUDED']);
    }

    const { data, error } = await query;
    if (error) {
      return apiErrorResponse(
        error,
        'Gagal memuat daftar tinjauan Quality Control.',
        500,
        'GET /api/survei/reports/qc-review'
      );
    }

    return NextResponse.json({
      configured: true,
      items: data ?? [],
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat tinjauan kualitas.',
      500,
      'GET /api/survei/reports/qc-review'
    );
  }
}

/**
 * PATCH /api/survei/reports/qc-review
 * Override manual status SUSPECT -> VALID atau EXCLUDED (tercatat di audit log).
 */
export async function PATCH(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_QC_REVIEW
  );
  if (errorResponse) return errorResponse;

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Survei (DB-2) belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = overrideSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Payload tidak valid.' },
        { status: 400 }
      );
    }

    const { responseId, nextStatus, reason } = parsed.data;
    const surveyDb = createSurveySupabaseAdminClient();

    const { data: existing, error: fetchErr } = await surveyDb
      .from('survey_responses')
      .select('id, module_code, quality_status')
      .eq('id', responseId)
      .maybeSingle();

    if (fetchErr) {
      return apiErrorResponse(
        fetchErr,
        'Gagal memverifikasi status Quality Control respons.',
        503,
        'PATCH /api/survei/reports/qc-review (fetch)'
      );
    }

    if (!existing) {
      return NextResponse.json(
        { error: 'Respons survei tidak ditemukan.' },
        { status: 404 }
      );
    }

    const { data: updated, error } = await surveyDb
      .from('survey_responses')
      .update({
        quality_status: nextStatus,
        qc_overridden_by_user_id: session.userId,
        qc_overridden_by_name_snapshot: session.fullName || session.email,
        qc_override_reason: reason,
        qc_overridden_at: new Date().toISOString(),
      })
      .eq('id', responseId)
      .select('id, module_code, quality_status, qc_override_reason')
      .single();

    if (error) {
      if (error.code === 'PGRST116') {
        return NextResponse.json(
          { error: 'Respons survei tidak ditemukan.' },
          { status: 404 }
        );
      }
      return apiErrorResponse(
        error,
        'Gagal memperbarui status Quality Control respons.',
        500,
        'PATCH /api/survei/reports/qc-review'
      );
    }

    await recordAuditLog({
      session,
      request,
      module: 'SURVEI_EVALUASI',
      action: 'QC_OVERRIDE_STATUS',
      entityType: 'survey_responses',
      entityId: updated.id,
      summary: `Override QC respons anonim (${updated.module_code}) dari ${existing.quality_status} menjadi ${nextStatus}`,
      metadata: {
        previousStatus: existing.quality_status,
        nextStatus,
        reason,
      },
    });

    return NextResponse.json({ updated });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memperbarui status Quality Control.',
      500,
      'PATCH /api/survei/reports/qc-review'
    );
  }
}
