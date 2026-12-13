import crypto from 'node:crypto';
import type {
  CaptchaAction,
  CaptchaPayload,
  LocalCaptchaChallenge,
  LocalCaptchaInteraction,
} from './captcha-types';
import { normalizeCaptchaAction } from './captcha-types';
import { consumeSingleUseNonce, getRateLimitState, incrementRateLimit } from './rate-limit';

const LOCAL_CHALLENGE_TTL_MS = 2 * 60 * 1000; // 2 menit (pendek untuk mencegah harvesting)
const LOCAL_POW_BASE_DIFFICULTY = 4; // 4 hex nol (~65.536 hash, ~150-250ms di Web Worker)
const LOCAL_POW_ELEVATED_DIFFICULTY = 5; // 5 hex nol saat frekuensi IP tinggi
const LOCAL_MIN_ELAPSED_MS = 250; // Minimal jeda server antara create -> verify
const LOCAL_MIN_SLIDER_DURATION_MS = 350;
const LOCAL_MIN_KEYBOARD_DURATION_MS = 450;
const LOCAL_TARGET_TOLERANCE_PCT = 5;

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_CIRCUIT_KEY = 'captcha:turnstile:circuit:v1';
const TURNSTILE_CIRCUIT_OPEN_MS = 5 * 60 * 1000; // Buka fallback lokal 5 menit saat Turnstile down
const TURNSTILE_CIRCUIT_WINDOW_SEC = 5 * 60;

export function getCaptchaSigningSecret(): string {
  const secret =
    process.env.CAPTCHA_SIGNING_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (secret) return secret;
  if (process.env.NODE_ENV !== 'production') {
    return 'simms-dev-local-captcha-secret';
  }
  throw new Error('CAPTCHA_SIGNING_SECRET atau SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi.');
}

function hashBinding(value: string | null | undefined): string {
  if (!value) return '';
  return crypto
    .createHmac('sha256', getCaptchaSigningSecret())
    .update(value.trim().toLowerCase())
    .digest('hex')
    .slice(0, 16);
}

function isLocalhostRequest(request?: Request): boolean {
  if (!request) return false;
  // Jangan pernah percaya x-forwarded-host untuk bypass CAPTCHA di balik reverse proxy
  if (request.headers.get('x-forwarded-host')) return false;
  try {
    const hostname = new URL(request.url).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1';
  } catch {
    return false;
  }
}

export function isCaptchaBypassed(request?: Request): boolean {
  if (process.env.NEXT_PUBLIC_FORCE_CAPTCHA === 'true') {
    return false;
  }
  if (process.env.NODE_ENV === 'development') {
    return true;
  }
  return isLocalhostRequest(request);
}

export function getRequestClientIp(request: Request): string | undefined {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp.trim();
  const vercelForwarded = request.headers.get('x-vercel-forwarded-for');
  if (vercelForwarded) return vercelForwarded.split(',')[0]?.trim();
  const realIp = request.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0]?.trim();
  return undefined;
}

export function isTurnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY?.trim());
}

/**
 * Mengecek apakah Circuit Breaker Turnstile sedang terbuka (Cloudflare gangguan).
 * Disimpan di rate-limit store (Supabase + fallback memori) agar konsisten lintas serverless instance.
 */
export async function isTurnstileCircuitOpen(): Promise<boolean> {
  const state = await getRateLimitState(TURNSTILE_CIRCUIT_KEY);
  return Boolean(state.lockedUntil && state.lockedUntil > Date.now());
}

export async function tripTurnstileCircuit(): Promise<void> {
  await incrementRateLimit(TURNSTILE_CIRCUIT_KEY, {
    ttlSeconds: TURNSTILE_CIRCUIT_WINDOW_SEC,
    lockoutThreshold: 1,
    lockoutDurationMs: TURNSTILE_CIRCUIT_OPEN_MS,
  });
}

/**
 * Strict Anti-Downgrade Policy:
 * Jika TURNSTILE_SECRET_KEY aktif di server, fallback lokal DITOLAK secara default
 * KECUALI Circuit Breaker terbuka (Turnstile benar-benar down) atau CAPTCHA_ALLOW_LOCAL_FALLBACK=true.
 * Jika TURNSTILE_SECRET_KEY belum dikonfigurasi, otomatis izinkan Local Hardened Fallback.
 */
export async function isLocalFallbackAllowed(): Promise<boolean> {
  if (!isTurnstileConfigured()) {
    return true;
  }
  if (process.env.CAPTCHA_ALLOW_LOCAL_FALLBACK === 'true') {
    return true;
  }
  return isTurnstileCircuitOpen();
}

function extractHostname(rawUrl?: string | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(normalized).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function getAllowedTurnstileHostnames(request?: Request): string[] {
  const hosts = new Set<string>();
  const appHost = extractHostname(process.env.NEXT_PUBLIC_APP_URL);
  if (appHost) hosts.add(appHost);

  const vercelProdHost = extractHostname(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (vercelProdHost) hosts.add(vercelProdHost);

  const vercelUrlHost = extractHostname(process.env.VERCEL_URL);
  if (vercelUrlHost) hosts.add(vercelUrlHost);

  const extra = process.env.CAPTCHA_ALLOWED_HOSTNAMES || '';
  for (const item of extra.split(',')) {
    const h = extractHostname(item);
    if (h) hosts.add(h);
  }

  // Fallback jika belum ada satupun env host: gunakan host dari request saat ini
  if (hosts.size === 0 && request) {
    const reqHost = extractHostname(request.url);
    if (reqHost) hosts.add(reqHost);
  }

  return Array.from(hosts);
}

export function isAllowedTurnstileHostname(
  hostname: string | undefined | null,
  request?: Request
): boolean {
  if (!hostname) return false;
  const normalized = hostname.trim().toLowerCase();
  if (!normalized) return false;

  // Test key Cloudflare Turnstile selalu mengembalikan hostname 'example.com' di non-production
  if (process.env.NODE_ENV !== 'production' && normalized === 'example.com') {
    return true;
  }

  // Preview deployment Vercel (*.vercel.app) otomatis diizinkan saat VERCEL_ENV=preview
  if (process.env.VERCEL_ENV === 'preview' && normalized.endsWith('.vercel.app')) {
    return true;
  }

  if (
    process.env.NODE_ENV !== 'production' &&
    (normalized === 'localhost' || normalized === '127.0.0.1')
  ) {
    return true;
  }

  const allowed = getAllowedTurnstileHostnames(request);
  if (allowed.length === 0) return true;
  return allowed.includes(normalized);
}

export interface CreateLocalChallengeOptions {
  request?: Request;
  action?: CaptchaAction;
  elevatedDifficulty?: boolean;
  requiresInteractive?: boolean;
}

export function createLocalCaptchaChallenge(
  options: CreateLocalChallengeOptions = {}
): LocalCaptchaChallenge {
  const now = Date.now();
  const expiresAt = now + LOCAL_CHALLENGE_TTL_MS;
  const nonce = crypto.randomBytes(16).toString('hex');
  const action = normalizeCaptchaAction(options.action);
  const difficulty = options.elevatedDifficulty
    ? LOCAL_POW_ELEVATED_DIFFICULTY
    : LOCAL_POW_BASE_DIFFICULTY;
  const requiresInteractive = options.requiresInteractive ?? true;
  // Target acak di zona 58% - 86% agar bot tidak bisa menghafal posisi 100%
  const targetPct = 58 + (crypto.randomBytes(1)[0] % 29);
  const ipHash = options.request ? hashBinding(getRequestClientIp(options.request)) : '';
  const uaHash = options.request
    ? hashBinding(options.request.headers.get('user-agent'))
    : '';

  const payload = {
    nonce,
    action,
    difficulty,
    requiresInteractive,
    targetPct,
    tolerancePct: LOCAL_TARGET_TOLERANCE_PCT,
    minDurationMs: LOCAL_MIN_SLIDER_DURATION_MS,
    ipHash,
    uaHash,
    iat: now,
    exp: expiresAt,
  };

  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getCaptchaSigningSecret())
    .update(encoded)
    .digest('base64url');

  return {
    challengeToken: `${encoded}.${sig}`,
    nonce,
    difficulty,
    action,
    requiresInteractive,
    targetPct,
    tolerancePct: LOCAL_TARGET_TOLERANCE_PCT,
    minDurationMs: LOCAL_MIN_SLIDER_DURATION_MS,
    expiresAt,
  };
}

function validateHumanInteraction(
  interaction: LocalCaptchaInteraction | undefined,
  targetPct: number,
  tolerancePct: number,
  minDurationMs: number
): { valid: boolean; reason?: string } {
  if (!interaction || typeof interaction !== 'object') {
    return {
      valid: false,
      reason: 'Verifikasi interaktif manusia diperlukan. Silakan geser panel verifikasi.',
    };
  }

  const mode = interaction.mode === 'keyboard' ? 'keyboard' : 'slider';
  const finalPct = Number(interaction.finalPct);
  const durationMs = Number(interaction.durationMs);
  const sampleCount = Number(interaction.sampleCount);
  const velocityVariance = Number(interaction.velocityVariance);
  const monotonicRatio = Number(interaction.monotonicRatio);

  if (
    !Number.isFinite(finalPct) ||
    !Number.isFinite(durationMs) ||
    !Number.isFinite(sampleCount)
  ) {
    return { valid: false, reason: 'Data verifikasi interaktif tidak valid.' };
  }

  if (Math.abs(finalPct - targetPct) > tolerancePct) {
    return {
      valid: false,
      reason: 'Posisi geser belum tepat di zona target. Silakan coba lagi.',
    };
  }

  if (durationMs > 120_000) {
    return { valid: false, reason: 'Sesi verifikasi interaktif kedaluwarsa. Silakan ulangi.' };
  }

  if (mode === 'keyboard') {
    if (durationMs < LOCAL_MIN_KEYBOARD_DURATION_MS || sampleCount < 5) {
      return {
        valid: false,
        reason: 'Interaksi verifikasi terlalu cepat. Silakan geser secara alami.',
      };
    }
    return { valid: true };
  }

  // Mode slider: analisis lintasan & variansi kecepatan manusia
  if (durationMs < Math.max(minDurationMs, LOCAL_MIN_SLIDER_DURATION_MS)) {
    return {
      valid: false,
      reason: 'Gerakan verifikasi terlalu cepat. Silakan geser slider dengan wajar.',
    };
  }

  if (sampleCount < 6) {
    return {
      valid: false,
      reason: 'Pola geser tidak alami terdeteksi. Silakan ulangi verifikasi.',
    };
  }

  if (!Number.isFinite(velocityVariance) || velocityVariance <= 0.00005) {
    return {
      valid: false,
      reason: 'Pola gerak otomatis terdeteksi. Silakan geser slider secara manual.',
    };
  }

  if (!Number.isFinite(monotonicRatio) || monotonicRatio < 0.5) {
    return {
      valid: false,
      reason: 'Arah geser tidak valid. Silakan geser slider ke kanan menuju target.',
    };
  }

  return { valid: true };
}

export interface VerifyLocalCaptchaOptions {
  request?: Request;
  expectedAction?: CaptchaAction;
  honeypot?: string;
  interaction?: LocalCaptchaInteraction;
  skipPolicyCheck?: boolean;
}

export async function verifyLocalCaptchaChallenge(
  challengeToken: string,
  solution: string,
  honeypotOrOptions?: string | VerifyLocalCaptchaOptions
): Promise<{ valid: boolean; reason?: string; code?: string }> {
  const opts: VerifyLocalCaptchaOptions =
    typeof honeypotOrOptions === 'string' || honeypotOrOptions === undefined
      ? { honeypot: honeypotOrOptions }
      : honeypotOrOptions;

  if (!opts.skipPolicyCheck) {
    const allowed = await isLocalFallbackAllowed();
    if (!allowed) {
      console.warn('[SIMMS SmartCaptcha] Blocked provider downgrade attempt to local CAPTCHA.', {
        action: opts.expectedAction || 'general',
        ip: opts.request ? getRequestClientIp(opts.request) : 'unknown',
      });
      return {
        valid: false,
        code: 'DOWNGRADE_REJECTED',
        reason:
          'Verifikasi keamanan utama (Turnstile) sedang aktif. Silakan muat ulang halaman dan coba lagi.',
      };
    }
  }

  if (opts.honeypot && opts.honeypot.trim().length > 0) {
    console.warn('[SIMMS SmartCaptcha] Honeypot field filled — bot blocked.', {
      action: opts.expectedAction || 'general',
      ip: opts.request ? getRequestClientIp(opts.request) : 'unknown',
    });
    return {
      valid: false,
      code: 'HONEYPOT_TRIGGERED',
      reason: 'Permintaan terdeteksi sebagai aktivitas otomatis.',
    };
  }

  const parts = String(challengeToken || '').split('.');
  if (parts.length !== 2) {
    return { valid: false, code: 'INVALID_TOKEN', reason: 'Token tantangan CAPTCHA lokal tidak valid.' };
  }

  const [encoded, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', getCaptchaSigningSecret())
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedSigBuf = Buffer.from(expectedSig);
  if (
    sigBuf.length !== expectedSigBuf.length ||
    !crypto.timingSafeEqual(sigBuf, expectedSigBuf)
  ) {
    return {
      valid: false,
      code: 'INVALID_SIGNATURE',
      reason: 'Tanda tangan tantangan CAPTCHA lokal tidak valid.',
    };
  }

  let parsed: {
    nonce: string;
    action?: CaptchaAction;
    difficulty: number;
    requiresInteractive?: boolean;
    targetPct?: number;
    tolerancePct?: number;
    minDurationMs?: number;
    ipHash?: string;
    uaHash?: string;
    iat: number;
    exp: number;
  };
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, code: 'MALFORMED_TOKEN', reason: 'Format tantangan CAPTCHA lokal rusak.' };
  }

  const now = Date.now();
  if (!parsed.nonce || !parsed.exp || now > parsed.exp) {
    return {
      valid: false,
      code: 'EXPIRED',
      reason: 'Tantangan verifikasi keamanan telah kedaluwarsa. Silakan coba lagi.',
    };
  }

  if (parsed.iat && now - parsed.iat < LOCAL_MIN_ELAPSED_MS) {
    return {
      valid: false,
      code: 'TOO_FAST',
      reason: 'Verifikasi dikirim terlalu cepat. Silakan coba lagi.',
    };
  }

  // Validasi pengikatan action
  if (
    opts.expectedAction &&
    opts.expectedAction !== 'general' &&
    parsed.action &&
    parsed.action !== opts.expectedAction
  ) {
    return {
      valid: false,
      code: 'ACTION_MISMATCH',
      reason: 'Konteks verifikasi keamanan tidak cocok. Silakan coba lagi.',
    };
  }

  // Validasi pengikatan IP & User-Agent jika request tersedia
  if (opts.request) {
    if (parsed.ipHash) {
      const currentIpHash = hashBinding(getRequestClientIp(opts.request));
      if (currentIpHash && currentIpHash !== parsed.ipHash) {
        return {
          valid: false,
          code: 'IP_MISMATCH',
          reason: 'Sesi jaringan berubah saat verifikasi. Silakan coba lagi.',
        };
      }
    }
    if (parsed.uaHash) {
      const currentUaHash = hashBinding(opts.request.headers.get('user-agent'));
      if (currentUaHash && currentUaHash !== parsed.uaHash) {
        return {
          valid: false,
          code: 'UA_MISMATCH',
          reason: 'Perangkat verifikasi tidak cocok. Silakan muat ulang halaman.',
        };
      }
    }
  }

  // Validasi PoW SHA-256
  const trimmedSolution = String(solution || '').trim();
  if (!trimmedSolution || trimmedSolution.length > 64) {
    return { valid: false, code: 'INVALID_POW', reason: 'Solusi CAPTCHA lokal tidak valid.' };
  }

  const digest = crypto
    .createHash('sha256')
    .update(`${parsed.nonce}:${trimmedSolution}`)
    .digest('hex');

  const prefix = '0'.repeat(
    Math.max(1, Math.min(6, Number(parsed.difficulty) || LOCAL_POW_BASE_DIFFICULTY))
  );
  if (!digest.startsWith(prefix)) {
    return {
      valid: false,
      code: 'POW_FAILED',
      reason: 'Verifikasi keamanan lokal gagal. Silakan coba lagi.',
    };
  }

  // Validasi tantangan interaktif manusia (Slide-to-Verify / Keyboard)
  if (parsed.requiresInteractive) {
    const interRes = validateHumanInteraction(
      opts.interaction,
      Number(parsed.targetPct) || 72,
      Number(parsed.tolerancePct) || LOCAL_TARGET_TOLERANCE_PCT,
      Number(parsed.minDurationMs) || LOCAL_MIN_SLIDER_DURATION_MS
    );
    if (!interRes.valid) {
      return { valid: false, code: 'INTERACTION_FAILED', reason: interRes.reason };
    }
  }

  // Klaim single-use nonce (anti replay attack)
  const claimed = await consumeSingleUseNonce(`captcha:${parsed.nonce}`, parsed.exp);
  if (!claimed) {
    return {
      valid: false,
      code: 'REPLAY_DETECTED',
      reason: 'Token verifikasi sudah pernah digunakan. Silakan kirim ulang.',
    };
  }

  return { valid: true };
}

export interface CaptchaVerificationResult {
  success: boolean;
  bypassed?: boolean;
  provider?: 'turnstile' | 'local' | 'bypass';
  turnstileUnavailable?: boolean;
  code?: string;
  error?: string;
}

export interface VerifyCaptchaOptions {
  action?: CaptchaAction;
}

export async function verifyCaptchaToken(
  payload: CaptchaPayload | null | undefined,
  request?: Request,
  options?: VerifyCaptchaOptions
): Promise<CaptchaVerificationResult> {
  if (isCaptchaBypassed(request)) {
    return { success: true, bypassed: true, provider: 'bypass' };
  }

  const expectedAction = options?.action ? normalizeCaptchaAction(options.action) : undefined;

  if (!payload || typeof payload !== 'object' || typeof payload.provider !== 'string') {
    return {
      success: false,
      code: 'MISSING_PAYLOAD',
      error: 'Verifikasi keamanan (Smart Security) diperlukan. Silakan coba lagi.',
    };
  }

  if (payload.provider === 'local') {
    if (
      typeof payload.challengeToken !== 'string' ||
      payload.challengeToken.length > 2048 ||
      typeof payload.solution !== 'string' ||
      payload.solution.length > 64
    ) {
      return {
        success: false,
        provider: 'local',
        code: 'MALFORMED_PAYLOAD',
        error: 'Format verifikasi keamanan lokal tidak valid.',
      };
    }
    const localRes = await verifyLocalCaptchaChallenge(payload.challengeToken, payload.solution, {
      request,
      expectedAction,
      honeypot: typeof payload.honeypot === 'string' ? payload.honeypot : undefined,
      interaction: payload.interaction,
    });
    return localRes.valid
      ? { success: true, provider: 'local' }
      : {
          success: false,
          provider: 'local',
          code: localRes.code,
          error: localRes.reason,
        };
  }

  if (payload.provider === 'turnstile') {
    const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
    if (!secretKey) {
      await tripTurnstileCircuit();
      return {
        success: false,
        provider: 'turnstile',
        turnstileUnavailable: true,
        code: 'TURNSTILE_NOT_CONFIGURED',
        error: 'Layanan Turnstile belum dikonfigurasi di server. Beralih ke verifikasi lokal.',
      };
    }

    if (!payload.token || typeof payload.token !== 'string' || payload.token.length > 4096) {
      return {
        success: false,
        provider: 'turnstile',
        code: 'INVALID_TURNSTILE_TOKEN',
        error: 'Token CAPTCHA Turnstile tidak valid.',
      };
    }

    try {
      const formData = new URLSearchParams();
      formData.set('secret', secretKey);
      formData.set('response', payload.token);
      if (request) {
        const ip = getRequestClientIp(request);
        if (ip) formData.set('remoteip', ip);
      }

      const res = await fetch(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: formData.toString(),
        signal: AbortSignal.timeout(4500),
      });

      if (!res.ok) {
        await tripTurnstileCircuit();
        return {
          success: false,
          provider: 'turnstile',
          turnstileUnavailable: true,
          code: 'TURNSTILE_HTTP_ERROR',
          error: 'Layanan verifikasi Turnstile sedang gangguan. Beralih ke verifikasi lokal.',
        };
      }

      const data = (await res.json()) as {
        success?: boolean;
        hostname?: string;
        action?: string;
        'error-codes'?: string[];
      };

      if (data.success) {
        // Validasi hostname (anti token cross-domain / phishing mirror)
        if (data.hostname && !isAllowedTurnstileHostname(data.hostname, request)) {
          console.warn('[SIMMS SmartCaptcha] Turnstile hostname mismatch:', {
            received: data.hostname,
            expected: getAllowedTurnstileHostnames(request),
          });
          return {
            success: false,
            provider: 'turnstile',
            code: 'HOSTNAME_MISMATCH',
            error: 'Verifikasi keamanan berasal dari domain yang tidak diizinkan.',
          };
        }

        // Validasi action (anti pemakaian ulang token lintas fitur)
        if (
          expectedAction &&
          expectedAction !== 'general' &&
          data.action &&
          data.action !== expectedAction
        ) {
          console.warn('[SIMMS SmartCaptcha] Turnstile action mismatch:', {
            received: data.action,
            expected: expectedAction,
          });
          return {
            success: false,
            provider: 'turnstile',
            code: 'ACTION_MISMATCH',
            error: 'Konteks verifikasi keamanan tidak cocok. Silakan coba lagi.',
          };
        }

        return { success: true, provider: 'turnstile' };
      }

      const codes = data['error-codes'] || [];
      const isInfraError = codes.some(
        (c) => c === 'internal-error' || c === 'timeout-or-duplicate'
      );
      if (codes.includes('internal-error')) {
        await tripTurnstileCircuit();
      }
      return {
        success: false,
        provider: 'turnstile',
        turnstileUnavailable: codes.includes('internal-error'),
        code: isInfraError ? 'TURNSTILE_INFRA_OR_EXPIRED' : 'TURNSTILE_REJECTED',
        error: 'Verifikasi keamanan gagal atau kedaluwarsa. Silakan coba lagi.',
      };
    } catch {
      await tripTurnstileCircuit();
      return {
        success: false,
        provider: 'turnstile',
        turnstileUnavailable: true,
        code: 'TURNSTILE_UNREACHABLE',
        error: 'Gagal menghubungi server verifikasi Turnstile. Beralih ke verifikasi lokal.',
      };
    }
  }

  return {
    success: false,
    code: 'UNKNOWN_PROVIDER',
    error: 'Provider CAPTCHA tidak dikenali.',
  };
}

export function parseCaptchaHeader(request: Request): CaptchaPayload | null {
  const raw = request.headers.get('x-captcha-payload');
  if (!raw || raw.length > 8192) return null;
  try {
    return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')) as CaptchaPayload;
  } catch {
    try {
      return JSON.parse(raw) as CaptchaPayload;
    } catch {
      return null;
    }
  }
}
