import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { logEvotingActivity } from '@/lib/evoting/audit';

const createCandidateSchema = z.object({
  electionId: z.string().uuid('electionId tidak valid'),
  orderNumber: z.number().int().min(1).max(99).optional(),
  isEmptyBox: z.boolean().optional().default(false),
  name: z.string().trim().min(2, 'Nama kandidat wajib diisi').max(120),
  photoUrl: z.string().trim().optional().default(''),
  photoR2Key: z.string().trim().optional().default(''),
  className: z.string().trim().max(60).optional().default(''),
  pairName: z.string().trim().max(120).optional().default(''),
  pairPhotoUrl: z.string().trim().optional().default(''),
  pairPhotoR2Key: z.string().trim().optional().default(''),
  pairClassName: z.string().trim().max(60).optional().default(''),
  vision: z.string().trim().max(2000).optional().default(''),
  mission: z.string().trim().max(4000).optional().default(''),
  programs: z.string().trim().max(4000).optional().default(''),
  additionalInfo: z.string().trim().max(2000).optional().default(''),
  isActive: z.boolean().optional().default(true),
});

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const electionId = req.nextUrl.searchParams.get('electionId');
  if (!electionId) {
    return NextResponse.json({ error: 'electionId wajib diisi.' }, { status: 400 });
  }

  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!role) {
    return NextResponse.json({ error: 'Anda tidak memiliki akses ke pemilihan ini.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  const [{ data: election }, { data: candidates, error }] = await Promise.all([
    db.from('evoting_elections').select('id, title, candidate_mode, status').eq('id', electionId).maybeSingle(),
    db
      .from('evoting_candidates')
      .select('*')
      .eq('election_id', electionId)
      .order('order_number', { ascending: true }),
  ]);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({
    election,
    candidates: candidates || [],
    canManage: canManageElection(role),
  });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = createCandidateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data kandidat tidak valid.' },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const role = resolveEffectiveRoleForElection(ctx, d.electionId);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin menambah kandidat.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  let orderNumber = d.orderNumber;
  if (!orderNumber) {
    const { data: existing } = await db
      .from('evoting_candidates')
      .select('order_number')
      .eq('election_id', d.electionId)
      .order('order_number', { ascending: false })
      .limit(1);
    orderNumber = existing?.[0]?.order_number ? Number(existing[0].order_number) + 1 : 1;
  }

  const { data, error } = await db
    .from('evoting_candidates')
    .insert({
      election_id: d.electionId,
      order_number: orderNumber,
      is_empty_box: d.isEmptyBox,
      name: d.name,
      photo_url: d.isEmptyBox ? '' : d.photoUrl,
      photo_r2_key: d.isEmptyBox ? '' : d.photoR2Key,
      class_name: d.isEmptyBox ? '' : d.className,
      pair_name: d.isEmptyBox ? '' : d.pairName,
      pair_photo_url: d.isEmptyBox ? '' : d.pairPhotoUrl,
      pair_photo_r2_key: d.isEmptyBox ? '' : d.pairPhotoR2Key,
      pair_class_name: d.isEmptyBox ? '' : d.pairClassName,
      vision: d.vision,
      mission: d.mission,
      programs: d.programs,
      additional_info: d.additionalInfo,
      is_active: d.isActive,
    })
    .select('*')
    .single();

  if (error || !data) {
    if (error?.code === '23505') {
      return NextResponse.json(
        { error: `Nomor urut ${orderNumber} sudah digunakan pada pemilihan ini.` },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: error?.message || 'Gagal menambah kandidat.' }, { status: 500 });
  }

  await logEvotingActivity({
    electionId: d.electionId,
    action: 'CANDIDATE_CREATED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { candidateId: data.id, orderNumber, name: d.name, isEmptyBox: d.isEmptyBox },
  });

  return NextResponse.json({ candidate: data }, { status: 201 });
}
