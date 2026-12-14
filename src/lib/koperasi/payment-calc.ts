import {
  calculateWithdrawalFee,
  DEFAULT_WITHDRAWAL_FEE_TIERS,
  type SavingsFeeTier,
} from '@/lib/domain/tabungan-fee';

export type KoperasiPaymentMethod = 'TUNAI' | 'QRIS' | 'TRANSFER_BANK' | 'SALDO_SUKARELA';

export interface PaymentFeeConfig {
  pay_enable_tunai: boolean;
  pay_enable_qris: boolean;
  pay_enable_transfer: boolean;
  pay_enable_saldo: boolean;
  qris_max_amount: number;
  fee_cash: number;
  fee_qris_percent: number;
  fee_transfer_flat: number;
}

export interface PaymentBreakdown {
  method: KoperasiPaymentMethod;
  subtotal: number;
  discountAmount: number;
  /** Tagihan bersih setelah diskon voucher, SEBELUM biaya layanan (dasar Poin & batas QRIS) */
  netBillAmount: number;
  serviceFee: number;
  /** Khusus SALDO_SUKARELA: nominal penarikan kelipatan Rp 1.000 */
  withdrawalGrossAmount: number | null;
  /** Khusus SALDO_SUKARELA: biaya penarikan sesuai savings_withdrawal_fee_tiers DB-1 */
  withdrawalFeePercentage: number;
  withdrawalFeeAmount: number | null;
  /** Khusus SALDO_SUKARELA: kelebihan net_amount - netBillAmount yang otomatis dikembalikan */
  withdrawalChangeAmount: number | null;
  /** Total yang dibayar/dipotong (untuk SALDO_SUKARELA = withdrawalGrossAmount, lainnya = netBillAmount + serviceFee) */
  grandTotal: number;
  requiresProofUpload: boolean;
  autoComplete: boolean;
}

/**
 * Mencari nominal penarikan kelipatan Rp 1.000 terkecil (W) sehingga:
 *   net_amount(W) = W - fee(W) >= targetNetBill
 * Mengembalikan { grossAmount, feePercentage, feeAmount, netAmount, changeAmount }.
 */
export function calculateSavingsDeduction(
  targetNetBill: number,
  feeTiers: SavingsFeeTier[] = DEFAULT_WITHDRAWAL_FEE_TIERS
): {
  grossAmount: number;
  feePercentage: number;
  feeAmount: number;
  netAmount: number;
  changeAmount: number;
} {
  const bill = Math.max(0, Math.round(targetNetBill));
  if (bill === 0) {
    return { grossAmount: 0, feePercentage: 0, feeAmount: 0, netAmount: 0, changeAmount: 0 };
  }

  // Mulai dari kelipatan 1.000 ke atas dari bill
  let candidate = Math.max(1000, Math.ceil(bill / 1000) * 1000);

  // Iterasi aman (maks 200 langkah; pada fee 0-15% biasanya ketemu dalam 1-30 langkah)
  for (let i = 0; i < 500; i++) {
    const calc = calculateWithdrawalFee(candidate, feeTiers);
    if (calc.netAmount >= bill) {
      return {
        grossAmount: candidate,
        feePercentage: calc.feePercentage,
        feeAmount: calc.feeAmount,
        netAmount: calc.netAmount,
        changeAmount: calc.netAmount - bill,
      };
    }
    // Lompatan cepat jika selisih besar, atau +1000 jika dekat
    const deficit = bill - calc.netAmount;
    const step = deficit > 1000 ? Math.ceil(deficit / 1000) * 1000 : 1000;
    candidate += step;
  }

  throw new Error('Tidak dapat menghitung nominal penarikan saldo sukarela yang valid.');
}

/**
 * Menghitung rincian pembayaran untuk Checkout Belanja maupun Pembayaran Angsuran Cicilan.
 */
export function computeKoperasiPayment(params: {
  method: KoperasiPaymentMethod;
  subtotal: number;
  discountAmount?: number;
  config: PaymentFeeConfig;
  feeTiers?: SavingsFeeTier[];
}): { ok: true; breakdown: PaymentBreakdown } | { ok: false; error: string } {
  const { method, config } = params;
  const subtotal = Math.max(0, Math.round(params.subtotal));
  const discountAmount = Math.max(0, Math.min(subtotal, Math.round(params.discountAmount || 0)));
  const netBillAmount = Math.max(0, subtotal - discountAmount);

  if (method === 'TUNAI' && !config.pay_enable_tunai) {
    return { ok: false, error: 'Metode pembayaran Tunai ke Kasir sedang dinonaktifkan.' };
  }
  if (method === 'QRIS' && !config.pay_enable_qris) {
    return { ok: false, error: 'Metode pembayaran QRIS sedang dinonaktifkan.' };
  }
  if (method === 'TRANSFER_BANK' && !config.pay_enable_transfer) {
    return { ok: false, error: 'Metode pembayaran Transfer Bank sedang dinonaktifkan.' };
  }
  if (method === 'SALDO_SUKARELA' && !config.pay_enable_saldo) {
    return { ok: false, error: 'Metode pembayaran Potong Saldo Simpanan Sukarela sedang dinonaktifkan.' };
  }

  if (method === 'QRIS' && netBillAmount > config.qris_max_amount) {
    return {
      ok: false,
      error: `Pembayaran QRIS hanya tersedia untuk tagihan maksimal Rp ${config.qris_max_amount.toLocaleString('id-ID')}. Gunakan Tunai ke Kasir atau Transfer Bank.`,
    };
  }

  if (method === 'TUNAI') {
    const serviceFee = Math.max(0, Math.round(config.fee_cash || 0));
    return {
      ok: true,
      breakdown: {
        method,
        subtotal,
        discountAmount,
        netBillAmount,
        serviceFee,
        withdrawalGrossAmount: null,
        withdrawalFeePercentage: 0,
        withdrawalFeeAmount: null,
        withdrawalChangeAmount: null,
        grandTotal: netBillAmount + serviceFee,
        requiresProofUpload: false,
        autoComplete: false,
      },
    };
  }

  if (method === 'QRIS') {
    const pct = Math.max(0, Number(config.fee_qris_percent || 0));
    const serviceFee = Math.round((netBillAmount * pct) / 100);
    return {
      ok: true,
      breakdown: {
        method,
        subtotal,
        discountAmount,
        netBillAmount,
        serviceFee,
        withdrawalGrossAmount: null,
        withdrawalFeePercentage: 0,
        withdrawalFeeAmount: null,
        withdrawalChangeAmount: null,
        grandTotal: netBillAmount + serviceFee,
        requiresProofUpload: true,
        autoComplete: false,
      },
    };
  }

  if (method === 'TRANSFER_BANK') {
    const serviceFee = Math.max(0, Math.round(config.fee_transfer_flat || 0));
    return {
      ok: true,
      breakdown: {
        method,
        subtotal,
        discountAmount,
        netBillAmount,
        serviceFee,
        withdrawalGrossAmount: null,
        withdrawalFeePercentage: 0,
        withdrawalFeeAmount: null,
        withdrawalChangeAmount: null,
        grandTotal: netBillAmount + serviceFee,
        requiresProofUpload: true,
        autoComplete: false,
      },
    };
  }

  // SALDO_SUKARELA: bebas biaya layanan tambahan, berlaku biaya tarik DB-1, kelipatan Rp 1.000, auto-complete
  const tiers = params.feeTiers && params.feeTiers.length > 0 ? params.feeTiers : DEFAULT_WITHDRAWAL_FEE_TIERS;
  const ded = calculateSavingsDeduction(netBillAmount, tiers);

  return {
    ok: true,
    breakdown: {
      method,
      subtotal,
      discountAmount,
      netBillAmount,
      serviceFee: 0,
      withdrawalGrossAmount: ded.grossAmount,
      withdrawalFeePercentage: ded.feePercentage,
      withdrawalFeeAmount: ded.feeAmount,
      withdrawalChangeAmount: ded.changeAmount,
      grandTotal: ded.grossAmount,
      requiresProofUpload: false,
      autoComplete: true,
    },
  };
}

/**
 * Refund pembatalan Potong Saldo Simpanan Sukarela (Opsi B):
 * Hanya mengembalikan nilai tagihan (netBillAmount), biaya penarikan tetap tidak dikembalikan.
 */
export function computeSavingsCancelRefundOptionB(netBillAmount: number): number {
  return Math.max(0, Math.round(netBillAmount));
}

export interface LoyaltyLevelInfo {
  name: string;
  minPoints: number;
  multiplier: number;
}

export const KOPERASI_LOYALTY_LEVELS: readonly LoyaltyLevelInfo[] = [
  { name: 'Basic', minPoints: 0, multiplier: 1.0 },
  { name: 'Perunggu', minPoints: 100, multiplier: 1.1 },
  { name: 'Perak', minPoints: 300, multiplier: 1.2 },
  { name: 'Emas', minPoints: 600, multiplier: 1.3 },
  { name: 'Platinum', minPoints: 1000, multiplier: 1.4 },
  { name: 'Diamond', minPoints: 2000, multiplier: 1.5 },
] as const;

export function resolveLoyaltyLevel(currentPoints: number): LoyaltyLevelInfo {
  let level = KOPERASI_LOYALTY_LEVELS[0];
  for (const item of KOPERASI_LOYALTY_LEVELS) {
    if (currentPoints >= item.minPoints) {
      level = item;
    }
  }
  return level;
}

export function calculateEarnedPoints(
  netBillAmount: number,
  rasioPoin: number,
  currentMemberPoints: number
): { points: number; multiplier: number; levelName: string } {
  const ratio = Math.max(100, Math.round(rasioPoin || 10000));
  const basePoints = Math.floor(Math.max(0, netBillAmount) / ratio);
  const level = resolveLoyaltyLevel(currentMemberPoints);
  const points = Math.round(basePoints * level.multiplier * 100) / 100;
  return { points, multiplier: level.multiplier, levelName: level.name };
}
