import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { getEvotingGlobalConfig, getEvotingInstitutionInfo } from '@/lib/evoting/config';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ code: string }> }
) {
  if (!isEvotingSupabaseConfigured()) {
    return NextResponse.json({ error: 'Modul eVoting belum dikonfigurasi.' }, { status: 503 });
  }

  const { code } = await context.params;
  const cleanCode = decodeURIComponent(code || '').trim().toUpperCase();
  if (!cleanCode) {
    return NextResponse.json({ error: 'Kode verifikasi tidak valid.' }, { status: 400 });
  }

  const db = createEvotingSupabaseAdminClient();
  const [{ data: record }, config, institution] = await Promise.all([
    db
      .from('evoting_bap_verifications')
      .select('*')
      .eq('verification_code', cleanCode)
      .maybeSingle(),
    getEvotingGlobalConfig(),
    getEvotingInstitutionInfo(),
  ]);

  if (!record) {
    return NextResponse.json(
      { valid: false, error: 'Kode verifikasi Berita Acara tidak ditemukan dalam sistem.' },
      { status: 404 }
    );
  }

  const { data: election } = await db
    .from('evoting_elections')
    .select('id, show_result_public, status')
    .eq('id', record.election_id)
    .maybeSingle();

  const canOpenPublicResults = Boolean(
    config.ALLOW_PUBLIC_RESULT &&
      election?.show_result_public &&
      (election.status === 'active' || election.status === 'ended')
  );

  return NextResponse.json({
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
  });
}
