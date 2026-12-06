import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const ALLOWED_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'WAKA_KURIKULUM',
  'KEPALA_TU',
  'STAF_TU',
] as const;

const MANAGE_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'WAKA_KURIKULUM',
  'KEPALA_TU',
] as const;

const CreateYearSchema = z.object({
  action: z.literal('CREATE_YEAR'),
  name: z.string().trim().min(4, 'Nama tahun ajaran mis. 2026/2027.').max(32),
  semester: z.enum(['GANJIL', 'GENAP']),
  is_active: z.boolean().optional().default(false),
});

const SetActiveYearSchema = z.object({
  action: z.literal('SET_ACTIVE_YEAR'),
  id: z.string().uuid('ID tahun ajaran tidak valid.'),
});

const PromoteBatchSchema = z.object({
  action: z.literal('PROMOTE_CLASS_BATCH'),
  student_ids: z
    .array(z.string().uuid('ID siswa tidak valid.'))
    .min(1, 'Pilih minimal 1 siswa.')
    .max(300, 'Maksimal 300 siswa per batch.'),
  target_classroom_id: z.string().uuid('ID rombel tujuan tidak valid.'),
  target_academic_year_id: z.string().uuid('ID tahun ajaran tujuan tidak valid.'),
});

const GraduateBatchSchema = z.object({
  action: z.literal('GRADUATE_CLASS_BATCH'),
  student_ids: z
    .array(z.string().uuid('ID siswa tidak valid.'))
    .min(1, 'Pilih minimal 1 siswa.')
    .max(300, 'Maksimal 300 siswa per batch.'),
  graduation_year: z.number().int().min(2000).max(2100),
});

const MutasiKeluarSchema = z.object({
  action: z.literal('MUTASI_KELUAR'),
  student_id: z.string().uuid('ID siswa tidak valid.'),
  destination_school: z
    .string()
    .trim()
    .min(2, 'Sekolah tujuan wajib diisi.')
    .max(160, 'Nama sekolah tujuan maksimal 160 karakter.'),
  reason: z
    .string()
    .trim()
    .min(3, 'Alasan mutasi wajib diisi.')
    .max(500, 'Alasan mutasi maksimal 500 karakter.'),
  mutation_date: z
    .string()
    .trim()
    .regex(ISO_DATE_RE, 'Format tanggal mutasi tidak valid (YYYY-MM-DD).'),
  create_letter: z.boolean().optional().default(true),
});

export async function GET() {
  const guard = await requireApiRoles([...ALLOWED_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  const canManage = hasAnyRole(guard.session, MANAGE_ROLES);

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      academicYears: [],
      classrooms: [],
      enrollments: [],
      activeStudents: [],
      canManage,
    });
  }

  const supabase = createSupabaseAdminClient();
  const [
    { data: academicYears, error: yearsErr },
    { data: classrooms, error: classroomsErr },
    { data: enrollments, error: enrollmentsErr },
    { data: activeStudents, error: studentsErr },
  ] = await Promise.all([
    supabase
      .from('academic_years')
      .select('*')
      .order('is_active', { ascending: false })
      .order('name', { ascending: false }),
    supabase
      .from('classrooms')
      .select('id, name, grade_level, academic_year_id')
      .order('name'),
    supabase
      .from('student_enrollments')
      .select(
        'id, student_id, classroom_id, academic_year_id, student:students(id, full_name, nis, nisn, status)'
      ),
    supabase
      .from('students')
      .select('id, full_name, nis, nisn, status')
      .eq('status', 'AKTIF')
      .order('full_name')
      .limit(500),
  ]);

  const firstErr = yearsErr || classroomsErr || enrollmentsErr || studentsErr;
  if (firstErr) {
    return NextResponse.json({ error: sanitizeApiError(firstErr) }, { status: 500 });
  }

  return NextResponse.json({
    academicYears: academicYears || [],
    classrooms: classrooms || [],
    enrollments: enrollments || [],
    activeStudents: activeStudents || [],
    canManage,
  });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles([...MANAGE_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();

    if (body.action === 'CREATE_YEAR') {
      const parsed = CreateYearSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data tahun ajaran tidak valid.' },
          { status: 400 }
        );
      }

      if (parsed.data.is_active) {
        const { error: deactErr } = await supabase
          .from('academic_years')
          .update({ is_active: false })
          .eq('is_active', true);
        if (deactErr) {
          return NextResponse.json({ error: sanitizeApiError(deactErr) }, { status: 500 });
        }
      }

      const { data, error } = await supabase
        .from('academic_years')
        .insert({
          name: parsed.data.name,
          semester: parsed.data.semester,
          is_active: parsed.data.is_active,
        })
        .select('*')
        .single();
      if (error) {
        if (error.code === '23505') {
          return NextResponse.json(
            { error: 'Tahun ajaran & semester tersebut sudah terdaftar.' },
            { status: 400 }
          );
        }
        return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      }
      return NextResponse.json({ academicYear: data });
    }

    if (body.action === 'SET_ACTIVE_YEAR') {
      const parsed = SetActiveYearSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'ID tahun ajaran tidak valid.' },
          { status: 400 }
        );
      }

      // Pastikan tahun ajaran target ada sebelum menonaktifkan tahun ajaran lain
      const { data: targetYear, error: findErr } = await supabase
        .from('academic_years')
        .select('id')
        .eq('id', parsed.data.id)
        .maybeSingle();

      if (findErr) {
        return NextResponse.json({ error: sanitizeApiError(findErr) }, { status: 500 });
      }
      if (!targetYear) {
        return NextResponse.json({ error: 'Tahun ajaran tidak ditemukan.' }, { status: 404 });
      }

      const { error: deactErr } = await supabase
        .from('academic_years')
        .update({ is_active: false })
        .neq('id', parsed.data.id);
      if (deactErr) {
        return NextResponse.json({ error: sanitizeApiError(deactErr) }, { status: 500 });
      }

      const { data, error } = await supabase
        .from('academic_years')
        .update({ is_active: true })
        .eq('id', parsed.data.id)
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ academicYear: data });
    }

    if (body.action === 'PROMOTE_CLASS_BATCH') {
      const parsed = PromoteBatchSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data kenaikan kelas tidak valid.' },
          { status: 400 }
        );
      }

      const { data: targetClass, error: clsErr } = await supabase
        .from('classrooms')
        .select('id, academic_year_id')
        .eq('id', parsed.data.target_classroom_id)
        .maybeSingle();

      if (clsErr) {
        return NextResponse.json({ error: sanitizeApiError(clsErr) }, { status: 500 });
      }
      if (!targetClass || targetClass.academic_year_id !== parsed.data.target_academic_year_id) {
        return NextResponse.json(
          { error: 'Rombel tujuan tidak ditemukan atau tidak sesuai dengan tahun ajaran tujuan.' },
          { status: 400 }
        );
      }

      const uniqueStudentIds = Array.from(new Set(parsed.data.student_ids));
      const rows = uniqueStudentIds.map((studentId) => ({
        student_id: studentId,
        classroom_id: parsed.data.target_classroom_id,
        academic_year_id: parsed.data.target_academic_year_id,
      }));
      const { error } = await supabase
        .from('student_enrollments')
        .upsert(rows, { onConflict: 'student_id,academic_year_id' });
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ promotedCount: rows.length });
    }

    if (body.action === 'GRADUATE_CLASS_BATCH') {
      const parsed = GraduateBatchSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data kelulusan tidak valid.' },
          { status: 400 }
        );
      }
      const uniqueStudentIds = Array.from(new Set(parsed.data.student_ids));
      const { error } = await supabase
        .from('students')
        .update({
          status: 'LULUS',
          updated_at: new Date().toISOString(),
        })
        .in('id', uniqueStudentIds);
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({
        graduatedCount: uniqueStudentIds.length,
        graduationYear: parsed.data.graduation_year,
      });
    }

    if (body.action === 'MUTASI_KELUAR') {
      const parsed = MutasiKeluarSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data mutasi keluar tidak valid.' },
          { status: 400 }
        );
      }

      const { data: student, error: stErr } = await supabase
        .from('students')
        .select('id, full_name, nis, nisn, status')
        .eq('id', parsed.data.student_id)
        .maybeSingle();
      if (stErr) {
        return NextResponse.json({ error: sanitizeApiError(stErr) }, { status: 500 });
      }
      if (!student) {
        return NextResponse.json({ error: 'Data siswa tidak ditemukan.' }, { status: 404 });
      }
      if (student.status !== 'AKTIF') {
        return NextResponse.json(
          { error: `Siswa ${student.full_name} tidak berstatus AKTIF (status saat ini: ${student.status}).` },
          { status: 400 }
        );
      }

      const { error: updErr } = await supabase
        .from('students')
        .update({
          status: 'MUTASI',
          updated_at: new Date().toISOString(),
        })
        .eq('id', student.id);
      if (updErr) return NextResponse.json({ error: sanitizeApiError(updErr) }, { status: 500 });

      let createdLetterNumber: string | null = null;
      if (parsed.data.create_letter) {
        const year = parsed.data.mutation_date.slice(0, 4);
        const letterNumber = `MUT-${year}-${Date.now().toString().slice(-4)}`;
        const { data: letterRow } = await supabase
          .from('letters')
          .insert({
            direction: 'KELUAR',
            category: 'SURAT_MUTASI',
            letter_number: letterNumber,
            letter_date: parsed.data.mutation_date,
            subject: `Surat Keterangan Pindah / Mutasi an. ${student.full_name}`,
            counterparty: parsed.data.destination_school,
            student_id: student.id,
            summary: `Mutasi keluar ke ${parsed.data.destination_school}. Alasan: ${parsed.data.reason}`,
            status: 'DRAFT',
            priority: 'BIASA',
            classification_code: 'PP.00.6',
          })
          .select('letter_number')
          .maybeSingle();
        createdLetterNumber = letterRow?.letter_number || letterNumber;
      }

      return NextResponse.json({
        ok: true,
        studentName: student.full_name,
        createdLetterNumber,
      });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenali.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses permintaan.' }, { status: 500 });
  }
}
