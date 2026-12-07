import { NextRequest, NextResponse } from 'next/server';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { apiErrorResponse } from '@/lib/security/api-error';
import { UUID_REGEX } from '@/lib/storage/safe-file-proxy';
import {
  calculateRequiredSurveyItemCount,
  filterSurveyQuestionsForRespondent,
  type SurveyModuleCode,
  type SurveyRespondentGroup,
} from '@/lib/domain/survei';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createSurveySupabaseAdminClient,
  getSurveyAnonymityPepper,
  isSurveySupabaseConfigured,
} from '@/lib/supabase/survey-admin';
import {
  buildStartTokenMap,
  getActiveOpenSurveyPeriod,
  getCompletedItemKeySet,
  getSurveyQuestionsForGroup,
  resolveGtkSurveyContext,
  resolveParentSurveyContext,
  resolveStudentSurveyContext,
} from '@/lib/survei/server-service';
import { buildSurveyRespondentToken } from '@/lib/domain/survei';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const VALID_GROUPS = new Set<SurveyRespondentGroup>([
  'SISWA',
  'GTK',
  'ORANG_TUA',
]);

/**
 * GET /api/survei/me?group=SISWA|GTK|ORANG_TUA&studentId=<optional-for-parent>
 * Parameter `group` eksplisit agar akun peran rangkap (mis. GURU + ORANG_TUA) tidak tertukar.
 */
export async function GET(request: NextRequest) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu untuk mengakses survei.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        activePeriod: null,
        message: 'Modul survei belum dikonfigurasi oleh operator sekolah.',
      },
      { headers: NO_STORE_HEADERS }
    );
  }

  const rawGroup = (
    request.nextUrl.searchParams.get('group') || ''
  ).toUpperCase() as SurveyRespondentGroup;

  if (!VALID_GROUPS.has(rawGroup)) {
    return NextResponse.json(
      { error: 'Parameter group wajib diisi (SISWA, GTK, atau ORANG_TUA).' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Validasi hak akses peran terhadap group yang diminta
  if (rawGroup === 'SISWA' && !hasAnyRole(session, ['SISWA', 'SUPERADMIN'])) {
    return NextResponse.json(
      { error: 'Akun Anda tidak memiliki akses Survei Siswa.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }
  if (
    rawGroup === 'ORANG_TUA' &&
    !hasAnyRole(session, ['ORANG_TUA', 'SUPERADMIN'])
  ) {
    return NextResponse.json(
      { error: 'Akun Anda tidak memiliki akses Survei Orang Tua.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }
  if (
    rawGroup === 'GTK' &&
    !hasAnyRole(session, [...PERMISSIONS.GTK_PERSONAL_VIEW, 'SUPERADMIN'])
  ) {
    return NextResponse.json(
      { error: 'Akun Anda tidak memiliki akses Survei GTK.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const mainDb = createSupabaseAdminClient();
    const surveyDb = createSurveySupabaseAdminClient();

    const activePeriod = await getActiveOpenSurveyPeriod(surveyDb);
    if (!activePeriod) {
      return NextResponse.json(
        {
          configured: true,
          activePeriod: null,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    const pepper = getSurveyAnonymityPepper();
    const allQuestions = await getSurveyQuestionsForGroup(surveyDb, rawGroup);

    // ------------------------------------------------------------------------
    // 1. KONTEKS SISWA
    // ------------------------------------------------------------------------
    if (rawGroup === 'SISWA') {
      const ctx = await resolveStudentSurveyContext(
        mainDb,
        surveyDb,
        activePeriod,
        session.userId
      );
      if (!ctx) {
        return NextResponse.json(
          {
            error:
              'Profil data siswa Anda belum terhubung dengan akun ini. Hubungi Operator/TU.',
          },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }

      const respondentToken = buildSurveyRespondentToken(
        activePeriod.id,
        'SISWA',
        ctx.student.id,
        pepper
      );
      const completedSet = await getCompletedItemKeySet(
        surveyDb,
        activePeriod.id,
        respondentToken
      );

      const totalRequired = calculateRequiredSurveyItemCount({
        respondentGroup: 'SISWA',
        assignedSubjectCount: ctx.assignedSubjects.length,
      });

      const itemsToToken: Array<{
        moduleCode: SurveyModuleCode;
        targetKey: string;
      }> = [
          { moduleCode: 'SISWA_UMUM', targetKey: 'GENERAL' },
          { moduleCode: 'SISWA_RUTIN', targetKey: 'GENERAL' },
          { moduleCode: 'SISWA_REFLEKSI', targetKey: 'GENERAL' },
          ...ctx.assignedSubjects.map((s) => ({
            moduleCode: 'SISWA_MAPEL' as SurveyModuleCode,
            targetKey: s.targetKey,
          })),
        ];

      return NextResponse.json(
        {
          configured: true,
          activePeriod,
          respondentGroup: 'SISWA',
          profile: {
            entityId: ctx.student.id,
            fullName: ctx.student.fullName,
            classroomName: ctx.classroom?.name ?? '-',
          },
          assignedSubjects: ctx.assignedSubjects,
          questions: filterSurveyQuestionsForRespondent(allQuestions, {
            respondentGroup: 'SISWA',
          }),
          completedKeys: Array.from(completedSet),
          totalRequiredItems: totalRequired,
          completedItemsCount: Math.min(completedSet.size, totalRequired),
          status: completedSet.size >= totalRequired ? 'TUNTAS' : 'PROGRES',
          startTokens: buildStartTokenMap(activePeriod.id, itemsToToken),
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // ------------------------------------------------------------------------
    // 2. KONTEKS GTK (GURU, TENDIK, KEPALA_LEMBAGA)
    // ------------------------------------------------------------------------
    if (rawGroup === 'GTK') {
      const ctx = await resolveGtkSurveyContext(
        mainDb,
        activePeriod,
        session.userId,
        session.roles
      );
      if (!ctx) {
        return NextResponse.json(
          {
            error:
              'Profil data GTK Anda belum terhubung dengan akun ini. Hubungi Operator/TU.',
          },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }

      const respondentToken = buildSurveyRespondentToken(
        activePeriod.id,
        'GTK',
        ctx.gtk.id,
        pepper
      );
      const completedSet = await getCompletedItemKeySet(
        surveyDb,
        activePeriod.id,
        respondentToken
      );

      const totalRequired = calculateRequiredSurveyItemCount({
        respondentGroup: 'GTK',
        gtkCategory: ctx.gtkCategory,
        targetPeerTeacherCount: ctx.peerTeachers.length,
      });

      const itemsToToken: Array<{
        moduleCode: SurveyModuleCode;
        targetKey: string;
      }> = [
          { moduleCode: 'GTK_UMUM', targetKey: 'GENERAL' },
          { moduleCode: 'GTK_REFLEKSI', targetKey: 'GENERAL' },
          ...ctx.peerTeachers.map((p) => ({
            moduleCode: 'GTK_SEJAWAT' as SurveyModuleCode,
            targetKey: p.targetKey,
          })),
        ];

      return NextResponse.json(
        {
          configured: true,
          activePeriod,
          respondentGroup: 'GTK',
          gtkCategory: ctx.gtkCategory,
          profile: {
            entityId: ctx.gtk.id,
            fullName: ctx.gtk.fullName,
            staffType: ctx.gtk.staffType,
          },
          peerTeachers: ctx.peerTeachers,
          questions: filterSurveyQuestionsForRespondent(allQuestions, {
            respondentGroup: 'GTK',
            gtkCategory: ctx.gtkCategory,
          }),
          completedKeys: Array.from(completedSet),
          totalRequiredItems: totalRequired,
          completedItemsCount: Math.min(completedSet.size, totalRequired),
          status: completedSet.size >= totalRequired ? 'TUNTAS' : 'PROGRES',
          startTokens: buildStartTokenMap(activePeriod.id, itemsToToken),
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // ------------------------------------------------------------------------
    // 3. KONTEKS ORANG TUA (Mendukung > 1 Anak)
    // ------------------------------------------------------------------------
    const requestedStudentId =
      request.nextUrl.searchParams.get('studentId')?.trim() || null;
    if (requestedStudentId && !UUID_REGEX.test(requestedStudentId)) {
      return NextResponse.json(
        { error: 'Parameter studentId tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const parentCtx = await resolveParentSurveyContext(
      mainDb,
      activePeriod,
      session.userId,
      requestedStudentId
    );

    if (
      requestedStudentId &&
      !parentCtx.children.some((c) => c.studentId === requestedStudentId)
    ) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin mengakses survei untuk siswa tersebut.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    if (!parentCtx.selectedChild) {
      return NextResponse.json(
        {
          error:
            'Belum ada data siswa aktif yang terhubung dengan akun Orang Tua Anda. Hubungi Operator/TU.',
        },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    // Hitung status per anak sekaligus simpan completedSet agar tidak query ganda untuk anak terpilih
    const childResults = await Promise.all(
      parentCtx.children.map(async (child) => {
        const token = buildSurveyRespondentToken(
          activePeriod.id,
          'ORANG_TUA',
          child.studentId,
          pepper
        );
        const set = await getCompletedItemKeySet(
          surveyDb,
          activePeriod.id,
          token
        );
        return {
          child: {
            ...child,
            completedCount: Math.min(set.size, 2),
            status: set.size >= 2 ? ('TUNTAS' as const) : ('PROGRES' as const),
          },
          completedSet: set,
        };
      })
    );

    const childrenWithStatus = childResults.map((r) => r.child);
    const selected = parentCtx.selectedChild;
    const completedSet =
      childResults.find((r) => r.child.studentId === selected.studentId)
        ?.completedSet ?? new Set<string>();

    return NextResponse.json(
      {
        configured: true,
        activePeriod,
        respondentGroup: 'ORANG_TUA',
        children: childrenWithStatus,
        selectedChild: selected,
        questions: filterSurveyQuestionsForRespondent(allQuestions, {
          respondentGroup: 'ORANG_TUA',
        }),
        completedKeys: Array.from(completedSet),
        totalRequiredItems: 2,
        completedItemsCount: Math.min(completedSet.size, 2),
        status: completedSet.size >= 2 ? 'TUNTAS' : 'PROGRES',
        startTokens: buildStartTokenMap(activePeriod.id, [
          { moduleCode: 'ORTU_UMUM', targetKey: 'GENERAL' },
          { moduleCode: 'ORTU_REFLEKSI', targetKey: 'GENERAL' },
        ]),
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat instrumen survei Anda.',
      500,
      'GET /api/survei/me'
    );
  }
}

