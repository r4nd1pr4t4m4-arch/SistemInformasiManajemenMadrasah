import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { isR2Configured, uploadBufferToR2 } from '@/lib/storage/r2';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';
import { sanitizeApiError } from '@/lib/security/api-error';
import {
  ALUMNI_ALLOWED_MIME_TYPES,
  ALUMNI_DOC_MANAGER_ROLES,
  ALUMNI_GRADUATION_DOC_LABELS,
  ALUMNI_GRADUATION_DOC_TYPES,
  ALUMNI_MAX_DOC_SIZE_BYTES,
  isAlumniGraduationDocType,
} from '@/lib/alumni/graduation-documents';

async function uploadGraduationDocToStorage(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  file: File,
  keyPrefix: string
): Promise<{ fileUrl: string; objectKey: string | null }> {
  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const mimeToExt: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  };
  const safeExt = mimeToExt[file.type] || 'bin';
  const fileName = `${keyPrefix}-${Date.now()}.${safeExt}`;

  if (isR2Configured()) {
    const uploaded = await uploadBufferToR2({
      folder: 'student-documents',
      fileName,
      contentType: file.type,
      body: buffer,
    });
    return { fileUrl: uploaded.publicUrl, objectKey: uploaded.objectKey };
  }

  const bucketName = 'student-documents';
  const { data: buckets } = await supabase.storage.listBuckets();
  if (!buckets?.some((b) => b.name === bucketName)) {
    await supabase.storage.createBucket(bucketName, { public: true });
  }

  const objectKey = `alumni-graduation/${fileName}`;
  const { error } = await supabase.storage
    .from(bucketName)
    .upload(objectKey, buffer, {
      contentType: file.type,
      upsert: true,
    });
  if (error) {
    throw new Error(error.message || 'Gagal mengunggah dokumen ke penyimpanan.');
  }

  const { data: pub } = supabase.storage.from(bucketName).getPublicUrl(objectKey);
  return { fileUrl: pub.publicUrl, objectKey };
}

/**
 * GET /api/sdm/alumni/documents?studentId=<uuid>
 * Mengambil dokumen kelulusan (SKL, IJAZAH, TRANSKRIP_NILAI) dan status izin akses alumni.
 */
export async function GET(request: NextRequest) {
  const guard = await requireApiRoles([...ALUMNI_DOC_MANAGER_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  const studentId = request.nextUrl.searchParams.get('studentId')?.trim() || '';
  if (!UUID_REGEX.test(studentId)) {
    return NextResponse.json({ error: 'ID alumni tidak valid.' }, { status: 400 });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const supabase = createSupabaseAdminClient();
  const [{ data: student, error: studentErr }, { data: docs, error: docsErr }] = await Promise.all([
    supabase
      .from('students')
      .select('id, full_name, nis, nisn, graduation_year, birth_date, mother_name, status, can_access_graduation_docs')
      .eq('id', studentId)
      .maybeSingle(),
    supabase
      .from('student_documents')
      .select('id, student_id, document_type, document_title, document_number, file_name, mime_type, file_size, verification_status, created_at, updated_at')
      .eq('student_id', studentId)
      .in('document_type', [...ALUMNI_GRADUATION_DOC_TYPES])
      .order('updated_at', { ascending: false }),
  ]);

  if (studentErr) {
    return NextResponse.json({ error: sanitizeApiError(studentErr) }, { status: 500 });
  }
  if (!student || student.status !== 'LULUS') {
    return NextResponse.json({ error: 'Data alumni (status LULUS) tidak ditemukan.' }, { status: 404 });
  }
  if (docsErr) {
    return NextResponse.json({ error: sanitizeApiError(docsErr) }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    student: {
      id: student.id,
      full_name: student.full_name,
      nis: student.nis,
      nisn: student.nisn,
      graduation_year: student.graduation_year,
      birth_date: student.birth_date,
      mother_name: student.mother_name,
      can_access_graduation_docs: Boolean(student.can_access_graduation_docs),
    },
    documents: docs || [],
  });
}

/**
 * POST /api/sdm/alumni/documents (multipart/form-data)
 * Unggah atau ganti dokumen kelulusan alumni (SKL, IJAZAH, TRANSKRIP_NILAI).
 */
export async function POST(request: NextRequest) {
  const guard = await requireApiRoles([...ALUMNI_DOC_MANAGER_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const studentId = String(formData.get('student_id') || '').trim();
    const documentType = String(formData.get('document_type') || '').trim().toUpperCase();
    const documentNumber = String(formData.get('document_number') || '').trim() || null;

    if (!UUID_REGEX.test(studentId)) {
      return NextResponse.json({ error: 'ID alumni tidak valid.' }, { status: 400 });
    }
    if (!isAlumniGraduationDocType(documentType)) {
      return NextResponse.json(
        { error: 'Jenis dokumen harus SKL, IJAZAH, atau TRANSKRIP_NILAI.' },
        { status: 400 }
      );
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'File dokumen wajib dipilih.' }, { status: 400 });
    }
    if (!ALUMNI_ALLOWED_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Format file harus PDF, JPG, PNG, atau WEBP.' },
        { status: 400 }
      );
    }
    if (file.size > ALUMNI_MAX_DOC_SIZE_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran file maksimal 5 MB.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data: student } = await supabase
      .from('students')
      .select('id, status')
      .eq('id', studentId)
      .maybeSingle();

    if (!student || student.status !== 'LULUS') {
      return NextResponse.json(
        { error: 'Dokumen kelulusan hanya dapat diunggah untuk data alumni berstatus LULUS.' },
        { status: 404 }
      );
    }

    const { fileUrl, objectKey } = await uploadGraduationDocToStorage(
      supabase,
      file,
      `alumni-${documentType.toLowerCase()}-${studentId.slice(0, 8)}`
    );

    const payload = {
      student_id: studentId,
      document_type: documentType,
      document_title: ALUMNI_GRADUATION_DOC_LABELS[documentType],
      document_number: documentNumber,
      file_name: file.name,
      file_url: fileUrl,
      object_key: objectKey,
      mime_type: file.type,
      file_size: file.size,
      verification_status: 'TERVERIFIKASI',
      uploaded_by: guard.session.userId,
      updated_at: new Date().toISOString(),
    };

    const { data: existing } = await supabase
      .from('student_documents')
      .select('id')
      .eq('student_id', studentId)
      .eq('document_type', documentType)
      .maybeSingle();

    const query = existing?.id
      ? supabase
          .from('student_documents')
          .update(payload)
          .eq('id', existing.id)
          .select('id, student_id, document_type, document_title, document_number, file_name, mime_type, file_size, verification_status, created_at, updated_at')
          .single()
      : supabase
          .from('student_documents')
          .insert(payload)
          .select('id, student_id, document_type, document_title, document_number, file_name, mime_type, file_size, verification_status, created_at, updated_at')
          .single();

    const { data: saved, error: saveErr } = await query;
    if (saveErr) {
      return NextResponse.json({ error: sanitizeApiError(saveErr) }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      document: saved,
      message: `${ALUMNI_GRADUATION_DOC_LABELS[documentType]} berhasil diunggah.`,
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal mengunggah dokumen kelulusan alumni.') },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/sdm/alumni/documents?id=<docId>
 * Menghapus dokumen kelulusan alumni (SKL, IJAZAH, atau TRANSKRIP_NILAI).
 */
export async function DELETE(request: NextRequest) {
  const guard = await requireApiRoles([...ALUMNI_DOC_MANAGER_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  const docId = request.nextUrl.searchParams.get('id')?.trim() || '';
  if (!UUID_REGEX.test(docId)) {
    return NextResponse.json({ error: 'ID dokumen tidak valid.' }, { status: 400 });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const supabase = createSupabaseAdminClient();
  const { data: doc } = await supabase
    .from('student_documents')
    .select('id, document_type')
    .eq('id', docId)
    .maybeSingle();

  if (!doc || !isAlumniGraduationDocType(String(doc.document_type || ''))) {
    return NextResponse.json({ error: 'Dokumen kelulusan alumni tidak ditemukan.' }, { status: 404 });
  }

  const { error } = await supabase.from('student_documents').delete().eq('id', docId);
  if (error) {
    return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }

  return NextResponse.json({ ok: true, message: 'Dokumen kelulusan berhasil dihapus.' });
}
