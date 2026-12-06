import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createSignedOtpToken, generateNumericOtp, RESET_OTP_COOKIE_NAME } from '@/lib/auth/otp-token';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildPasswordOtpEmail } from '@/lib/email/templates';
import { getRequestClientIp, verifyCaptchaToken } from '@/lib/security/captcha-server';
import { getRateLimitState, incrementRateLimit } from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';
import type { CaptchaPayload } from '@/lib/security/captcha-types';

const SendResetOtpSchema = z.object({
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Alamat email tidak valid.'),
  captcha: z.custom<CaptchaPayload>().optional(),
});

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured() || !isGmailSmtpConfigured()) {
    return NextResponse.json(
      { error: 'Layanan pengiriman OTP belum tersedia.' },
      { status: 503 }
    );
  }

  try {
    const clientIp = getRequestClientIp(request) || 'unknown';
    const ipRateKey = `auth:reset:send-otp:ip:${clientIp}`;
    const currentLimit = await getRateLimitState(ipRateKey);
    if (currentLimit.lockedUntil && currentLimit.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((currentLimit.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Terlalu banyak permintaan kode OTP. Silakan tunggu beberapa menit sebelum mencoba lagi.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    const body = await request.json();
    const parsed = SendResetOtpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Alamat email tidak valid.' },
        { status: 400 }
      );
    }

    const nextLimit = await incrementRateLimit(ipRateKey, {
      ttlSeconds: 300,
      lockoutThreshold: 6,
      lockoutDurationMs: 300_000,
    });
    if (nextLimit.lockedUntil && nextLimit.lockedUntil > Date.now()) {
      return NextResponse.json(
        { error: 'Terlalu banyak permintaan kode OTP. Silakan tunggu beberapa menit sebelum mencoba lagi.' },
        { status: 429, headers: { 'Retry-After': '300' } }
      );
    }

    const captchaResult = await verifyCaptchaToken(parsed.data.captcha, request);
    if (!captchaResult.success) {
      return NextResponse.json(
        {
          error: captchaResult.error || 'Verifikasi keamanan (CAPTCHA) gagal.',
          turnstileUnavailable: Boolean(captchaResult.turnstileUnavailable),
        },
        { status: 403 }
      );
    }

    const email = parsed.data.email.trim().toLowerCase();
    const supabase = createSupabaseAdminClient();

    const { data: profile } = await supabase
      .from('profiles')
      .select('id, full_name, email')
      .ilike('email', email.replace(/[\\%_]/g, '\\$&'))
      .maybeSingle();

    if (!profile || profile.email?.trim().toLowerCase() !== email) {
      return NextResponse.json(
        { error: 'Email tersebut tidak terdaftar pada sistem.' },
        { status: 404 }
      );
    }

    const [school, otp] = await Promise.all([
      getInstitutionSettings(),
      Promise.resolve(generateNumericOtp()),
    ]);

    const signedToken = createSignedOtpToken(profile.id, otp);
    const emailPayload = buildPasswordOtpEmail({
      institutionName: school.name,
      institutionAddress: school.address,
      institutionEmail: school.email,
      recipientName: profile.full_name || email,
      recipientEmail: email,
      otpCode: otp,
      requestedAtWib: formatWibDateTime(),
    });

    await sendInstitutionalEmail({
      senderLabel: school.short_name || school.name,
      to: email,
      ...emailPayload,
    });

    const response = NextResponse.json({
      ok: true,
      message: `Kode OTP 6 digit telah dikirim ke ${email}.`,
    });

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
      { status: 500 }
    );
  }
}
