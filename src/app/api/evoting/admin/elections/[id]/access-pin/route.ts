import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import {
  EVOTING_ACCESS_PIN_TTL_SECONDS,
  decryptEvotingSecret,
  encryptEvotingSecret,
  generateAccessPin6,
  hashEvotingPin,
  isValidEvotingUuid,
} from '@/lib/evoting/crypto';
import { logEvotingActivity } from '@/lib/evoting/audit';

async function rotateAccessPin(electionId: string, actorId: string) {
  const db = createEvotingSupabaseAdminClient();
  const pin = generateAccessPin6();
  const expiresAt = new Date(Date.now() + EVOTING_ACCESS_PIN_TTL_SECONDS * 1000).toISOString();

  const { error } = await db.from('evoting_access_pins').upsert(
    {
      election_id: electionId,
      pin_hash: hashEvotingPin(pin),
      pin_encrypted: encryptEvotingSecret(pin),
      expires_at: expiresAt,
      created_by: actorId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'election_id' }
  );

  if (error) throw new Error(error.message);
  return { pin, expiresAt, ttlSeconds: EVOTING_ACCESS_PIN_TTL_SECONDS };
}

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
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Hanya Admin atau Ketua Panitia yang dapat melihat PIN akses.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: electionRow } = await db
    .from('evoting_elections')
    .select('id')
    .eq('id', id)
    .maybeSingle();

  if (!electionRow) {
    return NextResponse.json({ error: 'Pemilihan tidak ditemukan.' }, { status: 404 });
  }

  const { data: existing } = await db
    .from('evoting_access_pins')
    .select('pin_encrypted, expires_at')
    .eq('election_id', id)
    .maybeSingle();

  if (existing && new Date(existing.expires_at).getTime() > Date.now() + 2000) {
    try {
      const pin = decryptEvotingSecret(existing.pin_encrypted);
      return NextResponse.json(
        {
          pin,
          expiresAt: existing.expires_at,
          ttlSeconds: EVOTING_ACCESS_PIN_TTL_SECONDS,
        },
        { headers: { 'Cache-Control': 'no-store, private' } }
      );
    } catch {
      // Fall through to rotate
    }
  }

  try {
    const fresh = await rotateAccessPin(id, ctx.session.userId);
    return NextResponse.json(fresh, { headers: { 'Cache-Control': 'no-store, private' } });
  } catch {
    return NextResponse.json(
      { error: 'Gagal membuat PIN akses panitia.' },
      { status: 500, headers: { 'Cache-Control': 'no-store, private' } }
    );
  }
}

export async function POST(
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
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Hanya Admin atau Ketua Panitia yang dapat merotasi PIN akses.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: electionRow } = await db
    .from('evoting_elections')
    .select('id')
    .eq('id', id)
    .maybeSingle();

  if (!electionRow) {
    return NextResponse.json({ error: 'Pemilihan tidak ditemukan.' }, { status: 404 });
  }

  try {
    const fresh = await rotateAccessPin(id, ctx.session.userId);
    await logEvotingActivity({
      electionId: id,
      action: 'ACCESS_PIN_ROTATED',
      actorId: ctx.session.userId,
      actorType: 'admin',
      actorName: ctx.session.fullName || '',
    });
    return NextResponse.json(fresh, { headers: { 'Cache-Control': 'no-store, private' } });
  } catch {
    return NextResponse.json(
      { error: 'Gagal merotasi PIN akses panitia.' },
      { status: 500, headers: { 'Cache-Control': 'no-store, private' } }
    );
  }
}
