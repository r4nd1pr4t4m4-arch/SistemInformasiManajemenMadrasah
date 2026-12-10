import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { RESET_OTP_COOKIE_NAME, verifySignedOtpToken } from '@/lib/auth/otp-token';
import { STEP_UP_COOKIE } from '@/lib/auth/step-up';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildPasswordChangedEmail } from '@/lib/email/templates';
import { getRequestClientIp } from '@/lib/security/captcha-server';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const LOGIN_ATTEMPTS_COOKIE = 'simms_login_attempts';

const ConfirmResetSchema = z.object({
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Alamat email tidak valid.'),
  otpCode: z.string().trim().regex(/^\d{6}$/, 'Kode OTP harus 6 digit angka.'),
  newPassword: z
    .string()
    .min(8, 'Kata sandi minimal 8 karakter.')
    .max(128, 'Kata sandi maksimal 128 karakter.'),
});

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Layanan autentikasi belum siap.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const clientIp = getRequestClientIp(request);
    const ipRateKey = clientIp && clientIp !== 'unknown' ? `auth:reset:confirm:ip:${clientIp}` : null;
    if (ipRateKey) {
      const currentLimit = await getRateLimitState(ipRateKey);
      if (currentLimit.lockedUntil && currentLimit.lockedUntil > Date.now()) {
        const retryAfter = Math.max(1, Math.ceil((currentLimit.lockedUntil - Date.now()) / 1000));
        return NextResponse.json(
          { error: 'Terlalu banyak percobaan reset kata sandi. Silakan tunggu beberapa menit.' },
          { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
        );
      }
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Format payload JSON tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const parsed = ConfirmResetSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Email, kode OTP, dan kata sandi baru wajib diisi.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const emailRateKey = `auth:reset:confirm:email:${email}`;
    const emailLimit = await getRateLimitState(emailRateKey);
    if (emailLimit.lockedUntil && emailLimit.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((emailLimit.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan reset kata sandi untuk email ini. Silakan tunggu beberapa menit.' },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
      );
    }

    const recordFailure = async () => {
      await Promise.all([
        incrementRateLimit(emailRateKey, {
          ttlSeconds: 900,
          lockoutThreshold: 5,
          lockoutDurationMs: 900_000,
        }),
        ipRateKey
          ? incrementRateLimit(ipRateKey, {
              ttlSeconds: 300,
              lockoutThreshold: 15,
              lockoutDurationMs: 300_000,
            })
          : Promise.resolve(),
      ]);
    };

    const supabase = createSupabaseAdminClient();

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, full_name, email, is_active, account_status')
      .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
      .maybeSingle();

    const isActiveAccount =
      Boolean(profile) &&
      profile?.email?.trim().toLowerCase() === email &&
      Boolean(profile.is_active) &&
      (!profile.account_status || profile.account_status === 'AKTIF');

    if (!isActiveAccount || !profile) {
      await recordFailure();
      return NextResponse.json(
        { error: 'Kode OTP tidak valid atau sudah kedaluwarsa.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const pwdCheck = validatePasswordStrength(parsed.data.newPassword, profile.full_name);
    if (!pwdCheck.isValid) {
      return NextResponse.json(
        { error: `Kata sandi belum memenuhi syarat: ${pwdCheck.errors[0]}` },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const cookieStore = await cookies();
    const token = cookieStore.get(RESET_OTP_COOKIE_NAME)?.value;
    if (!token) {
      return NextResponse.json(
        { error: 'Kode OTP belum dikirim atau sudah kedaluwarsa.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const check = await verifySignedOtpToken(
      token,
      profile.id,
      parsed.data.otpCode,
      'reset_password'
    );
    if (!check.valid) {
      await recordFailure();
      return NextResponse.json(
        { error: check.reason || 'Kode OTP tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { error } = await supabase.auth.admin.updateUserById(profile.id, {
      password: parsed.data.newPassword,
    });

    if (error) {
      return NextResponse.json(
        { error: sanitizeApiError(error) },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    if (isGmailSmtpConfigured()) {
      try {
        const school = await getInstitutionSettings();
        const notice = buildPasswordChangedEmail({
          institutionName: school.name,
          institutionAddress: school.address,
          institutionEmail: school.email,
          recipientName: profile.full_name || email,
          recipientEmail: email,
          changedAtWib: formatWibDateTime(),
        });
        await sendInstitutionalEmail({
          senderLabel: school.short_name || school.name,
          to: email,
          ...notice,
        });
      } catch {
        // Non-blocking notification
      }
    }

    // Bersihkan lockout per-email (jangan hapus login:ip agar pembatasan IP login tidak bisa diakali)
    await Promise.all([
      clearRateLimit(`login:email:${email}`),
      clearRateLimit(emailRateKey),
    ]);

    const response = NextResponse.json(
      {
        ok: true,
        message: 'Kata sandi berhasil direset. Silakan masuk dengan kata sandi baru.',
      },
      { headers: NO_STORE_HEADERS }
    );
    response.cookies.delete(RESET_OTP_COOKIE_NAME);
    response.cookies.delete(LOGIN_ATTEMPTS_COOKIE);
    response.cookies.delete(STEP_UP_COOKIE);
    return response;
  } catch {
    return NextResponse.json(
      { error: 'Gagal mereset kata sandi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
