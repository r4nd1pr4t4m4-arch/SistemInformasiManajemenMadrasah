import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createSignedOtpToken,
  generateNumericOtp,
  RESET_OTP_COOKIE_NAME,
} from '@/lib/auth/otp-token';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildPasswordOtpEmail } from '@/lib/email/templates';
import { getRequestClientIp, verifyCaptchaToken } from '@/lib/security/captcha-server';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';
import type { CaptchaPayload } from '@/lib/security/captcha-types';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const RESET_OTP_COOLDOWN_SECONDS = 60;
const RESET_OTP_MAX_PER_WINDOW = 5;
const RESET_OTP_WINDOW_SECONDS = 15 * 60;
const RESET_OTP_LOCKOUT_MS = 15 * 60 * 1000;

const SendResetOtpSchema = z.object({
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Alamat email tidak valid.'),
  captcha: z.custom<CaptchaPayload>().optional(),
});

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured() || !isGmailSmtpConfigured()) {
    return NextResponse.json(
      { error: 'Layanan pengiriman OTP belum tersedia.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const clientIp = getRequestClientIp(request);
    const ipRateKey = clientIp && clientIp !== 'unknown' ? `auth:reset:send-otp:ip:${clientIp}` : null;
    if (ipRateKey) {
      const currentLimit = await getRateLimitState(ipRateKey);
      if (currentLimit.lockedUntil && currentLimit.lockedUntil > Date.now()) {
        const retryAfter = Math.max(1, Math.ceil((currentLimit.lockedUntil - Date.now()) / 1000));
        return NextResponse.json(
          { error: 'Terlalu banyak permintaan kode OTP. Silakan tunggu beberapa menit sebelum mencoba lagi.' },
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

    const parsed = SendResetOtpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Alamat email tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (ipRateKey) {
      const nextLimit = await incrementRateLimit(ipRateKey, {
        ttlSeconds: 300,
        lockoutThreshold: 6,
        lockoutDurationMs: 300_000,
      });
      if (nextLimit.lockedUntil && nextLimit.lockedUntil > Date.now()) {
        return NextResponse.json(
          { error: 'Terlalu banyak permintaan kode OTP. Silakan tunggu beberapa menit sebelum mencoba lagi.' },
          { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': '300' } }
        );
      }
    }

    const captchaResult = await verifyCaptchaToken(parsed.data.captcha, request, {
      action: 'reset_otp',
    });
    if (!captchaResult.success) {
      return NextResponse.json(
        {
          error: captchaResult.error || 'Verifikasi keamanan (CAPTCHA) gagal.',
          turnstileUnavailable: Boolean(captchaResult.turnstileUnavailable),
        },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const cooldownKey = `auth:reset:send-otp:cd:${email}`;
    const windowKey = `auth:reset:send-otp:win:${email}`;
    const [cooldownState, windowState] = await Promise.all([
      getRateLimitState(cooldownKey),
      getRateLimitState(windowKey),
    ]);

    if (windowState.lockedUntil && windowState.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((windowState.lockedUntil - Date.now()) / 1000));
      const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
      return NextResponse.json(
        { error: `Terlalu banyak permintaan kode OTP untuk email ini. Silakan coba lagi dalam ${waitMin} menit.` },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
      );
    }
    if (cooldownState.count > 0) {
      return NextResponse.json(
        { error: `Mohon tunggu ${RESET_OTP_COOLDOWN_SECONDS} detik sebelum mengirim ulang kode OTP.` },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(RESET_OTP_COOLDOWN_SECONDS) } }
      );
    }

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
      // Tetap balas respons generik agar tidak membuka enumerasi akun aktif/tidak aktif
      return NextResponse.json(
        {
          ok: true,
          message: `Jika alamat email ${email} terdaftar dan aktif, kode OTP 6 digit telah dikirim.`,
        },
        { headers: NO_STORE_HEADERS }
      );
    }

    // Catat cooldown & kuota sebelum mengirim email
    const [, nextWindow] = await Promise.all([
      incrementRateLimit(cooldownKey, { ttlSeconds: RESET_OTP_COOLDOWN_SECONDS }),
      incrementRateLimit(windowKey, {
        ttlSeconds: RESET_OTP_WINDOW_SECONDS,
        lockoutThreshold: RESET_OTP_MAX_PER_WINDOW,
        lockoutDurationMs: RESET_OTP_LOCKOUT_MS,
      }),
    ]);
    if (nextWindow.lockedUntil && nextWindow.lockedUntil > Date.now() && nextWindow.count > RESET_OTP_MAX_PER_WINDOW) {
      const retryAfter = Math.max(1, Math.ceil((nextWindow.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Batas pengiriman kode OTP untuk email ini tercapai. Silakan coba lagi nanti.' },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
      );
    }

    const [school, otp] = await Promise.all([
      getInstitutionSettings(),
      Promise.resolve(generateNumericOtp()),
    ]);

    const signedToken = createSignedOtpToken(profile.id, otp, 'reset_password');
    const emailPayload = buildPasswordOtpEmail({
      institutionName: school.name,
      institutionAddress: school.address,
      institutionEmail: school.email,
      recipientName: profile.full_name || email,
      recipientEmail: email,
      otpCode: otp,
      requestedAtWib: formatWibDateTime(),
    });

    try {
      await sendInstitutionalEmail({
        senderLabel: school.short_name || school.name,
        to: email,
        ...emailPayload,
      });
    } catch (smtpErr) {
      await clearRateLimit(cooldownKey);
      throw smtpErr;
    }

    const response = NextResponse.json(
      {
        ok: true,
        message: `Jika alamat email ${email} terdaftar dan aktif, kode OTP 6 digit telah dikirim.`,
      },
      { headers: NO_STORE_HEADERS }
    );

    response.cookies.set(RESET_OTP_COOKIE_NAME, signedToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 600,
      path: '/',
    });

    return response;
  } catch (error) {
    return NextResponse.json(
      { error: sanitizeApiError(error, 'Gagal mengirim OTP.') },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
