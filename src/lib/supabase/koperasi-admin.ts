import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type KoperasiKeyDiagnostic =
  | { ok: true; keyKind: 'sb_secret' | 'service_role_jwt' | 'unknown' }
  | { ok: false; reason: 'missing' | 'publishable_or_anon_key'; message: string };

/**
 * Memeriksa apakah KOPERASI_SUPABASE_SERVICE_ROLE_KEY valid (bukan publishable/anon key).
 * Semua tabel di DB-5 Koperasi mengaktifkan RLS tanpa policy publik (zero public access).
 */
export function diagnoseKoperasiSupabaseKey(): KoperasiKeyDiagnostic {
  const url = process.env.KOPERASI_SUPABASE_URL?.trim();
  const key = process.env.KOPERASI_SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !key) {
    return {
      ok: false,
      reason: 'missing',
      message:
        'KOPERASI_SUPABASE_URL atau KOPERASI_SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di .env.local.',
    };
  }

  if (key.startsWith('sb_publishable_')) {
    return {
      ok: false,
      reason: 'publishable_or_anon_key',
      message:
        'KOPERASI_SUPABASE_SERVICE_ROLE_KEY terisi Publishable Key (sb_publishable_...). Ganti dengan Secret Key (sb_secret_...) atau legacy service_role key.',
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
            'KOPERASI_SUPABASE_SERVICE_ROLE_KEY terisi Anon Key (role: anon). Ganti dengan Secret Key (sb_secret_...) atau legacy service_role key.',
        };
      }
      if (payload.role === 'service_role') {
        return { ok: true, keyKind: 'service_role_jwt' };
      }
    } catch {
      // Abaikan jika bukan JWT standar
    }
  }

  return { ok: true, keyKind: 'unknown' };
}

export function isKoperasiSupabaseConfigured(): boolean {
  return diagnoseKoperasiSupabaseKey().ok;
}

/**
 * Service-role Supabase client khusus untuk Database Koperasi (DB-5).
 * Hanya boleh dipanggil dari Server Components, Server Actions, atau Route Handlers.
 */
export function createKoperasiSupabaseAdminClient(): SupabaseClient {
  const diag = diagnoseKoperasiSupabaseKey();
  if (!diag.ok) {
    throw new Error(diag.message);
  }

  const url = process.env.KOPERASI_SUPABASE_URL!.trim();
  const serviceRoleKey = process.env.KOPERASI_SUPABASE_SERVICE_ROLE_KEY!.trim();

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Menerjemahkan error PostgreSQL/PostgREST umum pada DB-5 Koperasi menjadi pesan diagnosa aman.
 */
export function resolveKoperasiDbError(
  error: { code?: string | null; message?: string | null } | null | undefined,
  fallbackMessage: string
): { status: number; message: string } {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();

  if (code === '42501' || msg.includes('permission denied')) {
    return {
      status: 503,
      message:
        'Izin akses tabel DB-5 Koperasi untuk service_role belum aktif (42501). Jalankan migrasi supabase/koperasi/001_init_koperasi.sql di SQL Editor Supabase Koperasi.',
    };
  }

  if (code === '42P01' || msg.includes('does not exist')) {
    return {
      status: 503,
      message:
        'Skema tabel DB-5 Koperasi belum diinisialisasi. Jalankan supabase/koperasi/001_init_koperasi.sql di SQL Editor Supabase Koperasi.',
    };
  }

  return { status: 500, message: fallbackMessage };
}
