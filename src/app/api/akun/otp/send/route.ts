import { NextResponse } from 'next/server';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import {
  createSignedOtpToken,
  generateNumericOtp,
  OTP_COOKIE_NAME,
} from '@/lib/auth/otp-token';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildPasswordOtpEmail } from '@/lib/email/templates';
import { getRateLimitState, incrementRateLimit } from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const PWD_OTP_COOLDOWN_SECONDS = 60;
const PWD_OTP_MAX_PER_WINDOW = 5;
const PWD_OTP_WINDOW_SECONDS = 15 * 60;
const PWD_OTP_LOCKOUT_MS = 15 * 60 * 1000;

export async function POST() {
  const session = await getCurrentUserWithRoles();
  if (!session || !session.email) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu dengan akun yang memiliki email.' },
      { status: 401 }
    );
  }

  if (!isGmailSmtpConfigured()) {
    return NextResponse.json(
      {
        error: 'Layanan pengiriman email OTP belum aktif. Hubungi Administrator Madrasah.',
      },
      { status: 503 }
    );
  }

  const cooldownKey = `pwd_otp_cd:${session.userId}`;
  const windowKey = `pwd_otp_win:${session.userId}`;
  const [cooldownState, windowState] = await Promise.all([
    getRateLimitState(cooldownKey),
    getRateLimitState(windowKey),
  ]);

  if (windowState.lockedUntil && windowState.lockedUntil > Date.now()) {
    const waitMin = Math.max(1, Math.ceil((windowState.lockedUntil - Date.now()) / 60_000));
    return NextResponse.json(
      {
        error: `Terlalu banyak permintaan kode OTP. Silakan coba lagi dalam ${waitMin} menit.`,
      },
      { status: 429 }
    );
  }
  if (cooldownState.count > 0) {
    return NextResponse.json(
      {
        error: `Mohon tunggu ${PWD_OTP_COOLDOWN_SECONDS} detik sebelum mengirim ulang kode OTP.`,
      },
      { status: 429 }
    );
  }

  try {
    const school = await getInstitutionSettings();
    const otp = generateNumericOtp();

    const signedToken = createSignedOtpToken(session.userId, otp);
    const emailPayload = buildPasswordOtpEmail({
      institutionName: school.name,
      institutionAddress: school.address,
      institutionEmail: school.email,
      recipientName: session.fullName,
      recipientEmail: session.email,
      otpCode: otp,
      requestedAtWib: formatWibDateTime(),
    });

    await sendInstitutionalEmail({
      senderLabel: school.short_name || school.name,
      to: session.email,
      ...emailPayload,
    });

    await Promise.all([
      incrementRateLimit(cooldownKey, { ttlSeconds: PWD_OTP_COOLDOWN_SECONDS }),
      incrementRateLimit(windowKey, {
        ttlSeconds: PWD_OTP_WINDOW_SECONDS,
        lockoutThreshold: PWD_OTP_MAX_PER_WINDOW,
        lockoutDurationMs: PWD_OTP_LOCKOUT_MS,
      }),
    ]);

    const response = NextResponse.json({
      ok: true,
      message: `Kode OTP 6 digit telah dikirim ke ${session.email}.`,
    });

    response.cookies.set(OTP_COOKIE_NAME, signedToken, {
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
      { status: 500 }
    );
  }
}
