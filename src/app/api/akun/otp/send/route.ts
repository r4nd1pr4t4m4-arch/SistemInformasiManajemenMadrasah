import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import {
  createSignedOtpToken,
  generateNumericOtp,
  MFA_RESET_OTP_COOKIE_NAME,
  OTP_COOKIE_NAME,
} from '@/lib/auth/otp-token';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildMfaResetOtpEmail, buildPasswordOtpEmail } from '@/lib/email/templates';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const PWD_OTP_COOLDOWN_SECONDS = 60;
const PWD_OTP_MAX_PER_WINDOW = 5;
const PWD_OTP_WINDOW_SECONDS = 15 * 60;
const PWD_OTP_LOCKOUT_MS = 15 * 60 * 1000;

const SendAccountOtpSchema = z.object({
  purpose: z.enum(['change_password', 'reset_mfa']).default('change_password'),
});

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session || !session.email) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu dengan akun yang memiliki email.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (!isGmailSmtpConfigured()) {
    return NextResponse.json(
      {
        error: 'Layanan pengiriman email OTP belum aktif. Hubungi Administrator Madrasah.',
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  let purpose: 'change_password' | 'reset_mfa' = 'change_password';
  const rawBody = await request.text().catch(() => '');
  if (rawBody.trim().length > 0) {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      return NextResponse.json(
        { error: 'Format payload JSON tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const parsed = SendAccountOtpSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Tujuan pengiriman OTP tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    purpose = parsed.data.purpose;
  }

  const cooldownKey = `acct_otp_cd:${purpose}:${session.userId}`;
  const windowKey = `acct_otp_win:${purpose}:${session.userId}`;
  const [cooldownState, windowState] = await Promise.all([
    getRateLimitState(cooldownKey),
    getRateLimitState(windowKey),
  ]);

  if (windowState.lockedUntil && windowState.lockedUntil > Date.now()) {
    const retryAfter = Math.max(1, Math.ceil((windowState.lockedUntil - Date.now()) / 1000));
    const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
    return NextResponse.json(
      {
        error: `Terlalu banyak permintaan kode OTP. Silakan coba lagi dalam ${waitMin} menit.`,
      },
      { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
    );
  }
  if (cooldownState.count > 0) {
    return NextResponse.json(
      {
        error: `Mohon tunggu ${PWD_OTP_COOLDOWN_SECONDS} detik sebelum mengirim ulang kode OTP.`,
      },
      { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(PWD_OTP_COOLDOWN_SECONDS) } }
    );
  }

  try {
    // Catat cooldown & kuota sebelum mengirim email untuk mencegah race condition
    const [, nextWindow] = await Promise.all([
      incrementRateLimit(cooldownKey, { ttlSeconds: PWD_OTP_COOLDOWN_SECONDS }),
      incrementRateLimit(windowKey, {
        ttlSeconds: PWD_OTP_WINDOW_SECONDS,
        lockoutThreshold: PWD_OTP_MAX_PER_WINDOW,
        lockoutDurationMs: PWD_OTP_LOCKOUT_MS,
      }),
    ]);
    if (
      nextWindow.lockedUntil &&
      nextWindow.lockedUntil > Date.now() &&
      nextWindow.count > PWD_OTP_MAX_PER_WINDOW
    ) {
      const retryAfter = Math.max(1, Math.ceil((nextWindow.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Batas permintaan kode OTP tercapai. Silakan coba lagi nanti.' },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
      );
    }

    const school = await getInstitutionSettings();
    const otp = generateNumericOtp();

    const signedToken = createSignedOtpToken(session.userId, otp, purpose);
    const emailPayload =
      purpose === 'reset_mfa'
        ? buildMfaResetOtpEmail({
            institutionName: school.name,
            institutionAddress: school.address,
            institutionEmail: school.email,
            recipientName: session.fullName,
            recipientEmail: session.email,
            otpCode: otp,
            requestedAtWib: formatWibDateTime(),
          })
        : buildPasswordOtpEmail({
            institutionName: school.name,
            institutionAddress: school.address,
            institutionEmail: school.email,
            recipientName: session.fullName,
            recipientEmail: session.email,
            otpCode: otp,
            requestedAtWib: formatWibDateTime(),
          });

    try {
      await sendInstitutionalEmail({
        senderLabel: school.short_name || school.name,
        to: session.email,
        ...emailPayload,
      });
    } catch (smtpErr) {
      await clearRateLimit(cooldownKey);
      throw smtpErr;
    }

    const response = NextResponse.json(
      {
        ok: true,
        message: `Kode OTP 6 digit telah dikirim ke ${session.email}.`,
      },
      { headers: NO_STORE_HEADERS }
    );

    const cookieName =
      purpose === 'reset_mfa' ? MFA_RESET_OTP_COOKIE_NAME : OTP_COOKIE_NAME;
    response.cookies.set(cookieName, signedToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 600,
      path: '/',
    });

    return response;
  } catch (error) {
    return NextResponse.json(
      {
        error: sanitizeApiError(
          error,
          'Gagal mengirim kode OTP ke email Anda. Silakan coba beberapa saat lagi.',
          'POST /api/akun/otp/send'
        ),
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
