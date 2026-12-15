import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { fetchDb1ProfileSnapshot, syncKoperasiMemberFromDb1 } from '@/lib/koperasi/profile-sync';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import {
  deleteKoperasiR2Object,
  isKoperasiR2Configured,
  toKoperasiMediaProxyUrl,
  uploadBufferToKoperasiR2,
} from '@/lib/storage/koperasi-r2';
import {
  KOPERASI_PWD_OTP_COOKIE_NAME,
  createSignedOtpToken,
  generateNumericOtp,
  verifySignedOtpToken,
} from '@/lib/auth/otp-token';
import { validatePasswordStrength } from '@/lib/auth/password-policy';
import {
  formatWibDateTime,
  isGmailSmtpConfigured,
  sendInstitutionalEmail,
} from '@/lib/email/mailer';
import { buildPasswordChangedEmail, buildPasswordOtpEmail } from '@/lib/email/templates';
import {
  clearRateLimit,
  getRateLimitState,
  incrementRateLimit,
} from '@/lib/security/rate-limit';

const PWD_OTP_COOLDOWN_SECONDS = 60;
const PWD_OTP_MAX_PER_WINDOW = 5;
const PWD_OTP_WINDOW_SECONDS = 15 * 60;
const PWD_OTP_LOCKOUT_MS = 15 * 60 * 1000;
const PWD_CHANGE_MAX_FAILS = 5;
const PWD_CHANGE_WINDOW_SECONDS = 15 * 60;
const PWD_CHANGE_LOCKOUT_MS = 15 * 60 * 1000;

const UpdateProfileSchema = z.object({
  full_name: z.string().trim().min(2, 'Nama lengkap minimal 2 karakter.').max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  birth_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal lahir tidak valid (YYYY-MM-DD).')
    .optional()
    .nullable(),
});

const ChangePasswordSchema = z.object({
  action: z.literal('CHANGE_PASSWORD'),
  currentPassword: z.string().min(1, 'Kata sandi saat ini wajib diisi.').max(128),
  otpCode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Kode OTP harus 6 digit angka.'),
  newPassword: z.string().min(8, 'Kata sandi baru minimal 8 karakter.').max(128),
});

function jsonNoStore(body: unknown, init?: { status?: number; headers?: Record<string, string> }) {
  const res = NextResponse.json(body, { status: init?.status, headers: init?.headers });
  res.headers.set('Cache-Control', 'no-store, private');
  return res;
}

function isLockedUntil(iso: string | undefined): boolean {
  if (!iso) return false;
  return new Date(iso).getTime() > Date.now();
}

export async function GET() {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  try {
    // Segarkan sinkronisasi dari DB-1 untuk anggota non-UMUM
    const synced = await syncKoperasiMemberFromDb1(session.userId, { createIfMissing: false });
    const db5 = createKoperasiSupabaseAdminClient();
    const { data: member } = await db5
      .from('koperasi_members')
      .select('*')
      .eq('id', session.memberId)
      .single();

    const m = synced || member;
    if (!m) {
      return jsonNoStore({ error: 'Profil anggota tidak ditemukan.' }, { status: 404 });
    }

    const avatarUrl =
      m.avatar_url && m.avatar_source === 'KOPERASI_R2'
        ? toKoperasiMediaProxyUrl(String(m.avatar_url))
        : m.avatar_url
          ? toPublicMediaProxyUrl(String(m.avatar_url)) || String(m.avatar_url)
          : null;

    const kopCfg = await getKoperasiConfig().catch(() => null);

    return jsonNoStore({
      profile: {
        memberId: m.id,
        memberCode: m.member_code,
        fullName: m.full_name,
        email: m.email,
        phone: m.phone,
        classOrPosition: m.class_or_position,
        birthDate: m.birth_date,
        memberCategory: m.member_category,
        staffRole: m.staff_role,
        status: m.status || 'Aktif',
        simmsPrimaryRole: m.simms_primary_role,
        isUmum: String(m.simms_primary_role || 'UMUM').toUpperCase() === 'UMUM',
        avatarUrl,
        avatarSource: m.avatar_source,
        editLocks: m.edit_locks || {},
        joinedAt: m.joined_at,
      },
      branding: {
        namaKoperasi: kopCfg?.nama_koperasi || 'Koperasi Madrasah',
        logoUrl: kopCfg?.logo_url || '',
        alamat: kopCfg?.alamat || '',
        noWa: kopCfg?.no_wa || '',
        emailKoperasi: kopCfg?.email_koperasi || '',
        jamOperasional: kopCfg?.jam_operasional || '',
      },
    });
  } catch (err) {
    console.error('[koperasi/profile GET] error:', err);
    return jsonNoStore({ error: 'Gagal memuat profil anggota.' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  if (!session.isUmum) {
    return jsonNoStore(
      {
        error:
          'Profil Anda tersinkron otomatis dari Portal Utama SiM-M. Ubah biodata melalui Profil Portal SiM-M.',
      },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = UpdateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message || 'Data profil tidak valid.' },
      { status: 400 }
    );
  }

  try {
    const db5 = createKoperasiSupabaseAdminClient();
    const { data: existing } = await db5
      .from('koperasi_members')
      .select('id, full_name, phone, birth_date, edit_locks')
      .eq('id', session.memberId)
      .single();

    if (!existing) {
      return jsonNoStore({ error: 'Profil tidak ditemukan.' }, { status: 404 });
    }

    const locks: Record<string, string> = { ...(existing.edit_locks || {}) };
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (parsed.data.full_name && parsed.data.full_name !== existing.full_name) {
      if (isLockedUntil(locks.nama_until)) {
        return jsonNoStore(
          {
            error: `Perubahan nama sedang dikunci hingga ${new Date(locks.nama_until).toLocaleDateString('id-ID')}.`,
          },
          { status: 429 }
        );
      }
      patch.full_name = parsed.data.full_name;
      locks.nama_until = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    }

    if (parsed.data.phone !== undefined) {
      patch.phone = parsed.data.phone;
    }

    if (parsed.data.birth_date && parsed.data.birth_date !== existing.birth_date) {
      if (isLockedUntil(locks.lahir_until)) {
        return jsonNoStore(
          {
            error: `Perubahan tanggal lahir sedang dikunci hingga ${new Date(locks.lahir_until).toLocaleDateString('id-ID')}.`,
          },
          { status: 429 }
        );
      }
      patch.birth_date = parsed.data.birth_date;
      locks.lahir_until = new Date(Date.now() + 366 * 24 * 60 * 60 * 1000).toISOString();
    }

    patch.edit_locks = locks;

    const { error: updErr } = await db5
      .from('koperasi_members')
      .update(patch)
      .eq('id', session.memberId);
    if (updErr) {
      return jsonNoStore({ error: 'Gagal menyimpan perubahan profil.' }, { status: 500 });
    }

    // Sinkronkan nama & HP peran UMUM balik ke DB-1
    if (isSupabaseAdminConfigured() && (patch.full_name || patch.phone !== undefined)) {
      const db1 = createSupabaseAdminClient();
      const db1Patch: Record<string, unknown> = {};
      if (patch.full_name) db1Patch.full_name = patch.full_name;
      if (patch.phone !== undefined) db1Patch.phone = patch.phone;
      await db1.from('profiles').update(db1Patch).eq('id', session.userId);
    }

    return jsonNoStore({ ok: true, message: 'Profil berhasil diperbarui.' });
  } catch (err) {
    console.error('[koperasi/profile PATCH] error:', err);
    return jsonNoStore({ error: 'Gagal memperbarui profil.' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) {
    errorResponse.headers.set('Cache-Control', 'no-store, private');
    return errorResponse;
  }

  const contentType = request.headers.get('content-type') || '';

  // Upload foto profil khusus akun UMUM ke R2 Koperasi (cooldown 45 hari)
  if (contentType.includes('multipart/form-data')) {
    if (!session.isUmum) {
      return jsonNoStore(
        { error: 'Foto profil Anda mengikuti avatar Portal Utama SiM-M.' },
        { status: 403 }
      );
    }
    if (!isKoperasiR2Configured()) {
      return jsonNoStore({ error: 'R2 Koperasi belum dikonfigurasi.' }, { status: 503 });
    }

    try {
      const db5 = createKoperasiSupabaseAdminClient();
      const { data: existing } = await db5
        .from('koperasi_members')
        .select('avatar_url, avatar_source, edit_locks')
        .eq('id', session.memberId)
        .single();

      const locks: Record<string, string> = { ...(existing?.edit_locks || {}) };
      if (isLockedUntil(locks.foto_until)) {
        return jsonNoStore(
          {
            error: `Perubahan foto profil sedang dikunci hingga ${new Date(locks.foto_until).toLocaleDateString('id-ID')}.`,
          },
          { status: 429 }
        );
      }

      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return jsonNoStore({ error: 'File foto wajib dipilih.' }, { status: 400 });
      }
      if (file.size <= 0) {
        return jsonNoStore({ error: 'File foto tidak boleh kosong.' }, { status: 400 });
      }
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
        return jsonNoStore({ error: 'Format foto harus JPG, PNG, atau WebP.' }, { status: 400 });
      }
      if (file.size > 5 * 1024 * 1024) {
        return jsonNoStore({ error: 'Ukuran foto maksimal 5 MB.' }, { status: 400 });
      }

      const uploaded = await uploadBufferToKoperasiR2({
        folder: 'koperasi-avatars',
        fileName: file.name,
        contentType: file.type,
        body: Buffer.from(await file.arrayBuffer()),
      });

      if (existing?.avatar_source === 'KOPERASI_R2' && existing.avatar_url) {
        deleteKoperasiR2Object(String(existing.avatar_url)).catch(() => {});
      }

      locks.foto_until = new Date(Date.now() + 45 * 24 * 60 * 60 * 1000).toISOString();
      await db5
        .from('koperasi_members')
        .update({
          avatar_url: uploaded.objectKey,
          avatar_source: 'KOPERASI_R2',
          edit_locks: locks,
          updated_at: new Date().toISOString(),
        })
        .eq('id', session.memberId);

      return jsonNoStore({
        ok: true,
        avatarUrl: uploaded.proxyUrl,
        message: 'Foto profil berhasil diperbarui.',
      });
    } catch (err) {
      console.error('[koperasi/profile upload] error:', err);
      return jsonNoStore({ error: 'Gagal mengunggah foto profil.' }, { status: 500 });
    }
  }

  // Aksi keamanan kata sandi khusus peran UMUM (non-UMUM diarahkan ke Portal Utama)
  if (!session.isUmum) {
    return jsonNoStore(
      {
        error:
          'Perubahan kata sandi akun SiM-M dilakukan terpusat di Portal Utama (/portal/akun/kata-sandi).',
      },
      { status: 403 }
    );
  }

  // Verifikasi ulang peran & status akun langsung dari DB-1 agar tidak bisa bypass via role DB-5 yang basi
  const db1Snap = await fetchDb1ProfileSnapshot(session.userId);
  if (!db1Snap) {
    return jsonNoStore(
      { error: 'Profil akun tidak ditemukan atau layanan autentikasi belum siap.' },
      { status: 503 }
    );
  }
  if (!db1Snap.isActive || db1Snap.accountStatus.toUpperCase() !== 'AKTIF') {
    return jsonNoStore(
      { error: 'Akun Anda sedang tidak aktif. Hubungi Administrator Madrasah.' },
      { status: 403 }
    );
  }
  if (db1Snap.primaryRole.toUpperCase() !== 'UMUM') {
    // Segarkan DB-5 secara non-blocking agar role Koperasi langsung sinkron
    syncKoperasiMemberFromDb1(session.userId, {
      createIfMissing: false,
      preloadedSnapshot: db1Snap,
    }).catch(() => {});
    return jsonNoStore(
      {
        error:
          'Perubahan kata sandi akun SiM-M dilakukan terpusat di Portal Utama (/portal/akun/kata-sandi).',
      },
      { status: 403 }
    );
  }

  const targetEmail = (db1Snap.email || session.email || '').trim().toLowerCase();
  const targetFullName = (db1Snap.fullName || session.fullName || targetEmail).trim();

  if (!targetEmail) {
    return jsonNoStore(
      { error: 'Akun Anda belum memiliki alamat email terdaftar.' },
      { status: 400 }
    );
  }

  const body = await request.json().catch(() => null);
  const action =
    body && typeof body === 'object' && 'action' in body
      ? String((body as { action?: unknown }).action || '')
      : '';

  // 1. Kirim OTP Email untuk verifikasi ganti kata sandi peran UMUM
  if (action === 'SEND_PASSWORD_OTP') {
    if (!isGmailSmtpConfigured()) {
      return jsonNoStore(
        { error: 'Layanan pengiriman email OTP belum aktif. Hubungi Pengurus Koperasi.' },
        { status: 503 }
      );
    }

    const cooldownKey = `kop_pwd_otp_cd:${session.userId}`;
    const windowKey = `kop_pwd_otp_win:${session.userId}`;
    const [cooldownState, windowState] = await Promise.all([
      getRateLimitState(cooldownKey),
      getRateLimitState(windowKey),
    ]);

    if (windowState.lockedUntil && windowState.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((windowState.lockedUntil - Date.now()) / 1000));
      const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
      return jsonNoStore(
        {
          error: `Terlalu banyak permintaan kode OTP. Silakan coba lagi dalam ${waitMin} menit.`,
        },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    if (cooldownState.count > 0) {
      return jsonNoStore(
        {
          error: `Mohon tunggu ${PWD_OTP_COOLDOWN_SECONDS} detik sebelum mengirim ulang kode OTP.`,
        },
        { status: 429, headers: { 'Retry-After': String(PWD_OTP_COOLDOWN_SECONDS) } }
      );
    }

    try {
      const [, nextWindow] = await Promise.all([
        incrementRateLimit(cooldownKey, { ttlSeconds: PWD_OTP_COOLDOWN_SECONDS }),
        incrementRateLimit(windowKey, {
          ttlSeconds: PWD_OTP_WINDOW_SECONDS,
          lockoutThreshold: PWD_OTP_MAX_PER_WINDOW,
          lockoutDurationMs: PWD_OTP_LOCKOUT_MS,
        }),
      ]);

      if (
        nextWindow.lockedUntil &&
        nextWindow.lockedUntil > Date.now() &&
        nextWindow.count > PWD_OTP_MAX_PER_WINDOW
      ) {
        const retryAfter = Math.max(1, Math.ceil((nextWindow.lockedUntil - Date.now()) / 1000));
        return jsonNoStore(
          { error: 'Batas permintaan kode OTP tercapai. Silakan coba lagi nanti.' },
          { status: 429, headers: { 'Retry-After': String(retryAfter) } }
        );
      }

      const kopCfg = await getKoperasiConfig().catch(() => null);
      const koperasiName = kopCfg?.nama_koperasi || 'Koperasi Madrasah';
      const otp = generateNumericOtp();
      const signedToken = createSignedOtpToken(session.userId, otp, 'koperasi_change_password');

      const emailPayload = buildPasswordOtpEmail({
        institutionName: koperasiName,
        institutionAddress: kopCfg?.alamat || null,
        institutionEmail: kopCfg?.email_koperasi || null,
        recipientName: targetFullName,
        recipientEmail: targetEmail,
        otpCode: otp,
        requestedAtWib: formatWibDateTime(),
      });

      try {
        await sendInstitutionalEmail({
          senderLabel: koperasiName,
          to: targetEmail,
          ...emailPayload,
        });
      } catch (smtpErr) {
        await clearRateLimit(cooldownKey);
        throw smtpErr;
      }

      const response = jsonNoStore({
        ok: true,
        message: `Kode OTP 6 digit telah dikirim ke ${targetEmail}. Periksa kotak masuk atau folder spam Anda.`,
      });
      response.cookies.set(KOPERASI_PWD_OTP_COOKIE_NAME, signedToken, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 600,
        path: '/',
      });
      return response;
    } catch (err) {
      console.error('[koperasi/profile SEND_PASSWORD_OTP] error:', err);
      return jsonNoStore(
        { error: 'Gagal mengirim kode OTP ke email Anda. Silakan coba beberapa saat lagi.' },
        { status: 500 }
      );
    }
  }

  if (action !== 'CHANGE_PASSWORD') {
    return jsonNoStore({ error: 'Aksi tidak dikenali.' }, { status: 400 });
  }

  // 2. Ganti Password peran UMUM (dengan verifikasi kata sandi lama + OTP Email + kebijakan kekuatan sandi)
  const parsed = ChangePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return jsonNoStore(
      { error: parsed.error.issues[0]?.message || 'Input ganti kata sandi tidak valid.' },
      { status: 400 }
    );
  }
  if (parsed.data.newPassword === parsed.data.currentPassword) {
    return jsonNoStore(
      { error: 'Kata sandi baru harus berbeda dari kata sandi saat ini.' },
      { status: 400 }
    );
  }

  try {
    const rateKey = `kop_pwd_change_confirm:${session.userId}`;
    const rateState = await getRateLimitState(rateKey);
    if (rateState.lockedUntil && rateState.lockedUntil > Date.now()) {
      const retryAfter = Math.max(1, Math.ceil((rateState.lockedUntil - Date.now()) / 1000));
      const waitMin = Math.max(1, Math.ceil(retryAfter / 60));
      return jsonNoStore(
        {
          error: `Terlalu banyak percobaan verifikasi yang gagal. Silakan coba lagi dalam ${waitMin} menit.`,
        },
        { status: 429, headers: { 'Retry-After': String(retryAfter) } }
      );
    }

    const recordFailure = async () => {
      await incrementRateLimit(rateKey, {
        ttlSeconds: PWD_CHANGE_WINDOW_SECONDS,
        lockoutThreshold: PWD_CHANGE_MAX_FAILS,
        lockoutDurationMs: PWD_CHANGE_LOCKOUT_MS,
      });
    };

    const db1Url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const db1Anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
    if (!db1Url || !db1Anon || !isSupabaseAdminConfigured()) {
      return jsonNoStore({ error: 'Konfigurasi Auth DB-1 tidak lengkap.' }, { status: 503 });
    }

    const verifyClient = createClient(db1Url, db1Anon, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: pwdData, error: signInErr } = await verifyClient.auth.signInWithPassword({
      email: targetEmail,
      password: parsed.data.currentPassword,
    });
    if (signInErr || !pwdData.user || pwdData.user.id !== session.userId) {
      await recordFailure();
      return jsonNoStore({ error: 'Kata sandi saat ini salah.' }, { status: 400 });
    }

    const strengthCheck = validatePasswordStrength(parsed.data.newPassword, targetFullName);
    if (!strengthCheck.isValid) {
      return jsonNoStore(
        { error: `Kata sandi baru belum memenuhi syarat: ${strengthCheck.errors[0]}` },
        { status: 400 }
      );
    }

    const cookieStore = await cookies();
    const otpToken = cookieStore.get(KOPERASI_PWD_OTP_COOKIE_NAME)?.value;
    if (!otpToken) {
      return jsonNoStore(
        {
          error:
            'Kode OTP belum dikirim atau sudah kedaluwarsa. Klik Kirim Kode OTP terlebih dahulu.',
        },
        { status: 400 }
      );
    }

    const otpCheck = await verifySignedOtpToken(
      otpToken,
      session.userId,
      parsed.data.otpCode,
      'koperasi_change_password'
    );
    if (!otpCheck.valid) {
      await recordFailure();
      return jsonNoStore({ error: otpCheck.reason || 'Kode OTP tidak valid.' }, { status: 400 });
    }

    const db1 = createSupabaseAdminClient();
    const { error: updErr } = await db1.auth.admin.updateUserById(session.userId, {
      password: parsed.data.newPassword,
    });
    if (updErr) {
      return jsonNoStore({ error: 'Gagal memperbarui kata sandi.' }, { status: 500 });
    }

    await clearRateLimit(rateKey);

    // Catat audit log ke DB-5 (koperasi_activity_logs, best-effort)
    try {
      const db5 = createKoperasiSupabaseAdminClient();
      await Promise.resolve(
        db5.from('koperasi_activity_logs').insert({
          actor_user_id: session.userId,
          action: 'KOPERASI_PASSWORD_CHANGED',
          entity_type: 'koperasi_member',
          entity_id: session.memberId,
          details: {
            member_code: session.memberCode,
            email: targetEmail,
            method: 'otp',
          },
        })
      ).catch(() => {});
    } catch {
      // Non-blocking audit log
    }

    // Kirim email notifikasi perubahan kata sandi dengan identitas Koperasi (non-blocking)
    if (isGmailSmtpConfigured()) {
      try {
        const kopCfg = await getKoperasiConfig().catch(() => null);
        const koperasiName = kopCfg?.nama_koperasi || 'Koperasi Madrasah';
        const notice = buildPasswordChangedEmail({
          institutionName: koperasiName,
          institutionAddress: kopCfg?.alamat || null,
          institutionEmail: kopCfg?.email_koperasi || null,
          recipientName: targetFullName,
          recipientEmail: targetEmail,
          changedAtWib: formatWibDateTime(),
        });
        await sendInstitutionalEmail({
          senderLabel: koperasiName,
          to: targetEmail,
          ...notice,
        });
      } catch {
        // Non-blocking notification
      }
    }

    const response = jsonNoStore({
      ok: true,
      message: 'Kata sandi berhasil diperbarui. Gunakan kata sandi baru pada login berikutnya.',
    });
    response.cookies.delete(KOPERASI_PWD_OTP_COOKIE_NAME);
    return response;
  } catch (err) {
    console.error('[koperasi/profile CHANGE_PASSWORD] error:', err);
    return jsonNoStore({ error: 'Gagal memproses perubahan kata sandi.' }, { status: 500 });
  }
}
