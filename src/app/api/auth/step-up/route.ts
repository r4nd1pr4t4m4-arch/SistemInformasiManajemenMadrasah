import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { createSupabaseServerClient, isSupabaseServerConfigured } from '@/lib/supabase/server';
import { getCurrentUserWithRoles } from '@/lib/auth/session';
import {
  getActiveStepUp,
  signStepUpCookie,
  STEP_UP_COOKIE,
  STEP_UP_TTL_SECONDS,
} from '@/lib/auth/step-up';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;
const STEP_UP_MAX_FAILS = 5;
const STEP_UP_WINDOW_SECONDS = 15 * 60;
const STEP_UP_LOCKOUT_MS = 15 * 60 * 1000;

const StepUpVerifySchema = z.discriminatedUnion('method', [
  z.object({
    method: z.literal('password'),
    password: z.string().min(1, 'Kata sandi wajib diisi.').max(128, 'Kata sandi terlalu panjang.'),
  }),
  z.object({
    method: z.literal('mfa'),
    factorId: z.string().trim().uuid('ID faktor MFA tidak valid.'),
    code: z.string().trim().regex(/^\d{6}$/, 'Kode MFA harus 6 digit angka.'),
  }),
]);

export async function GET() {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  const activeStepUp = await getActiveStepUp(session.userId);
  let mfaFactors: Array<{ id: string; friendly_name?: string | null }> = [];

  if (isSupabaseServerConfigured()) {
    try {
      const supabase = await createSupabaseServerClient();
      const { data } = await supabase.auth.mfa.listFactors();
      mfaFactors = (data?.totp || [])
        .filter((f) => f.status === 'verified')
        .map((f) => ({ id: f.id, friendly_name: f.friendly_name }));
    } catch {
      // Non-blocking
    }
  }

  return NextResponse.json(
    {
      verified: Boolean(activeStepUp),
      method: activeStepUp?.method ?? null,
      expiresAt: activeStepUp?.exp ?? null,
      hasMfa: mfaFactors.length > 0,
      mfaFactors,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(request: Request) {
  const session = await getCurrentUserWithRoles();
  if (!session) {
    return NextResponse.json(
      { error: 'Silakan login terlebih dahulu.' },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (!isSupabaseServerConfigured()) {
    return NextResponse.json(
      { error: 'Layanan autentikasi belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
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

  const parsed = StepUpVerifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data verifikasi tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const rateKey = `step_up_verify:${session.userId}`;
  const rateState = await getRateLimitState(rateKey);
  if (rateState.lockedUntil && rateState.lockedUntil > Date.now()) {
    const retryAfter = Math.max(1, Math.ceil((rateState.lockedUntil - Date.now()) / 1000));
    const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
    return NextResponse.json(
      {
        error: `Terlalu banyak percobaan verifikasi gagal. Silakan coba lagi dalam ${waitMin} menit.`,
      },
      { status: 429, headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retryAfter) } }
    );
  }

  const recordFailure = async () => {
    await incrementRateLimit(rateKey, {
      ttlSeconds: STEP_UP_WINDOW_SECONDS,
      lockoutThreshold: STEP_UP_MAX_FAILS,
      lockoutDurationMs: STEP_UP_LOCKOUT_MS,
    });
  };

  if (parsed.data.method === 'password') {
    if (!session.email) {
      return NextResponse.json(
        { error: 'Akun ini tidak memiliki alamat email untuk verifikasi kata sandi.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !supabaseAnonKey) {
      return NextResponse.json(
        { error: 'Layanan autentikasi belum dikonfigurasi.' },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    // Verifikasi kata sandi secara stateless agar cookie sesi aktif (termasuk AAL2) tidak tertimpa
    const verifyClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await verifyClient.auth.signInWithPassword({
      email: session.email,
      password: parsed.data.password,
    });

    if (error || !data.user || data.user.id !== session.userId) {
      await recordFailure();
      return NextResponse.json(
        { error: 'Kata sandi yang Anda masukkan salah. Silakan coba lagi.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }
  } else {
    const requestedFactorId = parsed.data.factorId;
    const requestedCode = parsed.data.code;
    const supabase = await createSupabaseServerClient();
    const { data: factorList, error: factorErr } = await supabase.auth.mfa.listFactors();
    if (factorErr) {
      return NextResponse.json(
        { error: 'Gagal memeriksa faktor MFA akun Anda.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }

    const ownedVerifiedFactor = (factorList?.totp || []).find(
      (f) => f.id === requestedFactorId && f.status === 'verified'
    );
    if (!ownedVerifiedFactor) {
      await recordFailure();
      return NextResponse.json(
        { error: 'Faktor MFA tidak ditemukan atau belum terverifikasi pada akun Anda.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({
      factorId: ownedVerifiedFactor.id,
    });
    if (chErr || !challenge?.id) {
      return NextResponse.json(
        { error: 'Gagal memulai verifikasi MFA. Silakan coba lagi.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const { error: verErr } = await supabase.auth.mfa.verify({
      factorId: ownedVerifiedFactor.id,
      challengeId: challenge.id,
      code: requestedCode,
    });
    if (verErr) {
      await recordFailure();
      return NextResponse.json(
        { error: 'Kode autentikator MFA tidak valid atau sudah kedaluwarsa.' },
        { status: 401, headers: NO_STORE_HEADERS }
      );
    }
  }

  await clearRateLimit(rateKey);

  const { token, expiresAt } = signStepUpCookie(session.userId, parsed.data.method);

  await recordAuditLog({
    session,
    request,
    module: 'AUTH_SECURITY',
    action: 'STEP_UP_VERIFIED',
    entityType: 'profile',
    entityId: session.userId,
    summary: `Verifikasi Step-Up berhasil melalui metode ${parsed.data.method.toUpperCase()}.`,
    metadata: { method: parsed.data.method },
  });

  const res = NextResponse.json(
    {
      verified: true,
      method: parsed.data.method,
      expiresAt,
    },
    { headers: NO_STORE_HEADERS }
  );

  res.cookies.set(STEP_UP_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: STEP_UP_TTL_SECONDS,
  });

  return res;
}
