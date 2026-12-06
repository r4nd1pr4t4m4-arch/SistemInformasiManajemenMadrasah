import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createSignedOtpToken,
  generateNumericOtp,
  REGISTER_OTP_COOKIE,
} from '@/lib/auth/otp-token';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildRegistrationOtpEmail } from '@/lib/email/templates';
import { getRequestClientIp, verifyCaptchaToken } from '@/lib/security/captcha-server';
import { getRateLimitState, incrementRateLimit } from '@/lib/security/rate-limit';
import type { CaptchaPayload } from '@/lib/security/captcha-types';
import { sanitizeApiError } from '@/lib/security/api-error';

const SendRegisterOtpSchema = z.object({
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Format alamat email tidak valid.'),
  fullName: z.string().trim().max(120).optional(),
  captcha: z.custom<CaptchaPayload>().optional(),
});

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Layanan database belum siap.' }, { status: 503 });
  }

  if (!isGmailSmtpConfigured()) {
    return NextResponse.json(
      {
        error:
          'Layanan pengiriman email OTP (GMAIL_SMTP_USER / GMAIL_SMTP_APP_PASSWORD) belum dikonfigurasi.',
      },
      { status: 503 }
    );
  }

  try {
    const clientIp = getRequestClientIp(request) || 'unknown';
    const ipRateKey = `auth:reg:send-otp:ip:${clientIp}`;
    const currentLimit = await getRateLimitState(ipRateKey);
    if (currentLimit.lockedUntil && currentLimit.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((currentLimit.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Terlalu banyak permintaan kode OTP. Silakan tunggu beberapa menit sebelum mencoba lagi.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    const body = await request.json();
    const parsed = SendRegisterOtpSchema.safeParse(body);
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

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const admin = createSupabaseAdminClient();

    const { data: existingProfile } = await admin
      .from('profiles')
      .select('id, account_status, is_active')
      .ilike('email', normalizedEmail.replace(/[\\%_]/g, '\\$&'))
      .maybeSingle();

    if (existingProfile) {
      const status =
        existingProfile.account_status || (existingProfile.is_active ? 'AKTIF' : 'NONAKTIF');

      // Jika statusnya DITOLAK biasa (bukan DITOLAK_PERMANEN), izinkan kirim OTP untuk daftar ulang
      if (status !== 'DITOLAK') {
        return NextResponse.json(
          {
            code: 'EMAIL_ALREADY_REGISTERED',
            accountStatus: status,
            email: normalizedEmail,
            error:
              status === 'DITOLAK_PERMANEN'
                ? 'Pendaftaran dengan alamat email ini telah ditolak secara permanen oleh Admin dan tidak dapat digunakan kembali.'
                : 'Alamat email tersebut sudah terdaftar pada akun lain.',
          },
          { status: 409 }
        );
      }
    }

    const [school, otp] = await Promise.all([
      getInstitutionSettings(),
      Promise.resolve(generateNumericOtp()),
    ]);

    const signedToken = createSignedOtpToken(`register:${normalizedEmail}`, otp);
    const emailPayload = buildRegistrationOtpEmail({
      institutionName: school.name,
      institutionAddress: school.address,
      institutionEmail: school.email,
      recipientName: parsed.data.fullName?.trim() || 'Calon Pengguna',
      recipientEmail: normalizedEmail,
      otpCode: otp,
      requestedAtWib: formatWibDateTime(),
    });

    await sendInstitutionalEmail({
      senderLabel: school.short_name || school.name,
      to: normalizedEmail,
      ...emailPayload,
    });

    const response = NextResponse.json({
      ok: true,
      message: `Kode OTP 6 digit telah dikirim ke ${normalizedEmail}.`,
    });

    response.cookies.set(REGISTER_OTP_COOKIE, signedToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 10 * 60,
    });

    return response;
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal mengirim kode OTP.') },
      { status: 500 }
    );
  }
}
