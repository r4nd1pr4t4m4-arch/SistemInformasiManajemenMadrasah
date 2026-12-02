import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { verifySignedOtpToken } from '@/lib/auth/otp-token';
import type { AuthenticatedSession } from '@/lib/auth/session';
import type { TteApprovalMethod } from '@/lib/domain/tte';

export const TTE_OTP_COOKIE_NAME = 'simms_tte_otp';

export function hashTtePassphrase(passphrase: string, existingSalt?: string): {
  hash: string;
  salt: string;
} {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passphrase, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyTtePassphraseHash(
  passphrase: string,
  expectedHash: string,
  salt: string
): boolean {
  const computed = crypto.scryptSync(passphrase, salt, 64).toString('hex');
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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
}): Promise<{ ok: boolean; error?: string }> {
  const credential = params.credential.trim();
  if (!credential) {
    return { ok: false, error: 'Kode/kredensial verifikasi wajib diisi.' };
  }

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
      password: credential,
    });
    if (error || !data.user || data.user.id !== params.session.userId) {
      return { ok: false, error: 'Kata sandi akun tidak sesuai.' };
    }
    return { ok: true };
  }

  if (params.method === 'OTP') {
    const cookieStore = await cookies();
    const token = cookieStore.get(TTE_OTP_COOKIE_NAME)?.value;
    if (!token) {
      return {
        ok: false,
        error: 'Belum ada kode OTP aktif. Klik "Kirim OTP ke Email" terlebih dahulu.',
      };
    }
    const result = await verifySignedOtpToken(token, params.session.userId, credential);
    if (!result.valid) {
      return { ok: false, error: result.reason || 'Kode OTP tidak valid.' };
    }
    return { ok: true };
  }

  if (params.method === 'MFA') {
    const cleanCode = credential.replace(/\s+/g, '');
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
        error: 'MFA (Authenticator) belum aktif di akun Anda. Aktifkan di menu Profil → MFA atau pilih metode verifikasi lain.',
      };
    }

    for (const factor of verifiedTotp) {
      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({
        factorId: factor.id,
        code: cleanCode,
      });
      if (!verifyErr) {
        return { ok: true };
      }
    }

    return { ok: false, error: 'Kode MFA (Authenticator) salah atau sudah kedaluwarsa.' };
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
        error: 'Passphrase TTE belum diatur. Atur Passphrase TTE Anda terlebih dahulu atau pilih metode verifikasi lain.',
      };
    }

    const matched = verifyTtePassphraseHash(credential, row.passphrase_hash, row.salt);
    if (!matched) {
      return { ok: false, error: 'Passphrase TTE tidak sesuai.' };
    }
    return { ok: true };
  }

  return { ok: false, error: 'Metode verifikasi tidak dikenali.' };
}
