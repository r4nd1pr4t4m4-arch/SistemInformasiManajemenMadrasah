import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { createEvotingSupabaseAdminClient, isEvotingSupabaseConfigured } from '@/lib/supabase/evoting-admin';
import {
  EVOTING_PANITIA_GATE_COOKIE,
  EVOTING_PANITIA_GATE_TTL_SECONDS,
  EVOTING_VOTER_COOKIE,
  EVOTING_VOTER_TTL_SECONDS,
  hashSessionToken,
  signPanitiaGateCookie,
  signVoterSessionCookie,
  verifyPanitiaGateCookie,
  verifyVoterSessionCookie,
  type EvotingPanitiaGatePayload,
} from '@/lib/evoting/crypto';

export function setVoterSessionCookie(
  res: NextResponse,
  payload: { sessionId: string; rawToken: string; identifier: string }
): NextResponse {
  const token = signVoterSessionCookie(payload, EVOTING_VOTER_TTL_SECONDS);
  res.cookies.set(EVOTING_VOTER_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: EVOTING_VOTER_TTL_SECONDS,
  });
  return res;
}

export function clearVoterSessionCookie(res: NextResponse): NextResponse {
  res.cookies.set(EVOTING_VOTER_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return res;
}

export function setPanitiaGateCookie(
  res: NextResponse,
  payload: { userId: string; electionId: string }
): NextResponse {
  const token = signPanitiaGateCookie(payload, EVOTING_PANITIA_GATE_TTL_SECONDS);
  res.cookies.set(EVOTING_PANITIA_GATE_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: EVOTING_PANITIA_GATE_TTL_SECONDS,
  });
  return res;
}

export function clearPanitiaGateCookie(res: NextResponse): NextResponse {
  res.cookies.set(EVOTING_PANITIA_GATE_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return res;
}

export async function getPanitiaGateStatus(
  userId: string,
  electionId: string
): Promise<{ unlocked: boolean; expiresAt: number | null }> {
  const cookieStore = await cookies();
  const raw = cookieStore.get(EVOTING_PANITIA_GATE_COOKIE)?.value;
  const payload: EvotingPanitiaGatePayload | null = verifyPanitiaGateCookie(raw);
  if (!payload || payload.userId !== userId || payload.electionId !== electionId) {
    return { unlocked: false, expiresAt: null };
  }
  return { unlocked: true, expiresAt: payload.exp };
}

export interface ActiveVoterSession {
  sessionId: string;
  identifier: string;
  voterIds: string[];
  electionIds: string[];
  expiresAt: string;
}

/**
 * Validasi sesi bilik suara pemilih dari HTTP-only cookie terhadap tabel evoting_voter_sessions.
 */
export async function getCurrentEvotingVoterSession(): Promise<ActiveVoterSession | null> {
  if (!isEvotingSupabaseConfigured()) return null;

  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(EVOTING_VOTER_COOKIE)?.value;
  const parsed = verifyVoterSessionCookie(rawCookie);
  if (!parsed) return null;

  const db = createEvotingSupabaseAdminClient();
  const tokenHash = hashSessionToken(parsed.rawToken);

  const { data: sessionRow } = await db
    .from('evoting_voter_sessions')
    .select('id, identifier, voter_ids, election_ids, expires_at, is_revoked')
    .eq('id', parsed.sessionId)
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (!sessionRow || sessionRow.is_revoked) return null;
  if (new Date(sessionRow.expires_at).getTime() <= Date.now()) return null;

  return {
    sessionId: String(sessionRow.id),
    identifier: String(sessionRow.identifier),
    voterIds: Array.isArray(sessionRow.voter_ids) ? sessionRow.voter_ids.map(String) : [],
    electionIds: Array.isArray(sessionRow.election_ids) ? sessionRow.election_ids.map(String) : [],
    expiresAt: String(sessionRow.expires_at),
  };
}
