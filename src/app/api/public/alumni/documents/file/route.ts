import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  UUID_REGEX,
  enforceProxyRateLimit,
  proxyStoredFile,
} from '@/lib/storage/safe-file-proxy';
import {
  isAlumniGraduationDocType,
  verifyAlumniPublicDocToken,
} from '@/lib/alumni/graduation-documents';

/**
 * GET /api/public/alumni/documents/file?id=<docId>&token=<hmac>&download=1
 * Proxy aman untuk melihat / mengunduh dokumen kelulusan alumni dari halaman publik `/alumni`
 * menggunakan token HMAC sementara (15 menit) sekaligus re-verifikasi status izin di DB.
 */
export async function GET(request: NextRequest) {
  const rateLimitResponse = await enforceProxyRateLimit(request, 'public-alumni-doc-file', {
    ttlSeconds: 60,
    maxRequests: 60,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  const docId = request.nextUrl.searchParams.get('id')?.trim() || '';
  const token = request.nextUrl.searchParams.get('token')?.trim() || '';
  const forceDownload = request.nextUrl.searchParams.get('download') === '1';

  if (!UUID_REGEX.test(docId)) {
    return NextResponse.json({ error: 'ID dokumen tidak valid.' }, { status: 400 });
  }

  const verifiedToken = verifyAlumniPublicDocToken(token);
  if (!verifiedToken) {
    return NextResponse.json(
      { error: 'Sesi verifikasi dokumen sudah berakhir atau tidak valid. Silakan verifikasi ulang.' },
      { status: 401 }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Layanan belum tersedia.' }, { status: 503 });
  }

  const supabase = createSupabaseAdminClient();

  try {
    const [{ data: student }, { data: doc }] = await Promise.all([
      supabase
        .from('students')
        .select('id, status, can_access_graduation_docs')
        .eq('id', verifiedToken.studentId)
        .maybeSingle(),
      supabase
        .from('student_documents')
        .select('id, student_id, document_type, file_url, object_key, file_name, mime_type')
        .eq('id', docId)
        .eq('student_id', verifiedToken.studentId)
        .maybeSingle(),
    ]);

    if (!student || student.status !== 'LULUS' || !student.can_access_graduation_docs) {
      return NextResponse.json(
        { error: 'Akses dokumen kelulusan Anda tidak aktif atau telah dikunci oleh Tata Usaha.' },
        { status: 403 }
      );
    }

    if (!doc?.file_url || !isAlumniGraduationDocType(String(doc.document_type || ''))) {
      return NextResponse.json({ error: 'Dokumen kelulusan tidak ditemukan.' }, { status: 404 });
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
