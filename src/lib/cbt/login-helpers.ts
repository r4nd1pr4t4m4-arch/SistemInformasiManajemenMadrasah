export const CBT_LAST_USERNAME_STORAGE_KEY = 'simms_cbt_last_username';

export const CBT_LOGIN_USERNAME_MIN_LENGTH = 2;
export const CBT_LOGIN_USERNAME_MAX_LENGTH = 60;
export const CBT_LOGIN_PASSWORD_MIN_LENGTH = 2;
export const CBT_LOGIN_PASSWORD_MAX_LENGTH = 60;

export const CBT_LOGIN_USER_LOCKOUT_THRESHOLD = 5;
export const CBT_LOGIN_USER_LOCKOUT_MS = 5 * 60 * 1000;
export const CBT_LOGIN_USER_TTL_SECONDS = 10 * 60;

export const CBT_LOGIN_IP_LOCKOUT_THRESHOLD = 40;
export const CBT_LOGIN_IP_LOCKOUT_MS = 2 * 60 * 1000;
export const CBT_LOGIN_IP_TTL_SECONDS = 5 * 60;

export interface CbtLoginBranding {
  app_title: string;
  app_subtitle: string;
  institution_name: string | null;
  logo_url: string | null;
}

export const DEFAULT_CBT_LOGIN_BRANDING: CbtLoginBranding = {
  app_title: 'CBT SiM-M',
  app_subtitle: 'Sistem Ujian Berbasis Komputer',
  institution_name: null,
  logo_url: null,
};

export interface CbtLoginFieldErrors {
  username?: string;
  password?: string;
}

export interface CbtLoginValidationResult {
  valid: boolean;
  normalizedUsername: string;
  errors: CbtLoginFieldErrors;
  summaryError: string | null;
}

export type CbtLoginHelpTopic = 'general' | 'single-session' | 'staff-role';

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export function hasControlChars(value: string): boolean {
  return CONTROL_CHAR_REGEX.test(value);
}

/**
 * Mengamankan string sebelum dipakai pada filter PostgREST `.ilike()`
 * agar karakter wildcard `%`, `_`, dan `\` diperlakukan sebagai karakter literal.
 */
export function escapeCbtLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (match) => `\\${match}`);
}

export function normalizeCbtLoginUsername(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, CBT_LOGIN_USERNAME_MAX_LENGTH);
}

export function looksLikeStaffEmail(username: string): boolean {
  const trimmed = username.trim();
  return trimmed.includes('@');
}

export function validateCbtLoginFormInput(input: {
  username: string;
  password: string;
}): CbtLoginValidationResult {
  const rawUsername = String(input.username ?? '');
  const rawPassword = String(input.password ?? '');
  const trimmedUsername = rawUsername.trim();
  const errors: CbtLoginFieldErrors = {};

  if (!trimmedUsername) {
    errors.username = 'Username peserta wajib diisi.';
  } else if (hasControlChars(trimmedUsername)) {
    errors.username = 'Username mengandung karakter yang tidak diizinkan.';
  } else if (trimmedUsername.length < CBT_LOGIN_USERNAME_MIN_LENGTH) {
    errors.username = `Username minimal ${CBT_LOGIN_USERNAME_MIN_LENGTH} karakter.`;
  } else if (trimmedUsername.length > CBT_LOGIN_USERNAME_MAX_LENGTH) {
    errors.username = `Username maksimal ${CBT_LOGIN_USERNAME_MAX_LENGTH} karakter.`;
  }

  if (rawPassword.length === 0) {
    errors.password = 'Password CBT wajib diisi.';
  } else if (hasControlChars(rawPassword)) {
    errors.password = 'Password mengandung karakter yang tidak diizinkan.';
  } else if (rawPassword.length < CBT_LOGIN_PASSWORD_MIN_LENGTH) {
    errors.password = `Password minimal ${CBT_LOGIN_PASSWORD_MIN_LENGTH} karakter.`;
  } else if (rawPassword.length > CBT_LOGIN_PASSWORD_MAX_LENGTH) {
    errors.password = `Password maksimal ${CBT_LOGIN_PASSWORD_MAX_LENGTH} karakter.`;
  }

  const summaryError = errors.username || errors.password || null;
  return {
    valid: !errors.username && !errors.password,
    normalizedUsername: trimmedUsername,
    errors,
    summaryError,
  };
}

/**
 * Memastikan parameter `?next=...` setelah login CBT hanya mengarah ke rute internal `/cbt`
 * dan tidak mengarah ke domain eksternal, protocol-relative URL, atau loop ke `/cbt/login`.
 */
export function resolveSafeCbtRedirectPath(rawNext: string | null | undefined): string {
  if (!rawNext) return '/cbt';
  const trimmed = rawNext.trim();
  if (!trimmed) return '/cbt';
  if (hasControlChars(trimmed) || trimmed.includes('\\')) return '/cbt';
  if (!trimmed.startsWith('/')) return '/cbt';
  if (trimmed.startsWith('//')) return '/cbt';

  const pathname = trimmed.split('?')[0]?.split('#')[0] || '';
  if (pathname === '/cbt/login' || pathname.startsWith('/cbt/login/')) {
    return '/cbt';
  }
  if (pathname !== '/cbt' && !pathname.startsWith('/cbt/')) {
    return '/cbt';
  }
  return trimmed;
}

export function formatLockoutCountdown(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const mins = Math.floor(safeSeconds / 60);
  const secs = safeSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function isValidBrandingLogoUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || hasControlChars(trimmed)) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizeCbtBranding(
  raw?: Partial<CbtLoginBranding> | null
): CbtLoginBranding {
  const logoCandidate = typeof raw?.logo_url === 'string' ? raw.logo_url.trim() : null;
  return {
    app_title:
      typeof raw?.app_title === 'string' && raw.app_title.trim()
        ? raw.app_title.trim()
        : DEFAULT_CBT_LOGIN_BRANDING.app_title,
    app_subtitle:
      typeof raw?.app_subtitle === 'string' && raw.app_subtitle.trim()
        ? raw.app_subtitle.trim()
        : DEFAULT_CBT_LOGIN_BRANDING.app_subtitle,
    institution_name:
      typeof raw?.institution_name === 'string' && raw.institution_name.trim()
        ? raw.institution_name.trim()
        : null,
    logo_url: isValidBrandingLogoUrl(logoCandidate) ? logoCandidate : null,
  };
}

export function resolveCbtLoginErrorMessage(
  status: number,
  payload?: { error?: string; code?: string } | null
): string {
  const serverMsg = typeof payload?.error === 'string' ? payload.error.trim() : '';
  if (serverMsg) return serverMsg;

  if (status === 400) {
    return 'Username atau password belum memenuhi format yang valid.';
  }
  if (status === 401) {
    return 'Username atau password CBT tidak sesuai.';
  }
  if (status === 403) {
    if (payload?.code === 'QR_LOGIN_DISABLED') {
      return 'Login cepat via QR Code sedang dinonaktifkan oleh Operator/Admin. Silakan masuk menggunakan username dan password.';
    }
    return 'Akun CBT Anda belum aktif, diblokir, atau tidak berlaku pada semester aktif.';
  }
  if (status === 409) {
    return 'Akun Anda sedang aktif mengerjakan ujian di perangkat lain. Minta Pengawas menekan Reset Login.';
  }
  if (status === 429) {
    return 'Terlalu banyak percobaan login gagal. Silakan tunggu beberapa saat sebelum mencoba lagi.';
  }
  if (status === 503) {
    return 'Layanan login CBT sedang dalam pemeliharaan atau belum dikonfigurasi.';
  }
  return 'Gagal masuk. Periksa kembali username dan password CBT Anda.';
}

export function safeReadLastCbtUsername(
  storage?: Pick<Storage, 'getItem'> | null
): string {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
        ? window.localStorage
        : null;
    if (!store) return '';
    return normalizeCbtLoginUsername(store.getItem(CBT_LAST_USERNAME_STORAGE_KEY));
  } catch {
    return '';
  }
}

export function safeWriteLastCbtUsername(
  username: string,
  remember: boolean,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): boolean {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
        ? window.localStorage
        : null;
    if (!store) return false;
    const normalized = normalizeCbtLoginUsername(username);
    if (remember && normalized) {
      store.setItem(CBT_LAST_USERNAME_STORAGE_KEY, normalized);
    } else {
      store.removeItem(CBT_LAST_USERNAME_STORAGE_KEY);
    }
    return true;
  } catch {
    return false;
  }
}

export type ExtractedCbtQrPayload =
  | { kind: 'qr_token'; token: string }
  | { kind: 'legacy_username'; username: string }
  | { kind: 'invalid' };

const CBT_QR_TOKEN_SYNTAX_REGEX = /^v1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/;

export function isValidCbtQrTokenSyntax(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false;
  return CBT_QR_TOKEN_SYNTAX_REGEX.test(raw.trim());
}

/**
 * Mengekstrak payload QR Code Kartu Peserta CBT baik dari format URL lengkap
 * (`https://.../cbt/login?qt=...` atau kartu lama `?u=...`) maupun token langsung.
 */
export function extractCbtQrPayload(
  rawScannedText: string | null | undefined
): ExtractedCbtQrPayload {
  if (typeof rawScannedText !== 'string') return { kind: 'invalid' };
  const trimmed = rawScannedText.trim();
  if (!trimmed || trimmed.length > 512 || hasControlChars(trimmed)) {
    return { kind: 'invalid' };
  }

  if (isValidCbtQrTokenSyntax(trimmed)) {
    return { kind: 'qr_token', token: trimmed };
  }

  try {
    const parsedUrl = trimmed.startsWith('/cbt/login')
      ? new URL(`https://local.invalid${trimmed}`)
      : new URL(trimmed);

    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return { kind: 'invalid' };
    }

    const normalizedPath = parsedUrl.pathname.replace(/\/+$/, '') || '/';
    if (normalizedPath !== '/cbt/login') {
      return { kind: 'invalid' };
    }

    const qt = parsedUrl.searchParams.get('qt');
    if (qt && isValidCbtQrTokenSyntax(qt)) {
      return { kind: 'qr_token', token: qt.trim() };
    }

    const legacyUser = normalizeCbtLoginUsername(parsedUrl.searchParams.get('u'));
    if (legacyUser.length >= CBT_LOGIN_USERNAME_MIN_LENGTH) {
      return { kind: 'legacy_username', username: legacyUser };
    }

    return { kind: 'invalid' };
  } catch {
    return { kind: 'invalid' };
  }
}
