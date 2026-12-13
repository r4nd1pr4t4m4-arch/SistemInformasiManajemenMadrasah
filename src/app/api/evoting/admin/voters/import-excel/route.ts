import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import {
  decryptEvotingSecret,
  encryptEvotingSecret,
  fingerprintEvotingPin,
  generateEvotingPin5,
  hashEvotingPin,
  isValidEvotingIdentifier,
  isValidEvotingPin5,
  normalizeEvotingIdentifier,
} from '@/lib/evoting/crypto';
import { logEvotingActivity } from '@/lib/evoting/audit';

const importRowSchema = z.object({
  identifier: z.string().trim().min(1),
  identifierType: z.enum(['nisn', 'nip_nuptk', 'custom']).optional().default('nisn'),
  name: z.string().trim().min(1),
  className: z.string().trim().min(1),
  birthPlace: z.string().trim().optional().default(''),
  birthDate: z.string().trim().optional().nullable(),
  pin: z.string().trim().optional().default(''),
});

const importBulkSchema = z.object({
  electionId: z.string().uuid(),
  skipDuplicates: z.boolean().optional().default(true),
  rows: z.array(importRowSchema).min(1).max(500),
});

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = importBulkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data import Excel tidak valid (maks 500 baris).' },
      { status: 400 }
    );
  }

  const { electionId, skipDuplicates, rows } = parsed.data;
  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mengimpor pemilih.' }, { status: 403 });
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: existing } = await db
    .from('evoting_voters')
    .select('identifier, pin_encrypted')
    .eq('election_id', electionId);

  const existingIds = new Set<string>();
  const usedPins = new Set<string>();
  for (const r of existing || []) {
    existingIds.add(normalizeEvotingIdentifier(String(r.identifier)));
    try {
      usedPins.add(decryptEvotingSecret(String(r.pin_encrypted)));
    } catch {
      // ignore
    }
  }

  const toInsert: Array<Record<string, unknown>> = [];
  let skipped = 0;
  const errors: Array<{ row: number; reason: string }> = [];

  for (let i = 0; i < rows.length; i += 1) {
    const rowNum = i + 2; // baris Excel (header = 1)
    const r = rows[i];
    const identifier = normalizeEvotingIdentifier(r.identifier);

    if (!isValidEvotingIdentifier(identifier)) {
      errors.push({ row: rowNum, reason: `ID Pemilih "${r.identifier}" tidak valid (4–30 alfanumerik).` });
      continue;
    }

    if (existingIds.has(identifier)) {
      if (skipDuplicates) {
        skipped += 1;
      } else {
        errors.push({ row: rowNum, reason: `ID Pemilih "${identifier}" sudah terdaftar.` });
      }
      continue;
    }

    let pin = r.pin.trim();
    if (pin) {
      if (/^\d{1,5}$/.test(pin)) {
        pin = pin.padStart(5, '0');
      }
      if (!isValidEvotingPin5(pin)) {
        errors.push({ row: rowNum, reason: `PIN "${r.pin}" harus 5 digit angka.` });
        continue;
      }
      if (usedPins.has(pin)) {
        pin = generateEvotingPin5(usedPins);
      }
    } else {
      pin = generateEvotingPin5(usedPins);
    }

    existingIds.add(identifier);
    usedPins.add(pin);

    toInsert.push({
      election_id: electionId,
      source_type: 'excel',
      identifier,
      identifier_type: r.identifierType,
      name: r.name,
      class_name: r.className,
      birth_place: r.birthPlace || '',
      birth_date: r.birthDate && /^\d{4}-\d{2}-\d{2}$/.test(r.birthDate) ? r.birthDate : null,
      pin_hash: hashEvotingPin(pin),
      pin_encrypted: encryptEvotingSecret(pin),
      pin_fingerprint: fingerprintEvotingPin(electionId, pin),
      is_active: true,
    });
  }

  let inserted = 0;
  for (let i = 0; i < toInsert.length; i += 100) {
    const chunk = toInsert.slice(i, i + 100);
    const { error: insErr } = await db.from('evoting_voters').insert(chunk);
    if (insErr) {
      errors.push({ row: 0, reason: insErr.message });
    } else {
      inserted += chunk.length;
    }
  }

  await logEvotingActivity({
    electionId,
    action: 'VOTERS_IMPORTED_EXCEL',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { inserted, skipped, failed: errors.length },
  });

  return NextResponse.json({
    ok: true,
    inserted,
    skipped,
    failed: errors.length,
    errors: errors.slice(0, 15),
  });
}
