import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  createLocalCaptchaChallenge,
  isAllowedTurnstileHostname,
  isLocalFallbackAllowed,
  tripTurnstileCircuit,
  verifyLocalCaptchaChallenge,
} from '@/lib/security/captcha-server';
import type { LocalCaptchaInteraction } from '@/lib/security/captcha-types';

function solvePowSync(nonce: string, difficulty: number): string {
  const prefix = '0'.repeat(difficulty);
  for (let i = 0; i < 2_000_000; i++) {
    const candidate = i.toString(36);
    const digest = crypto
      .createHash('sha256')
      .update(`${nonce}:${candidate}`)
      .digest('hex');
    if (digest.startsWith(prefix)) {
      return candidate;
    }
  }
  throw new Error('Failed to solve PoW in test');
}

function makeRequest(ip = '203.0.113.10', ua = 'Mozilla/5.0 TestBrowser'): Request {
  return new Request('https://simms.madrasah.sch.id/api/auth/login', {
    headers: {
      'cf-connecting-ip': ip,
      'user-agent': ua,
    },
  });
}

function makeHumanInteraction(targetPct: number): LocalCaptchaInteraction {
  return {
    mode: 'slider',
    finalPct: targetPct,
    durationMs: 780,
    sampleCount: 18,
    velocityVariance: 0.0142,
    monotonicRatio: 0.94,
  };
}

test('SmartCaptcha: Strict Anti-Downgrade menolak local fallback saat Turnstile aktif & sehat', async () => {
  const prevSecret = process.env.TURNSTILE_SECRET_KEY;
  const prevAllow = process.env.CAPTCHA_ALLOW_LOCAL_FALLBACK;
  try {
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    delete process.env.CAPTCHA_ALLOW_LOCAL_FALLBACK;

    const req = makeRequest();
    const challenge = createLocalCaptchaChallenge({
      request: req,
      action: 'login',
      requiresInteractive: true,
    });
    const solution = solvePowSync(challenge.nonce, challenge.difficulty);

    const res = await verifyLocalCaptchaChallenge(challenge.challengeToken, solution, {
      request: req,
      expectedAction: 'login',
      interaction: makeHumanInteraction(challenge.targetPct),
    });

    assert.equal(res.valid, false);
    assert.equal(res.code, 'DOWNGRADE_REJECTED');
  } finally {
    if (prevSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = prevSecret;
    if (prevAllow === undefined) delete process.env.CAPTCHA_ALLOW_LOCAL_FALLBACK;
    else process.env.CAPTCHA_ALLOW_LOCAL_FALLBACK = prevAllow;
  }
});

test('SmartCaptcha: Circuit Breaker terbuka mengizinkan fallback lokal yang terverifikasi & anti-replay', async () => {
  const prevSecret = process.env.TURNSTILE_SECRET_KEY;
  try {
    process.env.TURNSTILE_SECRET_KEY = 'test-turnstile-secret';
    await tripTurnstileCircuit();
    assert.equal(await isLocalFallbackAllowed(), true);

    const req = makeRequest('198.51.100.42', 'Mozilla/5.0 Human');
    const challenge = createLocalCaptchaChallenge({
      request: req,
      action: 'evoting_login',
      requiresInteractive: true,
    });
    const solution = solvePowSync(challenge.nonce, challenge.difficulty);

    // Tunggu minimal elapsed time (260ms)
    await new Promise((r) => setTimeout(r, 270));

    // 1. Verifikasi valid pertama kali harus lolos
    const okRes = await verifyLocalCaptchaChallenge(challenge.challengeToken, solution, {
      request: req,
      expectedAction: 'evoting_login',
      honeypot: '',
      interaction: makeHumanInteraction(challenge.targetPct),
    });
    assert.equal(okRes.valid, true);

    // 2. Replay attack dengan token & solusi yang sama harus ditolak
    const replayRes = await verifyLocalCaptchaChallenge(challenge.challengeToken, solution, {
      request: req,
      expectedAction: 'evoting_login',
      honeypot: '',
      interaction: makeHumanInteraction(challenge.targetPct),
    });
    assert.equal(replayRes.valid, false);
    assert.equal(replayRes.code, 'REPLAY_DETECTED');
  } finally {
    if (prevSecret === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = prevSecret;
  }
});

test('SmartCaptcha: menolak honeypot, action mismatch, IP mismatch, dan pola gerak bot', async () => {
  const req = makeRequest('198.51.100.77', 'Mozilla/5.0 DeviceA');
  const challenge = createLocalCaptchaChallenge({
    request: req,
    action: 'ppdb',
    requiresInteractive: true,
  });
  const solution = solvePowSync(challenge.nonce, challenge.difficulty);
  await new Promise((r) => setTimeout(r, 270));

  // Honeypot terisi
  const hpRes = await verifyLocalCaptchaChallenge(challenge.challengeToken, solution, {
    request: req,
    expectedAction: 'ppdb',
    honeypot: 'http://spam-bot.invalid',
    interaction: makeHumanInteraction(challenge.targetPct),
    skipPolicyCheck: true,
  });
  assert.equal(hpRes.valid, false);
  assert.equal(hpRes.code, 'HONEYPOT_TRIGGERED');

  // Action mismatch (token ppdb dipakai di login)
  const actionRes = await verifyLocalCaptchaChallenge(challenge.challengeToken, solution, {
    request: req,
    expectedAction: 'login',
    interaction: makeHumanInteraction(challenge.targetPct),
    skipPolicyCheck: true,
  });
  assert.equal(actionRes.valid, false);
  assert.equal(actionRes.code, 'ACTION_MISMATCH');

  // IP mismatch
  const ipRes = await verifyLocalCaptchaChallenge(challenge.challengeToken, solution, {
    request: makeRequest('203.0.113.99', 'Mozilla/5.0 DeviceA'),
    expectedAction: 'ppdb',
    interaction: makeHumanInteraction(challenge.targetPct),
    skipPolicyCheck: true,
  });
  assert.equal(ipRes.valid, false);
  assert.equal(ipRes.code, 'IP_MISMATCH');

  // Pola gerak bot (variansi kecepatan 0 / konstan)
  const botSliderRes = await verifyLocalCaptchaChallenge(challenge.challengeToken, solution, {
    request: req,
    expectedAction: 'ppdb',
    interaction: {
      mode: 'slider',
      finalPct: challenge.targetPct,
      durationMs: 600,
      sampleCount: 10,
      velocityVariance: 0,
      monotonicRatio: 1,
    },
    skipPolicyCheck: true,
  });
  assert.equal(botSliderRes.valid, false);
  assert.equal(botSliderRes.code, 'INTERACTION_FAILED');
});

test('SmartCaptcha: validasi hostname Turnstile (domain utama, allowlist, preview Vercel, dan phishing)', () => {
  const prevAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const prevAllowed = process.env.CAPTCHA_ALLOWED_HOSTNAMES;
  const prevVercelEnv = process.env.VERCEL_ENV;
  const prevNodeEnv = process.env.NODE_ENV;

  try {
    process.env.NEXT_PUBLIC_APP_URL = 'https://simms.madrasah.sch.id';
    process.env.CAPTCHA_ALLOWED_HOSTNAMES = 'portal.madrasah.sch.id';
    (process.env as Record<string, string | undefined>).NODE_ENV = 'production';
    process.env.VERCEL_ENV = 'production';

    assert.equal(isAllowedTurnstileHostname('simms.madrasah.sch.id'), true);
    assert.equal(isAllowedTurnstileHostname('portal.madrasah.sch.id'), true);
    assert.equal(isAllowedTurnstileHostname('phishing-mirror.evil.com'), false);
    assert.equal(isAllowedTurnstileHostname('simms-preview.vercel.app'), false);

    // Di Preview deployment Vercel, *.vercel.app diizinkan
    process.env.VERCEL_ENV = 'preview';
    assert.equal(isAllowedTurnstileHostname('simms-preview.vercel.app'), true);
  } finally {
    if (prevAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = prevAppUrl;
    if (prevAllowed === undefined) delete process.env.CAPTCHA_ALLOWED_HOSTNAMES;
    else process.env.CAPTCHA_ALLOWED_HOSTNAMES = prevAllowed;
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
    (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
  }
});
