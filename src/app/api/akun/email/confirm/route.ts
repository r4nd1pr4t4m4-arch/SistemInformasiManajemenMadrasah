import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { EMAIL_CHANGE_OTP_COOKIE, verifySignedOtpToken } from '@/lib/auth/otp-token';
import { STEP_UP_COOKIE } from '@/lib/auth/step-up';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { syncProfileContactToEntities } from '@/lib/sdm/sync';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const CONFIRM_EMAIL_MAX_FAILS = 5;
const CONFIRM_EMAIL_WINDOW_SECONDS = 15 * 60;
const CONFIRM_EMAIL_LOCKOUT_MS = 15 * 60 * 1000;

const ConfirmEmailChangeSchema = z.object({
  newEmail: z
    .string()
    .trim()
    .max(254, 'Alamat email terlalu panjang.')
    .email('Format alamat email baru tidak valid.'),
  currentPassword: z.string().min(1, 'Kata sandi saat ini wajib diisi.').max(128),
  otpCode: z.string().trim().regex(/^\d{6}$/, 'Kode OTP harus 6 digit angka.'),
  mfaCode: z.string().max(16).optional().default(''),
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
    const parsed = ConfirmEmailChangeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data permintaan tidak lengkap.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const rateKey = `email_change_confirm:${session.userId}`;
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
        ttlSeconds: CONFIRM_EMAIL_WINDOW_SECONDS,
        lockoutThreshold: CONFIRM_EMAIL_MAX_FAILS,
        lockoutDurationMs: CONFIRM_EMAIL_LOCKOUT_MS,
      });
    };

    const previousEmail = session.email.trim().toLowerCase();
    const normalizedNewEmail = parsed.data.newEmail.trim().toLowerCase();
    if (normalizedNewEmail === previousEmail) {
      return NextResponse.json(
        { error: 'Alamat email baru harus berbeda dari email saat ini.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 1. Verifikasi kata sandi saat ini menggunakan client stateless agar cookie sesi (termasuk AAL2) tidak tertimpa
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
    const serverClient = await createSupabaseServerClient();

    // 2. Verifikasi MFA jika akun memiliki faktor TOTP aktif (mendukung multi-TOTP)
    const admin = createSupabaseAdminClient();
    const { data: factorRes, error: factorErr } = await admin.auth.admin.mfa.listFactors({
      userId: session.userId,
    });
    if (factorErr) {
      return NextResponse.json(
        { error: sanitizeApiError(factorErr) },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const verifiedTotpFactors = (factorRes?.factors || []).filter(
      (f) => f.status === 'verified' && f.factor_type === 'totp'
    );
    if (verifiedTotpFactors.length > 0) {
      const mfaInput = parsed.data.mfaCode.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(mfaInput)) {
        return NextResponse.json(
          { error: 'Akun Anda mengaktifkan MFA. Masukkan kode authenticator 6 digit.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      let mfaVerified = false;
      for (const factor of verifiedTotpFactors) {
        const { error: mfaVerifyErr } = await serverClient.auth.mfa.challengeAndVerify({
          factorId: factor.id,
          code: mfaInput,
        });
        if (!mfaVerifyErr) {
          mfaVerified = true;
          break;
        }
      }
      if (!mfaVerified) {
        await recordFailure();
        return NextResponse.json(
          { error: 'Kode MFA tidak valid atau sudah kedaluwarsa.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }
    }

    // 3. Verifikasi OTP yang dikirim ke alamat email baru
    const cookieStore = await cookies();
    const token = cookieStore.get(EMAIL_CHANGE_OTP_COOKIE)?.value;
    if (!token) {
      return NextResponse.json(
        {
          error:
            'Kode OTP email baru belum dikirim atau sudah kedaluwarsa. Klik "Kirim OTP ke Email Baru".',
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const otpCheck = await verifySignedOtpToken(
      token,
      `${session.userId}:${normalizedNewEmail}`,
      parsed.data.otpCode,
      'change_email'
    );
    if (!otpCheck.valid) {
      await recordFailure();
      return NextResponse.json(
        { error: otpCheck.reason || 'Kode OTP email baru tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 4. Perbarui email di Supabase Auth dan tabel profiles
    const { error: updateAuthErr } = await admin.auth.admin.updateUserById(session.userId, {
      email: normalizedNewEmail,
      email_confirm: true,
    });
    if (updateAuthErr) {
      return NextResponse.json(
        { error: sanitizeApiError(updateAuthErr) },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { error: updateProfileErr } = await admin
      .from('profiles')
      .update({
        email: normalizedNewEmail,
        updated_at: new Date().toISOString(),
      })
      .eq('id', session.userId);
    if (updateProfileErr) {
      console.error('[SIMMS API Error] POST /api/akun/email/confirm profiles:', updateProfileErr);
    }

    await syncProfileContactToEntities(admin, session.userId, {
      email: normalizedNewEmail,
    });

    await clearRateLimit(rateKey);

    await recordAuditLog({
      session,
      request,
      module: 'AUTH_SECURITY',
      action: 'EMAIL_CHANGED',
      entityType: 'profile',
      entityId: session.userId,
      summary: `Pengguna mengubah alamat email akun dari ${previousEmail} menjadi ${normalizedNewEmail}.`,
      metadata: { previousEmail, newEmail: normalizedNewEmail },
    });

    const response = NextResponse.json(
      {
        ok: true,
        email: normalizedNewEmail,
        message: `Alamat email akun berhasil diubah menjadi ${normalizedNewEmail}.`,
      },
      { headers: NO_STORE_HEADERS }
    );
    response.cookies.delete(EMAIL_CHANGE_OTP_COOKIE);
    response.cookies.delete(STEP_UP_COOKIE);
    return response;
  } catch {
    return NextResponse.json(
      { error: 'Gagal memproses pergantian alamat email.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
