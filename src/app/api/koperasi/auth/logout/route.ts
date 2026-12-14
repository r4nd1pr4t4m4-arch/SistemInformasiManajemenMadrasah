import { NextResponse } from 'next/server';
import { clearKoperasiSessionCookie } from '@/lib/koperasi/session';

export async function POST() {
  const res = NextResponse.json({ ok: true });
  return clearKoperasiSessionCookie(res);
}
