import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { logCbtAdminActivity } from '@/lib/cbt/audit';
import { isValidUuid } from '@/lib/cbt/dashboard-helpers';
import { toWibDateString } from '@/lib/cbt/exams-helpers';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
};

function jsonNoStore(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE_HEADERS });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

const SchedulePayloadSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(3, 'Nama jadwal ujian minimal 3 karakter.').max(160),
  category: z.enum(['KUIS_HARIAN', 'PH', 'PTS_STS', 'PAS_SAS', 'UJIAN_MADRASAH', 'TRYOUT']),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal mulai harus YYYY-MM-DD.'),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal selesai harus YYYY-MM-DD.'),
  exam_period_id: z.string().uuid().nullable().optional(),
});

export async function GET() {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_TEACHER_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore({
      ok: false,
      configured: false,
      message: canManageConfig
        ? diag.message
        : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      isAdmin: hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE),
      activeYear: null,
      examPeriods: [],
      schedules: [],
    });
  }
  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama belum dikonfigurasi.' }, 503);
  }

  try {
    const isAdmin = hasAnyRole(session, PERMISSIONS.CBT_ADMIN_MANAGE);
    const mainDb = createSupabaseAdminClient();
    const cbtDb = createCbtSupabaseAdminClient();

    const [{ data: activeYear }, { data: examPeriods }, { data: schedules, error: schedErr }, { data: exams }] =
      await Promise.all([
        mainDb
          .from('academic_years')
          .select('id, name, semester')
          .eq('is_active', true)
          .limit(1)
          .maybeSingle(),
        mainDb
          .from('exam_periods')
          .select('id, name, start_date, end_date')
          .order('start_date', { ascending: false })
          .limit(30),
        cbtDb
          .from('cbt_exam_schedules')
          .select('*')
          .order('start_date', { ascending: false })
          .order('created_at', { ascending: false }),
        cbtDb
          .from('cbt_exams')
          .select('id, schedule_id, subject_id, grade_level, status, created_by'),
      ]);

    if (schedErr) {
      return withNoStore(
        apiErrorResponse(schedErr, 'Gagal memuat jadwal induk CBT.', 500, 'GET /api/cbt/schedules')
      );
    }

    const periodMap = new Map((examPeriods || []).map((p) => [p.id as string, p.name as string]));
    const taughtSubjectIds = new Set(session.teacherAssignments?.taughtSubjectIds || []);

    const statsBySchedule = new Map<
      string,
      {
        exam_count: number;
        active_count: number;
        draft_count: number;
        closed_count: number;
        grade_levels: Set<string>;
      }
    >();

    for (const ex of exams || []) {
      const sid = (ex.schedule_id as string | null) ?? null;
      if (!sid) continue;

      const hasAccess =
        isAdmin ||
        taughtSubjectIds.has(String(ex.subject_id || '')) ||
        ex.created_by === session.userId;

      if (!hasAccess) continue;

      const entry = statsBySchedule.get(sid) || {
        exam_count: 0,
        active_count: 0,
        draft_count: 0,
        closed_count: 0,
        grade_levels: new Set<string>(),
      };
      entry.exam_count += 1;
      if (ex.status === 'ACTIVE') entry.active_count += 1;
      else if (ex.status === 'DRAFT') entry.draft_count += 1;
      else entry.closed_count += 1;
      if (ex.grade_level) entry.grade_levels.add(String(ex.grade_level));
      statsBySchedule.set(sid, entry);
    }

    const enriched = (schedules || [])
      .filter((sc) => {
        if (isAdmin) return true;
        const st = statsBySchedule.get(sc.id as string);
        return Boolean(st && st.exam_count > 0);
      })
      .map((sc) => {
        const st = statsBySchedule.get(sc.id as string);
        return {
          ...sc,
          exam_period_name: sc.exam_period_id ? periodMap.get(sc.exam_period_id as string) || null : null,
          exam_count: st?.exam_count ?? 0,
          active_count: st?.active_count ?? 0,
          draft_count: st?.draft_count ?? 0,
          closed_count: st?.closed_count ?? 0,
          grade_levels: Array.from(st?.grade_levels || []).sort((a, b) =>
            a.localeCompare(b, 'id', { numeric: true })
          ),
        };
      });

    return jsonNoStore({
      ok: true,
      configured: true,
      isAdmin,
      activeYear: activeYear ?? null,
      examPeriods: examPeriods || [],
      schedules: enriched,
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memuat jadwal induk CBT.', 500, 'GET /api/cbt/schedules')
    );
  }
}

export async function POST(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_ADMIN_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        error: canManageConfig
          ? diag.message
          : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      },
      503
    );
  }
  if (!isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Database utama belum dikonfigurasi.' }, 503);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Format body JSON tidak valid.' }, 400);
  }

  try {
    const parsed = SchedulePayloadSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        { error: 'Data jadwal ujian induk tidak valid.', details: parsed.error.flatten() },
        400
      );
    }

    const v = parsed.data;
    if (v.end_date < v.start_date) {
      return jsonNoStore(
        { error: 'Tanggal selesai harus sama atau lebih besar dari tanggal mulai.' },
        400
      );
    }

    const mainDb = createSupabaseAdminClient();
    const { data: activeYear } = await mainDb
      .from('academic_years')
      .select('id, name, semester')
      .eq('is_active', true)
      .limit(1)
      .maybeSingle();

    if (!activeYear?.id) {
      return jsonNoStore(
        { error: 'Tahun pelajaran aktif belum ditetapkan di database utama.' },
        400
      );
    }

    const semesterVal = String(activeYear.semester || 'GANJIL').toUpperCase() === 'GENAP' ? 'GENAP' : 'GANJIL';

    const cbtDb = createCbtSupabaseAdminClient();
    const { data, error } = await cbtDb
      .from('cbt_exam_schedules')
      .insert({
        name: v.name,
        category: v.category,
        academic_year_id: activeYear.id,
        academic_year_name: String(activeYear.name || ''),
        semester: semesterVal,
        start_date: v.start_date,
        end_date: v.end_date,
        exam_period_id: v.exam_period_id || null,
        created_by: session.userId,
        created_by_name: session.fullName || session.email || 'Admin',
      })
      .select('*')
      .single();

    if (error) {
      return withNoStore(
        apiErrorResponse(error, 'Gagal membuat jadwal ujian induk.', 500, 'POST /api/cbt/schedules')
      );
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'CREATE_SCHEDULE',
      targetType: 'cbt_exam_schedules',
      targetId: data.id as string,
      summary: `Membuat jadwal induk "${v.name}" (${v.start_date} s.d. ${v.end_date}) — TA ${activeYear.name} (${semesterVal})`,
    });

    return jsonNoStore({ ok: true, schedule: data }, 201);
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal membuat jadwal ujian induk.', 500, 'POST /api/cbt/schedules')
    );
  }
}

export async function PUT(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_ADMIN_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        error: canManageConfig
          ? diag.message
          : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      },
      503
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Format body JSON tidak valid.' }, 400);
  }

  try {
    const parsed = SchedulePayloadSchema.safeParse(body);
    if (!parsed.success || !parsed.data.id) {
      return jsonNoStore({ error: 'Data pembaruan jadwal induk tidak valid.' }, 400);
    }

    const v = parsed.data;
    const scheduleId = v.id!;
    if (v.end_date < v.start_date) {
      return jsonNoStore(
        { error: 'Tanggal selesai harus sama atau lebih besar dari tanggal mulai.' },
        400
      );
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const [{ data: existing }, { data: children }] = await Promise.all([
      cbtDb.from('cbt_exam_schedules').select('*').eq('id', scheduleId).maybeSingle(),
      cbtDb
        .from('cbt_exams')
        .select('id, title, start_at, end_at')
        .eq('schedule_id', scheduleId),
    ]);

    if (!existing) {
      return jsonNoStore({ error: 'Jadwal ujian induk tidak ditemukan.' }, 404);
    }

    const conflicts: string[] = [];
    for (const ch of children || []) {
      const startWib = toWibDateString(String(ch.start_at || ''));
      const endWib = toWibDateString(String(ch.end_at || ''));
      if (!startWib || !endWib || startWib < v.start_date || endWib > v.end_date) {
        conflicts.push(`${ch.title} (${startWib || '?'} s.d. ${endWib || '?'})`);
      }
    }

    if (conflicts.length > 0) {
      return jsonNoStore(
        {
          error: `Rentang tanggal jadwal induk tidak dapat dipersempit karena masih ada jadwal mapel di luar rentang baru (${v.start_date} s.d. ${v.end_date}): ${conflicts.slice(0, 3).join('; ')}${conflicts.length > 3 ? ` dan ${conflicts.length - 3} lainnya` : ''}. Ubah jadwal mapel tersebut terlebih dahulu.`,
        },
        400
      );
    }

    const { data, error } = await cbtDb
      .from('cbt_exam_schedules')
      .update({
        name: v.name,
        category: v.category,
        start_date: v.start_date,
        end_date: v.end_date,
        exam_period_id: v.exam_period_id || null,
      })
      .eq('id', scheduleId)
      .select('*')
      .single();

    if (error) {
      return withNoStore(
        apiErrorResponse(error, 'Gagal memperbarui jadwal induk.', 500, 'PUT /api/cbt/schedules')
      );
    }

    // Sinkronkan kategori & periode ujian resmi ke item mapel di bawah jadwal induk ini
    await cbtDb
      .from('cbt_exams')
      .update({
        category: v.category,
        exam_period_id: v.exam_period_id || null,
      })
      .eq('schedule_id', scheduleId);

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'UPDATE_SCHEDULE',
      targetType: 'cbt_exam_schedules',
      targetId: scheduleId,
      summary: `Memperbarui jadwal induk "${v.name}" (${v.start_date} s.d. ${v.end_date})`,
    });

    return jsonNoStore({ ok: true, schedule: data });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memperbarui jadwal induk.', 500, 'PUT /api/cbt/schedules')
    );
  }
}

export async function DELETE(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(PERMISSIONS.CBT_ADMIN_MANAGE);
  if (errorResponse || !session) {
    return errorResponse ? withNoStore(errorResponse) : jsonNoStore({ error: 'Unauthorized' }, 401);
  }

  const canManageConfig = hasAnyRole(session, PERMISSIONS.CBT_CONFIG_MANAGE);
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    return jsonNoStore(
      {
        error: canManageConfig
          ? diag.message
          : 'Layanan database CBT sedang dalam konfigurasi oleh Administrator.',
      },
      503
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const id = (searchParams.get('id') || '').trim();
    if (!id) {
      return jsonNoStore({ error: 'ID jadwal induk wajib disertakan.' }, 400);
    }
    if (!isValidUuid(id)) {
      return jsonNoStore({ error: 'ID jadwal induk tidak valid.' }, 400);
    }

    const cbtDb = createCbtSupabaseAdminClient();
    const { data: existing } = await cbtDb
      .from('cbt_exam_schedules')
      .select('id, name')
      .eq('id', id)
      .maybeSingle();

    if (!existing) {
      return jsonNoStore({ error: 'Jadwal ujian induk tidak ditemukan.' }, 404);
    }

    const { data: children } = await cbtDb.from('cbt_exams').select('id').eq('schedule_id', id);
    const childIds = (children || []).map((c) => c.id as string);

    if (childIds.length > 0) {
      const { count: attemptCount } = await cbtDb
        .from('cbt_attempts')
        .select('id', { count: 'exact', head: true })
        .in('exam_id', childIds);
      if ((attemptCount ?? 0) > 0) {
        return jsonNoStore(
          {
            error:
              'Jadwal induk tidak dapat dihapus karena sudah ada peserta yang mengerjakan ujian di dalamnya.',
          },
          400
        );
      }
    }

    const { error } = await cbtDb.from('cbt_exam_schedules').delete().eq('id', id);
    if (error) {
      return withNoStore(
        apiErrorResponse(error, 'Gagal menghapus jadwal induk.', 500, 'DELETE /api/cbt/schedules')
      );
    }

    await logCbtAdminActivity(cbtDb, {
      session,
      action: 'DELETE_SCHEDULE',
      targetType: 'cbt_exam_schedules',
      targetId: id,
      summary: `Menghapus jadwal ujian induk "${existing.name}"`,
    });

    return jsonNoStore({ ok: true });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal menghapus jadwal induk.', 500, 'DELETE /api/cbt/schedules')
    );
  }
}
