import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { logEvotingActivity } from '@/lib/evoting/audit';
import { isValidEvotingUuid } from '@/lib/evoting/crypto';
import { deleteR2Object, isR2Configured } from '@/lib/storage/r2';

const updateElectionSchema = z.object({
  title: z.string().trim().min(5).max(120).optional(),
  description: z.string().trim().max(500).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  status: z.enum(['draft', 'upcoming', 'active', 'ended']).optional(),
  isActive: z.boolean().optional(),
  showResultPublic: z.boolean().optional(),
  candidateMode: z.enum(['pair', 'single']).optional(),
  useClassPoints: z.boolean().optional(),
  classPoints: z.record(z.string(), z.number().int().min(1).max(9999)).optional(),
});

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID pemilihan tidak valid.' }, { status: 400 });
  }
  const role = resolveEffectiveRoleForElection(ctx, id);
  if (!role) {
    return NextResponse.json({ error: 'Anda tidak memiliki akses ke pemilihan ini.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: election } = await db
    .from('evoting_elections')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!election) {
    return NextResponse.json({ error: 'Pemilihan tidak ditemukan.' }, { status: 404 });
  }

  return NextResponse.json(
    {
      election,
      effectiveRole: role,
      canManage: canManageElection(role),
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID pemilihan tidak valid.' }, { status: 400 });
  }
  const role = resolveEffectiveRoleForElection(ctx, id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mengubah pemilihan ini.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateElectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data pembaruan pemilihan tidak valid.' },
      { status: 400 }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: existing } = await db
    .from('evoting_elections')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Pemilihan tidak ditemukan.' }, { status: 404 });
  }

  const d = parsed.data;
  const nextStart = d.startDate ? new Date(d.startDate) : new Date(existing.start_date);
  const nextEnd = d.endDate ? new Date(d.endDate) : new Date(existing.end_date);
  if (Number.isNaN(nextStart.getTime()) || Number.isNaN(nextEnd.getTime()) || nextEnd <= nextStart) {
    return NextResponse.json(
      { error: 'Tanggal selesai harus lebih besar dari tanggal mulai.' },
      { status: 400 }
    );
  }

  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (d.title !== undefined) updatePayload.title = d.title;
  if (d.description !== undefined) updatePayload.description = d.description;
  if (d.startDate !== undefined) updatePayload.start_date = nextStart.toISOString();
  if (d.endDate !== undefined) updatePayload.end_date = nextEnd.toISOString();
  if (d.status !== undefined) updatePayload.status = d.status;
  if (d.isActive !== undefined) updatePayload.is_active = d.isActive;
  if (d.showResultPublic !== undefined) updatePayload.show_result_public = d.showResultPublic;
  if (d.candidateMode !== undefined) updatePayload.candidate_mode = d.candidateMode;
  if (d.useClassPoints !== undefined) updatePayload.use_class_points = d.useClassPoints;
  if (d.classPoints !== undefined) updatePayload.class_points = d.classPoints;

  const { data: updated, error } = await db
    .from('evoting_elections')
    .update(updatePayload)
    .eq('id', id)
    .select('*')
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: 'Gagal memperbarui pemilihan.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await logEvotingActivity({
    electionId: id,
    action: d.status && d.status !== existing.status ? 'ELECTION_STATUS_CHANGED' : 'ELECTION_UPDATED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: {
      previousStatus: existing.status,
      newStatus: updated.status,
      fieldsUpdated: Object.keys(d),
    },
  });

  return NextResponse.json({ election: updated }, { headers: NO_STORE_HEADERS });
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID pemilihan tidak valid.' }, { status: 400 });
  }
  const role = resolveEffectiveRoleForElection(ctx, id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin menghapus pemilihan ini.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({})) as { forceDelete?: boolean; confirmTitle?: string };
  const db = createEvotingSupabaseAdminClient();

  const { data: election } = await db
    .from('evoting_elections')
    .select('id, title')
    .eq('id', id)
    .maybeSingle();

  if (!election) {
    return NextResponse.json({ error: 'Pemilihan tidak ditemukan.' }, { status: 404 });
  }

  const { count: voteCount } = await db
    .from('evoting_votes')
    .select('id', { count: 'exact', head: true })
    .eq('election_id', id);

  if ((voteCount ?? 0) > 0) {
    if (!ctx.canSuperManage || !body.forceDelete) {
      return NextResponse.json(
        {
          error:
            'Pemilihan yang sudah memiliki suara tidak dapat dihapus. Hanya Superadmin yang dapat melakukan Force Delete dengan konfirmasi judul.',
          requiresForceDelete: true,
          voteCount: voteCount ?? 0,
        },
        { status: 409 }
      );
    }
    if (String(body.confirmTitle || '').trim() !== String(election.title).trim()) {
      return NextResponse.json(
        { error: 'Judul konfirmasi Force Delete tidak cocok dengan judul pemilihan.' },
        { status: 400 }
      );
    }
  }

  // Ambil daftar key foto R2 kandidat untuk dibersihkan
  const { data: candidates } = await db
    .from('evoting_candidates')
    .select('photo_r2_key, pair_photo_r2_key')
    .eq('election_id', id);

  // Hapus votes lebih dulu (karena FK candidate_id ON DELETE RESTRICT)
  if ((voteCount ?? 0) > 0) {
    const { error: deleteVotesError } = await db
      .from('evoting_votes')
      .delete()
      .eq('election_id', id);
    if (deleteVotesError) {
      return NextResponse.json(
        { error: 'Gagal menghapus data suara terkait sebelum menghapus pemilihan.' },
        { status: 500, headers: NO_STORE_HEADERS }
      );
    }
  }

  const { error } = await db.from('evoting_elections').delete().eq('id', id);
  if (error) {
    return NextResponse.json(
      { error: 'Gagal menghapus pemilihan.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  // Bersihkan foto R2 secara best-effort
  if (isR2Configured() && candidates?.length) {
    const keys = candidates
      .flatMap((c) => [c.photo_r2_key, c.pair_photo_r2_key])
      .filter((k): k is string => Boolean(k && k.trim()));
    await Promise.allSettled(keys.map((k) => deleteR2Object(k)));
  }

  await logEvotingActivity({
    electionId: null,
    level: (voteCount ?? 0) > 0 ? 'WARN' : 'INFO',
    action: (voteCount ?? 0) > 0 ? 'ELECTION_FORCE_DELETED' : 'ELECTION_DELETED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { deletedElectionId: id, title: election.title, deletedVotes: voteCount ?? 0 },
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
