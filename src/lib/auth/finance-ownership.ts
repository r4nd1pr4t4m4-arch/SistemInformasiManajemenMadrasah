import type { AuthenticatedSession } from '@/lib/auth/session';
import type { createSupabaseAdminClient } from '@/lib/supabase/admin';

type AdminSupabase = ReturnType<typeof createSupabaseAdminClient>;

/**
 * Memastikan user yang login berhak mengakses data keuangan milik seorang siswa:
 * - Staf berwenang (allowStaff = true), ATAU
 * - Siswa itu sendiri (students.profile_id = session.userId), ATAU
 * - Orang tua/wali aktif yang tertaut pada student_guardians.
 */
export async function canUserAccessStudentFinance(
  supabase: AdminSupabase,
  session: AuthenticatedSession,
  studentId: string,
  allowStaff: boolean
): Promise<boolean> {
  if (allowStaff) return true;
  if (!studentId) return false;

  const [{ data: ownStudent }, { data: guardianLink }] = await Promise.all([
    supabase
      .from('students')
      .select('id')
      .eq('id', studentId)
      .eq('profile_id', session.userId)
      .maybeSingle(),
    supabase
      .from('student_guardians')
      .select('id')
      .eq('student_id', studentId)
      .eq('profile_id', session.userId)
      .eq('is_active', true)
      .maybeSingle(),
  ]);

  return Boolean(ownStudent || guardianLink);
}

/**
 * Memastikan user yang login berhak mengakses rekening tabungan tertentu:
 * - Staf berwenang (allowStaff = true), ATAU
 * - Pemilik rekening SISWA (siswa sendiri atau orang tua tertaut), ATAU
 * - Pemilik rekening GURU/TU (teachers_staff.profile_id = session.userId), ATAU
 * - Pemilik rekening UMUM (owner_phone cocok dengan profiles.phone milik user).
 */
export async function canUserAccessSavingsAccount(
  supabase: AdminSupabase,
  session: AuthenticatedSession,
  accountId: string,
  allowStaff: boolean
): Promise<boolean> {
  if (allowStaff) return true;
  if (!accountId) return false;

  const { data: acc } = await supabase
    .from('savings_accounts')
    .select('id, owner_type, student_id, teacher_id, owner_phone')
    .eq('id', accountId)
    .maybeSingle();

  if (!acc) return false;

  if (acc.owner_type === 'SISWA' && acc.student_id) {
    return canUserAccessStudentFinance(supabase, session, acc.student_id as string, false);
  }

  if ((acc.owner_type === 'GURU' || acc.owner_type === 'TU') && acc.teacher_id) {
    const { data: teacher } = await supabase
      .from('teachers_staff')
      .select('id')
      .eq('id', acc.teacher_id)
      .eq('profile_id', session.userId)
      .maybeSingle();
    return Boolean(teacher);
  }

  if (acc.owner_type === 'UMUM' && acc.owner_phone) {
    const { data: prof } = await supabase
      .from('profiles')
      .select('phone')
      .eq('id', session.userId)
      .maybeSingle();
    return Boolean(prof?.phone && prof.phone === acc.owner_phone);
  }

  return false;
}
