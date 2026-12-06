import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCbtParticipantAvatarUrl,
  buildCbtStudentAvatarUrl,
  getStudentAvatarPalette,
  getStudentInitials,
} from '../../cbt/student-avatar';
import {
  ALUMNI_DOC_MANAGER_ROLES,
  isAlumniGraduationDocType,
  normalizeAlumniIdentityText,
  signAlumniPublicDocToken,
  verifyAlumniPublicDocToken,
} from '../../alumni/graduation-documents';

test('getStudentInitials mengambil 2 huruf dari 2 kata pertama, 2 huruf untuk 1 kata, dan fallback PS', () => {
  assert.equal(getStudentInitials('Ahmad Fauzi'), 'AF');
  assert.equal(getStudentInitials('Ahmad Fauzi Rahman'), 'AF');
  assert.equal(getStudentInitials('  Siti   Nurhaliza  '), 'SN');
  assert.equal(getStudentInitials('Budi'), 'BU');
  assert.equal(getStudentInitials('A'), 'A');
  assert.equal(getStudentInitials(''), 'PS');
  assert.equal(getStudentInitials(null), 'PS');
  assert.equal(getStudentInitials('   '), 'PS');
});

test('getStudentAvatarPalette bersifat deterministik dan menyediakan kelas web & RGB PDF valid', () => {
  const p1 = getStudentAvatarPalette('student-uuid-123');
  const p2 = getStudentAvatarPalette('student-uuid-123');
  const p3 = getStudentAvatarPalette('  STUDENT-UUID-123  ');

  assert.deepEqual(p1, p2);
  assert.deepEqual(p1, p3);
  assert.ok(p1.bgClass.length > 0);
  assert.equal(p1.rgb.length, 3);
  for (const ch of p1.rgb) {
    assert.ok(ch >= 0 && ch <= 255);
  }
});

test('helper URL avatar CBT menyertakan query parameter dengan aman', () => {
  assert.equal(buildCbtStudentAvatarUrl(), '/api/cbt/student/avatar');
  assert.equal(buildCbtStudentAvatarUrl('abc123'), '/api/cbt/student/avatar?v=abc123');
  assert.equal(
    buildCbtParticipantAvatarUrl('sid-1'),
    '/api/cbt/participants/avatar?studentId=sid-1'
  );
  assert.equal(
    buildCbtParticipantAvatarUrl('sid-1', 'v9'),
    '/api/cbt/participants/avatar?studentId=sid-1&v=v9'
  );
});

test('normalizeAlumniIdentityText merapikan spasi dan case-insensitive', () => {
  assert.equal(normalizeAlumniIdentityText('  Siti   Aminah  '), 'siti aminah');
  assert.equal(normalizeAlumniIdentityText('AHMAD FAUZI'), 'ahmad fauzi');
  assert.equal(normalizeAlumniIdentityText(null), '');
  assert.equal(normalizeAlumniIdentityText(undefined), '');
});

test('isAlumniGraduationDocType & ALUMNI_DOC_MANAGER_ROLES sesuai spesifikasi', () => {
  assert.equal(isAlumniGraduationDocType('SKL'), true);
  assert.equal(isAlumniGraduationDocType('IJAZAH'), true);
  assert.equal(isAlumniGraduationDocType('TRANSKRIP_NILAI'), true);
  assert.equal(isAlumniGraduationDocType('KK'), false);
  assert.equal(isAlumniGraduationDocType('LAINNYA'), false);
  assert.equal(isAlumniGraduationDocType('skl'), false);

  assert.deepEqual(
    [...ALUMNI_DOC_MANAGER_ROLES],
    ['SUPERADMIN', 'OPERATOR', 'KEPALA_TU', 'STAF_TU']
  );
});

test('signAlumniPublicDocToken & verifyAlumniPublicDocToken valid, menolak tamper & kedaluwarsa', () => {
  const prevSecret = process.env.ALUMNI_DOC_TOKEN_SECRET;
  process.env.ALUMNI_DOC_TOKEN_SECRET = 'test-alumni-secret-key-at-least-32-chars-long';

  try {
    const studentId = '11111111-2222-3333-4444-555555555555';
    const { token, expiresAt } = signAlumniPublicDocToken(studentId, 900);
    assert.ok(token.includes('.'));
    assert.ok(!Number.isNaN(Date.parse(expiresAt)));

    const verified = verifyAlumniPublicDocToken(token);
    assert.ok(verified);
    assert.equal(verified?.studentId, studentId);
    assert.equal(verified?.scope, 'alumni_grad_docs');

    // Tampered signature harus ditolak
    const [body, sig] = token.split('.');
    const tamperedSig = `${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
    assert.equal(verifyAlumniPublicDocToken(`${body}.${tamperedSig}`), null);

    // Token kedaluwarsa harus ditolak
    const expired = signAlumniPublicDocToken(studentId, -10);
    assert.equal(verifyAlumniPublicDocToken(expired.token), null);

    // Format rusak / kosong harus ditolak
    assert.equal(verifyAlumniPublicDocToken(''), null);
    assert.equal(verifyAlumniPublicDocToken('invalid-token'), null);
    assert.equal(verifyAlumniPublicDocToken(null), null);
  } finally {
    if (prevSecret === undefined) {
      delete process.env.ALUMNI_DOC_TOKEN_SECRET;
    } else {
      process.env.ALUMNI_DOC_TOKEN_SECRET = prevSecret;
    }
  }
});
