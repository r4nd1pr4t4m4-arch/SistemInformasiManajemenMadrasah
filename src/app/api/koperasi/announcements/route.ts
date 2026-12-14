import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';

const SaveAnnouncementSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  title: z.string().trim().min(3).max(160),
  content: z.string().trim().min(5).max(3000),
  priority: z.enum(['MENDESAK', 'PENTING', 'BIASA']).default('BIASA'),
  audience: z.enum(['SEMUA', 'ANGGOTA_SAJA']).default('SEMUA'),
  expires_at: z.string().optional().nullable(),
  is_active: z.boolean().default(true),
});

export async function GET() {
  const { errorResponse } = await requireKoperasiApiSession('kelola_pengumuman');
  if (errorResponse) return errorResponse;

  const db5 = createKoperasiSupabaseAdminClient();
  const { data } = await db5
    .from('koperasi_announcements')
    .select('*')
    .order('created_at', { ascending: false });

  return NextResponse.json({ announcements: data || [] });
}

export async function POST(request: Request) {
  const { session, errorResponse } = await requireKoperasiApiSession('kelola_pengumuman');
  if (errorResponse) return errorResponse;

  const body = await request.json().catch(() => null);
  const parsed = SaveAnnouncementSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Data pengumuman tidak valid.' }, { status: 400 });
  }

  const db5 = createKoperasiSupabaseAdminClient();
  const d = parsed.data;
  const nowIso = new Date().toISOString();

  if (d.id) {
    await db5
      .from('koperasi_announcements')
      .update({
        title: d.title,
        content: d.content,
        priority: d.priority,
        audience: d.audience,
        expires_at: d.expires_at || null,
        is_active: d.is_active,
        updated_at: nowIso,
      })
      .eq('id', d.id);
    return NextResponse.json({ ok: true, message: 'Pengumuman berhasil diperbarui.' });
  }

  await db5.from('koperasi_announcements').insert({
    title: d.title,
    content: d.content,
    priority: d.priority,
    audience: d.audience,
    expires_at: d.expires_at || null,
    is_active: d.is_active,
    created_by: session.userId,
  });

  return NextResponse.json({ ok: true, message: 'Pengumuman baru berhasil diterbitkan.' });
}

export async function PATCH(request: Request) {
  const { errorResponse } = await requireKoperasiApiSession('kelola_pengumuman');
  if (errorResponse) return errorResponse;

  const body = (await request.json().catch(() => null)) as { id?: string; is_active?: boolean } | null;
  if (!body?.id || typeof body.is_active !== 'boolean') {
    return NextResponse.json({ error: 'Payload tidak valid.' }, { status: 400 });
  }

  const db5 = createKoperasiSupabaseAdminClient();
  await db5
    .from('koperasi_announcements')
    .update({ is_active: body.is_active, updated_at: new Date().toISOString() })
    .eq('id', body.id);

  return NextResponse.json({
    ok: true,
    message: body.is_active ? 'Pengumuman diaktifkan.' : 'Pengumuman dinonaktifkan.',
  });
}
