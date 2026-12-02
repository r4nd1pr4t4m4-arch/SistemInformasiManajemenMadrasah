import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type CbtKeyDiagnostic =
  | { ok: true; keyKind: 'sb_secret' | 'service_role_jwt' | 'unknown' }
  | { ok: false; reason: 'missing' | 'publishable_or_anon_key'; message: string };

/**
 * Memeriksa apakah CBT_SUPABASE_SERVICE_ROLE_KEY valid (bukan publishable/anon key).
 * Semua tabel di DB-3 CBT mengaktifkan RLS tanpa policy publik (zero public access).
 */
export function diagnoseCbtSupabaseKey(): CbtKeyDiagnostic {
  const url = process.env.CBT_SUPABASE_URL?.trim();
  const key = process.env.CBT_SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !key) {
    return {
      ok: false,
      reason: 'missing',
      message:
        'CBT_SUPABASE_URL atau CBT_SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di .env.local.',
    };
  }

  if (key.startsWith('sb_publishable_')) {
    return {
      ok: false,
      reason: 'publishable_or_anon_key',
      message:
        'CBT_SUPABASE_SERVICE_ROLE_KEY terisi Publishable Key (sb_publishable_...). Ganti dengan Secret Key (sb_secret_...) atau legacy service_role key dari Supabase Dashboard → Project Settings → API Keys.',
    };
  }

  if (key.startsWith('sb_secret_')) {
    return { ok: true, keyKind: 'sb_secret' };
  }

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
            'CBT_SUPABASE_SERVICE_ROLE_KEY terisi Anon Key (role: anon). Ganti dengan Secret Key (sb_secret_...) atau legacy service_role key.',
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

export function isCbtSupabaseConfigured(): boolean {
  return diagnoseCbtSupabaseKey().ok;
}

/**
 * Service-role Supabase client khusus untuk Database CBT (DB-3).
 * Hanya boleh dipanggil dari Server Components, Server Actions, atau Route Handlers.
 */
export function createCbtSupabaseAdminClient(): SupabaseClient {
  const diag = diagnoseCbtSupabaseKey();
  if (!diag.ok) {
    throw new Error(diag.message);
  }

  const url = process.env.CBT_SUPABASE_URL!.trim();
  const serviceRoleKey = process.env.CBT_SUPABASE_SERVICE_ROLE_KEY!.trim();

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
