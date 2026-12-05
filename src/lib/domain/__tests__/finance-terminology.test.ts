import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSpjReadiness,
  evaluateBudgetGuardrail,
  getFundingSourceLabel,
  getSnpLabel,
  isMonthClosedForFundingSource,
  normalizeSpjChecklist,
  resolveFinanceTerminology,
  SNP_STANDARDS,
} from '../finance-terminology';

test('resolveFinanceTerminology — MADRASAH uses RKAM and BOS Madrasah', () => {
  const term = resolveFinanceTerminology('MADRASAH', 'MA');
  assert.equal(term.isMadrasah, true);
  assert.equal(term.planShort, 'RKAM');
  assert.equal(term.grantShort, 'BOS Madrasah');
  assert.match(term.moduleNavLabel, /RKAM/);
  assert.match(term.externalSystemLabel, /e-RKAM/);
  assert.equal(
    term.fundingSources.some((s) => s.code === 'ZIS_WAKAF'),
    true
  );
  assert.equal(
    term.fundingSources.some((s) => s.code === 'UNIT_PRODUKSI'),
    false
  );
});

test('resolveFinanceTerminology — SEKOLAH uses RKAS and BOSP (with TEFA for SMK)', () => {
  const sma = resolveFinanceTerminology('SEKOLAH', 'SMA');
  assert.equal(sma.isMadrasah, false);
  assert.equal(sma.planShort, 'RKAS');
  assert.equal(sma.grantShort, 'BOSP');
  assert.match(sma.moduleNavLabel, /RKAS/);
  assert.match(sma.externalSystemLabel, /ARKAS/);
  assert.equal(
    sma.fundingSources.some((s) => s.code === 'UNIT_PRODUKSI'),
    false
  );

  const smk = resolveFinanceTerminology('SEKOLAH', 'SMK');
  assert.equal(
    smk.fundingSources.some((s) => s.code === 'UNIT_PRODUKSI'),
    true
  );
});

test('getFundingSourceLabel and getSnpLabel format labels accurately', () => {
  const madrasahTerm = resolveFinanceTerminology('MADRASAH', 'MTS');
  const sekolahTerm = resolveFinanceTerminology('SEKOLAH', 'SMP');

  assert.equal(getFundingSourceLabel('BOS', madrasahTerm), 'BOS Madrasah');
  assert.equal(getFundingSourceLabel('BOS', sekolahTerm), 'BOSP Reguler (BOS)');
  assert.equal(SNP_STANDARDS.length, 8);
  assert.match(getSnpLabel('SNP_5_SARPRAS'), /Sarana & Prasarana/);
});

test('computeSpjReadiness accounts for tax requirement dynamically', () => {
  const partial = normalizeSpjChecklist({
    kuitansi: true,
    nota_faktur: true,
    bukti_pajak: false,
    dokumentasi_foto: true,
    bast: true,
  });

  // Without tax, 4 required docs are complete (100%)
  const noTax = computeSpjReadiness(partial, false);
  assert.equal(noTax.total, 4);
  assert.equal(noTax.completed, 4);
  assert.equal(noTax.isComplete, true);

  // With tax, bukti_pajak is required -> 4/5 (80%)
  const withTax = computeSpjReadiness(partial, true);
  assert.equal(withTax.total, 5);
  assert.equal(withTax.completed, 4);
  assert.equal(withTax.isComplete, false);
  assert.equal(withTax.pct, 80);
});

test('evaluateBudgetGuardrail detects OK, WARNING (>=90%), and EXCEEDED (>100%)', () => {
  const ok = evaluateBudgetGuardrail(10_000_000, 5_000_000, 2_000_000);
  assert.equal(ok.level, 'OK');
  assert.equal(ok.projectedPct, 70);

  const warn = evaluateBudgetGuardrail(10_000_000, 7_000_000, 2_500_000);
  assert.equal(warn.level, 'WARNING');
  assert.equal(warn.projectedPct, 95);

  const over = evaluateBudgetGuardrail(10_000_000, 8_000_000, 3_000_000);
  assert.equal(over.level, 'EXCEEDED');
  assert.equal(over.exceededBy, 1_000_000);
});

test('isMonthClosedForFundingSource respects ALL, KOMITE-only, and OPEN statuses', () => {
  const closings = [
    { fiscal_year: 2026, month: 1, funding_source: 'ALL', status: 'CLOSED' },
    { fiscal_year: 2026, month: 2, funding_source: 'KOMITE', status: 'CLOSED' },
    { fiscal_year: 2026, month: 3, funding_source: 'ALL', status: 'OPEN' },
  ];

  // Jan locked for all sources
  assert.equal(isMonthClosedForFundingSource(closings, 2026, 1, 'BOS'), true);
  assert.equal(isMonthClosedForFundingSource(closings, 2026, 1, 'KOMITE'), true);

  // Feb locked only for KOMITE
  assert.equal(isMonthClosedForFundingSource(closings, 2026, 2, 'KOMITE'), true);
  assert.equal(isMonthClosedForFundingSource(closings, 2026, 2, 'BOS'), false);

  // Mar reopened -> unlocked
  assert.equal(isMonthClosedForFundingSource(closings, 2026, 3, 'BOS'), false);
});

import {
  canUserActAsTreasurerForSource,
  evaluateRabTransition,
  mapPaymentMethodToChannel,
} from '../finance-posting-queue';

test('RAB 2-stage workflow enforces treasurer Stage 1 and headmaster Stage 2', () => {
  // Stage 1: BENDAHARA_KOMITE can verify KOMITE, blocked on BOS
  assert.equal(canUserActAsTreasurerForSource(['BENDAHARA_KOMITE'], 'KOMITE'), true);
  assert.equal(canUserActAsTreasurerForSource(['BENDAHARA_KOMITE'], 'BOS'), false);

  // Stage 1 -> Stage 2 by Bendahara
  const s1 = evaluateRabTransition({
    currentStatus: 'PENDING_TREASURER',
    action: 'TREASURER_APPROVE',
    actorRoles: ['BENDAHARA'],
    isRequester: false,
    fundingSource: 'BOS',
  });
  assert.equal(s1.allowed, true);
  assert.equal(s1.nextStatus, 'PENDING_HEADMASTER');

  // Headmaster cannot approve before Stage 1
  const skipAttempt = evaluateRabTransition({
    currentStatus: 'PENDING_TREASURER',
    action: 'HEADMASTER_APPROVE',
    actorRoles: ['KEPALA_LEMBAGA'],
    isRequester: false,
    fundingSource: 'BOS',
  });
  assert.equal(skipAttempt.allowed, false);

  // Bendahara cannot approve Stage 2
  const stage2ByBendahara = evaluateRabTransition({
    currentStatus: 'PENDING_HEADMASTER',
    action: 'HEADMASTER_APPROVE',
    actorRoles: ['BENDAHARA'],
    isRequester: false,
    fundingSource: 'BOS',
  });
  assert.equal(stage2ByBendahara.allowed, false);

  // Headmaster approves Stage 2 -> APPROVED
  const s2 = evaluateRabTransition({
    currentStatus: 'PENDING_HEADMASTER',
    action: 'HEADMASTER_APPROVE',
    actorRoles: ['KEPALA_LEMBAGA'],
    isRequester: false,
    fundingSource: 'BOS',
  });
  assert.equal(s2.allowed, true);
  assert.equal(s2.nextStatus, 'APPROVED');

  // Disburse -> Submit LPJ -> Verify LPJ
  const disbursed = evaluateRabTransition({
    currentStatus: 'APPROVED',
    action: 'DISBURSE',
    actorRoles: ['BENDAHARA'],
    isRequester: false,
    fundingSource: 'BOS',
  });
  assert.equal(disbursed.nextStatus, 'DISBURSED');

  const lpj = evaluateRabTransition({
    currentStatus: 'DISBURSED',
    action: 'SUBMIT_LPJ',
    actorRoles: ['GURU'],
    isRequester: true,
    fundingSource: 'BOS',
  });
  assert.equal(lpj.nextStatus, 'LPJ_SUBMITTED');

  const verified = evaluateRabTransition({
    currentStatus: 'LPJ_SUBMITTED',
    action: 'VERIFY_LPJ',
    actorRoles: ['BENDAHARA'],
    isRequester: false,
    fundingSource: 'BOS',
  });
  assert.equal(verified.nextStatus, 'CLOSED_POSTED');
});

test('mapPaymentMethodToChannel maps SPP/Komite methods to BKU channels', () => {
  assert.equal(mapPaymentMethodToChannel('TUNAI'), 'TUNAI');
  assert.equal(mapPaymentMethodToChannel('TRANSFER'), 'BANK');
  assert.equal(mapPaymentMethodToChannel('QRIS'), 'NON_TUNAI');
  assert.equal(mapPaymentMethodToChannel('TABUNGAN'), 'NON_TUNAI');
});

import {
  calculateStackedBillDiscount,
  classifyBillAging,
  computeHumaneEwsFinanceRisks,
} from '../spp-enrichment';

test('calculateStackedBillDiscount stacks sibling + percent + fixed scholarships sequentially with Rp 0 floor', () => {
  // Non-exempt student with 50% scholarship + Rp 40.000 fixed relief on Rp 200.000 SPP
  const res = calculateStackedBillDiscount({
    baseAmount: 200_000,
    feeCategory: 'SPP',
    isSiblingExempt: false,
    scholarships: [
      {
        schemeName: 'Beasiswa Prestasi',
        discountType: 'PERCENT',
        discountValue: 50,
        appliesToCategories: ['SPP', 'KOMITE'],
      },
      {
        schemeName: 'Subsidi Orang Tua Asuh',
        discountType: 'FIXED',
        discountValue: 40_000,
        appliesToCategories: ['SPP'],
      },
    ],
  });
  assert.equal(res.siblingDiscount, 0);
  assert.equal(res.scholarshipDiscount, 140_000);
  assert.equal(res.finalAmount, 60_000);

  // Sibling exempt student gets 100% free on KOMITE
  const exempt = calculateStackedBillDiscount({
    baseAmount: 150_000,
    feeCategory: 'KOMITE',
    isSiblingExempt: true,
    siblingGroupName: 'Keluarga Ahmad',
    scholarships: [
      {
        schemeName: 'Beasiswa Yatim',
        discountType: 'PERCENT',
        discountValue: 50,
        appliesToCategories: ['KOMITE'],
      },
    ],
  });
  assert.equal(exempt.siblingDiscount, 150_000);
  assert.equal(exempt.scholarshipDiscount, 0);
  assert.equal(exempt.finalAmount, 0);
});

test('classifyBillAging and computeHumaneEwsFinanceRisks classify overdue buckets and BK risk levels', () => {
  assert.equal(classifyBillAging('2026-12-10', '2026-12-06').bucket, 'BELUM_JATUH_TEMPO');
  assert.equal(classifyBillAging('2026-11-20', '2026-12-06').bucket, 'LEWAT_1_30');
  assert.equal(classifyBillAging('2026-10-01', '2026-12-06').bucket, 'LEWAT_31_90');
  assert.equal(classifyBillAging('2026-08-01', '2026-12-06').bucket, 'LEWAT_90_PLUS');

  const risks = computeHumaneEwsFinanceRisks(
    [
      { student_id: 's1', student_name: 'Siswa A', remaining_amount: 100_000, due_date: '2026-09-10' },
      { student_id: 's1', student_name: 'Siswa A', remaining_amount: 100_000, due_date: '2026-10-10' },
      { student_id: 's1', student_name: 'Siswa A', remaining_amount: 100_000, due_date: '2026-11-10' },
      { student_id: 's2', student_name: 'Siswa B', remaining_amount: 100_000, due_date: '2026-11-10' },
    ],
    '2026-12-06'
  );
  assert.equal(risks.length, 1);
  assert.equal(risks[0].studentId, 's1');
  assert.equal(risks[0].riskLevel, 'PRIORITAS_BANTUAN');
});

import {
  computeDailyTellerReconciliation,
  computeSavingsGoalProgress,
} from '../savings-enrichment';

test('computeSavingsGoalProgress computes percentage, remaining, and completion', () => {
  const half = computeSavingsGoalProgress(250_000, 500_000);
  assert.equal(half.progressPct, 50);
  assert.equal(half.remainingAmount, 250_000);
  assert.equal(half.isReached, false);

  const done = computeSavingsGoalProgress(600_000, 500_000);
  assert.equal(done.progressPct, 100);
  assert.equal(done.remainingAmount, 0);
  assert.equal(done.isReached, true);
});

test('computeDailyTellerReconciliation accounts for retained withdrawal fees and discrepancy', () => {
  // Setor 1.000.000, Tarik 400.000 (fee 10.000 ditahan kas) -> disbursed 390.000 -> netCashFlow = 610.000
  const balanced = computeDailyTellerReconciliation({
    totalDeposit: 1_000_000,
    totalWithdrawal: 400_000,
    totalFee: 10_000,
    physicalCashCounted: 610_000,
  });
  assert.equal(balanced.netCashFlow, 610_000);
  assert.equal(balanced.cashDiscrepancy, 0);
  assert.equal(balanced.isBalanced, true);

  const short = computeDailyTellerReconciliation({
    totalDeposit: 1_000_000,
    totalWithdrawal: 400_000,
    totalFee: 10_000,
    physicalCashCounted: 600_000,
  });
  assert.equal(short.cashDiscrepancy, -10_000);
  assert.equal(short.isBalanced, false);
});

import {
  computeMonthlyCashflowSeries,
  normalizeTransparencyConfig,
} from '../finance-terminology';

test('normalizeTransparencyConfig keeps enabled and show_savings_aum disabled by default', () => {
  const def = normalizeTransparencyConfig(null);
  assert.equal(def.enabled, false);
  assert.equal(def.show_savings_aum, false);
  assert.equal(def.show_rkam_rkas, true);
  assert.equal(def.show_komite_spp, true);
  assert.equal(def.show_savings_stats, true);

  const custom = normalizeTransparencyConfig({ enabled: true, show_savings_aum: true });
  assert.equal(custom.enabled, true);
  assert.equal(custom.show_savings_aum, true);
});

test('computeMonthlyCashflowSeries aggregates 12 monthly cashflow buckets accurately', () => {
  const series = computeMonthlyCashflowSeries(
    [
      { entry_date: '2026-01-15', entry_type: 'MASUK', amount: 10_000_000 },
      { entry_date: '2026-01-20', entry_type: 'KELUAR', amount: 3_500_000 },
      { entry_date: '2026-02-05', entry_type: 'KELUAR', amount: 2_000_000 },
      { entry_date: '2025-12-30', entry_type: 'MASUK', amount: 99_000_000 },
    ],
    2026
  );
  assert.equal(series.length, 12);
  assert.equal(series[0].totalIn, 10_000_000);
  assert.equal(series[0].totalOut, 3_500_000);
  assert.equal(series[0].net, 6_500_000);
  assert.equal(series[1].totalOut, 2_000_000);
  assert.equal(series[11].totalIn, 0);
});
