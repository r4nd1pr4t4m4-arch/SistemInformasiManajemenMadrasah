import test from 'node:test';
import assert from 'node:assert/strict';

process.env.EVOTING_SESSION_SECRET = 'a'.repeat(64);
process.env.EVOTING_CREDENTIAL_ENCRYPTION_KEY = 'b'.repeat(64);

import {
  decryptEvotingSecret,
  encryptEvotingSecret,
  fingerprintEvotingPin,
  generateAccessPin6,
  generateEvotingPin5,
  hashEvotingPin,
  isValidEvotingIdentifier,
  isValidEvotingPin5,
  isValidEvotingUuid,
  normalizeEvotingIdentifier,
  sanitizePostgrestSearch,
  signPanitiaGateCookie,
  signVoterSessionCookie,
  verifyEvotingPin,
  verifyPanitiaGateCookie,
  verifyVoterSessionCookie,
} from '@/lib/evoting/crypto';
import { computeEvotingResultSummary } from '@/lib/evoting/results';
import {
  canManageElection,
  canViewResultsVotes,
  requiresPanitiaVoterPin,
  resolveEffectiveRoleForElection,
  type EvotingAccessContextBase,
} from '@/lib/evoting/rbac-pure';
import { canAccessPortalPath } from '@/lib/auth/rbac';
import type { EvotingCandidateRow, EvotingElectionRow } from '@/lib/evoting/types';

test('eVoting crypto: scrypt hash, AES-256-GCM encrypt/decrypt, and deterministic PIN fingerprint', () => {
  const pin = generateEvotingPin5();
  assert.equal(isValidEvotingPin5(pin), true);

  const hash = hashEvotingPin(pin);
  assert.equal(verifyEvotingPin(pin, hash), true);
  assert.equal(verifyEvotingPin('00000', hash), false);

  const enc = encryptEvotingSecret(pin);
  assert.ok(enc.startsWith('gcm$'));
  assert.equal(decryptEvotingSecret(enc), pin);

  const fp1 = fingerprintEvotingPin('el-1', pin);
  const fp2 = fingerprintEvotingPin('el-1', pin);
  const fpOther = fingerprintEvotingPin('el-2', pin);
  assert.equal(fp1, fp2);
  assert.notEqual(fp1, fpOther);

  const accessPin = generateAccessPin6();
  assert.match(accessPin, /^\d{6}$/);
});

test('eVoting crypto: flexible identifier normalization & signed cookies', () => {
  assert.equal(normalizeEvotingIdentifier('  kmt-001 '), 'KMT-001');
  assert.equal(isValidEvotingIdentifier('0012345678'), true);
  assert.equal(isValidEvotingIdentifier('198501012010011001'), true);
  assert.equal(isValidEvotingIdentifier('KMT-001'), true);
  assert.equal(isValidEvotingIdentifier('ab'), false);

  const voterToken = signVoterSessionCookie({
    sessionId: 's-1',
    rawToken: 'tok-123',
    identifier: '0012345678',
  });
  const parsedVoter = verifyVoterSessionCookie(voterToken);
  assert.equal(parsedVoter?.sessionId, 's-1');
  assert.equal(parsedVoter?.identifier, '0012345678');

  const gateToken = signPanitiaGateCookie({ userId: 'u-1', electionId: 'el-1' });
  const parsedGate = verifyPanitiaGateCookie(gateToken);
  assert.equal(parsedGate?.userId, 'u-1');
  assert.equal(parsedGate?.electionId, 'el-1');
});

test('eVoting RBAC: per-election scoping for panitia, ketua_panitia, viewer, and superadmin', () => {
  const siswaPanitiaCtx: EvotingAccessContextBase = {
    isSuperAdmin: false,
    isGlobalAdmin: false,
    isGlobalViewer: false,
    assignedRoles: { 'el-osim': 'panitia' },
    canEnterModule: true,
    canManageGlobal: false,
    canSuperManage: false,
  };

  assert.equal(resolveEffectiveRoleForElection(siswaPanitiaCtx, 'el-osim'), 'panitia');
  assert.equal(resolveEffectiveRoleForElection(siswaPanitiaCtx, 'el-lain'), null);
  assert.equal(canManageElection('panitia'), false);
  assert.equal(canViewResultsVotes('panitia'), false);
  assert.equal(requiresPanitiaVoterPin('panitia'), true);
  assert.equal(canManageElection('ketua_panitia'), true);
  assert.equal(canViewResultsVotes('viewer'), true);
});

test('eVoting results: class weight points calculation, winner detection, and tie detection', () => {
  const election: EvotingElectionRow = {
    id: 'el-1',
    title: 'Pemilihan Ketua OSIM',
    description: '',
    start_date: '2026-01-01T00:00:00Z',
    end_date: '2026-01-02T00:00:00Z',
    status: 'active',
    is_active: true,
    show_result_public: true,
    candidate_mode: 'pair',
    use_class_points: true,
    class_points: { 'X-A': 1, GTK: 3 },
    created_by: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const candidates: EvotingCandidateRow[] = [
    {
      id: 'c-1',
      election_id: 'el-1',
      order_number: 1,
      is_empty_box: false,
      name: 'Calon A',
      photo_url: '',
      photo_r2_key: '',
      class_name: 'XI-A',
      pair_name: 'Wakil A',
      pair_photo_url: '',
      pair_photo_r2_key: '',
      pair_class_name: 'X-B',
      vision: '',
      mission: '',
      programs: '',
      additional_info: '',
      is_active: true,
      created_at: '',
      updated_at: '',
    },
    {
      id: 'c-2',
      election_id: 'el-1',
      order_number: 2,
      is_empty_box: true,
      name: 'Kotak Kosong',
      photo_url: '',
      photo_r2_key: '',
      class_name: '',
      pair_name: '',
      pair_photo_url: '',
      pair_photo_r2_key: '',
      pair_class_name: '',
      vision: '',
      mission: '',
      programs: '',
      additional_info: '',
      is_active: true,
      created_at: '',
      updated_at: '',
    },
  ];

  const summary = computeEvotingResultSummary({
    election,
    candidates,
    voters: [
      { id: 'v-1', class_name: 'X-A', has_voted: true, is_active: true },
      { id: 'v-2', class_name: 'X-A', has_voted: true, is_active: true },
      { id: 'v-3', class_name: 'GTK', has_voted: true, is_active: true },
      { id: 'v-4', class_name: 'GTK', has_voted: false, is_active: true },
    ],
    votes: [
      { candidate_id: 'c-2', voter_class_snapshot: 'X-A', weight_points_snapshot: 1 },
      { candidate_id: 'c-2', voter_class_snapshot: 'X-A', weight_points_snapshot: 1 },
      { candidate_id: 'c-1', voter_class_snapshot: 'GTK', weight_points_snapshot: 3 },
    ],
  });

  // Calon A punya 1 suara GTK = 3 poin; Kotak Kosong punya 2 suara X-A = 2 poin -> Calon A menang berdasarkan poin
  assert.equal(summary.stats.totalVoters, 4);
  assert.equal(summary.stats.votedCount, 3);
  assert.equal(summary.stats.totalPoints, 5);
  assert.equal(summary.winner?.candidateId, 'c-1');
  assert.equal(summary.winner?.pointTotal, 3);
  assert.equal(summary.isTie, false);
  assert.equal(summary.classBreakdown.length, 2);
});

test('eVoting security hardening: UUID validation, PostgREST sanitization, and Portal RBAC path access', () => {
  assert.equal(isValidEvotingUuid('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidEvotingUuid('not-a-uuid'), false);
  assert.equal(sanitizePostgrestSearch('Ahmad,email.ilike.%admin%()'), 'Ahmademail.ilike.admin');

  // SISWA tanpa penugasan tidak boleh masuk /portal/evoting
  assert.equal(canAccessPortalPath('/portal/evoting', ['SISWA'], { hasEvotingAssignment: false }), false);
  // SISWA pengurus OSIM dengan penugasan boleh masuk /portal/evoting tetapi tetap diblokir dari /portal/evoting/pengaturan
  assert.equal(canAccessPortalPath('/portal/evoting', ['SISWA'], { hasEvotingAssignment: true }), true);
  assert.equal(canAccessPortalPath('/portal/evoting/pemilih', ['SISWA'], { hasEvotingAssignment: true }), true);
  assert.equal(canAccessPortalPath('/portal/evoting/pengaturan', ['SISWA'], { hasEvotingAssignment: true }), false);
  // PEMBINA_OSIM & SUPERADMIN boleh masuk pengaturan global
  assert.equal(canAccessPortalPath('/portal/evoting/pengaturan', ['PEMBINA_OSIM'], {}), true);
  assert.equal(canAccessPortalPath('/portal/evoting/pengaturan', ['SUPERADMIN'], {}), true);
  // KEPALA_LEMBAGA boleh masuk dashboard/hasil tetapi bukan pengaturan global
  assert.equal(canAccessPortalPath('/portal/evoting/hasil', ['KEPALA_LEMBAGA'], {}), true);
  assert.equal(canAccessPortalPath('/portal/evoting/pengaturan', ['KEPALA_LEMBAGA'], {}), false);
});
