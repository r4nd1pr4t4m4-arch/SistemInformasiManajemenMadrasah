import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { promoteDueScheduledPosts } from '@/lib/cms/scheduled-publisher';

function isAuthorizedCron(request: NextRequest): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected) return false;

  const headerSecret = request.headers.get('x-cron-secret')?.trim();
  const auth = request.headers.get('authorization')?.trim();
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : undefined;
  const provided = headerSecret || bearer;
  if (!provided) return false;

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handleCron(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized cron request.' }, { status: 401 });
  }

  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ ok: false, skipped: true, reason: 'Supabase belum dikonfigurasi.' });
  }

  try {
    const supabase = createSupabaseAdminClient();
    const result = await promoteDueScheduledPosts(supabase);
    return NextResponse.json({
      ok: true,
      promotedCount: result.promotedCount,
      promotedIds: result.promotedIds,
      checkedAt: new Date().toISOString(),
    });
  } catch {
    return NextResponse.json({ ok: false, error: 'Gagal memproses penjadwalan terbit CMS.' }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handleCron(request);
}

export async function POST(request: NextRequest) {
  return handleCron(request);
}
