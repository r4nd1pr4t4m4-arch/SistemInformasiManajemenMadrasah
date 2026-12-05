export interface ActiveScholarshipInput {
  schemeName: string;
  discountType: 'PERCENT' | 'FIXED';
  discountValue: number;
  appliesToCategories: string[];
}

export interface StackedDiscountResult {
  baseAmount: number;
  siblingDiscount: number;
  scholarshipDiscount: number;
  finalAmount: number;
  discountNotes: string | null;
}

/**
 * Menghitung potongan SPP/Iuran Komite secara berurutan (stackable):
 * 1. Diskon Kelompok Saudara Kandung dihitung lebih dahulu.
 * 2. Dilanjutkan potongan Beasiswa/Keringanan yang sesuai kategori biaya.
 * 3. Batas bawah tagihan selalu Rp 0.
 */
export function calculateStackedBillDiscount(params: {
  baseAmount: number;
  feeCategory: string;
  isSiblingExempt: boolean;
  siblingGroupName?: string | null;
  scholarships: ActiveScholarshipInput[];
}): StackedDiscountResult {
  const baseAmount = Math.max(0, Math.round(Number(params.baseAmount) || 0));
  const categoryUpper = String(params.feeCategory || 'SPP').toUpperCase();
  const notes: string[] = [];

  const siblingEligible = categoryUpper === 'SPP' || categoryUpper === 'KOMITE';
  const siblingDiscount = params.isSiblingExempt && siblingEligible ? baseAmount : 0;
  if (siblingDiscount > 0) {
    notes.push(
      `Bebas Saudara Kandung${params.siblingGroupName ? ` (${params.siblingGroupName})` : ''}: -Rp ${siblingDiscount.toLocaleString('id-ID')}`
    );
  }

  let running = Math.max(0, baseAmount - siblingDiscount);
  let scholarshipDiscount = 0;

  for (const sch of params.scholarships) {
    if (running <= 0) break;
    const allowedCats = (sch.appliesToCategories || []).map((c) => String(c).toUpperCase());
    if (allowedCats.length > 0 && !allowedCats.includes(categoryUpper)) continue;

    const rawVal = Math.max(0, Number(sch.discountValue) || 0);
    if (rawVal <= 0) continue;

    const cut =
      sch.discountType === 'PERCENT'
        ? Math.min(running, Math.round((running * Math.min(100, rawVal)) / 100))
        : Math.min(running, Math.round(rawVal));

    if (cut > 0) {
      running = Math.max(0, running - cut);
      scholarshipDiscount += cut;
      notes.push(
        `${sch.schemeName} (${sch.discountType === 'PERCENT' ? `${Math.min(100, rawVal)}%` : `Rp ${rawVal.toLocaleString('id-ID')}`}): -Rp ${cut.toLocaleString('id-ID')}`
      );
    }
  }

  return {
    baseAmount,
    siblingDiscount,
    scholarshipDiscount,
    finalAmount: running,
    discountNotes: notes.length > 0 ? notes.join(' | ') : null,
  };
}

export type BillAgingBucket =
  | 'BELUM_JATUH_TEMPO'
  | 'LEWAT_1_30'
  | 'LEWAT_31_90'
  | 'LEWAT_90_PLUS';

export function classifyBillAging(
  dueDateIso: string | null | undefined,
  todayIso: string
): { bucket: BillAgingBucket; daysOverdue: number } {
  if (!dueDateIso || !/^\d{4}-\d{2}-\d{2}$/.test(dueDateIso)) {
    return { bucket: 'BELUM_JATUH_TEMPO', daysOverdue: 0 };
  }
  const dueMs = Date.parse(`${dueDateIso}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  if (Number.isNaN(dueMs) || Number.isNaN(todayMs)) {
    return { bucket: 'BELUM_JATUH_TEMPO', daysOverdue: 0 };
  }
  const diffDays = Math.floor((todayMs - dueMs) / 86_400_000);
  if (diffDays <= 0) return { bucket: 'BELUM_JATUH_TEMPO', daysOverdue: 0 };
  if (diffDays <= 30) return { bucket: 'LEWAT_1_30', daysOverdue: diffDays };
  if (diffDays <= 90) return { bucket: 'LEWAT_31_90', daysOverdue: diffDays };
  return { bucket: 'LEWAT_90_PLUS', daysOverdue: diffDays };
}

export interface EwsFinanceStudentRisk {
  studentId: string;
  studentName: string;
  nis: string | null;
  classroomName: string | null;
  overdueCount: number;
  totalArrears: number;
  riskLevel: 'PERHATIAN' | 'PRIORITAS_BANTUAN';
}

export function computeHumaneEwsFinanceRisks(
  unpaidBills: Array<{
    student_id: string;
    student_name: string;
    nis?: string | null;
    classroom_name?: string | null;
    remaining_amount: number;
    due_date?: string | null;
  }>,
  todayIso: string
): EwsFinanceStudentRisk[] {
  const byStudent = new Map<
    string,
    {
      studentName: string;
      nis: string | null;
      classroomName: string | null;
      overdueCount: number;
      totalArrears: number;
    }
  >();

  for (const b of unpaidBills) {
    if (b.remaining_amount <= 0) continue;
    const aging = classifyBillAging(b.due_date, todayIso);
    if (aging.daysOverdue <= 0) continue;
    const cur = byStudent.get(b.student_id) || {
      studentName: b.student_name,
      nis: b.nis || null,
      classroomName: b.classroom_name || null,
      overdueCount: 0,
      totalArrears: 0,
    };
    cur.overdueCount += 1;
    cur.totalArrears += b.remaining_amount;
    byStudent.set(b.student_id, cur);
  }

  const results: EwsFinanceStudentRisk[] = [];
  for (const [studentId, stat] of byStudent.entries()) {
    if (stat.overdueCount < 2) continue;
    results.push({
      studentId,
      studentName: stat.studentName,
      nis: stat.nis,
      classroomName: stat.classroomName,
      overdueCount: stat.overdueCount,
      totalArrears: stat.totalArrears,
      riskLevel: stat.overdueCount >= 3 ? 'PRIORITAS_BANTUAN' : 'PERHATIAN',
    });
  }

  return results.sort((a, b) => b.overdueCount - a.overdueCount || b.totalArrears - a.totalArrears);
}

export interface FinancePaymentChannel {
  id: string;
  bank_name: string;
  account_number: string;
  account_holder: string;
  purpose: 'SPP' | 'KOMITE' | 'SEMUA';
  qris_image_url?: string | null;
  notes?: string | null;
}
