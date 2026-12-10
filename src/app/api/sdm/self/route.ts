import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  escapeLikePattern,
  FAMILY_SHARED_STUDENT_DOC_TYPES,
  resolveTeacherForProfile,
  syncGuardianToStudent,
  syncSharedBiodataAcrossSelfEntities,
} from '@/lib/sdm/sync';
import {
  nikSchema,
  normalizeThesisKeywords,
  thesisArticleUrlSchema,
} from '@/lib/validation/identity';
import { sanitizeApiError } from '@/lib/security/api-error';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';
import {
  fetchActiveBiodataReviews,
  fetchActiveBiodataReviewsForEntities,
  markChangedFieldsAsRevised,
  type BiodataReviewRecord,
} from '@/lib/sdm/biodata-reviews';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const DATE_YYYY_MM_DD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const optionalBirthDateSchema = z
  .string()
  .optional()
  .nullable()
  .refine(
    (val) => {
      if (!val || val.trim() === '') return true;
      return DATE_YYYY_MM_DD_REGEX.test(val.trim());
    },
    { message: 'Format tanggal lahir harus YYYY-MM-DD.' }
  );

const UpdateSelfGtkSchema = z.object({
  scope: z.literal('gtk'),
  id: z.string().uuid(),
  nik: nikSchema,
  gender: z.enum(['L', 'P']).optional().nullable(),
  birth_place: z.string().max(150, 'Tempat lahir maksimal 150 karakter.').optional().nullable(),
  birth_date: optionalBirthDateSchema,
  address: z.string().max(500, 'Alamat maksimal 500 karakter.').optional().nullable(),
  rt_rw: z.string().max(30, 'RT/RW maksimal 30 karakter.').optional().nullable(),
  village: z.string().max(120, 'Desa/Kelurahan maksimal 120 karakter.').optional().nullable(),
  district: z.string().max(120, 'Kecamatan maksimal 120 karakter.').optional().nullable(),
  city: z.string().max(120, 'Kabupaten/Kota maksimal 120 karakter.').optional().nullable(),
  province: z.string().max(120, 'Provinsi maksimal 120 karakter.').optional().nullable(),
  education_level: z.string().max(50, 'Jenjang pendidikan maksimal 50 karakter.').optional().nullable(),
  major: z.string().max(150, 'Jurusan/Prodi maksimal 150 karakter.').optional().nullable(),
  last_campus: z.string().max(200, 'Nama kampus maksimal 200 karakter.').optional().nullable(),
  graduation_year: z.preprocess(
    (v) => (v === '' || v === undefined ? null : v),
    z.coerce
      .number()
      .int('Tahun lulus harus berupa bilangan bulat.')
      .min(1950, 'Tahun lulus minimal 1950.')
      .max(2100, 'Tahun lulus maksimal 2100.')
      .nullable()
  ),
  thesis_title: z.string().max(500, 'Judul karya ilmiah maksimal 500 karakter.').optional().nullable(),
  thesis_abstract: z.string().max(5000, 'Abstrak maksimal 5000 karakter.').optional().nullable(),
  thesis_keywords: z.union([z.array(z.string().max(100)).max(20), z.string().max(500)]).optional().nullable(),
  thesis_article_url: thesisArticleUrlSchema,
});

const UpdateSelfGuardianSchema = z.object({
  scope: z.literal('orang-tua'),
  id: z.string().uuid(),
  nik: nikSchema,
  occupation: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  rt_rw: z.string().optional().nullable(),
  village: z.string().optional().nullable(),
  district: z.string().optional().nullable(),
  city: z.string().optional().nullable(),
  province: z.string().optional().nullable(),
});

function cleanStr(val: string | null | undefined): string | null {
  if (val === undefined || val === null) return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export async function GET(request: NextRequest) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ gtk: null, guardians: [] }, { headers: NO_STORE_HEADERS });
  }

  const supabase = createSupabaseAdminClient();
  const canReview = hasAnyRole(session, PERMISSIONS.BIODATA_REVIEW_MANAGE);
  const requestedScope = request.nextUrl.searchParams.get('scope');
  const requestedTeacherId = request.nextUrl.searchParams.get('teacherId')?.trim() || null;
  const requestedGuardianId = request.nextUrl.searchParams.get('guardianId')?.trim() || null;

  if (requestedTeacherId && !UUID_REGEX.test(requestedTeacherId)) {
    return NextResponse.json(
      { error: 'Parameter teacherId tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (requestedGuardianId && !UUID_REGEX.test(requestedGuardianId)) {
    return NextResponse.json(
      { error: 'Parameter guardianId tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Tolak inspeksi entitas lain jika tidak memiliki izin review Admin/TU
  if ((requestedTeacherId || requestedGuardianId) && !canReview) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin meninjau biodata pengguna lain.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  // Validasi RBAC berdasarkan scope yang diminta
  if (
    requestedScope === 'gtk' &&
    !canReview &&
    !hasAnyRole(session, PERMISSIONS.GTK_BIODATA_VIEW)
  ) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki akses ke biodata GTK.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }
  if (
    requestedScope === 'orang-tua' &&
    !canReview &&
    !hasAnyRole(session, PERMISSIONS.ORTU_BIODATA_VIEW)
  ) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki akses ke biodata orang tua/wali.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  // Mode Admin/TU meninjau GTK lain secara spesifik
  if (canReview && requestedScope === 'gtk' && requestedTeacherId) {
    const [teacherRes, teachersListRes] = await Promise.all([
      supabase
        .from('teachers_staff')
        .select('*, profile:profiles(id, full_name, email, phone)')
        .eq('id', requestedTeacherId)
        .maybeSingle(),
      supabase
        .from('teachers_staff')
        .select('id, full_name, nip, npk, peg_id, nuptk, staff_type, profile_id')
        .order('full_name', { ascending: true }),
    ]);

    const tRow = teacherRes.data as Record<string, unknown> | null;
    let gtkPayload: Record<string, unknown> | null = null;
    let gtkReviews: BiodataReviewRecord[] = [];
    if (tRow) {
      const teacherId = String(tRow.id);
      const prof = Array.isArray(tRow.profile) ? tRow.profile[0] : tRow.profile;
      const profObj = prof as { full_name?: string; email?: string; phone?: string } | null;
      const [historyRes, dutiesRes, docsRes, activeReviews] = await Promise.all([
        supabase
          .from('employment_histories')
          .select('*')
          .eq('teacher_id', teacherId)
          .order('start_date', { ascending: false }),
        supabase
          .from('teacher_additional_duties')
          .select('*, duty_type:additional_duty_types(code, name), academic_year:academic_years(name)')
          .eq('teacher_id', teacherId)
          .order('start_date', { ascending: false }),
        supabase
          .from('sdm_documents')
          .select('*')
          .eq('entity_type', 'GTK')
          .eq('entity_id', teacherId)
          .order('created_at', { ascending: false }),
        fetchActiveBiodataReviews(supabase, 'GTK', teacherId),
      ]);
      gtkReviews = activeReviews;
      gtkPayload = {
        teacher: {
          ...tRow,
          full_name: profObj?.full_name || tRow.full_name,
          phone: profObj?.phone ?? tRow.phone ?? null,
          email: profObj?.email ?? tRow.email ?? null,
        },
        employmentHistories: historyRes.data || [],
        additionalDuties: dutiesRes.data || [],
        documents: docsRes.data || [],
      };
    }

    return NextResponse.json(
      {
        gtk: gtkPayload,
        guardians: [],
        gtkReviews,
        guardianReviewsById: {},
        hasDualRole: false,
        canManageSdm: hasAnyRole(session, PERMISSIONS.SDM_MANAGE),
        canReview: true,
        isInspectingOther: Boolean(tRow && tRow.profile_id !== session.userId),
        teachersList: teachersListRes.data || [],
        guardiansList: [],
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  // Mode Admin/TU meninjau Orang Tua/Wali lain secara spesifik
  if (canReview && requestedScope === 'orang-tua' && requestedGuardianId) {
    const [guardianRes, guardiansListRes] = await Promise.all([
      supabase
        .from('student_guardians')
        .select(
          '*, student:students(id, full_name, nis, nisn, status), profile:profiles(id, full_name, email, phone)'
        )
        .eq('id', requestedGuardianId)
        .maybeSingle(),
      supabase
        .from('student_guardians')
        .select('id, full_name, relationship, nik, profile_id, student:students(id, full_name, nis)')
        .eq('is_active', true)
        .order('full_name', { ascending: true }),
    ]);

    const gRow = guardianRes.data as Record<string, unknown> | null;
    let guardiansPayload: Record<string, unknown>[] = [];
    let guardianReviewsById: Record<string, BiodataReviewRecord[]> = {};
    if (gRow) {
      const guardianId = String(gRow.id);
      const studentId = gRow.student_id ? String(gRow.student_id) : null;
      const prof = Array.isArray(gRow.profile) ? gRow.profile[0] : gRow.profile;
      const profObj = prof as { full_name?: string; email?: string; phone?: string } | null;

      const [{ data: gDocs }, { data: sharedDocs }, activeReviews] = await Promise.all([
        supabase
          .from('sdm_documents')
          .select('*')
          .eq('entity_type', 'ORANG_TUA')
          .eq('entity_id', guardianId)
          .order('created_at', { ascending: false }),
        studentId
          ? supabase
              .from('student_documents')
              .select('*')
              .eq('student_id', studentId)
              .in('document_type', [...FAMILY_SHARED_STUDENT_DOC_TYPES])
              .order('updated_at', { ascending: false })
          : Promise.resolve({ data: [] as Record<string, unknown>[] }),
        fetchActiveBiodataReviews(supabase, 'ORANG_TUA', guardianId),
      ]);

      guardianReviewsById = { [guardianId]: activeReviews };
      guardiansPayload = [
        {
          ...gRow,
          full_name: profObj?.full_name || gRow.full_name,
          phone: profObj?.phone ?? gRow.phone ?? null,
          email: profObj?.email ?? gRow.email ?? null,
          documents: gDocs || [],
          sharedStudentDocuments: sharedDocs || [],
        },
      ];
    }

    return NextResponse.json(
      {
        gtk: null,
        guardians: guardiansPayload,
        gtkReviews: [],
        guardianReviewsById,
        hasDualRole: false,
        canManageSdm: hasAnyRole(session, PERMISSIONS.SDM_MANAGE),
        canReview: true,
        isInspectingOther: Boolean(gRow && gRow.profile_id !== session.userId),
        teachersList: [],
        guardiansList: guardiansListRes.data || [],
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const [profileRes, teacherRes, guardiansRes, teachersListRes, guardiansListRes] = await Promise.all([
    supabase
      .from('profiles')
      .select('full_name, phone, email')
      .eq('id', session.userId)
      .maybeSingle(),
    supabase
      .from('teachers_staff')
      .select('*')
      .eq('profile_id', session.userId)
      .maybeSingle(),
    supabase
      .from('student_guardians')
      .select('*, student:students(id, full_name, nis, nisn, status)')
      .eq('profile_id', session.userId)
      .eq('is_active', true)
      .order('is_primary', { ascending: false }),
    canReview && (!requestedScope || requestedScope === 'gtk')
      ? supabase
          .from('teachers_staff')
          .select('id, full_name, nip, npk, peg_id, nuptk, staff_type, profile_id')
          .order('full_name', { ascending: true })
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    canReview && (!requestedScope || requestedScope === 'orang-tua')
      ? supabase
          .from('student_guardians')
          .select('id, full_name, relationship, nik, profile_id, student:students(id, full_name, nis)')
          .eq('is_active', true)
          .order('full_name', { ascending: true })
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);

  const canonicalFullName = profileRes.data?.full_name || session.fullName;
  const canonicalPhone = profileRes.data?.phone ?? null;
  const canonicalEmail = profileRes.data?.email ?? session.email ?? null;

  const canViewGtk = hasAnyRole(session, PERMISSIONS.GTK_BIODATA_VIEW);
  const canViewOrtu = hasAnyRole(session, PERMISSIONS.ORTU_BIODATA_VIEW);

  const resolvedTeacher = canViewGtk
    ? teacherRes.data ||
    (await resolveTeacherForProfile(supabase, {
      userId: session.userId,
      email: canonicalEmail,
      fullName: canonicalFullName,
      phone: canonicalPhone,
    }))
    : null;

  let gtkPayload: Record<string, unknown> | null = null;
  if (resolvedTeacher) {
    const teacherId = resolvedTeacher.id as string;
    const [historyRes, dutiesRes, docsRes] = await Promise.all([
      supabase
        .from('employment_histories')
        .select('*')
        .eq('teacher_id', teacherId)
        .order('start_date', { ascending: false }),
      supabase
        .from('teacher_additional_duties')
        .select('*, duty_type:additional_duty_types(code, name), academic_year:academic_years(name)')
        .eq('teacher_id', teacherId)
        .order('start_date', { ascending: false }),
      supabase
        .from('sdm_documents')
        .select('*')
        .eq('entity_type', 'GTK')
        .eq('entity_id', teacherId)
        .order('created_at', { ascending: false }),
    ]);

    gtkPayload = {
      teacher: resolvedTeacher,
      employmentHistories: historyRes.data || [],
      additionalDuties: dutiesRes.data || [],
      documents: docsRes.data || [],
    };
  }

  let guardianRows = canViewOrtu ? guardiansRes.data || [] : [];

  // Fallback: jika profile_id belum tertaut pada baris student_guardians tetapi email cocok
  if (canViewOrtu && guardianRows.length === 0 && session.email) {
    const { data: byEmailGuards } = await supabase
      .from('student_guardians')
      .select('*, student:students(id, full_name, nis, nisn, status)')
      .ilike('email', escapeLikePattern(session.email.trim()))
      .is('profile_id', null)
      .eq('is_active', true)
      .order('is_primary', { ascending: false });

    if (byEmailGuards && byEmailGuards.length > 0) {
      await supabase
        .from('student_guardians')
        .update({ profile_id: session.userId, updated_at: new Date().toISOString() })
        .in(
          'id',
          byEmailGuards.map((g) => g.id as string)
        )
        .is('profile_id', null);
      guardianRows = byEmailGuards;
    }
  }
  let guardiansPayload: Record<string, unknown>[] = [];
  if (guardianRows.length > 0) {
    const guardianIds = guardianRows.map((g) => g.id as string);
    const studentIds = Array.from(
      new Set(guardianRows.map((g) => g.student_id as string).filter(Boolean))
    );

    const [{ data: allGuardianDocs }, { data: sharedStudentDocs }] = await Promise.all([
      supabase
        .from('sdm_documents')
        .select('*')
        .eq('entity_type', 'ORANG_TUA')
        .in('entity_id', guardianIds)
        .order('created_at', { ascending: false }),
      studentIds.length > 0
        ? supabase
          .from('student_documents')
          .select('*')
          .in('student_id', studentIds)
          .in('document_type', [...FAMILY_SHARED_STUDENT_DOC_TYPES])
          .order('updated_at', { ascending: false })
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ]);

    const sharedSource = [resolvedTeacher, ...guardianRows].filter(Boolean) as Record<
      string,
      unknown
    >[];
    const pickShared = (key: string) => {
      for (const row of sharedSource) {
        const v = row[key];
        if (typeof v === 'string' && v.trim()) return v;
      }
      return null;
    };
    const sharedBiodata = {
      nik: pickShared('nik'),
      address: pickShared('address'),
      rt_rw: pickShared('rt_rw'),
      village: pickShared('village'),
      district: pickShared('district'),
      city: pickShared('city'),
      province: pickShared('province'),
    };

    if (gtkPayload && resolvedTeacher) {
      const tRow = resolvedTeacher as Record<string, unknown>;
      gtkPayload.teacher = {
        ...tRow,
        full_name: canonicalFullName,
        phone: canonicalPhone ?? tRow.phone ?? null,
        email: canonicalEmail ?? tRow.email ?? null,
        nik: tRow.nik || sharedBiodata.nik,
        address: tRow.address || sharedBiodata.address,
        rt_rw: tRow.rt_rw || sharedBiodata.rt_rw,
        village: tRow.village || sharedBiodata.village,
        district: tRow.district || sharedBiodata.district,
        city: tRow.city || sharedBiodata.city,
        province: tRow.province || sharedBiodata.province,
      };
    }

    guardiansPayload = guardianRows.map((g) => ({
      ...g,
      full_name: canonicalFullName,
      phone: canonicalPhone ?? g.phone ?? null,
      email: canonicalEmail ?? g.email ?? null,
      nik: g.nik || sharedBiodata.nik,
      address: g.address || sharedBiodata.address,
      rt_rw: g.rt_rw || sharedBiodata.rt_rw,
      village: g.village || sharedBiodata.village,
      district: g.district || sharedBiodata.district,
      city: g.city || sharedBiodata.city,
      province: g.province || sharedBiodata.province,
      documents: (allGuardianDocs || []).filter((d) => d.entity_id === g.id),
      sharedStudentDocuments: (sharedStudentDocs || []).filter(
        (d) => d.student_id === g.student_id
      ),
    }));
  } else if (gtkPayload && resolvedTeacher) {
    const tRow = resolvedTeacher as Record<string, unknown>;
    gtkPayload.teacher = {
      ...tRow,
      full_name: canonicalFullName,
      phone: canonicalPhone ?? tRow.phone ?? null,
      email: canonicalEmail ?? tRow.email ?? null,
    };
  }

  const [gtkReviews, guardianReviewsById] = await Promise.all([
    gtkPayload && resolvedTeacher
      ? fetchActiveBiodataReviews(supabase, 'GTK', String(resolvedTeacher.id))
      : Promise.resolve([] as BiodataReviewRecord[]),
    guardianRows.length > 0
      ? fetchActiveBiodataReviewsForEntities(
          supabase,
          'ORANG_TUA',
          guardianRows.map((g) => String(g.id))
        )
      : Promise.resolve({} as Record<string, BiodataReviewRecord[]>),
  ]);

  return NextResponse.json(
    {
      gtk: gtkPayload,
      guardians: guardiansPayload,
      gtkReviews,
      guardianReviewsById,
      hasDualRole: Boolean(gtkPayload && guardiansPayload.length > 0),
      canManageSdm: hasAnyRole(session, PERMISSIONS.SDM_MANAGE),
      canReview,
      isInspectingOther: false,
      teachersList: teachersListRes.data || [],
      guardiansList: guardiansListRes.data || [],
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function PATCH(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Supabase belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.json();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return NextResponse.json(
        { error: 'Payload pembaruan biodata tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    body = raw as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'Format JSON tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const supabase = createSupabaseAdminClient();

    if (body.scope === 'gtk') {
      if (!hasAnyRole(session, PERMISSIONS.GTK_BIODATA_VIEW)) {
        return NextResponse.json(
          { error: 'Anda tidak memiliki izin memperbarui biodata GTK.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      const parsed = UpdateSelfGtkSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data biodata GTK tidak valid.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const { data: existing, error: findErr } = await supabase
        .from('teachers_staff')
        .select('*')
        .eq('id', parsed.data.id)
        .maybeSingle();

      if (findErr || !existing || existing.profile_id !== session.userId) {
        return NextResponse.json(
          { error: 'Anda tidak memiliki akses untuk mengubah data GTK ini.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      const { data, error } = await supabase
        .from('teachers_staff')
        .update({
          nik: cleanStr(parsed.data.nik),
          gender: parsed.data.gender || null,
          birth_place: cleanStr(parsed.data.birth_place),
          birth_date: cleanStr(parsed.data.birth_date),
          address: cleanStr(parsed.data.address),
          rt_rw: cleanStr(parsed.data.rt_rw),
          village: cleanStr(parsed.data.village),
          district: cleanStr(parsed.data.district),
          city: cleanStr(parsed.data.city),
          province: cleanStr(parsed.data.province),
          education_level: cleanStr(parsed.data.education_level),
          major: cleanStr(parsed.data.major),
          last_campus: cleanStr(parsed.data.last_campus),
          graduation_year: parsed.data.graduation_year ?? null,
          thesis_title: cleanStr(parsed.data.thesis_title),
          thesis_abstract: cleanStr(parsed.data.thesis_abstract),
          ...(parsed.data.thesis_keywords !== undefined
            ? { thesis_keywords: normalizeThesisKeywords(parsed.data.thesis_keywords) }
            : {}),
          thesis_article_url: cleanStr(parsed.data.thesis_article_url),
          updated_at: new Date().toISOString(),
        })
        .eq('id', parsed.data.id)
        .eq('profile_id', session.userId)
        .select('*')
        .single();

      if (error) {
        return NextResponse.json(
          { error: sanitizeApiError(error) },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }

      await Promise.all([
        syncSharedBiodataAcrossSelfEntities(
          supabase,
          session.userId,
          {
            nik: data.nik,
            address: data.address,
            rt_rw: data.rt_rw,
            village: data.village,
            district: data.district,
            city: data.city,
            province: data.province,
          },
          { entityType: 'GTK', entityId: data.id }
        ),
        markChangedFieldsAsRevised(
          supabase,
          'GTK',
          data.id,
          existing as Record<string, unknown>,
          data as Record<string, unknown>
        ),
      ]);

      return NextResponse.json({ teacher: data }, { headers: NO_STORE_HEADERS });
    }

    if (body.scope === 'orang-tua') {
      if (!hasAnyRole(session, PERMISSIONS.ORTU_BIODATA_VIEW)) {
        return NextResponse.json(
          { error: 'Anda tidak memiliki izin memperbarui biodata orang tua/wali.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      const parsed = UpdateSelfGuardianSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Data biodata orang tua/wali tidak valid.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const { data: existing, error: findErr } = await supabase
        .from('student_guardians')
        .select('*')
        .eq('id', parsed.data.id)
        .maybeSingle();

      if (
        findErr ||
        !existing ||
        existing.profile_id !== session.userId ||
        existing.is_active === false
      ) {
        return NextResponse.json(
          { error: 'Anda tidak memiliki akses untuk mengubah data orang tua/wali ini.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      const { data, error } = await supabase
        .from('student_guardians')
        .update({
          nik: cleanStr(parsed.data.nik),
          occupation: cleanStr(parsed.data.occupation),
          address: cleanStr(parsed.data.address),
          rt_rw: cleanStr(parsed.data.rt_rw),
          village: cleanStr(parsed.data.village),
          district: cleanStr(parsed.data.district),
          city: cleanStr(parsed.data.city),
          province: cleanStr(parsed.data.province),
          updated_at: new Date().toISOString(),
        })
        .eq('id', parsed.data.id)
        .eq('profile_id', session.userId)
        .eq('is_active', true)
        .select('*')
        .single();

      if (error) {
        return NextResponse.json(
          { error: sanitizeApiError(error) },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }

      await Promise.all([
        syncGuardianToStudent(supabase, {
          student_id: data.student_id,
          relationship: data.relationship,
          full_name: data.full_name,
          nik: data.nik,
          occupation: data.occupation,
          phone: data.phone,
        }),
        syncSharedBiodataAcrossSelfEntities(
          supabase,
          session.userId,
          {
            nik: data.nik,
            address: data.address,
            rt_rw: data.rt_rw,
            village: data.village,
            district: data.district,
            city: data.city,
            province: data.province,
          },
          { entityType: 'ORANG_TUA', entityId: data.id }
        ),
        markChangedFieldsAsRevised(
          supabase,
          'ORANG_TUA',
          data.id,
          existing as Record<string, unknown>,
          data as Record<string, unknown>
        ),
      ]);

      return NextResponse.json({ guardian: data }, { headers: NO_STORE_HEADERS });
    }

    return NextResponse.json(
      { error: 'Scope pembaruan tidak dikenal.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memperbarui biodata.') },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
