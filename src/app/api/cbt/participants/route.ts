import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import {
  decryptCbtSecret,
  encryptCbtSecret,
  formatCbtUsernameFromNisn,
  generateCbtPassword10,
  hashCbtPassword,
  isCbtCryptoConfigured,
  signCbtQrLoginToken,
} from '@/lib/cbt/crypto';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
};

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

const GenerateBulkSchema = z.object({
  action: z.literal('GENERATE_BULK'),
  classroom_id: z.string().uuid().optional().nullable(),
  student_ids: z.array(z.string().uuid()).max(500).optional(),
  overwrite_existing: z.boolean().default(false),
});

const UpsertOneSchema = z.object({
  action: z.literal('UPSERT_ONE'),
  student_id: z.string().uuid(),
  participant_number: z.string().trim().max(50).optional().nullable(),
  password: z.string().trim().min(4).max(32).optional(),
  is_active: z.boolean().optional(),
  is_blocked: z.boolean().optional(),
  block_reason: z.string().trim().max(250).optional().nullable(),
});

const ResetPasswordSchema = z.object({
  action: z.literal('RESET_PASSWORD'),
  student_ids: z.array(z.string().uuid()).min(1).max(500),
});

const ToggleBlockSchema = z.object({
  action: z.literal('TOGGLE_BLOCK'),
  student_ids: z.array(z.string().uuid()).min(1).max(500),
  is_blocked: z.boolean(),
  block_reason: z.string().trim().max(250).optional().nullable(),
});

const ResetLoginSchema = z.object({
  action: z.literal('RESET_LOGIN'),
  student_ids: z.array(z.string().uuid()).min(1).max(500),
});

const LogPrintCardsSchema = z.object({
  action: z.literal('LOG_PRINT_CARDS'),
  count: z.number().int().min(1).max(2000),
  classroom_name: z.string().trim().max(120).optional().nullable(),
  exam_period_name: z.string().trim().max(120).optional().nullable(),
});

const ToggleCardAccessSchema = z.object({
  action: z.literal('TOGGLE_CARD_ACCESS'),
  scope: z.enum(['GLOBAL', 'STUDENTS']),
  allow: z.boolean(),
  student_ids: z.array(z.string().uuid()).max(500).optional(),
});

const PostSchema = z.discriminatedUnion('action', [
  GenerateBulkSchema,
  UpsertOneSchema,
  ResetPasswordSchema,
  ToggleBlockSchema,
  ResetLoginSchema,
  LogPrintCardsSchema,
  ToggleCardAccessSchema,
]);

export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_PESERTA_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore({
      ok: false,
      configured: false,
      message: canManageConfig
        ? diag.message
        : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      allowStudentExamCard: false,
      participants: [],
      classrooms: [],
      examPeriods: [],
    });
  }
  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama SiM-M belum dikonfigurasi.' }, 503);
  }

  try {
    const { searchParams } = new URL(request.url);
    const classroomId = (searchParams.get('classroom_id') || '').trim();
    const examPeriodId = (searchParams.get('exam_period_id') || '').trim();
    const includePasswords = searchParams.get('include_passwords') === 'true';

    if (classroomId && !isValidUuid(classroomId)) {
      return jsonNoStore({ error: 'Parameter classroom_id tidak valid.' }, 400);
    }
    if (examPeriodId && !isValidUuid(examPeriodId)) {
      return jsonNoStore({ error: 'Parameter exam_period_id tidak valid.' }, 400);
    }

    const mainDb = createSupabaseAdminClient();
    const cbtDb = createCbtSupabaseAdminClient();

    const { data: activeYear } = await mainDb
      .from('academic_years')
      .select('id, name, semester')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    const activeSemester =
      String(activeYear?.semester || 'GANJIL').toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';

    let classroomsQuery = mainDb
      .from('classrooms')
      .select('id, name, grade_level')
      .order('grade_level')
      .order('name');
    if (activeYear?.id) {
      classroomsQuery = classroomsQuery.eq('academic_year_id', activeYear.id);
    }

    const [{ data: classrooms }, { data: examPeriods }, { data: instRow }, configRes] =
      await Promise.all([
        classroomsQuery,
        mainDb
          .from('exam_periods')
          .select('id, name, start_date, end_date')
          .order('start_date', { ascending: false })
          .limit(20),
        mainDb
          .from('institution_settings')
          .select('name, address, headmaster_name, head_title_label')
          .limit(1)
          .maybeSingle(),
        cbtDb
          .from('cbt_config')
          .select(
            'allow_student_exam_card, exam_card_academic_year_id, exam_card_semester, allow_qr_login'
          )
          .eq('id', 'default')
          .maybeSingle(),
      ]);

    const configRow = configRes.error
      ? (
          await cbtDb
            .from('cbt_config')
            .select('allow_student_exam_card, exam_card_academic_year_id, exam_card_semester')
            .eq('id', 'default')
            .maybeSingle()
        ).data
      : configRes.data;

    const allowQrLogin = Boolean((configRow as { allow_qr_login?: boolean | null } | null)?.allow_qr_login);

    const allowStudentExamCard = Boolean(
      configRow?.allow_student_exam_card &&
        activeYear?.id &&
        configRow?.exam_card_academic_year_id === activeYear.id &&
        String(configRow?.exam_card_semester || '').toUpperCase() === activeSemester
    );

    let enrollQuery = mainDb
      .from('student_enrollments')
      .select(
        'student_id, classroom_id, classroom:classrooms(id, name, grade_level), student:students(id, full_name, nis, nisn, status)'
      )
      .order('created_at', { ascending: false });

    if (activeYear?.id) {
      enrollQuery = enrollQuery.eq('academic_year_id', activeYear.id);
    }
    if (classroomId) {
      enrollQuery = enrollQuery.eq('classroom_id', classroomId);
    }

    const [{ data: enrollments, error: enrollErr }, { data: cbtAccounts, error: accErr }] =
      await Promise.all([
        enrollQuery,
        cbtDb
          .from('cbt_student_accounts')
          .select(
            'id, student_id, username, participant_number, password_hash, password_encrypted, is_active, is_blocked, block_reason, active_session_token, last_login_at, updated_at, academic_year_id, semester, can_view_exam_card'
          ),
      ]);

    if (enrollErr) {
      return withNoStore(
        apiErrorResponse(enrollErr, 'Gagal memuat daftar siswa DB-1.', 500, 'GET /api/cbt/participants')
      );
    }
    if (accErr) {
      return withNoStore(
        apiErrorResponse(accErr, 'Gagal memuat akun peserta CBT DB-3.', 500, 'GET /api/cbt/participants')
      );
    }

    const roomByStudent = new Map<string, { roomName: string; seatNumber: string | null }>();
    if (examPeriodId) {
      const { data: roomRows, error: examRoomErr } = await mainDb
        .from('exam_room_students')
        .select('student_id, seat_number, room:exam_rooms(room_name)')
        .eq('exam_period_id', examPeriodId);
      if (examRoomErr) {
        console.error('[GET /api/cbt/participants] Gagal memuat exam_room_students:', examRoomErr);
      }
      for (const r of roomRows || []) {
        const roomObj = Array.isArray(r.room) ? r.room[0] : r.room;
        roomByStudent.set(r.student_id as string, {
          roomName: (roomObj?.room_name as string) || 'Ruang Ujian',
          seatNumber: (r.seat_number as string | null) ?? null,
        });
      }
    }

    const accountMap = new Map<string, (typeof cbtAccounts)[number]>();
    for (const acc of cbtAccounts || []) {
      accountMap.set(acc.student_id as string, acc);
    }

    const seenStudents = new Set<string>();
    const participants: Array<Record<string, unknown>> = [];

    for (const row of enrollments || []) {
      const student = Array.isArray(row.student) ? row.student[0] : row.student;
      if (!student?.id || seenStudents.has(student.id as string)) continue;
      if (student.status && student.status !== 'AKTIF') continue;
      seenStudents.add(student.id as string);

      const cls = Array.isArray(row.classroom) ? row.classroom[0] : row.classroom;
      const acc = accountMap.get(student.id as string);
      const roomInfo = roomByStudent.get(student.id as string);

      const isExpired = Boolean(
        acc &&
          (!activeYear?.id ||
            acc.academic_year_id !== activeYear.id ||
            String(acc.semester || '').toUpperCase() !== activeSemester)
      );
      const hasActiveTermAccount = Boolean(acc && !isExpired);

      let plainPassword: string | null = null;
      let qrLoginToken: string | null = null;
      if (includePasswords && hasActiveTermAccount && acc?.password_encrypted) {
        try {
          plainPassword = decryptCbtSecret(acc.password_encrypted as string);
        } catch {
          plainPassword = null;
        }
      }
      if (
        includePasswords &&
        allowQrLogin &&
        hasActiveTermAccount &&
        acc?.id &&
        acc?.password_hash &&
        isCbtCryptoConfigured().sessionSecretOk
      ) {
        try {
          qrLoginToken = signCbtQrLoginToken({
            accountId: String(acc.id),
            passwordHash: String(acc.password_hash),
            academicYearId: (acc.academic_year_id as string | null) ?? null,
            semester: (acc.semester as string | null) ?? null,
          });
        } catch {
          qrLoginToken = null;
        }
      }

      participants.push({
        student_id: student.id,
        full_name: student.full_name,
        nis: student.nis ?? null,
        nisn: student.nisn ?? null,
        expected_username: formatCbtUsernameFromNisn((student.nisn as string | null) ?? null),
        classroom_id: cls?.id ?? row.classroom_id ?? null,
        classroom_name: cls?.name ?? 'Belum ada rombel',
        grade_level: cls?.grade_level ?? null,
        exam_room_name: roomInfo?.roomName ?? null,
        seat_number: roomInfo?.seatNumber ?? null,
        has_account: hasActiveTermAccount,
        is_expired: isExpired,
        account_id: acc?.id ?? null,
        username: acc?.username ?? null,
        participant_number: acc?.participant_number ?? null,
        plain_password: plainPassword,
        qr_login_token: qrLoginToken,
        is_active: hasActiveTermAccount ? Boolean(acc?.is_active) : false,
        is_blocked: acc ? Boolean(acc.is_blocked) : false,
        block_reason: acc?.block_reason ?? null,
        can_view_exam_card: hasActiveTermAccount ? Boolean(acc?.can_view_exam_card) : false,
        is_logged_in: hasActiveTermAccount ? Boolean(acc?.active_session_token) : false,
        last_login_at: acc?.last_login_at ?? null,
      });
    }

    participants.sort((a, b) => {
      const clsCmp = String(a.classroom_name || '').localeCompare(String(b.classroom_name || ''), 'id');
      if (clsCmp !== 0) return clsCmp;
      return String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id');
    });

    return jsonNoStore({
      ok: true,
      configured: true,
      activeYear: activeYear ?? null,
      allowStudentExamCard,
      allowQrLogin,
      institution: instRow ?? null,
      classrooms: classrooms || [],
      examPeriods: examPeriods || [],
      participants,
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memuat data peserta CBT.', 500, 'GET /api/cbt/participants')
    );
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_PESERTA_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        error: canManageConfig
          ? diag.message
          : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      },
      503
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama SiM-M belum dikonfigurasi.' }, 503);
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return jsonNoStore({ error: 'Format body JSON tidak valid.' }, 400);
  }

  try {
    const parsed = PostSchema.safeParse(rawBody);
    if (!parsed.success) {
      return jsonNoStore(
        { error: 'Permintaan tidak valid.', details: parsed.error.flatten() },
        400
      );
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();
    const payload = parsed.data;

    const getActiveTerm = async () => {
      const { data: activeYear } = await mainDb
        .from('academic_years')
        .select('id, name, semester')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();
      if (!activeYear?.id) return null;
      const semester: 'GANJIL' | 'GENAP' =
        String(activeYear.semester || 'GANJIL').toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';
      return { id: activeYear.id as string, name: String(activeYear.name || ''), semester };
    };

    if (payload.action === 'GENERATE_BULK') {
      const activeTerm = await getActiveTerm();
      if (!activeTerm) {
        return jsonNoStore(
          { error: 'Tahun pelajaran & semester aktif belum ditetapkan di database utama.' },
          400
        );
      }

      const uniqueStudentIds = payload.student_ids
        ? Array.from(new Set(payload.student_ids))
        : undefined;

      let enrollQuery = mainDb
        .from('student_enrollments')
        .select(
          'student_id, classroom:classrooms(name), student:students(id, full_name, nis, nisn, status)'
        )
        .eq('academic_year_id', activeTerm.id);

      if (payload.classroom_id) {
        enrollQuery = enrollQuery.eq('classroom_id', payload.classroom_id);
      }
      if (uniqueStudentIds && uniqueStudentIds.length > 0) {
        enrollQuery = enrollQuery.in('student_id', uniqueStudentIds);
      }

      const [{ data: enrollments, error: enrollErr }, { data: existingAccounts }] = await Promise.all([
        enrollQuery,
        cbtDb
          .from('cbt_student_accounts')
          .select('student_id, username, academic_year_id, semester'),
      ]);

      if (enrollErr) {
        return withNoStore(
          apiErrorResponse(enrollErr, 'Gagal membaca data siswa.', 500, 'POST /api/cbt/participants')
        );
      }

      const existingMap = new Map(
        (existingAccounts || []).map((a) => [a.student_id as string, a])
      );

      const upsertRows: Array<Record<string, unknown>> = [];
      const skippedNoNisn: Array<{ student_id: string; full_name: string; classroom_name: string }> = [];
      const seen = new Set<string>();
      const yearPrefix = new Date().getFullYear();
      let seq = (existingAccounts || []).length + 1;

      for (const row of enrollments || []) {
        const st = Array.isArray(row.student) ? row.student[0] : row.student;
        if (!st?.id || seen.has(st.id as string)) continue;
        if (st.status && st.status !== 'AKTIF') continue;
        seen.add(st.id as string);

        const cls = Array.isArray(row.classroom) ? row.classroom[0] : row.classroom;
        const classroomName = (cls as { name?: string } | null)?.name || '-';

        const prev = existingMap.get(st.id as string);
        const isActiveTermAccount = Boolean(
          prev &&
            prev.academic_year_id === activeTerm.id &&
            String(prev.semester || '').toUpperCase() === activeTerm.semester
        );

        if (isActiveTermAccount && !payload.overwrite_existing) continue;

        const formattedUsername = formatCbtUsernameFromNisn((st.nisn as string | null) ?? null);
        if (!formattedUsername) {
          skippedNoNisn.push({
            student_id: st.id as string,
            full_name: String(st.full_name || 'Siswa'),
            classroom_name: classroomName,
          });
          continue;
        }

        const plainPwd = generateCbtPassword10();
        const participantNo =
          (st.nis as string | null)?.trim() ||
          `CBT-${yearPrefix}-${String(seq).padStart(4, '0')}`;
        seq += 1;

        upsertRows.push({
          student_id: st.id,
          username: formattedUsername,
          participant_number: participantNo,
          password_hash: hashCbtPassword(plainPwd),
          password_encrypted: encryptCbtSecret(plainPwd),
          academic_year_id: activeTerm.id,
          semester: activeTerm.semester,
          can_view_exam_card: false,
          active_session_token: null,
          is_active: true,
          is_blocked: false,
          created_by: session.userId,
          updated_by: session.userId,
        });
      }

      if (upsertRows.length === 0) {
        const msg =
          skippedNoNisn.length > 0
            ? `0 akun dibuat. ${skippedNoNisn.length} siswa dilewati karena belum memiliki NISN.`
            : 'Semua siswa pada target sudah memiliki akun CBT aktif untuk semester ini.';
        return jsonNoStore({
          ok: true,
          createdCount: 0,
          skippedNoNisn,
          message: msg,
        });
      }

      const { error: upsertErr } = await cbtDb
        .from('cbt_student_accounts')
        .upsert(upsertRows, { onConflict: 'student_id' });

      if (upsertErr) {
        return withNoStore(
          apiErrorResponse(
            upsertErr,
            'Gagal membuat akun CBT massal (pastikan setiap siswa memiliki NISN unik).',
            500,
            'POST /api/cbt/participants'
          )
        );
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'GENERATE_ACCOUNTS',
        targetType: 'cbt_student_accounts',
        summary: `Generate massal ${upsertRows.length} akun peserta CBT (${activeTerm.name} ${activeTerm.semester}, dilewati tanpa NISN: ${skippedNoNisn.length})`,
        metadata: {
          count: upsertRows.length,
          skippedNoNisnCount: skippedNoNisn.length,
          classroom_id: payload.classroom_id ?? null,
          academic_year_id: activeTerm.id,
          semester: activeTerm.semester,
        },
      });

      return jsonNoStore({
        ok: true,
        createdCount: upsertRows.length,
        skippedNoNisn,
        message:
          skippedNoNisn.length > 0
            ? `${upsertRows.length} akun peserta CBT berhasil dibuat/diperbarui (${skippedNoNisn.length} siswa dilewati karena NISN belum diisi).`
            : `${upsertRows.length} akun peserta CBT berhasil dibuat/diperbarui untuk ${activeTerm.name} (${activeTerm.semester}).`,
      });
    }

    if (payload.action === 'UPSERT_ONE') {
      const activeTerm = await getActiveTerm();
      if (!activeTerm) {
        return jsonNoStore(
          { error: 'Tahun pelajaran & semester aktif belum ditetapkan.' },
          400
        );
      }

      const [{ data: studentRow }, { data: existing }] = await Promise.all([
        mainDb.from('students').select('id, nisn').eq('id', payload.student_id).maybeSingle(),
        cbtDb
          .from('cbt_student_accounts')
          .select('id, academic_year_id, semester')
          .eq('student_id', payload.student_id)
          .maybeSingle(),
      ]);

      if (!studentRow) {
        return jsonNoStore({ error: 'Data siswa tidak ditemukan di database utama.' }, 404);
      }

      const lockedUsername = formatCbtUsernameFromNisn((studentRow.nisn as string | null) ?? null);
      if (!lockedUsername) {
        return jsonNoStore(
          {
            error:
              'NISN siswa belum diisi di data induk siswa. Lengkapi NISN terlebih dahulu sebelum membuat/mengubah akun CBT.',
          },
          400
        );
      }

      const existingIsExpired = Boolean(
        existing &&
          (existing.academic_year_id !== activeTerm.id ||
            String(existing.semester || '').toUpperCase() !== activeTerm.semester)
      );

      const plainPwd =
        payload.password ||
        (!existing || existingIsExpired ? generateCbtPassword10() : null);

      const rowData: Record<string, unknown> = {
        student_id: payload.student_id,
        username: lockedUsername,
        participant_number: payload.participant_number || null,
        academic_year_id: activeTerm.id,
        semester: activeTerm.semester,
        updated_by: session.userId,
      };
      if (typeof payload.is_active === 'boolean') rowData.is_active = payload.is_active;
      if (typeof payload.is_blocked === 'boolean') rowData.is_blocked = payload.is_blocked;
      if (payload.block_reason !== undefined) rowData.block_reason = payload.block_reason || null;
      if (!existing) {
        rowData.created_by = session.userId;
        rowData.can_view_exam_card = false;
      } else if (existingIsExpired) {
        rowData.can_view_exam_card = false;
        rowData.active_session_token = null;
      }
      if (plainPwd) {
        rowData.password_hash = hashCbtPassword(plainPwd);
        rowData.password_encrypted = encryptCbtSecret(plainPwd);
        rowData.active_session_token = null;
      }

      const { error } = await cbtDb
        .from('cbt_student_accounts')
        .upsert(rowData, { onConflict: 'student_id' });

      if (error) {
        return withNoStore(
          apiErrorResponse(
            error,
            'Gagal menyimpan akun CBT siswa (pastikan NISN siswa unik).',
            400,
            'POST /api/cbt/participants'
          )
        );
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'UPSERT_ACCOUNT',
        targetType: 'cbt_student_accounts',
        targetId: payload.student_id,
        summary: `Memperbarui akun CBT untuk username "${lockedUsername}"`,
      });

      return jsonNoStore({
        ok: true,
        message: `Akun peserta CBT (${lockedUsername}) berhasil disimpan.`,
      });
    }

    if (payload.action === 'RESET_PASSWORD') {
      const activeTerm = await getActiveTerm();
      if (!activeTerm) {
        return jsonNoStore(
          { error: 'Tahun pelajaran & semester aktif belum ditetapkan.' },
          400
        );
      }

      const uniqueStudentIds = Array.from(new Set(payload.student_ids));
      const { data: matchingAccounts, error: matchErr } = await cbtDb
        .from('cbt_student_accounts')
        .select('student_id')
        .in('student_id', uniqueStudentIds)
        .eq('academic_year_id', activeTerm.id)
        .eq('semester', activeTerm.semester);

      if (matchErr) {
        return withNoStore(
          apiErrorResponse(matchErr, 'Gagal memeriksa akun peserta CBT.', 500, 'POST /api/cbt/participants (RESET_PASSWORD)')
        );
      }

      if (!matchingAccounts || matchingAccounts.length === 0) {
        return jsonNoStore(
          { error: 'Tidak ada akun CBT aktif semester ini yang dapat direset pada pilihan siswa.' },
          400
        );
      }

      let updated = 0;
      for (const acc of matchingAccounts) {
        const sid = acc.student_id as string;
        const newPwd = generateCbtPassword10();
        const { data: updatedRows, error } = await cbtDb
          .from('cbt_student_accounts')
          .update({
            password_hash: hashCbtPassword(newPwd),
            password_encrypted: encryptCbtSecret(newPwd),
            active_session_token: null,
            updated_by: session.userId,
          })
          .eq('student_id', sid)
          .select('student_id');
        if (!error && updatedRows && updatedRows.length > 0) {
          updated += updatedRows.length;
        }
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'RESET_PASSWORD',
        targetType: 'cbt_student_accounts',
        summary: `Reset password 10-karakter untuk ${updated} akun peserta CBT`,
        metadata: { count: updated },
      });

      return jsonNoStore({
        ok: true,
        updatedCount: updated,
        message: `Password ${updated} peserta berhasil direset dengan format 10 karakter.`,
      });
    }

    if (payload.action === 'TOGGLE_CARD_ACCESS') {
      const activeTerm = await getActiveTerm();
      if (!activeTerm) {
        return jsonNoStore(
          { error: 'Tahun pelajaran & semester aktif belum ditetapkan.' },
          400
        );
      }

      if (payload.scope === 'GLOBAL') {
        const { error } = await cbtDb
          .from('cbt_config')
          .upsert(
            {
              id: 'default',
              allow_student_exam_card: payload.allow,
              exam_card_academic_year_id: activeTerm.id,
              exam_card_semester: activeTerm.semester,
              updated_by: session.userId,
            },
            { onConflict: 'id' }
          );

        if (error) {
          return withNoStore(
            apiErrorResponse(
              error,
              'Gagal memperbarui izin global kartu ujian.',
              500,
              'POST /api/cbt/participants (TOGGLE_CARD_ACCESS GLOBAL)'
            )
          );
        }

        await logCbtAdminActivity(cbtDb, {
          session,
          action: 'TOGGLE_EXAM_CARD_GLOBAL',
          targetType: 'cbt_config',
          targetId: 'default',
          summary: `${payload.allow ? 'Membuka' : 'Menutup'} akses lihat kartu ujian peserta secara global (${activeTerm.name} ${activeTerm.semester})`,
        });

        return jsonNoStore({
          ok: true,
          message: `Akses global lihat kartu ujian peserta berhasil ${payload.allow ? 'dibuka' : 'ditutup'}.`,
        });
      }

      const studentIds = Array.from(new Set(payload.student_ids || []));
      if (studentIds.length === 0) {
        return jsonNoStore({ error: 'Pilih minimal 1 peserta.' }, 400);
      }

      const { data: updatedRows, error } = await cbtDb
        .from('cbt_student_accounts')
        .update({
          can_view_exam_card: payload.allow,
          updated_by: session.userId,
        })
        .in('student_id', studentIds)
        .eq('academic_year_id', activeTerm.id)
        .eq('semester', activeTerm.semester)
        .select('student_id');

      if (error) {
        return withNoStore(
          apiErrorResponse(
            error,
            'Gagal memperbarui izin lihat kartu ujian per siswa.',
            500,
            'POST /api/cbt/participants (TOGGLE_CARD_ACCESS STUDENTS)'
          )
        );
      }

      const updatedCount = updatedRows?.length ?? 0;
      if (updatedCount === 0) {
        return jsonNoStore(
          { error: 'Tidak ada akun CBT aktif semester ini pada pilihan siswa tersebut.' },
          400
        );
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'TOGGLE_EXAM_CARD_STUDENTS',
        targetType: 'cbt_student_accounts',
        summary: `${payload.allow ? 'Membuka' : 'Menutup'} akses lihat kartu ujian untuk ${updatedCount} peserta`,
      });

      return jsonNoStore({
        ok: true,
        updatedCount,
        message: `Akses lihat kartu ujian untuk ${updatedCount} peserta berhasil ${payload.allow ? 'dibuka' : 'ditutup'}.`,
      });
    }

    if (payload.action === 'TOGGLE_BLOCK') {
      const uniqueStudentIds = Array.from(new Set(payload.student_ids));
      const updatePayload: Record<string, unknown> = {
        is_blocked: payload.is_blocked,
        block_reason: payload.is_blocked ? payload.block_reason || 'Diblokir oleh operator' : null,
        updated_by: session.userId,
      };
      if (payload.is_blocked) {
        updatePayload.active_session_token = null;
      }

      const { data: updatedRows, error } = await cbtDb
        .from('cbt_student_accounts')
        .update(updatePayload)
        .in('student_id', uniqueStudentIds)
        .select('student_id');

      if (error) {
        return withNoStore(
          apiErrorResponse(error, 'Gagal memperbarui status blokir.', 500, 'POST /api/cbt/participants')
        );
      }

      const updatedCount = updatedRows?.length ?? 0;
      if (updatedCount === 0) {
        return jsonNoStore(
          { error: 'Tidak ada akun CBT yang cocok untuk diperbarui status blokirnya.' },
          400
        );
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: payload.is_blocked ? 'BLOCK_ACCOUNTS' : 'UNBLOCK_ACCOUNTS',
        targetType: 'cbt_student_accounts',
        summary: `${payload.is_blocked ? 'Memblokir' : 'Membuka blokir'} ${updatedCount} akun peserta CBT`,
      });

      return jsonNoStore({
        ok: true,
        updatedCount,
        message: `${updatedCount} akun peserta berhasil ${payload.is_blocked ? 'diblokir' : 'diaktifkan kembali'}.`,
      });
    }

    if (payload.action === 'RESET_LOGIN') {
      const uniqueStudentIds = Array.from(new Set(payload.student_ids));
      const { data: updatedRows, error } = await cbtDb
        .from('cbt_student_accounts')
        .update({
          active_session_token: null,
          updated_by: session.userId,
        })
        .in('student_id', uniqueStudentIds)
        .select('student_id');

      if (error) {
        return withNoStore(
          apiErrorResponse(error, 'Gagal mereset sesi login peserta.', 500, 'POST /api/cbt/participants')
        );
      }

      const updatedCount = updatedRows?.length ?? 0;
      if (updatedCount === 0) {
        return jsonNoStore(
          { error: 'Tidak ada akun CBT yang cocok untuk direset sesi loginnya.' },
          400
        );
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'RESET_LOGIN',
        targetType: 'cbt_student_accounts',
        summary: `Reset sesi login (Single-Session Lock) untuk ${updatedCount} peserta CBT`,
      });

      return jsonNoStore({
        ok: true,
        updatedCount,
        message: `Sesi login ${updatedCount} peserta berhasil direset.`,
      });
    }

    if (payload.action === 'LOG_PRINT_CARDS') {
      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'PRINT_CARDS',
        targetType: 'cbt_student_accounts',
        summary: `Mencetak ${payload.count} Kartu Peserta Ujian CBT${payload.classroom_name ? ` (Kelas ${payload.classroom_name})` : ''}${payload.exam_period_name ? ` — ${payload.exam_period_name}` : ''}`,
      });
      return jsonNoStore({ ok: true });
    }

    return jsonNoStore({ error: 'Aksi tidak dikenal.' }, 400);
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memproses data peserta CBT.', 500, 'POST /api/cbt/participants')
    );
  }
}
