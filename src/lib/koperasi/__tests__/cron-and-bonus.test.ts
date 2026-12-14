import test from 'node:test';
import assert from 'node:assert/strict';
import { computeMonthlySavingsRankBonus, getWibDateParts } from '../cron-jobs';

test('computeMonthlySavingsRankBonus memberi hadiah poin peringkat #1..#3 dan #4+', () => {
  assert.equal(computeMonthlySavingsRankBonus(0, 500000), 15);
  assert.equal(computeMonthlySavingsRankBonus(1, 300000), 10);
  assert.equal(computeMonthlySavingsRankBonus(2, 200000), 5);
  assert.equal(computeMonthlySavingsRankBonus(3, 100000), 1.25);
  assert.equal(computeMonthlySavingsRankBonus(10, 5000), 1.25);
  assert.equal(computeMonthlySavingsRankBonus(0, 0), 0);
});

test('getWibDateParts menghitung tanggal WIB (UTC+7) secara akurat', () => {
  // 2026-12-31T18:00:00Z = 2027-01-01 01:00 WIB
  const parts = getWibDateParts(new Date('2026-12-31T18:00:00Z'));
  assert.equal(parts.isoDate, '2027-01-01');
  assert.equal(parts.year, 2027);
  assert.equal(parts.month, 1);
  assert.equal(parts.day, 1);
  assert.equal(parts.mmdd, '01-01');
  assert.equal(parts.monthKey, '2027-01');
});
