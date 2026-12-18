import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { getLayananAccessProfile } from '@/lib/layanan/access';
import {
  getBukuTamuClosedDates,
  getBukuTamuSettingsRow,
  getPublicActiveGtkNames,
} from '@/lib/layanan/buku-tamu-helpers';
import { getInstitutionHeaderInfo } from '@/lib/layanan/institution';
import { isValidLayananUuid } from '@/lib/layanan/kelulusan-helpers';
import { parseTimeToMinutes } from '@/lib/layanan/wib';
import { DAY_LABELS_ID, type ServiceHoursMap } from '@/lib/layanan/types';

export async function GET() {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canViewAllBukuTamu && !access.canOperateBukuTamuToday) {
    return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 });
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      { configured: false, error: 'Database Layanan Publik belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  const db = createLayananSupabaseAdminClient();
  const [settings, closedDates, { data: categories }, { data: units }, { data: visitRefs }, gtkList, institution] =
    await Promise.all([
      getBukuTamuSettingsRow(),
      getBukuTamuClosedDates(),
      db
        .from('buku_tamu_categories')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      db
        .from('buku_tamu_units')
        .select('*')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      db.from('buku_tamu_visits').select('category_id, unit_id'),
      getPublicActiveGtkNames(),
      getInstitutionHeaderInfo(),
    ]);

  const catUsage = new Map<string, number>();
  const unitUsage = new Map<string, number>();
  for (const r of visitRefs || []) {
    if (r.category_id) catUsage.set(r.category_id, (catUsage.get(r.category_id) || 0) + 1);
    if (r.unit_id) unitUsage.set(r.unit_id, (unitUsage.get(r.unit_id) || 0) + 1);
  }

  return NextResponse.json({
    configured: true,
    settings,
    closedDates,
    categories: (categories || []).map((c) => ({
      ...c,
      usage_count: catUsage.get(c.id) || 0,
    })),
    units: (units || []).map((u) => ({
      ...u,
      usage_count: unitUsage.get(u.id) || 0,
    })),
    gtkList,
    institution,
    canManageSettings: access.canManageBukuTamuSettings,
    canTogglePublicFeedback: access.canTogglePublicFeedback,
  });
}

export async function PUT(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canManageBukuTamuSettings) {
    return NextResponse.json(
      { error: 'Pengaturan modul Buku Tamu hanya dapat diubah oleh Admin atau TU.' },
      { status: 403 }
    );
  }
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Layanan Publik belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Format payload tidak valid.' }, { status: 400 });
  }

  const db = createLayananSupabaseAdminClient();
  const action = String(body.action || 'update_general');

  if (action === 'update_general') {
    const current = await getBukuTamuSettingsRow();
    const rawHours = (body.serviceHours as ServiceHoursMap | undefined) || current.service_hours_json;
    const sanitizedHours: ServiceHoursMap = { ...current.service_hours_json };
    for (const dayKey of ['1', '2', '3', '4', '5', '6', '7']) {
      const entry = rawHours?.[dayKey] || current.service_hours_json?.[dayKey];
      if (!entry) continue;
      const enabled = Boolean(entry.enabled);
      const open = String(entry.open || '').trim();
      const close = String(entry.close || '').trim();
      const openMin = parseTimeToMinutes(open);
      const closeMin = parseTimeToMinutes(close);
      if (enabled) {
        if (openMin === null || closeMin === null) {
          return NextResponse.json(
            { error: `Format jam layanan hari ${DAY_LABELS_ID[dayKey]} tidak valid (gunakan HH:MM).` },
            { status: 400 }
          );
        }
        if (closeMin <= openMin) {
          return NextResponse.json(
            { error: `Jam tutup hari ${DAY_LABELS_ID[dayKey]} harus lebih akhir daripada jam buka.` },
            { status: 400 }
          );
        }
      }
      sanitizedHours[dayKey] = {
        enabled,
        open: openMin !== null ? open : '07:00',
        close: closeMin !== null ? close : '15:00',
      };
    }

    const updatePayload: Record<string, unknown> = {
      id: 1,
      service_hours_json: sanitizedHours,
      service_info_text: String(body.serviceInfoText ?? current.service_info_text).trim().slice(0, 1500),
      guest_rules_text: String(body.guestRulesText ?? current.guest_rules_text).trim().slice(0, 2000),
      // Toggle publik kesan/pesan khusus Admin
      show_public_feedback: access.canTogglePublicFeedback
        ? Boolean(body.showPublicFeedback ?? current.show_public_feedback)
        : current.show_public_feedback,
      updated_by: access.session.userId,
      updated_at: new Date().toISOString(),
    };

    const { error } = await db.from('buku_tamu_settings').upsert(updatePayload, { onConflict: 'id' });
    if (error) {
      const resolved = resolveLayananDbError(error, 'Gagal menyimpan pengaturan.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === 'add_closed_date') {
    const startDate = String(body.startDate || '').trim();
    const endDate = String(body.endDate || startDate).trim();
    const reason = String(body.reason || 'Layanan buku tamu ditutup').trim().slice(0, 240);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      return NextResponse.json({ error: 'Format tanggal tutup harus YYYY-MM-DD.' }, { status: 400 });
    }
    if (endDate < startDate) {
      return NextResponse.json(
        { error: 'Tanggal selesai tidak boleh sebelum tanggal mulai.' },
        { status: 400 }
      );
    }
    const { error } = await db.from('buku_tamu_closed_dates').insert({
      start_date: startDate,
      end_date: endDate,
      reason,
      is_active: true,
      created_by: access.session.userId,
    });
    if (error) {
      const resolved = resolveLayananDbError(error, 'Gagal menambahkan tanggal tutup.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === 'delete_closed_date') {
    const closedId = String(body.id || '').trim();
    if (!isValidLayananUuid(closedId)) {
      return NextResponse.json({ error: 'ID tanggal tutup tidak valid.' }, { status: 400 });
    }
    const { error } = await db.from('buku_tamu_closed_dates').delete().eq('id', closedId);
    if (error) {
      const resolved = resolveLayananDbError(error, 'Gagal menghapus tanggal tutup.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    return NextResponse.json({ ok: true });
  }

  if (action === 'upsert_master') {
    const kind = body.kind === 'unit' ? 'unit' : 'category';
    const table = kind === 'unit' ? 'buku_tamu_units' : 'buku_tamu_categories';
    const itemId = body.id ? String(body.id).trim() : null;
    const name = String(body.name || '').trim().slice(0, 100);
    const sortOrder = Number.isFinite(Number(body.sortOrder)) ? Number(body.sortOrder) : 0;
    const isActive = body.isActive !== false;

    if (!name) {
      return NextResponse.json({ error: 'Nama item master wajib diisi.' }, { status: 400 });
    }

    if (itemId) {
      if (!isValidLayananUuid(itemId)) {
        return NextResponse.json({ error: 'ID item master tidak valid.' }, { status: 400 });
      }
      const { error } = await db
        .from(table)
        .update({ name, sort_order: sortOrder, is_active: isActive, updated_at: new Date().toISOString() })
        .eq('id', itemId);
      if (error) {
        const resolved = resolveLayananDbError(error, 'Gagal memperbarui item master.');
        return NextResponse.json({ error: resolved.message }, { status: resolved.status });
      }
    } else {
      const { error } = await db
        .from(table)
        .insert({ name, sort_order: sortOrder, is_active: isActive });
      if (error) {
        const resolved = resolveLayananDbError(error, 'Gagal menambahkan item master.');
        return NextResponse.json({ error: resolved.message }, { status: resolved.status });
      }
    }
    return NextResponse.json({ ok: true });
  }

  if (action === 'delete_master') {
    const kind = body.kind === 'unit' ? 'unit' : 'category';
    const table = kind === 'unit' ? 'buku_tamu_units' : 'buku_tamu_categories';
    const refCol = kind === 'unit' ? 'unit_id' : 'category_id';
    const itemId = String(body.id || '').trim();
    if (!isValidLayananUuid(itemId)) {
      return NextResponse.json({ error: 'ID item master tidak valid.' }, { status: 400 });
    }

    const { count } = await db
      .from('buku_tamu_visits')
      .select('id', { count: 'exact', head: true })
      .eq(refCol, itemId);

    if ((count || 0) > 0) {
      return NextResponse.json(
        {
          error:
            'Item ini sudah pernah dipakai pada riwayat kunjungan sehingga tidak dapat dihapus permanen. Gunakan tombol Nonaktifkan agar tidak muncul di form publik namun riwayat tetap utuh.',
        },
        { status: 409 }
      );
    }

    const { error } = await db.from(table).delete().eq('id', itemId);
    if (error) {
      const resolved = resolveLayananDbError(error, 'Gagal menghapus item master.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: 'Aksi pengaturan tidak dikenali.' }, { status: 400 });
}
