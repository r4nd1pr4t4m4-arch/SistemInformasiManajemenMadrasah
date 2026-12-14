import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { getEvotingGlobalConfig, getEvotingInstitutionInfo } from '@/lib/evoting/config';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
const SAFE_VERIFY_CODE_REGEX = /^[A-Z0-9_-]{4,64}$/;

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  if (!isEvotingSupabaseConfigured()) {
    return NextResponse.json(
      { valid: false, error: 'Modul eVoting belum dikonfigurasi.' },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const { code } = await context.params;
  let decodedCode = '';
  try {
    decodedCode = decodeURIComponent(code || '');
  } catch {
    return NextResponse.json(
      { valid: false, error: 'Format kode verifikasi tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const cleanCode = decodedCode.trim().toUpperCase();
  if (!cleanCode || !SAFE_VERIFY_CODE_REGEX.test(cleanCode)) {
    return NextResponse.json(
      { valid: false, error: 'Kode verifikasi Berita Acara tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const [{ data: record, error: recordError }, config, institution] = await Promise.all([
    db
      .from('evoting_bap_verifications')
      .select('verification_code, election_id, letter_number, printed_by_name, printed_at, snapshot_json')
      .eq('verification_code', cleanCode)
      .maybeSingle(),
    getEvotingGlobalConfig(),
    getEvotingInstitutionInfo(),
  ]);

  if (recordError) {
    console.error('[eVoting] public/verify DB query error:', recordError.message);
    return NextResponse.json(
      { valid: false, error: 'Gagal memverifikasi dokumen saat ini. Silakan coba lagi.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (!record) {
    return NextResponse.json(
      { valid: false, error: 'Kode verifikasi Berita Acara tidak ditemukan dalam sistem.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const { data: election } = await db
    .from('evoting_elections')
    .select('id, is_active, show_result_public, status')
    .eq('id', record.election_id)
    .maybeSingle();

  const canOpenPublicResults = Boolean(
    !config.MAINTENANCE_MODE &&
      config.ALLOW_PUBLIC_RESULT &&
      election?.is_active &&
      election?.show_result_public &&
      (election.status === 'active' || election.status === 'ended')
  );

  return NextResponse.json(
    {
      valid: true,
      verification: {
        verificationCode: record.verification_code,
        electionId: record.election_id,
        letterNumber: record.letter_number,
        printedByName: record.printed_by_name,
        printedAt: record.printed_at,
        snapshot: record.snapshot_json,
      },
      canOpenPublicResults,
      publicResultUrl: `/evoting/hasil?electionId=${encodeURIComponent(String(record.election_id))}`,
      institution,
    },
    { headers: NO_STORE_HEADERS }
  );
}
