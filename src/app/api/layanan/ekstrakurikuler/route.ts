import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { hasAnyRole, type AuthenticatedSession } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import { getActiveAcademicTerm } from '@/lib/cms/journalism-auth';

const VIEW_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'WAKA_KESISWAAN',
  'WAKA_KURIKULUM',
  'PEMBINA_EKSTRAKURIKULER',
  'PEMBINA_OSIM',
  'WALI_KELAS',
  'GURU',
  'SISWA',
  'ORANG_TUA',
] as const;

const ADMIN_ROLES = ['SUPERADMIN', 'OPERATOR'] as const;

const PORTFOLIO_MANAGE_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'WAKA_KESISWAAN',
  'PEMBINA_EKSTRAKURIKULER',
  'PEMBINA_OSIM',
  'KEPALA_TU',
] as const;

const MEMBER_ENTRY_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'WAKA_KESISWAAN',
  'PEMBINA_EKSTRAKURIKULER',
  'PEMBINA_OSIM',
  'KEPALA_TU',
  'GURU',
  'WALI_KELAS',
] as const;

function isEkskulAdmin(session: AuthenticatedSession): boolean {
  return hasAnyRole(session, [...ADMIN_ROLES]);
}

async function canManageEkskulMembers(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  session: AuthenticatedSession,
  extracurricularId: string,
  activeYearId: string | null
): Promise<boolean> {
  if (isEkskulAdmin(session)) return true;
  const teacherId = session.teacherAssignments?.teacherId || null;
  if (!teacherId || !activeYearId) return false;

  const { data: coachRow } = await supabase
    .from('extracurricular_coaches')
    .select('id')
    .eq('extracurricular_id', extracurricularId)
    .eq('academic_year_id', activeYearId)
    .eq('coach_teacher_id', teacherId)
    .maybeSingle();

  return Boolean(coachRow);
}

const EkskulUpsertSchema = z.object({
  name: z.string().trim().min(2, 'Nama ekstrakurikuler minimal 2 karakter.'),
  category: z.string().trim().min(2).default('UMUM'),
  coach_teacher_id: z.string().uuid().optional().nullable(),
  schedule_info: z.string().trim().optional().nullable(),
  description: z.string().trim().optional().nullable(),
  is_journalism: z.boolean().optional().default(false),
});

const TeamUpsertSchema = z.object({
  extracurricular_id: z.string().uuid('Ekstrakurikuler wajib dipilih.'),
  name: z.string().trim().min(2, 'Nama tim minimal 2 karakter.'),
  leader_student_id: z.string().uuid('Ketua tim wajib dipilih.'),
  member_student_ids: z.array(z.string().uuid()).optional().default([]),
});

const MemberUpsertSchema = z.object({
  extracurricular_id: z.string().uuid('Ekstrakurikuler wajib dipilih.'),
  student_id: z.string().uuid('Siswa wajib dipilih.'),
  grade: z.string().trim().min(1).default('Baik'),
  attendance_count: z.number().int().min(0).default(0),
  notes: z.string().trim().optional().nullable(),
});

export async function GET() {
  const guard = await requireApiRoles([...VIEW_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  const isAdmin = isEkskulAdmin(guard.session);
  const currentTeacherId = guard.session.teacherAssignments?.teacherId || null;
  const canManagePortfolio = hasAnyRole(guard.session, [...PORTFOLIO_MANAGE_ROLES]);
  const canFetchStudentsList =
    isAdmin || canManagePortfolio || hasAnyRole(guard.session, [...MEMBER_ENTRY_ROLES]);

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      isAdmin,
      canManagePortfolio,
      currentTeacherId,
      activeAcademicYear: null,
      manageableEkskulIds: [],
      masterExtracurriculars: [],
      extracurriculars: [],
      members: [],
      teams: [],
      portfolios: [],
      students: [],
      teachers: [],
    });
  }

  const supabase = createSupabaseAdminClient();
  const activeAcademicYear = await getActiveAcademicTerm(supabase);
  const activeYearId = activeAcademicYear?.id || null;

  const [ekskulRes, coachRes, memRes, teamRes, portRes, stRes, tRes] = await Promise.all([
    supabase
      .from('extracurriculars')
      .select('*')
      .order('name'),
    activeYearId
      ? supabase
          .from('extracurricular_coaches')
          .select('extracurricular_id, coach_teacher_id, coach:teachers_staff(id, full_name)')
          .eq('academic_year_id', activeYearId)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    activeYearId
      ? supabase
          .from('extracurricular_members')
          .select(
            '*, student:students(id, full_name, nis), extracurricular:extracurriculars(id, name)'
          )
          .eq('academic_year_id', activeYearId)
          .order('created_at', { ascending: false })
          .limit(300)
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    activeYearId
      ? supabase
          .from('extracurricular_teams')
          .select(
            '*, leader:students(id, full_name, nis), members:extracurricular_team_members(id, student_id, role, student:students(id, full_name, nis))'
          )
          .eq('academic_year_id', activeYearId)
          .eq('is_active', true)
          .order('created_at', { ascending: false })
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    supabase
      .from('student_portfolios')
      .select('*, student:students(id, full_name, nis)')
      .order('achieved_date', { ascending: false })
      .limit(200),
    canFetchStudentsList
      ? supabase
          .from('students')
          .select('id, full_name, nis')
          .eq('status', 'AKTIF')
          .order('full_name')
          .limit(300)
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string; nis: string | null }> }),
    isAdmin
      ? supabase.from('teachers_staff').select('id, full_name').eq('is_active', true).order('full_name')
      : Promise.resolve({ data: [] as Array<{ id: string; full_name: string }> }),
  ]);

  const coachMap = new Map<
    string,
    { coach_teacher_id: string; coach: { id: string; full_name: string } | null }
  >();
  for (const row of coachRes.data || []) {
    const cRaw = row.coach as
      | { id: string; full_name: string }
      | Array<{ id: string; full_name: string }>
      | null;
    const cObj = Array.isArray(cRaw) ? cRaw[0] || null : cRaw;
    coachMap.set(String(row.extracurricular_id), {
      coach_teacher_id: String(row.coach_teacher_id),
      coach: cObj,
    });
  }

  const allEkskuls = (ekskulRes.error ? [] : ekskulRes.data || []).map((ek) => {
    const activeCoach = coachMap.get(String(ek.id));
    return {
      ...ek,
      coach_teacher_id: activeCoach?.coach_teacher_id || null,
      coach: activeCoach?.coach || null,
    };
  });
  const manageableEkskuls = isAdmin
    ? allEkskuls
    : currentTeacherId
    ? allEkskuls.filter((ek) => ek.coach_teacher_id === currentTeacherId)
    : [];
  const manageableEkskulIds = manageableEkskuls.map((ek) => ek.id as string);

  return NextResponse.json({
    isAdmin,
    canManagePortfolio,
    currentTeacherId,
    activeAcademicYear,
    manageableEkskulIds,
    // Hanya Admin (SUPERADMIN & OPERATOR) yang dapat melihat & mengelola data Master Ekstrakurikuler
    masterExtracurriculars: isAdmin ? allEkskuls : [],
    // Opsi ekstrakurikuler pada form Anggota dibatasi ke ekstrakurikuler yang boleh dikelola
    extracurriculars: manageableEkskuls,
    members: memRes.error ? [] : memRes.data || [],
    teams: teamRes.error ? [] : teamRes.data || [],
    portfolios: portRes.error ? [] : portRes.data || [],
    students: stRes.data || [],
    teachers: isAdmin ? tRes.data || [] : [],
  });
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const action = String(body?.action || '');
    const supabase = createSupabaseAdminClient();
    const activeAcademicYear = await getActiveAcademicTerm(supabase);
    const activeYearId = activeAcademicYear?.id || null;

    // Master Ekstrakurikuler: HANYA SUPERADMIN & OPERATOR
    if (action === 'CREATE_EKSKUL' || action === 'UPDATE_EKSKUL') {
      const guard = await requireApiRoles([...ADMIN_ROLES]);
      if (guard.errorResponse) return guard.errorResponse;

      if (action === 'CREATE_EKSKUL') {
        const p = EkskulUpsertSchema.safeParse(body);
        if (!p.success) {
          return NextResponse.json(
            { error: p.error.issues[0]?.message || 'Data master ekstrakurikuler tidak valid.' },
            { status: 400 }
          );
        }
        const { coach_teacher_id: activeCoachId, ...ekskulFields } = p.data;
        const { data, error } = await supabase
          .from('extracurriculars')
          .insert({
            ...ekskulFields,
            coach_teacher_id: null,
            schedule_info: ekskulFields.schedule_info || null,
            description: ekskulFields.description || null,
          })
          .select('*')
          .single();
        if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
        if (data && activeYearId && activeCoachId) {
          await supabase.from('extracurricular_coaches').upsert(
            {
              extracurricular_id: data.id,
              academic_year_id: activeYearId,
              coach_teacher_id: activeCoachId,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'extracurricular_id,academic_year_id' }
          );
        }
        return NextResponse.json({ extracurricular: data });
      }

      const p = EkskulUpsertSchema.extend({ id: z.string().uuid() }).safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pembaruan ekstrakurikuler tidak valid.' },
          { status: 400 }
        );
      }
      const { id, coach_teacher_id: activeCoachId, ...rest } = p.data;
      const { data, error } = await supabase
        .from('extracurriculars')
        .update({
          ...rest,
          schedule_info: rest.schedule_info || null,
          description: rest.description || null,
        })
        .eq('id', id)
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      if (activeYearId) {
        if (activeCoachId) {
          await supabase.from('extracurricular_coaches').upsert(
            {
              extracurricular_id: id,
              academic_year_id: activeYearId,
              coach_teacher_id: activeCoachId,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'extracurricular_id,academic_year_id' }
          );
        } else {
          await supabase
            .from('extracurricular_coaches')
            .delete()
            .eq('extracurricular_id', id)
            .eq('academic_year_id', activeYearId);
        }
      }
      return NextResponse.json({ extracurricular: data });
    }

    // Anggota & Nilai Ekstrakurikuler: Admin (SUPERADMIN/OPERATOR) atau Guru Pembina ekskul terkait pada TA/Semester aktif
    if (action === 'ENROLL_MEMBER' || action === 'UPDATE_MEMBER') {
      const guard = await requireApiRoles([...MEMBER_ENTRY_ROLES]);
      if (guard.errorResponse) return guard.errorResponse;
      if (!activeYearId) {
        return NextResponse.json(
          { error: 'Belum ada Tahun Pelajaran & Semester aktif. Aktifkan terlebih dahulu di menu Akademik.' },
          { status: 400 }
        );
      }

      if (action === 'ENROLL_MEMBER') {
        const p = MemberUpsertSchema.safeParse(body);
        if (!p.success) {
          return NextResponse.json(
            { error: p.error.issues[0]?.message || 'Data anggota ekskul tidak valid.' },
            { status: 400 }
          );
        }

        const allowed = await canManageEkskulMembers(
          supabase,
          guard.session,
          p.data.extracurricular_id,
          activeYearId
        );
        if (!allowed) {
          return NextResponse.json(
            {
              error:
                'Hanya Admin (Superadmin/Operator) atau Guru Pembina ekstrakurikuler terkait pada semester aktif yang dapat menginput anggota dan nilai.',
            },
            { status: 403 }
          );
        }

        const { data, error } = await supabase
          .from('extracurricular_members')
          .upsert(
            { ...p.data, academic_year_id: activeYearId },
            { onConflict: 'extracurricular_id,student_id,academic_year_id' }
          )
          .select('*')
          .single();
        if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
        return NextResponse.json({ member: data });
      }

      const p = MemberUpsertSchema.extend({ id: z.string().uuid() }).safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pembaruan anggota ekskul tidak valid.' },
          { status: 400 }
        );
      }

      const { data: existing } = await supabase
        .from('extracurricular_members')
        .select('id, extracurricular_id, academic_year_id')
        .eq('id', p.data.id)
        .maybeSingle();
      if (!existing || existing.academic_year_id !== activeYearId) {
        return NextResponse.json(
          { error: 'Data anggota ekstrakurikuler pada semester aktif tidak ditemukan.' },
          { status: 404 }
        );
      }

      const canManageExisting = await canManageEkskulMembers(
        supabase,
        guard.session,
        existing.extracurricular_id as string,
        activeYearId
      );
      const canManageTarget = await canManageEkskulMembers(
        supabase,
        guard.session,
        p.data.extracurricular_id,
        activeYearId
      );

      if (!canManageExisting || !canManageTarget) {
        return NextResponse.json(
          {
            error:
              'Hanya Admin (Superadmin/Operator) atau Guru Pembina ekstrakurikuler terkait yang dapat mengedit anggota dan nilai.',
          },
          { status: 403 }
        );
      }

      const { id, ...rest } = p.data;
      const { data, error } = await supabase
        .from('extracurricular_members')
        .update(rest)
        .eq('id', id)
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ member: data });
    }

    if (action === 'CREATE_TEAM' || action === 'UPDATE_TEAM') {
      const guard = await requireApiRoles([...MEMBER_ENTRY_ROLES]);
      if (guard.errorResponse) return guard.errorResponse;
      if (!activeYearId) {
        return NextResponse.json(
          { error: 'Belum ada Tahun Pelajaran & Semester aktif.' },
          { status: 400 }
        );
      }

      const schema =
        action === 'UPDATE_TEAM'
          ? TeamUpsertSchema.extend({ id: z.string().uuid() })
          : TeamUpsertSchema;
      const p = schema.safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data tim redaksi tidak valid.' },
          { status: 400 }
        );
      }

      if (action === 'UPDATE_TEAM') {
        const existingTeamId = (p.data as { id?: string }).id;
        const { data: existingTeam } = await supabase
          .from('extracurricular_teams')
          .select('id, extracurricular_id, academic_year_id')
          .eq('id', existingTeamId || '')
          .maybeSingle();
        if (!existingTeam || existingTeam.academic_year_id !== activeYearId) {
          return NextResponse.json(
            { error: 'Tim ekstrakurikuler pada semester aktif tidak ditemukan.' },
            { status: 404 }
          );
        }
        const allowedExisting = await canManageEkskulMembers(
          supabase,
          guard.session,
          existingTeam.extracurricular_id as string,
          activeYearId
        );
        if (!allowedExisting) {
          return NextResponse.json(
            { error: 'Hanya Admin atau Pembina ekstrakurikuler asal tim yang dapat mengubah tim ini.' },
            { status: 403 }
          );
        }
      }

      const allowed = await canManageEkskulMembers(
        supabase,
        guard.session,
        p.data.extracurricular_id,
        activeYearId
      );
      if (!allowed) {
        return NextResponse.json(
          { error: 'Hanya Admin atau Pembina ekstrakurikuler terkait pada semester aktif yang dapat mengelola tim.' },
          { status: 403 }
        );
      }

      // Pastikan seluruh ketua & anggota tim terdaftar sebagai anggota ekskul pada TA/Semester aktif
      const uniqueMembers = Array.from(
        new Set([p.data.leader_student_id, ...p.data.member_student_ids])
      );
      const { data: activeMembers } = await supabase
        .from('extracurricular_members')
        .select('student_id')
        .eq('extracurricular_id', p.data.extracurricular_id)
        .eq('academic_year_id', activeYearId)
        .in('student_id', uniqueMembers);

      if ((activeMembers || []).length !== uniqueMembers.length) {
        return NextResponse.json(
          {
            error:
              'Ketua dan seluruh anggota tim harus terdaftar sebagai anggota ekstrakurikuler pada Tahun Pelajaran & Semester aktif.',
          },
          { status: 400 }
        );
      }

      let teamId = (p.data as { id?: string }).id;
      if (action === 'CREATE_TEAM') {
        const { data: created, error } = await supabase
          .from('extracurricular_teams')
          .insert({
            extracurricular_id: p.data.extracurricular_id,
            academic_year_id: activeYearId,
            name: p.data.name,
            leader_student_id: p.data.leader_student_id,
            created_by: guard.session.userId,
          })
          .select('*')
          .single();
        if (error || !created) {
          return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
        }
        teamId = created.id;
      } else {
        const { error } = await supabase
          .from('extracurricular_teams')
          .update({
            extracurricular_id: p.data.extracurricular_id,
            name: p.data.name,
            leader_student_id: p.data.leader_student_id,
          })
          .eq('id', teamId!)
          .eq('academic_year_id', activeYearId);
        if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
        await supabase.from('extracurricular_team_members').delete().eq('team_id', teamId!);
      }

      const memberRows = uniqueMembers.map((sid) => ({
        team_id: teamId!,
        student_id: sid,
        role: sid === p.data.leader_student_id ? 'LEADER' : 'MEMBER',
      }));
      await supabase.from('extracurricular_team_members').insert(memberRows);

      return NextResponse.json({ ok: true, teamId });
    }

    if (action === 'CREATE_PORTFOLIO') {
      const guard = await requireApiRoles([...PORTFOLIO_MANAGE_ROLES]);
      if (guard.errorResponse) return guard.errorResponse;

      const p = z
        .object({
          student_id: z.string().uuid('Siswa wajib dipilih.'),
          title: z.string().trim().min(3, 'Judul prestasi minimal 3 karakter.'),
          category: z.string().trim().default('AKADEMIK'),
          level: z.string().trim().default('KABUPATEN'),
          achieved_date: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal perolehan tidak valid.'),
          organizer: z.string().trim().optional().nullable(),
          certificate_url: z
            .string()
            .trim()
            .refine(
              (val) => !val || /^https?:\/\//i.test(val) || val.startsWith('/'),
              { message: 'URL sertifikat harus menggunakan HTTP(S) atau path relatif.' }
            )
            .optional()
            .nullable(),
          description: z.string().trim().optional().nullable(),
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data portofolio prestasi tidak valid.' },
          { status: 400 }
        );
      }
      const { data, error } = await supabase
        .from('student_portfolios')
        .insert({
          ...p.data,
          organizer: p.data.organizer || null,
          certificate_url: p.data.certificate_url || null,
          description: p.data.description || null,
          created_by: guard.session.userId,
        })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ portfolio: data });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenali.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses permintaan.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const target = searchParams.get('target') || 'ekskul';
  if (!id || !z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID data ekstrakurikuler tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const activeAcademicYear = await getActiveAcademicTerm(supabase);
  const activeYearId = activeAcademicYear?.id || null;

  if (target === 'ekskul') {
    const guard = await requireApiRoles([...ADMIN_ROLES]);
    if (guard.errorResponse) return guard.errorResponse;
    const { error } = await supabase.from('extracurriculars').delete().eq('id', id);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (target === 'member') {
    const guard = await requireApiRoles([...MEMBER_ENTRY_ROLES]);
    if (guard.errorResponse) return guard.errorResponse;

    const { data: existing } = await supabase
      .from('extracurricular_members')
      .select('id, extracurricular_id')
      .eq('id', id)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Data anggota ekstrakurikuler tidak ditemukan.' }, { status: 404 });
    }

    const allowed = await canManageEkskulMembers(
      supabase,
      guard.session,
      existing.extracurricular_id as string,
      activeYearId
    );
    if (!allowed) {
      return NextResponse.json(
        {
          error:
            'Hanya Admin (Superadmin/Operator) atau Guru Pembina ekstrakurikuler terkait yang dapat menghapus anggota ini.',
        },
        { status: 403 }
      );
    }

    const { error } = await supabase.from('extracurricular_members').delete().eq('id', id);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (target === 'team') {
    const guard = await requireApiRoles([...MEMBER_ENTRY_ROLES]);
    if (guard.errorResponse) return guard.errorResponse;

    const { data: existing } = await supabase
      .from('extracurricular_teams')
      .select('id, extracurricular_id')
      .eq('id', id)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Tim tidak ditemukan.' }, { status: 404 });
    }

    const allowed = await canManageEkskulMembers(
      supabase,
      guard.session,
      existing.extracurricular_id as string,
      activeYearId
    );
    if (!allowed) {
      return NextResponse.json(
        { error: 'Hanya Admin atau Pembina ekstrakurikuler terkait yang dapat menghapus tim.' },
        { status: 403 }
      );
    }

    const { error } = await supabase.from('extracurricular_teams').delete().eq('id', id);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  if (target === 'portfolio') {
    const guard = await requireApiRoles([...PORTFOLIO_MANAGE_ROLES]);
    if (guard.errorResponse) return guard.errorResponse;
    const { error } = await supabase.from('student_portfolios').delete().eq('id', id);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Target penghapusan tidak dikenali.' }, { status: 400 });
}
