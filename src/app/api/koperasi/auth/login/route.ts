import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import {
  createKoperasiSupabaseAdminClient,
  isKoperasiSupabaseConfigured,
  resolveKoperasiDbError,
} from '@/lib/supabase/koperasi-admin';
import { isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { evaluateKoperasiLoginAccess } from '@/lib/koperasi/rbac';
import { fetchDb1ProfileSnapshot, syncKoperasiMemberFromDb1 } from '@/lib/koperasi/profile-sync';
import { setKoperasiSessionCookie } from '@/lib/koperasi/session';
import { isGmailSmtpConfigured, sendInstitutionalEmail } from '@/lib/email/mailer';

const LoginSchema = z.object({
  email: z.string().trim().email('Format email tidak valid.').max(160),
  password: z.string().min(1, 'Kata sandi wajib diisi.').max(128),
});

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

export async function POST(request: Request) {
  if (!isKoperasiSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return NextResponse.json(
      { error: 'Konfigurasi Database Utama atau Database Koperasi (DB-5) belum lengkap.' },
      { status: 503 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Input login tidak valid.' },
      { status: 400 }
    );
  }

  const email = parsed.data.email.toLowerCase();
  const password = parsed.data.password;

  const db5 = createKoperasiSupabaseAdminClient();
  const config = await getKoperasiConfig();

  // 1. Cek proteksi brute-force
  const { data: attemptRow } = await db5
    .from('koperasi_login_attempts')
    .select('failed_count, locked_until')
    .eq('email', email)
    .maybeSingle();

  if (attemptRow?.locked_until && new Date(attemptRow.locked_until).getTime() > Date.now()) {
    const remainingMin = Math.ceil(
      (new Date(attemptRow.locked_until).getTime() - Date.now()) / 60000
    );
    return NextResponse.json(
      {
        error: `Akun sementara dikunci karena terlalu banyak percobaan gagal. Coba lagi dalam ${remainingMin} menit.`,
      },
      { status: 429 }
    );
  }

  // 2. Verifikasi kredensial ke Supabase Auth DB-1 (klien non-persisten agar sesi Portal tidak terganggu)
  const db1Url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const db1Anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!db1Url || !db1Anon) {
    return NextResponse.json({ error: 'Konfigurasi Auth DB-1 tidak lengkap.' }, { status: 503 });
  }

  const authClient = createClient(db1Url, db1Anon, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: authData, error: authErr } = await authClient.auth.signInWithPassword({
    email,
    password,
  });

  if (authErr || !authData.user) {
    const nextFailed = Number(attemptRow?.failed_count || 0) + 1;
    const lockedUntil =
      nextFailed >= MAX_FAILED_ATTEMPTS
        ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString()
        : null;

    await db5.from('koperasi_login_attempts').upsert(
      {
        email,
        failed_count: nextFailed,
        locked_until: lockedUntil,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'email' }
    );

    if (lockedUntil && isGmailSmtpConfigured()) {
      sendInstitutionalEmail({
        senderLabel: config.nama_koperasi,
        to: email,
        subject: `[Keamanan] Akun Login ${config.nama_koperasi} Sementara Dikunci`,
        text: `Terdeteksi ${MAX_FAILED_ATTEMPTS} kali percobaan login gagal pada akun Anda (${email}). Demi keamanan, login dikunci selama ${LOCK_MINUTES} menit.`,
        html: `<p>Halo,</p><p>Terdeteksi <b>${MAX_FAILED_ATTEMPTS} kali percobaan login gagal</b> pada akun <b>${email}</b> di ${config.nama_koperasi}. Demi keamanan, akses login dikunci sementara selama ${LOCK_MINUTES} menit.</p>`,
      }).catch(() => {});
    }

    return NextResponse.json(
      {
        error: lockedUntil
          ? `Terlalu banyak percobaan gagal. Akun dikunci selama ${LOCK_MINUTES} menit.`
          : 'Email atau kata sandi salah.',
      },
      { status: 401 }
    );
  }

  // Reset counter gagal login
  await db5.from('koperasi_login_attempts').delete().eq('email', email);

  try {
    const userId = authData.user.id;
    const snap = await fetchDb1ProfileSnapshot(userId);
    if (!snap) {
      return NextResponse.json({ error: 'Profil akun tidak ditemukan di database utama.' }, { status: 403 });
    }

    // Cek record DB-5 existing
    const { data: existingMember, error: memberErr } = await db5
      .from('koperasi_members')
      .select('id, access_override, staff_role, status, deleted_at')
      .eq('user_id', userId)
      .maybeSingle();

    if (memberErr) {
      const resolved = resolveKoperasiDbError(memberErr, 'Gagal memeriksa data keanggotaan Koperasi.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }

    // Cek apakah akun DB-1 masih Pending (misal pendaftar Masyarakat belum diaktifkan)
    if (!snap.isActive || (snap.accountStatus && snap.accountStatus !== 'AKTIF')) {
      const pendingMsg =
        existingMember?.status === 'Pending' || snap.accountStatus === 'PENDING'
          ? 'Pendaftaran Anda masih menunggu persetujuan & aktivasi dari Admin Koperasi.'
          : 'Akun SIMMS Anda sedang tidak aktif. Hubungi Administrator.';
      return NextResponse.json({ error: pendingMsg }, { status: 403 });
    }

    const access = evaluateKoperasiLoginAccess({
      simmsPrimaryRole: snap.primaryRole,
      simmsRoles: snap.roles,
      globalPolicies: config.global_role_policies,
      memberRecord: existingMember
        ? {
            access_override: existingMember.access_override,
            staff_role: existingMember.staff_role,
            status: existingMember.status,
            deleted_at: existingMember.deleted_at,
          }
        : null,
    });

    if (!access.allowed) {
      return NextResponse.json(
        { error: access.reason || 'Anda tidak memiliki izin akses ke Modul Koperasi.' },
        { status: 403 }
      );
    }

    // Sinkronisasi profil DB-1 → DB-5 (auto-create record anggota jika baru pertama kali masuk)
    const syncedMember = await syncKoperasiMemberFromDb1(userId, { createIfMissing: true });
    if (!syncedMember) {
      return NextResponse.json({ error: 'Gagal menyinkronkan profil anggota Koperasi.' }, { status: 500 });
    }

    const res = NextResponse.json({
      ok: true,
      memberId: syncedMember.id,
      fullName: syncedMember.full_name,
      staffRole: syncedMember.staff_role,
    });

    return setKoperasiSessionCookie(res, { userId, memberId: syncedMember.id });
  } catch (err) {
    console.error('[koperasi/auth/login] error:', err);
    return NextResponse.json({ error: 'Terjadi kesalahan saat memproses login Koperasi.' }, { status: 500 });
  }
}
