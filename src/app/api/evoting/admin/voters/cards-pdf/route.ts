import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  requiresPanitiaVoterPin,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { getPanitiaGateStatus } from '@/lib/evoting/session';
import { decryptEvotingSecret } from '@/lib/evoting/crypto';
import { getEvotingInstitutionInfo } from '@/lib/evoting/config';
import { generateVoterCardsPdfBuffer } from '@/lib/evoting/voter-cards-pdf';
import { logEvotingActivity } from '@/lib/evoting/audit';

const cardsPdfSchema = z.object({
  electionId: z.string().uuid(),
  mode: z.enum(['cards', 'pin_list']).optional().default('cards'),
  classes: z.array(z.string()).optional().default([]),
  onlyNotVoted: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = cardsPdfSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Parameter cetak PDF pemilih tidak valid.' }, { status: 400 });
  }

  const { electionId, mode, classes, onlyNotVoted } = parsed.data;
  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!role || (!canManageElection(role) && role !== 'panitia')) {
    return NextResponse.json({ error: 'Anda tidak memiliki izin mencetak Kartu/Daftar PIN Pemilih.' }, { status: 403 });
  }

  if (requiresPanitiaVoterPin(role)) {
    const gate = await getPanitiaGateStatus(ctx.session.userId, electionId);
    if (!gate.unlocked) {
      return NextResponse.json(
        { error: 'Verifikasi PIN Akses Panitia diperlukan untuk mencetak kartu pemilih.' },
        { status: 423 }
      );
    }
  }

  const db = createEvotingSupabaseAdminClient();
  const [{ data: election }, { data: voters, error }, institution] = await Promise.all([
    db.from('evoting_elections').select('title').eq('id', electionId).maybeSingle(),
    db
      .from('evoting_voters')
      .select('identifier, name, class_name, pin_encrypted, has_voted, is_active')
      .eq('election_id', electionId)
      .eq('is_active', true)
      .order('class_name', { ascending: true })
      .order('name', { ascending: true }),
    getEvotingInstitutionInfo(),
  ]);

  if (error || !election) {
    return NextResponse.json({ error: error?.message || 'Pemilihan tidak ditemukan.' }, { status: 404 });
  }

  const filtered = (voters || []).filter((v) => {
    if (onlyNotVoted && v.has_voted) return false;
    if (classes.length > 0 && !classes.includes(String(v.class_name))) return false;
    return true;
  });

  if (filtered.length === 0) {
    return NextResponse.json({ error: 'Tidak ada data pemilih yang sesuai filter untuk dicetak.' }, { status: 400 });
  }

  const items = filtered.map((v) => {
    let pin = '•••••';
    try {
      pin = decryptEvotingSecret(String(v.pin_encrypted));
    } catch {
      // ignore
    }
    return {
      identifier: String(v.identifier),
      name: String(v.name),
      className: String(v.class_name),
      pin,
      hasVoted: Boolean(v.has_voted),
    };
  });

  const appBaseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || req.nextUrl.origin || 'http://localhost:3000';

  const buffer = await generateVoterCardsPdfBuffer({
    electionTitle: String(election.title),
    institutionName: institution.name,
    appBaseUrl,
    mode,
    voters: items,
  });

  await logEvotingActivity({
    electionId,
    action: mode === 'cards' ? 'VOTER_CARDS_PDF_PRINTED' : 'VOTER_PIN_LIST_PDF_PRINTED',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { count: items.length, classes, onlyNotVoted },
  });

  const filePrefix = mode === 'cards' ? 'kartu-pemilih' : 'daftar-pin-pemilih';
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filePrefix}-evoting.pdf"`,
      'Cache-Control': 'no-store',
    },
  });
}
