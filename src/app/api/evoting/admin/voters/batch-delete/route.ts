import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { logEvotingActivity } from '@/lib/evoting/audit';

const batchDeleteSchema = z.object({
  electionId: z.string().uuid(),
  voterIds: z.array(z.string().uuid()).min(1).max(500),
});

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = batchDeleteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Payload hapus batch tidak valid.' }, { status: 400 });
  }

  const { electionId, voterIds } = parsed.data;
  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin menghapus pemilih.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: rows } = await db
    .from('evoting_voters')
    .select('id, has_voted')
    .eq('election_id', electionId)
    .in('id', voterIds);

  const deletableIds = (rows || []).filter((r) => !r.has_voted).map((r) => String(r.id));
  const skippedVotedCount = (rows || []).filter((r) => r.has_voted).length;

  let deletedCount = 0;
  if (deletableIds.length > 0) {
    const { error } = await db
      .from('evoting_voters')
      .delete()
      .eq('election_id', electionId)
      .in('id', deletableIds);
    if (error) {
      return NextResponse.json(
        { error: 'Gagal menghapus pemilih secara massal.' },
        { status: 500, headers: { 'Cache-Control': 'no-store, private' } }
      );
    }
    deletedCount = deletableIds.length;
  }

  await logEvotingActivity({
    electionId,
    action: 'VOTERS_BATCH_DELETED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { deletedCount, skippedVotedCount },
  });

  return NextResponse.json(
    {
      ok: true,
      deletedCount,
      skippedVotedCount,
    },
    { headers: { 'Cache-Control': 'no-store, private' } }
  );
}
