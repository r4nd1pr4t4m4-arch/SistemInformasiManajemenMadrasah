import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/security/api-error';
import { getRequestClientIp, verifyCaptchaToken } from '@/lib/security/captcha-server';
import type { CaptchaPayload } from '@/lib/security/captcha-types';
import { incrementRateLimit } from '@/lib/security/rate-limit';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';
import {
  createSurveySupabaseAdminClient,
  isSurveySupabaseConfigured,
} from '@/lib/supabase/survey-admin';
import {
  createPublicParentSessionToken,
  getSurveyPeriodBySlug,
  PUBLIC_PARENT_COOKIE_NAME,
  verifyPublicParentSessionToken,
} from '@/lib/survei/server-service';

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' } as const;

const verifySchema = z.object({
  classroomId: z.string().uuid('Silakan pilih rombel/kelas anak Anda.'),
  nisn: z
    .string()
    .trim()
    .min(4, 'Masukkan NISN anak dengan benar.')
    .max(20, 'NISN terlalu panjang.'),
  captcha: z.custom<CaptchaPayload>().optional(),
});

/**
 * GET /api/survei/public-parent/[slug]/verify
 * Mengembalikan info periode, daftar rombel (tanpa nama siswa), dan status sesi cookie.
 */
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
    const normalizedSlug = slug.trim();
    if (!normalizedSlug || normalizedSlug.length > 120) {
      return NextResponse.json(
        { error: 'Tautan survei tidak ditemukan.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const surveyDb = createSurveySupabaseAdminClient();
    const period = await getSurveyPeriodBySlug(surveyDb, normalizedSlug);

    if (!period) {
      return NextResponse.json(
        { error: 'Tautan survei tidak ditemukan.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const mainDb = createSupabaseAdminClient();
    const { data: classrooms } = await mainDb
      .from('classrooms')
      .select('id, name, grade_level')
      .eq('academic_year_id', period.academic_year_id)
      .order('grade_level', { ascending: true })
      .order('name', { ascending: true });

    const existingCookie = request.cookies.get(PUBLIC_PARENT_COOKIE_NAME)?.value;
    const rawSession = verifyPublicParentSessionToken(
      existingCookie,
      period.public_parent_slug
    );
    const verifiedSession =
      rawSession && rawSession.periodId === period.id ? rawSession : null;

    return NextResponse.json(
      {
        period: {
          id: period.id,
          title: period.title,
          academic_year_label: period.academic_year_label,
          semester: period.semester,
          status: period.status,
          public_parent_slug: period.public_parent_slug,
        },
        classrooms: classrooms ?? [],
        verifiedSession: verifiedSession
          ? {
              studentName: verifiedSession.studentName,
              classroomName: verifiedSession.classroomName,
            }
          : null,
      },
      { headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memuat halaman verifikasi survei orang tua.',
      500,
      'GET /api/survei/public-parent/[slug]/verify'
    );
  }
}

/**
 * POST /api/survei/public-parent/[slug]/verify
 * Memverifikasi kecocokan (Rombel + NISN anak) lalu menerbitkan signed HTTP-only cookie (2 jam).
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ slug: string }> }
) {
  const clientIp = getRequestClientIp(request) || 'unknown';
  const rl = await incrementRateLimit(`survei-parent-verify:${clientIp}`, {
    ttlSeconds: 300,
    lockoutThreshold: 15,
    lockoutDurationMs: 5 * 60_000,
  });
  if (rl.lockedUntil && rl.lockedUntil > Date.now()) {
    return NextResponse.json(
      { error: 'Terlalu banyak percobaan verifikasi. Silakan coba lagi beberapa menit lagi.' },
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
    const normalizedSlug = slug.trim();
    if (!normalizedSlug || normalizedSlug.length > 120) {
      return NextResponse.json(
        { error: 'Tautan survei tidak ditemukan.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const surveyDb = createSurveySupabaseAdminClient();
    const period = await getSurveyPeriodBySlug(surveyDb, normalizedSlug);

    if (!period) {
      return NextResponse.json(
        { error: 'Tautan survei tidak ditemukan.' },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    if (period.status !== 'OPEN') {
      return NextResponse.json(
        { error: 'Periode survei ini sedang tidak dibuka.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = verifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data verifikasi tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { classroomId, nisn, captcha } = parsed.data;

    const captchaResult = await verifyCaptchaToken(captcha, request, {
      action: 'survey_parent_verify',
    });
    if (!captchaResult.success) {
      return NextResponse.json(
        {
          error: captchaResult.error || 'Verifikasi keamanan gagal. Silakan coba lagi.',
          captchaFailed: true,
          turnstileUnavailable: Boolean(captchaResult.turnstileUnavailable),
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const mainDb = createSupabaseAdminClient();

    const GENERIC_MISMATCH_ERROR =
      'Kombinasi Rombel dan NISN anak tidak ditemukan atau tidak cocok pada semester ini.';

    const { data: matchingStudents } = await mainDb
      .from('students')
      .select('id, full_name, nisn, status')
      .eq('nisn', nisn)
      .eq('status', 'AKTIF')
      .limit(10);

    if (!matchingStudents || matchingStudents.length === 0) {
      return NextResponse.json(
        { error: GENERIC_MISMATCH_ERROR },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const { data: enrollment } = await mainDb
      .from('student_enrollments')
      .select('student_id, classroom_id, classrooms(id, name)')
      .in(
        'student_id',
        matchingStudents.map((s) => s.id)
      )
      .eq('classroom_id', classroomId)
      .eq('academic_year_id', period.academic_year_id)
      .limit(1)
      .maybeSingle();

    const studentRow = enrollment
      ? matchingStudents.find((s) => s.id === enrollment.student_id) ?? null
      : null;

    if (!enrollment || !studentRow) {
      return NextResponse.json(
        { error: GENERIC_MISMATCH_ERROR },
        { status: 404, headers: NO_STORE_HEADERS }
      );
    }

    const clsRaw = enrollment.classrooms as
      | { id: string; name: string }
      | Array<{ id: string; name: string }>
      | null;
    const cls = Array.isArray(clsRaw) ? clsRaw[0] : clsRaw;

    const sessionToken = createPublicParentSessionToken({
      periodId: period.id,
      slug: period.public_parent_slug,
      studentId: studentRow.id,
      studentName: studentRow.full_name,
      classroomId: cls?.id ?? classroomId,
      classroomName: cls?.name ?? '-',
    });

    const response = NextResponse.json(
      {
        verified: true,
        studentName: studentRow.full_name,
        classroomName: cls?.name ?? '-',
      },
      { headers: NO_STORE_HEADERS }
    );

    response.cookies.set(PUBLIC_PARENT_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 2 * 60 * 60, // 2 jam
      path: '/',
    });

    return response;
  } catch (err) {
    return apiErrorResponse(
      err,
      'Gagal memverifikasi data siswa.',
      500,
      'POST /api/survei/public-parent/[slug]/verify'
    );
  }
}

/**
 * DELETE /api/survei/public-parent/[slug]/verify
 * Menghapus cookie sesi orang tua publik (untuk ganti anak / keluar di perangkat bersama).
 */
export async function DELETE() {
  const response = NextResponse.json(
    { cleared: true },
    { headers: NO_STORE_HEADERS }
  );
  response.cookies.set(PUBLIC_PARENT_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 0,
    path: '/',
  });
  return response;
}

