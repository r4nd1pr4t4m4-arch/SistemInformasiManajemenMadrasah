import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { runAllKoperasiCronJobs } from '@/lib/koperasi/cron-jobs';

function safeSecretEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function GET(request: Request) {
  const secret = process.env.KOPERASI_CRON_SECRET?.trim() || process.env.CRON_SECRET?.trim();
  if (!secret) {
    return NextResponse.json(
      { error: 'KOPERASI_CRON_SECRET belum dikonfigurasi pada server.' },
      { status: 503 }
    );
  }

  const authHeader = request.headers.get('authorization') || '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();

  if (!bearer || !safeSecretEqual(bearer, secret)) {
    return NextResponse.json({ error: 'Unauthorized cron trigger.' }, { status: 401 });
  }

  const results = await runAllKoperasiCronJobs();
  return NextResponse.json({
    ok: true,
    ranAt: new Date().toISOString(),
    results,
  });
}
