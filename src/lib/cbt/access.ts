import type { SupabaseClient } from '@supabase/supabase-js';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { hasAnyRole, type AuthenticatedSession } from '@/lib/auth/session';

export interface CbtExamAccessResult {
  allowed: boolean;
  reason?: string;
  exam?: Record<string, unknown> | null;
}

/**
 * Memastikan guru non-admin hanya dapat mengakses/mengelola ujian dari mapel yang diampu
 * atau ujian yang dibuatnya sendiri. Untuk mode MONITOR, pengawas & panitia ujian resmi
 * juga diizinkan memantau ujian yang terhubung ke periode ujian.
 */
export async function assertCanAccessCbtExam(
  cbtDb: SupabaseClient,
  session: AuthenticatedSession,
  examId: string,
  mode: 'MANAGE' | 'MONITOR' = 'MANAGE'
): Promise<CbtExamAccessResult> {
  const { data: exam } = await cbtDb
    .from('cbt_exams')
    .select('*')
    .eq('id', examId)
    .maybeSingle();

  if (!exam) {
    return { allowed: false, reason: 'Jadwal ujian tidak ditemukan.', exam: null };
  }

  if (hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE)) {
    return { allowed: true, exam };
  }

  const taughtSubjectIds = new Set(session.teacherAssignments?.taughtSubjectIds || []);
  const isOwnerOrTeacher =
    exam.created_by === session.userId || taughtSubjectIds.has(String(exam.subject_id || ''));

  if (isOwnerOrTeacher) {
    return { allowed: true, exam };
  }

  if (
    mode === 'MONITOR' &&
    (hasAnyRole(session, ['KEPALA_LEMBAGA']) ||
      session.teacherAssignments?.isExamSupervisor ||
      session.teacherAssignments?.isExamCommittee)
  ) {
    return { allowed: true, exam };
  }

  return {
    allowed: false,
    reason: 'Anda tidak memiliki izin untuk mengakses atau mengubah jadwal ujian mata pelajaran ini.',
    exam,
  };
}
