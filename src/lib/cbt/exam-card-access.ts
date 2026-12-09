import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createCbtSupabaseAdminClient, isCbtSupabaseConfigured } from '@/lib/supabase/cbt-admin';
import {
  decryptCbtSecret,
  isCbtCryptoConfigured,
  signCbtQrLoginToken,
} from '@/lib/cbt/crypto';
import { extractAvatarFromStudentRow } from '@/lib/cbt/avatar-server';
import {
  buildCbtParticipantAvatarUrl,
  buildCbtStudentAvatarUrl,
} from '@/lib/cbt/student-avatar';

export interface CbtStudentExamCardPayload {
  student_id: string;
  full_name: string;
  avatar_url: string | null;
  nis: string | null;
  nisn: string | null;
  classroom_name: string;
  grade_level: string | null;
  participant_number: string | null;
  username: string;
  plain_password: string;
  allow_qr_login: boolean;
  qr_login_token: string | null;
  exam_room_name: string | null;
  seat_number: string | null;
  exam_period_name: string | null;
  academic_year_name: string;
  semester: 'GANJIL' | 'GENAP';
  institution: {
    name: string;
    address: string | null;
    headmaster_name: string | null;
    head_title_label: string | null;
  };
}

export interface ResolveStudentExamCardResult {
  allowed: boolean;
  reason: string | null;
  card: CbtStudentExamCardPayload | null;
}

/**
 * Memvalidasi dan menyusun Kartu Peserta Ujian CBT untuk seorang siswa
 * dengan syarat ketat:
 * 1. Tahun pelajaran & semester aktif tersedia di DB-1.
 * 2. Sakelar global `allow_student_exam_card` aktif untuk TA & semester aktif tersebut.
 * 3. Akun CBT siswa aktif, tidak diblokir, terikat pada TA & semester aktif, dan `can_view_exam_card === true`.
 */
export async function resolveStudentExamCardForTerm(
  studentId: string,
  options?: { avatarScope?: 'cbt' | 'portal' }
): Promise<ResolveStudentExamCardResult> {
  if (!studentId) {
    return { allowed: false, reason: 'Identitas siswa tidak ditemukan.', card: null };
  }
  if (!isCbtSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return { allowed: false, reason: 'Layanan CBT belum dikonfigurasi.', card: null };
  }

  const mainDb = createSupabaseAdminClient();
  const cbtDb = createCbtSupabaseAdminClient();

  const [{ data: activeYear }, configRes, { data: account }] = await Promise.all([
    mainDb
      .from('academic_years')
      .select('id, name, semester')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle(),
    cbtDb
      .from('cbt_config')
      .select('allow_student_exam_card, exam_card_academic_year_id, exam_card_semester, allow_qr_login')
      .eq('id', 'default')
      .maybeSingle(),
    cbtDb
      .from('cbt_student_accounts')
      .select(
        'id, student_id, username, participant_number, password_hash, password_encrypted, is_active, is_blocked, academic_year_id, semester, can_view_exam_card'
      )
      .eq('student_id', studentId)
      .maybeSingle(),
  ]);

  const config = configRes.error
    ? (
        await cbtDb
          .from('cbt_config')
          .select('allow_student_exam_card, exam_card_academic_year_id, exam_card_semester')
          .eq('id', 'default')
          .maybeSingle()
      ).data
    : configRes.data;

  const allowQrLogin = Boolean((config as { allow_qr_login?: boolean | null } | null)?.allow_qr_login);

  if (!activeYear?.id) {
    return {
      allowed: false,
      reason: 'Tahun pelajaran aktif belum ditetapkan oleh admin.',
      card: null,
    };
  }

  const activeSemester =
    String(activeYear.semester || 'GANJIL').toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';

  const globalAllowed =
    Boolean(config?.allow_student_exam_card) &&
    config?.exam_card_academic_year_id === activeYear.id &&
    String(config?.exam_card_semester || '').toUpperCase() === activeSemester;

  if (!globalAllowed) {
    return {
      allowed: false,
      reason: 'Akses lihat kartu ujian peserta saat ini belum dibuka oleh admin.',
      card: null,
    };
  }

  if (!account) {
    return {
      allowed: false,
      reason: 'Kartu/akun CBT Anda untuk semester aktif ini belum dibuat oleh operator.',
      card: null,
    };
  }

  if (
    account.academic_year_id !== activeYear.id ||
    String(account.semester || '').toUpperCase() !== activeSemester
  ) {
    return {
      allowed: false,
      reason: 'Kartu ujian dari semester sebelumnya sudah kedaluwarsa dan perlu digenerate ulang oleh admin.',
      card: null,
    };
  }

  if (!account.is_active || account.is_blocked) {
    return {
      allowed: false,
      reason: 'Akun CBT Anda sedang dinonaktifkan atau diblokir oleh operator.',
      card: null,
    };
  }

  if (!account.can_view_exam_card) {
    return {
      allowed: false,
      reason: 'Akses lihat kartu ujian Anda belum dibuka oleh admin/panitia.',
      card: null,
    };
  }

  let plainPassword = '';
  try {
    plainPassword = decryptCbtSecret(String(account.password_encrypted || ''));
  } catch {
    return {
      allowed: false,
      reason: 'Kredensial kartu ujian tidak dapat didekripsi. Hubungi operator untuk reset kartu.',
      card: null,
    };
  }

  const [{ data: studentRow }, { data: enrollment }, { data: roomRows }, { data: instRow }] =
    await Promise.all([
      mainDb
        .from('students')
        .select('id, full_name, nis, nisn, photo_url, profile:profiles(avatar_url)')
        .eq('id', studentId)
        .maybeSingle(),
      mainDb
        .from('student_enrollments')
        .select('classroom:classrooms(id, name, grade_level)')
        .eq('student_id', studentId)
        .eq('academic_year_id', activeYear.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      mainDb
        .from('exam_room_students')
        .select(
          'seat_number, created_at, exam_room:exam_rooms(room_name, period:exam_periods(id, name, academic_year_id, start_date, end_date))'
        )
        .eq('student_id', studentId)
        .order('created_at', { ascending: false }),
      mainDb
        .from('institution_settings')
        .select('name, address, headmaster_name, head_title_label')
        .limit(1)
        .maybeSingle(),
    ]);

  if (!studentRow) {
    return { allowed: false, reason: 'Data induk siswa tidak ditemukan.', card: null };
  }

  const cls = enrollment?.classroom
    ? Array.isArray(enrollment.classroom)
      ? enrollment.classroom[0]
      : enrollment.classroom
    : null;

  let chosenRoom: {
    roomName: string | null;
    seatNumber: string | null;
    periodName: string | null;
  } = { roomName: null, seatNumber: null, periodName: null };

  const roomList = roomRows || [];
  const preferredRoom = roomList.find((r) => {
    const er = Array.isArray(r.exam_room) ? r.exam_room[0] : r.exam_room;
    const per = er?.period
      ? Array.isArray(er.period)
        ? er.period[0]
        : er.period
      : null;
    return per?.academic_year_id === activeYear.id;
  });

  if (preferredRoom) {
    const er = Array.isArray(preferredRoom.exam_room)
      ? preferredRoom.exam_room[0]
      : preferredRoom.exam_room;
    const per = er?.period
      ? Array.isArray(er.period)
        ? er.period[0]
        : er.period
      : null;
    chosenRoom = {
      roomName: (er?.room_name as string | undefined) || null,
      seatNumber: (preferredRoom.seat_number as string | undefined) || null,
      periodName: (per?.name as string | undefined) || null,
    };
  }

  const avatarMeta = extractAvatarFromStudentRow(
    studentRow as {
      photo_url?: string | null;
      profile?: { avatar_url?: string | null } | Array<{ avatar_url?: string | null }> | null;
    }
  );
  const avatarScope = options?.avatarScope ?? 'portal';
  const avatarUrl = avatarMeta.hasAvatar
    ? avatarScope === 'cbt'
      ? buildCbtStudentAvatarUrl(avatarMeta.version)
      : buildCbtParticipantAvatarUrl(studentId, avatarMeta.version)
    : null;

  let qrLoginToken: string | null = null;
  if (allowQrLogin && account.id && account.password_hash && isCbtCryptoConfigured().sessionSecretOk) {
    try {
      qrLoginToken = signCbtQrLoginToken({
        accountId: String(account.id),
        passwordHash: String(account.password_hash),
        academicYearId: (account.academic_year_id as string | null) ?? null,
        semester: (account.semester as string | null) ?? null,
      });
    } catch {
      qrLoginToken = null;
    }
  }

  return {
    allowed: true,
    reason: null,
    card: {
      student_id: studentId,
      full_name: String(studentRow.full_name || 'Siswa'),
      avatar_url: avatarUrl,
      nis: (studentRow.nis as string | null) ?? null,
      nisn: (studentRow.nisn as string | null) ?? null,
      classroom_name: String((cls as { name?: string } | null)?.name || '-'),
      grade_level: ((cls as { grade_level?: string } | null)?.grade_level as string | null) ?? null,
      participant_number: (account.participant_number as string | null) ?? null,
      username: String(account.username),
      plain_password: plainPassword,
      allow_qr_login: allowQrLogin,
      qr_login_token: qrLoginToken,
      exam_room_name: chosenRoom.roomName,
      seat_number: chosenRoom.seatNumber,
      exam_period_name: chosenRoom.periodName,
      academic_year_name: String(activeYear.name || ''),
      semester: activeSemester,
      institution: {
        name: String(instRow?.name || 'SiM-M Madrasah / Sekolah'),
        address: (instRow?.address as string | null) ?? null,
        headmaster_name: (instRow?.headmaster_name as string | null) ?? null,
        head_title_label: (instRow?.head_title_label as string | null) ?? null,
      },
    },
  };
}
