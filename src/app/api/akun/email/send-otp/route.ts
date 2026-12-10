import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import {
  createSignedOtpToken,
  EMAIL_CHANGE_OTP_COOKIE,
  generateNumericOtp,
} from '@/lib/auth/otp-token';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildEmailChangeOtpEmail } from '@/lib/email/templates';
import { escapeLikePattern } from '@/lib/sdm/sync';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const OTP_SEND_COOLDOWN_SECONDS = 60;
const OTP_SEND_MAX_PER_WINDOW = 5;
const OTP_SEND_WINDOW_SECONDS = 15 * 60;
const OTP_SEND_LOCKOUT_MS = 15 * 60 * 1000;

const SendEmailOtpSchema = z.object({
  newEmail: z
    .string()
    .trim()
    .max(254, 'Alamat email terlalu panjang.')
    .email('Format alamat email baru tidak valid.'),
});

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Layanan database belum siap.' },
      { status: 503, headers: NO_STORE_HEADERS }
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

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Format payload JSON tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const parsed = SendEmailOtpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Alamat email baru tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const cooldownKey = `email_change_otp_cd:${session.userId}`;
    const windowKey = `email_change_otp_win:${session.userId}`;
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
          error: `Mohon tunggu ${OTP_SEND_COOLDOWN_SECONDS} detik sebelum mengirim ulang kode OTP.`,
        },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(OTP_SEND_COOLDOWN_SECONDS) } }
      );
    }

    const normalizedNewEmail = parsed.data.newEmail.trim().toLowerCase();
    if (session.email && normalizedNewEmail === session.email.trim().toLowerCase()) {
      return NextResponse.json(
        { error: 'Alamat email baru harus berbeda dari alamat email saat ini.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const admin = createSupabaseAdminClient();
    const { data: existingProfile } = await admin
      .from('profiles')
      .select('id')
      .ilike('email', escapeLikePattern(normalizedNewEmail))
      .neq('id', session.userId)
      .maybeSingle();

    if (existingProfile) {
      return NextResponse.json(
        { error: 'Alamat email baru tersebut sudah terdaftar pada akun lain.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Catat cooldown & kuota sebelum mengirim email untuk mencegah race condition
    const [, nextWindow] = await Promise.all([
      incrementRateLimit(cooldownKey, { ttlSeconds: OTP_SEND_COOLDOWN_SECONDS }),
      incrementRateLimit(windowKey, {
        ttlSeconds: OTP_SEND_WINDOW_SECONDS,
        lockoutThreshold: OTP_SEND_MAX_PER_WINDOW,
        lockoutDurationMs: OTP_SEND_LOCKOUT_MS,
      }),
    ]);
    if (
      nextWindow.lockedUntil &&
      nextWindow.lockedUntil > Date.now() &&
      nextWindow.count > OTP_SEND_MAX_PER_WINDOW
    ) {
      const retryAfter = Math.max(1, Math.ceil((nextWindow.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Batas permintaan kode OTP tercapai. Silakan coba lagi nanti.' },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
      );
    }

    const school = await getInstitutionSettings();
    const otp = generateNumericOtp();

    // Ikat token OTP ke userId + alamat email baru + purpose 'change_email'
    const signedToken = createSignedOtpToken(
      `${session.userId}:${normalizedNewEmail}`,
      otp,
      'change_email'
    );
    const emailPayload = buildEmailChangeOtpEmail({
      institutionName: school.name,
      institutionAddress: school.address,
      institutionEmail: school.email,
      recipientName: session.fullName,
      newEmail: normalizedNewEmail,
      otpCode: otp,
      requestedAtWib: formatWibDateTime(),
    });

    try {
      await sendInstitutionalEmail({
        senderLabel: school.short_name || school.name,
        to: normalizedNewEmail,
        ...emailPayload,
      });
    } catch (smtpErr) {
      await clearRateLimit(cooldownKey);
      throw smtpErr;
    }

    const response = NextResponse.json(
      {
        ok: true,
        message: `Kode OTP 6 digit telah dikirim ke alamat email baru (${normalizedNewEmail}).`,
      },
      { headers: NO_STORE_HEADERS }
    );

    response.cookies.set(EMAIL_CHANGE_OTP_COOKIE, signedToken, {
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
          'Gagal mengirim kode OTP ke alamat email baru. Silakan coba beberapa saat lagi.',
          'POST /api/akun/email/send-otp'
        ),
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
