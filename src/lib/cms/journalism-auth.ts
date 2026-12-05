import type { SupabaseClient } from '@supabase/supabase-js';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { hasAnyRole, type AuthenticatedSession } from '@/lib/auth/session';
export {
  SUBMISSION_CANCEL_WINDOW_MS,
  STUDENT_ALLOWED_POST_CATEGORIES,
  canCancelSubmissionWithinWindow,
  getRemainingCancelSeconds,
} from '@/lib/cms/journalism-shared';

export interface ActiveAcademicTerm {
  id: string;
  name: string;
  semester: string;
}

export interface JournalismAccessContext {
  userId: string | null;
  isHumasOrAdmin: boolean;
  isCmsViewer: boolean;
  isJournalismCoach: boolean;
  isJournalismStudent: boolean;
  canAccessCmsBerita: boolean;
  studentId: string | null;
  studentName: string | null;
  activeAcademicYear: ActiveAcademicTerm | null;
  journalismEkskulIds: string[];
  coachedJournalismEkskulIds: string[];
  memberJournalismEkskulIds: string[];
}

export async function getActiveAcademicTerm(
  supabase: SupabaseClient
): Promise<ActiveAcademicTerm | null> {
  const { data } = await supabase
    .from('academic_years')
    .select('id, name, semester')
    .eq('is_active', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data?.id) return null;
  return {
    id: String(data.id),
    name: String(data.name || ''),
    semester: String(data.semester || ''),
  };
}

export async function resolveJournalismAccess(
  supabase: SupabaseClient,
  session: AuthenticatedSession | null
): Promise<JournalismAccessContext> {
  if (!session) {
    return {
      userId: null,
      isHumasOrAdmin: false,
      isCmsViewer: false,
      isJournalismCoach: false,
      isJournalismStudent: false,
      canAccessCmsBerita: false,
      studentId: null,
      studentName: null,
      activeAcademicYear: null,
      journalismEkskulIds: [],
      coachedJournalismEkskulIds: [],
      memberJournalismEkskulIds: [],
    };
  }

  const isHumasOrAdmin = hasAnyRole(session, PERMISSIONS.CMS_MANAGE);
  const isCmsViewer = hasAnyRole(session, PERMISSIONS.CMS_VIEW);

  const [activeAcademicYear, ekskulRes] = await Promise.all([
    getActiveAcademicTerm(supabase),
    supabase
      .from('extracurriculars')
      .select('id')
      .eq('is_journalism', true)
      .eq('is_active', true),
  ]);

  const journalismEkskulIds = (ekskulRes.data || []).map((e) => String(e.id));

  let coachedJournalismEkskulIds: string[] = [];
  const teacherId = session.teacherAssignments?.teacherId || null;

  if (
    activeAcademicYear &&
    teacherId &&
    journalismEkskulIds.length > 0 &&
    hasAnyRole(session, ['PEMBINA_EKSTRAKURIKULER', ...PERMISSIONS.CMS_MANAGE])
  ) {
    const { data: coachAssignments } = await supabase
      .from('extracurricular_coaches')
      .select('extracurricular_id')
      .eq('academic_year_id', activeAcademicYear.id)
      .eq('coach_teacher_id', teacherId)
      .in('extracurricular_id', journalismEkskulIds);

    coachedJournalismEkskulIds = (coachAssignments || []).map((c) =>
      String(c.extracurricular_id)
    );
  }
  const isJournalismCoach = coachedJournalismEkskulIds.length > 0;

  let studentId: string | null = null;
  let studentName: string | null = null;
  let memberJournalismEkskulIds: string[] = [];

  if (
    activeAcademicYear &&
    session.roles.includes('SISWA') &&
    journalismEkskulIds.length > 0
  ) {
    const { data: studentRow } = await supabase
      .from('students')
      .select('id, full_name')
      .eq('profile_id', session.userId)
      .maybeSingle();

    if (studentRow?.id) {
      studentId = String(studentRow.id);
      studentName = String(studentRow.full_name || session.fullName);

      const { data: memberships } = await supabase
        .from('extracurricular_members')
        .select('extracurricular_id')
        .eq('academic_year_id', activeAcademicYear.id)
        .eq('student_id', studentId)
        .in('extracurricular_id', journalismEkskulIds);

      memberJournalismEkskulIds = (memberships || []).map((m) =>
        String(m.extracurricular_id)
      );
    }
  }

  const isJournalismStudent = memberJournalismEkskulIds.length > 0;
  const canAccessCmsBerita =
    isCmsViewer || isHumasOrAdmin || isJournalismCoach || isJournalismStudent;

  return {
    userId: session.userId,
    isHumasOrAdmin,
    isCmsViewer,
    isJournalismCoach,
    isJournalismStudent,
    canAccessCmsBerita,
    studentId,
    studentName,
    activeAcademicYear,
    journalismEkskulIds,
    coachedJournalismEkskulIds,
    memberJournalismEkskulIds,
  };
}
