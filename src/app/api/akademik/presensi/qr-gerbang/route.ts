import { NextResponse, after } from 'next/server';
import { z } from 'zod';
import { createSupabaseServerClient, isSupabaseServerConfigured } from '@/lib/supabase/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { getWibTodayDateString } from '@/lib/domain/jtm-late-penalty';
import {
  buildGateAttendanceNotes,
  normalizeGateRef,
  resolveGateConfirmedByRole,
} from '@/lib/domain/qr-gate';
import { notifyStudentFamilyEvent, notifyUserDirect } from '@/lib/notifications/event-hooks';
import { sendWhatsAppMessage } from '@/lib/notifications/whatsapp-gateway';
import { sanitizeApiError } from '@/lib/security/api-error';
import type { AppRole } from '@/types/database';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };
const QR_SCAN_ROLES = Array.from(
  new Set([...PERMISSIONS.PRESENSI_SUBMIT, ...PERMISSIONS.ADMIN_CONFIRM])
);

const ScanSchema = z.object({
  rawCode: z.string().trim().min(2).max(512),
  scanType: z.enum(['MASUK', 'PULANG']).default('MASUK'),
});

interface FastQrGateAuth {
  userId: string;
  roles: AppRole[];
}

function formatWibTime(date: Date | string): string {
  const parsed = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(parsed.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

/**
 * Auth guard ringan khusus scanner QR Gerbang (2 query DB pada fast-path, bukan 10+ query).
 * Fallback ke `getCurrentUserWithRoles()` jika peran berasal dari tugas tambahan GTK.
 */
async function requireFastQrGateSession(
  allowedRoles: readonly AppRole[]
): Promise<{ auth: FastQrGateAuth; errorResponse: null } | { auth: null; errorResponse: NextResponse }> {
  if (!isSupabaseServerConfigured()) {
    return {
      auth: null,
      errorResponse: NextResponse.json(
        { error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.' },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const serverSupabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await serverSupabase.auth.getUser();

  if (authError || !user) {
    return {
      auth: null,
      errorResponse: NextResponse.json(
        { error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.' },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const adminDb = isSupabaseAdminConfigured() ? createSupabaseAdminClient() : serverSupabase;
  const [{ data: profile }, { data: extraRoles }] = await Promise.all([
    adminDb
      .from('profiles')
      .select('primary_role, is_active, account_status')
      .eq('id', user.id)
      .maybeSingle(),
    adminDb.from('user_roles').select('role').eq('user_id', user.id),
  ]);

  if (!profile || !profile.is_active || (profile.account_status && profile.account_status !== 'AKTIF')) {
    return {
      auth: null,
      errorResponse: NextResponse.json(
        { error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.' },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const rolesSet = new Set<AppRole>([(profile.primary_role as AppRole) || 'UMUM']);
  for (const row of extraRoles || []) {
    rolesSet.add(row.role as AppRole);
  }
  const fastRoles = Array.from(rolesSet);
  const allowedSet = new Set<AppRole>(allowedRoles);

  if (fastRoles.some((r) => allowedSet.has(r))) {
    return { auth: { userId: user.id, roles: fastRoles }, errorResponse: null };
  }

  // Fallback jika izin berasal dari tugas tambahan GTK (teacher_additional_duties)
  const fullSession = await getCurrentUserWithRoles();
  if (!fullSession) {
    return {
      auth: null,
      errorResponse: NextResponse.json(
        { error: 'Silakan login terlebih dahulu untuk mengakses fitur ini.' },
        { status: 401, headers: NO_STORE_HEADERS }
      ),
    };
  }
  if (!hasAnyRole(fullSession, allowedRoles)) {
    return {
      auth: null,
      errorResponse: NextResponse.json(
        { error: 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk modul ini.' },
        { status: 403, headers: NO_STORE_HEADERS }
      ),
    };
  }

  return {
    auth: { userId: fullSession.userId, roles: fullSession.roles },
    errorResponse: null,
  };
}

export async function GET() {
  const guard = await requireFastQrGateSession(PERMISSIONS.PRESENSI_VIEW);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ logs: [] }, { headers: NO_STORE_HEADERS });
  }

  const today = getWibTodayDateString();
  const supabase = createSupabaseAdminClient();
  const { data, error } = await supabase
    .from('qr_gate_logs')
    .select('*, student:students(full_name, nis), teacher:teachers_staff(full_name, nip)')
    .gte('scanned_at', `${today}T00:00:00+07:00`)
    .order('scanned_at', { ascending: false })
    .limit(120);

  if (error) {
    if (error.code === '42P01') {
      return NextResponse.json({ logs: [] }, { headers: NO_STORE_HEADERS });
    }
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }
  return NextResponse.json({ logs: data || [] }, { headers: NO_STORE_HEADERS });
}

interface MatchedStudent {
  id: string;
  full_name: string;
  nis: string | null;
  nisn: string | null;
  guardian_phone: string | null;
}

interface MatchedTeacher {
  id: string;
  profile_id: string | null;
  full_name: string;
  nip: string | null;
  npk: string | null;
  peg_id: string | null;
  nuptk: string | null;
  staff_type: string;
}

async function findTodayDuplicateGateLog(params: {
  supabase: ReturnType<typeof createSupabaseAdminClient>;
  personType: 'SISWA' | 'GTK';
  personId: string;
  scanType: 'MASUK' | 'PULANG';
  todayStartWib: string;
}) {
  const idColumn = params.personType === 'SISWA' ? 'student_id' : 'teacher_id';
  const { data } = await params.supabase
    .from('qr_gate_logs')
    .select('id, scanned_at')
    .eq('person_type', params.personType)
    .eq(idColumn, params.personId)
    .eq('scan_type', params.scanType)
    .gte('scanned_at', params.todayStartWib)
    .order('scanned_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data;
}

async function syncGtkAttendance(params: {
  supabase: ReturnType<typeof createSupabaseAdminClient>;
  teacherId: string;
  todayDate: string;
  nowIso: string;
  wibTime: string;
  scanType: 'MASUK' | 'PULANG';
  scannerUserId: string;
  confirmedRole: 'ADMIN' | 'GURU_PIKET';
  existingAtt: {
    id: string;
    confirmed_by: string | null;
    confirmed_at: string | null;
    confirmed_by_role: string | null;
    notes: string | null;
  } | null;
}): Promise<string | null> {
  const { supabase, teacherId, todayDate, nowIso, wibTime, scanType, scannerUserId, confirmedRole, existingAtt } =
    params;

  if (scanType === 'MASUK') {
    const gateNote = `Presensi QR Gerbang MASUK pukul ${wibTime} WIB`;
    if (!existingAtt) {
      const { error } = await supabase.from('teacher_attendances').insert({
        teacher_id: teacherId,
        attendance_date: todayDate,
        check_in_time: nowIso,
        attendance_type: 'HARIAN',
        jtm_earned: 0,
        distance_meters: 0,
        is_within_geofence: true,
        admin_confirmed: true,
        confirmed_by: scannerUserId,
        confirmed_at: nowIso,
        confirmed_by_role: confirmedRole,
        status: 'HADIR',
        notes: gateNote,
      });
      if (error) {
        return 'Log gerbang tercatat, namun sinkronisasi ke presensi harian GTK gagal.';
      }
      return null;
    }

    const { error } = await supabase
      .from('teacher_attendances')
      .update({
        status: 'HADIR',
        is_within_geofence: true,
        admin_confirmed: true,
        confirmed_by: existingAtt.confirmed_by || scannerUserId,
        confirmed_at: existingAtt.confirmed_at || nowIso,
        confirmed_by_role: existingAtt.confirmed_by_role || confirmedRole,
        notes: buildGateAttendanceNotes(existingAtt.notes, gateNote),
      })
      .eq('id', existingAtt.id);
    if (error) {
      return 'Log gerbang tercatat, namun pembaruan presensi harian GTK gagal.';
    }
    return null;
  }

  if (!existingAtt) {
    return 'Tercatat PULANG di log gerbang, namun jam MASUK hari ini belum ditemukan — mohon lengkapi di menu Jam Manual.';
  }

  const gateNote = `Pulang via QR Gerbang pukul ${wibTime} WIB`;
  const { error } = await supabase
    .from('teacher_attendances')
    .update({
      check_out_time: nowIso,
      time_updated_by_role: confirmedRole,
      time_updated_by_profile_id: scannerUserId,
      is_within_geofence: true,
      admin_confirmed: true,
      confirmed_by: existingAtt.confirmed_by || scannerUserId,
      confirmed_at: existingAtt.confirmed_at || nowIso,
      confirmed_by_role: existingAtt.confirmed_by_role || confirmedRole,
      notes: buildGateAttendanceNotes(existingAtt.notes, gateNote),
    })
    .eq('id', existingAtt.id);
  if (error) {
    return 'Log gerbang PULANG tercatat, namun pembaruan jam pulang GTK gagal.';
  }
  return null;
}

export async function POST(request: Request) {
  const guard = await requireFastQrGateSession(QR_SCAN_ROLES);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = ScanSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Kode QR tidak valid.' }, { status: 400 });
    }

    const norm = normalizeGateRef(parsed.data.rawCode);
    if (!norm.valid) {
      return NextResponse.json(
        { error: 'Format kode QR atau nomor induk tidak valid.' },
        { status: 400 }
      );
    }

    const { cleanRef, compactRef, isUuid, typeHint } = norm;
    const supabase = createSupabaseAdminClient();
    const todayDate = getWibTodayDateString();
    const todayStartWib = `${todayDate}T00:00:00+07:00`;
    const nowDate = new Date();
    const nowIso = nowDate.toISOString();
    const wibTime = formatWibTime(nowDate);
    const scanType = parsed.data.scanType;

    // 1. Lookup Siswa & GTK secara paralel & terarah
    const shouldSearchStudent = typeHint !== 'KARTU_GTK';
    const shouldSearchGtk = typeHint !== 'KARTU_SISWA';

    const studentQueries: Array<PromiseLike<{ data: MatchedStudent | null }>> = [];
    if (shouldSearchStudent) {
      const sel = 'id, full_name, nis, nisn, guardian_phone';
      studentQueries.push(
        supabase
          .from('students')
          .select(sel)
          .eq('status', 'AKTIF')
          .eq('qr_token', cleanRef)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('students')
          .select(sel)
          .eq('status', 'AKTIF')
          .eq('nisn', cleanRef)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('students')
          .select(sel)
          .eq('status', 'AKTIF')
          .eq('nis', cleanRef)
          .limit(1)
          .maybeSingle()
      );
      if (compactRef !== cleanRef) {
        studentQueries.push(
          supabase
            .from('students')
            .select(sel)
            .eq('status', 'AKTIF')
            .eq('nisn', compactRef)
            .limit(1)
            .maybeSingle(),
          supabase
            .from('students')
            .select(sel)
            .eq('status', 'AKTIF')
            .eq('nis', compactRef)
            .limit(1)
            .maybeSingle()
        );
      }
      if (isUuid && typeHint === 'KARTU_SISWA') {
        studentQueries.push(
          supabase
            .from('students')
            .select(sel)
            .eq('status', 'AKTIF')
            .eq('id', cleanRef)
            .limit(1)
            .maybeSingle()
        );
      }
    }

    const gtkQueries: Array<PromiseLike<{ data: MatchedTeacher | null }>> = [];
    if (shouldSearchGtk) {
      const sel = 'id, profile_id, full_name, nip, npk, peg_id, nuptk, staff_type';
      gtkQueries.push(
        supabase
          .from('teachers_staff')
          .select(sel)
          .eq('is_active', true)
          .eq('nip', cleanRef)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('teachers_staff')
          .select(sel)
          .eq('is_active', true)
          .eq('npk', cleanRef)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('teachers_staff')
          .select(sel)
          .eq('is_active', true)
          .eq('peg_id', cleanRef)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('teachers_staff')
          .select(sel)
          .eq('is_active', true)
          .eq('nuptk', cleanRef)
          .limit(1)
          .maybeSingle()
      );
      if (compactRef !== cleanRef) {
        gtkQueries.push(
          supabase
            .from('teachers_staff')
            .select(sel)
            .eq('is_active', true)
            .eq('nip', compactRef)
            .limit(1)
            .maybeSingle(),
          supabase
            .from('teachers_staff')
            .select(sel)
            .eq('is_active', true)
            .eq('npk', compactRef)
            .limit(1)
            .maybeSingle(),
          supabase
            .from('teachers_staff')
            .select(sel)
            .eq('is_active', true)
            .eq('peg_id', compactRef)
            .limit(1)
            .maybeSingle(),
          supabase
            .from('teachers_staff')
            .select(sel)
            .eq('is_active', true)
            .eq('nuptk', compactRef)
            .limit(1)
            .maybeSingle()
        );
      }
      if (isUuid) {
        gtkQueries.push(
          supabase
            .from('teachers_staff')
            .select(sel)
            .eq('is_active', true)
            .eq('id', cleanRef)
            .limit(1)
            .maybeSingle()
        );
      }
    }

    const [studentResList, gtkResList] = await Promise.all([
      Promise.all(studentQueries),
      Promise.all(gtkQueries),
    ]);

    const student = studentResList.find((r) => Boolean(r.data))?.data || null;
    let teacher = gtkResList.find((r) => Boolean(r.data))?.data || null;

    // Fallback aman jika NIP/NPK/PegID/NUPTK GTK tersimpan dengan spasi berbeda di DB
    if (!student && !teacher && shouldSearchGtk && /^\d{8,24}$/.test(compactRef)) {
      const { data: activeTeachers } = await supabase
        .from('teachers_staff')
        .select('id, profile_id, full_name, nip, npk, peg_id, nuptk, staff_type')
        .eq('is_active', true)
        .limit(500);
      teacher =
        (activeTeachers || []).find(
          (t) =>
            t.nip?.replace(/\s+/g, '') === compactRef ||
            t.npk?.replace(/\s+/g, '') === compactRef ||
            t.peg_id?.replace(/\s+/g, '') === compactRef ||
            t.nuptk?.replace(/\s+/g, '') === compactRef
        ) || null;
    }

    // 2. Proses SISWA
    if (student) {
      // Cegah scan ganda (anti-duplikat & anti-spam notifikasi di hari yang sama)
      const existingGateLog = await findTodayDuplicateGateLog({
        supabase,
        personType: 'SISWA',
        personId: student.id,
        scanType,
        todayStartWib,
      });

      if (existingGateLog) {
        const prevTimeWib = formatWibTime(existingGateLog.scanned_at);
        return NextResponse.json(
          {
            ok: true,
            duplicate: true,
            personType: 'SISWA',
            personName: student.full_name,
            scanType,
            timeWib: prevTimeWib,
            message: `${student.full_name} sudah tercatat ${scanType} pukul ${prevTimeWib} WIB hari ini.`,
          },
          { headers: NO_STORE_HEADERS }
        );
      }

      const { data: logRow, error: logErr } = await supabase
        .from('qr_gate_logs')
        .insert({
          person_type: 'SISWA',
          student_id: student.id,
          scan_type: scanType,
          scanned_by: guard.auth.userId,
        })
        .select('*')
        .single();
      if (logErr) return NextResponse.json({ error: sanitizeApiError(logErr) }, { status: 500 });

      const scannerUserId = guard.auth.userId;
      after(async () => {
        try {
          const [{ data: activeYearRow }, { data: enrRows }, { data: existingDailyAtt }] =
            await Promise.all([
              supabase
                .from('academic_years')
                .select('id')
                .eq('is_active', true)
                .limit(1)
                .maybeSingle(),
              supabase
                .from('student_enrollments')
                .select('classroom_id, academic_year_id')
                .eq('student_id', student.id)
                .order('created_at', { ascending: false })
                .limit(10),
              supabase
                .from('student_attendances')
                .select('id, status, notes')
                .eq('student_id', student.id)
                .eq('attendance_date', todayDate)
                .is('schedule_id', null)
                .maybeSingle(),
            ]);

          const enrollments = enrRows || [];
          const activeEnr = activeYearRow?.id
            ? enrollments.find((e) => e.academic_year_id === activeYearRow.id)
            : undefined;
          const classroomId = (activeEnr || enrollments[0])?.classroom_id || null;

          if (scanType === 'MASUK') {
            const gateNote = `Hadir via Presensi QR Gerbang pukul ${wibTime} WIB`;
            if (existingDailyAtt) {
              await supabase
                .from('student_attendances')
                .update({
                  status: 'HADIR',
                  notes: buildGateAttendanceNotes(existingDailyAtt.notes, gateNote),
                  recorded_by: scannerUserId,
                })
                .eq('id', existingDailyAtt.id);
            } else if (classroomId) {
              const { error: insAttErr } = await supabase.from('student_attendances').insert({
                student_id: student.id,
                classroom_id: classroomId,
                schedule_id: null,
                attendance_date: todayDate,
                status: 'HADIR',
                notes: gateNote,
                recorded_by: scannerUserId,
              });
              // Fallback jika terjadi race condition dengan absensi harian Guru Piket (unique index 23505)
              if (insAttErr?.code === '23505') {
                const { data: racedRow } = await supabase
                  .from('student_attendances')
                  .select('id, notes')
                  .eq('student_id', student.id)
                  .eq('attendance_date', todayDate)
                  .is('schedule_id', null)
                  .maybeSingle();
                if (racedRow) {
                  await supabase
                    .from('student_attendances')
                    .update({
                      status: 'HADIR',
                      notes: buildGateAttendanceNotes(racedRow.notes, gateNote),
                      recorded_by: scannerUserId,
                    })
                    .eq('id', racedRow.id);
                }
              }
            }
          } else if (scanType === 'PULANG' && existingDailyAtt) {
            await supabase
              .from('student_attendances')
              .update({
                notes: buildGateAttendanceNotes(
                  existingDailyAtt.notes,
                  `Pulang via QR Gerbang pukul ${wibTime} WIB`
                ),
              })
              .eq('id', existingDailyAtt.id);
          }

          const notifBody =
            scanType === 'MASUK'
              ? `Ananda ${student.full_name} telah tiba di madrasah pukul ${wibTime} WIB.`
              : `Ananda ${student.full_name} telah memindai QR pulang pukul ${wibTime} WIB.`;

          await Promise.all([
            notifyStudentFamilyEvent({
              studentId: student.id,
              categoryKey: 'PRESENSI_SISWA',
              title:
                scanType === 'MASUK'
                  ? 'Notifikasi Kedatangan Siswa'
                  : 'Notifikasi Kepulangan Siswa',
              body: notifBody,
              url: '/portal/orang-tua/absensi',
              dedupeKey: `qr-gate-siswa-${student.id}-${todayDate}-${scanType}`,
              createdBy: scannerUserId,
            }),
            sendWhatsAppMessage({
              phone: student.guardian_phone,
              message: `[SiM-M] ${notifBody}`,
              eventType: 'QR_ARRIVAL',
            }),
          ]);
        } catch {
          // Non-blocking background sync/notification
        }
      });

      return NextResponse.json(
        {
          ok: true,
          duplicate: false,
          personType: 'SISWA',
          personName: student.full_name,
          scanType,
          timeWib: wibTime,
          log: {
            ...logRow,
            student: { full_name: student.full_name, nis: student.nis },
            teacher: null,
          },
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // 3. Proses GTK
    if (teacher) {
      const existingGateLog = await findTodayDuplicateGateLog({
        supabase,
        personType: 'GTK',
        personId: teacher.id,
        scanType,
        todayStartWib,
      });

      if (existingGateLog) {
        const prevTimeWib = formatWibTime(existingGateLog.scanned_at);
        return NextResponse.json(
          {
            ok: true,
            duplicate: true,
            personType: 'GTK',
            personName: teacher.full_name,
            scanType,
            timeWib: prevTimeWib,
            message: `${teacher.full_name} sudah tercatat ${scanType} pukul ${prevTimeWib} WIB hari ini.`,
          },
          { headers: NO_STORE_HEADERS }
        );
      }

      const [gateInsertRes, dailyAttRes] = await Promise.all([
        supabase
          .from('qr_gate_logs')
          .insert({
            person_type: 'GTK',
            teacher_id: teacher.id,
            scan_type: scanType,
            scanned_by: guard.auth.userId,
          })
          .select('*')
          .single(),
        supabase
          .from('teacher_attendances')
          .select(
            'id, confirmed_by, confirmed_at, confirmed_by_role, notes'
          )
          .eq('teacher_id', teacher.id)
          .eq('attendance_date', todayDate)
          .in('attendance_type', ['HARIAN', 'MENGAJAR', 'PENGAWAS_UJIAN'])
          .order('check_in_time', { ascending: true })
          .limit(1)
          .maybeSingle(),
      ]);

      if (gateInsertRes.error) {
        return NextResponse.json({ error: sanitizeApiError(gateInsertRes.error) }, { status: 500 });
      }

      const logRow = gateInsertRes.data;
      const confirmedRole = resolveGateConfirmedByRole(guard.auth.roles);
      const warning = await syncGtkAttendance({
        supabase,
        teacherId: teacher.id,
        todayDate,
        nowIso,
        wibTime,
        scanType,
        scannerUserId: guard.auth.userId,
        confirmedRole,
        existingAtt: dailyAttRes.data,
      });

      const scannerUserId = guard.auth.userId;
      const teacherProfileId = teacher.profile_id;
      after(async () => {
        if (!teacherProfileId) return;
        await notifyUserDirect({
          userId: teacherProfileId,
          categoryKey: 'SDM_HONORARIUM',
          title:
            scanType === 'MASUK'
              ? 'Presensi Masuk QR Gerbang Tercatat'
              : 'Presensi Pulang QR Gerbang Tercatat',
          body:
            scanType === 'MASUK'
              ? `Kehadiran MASUK Anda tercatat melalui QR Gerbang pukul ${wibTime} WIB dan telah terkonfirmasi.`
              : warning
                ? `Scan PULANG Anda tercatat di log gerbang pukul ${wibTime} WIB, namun jam MASUK hari ini belum ditemukan.`
                : `Presensi PULANG Anda tercatat melalui QR Gerbang pukul ${wibTime} WIB.`,
          url: '/portal/gtk/presensi-saya',
          dedupeKey: `qr-gate-gtk-${teacher.id}-${todayDate}-${scanType}`,
          createdBy: scannerUserId,
        });
      });

      return NextResponse.json(
        {
          ok: true,
          duplicate: false,
          warning,
          personType: 'GTK',
          personName: teacher.full_name,
          scanType,
          timeWib: wibTime,
          log: {
            ...logRow,
            student: null,
            teacher: { full_name: teacher.full_name, nip: teacher.nip },
          },
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      { error: `Kode QR "${cleanRef}" tidak cocok dengan data Siswa atau GTK aktif.` },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      { error: 'Gagal memproses scan QR gerbang.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
