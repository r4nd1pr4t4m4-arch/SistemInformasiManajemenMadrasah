import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient, resolveEvotingDbError } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { logEvotingActivity } from '@/lib/evoting/audit';
import { isValidEvotingUuid } from '@/lib/evoting/crypto';
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import {
  safeCandidatePhotoUrlSchema,
  safeCandidateR2KeySchema,
  sanitizeCandidateRichField,
} from '@/lib/evoting/candidate-sanitize';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const createCandidateSchema = z.object({
  electionId: z.string().uuid('electionId tidak valid'),
  orderNumber: z.number().int().min(1).max(99).optional(),
  isEmptyBox: z.boolean().optional().default(false),
  name: z.string().trim().min(2, 'Nama kandidat wajib diisi').max(120),
  photoUrl: safeCandidatePhotoUrlSchema.optional().default(''),
  photoR2Key: safeCandidateR2KeySchema.optional().default(''),
  className: z.string().trim().max(60).optional().default(''),
  pairName: z.string().trim().max(120).optional().default(''),
  pairPhotoUrl: safeCandidatePhotoUrlSchema.optional().default(''),
  pairPhotoR2Key: safeCandidateR2KeySchema.optional().default(''),
  pairClassName: z.string().trim().max(60).optional().default(''),
  vision: z.string().trim().max(8000).optional().default(''),
  mission: z.string().trim().max(15000).optional().default(''),
  programs: z.string().trim().max(15000).optional().default(''),
  additionalInfo: z.string().trim().max(8000).optional().default(''),
  isActive: z.boolean().optional().default(true),
});

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const electionId = req.nextUrl.searchParams.get('electionId')?.trim() || '';
  if (!electionId || !isValidEvotingUuid(electionId)) {
    return NextResponse.json(
      { error: 'electionId tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!role) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki akses ke pemilihan ini.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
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
    const diag = resolveEvotingDbError(error, 'Gagal memuat daftar kandidat.');
    return NextResponse.json(
      { error: diag.message },
      { status: diag.status, headers: NO_STORE_HEADERS }
    );
  }

  const normalizedCandidates = (candidates || []).map((c) => ({
    ...c,
    photo_url: toPublicMediaProxyUrl(c.photo_url),
    pair_photo_url: toPublicMediaProxyUrl(c.pair_photo_url),
  }));

  return NextResponse.json(
    {
      election,
      candidates: normalizedCandidates,
      canManage: canManageElection(role),
    },
    { headers: NO_STORE_HEADERS }
  );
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
  const { data: electionRow } = await db
    .from('evoting_elections')
    .select('id')
    .eq('id', d.electionId)
    .maybeSingle();

  if (!electionRow) {
    return NextResponse.json(
      { error: 'Pemilihan tidak ditemukan.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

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
      vision: sanitizeCandidateRichField(d.vision),
      mission: sanitizeCandidateRichField(d.mission),
      programs: sanitizeCandidateRichField(d.programs),
      additional_info: sanitizeCandidateRichField(d.additionalInfo),
      is_active: d.isActive,
    })
    .select('*')
    .single();

  if (error || !data) {
    if (error?.code === '23505') {
      return NextResponse.json(
        { error: `Nomor urut ${orderNumber} sudah digunakan pada pemilihan ini.` },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { error: 'Gagal menambah kandidat.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await logEvotingActivity({
    electionId: d.electionId,
    action: 'CANDIDATE_CREATED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { candidateId: data.id, orderNumber, name: d.name, isEmptyBox: d.isEmptyBox },
  });

  const normalizedCreated = {
    ...data,
    photo_url: toPublicMediaProxyUrl(data.photo_url),
    pair_photo_url: toPublicMediaProxyUrl(data.pair_photo_url),
  };

  return NextResponse.json({ candidate: normalizedCreated }, { status: 201, headers: NO_STORE_HEADERS });
}
