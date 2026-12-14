import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_GLOBAL_ROLE_POLICIES,
  evaluateKoperasiLoginAccess,
  KOPERASI_PERMISSION_MATRIX,
  mapSimmsRoleToMemberCategory,
  mapSimmsRoleToPolicyGroup,
  resolveEffectivePermissions,
} from '../rbac';
import { signKoperasiSessionToken, verifyKoperasiSessionToken } from '../token';

test('Pemetaan role SIMMS ke grup kebijakan global & kategori anggota Koperasi', () => {
  assert.equal(mapSimmsRoleToPolicyGroup('SISWA'), 'SISWA');
  assert.equal(mapSimmsRoleToPolicyGroup('GURU'), 'GTK');
  assert.equal(mapSimmsRoleToPolicyGroup('STAF_TU'), 'GTK');
  assert.equal(mapSimmsRoleToPolicyGroup('ORANG_TUA'), 'ORANG_TUA');
  assert.equal(mapSimmsRoleToPolicyGroup('ALUMNI'), 'ALUMNI');
  assert.equal(mapSimmsRoleToPolicyGroup('UMUM'), 'UMUM');

  assert.equal(mapSimmsRoleToMemberCategory('SISWA'), 'Siswa');
  assert.equal(mapSimmsRoleToMemberCategory('GURU'), 'Guru');
  assert.equal(mapSimmsRoleToMemberCategory('ORANG_TUA'), 'Ortu_Wali');
  assert.equal(mapSimmsRoleToMemberCategory('UMUM'), 'Masyarakat');
});

test('Matriks permission dan custom permission override bekerja konsisten', () => {
  const operatorPerms = resolveEffectivePermissions('Operator');
  assert.ok(operatorPerms.includes('proses_transaksi'));
  assert.ok(operatorPerms.includes('lihat_stok'));
  assert.ok(!operatorPerms.includes('kelola_produk'));

  const operatorWithOverride = resolveEffectivePermissions('Operator', ['kelola_produk', 'invalid_perm']);
  assert.ok(operatorWithOverride.includes('kelola_produk'));
  assert.ok(!operatorWithOverride.includes('invalid_perm' as never));

  // Pastikan kelola_pengaturan & kelola_voucher sinkron untuk Super_Admin & Admin
  assert.ok(KOPERASI_PERMISSION_MATRIX.kelola_pengaturan.includes('Admin'));
  assert.ok(KOPERASI_PERMISSION_MATRIX.kelola_voucher.includes('Admin'));
  assert.ok(!KOPERASI_PERMISSION_MATRIX.hapus_anggota.includes('Admin'));
});

test('Evaluasi akses login Opsi B: global policy, whitelist, blacklist, pending & soft-delete', () => {
  // Default ALUMNI = false → ditolak
  const alumniDenied = evaluateKoperasiLoginAccess({
    simmsPrimaryRole: 'ALUMNI',
    globalPolicies: DEFAULT_GLOBAL_ROLE_POLICIES,
    memberRecord: null,
  });
  assert.equal(alumniDenied.allowed, false);

  // ALUMNI di-whitelist oleh Superadmin/Operator → diizinkan
  const alumniWhitelisted = evaluateKoperasiLoginAccess({
    simmsPrimaryRole: 'ALUMNI',
    globalPolicies: DEFAULT_GLOBAL_ROLE_POLICIES,
    memberRecord: { access_override: 'ALLOW', staff_role: null, status: 'Aktif' },
  });
  assert.equal(alumniWhitelisted.allowed, true);

  // SISWA di-blacklist → ditolak meski global SISWA = true
  const siswaBlocked = evaluateKoperasiLoginAccess({
    simmsPrimaryRole: 'SISWA',
    globalPolicies: DEFAULT_GLOBAL_ROLE_POLICIES,
    memberRecord: { access_override: 'DENY', staff_role: null, status: 'Aktif' },
  });
  assert.equal(siswaBlocked.allowed, false);

  // Pendaftar Masyarakat berstatus Pending → ditolak
  const pendingBlocked = evaluateKoperasiLoginAccess({
    simmsPrimaryRole: 'UMUM',
    globalPolicies: DEFAULT_GLOBAL_ROLE_POLICIES,
    memberRecord: { access_override: 'DEFAULT', staff_role: null, status: 'Pending' },
  });
  assert.equal(pendingBlocked.allowed, false);

  // Anggota yang sudah dicabut keanggotaannya di DB-5 → ditolak
  const deletedBlocked = evaluateKoperasiLoginAccess({
    simmsPrimaryRole: 'SISWA',
    globalPolicies: DEFAULT_GLOBAL_ROLE_POLICIES,
    memberRecord: {
      access_override: 'ALLOW',
      staff_role: null,
      status: 'Nonaktif',
      deleted_at: '2026-01-01T00:00:00Z',
    },
  });
  assert.equal(deletedBlocked.allowed, false);
});

test('Token sesi HMAC Koperasi valid dan menolak manipulasi', () => {
  const token = signKoperasiSessionToken({ userId: 'u-123', memberId: 'm-456' });
  const verified = verifyKoperasiSessionToken(token);
  assert.ok(verified);
  assert.equal(verified?.uid, 'u-123');
  assert.equal(verified?.mid, 'm-456');

  const tampered = `${token}x`;
  assert.equal(verifyKoperasiSessionToken(tampered), null);
});
