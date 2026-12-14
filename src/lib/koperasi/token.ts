import crypto from 'node:crypto';

export const KOPERASI_SESSION_COOKIE = 'simms_koperasi_session';
export const KOPERASI_SESSION_TTL_SECONDS = 4 * 60 * 60; // 4 jam sliding TTL

export interface KoperasiTokenPayload {
  uid: string;
  mid: string;
  exp: number;
}

function getSessionSecret(): string {
  const secret = process.env.KOPERASI_SESSION_SECRET?.trim();
  if (secret) return secret;
  if (process.env.NODE_ENV !== 'production') {
    return 'simms-dev-koperasi-session-secret-change-me';
  }
  throw new Error('KOPERASI_SESSION_SECRET belum dikonfigurasi di environment variables.');
}

export function signKoperasiSessionToken(payload: { userId: string; memberId: string }): string {
  const data: KoperasiTokenPayload = {
    uid: payload.userId,
    mid: payload.memberId,
    exp: Math.floor(Date.now() / 1000) + KOPERASI_SESSION_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(data), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function verifyKoperasiSessionToken(raw: string | undefined | null): KoperasiTokenPayload | null {
  if (!raw || typeof raw !== 'string') return null;
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expected = crypto.createHmac('sha256', getSessionSecret()).update(body).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as KoperasiTokenPayload;
    if (!parsed.uid || !parsed.mid || !parsed.exp) return null;
    if (parsed.exp <= Math.floor(Date.now() / 1000)) return null;
    return parsed;
  } catch {
    return null;
  }
}
