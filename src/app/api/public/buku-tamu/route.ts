import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import {
  getBukuTamuClosedDates,
  getBukuTamuSettingsRow,
  logBukuTamuAudit,
  resolveGtkNameByProfileId,
  uploadSignatureDataUrlToR2,
} from '@/lib/layanan/buku-tamu-helpers';
import { notifyPicketTeachersNewGuest } from '@/lib/layanan/access';
import {
  checkBukuTamuServiceWindow,
  generateVisitCode,
  getWibNowParts,
  normalizePhoneForCompare,
  validateVisitMembers,
} from '@/lib/layanan/wib';
import type { BukuTamuVisitMember, BukuTamuVisitType } from '@/lib/layanan/types';
import { parseCaptchaHeader, verifyCaptchaToken } from '@/lib/security/captcha-server';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';

export async function POST(request: NextRequest) {
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      { error: 'Database Layanan Publik belum dikonfigurasi.' },
      { status: 503 }
    );
  }

  // Rate limit longgar (30 submit / 10 menit per IP) untuk mengakomodasi WiFi madrasah & tablet piket
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-buku-tamu-submit', {
    ttlSeconds: 600,
    maxRequests: 30,
    lockoutMs: 5 * 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Format payload JSON tidak valid.' }, { status: 400 });
  }

  // 1. Verifikasi Smart CAPTCHA
  const captchaPayload = parseCaptchaHeader(request);
  const captchaResult = await verifyCaptchaToken(captchaPayload, request, {
    action: 'buku_tamu',
  });
  if (!captchaResult.success) {
    return NextResponse.json(
      {
        error: captchaResult.error || 'Verifikasi keamanan (CAPTCHA) gagal.',
        turnstileUnavailable: Boolean(captchaResult.turnstileUnavailable),
      },
      { status: 403 }
    );
  }

  try {
    const db = createLayananSupabaseAdminClient();

    // 2. Cek jadwal buka/tutup layanan WIB
    const [settings, closedDates] = await Promise.all([
      getBukuTamuSettingsRow(),
      getBukuTamuClosedDates(),
    ]);
    const windowCheck = checkBukuTamuServiceWindow({
      serviceHours: settings.service_hours_json,
      closedDates,
    });
    if (!windowCheck.isOpen) {
      return NextResponse.json(
        { error: windowCheck.reason || 'Layanan buku tamu sedang tutup.' },
        { status: 403 }
      );
    }

    // 3. Validasi field utama
    const visitType: BukuTamuVisitType =
      body.visitType === 'ROMBONGAN' ? 'ROMBONGAN' : 'INDIVIDU';
    const guestName = String(body.guestName || '').trim().slice(0, 120);
    const institutionName = String(body.institutionName || '').trim().slice(0, 160);
    const phoneNumber = String(body.phoneNumber || '').trim().slice(0, 30);
    const categoryId = String(body.categoryId || '').trim();
    const unitId = String(body.unitId || '').trim();
    const targetGtkProfileId = body.targetGtkProfileId
      ? String(body.targetGtkProfileId).trim()
      : null;
    const purpose = String(body.purpose || '').trim().slice(0, 600);
    const signatureDataUrl = String(body.signatureDataUrl || '').trim();

    if (!guestName || guestName.length < 2) {
      return NextResponse.json({ error: 'Nama lengkap tamu wajib diisi.' }, { status: 400 });
    }
    if (!institutionName) {
      return NextResponse.json({ error: 'Asal instansi / alamat wajib diisi.' }, { status: 400 });
    }
    if (!phoneNumber || normalizePhoneForCompare(phoneNumber).length < 8) {
      return NextResponse.json({ error: 'Nomor HP/WhatsApp yang valid wajib diisi.' }, { status: 400 });
    }
    if (!categoryId || !unitId) {
      return NextResponse.json(
        { error: 'Kategori tamu dan unit tujuan wajib dipilih.' },
        { status: 400 }
      );
    }
    if (!purpose || purpose.length < 3) {
      return NextResponse.json({ error: 'Keperluan kunjungan wajib diisi.' }, { status: 400 });
    }
    if (!signatureDataUrl) {
      return NextResponse.json({ error: 'Tanda tangan digital wajib dibubuhkan.' }, { status: 400 });
    }

    // 4. Validasi anggota rombongan (2..25 total termasuk ketua)
    const membersCheck = validateVisitMembers({
      visitType,
      leaderInstitution: institutionName,
      members: Array.isArray(body.members) ? (body.members as BukuTamuVisitMember[]) : [],
    });
    if (!membersCheck.ok) {
      return NextResponse.json({ error: membersCheck.error }, { status: 400 });
    }

    // 5. Pencegahan duplikat (Nama + No HP sama dalam 5 menit terakhir)
    const fiveMinAgoIso = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const { data: recentSamePhone } = await db
      .from('buku_tamu_visits')
      .select('id, guest_name, visit_code')
      .eq('phone_number', phoneNumber)
      .gte('submitted_at', fiveMinAgoIso)
      .limit(5);

    const normalizedName = guestName.toLowerCase();
    const dupFound = (recentSamePhone || []).find(
      (r) => String(r.guest_name || '').trim().toLowerCase() === normalizedName
    );
    if (dupFound) {
      return NextResponse.json(
        {
          error: `Data kunjungan Anda baru saja tercatat beberapa menit lalu dengan kode ${dupFound.visit_code}. Gunakan kode tersebut untuk mengecek status.`,
          visitCode: dupFound.visit_code,
        },
        { status: 409 }
      );
    }

    // 6. Validasi master kategori, unit, dan snapshot nama GTK
    const [{ data: catRow }, { data: unitRow }, targetGtkName] = await Promise.all([
      db
        .from('buku_tamu_categories')
        .select('id, name, is_active')
        .eq('id', categoryId)
        .eq('is_active', true)
        .maybeSingle(),
      db
        .from('buku_tamu_units')
        .select('id, name, is_active')
        .eq('id', unitId)
        .eq('is_active', true)
        .maybeSingle(),
      resolveGtkNameByProfileId(targetGtkProfileId),
    ]);

    if (!catRow) {
      return NextResponse.json({ error: 'Kategori tamu tidak ditemukan atau nonaktif.' }, { status: 400 });
    }
    if (!unitRow) {
      return NextResponse.json({ error: 'Unit tujuan tidak ditemukan atau nonaktif.' }, { status: 400 });
    }

    // 7. Upload tanda tangan digital ke R2 utama
    const signatureR2Key = await uploadSignatureDataUrlToR2(signatureDataUrl);

    // 8. Simpan kunjungan dengan kode acak unik
    const wib = getWibNowParts();
    let createdVisit: { id: string; visit_code: string } | null = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = generateVisitCode();
      const { data, error } = await db
        .from('buku_tamu_visits')
        .insert({
          visit_code: code,
          visit_date: wib.dateStr,
          visit_type: visitType,
          source: 'PUBLIK',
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
          status: 'MENUNGGU_VERIFIKASI',
        })
        .select('id, visit_code')
        .single();

      if (!error && data) {
        createdVisit = data;
        break;
      }
      if (error?.code !== '23505') {
        const resolved = resolveLayananDbError(error, 'Gagal menyimpan data kunjungan.');
        return NextResponse.json({ error: resolved.message }, { status: resolved.status });
      }
    }

    if (!createdVisit) {
      return NextResponse.json(
        { error: 'Gagal menghasilkan kode kunjungan unik. Silakan coba lagi.' },
        { status: 500 }
      );
    }

    // 9. Simpan anggota rombongan bila ada
    if (membersCheck.normalizedMembers.length > 0) {
      const memberRows = membersCheck.normalizedMembers.map((m) => ({
        visit_id: createdVisit!.id,
        full_name: m.full_name,
        role_or_note: m.role_or_note || null,
        phone_number: m.phone_number || null,
        same_institution_as_leader: m.same_institution_as_leader,
        institution_name: m.institution_name || null,
        sort_order: m.sort_order || 0,
      }));
      await db.from('buku_tamu_visit_members').insert(memberRows);
    }

    // 10. Web Push ke Guru Piket hari ini (+ guru piket pengganti APPROVED)
    await Promise.all([
      notifyPicketTeachersNewGuest({
        visitId: createdVisit.id,
        visitCode: createdVisit.visit_code,
        guestName,
        institutionName,
        unitName: unitRow.name,
        totalGuests: membersCheck.totalGuests,
      }),
      logBukuTamuAudit({
        visitId: createdVisit.id,
        visitCodeSnapshot: createdVisit.visit_code,
        action: 'PUBLIC_SUBMIT',
        actorName: guestName,
        details: { visitType, totalGuests: membersCheck.totalGuests, unit: unitRow.name },
      }),
    ]);

    return NextResponse.json(
      {
        ok: true,
        visitId: createdVisit.id,
        visitCode: createdVisit.visit_code,
        status: 'MENUNGGU_VERIFIKASI',
      },
      { status: 201 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal memproses pendaftaran buku tamu.' },
      { status: 500 }
    );
  }
}
