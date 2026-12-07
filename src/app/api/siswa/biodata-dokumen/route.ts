import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import type { AuthenticatedSession } from '@/lib/auth/session';
import type { AppRole } from '@/types/database';
import { isR2Configured } from '@/lib/storage/r2-config';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';
import {
  escapeLikePattern,
  syncBasicProfileFields,
  syncStudentDocToGuardians,
  syncStudentToGuardians,
} from '@/lib/sdm/sync';
import { nikSchema, kkSchema, phoneSchema } from '@/lib/validation/identity';
import { sanitizeApiError } from '@/lib/security/api-error';
import {
  fetchActiveBiodataReviews,
  markChangedFieldsAsRevised,
  markDocumentReviewAsRevised,
  type BiodataReviewRecord,
} from '@/lib/sdm/biodata-reviews';

const STAFF_ROLES: AppRole[] = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'KEPALA_TU',
  'STAF_TU',
  'WAKA_KESISWAAN',
];

async function getAllowedStudentIdsForScopedRole(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  session: AuthenticatedSession
): Promise<string[] | null> {
  if (session.roles.some((r) => STAFF_ROLES.includes(r))) {
    return null; // full access
  }

  const allowedIds = new Set<string>();
  const ta = session.teacherAssignments;
  if (ta?.guruWaliStudentIds?.length) {
    ta.guruWaliStudentIds.forEach((id) => allowedIds.add(id));
  }
  if (ta?.homeroomClassroomIds?.length) {
    const { data: homeroomEnr } = await supabase
      .from('student_enrollments')
      .select('student_id')
      .in('classroom_id', ta.homeroomClassroomIds);
    (homeroomEnr || []).forEach((r) => allowedIds.add(r.student_id));
  }
  if (session.roles.includes('ORANG_TUA')) {
    const { data: guardRows } = await supabase
      .from('student_guardians')
      .select('student_id')
      .eq('profile_id', session.userId)
      .eq('is_active', true);
    (guardRows || []).forEach((g) => allowedIds.add(g.student_id));
  }

  return allowedIds.size > 0 ? Array.from(allowedIds) : [];
}

const DOCUMENT_TYPES = [
  'KK',
  'AKTA_KELAHIRAN',
  'IJAZAH_MI_SD',
  'IJAZAH_RA_TK',
  'KTP_AYAH',
  'KTP_IBU',
  'KTP_WALI',
  'KIP',
  'BPJS_KIS',
  'KKS',
  'PKH',
  'LAINNYA',
] as const;

const BiodataSchema = z
  .object({
    student_id: z.string().uuid().optional().nullable(),
    full_name: z.string().trim().min(2, 'Nama lengkap siswa minimal 2 karakter.').max(150),
    nis: z.string().trim().max(40).optional().nullable(),
    nisn: z.string().trim().max(20).optional().nullable(),
    nik: nikSchema,
    kk_number: kkSchema,
    birth_certificate_number: z.string().trim().max(80).optional().nullable(),
    gender: z.enum(['L', 'P']).optional().nullable(),
    birth_place: z.string().trim().max(100).optional().nullable(),
    birth_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal lahir tidak valid (YYYY-MM-DD).')
      .optional()
      .nullable(),
    religion: z.string().trim().max(40).optional().nullable(),
    child_order: z.coerce
      .number()
      .int('Urutan anak harus berupa angka bulat.')
      .min(1, 'Urutan anak minimal 1.')
      .max(99, 'Urutan anak maksimal 99.')
      .optional()
      .nullable(),
    siblings_count: z.coerce
      .number()
      .int('Jumlah saudara harus berupa angka bulat.')
      .min(1, 'Jumlah saudara minimal 1 (termasuk diri sendiri).')
      .max(99, 'Jumlah saudara maksimal 99.')
      .optional()
      .nullable(),
    phone: phoneSchema,
    email: z.string().trim().max(150).optional().nullable(),
    address: z.string().trim().max(500).optional().nullable(),
    rt_rw: z.string().trim().max(20).optional().nullable(),
    village: z.string().trim().max(100).optional().nullable(),
    district: z.string().trim().max(100).optional().nullable(),
    city: z.string().trim().max(100).optional().nullable(),
    province: z.string().trim().max(100).optional().nullable(),
    postal_code: z
      .string()
      .regex(/^\d{5}$/, 'Kode pos harus terdiri dari tepat 5 digit angka.')
      .optional()
      .nullable(),
    previous_school: z.string().trim().max(150).optional().nullable(),
    previous_school_npsn: z
      .string()
      .regex(/^\d{8}$/, 'NPSN asal sekolah harus terdiri dari tepat 8 digit angka.')
      .optional()
      .nullable(),
    kip_number: z.string().trim().max(60).optional().nullable(),
    kis_number: z.string().trim().max(60).optional().nullable(),
    kks_number: z.string().trim().max(60).optional().nullable(),
    pkh_number: z.string().trim().max(60).optional().nullable(),
    father_name: z.string().trim().max(150).optional().nullable(),
    father_nik: nikSchema,
    father_job: z.string().trim().max(100).optional().nullable(),
    father_phone: phoneSchema,
    mother_name: z.string().trim().max(150).optional().nullable(),
    mother_nik: nikSchema,
    mother_job: z.string().trim().max(100).optional().nullable(),
    mother_phone: phoneSchema,
    guardian_name: z.string().trim().max(150).optional().nullable(),
    guardian_nik: nikSchema,
    guardian_job: z.string().trim().max(100).optional().nullable(),
    guardian_phone: phoneSchema,
  })
  .superRefine((val, ctx) => {
    const exact16Checks: Array<[keyof typeof val, string]> = [
      ['nik', 'NIK Siswa'],
      ['kk_number', 'Nomor Kartu Keluarga (KK)'],
      ['father_nik', 'NIK Ayah'],
      ['mother_nik', 'NIK Ibu'],
      ['guardian_nik', 'NIK Wali'],
    ];
    for (const [key, label] of exact16Checks) {
      const v = val[key];
      if (typeof v === 'string' && v.length > 0 && v.length !== 16) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${label} harus terdiri dari tepat 16 digit angka.`,
        });
      }
    }
    if (val.birth_date) {
      const todayIso = new Date().toISOString().slice(0, 10);
      if (val.birth_date > todayIso) {
        ctx.addIssue({
          code: 'custom',
          path: ['birth_date'],
          message: 'Tanggal lahir tidak boleh melebihi tanggal hari ini.',
        });
      }
    }
    if (
      typeof val.child_order === 'number' &&
      typeof val.siblings_count === 'number' &&
      val.child_order > val.siblings_count
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['child_order'],
        message: 'Urutan "Anak Ke-" tidak boleh lebih besar dari Jumlah Saudara.',
      });
    }
  });

const DocumentSaveSchema = z.object({
  student_id: z.string().uuid().optional().nullable(),
  document_type: z.enum(DOCUMENT_TYPES),
  document_title: z.string().trim().max(150, 'Judul dokumen maksimal 150 karakter.').optional().nullable(),
  document_number: z.string().trim().max(100, 'Nomor dokumen maksimal 100 karakter.').optional().nullable(),
  file_name: z.string().trim().min(1, 'Nama berkas wajib diisi.').max(255),
  file_url: z
    .string()
    .trim()
    .min(1, 'Tautan berkas wajib diisi.')
    .refine(
      (val) => /^https?:\/\//i.test(val) || val.startsWith('/') || val.startsWith('data:'),
      'Tautan berkas tidak valid.'
    ),
  object_key: z.string().trim().max(500).optional().nullable(),
  mime_type: z.string().trim().max(100).optional().nullable(),
  file_size: z.number().int().nonnegative().max(10 * 1024 * 1024).optional().nullable(),
});

function emptyToNull<T extends Record<string, unknown>>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = v === '' ? null : v;
  }
  return out as T;
}

function enrichStudentWithProfileAvatar<
  T extends { photo_url?: string | null; profile?: unknown }
>(row: T | null): T | null {
  if (!row) return null;
  const prof = Array.isArray(row.profile) ? row.profile[0] : row.profile;
  const avatarUrl = (prof as { avatar_url?: string | null } | null)?.avatar_url || null;
  return {
    ...row,
    photo_url: avatarUrl || row.photo_url || null,
  };
}

async function resolveTargetStudent(
  supabase: ReturnType<typeof createSupabaseAdminClient>,
  session: AuthenticatedSession,
  requestedStudentId?: string | null
) {
  const isStaff = session.roles.some((r) => STAFF_ROLES.includes(r));

  if (requestedStudentId && isStaff) {
    const { data } = await supabase
      .from('students')
      .select('*, profile:profiles(avatar_url)')
      .eq('id', requestedStudentId)
      .maybeSingle();
    return enrichStudentWithProfileAvatar(data);
  }

  const scopedStudentIds = await getAllowedStudentIdsForScopedRole(supabase, session);
  if (scopedStudentIds && scopedStudentIds.length > 0) {
    const targetId =
      requestedStudentId && scopedStudentIds.includes(requestedStudentId)
        ? requestedStudentId
        : scopedStudentIds[0];
    const { data } = await supabase
      .from('students')
      .select('*, profile:profiles(avatar_url)')
      .eq('id', targetId)
      .maybeSingle();
    if (data) return enrichStudentWithProfileAvatar(data);
  }

  const { data: byProfile } = await supabase
    .from('students')
    .select('*, profile:profiles(avatar_url)')
    .eq('profile_id', session.userId)
    .maybeSingle();
  if (byProfile) return enrichStudentWithProfileAvatar(byProfile);

  if (session.email) {
    const { data: byEmail } = await supabase
      .from('students')
      .select('*, profile:profiles(avatar_url)')
      .ilike('email', escapeLikePattern(session.email.trim()))
      .is('profile_id', null)
      .maybeSingle();
    if (byEmail) {
      await supabase
        .from('students')
        .update({ profile_id: session.userId, updated_at: new Date().toISOString() })
        .eq('id', byEmail.id);
      const { data: prof } = await supabase
        .from('profiles')
        .select('avatar_url')
        .eq('id', session.userId)
        .maybeSingle();
      return {
        ...byEmail,
        profile_id: session.userId,
        photo_url: prof?.avatar_url || byEmail.photo_url || null,
      };
    }
  }

  return null;
}

export async function GET(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.SISWA_BIODATA_VIEW);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const supabase = createSupabaseAdminClient();
  const requestedStudentId = request.nextUrl.searchParams.get('studentId');
  const session = guard.session;
  const isStaff = session.roles.some((r) => STAFF_ROLES.includes(r));
  const scopedStudentIds = await getAllowedStudentIdsForScopedRole(supabase, session);

  const student = await resolveTargetStudent(supabase, session, requestedStudentId);
  const canReview = session.roles.some((r) => PERMISSIONS.BIODATA_REVIEW_MANAGE.includes(r));

  let documents: unknown[] = [];
  let reviews: BiodataReviewRecord[] = [];
  if (student) {
    const [{ data: docs }, activeReviews] = await Promise.all([
      supabase
        .from('student_documents')
        .select('*')
        .eq('student_id', student.id)
        .order('created_at', { ascending: false }),
      fetchActiveBiodataReviews(supabase, 'SISWA', student.id),
    ]);
    documents = docs || [];
    reviews = activeReviews;
  }

  let studentsList: unknown[] = [];
  if (isStaff) {
    const { data: list } = await supabase
      .from('students')
      .select('id, full_name, nis, nisn, status')
      .order('full_name', { ascending: true });
    studentsList = list || [];
  } else if (scopedStudentIds && scopedStudentIds.length > 0) {
    const { data: list } = await supabase
      .from('students')
      .select('id, full_name, nis, nisn, status')
      .in('id', scopedStudentIds)
      .order('full_name', { ascending: true });
    studentsList = list || [];
  }

  return NextResponse.json({
    student,
    documents,
    reviews,
    canReview,
    isStaff: isStaff || Boolean(scopedStudentIds && scopedStudentIds.length > 0),
    isOfficialEditor: isStaff,
    studentsList,
    profile: {
      id: session.userId,
      full_name: session.fullName,
      email: session.email,
    },
  });
}

export async function PATCH(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.SISWA_BIODATA_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const raw = await request.json();
    const parsed = BiodataSchema.safeParse(emptyToNull(raw));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data biodata tidak valid.' },
        { status: 400 }
      );
    }

    const { student_id, ...rawFields } = parsed.data;
    const supabase = createSupabaseAdminClient();
    const session = guard.session;
    const isStaff = session.roles.some((r) => STAFF_ROLES.includes(r));
    const existing = await resolveTargetStudent(supabase, session, student_id);
    if (!isStaff && student_id && existing && existing.id !== student_id) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin mengubah biodata siswa lain.' },
        { status: 403 }
      );
    }

    const fields = isStaff
      ? rawFields
      : (() => {
          const allowed = { ...rawFields } as Record<string, unknown>;
          delete allowed.nis;
          delete allowed.nisn;
          delete allowed.phone;
          delete allowed.email;
          delete allowed.full_name;
          return allowed;
        })();

    if (existing) {
      const { data, error } = await supabase
        .from('students')
        .update({
          ...fields,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

      await Promise.all([
        isStaff && data.full_name
          ? syncBasicProfileFields(supabase, data.profile_id, {
              full_name: data.full_name,
              phone: data.phone,
            })
          : syncBasicProfileFields(supabase, data.profile_id, {
              phone: data.phone,
            }),
        syncStudentToGuardians(supabase, data.id, fields),
        markChangedFieldsAsRevised(
          supabase,
          'SISWA',
          data.id,
          existing as Record<string, unknown>,
          data as Record<string, unknown>
        ),
      ]);

      return NextResponse.json({ student: data });
    }

    if (!isStaff) {
      return NextResponse.json(
        {
          error:
            'Data siswa belum tertaut dengan akun Anda. Hubungi Admin/TU untuk menautkan akun ke Buku Induk.',
        },
        { status: 404 }
      );
    }

    const { data, error } = await supabase
      .from('students')
      .insert({
        ...fields,
        profile_id: null,
        email: rawFields.email || null,
        status: 'AKTIF',
      })
      .select('*')
      .single();

    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    return NextResponse.json({ student: data });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan biodata siswa.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.SISWA_BIODATA_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const raw = await request.json();
    const parsed = DocumentSaveSchema.safeParse(emptyToNull(raw));
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Metadata dokumen tidak valid.' },
        { status: 400 }
      );
    }

    const supabase = createSupabaseAdminClient();
    const session = guard.session;
    const isStaff = session.roles.some((r) => STAFF_ROLES.includes(r));
    const student = await resolveTargetStudent(supabase, session, parsed.data.student_id);

    if (!isStaff && parsed.data.student_id && student && student.id !== parsed.data.student_id) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin mengunggah dokumen untuk siswa lain.' },
        { status: 403 }
      );
    }

    if (!student) {
      return NextResponse.json(
        { error: 'Silakan simpan Biodata Siswa terlebih dahulu sebelum mengunggah dokumen.' },
        { status: 400 }
      );
    }

    const payload = {
      student_id: student.id,
      document_type: parsed.data.document_type,
      document_title: parsed.data.document_title || null,
      document_number: parsed.data.document_number || null,
      file_name: parsed.data.file_name,
      file_url: parsed.data.file_url,
      object_key: parsed.data.object_key || null,
      mime_type: parsed.data.mime_type || null,
      file_size: parsed.data.file_size || null,
      verification_status: 'MENUNGGU',
      uploaded_by: session.userId,
      updated_at: new Date().toISOString(),
    };

    if (parsed.data.document_type !== 'LAINNYA') {
      const { data: existingDoc } = await supabase
        .from('student_documents')
        .select('id')
        .eq('student_id', student.id)
        .eq('document_type', parsed.data.document_type)
        .maybeSingle();

      if (existingDoc) {
        const { data, error } = await supabase
          .from('student_documents')
          .update(payload)
          .eq('id', existingDoc.id)
          .select('*')
          .single();
        if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
        await Promise.all([
          syncStudentDocToGuardians(supabase, {
            studentId: student.id,
            documentType: parsed.data.document_type,
            documentTitle: parsed.data.document_title || null,
            documentNumber: parsed.data.document_number || null,
            fileName: parsed.data.file_name,
            fileUrl: parsed.data.file_url,
            objectKey: parsed.data.object_key || null,
            mimeType: parsed.data.mime_type || null,
            fileSize: parsed.data.file_size || null,
            uploadedBy: session.userId,
          }),
          markDocumentReviewAsRevised(supabase, 'SISWA', student.id, parsed.data.document_type),
        ]);
        return NextResponse.json({ document: data });
      }
    }

    const { data, error } = await supabase
      .from('student_documents')
      .insert(payload)
      .select('*')
      .single();
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    await Promise.all([
      syncStudentDocToGuardians(supabase, {
        studentId: student.id,
        documentType: parsed.data.document_type,
        documentTitle: parsed.data.document_title || null,
        documentNumber: parsed.data.document_number || null,
        fileName: parsed.data.file_name,
        fileUrl: parsed.data.file_url,
        objectKey: parsed.data.object_key || null,
        mimeType: parsed.data.mime_type || null,
        fileSize: parsed.data.file_size || null,
        uploadedBy: session.userId,
      }),
      markDocumentReviewAsRevised(supabase, 'SISWA', student.id, parsed.data.document_type),
    ]);
    return NextResponse.json({ document: data }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Gagal menyimpan dokumen siswa.' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const guard = await requireApiRoles(PERMISSIONS.SISWA_BIODATA_MANAGE);
  if (guard.errorResponse) return guard.errorResponse;

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const id = request.nextUrl.searchParams.get('id')?.trim() || '';
  if (!UUID_REGEX.test(id)) {
    return NextResponse.json({ error: 'ID dokumen tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const session = guard.session;
  const isStaff = session.roles.some((r) => STAFF_ROLES.includes(r));

  const { data: targetDoc } = await supabase
    .from('student_documents')
    .select('id, student_id, object_key')
    .eq('id', id)
    .maybeSingle();

  if (!isStaff) {
    const student = await resolveTargetStudent(supabase, session, targetDoc?.student_id);
    if (!student || !targetDoc || targetDoc.student_id !== student.id) {
      return NextResponse.json({ error: 'Data siswa atau dokumen tidak ditemukan.' }, { status: 404 });
    }
    const { error } = await supabase
      .from('student_documents')
      .delete()
      .eq('id', id)
      .eq('student_id', student.id);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  } else {
    const { error } = await supabase.from('student_documents').delete().eq('id', id);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
  }

  if (targetDoc?.object_key) {
    const [{ count: sdmRefCount }, { count: studentRefCount }] = await Promise.all([
      supabase
        .from('sdm_documents')
        .select('id', { count: 'exact', head: true })
        .eq('object_key', targetDoc.object_key),
      supabase
        .from('student_documents')
        .select('id', { count: 'exact', head: true })
        .eq('object_key', targetDoc.object_key),
    ]);
    if ((sdmRefCount || 0) === 0 && (studentRefCount || 0) === 0 && !isR2Configured()) {
      await supabase.storage.from('student-documents').remove([targetDoc.object_key]);
    }
  }
  return NextResponse.json({ ok: true });
}
