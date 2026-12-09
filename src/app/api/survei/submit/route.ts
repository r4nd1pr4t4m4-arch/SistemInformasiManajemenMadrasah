import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { apiErrorResponse } from '@/lib/security/api-error';
import { incrementRateLimit } from '@/lib/security/rate-limit';
import {
  calculateRequiredSurveyItemCount,
  type SurveyModuleCode,
} from '@/lib/domain/survei';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createSurveySupabaseAdminClient,
  isSurveySupabaseConfigured,
} from '@/lib/supabase/survey-admin';
import {
  getActiveOpenSurveyPeriod,
  processSurveyModuleSubmission,
  resolveGtkSurveyContext,
  resolveParentSurveyContext,
  resolveStudentSurveyContext,
} from '@/lib/survei/server-service';

const submitSchema = z.object({
  respondentGroup: z.enum(['SISWA', 'GTK', 'ORANG_TUA']),
  moduleCode: z.enum([
    'SISWA_UMUM',
    'SISWA_MAPEL',
    'SISWA_RUTIN',
    'SISWA_REFLEKSI',
    'GTK_UMUM',
    'GTK_SEJAWAT',
    'GTK_REFLEKSI',
    'ORTU_UMUM',
    'ORTU_REFLEKSI',
  ]),
  targetKey: z.string().trim().min(1).max(160).default('GENERAL'),
  studentId: z.string().uuid().optional().nullable(),
  qcStartToken: z.string().max(500).optional().nullable(),
  answers: z.record(z.string(), z.unknown()),
});

const ALLOWED_MODULES_BY_GROUP: Record<
  'SISWA' | 'GTK' | 'ORANG_TUA',
  readonly SurveyModuleCode[]
> = {
  SISWA: ['SISWA_UMUM', 'SISWA_MAPEL', 'SISWA_RUTIN', 'SISWA_REFLEKSI'],
  GTK: ['GTK_UMUM', 'GTK_SEJAWAT', 'GTK_REFLEKSI'],
  ORANG_TUA: ['ORTU_UMUM', 'ORTU_REFLEKSI'],
};

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

export async function POST(request: NextRequest) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const rateLimit = await incrementRateLimit(`survei-submit:${session.userId}`, {
    ttlSeconds: 60,
    lockoutThreshold: 40,
    lockoutDurationMs: 60_000,
  });
  if (rateLimit.lockedUntil && rateLimit.lockedUntil > Date.now()) {
    return NextResponse.json(
      { error: 'Terlalu banyak pengiriman dalam waktu singkat. Coba lagi sebentar.' },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Survei (DB-2) belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const body = await request.json().catch(() => null);
    const parsed = submitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Payload survei tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { respondentGroup, moduleCode, targetKey, studentId, qcStartToken, answers } =
      parsed.data;

    if (!ALLOWED_MODULES_BY_GROUP[respondentGroup].includes(moduleCode)) {
      return NextResponse.json(
        { error: 'Kode modul tidak sesuai dengan kelompok responden.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Validasi peran
    if (respondentGroup === 'SISWA' && !hasAnyRole(session, ['SISWA', 'SUPERADMIN'])) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403, headers: NO_STORE_HEADERS });
    }
    if (
      respondentGroup === 'ORANG_TUA' &&
      !hasAnyRole(session, ['ORANG_TUA', 'SUPERADMIN'])
    ) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403, headers: NO_STORE_HEADERS });
    }
    if (
      respondentGroup === 'GTK' &&
      !hasAnyRole(session, [...PERMISSIONS.GTK_PERSONAL_VIEW, 'SUPERADMIN'])
    ) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403, headers: NO_STORE_HEADERS });
    }

    const mainDb = createSupabaseAdminClient();
    const surveyDb = createSurveySupabaseAdminClient();

    const activePeriod = await getActiveOpenSurveyPeriod(surveyDb);
    if (!activePeriod) {
      return NextResponse.json(
        { error: 'Saat ini tidak ada periode survei yang sedang dibuka.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    // ------------------------------------------------------------------------
    // 1. SUBMIT SISWA
    // ------------------------------------------------------------------------
    if (respondentGroup === 'SISWA') {
      const ctx = await resolveStudentSurveyContext(
        mainDb,
        surveyDb,
        activePeriod,
        session.userId
      );
      if (!ctx) {
        return NextResponse.json(
          { error: 'Data siswa tidak ditemukan.' },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }

      let targetSubjectId: string | null = null;
      let targetSubjectName: string | null = null;
      let targetGtkId: string | null = null;
      let targetGtkName: string | null = null;

      if (moduleCode === 'SISWA_MAPEL') {
        const assigned = ctx.assignedSubjects.find(
          (s) => s.targetKey === targetKey
        );
        if (!assigned) {
          return NextResponse.json(
            { error: 'Mata pelajaran tersebut tidak termasuk kuota evaluasi Anda.' },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        targetSubjectId = assigned.subjectId;
        targetSubjectName = assigned.subjectName;
        targetGtkId = assigned.teacherId;
        targetGtkName = assigned.teacherName;
      }

      const outcome = await processSurveyModuleSubmission({
        surveyDb,
        period: activePeriod,
        respondentGroup: 'SISWA',
        entityId: ctx.student.id,
        entityNameSnapshot: ctx.student.fullName,
        classroomId: ctx.classroom?.id ?? null,
        classroomNameSnapshot: ctx.classroom?.name ?? null,
        gtkCategory: null,
        moduleCode,
        targetKey: moduleCode === 'SISWA_MAPEL' ? targetKey : 'GENERAL',
        targetSubjectId,
        targetSubjectNameSnapshot: targetSubjectName,
        targetGtkId,
        targetGtkNameSnapshot: targetGtkName,
        totalRequiredItems: calculateRequiredSurveyItemCount({
          respondentGroup: 'SISWA',
          assignedSubjectCount: ctx.assignedSubjects.length,
        }),
        expectedSubmoduleTotalItems: ctx.assignedSubjects.length,
        rawAnswers: answers,
        qcStartToken,
      });

      if (!outcome.ok) {
        return NextResponse.json(
          { error: outcome.error, fieldErrors: outcome.fieldErrors },
          { status: outcome.status, headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json(outcome, { headers: NO_STORE_HEADERS });
    }

    // ------------------------------------------------------------------------
    // 2. SUBMIT GTK
    // ------------------------------------------------------------------------
    if (respondentGroup === 'GTK') {
      const ctx = await resolveGtkSurveyContext(
        mainDb,
        activePeriod,
        session.userId,
        session.roles
      );
      if (!ctx) {
        return NextResponse.json(
          { error: 'Data GTK tidak ditemukan.' },
          { status: 404, headers: NO_STORE_HEADERS }
        );
      }

      let targetGtkId: string | null = null;
      let targetGtkName: string | null = null;

      if (moduleCode === 'GTK_SEJAWAT') {
        if (ctx.gtkCategory === 'TENDIK') {
          return NextResponse.json(
            { error: 'Tenaga Kependidikan tidak mengisi modul penilaian rekan sejawat.' },
            { status: 403, headers: NO_STORE_HEADERS }
          );
        }
        const peer = ctx.peerTeachers.find((p) => p.targetKey === targetKey);
        if (!peer) {
          return NextResponse.json(
            { error: 'Target rekan sejawat tidak valid.' },
            { status: 400, headers: NO_STORE_HEADERS }
          );
        }
        targetGtkId = peer.teacherId;
        targetGtkName = peer.teacherName;
      }

      const outcome = await processSurveyModuleSubmission({
        surveyDb,
        period: activePeriod,
        respondentGroup: 'GTK',
        entityId: ctx.gtk.id,
        entityNameSnapshot: ctx.gtk.fullName,
        classroomId: null,
        classroomNameSnapshot: null,
        gtkCategory: ctx.gtkCategory,
        moduleCode,
        targetKey: moduleCode === 'GTK_SEJAWAT' ? targetKey : 'GENERAL',
        targetGtkId,
        targetGtkNameSnapshot: targetGtkName,
        totalRequiredItems: calculateRequiredSurveyItemCount({
          respondentGroup: 'GTK',
          gtkCategory: ctx.gtkCategory,
          targetPeerTeacherCount: ctx.peerTeachers.length,
        }),
        expectedSubmoduleTotalItems: ctx.peerTeachers.length,
        rawAnswers: answers,
        qcStartToken,
      });

      if (!outcome.ok) {
        return NextResponse.json(
          { error: outcome.error, fieldErrors: outcome.fieldErrors },
          { status: outcome.status, headers: NO_STORE_HEADERS }
        );
      }

      return NextResponse.json(outcome, { headers: NO_STORE_HEADERS });
    }

    // ------------------------------------------------------------------------
    // 3. SUBMIT ORANG TUA (PORTAL LOGIN)
    // ------------------------------------------------------------------------
    const parentCtx = await resolveParentSurveyContext(
      mainDb,
      activePeriod,
      session.userId,
      studentId
    );
    if (
      studentId &&
      !parentCtx.children.some((c) => c.studentId === studentId)
    ) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin mengirim survei untuk siswa tersebut.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
    if (!parentCtx.selectedChild) {
      return NextResponse.json(
        { error: 'Data anak tidak ditemukan pada akun Orang Tua Anda.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const child = parentCtx.selectedChild;
    const outcome = await processSurveyModuleSubmission({
      surveyDb,
      period: activePeriod,
      respondentGroup: 'ORANG_TUA',
      entityId: child.studentId,
      entityNameSnapshot: `Orang Tua dari ${child.fullName}`,
      classroomId: child.classroomId,
      classroomNameSnapshot: child.classroomName,
      gtkCategory: null,
      moduleCode,
      targetKey: 'GENERAL',
      totalRequiredItems: 2,
      rawAnswers: answers,
      qcStartToken,
    });

    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error, fieldErrors: outcome.fieldErrors },
        { status: outcome.status, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(outcome, { headers: NO_STORE_HEADERS });
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal menyimpan jawaban survei.',
      500,
      'POST /api/survei/submit'
    );
  }
}

