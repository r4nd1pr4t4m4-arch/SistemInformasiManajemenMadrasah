import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import { requireEvotingApiAccess } from '@/lib/evoting/access';
import {
  decryptEvotingSecret,
  encryptEvotingSecret,
  fingerprintEvotingPin,
  generateEvotingPin5,
  hashEvotingPin,
  isValidEvotingPin5,
} from '@/lib/evoting/crypto';
import { logEvotingActivity } from '@/lib/evoting/audit';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  if (!ctx.canSuperManage) {
    return NextResponse.json(
      { error: 'Hanya Superadmin yang dapat melakukan Reset PIN pemilih.' },
      { status: 403 }
    );
  }

  const { id } = await context.params;
  const body = (await req.json().catch(() => ({}))) as { newPin?: string };
  const db = createEvotingSupabaseAdminClient();

  const { data: voter } = await db
    .from('evoting_voters')
    .select('id, election_id, identifier, name')
    .eq('id', id)
    .maybeSingle();

  if (!voter) {
    return NextResponse.json({ error: 'Pemilih tidak ditemukan.' }, { status: 404 });
  }

  const { data: existingPins } = await db
    .from('evoting_voters')
    .select('id, pin_encrypted')
    .eq('election_id', voter.election_id);

  const usedPins = new Set<string>();
  for (const r of existingPins || []) {
    if (r.id === voter.id) continue;
    try {
      usedPins.add(decryptEvotingSecret(String(r.pin_encrypted)));
    } catch {
      // ignore
    }
  }

  let pin = String(body.newPin || '').trim();
  if (pin) {
    if (!isValidEvotingPin5(pin)) {
      return NextResponse.json({ error: 'PIN baru harus berupa 5 digit angka.' }, { status: 400 });
    }
    if (usedPins.has(pin)) {
      return NextResponse.json({ error: 'PIN tersebut sudah digunakan pemilih lain.' }, { status: 409 });
    }
  } else {
    pin = generateEvotingPin5(usedPins);
  }

  const { error } = await db
    .from('evoting_voters')
    .update({
      pin_hash: hashEvotingPin(pin),
      pin_encrypted: encryptEvotingSecret(pin),
      pin_fingerprint: fingerprintEvotingPin(voter.election_id, pin),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  await logEvotingActivity({
    electionId: voter.election_id,
    level: 'WARN',
    action: 'VOTER_PIN_RESET',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { voterId: id, identifier: voter.identifier, name: voter.name },
  });

  return NextResponse.json({ ok: true, pin });
}
