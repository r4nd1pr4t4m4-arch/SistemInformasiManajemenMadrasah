import { NextRequest, NextResponse } from 'next/server';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import { createCbtSupabaseAdminClient } from '@/lib/supabase/cbt-admin';
import {
  CBT_SESSION_COOKIE,
  clearCbtExamGateCookie,
  getCurrentCbtStudent,
  toPublicCbtStudent,
} from '@/lib/cbt/session';
import { loadCbtKkmContext, resolveKkmFromContext } from '@/lib/cbt/kkm';
import {
  CBT_EXAM_APP_GATE_COOKIE,
  evaluateExamAppAccess,
  isMissingExamAppColumnError,
  normalizeExamAppDownloadUrl,
  normalizeExamAppMinVersion,
  normalizeExamAppPolicy,
  resolveEffectiveExamAppRequired,
  resolveExamAppDownloadHref,
} from '@/lib/cbt/exam-app-guard';
import {
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
  type CbtQuestionType,
} from '@/lib/cbt/types';
import { CBT_MIN_DURATION_MINUTES, normalizeCbtTypeQuotas } from '@/lib/domain/cbt';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
  Pragma: 'no-cache',
};

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  res.headers.set('Pragma', 'no-cache');
  return res;
}

function clearCbtSessionCookie(res: NextResponse): void {
  res.cookies.set(CBT_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  clearCbtExamGateCookie(res);
}

export async function GET(request: NextRequest) {
  const student = await getCurrentCbtStudent();
  if (!student) {
    const res = jsonNoStore(
      { error: 'Sesi CBT siswa tidak valid atau telah berakhir.' },
      401
    );
    clearCbtSessionCookie(res);
    return res;
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();

    const [configRes, examsRes, { data: attempts }, { data: subjects }, kkmCtx] =
      await Promise.all([
        cbtDb
          .from('cbt_config')
          .select(
            'show_exam_result, enable_portrait_lock, require_exam_app, exam_app_min_version, exam_app_download_url, exam_app_download_object_key, exam_app_mirror_url'
          )
          .eq('id', 'default')
          .maybeSingle(),
        student.classroomId
          ? cbtDb
              .from('cbt_exams')
              .select(
                'id, title, category, status, subject_id, start_at, end_at, duration_minutes, timing_mode, grade_level, schedule_id, type_quotas, passing_grade, require_pin, show_result_to_student, anti_cheat_config, target_student_ids, exam_app_policy'
              )
              .contains('classroom_ids', [student.classroomId])
              .in('status', ['ACTIVE', 'CLOSED'])
              .order('start_at', { ascending: false })
          : Promise.resolve({ data: [], error: null }),
        cbtDb
          .from('cbt_attempts')
          .select('id, exam_id, status, started_at, ends_at, submitted_at, final_score, essay_graded_at, violation_count')
          .eq('student_id', student.studentId),
        mainDb.from('subjects').select('id, name'),
        loadCbtKkmContext(mainDb),
      ]);

    let config = configRes.data as Record<string, unknown> | null;
    if (configRes.error && isMissingExamAppColumnError(configRes.error)) {
      const fallbackCfg = await cbtDb
        .from('cbt_config')
        .select('show_exam_result, enable_portrait_lock')
        .eq('id', 'default')
        .maybeSingle();
      config = fallbackCfg.data as Record<string, unknown> | null;
    }

    let exams = examsRes.data as Record<string, unknown>[] | null;
    let examErr = examsRes.error;
    if (examErr && isMissingExamAppColumnError(examErr) && student.classroomId) {
      const fallbackExams = await cbtDb
        .from('cbt_exams')
        .select(
          'id, title, category, status, subject_id, start_at, end_at, duration_minutes, timing_mode, grade_level, schedule_id, type_quotas, passing_grade, require_pin, show_result_to_student, anti_cheat_config, target_student_ids'
        )
        .contains('classroom_ids', [student.classroomId])
        .in('status', ['ACTIVE', 'CLOSED'])
        .order('start_at', { ascending: false });
      exams = fallbackExams.data as Record<string, unknown>[] | null;
      examErr = fallbackExams.error;
    }

    if (examErr) {
      return withNoStore(
        apiErrorResponse(examErr, 'Gagal memuat daftar ujian siswa.', 500, 'GET /api/cbt/student/exams')
      );
    }

    const subjectMap = new Map((subjects || []).map((s) => [s.id as string, s.name as string]));
    const attemptByExam = new Map((attempts || []).map((a) => [a.exam_id as string, a]));
    const globalShowResult = (config?.show_exam_result as boolean | undefined) ?? true;
    const globalPortraitLock = Boolean(config?.enable_portrait_lock);
    const globalRequireExamApp = Boolean(config?.require_exam_app);
    const examAppConfig = {
      requireExamApp: globalRequireExamApp,
      minVersion: normalizeExamAppMinVersion(config?.exam_app_min_version),
      downloadUrl: resolveExamAppDownloadHref(
        config?.exam_app_download_url,
        config?.exam_app_download_object_key
      ),
      mirrorUrl: normalizeExamAppDownloadUrl(config?.exam_app_mirror_url),
    };
    const clientAppEval = await evaluateExamAppAccess({
      headers: request.headers,
      gateCookieValue: request.cookies.get(CBT_EXAM_APP_GATE_COOKIE)?.value ?? null,
      config: examAppConfig,
      examPolicy: 'REQUIRED',
    });
    const nowMs = Date.now();

    const eligibleExams = (exams || []).filter((ex) => {
      const targetIds = (ex as Record<string, unknown>).target_student_ids;
      if (Array.isArray(targetIds) && targetIds.length > 0) {
        return targetIds.includes(student.studentId);
      }
      return true;
    });

    const scheduleIds = Array.from(
      new Set(
        eligibleExams
          .map((e) => (typeof e.schedule_id === 'string' ? e.schedule_id : ''))
          .filter(Boolean)
      )
    );
    const examIds = eligibleExams.map((e) => e.id as string);

    const [{ data: schedules }, { data: questionRows }] = await Promise.all([
      scheduleIds.length > 0
        ? cbtDb
            .from('cbt_exam_schedules')
            .select('id, name, category, start_date, end_date, academic_year_name, semester')
            .in('id', scheduleIds)
        : Promise.resolve({ data: [] }),
      examIds.length > 0
        ? cbtDb
            .from('cbt_questions')
            .select('exam_id, question_type')
            .in('exam_id', examIds)
        : Promise.resolve({ data: [] }),
    ]);

    const scheduleMap = new Map((schedules || []).map((s) => [s.id as string, s]));
    const qCountsByExam = new Map<string, Map<CbtQuestionType, number>>();
    for (const q of questionRows || []) {
      const eid = q.exam_id as string;
      const m = qCountsByExam.get(eid) || new Map<CbtQuestionType, number>();
      const qt = q.question_type as CbtQuestionType;
      m.set(qt, (m.get(qt) || 0) + 1);
      qCountsByExam.set(eid, m);
    }

    const enriched = eligibleExams.map((ex) => {
      const att = attemptByExam.get(ex.id as string) || null;
      const startMs = new Date(ex.start_at as string).getTime();
      const endMs = new Date(ex.end_at as string).getTime();

      let studentStatus: 'BELUM_DIMULAI' | 'AKTIF' | 'SEDANG' | 'SELESAI' | 'DISKUALIFIKASI' | 'BERAKHIR' =
        'AKTIF';
      if (att?.status === 'DISQUALIFIED' || att?.status === 'LOCKED') {
        studentStatus = 'DISKUALIFIKASI';
      } else if (att?.status === 'SUBMITTED' || att?.status === 'GRADED') {
        studentStatus = 'SELESAI';
      } else if (att?.status === 'IN_PROGRESS') {
        studentStatus = 'SEDANG';
      } else if (ex.status === 'CLOSED' || nowMs > endMs) {
        studentStatus = 'BERAKHIR';
      } else if (nowMs < startMs) {
        studentStatus = 'BELUM_DIMULAI';
      }

      const canViewScore = globalShowResult && Boolean(ex.show_result_to_student);
      const effectiveKkm = resolveKkmFromContext(kkmCtx, {
        subjectId: ex.subject_id as string,
        gradeLevel: student.gradeLevel,
        classroomIds: student.classroomId ? [student.classroomId] : [],
        fallback: Number(ex.passing_grade ?? 75),
      });

      const timingMode = (ex.timing_mode as string | null) === 'PER_TYPE' ? 'PER_TYPE' : 'GLOBAL';
      const typeCounts = qCountsByExam.get(ex.id as string) || new Map<CbtQuestionType, number>();
      const quotas = normalizeCbtTypeQuotas(ex.type_quotas);
      const sectionDurations =
        timingMode === 'PER_TYPE'
          ? CBT_QUESTION_TYPE_ORDER.filter((t) => (typeCounts.get(t) || 0) > 0).map((t) => ({
              type: t,
              label: CBT_QUESTION_TYPE_LABELS[t],
              duration_minutes: Math.max(CBT_MIN_DURATION_MINUTES, quotas[t]?.durationMinutes ?? 10),
              question_count: typeCounts.get(t) || 0,
            }))
          : [];

      const scheduleObj = ex.schedule_id ? scheduleMap.get(ex.schedule_id as string) || null : null;
      const antiCheat =
        ex.anti_cheat_config && typeof ex.anti_cheat_config === 'object'
          ? (ex.anti_cheat_config as { enablePortraitLock?: boolean })
          : null;
      const requireLandscape = Boolean(antiCheat?.enablePortraitLock) || globalPortraitLock;
      const examAppPolicy = normalizeExamAppPolicy(ex.exam_app_policy);
      const requireExamApp = resolveEffectiveExamAppRequired(globalRequireExamApp, examAppPolicy);

      return {
        id: ex.id as string,
        title: ex.title as string,
        category: ex.category,
        status: ex.status,
        subject_id: ex.subject_id as string,
        subject_name: subjectMap.get(ex.subject_id as string) || 'Mata Pelajaran',
        start_at: ex.start_at as string,
        end_at: ex.end_at as string,
        duration_minutes: Number(ex.duration_minutes ?? 60),
        timing_mode: timingMode,
        grade_level: (ex.grade_level as string | null) ?? null,
        schedule_id: (ex.schedule_id as string | null) ?? null,
        schedule: scheduleObj,
        section_durations: sectionDurations,
        passing_grade: effectiveKkm,
        require_pin: Boolean(ex.require_pin),
        require_landscape: requireLandscape,
        exam_app_policy: examAppPolicy,
        require_exam_app: requireExamApp,
        show_result_to_student: Boolean(ex.show_result_to_student),
        student_status: studentStatus,
        can_view_result: canViewScore,
        attempt: att
          ? {
              id: att.id as string,
              exam_id: att.exam_id as string,
              status: att.status as string,
              started_at: (att.started_at as string | null) ?? null,
              ends_at: (att.ends_at as string | null) ?? null,
              submitted_at: (att.submitted_at as string | null) ?? null,
              final_score: canViewScore ? ((att.final_score as number | null) ?? null) : null,
              essay_graded_at: (att.essay_graded_at as string | null) ?? null,
              violation_count: Number(att.violation_count ?? 0),
            }
          : null,
      };
    });

    const res = jsonNoStore({
      ok: true,
      serverNow: new Date(nowMs).toISOString(),
      student: toPublicCbtStudent(student),
      globalShowResult,
      examApp: {
        isVerified: clientAppEval.isVerifiedExamApp,
        appName: clientAppEval.clientAppName,
        appVersion: clientAppEval.clientAppVersion,
        minVersion: clientAppEval.minVersion,
        isOutdated: clientAppEval.isOutdated,
        downloadUrl: clientAppEval.downloadUrl,
        mirrorUrl: clientAppEval.mirrorUrl,
      },
      exams: enriched,
    });
    clearCbtExamGateCookie(res);
    return res;
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memuat dashboard ujian siswa.', 500, 'GET /api/cbt/student/exams')
    );
  }
}
