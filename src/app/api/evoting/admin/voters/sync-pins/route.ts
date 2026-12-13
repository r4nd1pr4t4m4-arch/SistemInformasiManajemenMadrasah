import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  getScopedElectionIds,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import {
  decryptEvotingSecret,
  encryptEvotingSecret,
  fingerprintEvotingPin,
  hashEvotingPin,
} from '@/lib/evoting/crypto';
import { logEvotingActivity } from '@/lib/evoting/audit';

const syncPinsSchema = z.object({
  sourceElectionId: z.string().uuid(),
});

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = syncPinsSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'sourceElectionId tidak valid.' }, { status: 400 });
  }

  const { sourceElectionId } = parsed.data;
  if (!canManageElection(resolveEffectiveRoleForElection(ctx, sourceElectionId))) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin pada pemilihan sumber.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  const scopedIds = getScopedElectionIds(ctx);

  let targetElQuery = db
    .from('evoting_elections')
    .select('id')
    .neq('id', sourceElectionId)
    .in('status', ['draft', 'upcoming', 'active']);

  if (scopedIds !== null) {
    const manageable = scopedIds.filter((eid) =>
      canManageElection(resolveEffectiveRoleForElection(ctx, eid))
    );
    targetElQuery = targetElQuery.in('id', manageable);
  }

  const [{ data: sourceVoters }, { data: targetElections }] = await Promise.all([
    db.from('evoting_voters').select('identifier, pin_encrypted').eq('election_id', sourceElectionId),
    targetElQuery,
  ]);

  const pinByIdentifier = new Map<string, string>();
  for (const sv of sourceVoters || []) {
    try {
      pinByIdentifier.set(String(sv.identifier), decryptEvotingSecret(String(sv.pin_encrypted)));
    } catch {
      // ignore
    }
  }

  const targetIds = (targetElections || []).map((e) => String(e.id));
  let updatedEntries = 0;
  let skippedConflicts = 0;
  const touchedIdentifiers = new Set<string>();

  for (const tid of targetIds) {
    const { data: targetVoters } = await db
      .from('evoting_voters')
      .select('id, identifier, pin_fingerprint')
      .eq('election_id', tid);

    const existingFingerprints = new Map<string, string>();
    for (const tv of targetVoters || []) {
      existingFingerprints.set(String(tv.pin_fingerprint), String(tv.id));
    }

    for (const tv of targetVoters || []) {
      const targetPin = pinByIdentifier.get(String(tv.identifier));
      if (!targetPin) continue;

      const newFp = fingerprintEvotingPin(tid, targetPin);
      if (tv.pin_fingerprint === newFp) continue;

      const conflictOwner = existingFingerprints.get(newFp);
      if (conflictOwner && conflictOwner !== tv.id) {
        skippedConflicts += 1;
        continue;
      }

      const { error } = await db
        .from('evoting_voters')
        .update({
          pin_hash: hashEvotingPin(targetPin),
          pin_encrypted: encryptEvotingSecret(targetPin),
          pin_fingerprint: newFp,
          updated_at: new Date().toISOString(),
        })
        .eq('id', tv.id);

      if (!error) {
        existingFingerprints.set(newFp, String(tv.id));
        updatedEntries += 1;
        touchedIdentifiers.add(String(tv.identifier));
      }
    }
  }

  await logEvotingActivity({
    electionId: sourceElectionId,
    action: 'VOTER_PINS_SYNCED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: {
      targetElectionsCount: targetIds.length,
      updatedEntries,
      uniqueIdentifiers: touchedIdentifiers.size,
      skippedConflicts,
    },
  });

  return NextResponse.json({
    ok: true,
    targetElectionsCount: targetIds.length,
    updatedEntries,
    uniqueIdentifiers: touchedIdentifiers.size,
    skippedConflicts,
  });
}
