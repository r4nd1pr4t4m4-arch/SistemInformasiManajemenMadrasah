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

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const updateVoterSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  className: z.string().trim().min(1).max(60).optional(),
  birthPlace: z.string().trim().max(80).optional(),
  birthDate: z.string().trim().optional().nullable(),
  identifierType: z.enum(['nisn', 'nip_nuptk', 'custom']).optional(),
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
    return NextResponse.json({ error: 'ID pemilih tidak valid.' }, { status: 400 });
  }
  const db = createEvotingSupabaseAdminClient();
  const { data: existing } = await db
    .from('evoting_voters')
    .select('id, election_id, identifier')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Pemilih tidak ditemukan.' }, { status: 404 });
  }

  const role = resolveEffectiveRoleForElection(ctx, existing.election_id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mengubah data pemilih.' }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateVoterSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data pembaruan pemilih tidak valid.' },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (d.name !== undefined) payload.name = d.name;
  if (d.className !== undefined) payload.class_name = d.className;
  if (d.birthPlace !== undefined) payload.birth_place = d.birthPlace;
  if (d.birthDate !== undefined) payload.birth_date = d.birthDate || null;
  if (d.identifierType !== undefined) payload.identifier_type = d.identifierType;
  if (d.isActive !== undefined) payload.is_active = d.isActive;

  const { data: updated, error } = await db
    .from('evoting_voters')
    .update(payload)
    .eq('id', id)
    .select(
      'id, election_id, identifier, identifier_type, name, class_name, birth_place, birth_date, has_voted, voted_at, is_active, updated_at'
    )
    .single();

  if (error || !updated) {
    return NextResponse.json(
      { error: 'Gagal memperbarui data pemilih.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await logEvotingActivity({
    electionId: existing.election_id,
    action: 'VOTER_UPDATED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { voterId: id, identifier: existing.identifier },
  });

  return NextResponse.json({ voter: updated }, { headers: NO_STORE_HEADERS });
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const { id } = await context.params;
  if (!isValidEvotingUuid(id)) {
    return NextResponse.json({ error: 'ID pemilih tidak valid.' }, { status: 400 });
  }
  const db = createEvotingSupabaseAdminClient();
  const { data: existing } = await db
    .from('evoting_voters')
    .select('id, election_id, identifier, name, has_voted')
    .eq('id', id)
    .maybeSingle();

  if (!existing) {
    return NextResponse.json({ error: 'Pemilih tidak ditemukan.' }, { status: 404 });
  }

  const role = resolveEffectiveRoleForElection(ctx, existing.election_id);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin menghapus pemilih.' }, { status: 403 });
  }

  if (existing.has_voted) {
    return NextResponse.json(
      { error: 'Pemilih yang sudah menggunakan hak suara tidak dapat dihapus. Reset status voting terlebih dahulu (khusus Superadmin).' },
      { status: 409 }
    );
  }

  const { error } = await db.from('evoting_voters').delete().eq('id', id);
  if (error) {
    return NextResponse.json(
      { error: 'Gagal menghapus data pemilih.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }

  await logEvotingActivity({
    electionId: existing.election_id,
    action: 'VOTER_DELETED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { voterId: id, identifier: existing.identifier, name: existing.name },
  });

  return NextResponse.json({ ok: true }, { headers: NO_STORE_HEADERS });
}
