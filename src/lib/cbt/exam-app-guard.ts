export const CBT_EXAM_APP_NAME = 'UjianGuard' as const;
export const CBT_EXAM_APP_HEADER = 'x-exam-app' as const;
export const CBT_EXAM_APP_GATE_COOKIE = 'cbt_app_gate' as const;
export const CBT_EXAM_APP_GATE_TTL_SECONDS = 60 * 60 * 12; // 12 jam
export const CBT_EXAM_APP_DEFAULT_MIN_VERSION = '1.0' as const;
export const CBT_EXAM_APP_MAX_APK_BYTES = 100 * 1024 * 1024; // 100 MB
export const CBT_EXAM_APP_DOWNLOAD_PROXY_PATH = '/api/cbt/exam-app/download' as const;
export const CBT_EXAM_APP_BADGE_LABEL = 'Wajib Menggunakan Aplikasi UjianGuard' as const;

export type CbtExamAppPolicy = 'INHERIT' | 'REQUIRED' | 'OPTIONAL';

export interface CbtExamAppGatePayload {
  app: typeof CBT_EXAM_APP_NAME;
  ver: string;
  exp: number;
}

export interface CbtExamAppConfig {
  requireExamApp: boolean;
  minVersion: string;
  downloadUrl: string | null;
  mirrorUrl: string | null;
}

export interface CbtExamAppEvaluation {
  allowed: boolean;
  required: boolean;
  reason: 'EXAM_APP_REQUIRED' | 'EXAM_APP_OUTDATED' | null;
  message: string | null;
  clientAppName: 'UjianGuard' | 'Browser';
  clientAppVersion: string | null;
  isVerifiedExamApp: boolean;
  isOutdated: boolean;
  minVersion: string;
  downloadUrl: string | null;
  mirrorUrl: string | null;
}

export interface CbtExamAppBlockedPayload {
  code: 'EXAM_APP_REQUIRED' | 'EXAM_APP_OUTDATED';
  error: string;
  detectedApp: 'UjianGuard' | 'Browser';
  detectedVersion: string | null;
  minVersion: string;
  downloadUrl: string | null;
  mirrorUrl: string | null;
}

const EXAM_APP_TOKEN_REGEX = /UjianGuard\/(\d+(?:\.\d+){0,2})/i;
const EXAM_APP_NAME_ONLY_REGEX = /UjianGuard/i;
const EXAM_APP_VERSION_REGEX = /^\d+\.\d+(?:\.\d+)?$/;

export function normalizeExamAppPolicy(raw: unknown): CbtExamAppPolicy {
  const val = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (val === 'REQUIRED' || val === 'OPTIONAL') return val;
  return 'INHERIT';
}

export function resolveEffectiveExamAppRequired(
  globalRequire: boolean,
  examPolicy?: CbtExamAppPolicy | string | null
): boolean {
  const policy = normalizeExamAppPolicy(examPolicy);
  if (policy === 'REQUIRED') return true;
  if (policy === 'OPTIONAL') return false;
  return Boolean(globalRequire);
}

export function isValidExamAppVersion(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!EXAM_APP_VERSION_REGEX.test(trimmed)) return false;
  const parts = trimmed.split('.').map((p) => Number(p));
  return parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 9999);
}

export function normalizeExamAppMinVersion(raw: unknown): string {
  if (typeof raw === 'string' && isValidExamAppVersion(raw.trim())) {
    return raw.trim();
  }
  return CBT_EXAM_APP_DEFAULT_MIN_VERSION;
}

export function parseExamAppToken(
  raw: string | null | undefined
): { app: typeof CBT_EXAM_APP_NAME; version: string } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const match = raw.match(EXAM_APP_TOKEN_REGEX);
  if (!match || !match[1]) return null;
  const version = match[1].trim();
  const normalizedParts = version.split('.');
  if (normalizedParts.length === 1) {
    return { app: CBT_EXAM_APP_NAME, version: `${normalizedParts[0]}.0` };
  }
  return { app: CBT_EXAM_APP_NAME, version };
}

/**
 * Membandingkan dua string versi semver fleksibel (mis. "1.0", "1.2", "1.10.1").
 * Mengembalikan < 0 jika a < b, 0 jika sama, > 0 jika a > b.
 */
export function compareExamAppVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export function isSafeExamAppDownloadUrl(raw: string | null | undefined): boolean {
  if (raw === null || raw === undefined) return true;
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (trimmed.length > 1000) return false;
  if (/[\u0000-\u001F\u007F\s]/.test(trimmed)) return false;

  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//') && !trimmed.includes('..') && !trimmed.includes('\\');
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeExamAppDownloadUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return isSafeExamAppDownloadUrl(trimmed) ? trimmed : null;
}

function getExamAppGateSecret(): string | null {
  const secret =
    process.env.CBT_SESSION_SECRET ||
    process.env.CAPTCHA_SIGNING_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (secret) return `simms-cbt-app-gate-v1:${secret}`;
  if (process.env.NODE_ENV !== 'production') {
    return 'simms-cbt-app-gate-v1:dev-secret';
  }
  return null;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded =
      input.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((input.length + 3) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function computeHmacSignature(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuffer = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return toBase64Url(new Uint8Array(sigBuffer));
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function signExamAppGateCookie(version: string): Promise<string | null> {
  const secret = getExamAppGateSecret();
  if (!secret || typeof crypto === 'undefined' || !crypto.subtle) return null;

  const payload: CbtExamAppGatePayload = {
    app: CBT_EXAM_APP_NAME,
    ver: version,
    exp: Date.now() + CBT_EXAM_APP_GATE_TTL_SECONDS * 1000,
  };
  const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await computeHmacSignature(secret, encoded);
  return `${encoded}.${sig}`;
}

export async function verifyExamAppGateCookie(
  cookieValue: string | null | undefined
): Promise<CbtExamAppGatePayload | null> {
  if (!cookieValue || typeof cookieValue !== 'string') return null;
  const secret = getExamAppGateSecret();
  if (!secret || typeof crypto === 'undefined' || !crypto.subtle) return null;

  const dotIdx = cookieValue.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = cookieValue.slice(0, dotIdx);
  const providedSig = cookieValue.slice(dotIdx + 1);
  if (!encoded || !providedSig) return null;

  const expectedSig = await computeHmacSignature(secret, encoded);
  if (!timingSafeEqualString(providedSig, expectedSig)) return null;

  const decodedBytes = fromBase64Url(encoded);
  if (!decodedBytes) return null;

  try {
    const parsed = JSON.parse(new TextDecoder().decode(decodedBytes)) as Partial<CbtExamAppGatePayload>;
    if (
      parsed.app !== CBT_EXAM_APP_NAME ||
      typeof parsed.ver !== 'string' ||
      !isValidExamAppVersion(parsed.ver) ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return {
      app: CBT_EXAM_APP_NAME,
      ver: parsed.ver,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

/**
 * Memeriksa apakah request membawa KEDUA identitas:
 * User-Agent mengandung UjianGuard/<ver> DAN header X-Exam-App mengandung UjianGuard
 * (dengan versi yang cocok apabila versi disertakan pada X-Exam-App).
 */
export function detectInitialExamAppHeaders(
  headers: Pick<Headers, 'get'>
): { app: typeof CBT_EXAM_APP_NAME; version: string } | null {
  const uaParsed = parseExamAppToken(headers.get('user-agent'));
  if (!uaParsed) return null;

  const rawHeader = headers.get(CBT_EXAM_APP_HEADER)?.trim() || '';
  if (!rawHeader) return null;

  const headerParsed = parseExamAppToken(rawHeader);
  if (headerParsed) {
    if (compareExamAppVersions(uaParsed.version, headerParsed.version) !== 0) return null;
    return uaParsed;
  }

  // Izinkan header "X-Exam-App: UjianGuard" tanpa sufiks versi bila UA sudah membawa versi valid
  if (EXAM_APP_NAME_ONLY_REGEX.test(rawHeader)) {
    return uaParsed;
  }

  return null;
}

export async function evaluateExamAppAccess(params: {
  headers: Pick<Headers, 'get'>;
  gateCookieValue?: string | null;
  config: Partial<CbtExamAppConfig> | null | undefined;
  examPolicy?: CbtExamAppPolicy | string | null;
}): Promise<CbtExamAppEvaluation> {
  const minVersion = normalizeExamAppMinVersion(params.config?.minVersion);
  const downloadUrl = normalizeExamAppDownloadUrl(params.config?.downloadUrl);
  const mirrorUrl = normalizeExamAppDownloadUrl(params.config?.mirrorUrl);
  const required = resolveEffectiveExamAppRequired(
    Boolean(params.config?.requireExamApp),
    params.examPolicy
  );

  const uaParsed = parseExamAppToken(params.headers.get('user-agent'));
  const rawExamAppHeader = params.headers.get(CBT_EXAM_APP_HEADER)?.trim() || '';
  const headerParsed = parseExamAppToken(rawExamAppHeader);

  let isVerifiedExamApp = false;
  let verifiedVersion: string | null = null;

  if (uaParsed) {
    if (rawExamAppHeader) {
      // Jika X-Exam-App hadir, wajib cocok dengan UjianGuard (dan versinya cocok bila ada)
      const headerMatches = headerParsed
        ? compareExamAppVersions(uaParsed.version, headerParsed.version) === 0
        : EXAM_APP_NAME_ONLY_REGEX.test(rawExamAppHeader);
      if (headerMatches) {
        isVerifiedExamApp = true;
        verifiedVersion = uaParsed.version;
      }
    } else if (params.gateCookieValue) {
      const gate = await verifyExamAppGateCookie(params.gateCookieValue);
      if (gate && compareExamAppVersions(uaParsed.version, gate.ver) === 0) {
        isVerifiedExamApp = true;
        verifiedVersion = uaParsed.version;
      } else {
        // Cookie gate kedaluwarsa/versi app baru terpasang, tetap kenali UA UjianGuard valid
        isVerifiedExamApp = true;
        verifiedVersion = uaParsed.version;
      }
    } else {
      // Fallback aman untuk Android WebView yang kehilangan extra header pada SPA fetch,
      // redirect, reload, atau saat Service Worker lama masih dalam proses pembaruan:
      // browser umum (Chrome/Safari/Firefox/Edge) tidak pernah membawa token UjianGuard/<ver>.
      isVerifiedExamApp = true;
      verifiedVersion = uaParsed.version;
    }
  }

  const clientAppName: 'UjianGuard' | 'Browser' = isVerifiedExamApp ? CBT_EXAM_APP_NAME : 'Browser';
  const clientAppVersion = isVerifiedExamApp ? verifiedVersion : null;
  const isOutdated =
    isVerifiedExamApp && verifiedVersion !== null
      ? compareExamAppVersions(verifiedVersion, minVersion) < 0
      : false;

  if (!required) {
    return {
      allowed: true,
      required: false,
      reason: null,
      message: null,
      clientAppName,
      clientAppVersion,
      isVerifiedExamApp,
      isOutdated,
      minVersion,
      downloadUrl,
      mirrorUrl,
    };
  }

  if (!isVerifiedExamApp || !verifiedVersion) {
    return {
      allowed: false,
      required: true,
      reason: 'EXAM_APP_REQUIRED',
      message: 'Ujian ini wajib dikerjakan menggunakan aplikasi Android UjianGuard.',
      clientAppName,
      clientAppVersion,
      isVerifiedExamApp: false,
      isOutdated: false,
      minVersion,
      downloadUrl,
      mirrorUrl,
    };
  }

  if (isOutdated) {
    return {
      allowed: false,
      required: true,
      reason: 'EXAM_APP_OUTDATED',
      message: `Versi aplikasi UjianGuard Anda (v${verifiedVersion}) sudah usang. Silakan perbarui ke minimal versi ${minVersion}.`,
      clientAppName,
      clientAppVersion,
      isVerifiedExamApp: true,
      isOutdated: true,
      minVersion,
      downloadUrl,
      mirrorUrl,
    };
  }

  return {
    allowed: true,
    required: true,
    reason: null,
    message: null,
    clientAppName,
    clientAppVersion,
    isVerifiedExamApp: true,
    isOutdated: false,
    minVersion,
    downloadUrl,
    mirrorUrl,
  };
}

export function buildExamAppBlockedPayload(
  evalResult: CbtExamAppEvaluation
): CbtExamAppBlockedPayload {
  const code = evalResult.reason === 'EXAM_APP_OUTDATED' ? 'EXAM_APP_OUTDATED' : 'EXAM_APP_REQUIRED';
  return {
    code,
    error:
      evalResult.message ||
      (code === 'EXAM_APP_OUTDATED'
        ? `Versi aplikasi UjianGuard Anda sudah usang. Minimal versi ${evalResult.minVersion}.`
        : 'Ujian ini wajib dikerjakan menggunakan aplikasi Android UjianGuard.'),
    detectedApp: evalResult.clientAppName,
    detectedVersion: evalResult.clientAppVersion,
    minVersion: evalResult.minVersion,
    downloadUrl: evalResult.downloadUrl,
    mirrorUrl: evalResult.mirrorUrl,
  };
}

export function isValidCbtApkObjectKey(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return false;
  return /^cbt-apk\/[a-zA-Z0-9._-]+\.apk$/i.test(raw.trim()) && !raw.includes('..');
}

/**
 * Mengekstrak kunci objek `cbt-apk/*.apk` dari URL Cloudflare R2 langsung (*.r2.dev / *.r2.cloudflarestorage.com)
 * atau key mentah agar dapat dialirkan lewat proxy same-origin `/api/cbt/exam-app/download`
 * (menghindari "Your connection is not private" SSL Privacy Error ISP pada *.r2.dev).
 */
export function extractCbtApkObjectKeyFromUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const cleanDirect = (trimmed.split('?')[0] || '').replace(/^\/+/, '');
  if (isValidCbtApkObjectKey(cleanDirect)) {
    return cleanDirect;
  }

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('.r2.dev') && !host.endsWith('.r2.cloudflarestorage.com')) {
      return null;
    }
    const pathname = decodeURIComponent(parsed.pathname).replace(/^\/+/, '');
    if (isValidCbtApkObjectKey(pathname)) {
      return pathname;
    }
    // Format path-style S3 endpoint: /<bucket>/cbt-apk/<file>.apk
    const idx = pathname.indexOf('cbt-apk/');
    if (idx > 0) {
      const candidate = pathname.slice(idx);
      if (isValidCbtApkObjectKey(candidate)) {
        return candidate;
      }
    }
  } catch {
    // bukan URL absolut
  }

  return null;
}

/**
 * Menentukan href unduh APK yang aman untuk siswa:
 * Jika APK di-host di Cloudflare R2 (baik melalui objectKey maupun URL *.r2.dev),
 * selalu arahkan ke proxy same-origin `/api/cbt/exam-app/download` agar bebas SSL Privacy Error ISP.
 */
export function resolveExamAppDownloadHref(
  rawUrl: unknown,
  objectKey?: unknown
): string | null {
  if (typeof objectKey === 'string' && isValidCbtApkObjectKey(objectKey)) {
    return CBT_EXAM_APP_DOWNLOAD_PROXY_PATH;
  }
  if (typeof rawUrl === 'string' && extractCbtApkObjectKeyFromUrl(rawUrl)) {
    return CBT_EXAM_APP_DOWNLOAD_PROXY_PATH;
  }
  return normalizeExamAppDownloadUrl(rawUrl);
}

export function isMissingExamAppColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const pgCode = (error as { code?: string }).code;
  const errMsg = String((error as { message?: string }).message || '');
  if (pgCode !== '42703' && pgCode !== 'PGRST204') return false;
  return (
    errMsg.includes('require_exam_app') ||
    errMsg.includes('exam_app_min_version') ||
    errMsg.includes('exam_app_download_url') ||
    errMsg.includes('exam_app_download_object_key') ||
    errMsg.includes('exam_app_mirror_url') ||
    errMsg.includes('exam_app_policy') ||
    errMsg.includes('client_app_name') ||
    errMsg.includes('client_app_version')
  );
}
