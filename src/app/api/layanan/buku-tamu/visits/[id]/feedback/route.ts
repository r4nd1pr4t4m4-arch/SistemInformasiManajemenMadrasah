import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { getLayananAccessProfile } from '@/lib/layanan/access';
import { logBukuTamuAudit } from '@/lib/layanan/buku-tamu-helpers';
import { isValidLayananUuid } from '@/lib/layanan/kelulusan-helpers';

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canDeleteBukuTamuPermanent) {
    return NextResponse.json(
      { error: 'Hapus Rating & Kesan/Pesan hanya diperbolehkan untuk Admin.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Layanan Publik belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  const { id } = await context.params;
  if (!isValidLayananUuid(id)) {
    return NextResponse.json({ error: 'ID kunjungan tidak valid.' }, { status: 400 });
  }
  const db = createLayananSupabaseAdminClient();
  const { data: visit } = await db
    .from('buku_tamu_visits')
    .select('id, visit_code, rating, feedback_text')
    .eq('id', id)
    .maybeSingle();

  if (!visit) {
    return NextResponse.json({ error: 'Data kunjungan tidak ditemukan.' }, { status: 404 });
  }

  const { error } = await db
    .from('buku_tamu_visits')
    .update({
      rating: null,
      feedback_text: null,
      feedback_is_anonymous: false,
      feedback_submitted_at: null,
      updated_by: access.session.userId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);

  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal menghapus rating & kesan/pesan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  await logBukuTamuAudit({
    visitId: id,
    visitCodeSnapshot: visit.visit_code,
    action: 'DELETE_FEEDBACK',
    actorUserId: access.session.userId,
    actorName: access.session.fullName || 'Admin',
    details: { previousRating: visit.rating },
  });

  return NextResponse.json({ ok: true });
}
