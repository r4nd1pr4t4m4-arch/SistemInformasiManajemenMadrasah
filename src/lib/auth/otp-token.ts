import crypto from 'node:crypto';
import {
  clearRateLimit,
  consumeSingleUseNonce,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';

export const OTP_COOKIE_NAME = 'simms_pwd_otp';
export const MFA_RESET_OTP_COOKIE_NAME = 'simms_mfa_reset_otp';
export const EMAIL_CHANGE_OTP_COOKIE = 'simms_email_change_otp';
export const RESET_OTP_COOKIE_NAME = 'simms_reset_otp';
export const REGISTER_OTP_COOKIE = 'simms_register_otp';
export const REGISTER_VERIFIED_COOKIE = 'simms_register_verified';
export const TTE_OTP_COOKIE_NAME = 'simms_tte_otp';
export const KOPERASI_PWD_OTP_COOKIE_NAME = 'simms_koperasi_pwd_otp';

export type OtpPurpose =
  | 'register'
  | 'reset_password'
  | 'change_password'
  | 'koperasi_change_password'
  | 'reset_mfa'
  | 'change_email'
  | 'tte_approve';

export type ActionTokenPurpose = 'register_verified';

const OTP_TTL_MS = 10 * 60 * 1000; // 10 menit
const OTP_MAX_FAILED_ATTEMPTS = 5;

function getSigningSecret(): string {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi.');
  }
  return secret;
}

function getTokenSigningSecret(): string {
  return `simms-otp-token-v2:${getSigningSecret()}`;
}

function getOtpHashSecret(): string {
  return `simms-otp-hash-v2:${getSigningSecret()}`;
}

function computeKeyedOtpHash(
  purpose: OtpPurpose,
  jti: string,
  subject: string,
  otp: string
): string {
  return crypto
    .createHmac('sha256', getOtpHashSecret())
    .update(`${purpose}:${jti}:${subject}:${otp}`)
    .digest('hex');
}

export function generateNumericOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function createSignedOtpToken(
  subject: string,
  otp: string,
  purpose: OtpPurpose
): string {
  const jti = crypto.randomBytes(16).toString('hex');
  const payload = {
    v: 2 as const,
    jti,
    purpose,
    userId: subject,
    otpHash: computeKeyedOtpHash(purpose, jti, subject, otp.trim()),
    exp: Date.now() + OTP_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getTokenSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export async function verifySignedOtpToken(
  token: string,
  expectedSubject: string,
  otpInput: string,
  expectedPurpose: OtpPurpose
): Promise<{ valid: boolean; reason?: string }> {
  const cleanOtp = otpInput.trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return { valid: false, reason: 'Kode OTP harus berupa 6 digit angka.' };
  }

  const parts = token.split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'Token OTP tidak valid.' };
  }

  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getTokenSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedSigBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedSigBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedSigBuf)
  ) {
    return { valid: false, reason: 'Tanda tangan token OTP tidak valid.' };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      v?: number;
      jti?: string;
      purpose?: string;
      userId?: string;
      otpHash?: string;
      exp?: number;
    };

    if (
      payload.v !== 2 ||
      typeof payload.jti !== 'string' ||
      payload.jti.length < 16 ||
      typeof payload.otpHash !== 'string' ||
      typeof payload.exp !== 'number'
    ) {
      return { valid: false, reason: 'Format token OTP tidak valid.' };
    }
    if (payload.purpose !== expectedPurpose) {
      return { valid: false, reason: 'Token OTP tidak berlaku untuk proses ini.' };
    }
    if (payload.userId !== expectedSubject) {
      return { valid: false, reason: 'Token OTP bukan milik akun ini.' };
    }
    if (Date.now() > payload.exp) {
      return { valid: false, reason: 'Kode OTP sudah kedaluwarsa. Silakan kirim ulang.' };
    }

    const failKey = `otp_fail:${expectedPurpose}:${payload.jti}`;
    const failState = await getRateLimitState(failKey);
    if (
      failState.count >= OTP_MAX_FAILED_ATTEMPTS ||
      (failState.lockedUntil && failState.lockedUntil > Date.now())
    ) {
      return {
        valid: false,
        reason: 'Terlalu banyak percobaan OTP salah. Silakan kirim ulang kode OTP.',
      };
    }

    const inputHash = computeKeyedOtpHash(
      expectedPurpose,
      payload.jti,
      expectedSubject,
      cleanOtp
    );
    const inputBuf = Buffer.from(inputHash);
    const storedBuf = Buffer.from(payload.otpHash);
    if (inputBuf.length !== storedBuf.length || !crypto.timingSafeEqual(inputBuf, storedBuf)) {
      const remainingMs = Math.max(60_000, payload.exp - Date.now());
      await incrementRateLimit(failKey, {
        ttlSeconds: Math.ceil(remainingMs / 1000),
        lockoutThreshold: OTP_MAX_FAILED_ATTEMPTS,
        lockoutDurationMs: remainingMs,
      });
      return { valid: false, reason: 'Kode OTP yang Anda masukkan salah.' };
    }

    const claimed = await consumeSingleUseNonce(
      `otp:${expectedPurpose}:${payload.jti}`,
      payload.exp
    );
    if (!claimed) {
      return {
        valid: false,
        reason: 'Kode OTP sudah pernah digunakan. Silakan kirim ulang kode OTP.',
      };
    }

    await clearRateLimit(failKey);
    return { valid: true };
  } catch {
    return { valid: false, reason: 'Format token OTP tidak valid.' };
  }
}

export function createSignedActionToken(
  subject: string,
  purpose: ActionTokenPurpose
): string {
  const payload = {
    v: 2 as const,
    jti: crypto.randomBytes(16).toString('hex'),
    purpose,
    subject,
    exp: Date.now() + OTP_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getTokenSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export async function verifySignedActionToken(
  token: string,
  expectedSubject: string,
  expectedPurpose: ActionTokenPurpose
): Promise<{ valid: boolean; reason?: string }> {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { valid: false, reason: 'Token verifikasi tidak valid.' };
  }

  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getTokenSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedSigBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedSigBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedSigBuf)
  ) {
    return { valid: false, reason: 'Tanda tangan token verifikasi tidak valid.' };
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      v?: number;
      jti?: string;
      purpose?: string;
      subject?: string;
      exp?: number;
    };

    if (
      payload.v !== 2 ||
      typeof payload.jti !== 'string' ||
      payload.jti.length < 16 ||
      typeof payload.exp !== 'number'
    ) {
      return { valid: false, reason: 'Format token verifikasi tidak valid.' };
    }
    if (payload.purpose !== expectedPurpose || payload.subject !== expectedSubject) {
      return { valid: false, reason: 'Token verifikasi tidak sesuai untuk email ini.' };
    }
    if (Date.now() > payload.exp) {
      return { valid: false, reason: 'Sesi verifikasi email sudah kedaluwarsa. Silakan ulangi OTP.' };
    }

    const claimed = await consumeSingleUseNonce(
      `action:${expectedPurpose}:${payload.jti}`,
      payload.exp
    );
    if (!claimed) {
      return { valid: false, reason: 'Token verifikasi sudah pernah digunakan.' };
    }

    return { valid: true };
  } catch {
    return { valid: false, reason: 'Format token verifikasi tidak valid.' };
  }
}
