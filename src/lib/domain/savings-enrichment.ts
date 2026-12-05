export interface SavingsGoalProgress {
  progressPct: number;
  remainingAmount: number;
  isReached: boolean;
}

export function computeSavingsGoalProgress(
  currentBalance: number,
  targetAmount: number
): SavingsGoalProgress {
  const balance = Math.max(0, Number(currentBalance) || 0);
  const target = Math.max(0, Number(targetAmount) || 0);
  if (target <= 0) {
    return { progressPct: 100, remainingAmount: 0, isReached: true };
  }
  const progressPct = Math.min(100, Math.round((balance / target) * 100));
  const remainingAmount = Math.max(0, target - balance);
  return {
    progressPct,
    remainingAmount,
    isReached: balance >= target,
  };
}

export interface DailyTellerSummary {
  totalDeposit: number;
  totalWithdrawal: number;
  totalFee: number;
  netCashFlow: number;
  cashDiscrepancy: number;
  isBalanced: boolean;
}

/**
 * Menghitung rekonsiliasi kas harian teller tabungan:
 * - netCashFlow = totalDeposit - (totalWithdrawal - totalFee)
 *   (karena fee penarikan tetap ditahan di kas lembaga saat nasabah menerima net_amount)
 * - cashDiscrepancy = physicalCashCounted - netCashFlow
 */
export function computeDailyTellerReconciliation(params: {
  totalDeposit: number;
  totalWithdrawal: number;
  totalFee: number;
  physicalCashCounted: number;
}): DailyTellerSummary {
  const totalDeposit = Math.max(0, Number(params.totalDeposit) || 0);
  const totalWithdrawal = Math.max(0, Number(params.totalWithdrawal) || 0);
  const totalFee = Math.max(0, Number(params.totalFee) || 0);
  const netDisbursedToOwners = Math.max(0, totalWithdrawal - totalFee);
  const netCashFlow = totalDeposit - netDisbursedToOwners;
  const physicalCashCounted = Number(params.physicalCashCounted) || 0;
  const cashDiscrepancy = physicalCashCounted - netCashFlow;

  return {
    totalDeposit,
    totalWithdrawal,
    totalFee,
    netCashFlow,
    cashDiscrepancy,
    isBalanced: cashDiscrepancy === 0,
  };
}
