import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { TTE_OTP_COOKIE_NAME, verifySignedOtpToken } from '@/lib/auth/otp-token';
import type { AuthenticatedSession } from '@/lib/auth/session';
import type { TteApprovalMethod } from '@/lib/domain/tte';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';

export { TTE_OTP_COOKIE_NAME };

const scryptAsync = promisify(crypto.scrypt);
const TTE_VERIFY_MAX_FAILS = 5;
const TTE_VERIFY_WINDOW_SECONDS = 15 * 60;
const TTE_VERIFY_LOCKOUT_MS = 15 * 60 * 1000;

export async function hashTtePassphrase(passphrase: string): Promise<{
  hash: string;
  salt: string;
}> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(passphrase, salt, 64)) as Buffer;
  return { hash: derived.toString('hex'), salt };
}

export async function verifyTtePassphraseHash(
  passphrase: string,
  expectedHash: string,
  salt: string
): Promise<boolean> {
  const computed = (await scryptAsync(passphrase, salt, 64)) as Buffer;
  const expected = Buffer.from(expectedHash, 'hex');
  if (computed.length !== expected.length) return false;
  return crypto.timingSafeEqual(computed, expected);
}

export async function getUserTteAuthCapabilities(session: AuthenticatedSession): Promise<{
  hasPassphrase: boolean;
  hasMfa: boolean;
  hasEmail: boolean;
  maskedEmail: string | null;
}> {
  let hasPassphrase = false;
  let hasMfa = false;

  if (isSupabaseAdminConfigured()) {
    const admin = createSupabaseAdminClient();
    const { data } = await admin
      .from('user_tte_passphrases')
      .select('user_id')
      .eq('user_id', session.userId)
      .maybeSingle();
    hasPassphrase = Boolean(data?.user_id);
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const verifiedTotp = (factors?.totp || []).filter((f) => f.status === 'verified');
    hasMfa = verifiedTotp.length > 0;
  } catch {
    hasMfa = false;
  }

  const email = session.email?.trim() || null;
  let maskedEmail: string | null = null;
  if (email && email.includes('@')) {
    const [local, domain] = email.split('@');
    const prefix = local.slice(0, Math.min(2, local.length));
    maskedEmail = `${prefix}${'*'.repeat(Math.max(2, local.length - prefix.length))}@${domain}`;
  }

  return {
    hasPassphrase,
    hasMfa,
    hasEmail: Boolean(email),
    maskedEmail,
  };
}

export async function verifyTteApprovalFactor(params: {
  session: AuthenticatedSession;
  method: TteApprovalMethod;
  credential: string;
}): Promise<{ ok: boolean; error?: string; rateLimited?: boolean; retryAfterSeconds?: number }> {
  const rawCredential = params.credential;
  if (!rawCredential || rawCredential.trim().length === 0) {
    return { ok: false, error: 'Kode/kredensial verifikasi wajib diisi.' };
  }

  const rateKey = `tte_verify:${params.session.userId}`;
  const rateState = await getRateLimitState(rateKey);
  if (rateState.lockedUntil && rateState.lockedUntil > Date.now()) {
    const retryAfterSeconds = Math.max(1, Math.ceil((rateState.lockedUntil - Date.now()) / 1000));
    const waitMin = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    return {
      ok: false,
      rateLimited: true,
      retryAfterSeconds,
      error: `Terlalu banyak percobaan verifikasi TTE yang gagal. Silakan coba lagi dalam ${waitMin} menit.`,
    };
  }

  const recordFailure = async (): Promise<{
    rateLimited: boolean;
    retryAfterSeconds?: number;
  }> => {
    const next = await incrementRateLimit(rateKey, {
      ttlSeconds: TTE_VERIFY_WINDOW_SECONDS,
      lockoutThreshold: TTE_VERIFY_MAX_FAILS,
      lockoutDurationMs: TTE_VERIFY_LOCKOUT_MS,
    });
    if (next.lockedUntil && next.lockedUntil > Date.now()) {
      return {
        rateLimited: true,
        retryAfterSeconds: Math.max(1, Math.ceil((next.lockedUntil - Date.now()) / 1000)),
      };
    }
    return { rateLimited: false };
  };

  if (params.method === 'PASSWORD') {
    const email = params.session.email?.trim();
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!email || !supabaseUrl || !supabaseAnonKey) {
      return {
        ok: false,
        error: 'Verifikasi kata sandi tidak tersedia untuk akun ini.',
      };
    }

    const tempClient = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await tempClient.auth.signInWithPassword({
      email,
      password: rawCredential,
    });
    if (error || !data.user || data.user.id !== params.session.userId) {
      const failRes = await recordFailure();
      return {
        ok: false,
        rateLimited: failRes.rateLimited,
        retryAfterSeconds: failRes.retryAfterSeconds,
        error: failRes.rateLimited
          ? 'Terlalu banyak percobaan verifikasi TTE yang gagal. Silakan coba beberapa menit lagi.'
          : 'Kata sandi akun tidak sesuai.',
      };
    }
    await clearRateLimit(rateKey);
    return { ok: true };
  }

  if (params.method === 'OTP') {
    const cleanOtp = rawCredential.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return { ok: false, error: 'Kode OTP harus berupa 6 digit angka.' };
    }
    const cookieStore = await cookies();
    const token = cookieStore.get(TTE_OTP_COOKIE_NAME)?.value;
    if (!token) {
      return {
        ok: false,
        error: 'Belum ada kode OTP aktif. Klik "Kirim OTP" terlebih dahulu.',
      };
    }
    const result = await verifySignedOtpToken(
      token,
      params.session.userId,
      cleanOtp,
      'tte_approve'
    );
    if (!result.valid) {
      const failRes = await recordFailure();
      return {
        ok: false,
        rateLimited: failRes.rateLimited,
        retryAfterSeconds: failRes.retryAfterSeconds,
        error: result.reason || 'Kode OTP tidak valid.',
      };
    }
    await clearRateLimit(rateKey);
    return { ok: true };
  }

  if (params.method === 'MFA') {
    const cleanCode = rawCredential.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) {
      return { ok: false, error: 'Kode MFA Authenticator harus 6 digit angka.' };
    }

    const supabase = await createSupabaseServerClient();
    const { data: factors, error: factorErr } = await supabase.auth.mfa.listFactors();
    if (factorErr) {
      return { ok: false, error: 'Gagal memeriksa faktor MFA akun Anda.' };
    }

    const verifiedTotp = (factors?.totp || []).filter((f) => f.status === 'verified');
    if (verifiedTotp.length === 0) {
      return {
        ok: false,
        error:
          'MFA (Authenticator) belum aktif di akun Anda. Aktifkan di menu Profil → MFA atau pilih metode verifikasi lain.',
      };
    }

    for (const factor of verifiedTotp) {
      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code: cleanCode,
      });
      if (!verifyErr) {
        await clearRateLimit(rateKey);
        return { ok: true };
      }
    }

    const failRes = await recordFailure();
    return {
      ok: false,
      rateLimited: failRes.rateLimited,
      retryAfterSeconds: failRes.retryAfterSeconds,
      error: failRes.rateLimited
        ? 'Terlalu banyak percobaan verifikasi TTE yang gagal. Silakan coba beberapa menit lagi.'
        : 'Kode MFA (Authenticator) salah atau sudah kedaluwarsa.',
    };
  }

  if (params.method === 'PASSPHRASE') {
    if (!isSupabaseAdminConfigured()) {
      return { ok: false, error: 'Database belum dikonfigurasi.' };
    }
    const admin = createSupabaseAdminClient();
    const { data: row } = await admin
      .from('user_tte_passphrases')
      .select('passphrase_hash, salt')
      .eq('user_id', params.session.userId)
      .maybeSingle();

    if (!row?.passphrase_hash || !row?.salt) {
      return {
        ok: false,
        error:
          'Passphrase TTE belum diatur. Atur Passphrase TTE Anda terlebih dahulu atau pilih metode verifikasi lain.',
      };
    }

    const matched = await verifyTtePassphraseHash(
      rawCredential.trim(),
      row.passphrase_hash,
      row.salt
    );
    if (!matched) {
      const failRes = await recordFailure();
      return {
        ok: false,
        rateLimited: failRes.rateLimited,
        retryAfterSeconds: failRes.retryAfterSeconds,
        error: failRes.rateLimited
          ? 'Terlalu banyak percobaan verifikasi TTE yang gagal. Silakan coba beberapa menit lagi.'
          : 'Passphrase TTE tidak sesuai.',
      };
    }
    await clearRateLimit(rateKey);
    return { ok: true };
  }

  return { ok: false, error: 'Metode verifikasi tidak dikenali.' };
}
