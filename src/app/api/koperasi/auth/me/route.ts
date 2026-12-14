import { NextResponse } from 'next/server';
import { getCurrentKoperasiSession } from '@/lib/koperasi/session';
import { getKoperasiConfig } from '@/lib/koperasi/config';

export async function GET() {
  try {
    const [session, config] = await Promise.all([getCurrentKoperasiSession(), getKoperasiConfig()]);

    return NextResponse.json(
      {
        authenticated: Boolean(session),
        user: session,
        branding: {
          nama_koperasi: config.nama_koperasi,
          tagline: config.tagline,
          logo_url: config.logo_url,
          no_wa: config.no_wa,
          email_koperasi: config.email_koperasi,
        },
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (err) {
    console.error('[koperasi/auth/me] error:', err);
    return NextResponse.json(
      { authenticated: false, user: null, error: 'Gagal memuat sesi Koperasi.' },
      { status: 500, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
