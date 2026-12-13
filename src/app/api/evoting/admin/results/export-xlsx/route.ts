import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canViewResultsVotes,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { fetchElectionResultSummary } from '@/lib/evoting/results';
import { buildResultsXlsxBuffer } from '@/lib/evoting/xlsx-export';
import { logEvotingActivity } from '@/lib/evoting/audit';
import { isValidEvotingUuid } from '@/lib/evoting/crypto';

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const electionId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  if (!electionId || !isValidEvotingUuid(electionId)) {
    return NextResponse.json({ error: 'electionId tidak valid.' }, { status: 400 });
  }

  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!canViewResultsVotes(role)) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin mengekspor perolehan suara pemilihan ini.' },
      { status: 403 }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const summary = await fetchElectionResultSummary(db, electionId);
  if (!summary) {
    return NextResponse.json({ error: 'Pemilihan tidak ditemukan.' }, { status: 404 });
  }

  const buffer = buildResultsXlsxBuffer(summary);
  const slug =
    summary.election.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'pemilihan';

  await logEvotingActivity({
    electionId,
    action: 'RESULTS_EXPORTED_XLSX',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
  });

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="hasil-evoting-${slug}.xlsx"`,
      'Cache-Control': 'no-store, private',
    },
  });
}
