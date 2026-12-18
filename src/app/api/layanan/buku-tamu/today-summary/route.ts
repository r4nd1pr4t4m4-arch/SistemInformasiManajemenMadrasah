import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
} from '@/lib/supabase/layanan-admin';
import { getLayananAccessProfile } from '@/lib/layanan/access';
import { getWibNowParts } from '@/lib/layanan/wib';

/**
 * Endpoint fail-safe untuk menampilkan ringkasan tamu terverifikasi hari ini
 * di halaman Laporan Harian Guru Piket (/portal/akademik/presensi/laporan-piket).
 */
export async function GET(request: NextRequest) {
  const access = await getLayananAccessProfile();
  if (!access) {
    return NextResponse.json({ available: false, reason: 'UNAUTHORIZED' }, { status: 401 });
  }
  if (!access.canOperateBukuTamuToday && !access.canViewAllBukuTamu) {
    return NextResponse.json({ available: false, reason: 'FORBIDDEN' }, { status: 403 });
  }

  const todayWib = getWibNowParts().dateStr;

  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({
      available: false,
      reason: 'NOT_CONFIGURED',
      date: todayWib,
      totalVisits: 0,
      totalGuests: 0,
      visits: [],
    });
  }

  const requestedDate = request.nextUrl.searchParams.get('date')?.trim();
  const dateStr =
    access.canViewAllBukuTamu && requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)
      ? requestedDate
      : todayWib;

  try {
    const db = createLayananSupabaseAdminClient();
    const { data, error } = await db
      .from('buku_tamu_visits')
      .select(
        'id, visit_code, guest_name, institution_name, visit_type, total_guests, category_name_snapshot, unit_name_snapshot, target_gtk_name_snapshot, purpose, status, verified_at, checked_out_at'
      )
      .eq('visit_date', dateStr)
      .in('status', ['SEDANG_BERKUNJUNG', 'SELESAI'])
      .order('verified_at', { ascending: true });

    if (error) {
      return NextResponse.json({
        available: false,
        reason: 'DB_ERROR',
        date: dateStr,
        totalVisits: 0,
        totalGuests: 0,
        visits: [],
      });
    }

    const visits = data || [];
    const totalGuests = visits.reduce((acc, v) => acc + Math.max(1, Number(v.total_guests) || 1), 0);

    return NextResponse.json({
      available: true,
      date: dateStr,
      totalVisits: visits.length,
      totalGuests,
      visits,
    });
  } catch {
    return NextResponse.json({
      available: false,
      reason: 'UNAVAILABLE',
      date: dateStr,
      totalVisits: 0,
      totalGuests: 0,
      visits: [],
    });
  }
}
