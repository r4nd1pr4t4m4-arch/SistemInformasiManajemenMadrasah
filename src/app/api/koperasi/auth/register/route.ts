import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  createKoperasiSupabaseAdminClient,
  isKoperasiSupabaseConfigured,
} from '@/lib/supabase/koperasi-admin';

const RegisterSchema = z.object({
  email: z.string().trim().email('Email tidak valid.').max(160),
  otpId: z.string().uuid('Verifikasi OTP email diperlukan terlebih dahulu.'),
  fullName: z.string().trim().min(3, 'Nama lengkap minimal 3 karakter.').max(120),
  phone: z.string().trim().min(9, 'Nomor HP minimal 9 digit.').max(25),
  password: z
    .string()
    .min(10, 'Kata sandi minimal 10 karakter.')
    .max(128)
    .regex(/[A-Z]/, 'Kata sandi harus mengandung huruf besar.')
    .regex(/[a-z]/, 'Kata sandi harus mengandung huruf kecil.')
    .regex(/[0-9]/, 'Kata sandi harus mengandung angka.')
    .regex(/[^A-Za-z0-9]/, 'Kata sandi harus mengandung karakter khusus.'),
});

function jsonNoStore(body: unknown, init?: { status?: number }) {
  const res = NextResponse.json(body, init);
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

export async function POST(request: Request) {
  if (!isKoperasiSupabaseConfigured() || !isSupabaseAdminConfigured()) {
    return jsonNoStore({ error: 'Layanan pendaftaran belum dikonfigurasi.' }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonNoStore({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const parsed = RegisterSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message || 'Data pendaftaran tidak valid.' },
      { status: 400 }
    );
  }

  const email = parsed.data.email.toLowerCase();
  const db5 = createKoperasiSupabaseAdminClient();
  const db1 = createSupabaseAdminClient();

  // 1. Pastikan OTP telah terverifikasi dalam 30 menit terakhir
  const { data: otpRow } = await db5
    .from('koperasi_registration_otps')
    .select('id, email, verified_at')
    .eq('id', parsed.data.otpId)
    .eq('email', email)
    .maybeSingle();

  if (
    !otpRow ||
    !otpRow.verified_at ||
    Date.now() - new Date(otpRow.verified_at).getTime() > 30 * 60 * 1000
  ) {
    return jsonNoStore(
      { error: 'Sesi verifikasi OTP tidak valid atau kedaluwarsa. Silakan verifikasi ulang email.' },
      { status: 400 }
    );
  }

  // 2. Buat akun baru di DB-1 (Supabase Auth + profiles role UMUM status PENDING)
  const { data: authCreated, error: authErr } = await db1.auth.admin.createUser({
    email,
    password: parsed.data.password,
    email_confirm: true,
    user_metadata: {
      full_name: parsed.data.fullName,
      source: 'koperasi_public_register',
    },
  });

  if (authErr || !authCreated?.user) {
    console.error('[koperasi/auth/register] createUser error:', authErr?.message);
    const isDuplicate =
      authErr?.message?.toLowerCase().includes('already') ||
      authErr?.message?.toLowerCase().includes('registered') ||
      authErr?.message?.toLowerCase().includes('exists');
    return jsonNoStore(
      {
        error: isDuplicate
          ? 'Email sudah terdaftar. Silakan langsung masuk melalui halaman login.'
          : 'Gagal membuat akun pendaftaran. Silakan periksa data Anda dan coba lagi.',
      },
      { status: isDuplicate ? 409 : 400 }
    );
  }

  const userId = authCreated.user.id;

  const { error: profErr } = await db1.from('profiles').upsert(
    {
      id: userId,
      email,
      full_name: parsed.data.fullName,
      phone: parsed.data.phone,
      primary_role: 'UMUM',
      is_active: false,
      account_status: 'PENDING',
    },
    { onConflict: 'id' }
  );

  if (profErr) {
    await db1.auth.admin.deleteUser(userId).catch(() => {});
    return jsonNoStore({ error: 'Gagal menyimpan profil akun di database utama.' }, { status: 500 });
  }

  // 3. Buat record keanggotaan Koperasi di DB-5 dengan status Pending (menunggu persetujuan Admin Koperasi)
  const memberCode = `KOP-${new Date().getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const { error: memberErr } = await db5.from('koperasi_members').insert({
    member_code: memberCode,
    user_id: userId,
    simms_primary_role: 'UMUM',
    member_category: 'Masyarakat',
    status: 'Pending',
    access_override: 'DEFAULT',
    full_name: parsed.data.fullName,
    email,
    phone: parsed.data.phone,
    class_or_position: '-',
    avatar_source: 'KOPERASI_R2',
  });

  if (memberErr) {
    // Rollback bersih DB-1 (profiles + auth user)
    await db1.from('profiles').delete().eq('id', userId);
    await db1.auth.admin.deleteUser(userId).catch(() => {});
    return jsonNoStore({ error: 'Gagal mendaftarkan keanggotaan Koperasi.' }, { status: 500 });
  }

  // Hapus OTP agar single-use
  await db5.from('koperasi_registration_otps').delete().eq('id', otpRow.id);

  return jsonNoStore({
    ok: true,
    status: 'Pending',
    memberCode,
    message:
      'Pendaftaran berhasil! Akun Anda berstatus Pending dan menunggu persetujuan & aktivasi dari Admin Koperasi.',
  });
}
