import { NextResponse } from 'next/server';
import {
  createLocalCaptchaChallenge,
  getRequestClientIp,
  isCaptchaBypassed,
  isLocalFallbackAllowed,
  tripTurnstileCircuit,
} from '@/lib/security/captcha-server';
import { normalizeCaptchaAction } from '@/lib/security/captcha-types';
import { incrementRateLimit } from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const CHALLENGE_RATE_LIMIT_MAX = 20; // maks 20 challenge per menit per IP
const CHALLENGE_ELEVATED_THRESHOLD = 6; // >= 6 req/menit -> naikkan difficulty PoW
const CHALLENGE_RATE_TTL_SEC = 60;
const CHALLENGE_LOCKOUT_MS = 2 * 60 * 1000;

let lastTurnstileHealthCheck = 0;
let lastTurnstileHealthy = true;

async function probeTurnstileAvailability(): Promise<boolean> {
  const now = Date.now();
  // Cache hasil probe selama 60 detik agar tidak membebani server jika ada spam probe
  if (now - lastTurnstileHealthCheck < 60_000) {
    return lastTurnstileHealthy;
  }
  lastTurnstileHealthCheck = now;
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/api.js', {
      method: 'HEAD',
      signal: AbortSignal.timeout(2000),
    });
    lastTurnstileHealthy = res.ok;
    if (!res.ok) {
      await tripTurnstileCircuit();
    }
    return lastTurnstileHealthy;
  } catch {
    lastTurnstileHealthy = false;
    await tripTurnstileCircuit();
    return false;
  }
}

export async function GET(request: Request) {
  if (isCaptchaBypassed(request)) {
    return NextResponse.json(
      { bypassed: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Tolak permintaan cross-site untuk mencegah situs eksternal memanen challenge lewat IP korban
  const secFetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (secFetchSite === 'cross-site') {
    return NextResponse.json(
      { error: 'Permintaan verifikasi lintas-situs tidak diizinkan.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const clientIp = getRequestClientIp(request) || 'unknown';
    const rlState = await incrementRateLimit(`captcha:challenge:ip:${clientIp}`, {
      ttlSeconds: CHALLENGE_RATE_TTL_SEC,
      lockoutThreshold: CHALLENGE_RATE_LIMIT_MAX,
      lockoutDurationMs: CHALLENGE_LOCKOUT_MS,
    });

    if (rlState.lockedUntil && rlState.lockedUntil > Date.now()) {
      const waitSec = Math.max(1, Math.ceil((rlState.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        {
          error: `Terlalu banyak permintaan verifikasi keamanan. Coba lagi dalam ${waitSec} detik.`,
        },
        {
          status: 429,
          headers: {
            'Cache-Control': 'no-store',
            'Retry-After': String(waitSec),
          },
        }
      );
    }

    let fallbackAllowed = await isLocalFallbackAllowed();
    if (!fallbackAllowed) {
      const turnstileHealthy = await probeTurnstileAvailability();
      if (!turnstileHealthy) {
        fallbackAllowed = true;
      }
    }

    if (!fallbackAllowed) {
      // Tidak menerbitkan challengeToken/nonce saat Turnstile sehat (Strict Anti-Downgrade tetap penuh di verifyCaptchaToken).
      // Kembalikan 200 dengan localFallbackAllowed: false agar browser tidak memunculkan error jaringan 403 palsu.
      return NextResponse.json(
        {
          bypassed: false,
          localFallbackAllowed: false,
          reason: 'TURNSTILE_ACTIVE',
        },
        {
          status: 200,
          headers: { 'Cache-Control': 'no-store' },
        }
      );
    }

    const url = new URL(request.url);
    const action = normalizeCaptchaAction(url.searchParams.get('action'));
    const elevatedDifficulty = rlState.count >= CHALLENGE_ELEVATED_THRESHOLD;

    const challenge = createLocalCaptchaChallenge({
      request,
      action,
      elevatedDifficulty,
      requiresInteractive: true,
    });

    return NextResponse.json(
      {
        bypassed: false,
        localFallbackAllowed: true,
        ...challenge,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal membuat tantangan CAPTCHA.') },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
