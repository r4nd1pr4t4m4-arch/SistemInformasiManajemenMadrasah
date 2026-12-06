import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { RESET_OTP_COOKIE_NAME, verifySignedOtpToken } from '@/lib/auth/otp-token';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildPasswordChangedEmail } from '@/lib/email/templates';
import { getRequestClientIp } from '@/lib/security/captcha-server';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const LOGIN_ATTEMPTS_COOKIE = 'simms_login_attempts';

const ConfirmResetSchema = z.object({
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Alamat email tidak valid.'),
  otpCode: z.string().trim().regex(/^\d{6}$/, 'Kode OTP harus 6 digit angka.'),
  newPassword: z
    .string()
    .min(8, 'Kata sandi minimal 8 karakter.')
    .max(128, 'Kata sandi maksimal 128 karakter.'),
});

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Layanan autentikasi belum siap.' }, { status: 503 });
  }

  try {
    const clientIp = getRequestClientIp(request) || 'unknown';
    const ipRateKey = `auth:reset:confirm:ip:${clientIp}`;
    const currentLimit = await getRateLimitState(ipRateKey);
    if (currentLimit.lockedUntil && currentLimit.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((currentLimit.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan reset kata sandi. Silakan tunggu beberapa menit.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    const body = await request.json();
    const parsed = ConfirmResetSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Email, kode OTP, dan kata sandi baru wajib diisi.' },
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
        { error: 'Terlalu banyak percobaan reset kata sandi. Silakan tunggu beberapa menit.' },
        { status: 429, headers: { 'Retry-After': '300' } }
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
      return NextResponse.json({ error: 'Akun tidak ditemukan.' }, { status: 404 });
    }

    const pwdCheck = validatePasswordStrength(parsed.data.newPassword, profile.full_name);
    if (!pwdCheck.isValid) {
      return NextResponse.json(
        { error: `Kata sandi belum memenuhi syarat: ${pwdCheck.errors[0]}` },
        { status: 400 }
      );
    }

    const cookieStore = await cookies();
    const token = cookieStore.get(RESET_OTP_COOKIE_NAME)?.value;
    if (!token) {
      return NextResponse.json(
        { error: 'Kode OTP belum dikirim atau sudah kedaluwarsa.' },
        { status: 400 }
      );
    }

    const check = await verifySignedOtpToken(token, profile.id, parsed.data.otpCode);
    if (!check.valid) {
      return NextResponse.json(
        { error: check.reason || 'Kode OTP tidak valid.' },
        { status: 400 }
      );
    }

    const { error } = await supabase.auth.admin.updateUserById(profile.id, {
      password: parsed.data.newPassword,
    });

    if (error) {
      return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
    }

    if (isGmailSmtpConfigured()) {
      try {
        const school = await getInstitutionSettings();
        const notice = buildPasswordChangedEmail({
          institutionName: school.name,
          institutionAddress: school.address,
          institutionEmail: school.email,
          recipientName: profile.full_name || email,
          recipientEmail: email,
          changedAtWib: formatWibDateTime(),
        });
        await sendInstitutionalEmail({
          senderLabel: school.short_name || school.name,
          to: email,
          ...notice,
        });
      } catch {
        // Non-blocking notification
      }
    }

    // Bersihkan lockout login agar pengguna bisa langsung masuk dengan kata sandi baru
    await Promise.all([
      clearRateLimit(`login:email:${email}`),
      clientIp !== 'unknown' ? clearRateLimit(`login:ip:${clientIp}`) : Promise.resolve(),
    ]);

    const response = NextResponse.json({
      ok: true,
      message: 'Kata sandi berhasil direset. Silakan masuk dengan kata sandi baru.',
    });
    response.cookies.delete(RESET_OTP_COOKIE_NAME);
    response.cookies.delete(LOGIN_ATTEMPTS_COOKIE);
    return response;
  } catch {
    return NextResponse.json({ error: 'Gagal mereset kata sandi.' }, { status: 500 });
  }
}
