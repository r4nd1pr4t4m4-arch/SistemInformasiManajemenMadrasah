import { NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
  resolveLayananDbError,
} from '@/lib/supabase/layanan-admin';
import { getInstitutionHeaderInfo } from '@/lib/layanan/institution';
import { resolveKelulusanPublicPhase } from '@/lib/layanan/wib';

export async function GET() {
  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json(
      {
        configured: false,
        phase: 'NO_PERIOD',
        error: 'Database Layanan Publik (DB-6) belum dikonfigurasi.',
      },
      { status: 503 }
    );
  }

  try {
    const db = createLayananSupabaseAdminClient();
    const [{ data: period, error }, institution] = await Promise.all([
      db
        .from('kelulusan_periods')
        .select(
          'id, title, academic_year_label, is_active, is_archived, open_at, close_at, welcome_message, announcement_notice'
        )
        .eq('is_active', true)
        .eq('is_archived', false)
        .maybeSingle(),
      getInstitutionHeaderInfo(),
    ]);

    if (error) {
      const resolved = resolveLayananDbError(error, 'Gagal memuat informasi pengumuman kelulusan.');
      return NextResponse.json({ error: resolved.message }, { status: resolved.status });
    }

    const now = new Date();
    const phase = resolveKelulusanPublicPhase({ period, now });

    return NextResponse.json({
      configured: true,
      phase,
      serverNowIso: now.toISOString(),
      institution: {
        name: institution.name || 'Madrasah',
        address: institution.address || null,
      },
      period:
        period && phase !== 'NO_PERIOD'
          ? {
              id: period.id,
              title: period.title,
              academic_year_label: period.academic_year_label,
              open_at: period.open_at,
              close_at: period.close_at,
              welcome_message: period.welcome_message,
              announcement_notice: period.announcement_notice,
            }
          : null,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Gagal memuat informasi kelulusan.' },
      { status: 500 }
    );
  }
}
