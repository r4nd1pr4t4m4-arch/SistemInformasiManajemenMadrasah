import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateEarnedPoints,
  calculateSavingsDeduction,
  computeKoperasiPayment,
  computeSavingsCancelRefundOptionB,
  type PaymentFeeConfig,
} from '../payment-calc';
import type { SavingsFeeTier } from '@/lib/domain/tabungan-fee';

const DEFAULT_PAY_CFG: PaymentFeeConfig = {
  pay_enable_tunai: true,
  pay_enable_qris: true,
  pay_enable_transfer: true,
  pay_enable_saldo: true,
  qris_max_amount: 500000,
  fee_cash: 0,
  fee_qris_percent: 1,
  fee_transfer_flat: 2500,
};

const SIMPLE_2PCT_TIERS: SavingsFeeTier[] = [
  {
    tier_order: 1,
    min_amount: 0,
    max_amount: null,
    fee_percentage: 2,
    is_active: true,
  },
];

test('Tunai ke Kasir: biaya layanan Rp 0, tanpa upload bukti, verifikasi kasir', () => {
  const res = computeKoperasiPayment({
    method: 'TUNAI',
    subtotal: 75000,
    discountAmount: 5000,
    config: DEFAULT_PAY_CFG,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.breakdown.netBillAmount, 70000);
  assert.equal(res.breakdown.serviceFee, 0);
  assert.equal(res.breakdown.grandTotal, 70000);
  assert.equal(res.breakdown.requiresProofUpload, false);
  assert.equal(res.breakdown.autoComplete, false);
});

test('QRIS: berlaku untuk tagihan bersih <= 500.000 dengan biaya 1%, ditolak jika > 500.000', () => {
  const okRes = computeKoperasiPayment({
    method: 'QRIS',
    subtotal: 510000,
    discountAmount: 10000, // netBill = 500.000 → masih boleh QRIS
    config: DEFAULT_PAY_CFG,
  });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.breakdown.netBillAmount, 500000);
    assert.equal(okRes.breakdown.serviceFee, 5000); // 1%
    assert.equal(okRes.breakdown.grandTotal, 505000);
    assert.equal(okRes.breakdown.requiresProofUpload, true);
  }

  const deniedRes = computeKoperasiPayment({
    method: 'QRIS',
    subtotal: 501000,
    discountAmount: 0,
    config: DEFAULT_PAY_CFG,
  });
  assert.equal(deniedRes.ok, false);
});

test('Transfer Bank: tanpa batas maksimal, biaya layanan flat Rp 2.500 + upload bukti', () => {
  const res = computeKoperasiPayment({
    method: 'TRANSFER_BANK',
    subtotal: 1200000,
    config: DEFAULT_PAY_CFG,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.breakdown.serviceFee, 2500);
  assert.equal(res.breakdown.grandTotal, 1202500);
  assert.equal(res.breakdown.requiresProofUpload, true);
});

test('Potong Saldo Simpanan Sukarela: kelipatan Rp 1.000, fee tarik DB-1 (roundSavingsFee), kembalian otomatis, auto-complete', () => {
  // Tagihan Rp 25.200 dengan fee 2% → W = Rp 26.000, rawFee = 520 → roundSavingsFee = 500, net = 25.500, kembalian = 300
  const ded = calculateSavingsDeduction(25200, SIMPLE_2PCT_TIERS);
  assert.equal(ded.grossAmount, 26000);
  assert.equal(ded.feeAmount, 500);
  assert.equal(ded.netAmount, 25500);
  assert.equal(ded.changeAmount, 300);

  // Tagihan Rp 12.500 → W = Rp 13.000, rawFee = 260 (<330 → roundSavingsFee = 0), net = 13.000, kembalian = 500
  const dedSmall = calculateSavingsDeduction(12500, SIMPLE_2PCT_TIERS);
  assert.equal(dedSmall.grossAmount, 13000);
  assert.equal(dedSmall.feeAmount, 0);
  assert.equal(dedSmall.changeAmount, 500);

  const res = computeKoperasiPayment({
    method: 'SALDO_SUKARELA',
    subtotal: 25200,
    config: DEFAULT_PAY_CFG,
    feeTiers: SIMPLE_2PCT_TIERS,
  });
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.breakdown.serviceFee, 0);
  assert.equal(res.breakdown.withdrawalGrossAmount, 26000);
  assert.equal(res.breakdown.withdrawalFeeAmount, 500);
  assert.equal(res.breakdown.withdrawalChangeAmount, 300);
  assert.equal(res.breakdown.autoComplete, true);
  assert.equal(res.breakdown.requiresProofUpload, false);

  // Refund Opsi B hanya mengembalikan nilai tagihan (biaya tarik hangus)
  assert.equal(computeSavingsCancelRefundOptionB(res.breakdown.netBillAmount), 25200);
});

test('Poin Loyalitas dihitung dari tagihan bersih + multiplier level', () => {
  const basic = calculateEarnedPoints(55000, 10000, 0);
  assert.equal(basic.levelName, 'Basic');
  assert.equal(basic.points, 5);

  const diamond = calculateEarnedPoints(55000, 10000, 2500);
  assert.equal(diamond.levelName, 'Diamond');
  assert.equal(diamond.multiplier, 1.5);
  assert.equal(diamond.points, 7.5);
});
