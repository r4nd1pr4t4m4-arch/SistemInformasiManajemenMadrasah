import { NextRequest, NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import { getEvotingGlobalConfig } from '@/lib/evoting/config';
import { syncEvotingElectionStatusesIfNeeded } from '@/lib/evoting/auto-sync';
import {
  EVOTING_VOTER_TTL_SECONDS,
  generateRandomSessionToken,
  hashSessionToken,
  isValidEvotingIdentifier,
  isValidEvotingPin5,
  normalizeEvotingIdentifier,
  verifyEvotingPin,
} from '@/lib/evoting/crypto';
import { setVoterSessionCookie } from '@/lib/evoting/session';
import { logEvotingActivity } from '@/lib/evoting/audit';
import { getRequestClientIp, verifyCaptchaToken } from '@/lib/security/captcha-server';
import type { CaptchaPayload } from '@/lib/security/captcha-types';

const LOCK_MINUTES = 5;
const CAPTCHA_THRESHOLD = 3;

export async function POST(req: NextRequest) {
  if (!isEvotingSupabaseConfigured()) {
    return NextResponse.json({ error: 'Modul eVoting belum dikonfigurasi.' }, { status: 503 });
  }

  await syncEvotingElectionStatusesIfNeeded();
  const config = await getEvotingGlobalConfig();

  if (config.MAINTENANCE_MODE) {
    return NextResponse.json(
      { error: 'Bilik suara eVoting sedang dalam mode pemeliharaan. Silakan coba beberapa saat lagi.' },
      { status: 503 }
    );
  }

  const body = (await req.json().catch(() => ({}))) as {
    identifier?: string;
    pin?: string;
    birthPlace?: string;
    birthDate?: string;
    captcha?: CaptchaPayload | null;
  };

  const identifier = normalizeEvotingIdentifier(body.identifier || '');
  const pin = String(body.pin || '').trim();
  const birthPlace = String(body.birthPlace || '').trim().toLowerCase();
  const birthDate = String(body.birthDate || '').trim();

  if (!isValidEvotingIdentifier(identifier)) {
    return NextResponse.json(
      { error: 'Nomor identitas pemilih (NISN/NIP/ID) harus 4–30 karakter alfanumerik.' },
      { status: 400 }
    );
  }
  if (!isValidEvotingPin5(pin)) {
    return NextResponse.json({ error: 'PIN pemilih harus terdiri dari 5 digit angka.' }, { status: 400 });
  }

  const db = createEvotingSupabaseAdminClient();
  const clientIp = getRequestClientIp(req) || 'unknown';
  const idAttemptKey = `id:${identifier}`;
  const ipAttemptKey = `ip:${clientIp}`;

  // 1. Cek rate limit & status lockout pada KEDUA key (identitas & IP) + kebutuhan CAPTCHA (>= 3 gagal)
  const { data: attemptRows } = await db
    .from('evoting_login_attempts')
    .select('key, failed_count, locked_until')
    .in('key', [idAttemptKey, ipAttemptKey]);

  const idRow = (attemptRows || []).find((r) => r.key === idAttemptKey);
  const ipRow = (attemptRows || []).find((r) => r.key === ipAttemptKey);
  const idFailed = Number(idRow?.failed_count || 0);
  const ipFailed = Number(ipRow?.failed_count || 0);
  const failedCount = Math.max(idFailed, ipFailed);

  const lockTimes = [idRow?.locked_until, ipRow?.locked_until]
    .filter((t): t is string => Boolean(t))
    .map((t) => new Date(t).getTime())
    .filter((ms) => ms > Date.now());

  if (lockTimes.length > 0) {
    const maxLock = Math.max(...lockTimes);
    const remainingSec = Math.ceil((maxLock - Date.now()) / 1000);
    return NextResponse.json(
      {
        error: `Terlalu banyak percobaan gagal. Silakan tunggu ${Math.ceil(remainingSec / 60)} menit lagi.`,
        requiresCaptcha: true,
        lockedUntil: new Date(maxLock).toISOString(),
      },
      { status: 429 }
    );
  }

  // Smart Captcha (mode senyap/invisible) selalu aktif sejak percobaan ke-1
  const capRes = await verifyCaptchaToken(body.captcha, req, { action: 'evoting_login' });
  if (!capRes.success) {
    return NextResponse.json(
      {
        error: capRes.error || 'Verifikasi keamanan (Smart Security) diperlukan.',
        requiresCaptcha: true,
        failedCount,
        turnstileUnavailable: Boolean(capRes.turnstileUnavailable),
      },
      { status: 403 }
    );
  }

  const recordFailure = async (message: string, status = 401) => {
    const nextIdCount = idFailed + 1;
    const nextIpCount = ipFailed + 1;
    const nextCount = Math.max(nextIdCount, nextIpCount);
    const shouldLockId = nextIdCount >= config.MAX_LOGIN_ATTEMPTS;
    const shouldLockIp = nextIpCount >= config.MAX_LOGIN_ATTEMPTS * 2;
    const shouldLock = shouldLockId || shouldLockIp;
    const lockIso = new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString();
    const nowIso = new Date().toISOString();

    await db.from('evoting_login_attempts').upsert(
      [
        {
          key: idAttemptKey,
          failed_count: nextIdCount,
          locked_until: shouldLockId ? lockIso : null,
          updated_at: nowIso,
        },
        {
          key: ipAttemptKey,
          failed_count: nextIpCount,
          locked_until: shouldLockIp ? lockIso : null,
          updated_at: nowIso,
        },
      ],
      { onConflict: 'key' }
    );

    return NextResponse.json(
      {
        error: shouldLock
          ? `${message} Akun terkunci sementara selama ${LOCK_MINUTES} menit.`
          : message,
        requiresCaptcha: nextCount >= CAPTCHA_THRESHOLD,
        failedCount: nextCount,
      },
      { status: shouldLock ? 429 : status }
    );
  };

  // 2. Cari pemilihan yang sedang aktif
  const { data: activeElections } = await db
    .from('evoting_elections')
    .select('id, title, start_date, end_date, status, is_active')
    .eq('status', 'active')
    .eq('is_active', true);

  if (!activeElections || activeElections.length === 0) {
    return NextResponse.json(
      { error: 'Saat ini tidak ada pemilihan yang sedang berlangsung.' },
      { status: 400 }
    );
  }

  const activeElectionIds = activeElections.map((e) => String(e.id));

  // 3. Cari seluruh entri pemilih dengan identifier sama di pemilihan aktif
  const { data: voterRows } = await db
    .from('evoting_voters')
    .select('*')
    .eq('identifier', identifier)
    .eq('is_active', true)
    .in('election_id', activeElectionIds);

  if (!voterRows || voterRows.length === 0) {
    return recordFailure('Kombinasi Identitas Pemilih dan PIN tidak cocok dengan data pemilihan aktif.');
  }

  // 4. Filter pemilihan yang PIN-nya cocok (mendukung multi-election)
  const matchedVoters = voterRows.filter((v) => verifyEvotingPin(pin, String(v.pin_hash)));
  if (matchedVoters.length === 0) {
    return recordFailure('Kombinasi Identitas Pemilih dan PIN tidak cocok dengan data pemilihan aktif.');
  }

  // 5. Validasi field login dinamis (Tempat Lahir / Tanggal Lahir) bila diaktifkan secara global
  const requiredFields = config.VOTER_LOGIN_FIELDS;
  const primaryVoter = matchedVoters[0];
  const expectedBirthPlace = matchedVoters
    .map((v) => String(v.birth_place || '').trim().toLowerCase())
    .find(Boolean);
  const expectedBirthDate = matchedVoters
    .map((v) => String(v.birth_date || '').trim().slice(0, 10))
    .find(Boolean);

  if (requiredFields.includes('birthPlace') && expectedBirthPlace) {
    if (!birthPlace || birthPlace !== expectedBirthPlace) {
      return recordFailure('Tempat lahir tidak sesuai dengan data pemilih.');
    }
  }
  if (requiredFields.includes('birthDate') && expectedBirthDate) {
    if (!birthDate || birthDate !== expectedBirthDate) {
      return recordFailure('Tanggal lahir tidak sesuai dengan data pemilih.');
    }
  }

  // Login berhasil -> bersihkan counter percobaan gagal identitas ini
  if (idFailed > 0) {
    await db.from('evoting_login_attempts').delete().eq('key', idAttemptKey);
  }

  // Single-session enforcement: cabut sesi aktif sebelumnya untuk identifier ini
  await db
    .from('evoting_voter_sessions')
    .update({ is_revoked: true })
    .eq('identifier', identifier)
    .eq('is_revoked', false);

  const rawToken = generateRandomSessionToken();
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + EVOTING_VOTER_TTL_SECONDS * 1000).toISOString();
  const voterIds = matchedVoters.map((v) => String(v.id));
  const electionIds = matchedVoters.map((v) => String(v.election_id));

  const { data: sessionRow, error: sessErr } = await db
    .from('evoting_voter_sessions')
    .insert({
      token_hash: tokenHash,
      identifier,
      voter_ids: voterIds,
      election_ids: electionIds,
      expires_at: expiresAt,
      is_revoked: false,
    })
    .select('id')
    .single();

  if (sessErr || !sessionRow) {
    return NextResponse.json({ error: 'Gagal membuat sesi bilik suara.' }, { status: 500 });
  }

  const allVoted = matchedVoters.every((v) => Boolean(v.has_voted));

  await logEvotingActivity({
    electionId: electionIds[0] || null,
    action: 'VOTER_LOGIN',
    actorId: primaryVoter.id,
    actorType: 'voter',
    actorName: String(primaryVoter.name),
    detail: { identifier, electionCount: electionIds.length, allVoted },
  });

  const res = NextResponse.json(
    {
      ok: true,
      allVoted,
      redirectTo: allVoted ? '/evoting/sukses' : '/evoting/bilik',
      voter: {
        identifier,
        name: primaryVoter.name,
        className: primaryVoter.class_name,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );

  return setVoterSessionCookie(res, {
    sessionId: String(sessionRow.id),
    rawToken,
    identifier,
  });
}
