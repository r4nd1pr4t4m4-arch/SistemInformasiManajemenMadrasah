import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import {
  decryptCbtSecret,
  encryptCbtSecret,
  generateReadablePassword,
  hashCbtPassword,
} from '@/lib/cbt/crypto';
import { logCbtAdminActivity } from '@/lib/cbt/audit';

const GenerateBulkSchema = z.object({
  action: z.literal('GENERATE_BULK'),
  classroom_id: z.string().uuid().optional().nullable(),
  student_ids: z.array(z.string().uuid()).optional(),
  overwrite_existing: z.boolean().default(false),
  password_length: z.number().int().min(6).max(12).default(6),
});

const UpsertOneSchema = z.object({
  action: z.literal('UPSERT_ONE'),
  student_id: z.string().uuid(),
  username: z.string().trim().min(3).max(50),
  participant_number: z.string().trim().max(50).optional().nullable(),
  password: z.string().trim().min(4).max(32).optional(),
  is_active: z.boolean().optional(),
  is_blocked: z.boolean().optional(),
  block_reason: z.string().trim().max(250).optional().nullable(),
});

const ResetPasswordSchema = z.object({
  action: z.literal('RESET_PASSWORD'),
  student_ids: z.array(z.string().uuid()).min(1),
  password_length: z.number().int().min(6).max(12).default(6),
});

const ToggleBlockSchema = z.object({
  action: z.literal('TOGGLE_BLOCK'),
  student_ids: z.array(z.string().uuid()).min(1),
  is_blocked: z.boolean(),
  block_reason: z.string().trim().max(250).optional().nullable(),
});

const ResetLoginSchema = z.object({
  action: z.literal('RESET_LOGIN'),
  student_ids: z.array(z.string().uuid()).min(1),
});

const LogPrintCardsSchema = z.object({
  action: z.literal('LOG_PRINT_CARDS'),
  count: z.number().int().min(1),
  classroom_name: z.string().optional().nullable(),
  exam_period_name: z.string().optional().nullable(),
});

const PostSchema = z.discriminatedUnion('action', [
  GenerateBulkSchema,
  UpsertOneSchema,
  ResetPasswordSchema,
  ToggleBlockSchema,
  ResetLoginSchema,
  LogPrintCardsSchema,
]);

function makeDefaultUsername(nis: string | null, nisn: string | null, studentId: string): string {
  const cleanNis = (nis || '').replace(/[^a-zA-Z0-9._-]/g, '').trim();
  if (cleanNis.length >= 3) return cleanNis;
  const cleanNisn = (nisn || '').replace(/[^a-zA-Z0-9._-]/g, '').trim();
  if (cleanNisn.length >= 3) return cleanNisn;
  return `siswa_${studentId.slice(0, 8)}`;
}

export async function GET(request: NextRequest) {
  const { errorResponse } = await requireApiRoles(PERMISSIONS.CBT_PESERTA_MANAGE);
  if (errorResponse) return errorResponse;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({
      ok: false,
      configured: false,
      message: diag.message,
      participants: [],
      classrooms: [],
      examPeriods: [],
    });
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database utama SiM-M belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const classroomId = searchParams.get('classroom_id') || '';
    const examPeriodId = searchParams.get('exam_period_id') || '';
    const includePasswords = searchParams.get('include_passwords') === 'true';

    const mainDb = createSupabaseAdminClient();
    const cbtDb = createCbtSupabaseAdminClient();

    const { data: activeYear } = await mainDb
      .from('academic_years')
      .select('id, name, semester')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    let classroomsQuery = mainDb
      .from('classrooms')
      .select('id, name, grade_level')
      .order('grade_level')
      .order('name');
    if (activeYear?.id) {
      classroomsQuery = classroomsQuery.eq('academic_year_id', activeYear.id);
    }

    const [{ data: classrooms }, { data: examPeriods }, { data: instRow }] =
      await Promise.all([
        classroomsQuery,
        mainDb.from('exam_periods').select('id, name, start_date, end_date').order('start_date', { ascending: false }).limit(20),
        mainDb.from('institution_settings').select('name, address, headmaster_name, head_title_label').limit(1).maybeSingle(),
      ]);

    let enrollQuery = mainDb
      .from('student_enrollments')
      .select('student_id, classroom_id, classroom:classrooms(id, name, grade_level), student:students(id, full_name, nis, nisn, status)')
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
          .select('id, student_id, username, participant_number, password_encrypted, is_active, is_blocked, block_reason, active_session_token, last_login_at, updated_at'),
      ]);

    if (enrollErr) {
      return apiErrorResponse(enrollErr, 'Gagal memuat daftar siswa DB-1.', 500, 'GET /api/cbt/participants');
    }
    if (accErr) {
      return apiErrorResponse(accErr, 'Gagal memuat akun peserta CBT DB-3.', 500, 'GET /api/cbt/participants');
    }

    // Pemetaan ruang ujian & nomor kursi jika periode ujian dipilih
    const roomByStudent = new Map<string, { roomName: string; seatNumber: string | null }>();
    if (examPeriodId) {
      const { data: roomRows } = await mainDb
        .from('exam_room_students')
        .select('student_id, seat_number, room:exam_rooms(room_name)')
        .eq('exam_period_id', examPeriodId);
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

      let plainPassword: string | null = null;
      if (includePasswords && acc?.password_encrypted) {
        try {
          plainPassword = decryptCbtSecret(acc.password_encrypted as string);
        } catch {
          plainPassword = null;
        }
      }

      participants.push({
        student_id: student.id,
        full_name: student.full_name,
        nis: student.nis ?? null,
        nisn: student.nisn ?? null,
        classroom_id: cls?.id ?? row.classroom_id ?? null,
        classroom_name: cls?.name ?? 'Belum ada rombel',
        grade_level: cls?.grade_level ?? null,
        exam_room_name: roomInfo?.roomName ?? null,
        seat_number: roomInfo?.seatNumber ?? null,
        has_account: Boolean(acc),
        account_id: acc?.id ?? null,
        username: acc?.username ?? null,
        participant_number: acc?.participant_number ?? null,
        plain_password: plainPassword,
        is_active: acc ? Boolean(acc.is_active) : false,
        is_blocked: acc ? Boolean(acc.is_blocked) : false,
        block_reason: acc?.block_reason ?? null,
        is_logged_in: Boolean(acc?.active_session_token),
        last_login_at: acc?.last_login_at ?? null,
      });
    }

    participants.sort((a, b) => {
      const clsCmp = String(a.classroom_name || '').localeCompare(String(b.classroom_name || ''), 'id');
      if (clsCmp !== 0) return clsCmp;
      return String(a.full_name || '').localeCompare(String(b.full_name || ''), 'id');
    });

    return NextResponse.json({
      ok: true,
      configured: true,
      activeYear: activeYear ?? null,
      institution: instRow ?? null,
      classrooms: classrooms || [],
      examPeriods: examPeriods || [],
      participants,
    });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memuat data peserta CBT.', 500, 'GET /api/cbt/participants');
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_PESERTA_MANAGE);
  if (errorResponse || !session) return errorResponse!;

  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return NextResponse.json({ error: diag.message }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = PostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Permintaan tidak valid.', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const mainDb = createSupabaseAdminClient();
    const payload = parsed.data;

    if (payload.action === 'GENERATE_BULK') {
      const { data: activeYear } = await mainDb
        .from('academic_years')
        .select('id')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();

      let enrollQuery = mainDb
        .from('student_enrollments')
        .select('student_id, student:students(id, full_name, nis, nisn, status)');

      if (activeYear?.id) {
        enrollQuery = enrollQuery.eq('academic_year_id', activeYear.id);
      }
      if (payload.classroom_id) {
        enrollQuery = enrollQuery.eq('classroom_id', payload.classroom_id);
      }
      if (payload.student_ids && payload.student_ids.length > 0) {
        enrollQuery = enrollQuery.in('student_id', payload.student_ids);
      }

      const [{ data: enrollments, error: enrollErr }, { data: existingAccounts }] = await Promise.all([
        enrollQuery,
        cbtDb.from('cbt_student_accounts').select('student_id, username'),
      ]);

      if (enrollErr) {
        return apiErrorResponse(enrollErr, 'Gagal membaca data siswa.', 500, 'POST /api/cbt/participants');
      }

      const existingByStudent = new Set((existingAccounts || []).map((a) => a.student_id as string));
      const usedUsernames = new Set(
        (existingAccounts || []).map((a) => String(a.username || '').toLowerCase())
      );

      const upsertRows: Array<Record<string, unknown>> = [];
      const seen = new Set<string>();
      const yearPrefix = new Date().getFullYear();
      let seq = (existingAccounts || []).length + 1;

      for (const row of enrollments || []) {
        const st = Array.isArray(row.student) ? row.student[0] : row.student;
        if (!st?.id || seen.has(st.id as string)) continue;
        if (st.status && st.status !== 'AKTIF') continue;
        seen.add(st.id as string);

        const alreadyExists = existingByStudent.has(st.id as string);
        if (alreadyExists && !payload.overwrite_existing) continue;

        let baseUsername = makeDefaultUsername(
          (st.nis as string | null) ?? null,
          (st.nisn as string | null) ?? null,
          st.id as string
        );
        if (!alreadyExists) {
          let candidate = baseUsername;
          let suffix = 1;
          while (usedUsernames.has(candidate.toLowerCase())) {
            candidate = `${baseUsername}_${suffix}`;
            suffix += 1;
          }
          baseUsername = candidate;
          usedUsernames.add(baseUsername.toLowerCase());
        } else {
          const prev = (existingAccounts || []).find((a) => a.student_id === st.id);
          if (prev?.username) baseUsername = prev.username as string;
        }

        const plainPwd = generateReadablePassword(payload.password_length);
        const participantNo =
          (st.nis as string | null)?.trim() ||
          `CBT-${yearPrefix}-${String(seq).padStart(4, '0')}`;
        seq += 1;

        upsertRows.push({
          student_id: st.id,
          username: baseUsername,
          participant_number: participantNo,
          password_hash: hashCbtPassword(plainPwd),
          password_encrypted: encryptCbtSecret(plainPwd),
          is_active: true,
          is_blocked: false,
          created_by: session.userId,
          updated_by: session.userId,
        });
      }

      if (upsertRows.length === 0) {
        return NextResponse.json({
          ok: true,
          createdCount: 0,
          message: 'Semua siswa pada target sudah memiliki akun CBT.',
        });
      }

      const { error: upsertErr } = await cbtDb
        .from('cbt_student_accounts')
        .upsert(upsertRows, { onConflict: 'student_id' });

      if (upsertErr) {
        return apiErrorResponse(upsertErr, 'Gagal membuat akun CBT massal.', 500, 'POST /api/cbt/participants');
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'GENERATE_ACCOUNTS',
        targetType: 'cbt_student_accounts',
        summary: `Generate massal ${upsertRows.length} akun peserta CBT (timpa ulang: ${payload.overwrite_existing ? 'Ya' : 'Tidak'})`,
        metadata: { count: upsertRows.length, classroom_id: payload.classroom_id ?? null },
      });

      return NextResponse.json({
        ok: true,
        createdCount: upsertRows.length,
        message: `${upsertRows.length} akun peserta CBT berhasil dibuat/diperbarui.`,
      });
    }

    if (payload.action === 'UPSERT_ONE') {
      const { data: existing } = await cbtDb
        .from('cbt_student_accounts')
        .select('id, password_hash, password_encrypted')
        .eq('student_id', payload.student_id)
        .maybeSingle();

      const plainPwd = payload.password || (!existing ? generateReadablePassword(6) : null);
      const rowData: Record<string, unknown> = {
        student_id: payload.student_id,
        username: payload.username,
        participant_number: payload.participant_number || null,
        updated_by: session.userId,
      };
      if (typeof payload.is_active === 'boolean') rowData.is_active = payload.is_active;
      if (typeof payload.is_blocked === 'boolean') rowData.is_blocked = payload.is_blocked;
      if (payload.block_reason !== undefined) rowData.block_reason = payload.block_reason || null;
      if (!existing) rowData.created_by = session.userId;
      if (plainPwd) {
        rowData.password_hash = hashCbtPassword(plainPwd);
        rowData.password_encrypted = encryptCbtSecret(plainPwd);
      }

      const { error } = await cbtDb
        .from('cbt_student_accounts')
        .upsert(rowData, { onConflict: 'student_id' });

      if (error) {
        return apiErrorResponse(error, 'Gagal menyimpan akun CBT siswa (pastikan username unik).', 400, 'POST /api/cbt/participants');
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'UPSERT_ACCOUNT',
        targetType: 'cbt_student_accounts',
        targetId: payload.student_id,
        summary: `Memperbarui akun CBT untuk username "${payload.username}"`,
      });

      return NextResponse.json({ ok: true, message: 'Akun peserta CBT berhasil disimpan.' });
    }

    if (payload.action === 'RESET_PASSWORD') {
      let updated = 0;
      for (const sid of payload.student_ids) {
        const newPwd = generateReadablePassword(payload.password_length);
        const { error } = await cbtDb
          .from('cbt_student_accounts')
          .update({
            password_hash: hashCbtPassword(newPwd),
            password_encrypted: encryptCbtSecret(newPwd),
            active_session_token: null,
            updated_by: session.userId,
          })
          .eq('student_id', sid);
        if (!error) updated += 1;
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'RESET_PASSWORD',
        targetType: 'cbt_student_accounts',
        summary: `Reset password ${updated} akun peserta CBT`,
        metadata: { count: updated },
      });

      return NextResponse.json({
        ok: true,
        updatedCount: updated,
        message: `Password ${updated} peserta berhasil direset.`,
      });
    }

    if (payload.action === 'TOGGLE_BLOCK') {
      const { error } = await cbtDb
        .from('cbt_student_accounts')
        .update({
          is_blocked: payload.is_blocked,
          block_reason: payload.is_blocked ? payload.block_reason || 'Diblokir oleh operator' : null,
          active_session_token: payload.is_blocked ? null : undefined,
          updated_by: session.userId,
        })
        .in('student_id', payload.student_ids);

      if (error) {
        return apiErrorResponse(error, 'Gagal memperbarui status blokir.', 500, 'POST /api/cbt/participants');
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: payload.is_blocked ? 'BLOCK_ACCOUNTS' : 'UNBLOCK_ACCOUNTS',
        targetType: 'cbt_student_accounts',
        summary: `${payload.is_blocked ? 'Memblokir' : 'Membuka blokir'} ${payload.student_ids.length} akun peserta CBT`,
      });

      return NextResponse.json({
        ok: true,
        message: `${payload.student_ids.length} akun peserta berhasil ${payload.is_blocked ? 'diblokir' : 'diaktifkan kembali'}.`,
      });
    }

    if (payload.action === 'RESET_LOGIN') {
      const { error } = await cbtDb
        .from('cbt_student_accounts')
        .update({
          active_session_token: null,
          updated_by: session.userId,
        })
        .in('student_id', payload.student_ids);

      if (error) {
        return apiErrorResponse(error, 'Gagal mereset sesi login peserta.', 500, 'POST /api/cbt/participants');
      }

      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'RESET_LOGIN',
        targetType: 'cbt_student_accounts',
        summary: `Reset sesi login (Single-Session Lock) untuk ${payload.student_ids.length} peserta CBT`,
      });

      return NextResponse.json({
        ok: true,
        message: `Sesi login ${payload.student_ids.length} peserta berhasil direset.`,
      });
    }

    if (payload.action === 'LOG_PRINT_CARDS') {
      await logCbtAdminActivity(cbtDb, {
        session,
        action: 'PRINT_CARDS',
        targetType: 'cbt_student_accounts',
        summary: `Mencetak ${payload.count} Kartu Peserta Ujian CBT${payload.classroom_name ? ` (Kelas ${payload.classroom_name})` : ''}${payload.exam_period_name ? ` — ${payload.exam_period_name}` : ''}`,
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 });
  } catch (err) {
    return apiErrorResponse(err, 'Gagal memproses data peserta CBT.', 500, 'POST /api/cbt/participants');
  }
}
