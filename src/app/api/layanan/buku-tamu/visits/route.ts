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
  uploadSignatureDataUrlToR2,
} from '@/lib/layanan/buku-tamu-helpers';
import {
  generateVisitCode,
  getWibNowParts,
  validateVisitMembers,
} from '@/lib/layanan/wib';
import { isValidLayananUuid } from '@/lib/layanan/kelulusan-helpers';
import type { BukuTamuVisitMember, BukuTamuVisitType } from '@/lib/layanan/types';

const ALLOWED_STATUS_FILTERS = new Set([
  'ALL',
  'VERIFIED_ONLY',
  'MENUNGGU_VERIFIKASI',
  'SEDANG_BERKUNJUNG',
  'SELESAI',
  'DITOLAK',
]);

export async function GET(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canOperateBukuTamuToday && !access.canViewAllBukuTamu) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin mengakses data Buku Tamu.' },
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
  const wib = getWibNowParts();
  const sp = request.nextUrl.searchParams;
  const scope = sp.get('scope') || (access.canViewAllBukuTamu ? 'all' : 'today');
  const todayOnly = !access.canViewAllBukuTamu || scope === 'today';

  const rawDateFrom = sp.get('dateFrom')?.trim() || '';
  const rawDateTo = sp.get('dateTo')?.trim() || '';
  const dateFrom = todayOnly
    ? wib.dateStr
    : /^\d{4}-\d{2}-\d{2}$/.test(rawDateFrom)
      ? rawDateFrom
      : '';
  const dateTo = todayOnly
    ? wib.dateStr
    : /^\d{4}-\d{2}-\d{2}$/.test(rawDateTo)
      ? rawDateTo
      : '';
  const rawStatus = sp.get('status')?.trim() || '';
  const statusFilter = ALLOWED_STATUS_FILTERS.has(rawStatus) ? rawStatus : '';
  const rawCategoryId = sp.get('categoryId')?.trim() || '';
  const categoryId = isValidLayananUuid(rawCategoryId) ? rawCategoryId : '';
  const rawUnitId = sp.get('unitId')?.trim() || '';
  const unitId = isValidLayananUuid(rawUnitId) ? rawUnitId : '';
  const q = sp.get('q')?.trim().slice(0, 120) || '';
  const prevAlertsOnly = sp.get('prevAlertsOnly') === 'true' && access.canViewAllBukuTamu;

  let query = db
    .from('buku_tamu_visits')
    .select('*, buku_tamu_visit_members(*)')
    .order('visit_date', { ascending: false })
    .order('submitted_at', { ascending: false })
    .limit(500);

  if (prevAlertsOnly) {
    query = query
      .lt('visit_date', wib.dateStr)
      .in('status', ['MENUNGGU_VERIFIKASI', 'SEDANG_BERKUNJUNG']);
  } else {
    if (dateFrom) query = query.gte('visit_date', dateFrom);
    if (dateTo) query = query.lte('visit_date', dateTo);
    if (statusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'VERIFIED_ONLY') {
        query = query.in('status', ['SEDANG_BERKUNJUNG', 'SELESAI']);
      } else {
        query = query.eq('status', statusFilter);
      }
    }
    if (categoryId) query = query.eq('category_id', categoryId);
    if (unitId) query = query.eq('unit_id', unitId);
  }

  const [{ data: rows, error }, prevAlertsRes] = await Promise.all([
    query,
    access.canViewAllBukuTamu
      ? db
          .from('buku_tamu_visits')
          .select('id, status')
          .lt('visit_date', wib.dateStr)
          .in('status', ['MENUNGGU_VERIFIKASI', 'SEDANG_BERKUNJUNG'])
      : Promise.resolve({ data: [] as Array<{ id: string; status: string }> }),
  ]);

  if (error) {
    const resolved = resolveLayananDbError(error, 'Gagal memuat daftar buku tamu.');
    return NextResponse.json({ error: resolved.message }, { status: resolved.status });
  }

  let visits = (rows || []).map((row) => {
    const rawMembers = (row as { buku_tamu_visit_members?: BukuTamuVisitMember[] })
      .buku_tamu_visit_members;
    const members = Array.isArray(rawMembers)
      ? [...rawMembers].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0))
      : [];
    const copy = { ...row } as Record<string, unknown>;
    delete copy.buku_tamu_visit_members;
    return { ...copy, members };
  });

  if (q) {
    const lower = q.toLowerCase();
    visits = visits.filter((v) => {
      const rec = v as Record<string, unknown>;
      const hay = [
        rec.visit_code,
        rec.guest_name,
        rec.institution_name,
        rec.phone_number,
        rec.purpose,
        rec.category_name_snapshot,
        rec.unit_name_snapshot,
        rec.target_gtk_name_snapshot,
      ]
        .map((x) => String(x || '').toLowerCase())
        .join(' ');
      if (hay.includes(lower)) return true;
      const members = (rec.members as BukuTamuVisitMember[]) || [];
      return members.some((m) =>
        `${m.full_name} ${m.institution_name || ''}`.toLowerCase().includes(lower)
      );
    });
  }

  const prevRows = prevAlertsRes.data || [];
  const previousDayAlerts = {
    pendingCount: prevRows.filter((r) => r.status === 'MENUNGGU_VERIFIKASI').length,
    unCheckedOutCount: prevRows.filter((r) => r.status === 'SEDANG_BERKUNJUNG').length,
  };

  return NextResponse.json({
    configured: true,
    todayDateWib: wib.dateStr,
    permissions: {
      canOperateToday: access.canOperateBukuTamuToday,
      canOperateAll: access.canOperateAllBukuTamu,
      canViewAll: access.canViewAllBukuTamu,
      canManageSettings: access.canManageBukuTamuSettings,
      canTogglePublicFeedback: access.canTogglePublicFeedback,
      canDeletePermanent: access.canDeleteBukuTamuPermanent,
      isReadOnly: access.isKepalaMadrasah && !access.isAdmin && !access.isTu && !access.isPicketToday,
    },
    previousDayAlerts,
    visits,
  });
}

/**
 * Tambah Tamu Manual oleh Petugas (Guru Piket hari ini / Admin / TU).
 * Tanda tangan digital bersifat OPSIONAL, tetap dapat dipakai di luar jam layanan publik,
 * dan langsung berstatus SEDANG_BERKUNJUNG (terverifikasi).
 */
export async function POST(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401 });
  }
  if (!access.canOperateBukuTamuToday && !access.canOperateAllBukuTamu) {
    return NextResponse.json(
      { error: 'Hanya Admin, TU, atau Guru Piket hari ini yang dapat menambahkan tamu manual.' },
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

  try {
    const db = createLayananSupabaseAdminClient();
    const visitType: BukuTamuVisitType =
      body.visitType === 'ROMBONGAN' ? 'ROMBONGAN' : 'INDIVIDU';
    const guestName = String(body.guestName || '').trim().slice(0, 120);
    const institutionName = String(body.institutionName || '').trim().slice(0, 160);
    const phoneNumber = String(body.phoneNumber || '').trim().slice(0, 30) || '-';
    const categoryId = String(body.categoryId || '').trim();
    const unitId = String(body.unitId || '').trim();
    const targetGtkProfileId = body.targetGtkProfileId
      ? String(body.targetGtkProfileId).trim()
      : null;
    const purpose = String(body.purpose || '').trim().slice(0, 600);
    const signatureDataUrl = body.signatureDataUrl ? String(body.signatureDataUrl).trim() : '';

    if (!guestName || !institutionName || !categoryId || !unitId || !purpose) {
      return NextResponse.json(
        { error: 'Nama tamu, asal instansi, kategori, unit tujuan, dan keperluan wajib diisi.' },
        { status: 400 }
      );
    }

    const membersCheck = validateVisitMembers({
      visitType,
      leaderInstitution: institutionName,
      members: Array.isArray(body.members) ? (body.members as BukuTamuVisitMember[]) : [],
    });
    if (!membersCheck.ok) {
      return NextResponse.json({ error: membersCheck.error }, { status: 400 });
    }

    const [{ data: catRow }, { data: unitRow }, targetGtkName] = await Promise.all([
      db.from('buku_tamu_categories').select('id, name').eq('id', categoryId).maybeSingle(),
      db.from('buku_tamu_units').select('id, name').eq('id', unitId).maybeSingle(),
      resolveGtkNameByProfileId(targetGtkProfileId),
    ]);

    if (!catRow || !unitRow) {
      return NextResponse.json({ error: 'Kategori atau unit tujuan tidak valid.' }, { status: 400 });
    }

    const signatureR2Key = signatureDataUrl
      ? await uploadSignatureDataUrlToR2(signatureDataUrl)
      : null;

    const wib = getWibNowParts();
    const nowIso = new Date().toISOString();
    const actorName = access.session.fullName || 'Petugas';

    let createdVisit: { id: string; visit_code: string } | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateVisitCode();
      const { data, error } = await db
        .from('buku_tamu_visits')
        .insert({
          visit_code: code,
          visit_date: wib.dateStr,
          visit_type: visitType,
          source: 'MANUAL',
          guest_name: guestName,
          institution_name: institutionName,
          phone_number: phoneNumber,
          total_guests: membersCheck.totalGuests,
          category_id: catRow.id,
          category_name_snapshot: catRow.name,
          unit_id: unitRow.id,
          unit_name_snapshot: unitRow.name,
          target_gtk_profile_id: targetGtkName ? targetGtkProfileId : null,
          target_gtk_name_snapshot: targetGtkName,
          purpose,
          signature_r2_key: signatureR2Key,
          status: 'SEDANG_BERKUNJUNG',
          submitted_at: nowIso,
          verified_at: nowIso,
          verified_by: access.session.userId,
          verified_by_name: actorName,
        })
        .select('id, visit_code')
        .single();

      if (!error && data) {
        createdVisit = data;
        break;
      }
      if (error?.code !== '23505') {
        const resolved = resolveLayananDbError(error, 'Gagal menyimpan tamu manual.');
        return NextResponse.json({ error: resolved.message }, { status: resolved.status });
      }
    }

    if (!createdVisit) {
      return NextResponse.json({ error: 'Gagal membuat kode kunjungan unik.' }, { status: 500 });
    }

    if (membersCheck.normalizedMembers.length > 0) {
      await db.from('buku_tamu_visit_members').insert(
        membersCheck.normalizedMembers.map((m) => ({
          visit_id: createdVisit!.id,
          full_name: m.full_name,
          role_or_note: m.role_or_note || null,
          phone_number: m.phone_number || null,
          same_institution_as_leader: m.same_institution_as_leader,
          institution_name: m.institution_name || null,
          sort_order: m.sort_order || 0,
        }))
      );
    }

    const tasks: Promise<void>[] = [
      logBukuTamuAudit({
        visitId: createdVisit.id,
        visitCodeSnapshot: createdVisit.visit_code,
        action: 'MANUAL_CREATE',
        actorUserId: access.session.userId,
        actorName,
        details: { totalGuests: membersCheck.totalGuests, hasSignature: Boolean(signatureR2Key) },
      }),
    ];

    if (targetGtkName && targetGtkProfileId) {
      tasks.push(
        notifyTargetGtkGuestArrived({
          visitId: createdVisit.id,
          visitCode: createdVisit.visit_code,
          targetGtkProfileId,
          guestName,
          institutionName,
          purpose,
          totalGuests: membersCheck.totalGuests,
        })
      );
    }

    await Promise.all(tasks);

    return NextResponse.json(
      { ok: true, id: createdVisit.id, visitCode: createdVisit.visit_code },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal menambahkan tamu manual.' },
      { status: 500 }
    );
  }
}
