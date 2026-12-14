import { NextResponse } from 'next/server';
import { clearKoperasiSessionCookie } from '@/lib/koperasi/session';

export async function POST() {
  const res = NextResponse.json(
    { ok: true },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
  return clearKoperasiSessionCookie(res);
}
