import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/security/api-error';
import { getRequestClientIp, verifyCaptchaToken } from '@/lib/security/captcha-server';
import type { CaptchaPayload } from '@/lib/security/captcha-types';
import { clearRateLimit, getRateLimitState, incrementRateLimit } from '@/lib/security/rate-limit';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  isCbtCryptoConfigured,
  parseCbtQrLoginToken,
  verifyCbtPassword,
  verifyCbtQrLoginToken,
} from '@/lib/cbt/crypto';
import {
  CBT_LOGIN_IP_LOCKOUT_MS,
  CBT_LOGIN_IP_LOCKOUT_THRESHOLD,
  CBT_LOGIN_IP_TTL_SECONDS,
  CBT_LOGIN_PASSWORD_MAX_LENGTH,
  CBT_LOGIN_PASSWORD_MIN_LENGTH,
  CBT_LOGIN_USER_LOCKOUT_MS,
  CBT_LOGIN_USER_LOCKOUT_THRESHOLD,
  CBT_LOGIN_USER_TTL_SECONDS,
  CBT_LOGIN_USERNAME_MAX_LENGTH,
  CBT_LOGIN_USERNAME_MIN_LENGTH,
  DEFAULT_CBT_LOGIN_BRANDING,
  escapeCbtLikePattern,
  hasControlChars,
  normalizeCbtBranding,
} from '@/lib/cbt/login-helpers';
import {
  CBT_SESSION_COOKIE,
  CBT_SESSION_TTL_SECONDS,
  clearCbtExamGateCookie,
  getCurrentCbtStudent,
  signCbtStudentSession,
  toPublicCbtStudent,
} from '@/lib/cbt/session';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, private',
};

const DUMMY_SCRYPT_HASH = `scrypt$0123456789abcdef0123456789abcdef$${'0'.repeat(64)}`;

function jsonNoStore(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: extraHeaders ? { ...NO_STORE_HEADERS, ...extraHeaders } : NO_STORE_HEADERS,
  });
}

function withNoStore(res: NextResponse): NextResponse {
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

function clearCbtSessionCookie(res: NextResponse) {
  res.cookies.set(CBT_SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  clearCbtExamGateCookie(res);
}

function setCbtSessionCookie(res: NextResponse, signedCookie: string) {
  res.cookies.set(CBT_SESSION_COOKIE, signedCookie, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: CBT_SESSION_TTL_SECONDS,
  });
}

function buildRateLimitResponse(
  errorMessage: string,
  remainingLockSeconds: number,
  extra?: Record<string, unknown>
): NextResponse {
  const safeSeconds = Math.max(1, Math.ceil(remainingLockSeconds));
  return jsonNoStore(
    {
      code: 'RATE_LIMITED',
      error: errorMessage,
      isLocked: true,
      remainingLockSeconds: safeSeconds,
      ...extra,
    },
    429,
    { 'Retry-After': String(safeSeconds) }
  );
}

async function checkSingleSessionLock(
  cbtDb: SupabaseClient,
  account: { student_id: string; active_session_token?: string | null },
  contextLabel: string
): Promise<NextResponse | null> {
  if (!account.active_session_token) return null;

  const { count: activeAttemptCount, error: attemptErr } = await cbtDb
    .from('cbt_attempts')
    .select('id', { count: 'exact', head: true })
    .eq('student_id', account.student_id)
    .eq('status', 'IN_PROGRESS');

  if (attemptErr) {
    return withNoStore(
      apiErrorResponse(attemptErr, 'Gagal memverifikasi status sesi ujian aktif.', 500, contextLabel)
    );
  }

  if ((activeAttemptCount ?? 0) > 0) {
    return jsonNoStore(
      {
        code: 'SESSION_CONFLICT',
        error:
          'Akun Anda sedang aktif mengerjakan ujian di perangkat lain. Minta Pengawas/Operator menekan "Reset Login" jika Anda berganti perangkat.',
      },
      409
    );
  }

  return null;
}

async function issueCbtStudentSession(params: {
  cbtDb: SupabaseClient;
  account: { id: string; student_id: string; username: string };
  request: NextRequest;
  clientIp: string | undefined;
  clearRateLimitKey: string;
  contextLabel: string;
}): Promise<NextResponse> {
  const { cbtDb, account, request, clientIp, clearRateLimitKey, contextLabel } = params;
  const sessionToken = crypto.randomBytes(24).toString('hex');
  const ua = request.headers.get('user-agent')?.slice(0, 200) || null;

  const { error: updateErr } = await cbtDb
    .from('cbt_student_accounts')
    .update({
      active_session_token: sessionToken,
      last_login_at: new Date().toISOString(),
      last_login_ip: clientIp || null,
      last_user_agent: ua,
    })
    .eq('id', account.id);

  if (updateErr) {
    return withNoStore(
      apiErrorResponse(updateErr, 'Gagal membuat sesi login CBT.', 500, contextLabel)
    );
  }

  await clearRateLimit(clearRateLimitKey);

  const signedCookie = signCbtStudentSession({
    accountId: account.id,
    studentId: account.student_id,
    username: account.username,
    sessionToken,
  });

  const response = jsonNoStore({ ok: true, username: account.username });
  setCbtSessionCookie(response, signedCookie);
  return response;
}

async function readCbtPublicConfig(cbtDb: SupabaseClient): Promise<{
  app_title: string | null;
  app_subtitle: string | null;
  allow_qr_login: boolean;
}> {
  const { data, error } = await cbtDb
    .from('cbt_config')
    .select('app_title, app_subtitle, allow_qr_login')
    .eq('id', 'default')
    .maybeSingle();

  if (!error) {
    return {
      app_title: (data?.app_title as string | null) ?? null,
      app_subtitle: (data?.app_subtitle as string | null) ?? null,
      allow_qr_login: Boolean((data as { allow_qr_login?: boolean | null } | null)?.allow_qr_login),
    };
  }

  const { data: fallback } = await cbtDb
    .from('cbt_config')
    .select('app_title, app_subtitle')
    .eq('id', 'default')
    .maybeSingle();

  return {
    app_title: (fallback?.app_title as string | null) ?? null,
    app_subtitle: (fallback?.app_subtitle as string | null) ?? null,
    allow_qr_login: false,
  };
}

const CBT_LOGIN_CAPTCHA_THRESHOLD = 3;

const PasswordLoginSchema = z.object({
  mode: z.literal('password').optional(),
  username: z
    .string()
    .trim()
    .min(CBT_LOGIN_USERNAME_MIN_LENGTH)
    .max(CBT_LOGIN_USERNAME_MAX_LENGTH)
    .refine((v) => !hasControlChars(v), 'Username mengandung karakter tidak valid.'),
  password: z
    .string()
    .min(CBT_LOGIN_PASSWORD_MIN_LENGTH)
    .max(CBT_LOGIN_PASSWORD_MAX_LENGTH)
    .refine((v) => !hasControlChars(v), 'Password mengandung karakter tidak valid.'),
  captcha: z.custom<CaptchaPayload>().optional(),
});

const QrPreviewSchema = z.object({
  mode: z.literal('qr_preview'),
  qrToken: z
    .string()
    .trim()
    .min(10)
    .max(120)
    .refine((v) => !hasControlChars(v), 'Token QR mengandung karakter tidak valid.'),
});

const QrConfirmSchema = z.object({
  mode: z.literal('qr_confirm'),
  qrToken: z
    .string()
    .trim()
    .min(10)
    .max(120)
    .refine((v) => !hasControlChars(v), 'Token QR mengandung karakter tidak valid.'),
});

export async function GET(request: NextRequest) {
  const diag = diagnoseCbtSupabaseKey();
  const cryptoStatus = isCbtCryptoConfigured();
  if (!diag.ok || !cryptoStatus.sessionSecretOk) {
    return jsonNoStore({
      authenticated: false,
      configured: false,
      allowQrLogin: false,
      sessionExpired: false,
      lockout: { isLocked: false, remainingLockSeconds: 0 },
      student: null,
      branding: DEFAULT_CBT_LOGIN_BRANDING,
    });
  }

  try {
    const rawCookie = request.cookies.get(CBT_SESSION_COOKIE)?.value;
    const clientIp = getRequestClientIp(request);
    const ipKey = clientIp ? `cbt_login:ip:${clientIp}` : null;
    const cbtDb = createCbtSupabaseAdminClient();

    const [student, config, instRes, ipRateState] = await Promise.all([
      getCurrentCbtStudent(),
      readCbtPublicConfig(cbtDb),
      isSupabaseAdminConfigured()
        ? createSupabaseAdminClient()
            .from('institution_settings')
            .select('name, short_name, logo_url')
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      ipKey ? getRateLimitState(ipKey) : Promise.resolve({ count: 0, lockedUntil: null }),
    ]);

    const inst = instRes?.data as { name?: string; short_name?: string; logo_url?: string } | null;
    const now = Date.now();
    const isIpLocked = Boolean(ipRateState.lockedUntil && ipRateState.lockedUntil > now);
    const remainingLockSeconds = isIpLocked
      ? Math.max(1, Math.ceil((ipRateState.lockedUntil! - now) / 1000))
      : 0;

    const sessionExpired = Boolean(rawCookie) && !student;
    const branding = normalizeCbtBranding({
      app_title: config.app_title || (inst?.short_name ? `CBT ${inst.short_name}` : undefined),
      app_subtitle: config.app_subtitle || inst?.name || undefined,
      institution_name: inst?.name || null,
      logo_url: inst?.logo_url || null,
    });

    const response = jsonNoStore({
      authenticated: Boolean(student),
      configured: true,
      allowQrLogin: config.allow_qr_login,
      sessionExpired,
      lockout: {
        isLocked: isIpLocked,
        remainingLockSeconds,
      },
      student: student ? toPublicCbtStudent(student) : null,
      branding,
    });

    if (sessionExpired) {
      clearCbtSessionCookie(response);
    }

    return response;
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memeriksa sesi CBT siswa.', 500, 'GET /api/cbt/student/auth')
    );
  }
}

async function handleQrAuthRequest(params: {
  mode: 'qr_preview' | 'qr_confirm';
  qrToken: string;
  request: NextRequest;
  cbtDb: SupabaseClient;
  clientIp: string | undefined;
  ipKey: string | null;
}): Promise<NextResponse> {
  const { mode, qrToken, request, cbtDb, clientIp, ipKey } = params;

  const publicConfig = await readCbtPublicConfig(cbtDb);
  if (!publicConfig.allow_qr_login) {
    return jsonNoStore(
      {
        code: 'QR_LOGIN_DISABLED',
        error:
          'Login cepat via QR Code sedang dinonaktifkan oleh Operator/Admin. Silakan masuk menggunakan username dan password.',
      },
      403
    );
  }

  const ipRateState = ipKey
    ? await getRateLimitState(ipKey)
    : { count: 0, lockedUntil: null };
  const now = Date.now();
  if (ipRateState.lockedUntil && ipRateState.lockedUntil > now) {
    return buildRateLimitResponse(
      'Terlalu banyak percobaan login gagal. Akses masuk sementara ditahan untuk keamanan akun.',
      (ipRateState.lockedUntil - now) / 1000
    );
  }

  const parsedToken = parseCbtQrLoginToken(qrToken);
  if (!parsedToken) {
    if (ipKey) {
      const nextIpState = await incrementRateLimit(ipKey, {
        ttlSeconds: CBT_LOGIN_IP_TTL_SECONDS,
        lockoutThreshold: CBT_LOGIN_IP_LOCKOUT_THRESHOLD,
        lockoutDurationMs: CBT_LOGIN_IP_LOCKOUT_MS,
      });
      const postNow = Date.now();
      if (nextIpState.lockedUntil && nextIpState.lockedUntil > postNow) {
        return buildRateLimitResponse(
          'Terlalu banyak percobaan QR tidak valid. Silakan tunggu beberapa menit sebelum mencoba lagi.',
          (nextIpState.lockedUntil - postNow) / 1000
        );
      }
    }
    return jsonNoStore(
      {
        code: 'INVALID_QR_TOKEN',
        error: 'QR Code tidak valid atau bukan Kartu Peserta Ujian CBT resmi.',
      },
      401
    );
  }

  const qrAccountKey = `cbt_login:qr:${parsedToken.accountId}`;
  const qrRateState = await getRateLimitState(qrAccountKey);
  if (qrRateState.lockedUntil && qrRateState.lockedUntil > now) {
    return buildRateLimitResponse(
      'Terlalu banyak percobaan QR tidak valid pada akun ini. Silakan tunggu beberapa menit atau login manual.',
      (qrRateState.lockedUntil - now) / 1000
    );
  }

  const { data: account, error: accountErr } = await cbtDb
    .from('cbt_student_accounts')
    .select(
      'id, student_id, username, participant_number, password_hash, is_active, is_blocked, block_reason, active_session_token, academic_year_id, semester'
    )
    .eq('id', parsedToken.accountId)
    .maybeSingle();

  if (accountErr) {
    return withNoStore(
      apiErrorResponse(accountErr, 'Gagal memeriksa akun CBT.', 500, 'POST /api/cbt/student/auth (QR)')
    );
  }

  const tokenValid =
    Boolean(account) &&
    verifyCbtQrLoginToken(qrToken, {
      accountId: String(account!.id),
      passwordHash: String(account!.password_hash || ''),
      academicYearId: (account!.academic_year_id as string | null) ?? null,
      semester: (account!.semester as string | null) ?? null,
    });

  if (!account || !tokenValid) {
    const [nextQrState, nextIpState] = await Promise.all([
      incrementRateLimit(qrAccountKey, {
        ttlSeconds: CBT_LOGIN_USER_TTL_SECONDS,
        lockoutThreshold: CBT_LOGIN_USER_LOCKOUT_THRESHOLD,
        lockoutDurationMs: CBT_LOGIN_USER_LOCKOUT_MS,
      }),
      ipKey
        ? incrementRateLimit(ipKey, {
            ttlSeconds: CBT_LOGIN_IP_TTL_SECONDS,
            lockoutThreshold: CBT_LOGIN_IP_LOCKOUT_THRESHOLD,
            lockoutDurationMs: CBT_LOGIN_IP_LOCKOUT_MS,
          })
        : Promise.resolve({ count: 0, lockedUntil: null }),
    ]);

    const postNow = Date.now();
    const postLocks = [nextQrState.lockedUntil, nextIpState.lockedUntil].filter(
      (until): until is number => typeof until === 'number' && until > postNow
    );
    if (postLocks.length > 0) {
      return buildRateLimitResponse(
        'Terlalu banyak percobaan QR tidak valid. Silakan tunggu beberapa menit sebelum mencoba lagi.',
        (Math.max(...postLocks) - postNow) / 1000
      );
    }

    return jsonNoStore(
      {
        code: 'INVALID_QR_TOKEN',
        error:
          'QR Code tidak valid atau sudah kedaluwarsa karena password telah direset. Gunakan kartu peserta terbaru atau login manual.',
      },
      401
    );
  }

  if (!account.is_active) {
    return jsonNoStore(
      {
        code: 'ACCOUNT_INACTIVE',
        error: 'Akun CBT Anda saat ini tidak aktif. Hubungi operator sekolah.',
      },
      403
    );
  }

  if (account.is_blocked) {
    return jsonNoStore(
      {
        code: 'ACCOUNT_BLOCKED',
        error: `Akun CBT Anda diblokir${account.block_reason ? `: ${account.block_reason}` : ''}. Hubungi operator/pengawas.`,
      },
      403
    );
  }

  let studentFullName = String(account.username);
  let classroomName: string | null = null;

  if (isSupabaseAdminConfigured()) {
    const mainDb = createSupabaseAdminClient();
    const [
      { data: activeYear, error: activeYearErr },
      { data: studentRow, error: studentErr },
      { data: enrollments, error: enrollErr },
    ] = await Promise.all([
      mainDb
        .from('academic_years')
        .select('id, semester')
        .eq('is_active', true)
        .limit(1)
        .maybeSingle(),
      mainDb
        .from('students')
        .select('id, full_name')
        .eq('id', account.student_id)
        .maybeSingle(),
      mainDb
        .from('student_enrollments')
        .select('academic_year_id, classroom:classrooms(name)')
        .eq('student_id', account.student_id)
        .order('created_at', { ascending: false })
        .limit(5),
    ]);

    if (activeYearErr || studentErr || enrollErr) {
      return withNoStore(
        apiErrorResponse(
          activeYearErr || studentErr || enrollErr,
          'Gagal memverifikasi data peserta CBT.',
          500,
          'POST /api/cbt/student/auth (QR)'
        )
      );
    }

    if (!studentRow) {
      return jsonNoStore(
        {
          code: 'STUDENT_NOT_FOUND',
          error:
            'Data induk siswa tidak ditemukan atau sudah tidak terdaftar. Hubungi operator sekolah.',
        },
        403
      );
    }

    if (activeYear?.id) {
      const activeSemester = String(activeYear.semester || 'GANJIL').toUpperCase();
      const accSemester = String(account.semester || '').toUpperCase();
      if (account.academic_year_id !== activeYear.id || accSemester !== activeSemester) {
        return jsonNoStore(
          {
            code: 'SEMESTER_EXPIRED',
            error:
              'Kartu/akun ujian CBT Anda dari semester sebelumnya sudah tidak berlaku. Hubungi operator untuk generate kartu ujian semester aktif.',
          },
          403
        );
      }
    }

    studentFullName = String(studentRow.full_name || account.username);
    const matchingEnrollment =
      (enrollments || []).find((e) => !activeYear?.id || e.academic_year_id === activeYear.id) ||
      (enrollments || [])[0];
    const cls = matchingEnrollment
      ? Array.isArray(matchingEnrollment.classroom)
        ? matchingEnrollment.classroom[0]
        : matchingEnrollment.classroom
      : null;
    classroomName = (cls as { name?: string } | null)?.name || null;
  }

  const lockError = await checkSingleSessionLock(
    cbtDb,
    {
      student_id: String(account.student_id),
      active_session_token: (account.active_session_token as string | null) ?? null,
    },
    'POST /api/cbt/student/auth (QR)'
  );
  if (lockError) return lockError;

  if (mode === 'qr_preview') {
    return jsonNoStore({
      ok: true,
      preview: {
        fullName: studentFullName,
        username: String(account.username),
        classroomName,
        participantNumber: (account.participant_number as string | null) ?? null,
      },
    });
  }

  return issueCbtStudentSession({
    cbtDb,
    account: {
      id: String(account.id),
      student_id: String(account.student_id),
      username: String(account.username),
    },
    request,
    clientIp,
    clearRateLimitKey: qrAccountKey,
    contextLabel: 'POST /api/cbt/student/auth (QR)',
  });
}

export async function POST(request: NextRequest) {
  const diag = diagnoseCbtSupabaseKey();
  const cryptoStatus = isCbtCryptoConfigured();
  if (!diag.ok || !cryptoStatus.sessionSecretOk) {
    return jsonNoStore(
      { code: 'SERVICE_UNCONFIGURED', error: 'Layanan login CBT belum dikonfigurasi oleh Administrator.' },
      503
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore(
      { code: 'INVALID_INPUT', error: 'Payload permintaan login tidak valid.' },
      400
    );
  }

  try {
    const cbtDb = createCbtSupabaseAdminClient();
    const clientIp = getRequestClientIp(request);
    const ipKey = clientIp ? `cbt_login:ip:${clientIp}` : null;

    const rawMode =
      body && typeof body === 'object' ? (body as { mode?: unknown }).mode : undefined;

    if (rawMode === 'qr_preview' || rawMode === 'qr_confirm') {
      const qrParsed =
        rawMode === 'qr_preview'
          ? QrPreviewSchema.safeParse(body)
          : QrConfirmSchema.safeParse(body);

      if (!qrParsed.success) {
        return jsonNoStore(
          {
            code: 'INVALID_QR_TOKEN',
            error: 'Format QR Code login CBT tidak valid.',
          },
          400
        );
      }

      return await handleQrAuthRequest({
        mode: qrParsed.data.mode,
        qrToken: qrParsed.data.qrToken,
        request,
        cbtDb,
        clientIp,
        ipKey,
      });
    }

    const parsed = PasswordLoginSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        {
          code: 'INVALID_INPUT',
          error: 'Username dan password CBT wajib diisi dengan format yang valid.',
        },
        400
      );
    }

    const { username, password, captcha } = parsed.data;
    const normalizedUsername = username.toLowerCase();
    const userKey = `cbt_login:user:${normalizedUsername}`;

    const [userRateState, ipRateState] = await Promise.all([
      getRateLimitState(userKey),
      ipKey ? getRateLimitState(ipKey) : Promise.resolve({ count: 0, lockedUntil: null }),
    ]);

    const now = Date.now();
    const activeLocks = [userRateState.lockedUntil, ipRateState.lockedUntil].filter(
      (until): until is number => typeof until === 'number' && until > now
    );
    if (activeLocks.length > 0) {
      return buildRateLimitResponse(
        'Terlalu banyak percobaan login gagal. Akses masuk sementara ditahan untuk keamanan akun.',
        (Math.max(...activeLocks) - now) / 1000,
        {
          failedAttempts: userRateState.count,
          maxAttempts: CBT_LOGIN_USER_LOCKOUT_THRESHOLD,
          remainingAttempts: 0,
          requiresCaptcha: true,
        }
      );
    }

    // Smart Captcha CBT diaktifkan setelah >= 3x gagal agar ujian tetap cepat bagi siswa normal
    const maxFailedBefore = Math.max(userRateState.count, ipRateState.count);
    if (maxFailedBefore >= CBT_LOGIN_CAPTCHA_THRESHOLD) {
      const capRes = await verifyCaptchaToken(captcha, request, { action: 'cbt_login' });
      if (!capRes.success) {
        return jsonNoStore(
          {
            code: 'CAPTCHA_REQUIRED',
            error:
              capRes.error ||
              'Verifikasi keamanan diperlukan setelah beberapa percobaan login gagal.',
            requiresCaptcha: true,
            failedAttempts: maxFailedBefore,
            turnstileUnavailable: Boolean(capRes.turnstileUnavailable),
          },
          403
        );
      }
    }

    const escapedUsername = escapeCbtLikePattern(username);

    const { data: accounts, error: accountErr } = await cbtDb
      .from('cbt_student_accounts')
      .select(
        'id, student_id, username, password_hash, is_active, is_blocked, block_reason, active_session_token, academic_year_id, semester'
      )
      .ilike('username', escapedUsername)
      .limit(5);

    if (accountErr) {
      return withNoStore(
        apiErrorResponse(accountErr, 'Gagal memeriksa akun CBT.', 500, 'POST /api/cbt/student/auth')
      );
    }

    const account =
      (accounts || []).find(
        (row) => String(row.username || '').toLowerCase() === normalizedUsername
      ) ?? null;

    const passwordValid = verifyCbtPassword(
      password,
      account ? String(account.password_hash || '') : DUMMY_SCRYPT_HASH
    );

    if (!account || !passwordValid) {
      const [nextUserState, nextIpState] = await Promise.all([
        incrementRateLimit(userKey, {
          ttlSeconds: CBT_LOGIN_USER_TTL_SECONDS,
          lockoutThreshold: CBT_LOGIN_USER_LOCKOUT_THRESHOLD,
          lockoutDurationMs: CBT_LOGIN_USER_LOCKOUT_MS,
        }),
        ipKey
          ? incrementRateLimit(ipKey, {
              ttlSeconds: CBT_LOGIN_IP_TTL_SECONDS,
              lockoutThreshold: CBT_LOGIN_IP_LOCKOUT_THRESHOLD,
              lockoutDurationMs: CBT_LOGIN_IP_LOCKOUT_MS,
            })
          : Promise.resolve({ count: 0, lockedUntil: null }),
      ]);

      const postNow = Date.now();
      const postLocks = [nextUserState.lockedUntil, nextIpState.lockedUntil].filter(
        (until): until is number => typeof until === 'number' && until > postNow
      );
      const remainingAttempts = Math.max(
        0,
        CBT_LOGIN_USER_LOCKOUT_THRESHOLD - nextUserState.count
      );

      if (postLocks.length > 0) {
        return buildRateLimitResponse(
          'Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit sebelum mencoba kembali.',
          (Math.max(...postLocks) - postNow) / 1000,
          {
            failedAttempts: nextUserState.count,
            maxAttempts: CBT_LOGIN_USER_LOCKOUT_THRESHOLD,
            remainingAttempts: 0,
          }
        );
      }

      const errorMessage =
        remainingAttempts === 1
          ? 'Username atau password CBT tidak sesuai. Tersisa 1 percobaan lagi sebelum login dikunci sementara.'
          : 'Username atau password CBT tidak sesuai.';

      return jsonNoStore(
        {
          code: 'INVALID_CREDENTIALS',
          error: errorMessage,
          failedAttempts: nextUserState.count,
          requiresCaptcha:
            Math.max(nextUserState.count, nextIpState.count) >= CBT_LOGIN_CAPTCHA_THRESHOLD,
          maxAttempts: CBT_LOGIN_USER_LOCKOUT_THRESHOLD,
          remainingAttempts,
        },
        401
      );
    }

    if (!account.is_active) {
      return jsonNoStore(
        {
          code: 'ACCOUNT_INACTIVE',
          error: 'Akun CBT Anda saat ini tidak aktif. Hubungi operator sekolah.',
        },
        403
      );
    }

    if (account.is_blocked) {
      return jsonNoStore(
        {
          code: 'ACCOUNT_BLOCKED',
          error: `Akun CBT Anda diblokir${account.block_reason ? `: ${account.block_reason}` : ''}. Hubungi operator/pengawas.`,
        },
        403
      );
    }

    if (isSupabaseAdminConfigured()) {
      const mainDb = createSupabaseAdminClient();
      const [
        { data: activeYear, error: activeYearErr },
        { data: studentRow, error: studentErr },
      ] = await Promise.all([
        mainDb
          .from('academic_years')
          .select('id, semester')
          .eq('is_active', true)
          .limit(1)
          .maybeSingle(),
        mainDb
          .from('students')
          .select('id')
          .eq('id', account.student_id)
          .maybeSingle(),
      ]);

      if (activeYearErr || studentErr) {
        return withNoStore(
          apiErrorResponse(
            activeYearErr || studentErr,
            'Gagal memverifikasi data peserta CBT.',
            500,
            'POST /api/cbt/student/auth'
          )
        );
      }

      if (!studentRow) {
        return jsonNoStore(
          {
            code: 'STUDENT_NOT_FOUND',
            error:
              'Data induk siswa tidak ditemukan atau sudah tidak terdaftar. Hubungi operator sekolah.',
          },
          403
        );
      }

      if (activeYear?.id) {
        const activeSemester = String(activeYear.semester || 'GANJIL').toUpperCase();
        const accSemester = String(account.semester || '').toUpperCase();
        if (account.academic_year_id !== activeYear.id || accSemester !== activeSemester) {
          return jsonNoStore(
            {
              code: 'SEMESTER_EXPIRED',
              error:
                'Kartu/akun ujian CBT Anda dari semester sebelumnya sudah tidak berlaku. Hubungi operator untuk generate kartu ujian semester aktif.',
            },
            403
          );
        }
      }
    }

    const lockError = await checkSingleSessionLock(
      cbtDb,
      {
        student_id: String(account.student_id),
        active_session_token: (account.active_session_token as string | null) ?? null,
      },
      'POST /api/cbt/student/auth'
    );
    if (lockError) return lockError;

    return issueCbtStudentSession({
      cbtDb,
      account: {
        id: String(account.id),
        student_id: String(account.student_id),
        username: String(account.username),
      },
      request,
      clientIp,
      clearRateLimitKey: userKey,
      contextLabel: 'POST /api/cbt/student/auth',
    });
  } catch (err) {
    return withNoStore(
      apiErrorResponse(err, 'Gagal memproses login CBT.', 500, 'POST /api/cbt/student/auth')
    );
  }
}

export async function DELETE() {
  try {
    const student = await getCurrentCbtStudent();
    if (student && diagnoseCbtSupabaseKey().ok) {
      const cbtDb = createCbtSupabaseAdminClient();
      await cbtDb
        .from('cbt_student_accounts')
        .update({ active_session_token: null })
        .eq('id', student.accountId)
        .eq('active_session_token', student.sessionToken);
    }
  } catch {
    // Tetap hapus cookie walau DB gagal
  }

  const response = jsonNoStore({ ok: true });
  clearCbtSessionCookie(response);
  return response;
}
