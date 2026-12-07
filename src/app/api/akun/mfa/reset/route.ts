import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import { OTP_COOKIE_NAME, verifySignedOtpToken } from '@/lib/auth/otp-token';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';

const MFA_RESET_MAX_FAILS = 5;
const MFA_RESET_WINDOW_SECONDS = 15 * 60;
const MFA_RESET_LOCKOUT_MS = 15 * 60 * 1000;

const ResetMfaSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  otpCode: z.string().min(4).max(10),
});

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session || !session.email) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Layanan autentikasi belum siap.' }, { status: 503 });
  }

  try {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Format payload JSON tidak valid.' }, { status: 400 });
    }
    const parsed = ResetMfaSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Kata sandi saat ini dan kode OTP wajib diisi.' },
        { status: 400 }
      );
    }

    const rateKey = `mfa_reset_confirm:${session.userId}`;
    const rateState = await getRateLimitState(rateKey);
    if (rateState.lockedUntil && rateState.lockedUntil > Date.now()) {
      const waitMin = Math.max(1, Math.ceil((rateState.lockedUntil - Date.now()) / 60_000));
      return NextResponse.json(
        {
          error: `Terlalu banyak percobaan reset MFA yang gagal. Silakan coba lagi dalam ${waitMin} menit.`,
        },
        { status: 429 }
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
      return NextResponse.json({ error: 'Layanan autentikasi belum siap.' }, { status: 503 });
    }
    const verifyClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: pwdErr } = await verifyClient.auth.signInWithPassword({
      email: session.email,
      password: parsed.data.currentPassword,
    });
    if (pwdErr) {
      await recordFailure();
      return NextResponse.json({ error: 'Kata sandi saat ini salah.' }, { status: 400 });
    }

    // 2. Verifikasi kode OTP email
    const cookieStore = await cookies();
    const token = cookieStore.get(OTP_COOKIE_NAME)?.value;
    if (!token) {
      return NextResponse.json(
        { error: 'Kode OTP belum dikirim atau sudah kedaluwarsa. Klik Kirim Kode OTP.' },
        { status: 400 }
      );
    }

    const otpCheck = await verifySignedOtpToken(token, session.userId, parsed.data.otpCode);
    if (!otpCheck.valid) {
      await recordFailure();
      return NextResponse.json(
        { error: otpCheck.reason || 'Kode OTP tidak valid.' },
        { status: 400 }
      );
    }

    // 3. Hapus seluruh faktor MFA milik user
    const admin = createSupabaseAdminClient();
    const { data: factorList, error: listErr } = await admin.auth.admin.mfa.listFactors({
      userId: session.userId,
    });
    if (listErr) {
      return NextResponse.json(
        { error: sanitizeApiError(listErr, 'Gagal memuat daftar perangkat MFA.', 'POST /api/akun/mfa/reset') },
        { status: 500 }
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
          { status: 500 }
        );
      }
    }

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

    const response = NextResponse.json({
      ok: true,
      removedCount: factors.length,
      message:
        factors.length > 0
          ? `Berhasil mereset ${factors.length} perangkat MFA.`
          : 'Tidak ada perangkat MFA aktif yang perlu direset.',
    });
    response.cookies.delete(OTP_COOKIE_NAME);
    return response;
  } catch {
    return NextResponse.json({ error: 'Gagal mereset MFA.' }, { status: 500 });
  }
}
