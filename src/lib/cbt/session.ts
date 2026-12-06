import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { createCbtSupabaseAdminClient, isCbtSupabaseConfigured } from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { extractAvatarFromStudentRow } from '@/lib/cbt/avatar-server';
import { buildCbtStudentAvatarUrl } from '@/lib/cbt/student-avatar';

export const CBT_SESSION_COOKIE = 'simms_cbt_session';
export const CBT_SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 jam

export interface CbtStudentSessionPayload {
  accountId: string;
  studentId: string;
  username: string;
  sessionToken: string;
  exp: number;
}

export interface AuthenticatedCbtStudent {
  accountId: string;
  studentId: string;
  username: string;
  participantNumber: string | null;
  sessionToken: string;
  fullName: string;
  nis: string | null;
  nisn: string | null;
  classroomId: string | null;
  classroomName: string | null;
  gradeLevel: string | null;
  hasAvatar: boolean;
  avatarUrl: string | null;
}

function getSessionSecret(): string {
  const secret = process.env.CBT_SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      'CBT_SESSION_SECRET belum dikonfigurasi (minimal 32 karakter) di .env.local. Jalankan `npm run cbt:secrets`.'
    );
  }
  return secret;
}

export function signCbtStudentSession(payload: Omit<CbtStudentSessionPayload, 'exp'>): string {
  const fullPayload: CbtStudentSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + CBT_SESSION_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyCbtStudentSessionToken(rawCookie: string | undefined | null): CbtStudentSessionPayload | null {
  if (!rawCookie) return null;
  const parts = rawCookie.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(body)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as CbtStudentSessionPayload;
    if (!decoded?.accountId || !decoded?.studentId || !decoded?.sessionToken) {
      return null;
    }
    if (typeof decoded.exp !== 'number' || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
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
    !account.is_active ||
    account.is_blocked ||
    !account.active_session_token ||
    account.active_session_token !== payload.sessionToken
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
