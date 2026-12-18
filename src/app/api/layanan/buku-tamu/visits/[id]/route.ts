import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import {
  getLayananAccessProfile,
  notifyTargetGtkGuestArrived,
} from '@/lib/layanan/access';
import {
  logBukuTamuAudit,
  resolveGtkNameByProfileId,
} from '@/lib/layanan/buku-tamu-helpers';
import { getWibNowParts, validateVisitMembers } from '@/lib/layanan/wib';
import { isValidLayananUuid } from '@/lib/layanan/kelulusan-helpers';
import { deleteR2Object, isR2Configured } from '@/lib/storage/r2';
import type { BukuTamuVisitMember, BukuTamuVisitType } from '@/lib/layanan/types';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canOperateBukuTamuToday && !access.canOperateAllBukuTamu) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin memproses kunjungan Buku Tamu.' },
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
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  const { data: visit, error: findErr } = await db
    .from('buku_tamu_visits')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (findErr) {
    const resolved = resolveLayananDbError(findErr, 'Gagal mengambil data kunjungan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }
  if (!visit) {
    return NextResponse.json({ error: 'Data kunjungan tidak ditemukan.' }, { status: 404 });
  }

  const wib = getWibNowParts();
  // Guru Piket (non-Admin/TU) hanya boleh memproses kunjungan pada hari piketnya
  if (!access.canOperateAllBukuTamu && visit.visit_date !== wib.dateStr) {
    return NextResponse.json(
      { error: 'Guru Piket hanya dapat memproses tamu pada hari piket berjalan.' },
      { status: 403 }
    );
  }

  const action = String(body.action || '').trim().toLowerCase();
  const nowIso = new Date().toISOString();
  const actorName = access.session.fullName || 'Petugas';

  if (action === 'verify' || action === 'restore') {
    if (action === 'verify' && visit.status !== 'MENUNGGU_VERIFIKASI') {
      return NextResponse.json(
        { error: 'Hanya kunjungan berstatus Menunggu Verifikasi yang dapat diverifikasi.' },
        { status: 400 }
      );
    }
    if (action === 'restore' && visit.status !== 'DITOLAK') {
      return NextResponse.json(
        { error: 'Hanya kunjungan berstatus Ditolak yang dapat dipulihkan.' },
        { status: 400 }
      );
    }

    const expectedStatus = action === 'restore' ? 'DITOLAK' : 'MENUNGGU_VERIFIKASI';
    const { data: updatedRow, error: updErr } = await db
      .from('buku_tamu_visits')
      .update({
        status: 'SEDANG_BERKUNJUNG',
        verified_at: nowIso,
        verified_by: access.session.userId,
        verified_by_name: actorName,
        rejection_reason: null,
        updated_by: access.session.userId,
        updated_at: nowIso,
      })
      .eq('id', id)
      .eq('status', expectedStatus)
      .select('id')
      .maybeSingle();

    if (updErr) {
      const resolved = resolveLayananDbError(updErr, 'Gagal memverifikasi kunjungan.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    if (!updatedRow) {
      return NextResponse.json(
        { error: 'Status kunjungan telah berubah. Muat ulang data untuk melihat status terbaru.' },
        { status: 409 }
      );
    }

    const tasks: Promise<void>[] = [
      logBukuTamuAudit({
        visitId: id,
        visitCodeSnapshot: visit.visit_code,
        action: action === 'restore' ? 'RESTORE' : 'VERIFY',
        actorUserId: access.session.userId,
        actorName,
      }),
    ];

    if (visit.target_gtk_profile_id) {
      tasks.push(
        notifyTargetGtkGuestArrived({
          visitId: id,
          visitCode: visit.visit_code,
          targetGtkProfileId: visit.target_gtk_profile_id,
          guestName: visit.guest_name,
          institutionName: visit.institution_name,
          purpose: visit.purpose,
          totalGuests: Number(visit.total_guests) || 1,
        })
      );
    }
    await Promise.all(tasks);
    return NextResponse.json({ ok: true, status: 'SEDANG_BERKUNJUNG' });
  }

  if (action === 'reject') {
    if (visit.status !== 'MENUNGGU_VERIFIKASI') {
      return NextResponse.json(
        { error: 'Hanya kunjungan berstatus Menunggu Verifikasi yang dapat ditolak.' },
        { status: 400 }
      );
    }
    const reason = String(body.rejectionReason || '').trim().slice(0, 300);
    if (!reason) {
      return NextResponse.json({ error: 'Alasan penolakan wajib diisi.' }, { status: 400 });
    }

    const { data: updatedRow, error: updErr } = await db
      .from('buku_tamu_visits')
      .update({
        status: 'DITOLAK',
        rejection_reason: reason,
        verified_at: nowIso,
        verified_by: access.session.userId,
        verified_by_name: actorName,
        updated_by: access.session.userId,
        updated_at: nowIso,
      })
      .eq('id', id)
      .eq('status', 'MENUNGGU_VERIFIKASI')
      .select('id')
      .maybeSingle();

    if (updErr) {
      const resolved = resolveLayananDbError(updErr, 'Gagal menolak kunjungan.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    if (!updatedRow) {
      return NextResponse.json(
        { error: 'Status kunjungan telah berubah. Muat ulang data untuk melihat status terbaru.' },
        { status: 409 }
      );
    }

    await logBukuTamuAudit({
      visitId: id,
      visitCodeSnapshot: visit.visit_code,
      action: 'REJECT',
      actorUserId: access.session.userId,
      actorName,
      details: { reason },
    });
    return NextResponse.json({ ok: true, status: 'DITOLAK' });
  }

  if (action === 'checkout') {
    if (visit.status !== 'SEDANG_BERKUNJUNG') {
      return NextResponse.json(
        { error: 'Hanya tamu berstatus Sedang Berkunjung yang dapat di-check-out.' },
        { status: 400 }
      );
    }

    const { data: updatedRow, error: updErr } = await db
      .from('buku_tamu_visits')
      .update({
        status: 'SELESAI',
        checked_out_at: nowIso,
        checked_out_by_type: 'PETUGAS',
        checked_out_by_name: actorName,
        updated_by: access.session.userId,
        updated_at: nowIso,
      })
      .eq('id', id)
      .eq('status', 'SEDANG_BERKUNJUNG')
      .select('id')
      .maybeSingle();

    if (updErr) {
      const resolved = resolveLayananDbError(updErr, 'Gagal memproses check-out.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    if (!updatedRow) {
      return NextResponse.json(
        { error: 'Kunjungan ini sudah di-check-out atau statusnya telah berubah.' },
        { status: 409 }
      );
    }

    await logBukuTamuAudit({
      visitId: id,
      visitCodeSnapshot: visit.visit_code,
      action: 'CHECKOUT_STAFF',
      actorUserId: access.session.userId,
      actorName,
    });
    return NextResponse.json({ ok: true, status: 'SELESAI' });
  }

  if (action === 'edit') {
    // Jika sudah SELESAI, hanya Admin & TU yang boleh koreksi teks
    if (visit.status === 'SELESAI' && !access.canOperateAllBukuTamu) {
      return NextResponse.json(
        { error: 'Kunjungan yang sudah selesai hanya dapat dikoreksi oleh Admin atau TU.' },
        { status: 403 }
      );
    }

    const guestName = String(body.guestName ?? visit.guest_name).trim().slice(0, 120);
    const institutionName = String(body.institutionName ?? visit.institution_name).trim().slice(0, 160);
    const phoneNumber = String(body.phoneNumber ?? visit.phone_number).trim().slice(0, 30);
    const purpose = String(body.purpose ?? visit.purpose).trim().slice(0, 600);
    const categoryId = String(body.categoryId ?? visit.category_id ?? '').trim();
    const unitId = String(body.unitId ?? visit.unit_id ?? '').trim();
    const visitType: BukuTamuVisitType =
      body.visitType === 'ROMBONGAN'
        ? 'ROMBONGAN'
        : body.visitType === 'INDIVIDU'
          ? 'INDIVIDU'
          : (visit.visit_type as BukuTamuVisitType);

    const hasTargetGtkProp = Object.prototype.hasOwnProperty.call(body, 'targetGtkProfileId');
    const newTargetGtkId = hasTargetGtkProp
      ? body.targetGtkProfileId
        ? String(body.targetGtkProfileId).trim()
        : null
      : (visit.target_gtk_profile_id as string | null);

    if (!guestName || !institutionName || !purpose) {
      return NextResponse.json(
        { error: 'Nama tamu, asal instansi, dan keperluan tidak boleh kosong.' },
        { status: 400 }
      );
    }

    const [catRes, unitRes, newTargetGtkName] = await Promise.all([
      categoryId
        ? db.from('buku_tamu_categories').select('id, name').eq('id', categoryId).maybeSingle()
        : Promise.resolve({ data: null }),
      unitId
        ? db.from('buku_tamu_units').select('id, name').eq('id', unitId).maybeSingle()
        : Promise.resolve({ data: null }),
      hasTargetGtkProp
        ? resolveGtkNameByProfileId(newTargetGtkId)
        : Promise.resolve(visit.target_gtk_name_snapshot as string | null),
    ]);

    const updatePayload: Record<string, unknown> = {
      guest_name: guestName,
      institution_name: institutionName,
      phone_number: phoneNumber || '-',
      purpose,
      visit_type: visitType,
      updated_by: access.session.userId,
      updated_at: nowIso,
    };

    if (Object.prototype.hasOwnProperty.call(body, 'categoryId') && categoryId && !catRes.data) {
      return NextResponse.json({ error: 'Kategori tamu yang dipilih tidak valid.' }, { status: 400 });
    }
    if (Object.prototype.hasOwnProperty.call(body, 'unitId') && unitId && !unitRes.data) {
      return NextResponse.json({ error: 'Unit tujuan yang dipilih tidak valid.' }, { status: 400 });
    }

    if (catRes.data) {
      updatePayload.category_id = catRes.data.id;
      updatePayload.category_name_snapshot = catRes.data.name;
    }
    if (unitRes.data) {
      updatePayload.unit_id = unitRes.data.id;
      updatePayload.unit_name_snapshot = unitRes.data.name;
    }
    if (hasTargetGtkProp) {
      updatePayload.target_gtk_profile_id = newTargetGtkName ? newTargetGtkId : null;
      updatePayload.target_gtk_name_snapshot = newTargetGtkName;
    }

    // Jika anggota rombongan ikut dikirim pada edit
    let normalizedMembers: BukuTamuVisitMember[] | null = null;
    if (Object.prototype.hasOwnProperty.call(body, 'members')) {
      const membersCheck = validateVisitMembers({
        visitType,
        leaderInstitution: institutionName,
        members: Array.isArray(body.members) ? (body.members as BukuTamuVisitMember[]) : [],
      });
      if (!membersCheck.ok) {
        return NextResponse.json({ error: membersCheck.error }, { status: 400 });
      }
      updatePayload.total_guests = membersCheck.totalGuests;
      normalizedMembers = membersCheck.normalizedMembers;
    } else if (visitType === 'INDIVIDU') {
      updatePayload.total_guests = 1;
      normalizedMembers = [];
    }

    const { error: updErr } = await db
      .from('buku_tamu_visits')
      .update(updatePayload)
      .eq('id', id);

    if (updErr) {
      const resolved = resolveLayananDbError(updErr, 'Gagal memperbarui data kunjungan.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }

    if (normalizedMembers !== null) {
      await db.from('buku_tamu_visit_members').delete().eq('visit_id', id);
      if (normalizedMembers.length > 0) {
        await db.from('buku_tamu_visit_members').insert(
          normalizedMembers.map((m) => ({
            visit_id: id,
            full_name: m.full_name,
            role_or_note: m.role_or_note || null,
            phone_number: m.phone_number || null,
            same_institution_as_leader: m.same_institution_as_leader,
            institution_name: m.institution_name || null,
            sort_order: m.sort_order || 0,
          }))
        );
      }
    }

    const tasks: Promise<void>[] = [
      logBukuTamuAudit({
        visitId: id,
        visitCodeSnapshot: visit.visit_code,
        action: 'EDIT',
        actorUserId: access.session.userId,
        actorName,
        details: {
          previousGtkId: visit.target_gtk_profile_id,
          newGtkId: updatePayload.target_gtk_profile_id ?? visit.target_gtk_profile_id,
        },
      }),
    ];

    // Jika sedang berkunjung dan GTK tujuan diganti ke GTK baru -> kirim Web Push otomatis!
    if (
      visit.status === 'SEDANG_BERKUNJUNG' &&
      hasTargetGtkProp &&
      newTargetGtkId &&
      newTargetGtkName &&
      newTargetGtkId !== visit.target_gtk_profile_id
    ) {
      tasks.push(
        notifyTargetGtkGuestArrived({
          visitId: id,
          visitCode: visit.visit_code,
          targetGtkProfileId: newTargetGtkId,
          guestName,
          institutionName,
          purpose,
          totalGuests: Number(updatePayload.total_guests ?? visit.total_guests) || 1,
          isReassigned: true,
        })
      );
    }

    await Promise.all(tasks);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Aksi tidak dikenali.' }, { status: 400 });
}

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
      { error: 'Hapus permanen data kunjungan hanya diperbolehkan untuk Admin.' },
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
  const { data: visit, error: findErr } = await db
    .from('buku_tamu_visits')
    .select('id, visit_code, guest_name, signature_r2_key')
    .eq('id', id)
    .maybeSingle();

  if (findErr) {
    const resolved = resolveLayananDbError(findErr, 'Gagal mengambil data kunjungan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }
  if (!visit) {
    return NextResponse.json({ error: 'Data kunjungan tidak ditemukan.' }, { status: 404 });
  }

  // Hapus file tanda tangan di R2 utama jika ada
  if (visit.signature_r2_key && isR2Configured()) {
    try {
      await deleteR2Object(visit.signature_r2_key);
    } catch {
      // Lanjutkan penghapusan DB agar tidak tersangkut jika objek R2 sudah hilang
    }
  }

  await logBukuTamuAudit({
    visitId: null,
    visitCodeSnapshot: visit.visit_code,
    action: 'PERMANENT_DELETE',
    actorUserId: access.session.userId,
    actorName: access.session.fullName || 'Admin',
    details: { guestName: visit.guest_name, deletedR2Key: visit.signature_r2_key },
  });

  const { error: delErr } = await db.from('buku_tamu_visits').delete().eq('id', id);
  if (delErr) {
    const resolved = resolveLayananDbError(delErr, 'Gagal menghapus permanen data kunjungan.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  return NextResponse.json({ ok: true });
}
