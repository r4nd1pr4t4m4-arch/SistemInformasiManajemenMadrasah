import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { escapeLikePattern, resolveTeacherForProfile } from '@/lib/sdm/sync';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';
import {
  resolveStudentExamCardForTerm,
  type ResolveStudentExamCardResult,
} from '@/lib/cbt/exam-card-access';

const ALLOWED_SCOPES = new Set(['siswa', 'orang-tua', 'gtk', 'umum']);

function unwrapSingleRelation<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

function normalizeScheduleRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    subject: unwrapSingleRelation(
      row.subject as Record<string, unknown> | Array<Record<string, unknown>> | null | undefined
    ),
    teacher: unwrapSingleRelation(
      row.teacher as Record<string, unknown> | Array<Record<string, unknown>> | null | undefined
    ),
    classroom: unwrapSingleRelation(
      row.classroom as Record<string, unknown> | Array<Record<string, unknown>> | null | undefined
    ),
  };
}
function normalizePicketRow(row: Record<string, unknown>): Record<string, unknown> {
  return {
    ...row,
    ...('student' in row
      ? {
          student: unwrapSingleRelation(
            row.student as Record<string, unknown> | Array<Record<string, unknown>> | null | undefined
          ),
        }
      : {}),
    ...('academic_year' in row
      ? {
          academic_year: unwrapSingleRelation(
            row.academic_year as
              | Record<string, unknown>
              | Array<Record<string, unknown>>
              | null
              | undefined
          ),
        }
      : {}),
  };
}

function normalizeAttendanceRow(row: Record<string, unknown>): Record<string, unknown> {
  const rawSchedule = unwrapSingleRelation(
    row.schedule as Record<string, unknown> | Array<Record<string, unknown>> | null | undefined
  );
  const normalizedSchedule = rawSchedule
    ? {
        ...rawSchedule,
        ...('subject' in rawSchedule
          ? {
              subject: unwrapSingleRelation(
                rawSchedule.subject as
                  | Record<string, unknown>
                  | Array<Record<string, unknown>>
                  | null
                  | undefined
              ),
            }
          : {}),
        ...('classroom' in rawSchedule
          ? {
              classroom: unwrapSingleRelation(
                rawSchedule.classroom as
                  | Record<string, unknown>
                  | Array<Record<string, unknown>>
                  | null
                  | undefined
              ),
            }
          : {}),
      }
    : null;

  return {
    ...row,
    ...('classroom' in row
      ? {
          classroom: unwrapSingleRelation(
            row.classroom as
              | Record<string, unknown>
              | Array<Record<string, unknown>>
              | null
              | undefined
          ),
        }
      : {}),
    ...('schedule' in row ? { schedule: normalizedSchedule } : {}),
  };
}

const ALLOWED_SECTIONS = new Set([
  'all',
  'jadwal-pelajaran',
  'jadwal-piket',
  'tabungan',
  'absensi',
  'spp',
  'ujian',
  'bk',
  'guru-wali',
  'honorarium',
]);

export async function GET(request: NextRequest) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const scopeParam = request.nextUrl.searchParams.get('scope');
  const section = request.nextUrl.searchParams.get('section') || 'all';
  const requestedStudentId = request.nextUrl.searchParams.get('student_id')?.trim() || null;

  if (requestedStudentId && !UUID_REGEX.test(requestedStudentId)) {
    return NextResponse.json(
      { error: 'Parameter student_id tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  if (scopeParam && !ALLOWED_SCOPES.has(scopeParam)) {
    return NextResponse.json(
      { error: 'Parameter ruang lingkup (scope) tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  if (!ALLOWED_SECTIONS.has(section)) {
    return NextResponse.json(
      { error: 'Parameter bagian (section) tidak valid.' },
      { status: 400, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const canViewGtk = hasAnyRole(session, PERMISSIONS.GTK_PERSONAL_VIEW);
  const canViewOrtu = session.roles.includes('ORANG_TUA');
  const canViewSiswa = session.roles.includes('SISWA');
  const canViewUmum = session.roles.includes('UMUM') || session.roles.includes('ALUMNI');

  if (
    (scopeParam === 'gtk' && !canViewGtk) ||
    (scopeParam === 'orang-tua' && !canViewOrtu) ||
    (scopeParam === 'siswa' && !canViewSiswa) ||
    (scopeParam === 'umum' && !canViewUmum)
  ) {
    return NextResponse.json(
      { error: 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk ruang lingkup ini.' },
      { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const scope =
    scopeParam ||
    (session.roles.includes('SISWA')
      ? 'siswa'
      : session.roles.includes('ORANG_TUA')
      ? 'orang-tua'
      : canViewGtk
      ? 'gtk'
      : 'umum');

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      {
        scope,
        profile: {
          userId: session.userId,
          fullName: session.fullName,
          email: session.email,
          roles: session.roles,
        },
        student: null,
        children: [],
        teacher: null,
        classroom: null,
        schedules: [],
        pickets: [],
        savingsAccounts: [],
        savingsTransactions: [],
        attendances: [],
        bills: [],
        payments: [],
        financePaymentChannels: [],
        sppDispensations: [],
        sppPaymentProofs: [],
        honorariums: [],
        bkRecords: [],
        examRooms: [],
        cbtExamCard: null,
        guruWaliTeacher: null,
        guruWaliLogs: [],
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const supabase = createSupabaseAdminClient();

  // 1. Resolve identity (strictly isolated by requested scope)
  let activeStudent: Record<string, unknown> | null = null;
  let children: Array<Record<string, unknown>> = [];
  let activeTeacher: Record<string, unknown> | null = null;
  let activeClassroom: Record<string, unknown> | null = null;
  let activeEnrollmentAcademicYearId: string | null = null;

  if (scope === 'siswa' && canViewSiswa) {
    const { data: st } = await supabase
      .from('students')
      .select('id, full_name, nis, nisn, gender, status, phone, email')
      .eq('profile_id', session.userId)
      .maybeSingle();
    if (st) activeStudent = st;
  }

  if (scope === 'orang-tua' && canViewOrtu) {
    const { data: guards, error: guardsErr } = await supabase
      .from('student_guardians')
      .select(
        'id, relationship, is_primary, student:students(id, full_name, nis, nisn, gender, status, phone, email)'
      )
      .eq('profile_id', session.userId)
      .eq('is_active', true)
      .order('is_primary', { ascending: false });

    if (guardsErr) {
      console.error('[api/portal/personal] student_guardians query error:', guardsErr.message);
    }

    let guardianRows = guards || [];

    // Fallback: jika role ORANG_TUA aktif namun profile_id belum tertaut, cocokkan via email yang sama
    if (guardianRows.length === 0 && session.email) {
      const { data: byEmailGuards } = await supabase
        .from('student_guardians')
        .select(
          'id, relationship, is_primary, student:students(id, full_name, nis, nisn, gender, status, phone, email)'
        )
        .ilike('email', escapeLikePattern(session.email.trim()))
        .is('profile_id', null)
        .eq('is_active', true)
        .order('is_primary', { ascending: false });

      if (byEmailGuards && byEmailGuards.length > 0) {
        await supabase
          .from('student_guardians')
          .update({ profile_id: session.userId, updated_at: new Date().toISOString() })
          .in(
            'id',
            byEmailGuards.map((g) => g.id)
          )
          .is('profile_id', null);
        guardianRows = byEmailGuards;
      }
    }

    const childMap = new Map<string, Record<string, unknown>>();
    for (const g of guardianRows) {
      const st = (Array.isArray(g.student) ? g.student[0] : g.student) as
        | Record<string, unknown>
        | null
        | undefined;
      if (st?.id && !childMap.has(String(st.id))) {
        childMap.set(String(st.id), {
          relation: g.relationship,
          is_primary: g.is_primary,
          ...st,
        });
      }
    }
    children = Array.from(childMap.values());

    if (requestedStudentId) {
      const matchedChild = children.find((c) => c.id === requestedStudentId);
      if (!matchedChild) {
        return NextResponse.json(
          { error: 'Anda tidak memiliki izin mengakses data siswa tersebut.' },
          { status: 403, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      activeStudent = matchedChild;
    } else if (children.length > 0) {
      activeStudent = children[0];
    }
  }

  if (scope === 'gtk' && canViewGtk) {
    const { data: prof } = await supabase
      .from('profiles')
      .select('full_name, phone, email')
      .eq('id', session.userId)
      .maybeSingle();
    activeTeacher = await resolveTeacherForProfile(supabase, {
      userId: session.userId,
      email: prof?.email || session.email,
      fullName: prof?.full_name || session.fullName,
      phone: prof?.phone || null,
    });
  }

  // Resolve active classroom for activeStudent (prefer active academic year)
  if (activeStudent?.id) {
    const { data: enrollments } = await supabase
      .from('student_enrollments')
      .select(
        'classroom_id, academic_year_id, classroom:classrooms(id, name, grade_level, homeroom_teacher:teachers_staff(full_name)), academic_year:academic_years(id, name, is_active)'
      )
      .eq('student_id', activeStudent.id as string)
      .order('created_at', { ascending: false })
      .limit(10);

    const activeEnrollment =
      (enrollments || []).find((e) => {
        const rawAy = e.academic_year as unknown as
          | { is_active?: boolean }
          | Array<{ is_active?: boolean }>
          | null;
        const ay = Array.isArray(rawAy) ? rawAy[0] : rawAy;
        return Boolean(ay?.is_active);
      }) || enrollments?.[0];

    if (activeEnrollment?.classroom) {
      const rawClassroom = activeEnrollment.classroom as unknown as
        | Record<string, unknown>
        | Array<Record<string, unknown>>;
      const cls = Array.isArray(rawClassroom) ? rawClassroom[0] : rawClassroom;
      if (cls) {
        const rawHomeroom = cls.homeroom_teacher as unknown as
          | { full_name?: string | null }
          | Array<{ full_name?: string | null }>
          | null
          | undefined;
        activeClassroom = {
          ...cls,
          homeroom_teacher: Array.isArray(rawHomeroom) ? rawHomeroom[0] || null : rawHomeroom || null,
        };
      }
    }
    if (activeEnrollment?.academic_year_id) {
      activeEnrollmentAcademicYearId = String(activeEnrollment.academic_year_id);
    }
  }

  const wants = (key: string) => section === 'all' || section === key;

  // 2. Weekly schedules (pelajaran for siswa/ortu, mengajar for gtk)
  let schedules: Array<Record<string, unknown>> = [];
  if (wants('jadwal-pelajaran')) {
    if ((scope === 'siswa' || scope === 'orang-tua') && activeClassroom?.id) {
      let schedQuery = supabase
        .from('schedules')
        .select(
          'id, day_of_week, start_time, end_time, jtm_count, subject:subjects(id, code, name, subject_group), teacher:teachers_staff(id, full_name), classroom:classrooms(id, name, grade_level)'
        )
        .eq('classroom_id', activeClassroom.id as string);
      if (activeEnrollmentAcademicYearId) {
        schedQuery = schedQuery.eq('academic_year_id', activeEnrollmentAcademicYearId);
      }
      const { data, error: schedErr } = await schedQuery
        .order('day_of_week', { ascending: true })
        .order('start_time', { ascending: true });
      if (schedErr) {
        console.error('[api/portal/personal] schedules query error:', schedErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat jadwal pelajaran. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      schedules = (data || []).map((row) =>
        normalizeScheduleRow(row as unknown as Record<string, unknown>)
      );
    } else if (scope === 'gtk' && activeTeacher?.id) {
      const { data: activeYearRow } = await supabase
        .from('academic_years')
        .select('id')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();

      let schedQuery = supabase
        .from('schedules')
        .select(
          'id, day_of_week, start_time, end_time, jtm_count, subject:subjects(id, code, name, subject_group), teacher:teachers_staff(id, full_name), classroom:classrooms(id, name, grade_level)'
        )
        .eq('teacher_id', activeTeacher.id as string);
      if (activeYearRow?.id) {
        schedQuery = schedQuery.eq('academic_year_id', activeYearRow.id as string);
      }
      const { data, error: schedErr } = await schedQuery
        .order('day_of_week', { ascending: true })
        .order('start_time', { ascending: true });
      if (schedErr) {
        console.error('[api/portal/personal] gtk schedules query error:', schedErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat jadwal mengajar. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      schedules = (data || []).map((row) =>
        normalizeScheduleRow(row as unknown as Record<string, unknown>)
      );
    }
  }

  // 3. Picket schedules (class picket for siswa/ortu, teacher picket for gtk)
  let pickets: Array<Record<string, unknown>> = [];
  if (wants('jadwal-piket')) {
    if ((scope === 'siswa' || scope === 'orang-tua') && activeClassroom?.id) {
      let picketQuery = supabase
        .from('student_picket_schedules')
        .select(
          'id, classroom_id, student_id, day_of_week, task_notes, student:students(id, full_name)'
        )
        .eq('classroom_id', activeClassroom.id as string);
      if (activeEnrollmentAcademicYearId) {
        picketQuery = picketQuery.or(
          `academic_year_id.eq.${activeEnrollmentAcademicYearId},academic_year_id.is.null`
        );
      }
      const { data, error: picketErr } = await picketQuery.order('day_of_week', {
        ascending: true,
      });
      if (picketErr) {
        console.error('[api/portal/personal] student_picket_schedules error:', picketErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat jadwal piket kelas. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      pickets = (data || []).map((row) =>
        normalizePicketRow(row as unknown as Record<string, unknown>)
      );
    } else if (scope === 'gtk' && activeTeacher?.id) {
      const { data: activeYearRow } = await supabase
        .from('academic_years')
        .select('id')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle();

      let picketQuery = supabase
        .from('picket_schedules')
        .select('id, day_of_week, notes, academic_year:academic_years(name)')
        .eq('teacher_id', activeTeacher.id as string);
      if (activeYearRow?.id) {
        picketQuery = picketQuery.eq('academic_year_id', activeYearRow.id as string);
      }
      const { data, error: picketErr } = await picketQuery.order('day_of_week', {
        ascending: true,
      });
      if (picketErr) {
        console.error('[api/portal/personal] picket_schedules error:', picketErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat jadwal piket GTK. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      pickets = (data || []).map((row) =>
        normalizePicketRow(row as unknown as Record<string, unknown>)
      );
    }
  }

  // 4. Savings account & transactions
  let savingsAccounts: Array<Record<string, unknown>> = [];
  let savingsTransactions: Array<Record<string, unknown>> = [];
  if (wants('tabungan')) {
    let builtAccQuery = supabase.from('savings_accounts').select('*');
    let shouldQueryAccounts = false;

    if ((scope === 'siswa' || scope === 'orang-tua') && activeStudent?.id) {
      builtAccQuery = builtAccQuery.eq('student_id', activeStudent.id as string);
      shouldQueryAccounts = true;
    } else if (scope === 'gtk' && activeTeacher?.id) {
      builtAccQuery = builtAccQuery.eq('teacher_id', activeTeacher.id as string);
      shouldQueryAccounts = true;
    } else if (scope === 'umum') {
      // UMUM / ALUMNI: match by phone from user profile, restricted to UMUM owner_type
      const { data: prof } = await supabase
        .from('profiles')
        .select('phone')
        .eq('id', session.userId)
        .maybeSingle();
      if (prof?.phone) {
        builtAccQuery = builtAccQuery.eq('owner_type', 'UMUM').eq('owner_phone', prof.phone);
        shouldQueryAccounts = true;
      }
    }

    if (shouldQueryAccounts) {
      const { data: accData, error: accErr } = await builtAccQuery.order('created_at', {
        ascending: false,
      });
      if (accErr) {
        console.error('[api/portal/personal] savings_accounts error:', accErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat data rekening tabungan. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      savingsAccounts = accData || [];
    }

    if (savingsAccounts.length > 0) {
      const accIds = savingsAccounts.map((a) => a.id as string);
      const { data: trxData, error: trxErr } = await supabase
        .from('savings_transactions')
        .select('*')
        .in('account_id', accIds)
        .order('transaction_date', { ascending: false })
        .limit(1000);
      if (trxErr) {
        console.error('[api/portal/personal] savings_transactions error:', trxErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat riwayat transaksi tabungan. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      savingsTransactions = trxData || [];
    }
  }

  // 5. Attendance history
  let attendances: Array<Record<string, unknown>> = [];
  if (wants('absensi')) {
    if ((scope === 'siswa' || scope === 'orang-tua') && activeStudent?.id) {
      const { data, error: attErr } = await supabase
        .from('student_attendances')
        .select(
          'id, attendance_date, status, notes, schedule_id, schedule:schedules(day_of_week, start_time, end_time, subject:subjects(name)), classroom:classrooms(name)'
        )
        .eq('student_id', activeStudent.id as string)
        .order('attendance_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(120);
      if (attErr) {
        console.error('[api/portal/personal] student_attendances error:', attErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat riwayat absensi siswa. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      attendances = (data || []).map((row) =>
        normalizeAttendanceRow(row as unknown as Record<string, unknown>)
      );
    } else if (scope === 'gtk' && activeTeacher?.id) {
      const { data, error: attErr } = await supabase
        .from('teacher_attendances')
        .select(
          'id, attendance_date, check_in_time, check_out_time, attendance_type, jtm_earned, is_within_geofence, distance_meters, schedule:schedules(subject:subjects(name), classroom:classrooms(name))'
        )
        .eq('teacher_id', activeTeacher.id as string)
        .order('attendance_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(120);
      if (attErr) {
        console.error('[api/portal/personal] teacher_attendances error:', attErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat riwayat presensi GTK. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      attendances = (data || []).map((row) =>
        normalizeAttendanceRow(row as unknown as Record<string, unknown>)
      );
    }
  }

  // 6. SPP bills & payments (siswa / orang-tua)
  let bills: Array<Record<string, unknown>> = [];
  let payments: Array<Record<string, unknown>> = [];
  if (wants('spp') && (scope === 'siswa' || scope === 'orang-tua') && activeStudent?.id) {
    const { data: billData, error: billErr } = await supabase
      .from('student_bills')
      .select('*, fee_type:fee_types(id, name, category, is_recurring_monthly)')
      .eq('student_id', activeStudent.id as string)
      .order('billing_year', { ascending: false })
      .order('billing_month', { ascending: false });
    if (billErr) {
      console.error('[api/portal/personal] student_bills error:', billErr.message);
      return NextResponse.json(
        { error: 'Gagal memuat data tagihan SPP. Silakan coba beberapa saat lagi.' },
        { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    bills = billData || [];

    if (bills.length > 0) {
      const billIds = bills.map((b) => b.id as string);
      const { data: payData, error: payErr } = await supabase
        .from('bill_payments')
        .select('*')
        .in('bill_id', billIds)
        .order('payment_date', { ascending: false });
      if (payErr) {
        console.error('[api/portal/personal] bill_payments error:', payErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat riwayat pembayaran SPP. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      payments = payData || [];
    }
  }

  // 7. Personal Honorarium Slips (GTK)
  let honorariums: Array<Record<string, unknown>> = [];
  if (wants('honorarium') && scope === 'gtk' && activeTeacher?.id) {
    const { data, error: honorErr } = await supabase
      .from('teacher_honorariums')
      .select('*, items:teacher_honorarium_duty_items(*)')
      .eq('teacher_id', activeTeacher.id as string)
      .order('period_year', { ascending: false })
      .order('period_month', { ascending: false })
      .limit(24);
    if (honorErr) {
      console.error('[api/portal/personal] teacher_honorariums error:', honorErr.message);
      return NextResponse.json(
        { error: 'Gagal memuat data slip honorarium. Silakan coba beberapa saat lagi.' },
        { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    honorariums = data || [];
  }

  // 8. BK Records (non-confidential only, for siswa / orang-tua)
  let bkRecords: Array<Record<string, unknown>> = [];
  if (wants('bk') && (scope === 'siswa' || scope === 'orang-tua') && activeStudent?.id) {
    const { data, error: bkErr } = await supabase
      .from('bk_records')
      .select('id, incident_date, record_type, title, points, description, follow_up, counselor:teachers_staff(full_name)')
      .eq('student_id', activeStudent.id as string)
      .eq('is_confidential', false)
      .order('incident_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(100);
    if (bkErr) {
      console.error('[api/portal/personal] bk_records error:', bkErr.message);
      return NextResponse.json(
        { error: 'Gagal memuat catatan Bimbingan Konseling. Silakan coba beberapa saat lagi.' },
        { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    bkRecords = (data || []).map((row) => {
      const rawCounselor = row.counselor as unknown as
        | { full_name?: string | null }
        | Array<{ full_name?: string | null }>
        | null
        | undefined;
      return {
        ...row,
        counselor: Array.isArray(rawCounselor) ? rawCounselor[0] || null : rawCounselor || null,
      };
    });
  }

  // 9. Exam Rooms / Periods (siswa / orang-tua) + Kartu Ujian CBT (khusus siswa)
  let examRooms: Array<Record<string, unknown>> = [];
  let cbtExamCard: ResolveStudentExamCardResult | null = null;
  if (wants('ujian') && (scope === 'siswa' || scope === 'orang-tua') && activeStudent?.id) {
    const { data, error: examErr } = await supabase
      .from('exam_room_students')
      .select(
        'id, seat_number, exam_room:exam_rooms(id, room_name, period:exam_periods(name, start_date, end_date))'
      )
      .eq('student_id', activeStudent.id as string);
    if (examErr) {
      console.error('[api/portal/personal] exam_room_students error:', examErr.message);
      return NextResponse.json(
        { error: 'Gagal memuat jadwal dan ruang ujian. Silakan coba beberapa saat lagi.' },
        { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }
    examRooms = data || [];

    if (scope === 'siswa') {
      try {
        cbtExamCard = await resolveStudentExamCardForTerm(activeStudent.id as string);
      } catch (err) {
        console.error(
          '[api/portal/personal] resolveStudentExamCardForTerm error:',
          err instanceof Error ? err.message : String(err)
        );
        cbtExamCard = null;
      }
    }
  }

  // 10. Rekam Jejak Bimbingan Guru Wali (siswa / orang-tua)
  let guruWaliTeacher: { full_name?: string | null } | null = null;
  let guruWaliLogs: Array<Record<string, unknown>> = [];
  if (wants('guru-wali') && (scope === 'siswa' || scope === 'orang-tua') && activeStudent?.id) {
    const { data: assignRows, error: assignErr } = await supabase
      .from('guru_wali_assignments')
      .select(
        'id, teacher:teachers_staff(full_name), academic_year:academic_years(name, is_active)'
      )
      .eq('student_id', activeStudent.id as string)
      .order('created_at', { ascending: false });
    if (assignErr) {
      console.error('[api/portal/personal] guru_wali_assignments error:', assignErr.message);
      return NextResponse.json(
        { error: 'Gagal memuat data penugasan Guru Wali. Silakan coba beberapa saat lagi.' },
        { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
      );
    }

    const assigns = assignRows || [];
    if (assigns.length > 0) {
      const activeAssign =
        assigns.find((a) => {
          const ay = (Array.isArray(a.academic_year) ? a.academic_year[0] : a.academic_year) as
            | { is_active?: boolean }
            | null
            | undefined;
          return Boolean(ay?.is_active);
        }) || assigns[0];

      const t = (Array.isArray(activeAssign.teacher)
        ? activeAssign.teacher[0]
        : activeAssign.teacher) as { full_name?: string | null } | null | undefined;
      if (t?.full_name) {
        guruWaliTeacher = { full_name: t.full_name };
      }

      const assignIds = assigns.map((a) => a.id as string);
      const { data: logRows, error: logErr } = await supabase
        .from('guru_wali_mentoring_logs')
        .select(
          'id, mentoring_date, topic, aspect, notes, recommendation, assignment:guru_wali_assignments(teacher:teachers_staff(full_name))'
        )
        .in('assignment_id', assignIds)
        .order('mentoring_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(100);
      if (logErr) {
        console.error('[api/portal/personal] guru_wali_mentoring_logs error:', logErr.message);
        return NextResponse.json(
          { error: 'Gagal memuat rekam jejak bimbingan Guru Wali. Silakan coba beberapa saat lagi.' },
          { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
        );
      }
      guruWaliLogs = logRows || [];
    }
  }

  // Kanal pembayaran resmi (HANYA dikirim ke Portal Personal terautentikasi untuk section SPP, bukan publik), dispensasi & bukti transfer siswa
  let financePaymentChannels: unknown[] = [];
  let sppDispensations: unknown[] = [];
  let sppPaymentProofs: unknown[] = [];
  if (wants('spp') && (scope === 'siswa' || scope === 'orang-tua')) {
    const [instPayRes, dispRes, proofsRes] = await Promise.all([
      supabase.from('institution_settings').select('finance_payment_channels').limit(1).maybeSingle(),
      activeStudent?.id
        ? supabase
            .from('spp_dispensation_requests')
            .select('id, bill_id, request_type, requested_due_date, proposed_installment_count, reason, status, reviewer_notes, created_at')
            .eq('student_id', activeStudent.id)
            .order('created_at', { ascending: false })
            .limit(30)
        : Promise.resolve({ data: [], error: null }),
      activeStudent?.id
        ? supabase
            .from('spp_payment_proofs')
            .select('id, bill_id, amount_claimed, payment_method, transfer_date, status, reviewer_notes, created_at')
            .eq('student_id', activeStudent.id)
            .order('created_at', { ascending: false })
            .limit(30)
        : Promise.resolve({ data: [], error: null }),
    ]);
    if (!instPayRes.error && Array.isArray(instPayRes.data?.finance_payment_channels)) {
      financePaymentChannels = instPayRes.data.finance_payment_channels;
    }
    if (!dispRes.error && Array.isArray(dispRes.data)) {
      sppDispensations = dispRes.data;
    }
    if (!proofsRes.error && Array.isArray(proofsRes.data)) {
      sppPaymentProofs = proofsRes.data;
    }
  }

  const sanitizedTeacher = activeTeacher
    ? {
        id: activeTeacher.id,
        full_name: activeTeacher.full_name,
        nip: activeTeacher.nip ?? null,
        npk: activeTeacher.npk ?? null,
        peg_id: activeTeacher.peg_id ?? null,
        nuptk: activeTeacher.nuptk ?? null,
        staff_type: activeTeacher.staff_type ?? null,
        home_distance_km: activeTeacher.home_distance_km ?? null,
      }
    : null;

  return NextResponse.json(
    {
      scope,
      profile: {
        userId: session.userId,
        fullName: session.fullName,
        email: session.email,
        roles: session.roles,
      },
      student: activeStudent,
      children,
      teacher: sanitizedTeacher,
      classroom: activeClassroom,
      schedules,
      pickets,
      savingsAccounts,
      savingsTransactions,
      attendances,
      bills,
      payments,
      financePaymentChannels,
      sppDispensations,
      sppPaymentProofs,
      honorariums,
      bkRecords,
      examRooms,
      cbtExamCard,
      guruWaliTeacher,
      guruWaliLogs,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
