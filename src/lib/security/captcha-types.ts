export type CaptchaAction =
  | 'login'
  | 'register_otp'
  | 'reset_otp'
  | 'evoting_login'
  | 'cbt_login'
  | 'survey_parent_verify'
  | 'ppdb'
  | 'inquiry'
  | 'verifikasi'
  | 'persuratan'
  | 'alumni'
  | 'alumni_doc_verify'
  | 'buku_tamu'
  | 'kelulusan'
  | 'general';

export const VALID_CAPTCHA_ACTIONS: readonly CaptchaAction[] = [
  'login',
  'register_otp',
  'reset_otp',
  'evoting_login',
  'cbt_login',
  'survey_parent_verify',
  'ppdb',
  'inquiry',
  'verifikasi',
  'persuratan',
  'alumni',
  'alumni_doc_verify',
  'buku_tamu',
  'kelulusan',
  'general',
] as const;

export function normalizeCaptchaAction(raw: string | null | undefined): CaptchaAction {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase();
  if ((VALID_CAPTCHA_ACTIONS as readonly string[]).includes(cleaned)) {
    return cleaned as CaptchaAction;
  }
  return 'general';
}

export interface LocalCaptchaInteraction {
  mode: 'slider' | 'keyboard';
  /** Posisi akhir slider (0-100) */
  finalPct: number;
  /** Durasi total interaksi manusia (ms) */
  durationMs: number;
  /** Jumlah sampel pointer/langkah keyboard yang terekam */
  sampleCount: number;
  /** Variansi kecepatan gerak (manusia tidak pernah konstan absolut) */
  velocityVariance: number;
  /** Rasio gerakan searah menuju target (0..1) */
  monotonicRatio: number;
}

export interface LocalCaptchaChallenge {
  challengeToken: string;
  nonce: string;
  difficulty: number;
  action: CaptchaAction;
  requiresInteractive: boolean;
  targetPct: number;
  tolerancePct: number;
  minDurationMs: number;
  expiresAt: number;
}

export type CaptchaUiStatus =
  | 'idle'
  | 'verifying'
  | 'verified'
  | 'interactive'
  | 'fallback'
  | 'error'
  | 'bypassed';

export type CaptchaPayload =
  | {
      provider: 'bypass';
      action?: CaptchaAction;
    }
  | {
      provider: 'turnstile';
      token: string;
      action?: CaptchaAction;
    }
  | {
      provider: 'local';
      challengeToken: string;
      solution: string;
      action?: CaptchaAction;
      honeypot?: string;
      dwellMs?: number;
      interaction?: LocalCaptchaInteraction;
    };
