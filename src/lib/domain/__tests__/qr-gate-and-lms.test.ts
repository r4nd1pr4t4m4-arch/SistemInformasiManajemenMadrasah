import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildGateAttendanceNotes,
  normalizeGateRef,
  resolveGateConfirmedByRole,
} from '../qr-gate';
import { buildVerificationUrl, extractVerificationParams } from '../../verification/document-verify';

describe('QR Gerbang helpers (GTK & Siswa)', () => {
  it('mengekstrak UUID GTK dari URL verifikasi lengkap dengan type=KARTU_GTK', () => {
    const uuid = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d';
    const url = buildVerificationUrl({ ref: uuid, type: 'KARTU_GTK', origin: 'https://madrasah.sch.id' });
    const norm = normalizeGateRef(url);

    assert.equal(norm.valid, true);
    assert.equal(norm.cleanRef, uuid);
    assert.equal(norm.compactRef, uuid);
    assert.equal(norm.isUuid, true);
    assert.equal(norm.typeHint, 'KARTU_GTK');
  });

  it('mendukung NIP berformat spasi dalam URL verifikasi maupun input mentah', () => {
    const formattedNip = '19850101 201001 1 001';
    const url = buildVerificationUrl({
      ref: formattedNip,
      type: 'KARTU_GTK',
      origin: 'https://madrasah.sch.id',
    });

    const normFromUrl = normalizeGateRef(url);
    assert.equal(normFromUrl.valid, true);
    assert.equal(normFromUrl.cleanRef, '19850101 201001 1 001');
    assert.equal(normFromUrl.compactRef, '198501012010011001');
    assert.equal(normFromUrl.isUuid, false);
    assert.equal(normFromUrl.typeHint, 'KARTU_GTK');

    const normRaw = normalizeGateRef('  19850101   201001 1 001  ');
    assert.equal(normRaw.valid, true);
    assert.equal(normRaw.cleanRef, '19850101 201001 1 001');
    assert.equal(normRaw.compactRef, '198501012010011001');
  });

  it('mendukung payload legacy SIMMS:GTK:<ref> dan SIMMS:STUDENT:<token>:<nis>', () => {
    const gtkLegacy = normalizeGateRef('SIMMS:GTK:1234567890123456');
    assert.equal(gtkLegacy.valid, true);
    assert.equal(gtkLegacy.cleanRef, '1234567890123456');
    assert.equal(gtkLegacy.typeHint, 'KARTU_GTK');

    const studentLegacy = extractVerificationParams('SIMMS:STUDENT:QR-TOKEN-01:2024001');
    assert.equal(studentLegacy.ref, 'QR-TOKEN-01');
    assert.equal(studentLegacy.type, 'KARTU_SISWA');
  });

  it('menolak karakter berbahaya serta ref kosong atau spasi saja', () => {
    for (const bad of [
      '12345,is_active.eq.false',
      "12345'; DROP TABLE students;--",
      '12345(test)',
      'a',
      '   ',
      'https://madrasah.sch.id/verifikasi?ref=+++&type=KARTU_GTK',
    ]) {
      assert.equal(normalizeGateRef(bad).valid, false, `Expected invalid for ${bad}`);
    }
  });

  it('menormalisasi URL dengan spasi ter-encode + dan multi-spasi internal', () => {
    const norm = normalizeGateRef(
      'https://madrasah.sch.id/verifikasi?ref=19850101+201001++1+001&type=kartu_gtk'
    );
    assert.equal(norm.valid, true);
    assert.equal(norm.cleanRef, '19850101 201001 1 001');
    assert.equal(norm.compactRef, '198501012010011001');
    assert.equal(norm.typeHint, 'KARTU_GTK');
  });

  it('memetakan peran petugas ke constraint confirmed_by_role (ADMIN atau GURU_PIKET)', () => {
    assert.equal(resolveGateConfirmedByRole(['SUPERADMIN']), 'ADMIN');
    assert.equal(resolveGateConfirmedByRole(['OPERATOR']), 'ADMIN');
    assert.equal(resolveGateConfirmedByRole(['STAF_TU']), 'ADMIN');
    assert.equal(resolveGateConfirmedByRole(['WAKA_KURIKULUM']), 'ADMIN');
    assert.equal(resolveGateConfirmedByRole(['GURU']), 'GURU_PIKET');
    assert.equal(resolveGateConfirmedByRole(['GURU', 'WALI_KELAS']), 'GURU_PIKET');
  });

  it('menggabungkan catatan presensi secara idempoten tanpa duplikasi', () => {
    const first = buildGateAttendanceNotes(null, 'Presensi QR Gerbang MASUK pukul 06:55 WIB');
    assert.equal(first, 'Presensi QR Gerbang MASUK pukul 06:55 WIB');

    const duplicate = buildGateAttendanceNotes(first, 'Presensi QR Gerbang MASUK pukul 06:55 WIB');
    assert.equal(duplicate, first);

    const combined = buildGateAttendanceNotes(first, 'Pulang via QR Gerbang pukul 15:10 WIB');
    assert.equal(
      combined,
      'Presensi QR Gerbang MASUK pukul 06:55 WIB | Pulang via QR Gerbang pukul 15:10 WIB'
    );
  });
});
