import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type SurveyKeyDiagnostic =
  | { ok: true; keyKind: 'sb_secret' | 'service_role_jwt' | 'unknown' }
  | { ok: false; reason: 'missing' | 'publishable_or_anon_key'; message: string };

/**
 * Memeriksa apakah SURVEY_SUPABASE_SERVICE_ROLE_KEY valid (bukan publishable/anon key).
 * Kunci publishable (sb_publishable_...) atau JWT ber-role "anon" akan selalu ditolak RLS
 * dengan kode 42501 karena semua tabel DB Survei menerapkan zero-public-policy RLS.
 */
export function diagnoseSurveySupabaseKey(): SurveyKeyDiagnostic {
  const url = process.env.SURVEY_SUPABASE_URL?.trim();
  const key = process.env.SURVEY_SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !key) {
    return {
      ok: false,
      reason: 'missing',
      message:
        'SURVEY_SUPABASE_URL atau SURVEY_SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di .env.local.',
    };
  }

  if (key.startsWith('sb_publishable_')) {
    return {
      ok: false,
      reason: 'publishable_or_anon_key',
      message:
        'SURVEY_SUPABASE_SERVICE_ROLE_KEY terisi Publishable Key (sb_publishable_...). Ganti dengan Secret Key (sb_secret_...) atau legacy service_role key dari Supabase Dashboard → Project Settings → API Keys, lalu restart server Next.js.',
    };
  }

  if (key.startsWith('sb_secret_')) {
    return { ok: true, keyKind: 'sb_secret' };
  }

  // Cek jika format JWT legacy Supabase
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(
        Buffer.from(parts[1], 'base64url').toString('utf8')
      ) as { role?: string };
      if (payload.role === 'anon') {
        return {
          ok: false,
          reason: 'publishable_or_anon_key',
          message:
            'SURVEY_SUPABASE_SERVICE_ROLE_KEY terisi Anon Key (role: anon). Ganti dengan Secret Key (sb_secret_...) atau legacy service_role key (role: service_role), lalu restart server Next.js.',
        };
      }
      if (payload.role === 'service_role') {
        return { ok: true, keyKind: 'service_role_jwt' };
      }
    } catch {
      // Abaikan jika bukan JWT base64url standar
    }
  }

  return { ok: true, keyKind: 'unknown' };
}

/**
 * Mengecek apakah kredensial Supabase Survei (DB-2) telah dikonfigurasi secara valid.
 * Kredensial ini bersifat server-only (tanpa prefix NEXT_PUBLIC_).
 */
export function isSurveySupabaseConfigured(): boolean {
  return diagnoseSurveySupabaseKey().ok;
}

/**
 * Mengambil secret pepper untuk HMAC token anonimitas responden.
 * Minimal 16 karakter pada environment production.
 */
export function getSurveyAnonymityPepper(): string {
  const pepper = process.env.SURVEY_ANONYMITY_PEPPER?.trim();
  if (!pepper || pepper.length < 16) {
    throw new Error(
      'SURVEY_ANONYMITY_PEPPER belum dikonfigurasi (minimal 16 karakter) di .env.local'
    );
  }
  return pepper;
}

/**
 * Service-role Supabase client khusus untuk Database Survei Evaluasi (DB-2).
 * Hanya boleh dipanggil dari Server Components, Server Actions, atau API Route Handlers.
 * Semua tabel di DB-2 mengaktifkan RLS tanpa policy publik (zero public access).
 */
export function createSurveySupabaseAdminClient(): SupabaseClient {
  const diag = diagnoseSurveySupabaseKey();
  if (!diag.ok) {
    throw new Error(diag.message);
  }

  const url = process.env.SURVEY_SUPABASE_URL!.trim();
  const serviceRoleKey = process.env.SURVEY_SUPABASE_SERVICE_ROLE_KEY!.trim();

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
