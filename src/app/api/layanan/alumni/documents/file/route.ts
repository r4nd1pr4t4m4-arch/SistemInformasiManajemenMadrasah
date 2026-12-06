import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import {
  UUID_REGEX,
  enforceProxyRateLimit,
  proxyStoredFile,
} from '@/lib/storage/safe-file-proxy';
import {
  ALUMNI_DOC_MANAGER_ROLES,
  isAlumniGraduationDocType,
} from '@/lib/alumni/graduation-documents';

/**
 * GET /api/layanan/alumni/documents/file?id=<docId>&download=1
 * Proxy aman untuk melihat (preview) atau mengunduh dokumen kelulusan alumni
 * oleh alumni yang login (wajib `can_access_graduation_docs = true`) atau Admin/TU pengelola.
 */
export async function GET(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.ALUMNI_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  const rateLimitResponse = await enforceProxyRateLimit(request, 'alumni-portal-doc-file', {
    ttlSeconds: 60,
    maxRequests: 90,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  const docId = request.nextUrl.searchParams.get('id')?.trim() || '';
  const forceDownload = request.nextUrl.searchParams.get('download') === '1';
  if (!UUID_REGEX.test(docId)) {
    return NextResponse.json({ error: 'ID dokumen tidak valid.' }, { status: 400 });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi.' }, { status: 503 });
  }

  const supabase = createSupabaseAdminClient();
  const session = guard.session;

  try {
    const { data: doc } = await supabase
      .from('student_documents')
      .select('id, student_id, document_type, file_url, object_key, file_name, mime_type')
      .eq('id', docId)
      .maybeSingle();

    if (!doc?.file_url || !isAlumniGraduationDocType(String(doc.document_type || ''))) {
      return NextResponse.json({ error: 'Dokumen kelulusan tidak ditemukan.' }, { status: 404 });
    }

    const isDocManager = hasAnyRole(session, [...ALUMNI_DOC_MANAGER_ROLES]);

    if (!isDocManager) {
      const { data: student } = await supabase
        .from('students')
        .select('id, profile_id, status, can_access_graduation_docs')
        .eq('id', doc.student_id)
        .maybeSingle();

      if (!student || student.status !== 'LULUS') {
        return NextResponse.json({ error: 'Data alumni tidak ditemukan.' }, { status: 404 });
      }

      let isOwner = student.profile_id === session.userId;
      if (!isOwner) {
        const { data: claimed } = await supabase
          .from('alumni_tracers')
          .select('id')
          .eq('claimed_by_user_id', session.userId)
          .eq('student_id', student.id)
          .limit(1)
          .maybeSingle();
        if (claimed) isOwner = true;
      }

      if (!isOwner) {
        return NextResponse.json(
          { error: 'Anda tidak memiliki izin mengakses dokumen kelulusan ini.' },
          { status: 403 }
        );
      }

      if (!student.can_access_graduation_docs) {
        return NextResponse.json(
          {
            error:
              'Akses lihat & unduh dokumen kelulusan Anda belum dibuka oleh Tata Usaha/Admin.',
          },
          { status: 403 }
        );
      }
    }

    return await proxyStoredFile({
      rawUrl: doc.file_url,
      objectKey: doc.object_key,
      fileName: doc.file_name,
      mimeType: doc.mime_type,
      fallbackBase: `Dokumen_${doc.document_type}`,
      allowedPrefixes: ['student-documents/', 'alumni-graduation/', 'ppdb/'],
      cacheControl: 'private, no-store',
      forceDownload,
    });
  } catch {
    return NextResponse.json(
      { error: 'Gagal memuat berkas dokumen kelulusan.' },
      { status: 500 }
    );
  }
}
