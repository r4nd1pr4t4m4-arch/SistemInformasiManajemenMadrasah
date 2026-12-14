import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireKoperasiApiSession } from '@/lib/koperasi/session';
import { createKoperasiSupabaseAdminClient } from '@/lib/supabase/koperasi-admin';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SaveAnnouncementSchema = z.object({
  id: z.string().uuid('ID pengumuman tidak valid.').optional().nullable(),
  title: z.string().trim().min(3, 'Judul minimal 3 karakter.').max(160),
  content: z.string().trim().min(5, 'Isi pengumuman minimal 5 karakter.').max(3000),
  priority: z.enum(['MENDESAK', 'PENTING', 'BIASA']).default('BIASA'),
  audience: z.enum(['SEMUA', 'ANGGOTA_SAJA']).default('SEMUA'),
  expires_at: z.string().trim().optional().nullable(),
  is_active: z.boolean().default(true),
});

function jsonNoStore(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store, private' },
  });
}

function normalizeExpiresAt(raw: string | null | undefined): string | null | 'INVALID' {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed.length === 10 ? `${trimmed}T23:59:59+07:00` : trimmed);
  if (Number.isNaN(parsed.getTime())) return 'INVALID';
  return parsed.toISOString();
}

export async function GET() {
  try {
    const { errorResponse } = await requireKoperasiApiSession('kelola_pengumuman');
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const db5 = createKoperasiSupabaseAdminClient();
    const { data, error } = await db5
      .from('koperasi_announcements')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      return jsonNoStore({ error: 'Gagal memuat daftar pengumuman.' }, 500);
    }

    return jsonNoStore({ announcements: data || [] });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat memuat daftar pengumuman.' }, 500);
  }
}

export async function POST(request: Request) {
  try {
    const { session, errorResponse } = await requireKoperasiApiSession('kelola_pengumuman');
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const body = await request.json().catch(() => null);
    const parsed = SaveAnnouncementSchema.safeParse(body);
    if (!parsed.success) {
      return jsonNoStore(
        { error: parsed.error.issues[0]?.message || 'Data pengumuman tidak valid.' },
        400
      );
    }

    const normalizedExp = normalizeExpiresAt(parsed.data.expires_at);
    if (normalizedExp === 'INVALID') {
      return jsonNoStore({ error: 'Format tanggal kedaluwarsa tidak valid.' }, 400);
    }

    const db5 = createKoperasiSupabaseAdminClient();
    const d = parsed.data;
    const nowIso = new Date().toISOString();

    if (d.id) {
      const { error } = await db5
        .from('koperasi_announcements')
        .update({
          title: d.title,
          content: d.content,
          priority: d.priority,
          audience: d.audience,
          expires_at: normalizedExp,
          is_active: d.is_active,
          updated_at: nowIso,
        })
        .eq('id', d.id);
      if (error) {
        return jsonNoStore({ error: 'Gagal memperbarui pengumuman.' }, 500);
      }
      return jsonNoStore({ ok: true, message: 'Pengumuman berhasil diperbarui.' });
    }

    const { error } = await db5.from('koperasi_announcements').insert({
      title: d.title,
      content: d.content,
      priority: d.priority,
      audience: d.audience,
      expires_at: normalizedExp,
      is_active: d.is_active,
      created_by: session.userId,
    });
    if (error) {
      return jsonNoStore({ error: 'Gagal menerbitkan pengumuman baru.' }, 500);
    }

    return jsonNoStore({ ok: true, message: 'Pengumuman baru berhasil diterbitkan.' });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat menyimpan pengumuman.' }, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const { errorResponse } = await requireKoperasiApiSession('kelola_pengumuman');
    if (errorResponse) {
      errorResponse.headers.set('Cache-Control', 'no-store, private');
      return errorResponse;
    }

    const body = (await request.json().catch(() => null)) as { id?: string; is_active?: boolean } | null;
    if (!body?.id || !UUID_REGEX.test(body.id) || typeof body.is_active !== 'boolean') {
      return jsonNoStore({ error: 'Payload tidak valid.' }, 400);
    }

    const db5 = createKoperasiSupabaseAdminClient();
    const { error } = await db5
      .from('koperasi_announcements')
      .update({ is_active: body.is_active, updated_at: new Date().toISOString() })
      .eq('id', body.id);

    if (error) {
      return jsonNoStore({ error: 'Gagal mengubah status pengumuman.' }, 500);
    }

    return jsonNoStore({
      ok: true,
      message: body.is_active ? 'Pengumuman diaktifkan.' : 'Pengumuman dinonaktifkan.',
    });
  } catch {
    return jsonNoStore({ error: 'Terjadi kesalahan saat mengubah status pengumuman.' }, 500);
  }
}
