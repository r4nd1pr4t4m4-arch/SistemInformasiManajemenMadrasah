import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import QRCode from 'qrcode';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { syncKoperasiMemberFromDb1 } from '@/lib/koperasi/profile-sync';
import {
  deleteKoperasiR2Object,
  isKoperasiR2Configured,
  toKoperasiMediaProxyUrl,
  uploadBufferToKoperasiR2,
} from '@/lib/storage/koperasi-r2';

const UpdateProfileSchema = z.object({
  full_name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  birth_date: z.string().trim().max(20).optional().nullable(),
});

const ChangePasswordSchema = z.object({
  action: z.literal('CHANGE_PASSWORD'),
  currentPassword: z.string().min(1, 'Kata sandi lama wajib diisi.'),
  newPassword: z
    .string()
    .min(10, 'Kata sandi baru minimal 10 karakter.')
    .max(128)
    .regex(/[A-Z]/, 'Harus mengandung huruf besar.')
    .regex(/[a-z]/, 'Harus mengandung huruf kecil.')
    .regex(/[0-9]/, 'Harus mengandung angka.')
    .regex(/[^A-Za-z0-9]/, 'Harus mengandung karakter khusus.'),
});

function isLockedUntil(iso: string | undefined): boolean {
  if (!iso) return false;
  return new Date(iso).getTime() > Date.now();
}

export async function GET() {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  // Segarkan sinkronisasi dari DB-1 untuk anggota non-UMUM
  const synced = await syncKoperasiMemberFromDb1(session.userId, { createIfMissing: false });
  const db5 = createKoperasiSupabaseAdminClient();
  const { data: member } = await db5
    .from('koperasi_members')
    .select('*')
    .eq('id', session.memberId)
    .single();

  const m = synced || member;
  const qrPayload = JSON.stringify({
    code: m.member_code,
    name: m.full_name,
    category: m.member_category,
    joined: m.joined_at,
  });
  const qrDataUrl = await QRCode.toDataURL(qrPayload, { width: 220, margin: 1 });

  const avatarUrl =
    m.avatar_url && m.avatar_source === 'KOPERASI_R2'
      ? toKoperasiMediaProxyUrl(String(m.avatar_url))
      : m.avatar_url;

  return NextResponse.json({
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
      simmsPrimaryRole: m.simms_primary_role,
      isUmum: String(m.simms_primary_role || 'UMUM').toUpperCase() === 'UMUM',
      avatarUrl,
      avatarSource: m.avatar_source,
      editLocks: m.edit_locks || {},
      joinedAt: m.joined_at,
    },
    qrDataUrl,
  });
}

export async function PATCH(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  if (!session.isUmum) {
    return NextResponse.json(
      { error: 'Profil Anda tersinkron otomatis dari Portal Utama SIMMS. Ubah biodata melalui Profil Portal SIMMS.' },
      { status: 403 }
    );
  }

  const body = await request.json().catch(() => null);
  const parsed = UpdateProfileSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Data profil tidak valid.' }, { status: 400 });
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: existing } = await db5
    .from('koperasi_members')
    .select('id, full_name, phone, birth_date, edit_locks')
    .eq('id', session.memberId)
    .single();

  if (!existing) {
    return NextResponse.json({ error: 'Profil tidak ditemukan.' }, { status: 404 });
  }

  const locks: Record<string, string> = { ...(existing.edit_locks || {}) };
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };

  if (parsed.data.full_name && parsed.data.full_name !== existing.full_name) {
    if (isLockedUntil(locks.nama_until)) {
      return NextResponse.json(
        { error: `Perubahan nama sedang dikunci hingga ${new Date(locks.nama_until).toLocaleDateString('id-ID')}.` },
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
      return NextResponse.json(
        { error: `Perubahan tanggal lahir sedang dikunci hingga ${new Date(locks.lahir_until).toLocaleDateString('id-ID')}.` },
        { status: 429 }
      );
    }
    patch.birth_date = parsed.data.birth_date;
    locks.lahir_until = new Date(Date.now() + 366 * 24 * 60 * 60 * 1000).toISOString();
  }

  patch.edit_locks = locks;

  await db5.from('koperasi_members').update(patch).eq('id', session.memberId);

  // Sinkronkan nama & HP peran UMUM balik ke DB-1
  if (isSupabaseAdminConfigured() && (patch.full_name || patch.phone !== undefined)) {
    const db1 = createSupabaseAdminClient();
    const db1Patch: Record<string, unknown> = {};
    if (patch.full_name) db1Patch.full_name = patch.full_name;
    if (patch.phone !== undefined) db1Patch.phone = patch.phone;
    await db1.from('profiles').update(db1Patch).eq('id', session.userId);
  }

  return NextResponse.json({ ok: true, message: 'Profil berhasil diperbarui.' });
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession();
  if (errorResponse) return errorResponse;

  const contentType = request.headers.get('content-type') || '';

  // Upload foto profil khusus akun UMUM ke R2 Koperasi (cooldown 45 hari)
  if (contentType.includes('multipart/form-data')) {
    if (!session.isUmum) {
      return NextResponse.json(
        { error: 'Foto profil Anda mengikuti avatar Portal Utama SIMMS.' },
        { status: 403 }
      );
    }
    if (!isKoperasiR2Configured()) {
      return NextResponse.json({ error: 'R2 Koperasi belum dikonfigurasi.' }, { status: 503 });
    }

    const db5 = createKoperasiSupabaseAdminClient();
    const { data: existing } = await db5
      .from('koperasi_members')
      .select('avatar_url, avatar_source, edit_locks')
      .eq('id', session.memberId)
      .single();

    const locks: Record<string, string> = { ...(existing?.edit_locks || {}) };
    if (isLockedUntil(locks.foto_until)) {
      return NextResponse.json(
        { error: `Perubahan foto profil sedang dikunci hingga ${new Date(locks.foto_until).toLocaleDateString('id-ID')}.` },
        { status: 429 }
      );
    }

    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'File foto wajib dipilih.' }, { status: 400 });
    }
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      return NextResponse.json({ error: 'Format foto harus JPG, PNG, atau WebP.' }, { status: 400 });
    }
    if (file.size > 5 * 1024 * 1024) {
      return NextResponse.json({ error: 'Ukuran foto maksimal 5 MB.' }, { status: 400 });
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

    return NextResponse.json({ ok: true, avatarUrl: uploaded.proxyUrl, message: 'Foto profil berhasil diperbarui.' });
  }

  // Ganti Password (berlaku untuk semua role — memperbarui password di Supabase Auth DB-1)
  const body = await request.json().catch(() => null);
  const parsed = ChangePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Input ganti password tidak valid.' }, { status: 400 });
  }

  const db1Url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const db1Anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!db1Url || !db1Anon || !isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Konfigurasi Auth DB-1 tidak lengkap.' }, { status: 503 });
  }

  const verifyClient = createClient(db1Url, db1Anon, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { error: signInErr } = await verifyClient.auth.signInWithPassword({
    email: session.email,
    password: parsed.data.currentPassword,
  });
  if (signInErr) {
    return NextResponse.json({ error: 'Kata sandi lama tidak sesuai.' }, { status: 400 });
  }

  const db1 = createSupabaseAdminClient();
  const { error: updErr } = await db1.auth.admin.updateUserById(session.userId, {
    password: parsed.data.newPassword,
  });
  if (updErr) {
    return NextResponse.json({ error: 'Gagal memperbarui kata sandi.' }, { status: 500 });
  }

  return NextResponse.json({ ok: true, message: 'Kata sandi berhasil diperbarui.' });
}
