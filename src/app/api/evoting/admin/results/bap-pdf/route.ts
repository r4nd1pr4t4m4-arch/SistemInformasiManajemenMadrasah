import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canViewResultsVotes,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { fetchElectionResultSummary } from '@/lib/evoting/results';
import { getEvotingGlobalConfig, getEvotingInstitutionInfo } from '@/lib/evoting/config';
import { generateVerificationCode } from '@/lib/evoting/crypto';
import { generateBapPdfBuffer } from '@/lib/evoting/bap-pdf';
import { buildEvotingPdfFilename, loadServerPdfImage } from '@/lib/evoting/pdf-image-helper';
import { logEvotingActivity } from '@/lib/evoting/audit';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const bapPdfSchema = z.object({
  electionId: z.string().uuid(),
  letterNumber: z.string().trim().max(120).optional().default(''),
  ketuaPanitiaName: z.string().trim().max(120).optional().default(''),
  pembinaName: z.string().trim().max(120).optional().default(''),
  headmasterName: z.string().trim().max(120).optional().default(''),
  headmasterNip: z.string().trim().max(60).optional().default(''),
});

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = bapPdfSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Parameter cetak Berita Acara PDF tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const d = parsed.data;
  const role = resolveEffectiveRoleForElection(ctx, d.electionId);
  if (!canViewResultsVotes(role)) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin mencetak Berita Acara Hasil Pemilihan.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const [summary, institution, globalConfig] = await Promise.all([
    fetchElectionResultSummary(db, d.electionId),
    getEvotingInstitutionInfo(),
    getEvotingGlobalConfig(),
  ]);

  if (!summary) {
    return NextResponse.json(
      { error: 'Pemilihan tidak ditemukan.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const verificationCode = generateVerificationCode();
  const appBaseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || req.nextUrl.origin || 'http://localhost:3000';
  const verificationUrl = `${appBaseUrl.replace(/\/$/, '')}/evoting/verifikasi/${encodeURIComponent(verificationCode)}`;

  const signers = {
    ketuaPanitiaName: d.ketuaPanitiaName || ctx.session.fullName || '',
    pembinaName: d.pembinaName || '',
    headmasterName: d.headmasterName || institution.headmasterName || '',
    headmasterNip: d.headmasterNip || institution.headmasterNip || '',
  };

  // Simpan snapshot verifikasi QR ke evoting_bap_verifications
  const snapshotJson = {
    electionId: summary.election.id,
    electionTitle: summary.election.title,
    startDate: summary.election.startDate,
    endDate: summary.election.endDate,
    status: summary.election.status,
    useClassPoints: summary.election.useClassPoints,
    stats: summary.stats,
    candidates: summary.candidates.map((c) => ({
      orderNumber: c.orderNumber,
      name: c.name,
      pairName: c.pairName,
      isEmptyBox: c.isEmptyBox,
      voteCount: c.voteCount,
      votePercentage: c.votePercentage,
      pointTotal: c.pointTotal,
      pointPercentage: c.pointPercentage,
      rank: c.rank,
    })),
    winner: summary.winner
      ? {
          orderNumber: summary.winner.orderNumber,
          name: summary.winner.name,
          pairName: summary.winner.pairName,
          voteCount: summary.winner.voteCount,
          pointTotal: summary.winner.pointTotal,
        }
      : null,
    isTie: summary.isTie,
    signers,
    institutionName: institution.name,
  };

  const { error: verifError } = await db.from('evoting_bap_verifications').insert({
    verification_code: verificationCode,
    election_id: d.electionId,
    letter_number: d.letterNumber || '',
    printed_by: ctx.session.userId,
    printed_by_name: ctx.session.fullName || '',
    snapshot_json: snapshotJson,
  });

  if (verifError) {
    return NextResponse.json(
      { error: 'Gagal menyimpan kode verifikasi Berita Acara. Silakan coba lagi.' },
      { status: 500, headers: { 'Cache-Control': 'no-store, private' } }
    );
  }

  const institutionLogo = await loadServerPdfImage(institution.logoUrl);

  const buffer = await generateBapPdfBuffer({
    summary,
    institution,
    institutionLogo,
    kopTopLines: globalConfig.PDF_KOP_TOP_LINES,
    letterNumber: d.letterNumber,
    verificationCode,
    verificationUrl,
    signers,
  });

  await logEvotingActivity({
    electionId: d.electionId,
    action: 'BAP_PDF_PRINTED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { verificationCode, letterNumber: d.letterNumber },
  });

  const fileName = buildEvotingPdfFilename({
    prefix: 'berita-acara',
    electionTitle: summary.election.title,
  });

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store, private',
    },
  });
}
