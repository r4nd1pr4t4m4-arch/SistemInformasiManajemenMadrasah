import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildTteVerificationLink,
  canUserApproveTte,
  canUserManageTtePassphrase,
  canUserRequestTte,
  canUserRevokeMultiSignerTte,
  canUserRevokeTte,
  findMissingSignerIndices,
  generateTteReferenceCode,
  getEffectiveStampPlacements,
  normalizeStampConfig,
  normalizeTteVerificationBaseUrl,
  remapPlacementsAfterSignerRemoved,
} from '../tte';

test('TTE authority matrix — KEPALA_LEMBAGA signatory', () => {
  // Kepala Lembaga & Superadmin boleh approve & revoke
  assert.equal(canUserApproveTte(['SUPERADMIN'], 'KEPALA_LEMBAGA'), true);
  assert.equal(canUserApproveTte(['KEPALA_LEMBAGA'], 'KEPALA_LEMBAGA'), true);
  assert.equal(canUserRevokeTte(['SUPERADMIN'], 'KEPALA_LEMBAGA'), true);
  assert.equal(canUserRevokeTte(['KEPALA_LEMBAGA'], 'KEPALA_LEMBAGA'), true);

  // Kepala TU TIDAK boleh approve maupun revoke TTE atas nama Kepala Lembaga
  assert.equal(canUserApproveTte(['KEPALA_TU'], 'KEPALA_LEMBAGA'), false);
  assert.equal(canUserRevokeTte(['KEPALA_TU'], 'KEPALA_LEMBAGA'), false);

  // Operator / Staf TU tidak boleh approve/revoke
  assert.equal(canUserApproveTte(['OPERATOR'], 'KEPALA_LEMBAGA'), false);
  assert.equal(canUserRevokeTte(['STAF_TU'], 'KEPALA_LEMBAGA'), false);
});

test('TTE authority matrix — KEPALA_TU signatory', () => {
  // Kepala TU & Superadmin boleh approve
  assert.equal(canUserApproveTte(['SUPERADMIN'], 'KEPALA_TU'), true);
  assert.equal(canUserApproveTte(['KEPALA_TU'], 'KEPALA_TU'), true);

  // Kepala Lembaga TIDAK boleh approve TTE atas nama Kepala TU
  assert.equal(canUserApproveTte(['KEPALA_LEMBAGA'], 'KEPALA_TU'), false);

  // Kepala Lembaga BOLEH mencabut (revoke) TTE atas nama Kepala TU
  assert.equal(canUserRevokeTte(['KEPALA_LEMBAGA'], 'KEPALA_TU'), true);
  assert.equal(canUserRevokeTte(['KEPALA_TU'], 'KEPALA_TU'), true);
  assert.equal(canUserRevokeTte(['SUPERADMIN'], 'KEPALA_TU'), true);
  assert.equal(canUserRevokeTte(['OPERATOR'], 'KEPALA_TU'), false);
});

test('TTE authority matrix — PEJABAT_LAIN signatory', () => {
  for (const role of ['SUPERADMIN', 'KEPALA_LEMBAGA', 'KEPALA_TU'] as const) {
    assert.equal(canUserApproveTte([role], 'PEJABAT_LAIN'), true);
    assert.equal(canUserRevokeTte([role], 'PEJABAT_LAIN'), true);
  }
  assert.equal(canUserApproveTte(['WAKA_KURIKULUM'], 'PEJABAT_LAIN'), false);
  assert.equal(canUserRevokeTte(['OPERATOR'], 'PEJABAT_LAIN'), false);
});

test('TTE requester and passphrase role checks', () => {
  assert.equal(canUserRequestTte(['STAF_TU']), true);
  assert.equal(canUserRequestTte(['OPERATOR']), true);
  assert.equal(canUserRequestTte(['GURU']), false);

  assert.equal(canUserManageTtePassphrase(['SUPERADMIN']), true);
  assert.equal(canUserManageTtePassphrase(['KEPALA_LEMBAGA']), true);
  assert.equal(canUserManageTtePassphrase(['KEPALA_TU']), true);
  assert.equal(canUserManageTtePassphrase(['STAF_TU']), false);
  assert.equal(canUserManageTtePassphrase(['OPERATOR']), false);
});

test('TTE reference code & stamp config normalization', () => {
  const ref = generateTteReferenceCode(new Date('2026-12-02T00:00:00Z'), 'a1b2c3');
  assert.equal(ref, 'TTE-202612-A1B2C3');

  const cfg = normalizeStampConfig(
    { pageNumber: 9, xPct: 95, yPct: 95, widthPct: 40, heightPct: 15, showFooter: false },
    3
  );
  assert.equal(cfg.pageNumber, 3);
  assert.ok(cfg.xPct + cfg.widthPct <= 98.01);
  assert.ok(cfg.yPct + cfg.heightPct <= 96.01);
  assert.equal(cfg.showFooter, false);
  assert.equal(cfg.placements?.length, 1);
  assert.equal(cfg.placements?.[0]?.pageNumber, 3);

  // Multi-titik & multi-halaman (Hal. 1, Hal. 3, dan Hal. 99 di-clamp ke 4)
  const multi = normalizeStampConfig(
    {
      showFooter: true,
      footerMode: 'ALL_PAGES',
      showLogo: true,
      placements: [
        { id: 's1', pageNumber: 1, xPct: 50, yPct: 70, widthPct: 38, heightPct: 12 },
        { id: 's2', pageNumber: 3, xPct: 10, yPct: 75, widthPct: 36, heightPct: 12 },
        { id: 's3', pageNumber: 99, xPct: 40, yPct: 60, widthPct: 36, heightPct: 12 },
      ],
    },
    4
  );
  const effective = getEffectiveStampPlacements(multi, 4);
  assert.equal(effective.length, 3);
  assert.deepEqual(
    effective.map((p) => p.pageNumber),
    [1, 3, 4]
  );
  assert.equal(multi.footerMode, 'ALL_PAGES');
  assert.equal(multi.pageNumber, 1);
});

test('TTE multi-signer revocation authority rules', () => {
  // Jika melibatkan KEPALA_LEMBAGA + KEPALA_TU -> KEPALA_TU tidak boleh mencabut
  assert.equal(
    canUserRevokeMultiSignerTte(['KEPALA_TU'], ['KEPALA_TU', 'KEPALA_LEMBAGA']),
    false
  );
  assert.equal(
    canUserRevokeMultiSignerTte(['KEPALA_LEMBAGA'], ['KEPALA_TU', 'KEPALA_LEMBAGA']),
    true
  );
  assert.equal(
    canUserRevokeMultiSignerTte(['SUPERADMIN'], ['KEPALA_TU', 'KEPALA_LEMBAGA']),
    true
  );

  // Jika hanya KEPALA_TU + PEJABAT_LAIN -> KEPALA_TU, KEPALA_LEMBAGA, dan SUPERADMIN boleh mencabut
  assert.equal(
    canUserRevokeMultiSignerTte(['KEPALA_TU'], ['KEPALA_TU', 'PEJABAT_LAIN']),
    true
  );
  assert.equal(
    canUserRevokeMultiSignerTte(['KEPALA_LEMBAGA'], ['KEPALA_TU', 'PEJABAT_LAIN']),
    true
  );
  assert.equal(
    canUserRevokeMultiSignerTte(['OPERATOR'], ['KEPALA_TU', 'PEJABAT_LAIN']),
    false
  );
});

test('TTE multi-signer placement remapping and missing-signer detection', () => {
  const initial = normalizeStampConfig(
    {
      showFooter: true,
      showLogo: true,
      placements: [
        { id: 's1', signerIndex: 0, pageNumber: 1, xPct: 50, yPct: 70, widthPct: 36, heightPct: 12 },
        { id: 's2', signerIndex: 1, pageNumber: 2, xPct: 50, yPct: 70, widthPct: 36, heightPct: 12 },
        { id: 's3', signerIndex: 2, pageNumber: 3, xPct: 50, yPct: 70, widthPct: 36, heightPct: 12 },
      ],
    },
    3
  );

  // Semua 3 pejabat sudah punya stempel
  assert.deepEqual(findMissingSignerIndices(initial, 3, 3), []);
  // Jika ada 4 pejabat, indeks 3 belum ditempatkan
  assert.deepEqual(findMissingSignerIndices(initial, 4, 3), [3]);

  // Hapus Pejabat #2 (indeks 1) -> indeks 2 harus bergeser menjadi indeks 1, indeks 1 jatuh aman ke 0
  const remapped = remapPlacementsAfterSignerRemoved(initial, 1, 2, 3);
  assert.deepEqual(
    (remapped.placements || []).map((p) => p.signerIndex),
    [0, 0, 1]
  );
  assert.deepEqual(findMissingSignerIndices(remapped, 2, 3), []);
});

test('TTE configurable verificationBaseUrl normalization and link builder', () => {
  assert.equal(normalizeTteVerificationBaseUrl(''), 'https://sim-m.vercel.app/verifikasi');
  assert.equal(
    normalizeTteVerificationBaseUrl('sim-m.vercel.app/verifikasi/'),
    'https://sim-m.vercel.app/verifikasi'
  );
  assert.equal(
    normalizeTteVerificationBaseUrl('https://madrasah.sch.id'),
    'https://madrasah.sch.id/verifikasi'
  );
  assert.equal(
    buildTteVerificationLink('TTE-202612-ABC123', 'sim-m.vercel.app/verifikasi'),
    'https://sim-m.vercel.app/verifikasi?type=TTE&ref=TTE-202612-ABC123'
  );
});
