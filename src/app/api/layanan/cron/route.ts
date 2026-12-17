import { NextRequest, NextResponse } from 'next/server';
import {
  createLayananSupabaseAdminClient,
  isLayananSupabaseConfigured,
} from '@/lib/supabase/layanan-admin';

export async function GET(req: NextRequest) {
  const expectedSecret =
    process.env.LAYANAN_CRON_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get('authorization') || '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (expectedSecret && bearer !== expectedSecret) {
    return NextResponse.json({ error: 'Unauthorized cron request.' }, { status: 401 });
  }

  if (!isLayananSupabaseConfigured()) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: 'LAYANAN_SUPABASE_NOT_CONFIGURED',
    });
  }

  const db = createLayananSupabaseAdminClient();
  const nowIso = new Date().toISOString();

  // Keepalive lightweight ping ke DB-6 Layanan Publik
  const [settingsPing, periodsPing] = await Promise.all([
    db.from('buku_tamu_settings').select('id').eq('id', 1).maybeSingle(),
    db.from('kelulusan_periods').select('id').eq('is_active', true).maybeSingle(),
  ]);

  return NextResponse.json({
    ok: true,
    keepalive: true,
    bukuTamuReady: !settingsPing.error,
    kelulusanReady: !periodsPing.error,
    activeKelulusanPeriodId: periodsPing.data?.id || null,
    ranAt: nowIso,
  });
}
