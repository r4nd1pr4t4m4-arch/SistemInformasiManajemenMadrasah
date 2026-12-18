import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { getLayananAccessProfile } from '@/lib/layanan/access';
import { getInstitutionHeaderInfo } from '@/lib/layanan/institution';
import {
  isValidLayananUuid,
  logKelulusanAudit,
  sanitizePredicateRules,
} from '@/lib/layanan/kelulusan-helpers';

export async function GET() {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canViewClassKelulusan) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin mengakses modul Pengumuman Kelulusan.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      { configured: false, error: 'Database Layanan Publik (DB-6) belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  const db = createLayananSupabaseAdminClient();
  const [{ data: periods, error }, institution] = await Promise.all([
    db
      .from('kelulusan_periods')
      .select('*')
      .order('is_active', { ascending: false })
      .order('created_at', { ascending: false }),
    getInstitutionHeaderInfo(),
  ]);

  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal memuat daftar periode kelulusan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  return NextResponse.json({
    configured: true,
    institution,
    periods: periods || [],
    permissions: {
      canManage: access.canManageKelulusan,
      canViewAll: access.canViewAllKelulusan,
      canDeletePermanent: access.canDeleteKelulusanPermanent,
      isHomeroomOnly:
        access.isHomeroomTeacher && !access.canViewAllKelulusan,
      homeroomClassIds: access.homeroomClassIds,
    },
  });
}

export async function POST(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canManageKelulusan) {
    return NextResponse.json(
      { error: 'Hanya Admin dan TU yang dapat membuat periode pengumuman kelulusan.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'DB Layanan belum dikonfigurasi.' }, { status: 503 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const title = String(body.title || '').trim();
  const academicYearLabel = String(body.academicYearLabel || '').trim();
  const openAt = String(body.openAt || '').trim();
  const closeAt = body.closeAt ? String(body.closeAt).trim() : null;
  const isActive = Boolean(body.isActive);

  if (!title || !academicYearLabel || !openAt) {
    return NextResponse.json(
      { error: 'Judul periode, Tahun Pelajaran, dan Waktu Buka wajib diisi.' },
      { status: 400 }
    );
  }
  const openMs = new Date(openAt).getTime();
  if (Number.isNaN(openMs)) {
    return NextResponse.json({ error: 'Format Waktu Buka tidak valid.' }, { status: 400 });
  }
  if (closeAt) {
    const closeMs = new Date(closeAt).getTime();
    if (Number.isNaN(closeMs) || closeMs <= openMs) {
      return NextResponse.json(
        { error: 'Waktu Tutup harus lebih akhir dari Waktu Buka.' },
        { status: 400 }
      );
    }
  }

  const db = createLayananSupabaseAdminClient();
  // Jika periode baru diset aktif, nonaktifkan periode aktif lainnya dulu
  if (isActive) {
    await db
      .from('kelulusan_periods')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('is_active', true);
  }

  const predicateRules = sanitizePredicateRules(body.predicateRules);

  const { data, error } = await db
    .from('kelulusan_periods')
    .insert({
      title,
      academic_year_label: academicYearLabel,
      is_active: isActive,
      is_archived: false,
      open_at: openAt,
      close_at: closeAt,
      welcome_message:
        String(body.welcomeMessage || '').trim() ||
        'Selamat datang di laman resmi Pengumuman Kelulusan. Masukkan NISN Anda untuk melihat hasil kelulusan.',
      announcement_notice:
        String(body.announcementNotice || '').trim() ||
        'Dihimbau kepada seluruh peserta didik untuk merayakan kelulusan dengan penuh rasa syukur, tertib, serta tidak melakukan aksi konvoi maupun corat-coret seragam.',
      pass_message:
        String(body.passMessage || '').trim() ||
        'Selamat atas kelulusan Anda! Semoga ilmu yang diperoleh menjadi berkah dan pembuka jalan menuju masa depan yang gemilang.',
      fail_message:
        String(body.failMessage || '').trim() ||
        'Tetap semangat dan jangan berkecil hati. Silakan menghubungi Wali Kelas atau bagian Kurikulum madrasah untuk informasi pendampingan lebih lanjut.',
      pending_intro_message:
        String(body.pendingIntroMessage || '').trim() ||
        'Pengumuman kelulusan Anda saat ini masih berstatus DITUNDA. Mohon segera menindaklanjuti keterangan berikut ini.',
      predicate_rules_json: predicateRules,
      created_by: access.session.userId,
      updated_by: access.session.userId,
    })
    .select('*')
    .single();

  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal membuat periode pengumuman kelulusan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  await logKelulusanAudit({
    periodId: data.id,
    action: 'PERIOD_CREATE',
    actorUserId: access.session.userId,
    actorName: access.session.fullName,
    details: { title, academicYearLabel, isActive },
  });

  return NextResponse.json({ ok: true, period: data }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canManageKelulusan) {
    return NextResponse.json(
      { error: 'Hanya Admin dan TU yang dapat mengubah periode kelulusan.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'DB Layanan belum dikonfigurasi.' }, { status: 503 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const id = String(body.id || '').trim();
  if (!isValidLayananUuid(id)) {
    return NextResponse.json({ error: 'ID periode tidak valid.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  const { data: existingPeriod } = await db
    .from('kelulusan_periods')
    .select('id, open_at, close_at')
    .eq('id', id)
    .maybeSingle();

  if (!existingPeriod) {
    return NextResponse.json({ error: 'Periode kelulusan tidak ditemukan.' }, { status: 404 });
  }

  const nowIso = new Date().toISOString();
  const action = String(body.action || 'update');

  if (action === 'activate') {
    await db
      .from('kelulusan_periods')
      .update({ is_active: false, updated_at: nowIso })
      .eq('is_active', true);
    const { error } = await db
      .from('kelulusan_periods')
      .update({
        is_active: true,
        is_archived: false,
        updated_by: access.session.userId,
        updated_at: nowIso,
      })
      .eq('id', id);
    if (error) {
      const resolved = resolveLayananDbError(error, 'Gagal mengaktifkan periode.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    await logKelulusanAudit({
      periodId: id,
      action: 'PERIOD_ACTIVATE',
      actorUserId: access.session.userId,
      actorName: access.session.fullName,
    });
    return NextResponse.json({ ok: true });
  }

  if (action === 'archive') {
    const { error } = await db
      .from('kelulusan_periods')
      .update({
        is_active: false,
        is_archived: true,
        updated_by: access.session.userId,
        updated_at: nowIso,
      })
      .eq('id', id);
    if (error) {
      const resolved = resolveLayananDbError(error, 'Gagal menutup/mengarsipkan periode.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    await logKelulusanAudit({
      periodId: id,
      action: 'PERIOD_ARCHIVE',
      actorUserId: access.session.userId,
      actorName: access.session.fullName,
    });
    return NextResponse.json({ ok: true });
  }

  const updateData: Record<string, unknown> = {
    updated_by: access.session.userId,
    updated_at: nowIso,
  };
  if (body.title !== undefined) {
    const trimmedTitle = String(body.title).trim();
    if (!trimmedTitle) {
      return NextResponse.json({ error: 'Judul periode tidak boleh kosong.' }, { status: 400 });
    }
    updateData.title = trimmedTitle;
  }
  if (body.academicYearLabel !== undefined) {
    const trimmedYear = String(body.academicYearLabel).trim();
    if (!trimmedYear) {
      return NextResponse.json({ error: 'Tahun pelajaran tidak boleh kosong.' }, { status: 400 });
    }
    updateData.academic_year_label = trimmedYear;
  }
  if (body.openAt !== undefined) updateData.open_at = String(body.openAt).trim();
  if (body.closeAt !== undefined)
    updateData.close_at = body.closeAt ? String(body.closeAt).trim() : null;
  if (body.welcomeMessage !== undefined)
    updateData.welcome_message = String(body.welcomeMessage).trim();
  if (body.announcementNotice !== undefined)
    updateData.announcement_notice = String(body.announcementNotice).trim();
  if (body.passMessage !== undefined) updateData.pass_message = String(body.passMessage).trim();
  if (body.failMessage !== undefined) updateData.fail_message = String(body.failMessage).trim();
  if (body.pendingIntroMessage !== undefined)
    updateData.pending_intro_message = String(body.pendingIntroMessage).trim();
  if (Array.isArray(body.predicateRules)) {
    updateData.predicate_rules_json = sanitizePredicateRules(body.predicateRules);
  }

  const effectiveOpenAt = String(updateData.open_at ?? existingPeriod.open_at);
  const effectiveCloseAt =
    updateData.close_at !== undefined ? updateData.close_at : existingPeriod.close_at;
  const oMs = new Date(effectiveOpenAt).getTime();
  if (Number.isNaN(oMs)) {
    return NextResponse.json({ error: 'Format Waktu Buka tidak valid.' }, { status: 400 });
  }
  if (effectiveCloseAt) {
    const cMs = new Date(String(effectiveCloseAt)).getTime();
    if (Number.isNaN(cMs) || cMs <= oMs) {
      return NextResponse.json(
        { error: 'Waktu Tutup harus lebih akhir dari Waktu Buka.' },
        { status: 400 }
      );
    }
  }

  const { error } = await db.from('kelulusan_periods').update(updateData).eq('id', id);
  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal memperbarui pengaturan periode.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  await logKelulusanAudit({
    periodId: id,
    action: 'PERIOD_UPDATE',
    actorUserId: access.session.userId,
    actorName: access.session.fullName,
  });

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canDeleteKelulusanPermanent) {
    return NextResponse.json(
      { error: 'Hapus permanen periode hanya diperbolehkan untuk Admin.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({ error: 'DB Layanan belum dikonfigurasi.' }, { status: 503 });
  }

  const id = String(request.nextUrl.searchParams.get('id') || '').trim();
  if (!isValidLayananUuid(id)) {
    return NextResponse.json({ error: 'ID periode tidak valid.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  await logKelulusanAudit({
    periodId: null,
    action: 'PERIOD_DELETE',
    actorUserId: access.session.userId,
    actorName: access.session.fullName,
    details: { deletedPeriodId: id },
  });
  const { error } = await db.from('kelulusan_periods').delete().eq('id', id);
  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal menghapus periode.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }
  return NextResponse.json({ ok: true });
}
