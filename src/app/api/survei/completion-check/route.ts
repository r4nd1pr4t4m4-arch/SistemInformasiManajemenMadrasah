import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { evaluateSurveyReportAccessGate } from '@/lib/domain/survei';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createSurveySupabaseAdminClient,
  isSurveySupabaseConfigured,
} from '@/lib/supabase/survey-admin';
import {
  getActiveOpenSurveyPeriod,
  resolveParentSurveyContext,
} from '@/lib/survei/server-service';

/**
 * GET /api/survei/completion-check?scope=siswa|orang-tua&studentId=<optional>
 * Mengecek gerbang blokir sementara halaman nilai/rapor:
 * - Portal Siswa: terbuka jika Siswa TUNTAS.
 * - Portal Orang Tua: terbuka jika Siswa TUNTAS DAN Orang Tua anak tersebut TUNTAS.
 * Bersifat graceful (fail-open) apabila DB Survei belum dikonfigurasi atau tidak ada periode OPEN.
 */
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(request: NextRequest) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS });
  }

  // SUPERADMIN tidak diblokir saat melakukan pratinjau halaman nilai
  if (session.roles.includes('SUPERADMIN')) {
    return NextResponse.json(
      {
        blocked: false,
        missingStudentSurvey: false,
        missingParentSurvey: false,
        message: null,
        periodTitle: null,
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json(
      {
        blocked: false,
        missingStudentSurvey: false,
        missingParentSurvey: false,
        message: null,
        periodTitle: null,
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const rawScope = (
    request.nextUrl.searchParams.get('scope') || 'siswa'
  ).toLowerCase();
  const viewerGroup: 'SISWA' | 'ORANG_TUA' =
    rawScope === 'orang-tua' ? 'ORANG_TUA' : 'SISWA';

  if (viewerGroup === 'SISWA' && !hasAnyRole(session, ['SISWA'])) {
    return NextResponse.json({ blocked: false, message: null }, { headers: NO_STORE_HEADERS });
  }
  if (viewerGroup === 'ORANG_TUA' && !hasAnyRole(session, ['ORANG_TUA'])) {
    return NextResponse.json({ blocked: false, message: null }, { headers: NO_STORE_HEADERS });
  }

  try {
    const surveyDb = createSurveySupabaseAdminClient();
    const activePeriod = await getActiveOpenSurveyPeriod(surveyDb);

    if (!activePeriod || !activePeriod.require_student_completion_for_report) {
      return NextResponse.json(
        {
          blocked: false,
          missingStudentSurvey: false,
          missingParentSurvey: false,
          message: null,
          periodTitle: activePeriod?.title ?? null,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    const mainDb = createSupabaseAdminClient();
    let targetStudentId: string | null = null;
    let targetStudentName: string | null = null;

    if (viewerGroup === 'SISWA') {
      const { data: studentRow } = await mainDb
        .from('students')
        .select('id, full_name')
        .eq('profile_id', session.userId)
        .limit(1)
        .maybeSingle();

      targetStudentId = studentRow?.id ?? null;
      targetStudentName = studentRow?.full_name ?? null;
    } else {
      const requestedStudentId = request.nextUrl.searchParams.get('studentId');
      const parentCtx = await resolveParentSurveyContext(
        mainDb,
        activePeriod,
        session.userId,
        requestedStudentId
      );
      targetStudentId = parentCtx.selectedChild?.studentId ?? null;
      targetStudentName = parentCtx.selectedChild?.fullName ?? null;
    }

    if (!targetStudentId) {
      return NextResponse.json(
        {
          blocked: false,
          missingStudentSurvey: false,
          missingParentSurvey: false,
          message: null,
          periodTitle: activePeriod.title,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    const { data: statuses } = await surveyDb
      .from('survey_completion_status')
      .select('respondent_group, status, completed_items_count, total_required_items')
      .eq('period_id', activePeriod.id)
      .eq('entity_id', targetStudentId)
      .in('respondent_group', ['SISWA', 'ORANG_TUA']);

    const studentRow = (statuses ?? []).find(
      (s) => s.respondent_group === 'SISWA'
    );
    const parentRow = (statuses ?? []).find(
      (s) => s.respondent_group === 'ORANG_TUA'
    );

    const gate = evaluateSurveyReportAccessGate({
      isPeriodOpen: true,
      requireCompletionForReport: true,
      viewerGroup,
      isStudentCompleted: studentRow?.status === 'TUNTAS',
      isParentCompleted: parentRow?.status === 'TUNTAS',
    });

    return NextResponse.json(
      {
        ...gate,
        periodTitle: activePeriod.title,
        studentName: targetStudentName,
        studentProgress: studentRow
          ? {
              completed: studentRow.completed_items_count,
              total: studentRow.total_required_items,
              status: studentRow.status,
            }
          : null,
        parentProgress: parentRow
          ? {
              completed: parentRow.completed_items_count,
              total: parentRow.total_required_items,
              status: parentRow.status,
            }
          : null,
        surveyPath:
          viewerGroup === 'SISWA'
            ? '/portal/siswa/survei'
            : '/portal/orang-tua/survei',
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    // Graceful degradation: gangguan DB Survei tidak memblokir halaman nilai
    console.error('[SIMMS Survey Completion Check] fallback open:', err);
    return NextResponse.json(
      {
        blocked: false,
        missingStudentSurvey: false,
        missingParentSurvey: false,
        message: null,
        periodTitle: null,
      },
      { headers: NO_STORE_HEADERS }
    );
  }
}
