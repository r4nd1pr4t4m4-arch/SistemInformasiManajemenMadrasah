import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { decimalNumber } from '@/lib/validation/decimal-schema';
import { getCurrentUserWithRoles, hasAnyRole, type AuthenticatedSession } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { sanitizeApiError } from '@/lib/security/api-error';

interface ScopedOption {
  id: string;
  name: string;
}

interface TeacherLmsScope {
  teacherId: string | null;
  pairKeys: Set<string>;
  subjects: ScopedOption[];
  classrooms: ScopedOption[];
  classroomsBySubject: Record<string, ScopedOption[]>;
}

interface StudentLmsScope {
  studentId: string | null;
  classroom: ScopedOption | null;
  subjects: ScopedOption[];
}

const sortOptionsByName = (a: ScopedOption, b: ScopedOption) => a.name.localeCompare(b.name, 'id');

async function getStudentLmsScope(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  userId: string
): Promise<StudentLmsScope> {
  const { data: st } = await supabase
    .from('students')
    .select('id')
    .eq('profile_id', userId)
    .maybeSingle();

  if (!st?.id) {
    return { studentId: null, classroom: null, subjects: [] };
  }

  const [{ data: activeYearRow }, { data: enrollmentRows }] = await Promise.all([
    supabase
      .from('academic_years')
      .select('id')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle(),
    supabase
      .from('student_enrollments')
      .select('classroom_id, academic_year_id, classroom:classrooms(id, name)')
      .eq('student_id', st.id)
      .order('created_at', { ascending: false })
      .limit(10),
  ]);

  const rows = enrollmentRows || [];
  const activeEnr = activeYearRow?.id
    ? rows.find((r) => r.academic_year_id === activeYearRow.id)
    : undefined;
  const chosenEnr = activeEnr || rows[0];

  if (!chosenEnr?.classroom_id) {
    return { studentId: st.id, classroom: null, subjects: [] };
  }

  const clsRel = Array.isArray(chosenEnr.classroom) ? chosenEnr.classroom[0] : chosenEnr.classroom;
  const classroom: ScopedOption = {
    id: (clsRel?.id as string | undefined) || (chosenEnr.classroom_id as string),
    name: (clsRel?.name as string | undefined) || 'Rombel',
  };

  let schedQuery = supabase
    .from('schedules')
    .select('subject_id, subject:subjects(id, name)')
    .eq('classroom_id', classroom.id);
  if (activeYearRow?.id) {
    schedQuery = schedQuery.eq('academic_year_id', activeYearRow.id);
  }
  const { data: scheduleRows } = await schedQuery;

  const subjectMap = new Map<string, string>();
  for (const row of scheduleRows || []) {
    const sub = Array.isArray(row.subject) ? row.subject[0] : row.subject;
    const subId = (sub?.id as string | undefined) || (row.subject_id as string | undefined);
    const subName = (sub?.name as string | undefined) || 'Mapel';
    if (subId && !subjectMap.has(subId)) {
      subjectMap.set(subId, subName);
    }
  }

  const subjects = Array.from(subjectMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort(sortOptionsByName);

  return { studentId: st.id, classroom, subjects };
}

const FORBIDDEN_SCOPE_MSG =
  'Anda hanya dapat melihat dan mengelola mata pelajaran serta rombel yang Anda ajar sesuai jadwal mengajar.';

function makePairKey(subjectId: string | null | undefined, classroomId: string | null | undefined): string {
  return `${subjectId || ''}:${classroomId || ''}`;
}

function isAllowedPair(
  scope: TeacherLmsScope,
  subjectId: string | null | undefined,
  classroomId: string | null | undefined
): boolean {
  if (!subjectId || !classroomId) return false;
  return scope.pairKeys.has(makePairKey(subjectId, classroomId));
}

async function getTeacherLmsScope(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  session: AuthenticatedSession
): Promise<TeacherLmsScope> {
  const teacherId = session.teacherAssignments?.teacherId || null;
  const pairKeys = new Set<string>();
  const subjectMap = new Map<string, string>();
  const classroomMap = new Map<string, string>();
  const classroomsBySubjectMap = new Map<string, Map<string, string>>();

  const addPair = (
    subjectId: string | null | undefined,
    subjectName: string | null | undefined,
    classroomId: string | null | undefined,
    classroomName: string | null | undefined
  ) => {
    if (!subjectId || !classroomId) return;
    pairKeys.add(makePairKey(subjectId, classroomId));
    if (!subjectMap.has(subjectId)) {
      subjectMap.set(subjectId, subjectName || 'Mapel');
    }
    if (!classroomMap.has(classroomId)) {
      classroomMap.set(classroomId, classroomName || 'Rombel');
    }
    let subjClassrooms = classroomsBySubjectMap.get(subjectId);
    if (!subjClassrooms) {
      subjClassrooms = new Map<string, string>();
      classroomsBySubjectMap.set(subjectId, subjClassrooms);
    }
    if (!subjClassrooms.has(classroomId)) {
      subjClassrooms.set(classroomId, classroomName || 'Rombel');
    }
  };

  // Fast path: gunakan taughtSubjects yang sudah di-load oleh session
  const sessionTaught = session.teacherAssignments?.taughtSubjects || [];
  if (sessionTaught.length > 0) {
    for (const subj of sessionTaught) {
      for (const cls of subj.classrooms || []) {
        addPair(subj.subjectId, subj.subjectName, cls.id, cls.name);
      }
    }
  } else if (teacherId) {
    // Fallback jika tahun ajaran aktif belum disetel pada session
    const { data: activeYearRow } = await supabase
      .from('academic_years')
      .select('id')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    let schedulesQuery = supabase
      .from('schedules')
      .select('subject_id, classroom_id, subject:subjects(id, name), classroom:classrooms(id, name)')
      .eq('teacher_id', teacherId);

    if (activeYearRow?.id) {
      schedulesQuery = schedulesQuery.eq('academic_year_id', activeYearRow.id);
    }

    const { data: scheduleRows } = await schedulesQuery;
    for (const row of scheduleRows || []) {
      const sub = Array.isArray(row.subject) ? row.subject[0] : row.subject;
      const cls = Array.isArray(row.classroom) ? row.classroom[0] : row.classroom;
      addPair(
        (sub?.id as string | undefined) || (row.subject_id as string | undefined),
        (sub?.name as string | undefined) || 'Mapel',
        (cls?.id as string | undefined) || (row.classroom_id as string | undefined),
        (cls?.name as string | undefined) || 'Rombel'
      );
    }
  }

  const subjects = Array.from(subjectMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort(sortOptionsByName);
  const classrooms = Array.from(classroomMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort(sortOptionsByName);

  const classroomsBySubject: Record<string, ScopedOption[]> = {};
  for (const [subjId, clsMap] of classroomsBySubjectMap.entries()) {
    classroomsBySubject[subjId] = Array.from(clsMap.entries())
      .map(([id, name]) => ({ id, name }))
      .sort(sortOptionsByName);
  }

  return {
    teacherId,
    pairKeys,
    subjects,
    classrooms,
    classroomsBySubject,
  };
}

const materialPayloadSchema = z.object({
  subject_id: z.string().uuid('Mata pelajaran wajib dipilih.'),
  classroom_id: z.string().uuid('Rombel wajib dipilih.'),
  title: z.string().trim().min(3, 'Judul materi minimal 3 karakter.').max(200, 'Judul materi maksimal 200 karakter.'),
  chapter_label: z.string().trim().max(100).optional().nullable(),
  material_type: z.enum(['MODUL_PDF', 'VIDEO', 'LINK', 'CATATAN']).default('MODUL_PDF'),
  file_url: z
    .string()
    .max(1000, 'URL terlalu panjang.')
    .optional()
    .nullable()
    .refine(
      (val) => {
        if (!val || !val.trim()) return true;
        const trimmed = val.trim();
        return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/');
      },
      { message: 'URL file/tautan harus diawali http://, https://, atau /.' }
    ),
  content: z.string().max(10000, 'Catatan materi maksimal 10.000 karakter.').optional().nullable(),
});

const assignmentPayloadSchema = z.object({
  subject_id: z.string().uuid('Mata pelajaran wajib dipilih.'),
  classroom_id: z.string().uuid('Rombel wajib dipilih.'),
  title: z.string().trim().min(3, 'Judul tugas minimal 3 karakter.').max(200, 'Judul tugas maksimal 200 karakter.'),
  description: z.string().max(5000, 'Deskripsi tugas maksimal 5.000 karakter.').optional().nullable(),
  due_at: z.string().max(64).optional().nullable(),
  max_score: decimalNumber({ min: 1, max: 100, maxDecimals: 2, label: 'Nilai maksimal' }).default(100),
});

export async function GET() {
  const session = await getCurrentUserWithRoles();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!hasAnyRole(session, PERMISSIONS.PEMBELAJARAN_VIEW)) {
    return NextResponse.json(
      { error: 'Akses ditolak. Peran akun Anda tidak memiliki izin membuka Ruang Belajar.' },
      { status: 403 }
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      isTeacher: false,
      hasTeachingSchedule: false,
      studentId: null,
      studentClassroom: null,
      materials: [],
      assignments: [],
      submissions: [],
      subjects: [],
      classrooms: [],
      classroomsBySubject: {},
    });
  }

  const supabase = createSupabaseAdminClient();
  const isTeacher = hasAnyRole(session, PERMISSIONS.PENILAIAN_TEACHER);
  const isStudentOnly = !isTeacher && session.roles.includes('SISWA');

  let materials: Array<Record<string, unknown>> = [];
  let assignments: Array<Record<string, unknown>> = [];
  let submissions: Array<Record<string, unknown>> = [];
  let subjects: ScopedOption[] = [];
  let classrooms: ScopedOption[] = [];
  let classroomsBySubject: Record<string, ScopedOption[]> = {};
  let hasTeachingSchedule = false;
  let myStudentId: string | null = null;
  let studentClassroom: ScopedOption | null = null;

  if (isTeacher) {
    const teacherScope = await getTeacherLmsScope(supabase, session);
    subjects = teacherScope.subjects;
    classrooms = teacherScope.classrooms;
    classroomsBySubject = teacherScope.classroomsBySubject;
    hasTeachingSchedule = teacherScope.pairKeys.size > 0;

    if (teacherScope.pairKeys.size > 0) {
      const taughtClassroomIds = teacherScope.classrooms.map((c) => c.id);
      const taughtSubjectIds = teacherScope.subjects.map((s) => s.id);

      const [matRes, asgRes] = await Promise.all([
        supabase
          .from('lms_materials')
          .select('*, subject:subjects(id, name), classroom:classrooms(id, name), teacher:teachers_staff(full_name)')
          .in('classroom_id', taughtClassroomIds)
          .in('subject_id', taughtSubjectIds)
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('lms_assignments')
          .select('*, subject:subjects(id, name), classroom:classrooms(id, name), teacher:teachers_staff(full_name)')
          .in('classroom_id', taughtClassroomIds)
          .in('subject_id', taughtSubjectIds)
          .order('created_at', { ascending: false })
          .limit(200),
      ]);

      const rawMaterials = matRes.error ? [] : matRes.data || [];
      const rawAssignments = asgRes.error ? [] : asgRes.data || [];

      // Setiap guru (termasuk guru dengan tugas tambahan admin) hanya boleh melihat
      // materi dan tugas untuk pasangan (mata pelajaran, rombel) yang ia ajar saja.
      materials = rawMaterials.filter((m) => isAllowedPair(teacherScope, m.subject_id, m.classroom_id));
      assignments = rawAssignments.filter((a) => isAllowedPair(teacherScope, a.subject_id, a.classroom_id));

      const allowedAssignmentIds = assignments.map((a) => a.id as string);
      if (allowedAssignmentIds.length > 0) {
        const subRes = await supabase
          .from('lms_submissions')
          .select('*, student:students(id, full_name, nis)')
          .in('assignment_id', allowedAssignmentIds)
          .order('submitted_at', { ascending: false })
          .limit(400);
        submissions = subRes.error ? [] : subRes.data || [];
      }
    }
  } else if (isStudentOnly) {
    const studentScope = await getStudentLmsScope(supabase, session.userId);
    myStudentId = studentScope.studentId;
    studentClassroom = studentScope.classroom;

    if (studentScope.studentId && studentScope.classroom) {
      const targetClassroomId = studentScope.classroom.id;
      const [matRes, asgRes, subRes] = await Promise.all([
        supabase
          .from('lms_materials')
          .select('*, subject:subjects(id, name), classroom:classrooms(id, name), teacher:teachers_staff(full_name)')
          .eq('classroom_id', targetClassroomId)
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('lms_assignments')
          .select('*, subject:subjects(id, name), classroom:classrooms(id, name), teacher:teachers_staff(full_name)')
          .eq('classroom_id', targetClassroomId)
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('lms_submissions')
          .select('*, student:students(id, full_name, nis)')
          .eq('student_id', studentScope.studentId)
          .order('submitted_at', { ascending: false })
          .limit(400),
      ]);

      materials = matRes.error ? [] : matRes.data || [];
      assignments = asgRes.error ? [] : asgRes.data || [];
      submissions = subRes.error ? [] : subRes.data || [];

      const subjectMap = new Map<string, string>();
      for (const s of studentScope.subjects) {
        subjectMap.set(s.id, s.name);
      }
      for (const item of [...materials, ...assignments]) {
        const subRel = Array.isArray(item.subject) ? item.subject[0] : (item.subject as Record<string, unknown> | null);
        const subId = (subRel?.id as string | undefined) || (item.subject_id as string | undefined);
        const subName = subRel?.name as string | undefined;
        if (subId && subName && !subjectMap.has(subId)) {
          subjectMap.set(subId, subName);
        }
      }
      subjects = Array.from(subjectMap.entries())
        .map(([id, name]) => ({ id, name }))
        .sort(sortOptionsByName);
      classrooms = [studentScope.classroom];
    }
  }

  return NextResponse.json(
    {
      isTeacher,
      hasTeachingSchedule,
      studentId: myStudentId,
      studentClassroom,
      materials,
      assignments,
      submissions,
      subjects,
      classrooms,
      classroomsBySubject,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!hasAnyRole(session, PERMISSIONS.PEMBELAJARAN_VIEW)) {
    return NextResponse.json(
      { error: 'Akses ditolak. Peran akun Anda tidak memiliki izin mengakses Ruang Belajar.' },
      { status: 403 }
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const isTeacher = hasAnyRole(session, PERMISSIONS.PENILAIAN_TEACHER);
  const supabase = createSupabaseAdminClient();

  try {
    const body = await request.json();

    // ==================== MATERI ====================
    if (body.action === 'CREATE_MATERIAL') {
      if (!isTeacher) return NextResponse.json({ error: 'Hanya guru yang dapat menambah materi.' }, { status: 403 });
      const p = materialPayloadSchema.safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data materi tidak valid.' },
          { status: 400 }
        );
      }

      const teacherScope = await getTeacherLmsScope(supabase, session);
      if (!isAllowedPair(teacherScope, p.data.subject_id, p.data.classroom_id)) {
        return NextResponse.json({ error: FORBIDDEN_SCOPE_MSG }, { status: 403 });
      }

      const { data, error } = await supabase
        .from('lms_materials')
        .insert({
          ...p.data,
          file_url: p.data.file_url?.trim() || null,
          content: p.data.content?.trim() || null,
          chapter_label: p.data.chapter_label?.trim() || null,
          teacher_id: teacherScope.teacherId,
          created_by: session.userId,
        })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ material: data });
    }

    if (body.action === 'UPDATE_MATERIAL') {
      if (!isTeacher) return NextResponse.json({ error: 'Hanya guru yang dapat memperbarui materi.' }, { status: 403 });
      const p = materialPayloadSchema.extend({ id: z.string().uuid() }).safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pembaruan materi tidak valid.' },
          { status: 400 }
        );
      }

      const teacherScope = await getTeacherLmsScope(supabase, session);
      const { data: existing } = await supabase
        .from('lms_materials')
        .select('id, subject_id, classroom_id')
        .eq('id', p.data.id)
        .maybeSingle();
      if (!existing) return NextResponse.json({ error: 'Materi tidak ditemukan.' }, { status: 404 });

      if (
        !isAllowedPair(teacherScope, existing.subject_id, existing.classroom_id) ||
        !isAllowedPair(teacherScope, p.data.subject_id, p.data.classroom_id)
      ) {
        return NextResponse.json({ error: FORBIDDEN_SCOPE_MSG }, { status: 403 });
      }

      const { id, ...rest } = p.data;
      const { data, error } = await supabase
        .from('lms_materials')
        .update({
          ...rest,
          file_url: rest.file_url?.trim() || null,
          content: rest.content?.trim() || null,
          chapter_label: rest.chapter_label?.trim() || null,
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ material: data });
    }

    if (body.action === 'DELETE_MATERIAL') {
      if (!isTeacher) return NextResponse.json({ error: 'Hanya guru yang dapat menghapus materi.' }, { status: 403 });
      const p = z.object({ id: z.string().uuid() }).safeParse(body);
      if (!p.success) return NextResponse.json({ error: 'ID materi tidak valid.' }, { status: 400 });

      const teacherScope = await getTeacherLmsScope(supabase, session);
      const { data: existing } = await supabase
        .from('lms_materials')
        .select('id, subject_id, classroom_id')
        .eq('id', p.data.id)
        .maybeSingle();
      if (!existing) return NextResponse.json({ error: 'Materi tidak ditemukan.' }, { status: 404 });

      if (!isAllowedPair(teacherScope, existing.subject_id, existing.classroom_id)) {
        return NextResponse.json({ error: FORBIDDEN_SCOPE_MSG }, { status: 403 });
      }

      const { error } = await supabase.from('lms_materials').delete().eq('id', p.data.id);
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ deleted: true, id: p.data.id });
    }

    // ==================== TUGAS ====================
    if (body.action === 'CREATE_ASSIGNMENT') {
      if (!isTeacher) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = assignmentPayloadSchema.safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data tugas tidak valid.' },
          { status: 400 }
        );
      }

      const teacherScope = await getTeacherLmsScope(supabase, session);
      if (!isAllowedPair(teacherScope, p.data.subject_id, p.data.classroom_id)) {
        return NextResponse.json({ error: FORBIDDEN_SCOPE_MSG }, { status: 403 });
      }

      const { data, error } = await supabase
        .from('lms_assignments')
        .insert({
          ...p.data,
          description: p.data.description?.trim() || null,
          due_at: p.data.due_at || null,
          teacher_id: teacherScope.teacherId,
          created_by: session.userId,
        })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ assignment: data });
    }

    if (body.action === 'UPDATE_ASSIGNMENT') {
      if (!isTeacher) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = assignmentPayloadSchema.extend({ id: z.string().uuid() }).safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pembaruan tugas tidak valid.' },
          { status: 400 }
        );
      }

      const teacherScope = await getTeacherLmsScope(supabase, session);
      const { data: existing } = await supabase
        .from('lms_assignments')
        .select('id, subject_id, classroom_id')
        .eq('id', p.data.id)
        .maybeSingle();
      if (!existing) return NextResponse.json({ error: 'Tugas tidak ditemukan.' }, { status: 404 });

      if (
        !isAllowedPair(teacherScope, existing.subject_id, existing.classroom_id) ||
        !isAllowedPair(teacherScope, p.data.subject_id, p.data.classroom_id)
      ) {
        return NextResponse.json({ error: FORBIDDEN_SCOPE_MSG }, { status: 403 });
      }

      const { id, ...rest } = p.data;
      const { data, error } = await supabase
        .from('lms_assignments')
        .update({
          ...rest,
          description: rest.description?.trim() || null,
          due_at: rest.due_at || null,
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ assignment: data });
    }

    if (body.action === 'DELETE_ASSIGNMENT') {
      if (!isTeacher) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z.object({ id: z.string().uuid() }).safeParse(body);
      if (!p.success) return NextResponse.json({ error: 'ID tugas tidak valid.' }, { status: 400 });

      const teacherScope = await getTeacherLmsScope(supabase, session);
      const { data: existing } = await supabase
        .from('lms_assignments')
        .select('id, subject_id, classroom_id')
        .eq('id', p.data.id)
        .maybeSingle();
      if (!existing) return NextResponse.json({ error: 'Tugas tidak ditemukan.' }, { status: 404 });

      if (!isAllowedPair(teacherScope, existing.subject_id, existing.classroom_id)) {
        return NextResponse.json({ error: FORBIDDEN_SCOPE_MSG }, { status: 403 });
      }

      const { error } = await supabase.from('lms_assignments').delete().eq('id', p.data.id);
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ deleted: true, id: p.data.id });
    }

    if (body.action === 'SUBMIT_ASSIGNMENT') {
      if (!session.roles.includes('SISWA')) {
        return NextResponse.json(
          { error: 'Hanya akun siswa yang dapat mengumpulkan tugas.' },
          { status: 403 }
        );
      }
      const p = z
        .object({
          assignment_id: z.string().uuid(),
          submission_text: z.string().trim().max(5000, 'Jawaban maksimal 5.000 karakter.').optional().nullable(),
          attachment_url: z
            .string()
            .trim()
            .max(1000, 'URL lampiran terlalu panjang.')
            .optional()
            .nullable()
            .refine(
              (val) => {
                if (!val) return true;
                return /^https?:\/\//i.test(val) || val.startsWith('/');
              },
              { message: 'URL lampiran harus diawali http://, https://, atau /.' }
            ),
        })
        .refine((d) => Boolean(d.submission_text || d.attachment_url), {
          message: 'Jawaban atau tautan berkas wajib diisi.',
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pengumpulan tugas tidak valid.' },
          { status: 400 }
        );
      }

      const [studentScope, { data: targetAsg }] = await Promise.all([
        getStudentLmsScope(supabase, session.userId),
        supabase
          .from('lms_assignments')
          .select('id, classroom_id')
          .eq('id', p.data.assignment_id)
          .maybeSingle(),
      ]);
      if (!studentScope.studentId) {
        return NextResponse.json({ error: 'Profil siswa tidak ditemukan.' }, { status: 400 });
      }
      if (!targetAsg) {
        return NextResponse.json({ error: 'Tugas tidak ditemukan.' }, { status: 404 });
      }
      if (
        !studentScope.classroom ||
        !targetAsg.classroom_id ||
        studentScope.classroom.id !== targetAsg.classroom_id
      ) {
        return NextResponse.json(
          { error: 'Anda tidak terdaftar pada rombel untuk tugas ini.' },
          { status: 403 }
        );
      }

      const { data, error } = await supabase
        .from('lms_submissions')
        .upsert(
          {
            assignment_id: p.data.assignment_id,
            student_id: studentScope.studentId,
            submission_text: p.data.submission_text || null,
            attachment_url: p.data.attachment_url || null,
            submitted_at: new Date().toISOString(),
          },
          { onConflict: 'assignment_id,student_id' }
        )
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ submission: data });
    }

    if (body.action === 'GRADE_SUBMISSION') {
      if (!isTeacher) return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      const p = z
        .object({
          submission_id: z.string().uuid(),
          score: decimalNumber({ min: 0, max: 100, maxDecimals: 2, label: 'Nilai tugas' }),
          teacher_feedback: z.string().trim().max(1000, 'Catatan maksimal 1.000 karakter.').optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) return NextResponse.json({ error: 'Nilai tidak valid.' }, { status: 400 });

      const teacherScope = await getTeacherLmsScope(supabase, session);
      const { data: existingSub } = await supabase
        .from('lms_submissions')
        .select('id, assignment:lms_assignments(subject_id, classroom_id)')
        .eq('id', p.data.submission_id)
        .maybeSingle();
      if (!existingSub) return NextResponse.json({ error: 'Pengumpulan tugas tidak ditemukan.' }, { status: 404 });

      const parentAsg = Array.isArray(existingSub.assignment)
        ? existingSub.assignment[0]
        : existingSub.assignment;
      if (!isAllowedPair(teacherScope, parentAsg?.subject_id, parentAsg?.classroom_id)) {
        return NextResponse.json({ error: FORBIDDEN_SCOPE_MSG }, { status: 403 });
      }

      const { data, error } = await supabase
        .from('lms_submissions')
        .update({
          score: p.data.score,
          teacher_feedback: p.data.teacher_feedback || null,
          graded_at: new Date().toISOString(),
          graded_by: session.userId,
        })
        .eq('id', p.data.submission_id)
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ submission: data });
    }

    return NextResponse.json({ error: 'Aksi LMS tidak dikenali.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses permintaan LMS.' }, { status: 500 });
  }
}
