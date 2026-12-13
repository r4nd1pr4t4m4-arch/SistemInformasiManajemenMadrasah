import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 32;
const AES_ALGO = 'aes-256-gcm';

function resolveEncryptionKeyBuffer(): Buffer {
  const raw = process.env.CBT_CREDENTIAL_ENCRYPTION_KEY?.trim();
  if (!raw || raw.length < 32) {
    throw new Error(
      'CBT_CREDENTIAL_ENCRYPTION_KEY belum dikonfigurasi (minimal 32 karakter hex) di .env.local. Jalankan `npm run cbt:secrets`.'
    );
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

export function isCbtCryptoConfigured(): {
  sessionSecretOk: boolean;
  encryptionKeyOk: boolean;
} {
  return {
    sessionSecretOk: (process.env.CBT_SESSION_SECRET?.trim().length ?? 0) >= 32,
    encryptionKeyOk: (process.env.CBT_CREDENTIAL_ENCRYPTION_KEY?.trim().length ?? 0) >= 32,
  };
}

/**
 * Hash satu arah (scrypt + salt 16 byte) untuk verifikasi login peserta CBT.
 */
export function hashCbtPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyCbtPassword(plainPassword: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const derived = crypto.scryptSync(plainPassword, salt, SCRYPT_KEYLEN);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * Enkripsi simetris terautentikasi (AES-256-GCM) untuk menyimpan password CBT
 * agar dapat dilihat/dicetak ulang pada Kartu Peserta Ujian oleh Superadmin/Operator,
 * maupun untuk menyimpan AI API Key di cbt_config.
 */
export function encryptCbtSecret(plainText: string): string {
  const key = resolveEncryptionKeyBuffer();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(AES_ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `gcm$${iv.toString('base64url')}$${authTag.toString('base64url')}$${encrypted.toString('base64url')}`;
}

export function decryptCbtSecret(cipherText: string): string {
  const parts = cipherText.split('$');
  if (parts.length !== 4 || parts[0] !== 'gcm') {
    throw new Error('Format ciphertext CBT tidak valid.');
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

const CBT_PWD_UPPER_LETTERS = 'ABCDEFGHJKLMNPQRTUVWXYZ'; // A-Z tanpa I, O, S
const CBT_PWD_DIGITS = '2346789'; // 0-9 tanpa 0, 1, 5
const CBT_PWD_COMBINED = `${CBT_PWD_UPPER_LETTERS}${CBT_PWD_DIGITS}`;
const CBT_PWD_SYMBOLS = '?!@#$*';

/**
 * Menghasilkan password CBT 10 karakter sesuai aturan:
 * - Karakter 1..9: gabungan huruf kapital (kecuali I, O, S) dan angka (kecuali 0, 1, 5),
 *   dijamin minimal memuat 1 huruf dan 1 angka.
 * - Karakter ke-10 (terakhir): tepat 1 simbol unik dari ?!@#$* dan hanya muncul sekali di akhir.
 */
export function generateCbtPassword10(): string {
  const chars: string[] = [
    CBT_PWD_UPPER_LETTERS[crypto.randomInt(0, CBT_PWD_UPPER_LETTERS.length)],
    CBT_PWD_DIGITS[crypto.randomInt(0, CBT_PWD_DIGITS.length)],
  ];
  for (let i = 2; i < 9; i += 1) {
    chars.push(CBT_PWD_COMBINED[crypto.randomInt(0, CBT_PWD_COMBINED.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  const symbol = CBT_PWD_SYMBOLS[crypto.randomInt(0, CBT_PWD_SYMBOLS.length)];
  return `${chars.join('')}${symbol}`;
}

/**
 * Membentuk username CBT standar `S-[NISN Siswa]`.
 * Mengembalikan `null` jika NISN kosong/tidak valid.
 */
export function formatCbtUsernameFromNisn(nisn: string | null | undefined): string | null {
  const clean = String(nisn || '')
    .trim()
    .replace(/[^a-zA-Z0-9]/g, '');
  if (!clean) return null;
  return `S-${clean}`;
}

/**
 * Menghasilkan PIN ujian numerik 6 digit.
 */
export function generateExamPin(digits = 6): string {
  const min = 10 ** (digits - 1);
  const max = 10 ** digits - 1;
  return String(crypto.randomInt(min, max + 1));
}

export const CBT_SESSION_COOKIE = 'simms_cbt_session';
export const CBT_SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 jam
export const CBT_EXAM_GATE_COOKIE = 'simms_cbt_exam_gate';
export const CBT_EXAM_GATE_TTL_SECONDS = CBT_SESSION_TTL_SECONDS;

export interface CbtStudentSessionPayload {
  accountId: string;
  studentId: string;
  username: string;
  sessionToken: string;
  exp: number;
}

export interface CbtExamGatePayload {
  studentId: string;
  sessionToken: string;
  examId: string;
  attemptId: string;
  exp: number;
}

export interface AuthenticatedCbtStudent {
  accountId: string;
  studentId: string;
  username: string;
  participantNumber: string | null;
  sessionToken: string;
  fullName: string;
  nis: string | null;
  nisn: string | null;
  classroomId: string | null;
  classroomName: string | null;
  gradeLevel: string | null;
  hasAvatar: boolean;
  avatarUrl: string | null;
}

export type PublicCbtStudentProfile = Omit<AuthenticatedCbtStudent, 'sessionToken'>;

export function toPublicCbtStudent(student: AuthenticatedCbtStudent): PublicCbtStudentProfile {
  const { sessionToken: _omitted, ...publicProfile } = student;
  void _omitted;
  return publicProfile;
}

export function isEqualTokenTimingSafe(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function getCbtSessionSecret(): string {
  const secret = process.env.CBT_SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      'CBT_SESSION_SECRET belum dikonfigurasi (minimal 32 karakter) di .env.local. Jalankan `npm run cbt:secrets`.'
    );
  }
  return secret;
}

export function signCbtStudentSession(payload: Omit<CbtStudentSessionPayload, 'exp'>): string {
  const fullPayload: CbtStudentSessionPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + CBT_SESSION_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getCbtSessionSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyCbtStudentSessionToken(rawCookie: string | undefined | null): CbtStudentSessionPayload | null {
  if (!rawCookie) return null;
  const parts = rawCookie.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getCbtSessionSecret())
      .update(body)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as CbtStudentSessionPayload;
    if (
      typeof decoded?.accountId !== 'string' ||
      typeof decoded?.studentId !== 'string' ||
      typeof decoded?.username !== 'string' ||
      typeof decoded?.sessionToken !== 'string' ||
      !decoded.accountId ||
      !decoded.studentId ||
      !decoded.sessionToken
    ) {
      return null;
    }
    if (typeof decoded.exp !== 'number' || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function signCbtExamGateToken(payload: Omit<CbtExamGatePayload, 'exp'>): string {
  const fullPayload: CbtExamGatePayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + CBT_EXAM_GATE_TTL_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getCbtSessionSecret())
    .update(`cbt-exam-gate-v1.${body}`)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyCbtExamGateToken(
  rawCookie: string | undefined | null
): CbtExamGatePayload | null {
  if (!rawCookie) return null;
  const parts = rawCookie.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  try {
    const expectedSig = crypto
      .createHmac('sha256', getCbtSessionSecret())
      .update(`cbt-exam-gate-v1.${body}`)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const decoded = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as CbtExamGatePayload;
    if (
      typeof decoded?.studentId !== 'string' ||
      typeof decoded?.sessionToken !== 'string' ||
      typeof decoded?.examId !== 'string' ||
      typeof decoded?.attemptId !== 'string' ||
      !decoded.studentId ||
      !decoded.sessionToken ||
      !decoded.examId ||
      !decoded.attemptId
    ) {
      return null;
    }
    if (typeof decoded.exp !== 'number' || decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export interface CbtQrLoginTokenInput {
  accountId: string;
  passwordHash: string;
  academicYearId?: string | null;
  semester?: string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_B64URL_16_REGEX = /^[A-Za-z0-9_-]{22}$/;

function uuidToCompactBase64Url(uuid: string): string | null {
  const trimmed = uuid.trim();
  if (!UUID_PATTERN.test(trimmed)) return null;
  const hex = trimmed.replace(/-/g, '').toLowerCase();
  return Buffer.from(hex, 'hex').toString('base64url');
}

function compactBase64UrlToUuid(encoded: string): string | null {
  if (!COMPACT_B64URL_16_REGEX.test(encoded)) return null;
  const buf = Buffer.from(encoded, 'base64url');
  if (buf.length !== 16) return null;
  const hex = buf.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function computeCbtQrMac(input: CbtQrLoginTokenInput): string {
  const payload = [
    'cbt-qr-v1',
    input.accountId.trim().toLowerCase(),
    input.passwordHash,
    input.academicYearId ? input.academicYearId.trim().toLowerCase() : '',
    String(input.semester || '').trim().toUpperCase(),
  ].join('|');
  const fullMac = crypto
    .createHmac('sha256', getCbtSessionSecret())
    .update(payload)
    .digest();
  return fullMac.subarray(0, 16).toString('base64url');
}

/**
 * Menghasilkan token QR login ringkas terikat pada password_hash, TA, dan semester aktif.
 * Otomatis hangus ketika password direset atau tahun ajaran/semester berganti.
 */
export function signCbtQrLoginToken(input: CbtQrLoginTokenInput): string {
  const compactId = uuidToCompactBase64Url(input.accountId);
  if (!compactId) {
    throw new Error('accountId harus berupa UUID valid untuk membuat token QR CBT.');
  }
  if (!input.passwordHash) {
    throw new Error('passwordHash wajib tersedia untuk membuat token QR CBT.');
  }
  const mac = computeCbtQrMac(input);
  return `v1.${compactId}.${mac}`;
}

export function parseCbtQrLoginToken(
  rawToken: string | null | undefined
): { accountId: string; mac: string } | null {
  if (typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  if (!trimmed) return null;
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const accountId = compactBase64UrlToUuid(parts[1]);
  const mac = parts[2];
  if (!accountId || !COMPACT_B64URL_16_REGEX.test(mac)) {
    return null;
  }
  return { accountId, mac };
}

export function verifyCbtQrLoginToken(
  rawToken: string | null | undefined,
  expected: CbtQrLoginTokenInput
): boolean {
  const parsed = parseCbtQrLoginToken(rawToken);
  if (!parsed) return false;
  if (parsed.accountId !== expected.accountId.trim().toLowerCase()) {
    return false;
  }
  if (!expected.passwordHash) return false;
  try {
    const expectedMac = computeCbtQrMac(expected);
    return isEqualTokenTimingSafe(parsed.mac, expectedMac);
  } catch {
    return false;
  }
}
