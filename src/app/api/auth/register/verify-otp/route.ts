import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createSignedActionToken,
  REGISTER_OTP_COOKIE,
  REGISTER_VERIFIED_COOKIE,
  verifySignedOtpToken,
} from '@/lib/auth/otp-token';
import { getRequestClientIp } from '@/lib/security/captcha-server';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const VerifyRegisterOtpSchema = z.object({
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Format alamat email tidak valid.'),
  otpCode: z.string().trim().regex(/^\d{6}$/, 'Kode OTP harus 6 digit angka.'),
});

export async function POST(request: Request) {
  try {
    const clientIp = getRequestClientIp(request);
    const ipRateKey = clientIp && clientIp !== 'unknown' ? `auth:reg:verify-otp:ip:${clientIp}` : null;
    if (ipRateKey) {
      const currentLimit = await getRateLimitState(ipRateKey);
      if (currentLimit.lockedUntil && currentLimit.lockedUntil > Date.now()) {
        const retryAfter = Math.max(1, Math.ceil((currentLimit.lockedUntil - Date.now()) / 1000));
        return NextResponse.json(
          { error: 'Terlalu banyak percobaan verifikasi OTP. Silakan tunggu beberapa menit.' },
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

    const parsed = VerifyRegisterOtpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data verifikasi OTP tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const emailRateKey = `auth:reg:verify-otp:email:${normalizedEmail}`;
    const emailLimit = await getRateLimitState(emailRateKey);
    if (emailLimit.lockedUntil && emailLimit.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((emailLimit.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan OTP gagal untuk email ini. Silakan tunggu beberapa menit.' },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
      );
    }

    const cookieStore = await cookies();
    const otpCookie = cookieStore.get(REGISTER_OTP_COOKIE)?.value;

    if (!otpCookie) {
      return NextResponse.json(
        { error: 'Sesi OTP tidak ditemukan atau sudah kedaluwarsa. Silakan kirim ulang kode OTP.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const check = await verifySignedOtpToken(
      otpCookie,
      `register:${normalizedEmail}`,
      parsed.data.otpCode,
      'register'
    );
    if (!check.valid) {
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
      return NextResponse.json(
        { error: check.reason || 'Kode OTP tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    await clearRateLimit(emailRateKey);

    const verifiedToken = createSignedActionToken(normalizedEmail, 'register_verified');
    const response = NextResponse.json(
      {
        ok: true,
        message: 'Alamat email berhasil diverifikasi. Silakan lanjutkan klik "Buat Akun".',
      },
      { headers: NO_STORE_HEADERS }
    );

    response.cookies.delete(REGISTER_OTP_COOKIE);
    response.cookies.set(REGISTER_VERIFIED_COOKIE, verifiedToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: 10 * 60,
    });

    return response;
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal memverifikasi OTP.') },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
