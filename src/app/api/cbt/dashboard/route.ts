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
import { canExposeCbtExamPin, isValidUuid } from '@/lib/cbt/dashboard-helpers';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
};

const TODAY_EXAM_SELECT_COLUMNS =
  'id, title, category, subject_id, start_at, end_at, duration_minutes, status, require_pin, exam_pin, created_by';

const SAFE_LOG_SELECT_COLUMNS =
  'id, actor_user_id, actor_name, actor_role, action, target_type, target_id, summary, created_at';

interface RawExamRow {
  id: string;
  title: string;
  category: string;
  subject_id: string | null;
  start_at: string;
  end_at: string;
  duration_minutes: number | null;
  status: string;
  require_pin: boolean | null;
  exam_pin: string | null;
  created_by: string | null;
}

function getWibTodayBounds(): {
  startOfDayIso: string;
  endOfDayIso: string;
  startOfDayMs: number;
  endOfDayMs: number;
} {
  const wibNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const yyyy = wibNow.getUTCFullYear();
  const mm = String(wibNow.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(wibNow.getUTCDate()).padStart(2, '0');
  const dateLabel = `${yyyy}-${mm}-${dd}`;
  const startOfDayIso = `${dateLabel}T00:00:00.000+07:00`;
  const endOfDayIso = `${dateLabel}T23:59:59.999+07:00`;
  return {
    startOfDayIso,
    endOfDayIso,
    startOfDayMs: new Date(startOfDayIso).getTime(),
    endOfDayMs: new Date(endOfDayIso).getTime(),
  };
}

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

async function countAttemptsForExams(
  cbtDb: ReturnType<typeof createCbtSupabaseAdminClient>,
  examIds: string[],
  filter: { status: 'IN_PROGRESS' } | { status: 'SUBMITTED'; ungradedEssayOnly: true }
): Promise<{ count: number; error: unknown }> {
  if (examIds.length === 0) {
    return { count: 0, error: null };
  }

  let total = 0;
  let firstError: unknown = null;

  for (let i = 0; i < examIds.length; i += 100) {
    const chunk = examIds.slice(i, i + 100);
    let query = cbtDb
      .from('cbt_attempts')
      .select('id', { count: 'exact', head: true })
      .in('exam_id', chunk)
      .eq('status', filter.status);

    if ('ungradedEssayOnly' in filter && filter.ungradedEssayOnly) {
      query = query.is('essay_graded_at', null);
    }

    const { count, error } = await query;
    if (error && !firstError) {
      firstError = error;
    }
    total += count ?? 0;
  }

  return { count: total, error: firstError };
}

export async function GET() {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_DASHBOARD_VIEW);
  if (errorResponse || !session) {
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
    }
    return errorResponse!;
  }

  const diag = diagnoseCbtSupabaseKey();
  const cryptoDiag = isCbtCryptoConfigured();

  const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
  const isKepalaLembaga = hasAnyRole(session, ['KEPALA_LEMBAGA']);
  const canManageParticipants = hasAnyRole(session, PERMISSIONS.CBT_PESERTA_MANAGE);
  const canManageTeacherModules = hasAnyRole(session, PERMISSIONS.CBT_TEACHER_MANAGE);
  const canMonitor = hasAnyRole(session, PERMISSIONS.CBT_MONITOR_VIEW);
  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const isSupervisor = Boolean(session.teacherAssignments?.isExamSupervisor);
  const isCommittee = Boolean(session.teacherAssignments?.isExamCommittee);
  const canViewAllExams = isAdmin || isSupervisor || isCommittee || isKepalaLembaga;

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
    return jsonNoStore({
      ok: true,
      configured: false,
      message: canManageConfig
        ? diag.message
        : 'Layanan CBT sedang dalam konfigurasi oleh Administrator.',
      crypto: canManageConfig ? cryptoDiag : undefined,
      roleContext,
      permissions,
      statsScope: canViewAllExams ? 'ALL' : 'TEACHER_SCOPED',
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
      todayExamsTotal: 0,
      config: null,
      recentLogs: [],
      serverTime: new Date().toISOString(),
    });
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const { startOfDayIso, endOfDayIso, startOfDayMs, endOfDayMs } = getWibTodayBounds();

    const taughtSubjectIds = new Set(
      (session.teacherAssignments?.taughtSubjectIds || []).filter((id) => isValidUuid(id))
    );
    const taughtSubjectList = Array.from(taughtSubjectIds);
    const safeUserId = isValidUuid(session.userId) ? session.userId : '';

    const teacherExamsPromise = canViewAllExams
      ? null
      : (async () => {
          let query = cbtDb
            .from('cbt_exams')
            .select(TODAY_EXAM_SELECT_COLUMNS)
            .order('start_at', { ascending: true })
            .limit(500);

          if (safeUserId && taughtSubjectList.length > 0) {
            query = query.or(
              `created_by.eq.${safeUserId},subject_id.in.(${taughtSubjectList.join(',')})`
            );
          } else if (safeUserId) {
            query = query.eq('created_by', safeUserId);
          } else if (taughtSubjectList.length > 0) {
            query = query.in('subject_id', taughtSubjectList);
          } else {
            return { data: [] as RawExamRow[], error: null };
          }

          const { data, error } = await query;
          return { data: (data || []) as RawExamRow[], error };
        })();

    let logsQuery = cbtDb
      .from('cbt_admin_logs')
      .select(SAFE_LOG_SELECT_COLUMNS)
      .order('created_at', { ascending: false })
      .limit(8);

    if (!isAdmin && !isKepalaLembaga) {
      logsQuery = safeUserId
        ? logsQuery.eq('actor_user_id', safeUserId)
        : logsQuery.limit(0);
    }

    const [
      totalExamsRes,
      activeExamsRes,
      todayExamsListRes,
      teacherExamsRes,
      totalParticipantsRes,
      blockedParticipantsRes,
      allInProgressRes,
      allPendingEssayRes,
      mediaCountRes,
      configRes,
      logsRes,
      db1Extras,
    ] = await Promise.all([
      canViewAllExams
        ? cbtDb.from('cbt_exams').select('id', { count: 'exact', head: true })
        : Promise.resolve({ count: 0, error: null }),
      canViewAllExams
        ? cbtDb
            .from('cbt_exams')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'ACTIVE')
        : Promise.resolve({ count: 0, error: null }),
      canViewAllExams
        ? cbtDb
            .from('cbt_exams')
            .select(TODAY_EXAM_SELECT_COLUMNS)
            .neq('status', 'ARCHIVED')
            .or(`status.eq.ACTIVE,and(start_at.lte.${endOfDayIso},end_at.gte.${startOfDayIso})`)
            .order('start_at', { ascending: true })
            .limit(100)
        : Promise.resolve({ data: [] as RawExamRow[], error: null }),
      teacherExamsPromise ?? Promise.resolve({ data: [] as RawExamRow[], error: null }),
      cbtDb.from('cbt_student_accounts').select('id', { count: 'exact', head: true }),
      cbtDb
        .from('cbt_student_accounts')
        .select('id', { count: 'exact', head: true })
        .eq('is_blocked', true),
      canViewAllExams
        ? cbtDb
            .from('cbt_attempts')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'IN_PROGRESS')
        : Promise.resolve({ count: 0, error: null }),
      canViewAllExams
        ? cbtDb
            .from('cbt_attempts')
            .select('id', { count: 'exact', head: true })
            .eq('status', 'SUBMITTED')
            .is('essay_graded_at', null)
        : Promise.resolve({ count: 0, error: null }),
      cbtDb.from('cbt_media_assets').select('id', { count: 'exact', head: true }),
      cbtDb
        .from('cbt_config')
        .select(
          'app_title, app_subtitle, question_input_start_at, question_input_end_at, show_exam_result, max_violations'
        )
        .eq('id', 'default')
        .maybeSingle(),
      logsQuery,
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

    const firstError = canViewAllExams
      ? totalExamsRes.error ||
        activeExamsRes.error ||
        todayExamsListRes.error ||
        totalParticipantsRes.error ||
        configRes.error
      : teacherExamsRes.error || totalParticipantsRes.error || configRes.error;

    if (firstError) {
      const res = apiErrorResponse(
        firstError,
        'Gagal memuat ringkasan CBT. Pastikan migrasi SQL DB-3 (0001_cbt_init.sql) sudah dijalankan.',
        503,
        'GET /api/cbt/dashboard'
      );
      res.headers.set('Cache-Control', 'no-store, private');
      return res;
    }

    const teacherAccessibleExams = teacherExamsRes.data || [];
    const allowedExamIds = canViewAllExams ? [] : teacherAccessibleExams.map((ex) => ex.id);

    const [scopedInProgressRes, scopedPendingEssayRes] = canViewAllExams
      ? [allInProgressRes, allPendingEssayRes]
      : await Promise.all([
          countAttemptsForExams(cbtDb, allowedExamIds, { status: 'IN_PROGRESS' }),
          countAttemptsForExams(cbtDb, allowedExamIds, {
            status: 'SUBMITTED',
            ungradedEssayOnly: true,
          }),
        ]);

    const secondaryError =
      blockedParticipantsRes.error ||
      scopedInProgressRes.error ||
      scopedPendingEssayRes.error ||
      mediaCountRes.error ||
      logsRes.error;

    if (secondaryError) {
      console.error('[GET /api/cbt/dashboard] Partial query error:', secondaryError);
    }

    const rawTodayCandidates: RawExamRow[] = canViewAllExams
      ? ((todayExamsListRes.data || []) as RawExamRow[]).filter((ex) => ex.status !== 'ARCHIVED')
      : teacherAccessibleExams.filter((ex) => {
          if (ex.status === 'ARCHIVED') return false;
          if (ex.status === 'ACTIVE') return true;
          const startMs = new Date(ex.start_at).getTime();
          const endMs = new Date(ex.end_at).getTime();
          if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
          return startMs <= endOfDayMs && endMs >= startOfDayMs;
        });

    const todayExamsTotal = rawTodayCandidates.length;

    const scopedTodayExams = rawTodayCandidates.slice(0, 24).map((ex) => {
      const isOwnerOrTeacher =
        ex.created_by === session.userId || taughtSubjectIds.has(String(ex.subject_id || ''));
      const canManageExam = Boolean(canManageTeacherModules && (isAdmin || isOwnerOrTeacher));
      return {
        id: ex.id,
        title: ex.title,
        category: ex.category,
        subject_name: db1Extras.subjectMap.get(String(ex.subject_id || '')) || 'Mata Pelajaran',
        start_at: ex.start_at,
        end_at: ex.end_at,
        duration_minutes: Number(ex.duration_minutes) || 60,
        status: ex.status,
        require_pin: Boolean(ex.require_pin),
        exam_pin: canExposeCbtExamPin({
          requirePin: Boolean(ex.require_pin),
          examPin: ex.exam_pin,
          status: ex.status,
          canManageExam: isAdmin || isOwnerOrTeacher,
        }),
        can_manage: canManageExam,
      };
    });

    const totalExams = canViewAllExams
      ? totalExamsRes.count ?? 0
      : teacherAccessibleExams.length;
    const activeExams = canViewAllExams
      ? activeExamsRes.count ?? 0
      : teacherAccessibleExams.filter((ex) => ex.status === 'ACTIVE').length;

    return jsonNoStore({
      ok: true,
      configured: true,
      crypto: canManageConfig ? cryptoDiag : undefined,
      roleContext,
      permissions,
      statsScope: canViewAllExams ? 'ALL' : 'TEACHER_SCOPED',
      institutionName: db1Extras.institutionName,
      stats: {
        totalExams,
        activeExams,
        examsToday: todayExamsTotal,
        totalParticipants: totalParticipantsRes.count ?? 0,
        blockedParticipants: blockedParticipantsRes.count ?? 0,
        inProgressAttempts: scopedInProgressRes.count ?? 0,
        pendingEssayAttempts: scopedPendingEssayRes.count ?? 0,
        mediaAssetsCount: mediaCountRes.count ?? 0,
      },
      todayExams: scopedTodayExams,
      todayExamsTotal,
      config: configRes.data ?? null,
      recentLogs: logsRes.data ?? [],
      partialWarning: secondaryError
        ? 'Sebagian statistik atau log aktivitas gagal dimuat penuh.'
        : undefined,
      serverTime: new Date().toISOString(),
    });
  } catch (err) {
    const res = apiErrorResponse(err, 'Gagal memuat dashboard CBT.', 500, 'GET /api/cbt/dashboard');
    res.headers.set('Cache-Control', 'no-store, private');
    return res;
  }
}
