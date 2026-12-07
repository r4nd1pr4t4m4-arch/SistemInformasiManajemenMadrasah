import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AppRole } from '@/types/database';
import {
  buildSurveyAnonymousGroupId,
  buildSurveyRespondentToken,
  buildSurveySubjectTargetKey,
  calculateRequiredSurveyItemCount,
  classifySurveyGtkCategory,
  classifySurveyQualityStatus,
  createSurveyQcStartToken,
  evaluateCrossItemStraightLining,
  evaluateModuleQualityControl,
  evaluateSurveyPeriodScheduleTransition,
  filterSurveyQuestionsForRespondent,
  isEligiblePeerReviewTarget,
  selectBalancedSubjectsForStudent,
  shouldTriggerGlobalExclusion,
  SURVEY_QC_PENALTY_WEIGHTS,
  validateSurveyModuleAnswers,
  verifySurveyQcStartToken,
  type SurveyGtkCategory,
  type SurveyModuleCode,
  type SurveyPeriodStatus,
  type SurveyQcFlag,
  type SurveyQuestionItem,
  type SurveyRespondentGroup,
  type SurveySamplingRounding,
  type SurveySubjectCandidate,
} from '@/lib/domain/survei';
import { getSurveyAnonymityPepper } from '@/lib/supabase/survey-admin';

export const PUBLIC_PARENT_COOKIE_NAME = 'simms_survey_parent_session';

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Helper paginasi aman untuk melewati batas default 1.000 baris PostgREST/Supabase.
 * Digunakan pada agregasi laporan, monitoring, dan statistik periode.
 */
export async function fetchAllSupabaseRows<T>(
  buildPageQuery: (
    from: number,
    to: number
  ) => PromiseLike<{ data: unknown[] | null; error: unknown }>,
  options?: { pageSize?: number; maxRows?: number }
): Promise<{ data: T[]; error: unknown }> {
  const pageSize = options?.pageSize ?? 1000;
  const maxRows = options?.maxRows ?? 50_000;
  const collected: T[] = [];

  for (let from = 0; from < maxRows; from += pageSize) {
    const to = Math.min(from + pageSize - 1, maxRows - 1);
    const { data, error } = await buildPageQuery(from, to);
    if (error) {
      return { data: collected, error };
    }
    const batch = (data ?? []) as T[];
    collected.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
  }

  return { data: collected, error: null };
}

export interface ActiveSurveyPeriod {
  id: string;
  academic_year_id: string;
  academic_year_label: string;
  semester: 'GANJIL' | 'GENAP';
  title: string;
  public_parent_slug: string;
  status: SurveyPeriodStatus;
  starts_at: string | null;
  ends_at: string | null;
  subject_sampling_rounding: SurveySamplingRounding;
  require_student_completion_for_report: boolean;
  min_respondents_k_anonymity: number;
}

export interface StudentAssignedSubject {
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  targetKey: string;
  assignedOrder: number;
}

export interface PeerTeacherTarget {
  teacherId: string;
  teacherName: string;
  targetKey: string;
}

export interface ParentChildInfo {
  studentId: string;
  fullName: string;
  nis: string | null;
  nisn: string | null;
  classroomId: string | null;
  classroomName: string;
}

/**
 * Menyinkronkan status periode survei berdasarkan jadwal starts_at & ends_at:
 * 1. Menutup otomatis periode OPEN yang sudah melewati ends_at (-> CLOSED).
 * 2. Membuka otomatis paling banyak 1 periode DRAFT yang sudah masuk starts_at
 *    (dan belum lewat ends_at) jika tidak ada periode OPEN lain yang aktif.
 */
export async function syncSurveyPeriodSchedules(
  surveyDb: SupabaseClient
): Promise<{ autoClosedIds: string[]; autoOpenedIds: string[] }> {
  const autoClosedIds: string[] = [];
  const autoOpenedIds: string[] = [];

  const { data: candidates, error } = await surveyDb
    .from('survey_periods')
    .select('id, status, starts_at, ends_at, created_at')
    .in('status', ['OPEN', 'DRAFT'])
    .order('starts_at', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false });

  if (error || !candidates || candidates.length === 0) {
    return { autoClosedIds, autoOpenedIds };
  }

  const nowMs = Date.now();
  let remainingOpenCount = 0;

  // Fase 1: Tutup otomatis periode OPEN yang sudah lewat ends_at
  for (const row of candidates) {
    if (row.status !== 'OPEN') continue;
    const nextStatus = evaluateSurveyPeriodScheduleTransition({
      status: 'OPEN',
      startsAt: (row.starts_at as string | null) ?? null,
      endsAt: (row.ends_at as string | null) ?? null,
      nowMs,
    });
    if (nextStatus === 'CLOSED') {
      const { error: closeErr } = await surveyDb
        .from('survey_periods')
        .update({ status: 'CLOSED' })
        .eq('id', row.id)
        .eq('status', 'OPEN');
      if (!closeErr) {
        autoClosedIds.push(row.id as string);
      } else {
        remainingOpenCount += 1;
      }
    } else {
      remainingOpenCount += 1;
    }
  }

  // Fase 2: Buka otomatis periode DRAFT yang sudah masuk starts_at (maks 1 OPEN)
  if (remainingOpenCount === 0) {
    for (const row of candidates) {
      if (row.status !== 'DRAFT') continue;
      const nextStatus = evaluateSurveyPeriodScheduleTransition({
        status: 'DRAFT',
        startsAt: (row.starts_at as string | null) ?? null,
        endsAt: (row.ends_at as string | null) ?? null,
        nowMs,
        hasOtherOpenPeriod: remainingOpenCount > 0,
      });
      if (nextStatus === 'OPEN') {
        const { error: openErr } = await surveyDb
          .from('survey_periods')
          .update({ status: 'OPEN' })
          .eq('id', row.id)
          .eq('status', 'DRAFT');
        if (!openErr) {
          autoOpenedIds.push(row.id as string);
          remainingOpenCount += 1;
          break;
        }
      }
    }
  }

  return { autoClosedIds, autoOpenedIds };
}

export async function getActiveOpenSurveyPeriod(
  surveyDb: SupabaseClient
): Promise<ActiveSurveyPeriod | null> {
  await syncSurveyPeriodSchedules(surveyDb);

  const { data } = await surveyDb
    .from('survey_periods')
    .select('*')
    .eq('status', 'OPEN')
    .order('created_at', { ascending: false })
    .limit(1);

  return (data?.[0] as ActiveSurveyPeriod | undefined) ?? null;
}

export async function getSurveyPeriodBySlug(
  surveyDb: SupabaseClient,
  slug: string
): Promise<ActiveSurveyPeriod | null> {
  await syncSurveyPeriodSchedules(surveyDb);

  const { data } = await surveyDb
    .from('survey_periods')
    .select('*')
    .eq('public_parent_slug', slug.trim().toLowerCase())
    .limit(1);

  return (data?.[0] as ActiveSurveyPeriod | undefined) ?? null;
}

export async function getSurveyQuestionsForGroup(
  surveyDb: SupabaseClient,
  respondentGroup: SurveyRespondentGroup
): Promise<SurveyQuestionItem[]> {
  const { data, error } = await surveyDb
    .from('survey_question_bank')
    .select('*')
    .eq('respondent_group', respondentGroup)
    .eq('is_active', true)
    .order('sort_order', { ascending: true })
    .order('code', { ascending: true });

  if (error) {
    throw error;
  }

  return (data ?? []) as SurveyQuestionItem[];
}

export async function getCompletedItemKeySet(
  surveyDb: SupabaseClient,
  periodId: string,
  respondentToken: string
): Promise<Set<string>> {
  const { data, error } = await surveyDb
    .from('survey_item_completions')
    .select('module_code, target_key')
    .eq('period_id', periodId)
    .eq('respondent_token', respondentToken);

  if (error) {
    throw error;
  }

  const set = new Set<string>();
  for (const row of data ?? []) {
    set.add(`${row.module_code}::${row.target_key}`);
  }
  return set;
}

/**
 * Mengambil konteks Siswa + Persistent Balanced Sampling Mapel (50% + 1).
 */
export async function resolveStudentSurveyContext(
  mainDb: SupabaseClient,
  surveyDb: SupabaseClient,
  period: ActiveSurveyPeriod,
  userId: string
): Promise<{
  student: { id: string; fullName: string; nisn: string | null };
  classroom: { id: string; name: string } | null;
  assignedSubjects: StudentAssignedSubject[];
} | null> {
  const { data: studentRow } = await mainDb
    .from('students')
    .select('id, full_name, nisn')
    .eq('profile_id', userId)
    .limit(1)
    .maybeSingle();

  if (!studentRow) return null;

  // Cari enrollment siswa pada tahun ajaran periode (fallback ke enrollment terbaru)
  const { data: enrollments } = await mainDb
    .from('student_enrollments')
    .select('classroom_id, academic_year_id, classrooms(id, name)')
    .eq('student_id', studentRow.id)
    .order('created_at', { ascending: false });

  const matchedEnrollment =
    (enrollments ?? []).find(
      (e) => e.academic_year_id === period.academic_year_id
    ) ?? enrollments?.[0];

  const classroomRaw = matchedEnrollment?.classrooms as
    | { id: string; name: string }
    | Array<{ id: string; name: string }>
    | null
    | undefined;
  const classroom = Array.isArray(classroomRaw)
    ? classroomRaw[0] ?? null
    : classroomRaw ?? null;

  let assignedSubjects: StudentAssignedSubject[] = [];

  if (classroom) {
    // 1. Cek persistent assignment di DB-2
    const { data: existingRows } = await surveyDb
      .from('survey_student_subject_assignments')
      .select(
        'subject_id, subject_name_snapshot, teacher_id, teacher_name_snapshot, assigned_order'
      )
      .eq('period_id', period.id)
      .eq('student_id', studentRow.id)
      .order('assigned_order', { ascending: true });

    if (existingRows && existingRows.length > 0) {
      assignedSubjects = existingRows.map((row) => ({
        subjectId: row.subject_id,
        subjectName: row.subject_name_snapshot,
        teacherId: row.teacher_id,
        teacherName: row.teacher_name_snapshot,
        targetKey: buildSurveySubjectTargetKey(row.subject_id, row.teacher_id),
        assignedOrder: row.assigned_order,
      }));
    } else {
      // 2. Bangkitkan Balanced Sampling 50% + 1 dari schedules DB-1
      const { data: scheduleRows } = await mainDb
        .from('schedules')
        .select(
          'subject_id, teacher_id, subjects(id, name), teachers_staff(id, full_name)'
        )
        .eq('academic_year_id', period.academic_year_id)
        .eq('classroom_id', classroom.id);

      const candidates: SurveySubjectCandidate[] = [];
      for (const s of scheduleRows ?? []) {
        const subRaw = s.subjects as
          | { id: string; name: string }
          | Array<{ id: string; name: string }>
          | null;
        const tchRaw = s.teachers_staff as
          | { id: string; full_name: string }
          | Array<{ id: string; full_name: string }>
          | null;
        const sub = Array.isArray(subRaw) ? subRaw[0] : subRaw;
        const tch = Array.isArray(tchRaw) ? tchRaw[0] : tchRaw;
        if (sub?.id && tch?.id) {
          candidates.push({
            subjectId: sub.id,
            subjectName: sub.name,
            teacherId: tch.id,
            teacherName: tch.full_name,
          });
        }
      }

      if (candidates.length > 0) {
        const { data: classAssignments } = await surveyDb
          .from('survey_student_subject_assignments')
          .select('subject_id, teacher_id')
          .eq('period_id', period.id)
          .eq('classroom_id', classroom.id);

        const existingCounts: Record<string, number> = {};
        for (const row of classAssignments ?? []) {
          const key = buildSurveySubjectTargetKey(row.subject_id, row.teacher_id);
          existingCounts[key] = (existingCounts[key] ?? 0) + 1;
        }

        const selected = selectBalancedSubjectsForStudent({
          periodId: period.id,
          studentId: studentRow.id,
          candidates,
          existingCounts,
          rounding: period.subject_sampling_rounding,
        });

        if (selected.length > 0) {
          await surveyDb
            .from('survey_student_subject_assignments')
            .upsert(
              selected.map((item, idx) => ({
                period_id: period.id,
                student_id: studentRow.id,
                classroom_id: classroom.id,
                classroom_name_snapshot: classroom.name,
                subject_id: item.subjectId,
                subject_name_snapshot: item.subjectName,
                teacher_id: item.teacherId,
                teacher_name_snapshot: item.teacherName,
                assigned_order: idx + 1,
              })),
              {
                onConflict: 'period_id,student_id,subject_id,teacher_id',
                ignoreDuplicates: true,
              }
            );

          // Baca ulang agar urutan & data 100% konsisten
          const { data: persisted } = await surveyDb
            .from('survey_student_subject_assignments')
            .select(
              'subject_id, subject_name_snapshot, teacher_id, teacher_name_snapshot, assigned_order'
            )
            .eq('period_id', period.id)
            .eq('student_id', studentRow.id)
            .order('assigned_order', { ascending: true });

          assignedSubjects = (persisted ?? []).map((row) => ({
            subjectId: row.subject_id,
            subjectName: row.subject_name_snapshot,
            teacherId: row.teacher_id,
            teacherName: row.teacher_name_snapshot,
            targetKey: buildSurveySubjectTargetKey(
              row.subject_id,
              row.teacher_id
            ),
            assignedOrder: row.assigned_order,
          }));
        }
      }
    }
  }

  return {
    student: {
      id: studentRow.id,
      fullName: studentRow.full_name,
      nisn: studentRow.nisn,
    },
    classroom,
    assignedSubjects,
  };
}

/**
 * Mengambil konteks GTK + Klasifikasi Peran Rangkap + Target Sejawat Guru (N-1 / Opsi A).
 */
export async function resolveGtkSurveyContext(
  mainDb: SupabaseClient,
  period: ActiveSurveyPeriod,
  userId: string,
  sessionRoles: readonly AppRole[]
): Promise<{
  gtk: { id: string; fullName: string; staffType: string };
  gtkCategory: SurveyGtkCategory;
  peerTeachers: PeerTeacherTarget[];
} | null> {
  const [allGtkRes, schedulesRes, headmasterRolesRes] = await Promise.all([
    mainDb
      .from('teachers_staff')
      .select('id, profile_id, staff_type, full_name, is_active')
      .eq('is_active', true)
      .order('full_name', { ascending: true }),
    mainDb
      .from('schedules')
      .select('teacher_id')
      .eq('academic_year_id', period.academic_year_id),
    mainDb
      .from('user_roles')
      .select('user_id')
      .eq('role', 'KEPALA_LEMBAGA'),
  ]);

  const allGtk = allGtkRes.data ?? [];
  const currentGtk = allGtk.find((row) => row.profile_id === userId);
  if (!currentGtk) return null;

  const teachingTeacherIds = new Set<string>(
    (schedulesRes.data ?? []).map((s) => s.teacher_id as string)
  );
  const headmasterUserIds = new Set<string>(
    (headmasterRolesRes.data ?? []).map((r) => r.user_id as string)
  );

  const currentGtkCategory = classifySurveyGtkCategory({
    staffType: currentGtk.staff_type,
    roles: sessionRoles,
    hasActiveTeachingSchedule: teachingTeacherIds.has(currentGtk.id),
  });

  // Target penilaian sejawat: HANYA Guru aktif (bukan Tendik, bukan Kepala Lembaga, bukan diri sendiri)
  let peerTeachers: PeerTeacherTarget[] = [];
  if (currentGtkCategory !== 'TENDIK') {
    peerTeachers = allGtk
      .filter((row) => {
        if (row.id === currentGtk.id) return false;
        const rowRoles: AppRole[] =
          row.profile_id && headmasterUserIds.has(row.profile_id)
            ? ['KEPALA_LEMBAGA']
            : [];
        const category = classifySurveyGtkCategory({
          staffType: row.staff_type,
          roles: rowRoles,
          hasActiveTeachingSchedule: teachingTeacherIds.has(row.id),
        });
        return isEligiblePeerReviewTarget(category);
      })
      .map((row) => ({
        teacherId: row.id,
        teacherName: row.full_name,
        targetKey: row.id,
      }));
  }

  return {
    gtk: {
      id: currentGtk.id,
      fullName: currentGtk.full_name,
      staffType: currentGtk.staff_type,
    },
    gtkCategory: currentGtkCategory,
    peerTeachers,
  };
}

/**
 * Mengambil daftar anak aktif yang terhubung ke akun Orang Tua (mendukung > 1 anak & peran rangkap).
 */
export async function resolveParentSurveyContext(
  mainDb: SupabaseClient,
  period: ActiveSurveyPeriod,
  userId: string,
  requestedStudentId?: string | null
): Promise<{
  children: ParentChildInfo[];
  selectedChild: ParentChildInfo | null;
}> {
  const { data: guardianLinks } = await mainDb
    .from('student_guardians')
    .select('student_id')
    .eq('profile_id', userId)
    .eq('is_active', true);

  const studentIds = Array.from(
    new Set((guardianLinks ?? []).map((g) => g.student_id as string))
  );

  if (studentIds.length === 0) {
    return { children: [], selectedChild: null };
  }

  const [studentsRes, enrollmentsRes] = await Promise.all([
    mainDb
      .from('students')
      .select('id, full_name, nis, nisn, status')
      .in('id', studentIds)
      .eq('status', 'AKTIF')
      .order('full_name', { ascending: true }),
    mainDb
      .from('student_enrollments')
      .select('student_id, classroom_id, academic_year_id, classrooms(id, name)')
      .in('student_id', studentIds)
      .order('created_at', { ascending: false }),
  ]);

  const enrollmentsByStudent = new Map<
    string,
    { classroomId: string | null; classroomName: string }
  >();
  for (const stId of studentIds) {
    const list = (enrollmentsRes.data ?? []).filter(
      (e) => e.student_id === stId
    );
    const chosen =
      list.find((e) => e.academic_year_id === period.academic_year_id) ??
      list[0];
    const clsRaw = chosen?.classrooms as
      | { id: string; name: string }
      | Array<{ id: string; name: string }>
      | null
      | undefined;
    const cls = Array.isArray(clsRaw) ? clsRaw[0] : clsRaw;
    enrollmentsByStudent.set(stId, {
      classroomId: cls?.id ?? null,
      classroomName: cls?.name ?? '-',
    });
  }

  const children: ParentChildInfo[] = (studentsRes.data ?? []).map((s) => {
    const enr = enrollmentsByStudent.get(s.id);
    return {
      studentId: s.id,
      fullName: s.full_name,
      nis: s.nis,
      nisn: s.nisn,
      classroomId: enr?.classroomId ?? null,
      classroomName: enr?.classroomName ?? '-',
    };
  });

  const selectedChild =
    (requestedStudentId
      ? children.find((c) => c.studentId === requestedStudentId)
      : null) ??
    children[0] ??
    null;

  return { children, selectedChild };
}

/**
 * Signed cookie sementara (2 jam) untuk jalur publik Orang Tua tanpa login.
 */
export function createPublicParentSessionToken(payload: {
  periodId: string;
  slug: string;
  studentId: string;
  studentName: string;
  classroomId: string;
  classroomName: string;
}): string {
  const pepper = getSurveyAnonymityPepper();
  const exp = Date.now() + 2 * 60 * 60 * 1000; // 2 jam
  const encoded = Buffer.from(
    JSON.stringify({ ...payload, exp }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', pepper)
    .update(`parent-pub:${encoded}`)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyPublicParentSessionToken(
  token: string | undefined,
  expectedSlug: string
): {
  periodId: string;
  slug: string;
  studentId: string;
  studentName: string;
  classroomId: string;
  classroomName: string;
} | null {
  if (!token || !token.includes('.')) return null;
  try {
    const pepper = getSurveyAnonymityPepper();
    const [encoded, sig] = token.split('.');
    if (!encoded || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', pepper)
      .update(`parent-pub:${encoded}`)
      .digest('base64url');

    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const parsed = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as {
      periodId?: string;
      slug?: string;
      studentId?: string;
      studentName?: string;
      classroomId?: string;
      classroomName?: string;
      exp?: number;
    };

    if (
      !parsed.periodId ||
      !parsed.studentId ||
      !parsed.classroomId ||
      parsed.slug !== expectedSlug ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }

    return {
      periodId: parsed.periodId,
      slug: parsed.slug,
      studentId: parsed.studentId,
      studentName: parsed.studentName ?? 'Siswa',
      classroomId: parsed.classroomId,
      classroomName: parsed.classroomName ?? '-',
    };
  } catch {
    return null;
  }
}

/**
 * Helper pembuat peta qc_start_token untuk setiap modul/item yang belum selesai.
 */
export function buildStartTokenMap(
  periodId: string,
  items: Array<{ moduleCode: SurveyModuleCode; targetKey: string }>
): Record<string, string> {
  const pepper = getSurveyAnonymityPepper();
  const nowMs = Date.now();
  const map: Record<string, string> = {};
  for (const item of items) {
    const key = `${item.moduleCode}::${item.targetKey}`;
    map[key] = createSurveyQcStartToken({
      periodId,
      moduleCode: item.moduleCode,
      targetKey: item.targetKey,
      startedAtMs: nowMs,
      pepper,
    });
  }
  return map;
}

export interface ProcessSubmissionInput {
  surveyDb: SupabaseClient;
  period: ActiveSurveyPeriod;
  respondentGroup: SurveyRespondentGroup;
  entityId: string;
  entityNameSnapshot: string;
  classroomId: string | null;
  classroomNameSnapshot: string | null;
  gtkCategory: SurveyGtkCategory | null;
  moduleCode: SurveyModuleCode;
  targetKey: string;
  targetSubjectId?: string | null;
  targetSubjectNameSnapshot?: string | null;
  targetGtkId?: string | null;
  targetGtkNameSnapshot?: string | null;
  totalRequiredItems: number;
  expectedSubmoduleTotalItems?: number;
  rawAnswers: Record<string, unknown>;
  qcStartToken?: string | null;
}

export type ProcessSubmissionOutcome =
  | {
      ok: true;
      completedItemsCount: number;
      totalRequiredItems: number;
      completionStatus: 'PROGRES' | 'TUNTAS';
    }
  | {
      ok: false;
      status: number;
      error: string;
      fieldErrors?: Record<string, string>;
    };

/**
 * Pipeline utama penyimpanan jawaban per-item/modul:
 * 1. Anti-double-submit
 * 2. Validasi Zod/Lapis-4 teks aktif
 * 3. Evaluasi Quality Control 4-Lapis (Silent Flagging)
 * 4. Simpan jawaban 100% anonim ke survey_responses
 * 5. Cek Cross-Item Straight-Lining & Eksklusi Global (via anonymous_group_id)
 * 6. Update status administratif (PROGRES / TUNTAS) secara independen dari QC
 */
export async function processSurveyModuleSubmission(
  input: ProcessSubmissionInput
): Promise<ProcessSubmissionOutcome> {
  const { surveyDb, period } = input;
  if (period.status !== 'OPEN') {
    return {
      ok: false,
      status: 403,
      error: 'Periode survei ini sudah ditutup atau belum dibuka.',
    };
  }

  const pepper = getSurveyAnonymityPepper();
  const respondentToken = buildSurveyRespondentToken(
    period.id,
    input.respondentGroup,
    input.entityId,
    pepper
  );
  const anonymousGroupId = buildSurveyAnonymousGroupId(
    period.id,
    input.respondentGroup,
    input.entityId,
    pepper
  );

  // 1. Anti-double-submit
  const { data: existingItem } = await surveyDb
    .from('survey_item_completions')
    .select('id')
    .eq('period_id', period.id)
    .eq('respondent_token', respondentToken)
    .eq('module_code', input.moduleCode)
    .eq('target_key', input.targetKey)
    .limit(1);

  if (existingItem && existingItem.length > 0) {
    return {
      ok: false,
      status: 409,
      error: 'Bagian survei ini sudah pernah Anda kirim sebelumnya.',
    };
  }

  // 2. Muat & filter pertanyaan modul
  const allGroupQuestions = await getSurveyQuestionsForGroup(
    surveyDb,
    input.respondentGroup
  );
  const moduleQuestions = filterSurveyQuestionsForRespondent(
    allGroupQuestions.filter((q) => q.module_code === input.moduleCode),
    {
      respondentGroup: input.respondentGroup,
      gtkCategory: input.gtkCategory,
    }
  );

  if (moduleQuestions.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'Instrumen pertanyaan untuk modul ini belum tersedia di database survei.',
    };
  }

  // 3. Validasi jawaban (Likert 1-4 + teks Lapis 4 aktif)
  const validation = validateSurveyModuleAnswers(
    moduleQuestions,
    input.rawAnswers
  );
  if (!validation.valid) {
    return {
      ok: false,
      status: 400,
      error: 'Mohon lengkapi seluruh butir yang wajib diisi dengan benar.',
      fieldErrors: validation.errors,
    };
  }

  // 4. Hitung durasi efektif server-side dari qc_start_token
  const verifiedStart = verifySurveyQcStartToken(input.qcStartToken, {
    periodId: period.id,
    moduleCode: input.moduleCode,
    targetKey: input.targetKey,
    pepper,
  });
  const durationSeconds = verifiedStart.valid
    ? verifiedStart.durationSeconds
    : null;

  // 5. Evaluasi Quality Control 4-Lapis (Silent Flagging — TIDAK memblokir submit)
  const qcResult = evaluateModuleQualityControl({
    moduleCode: input.moduleCode,
    questions: moduleQuestions,
    sanitizedAnswers: validation.sanitizedAnswers,
    durationSeconds,
  });

  // 6. Catat penanda item selesai LEBIH DULU sebagai kunci atomik anti-double-submit (UNIQUE constraint)
  const { data: compItemRow, error: compItemErr } = await surveyDb
    .from('survey_item_completions')
    .insert({
      period_id: period.id,
      respondent_token: respondentToken,
      module_code: input.moduleCode,
      target_key: input.targetKey,
    })
    .select('id')
    .single();

  if (compItemErr) {
    if (compItemErr.code === '23505') {
      return {
        ok: false,
        status: 409,
        error: 'Bagian survei ini sudah pernah Anda kirim sebelumnya.',
      };
    }
    throw compItemErr;
  }

  // 7. Simpan jawaban 100% ANONIM ke survey_responses (rollback penanda jika gagal)
  const { error: respErr } = await surveyDb.from('survey_responses').insert({
    period_id: period.id,
    anonymous_group_id: anonymousGroupId,
    respondent_group: input.respondentGroup,
    module_code: input.moduleCode,
    classroom_id: input.classroomId,
    classroom_name_snapshot: input.classroomNameSnapshot,
    gtk_category_snapshot: input.gtkCategory,
    target_subject_id: input.targetSubjectId ?? null,
    target_subject_name_snapshot: input.targetSubjectNameSnapshot ?? null,
    target_gtk_id: input.targetGtkId ?? null,
    target_gtk_name_snapshot: input.targetGtkNameSnapshot ?? null,
    answers: validation.sanitizedAnswers,
    numeric_avg: validation.numericAvg,
    duration_seconds: qcResult.durationSeconds,
    score_min: qcResult.scoreMin,
    score_max: qcResult.scoreMax,
    score_std_dev: qcResult.scoreStdDev,
    attention_check_passed: qcResult.attentionCheckPassed,
    qc_flags: qcResult.flags,
    qc_penalty_score: qcResult.penaltyScore,
    quality_status: qcResult.qualityStatus,
  });

  if (respErr) {
    // Rollback kunci completion agar responden dapat mencoba kirim ulang
    if (compItemRow?.id) {
      await surveyDb
        .from('survey_item_completions')
        .delete()
        .eq('id', compItemRow.id);
    }
    throw respErr;
  }

  // 8. Cross-Item Straight-Lining untuk SISWA_MAPEL / GTK_SEJAWAT
  if (
    (input.moduleCode === 'SISWA_MAPEL' || input.moduleCode === 'GTK_SEJAWAT') &&
    (input.expectedSubmoduleTotalItems ?? 0) >= 2
  ) {
    const { data: subRows } = await surveyDb
      .from('survey_responses')
      .select('id, answers, qc_flags, qc_penalty_score, quality_status')
      .eq('period_id', period.id)
      .eq('anonymous_group_id', anonymousGroupId)
      .eq('module_code', input.moduleCode);

    if (
      subRows &&
      subRows.length >= (input.expectedSubmoduleTotalItems ?? 2)
    ) {
      const scoreArrays = subRows.map((row) =>
        Object.values((row.answers ?? {}) as Record<string, unknown>).filter(
          (v): v is number => typeof v === 'number'
        )
      );

      if (evaluateCrossItemStraightLining(scoreArrays)) {
        for (const row of subRows) {
          const existingFlags = (row.qc_flags ?? []) as SurveyQcFlag[];
          if (!existingFlags.includes('STRAIGHT_LINING')) {
            const nextFlags: SurveyQcFlag[] = [
              ...existingFlags,
              'STRAIGHT_LINING',
            ];
            const nextPenalty =
              Number(row.qc_penalty_score ?? 0) +
              SURVEY_QC_PENALTY_WEIGHTS.STRAIGHT_LINING;
            const nextStatus =
              row.quality_status === 'EXCLUDED'
                ? 'EXCLUDED'
                : classifySurveyQualityStatus(nextPenalty);
            await surveyDb
              .from('survey_responses')
              .update({
                qc_flags: nextFlags,
                qc_penalty_score: nextPenalty,
                quality_status: nextStatus,
              })
              .eq('id', row.id);
          }
        }
      }
    }
  }

  // 9. Cek Eksklusi Global (FAILED_ATTENTION_CHECK + SPEEDING > 50% modul)
  const { data: allAnonRows } = await surveyDb
    .from('survey_responses')
    .select('id, qc_flags, quality_status')
    .eq('period_id', period.id)
    .eq('anonymous_group_id', anonymousGroupId);

  if (allAnonRows && allAnonRows.length >= 2) {
    const flagMatrix = allAnonRows.map(
      (r) => (r.qc_flags ?? []) as SurveyQcFlag[]
    );
    if (shouldTriggerGlobalExclusion(flagMatrix)) {
      for (const row of allAnonRows) {
        const existingFlags = (row.qc_flags ?? []) as SurveyQcFlag[];
        if (
          row.quality_status !== 'EXCLUDED' ||
          !existingFlags.includes('GLOBAL_EXCLUSION')
        ) {
          const nextFlags: SurveyQcFlag[] = existingFlags.includes(
            'GLOBAL_EXCLUSION'
          )
            ? existingFlags
            : [...existingFlags, 'GLOBAL_EXCLUSION'];
          await surveyDb
            .from('survey_responses')
            .update({
              qc_flags: nextFlags,
              quality_status: 'EXCLUDED',
            })
            .eq('id', row.id);
        }
      }
    }
  }

  // 10. Hitung total item selesai & upsert survey_completion_status (independen dari QC)
  const { count: completedCount } = await surveyDb
    .from('survey_item_completions')
    .select('id', { count: 'exact', head: true })
    .eq('period_id', period.id)
    .eq('respondent_token', respondentToken);

  const safeCompleted = completedCount ?? 1;
  const totalReq = Math.max(1, input.totalRequiredItems);
  const completionStatus: 'PROGRES' | 'TUNTAS' =
    safeCompleted >= totalReq ? 'TUNTAS' : 'PROGRES';

  const { error: statusUpsertErr } = await surveyDb
    .from('survey_completion_status')
    .upsert(
      {
        period_id: period.id,
        respondent_group: input.respondentGroup,
        entity_id: input.entityId,
        entity_name_snapshot: input.entityNameSnapshot,
        classroom_id: input.classroomId,
        classroom_name_snapshot: input.classroomNameSnapshot,
        gtk_category_snapshot: input.gtkCategory,
        total_required_items: totalReq,
        completed_items_count: Math.min(safeCompleted, totalReq),
        status: completionStatus,
        completed_at:
          completionStatus === 'TUNTAS' ? new Date().toISOString() : null,
      },
      { onConflict: 'period_id,respondent_group,entity_id' }
    );

  if (statusUpsertErr) {
    throw statusUpsertErr;
  }

  return {
    ok: true,
    completedItemsCount: Math.min(safeCompleted, totalReq),
    totalRequiredItems: totalReq,
    completionStatus,
  };
}

export { calculateRequiredSurveyItemCount };

