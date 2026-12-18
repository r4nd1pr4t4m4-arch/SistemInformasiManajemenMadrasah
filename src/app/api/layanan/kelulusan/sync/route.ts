import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { getLayananAccessProfile } from '@/lib/layanan/access';
import { isValidLayananUuid, logKelulusanAudit } from '@/lib/layanan/kelulusan-helpers';
import { generateGraduationVerificationCode } from '@/lib/layanan/wib';

/**
 * GET: Mengambil daftar kelas dari DB utama untuk dipilih saat Sync peserta kelulusan.
 */
export async function GET() {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canManageKelulusan) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ classrooms: [] });
  }

  const mainDb = createSupabaseAdminClient();
  const { data: activeYear } = await mainDb
    .from('academic_years')
    .select('id, name')
    .eq('is_active', true)
    .maybeSingle();

  let query = mainDb
    .from('classrooms')
    .select('id, name, grade_level, academic_year_id')
    .order('grade_level', { ascending: false })
    .order('name', { ascending: true });

  if (activeYear?.id) {
    query = query.eq('academic_year_id', activeYear.id);
  }

  const { data: classrooms } = await query;
  return NextResponse.json({
    activeAcademicYear: activeYear || null,
    classrooms: classrooms || [],
  });
}

/**
 * POST: Menarik data siswa dari kelas terpilih di DB utama SIMMS ke kelulusan_students (DB-6).
 * Non-destruktif: siswa yang NISN-nya sudah ada hanya diperbarui photo_url & class_id/class_name
 * tanpa menimpa status, nilai, atau predikat yang sudah diedit petugas.
 */
export async function POST(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canManageKelulusan) {
    return NextResponse.json(
      { error: 'Hanya Admin dan TU yang dapat melakukan sinkronisasi siswa.' },
      { status: 403 }
    );
  }
  if (!isSupabaseAdminConfigured() || !isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'Database belum dikonfigurasi lengkap.' }, { status: 503 });
  }

  let body: { periodId?: string; classroomIds?: string[] };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const periodId = String(body.periodId || '').trim();
  const classroomIds = Array.isArray(body.classroomIds)
    ? Array.from(
        new Set(
          body.classroomIds
            .map((x) => String(x || '').trim())
            .filter((x) => isValidLayananUuid(x))
        )
      )
    : [];

  if (!isValidLayananUuid(periodId) || classroomIds.length === 0) {
    return NextResponse.json(
      { error: 'Pilih periode yang valid dan minimal satu kelas tingkat akhir untuk ditarik.' },
      { status: 400 }
    );
  }
  if (classroomIds.length > 50) {
    return NextResponse.json(
      { error: 'Maksimal 50 kelas dapat disinkronkan dalam satu kali proses.' },
      { status: 400 }
    );
  }

  const mainDb = createSupabaseAdminClient();
  const layananDb = createLayananSupabaseAdminClient();

  const [{ data: period }, { data: enrollments, error: enrErr }, { data: existingRows }] =
    await Promise.all([
      layananDb
        .from('kelulusan_periods')
        .select('id, academic_year_label')
        .eq('id', periodId)
        .maybeSingle(),
      mainDb
        .from('student_enrollments')
        .select(
          'classroom_id, classroom:classrooms(id, name), student:students!inner(id, full_name, nis, nisn, status, profile:profiles(avatar_url))'
        )
        .in('classroom_id', classroomIds),
      layananDb
        .from('kelulusan_students')
        .select('id, nisn')
        .eq('period_id', periodId),
    ]);

  if (!period) {
    return NextResponse.json({ error: 'Periode kelulusan tidak ditemukan.' }, { status: 404 });
  }
  if (enrErr) {
    return NextResponse.json({ error: 'Gagal membaca data siswa dari DB utama.' }, { status: 500 });
  }

  const existingByNisn = new Map<string, string>();
  for (const r of existingRows || []) {
    existingByNisn.set(String(r.nisn), String(r.id));
  }

  let insertedCount = 0;
  let updatedPhotoCount = 0;
  let skippedNoNisn = 0;

  const toInsert: Array<Record<string, unknown>> = [];
  const seenNisn = new Set<string>();

  for (const enr of enrollments || []) {
    const stRaw = (enr as { student?: unknown }).student;
    const st = (Array.isArray(stRaw) ? stRaw[0] : stRaw) as {
      id?: string;
      full_name?: string;
      nis?: string | null;
      nisn?: string | null;
      status?: string | null;
      profile?: { avatar_url?: string | null } | Array<{ avatar_url?: string | null }> | null;
    } | null;

    const clsRaw = (enr as { classroom?: unknown }).classroom;
    const cls = (Array.isArray(clsRaw) ? clsRaw[0] : clsRaw) as {
      id?: string;
      name?: string;
    } | null;

    if (!st?.id || !st.full_name) continue;
    const nisn = String(st.nisn || '').replace(/\s+/g, '').trim();
    if (!nisn) {
      skippedNoNisn += 1;
      continue;
    }
    if (seenNisn.has(nisn)) continue;
    seenNisn.add(nisn);

    const profObj = Array.isArray(st.profile) ? st.profile[0] : st.profile;
    const photoUrl = profObj?.avatar_url ? String(profObj.avatar_url).trim() : null;
    const classId = cls?.id || (enr as { classroom_id?: string }).classroom_id || null;
    const className = cls?.name || 'Tanpa Kelas';

    const existingId = existingByNisn.get(nisn);
    if (existingId) {
      // Non-destruktif: hanya perbarui relasi foto/kelas/source_student_id
      await layananDb
        .from('kelulusan_students')
        .update({
          source_student_id: st.id,
          photo_url: photoUrl,
          class_id: classId,
          class_name: className,
          nis: st.nis || null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingId);
      updatedPhotoCount += 1;
    } else {
      toInsert.push({
        period_id: periodId,
        verification_code: generateGraduationVerificationCode(period.academic_year_label),
        source_student_id: st.id,
        nisn,
        nis: st.nis || null,
        full_name: st.full_name.trim(),
        photo_url: photoUrl,
        class_id: classId,
        class_name: className,
        status: 'LULUS',
        updated_by: access.session.userId,
      });
    }
  }

  if (toInsert.length > 0) {
    const { error: insErr } = await layananDb.from('kelulusan_students').insert(toInsert);
    if (insErr) {
      const resolved = resolveLayananDbError(insErr, 'Gagal menyimpan hasil sinkronisasi siswa.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    insertedCount = toInsert.length;
  }

  await logKelulusanAudit({
    periodId,
    action: 'STUDENTS_SYNC',
    actorUserId: access.session.userId,
    actorName: access.session.fullName,
    details: { classroomCount: classroomIds.length, insertedCount, updatedPhotoCount, skippedNoNisn },
  });

  return NextResponse.json({
    ok: true,
    insertedCount,
    updatedPhotoCount,
    skippedNoNisn,
  });
}
