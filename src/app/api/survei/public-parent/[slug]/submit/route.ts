import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/security/api-error';
import { getRequestClientIp } from '@/lib/security/captcha-server';
import { incrementRateLimit } from '@/lib/security/rate-limit';
import {
  buildSurveyRespondentToken,
  filterSurveyQuestionsForRespondent,
} from '@/lib/domain/survei';
import {
  createSurveySupabaseAdminClient,
  getSurveyAnonymityPepper,
  isSurveySupabaseConfigured,
} from '@/lib/supabase/survey-admin';
import {
  buildStartTokenMap,
  getCompletedItemKeySet,
  getSurveyPeriodBySlug,
  getSurveyQuestionsForGroup,
  processSurveyModuleSubmission,
  PUBLIC_PARENT_COOKIE_NAME,
  verifyPublicParentSessionToken,
} from '@/lib/survei/server-service';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const publicSubmitSchema = z.object({
  moduleCode: z.enum(['ORTU_UMUM', 'ORTU_REFLEKSI']),
  qcStartToken: z.string().max(500).optional().nullable(),
  answers: z.record(z.string(), z.unknown()),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Modul survei belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const { slug } = await context.params;
    const normalizedSlug = slug.trim().toLowerCase();
    if (!normalizedSlug || normalizedSlug.length > 120) {
      return NextResponse.json(
        { error: 'Periode survei tidak valid.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const cookieVal = request.cookies.get(PUBLIC_PARENT_COOKIE_NAME)?.value;
    const parentSession = verifyPublicParentSessionToken(
      cookieVal,
      normalizedSlug
    );

    if (!parentSession) {
      return NextResponse.json(
        { error: 'Sesi verifikasi orang tua tidak ditemukan atau telah berakhir.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const surveyDb = createSurveySupabaseAdminClient();
    const period = await getSurveyPeriodBySlug(surveyDb, normalizedSlug);
    if (!period || period.id !== parentSession.periodId) {
      return NextResponse.json(
        { error: 'Periode survei tidak valid.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    if (period.status !== 'OPEN') {
      return NextResponse.json(
        { error: 'Periode survei ini saat ini sedang ditutup.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const pepper = getSurveyAnonymityPepper();
    const respondentToken = buildSurveyRespondentToken(
      period.id,
      'ORANG_TUA',
      parentSession.studentId,
      pepper
    );

    const [questions, completedSet] = await Promise.all([
      getSurveyQuestionsForGroup(surveyDb, 'ORANG_TUA'),
      getCompletedItemKeySet(surveyDb, period.id, respondentToken),
    ]);

    return NextResponse.json(
      {
        period: {
          id: period.id,
          title: period.title,
          academic_year_label: period.academic_year_label,
          semester: period.semester,
          status: period.status,
        },
        child: {
          studentName: parentSession.studentName,
          classroomName: parentSession.classroomName,
        },
        questions: filterSurveyQuestionsForRespondent(questions, {
          respondentGroup: 'ORANG_TUA',
        }),
        completedKeys: Array.from(completedSet),
        totalRequiredItems: 2,
        completedItemsCount: Math.min(completedSet.size, 2),
        status: completedSet.size >= 2 ? 'TUNTAS' : 'PROGRES',
        startTokens: buildStartTokenMap(period.id, [
          { moduleCode: 'ORTU_UMUM', targetKey: 'GENERAL' },
          { moduleCode: 'ORTU_REFLEKSI', targetKey: 'GENERAL' },
        ]),
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat instrumen survei orang tua.',
      500,
      'GET /api/survei/public-parent/[slug]/submit'
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const clientIp = getRequestClientIp(request) || 'unknown';
  const rl = await incrementRateLimit(`survei-parent-submit:${clientIp}`, {
    ttlSeconds: 60,
    lockoutThreshold: 25,
    lockoutDurationMs: 60_000,
  });
  if (rl.lockedUntil && rl.lockedUntil > Date.now()) {
    return NextResponse.json(
      { error: 'Terlalu banyak pengiriman. Coba lagi sebentar.' },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSurveySupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Modul survei belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const { slug } = await context.params;
    const normalizedSlug = slug.trim().toLowerCase();
    if (!normalizedSlug || normalizedSlug.length > 120) {
      return NextResponse.json(
        { error: 'Periode survei tidak valid.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const cookieVal = request.cookies.get(PUBLIC_PARENT_COOKIE_NAME)?.value;
    const parentSession = verifyPublicParentSessionToken(
      cookieVal,
      normalizedSlug
    );

    if (!parentSession) {
      return NextResponse.json(
        { error: 'Sesi verifikasi berakhir. Silakan verifikasi Rombel & NISN kembali.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = publicSubmitSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Payload survei tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const surveyDb = createSurveySupabaseAdminClient();
    const period = await getSurveyPeriodBySlug(surveyDb, normalizedSlug);
    if (!period || period.id !== parentSession.periodId) {
      return NextResponse.json(
        { error: 'Periode survei tidak valid.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    if (period.status !== 'OPEN') {
      return NextResponse.json(
        { error: 'Periode survei ini saat ini sedang ditutup.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const outcome = await processSurveyModuleSubmission({
      surveyDb,
      period,
      respondentGroup: 'ORANG_TUA',
      entityId: parentSession.studentId,
      entityNameSnapshot: `Orang Tua dari ${parentSession.studentName}`,
      classroomId: parentSession.classroomId,
      classroomNameSnapshot: parentSession.classroomName,
      gtkCategory: null,
      moduleCode: parsed.data.moduleCode,
      targetKey: 'GENERAL',
      totalRequiredItems: 2,
      rawAnswers: parsed.data.answers,
      qcStartToken: parsed.data.qcStartToken,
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
      'Gagal menyimpan jawaban survei orang tua.',
      500,
      'POST /api/survei/public-parent/[slug]/submit'
    );
  }
}

