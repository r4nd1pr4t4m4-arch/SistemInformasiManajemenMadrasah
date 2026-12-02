import { NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { isCbtCryptoConfigured } from '@/lib/cbt/crypto';

function getWibTodayBounds(): { startOfDayIso: string; endOfDayIso: string; dateLabel: string } {
  const wibNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const yyyy = wibNow.getUTCFullYear();
  const mm = String(wibNow.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(wibNow.getUTCDate()).padStart(2, '0');
  const dateLabel = `${yyyy}-${mm}-${dd}`;
  return {
    startOfDayIso: `${dateLabel}T00:00:00.000+07:00`,
    endOfDayIso: `${dateLabel}T23:59:59.999+07:00`,
    dateLabel,
  };
}

export async function GET() {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_DASHBOARD_VIEW);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  const cryptoDiag = isCbtCryptoConfigured();

  const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
  const canManageParticipants = hasAnyRole(session, PERMISSIONS.CBT_PESERTA_MANAGE);
  const canManageTeacherModules = hasAnyRole(session, PERMISSIONS.CBT_TEACHER_MANAGE);
  const canMonitor = hasAnyRole(session, PERMISSIONS.CBT_MONITOR_VIEW);
  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const isSupervisor = Boolean(session.teacherAssignments?.isExamSupervisor);
  const isCommittee = Boolean(session.teacherAssignments?.isExamCommittee);

  const permissions = {
    canManageParticipants,
    canManageTeacherModules,
    canMonitor,
    canManageConfig,
  };

  const roleContext = {
    isAdmin,
    isSupervisor,
    isCommittee,
    primaryRole: session.primaryRole,
    fullName: session.fullName,
  };

  if (!diag.ok) {
    return NextResponse.json({
      ok: true,
      configured: false,
      message: diag.message,
      crypto: cryptoDiag,
      roleContext,
      permissions,
      institutionName: null,
      stats: {
        totalExams: 0,
        activeExams: 0,
        examsToday: 0,
        totalParticipants: 0,
        blockedParticipants: 0,
        inProgressAttempts: 0,
        pendingEssayAttempts: 0,
        mediaAssetsCount: 0,
      },
      todayExams: [],
      config: null,
      recentLogs: [],
      serverTime: new Date().toISOString(),
    });
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const { startOfDayIso, endOfDayIso } = getWibTodayBounds();

    const [
      totalExamsRes,
      activeExamsRes,
      todayExamsListRes,
      totalParticipantsRes,
      blockedParticipantsRes,
      inProgressRes,
      pendingEssayRes,
      mediaCountRes,
      configRes,
      logsRes,
      db1Extras,
    ] = await Promise.all([
      cbtDb.from('cbt_exams').select('id', { count: 'exact', head: true }),
      cbtDb.from('cbt_exams').select('id', { count: 'exact', head: true }).eq('status', 'ACTIVE'),
      cbtDb
        .from('cbt_exams')
        .select('id, title, category, subject_id, start_at, end_at, duration_minutes, status, require_pin, exam_pin, created_by')
        .or(`status.eq.ACTIVE,and(start_at.lte.${endOfDayIso},end_at.gte.${startOfDayIso})`)
        .order('start_at', { ascending: true })
        .limit(12),
      cbtDb.from('cbt_student_accounts').select('id', { count: 'exact', head: true }),
      cbtDb
        .from('cbt_student_accounts')
        .select('id', { count: 'exact', head: true })
        .eq('is_blocked', true),
      cbtDb
        .from('cbt_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'IN_PROGRESS'),
      cbtDb
        .from('cbt_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'SUBMITTED')
        .is('essay_graded_at', null),
      cbtDb.from('cbt_media_assets').select('id', { count: 'exact', head: true }),
      cbtDb
        .from('cbt_config')
        .select(
          'app_title, app_subtitle, question_input_start_at, question_input_end_at, show_exam_result, max_violations'
        )
        .eq('id', 'default')
        .maybeSingle(),
      cbtDb.from('cbt_admin_logs').select('*').order('created_at', { ascending: false }).limit(8),
      isSupabaseAdminConfigured()
        ? (async () => {
            const mainDb = createSupabaseAdminClient();
            const [{ data: inst }, { data: subjects }] = await Promise.all([
              mainDb.from('institution_settings').select('name').limit(1).maybeSingle(),
              mainDb.from('subjects').select('id, name'),
            ]);
            return {
              institutionName: (inst?.name as string | null) ?? null,
              subjectMap: new Map((subjects || []).map((s) => [s.id as string, s.name as string])),
            };
          })()
        : Promise.resolve({ institutionName: null, subjectMap: new Map<string, string>() }),
    ]);

    const firstError =
      totalExamsRes.error ||
      activeExamsRes.error ||
      todayExamsListRes.error ||
      totalParticipantsRes.error ||
      configRes.error;

    if (firstError) {
      return apiErrorResponse(
        firstError,
        'Gagal memuat ringkasan CBT. Pastikan migrasi SQL DB-3 (0001_cbt_init.sql) sudah dijalankan.',
        503,
        'GET /api/cbt/dashboard'
      );
    }

    const taughtSubjectIds = new Set(session.teacherAssignments?.taughtSubjectIds || []);
    const canViewAllExams = isAdmin || isSupervisor || isCommittee || session.primaryRole === 'KEPALA_LEMBAGA';

    const scopedTodayExams = (todayExamsListRes.data || [])
      .filter((ex) => {
        if (canViewAllExams) return true;
        return taughtSubjectIds.has(String(ex.subject_id || '')) || ex.created_by === session.userId;
      })
      .slice(0, 6)
      .map((ex) => ({
        id: ex.id as string,
        title: ex.title as string,
        category: ex.category as string,
        subject_name: db1Extras.subjectMap.get(String(ex.subject_id || '')) || 'Mata Pelajaran',
        start_at: ex.start_at as string,
        end_at: ex.end_at as string,
        duration_minutes: Number(ex.duration_minutes) || 60,
        status: ex.status as string,
        require_pin: Boolean(ex.require_pin),
        exam_pin: (ex.exam_pin as string | null) ?? null,
      }));

    return NextResponse.json({
      ok: true,
      configured: true,
      crypto: cryptoDiag,
      roleContext,
      permissions,
      institutionName: db1Extras.institutionName,
      stats: {
        totalExams: totalExamsRes.count ?? 0,
        activeExams: activeExamsRes.count ?? 0,
        examsToday: scopedTodayExams.length,
        totalParticipants: totalParticipantsRes.count ?? 0,
        blockedParticipants: blockedParticipantsRes.count ?? 0,
        inProgressAttempts: inProgressRes.count ?? 0,
        pendingEssayAttempts: pendingEssayRes.count ?? 0,
        mediaAssetsCount: mediaCountRes.count ?? 0,
      },
      todayExams: scopedTodayExams,
      config: configRes.data ?? null,
      recentLogs: logsRes.data ?? [],
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat dashboard CBT.', 500, 'GET /api/cbt/dashboard');
  }
}
