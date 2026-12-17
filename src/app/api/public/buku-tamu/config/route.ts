import { NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import {
  getBukuTamuClosedDates,
  getBukuTamuSettingsRow,
  getPublicActiveGtkNames,
} from '@/lib/layanan/buku-tamu-helpers';
import { checkBukuTamuServiceWindow, getWibNowParts } from '@/lib/layanan/wib';

export async function GET() {
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        error: 'Database Layanan Publik (DB-6) belum dikonfigurasi.',
      },
      { status: 503 }
    );
  }

  try {
    const db = createLayananSupabaseAdminClient();
    const wib = getWibNowParts();
    const monthStart = `${wib.dateStr.slice(0, 7)}-01`;
    const yearStart = `${wib.dateStr.slice(0, 4)}-01-01`;

    const [
      settings,
      closedDates,
      { data: categories, error: catErr },
      { data: units, error: unitErr },
      gtkList,
      { data: verifiedVisits },
      { data: feedbackRows },
    ] = await Promise.all([
      getBukuTamuSettingsRow(),
      getBukuTamuClosedDates(),
      db
        .from('buku_tamu_categories')
        .select('id, name, sort_order, is_active')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      db
        .from('buku_tamu_units')
        .select('id, name, sort_order, is_active')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      getPublicActiveGtkNames(),
      db
        .from('buku_tamu_visits')
        .select('visit_date, total_guests, category_name_snapshot, rating')
        .in('status', ['SEDANG_BERKUNJUNG', 'SELESAI']),
      db
        .from('buku_tamu_visits')
        .select(
          'id, guest_name, institution_name, rating, feedback_text, feedback_is_anonymous, feedback_submitted_at'
        )
        .in('status', ['SEDANG_BERKUNJUNG', 'SELESAI'])
        .not('rating', 'is', null)
        .order('feedback_submitted_at', { ascending: false })
        .limit(12),
    ]);

    if (catErr || unitErr) {
      const resolved = resolveLayananDbError(catErr || unitErr, 'Gagal memuat konfigurasi buku tamu.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }

    const serviceWindow = checkBukuTamuServiceWindow({
      serviceHours: settings.service_hours_json,
      closedDates,
    });

    // Hitung statistik kunjungan fisik terverifikasi (jumlah kunjungan + total orang)
    let todayVisits = 0;
    let todayPeople = 0;
    let monthVisits = 0;
    let monthPeople = 0;
    let yearVisits = 0;
    let yearPeople = 0;
    let totalVisits = 0;
    let totalPeople = 0;
    let ratingSum = 0;
    let ratingCount = 0;
    const categoryBreakdown = new Map<string, { visits: number; people: number }>();

    for (const v of verifiedVisits || []) {
      const people = Math.max(1, Number(v.total_guests) || 1);
      const d = String(v.visit_date || '');
      totalVisits += 1;
      totalPeople += people;
      if (d === wib.dateStr) {
        todayVisits += 1;
        todayPeople += people;
      }
      if (d >= monthStart) {
        monthVisits += 1;
        monthPeople += people;
      }
      if (d >= yearStart) {
        yearVisits += 1;
        yearPeople += people;
      }
      if (typeof v.rating === 'number' && v.rating >= 1 && v.rating <= 5) {
        ratingSum += v.rating;
        ratingCount += 1;
      }
      const catName = String(v.category_name_snapshot || 'Lainnya');
      const prev = categoryBreakdown.get(catName) || { visits: 0, people: 0 };
      prev.visits += 1;
      prev.people += people;
      categoryBreakdown.set(catName, prev);
    }

    const publicFeedbacks = settings.show_public_feedback
      ? (feedbackRows || [])
          .filter((r) => Boolean(r.feedback_text && String(r.feedback_text).trim()))
          .map((r) => ({
            id: r.id,
            displayName: r.feedback_is_anonymous ? 'Tamu Anonim' : r.guest_name,
            displayInstitution: r.feedback_is_anonymous ? null : r.institution_name,
            rating: r.rating,
            feedbackText: r.feedback_text,
            submittedAt: r.feedback_submitted_at,
          }))
      : [];

    const upcomingClosures = closedDates
      .filter((c) => c.is_active && c.end_date >= wib.dateStr)
      .slice(0, 5)
      .map((c) => ({
        id: c.id,
        start_date: c.start_date,
        end_date: c.end_date,
        reason: c.reason,
      }));

    return NextResponse.json({
      configured: true,
      serviceWindow,
      settings: {
        service_hours_json: settings.service_hours_json,
        service_info_text: settings.service_info_text,
        guest_rules_text: settings.guest_rules_text,
        show_public_feedback: settings.show_public_feedback,
      },
      upcomingClosures,
      categories: categories || [],
      units: units || [],
      gtkList,
      stats: {
        todayVisits,
        todayPeople,
        monthVisits,
        monthPeople,
        yearVisits,
        yearPeople,
        totalVisits,
        totalPeople,
        averageRating: ratingCount > 0 ? Number((ratingSum / ratingCount).toFixed(2)) : null,
        ratingCount,
        categoryBreakdown: Array.from(categoryBreakdown.entries())
          .map(([name, val]) => ({ name, ...val }))
          .sort((a, b) => b.visits - a.visits)
          .slice(0, 6),
      },
      publicFeedbacks,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal memuat halaman buku tamu.' },
      { status: 500 }
    );
  }
}
