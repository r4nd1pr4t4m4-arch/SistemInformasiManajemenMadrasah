import { getCurrentUserWithRoles, type AuthenticatedSession } from '@/lib/auth/session';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { dispatchNotification } from '@/lib/notifications/dispatcher';
import { getWibNowParts } from './wib';
import { computeLayananAccessFlags, type LayananAccessFlags } from './rbac-pure';

export interface LayananAccessProfile extends LayananAccessFlags {
  session: AuthenticatedSession;
}

export function buildLayananAccessProfile(session: AuthenticatedSession): LayananAccessProfile {
  const ta = session.teacherAssignments;
  return {
    session,
    ...computeLayananAccessFlags({
      userId: session.userId,
      fullName: session.fullName,
      roles: session.roles,
      isPicketToday: Boolean(ta?.isPicketToday),
      isHomeroomTeacher: Boolean(ta?.isHomeroomTeacher),
      homeroomClassIds: ta?.homeroomClassroomIds || [],
    }),
  };
}

export async function getLayananAccessProfile(): Promise<LayananAccessProfile | null> {
  const session = await getCurrentUserWithRoles();
  if (!session) return null;
  return buildLayananAccessProfile(session);
}

/**
 * Mengambil seluruh profile_id Guru Piket hari ini (jadwal reguler + guru piket pengganti APPROVED).
 * Logika identik dengan src/lib/auth/session.ts.
 */
export async function getTodayPicketProfileIds(): Promise<string[]> {
  if (!isSupabaseAdminConfigured()) return [];

  const db = createSupabaseAdminClient();
  const { dateStr: todayWib, dayOfWeek } = getWibNowParts();
  const dayNum = Number(dayOfWeek);

  const { data: activeYear } = await db
    .from('academic_years')
    .select('id')
    .eq('is_active', true)
    .maybeSingle();

  let picketQuery = db
    .from('picket_schedules')
    .select('teacher_id')
    .eq('day_of_week', dayNum);

  if (activeYear?.id) {
    picketQuery = picketQuery.eq('academic_year_id', activeYear.id);
  }

  const [{ data: picketRows }, { data: delegationRows }] = await Promise.all([
    picketQuery,
    db
      .from('teacher_delegations')
      .select('substitute_teacher_id')
      .eq('delegation_type', 'PIKET')
      .eq('delegation_date', todayWib)
      .eq('status', 'APPROVED'),
  ]);

  const teacherIds = new Set<string>();
  for (const r of picketRows || []) {
    if (r.teacher_id) teacherIds.add(String(r.teacher_id));
  }
  for (const r of delegationRows || []) {
    if (r.substitute_teacher_id) teacherIds.add(String(r.substitute_teacher_id));
  }

  if (teacherIds.size === 0) return [];

  const { data: teacherProfiles } = await db
    .from('teachers_staff')
    .select('profile_id')
    .in('id', Array.from(teacherIds));

  const profileIds = new Set<string>();
  for (const tp of teacherProfiles || []) {
    if (tp.profile_id) profileIds.add(String(tp.profile_id));
  }
  return Array.from(profileIds);
}

/**
 * Mengirim Web Push + notifikasi in-app ke Guru Piket hari ini (+ pengganti) saat ada tamu baru.
 */
export async function notifyPicketTeachersNewGuest(params: {
  visitId: string;
  visitCode: string;
  guestName: string;
  institutionName: string;
  unitName: string;
  totalGuests: number;
}): Promise<void> {
  try {
    const picketUserIds = await getTodayPicketProfileIds();
    if (picketUserIds.length === 0) return;

    const rombonganSuffix =
      params.totalGuests > 1 ? ` (Rombongan ${params.totalGuests} orang)` : '';
    await dispatchNotification({
      categoryKey: 'PERPUSTAKAAN_SURAT',
      title: 'Tamu Baru Menunggu Verifikasi',
      body: `${params.guestName}${rombonganSuffix} dari ${params.institutionName} ingin menemui ${params.unitName}. Kode: ${params.visitCode}.`,
      url: '/portal/akademik/presensi/buku-tamu',
      sourceType: 'SYSTEM_EVENT',
      dedupeKey: `buku-tamu-new:${params.visitId}`,
      dedupeWindowMinutes: 10,
      target: { userIds: picketUserIds },
    });
  } catch {
    // Non-blocking: jangan gagalkan submit buku tamu jika push gagal
  }
}

/**
 * Mengirim Web Push + notifikasi in-app ke GTK yang ditemui setelah tamu diverifikasi
 * (atau saat tambah tamu manual / pengalihan GTK saat sedang berkunjung).
 */
export async function notifyTargetGtkGuestArrived(params: {
  visitId: string;
  visitCode: string;
  targetGtkProfileId: string;
  guestName: string;
  institutionName: string;
  purpose: string;
  totalGuests: number;
  isReassigned?: boolean;
}): Promise<void> {
  try {
    if (!params.targetGtkProfileId) return;
    const rombonganSuffix =
      params.totalGuests > 1 ? ` (${params.totalGuests} orang)` : '';
    const title = params.isReassigned
      ? 'Pengalihan Tamu untuk Anda'
      : 'Ada Tamu untuk Anda';
    const shortPurpose =
      params.purpose.length > 90 ? `${params.purpose.slice(0, 87)}...` : params.purpose;

    await dispatchNotification({
      categoryKey: 'PERPUSTAKAAN_SURAT',
      title,
      body: `${params.guestName}${rombonganSuffix} (${params.institutionName}) telah diverifikasi dan ingin menemui Anda. Keperluan: ${shortPurpose}`,
      url: '/portal',
      sourceType: 'SYSTEM_EVENT',
      dedupeKey: `buku-tamu-gtk:${params.visitId}:${params.targetGtkProfileId}`,
      dedupeWindowMinutes: 5,
      target: { userIds: [params.targetGtkProfileId] },
    });
  } catch {
    // Non-blocking
  }
}
