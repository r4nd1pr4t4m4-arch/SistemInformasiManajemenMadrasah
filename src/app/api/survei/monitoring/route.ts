import { NextRequest, NextResponse } from 'next/server';
import { PERMISSIONS, requireApiRoles } from '@/lib/auth/api-guard';
import { hasAnyRole } from '@/lib/auth/session';
import { apiErrorResponse } from '@/lib/security/api-error';
import {
  classifySurveyGtkCategory,
  type SurveyRespondentGroup,
} from '@/lib/domain/survei';
import type { AppRole } from '@/types/database';
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from '@/lib/supabase/admin';
import {
  createSurveySupabaseAdminClient,
  diagnoseSurveySupabaseKey,
} from '@/lib/supabase/survey-admin';
import {
  fetchAllSupabaseRows,
  syncSurveyPeriodSchedules,
  UUID_REGEX,
} from '@/lib/survei/server-service';

interface MonitoringRow {
  entityId: string;
  name: string;
  identifier: string | null; // NIS / NIP
  classroomId: string | null;
  classroomName: string;
  gtkCategory: string | null;
  status: 'TUNTAS' | 'PROGRES' | 'BELUM';
  completedItemsCount: number;
  totalRequiredItems: number | null;
  completedAt: string | null;
}

/**
 * GET /api/survei/monitoring?periodId=<uuid>&group=SISWA|GTK|ORANG_TUA&classroomId=<optional>
 * Hanya memantau status administratif (TUNTAS / PROGRES / BELUM) — TIDAK pernah menyentuh
 * jawaban anonim maupun status QC personal demi etika privasi.
 */
export async function GET(request: NextRequest) {
  const { session, errorResponse } = await requireApiRoles(
    PERMISSIONS.SURVEI_MONITOR_PARTICIPATION
  );
  if (errorResponse) return errorResponse;

  const keyDiag = diagnoseSurveySupabaseKey();
  if (!keyDiag.ok) {
    return NextResponse.json({
      configured: false,
      configError: keyDiag.message,
      periods: [],
      selectedPeriod: null,
      effectiveClassroomId: '',
      classrooms: [],
      rows: [],
      summary: { total: 0, tuntas: 0, progres: 0, belum: 0, ratePct: 0 },
      classroomSummaries: [],
      homeroomRestricted: false,
    });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Konfigurasi database utama (DB-1) belum lengkap.' },
      { status: 503 }
    );
  }

  try {
    const mainDb = createSupabaseAdminClient();
    const surveyDb = createSurveySupabaseAdminClient();
    await syncSurveyPeriodSchedules(surveyDb);

    const isFullScope = hasAnyRole(session, PERMISSIONS.SURVEI_MONITOR_FULL_SCOPE);
    const rawGroup = (
      request.nextUrl.searchParams.get('group') || 'SISWA'
    ).toUpperCase() as SurveyRespondentGroup;
    const requestedGroup: SurveyRespondentGroup =
      rawGroup === 'GTK' || rawGroup === 'ORANG_TUA' ? rawGroup : 'SISWA';

    // Wali Kelas murni hanya boleh memantau SISWA & ORANG_TUA di rombel binaannya
    const effectiveGroup: SurveyRespondentGroup =
      !isFullScope && requestedGroup === 'GTK' ? 'SISWA' : requestedGroup;

    const { data: periodsData, error: periodsErr } = await surveyDb
      .from('survey_periods')
      .select('id, academic_year_id, academic_year_label, semester, title, status')
      .order('created_at', { ascending: false });

    if (periodsErr) {
      return apiErrorResponse(
        periodsErr,
        'Gagal memuat periode survei dari DB Survei.',
        503,
        'GET /api/survei/monitoring (periods)'
      );
    }

    const periods = periodsData ?? [];
    const rawPeriodId = request.nextUrl.searchParams.get('periodId');
    const requestedPeriodId =
      rawPeriodId && UUID_REGEX.test(rawPeriodId) ? rawPeriodId : null;
    const selectedPeriod =
      (requestedPeriodId
        ? periods.find((p) => p.id === requestedPeriodId)
        : null) ??
      periods.find((p) => p.status === 'OPEN') ??
      periods[0] ??
      null;

    if (!selectedPeriod) {
      return NextResponse.json({
        configured: true,
        periods: [],
        selectedPeriod: null,
        effectiveClassroomId: '',
        classrooms: [],
        rows: [],
        summary: { total: 0, tuntas: 0, progres: 0, belum: 0, ratePct: 0 },
        classroomSummaries: [],
        homeroomRestricted: !isFullScope,
      });
    }

    // Jika Wali Kelas murni, cari rombel binaan berdasarkan homeroom_teacher_id (fail-closed)
    let allowedClassroomIds: Set<string> | null = null;
    if (!isFullScope) {
      const { data: myGtk, error: myGtkErr } = await mainDb
        .from('teachers_staff')
        .select('id')
        .eq('profile_id', session.userId)
        .maybeSingle();

      if (myGtkErr) {
        return apiErrorResponse(
          myGtkErr,
          'Gagal memverifikasi data GTK wali kelas.',
          503,
          'GET /api/survei/monitoring (homeroom gtk)'
        );
      }

      let myRooms: Array<{ id: string }> = [];
      if (myGtk) {
        const { data: roomsData, error: myRoomsErr } = await mainDb
          .from('classrooms')
          .select('id')
          .eq('academic_year_id', selectedPeriod.academic_year_id)
          .eq('homeroom_teacher_id', myGtk.id);

        if (myRoomsErr) {
          return apiErrorResponse(
            myRoomsErr,
            'Gagal memuat daftar rombel binaan wali kelas.',
            503,
            'GET /api/survei/monitoring (homeroom rooms)'
          );
        }
        myRooms = roomsData ?? [];
      }

      allowedClassroomIds = new Set(myRooms.map((r) => r.id as string));
    }

    type CompletionRow = {
      entity_id: string;
      status: 'PROGRES' | 'TUNTAS';
      completed_items_count: number;
      total_required_items: number | null;
      completed_at: string | null;
    };

    // Ambil status ketuntasan dari DB-2 untuk periode & kelompok terpilih (paginasi aman > 1000 baris)
    const { data: completionRows, error: completionErr } =
      await fetchAllSupabaseRows<CompletionRow>((from, to) =>
        surveyDb
          .from('survey_completion_status')
          .select(
            'entity_id, status, completed_items_count, total_required_items, completed_at'
          )
          .eq('period_id', selectedPeriod.id)
          .eq('respondent_group', effectiveGroup)
          .order('id', { ascending: true })
          .range(from, to)
      );

    if (completionErr) {
      return apiErrorResponse(
        completionErr,
        'Gagal memuat status ketuntasan dari DB Survei.',
        503,
        'GET /api/survei/monitoring (completion_status)'
      );
    }

    const statusByEntity = new Map(
      completionRows.map((row) => [row.entity_id, row])
    );

    const rawClassroomId =
      request.nextUrl.searchParams.get('classroomId') || '';
    const requestedClassroomId =
      rawClassroomId && UUID_REGEX.test(rawClassroomId) ? rawClassroomId : '';

    let classrooms: Array<{ id: string; name: string; grade_level: string }> =
      [];
    let effectiveClassroomId = '';
    let rows: MonitoringRow[] = [];
    let classroomSummaries: Array<{
      classroomId: string;
      classroomName: string;
      total: number;
      tuntas: number;
      ratePct: number;
    }> = [];

    if (effectiveGroup === 'SISWA' || effectiveGroup === 'ORANG_TUA') {
      type EnrollmentJoinRow = {
        student_id: string;
        classroom_id: string;
        students:
          | { id: string; full_name: string; nis: string | null; status: string }
          | Array<{ id: string; full_name: string; nis: string | null; status: string }>
          | null;
        classrooms:
          | { id: string; name: string }
          | Array<{ id: string; name: string }>
          | null;
      };

      const [roomsRes, enrollmentsRes] = await Promise.all([
        mainDb
          .from('classrooms')
          .select('id, name, grade_level')
          .eq('academic_year_id', selectedPeriod.academic_year_id)
          .order('grade_level', { ascending: true })
          .order('name', { ascending: true }),
        fetchAllSupabaseRows<EnrollmentJoinRow>((from, to) =>
          mainDb
            .from('student_enrollments')
            .select(
              'student_id, classroom_id, students(id, full_name, nis, status), classrooms(id, name)'
            )
            .eq('academic_year_id', selectedPeriod.academic_year_id)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true })
            .range(from, to)
        ),
      ]);

      if (roomsRes.error || enrollmentsRes.error) {
        return apiErrorResponse(
          roomsRes.error ?? enrollmentsRes.error,
          'Gagal memuat data rombel atau siswa dari database utama.',
          503,
          'GET /api/survei/monitoring (students)'
        );
      }

      classrooms = (roomsRes.data ?? []).filter((r) =>
        allowedClassroomIds ? allowedClassroomIds.has(r.id) : true
      );

      effectiveClassroomId =
        requestedClassroomId &&
        classrooms.some((c) => c.id === requestedClassroomId)
          ? requestedClassroomId
          : '';

      const seenStudentIds = new Set<string>();
      const allEnrolled: MonitoringRow[] = [];
      for (const enr of enrollmentsRes.data) {
        const st = Array.isArray(enr.students) ? enr.students[0] : enr.students;
        if (!st || st.status !== 'AKTIF' || seenStudentIds.has(st.id)) {
          continue;
        }
        seenStudentIds.add(st.id);

        if (allowedClassroomIds && !allowedClassroomIds.has(enr.classroom_id)) {
          continue;
        }

        const cls = Array.isArray(enr.classrooms)
          ? enr.classrooms[0]
          : enr.classrooms;

        const comp = statusByEntity.get(st.id);
        allEnrolled.push({
          entityId: st.id,
          name:
            effectiveGroup === 'ORANG_TUA'
              ? `Orang Tua dari ${st.full_name}`
              : st.full_name,
          identifier: st.nis,
          classroomId: cls?.id ?? enr.classroom_id,
          classroomName: cls?.name ?? '-',
          gtkCategory: null,
          status:
            comp?.status === 'TUNTAS'
              ? 'TUNTAS'
              : comp
              ? 'PROGRES'
              : 'BELUM',
          completedItemsCount: comp?.completed_items_count ?? 0,
          totalRequiredItems: comp?.total_required_items ?? null,
          completedAt: comp?.completed_at ?? null,
        });
      }

      // Hitung rekap per rombel sebelum filter classroomId
      const roomMap = new Map<
        string,
        { classroomId: string; classroomName: string; total: number; tuntas: number }
      >();
      for (const r of classrooms) {
        roomMap.set(r.id, {
          classroomId: r.id,
          classroomName: r.name,
          total: 0,
          tuntas: 0,
        });
      }
      for (const item of allEnrolled) {
        if (!item.classroomId) continue;
        const bucket = roomMap.get(item.classroomId);
        if (bucket) {
          bucket.total++;
          if (item.status === 'TUNTAS') bucket.tuntas++;
        }
      }
      classroomSummaries = Array.from(roomMap.values()).map((b) => ({
        ...b,
        ratePct: b.total > 0 ? Math.round((b.tuntas / b.total) * 100) : 0,
      }));

      rows = allEnrolled
        .filter((item) =>
          effectiveClassroomId ? item.classroomId === effectiveClassroomId : true
        )
        .sort(
          (a, b) =>
            a.classroomName.localeCompare(b.classroomName) ||
            a.name.localeCompare(b.name)
        );
    } else {
      // GTK
      const [gtkRes, schedRes, headRoleRes, headProfileRes] = await Promise.all([
        mainDb
          .from('teachers_staff')
          .select('id, profile_id, staff_type, full_name, nip, is_active')
          .eq('is_active', true)
          .order('full_name', { ascending: true }),
        mainDb
          .from('schedules')
          .select('teacher_id')
          .eq('academic_year_id', selectedPeriod.academic_year_id),
        mainDb
          .from('user_roles')
          .select('user_id')
          .eq('role', 'KEPALA_LEMBAGA'),
        mainDb
          .from('profiles')
          .select('id')
          .eq('primary_role', 'KEPALA_LEMBAGA'),
      ]);

      if (
        gtkRes.error ||
        schedRes.error ||
        headRoleRes.error ||
        headProfileRes.error
      ) {
        return apiErrorResponse(
          gtkRes.error ??
            schedRes.error ??
            headRoleRes.error ??
            headProfileRes.error,
          'Gagal memuat data GTK dari database utama.',
          503,
          'GET /api/survei/monitoring (gtk)'
        );
      }

      const teachingIds = new Set(
        (schedRes.data ?? []).map((s) => s.teacher_id as string)
      );
      const headUserIds = new Set<string>([
        ...(headRoleRes.data ?? []).map((r) => r.user_id as string),
        ...(headProfileRes.data ?? []).map((p) => p.id as string),
      ]);

      rows = (gtkRes.data ?? []).map((g) => {
        const roles: AppRole[] =
          g.profile_id && headUserIds.has(g.profile_id)
            ? ['KEPALA_LEMBAGA']
            : [];
        const category = classifySurveyGtkCategory({
          staffType: g.staff_type,
          roles,
          hasActiveTeachingSchedule: teachingIds.has(g.id),
        });
        const comp = statusByEntity.get(g.id);
        return {
          entityId: g.id,
          name: g.full_name,
          identifier: g.nip,
          classroomId: null,
          classroomName: '-',
          gtkCategory: category,
          status:
            comp?.status === 'TUNTAS'
              ? 'TUNTAS'
              : comp
              ? 'PROGRES'
              : 'BELUM',
          completedItemsCount: comp?.completed_items_count ?? 0,
          totalRequiredItems: comp?.total_required_items ?? null,
          completedAt: comp?.completed_at ?? null,
        };
      });
    }

    const total = rows.length;
    const tuntas = rows.filter((r) => r.status === 'TUNTAS').length;
    const progres = rows.filter((r) => r.status === 'PROGRES').length;
    const belum = rows.filter((r) => r.status === 'BELUM').length;

    return NextResponse.json({
      configured: true,
      periods,
      selectedPeriod,
      effectiveGroup,
      effectiveClassroomId,
      classrooms,
      rows,
      summary: {
        total,
        tuntas,
        progres,
        belum,
        ratePct: total > 0 ? Math.round((tuntas / total) * 100) : 0,
      },
      classroomSummaries,
      homeroomRestricted: !isFullScope,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat data monitoring ketuntasan survei.',
      500,
      'GET /api/survei/monitoring'
    );
  }
}
