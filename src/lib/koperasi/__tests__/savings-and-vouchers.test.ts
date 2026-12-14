import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePhoneDigits } from '../savings-sync';
import { KOPERASI_LOYALTY_LEVELS, resolveLoyaltyLevel } from '../payment-calc';

test('normalizePhoneDigits menormalkan format +62, 62, spasi, dan strip menjadi awalan 0', () => {
  assert.equal(normalizePhoneDigits('+62 812-3456-7890'), '081234567890');
  assert.equal(normalizePhoneDigits('6281234567890'), '081234567890');
  assert.equal(normalizePhoneDigits('0812 3456 7890'), '081234567890');
  assert.equal(normalizePhoneDigits(''), '');
});

test('6 Level Loyalitas Koperasi berurutan dari Basic (1.0x) hingga Diamond (1.5x)', () => {
  assert.equal(KOPERASI_LOYALTY_LEVELS.length, 6);
  assert.equal(resolveLoyaltyLevel(0).name, 'Basic');
  assert.equal(resolveLoyaltyLevel(100).name, 'Perunggu');
  assert.equal(resolveLoyaltyLevel(300).name, 'Perak');
  assert.equal(resolveLoyaltyLevel(600).name, 'Emas');
  assert.equal(resolveLoyaltyLevel(1000).name, 'Platinum');
  assert.equal(resolveLoyaltyLevel(2000).name, 'Diamond');
  assert.equal(resolveLoyaltyLevel(2000).multiplier, 1.5);
});
