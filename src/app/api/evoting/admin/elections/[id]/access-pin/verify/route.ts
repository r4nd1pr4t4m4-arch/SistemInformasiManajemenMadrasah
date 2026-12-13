import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import {
  EVOTING_PANITIA_GATE_TTL_SECONDS,
  isValidEvotingUuid,
  verifyEvotingPin,
} from '@/lib/evoting/crypto';
import { setPanitiaGateCookie } from '@/lib/evoting/session';
import { logEvotingActivity } from '@/lib/evoting/audit';

export async function POST(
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
  if (!role) {
    return NextResponse.json({ error: 'Anda tidak memiliki akses ke pemilihan ini.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({})) as { pin?: string };
  const pin = String(body.pin || '').trim();
  if (!/^\d{6}$/.test(pin)) {
    return NextResponse.json({ error: 'PIN akses harus terdiri dari 6 digit angka.' }, { status: 400 });
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: row } = await db
    .from('evoting_access_pins')
    .select('pin_hash, expires_at')
    .eq('election_id', id)
    .maybeSingle();

  if (!row || new Date(row.expires_at).getTime() <= Date.now()) {
    return NextResponse.json(
      { error: 'PIN akses sudah kedaluwarsa. Minta PIN terbaru dari Ketua Panitia / Admin.' },
      { status: 401 }
    );
  }

  if (!verifyEvotingPin(pin, row.pin_hash)) {
    return NextResponse.json({ error: 'PIN akses tidak valid.' }, { status: 401 });
  }

  await logEvotingActivity({
    electionId: id,
    action: 'PANITIA_PIN_VERIFIED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
  });

  const expiresAt = Date.now() + EVOTING_PANITIA_GATE_TTL_SECONDS * 1000;
  const res = NextResponse.json(
    {
      ok: true,
      unlocked: true,
      expiresAt,
      ttlSeconds: EVOTING_PANITIA_GATE_TTL_SECONDS,
    },
    { headers: { 'Cache-Control': 'no-store, private' } }
  );

  return setPanitiaGateCookie(res, {
    userId: ctx.session.userId,
    electionId: id,
  });
}
