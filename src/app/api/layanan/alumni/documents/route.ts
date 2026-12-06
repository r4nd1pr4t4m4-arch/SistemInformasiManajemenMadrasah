import { NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import {
  ALUMNI_GRADUATION_DOC_LABELS,
  ALUMNI_GRADUATION_DOC_TYPES,
  type AlumniGraduationDocType,
} from '@/lib/alumni/graduation-documents';

/**
 * Mencari data lulusan (tabel `students` dengan `status = 'LULUS'`) yang tertaut ke user login:
 * 1. Prioritas: `students.profile_id === userId`
 * 2. Fallback: `alumni_tracers.claimed_by_user_id === userId` yang memiliki `student_id`
 */
async function resolveLoggedInAlumniStudent(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  userId: string
) {
  const { data: directStudent } = await supabase
    .from('students')
    .select('id, full_name, nis, nisn, graduation_year, status, can_access_graduation_docs')
    .eq('profile_id', userId)
    .eq('status', 'LULUS')
    .order('graduation_year', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (directStudent) return directStudent;

  const { data: claimedTracer } = await supabase
    .from('alumni_tracers')
    .select('student_id')
    .eq('claimed_by_user_id', userId)
    .not('student_id', 'is', null)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (claimedTracer?.student_id) {
    const { data: linkedStudent } = await supabase
      .from('students')
      .select('id, full_name, nis, nisn, graduation_year, status, can_access_graduation_docs')
      .eq('id', claimedTracer.student_id)
      .eq('status', 'LULUS')
      .maybeSingle();
    if (linkedStudent) return linkedStudent;
  }

  return null;
}

/**
 * GET /api/layanan/alumni/documents
 * Mengambil status izin akses & daftar dokumen kelulusan (SKL, Ijazah, Transkrip Nilai)
 * milik alumni yang sedang login di Portal Peran Alumni.
 */
export async function GET() {
  const guard = await requireApiRoles(PERMISSIONS.ALUMNI_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      ok: true,
      linked: false,
      canAccess: false,
      student: null,
      documents: [],
    });
  }

  try {
    const supabase = createSupabaseAdminClient();
    const student = await resolveLoggedInAlumniStudent(supabase, guard.session.userId);

    if (!student) {
      return NextResponse.json({
        ok: true,
        linked: false,
        canAccess: false,
        student: null,
        documents: [],
      });
    }

    const canAccess = Boolean(student.can_access_graduation_docs);
    if (!canAccess) {
      return NextResponse.json({
        ok: true,
        linked: true,
        canAccess: false,
        student: {
          id: student.id,
          full_name: student.full_name,
          nis: student.nis,
          nisn: student.nisn,
          graduation_year: student.graduation_year,
        },
        documents: [],
      });
    }

    const { data: docs, error } = await supabase
      .from('student_documents')
      .select('id, document_type, document_title, document_number, file_name, mime_type, file_size, updated_at')
      .eq('student_id', student.id)
      .in('document_type', [...ALUMNI_GRADUATION_DOC_TYPES])
      .order('updated_at', { ascending: false });

    if (error) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    const formatted = (docs || []).map((d) => ({
      id: d.id,
      document_type: d.document_type as AlumniGraduationDocType,
      document_title:
        d.document_title ||
        ALUMNI_GRADUATION_DOC_LABELS[d.document_type as AlumniGraduationDocType] ||
        d.document_type,
      document_number: d.document_number ?? null,
      file_name: d.file_name,
      mime_type: d.mime_type ?? null,
      file_size: d.file_size ?? null,
      updated_at: d.updated_at,
    }));

    return NextResponse.json({
      ok: true,
      linked: true,
      canAccess: true,
      student: {
        id: student.id,
        full_name: student.full_name,
        nis: student.nis,
        nisn: student.nisn,
        graduation_year: student.graduation_year,
      },
      documents: formatted,
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memuat dokumen kelulusan alumni.') },
      { status: 500 }
    );
  }
}
