import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { createCbtSupabaseAdminClient, isCbtSupabaseConfigured } from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { extractAvatarFromStudentRow } from '@/lib/cbt/avatar-server';
import { buildCbtStudentAvatarUrl } from '@/lib/cbt/student-avatar';
import {
  CBT_EXAM_GATE_COOKIE,
  CBT_EXAM_GATE_TTL_SECONDS,
  CBT_SESSION_COOKIE,
  CBT_SESSION_TTL_SECONDS,
  isEqualTokenTimingSafe,
  signCbtExamGateToken,
  signCbtStudentSession,
  toPublicCbtStudent,
  verifyCbtExamGateToken,
  verifyCbtStudentSessionToken,
  type AuthenticatedCbtStudent,
  type CbtExamGatePayload,
  type CbtStudentSessionPayload,
  type PublicCbtStudentProfile,
} from '@/lib/cbt/crypto';

export {
  CBT_EXAM_GATE_COOKIE,
  CBT_EXAM_GATE_TTL_SECONDS,
  CBT_SESSION_COOKIE,
  CBT_SESSION_TTL_SECONDS,
  signCbtExamGateToken,
  signCbtStudentSession,
  toPublicCbtStudent,
  verifyCbtExamGateToken,
  verifyCbtStudentSessionToken,
  type AuthenticatedCbtStudent,
  type CbtExamGatePayload,
  type CbtStudentSessionPayload,
  type PublicCbtStudentProfile,
};

export function setCbtExamGateCookie(
  res: NextResponse,
  payload: Omit<CbtExamGatePayload, 'exp'>
): NextResponse {
  const token = signCbtExamGateToken(payload);
  res.cookies.set(CBT_EXAM_GATE_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: CBT_EXAM_GATE_TTL_SECONDS,
  });
  return res;
}

export function clearCbtExamGateCookie(res: NextResponse): NextResponse {
  res.cookies.set(CBT_EXAM_GATE_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return res;
}

/**
 * Mengambil sesi siswa CBT aktif sekaligus memverifikasi Single-Session Lock & status blokir di DB-3,
 * lalu melengkapi profil & rombel aktif dari DB-1.
 */
export async function getCurrentCbtStudent(): Promise<AuthenticatedCbtStudent | null> {
  if (!isCbtSupabaseConfigured() || !isSupabaseAdminConfigured()) return null;

  const cookieStore = await cookies();
  const token = cookieStore.get(CBT_SESSION_COOKIE)?.value;
  const payload = verifyCbtStudentSessionToken(token);
  if (!payload) return null;

  const cbtDb = createCbtSupabaseAdminClient();
  const { data: account } = await cbtDb
    .from('cbt_student_accounts')
    .select('id, student_id, username, participant_number, is_active, is_blocked, active_session_token, academic_year_id, semester')
    .eq('id', payload.accountId)
    .maybeSingle();

  if (
    !account ||
    account.student_id !== payload.studentId ||
    !account.is_active ||
    account.is_blocked ||
    typeof account.active_session_token !== 'string' ||
    !account.active_session_token ||
    !isEqualTokenTimingSafe(account.active_session_token, payload.sessionToken)
  ) {
    return null;
  }

  const mainDb = createSupabaseAdminClient();
  const [{ data: studentRow }, { data: activeYear }] = await Promise.all([
    mainDb
      .from('students')
      .select('id, full_name, nis, nisn, photo_url, profile:profiles(avatar_url)')
      .eq('id', account.student_id)
      .maybeSingle(),
    mainDb
      .from('academic_years')
      .select('id, semester')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle(),
  ]);

  if (!studentRow) return null;

  if (activeYear?.id) {
    const activeSemester = String(activeYear.semester || 'GANJIL').toUpperCase();
    const accSemester = String(account.semester || '').toUpperCase();
    if (account.academic_year_id !== activeYear.id || accSemester !== activeSemester) {
      return null;
    }
  }

  let enrollmentQuery = mainDb
    .from('student_enrollments')
    .select('classroom_id, classroom:classrooms(id, name, grade_level)')
    .eq('student_id', account.student_id)
    .order('created_at', { ascending: false })
    .limit(1);

  if (activeYear?.id) {
    enrollmentQuery = enrollmentQuery.eq('academic_year_id', activeYear.id);
  }

  const { data: enrollments } = await enrollmentQuery;
  const firstEnrollment = enrollments?.[0];
  const cls = firstEnrollment
    ? Array.isArray(firstEnrollment.classroom)
      ? firstEnrollment.classroom[0]
      : firstEnrollment.classroom
    : null;

  const avatarMeta = extractAvatarFromStudentRow(
    studentRow as {
      photo_url?: string | null;
      profile?: { avatar_url?: string | null } | Array<{ avatar_url?: string | null }> | null;
    }
  );

  return {
    accountId: account.id as string,
    studentId: account.student_id as string,
    username: account.username as string,
    participantNumber: (account.participant_number as string | null) ?? null,
    sessionToken: payload.sessionToken,
    fullName: (studentRow.full_name as string) || account.username,
    nis: (studentRow.nis as string | null) ?? null,
    nisn: (studentRow.nisn as string | null) ?? null,
    classroomId: (cls?.id as string | undefined) ?? (firstEnrollment?.classroom_id as string | undefined) ?? null,
    classroomName: (cls?.name as string | undefined) ?? null,
    gradeLevel: cls?.grade_level != null ? String(cls.grade_level) : null,
    hasAvatar: avatarMeta.hasAvatar,
    avatarUrl: avatarMeta.hasAvatar ? buildCbtStudentAvatarUrl(avatarMeta.version) : null,
  };
}
