import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { decimalNumber } from '@/lib/validation/decimal-schema';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { sanitizeApiError } from '@/lib/security/api-error';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const optionalTrimmedString = z
  .string()
  .optional()
  .nullable()
  .transform((val) => {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  });

const optionalIsoDate = z
  .string()
  .optional()
  .nullable()
  .transform((val) => {
    if (typeof val !== 'string') return null;
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  })
  .refine((val) => val === null || ISO_DATE_RE.test(val), {
    message: 'Format tanggal tidak valid (YYYY-MM-DD).',
  });

export async function GET() {
  const session = await getCurrentUserWithRoles();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!hasAnyRole(session, PERMISSIONS.GTK_BIODATA_VIEW)) {
    return NextResponse.json(
      { error: 'Akses ditolak. Peran Anda tidak memiliki izin mengakses modul SDM GTK.' },
      { status: 403 }
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({
      isAdmin: false,
      canManage: false,
      canViewAll: false,
      myTeacherId: null,
      teachers: [],
      leaves: [],
      histories: [],
      evaluations: [],
    });
  }

  const supabase = createSupabaseAdminClient();
  const canViewAll = hasAnyRole(session, PERMISSIONS.SDM_GTK_VIEW);
  const canManage = hasAnyRole(session, PERMISSIONS.SDM_MANAGE);
  const myTeacherId = session.teacherAssignments?.teacherId || null;

  const [tRes, lRes, hRes, eRes, activeYearRes] = await Promise.all([
    supabase
      .from('teachers_staff')
      .select('id, profile_id, full_name, nip, npk, peg_id, nuptk, staff_type, employment_status, join_date, photo_url, is_active')
      .eq('is_active', true)
      .order('full_name'),
    supabase
      .from('gtk_leaves')
      .select('*, teacher:teachers_staff(id, full_name, nip)')
      .order('created_at', { ascending: false })
      .limit(150),
    supabase
      .from('employment_histories')
      .select('*, teacher:teachers_staff(id, full_name)')
      .order('start_date', { ascending: false })
      .limit(150),
    supabase
      .from('gtk_evaluations')
      .select('*, teacher:teachers_staff(id, full_name)')
      .order('period_year', { ascending: false })
      .limit(150),
    supabase
      .from('academic_years')
      .select('id')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle(),
  ]);

  const rawTeachers = tRes.data || [];
  const scopedTeachersRaw = canViewAll
    ? rawTeachers
    : rawTeachers.filter((t) => t.id === myTeacherId);

  const missingPhotoProfileIds = scopedTeachersRaw
    .filter((t) => !t.photo_url && t.profile_id)
    .map((t) => t.profile_id as string);
  const teacherIds = scopedTeachersRaw.map((t) => t.id as string);

  let dutiesQuery =
    teacherIds.length > 0
      ? supabase
          .from('teacher_additional_duties')
          .select('teacher_id, duty_type:additional_duty_types(code, name)')
          .in('teacher_id', teacherIds)
      : null;
  if (dutiesQuery && activeYearRes.data?.id) {
    dutiesQuery = dutiesQuery.eq('academic_year_id', activeYearRes.data.id);
  }

  const [profilesRes, dutiesRes] = await Promise.all([
    missingPhotoProfileIds.length > 0
      ? supabase.from('profiles').select('id, avatar_url').in('id', missingPhotoProfileIds)
      : Promise.resolve({ data: [] as Array<{ id: string; avatar_url: string | null }> }),
    dutiesQuery ?? Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
  ]);

  const avatarMap = new Map<string, string>();
  for (const p of profilesRes.data || []) {
    if (p.id && p.avatar_url) avatarMap.set(p.id, p.avatar_url);
  }

  const dutyMap = new Map<string, string[]>();
  for (const d of dutiesRes.data || []) {
    const tId = d.teacher_id as string | undefined;
    const dutyType = Array.isArray(d.duty_type) ? d.duty_type[0] : (d.duty_type as { name?: string } | null);
    const dutyName = dutyType?.name?.trim();
    if (!tId || !dutyName) continue;
    const list = dutyMap.get(tId) || [];
    if (!list.includes(dutyName)) list.push(dutyName);
    dutyMap.set(tId, list);
  }

  const historyList = hRes.error ? [] : hRes.data || [];
  const latestPositionMap = new Map<string, string>();
  const hasActivePosition = new Set<string>();
  for (const h of historyList) {
    const tId = h.teacher_id as string | undefined;
    const pos = typeof h.position_title === 'string' ? h.position_title.trim() : '';
    if (!tId || !pos) continue;
    if (!h.end_date) {
      if (!hasActivePosition.has(tId)) {
        hasActivePosition.add(tId);
        latestPositionMap.set(tId, pos);
      }
    } else if (!latestPositionMap.has(tId)) {
      latestPositionMap.set(tId, pos);
    }
  }

  const staffFallbackLabel = (staffType: string) =>
    staffType === 'GURU'
      ? 'Guru / Pendidik'
      : staffType === 'TATA_USAHA'
        ? 'Staf Tata Usaha'
        : 'Tenaga Kependidikan';

  const enrichedTeachers = scopedTeachersRaw.map((t) => {
    const dutyNames = dutyMap.get(t.id) || [];
    const positionLabel =
      dutyNames.length > 0
        ? dutyNames.join(' • ')
        : latestPositionMap.get(t.id) || staffFallbackLabel(t.staff_type);
    return {
      ...t,
      photo_url: t.photo_url || (t.profile_id ? avatarMap.get(t.profile_id) || null : null),
      duty_names: dutyNames,
      position_label: positionLabel,
    };
  });

  const filterScoped = <T extends { teacher_id?: string }>(rows: T[]) =>
    canViewAll ? rows : myTeacherId ? rows.filter((r) => r.teacher_id === myTeacherId) : [];

  return NextResponse.json(
    {
      isAdmin: canManage,
      canManage,
      canViewAll,
      myTeacherId,
      teachers: enrichedTeachers,
      leaves: filterScoped(lRes.error ? [] : lRes.data || []),
      histories: filterScoped(historyList),
      evaluations: filterScoped(eRes.error ? [] : eRes.data || []),
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (!hasAnyRole(session, PERMISSIONS.GTK_BIODATA_VIEW)) {
    return NextResponse.json(
      { error: 'Akses ditolak. Peran Anda tidak memiliki izin mengakses modul SDM GTK.' },
      { status: 403 }
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const canManage = hasAnyRole(session, PERMISSIONS.SDM_MANAGE);
  const myTeacherId = session.teacherAssignments?.teacherId || null;

  let body: Record<string, unknown>;
  try {
    const parsedBody: unknown = await request.json();
    if (!parsedBody || typeof parsedBody !== 'object') {
      return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 });
    }
    body = parsedBody as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Payload JSON tidak valid.' }, { status: 400 });
  }

  try {
    const supabase = createSupabaseAdminClient();

    if (body.action === 'CREATE_LEAVE') {
      const p = z
        .object({
          teacher_id: z.string().uuid().optional(),
          leave_type: z
            .enum(['TAHUNAN', 'SAKIT', 'MELAHIRKAN', 'DINAS', 'LAINNYA'])
            .default('TAHUNAN'),
          start_date: z.string().regex(ISO_DATE_RE, 'Tanggal mulai tidak valid.'),
          end_date: z.string().regex(ISO_DATE_RE, 'Tanggal selesai tidak valid.'),
          reason: z.string().trim().min(3, 'Alasan cuti minimal 3 karakter.').max(1000),
          attachment_url: optionalTrimmedString,
        })
        .refine((data) => data.end_date >= data.start_date, {
          message: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.',
          path: ['end_date'],
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pengajuan cuti tidak valid.' },
          { status: 400 }
        );
      }

      const targetTeacherId = canManage ? p.data.teacher_id || myTeacherId : myTeacherId;
      if (!targetTeacherId) {
        return NextResponse.json(
          { error: 'Profil GTK tidak ditemukan. Pilih GTK terlebih dahulu.' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('gtk_leaves')
        .insert({
          teacher_id: targetTeacherId,
          leave_type: p.data.leave_type,
          start_date: p.data.start_date,
          end_date: p.data.end_date,
          reason: p.data.reason,
          attachment_url: p.data.attachment_url,
          status: 'MENUNGGU',
        })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ leave: data }, { status: 201 });
    }

    if (body.action === 'REVIEW_LEAVE') {
      if (!canManage) {
        return NextResponse.json(
          { error: 'Hanya Admin/TU yang dapat menyetujui atau menolak cuti.' },
          { status: 403 }
        );
      }
      const p = z
        .object({
          id: z.string().uuid('ID pengajuan cuti tidak valid.'),
          status: z.enum(['DISETUJUI', 'DITOLAK']),
          reviewer_notes: optionalTrimmedString,
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data persetujuan cuti tidak valid.' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('gtk_leaves')
        .update({
          status: p.data.status,
          reviewer_notes: p.data.reviewer_notes,
          reviewed_by: session.userId,
          updated_at: new Date().toISOString(),
        })
        .eq('id', p.data.id)
        .eq('status', 'MENUNGGU')
        .select('*')
        .maybeSingle();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      if (!data) {
        return NextResponse.json(
          { error: 'Pengajuan cuti tidak ditemukan atau sudah diproses sebelumnya.' },
          { status: 409 }
        );
      }
      return NextResponse.json({ leave: data });
    }

    if (body.action === 'CREATE_HISTORY') {
      if (!canManage) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const p = z
        .object({
          teacher_id: z.string().uuid('Pilih GTK terlebih dahulu.'),
          position_title: z.string().trim().min(2, 'Nama jabatan minimal 2 karakter.').max(160),
          unit_or_institution: optionalTrimmedString,
          start_date: optionalIsoDate,
          end_date: optionalIsoDate,
          decree_number: optionalTrimmedString,
        })
        .refine(
          (data) => !data.start_date || !data.end_date || data.end_date >= data.start_date,
          {
            message: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.',
            path: ['end_date'],
          }
        )
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data riwayat kepegawaian tidak valid.' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('employment_histories')
        .insert(p.data)
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ history: data }, { status: 201 });
    }

    if (body.action === 'CREATE_EVALUATION') {
      if (!canManage) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
      }
      const p = z
        .object({
          teacher_id: z.string().uuid('Pilih GTK terlebih dahulu.'),
          record_type: z.enum(['PKG', 'SUPERVISI', 'DIKLAT', 'SERTIFIKASI']).default('PKG'),
          title: z.string().trim().min(3, 'Judul PKG/Diklat minimal 3 karakter.').max(200),
          period_year: z.coerce.number().int().min(2000).max(2100),
          score: decimalNumber({ min: 0, max: 100, maxDecimals: 2, label: 'Nilai evaluasi' })
            .optional()
            .nullable(),
          organizer: optionalTrimmedString,
          certificate_url: optionalTrimmedString,
          notes: optionalTrimmedString,
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data PKG/Diklat tidak valid.' },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('gtk_evaluations')
        .insert({ ...p.data, evaluated_by: session.userId })
        .select('*')
        .single();
      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ evaluation: data }, { status: 201 });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenali.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses data SDM GTK.' }, { status: 500 });
  }
}
