import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
} from '@/lib/supabase/layanan-admin';
import { getLayananAccessProfile } from '@/lib/layanan/access';
import { getWibNowParts } from '@/lib/layanan/wib';
import { isValidLayananUuid } from '@/lib/layanan/kelulusan-helpers';
import { getR2ObjectBuffer, isR2Configured } from '@/lib/storage/r2';

/**
 * Proxy privat untuk mengakses gambar Tanda Tangan Digital tamu dari R2 utama.
 * Hanya dapat diakses oleh Admin, TU, Kepala Madrasah, atau Guru Piket hari ini (untuk tamu hari ini).
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!access.canViewAllBukuTamu && !access.canOperateBukuTamuToday) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  if (!isLayananSupabaseConfigured() || !isR2Configured()) {
    return NextResponse.json({ error: 'Storage tidak tersedia.' }, { status: 503 });
  }

  const { id } = await context.params;
  if (!isValidLayananUuid(id)) {
    return NextResponse.json({ error: 'ID kunjungan tidak valid.' }, { status: 400 });
  }
  const db = createLayananSupabaseAdminClient();
  const { data: visit } = await db
    .from('buku_tamu_visits')
    .select('id, visit_date, signature_r2_key')
    .eq('id', id)
    .maybeSingle();

  if (!visit || !visit.signature_r2_key) {
    return NextResponse.json({ error: 'Tanda tangan tidak ditemukan.' }, { status: 404 });
  }

  // Guru Piket non-Admin/TU/Kepmad hanya boleh lihat TTD tamu hari ini
  if (!access.canViewAllBukuTamu && visit.visit_date !== getWibNowParts().dateStr) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const bytes = await getR2ObjectBuffer(visit.signature_r2_key);
    const keyLower = visit.signature_r2_key.toLowerCase();
    const contentType = keyLower.endsWith('.webp')
      ? 'image/webp'
      : keyLower.endsWith('.jpg') || keyLower.endsWith('.jpeg')
        ? 'image/jpeg'
        : 'image/png';

    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Gagal memuat file tanda tangan dari R2.' }, { status: 404 });
  }
}
