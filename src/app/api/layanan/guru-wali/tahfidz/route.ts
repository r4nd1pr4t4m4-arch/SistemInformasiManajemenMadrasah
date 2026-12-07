import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';

const UpsertTahfidzSchema = z.object({
  student_id: z.string().uuid(),
  surah_or_juz: z.string().trim().min(2).max(200),
  target_semester: z.string().trim().max(80).optional().nullable(),
  status: z.enum(['BELUM', 'PROSES', 'TUNTAS']).default('PROSES'),
  fluency: z.enum(['LANCAR', 'CUKUP', 'MURAJAAH']).default('LANCAR'),
  tajwid_score: z.number().int().min(0).max(100).optional().nullable(),
  tasmi_score: z.number().int().min(0).max(100).optional().nullable(),
  tasmi_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal tasmi tidak valid.')
    .optional()
    .nullable()
    .or(z.literal('')),
  examiner_name: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
});

const GLOBAL_TAHFIDZ_VIEWERS = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'WAKA_KESISWAAN',
  'KEPALA_TU',
  'STAF_TU',
] as const;

export async function GET(request: Request) {
  const guard = await requireApiRoles([...PERMISSIONS.GURU_WALI_VIEW, 'SISWA', 'ORANG_TUA']);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) return NextResponse.json({ progress: [], students: [] });

  const { searchParams } = new URL(request.url);
  const studentId = searchParams.get('studentId')?.trim() || null;
  if (studentId && !z.string().uuid().safeParse(studentId).success) {
    return NextResponse.json({ error: 'Parameter studentId tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const isGlobalViewer = hasAnyRole(guard.session, [...GLOBAL_TAHFIDZ_VIEWERS]);

  let allowedStudentIds: string[] | null = null;
  if (!isGlobalViewer) {
    const idSet = new Set<string>();
    const ta = guard.session.teacherAssignments;
    const myTeacherId = ta?.teacherId || null;

    if (guard.session.roles.includes('SISWA')) {
      const { data: myStudent } = await supabase
        .from('students')
        .select('id')
        .eq('profile_id', guard.session.userId)
        .maybeSingle();
      if (myStudent?.id) idSet.add(myStudent.id as string);
    }

    if (guard.session.roles.includes('ORANG_TUA')) {
      const { data: guardianLinks } = await supabase
        .from('student_guardians')
        .select('student_id')
        .eq('profile_id', guard.session.userId)
        .eq('is_active', true);
      for (const row of guardianLinks || []) {
        if (row.student_id) idSet.add(row.student_id as string);
      }
    }

    if (myTeacherId && (guard.session.roles.includes('GURU_WALI') || ta?.isGuruWali)) {
      const { data: menteeRows } = await supabase
        .from('guru_wali_assignments')
        .select('student_id')
        .eq('teacher_id', myTeacherId);
      for (const row of menteeRows || []) {
        if (row.student_id) idSet.add(row.student_id as string);
      }
    }

    if (ta?.homeroomClassroomIds && ta.homeroomClassroomIds.length > 0) {
      const { data: enrolls } = await supabase
        .from('student_enrollments')
        .select('student_id')
        .in('classroom_id', ta.homeroomClassroomIds);
      for (const row of enrolls || []) {
        if (row.student_id) idSet.add(row.student_id as string);
      }
    }

    allowedStudentIds = Array.from(idSet);
    if (allowedStudentIds.length === 0) {
      return NextResponse.json({ progress: [], students: [] });
    }
    if (studentId && !idSet.has(studentId)) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin untuk melihat data tahfidz siswa tersebut.' },
        { status: 403 }
      );
    }
  }

  let query = supabase
    .from('tahfidz_progress')
    .select('*, student:students(id, full_name, nis)')
    .order('updated_at', { ascending: false })
    .limit(300);

  let studentsQuery = supabase
    .from('students')
    .select('id, full_name, nis')
    .eq('status', 'AKTIF')
    .order('full_name')
    .limit(300);

  if (studentId) {
    query = query.eq('student_id', studentId);
  } else if (allowedStudentIds) {
    query = query.in('student_id', allowedStudentIds);
  }

  if (allowedStudentIds) {
    studentsQuery = studentsQuery.in('id', allowedStudentIds);
  }

  const [{ data, error }, { data: students }] = await Promise.all([query, studentsQuery]);

  if (error) {
    if (error.code === '42P01') return NextResponse.json({ progress: [], students: students || [] });
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }
  return NextResponse.json({ progress: data || [], students: students || [] });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles(PERMISSIONS.GURU_WALI_LOG);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const parsed = UpsertTahfidzSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Data progres tahfidz tidak valid.' }, { status: 400 });
    }

    const supabase = createSupabaseAdminClient();
    const isAdminActor = hasAnyRole(guard.session, ['SUPERADMIN', 'OPERATOR']);
    if (!isAdminActor) {
      const myTeacherId = guard.session.teacherAssignments?.teacherId;
      if (!myTeacherId) {
        return NextResponse.json(
          { error: 'Akun Anda belum tertaut ke data GTK.' },
          { status: 403 }
        );
      }
      const { data: assignment } = await supabase
        .from('guru_wali_assignments')
        .select('id')
        .eq('teacher_id', myTeacherId)
        .eq('student_id', parsed.data.student_id)
        .limit(1)
        .maybeSingle();
      if (!assignment) {
        return NextResponse.json(
          { error: 'Anda hanya dapat mencatat capaian tahfidz untuk siswa binaan Anda sendiri.' },
          { status: 403 }
        );
      }
    }

    const { data, error } = await supabase
      .from('tahfidz_progress')
      .upsert(
        {
          ...parsed.data,
          tasmi_date: parsed.data.tasmi_date || null,
          examiner_name: parsed.data.examiner_name || null,
          notes: parsed.data.notes || null,
          updated_by: guard.session.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'student_id,surah_or_juz' }
      )
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ item: data });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan progres tahfidz.' }, { status: 500 });
  }
}
