import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiErrorResponse } from '@/lib/security/api-error';
import { getRequestClientIp } from '@/lib/security/captcha-server';
import { clearRateLimit, getRateLimitState, incrementRateLimit } from '@/lib/security/rate-limit';
import {
  createCbtSupabaseAdminClient,
  diagnoseCbtSupabaseKey,
} from '@/lib/supabase/cbt-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { isCbtCryptoConfigured, verifyCbtPassword } from '@/lib/cbt/crypto';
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
}

const LoginSchema = z.object({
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
});

export async function GET(request: NextRequest) {
  const diag = diagnoseCbtSupabaseKey();
  const cryptoStatus = isCbtCryptoConfigured();
  if (!diag.ok || !cryptoStatus.sessionSecretOk) {
    return jsonNoStore({
      authenticated: false,
      configured: false,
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

    const [student, { data: config }, instRes, ipRateState] = await Promise.all([
      getCurrentCbtStudent(),
      cbtDb.from('cbt_config').select('app_title, app_subtitle').eq('id', 'default').maybeSingle(),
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
      app_title: config?.app_title || (inst?.short_name ? `CBT ${inst.short_name}` : undefined),
      app_subtitle: config?.app_subtitle || inst?.name || undefined,
      institution_name: inst?.name || null,
      logo_url: inst?.logo_url || null,
    });

    const response = jsonNoStore({
      authenticated: Boolean(student),
      configured: true,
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
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        {
          code: 'INVALID_INPUT',
          error: 'Username dan password CBT wajib diisi dengan format yang valid.',
        },
        400
      );
    }

    const { username, password } = parsed.data;
    const normalizedUsername = username.toLowerCase();
    const userKey = `cbt_login:user:${normalizedUsername}`;
    const clientIp = getRequestClientIp(request);
    const ipKey = clientIp ? `cbt_login:ip:${clientIp}` : null;

    const [userRateState, ipRateState] = await Promise.all([
      getRateLimitState(userKey),
      ipKey ? getRateLimitState(ipKey) : Promise.resolve({ count: 0, lockedUntil: null }),
    ]);

    const now = Date.now();
    const activeLocks = [userRateState.lockedUntil, ipRateState.lockedUntil].filter(
      (until): until is number => typeof until === 'number' && until > now
    );
    if (activeLocks.length > 0) {
      const lockUntil = Math.max(...activeLocks);
      const remainingLockSeconds = Math.max(1, Math.ceil((lockUntil - now) / 1000));
      return jsonNoStore(
        {
          code: 'RATE_LIMITED',
          error:
            'Terlalu banyak percobaan login gagal. Akses masuk sementara ditahan untuk keamanan akun.',
          isLocked: true,
          remainingLockSeconds,
          failedAttempts: userRateState.count,
          maxAttempts: CBT_LOGIN_USER_LOCKOUT_THRESHOLD,
          remainingAttempts: 0,
        },
        429,
        { 'Retry-After': String(remainingLockSeconds) }
      );
    }

    const cbtDb = createCbtSupabaseAdminClient();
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
        const lockUntil = Math.max(...postLocks);
        const remainingLockSeconds = Math.max(1, Math.ceil((lockUntil - postNow) / 1000));
        return jsonNoStore(
          {
            code: 'RATE_LIMITED',
            error:
              'Terlalu banyak percobaan login gagal. Silakan tunggu beberapa menit sebelum mencoba kembali.',
            isLocked: true,
            remainingLockSeconds,
            failedAttempts: nextUserState.count,
            maxAttempts: CBT_LOGIN_USER_LOCKOUT_THRESHOLD,
            remainingAttempts: 0,
          },
          429,
          { 'Retry-After': String(remainingLockSeconds) }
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

    // Single-Session Lock (fail-closed): tolak jika sedang login DAN ada ujian IN_PROGRESS
    if (account.active_session_token) {
      const { count: activeAttemptCount, error: attemptErr } = await cbtDb
        .from('cbt_attempts')
        .select('id', { count: 'exact', head: true })
        .eq('student_id', account.student_id)
        .eq('status', 'IN_PROGRESS');

      if (attemptErr) {
        return withNoStore(
          apiErrorResponse(
            attemptErr,
            'Gagal memverifikasi status sesi ujian aktif.',
            500,
            'POST /api/cbt/student/auth'
          )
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
    }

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
        apiErrorResponse(
          updateErr,
          'Gagal membuat sesi login CBT.',
          500,
          'POST /api/cbt/student/auth'
        )
      );
    }

    await clearRateLimit(userKey);

    const signedCookie = signCbtStudentSession({
      accountId: account.id as string,
      studentId: account.student_id as string,
      username: account.username as string,
      sessionToken,
    });

    const response = jsonNoStore({ ok: true, username: account.username });
    response.cookies.set(CBT_SESSION_COOKIE, signedCookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: CBT_SESSION_TTL_SECONDS,
    });

    return response;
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
