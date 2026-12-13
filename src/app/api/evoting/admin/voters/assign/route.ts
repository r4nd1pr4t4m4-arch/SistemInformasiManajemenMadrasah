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
  generateEvotingPin5,
  hashEvotingPin,
  normalizeEvotingIdentifier,
} from '@/lib/evoting/crypto';
import { logEvotingActivity } from '@/lib/evoting/audit';

const assignSchema = z.object({
  identifier: z.string().trim().min(4).max(30),
  sourceElectionId: z.string().uuid(),
  targetElectionIds: z.array(z.string().uuid()).min(1).max(20),
});

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const rawId = req.nextUrl.searchParams.get('identifier') || '';
  const identifier = normalizeEvotingIdentifier(rawId);
  if (!identifier) {
    return NextResponse.json({ error: 'identifier wajib diisi.' }, { status: 400 });
  }

  const db = createEvotingSupabaseAdminClient();
  const scopedIds = getScopedElectionIds(ctx);

  let elQuery = db.from('evoting_elections').select('id, title, status').order('created_at', { ascending: false });
  if (scopedIds !== null) {
    const manageable = scopedIds.filter((eid) =>
      canManageElection(resolveEffectiveRoleForElection(ctx, eid))
    );
    if (manageable.length === 0) {
      return NextResponse.json(
        { error: 'Tidak ada pemilihan dalam wewenang Anda.' },
        { status: 403, headers: { 'Cache-Control': 'no-store, private' } }
      );
    }
    elQuery = elQuery.in('id', manageable);
  } else if (!ctx.canManageGlobal) {
    // Global viewer (mis. KEPALA_LEMBAGA) hanya boleh assign pada pemilihan di mana ia ditugaskan sbg ketua_panitia
    const manageable = Object.keys(ctx.assignedRoles).filter((eid) =>
      canManageElection(resolveEffectiveRoleForElection(ctx, eid))
    );
    if (manageable.length === 0) {
      return NextResponse.json(
        { error: 'Anda tidak memiliki izin melakukan assign pemilih.' },
        { status: 403, headers: { 'Cache-Control': 'no-store, private' } }
      );
    }
    elQuery = elQuery.in('id', manageable);
  }

  const [{ data: elections }, { data: voters }] = await Promise.all([
    elQuery,
    db.from('evoting_voters').select('*').eq('identifier', identifier),
  ]);

  const allowedSet = new Set((elections || []).map((e) => String(e.id)));
  const matchedVoters = (voters || []).filter((v) => allowedSet.has(String(v.election_id)));

  if (matchedVoters.length === 0) {
    return NextResponse.json(
      { error: `Pemilih dengan ID "${identifier}" tidak ditemukan pada pemilihan dalam wewenang Anda.` },
      { status: 404 }
    );
  }

  const existingElectionIds = new Set(matchedVoters.map((v) => String(v.election_id)));
  const sample = matchedVoters[0];

  return NextResponse.json(
    {
      voter: {
        identifier: sample.identifier,
        identifierType: sample.identifier_type,
        name: sample.name,
        className: sample.class_name,
        sourceElectionId: sample.election_id,
      },
      elections: (elections || []).map((e) => ({
        id: e.id,
        title: e.title,
        status: e.status,
        alreadyAssigned: existingElectionIds.has(String(e.id)),
      })),
    },
    { headers: { 'Cache-Control': 'no-store, private' } }
  );
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = assignSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Data assign pemilih tidak valid.' }, { status: 400 });
  }

  const { sourceElectionId, targetElectionIds } = parsed.data;
  const identifier = normalizeEvotingIdentifier(parsed.data.identifier);

  if (!canManageElection(resolveEffectiveRoleForElection(ctx, sourceElectionId))) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin pada pemilihan sumber.' }, { status: 403 });
  }
  for (const tid of targetElectionIds) {
    if (!canManageElection(resolveEffectiveRoleForElection(ctx, tid))) {
      return NextResponse.json(
        { error: 'Anda hanya dapat men-assign pemilih ke pemilihan yang berada dalam wewenang Anda.' },
        { status: 403 }
      );
    }
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: sourceVoter } = await db
    .from('evoting_voters')
    .select('*')
    .eq('election_id', sourceElectionId)
    .eq('identifier', identifier)
    .maybeSingle();

  if (!sourceVoter) {
    return NextResponse.json({ error: 'Data pemilih sumber tidak ditemukan.' }, { status: 404 });
  }

  let sourcePin = '';
  try {
    sourcePin = decryptEvotingSecret(String(sourceVoter.pin_encrypted));
  } catch {
    sourcePin = generateEvotingPin5();
  }

  const assigned: string[] = [];
  const skipped: string[] = [];
  const failed: Array<{ electionId: string; reason: string }> = [];

  for (const tid of targetElectionIds) {
    const { data: dup } = await db
      .from('evoting_voters')
      .select('id')
      .eq('election_id', tid)
      .eq('identifier', identifier)
      .maybeSingle();

    if (dup) {
      skipped.push(tid);
      continue;
    }

    // Pastikan PIN tidak bentrok di target; jika bentrok, buat PIN baru yang pasti unik di target
    let pinToUse = sourcePin;
    let fp = fingerprintEvotingPin(tid, pinToUse);
    const { data: existingTargetPins } = await db
      .from('evoting_voters')
      .select('pin_fingerprint')
      .eq('election_id', tid);
    const usedTargetFps = new Set((existingTargetPins || []).map((r) => String(r.pin_fingerprint)));

    if (usedTargetFps.has(fp)) {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const candidatePin = generateEvotingPin5();
        const candidateFp = fingerprintEvotingPin(tid, candidatePin);
        if (!usedTargetFps.has(candidateFp)) {
          pinToUse = candidatePin;
          fp = candidateFp;
          break;
        }
      }
    }

    const { error: insErr } = await db.from('evoting_voters').insert({
      election_id: tid,
      source_type: sourceVoter.source_type,
      source_ref_id: sourceVoter.source_ref_id,
      identifier: sourceVoter.identifier,
      identifier_type: sourceVoter.identifier_type,
      name: sourceVoter.name,
      class_name: sourceVoter.class_name,
      birth_place: sourceVoter.birth_place || '',
      birth_date: sourceVoter.birth_date || null,
      pin_hash: hashEvotingPin(pinToUse),
      pin_encrypted: encryptEvotingSecret(pinToUse),
      pin_fingerprint: fingerprintEvotingPin(tid, pinToUse),
      is_active: true,
    });

    if (insErr) {
      failed.push({ electionId: tid, reason: insErr.message });
    } else {
      assigned.push(tid);
    }
  }

  await logEvotingActivity({
    electionId: sourceElectionId,
    action: 'VOTER_ASSIGNED_CROSS_ELECTION',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { identifier, assignedCount: assigned.length, skippedCount: skipped.length },
  });

  return NextResponse.json({
    ok: true,
    assigned,
    skipped,
    failed,
  });
}
