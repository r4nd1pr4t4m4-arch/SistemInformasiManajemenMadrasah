import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { sanitizeApiError } from '@/lib/security/api-error';
import { ALUMNI_DOC_MANAGER_ROLES } from '@/lib/alumni/graduation-documents';

const UuidSchema = z.string().uuid('ID tidak valid.');

export async function GET(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.SDM_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const scope = request.nextUrl.searchParams.get('scope');
  const id = request.nextUrl.searchParams.get('id');
  if (!scope || !id) {
    return NextResponse.json({ error: 'Parameter scope dan id wajib diisi.' }, { status: 400 });
  }
  const parsedId = UuidSchema.safeParse(id);
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Format ID data tidak valid.' }, { status: 400 });
  }
  const safeId = parsedId.data;

  const scopeRoleMap: Record<string, typeof PERMISSIONS.SDM_VIEW> = {
    gtk: PERMISSIONS.SDM_GTK_VIEW,
    siswa: PERMISSIONS.SDM_SISWA_VIEW,
    'orang-tua': PERMISSIONS.SDM_ORTU_VIEW,
    alumni: PERMISSIONS.SDM_ALUMNI_VIEW,
  };
  const requiredScopeRoles = scopeRoleMap[scope];
  if (requiredScopeRoles && !hasAnyRole(guard.session, requiredScopeRoles)) {
    return NextResponse.json(
      { error: 'Peran atau tugas tambahan Anda tidak memiliki akses untuk detail SDM ini.' },
      { status: 403 }
    );
  }

  const supabase = createSupabaseAdminClient();

  if (scope === 'gtk') {
    const canManage = hasAnyRole(guard.session, PERMISSIONS.SDM_MANAGE);
    const [teacherRes, historyRes, dutiesRes, docsRes] = await Promise.all([
      supabase
        .from('teachers_staff')
        .select('*, profile:profiles(id, full_name, email, phone, primary_role)')
        .eq('id', safeId)
        .maybeSingle(),
      supabase
        .from('employment_histories')
        .select('*')
        .eq('teacher_id', safeId)
        .order('start_date', { ascending: false }),
      supabase
        .from('teacher_additional_duties')
        .select('*, duty_type:additional_duty_types(code, name), academic_year:academic_years(name)')
        .eq('teacher_id', safeId)
        .order('start_date', { ascending: false }),
      supabase
        .from('sdm_documents')
        .select('*')
        .eq('entity_type', 'GTK')
        .eq('entity_id', safeId)
        .order('created_at', { ascending: false }),
    ]);

    if (teacherRes.error) {
      return NextResponse.json({ error: sanitizeApiError(teacherRes.error) }, { status: 500 });
    }
    if (!teacherRes.data) {
      return NextResponse.json({ error: 'Data GTK tidak ditemukan.' }, { status: 404 });
    }

    return NextResponse.json({
      teacher: teacherRes.data,
      employmentHistories: historyRes.data || [],
      additionalDuties: dutiesRes.data || [],
      documents: docsRes.data || [],
      canManage,
    });
  }

  if (scope === 'siswa') {
    const canManage = hasAnyRole(guard.session, PERMISSIONS.SDM_MANAGE);
    const [studentRes, guardiansRes, enrollmentsRes, docsRes] = await Promise.all([
      supabase
        .from('students')
        .select('*, profile:profiles(id, full_name, email, phone, primary_role)')
        .eq('id', safeId)
        .maybeSingle(),
      supabase
        .from('student_guardians')
        .select('*, profile:profiles(id, full_name, email, phone)')
        .eq('student_id', safeId)
        .order('is_primary', { ascending: false }),
      supabase
        .from('student_enrollments')
        .select('*, classroom:classrooms(id, name, grade_level), academic_year:academic_years(name)')
        .eq('student_id', safeId)
        .order('created_at', { ascending: false }),
      supabase
        .from('student_documents')
        .select('*')
        .eq('student_id', safeId)
        .order('created_at', { ascending: false }),
    ]);

    if (studentRes.error) {
      return NextResponse.json({ error: sanitizeApiError(studentRes.error) }, { status: 500 });
    }
    if (!studentRes.data) {
      return NextResponse.json({ error: 'Data siswa tidak ditemukan.' }, { status: 404 });
    }

    return NextResponse.json({
      student: studentRes.data,
      guardians: guardiansRes.data || [],
      enrollments: enrollmentsRes.data || [],
      documents: docsRes.data || [],
      canManage,
    });
  }

  if (scope === 'orang-tua') {
    const canManage = hasAnyRole(guard.session, PERMISSIONS.SDM_MANAGE);
    const [guardianRes, docsRes] = await Promise.all([
      supabase
        .from('student_guardians')
        .select(
          '*, student:students(id, full_name, nis, nisn, status, address, phone), profile:profiles(id, full_name, email, phone, primary_role)'
        )
        .eq('id', safeId)
        .maybeSingle(),
      supabase
        .from('sdm_documents')
        .select('*')
        .eq('entity_type', 'ORANG_TUA')
        .eq('entity_id', safeId)
        .order('created_at', { ascending: false }),
    ]);

    if (guardianRes.error) {
      return NextResponse.json({ error: sanitizeApiError(guardianRes.error) }, { status: 500 });
    }
    if (!guardianRes.data) {
      return NextResponse.json({ error: 'Data orang tua/wali tidak ditemukan.' }, { status: 404 });
    }

    return NextResponse.json({
      guardian: guardianRes.data,
      documents: docsRes.data || [],
      canManage,
    });
  }

  if (scope === 'alumni') {
    const canManage = hasAnyRole(guard.session, PERMISSIONS.SDM_MANAGE);
    const canManageGraduationDocs = hasAnyRole(guard.session, [...ALUMNI_DOC_MANAGER_ROLES]);
    const [studentRes, tracersRes, docsRes] = await Promise.all([
      supabase
        .from('students')
        .select('*, profile:profiles(id, full_name, email, phone, primary_role)')
        .eq('id', safeId)
        .maybeSingle(),
      supabase
        .from('alumni_tracers')
        .select('*')
        .eq('student_id', safeId)
        .order('created_at', { ascending: false }),
      supabase
        .from('student_documents')
        .select('*')
        .eq('student_id', safeId)
        .order('created_at', { ascending: false }),
    ]);

    if (studentRes.error) {
      return NextResponse.json({ error: sanitizeApiError(studentRes.error) }, { status: 500 });
    }
    if (!studentRes.data) {
      return NextResponse.json({ error: 'Data alumni tidak ditemukan.' }, { status: 404 });
    }

    return NextResponse.json({
      student: studentRes.data,
      tracers: tracersRes.data || [],
      documents: docsRes.data || [],
      canManage,
      canManageGraduationDocs,
    });
  }

  return NextResponse.json({ error: 'Scope detail SDM tidak dikenali.' }, { status: 400 });
}
