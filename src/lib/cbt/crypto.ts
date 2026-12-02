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

/**
 * Menghasilkan password CBT yang mudah dibaca pada Kartu Peserta (tanpa 0/O/1/I/L).
 */
export function generateReadablePassword(length = 6): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

/**
 * Menghasilkan PIN ujian numerik 6 digit.
 */
export function generateExamPin(digits = 6): string {
  const min = 10 ** (digits - 1);
  const max = 10 ** digits - 1;
  return String(crypto.randomInt(min, max + 1));
}
