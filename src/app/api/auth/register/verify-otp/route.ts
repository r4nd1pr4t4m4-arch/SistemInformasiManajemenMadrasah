import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createSignedOtpToken,
  REGISTER_OTP_COOKIE,
  REGISTER_VERIFIED_COOKIE,
  verifySignedOtpToken,
} from '@/lib/auth/otp-token';
import { getRequestClientIp } from '@/lib/security/captcha-server';
import { getRateLimitState, incrementRateLimit } from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const VerifyRegisterOtpSchema = z.object({
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Format alamat email tidak valid.'),
  otpCode: z.string().trim().regex(/^\d{6}$/, 'Kode OTP harus 6 digit angka.'),
});

export async function POST(request: Request) {
  try {
    const clientIp = getRequestClientIp(request) || 'unknown';
    const ipRateKey = `auth:reg:verify-otp:ip:${clientIp}`;
    const currentLimit = await getRateLimitState(ipRateKey);
    if (currentLimit.lockedUntil && currentLimit.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((currentLimit.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan verifikasi OTP. Silakan tunggu beberapa menit.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    const body = await request.json();
    const parsed = VerifyRegisterOtpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data verifikasi OTP tidak valid.' },
        { status: 400 }
      );
    }

    const nextLimit = await incrementRateLimit(ipRateKey, {
      ttlSeconds: 300,
      lockoutThreshold: 15,
      lockoutDurationMs: 300_000,
    });
    if (nextLimit.lockedUntil && nextLimit.lockedUntil > Date.now()) {
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan verifikasi OTP. Silakan tunggu beberapa menit.' },
        { status: 429, headers: { 'Retry-After': '300' } }
      );
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const cookieStore = await cookies();
    const otpCookie = cookieStore.get(REGISTER_OTP_COOKIE)?.value;

    if (!otpCookie) {
      return NextResponse.json(
        { error: 'Sesi OTP tidak ditemukan atau sudah kedaluwarsa. Silakan kirim ulang kode OTP.' },
        { status: 400 }
      );
    }

    const check = await verifySignedOtpToken(
      otpCookie,
      `register:${normalizedEmail}`,
      parsed.data.otpCode
    );
    if (!check.valid) {
      return NextResponse.json(
        { error: check.reason || 'Kode OTP tidak valid.' },
        { status: 400 }
      );
    }

    const verifiedToken = createSignedOtpToken(`verified:${normalizedEmail}`, 'VERIFIED');
    const response = NextResponse.json({
      ok: true,
      message: 'Alamat email berhasil diverifikasi. Silakan lanjutkan klik "Buat Akun".',
    });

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
      { status: 500 }
    );
  }
}
