import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient, resolveEvotingDbError } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  requiresPanitiaVoterPin,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { getPanitiaGateStatus } from '@/lib/evoting/session';
import {
  decryptEvotingSecret,
  encryptEvotingSecret,
  fingerprintEvotingPin,
  generateEvotingPin5,
  hashEvotingPin,
  isValidEvotingIdentifier,
  isValidEvotingPin5,
  isValidEvotingUuid,
  normalizeEvotingIdentifier,
} from '@/lib/evoting/crypto';
import { logEvotingActivity } from '@/lib/evoting/audit';

const createVoterSchema = z.object({
  electionId: z.string().uuid('electionId tidak valid'),
  identifier: z.string().trim().min(4).max(30),
  identifierType: z.enum(['nisn', 'nip_nuptk', 'custom']).optional().default('nisn'),
  name: z.string().trim().min(2, 'Nama pemilih wajib diisi').max(120),
  className: z.string().trim().min(1, 'Kelas / Unit wajib diisi').max(60),
  birthPlace: z.string().trim().max(80).optional().default(''),
  birthDate: z.string().trim().optional().nullable(),
  pin: z.string().trim().optional(),
  isActive: z.boolean().optional().default(true),
});

export async function GET(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const sp = req.nextUrl.searchParams;
  const electionId = sp.get('electionId')?.trim() || '';
  if (!electionId || !isValidEvotingUuid(electionId)) {
    return NextResponse.json({ error: 'electionId tidak valid.' }, { status: 400 });
  }

  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!role) {
    return NextResponse.json({ error: 'Anda tidak memiliki akses ke pemilihan ini.' }, { status: 403 });
  }

  // Panitia wajib verifikasi PIN 6-digit (sesi 2 menit)
  let gateExpiresAt: number | null = null;
  if (requiresPanitiaVoterPin(role)) {
    const gate = await getPanitiaGateStatus(ctx.session.userId, electionId);
    if (!gate.unlocked) {
      return NextResponse.json(
        {
          error: 'Verifikasi PIN Akses Panitia 6-digit diperlukan untuk membuka data pemilih.',
          requiresPinGate: true,
        },
        { status: 423 }
      );
    }
    gateExpiresAt = gate.expiresAt;
  }

  const search = (sp.get('search') || '').trim().toLowerCase();
  const statusFilter = sp.get('status') || 'all'; // all | voted | not_voted
  const classesParam = (sp.get('classes') || '').trim();
  const selectedClasses = classesParam
    ? classesParam.split(',').map((c) => c.trim()).filter(Boolean)
    : [];
  const page = Math.max(1, Number.parseInt(sp.get('page') || '1', 10) || 1);
  const pageSize = Math.max(10, Math.min(100, Number.parseInt(sp.get('pageSize') || '25', 10) || 25));

  const db = createEvotingSupabaseAdminClient();
  const { data: allRows, error } = await db
    .from('evoting_voters')
    .select('*')
    .eq('election_id', electionId)
    .order('class_name', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    const diag = resolveEvotingDbError(error, 'Gagal memuat daftar pemilih.');
    return NextResponse.json(
      { error: diag.message },
      { status: diag.status, headers: { 'Cache-Control': 'no-store, private' } }
    );
  }

  const rows = allRows || [];
  const activeRows = rows.filter((r) => r.is_active);
  const totalVoters = activeRows.length;
  const votedCount = activeRows.filter((r) => r.has_voted).length;
  const notVotedCount = Math.max(0, totalVoters - votedCount);
  const participationRate = totalVoters > 0 ? Number(((votedCount / totalVoters) * 100).toFixed(2)) : 0;

  // Daftar kelas unik & deteksi duplikat nama/ID lintas seluruh halaman
  const classSet = new Set<string>();
  const idCount = new Map<string, number>();
  for (const r of rows) {
    if (r.class_name) classSet.add(String(r.class_name));
    const norm = String(r.identifier || '').trim().toUpperCase();
    idCount.set(norm, (idCount.get(norm) || 0) + 1);
  }
  const classes = Array.from(classSet).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  const duplicateIdentifiers = Array.from(idCount.entries())
    .filter(([, count]) => count > 1)
    .map(([id]) => id);

  // Filter
  const filtered = rows.filter((r) => {
    if (statusFilter === 'voted' && !r.has_voted) return false;
    if (statusFilter === 'not_voted' && r.has_voted) return false;
    if (selectedClasses.length > 0 && !selectedClasses.includes(String(r.class_name))) {
      return false;
    }
    if (search) {
      const hay = `${r.name} ${r.identifier} ${r.class_name}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const totalFiltered = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const paged = filtered.slice(start, start + pageSize);

  const canSeePin = canManageElection(role) || role === 'panitia';

  const voters = paged.map((r) => {
    let pinPlain = '';
    if (canSeePin && r.pin_encrypted) {
      try {
        pinPlain = decryptEvotingSecret(String(r.pin_encrypted));
      } catch {
        pinPlain = '•••••';
      }
    }
    return {
      id: r.id,
      electionId: r.election_id,
      sourceType: r.source_type,
      identifier: r.identifier,
      identifierType: r.identifier_type,
      name: r.name,
      className: r.class_name,
      birthPlace: r.birth_place || '',
      birthDate: r.birth_date || '',
      pin: canSeePin ? pinPlain : undefined,
      hasVoted: Boolean(r.has_voted),
      votedAt: r.voted_at,
      isActive: Boolean(r.is_active),
    };
  });

  return NextResponse.json({
    voters,
    classes,
    duplicateIdentifiers,
    stats: {
      totalVoters,
      votedCount,
      notVotedCount,
      participationRate,
    },
    pagination: {
      page: safePage,
      pageSize,
      totalItems: totalFiltered,
      totalPages,
    },
    permissions: {
      effectiveRole: role,
      canManage: canManageElection(role),
      canSuperManage: ctx.canSuperManage,
      canSeePin,
      gateExpiresAt,
    },
  },
  { headers: { 'Cache-Control': 'no-store, private' } });
}

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = createVoterSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || 'Data pemilih tidak valid.' },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const role = resolveEffectiveRoleForElection(ctx, d.electionId);
  if (!canManageElection(role)) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin menambah pemilih.' }, { status: 403 });
  }

  const identifier = normalizeEvotingIdentifier(d.identifier);
  if (!isValidEvotingIdentifier(identifier)) {
    return NextResponse.json(
      { error: 'ID Pemilih harus 4–30 karakter alfanumerik (huruf, angka, titik, strip, garis bawah).' },
      { status: 400 }
    );
  }

  const db = createEvotingSupabaseAdminClient();
  const { data: existingPins } = await db
    .from('evoting_voters')
    .select('pin_encrypted')
    .eq('election_id', d.electionId);

  const usedPins = new Set<string>();
  for (const row of existingPins || []) {
    try {
      usedPins.add(decryptEvotingSecret(String(row.pin_encrypted)));
    } catch {
      // ignore
    }
  }

  let pin = d.pin?.trim() || '';
  if (pin) {
    if (!isValidEvotingPin5(pin)) {
      return NextResponse.json({ error: 'PIN harus berupa 5 digit angka.' }, { status: 400 });
    }
    if (usedPins.has(pin)) {
      return NextResponse.json(
        { error: 'PIN tersebut sudah dipakai pemilih lain pada pemilihan ini.' },
        { status: 409 }
      );
    }
  } else {
    pin = generateEvotingPin5(usedPins);
  }

  const { data, error } = await db
    .from('evoting_voters')
    .insert({
      election_id: d.electionId,
      source_type: 'manual',
      identifier,
      identifier_type: d.identifierType,
      name: d.name,
      class_name: d.className,
      birth_place: d.birthPlace,
      birth_date: d.birthDate || null,
      pin_hash: hashEvotingPin(pin),
      pin_encrypted: encryptEvotingSecret(pin),
      pin_fingerprint: fingerprintEvotingPin(d.electionId, pin),
      is_active: d.isActive,
    })
    .select('*')
    .single();

  if (error || !data) {
    if (error?.code === '23505') {
      return NextResponse.json(
        { error: 'ID Pemilih atau PIN sudah terdaftar pada pemilihan ini.' },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: error?.message || 'Gagal menambah pemilih.' }, { status: 500 });
  }

  await logEvotingActivity({
    electionId: d.electionId,
    action: 'VOTER_CREATED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { voterId: data.id, identifier, name: d.name, className: d.className },
  });

  return NextResponse.json({ voter: { ...data, pin } }, { status: 201 });
}
