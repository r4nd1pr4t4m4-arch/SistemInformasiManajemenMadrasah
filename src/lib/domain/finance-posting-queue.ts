import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import type { CashbookPaymentChannel } from './finance-terminology';

export type RabStatus =
  | 'DRAFT'
  | 'PENDING_TREASURER'
  | 'REVISION_REQUESTED'
  | 'PENDING_HEADMASTER'
  | 'APPROVED'
  | 'REJECTED'
  | 'DISBURSED'
  | 'LPJ_SUBMITTED'
  | 'CLOSED_POSTED';

export type RabAction =
  | 'SUBMIT_TO_TREASURER'
  | 'TREASURER_APPROVE'
  | 'TREASURER_REVISE'
  | 'TREASURER_REJECT'
  | 'HEADMASTER_APPROVE'
  | 'HEADMASTER_REVISE'
  | 'HEADMASTER_REJECT'
  | 'DISBURSE'
  | 'SUBMIT_LPJ'
  | 'VERIFY_LPJ';

export type PostingSourceModule =
  | 'SPP_PAYMENT'
  | 'KOMITE_PAYMENT'
  | 'TABUNGAN_FEE'
  | 'HONORARIUM'
  | 'RAB_LPJ';

export interface RabTransitionResult {
  allowed: boolean;
  nextStatus?: RabStatus;
  reason?: string;
}

const FULL_TREASURER_ROLES = new Set(['SUPERADMIN', 'OPERATOR', 'BENDAHARA', 'KEPALA_TU']);
const HEADMASTER_ROLES = new Set(['SUPERADMIN', 'KEPALA_LEMBAGA']);

export function canUserActAsTreasurerForSource(roles: string[], fundingSource: string): boolean {
  if (roles.some((r) => FULL_TREASURER_ROLES.has(r))) return true;
  if (roles.includes('BENDAHARA_KOMITE') && String(fundingSource).toUpperCase() === 'KOMITE') {
    return true;
  }
  return false;
}

export function canUserActAsHeadmaster(roles: string[]): boolean {
  return roles.some((r) => HEADMASTER_ROLES.has(r));
}

export function evaluateRabTransition(params: {
  currentStatus: RabStatus;
  action: RabAction;
  actorRoles: string[];
  isRequester: boolean;
  fundingSource: string;
}): RabTransitionResult {
  const { currentStatus, action, actorRoles, isRequester, fundingSource } = params;
  const isTreasurer = canUserActAsTreasurerForSource(actorRoles, fundingSource);
  const isHeadmaster = canUserActAsHeadmaster(actorRoles);

  switch (action) {
    case 'SUBMIT_TO_TREASURER':
      if (!isRequester && !isTreasurer) {
        return { allowed: false, reason: 'Hanya pengaju RAB yang dapat mengajukan ulang.' };
      }
      if (currentStatus !== 'DRAFT' && currentStatus !== 'REVISION_REQUESTED') {
        return { allowed: false, reason: 'Hanya RAB berstatus Draf atau Perlu Revisi yang dapat diajukan.' };
      }
      return { allowed: true, nextStatus: 'PENDING_TREASURER' };

    case 'TREASURER_APPROVE':
      if (!isTreasurer) {
        return { allowed: false, reason: 'Hanya Bendahara berwenang untuk sumber dana ini yang dapat memverifikasi pagu.' };
      }
      if (currentStatus !== 'PENDING_TREASURER') {
        return { allowed: false, reason: 'RAB tidak sedang menunggu verifikasi Bendahara.' };
      }
      return { allowed: true, nextStatus: 'PENDING_HEADMASTER' };

    case 'TREASURER_REVISE':
      if (!isTreasurer) {
        return { allowed: false, reason: 'Hanya Bendahara berwenang yang dapat meminta revisi tahap 1.' };
      }
      if (currentStatus !== 'PENDING_TREASURER') {
        return { allowed: false, reason: 'RAB tidak sedang menunggu verifikasi Bendahara.' };
      }
      return { allowed: true, nextStatus: 'REVISION_REQUESTED' };

    case 'TREASURER_REJECT':
      if (!isTreasurer) {
        return { allowed: false, reason: 'Hanya Bendahara berwenang yang dapat menolak pada tahap 1.' };
      }
      if (currentStatus !== 'PENDING_TREASURER') {
        return { allowed: false, reason: 'RAB tidak sedang menunggu verifikasi Bendahara.' };
      }
      return { allowed: true, nextStatus: 'REJECTED' };

    case 'HEADMASTER_APPROVE':
      if (!isHeadmaster) {
        return { allowed: false, reason: 'Hanya Kepala Lembaga atau Superadmin yang berwenang menyetujui RAB tahap 2.' };
      }
      if (currentStatus !== 'PENDING_HEADMASTER') {
        return { allowed: false, reason: 'RAB belum diverifikasi Bendahara atau tidak sedang menunggu persetujuan Kepala.' };
      }
      return { allowed: true, nextStatus: 'APPROVED' };

    case 'HEADMASTER_REVISE':
      if (!isHeadmaster) {
        return { allowed: false, reason: 'Hanya Kepala Lembaga atau Superadmin yang berwenang meminta revisi tahap 2.' };
      }
      if (currentStatus !== 'PENDING_HEADMASTER') {
        return { allowed: false, reason: 'RAB tidak sedang menunggu persetujuan Kepala.' };
      }
      return { allowed: true, nextStatus: 'REVISION_REQUESTED' };

    case 'HEADMASTER_REJECT':
      if (!isHeadmaster) {
        return { allowed: false, reason: 'Hanya Kepala Lembaga atau Superadmin yang berwenang menolak tahap 2.' };
      }
      if (currentStatus !== 'PENDING_HEADMASTER') {
        return { allowed: false, reason: 'RAB tidak sedang menunggu persetujuan Kepala.' };
      }
      return { allowed: true, nextStatus: 'REJECTED' };

    case 'DISBURSE':
      if (!isTreasurer) {
        return { allowed: false, reason: 'Hanya Bendahara berwenang yang dapat mencairkan dana RAB.' };
      }
      if (currentStatus !== 'APPROVED') {
        return { allowed: false, reason: 'Dana hanya dapat dicairkan setelah disetujui Kepala Lembaga.' };
      }
      return { allowed: true, nextStatus: 'DISBURSED' };

    case 'SUBMIT_LPJ':
      if (!isRequester && !isTreasurer) {
        return { allowed: false, reason: 'Hanya pengaju RAB yang dapat mengunggah LPJ realisasi.' };
      }
      if (currentStatus !== 'DISBURSED') {
        return { allowed: false, reason: 'LPJ hanya dapat diunggah setelah dana berstatus dicairkan.' };
      }
      return { allowed: true, nextStatus: 'LPJ_SUBMITTED' };

    case 'VERIFY_LPJ':
      if (!isTreasurer) {
        return { allowed: false, reason: 'Hanya Bendahara berwenang yang dapat memverifikasi LPJ.' };
      }
      if (currentStatus !== 'LPJ_SUBMITTED') {
        return { allowed: false, reason: 'Belum ada LPJ yang diajukan untuk RAB ini.' };
      }
      return { allowed: true, nextStatus: 'CLOSED_POSTED' };

    default:
      return { allowed: false, reason: 'Aksi RAB tidak dikenali.' };
  }
}

export interface EnqueueFinancePostingInput {
  sourceModule: PostingSourceModule;
  sourceRefId: string;
  entryDate?: string;
  entryType: 'MASUK' | 'KELUAR';
  suggestedFundingSource: string;
  suggestedCategory: string;
  budgetPlanId?: string | null;
  description: string;
  amount: number;
  paymentChannel?: CashbookPaymentChannel;
  referenceNo?: string | null;
  receiptUrl?: string | null;
  createdBy?: string | null;
}

/**
 * Memasukkan transaksi dari sub-modul keuangan (SPP/Komite, Fee Tabungan, Honorarium, LPJ RAB)
 * ke Antrean Posting Semi-Otomatis BKU (`finance_posting_queue`) secara idempoten & non-blocking.
 */
export async function enqueueFinancePosting(input: EnqueueFinancePostingInput): Promise<void> {
  if (!isSupabaseAdminConfigured()) return;
  if (!Number.isFinite(input.amount) || input.amount <= 0) return;

  try {
    const supabase = createSupabaseAdminClient();
    const todayWib = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
    const entryDate =
      input.entryDate && /^\d{4}-\d{2}-\d{2}$/.test(input.entryDate) ? input.entryDate : todayWib;

    const { error } = await supabase.from('finance_posting_queue').upsert(
      {
        source_module: input.sourceModule,
        source_ref_id: input.sourceRefId,
        entry_date: entryDate,
        entry_type: input.entryType,
        suggested_funding_source: input.suggestedFundingSource.toUpperCase(),
        suggested_category: input.suggestedCategory,
        budget_plan_id: input.budgetPlanId || null,
        description: input.description,
        amount: Math.round(input.amount),
        payment_channel: input.paymentChannel || 'TUNAI',
        reference_no: input.referenceNo || null,
        receipt_url: input.receiptUrl || null,
        status: 'PENDING',
        created_by: input.createdBy || null,
      },
      { onConflict: 'source_module,source_ref_id', ignoreDuplicates: true }
    );

    if (error && error.code !== '42P01') {
      console.error('[SIMMS PostingQueue] enqueue failed:', error.code, error.message);
    }
  } catch (err) {
    console.error('[SIMMS PostingQueue] unexpected error:', err);
  }
}

export function mapPaymentMethodToChannel(method?: string | null): CashbookPaymentChannel {
  const m = String(method || 'TUNAI').toUpperCase();
  if (m === 'TRANSFER' || m === 'BANK') return 'BANK';
  if (m === 'QRIS' || m === 'TABUNGAN' || m === 'NON_TUNAI') return 'NON_TUNAI';
  return 'TUNAI';
}
