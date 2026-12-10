import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { OTP_COOKIE_NAME, verifySignedOtpToken } from '@/lib/auth/otp-token';
import { STEP_UP_COOKIE } from '@/lib/auth/step-up';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { getInstitutionSettings } from '@/lib/data/public-queries';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildPasswordChangedEmail } from '@/lib/email/templates';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const PWD_CHANGE_MAX_FAILS = 5;
const PWD_CHANGE_WINDOW_SECONDS = 15 * 60;
const PWD_CHANGE_LOCKOUT_MS = 15 * 60 * 1000;

const ChangePasswordSchema = z
  .object({
    method: z.enum(['otp', 'mfa']).default('otp'),
    currentPassword: z.string().min(1).max(128),
    otpCode: z.string().max(16).optional().default(''),
    newPassword: z.string().min(8).max(128),
  })
  .superRefine((val, ctx) => {
    if (val.method === 'otp' && !/^\d{6}$/.test(val.otpCode.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['otpCode'],
        message: 'Kode OTP harus 6 digit angka.',
      });
    }
  });

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session || !session.email) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Layanan autentikasi belum siap.' },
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
    const parsed = ChangePasswordSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'Kata sandi saat ini dan kata sandi baru (8–128 karakter) wajib diisi.',
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (parsed.data.newPassword === parsed.data.currentPassword) {
      return NextResponse.json(
        { error: 'Kata sandi baru harus berbeda dari kata sandi saat ini.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const rateKey = `pwd_change_confirm:${session.userId}`;
    const rateState = await getRateLimitState(rateKey);
    if (rateState.lockedUntil && rateState.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((rateState.lockedUntil - Date.now()) / 1000));
      const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
      return NextResponse.json(
        {
          error: `Terlalu banyak percobaan verifikasi yang gagal. Silakan coba lagi dalam ${waitMin} menit.`,
        },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
      );
    }

    const recordFailure = async () => {
      await incrementRateLimit(rateKey, {
        ttlSeconds: PWD_CHANGE_WINDOW_SECONDS,
        lockoutThreshold: PWD_CHANGE_MAX_FAILS,
        lockoutDurationMs: PWD_CHANGE_LOCKOUT_MS,
      });
    };

    // 1. Jika menggunakan MFA, pastikan sesi saat ini sudah AAL2 sebelum verifikasi password
    const serverClient = await createSupabaseServerClient();
    if (parsed.data.method === 'mfa') {
      const { data: aal } = await serverClient.auth.mfa.getAuthenticatorAssuranceLevel();
      if (aal?.currentLevel !== 'aal2') {
        return NextResponse.json(
          { error: 'Verifikasi MFA (AAL2) diperlukan sebelum mengganti kata sandi.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    }

    // 2. Validasi kata sandi saat ini menggunakan client stateless agar cookie sesi (termasuk AAL2) tidak tertimpa
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json(
        { error: 'Layanan autentikasi belum siap.' },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }
    const verifyClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: pwdData, error: pwdErr } = await verifyClient.auth.signInWithPassword({
      email: session.email,
      password: parsed.data.currentPassword,
    });
    if (pwdErr || !pwdData.user || pwdData.user.id !== session.userId) {
      await recordFailure();
      return NextResponse.json(
        { error: 'Kata sandi saat ini salah.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 3. Validasi kebijakan kekuatan kata sandi baru
    const strengthCheck = validatePasswordStrength(parsed.data.newPassword, session.fullName);
    if (!strengthCheck.isValid) {
      return NextResponse.json(
        { error: `Kata sandi baru belum memenuhi syarat: ${strengthCheck.errors[0]}` },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 4. Verifikasi OTP jika method === 'otp'
    if (parsed.data.method === 'otp') {
      const cookieStore = await cookies();
      const token = cookieStore.get(OTP_COOKIE_NAME)?.value;

      if (!token) {
        return NextResponse.json(
          {
            error:
              'Kode OTP belum dikirim atau sudah kedaluwarsa. Klik Kirim Kode OTP terlebih dahulu.',
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const check = await verifySignedOtpToken(
        token,
        session.userId,
        parsed.data.otpCode.trim(),
        'change_password'
      );
      if (!check.valid) {
        await recordFailure();
        return NextResponse.json(
          { error: check.reason || 'Kode OTP tidak valid.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
    }

    const supabase = createSupabaseAdminClient();
    const { error } = await supabase.auth.admin.updateUserById(session.userId, {
      password: parsed.data.newPassword,
    });

    if (error) {
      return NextResponse.json(
        { error: sanitizeApiError(error) },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    await clearRateLimit(rateKey);

    await recordAuditLog({
      session,
      request,
      module: 'AUTH_SECURITY',
      action: 'PASSWORD_CHANGED',
      entityType: 'profile',
      entityId: session.userId,
      summary: `Pengguna mengganti kata sandi melalui metode ${parsed.data.method.toUpperCase()}.`,
      metadata: { method: parsed.data.method },
    });

    if (isGmailSmtpConfigured()) {
      try {
        const school = await getInstitutionSettings();
        const notice = buildPasswordChangedEmail({
          institutionName: school.name,
          institutionAddress: school.address,
          institutionEmail: school.email,
          recipientName: session.fullName,
          recipientEmail: session.email,
          changedAtWib: formatWibDateTime(),
        });
        await sendInstitutionalEmail({
          senderLabel: school.short_name || school.name,
          to: session.email,
          ...notice,
        });
      } catch {
        // Non-blocking notification
      }
    }

    const response = NextResponse.json(
      {
        ok: true,
        message: 'Kata sandi akun berhasil diperbarui.',
      },
      { headers: NO_STORE_HEADERS }
    );
    if (parsed.data.method === 'otp') {
      response.cookies.delete(OTP_COOKIE_NAME);
    }
    response.cookies.delete(STEP_UP_COOKIE);
    return response;
  } catch {
    return NextResponse.json(
      { error: 'Gagal memproses perubahan kata sandi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
