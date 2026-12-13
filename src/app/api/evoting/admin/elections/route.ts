import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient, resolveEvotingDbError } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  canViewResultsVotes,
  getScopedElectionIds,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import { logEvotingActivity } from '@/lib/evoting/audit';
import type { EvotingElectionRow } from '@/lib/evoting/types';

const createElectionSchema = z.object({
  title: z.string().trim().min(5, 'Judul pemilihan minimal 5 karakter').max(120, 'Judul maksimal 120 karakter'),
  description: z.string().trim().max(500).optional().default(''),
  startDate: z.string().min(1, 'Tanggal mulai wajib diisi'),
  endDate: z.string().min(1, 'Tanggal selesai wajib diisi'),
  status: z.enum(['draft', 'upcoming', 'active', 'ended']).optional().default('draft'),
  isActive: z.boolean().optional().default(true),
  showResultPublic: z.boolean().optional().default(false),
  candidateMode: z.enum(['pair', 'single']).optional().default('pair'),
  useClassPoints: z.boolean().optional().default(false),
  classPoints: z.record(z.string(), z.number().int().min(1).max(9999)).optional().default({}),
});

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

export async function GET() {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  await syncEvotingElectionStatusesIfNeeded();
  const db = createEvotingSupabaseAdminClient();
  const scopedIds = getScopedElectionIds(ctx);

  let query = db
    .from('evoting_elections')
    .select('*')
    .order('created_at', { ascending: false });

  if (scopedIds !== null) {
    if (scopedIds.length === 0) {
      return NextResponse.json(
        {
          elections: [],
          canCreate: ctx.canManageGlobal,
          canSuperManage: ctx.canSuperManage,
        },
        { headers: NO_STORE_HEADERS }
      );
    }
    query = query.in('id', scopedIds);
  }

  const { data: electionsRaw, error } = await query;
  if (error) {
    const diag = resolveEvotingDbError(error, 'Gagal memuat daftar pemilihan.');
    return NextResponse.json(
      { error: diag.message },
      { status: diag.status, headers: NO_STORE_HEADERS }
    );
  }

  const elections = (electionsRaw || []) as EvotingElectionRow[];
  const ids = elections.map((e) => e.id);

  // Hitung ringkasan kandidat, pemilih, suara per pemilihan
  const candidateCounts = new Map<string, number>();
  const voterCounts = new Map<string, number>();
  const voteCounts = new Map<string, number>();

  if (ids.length > 0) {
    const [{ data: cRows }, { data: vRows }, { data: vtRows }] = await Promise.all([
      db.from('evoting_candidates').select('election_id').in('election_id', ids),
      db.from('evoting_voters').select('election_id').in('election_id', ids).eq('is_active', true),
      db.from('evoting_votes').select('election_id').in('election_id', ids),
    ]);
    for (const r of cRows || []) {
      const k = String(r.election_id);
      candidateCounts.set(k, (candidateCounts.get(k) || 0) + 1);
    }
    for (const r of vRows || []) {
      const k = String(r.election_id);
      voterCounts.set(k, (voterCounts.get(k) || 0) + 1);
    }
    for (const r of vtRows || []) {
      const k = String(r.election_id);
      voteCounts.set(k, (voteCounts.get(k) || 0) + 1);
    }
  }

  const enriched = elections.map((el) => {
    const effectiveRole = resolveEffectiveRoleForElection(ctx, el.id);
    return {
      ...el,
      effectiveRole,
      canManage: canManageElection(effectiveRole),
      canViewVotes: canViewResultsVotes(effectiveRole),
      candidateCount: candidateCounts.get(el.id) || 0,
      voterCount: voterCounts.get(el.id) || 0,
      voteCount: voteCounts.get(el.id) || 0,
    };
  });

  return NextResponse.json(
    {
      elections: enriched,
      canCreate: ctx.canManageGlobal,
      canSuperManage: ctx.canSuperManage,
    },
    { headers: NO_STORE_HEADERS }
  );
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  if (!ctx.canManageGlobal) {
    return NextResponse.json(
      { error: 'Hanya Admin Global (Superadmin/Operator/Waka Kesiswaan/Pembina OSIM) yang dapat membuat pemilihan baru.' },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = createElectionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data pemilihan tidak valid.' },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const start = new Date(d.startDate);
  const end = new Date(d.endDate);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return NextResponse.json(
      { error: 'Tanggal selesai harus lebih besar dari tanggal mulai.' },
      { status: 400 }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const { data, error } = await db
    .from('evoting_elections')
    .insert({
      title: d.title,
      description: d.description,
      start_date: start.toISOString(),
      end_date: end.toISOString(),
      status: d.status,
      is_active: d.isActive,
      show_result_public: d.showResultPublic,
      candidate_mode: d.candidateMode,
      use_class_points: d.useClassPoints,
      class_points: d.classPoints,
      created_by: ctx.session.userId,
    })
    .select('*')
    .single();

  if (error || !data) {
    return NextResponse.json(
      { error: 'Gagal membuat pemilihan baru.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await logEvotingActivity({
    electionId: data.id,
    action: 'ELECTION_CREATED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { title: d.title, status: d.status, candidateMode: d.candidateMode },
  });

  return NextResponse.json({ election: data }, { status: 201, headers: NO_STORE_HEADERS });
}
