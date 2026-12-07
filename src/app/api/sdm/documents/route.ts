import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { isR2Configured, uploadBufferToR2 } from '@/lib/storage/r2';
import {
  SHARED_SELF_DOC_TYPES,
  syncGuardianDocToStudent,
  syncPersonalSdmDocAcrossRoles,
  syncStudentDocToGuardians,
} from '@/lib/sdm/sync';
import { sanitizeApiError } from '@/lib/security/api-error';
import { markDocumentReviewAsRevised } from '@/lib/sdm/biodata-reviews';
import {
  ALUMNI_DOC_MANAGER_ROLES,
  isAlumniGraduationDocType,
} from '@/lib/alumni/graduation-documents';
import { UUID_REGEX, enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' };
const VALID_ENTITY_TYPES = new Set(['GTK', 'ORANG_TUA', 'SISWA', 'ALUMNI']);
const DOC_TYPE_REGEX = /^[A-Z0-9_]{1,64}$/;

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

function matchesExpectedMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.byteLength < 12) return false;
  switch (mimeType) {
    case 'application/pdf':
      return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
    case 'image/jpeg':
    case 'image/jpg':
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    case 'image/png':
      return (
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
      );
    case 'image/webp':
      return (
        buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buffer.subarray(8, 12).toString('ascii') === 'WEBP'
      );
    default:
      return false;
  }
}

async function resolveOwnerProfileIdOfSdmEntity(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  entityType: string,
  entityId: string
): Promise<string | null> {
  if (entityType === 'GTK') {
    const { data } = await supabase
      .from('teachers_staff')
      .select('profile_id')
      .eq('id', entityId)
      .maybeSingle();
    return (data?.profile_id as string | null) || null;
  }
  if (entityType === 'ORANG_TUA') {
    const { data } = await supabase
      .from('student_guardians')
      .select('profile_id')
      .eq('id', entityId)
      .maybeSingle();
    return (data?.profile_id as string | null) || null;
  }
  return null;
}

async function isSelfOwnerOfSdmEntity(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  userId: string,
  entityType: string,
  entityId: string
): Promise<boolean> {
  if (entityType === 'GTK') {
    const { data } = await supabase
      .from('teachers_staff')
      .select('id')
      .eq('id', entityId)
      .eq('profile_id', userId)
      .maybeSingle();
    return Boolean(data);
  }
  if (entityType === 'ORANG_TUA') {
    const { data } = await supabase
      .from('student_guardians')
      .select('id')
      .eq('id', entityId)
      .eq('profile_id', userId)
      .eq('is_active', true)
      .maybeSingle();
    return Boolean(data);
  }
  return false;
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

async function uploadFileToStorage(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  buffer: Buffer,
  contentType: string,
  keyPrefix: string
): Promise<{ fileUrl: string; objectKey: string | null }> {
  const safeExt = MIME_TO_EXT[contentType] || 'bin';
  const fileName = `${keyPrefix}-${Date.now()}.${safeExt}`;

  if (isR2Configured()) {
    const uploaded = await uploadBufferToR2({
      folder: 'student-documents',
      fileName,
      contentType,
      body: buffer,
    });
    return { fileUrl: uploaded.publicUrl, objectKey: uploaded.objectKey };
  }

  const bucketName = 'student-documents';
  const { data: buckets } = await supabase.storage.listBuckets();
  if (!buckets?.some((b) => b.name === bucketName)) {
    await supabase.storage.createBucket(bucketName, { public: true });
  }

  const objectKey = `sdm/${fileName}`;
  const { error: uploadErr } = await supabase.storage
    .from(bucketName)
    .upload(objectKey, buffer, { contentType, upsert: true });

  if (!uploadErr) {
    const { data: pub } = supabase.storage.from(bucketName).getPublicUrl(objectKey);
    return { fileUrl: pub.publicUrl, objectKey };
  }

  if (buffer.byteLength <= 1.5 * 1024 * 1024) {
    const base64 = buffer.toString('base64');
    return { fileUrl: `data:${contentType};base64,${base64}`, objectKey: null };
  }

  throw new Error('Gagal mengunggah file ke penyimpanan.');
}

export async function POST(request: NextRequest) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const rateLimitResponse = await enforceProxyRateLimit(request, 'sdm-doc-upload', {
    ttlSeconds: 60,
    maxRequests: 25,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Supabase belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const entityType = String(formData.get('entity_type') || '').trim().toUpperCase();
    const entityId = String(formData.get('entity_id') || '').trim();
    const documentType = String(formData.get('document_type') || 'LAINNYA').trim().toUpperCase();
    const rawTitle = String(formData.get('document_title') || '').trim();
    const rawNumber = String(formData.get('document_number') || '').trim();
    const documentTitle = rawTitle ? rawTitle.slice(0, 160) : null;
    const documentNumber = rawNumber ? rawNumber.slice(0, 100) : null;

    if (!VALID_ENTITY_TYPES.has(entityType) || !UUID_REGEX.test(entityId)) {
      return NextResponse.json(
        { error: 'Target entitas dokumen tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (!DOC_TYPE_REGEX.test(documentType)) {
      return NextResponse.json(
        { error: 'Jenis dokumen tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (isAlumniGraduationDocType(documentType)) {
      if (!hasAnyRole(session, [...ALUMNI_DOC_MANAGER_ROLES])) {
        return NextResponse.json(
          {
            error:
              'Hanya Superadmin, Operator, Kepala TU, dan Staf TU yang berwenang mengunggah dokumen kelulusan alumni.',
          },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    }

    const supabase = createSupabaseAdminClient();
    const canManageSdm = hasAnyRole(session, PERMISSIONS.SDM_MANAGE);
    if (!canManageSdm) {
      const hasScopeRole =
        (entityType === 'GTK' && hasAnyRole(session, PERMISSIONS.GTK_BIODATA_VIEW)) ||
        (entityType === 'ORANG_TUA' && hasAnyRole(session, PERMISSIONS.ORTU_BIODATA_VIEW));
      const isOwner = hasScopeRole
        ? await isSelfOwnerOfSdmEntity(supabase, session.userId, entityType, entityId)
        : false;
      if (!isOwner) {
        return NextResponse.json(
          { error: 'Anda tidak memiliki izin untuk mengunggah dokumen ini.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    }

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: 'File dokumen wajib dipilih.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return NextResponse.json(
        { error: 'Format file harus JPG, PNG, WEBP, atau PDF.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (file.size <= 0) {
      return NextResponse.json(
        { error: 'File dokumen tidak boleh kosong.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran file maksimal 5 MB.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (!matchesExpectedMagicBytes(buffer, file.type)) {
      return NextResponse.json(
        { error: 'Isi file tidak sesuai dengan format JPG, PNG, WEBP, atau PDF yang dipilih.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const safeOriginalFileName =
      file.name.replace(/[\r\n\0]/g, '').trim().slice(0, 200) || `dokumen.${MIME_TO_EXT[file.type] || 'bin'}`;

    const { fileUrl, objectKey } = await uploadFileToStorage(
      supabase,
      buffer,
      file.type,
      `${entityType.toLowerCase()}-${documentType.toLowerCase()}-${entityId.slice(0, 8)}`
    );

    if (entityType === 'SISWA' || entityType === 'ALUMNI') {
      const payload = {
        student_id: entityId,
        document_type: documentType,
        document_title: documentTitle,
        document_number: documentNumber,
        file_name: safeOriginalFileName,
        file_url: fileUrl,
        object_key: objectKey,
        mime_type: file.type,
        file_size: file.size,
        verification_status: 'TERVERIFIKASI',
        uploaded_by: session.userId,
        updated_at: new Date().toISOString(),
      };

      if (documentType !== 'LAINNYA') {
        const { data: existingDoc } = await supabase
          .from('student_documents')
          .select('id')
          .eq('student_id', entityId)
          .eq('document_type', documentType)
          .maybeSingle();

        if (existingDoc) {
          const { data, error } = await supabase
            .from('student_documents')
            .update(payload)
            .eq('id', existingDoc.id)
            .select('*')
            .single();
          if (error) {
            return NextResponse.json(
              { error: sanitizeApiError(error) },
              { status: 500, headers: NO_STORE_HEADERS }
            );
          }
          await syncStudentDocToGuardians(supabase, {
            studentId: entityId,
            documentType,
            documentTitle,
            documentNumber,
            fileName: safeOriginalFileName,
            fileUrl,
            objectKey,
            mimeType: file.type,
            fileSize: file.size,
            uploadedBy: session.userId,
          });
          return NextResponse.json({ document: data }, { headers: NO_STORE_HEADERS });
        }
      }

      const { data, error } = await supabase
        .from('student_documents')
        .insert(payload)
        .select('*')
        .single();
      if (error) {
        return NextResponse.json(
          { error: sanitizeApiError(error) },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }
      await syncStudentDocToGuardians(supabase, {
        studentId: entityId,
        documentType,
        documentTitle,
        documentNumber,
        fileName: safeOriginalFileName,
        fileUrl,
        objectKey,
        mimeType: file.type,
        fileSize: file.size,
        uploadedBy: session.userId,
      });
      return NextResponse.json({ document: data }, { status: 201, headers: NO_STORE_HEADERS });
    }

    const isSharedSelfDoc = SHARED_SELF_DOC_TYPES.includes(documentType as 'KTP' | 'KK');
    let savedDoc: Record<string, unknown> | null = null;

    if (isSharedSelfDoc && (entityType === 'GTK' || entityType === 'ORANG_TUA')) {
      const { data: existingSdm } = await supabase
        .from('sdm_documents')
        .select('id')
        .eq('entity_type', entityType)
        .eq('entity_id', entityId)
        .eq('document_type', documentType)
        .maybeSingle();

      const sdmPayload = {
        entity_type: entityType,
        entity_id: entityId,
        document_type: documentType,
        document_title: documentTitle,
        document_number: documentNumber,
        file_name: safeOriginalFileName,
        file_url: fileUrl,
        object_key: objectKey,
        mime_type: file.type,
        file_size: file.size,
        uploaded_by: session.userId,
        updated_at: new Date().toISOString(),
      };

      if (existingSdm) {
        const { data, error } = await supabase
          .from('sdm_documents')
          .update(sdmPayload)
          .eq('id', existingSdm.id)
          .select('*')
          .single();
        if (error) {
          return NextResponse.json(
            { error: sanitizeApiError(error) },
            { status: 500, headers: NO_STORE_HEADERS }
          );
        }
        savedDoc = data;
      } else {
        const { data, error } = await supabase
          .from('sdm_documents')
          .insert(sdmPayload)
          .select('*')
          .single();
        if (error) {
          return NextResponse.json(
            { error: sanitizeApiError(error) },
            { status: 500, headers: NO_STORE_HEADERS }
          );
        }
        savedDoc = data;
      }
    } else {
      const { data, error } = await supabase
        .from('sdm_documents')
        .insert({
          entity_type: entityType,
          entity_id: entityId,
          document_type: documentType,
          document_title: documentTitle,
          document_number: documentNumber,
          file_name: safeOriginalFileName,
          file_url: fileUrl,
          object_key: objectKey,
          mime_type: file.type,
          file_size: file.size,
          uploaded_by: session.userId,
        })
        .select('*')
        .single();

      if (error) {
        return NextResponse.json(
          { error: sanitizeApiError(error) },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }
      savedDoc = data;
    }

    if (entityType === 'GTK' || entityType === 'ORANG_TUA') {
      await markDocumentReviewAsRevised(supabase, entityType, entityId, documentType);
    }

    if (entityType === 'ORANG_TUA') {
      await syncGuardianDocToStudent(supabase, {
        guardianId: entityId,
        documentType,
        documentTitle,
        documentNumber,
        fileName: safeOriginalFileName,
        fileUrl,
        objectKey,
        mimeType: file.type,
        fileSize: file.size,
        uploadedBy: session.userId,
      });
    }

    if (isSharedSelfDoc && (entityType === 'GTK' || entityType === 'ORANG_TUA')) {
      const ownerProfileId = await resolveOwnerProfileIdOfSdmEntity(supabase, entityType, entityId);
      if (ownerProfileId) {
        await syncPersonalSdmDocAcrossRoles(supabase, {
          profileId: ownerProfileId,
          sourceEntityType: entityType,
          sourceEntityId: entityId,
          documentType,
          documentTitle,
          documentNumber,
          fileName: safeOriginalFileName,
          fileUrl,
          objectKey,
          mimeType: file.type,
          fileSize: file.size,
          uploadedBy: session.userId,
        });
      }
    }
    return NextResponse.json({ document: savedDoc }, { status: 201, headers: NO_STORE_HEADERS });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal mengunggah dokumen SDM.') },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.SDM_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Supabase belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const VerifySchema = z.object({
    id: z.string().uuid(),
    verification_status: z.enum(['MENUNGGU', 'TERVERIFIKASI', 'DITOLAK']),
    verification_notes: z.string().max(500).optional().nullable(),
  });

  try {
    const body = await request.json();
    const parsed = VerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Data verifikasi dokumen tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .from('student_documents')
      .update({
        verification_status: parsed.data.verification_status,
        verification_notes: parsed.data.verification_notes ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', parsed.data.id)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json(
        { error: sanitizeApiError(error) },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json({ document: data }, { headers: NO_STORE_HEADERS });
  } catch {
    return NextResponse.json(
      { error: 'Gagal memperbarui verifikasi dokumen.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const rateLimitResponse = await enforceProxyRateLimit(request, 'sdm-doc-delete', {
    ttlSeconds: 60,
    maxRequests: 30,
    lockoutMs: 60_000,
  });
  if (rateLimitResponse) return rateLimitResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Supabase belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const entityType = (request.nextUrl.searchParams.get('entity_type') || '').trim().toUpperCase();
  const id = (request.nextUrl.searchParams.get('id') || '').trim();
  if (!VALID_ENTITY_TYPES.has(entityType) || !UUID_REGEX.test(id)) {
    return NextResponse.json(
      { error: 'Parameter entity_type atau id dokumen tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const table =
    entityType === 'SISWA' || entityType === 'ALUMNI' ? 'student_documents' : 'sdm_documents';

  const supabase = createSupabaseAdminClient();
  const canManageSdm = hasAnyRole(session, PERMISSIONS.SDM_MANAGE);

  if (!canManageSdm) {
    if (table !== 'sdm_documents') {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin untuk menghapus dokumen ini.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    const { data: docRow } = await supabase
      .from('sdm_documents')
      .select('id, entity_type, entity_id')
      .eq('id', id)
      .maybeSingle();

    const rowEntityType = String(docRow?.entity_type || '').toUpperCase();
    const hasScopeRole =
      (rowEntityType === 'GTK' && hasAnyRole(session, PERMISSIONS.GTK_BIODATA_VIEW)) ||
      (rowEntityType === 'ORANG_TUA' && hasAnyRole(session, PERMISSIONS.ORTU_BIODATA_VIEW));

    if (
      !docRow ||
      rowEntityType !== entityType ||
      !hasScopeRole ||
      !(await isSelfOwnerOfSdmEntity(
        supabase,
        session.userId,
        rowEntityType,
        String(docRow.entity_id || '')
      ))
    ) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin untuk menghapus dokumen ini.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
  }

  const targetSelect =
    table === 'sdm_documents'
      ? 'id, file_url, object_key, entity_type, entity_id, document_type'
      : 'id, file_url, object_key, document_type';
  const { data: targetRow } = await supabase
    .from(table)
    .select(targetSelect)
    .eq('id', id)
    .maybeSingle();
  const target = targetRow as Record<string, unknown> | null;

  if (
    target &&
    isAlumniGraduationDocType(String(target.document_type || '')) &&
    !hasAnyRole(session, [...ALUMNI_DOC_MANAGER_ROLES])
  ) {
    return NextResponse.json(
      {
        error:
          'Hanya Superadmin, Operator, Kepala TU, dan Staf TU yang berwenang menghapus dokumen kelulusan alumni.',
      },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const { error } = await supabase.from(table).delete().eq('id', id);
  if (error) {
    return NextResponse.json(
      { error: sanitizeApiError(error) },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  // Hapus salinan dokumen bersama (KTP / KK) milik profile_id yang sama
  if (
    table === 'sdm_documents' &&
    target &&
    SHARED_SELF_DOC_TYPES.includes(String(target.document_type || '') as 'KTP' | 'KK') &&
    (target.entity_type === 'GTK' || target.entity_type === 'ORANG_TUA')
  ) {
    const ownerProfileId = await resolveOwnerProfileIdOfSdmEntity(
      supabase,
      String(target.entity_type),
      String(target.entity_id)
    );
    if (ownerProfileId) {
      const [{ data: teacher }, { data: guardians }] = await Promise.all([
        supabase
          .from('teachers_staff')
          .select('id')
          .eq('profile_id', ownerProfileId)
          .maybeSingle(),
        supabase
          .from('student_guardians')
          .select('id')
          .eq('profile_id', ownerProfileId)
          .eq('is_active', true),
      ]);
      const siblingIds = [
        ...(teacher?.id ? [teacher.id as string] : []),
        ...(guardians || []).map((g) => g.id as string),
      ].filter((sid) => sid !== String(target.entity_id));

      if (siblingIds.length > 0 && target.file_url) {
        await supabase
          .from('sdm_documents')
          .delete()
          .in('entity_id', siblingIds)
          .eq('document_type', String(target.document_type))
          .eq('file_url', String(target.file_url));
      }
    }
  }

  if (target?.object_key) {
    const objectKey = String(target.object_key);
    const [{ count: sdmRefCount }, { count: studentRefCount }] = await Promise.all([
      supabase
        .from('sdm_documents')
        .select('id', { count: 'exact', head: true })
        .eq('object_key', objectKey),
      supabase
        .from('student_documents')
        .select('id', { count: 'exact', head: true })
        .eq('object_key', objectKey),
    ]);
    if ((sdmRefCount || 0) === 0 && (studentRefCount || 0) === 0 && !isR2Configured()) {
      await supabase.storage.from('student-documents').remove([objectKey]);
    }
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
