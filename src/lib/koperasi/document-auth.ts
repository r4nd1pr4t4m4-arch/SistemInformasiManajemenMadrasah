import { createClient } from '@supabase/supabase-js';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { verifyTtePassphraseHash } from '@/lib/tte/approval-auth';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';
import type {
  KoperasiSessionUser,
  KoperasiSignatoryOption,
  KoperasiTteApprovalMethod,
} from '@/lib/koperasi/types';

const KOP_TTE_VERIFY_MAX_FAILS = 5;
const KOP_TTE_VERIFY_WINDOW_SECONDS = 15 * 60;
const KOP_TTE_VERIFY_LOCKOUT_MS = 15 * 60 * 1000;

const STAFF_ROLE_LABELS: Record<string, string> = {
  ADMIN_KOPERASI: 'Admin Koperasi',
  KETUA_KOPERASI: 'Ketua Koperasi',
  BENDAHARA_KOPERASI: 'Bendahara Koperasi',
  SEKRETARIS_KOPERASI: 'Sekretaris Koperasi',
  KASIR_KOPERASI: 'Kasir Koperasi',
  PENGELOLA_STOK: 'Pengelola Stok Koperasi',
};

function formatStaffRoleLabel(role?: string | null): string {
  const key = String(role || '').trim().toUpperCase();
  if (!key) return 'Pengurus Koperasi';
  return (
    STAFF_ROLE_LABELS[key] ||
    key
      .replace(/_/g, ' ')
      .toLowerCase()
      .replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

/**
 * Mengecek apakah user pengurus Koperasi sudah memiliki Passphrase TTE di DB-1.
 */
export async function getKoperasiTteAuthCapabilities(userId: string): Promise<{
  hasPassphrase: boolean;
}> {
  if (!userId || !isSupabaseAdminConfigured()) {
    return { hasPassphrase: false };
  }
  try {
    const admin = createSupabaseAdminClient();
    const { data } = await admin
      .from('user_tte_passphrases')
      .select('user_id')
      .eq('user_id', userId)
      .maybeSingle();
    return { hasPassphrase: Boolean(data?.user_id) };
  } catch {
    return { hasPassphrase: false };
  }
}

/**
 * Memverifikasi Passphrase TTE (DB-1) atau Password akun login (Supabase Auth)
 * milik pengurus Koperasi yang sedang login, lengkap dengan rate-limit 5x gagal / 15 menit.
 */
export async function verifyKoperasiTteCredential(params: {
  session: KoperasiSessionUser;
  method: KoperasiTteApprovalMethod;
  credential: string;
}): Promise<{ ok: boolean; error?: string; rateLimited?: boolean; retryAfterSeconds?: number }> {
  const rawCredential = params.credential;
  if (!rawCredential || rawCredential.trim().length === 0) {
    return { ok: false, error: 'Passphrase TTE atau kata sandi akun wajib diisi.' };
  }

  const rateKey = `koperasi_tte_verify:${params.session.userId}`;
  const rateState = await getRateLimitState(rateKey);
  if (rateState.lockedUntil && rateState.lockedUntil > Date.now()) {
    const retryAfterSeconds = Math.max(1, Math.ceil((rateState.lockedUntil - Date.now()) / 1000));
    const waitMin = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    return {
      ok: false,
      rateLimited: true,
      retryAfterSeconds,
      error: `Terlalu banyak percobaan verifikasi TTE yang gagal. Coba lagi dalam ${waitMin} menit.`,
    };
  }

  const recordFailure = async (): Promise<{ rateLimited: boolean; retryAfterSeconds?: number }> => {
    const next = await incrementRateLimit(rateKey, {
      ttlSeconds: KOP_TTE_VERIFY_WINDOW_SECONDS,
      lockoutThreshold: KOP_TTE_VERIFY_MAX_FAILS,
      lockoutDurationMs: KOP_TTE_VERIFY_LOCKOUT_MS,
    });
    if (next.lockedUntil && next.lockedUntil > Date.now()) {
      return {
        rateLimited: true,
        retryAfterSeconds: Math.max(1, Math.ceil((next.lockedUntil - Date.now()) / 1000)),
      };
    }
    return { rateLimited: false };
  };

  if (params.method === 'PASSPHRASE') {
    if (!isSupabaseAdminConfigured()) {
      return {
        ok: false,
        error: 'Database SIMMS belum dikonfigurasi untuk verifikasi Passphrase TTE. Gunakan metode Password Akun.',
      };
    }
    const admin = createSupabaseAdminClient();
    const { data: row } = await admin
      .from('user_tte_passphrases')
      .select('passphrase_hash, passphrase_salt')
      .eq('user_id', params.session.userId)
      .maybeSingle();

    if (!row?.passphrase_hash || !row?.passphrase_salt) {
      return {
        ok: false,
        error:
          'Anda belum mengatur Passphrase TTE di SIMMS. Silakan pilih metode Password Akun untuk verifikasi.',
      };
    }

    const valid = await verifyTtePassphraseHash(
      rawCredential,
      String(row.passphrase_hash),
      String(row.passphrase_salt)
    );
    if (!valid) {
      const fail = await recordFailure();
      return {
        ok: false,
        rateLimited: fail.rateLimited,
        retryAfterSeconds: fail.retryAfterSeconds,
        error: 'Passphrase TTE tidak cocok.',
      };
    }

    await clearRateLimit(rateKey);
    return { ok: true };
  }

  // Metode PASSWORD: verifikasi melalui Supabase Auth menggunakan email akun login
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const email = params.session.email?.trim();

  if (!supabaseUrl || !supabaseAnonKey || !email) {
    return {
      ok: false,
      error: 'Konfigurasi autentikasi atau email akun tidak tersedia untuk verifikasi password.',
    };
  }

  const verifyClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInErr } = await verifyClient.auth.signInWithPassword({
    email,
    password: rawCredential,
  });

  if (signInErr) {
    const fail = await recordFailure();
    return {
      ok: false,
      rateLimited: fail.rateLimited,
      retryAfterSeconds: fail.retryAfterSeconds,
      error: 'Kata sandi akun tidak cocok.',
    };
  }

  await clearRateLimit(rateKey);
  return { ok: true };
}

/**
 * Mengambil daftar pilihan penandatangan TTE dari Pengurus Koperasi (DB-5)
 * dan Pejabat SIMMS (DB-1: Kepala Lembaga & GTK dengan tugas tambahan/pejabat).
 */
export async function fetchKoperasiSignatoryOptions(
  currentSession?: KoperasiSessionUser | null
): Promise<KoperasiSignatoryOption[]> {
  const options: KoperasiSignatoryOption[] = [];
  const seen = new Set<string>();

  const pushOption = (opt: KoperasiSignatoryOption) => {
    const cleanName = opt.name.trim();
    const cleanTitle = opt.title.trim();
    if (!cleanName || !cleanTitle) return;
    const dedupeKey = `${cleanName.toLowerCase()}|${cleanTitle.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    options.push({
      ...opt,
      name: cleanName,
      title: cleanTitle,
      nip: opt.nip ? opt.nip.trim() : null,
    });
  };

  // 1. Pengurus Koperasi aktif dari DB-5
  try {
    const db5 = createKoperasiSupabaseAdminClient();
    const { data: staffRows } = await db5
      .from('koperasi_members')
      .select('id, user_id, full_name, staff_role, class_or_position, status')
      .not('staff_role', 'is', null)
      .eq('status', 'Aktif')
      .is('deleted_at', null)
      .order('full_name', { ascending: true });

    for (const row of staffRows || []) {
      pushOption({
        id: `kop:${String(row.id)}`,
        name: String(row.full_name || ''),
        title: formatStaffRoleLabel(row.staff_role ? String(row.staff_role) : null),
        nip: null,
        source: 'KOPERASI',
      });
    }
  } catch {
    // Fallback aman bila query DB-5 gagal
  }

  // Pastikan pengurus yang sedang login selalu tersedia di daftar
  if (currentSession?.fullName) {
    pushOption({
      id: `kop:self:${currentSession.memberId}`,
      name: currentSession.fullName,
      title: formatStaffRoleLabel(currentSession.staffRole),
      nip: null,
      source: 'KOPERASI',
    });
  }

  // 2. Pejabat SIMMS dari DB-1 (Kepala Lembaga & Pejabat dengan Tugas Tambahan)
  if (isSupabaseAdminConfigured()) {
    try {
      const db1 = createSupabaseAdminClient();
      const [{ data: inst }, { data: duties }] = await Promise.all([
        db1
          .from('institution_settings')
          .select('headmaster_name, head_title_label')
          .limit(1)
          .maybeSingle(),
        db1
          .from('teacher_additional_duties')
          .select('teacher_id, duty_name, duty_code, is_active, teacher:teachers_staff(id, full_name, nip, is_active)')
          .eq('is_active', true),
      ]);

      if (inst?.headmaster_name) {
        pushOption({
          id: 'simms:headmaster',
          name: String(inst.headmaster_name),
          title: String(inst.head_title_label || 'Kepala Madrasah'),
          nip: null,
          source: 'SIMMS',
        });
      }

      for (const d of duties || []) {
        const teacher = Array.isArray(d.teacher) ? d.teacher[0] : d.teacher;
        if (!teacher || teacher.is_active === false || !teacher.full_name) continue;
        pushOption({
          id: `simms:duty:${String(teacher.id)}:${String(d.duty_code || d.duty_name || '')}`,
          name: String(teacher.full_name),
          title: String(d.duty_name || d.duty_code || 'Pejabat Lembaga'),
          nip: teacher.nip ? String(teacher.nip) : null,
          source: 'SIMMS',
        });
      }
    } catch {
      // Fallback aman bila DB-1 tidak tersedia
    }
  }

  return options;
}
