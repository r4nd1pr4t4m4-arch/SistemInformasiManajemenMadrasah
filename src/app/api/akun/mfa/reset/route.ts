import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { MFA_RESET_OTP_COOKIE_NAME, verifySignedOtpToken } from '@/lib/auth/otp-token';
import { STEP_UP_COOKIE } from '@/lib/auth/step-up';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const MFA_RESET_MAX_FAILS = 5;
const MFA_RESET_WINDOW_SECONDS = 15 * 60;
const MFA_RESET_LOCKOUT_MS = 15 * 60 * 1000;

const ResetMfaSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  otpCode: z.string().trim().regex(/^\d{6}$/, 'Kode OTP harus 6 digit angka.'),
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
    const parsed = ResetMfaSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error:
            parsed.error.issues[0]?.message ||
            'Kata sandi saat ini dan kode OTP 6 digit wajib diisi.',
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const rateKey = `mfa_reset_confirm:${session.userId}`;
    const rateState = await getRateLimitState(rateKey);
    if (rateState.lockedUntil && rateState.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((rateState.lockedUntil - Date.now()) / 1000));
      const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
      return NextResponse.json(
        {
          error: `Terlalu banyak percobaan reset MFA yang gagal. Silakan coba lagi dalam ${waitMin} menit.`,
        },
        { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
      );
    }

    const recordFailure = async () => {
      await incrementRateLimit(rateKey, {
        ttlSeconds: MFA_RESET_WINDOW_SECONDS,
        lockoutThreshold: MFA_RESET_MAX_FAILS,
        lockoutDurationMs: MFA_RESET_LOCKOUT_MS,
      });
    };

    // 1. Verifikasi kata sandi saat ini secara stateless agar cookie sesi aktif tidak tertimpa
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

    // 2. Verifikasi kode OTP email (scoped purpose: 'reset_mfa')
    const cookieStore = await cookies();
    const token = cookieStore.get(MFA_RESET_OTP_COOKIE_NAME)?.value;
    if (!token) {
      return NextResponse.json(
        { error: 'Kode OTP belum dikirim atau sudah kedaluwarsa. Klik Kirim Kode OTP.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const otpCheck = await verifySignedOtpToken(
      token,
      session.userId,
      parsed.data.otpCode,
      'reset_mfa'
    );
    if (!otpCheck.valid) {
      await recordFailure();
      return NextResponse.json(
        { error: otpCheck.reason || 'Kode OTP tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 3. Hapus seluruh faktor MFA milik user & bersihkan recovery codes lama
    const admin = createSupabaseAdminClient();
    const { data: factorList, error: listErr } = await admin.auth.admin.mfa.listFactors({
      userId: session.userId,
    });
    if (listErr) {
      return NextResponse.json(
        { error: sanitizeApiError(listErr, 'Gagal memuat daftar perangkat MFA.', 'POST /api/akun/mfa/reset') },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const factors = factorList?.factors || [];
    for (const factor of factors) {
      const { error: delErr } = await admin.auth.admin.mfa.deleteFactor({
        id: factor.id,
        userId: session.userId,
      });
      if (delErr) {
        return NextResponse.json(
          {
            error: sanitizeApiError(
              delErr,
              'Gagal menghapus perangkat MFA.',
              'POST /api/akun/mfa/reset'
            ),
          },
          { status: 500, headers: NO_STORE_HEADERS }
        );
      }
    }

    await admin.from('user_mfa_recovery_codes').delete().eq('user_id', session.userId);
    await clearRateLimit(rateKey);

    await recordAuditLog({
      session,
      request,
      module: 'AUTH_SECURITY',
      action: 'RESET_ALL_MFA',
      entityType: 'profile',
      entityId: session.userId,
      summary: `Pengguna mereset seluruh faktor MFA (${factors.length} perangkat dihapus).`,
      metadata: { removedCount: factors.length },
    });

    const response = NextResponse.json(
      {
        ok: true,
        removedCount: factors.length,
        message:
          factors.length > 0
            ? `Berhasil mereset ${factors.length} perangkat MFA.`
            : 'Tidak ada perangkat MFA aktif yang perlu direset.',
      },
      { headers: NO_STORE_HEADERS }
    );
    response.cookies.delete(MFA_RESET_OTP_COOKIE_NAME);
    response.cookies.delete(STEP_UP_COOKIE);
    return response;
  } catch {
    return NextResponse.json(
      { error: 'Gagal mereset MFA.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
