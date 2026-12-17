import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type LayananKeyDiagnostic =
  | { ok: true; keyKind: 'sb_secret' | 'service_role_jwt' | 'unknown' }
  | { ok: false; reason: 'missing' | 'publishable_or_anon_key'; message: string };

/**
 * Memeriksa apakah LAYANAN_SUPABASE_SERVICE_ROLE_KEY valid (bukan publishable/anon key).
 * Semua tabel di DB-6 Layanan Publik (Buku Tamu & Pengumuman Kelulusan) mengaktifkan RLS
 * tanpa policy publik (zero public access).
 */
export function diagnoseLayananSupabaseKey(): LayananKeyDiagnostic {
  const url = process.env.LAYANAN_SUPABASE_URL?.trim();
  const key = process.env.LAYANAN_SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!url || !key) {
    return {
      ok: false,
      reason: 'missing',
      message:
        'LAYANAN_SUPABASE_URL atau LAYANAN_SUPABASE_SERVICE_ROLE_KEY belum dikonfigurasi di .env.local.',
    };
  }

  if (key.startsWith('sb_publishable_')) {
    return {
      ok: false,
      reason: 'publishable_or_anon_key',
      message:
        'LAYANAN_SUPABASE_SERVICE_ROLE_KEY terisi Publishable Key (sb_publishable_...). Ganti dengan Secret Key (sb_secret_...) atau legacy service_role key.',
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
            'LAYANAN_SUPABASE_SERVICE_ROLE_KEY terisi Anon Key (role: anon). Ganti dengan Secret Key (sb_secret_...) atau legacy service_role key.',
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

export function isLayananSupabaseConfigured(): boolean {
  return diagnoseLayananSupabaseKey().ok;
}

/**
 * Service-role Supabase client khusus untuk DB-6 Layanan Publik (Buku Tamu & Kelulusan).
 * Hanya boleh dipanggil dari Server Components, Server Actions, atau Route Handlers.
 */
export function createLayananSupabaseAdminClient(): SupabaseClient {
  const diag = diagnoseLayananSupabaseKey();
  if (!diag.ok) {
    throw new Error(diag.message);
  }

  const url = process.env.LAYANAN_SUPABASE_URL!.trim();
  const serviceRoleKey = process.env.LAYANAN_SUPABASE_SERVICE_ROLE_KEY!.trim();

  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function resolveLayananDbError(
  error: { code?: string | null; message?: string | null } | null | undefined,
  fallbackMessage: string
): { status: number; message: string } {
  const code = String(error?.code || '');
  const msg = String(error?.message || '').toLowerCase();

  if (code === '42501' || msg.includes('permission denied')) {
    return {
      status: 503,
      message:
        'Izin akses tabel DB-6 Layanan Publik untuk service_role belum aktif (42501). Jalankan migrasi supabase-layanan/migrations/0001_layanan_init.sql.',
    };
  }

  if (code === '42P01' || msg.includes('does not exist')) {
    return {
      status: 503,
      message:
        'Skema tabel DB-6 Layanan Publik belum diinisialisasi. Jalankan supabase-layanan/migrations/0001_layanan_init.sql di SQL Editor Supabase DB-6.',
    };
  }

  if (code === '23505') {
    return {
      status: 409,
      message: 'Data duplikat terdeteksi pada database layanan.',
    };
  }

  return { status: 500, message: fallbackMessage };
}
