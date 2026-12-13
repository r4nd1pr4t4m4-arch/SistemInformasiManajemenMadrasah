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
import { toPublicMediaProxyUrl } from '@/lib/storage/r2-url-helper';
import {
  isOwnedCandidateR2Key,
  safeCandidatePhotoUrlSchema,
  safeCandidateR2KeySchema,
  sanitizeCandidateRichField,
} from '@/lib/evoting/candidate-sanitize';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const updateCandidateSchema = z.object({
  orderNumber: z.number().int().min(1).max(99).optional(),
  isEmptyBox: z.boolean().optional(),
  name: z.string().trim().min(2).max(120).optional(),
  photoUrl: safeCandidatePhotoUrlSchema.optional(),
  photoR2Key: safeCandidateR2KeySchema.optional(),
  className: z.string().trim().max(60).optional(),
  pairName: z.string().trim().max(120).optional(),
  pairPhotoUrl: safeCandidatePhotoUrlSchema.optional(),
  pairPhotoR2Key: safeCandidateR2KeySchema.optional(),
  pairClassName: z.string().trim().max(60).optional(),
  vision: z.string().trim().max(8000).optional(),
  mission: z.string().trim().max(15000).optional(),
  programs: z.string().trim().max(15000).optional(),
  additionalInfo: z.string().trim().max(8000).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID kandidat tidak valid.' }, { status: 400 });
  }
  const db = createEvotingSupabaseAdminClient();
  const { data: existing } = await db
    .from('evoting_candidates')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Kandidat tidak ditemukan.' }, { status: 404 });
  }

  const role = resolveEffectiveRoleForElection(ctx, existing.election_id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mengubah kandidat ini.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateCandidateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data pembaruan kandidat tidak valid.' },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const isEmptyBox = d.isEmptyBox !== undefined ? d.isEmptyBox : Boolean(existing.is_empty_box);

  const updatePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (d.orderNumber !== undefined) updatePayload.order_number = d.orderNumber;
  if (d.isEmptyBox !== undefined) updatePayload.is_empty_box = d.isEmptyBox;
  if (d.name !== undefined) updatePayload.name = d.name;
  if (isEmptyBox) {
    updatePayload.photo_url = '';
    updatePayload.photo_r2_key = '';
    updatePayload.class_name = '';
    updatePayload.pair_name = '';
    updatePayload.pair_photo_url = '';
    updatePayload.pair_photo_r2_key = '';
    updatePayload.pair_class_name = '';
  } else {
    if (d.photoUrl !== undefined) updatePayload.photo_url = d.photoUrl;
    if (d.photoR2Key !== undefined) updatePayload.photo_r2_key = d.photoR2Key;
    if (d.className !== undefined) updatePayload.class_name = d.className;
    if (d.pairName !== undefined) updatePayload.pair_name = d.pairName;
    if (d.pairPhotoUrl !== undefined) updatePayload.pair_photo_url = d.pairPhotoUrl;
    if (d.pairPhotoR2Key !== undefined) updatePayload.pair_photo_r2_key = d.pairPhotoR2Key;
    if (d.pairClassName !== undefined) updatePayload.pair_class_name = d.pairClassName;
  }
  if (d.vision !== undefined) updatePayload.vision = sanitizeCandidateRichField(d.vision);
  if (d.mission !== undefined) updatePayload.mission = sanitizeCandidateRichField(d.mission);
  if (d.programs !== undefined) updatePayload.programs = sanitizeCandidateRichField(d.programs);
  if (d.additionalInfo !== undefined) {
    updatePayload.additional_info = sanitizeCandidateRichField(d.additionalInfo);
  }
  if (d.isActive !== undefined) updatePayload.is_active = d.isActive;

  const { data: updated, error } = await db
    .from('evoting_candidates')
    .update(updatePayload)
    .eq('id', id)
    .select('*')
    .single();

  if (error || !updated) {
    if (error?.code === '23505') {
      return NextResponse.json(
        { error: 'Nomor urut tersebut sudah dipakai kandidat lain pada pemilihan ini.' },
        { status: 409, headers: NO_STORE_HEADERS }
      );
    }
    return NextResponse.json(
      { error: 'Gagal memperbarui kandidat.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  // Bersihkan foto lama di R2 bila diganti atau diubah menjadi Kotak Kosong
  if (isR2Configured()) {
    const oldKeys: string[] = [];
    if (
      existing.photo_r2_key &&
      existing.photo_r2_key !== updated.photo_r2_key &&
      isOwnedCandidateR2Key(String(existing.photo_r2_key))
    ) {
      oldKeys.push(String(existing.photo_r2_key));
    }
    if (
      existing.pair_photo_r2_key &&
      existing.pair_photo_r2_key !== updated.pair_photo_r2_key &&
      isOwnedCandidateR2Key(String(existing.pair_photo_r2_key))
    ) {
      oldKeys.push(String(existing.pair_photo_r2_key));
    }
    if (oldKeys.length > 0) {
      await Promise.allSettled(oldKeys.map((k) => deleteR2Object(k)));
    }
  }

  await logEvotingActivity({
    electionId: existing.election_id,
    action: 'CANDIDATE_UPDATED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { candidateId: id, name: updated.name },
  });

  const normalizedUpdated = {
    ...updated,
    photo_url: toPublicMediaProxyUrl(updated.photo_url),
    pair_photo_url: toPublicMediaProxyUrl(updated.pair_photo_url),
  };

  return NextResponse.json({ candidate: normalizedUpdated }, { headers: NO_STORE_HEADERS });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID kandidat tidak valid.' }, { status: 400 });
  }
  const db = createEvotingSupabaseAdminClient();
  const { data: existing } = await db
    .from('evoting_candidates')
    .select('id, election_id, name, photo_r2_key, pair_photo_r2_key')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Kandidat tidak ditemukan.' }, { status: 404 });
  }

  const role = resolveEffectiveRoleForElection(ctx, existing.election_id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin menghapus kandidat.' }, { status: 403 });
  }

  const { count: voteCount } = await db
    .from('evoting_votes')
    .select('id', { count: 'exact', head: true })
    .eq('candidate_id', id);

  if ((voteCount ?? 0) > 0) {
    return NextResponse.json(
      { error: 'Kandidat yang sudah memiliki suara tidak dapat dihapus.' },
      { status: 409 }
    );
  }

  const { error } = await db.from('evoting_candidates').delete().eq('id', id);
  if (error) {
    return NextResponse.json(
      { error: 'Gagal menghapus kandidat.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  if (isR2Configured()) {
    const keys = [existing.photo_r2_key, existing.pair_photo_r2_key]
      .map((k) => String(k || '').trim())
      .filter((k) => Boolean(k) && isOwnedCandidateR2Key(k));
    await Promise.allSettled(keys.map((k) => deleteR2Object(k)));
  }

  await logEvotingActivity({
    electionId: existing.election_id,
    action: 'CANDIDATE_DELETED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { candidateId: id, name: existing.name },
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
