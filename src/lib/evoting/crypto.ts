import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 32;
const AES_ALGO = 'aes-256-gcm';

export const EVOTING_VOTER_COOKIE = 'evoting_voter_session';
export const EVOTING_VOTER_TTL_SECONDS = 60 * 60 * 2; // 2 jam
export const EVOTING_PANITIA_GATE_COOKIE = 'evoting_panitia_gate';
export const EVOTING_PANITIA_GATE_TTL_SECONDS = 120; // 2 menit (sesuai spesifikasi)
export const EVOTING_ACCESS_PIN_TTL_SECONDS = 300; // 5 menit rotasi

function resolveEncryptionKeyBuffer(): Buffer {
  const raw = process.env.EVOTING_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (!raw || raw.length < 32) {
    throw new Error(
      'EVOTING_CREDENTIAL_ENCRYPTION_KEY belum dikonfigurasi (minimal 32 karakter hex) di .env.local. Jalankan `npm run evoting:secrets`.'
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

function resolveSessionSecretBuffer(): Buffer {
  const raw = process.env.EVOTING_SESSION_SECRET?.trim();
  if (!raw || raw.length < 32) {
    throw new Error(
      'EVOTING_SESSION_SECRET belum dikonfigurasi (minimal 32 karakter hex) di .env.local. Jalankan `npm run evoting:secrets`.'
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isEvotingCryptoConfigured(): {
  sessionSecretOk: boolean;
  encryptionKeyOk: boolean;
} {
  return {
    sessionSecretOk: (process.env.EVOTING_SESSION_SECRET?.trim().length ?? 0) >= 32,
    encryptionKeyOk: (process.env.EVOTING_CREDENTIAL_ENCRYPTION_KEY?.trim().length ?? 0) >= 32,
  };
}

/**
 * Hash satu arah (scrypt + salt 16 byte) untuk verifikasi PIN pemilih & PIN akses panitia.
 */
export function hashEvotingPin(plainPin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPin, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyEvotingPin(plainPin: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(plainPin, salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * Enkripsi AES-256-GCM untuk PIN pemilih & PIN akses panitia agar tidak pernah
 * tersimpan plaintext di DB, namun dapat didekripsi untuk cetak kartu / XLSX.
 */
export function encryptEvotingSecret(plainText: string): string {
  const key = resolveEncryptionKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(AES_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `gcm$${iv.toString('base64url')}$${authTag.toString('base64url')}$${encrypted.toString('base64url')}`;
}

export function decryptEvotingSecret(cipherText: string): string {
  const parts = cipherText.split('$');
  if (parts.length !== 4 || parts[0] !== 'gcm') {
    throw new Error('Format ciphertext eVoting tidak valid.');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = resolveEncryptionKeyBuffer();
  const decipher = crypto.createDecipheriv(AES_ALGO, key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(dataB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

/**
 * Fingerprint deterministik (HMAC-SHA256) untuk menjamin keunikan PIN per pemilihan
 * di constraint database tanpa menyimpan PIN plaintext.
 */
export function fingerprintEvotingPin(electionId: string, plainPin: string): string {
  const key = resolveEncryptionKeyBuffer();
  return crypto
    .createHmac('sha256', key)
    .update(`evoting-pin:${electionId}:${plainPin.trim()}`)
    .digest('hex');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export function generateRandomSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function generateEvotingPin5(excludePins?: Set<string>): string {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const num = crypto.randomInt(10000, 100000);
    const pin = String(num);
    if (!excludePins || !excludePins.has(pin)) {
      return pin;
    }
  }
  // Fallback dengan padding 5 digit dari 00000-99999
  for (let attempt = 0; attempt < 500; attempt += 1) {
    const pin = String(crypto.randomInt(0, 100000)).padStart(5, '0');
    if (!excludePins || !excludePins.has(pin)) {
      return pin;
    }
  }
  throw new Error('Gagal menghasilkan PIN 5-digit unik. Jumlah pemilih mendekati batas kombinasi.');
}

export function generateAccessPin6(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateVerificationCode(): string {
  const raw = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `EV-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function normalizeEvotingIdentifier(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function isValidEvotingIdentifier(raw: string): boolean {
  const clean = normalizeEvotingIdentifier(raw);
  return /^[A-Z0-9._-]{4,30}$/.test(clean);
}

export function isValidEvotingPin5(raw: string): boolean {
  return /^\d{5}$/.test(String(raw || '').trim());
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidEvotingUuid(raw: string | null | undefined): boolean {
  return Boolean(raw && UUID_RE.test(raw.trim()));
}

export function sanitizePostgrestSearch(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[,()\\*%_'"`]/g, '')
    .slice(0, 60);
}

export interface EvotingVoterCookiePayload {
  sessionId: string;
  rawToken: string;
  identifier: string;
  exp: number;
}

export interface EvotingPanitiaGatePayload {
  userId: string;
  electionId: string;
  exp: number;
}

function signPayload(payloadObj: object): string {
  const secret = resolveSessionSecretBuffer();
  const data = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyPayload<T extends { exp: number }>(token: string | undefined | null): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;
  try {
    const secret = resolveSessionSecretBuffer();
    const expectedSig = crypto.createHmac('sha256', secret).update(data).digest();
    const actualSig = Buffer.from(sig, 'base64url');
    if (expectedSig.length !== actualSig.length) return null;
    if (!crypto.timingSafeEqual(expectedSig, actualSig)) return null;
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as T;
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() >= parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signVoterSessionCookie(
  payload: Omit<EvotingVoterCookiePayload, 'exp'>,
  ttlSeconds = EVOTING_VOTER_TTL_SECONDS
): string {
  return signPayload({
    ...payload,
    exp: Date.now() + ttlSeconds * 1000,
  });
}

export function verifyVoterSessionCookie(
  token: string | undefined | null
): EvotingVoterCookiePayload | null {
  return verifyPayload<EvotingVoterCookiePayload>(token);
}

export function signPanitiaGateCookie(
  payload: Omit<EvotingPanitiaGatePayload, 'exp'>,
  ttlSeconds = EVOTING_PANITIA_GATE_TTL_SECONDS
): string {
  return signPayload({
    ...payload,
    exp: Date.now() + ttlSeconds * 1000,
  });
}

export function verifyPanitiaGateCookie(
  token: string | undefined | null
): EvotingPanitiaGatePayload | null {
  return verifyPayload<EvotingPanitiaGatePayload>(token);
}
