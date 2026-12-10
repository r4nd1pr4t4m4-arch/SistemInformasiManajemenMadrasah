import { NextResponse } from 'next/server';
import { requireApiRoles, PERMISSIONS } from '@/lib/auth/api-guard';
import { createSignedOtpToken, generateNumericOtp } from '@/lib/auth/otp-token';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildTteOtpEmail } from '@/lib/email/templates';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import { TTE_OTP_COOKIE_NAME } from '@/lib/tte/approval-auth';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const TTE_OTP_COOLDOWN_SECONDS = 60;
const TTE_OTP_MAX_PER_WINDOW = 5;
const TTE_OTP_WINDOW_SECONDS = 15 * 60;
const TTE_OTP_LOCKOUT_MS = 15 * 60 * 1000;

export async function POST() {
  const guard = await requireApiRoles(PERMISSIONS.TTE_APPROVE_OR_REVOKE);
  if (guard.errorResponse) return guard.errorResponse;
  const session = guard.session!;

  if (!session.email) {
    return NextResponse.json(
      { error: 'Akun Anda belum memiliki alamat email untuk menerima OTP.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (!isGmailSmtpConfigured()) {
    return NextResponse.json(
      {
        error:
          'Layanan email SMTP belum dikonfigurasi. Gunakan metode verifikasi lain (Kata Sandi, MFA, atau Passphrase TTE).',
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const cooldownKey = `tte_otp_cd:${session.userId}`;
  const windowKey = `tte_otp_win:${session.userId}`;
  const [cooldownState, windowState] = await Promise.all([
    getRateLimitState(cooldownKey),
    getRateLimitState(windowKey),
  ]);

  if (windowState.lockedUntil && windowState.lockedUntil > Date.now()) {
    const retryAfter = Math.max(1, Math.ceil((windowState.lockedUntil - Date.now()) / 1000));
    const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
    return NextResponse.json(
      { error: `Terlalu banyak permintaan OTP TTE. Silakan coba lagi dalam ${waitMin} menit.` },
      { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
    );
  }
  if (cooldownState.count > 0) {
    return NextResponse.json(
      { error: `Mohon tunggu ${TTE_OTP_COOLDOWN_SECONDS} detik sebelum mengirim ulang kode OTP.` },
      { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(TTE_OTP_COOLDOWN_SECONDS) } }
    );
  }

  const [, nextWindow] = await Promise.all([
    incrementRateLimit(cooldownKey, { ttlSeconds: TTE_OTP_COOLDOWN_SECONDS }),
    incrementRateLimit(windowKey, {
      ttlSeconds: TTE_OTP_WINDOW_SECONDS,
      lockoutThreshold: TTE_OTP_MAX_PER_WINDOW,
      lockoutDurationMs: TTE_OTP_LOCKOUT_MS,
    }),
  ]);
  if (
    nextWindow.lockedUntil &&
    nextWindow.lockedUntil > Date.now() &&
    nextWindow.count > TTE_OTP_MAX_PER_WINDOW
  ) {
    const retryAfter = Math.max(1, Math.ceil((nextWindow.lockedUntil - Date.now()) / 1000));
    return NextResponse.json(
      { error: 'Batas pengiriman kode OTP TTE tercapai. Silakan coba lagi nanti.' },
      { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
    );
  }

  const school = await getInstitutionSettings();
  const otp = generateNumericOtp();
  const token = createSignedOtpToken(session.userId, otp, 'tte_approve');
  const wibTime = formatWibDateTime(new Date());
  const emailPayload = buildTteOtpEmail({
    institutionName: school.short_name || school.name || 'SiM-M',
    institutionAddress: school.address,
    institutionEmail: school.email,
    recipientName: session.fullName || 'Pejabat Penandatangan',
    recipientEmail: session.email,
    otpCode: otp,
    requestedAtWib: wibTime,
  });

  try {
    await sendInstitutionalEmail({
      senderLabel: `${school.short_name || school.name || 'SiM-M'} — TTE Digital`,
      to: session.email,
      ...emailPayload,
    });
  } catch (err) {
    await clearRateLimit(cooldownKey);
    console.error('[TTE SendOTP] error:', err);
    return NextResponse.json(
      { error: 'Gagal mengirim kode OTP ke email Anda. Coba lagi atau pilih metode lain.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  const response = NextResponse.json(
    {
      ok: true,
      message: 'Kode OTP telah dikirim ke email akun Anda (berlaku 10 menit).',
    },
    { headers: NO_STORE_HEADERS }
  );
  response.cookies.set(TTE_OTP_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  });
  return response;
}
