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
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import type { CaptchaPayload } from '@/lib/security/captcha-types';
import { sanitizeApiError } from '@/lib/security/api-error';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const REG_OTP_COOLDOWN_SECONDS = 60;
const REG_OTP_MAX_PER_WINDOW = 5;
const REG_OTP_WINDOW_SECONDS = 15 * 60;
const REG_OTP_LOCKOUT_MS = 15 * 60 * 1000;

const SendRegisterOtpSchema = z.object({
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Format alamat email tidak valid.'),
  fullName: z.string().trim().max(120).optional(),
  captcha: z.custom<CaptchaPayload>().optional(),
});

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Layanan database belum siap.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  if (!isGmailSmtpConfigured()) {
    return NextResponse.json(
      {
        error:
          'Layanan pengiriman email OTP (GMAIL_SMTP_USER / GMAIL_SMTP_APP_PASSWORD) belum dikonfigurasi.',
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const clientIp = getRequestClientIp(request);
    const ipRateKey = clientIp && clientIp !== 'unknown' ? `auth:reg:send-otp:ip:${clientIp}` : null;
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

    const parsed = SendRegisterOtpSchema.safeParse(body);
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
      action: 'register_otp',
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

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const cooldownKey = `auth:reg:send-otp:cd:${normalizedEmail}`;
    const windowKey = `auth:reg:send-otp:win:${normalizedEmail}`;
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
        { error: `Mohon tunggu ${REG_OTP_COOLDOWN_SECONDS} detik sebelum mengirim ulang kode OTP.` },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(REG_OTP_COOLDOWN_SECONDS) } }
      );
    }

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
          { status: 409, headers: NO_STORE_HEADERS }
        );
      }
    }

    // Catat cooldown & kuota sebelum mengirim email untuk mencegah race condition
    const [, nextWindow] = await Promise.all([
      incrementRateLimit(cooldownKey, { ttlSeconds: REG_OTP_COOLDOWN_SECONDS }),
      incrementRateLimit(windowKey, {
        ttlSeconds: REG_OTP_WINDOW_SECONDS,
        lockoutThreshold: REG_OTP_MAX_PER_WINDOW,
        lockoutDurationMs: REG_OTP_LOCKOUT_MS,
      }),
    ]);
    if (nextWindow.lockedUntil && nextWindow.lockedUntil > Date.now() && nextWindow.count > REG_OTP_MAX_PER_WINDOW) {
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

    const signedToken = createSignedOtpToken(`register:${normalizedEmail}`, otp, 'register');
    const emailPayload = buildRegistrationOtpEmail({
      institutionName: school.name,
      institutionAddress: school.address,
      institutionEmail: school.email,
      recipientName: parsed.data.fullName?.trim() || 'Calon Pengguna',
      recipientEmail: normalizedEmail,
      otpCode: otp,
      requestedAtWib: formatWibDateTime(),
    });

    try {
      await sendInstitutionalEmail({
        senderLabel: school.short_name || school.name,
        to: normalizedEmail,
        ...emailPayload,
      });
    } catch (smtpErr) {
      await clearRateLimit(cooldownKey);
      throw smtpErr;
    }

    const response = NextResponse.json(
      {
        ok: true,
        message: `Kode OTP 6 digit telah dikirim ke ${normalizedEmail}.`,
      },
      { headers: NO_STORE_HEADERS }
    );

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
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
