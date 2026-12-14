import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { getKoperasiConfig } from '@/lib/koperasi/config';
import { isGmailSmtpConfigured, sendInstitutionalEmail } from '@/lib/email/mailer';

const UpdateMemberSchema = z.object({
  id: z.string().uuid('ID anggota tidak valid.'),
  action: z.enum(['ACTIVATE', 'UPDATE']).default('UPDATE'),
  full_name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(30).optional(),
  class_or_position: z.string().trim().max(80).optional(),
  member_category: z.enum(['Siswa', 'Guru', 'Ortu_Wali', 'Masyarakat']).optional(),
  status: z.enum(['Aktif', 'Pending', 'Nonaktif']).optional(),
});

export async function GET(request: Request) {
  const { errorResponse } = await requireKoperasiApiSession('kelola_anggota');
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get('q') || '').trim().replace(/[,()\\]/g, '').slice(0, 80);
  const category = (searchParams.get('category') || '').trim();
  const status = (searchParams.get('status') || '').trim();

  const db5 = createKoperasiSupabaseAdminClient();
  let query = db5
    .from('koperasi_members')
    .select(
      'id, member_code, user_id, simms_primary_role, member_category, staff_role, status, full_name, email, phone, class_or_position, poin_balance, simpanan_pokok, simpanan_wajib, simpanan_sukarela, joined_at, created_at'
    )
    .is('deleted_at', null)
    .order('created_at', { ascending: false })
    .limit(200);

  if (category && category !== 'ALL') query = query.eq('member_category', category);
  if (status && status !== 'ALL') query = query.eq('status', status);
  if (q) query = query.or(`full_name.ilike.%${q}%,email.ilike.%${q}%,member_code.ilike.%${q}%`);

  const { data, error } = await query;
  if (error) {
    return NextResponse.json({ error: 'Gagal memuat daftar anggota.' }, { status: 500 });
  }

  return NextResponse.json({ members: data || [] });
}

export async function PATCH(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession('kelola_anggota');
  if (errorResponse) return errorResponse;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const parsed = UpdateMemberSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data anggota tidak valid.' },
      { status: 400 }
    );
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: existing } = await db5
    .from('koperasi_members')
    .select('*')
    .eq('id', parsed.data.id)
    .is('deleted_at', null)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Anggota tidak ditemukan.' }, { status: 404 });
  }

  const isActivating =
    parsed.data.action === 'ACTIVATE' ||
    (existing.status === 'Pending' && parsed.data.status === 'Aktif');

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (parsed.data.action === 'ACTIVATE') {
    patch.status = 'Aktif';
  } else {
    if (parsed.data.full_name !== undefined) patch.full_name = parsed.data.full_name;
    if (parsed.data.phone !== undefined) patch.phone = parsed.data.phone;
    if (parsed.data.class_or_position !== undefined) patch.class_or_position = parsed.data.class_or_position;
    if (parsed.data.member_category !== undefined) patch.member_category = parsed.data.member_category;
    if (parsed.data.status !== undefined) patch.status = parsed.data.status;
  }

  const { error: updErr } = await db5
    .from('koperasi_members')
    .update(patch)
    .eq('id', existing.id);

  if (updErr) {
    return NextResponse.json({ error: 'Gagal memperbarui data anggota.' }, { status: 500 });
  }

  // Jika mengaktifkan anggota Masyarakat (Pending → Aktif), otomatis aktifkan juga akunnya di DB-1
  if (isActivating && existing.user_id && isSupabaseAdminConfigured()) {
    const db1 = createSupabaseAdminClient();
    await db1
      .from('profiles')
      .update({ is_active: true, account_status: 'AKTIF' })
      .eq('id', existing.user_id);

    await db5.from('koperasi_notifications').insert({
      member_id: existing.id,
      title: 'Keanggotaan Koperasi Aktif!',
      message: 'Selamat! Akun keanggotaan Koperasi Anda telah disetujui dan aktif.',
      type: 'success',
      link_section: 'anggota-overview',
    });

    if (existing.email && isGmailSmtpConfigured()) {
      const config = await getKoperasiConfig();
      sendInstitutionalEmail({
        senderLabel: config.nama_koperasi,
        to: String(existing.email),
        subject: `Keanggotaan Anda Aktif — ${config.nama_koperasi}`,
        text: `Halo ${existing.full_name}, pendaftaran Anda di ${config.nama_koperasi} telah disetujui. Anda kini dapat login menggunakan email dan kata sandi yang didaftarkan.`,
        html: `<p>Halo <b>${existing.full_name}</b>,</p><p>Pendaftaran keanggotaan Anda di <b>${config.nama_koperasi}</b> telah disetujui oleh Admin Koperasi. Anda kini dapat masuk melalui halaman login Koperasi.</p>`,
      }).catch(() => {});
    }
  }

  await db5.from('koperasi_activity_logs').insert({
    actor_user_id: session.userId,
    actor_name: session.fullName,
    action: isActivating ? 'AKTIVASI_ANGGOTA' : 'EDIT_ANGGOTA',
    target_type: 'MEMBER',
    target_id: existing.id,
    payload: patch,
  });

  return NextResponse.json({
    ok: true,
    message: isActivating
      ? `Anggota ${existing.full_name} berhasil diaktifkan (DB-5 & DB-1).`
      : `Data anggota ${existing.full_name} berhasil diperbarui.`,
  });
}

export async function DELETE(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession('hapus_anggota');
  if (errorResponse) return errorResponse;

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id')?.trim() || '';
  if (!id) {
    return NextResponse.json({ error: 'ID anggota wajib disertakan.' }, { status: 400 });
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const { data: existing } = await db5
    .from('koperasi_members')
    .select('id, user_id, full_name')
    .eq('id', id)
    .is('deleted_at', null)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Anggota tidak ditemukan.' }, { status: 404 });
  }
  if (existing.user_id === session.userId) {
    return NextResponse.json({ error: 'Anda tidak dapat menghapus keanggotaan diri sendiri.' }, { status: 400 });
  }

  // Soft-delete HANYA di DB-5 Koperasi (akun utama DB-1 tetap aman)
  const { error } = await db5
    .from('koperasi_members')
    .update({
      status: 'Nonaktif',
      deleted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', existing.id);

  if (error) {
    return NextResponse.json({ error: 'Gagal menghapus keanggotaan Koperasi.' }, { status: 500 });
  }

  await db5.from('koperasi_activity_logs').insert({
    actor_user_id: session.userId,
    actor_name: session.fullName,
    action: 'HAPUS_ANGGOTA_KOPERASI',
    target_type: 'MEMBER',
    target_id: existing.id,
    payload: { fullName: existing.full_name, note: 'Soft-delete DB-5 saja; akun DB-1 tidak dihapus' },
  });

  return NextResponse.json({
    ok: true,
    message: `Keanggotaan Koperasi ${existing.full_name} berhasil dicabut (akun SIMMS utama tetap aman).`,
  });
}
