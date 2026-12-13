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
import { getEvotingGlobalConfig, getEvotingInstitutionInfo } from '@/lib/evoting/config';
import { generateVoterCardsPdfBuffer } from '@/lib/evoting/voter-cards-pdf';
import { buildEvotingPdfFilename, loadServerPdfImage } from '@/lib/evoting/pdf-image-helper';
import { logEvotingActivity } from '@/lib/evoting/audit';

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store, private' } as const;

const cardsPdfSchema = z.object({
  electionId: z.string().uuid(),
  mode: z.enum(['cards', 'pin_list']).optional().default('cards'),
  classes: z.array(z.string().trim().max(80)).max(100).optional().default([]),
  statusFilter: z.enum(['all', 'voted', 'not_voted']).optional(),
  onlyNotVoted: z.boolean().optional().default(false),
  search: z.string().trim().max(120).optional().default(''),
});

export async function POST(req: NextRequest) {
  const { ctx, errorResponse } = await requireEvotingApiAccess();
  if (errorResponse) return errorResponse;

  const body = await req.json().catch(() => null);
  const parsed = cardsPdfSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Parameter cetak PDF pemilih tidak valid.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { electionId, mode, classes, onlyNotVoted, search } = parsed.data;
  const effectiveStatusFilter: 'all' | 'voted' | 'not_voted' =
    parsed.data.statusFilter ?? (onlyNotVoted ? 'not_voted' : 'all');

  const role = resolveEffectiveRoleForElection(ctx, electionId);
  if (!role || (!canManageElection(role) && role !== 'panitia')) {
    return NextResponse.json(
      { error: 'Anda tidak memiliki izin mencetak Kartu/Daftar PIN Pemilih.' },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  if (requiresPanitiaVoterPin(role)) {
    const gate = await getPanitiaGateStatus(ctx.session.userId, electionId);
    if (!gate.unlocked) {
      return NextResponse.json(
        { error: 'Verifikasi PIN Akses Panitia diperlukan untuk mencetak kartu pemilih.' },
        { status: 423, headers: NO_STORE_HEADERS }
      );
    }
  }

  const db = createEvotingSupabaseAdminClient();
  const [
    { data: election },
    { data: voters, error },
    { data: ketuaRow },
    institution,
    globalConfig,
  ] = await Promise.all([
    db
      .from('evoting_elections')
      .select('title, start_date, end_date')
      .eq('id', electionId)
      .maybeSingle(),
    db
      .from('evoting_voters')
      .select('identifier, name, class_name, pin_encrypted, has_voted, is_active')
      .eq('election_id', electionId)
      .eq('is_active', true)
      .order('name', { ascending: true }),
    db
      .from('evoting_committee_assignments')
      .select('user_name_snapshot')
      .eq('election_id', electionId)
      .eq('role', 'ketua_panitia')
      .eq('is_active', true)
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    getEvotingInstitutionInfo(),
    getEvotingGlobalConfig(),
  ]);

  if (error || !election) {
    return NextResponse.json(
      { error: error?.message || 'Pemilihan tidak ditemukan.' },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const searchLower = search.trim().toLowerCase();
  const filtered = (voters || []).filter((v) => {
    if (effectiveStatusFilter === 'not_voted' && v.has_voted) return false;
    if (effectiveStatusFilter === 'voted' && !v.has_voted) return false;
    if (classes.length > 0 && !classes.includes(String(v.class_name))) return false;
    if (searchLower) {
      const hay = `${v.name || ''} ${v.identifier || ''} ${v.class_name || ''}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    return NextResponse.json(
      { error: 'Tidak ada data pemilih yang sesuai filter untuk dicetak.' },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  // Pastikan urutan selalu berdasarkan Nama Lengkap (A-Z)
  filtered.sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' })
  );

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

  const [institutionLogo, secondaryLogo] = await Promise.all([
    loadServerPdfImage(institution.logoUrl),
    mode === 'cards' && globalConfig.PDF_CARD_LOGO_LAYOUT !== 'inst_left_only'
      ? loadServerPdfImage(globalConfig.PDF_SECONDARY_LOGO_URL)
      : Promise.resolve(null),
  ]);

  const appBaseUrl =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || req.nextUrl.origin || 'http://localhost:3000';

  const buffer = await generateVoterCardsPdfBuffer({
    electionTitle: String(election.title),
    electionStartDate: election.start_date ? String(election.start_date) : null,
    electionEndDate: election.end_date ? String(election.end_date) : null,
    institution,
    institutionLogo,
    secondaryLogo,
    kopTopLines: globalConfig.PDF_KOP_TOP_LINES,
    cardLogoLayout: globalConfig.PDF_CARD_LOGO_LAYOUT,
    ketuaPanitiaName: ketuaRow?.user_name_snapshot ? String(ketuaRow.user_name_snapshot) : '',
    printedByName: ctx.session.fullName || '',
    filterSummary: {
      classes,
      statusFilter: effectiveStatusFilter,
      search,
    },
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
    detail: {
      count: items.length,
      classes,
      statusFilter: effectiveStatusFilter,
      search: search || undefined,
    },
  });

  const fileName = buildEvotingPdfFilename({
    prefix: mode === 'cards' ? 'kartu-pemilih' : 'daftar-pin',
    electionTitle: String(election.title),
    classes,
    statusFilter: effectiveStatusFilter,
  });

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store, private',
    },
  });
}
