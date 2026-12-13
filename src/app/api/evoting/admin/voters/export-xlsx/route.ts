import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient } from '@/lib/supabase/evoting-admin';
import {
  canManageElection,
  requireEvotingApiAccess,
  requiresPanitiaVoterPin,
  resolveEffectiveRoleForElection,
} from '@/lib/evoting/access';
import { getPanitiaGateStatus } from '@/lib/evoting/session';
import { decryptEvotingSecret, isValidEvotingUuid } from '@/lib/evoting/crypto';
import { buildVotersXlsxBuffer } from '@/lib/evoting/xlsx-export';
import { logEvotingActivity } from '@/lib/evoting/audit';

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

  if (requiresPanitiaVoterPin(role)) {
    const gate = await getPanitiaGateStatus(ctx.session.userId, electionId);
    if (!gate.unlocked) {
      return NextResponse.json(
        { error: 'Verifikasi PIN Akses Panitia diperlukan untuk mengekspor data pemilih.' },
        { status: 423 }
      );
    }
  }

  const classesParam = (sp.get('classes') || '').trim();
  const selectedClasses = classesParam
    ? classesParam.split(',').map((c) => c.trim()).filter(Boolean)
    : [];
  const statusFilter = sp.get('status') || 'all';

  const db = createEvotingSupabaseAdminClient();
  const [{ data: election }, { data: voters, error }] = await Promise.all([
    db.from('evoting_elections').select('title').eq('id', electionId).maybeSingle(),
    db
      .from('evoting_voters')
      .select('*')
      .eq('election_id', electionId)
      .order('class_name', { ascending: true })
      .order('name', { ascending: true }),
  ]);

  if (error) {
    return NextResponse.json({ error: 'Gagal mengekspor data pemilih.' }, { status: 500 });
  }

  const filtered = (voters || []).filter((v) => {
    if (statusFilter === 'voted' && !v.has_voted) return false;
    if (statusFilter === 'not_voted' && v.has_voted) return false;
    if (selectedClasses.length > 0 && !selectedClasses.includes(String(v.class_name))) {
      return false;
    }
    return true;
  });

  const includePin = canManageElection(role) || role === 'panitia';
  const rows = filtered.map((v) => {
    let pin = '';
    if (includePin && v.pin_encrypted) {
      try {
        pin = decryptEvotingSecret(String(v.pin_encrypted));
      } catch {
        pin = '';
      }
    }
    return {
      identifier: String(v.identifier),
      identifierType: String(v.identifier_type),
      name: String(v.name),
      className: String(v.class_name),
      birthPlace: String(v.birth_place || ''),
      birthDate: v.birth_date ? String(v.birth_date) : '',
      pin: includePin ? pin : undefined,
      hasVoted: Boolean(v.has_voted),
      votedAt: v.voted_at ? String(v.voted_at) : '',
      isActive: Boolean(v.is_active),
    };
  });

  const buffer = buildVotersXlsxBuffer(rows, includePin);
  const slug = String(election?.title || 'evoting')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40);

  await logEvotingActivity({
    electionId,
    action: 'VOTERS_EXPORTED_XLSX',
    actorId: ctx.session.userId,
    actorType: 'admin',
    actorName: ctx.session.fullName || '',
    detail: { count: rows.length, includePin, selectedClasses },
  });

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="daftar-pemilih-${slug}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  });
}
