import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { REGISTER_VERIFIED_COOKIE, verifySignedActionToken } from '@/lib/auth/otp-token';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getRequestClientIp } from '@/lib/security/captcha-server';
import { getRateLimitState, incrementRateLimit } from '@/lib/security/rate-limit';
import { sanitizeApiError } from '@/lib/security/api-error';

const ConfirmRegisterSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, 'Nama lengkap minimal 2 karakter.')
    .max(120, 'Nama lengkap maksimal 120 karakter.'),
  email: z.string().trim().max(254, 'Alamat email terlalu panjang.').email('Format alamat email tidak valid.'),
  password: z
    .string()
    .min(8, 'Kata sandi minimal 8 karakter.')
    .max(128, 'Kata sandi maksimal 128 karakter.'),
});

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Layanan database belum siap.' }, { status: 503 });
  }

  try {
    const clientIp = getRequestClientIp(request) || 'unknown';
    const ipRateKey = `auth:reg:confirm:ip:${clientIp}`;
    const currentLimit = await getRateLimitState(ipRateKey);
    if (currentLimit.lockedUntil && currentLimit.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((currentLimit.lockedUntil - Date.now()) / 1000));
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan pendaftaran. Silakan tunggu beberapa menit.' },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Format payload JSON tidak valid.' }, { status: 400 });
    }
    const parsed = ConfirmRegisterSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Data pendaftaran tidak valid.' },
        { status: 400 }
      );
    }

    const nextLimit = await incrementRateLimit(ipRateKey, {
      ttlSeconds: 300,
      lockoutThreshold: 10,
      lockoutDurationMs: 300_000,
    });
    if (nextLimit.lockedUntil && nextLimit.lockedUntil > Date.now()) {
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan pendaftaran. Silakan tunggu beberapa menit.' },
        { status: 429, headers: { 'Retry-After': '300' } }
      );
    }

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const fullName = parsed.data.fullName.trim();

    const policy = validatePasswordStrength(parsed.data.password, fullName);
    if (!policy.isValid) {
      return NextResponse.json(
        { error: `Kata sandi belum memenuhi syarat: ${policy.errors[0]}` },
        { status: 400 }
      );
    }

    const cookieStore = await cookies();
    const verifiedCookie = cookieStore.get(REGISTER_VERIFIED_COOKIE)?.value;
    if (!verifiedCookie) {
      return NextResponse.json(
        { error: 'Alamat email belum diverifikasi dengan kode OTP.' },
        { status: 400 }
      );
    }

    const check = await verifySignedActionToken(
      verifiedCookie,
      normalizedEmail,
      'register_verified'
    );
    if (!check.valid) {
      return NextResponse.json(
        { error: 'Verifikasi email tidak valid atau sudah kedaluwarsa. Silakan ulangi OTP.' },
        { status: 400 }
      );
    }

    const admin = createSupabaseAdminClient();

    // Cek apakah email ini sudah ada di profiles (misal: akun yang sebelumnya DITOLAK biasa dan sedang daftar ulang)
    const { data: existingProfile } = await admin
      .from('profiles')
      .select('id, account_status, is_active')
      .ilike('email', normalizedEmail.replace(/[\\%_]/g, '\\$&'))
      .maybeSingle();

    if (existingProfile) {
      const rawStatus =
        existingProfile.account_status || (existingProfile.is_active ? 'AKTIF' : 'NONAKTIF');

      if (rawStatus === 'DITOLAK_PERMANEN') {
        return NextResponse.json(
          {
            error:
              'Pendaftaran dengan alamat email ini telah ditolak secara permanen oleh Admin dan tidak dapat didaftarkan kembali.',
          },
          { status: 403 }
        );
      }

      if (rawStatus !== 'DITOLAK') {
        return NextResponse.json(
          { error: 'Alamat email tersebut sudah terdaftar pada akun lain.' },
          { status: 409 }
        );
      }

      // Pengguna berstatus DITOLAK (biasa) mendaftar ulang: perbarui password & nama di Auth, lalu kembalikan ke PENDING
      const { error: updateAuthErr } = await admin.auth.admin.updateUserById(existingProfile.id, {
        email: normalizedEmail,
        password: parsed.data.password,
        email_confirm: true,
        user_metadata: { full_name: fullName },
      });

      if (updateAuthErr) {
        return NextResponse.json(
          { error: sanitizeApiError(updateAuthErr, 'Gagal memperbarui kredensial pendaftaran ulang.') },
          { status: 400 }
        );
      }

      const { error: reRegProfileErr } = await admin
        .from('profiles')
        .update({
          full_name: fullName,
          is_active: false,
          account_status: 'PENDING',
          rejection_reason: null,
          reviewed_at: null,
          reviewed_by: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', existingProfile.id);

      if (reRegProfileErr) {
        return NextResponse.json(
          { error: sanitizeApiError(reRegProfileErr, 'Gagal memperbarui status profil pendaftaran ulang.') },
          { status: 500 }
        );
      }

      const reRegResponse = NextResponse.json({
        ok: true,
        message:
          'Pendaftaran ulang berhasil! Data akun Anda telah diperbarui dan statusnya kembali menjadi Menunggu Persetujuan Admin.',
      });
      reRegResponse.cookies.delete(REGISTER_VERIFIED_COOKIE);
      return reRegResponse;
    }

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: normalizedEmail,
      password: parsed.data.password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });

    if (createErr || !created.user) {
      return NextResponse.json(
        { error: sanitizeApiError(createErr, 'Gagal membuat akun pengguna.') },
        { status: 400 }
      );
    }

    // Pastikan status awal akun belum aktif (PENDING) menunggu persetujuan Admin
    const { error: profileUpdateErr } = await admin
      .from('profiles')
      .update({
        full_name: fullName,
        is_active: false,
        account_status: 'PENDING',
      })
      .eq('id', created.user.id);

    if (profileUpdateErr) {
      return NextResponse.json(
        { error: sanitizeApiError(profileUpdateErr, 'Gagal menyimpan status profil akun baru.') },
        { status: 500 }
      );
    }

    const response = NextResponse.json({
      ok: true,
      message:
        'Pendaftaran akun berhasil! Email Anda telah terverifikasi. Akun saat ini berstatus menunggu persetujuan Admin dan Anda akan menerima email notifikasi setelah disetujui atau ditolak.',
    });

    response.cookies.delete(REGISTER_VERIFIED_COOKIE);
    return response;
  } catch (err) {
    return NextResponse.json(
      { error: sanitizeApiError(err, 'Gagal menyelesaikan pendaftaran akun.') },
      { status: 500 }
    );
  }
}
