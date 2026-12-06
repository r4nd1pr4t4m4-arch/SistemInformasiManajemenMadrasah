import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import { requireApiRoles } from '@/lib/auth/api-guard';
import { sanitizeApiError } from '@/lib/security/api-error';
import { recordAuditLog } from '@/lib/security/audit-log';
import {
  ALL_FUNDING_SOURCES,
  computeSpjReadiness,
  evaluateBudgetGuardrail,
  INDONESIAN_MONTHS,
  isMonthClosedForFundingSource,
  normalizeSpjChecklist,
  resolveFinanceTerminology,
  SNP_STANDARDS,
  type FinanceFundingSource,
} from '@/lib/domain/finance-terminology';

const VIEW_ROLES = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'BENDAHARA',
  'BENDAHARA_KOMITE',
  'KEPALA_TU',
] as const;

const FULL_MANAGE_ROLES = ['SUPERADMIN', 'OPERATOR', 'BENDAHARA', 'KEPALA_TU'] as const;
const REOPEN_ROLES = ['SUPERADMIN', 'KEPALA_LEMBAGA'] as const;

const FundingSourceEnum = z.enum(ALL_FUNDING_SOURCES as [FinanceFundingSource, ...FinanceFundingSource[]]);
const PaymentChannelEnum = z.enum(['TUNAI', 'BANK', 'NON_TUNAI']);
const TaxTypeEnum = z.enum(['NONE', 'PPN', 'PPH_21', 'PPH_22', 'PPH_23', 'PAJAK_DAERAH']);
const TaxStatusEnum = z.enum(['TIDAK_ADA', 'BELUM_SETOR', 'SUDAH_SETOR']);

const SpjChecklistSchema = z.object({
  kuitansi: z.boolean().default(false),
  nota_faktur: z.boolean().default(false),
  bukti_pajak: z.boolean().default(false),
  dokumentasi_foto: z.boolean().default(false),
  bast: z.boolean().default(false),
});

function getCurrentWibYear(): number {
  const iso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  const parsed = Number(iso.slice(0, 4));
  return Number.isFinite(parsed) && parsed >= 2020 ? parsed : new Date().getFullYear();
}

function parseFiscalYearFromDate(dateStr: string | null | undefined, fallback: number): number {
  if (!dateStr) return fallback;
  const parsed = Number(String(dateStr).slice(0, 4));
  return Number.isFinite(parsed) && parsed >= 2000 && parsed <= 2100 ? parsed : fallback;
}

function parseMonthFromDate(dateStr: string | null | undefined): number {
  if (!dateStr || dateStr.length < 7) return 1;
  const parsed = Number(String(dateStr).slice(5, 7));
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 12 ? parsed : 1;
}

function matchesFiscalYearFilter(
  itemYear: number,
  filter: string,
  currentFiscalYear: number
): boolean {
  if (filter === 'ALL') return true;
  if (filter === 'ARCHIVE') return itemYear < currentFiscalYear;
  if (filter === 'ACTIVE') return itemYear === currentFiscalYear;
  const parsed = Number(filter);
  if (Number.isInteger(parsed) && parsed >= 2000 && parsed <= 2100) {
    return itemYear === parsed;
  }
  return itemYear === currentFiscalYear;
}

function resolveUserFinancePermissions(roles: string[]) {
  const canManageAll = roles.some((r) => (FULL_MANAGE_ROLES as readonly string[]).includes(r));
  const isKomiteTreasurer = roles.includes('BENDAHARA_KOMITE');
  const canManageKomiteOnly = !canManageAll && isKomiteTreasurer;
  const canReopenClosing = roles.some((r) => (REOPEN_ROLES as readonly string[]).includes(r));
  const canCloseMonth = canManageAll || canManageKomiteOnly || roles.includes('KEPALA_LEMBAGA');

  return {
    canManageAll,
    canManageKomiteOnly,
    canManageAny: canManageAll || canManageKomiteOnly,
    canReopenClosing,
    canCloseMonth,
  };
}

function canUserManageFundingSource(
  roles: string[],
  fundingSource: string
): boolean {
  const perms = resolveUserFinancePermissions(roles);
  if (perms.canManageAll) return true;
  if (perms.canManageKomiteOnly && String(fundingSource).toUpperCase() === 'KOMITE') {
    return true;
  }
  return false;
}

async function fetchActiveClosings(
  supabase: ReturnType<typeof createSupabaseAdminClient>
) {
  const { data, error } = await supabase
    .from('cashbook_monthly_closings')
    .select('*')
    .order('fiscal_year', { ascending: false })
    .order('month', { ascending: false });

  if (error) {
    // Toleransi jika migrasi 0065 belum diterapkan di environment tertentu
    if (error.code === '42P01') return [];
    return [];
  }
  return data || [];
}

export async function GET(request: Request) {
  const guard = await requireApiRoles([...VIEW_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;

  const currentFiscalYear = getCurrentWibYear();
  const { searchParams } = new URL(request.url);
  const rawFiscalYear = (searchParams.get('fiscalYear') || 'ACTIVE').trim().toUpperCase();
  const selectedFiscalYear = rawFiscalYear || 'ACTIVE';
  const permissions = resolveUserFinancePermissions(guard.session.roles);

  if (!isSupabaseAdminConfigured()) {
    const terminology = resolveFinanceTerminology('MADRASAH', 'MA');
    return NextResponse.json({
      currentFiscalYear,
      selectedFiscalYear,
      availableFiscalYears: [currentFiscalYear],
      archivedYears: [],
      terminology,
      permissions,
      budgets: [],
      entries: [],
      closings: [],
      snpSummary: [],
      subsidiarySummary: {
        tunai: { totalIn: 0, totalOut: 0, balance: 0 },
        bank: { totalIn: 0, totalOut: 0, balance: 0 },
        nonTunai: { totalIn: 0, totalOut: 0, balance: 0 },
        pajak: { totalCollected: 0, totalPaid: 0, totalUnpaid: 0, unpaidCount: 0 },
        spj: { totalExpenseEntries: 0, completeCount: 0, incompleteCount: 0, readinessPct: 100 },
      },
      summary: { totalIn: 0, totalOut: 0, balance: 0, totalBudget: 0 },
    });
  }

  const supabase = createSupabaseAdminClient();
  const [settingsRes, bRes, eRes, closingsRows] = await Promise.all([
    supabase
      .from('institution_settings')
      .select('institution_type, education_level, name, short_name, address, headmaster_name, head_title_label')
      .limit(1)
      .maybeSingle(),
    supabase.from('budget_plans').select('*').order('fiscal_year', { ascending: false }).order('code'),
    supabase
      .from('cashbook_entries')
      .select('*, budget:budget_plans(id, code, name, fiscal_year, snp_standard)')
      .order('entry_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(1500),
    fetchActiveClosings(supabase),
  ]);

  const settings = settingsRes.data;
  const terminology = resolveFinanceTerminology(
    settings?.institution_type,
    settings?.education_level
  );

  const rawBudgets = bRes.error ? [] : bRes.data || [];
  const rawEntries = eRes.error ? [] : eRes.data || [];

  // Hitung realisasi per pos anggaran dari seluruh transaksi terkait pos tersebut
  const spentByBudget = new Map<string, number>();
  for (const e of rawEntries) {
    if (e.entry_type === 'KELUAR' && e.budget_plan_id) {
      const amt = Number(e.amount || 0);
      spentByBudget.set(
        e.budget_plan_id as string,
        (spentByBudget.get(e.budget_plan_id as string) || 0) + amt
      );
    }
  }

  const yearsSet = new Set<number>([currentFiscalYear]);

  const allBudgets = rawBudgets.map((b) => {
    const fiscalYear = Number(b.fiscal_year) || currentFiscalYear;
    yearsSet.add(fiscalYear);
    const allocated = Number(b.allocated_amount || 0);
    const spent = spentByBudget.get(b.id as string) || 0;
    const q1 = Number(b.q1_plan || 0);
    const q2 = Number(b.q2_plan || 0);
    const q3 = Number(b.q3_plan || 0);
    const q4 = Number(b.q4_plan || 0);
    return {
      ...b,
      fiscal_year: fiscalYear,
      is_archived: fiscalYear < currentFiscalYear,
      q1_plan: q1,
      q2_plan: q2,
      q3_plan: q3,
      q4_plan: q4,
      stage1_plan: q1 + q2,
      stage2_plan: q3 + q4,
      spent_amount: spent,
      remaining_amount: allocated - spent,
      absorption_pct: allocated > 0 ? Math.round((spent / allocated) * 100) : 0,
    };
  });

  const allEntries = rawEntries.map((e) => {
    const linkedBudget = Array.isArray(e.budget) ? e.budget[0] : e.budget;
    const entryFiscalYear =
      (linkedBudget && Number(linkedBudget.fiscal_year)) ||
      parseFiscalYearFromDate(e.entry_date as string | null, currentFiscalYear);
    const entryMonth = parseMonthFromDate(e.entry_date as string | null);
    yearsSet.add(entryFiscalYear);

    const paymentChannel = (e.payment_channel || 'TUNAI') as 'TUNAI' | 'BANK' | 'NON_TUNAI';
    const taxType = (e.tax_type || 'NONE') as string;
    const taxAmount = Number(e.tax_amount || 0);
    const taxStatus = (e.tax_status || (taxType === 'NONE' ? 'TIDAK_ADA' : 'BELUM_SETOR')) as string;
    const spjChecklist = normalizeSpjChecklist(e.spj_checklist);
    const spjReadiness = computeSpjReadiness(spjChecklist, taxType !== 'NONE' && taxAmount > 0);
    const isMonthClosed = isMonthClosedForFundingSource(
      closingsRows,
      entryFiscalYear,
      entryMonth,
      e.funding_source as string
    );

    return {
      ...e,
      budget: linkedBudget || null,
      fiscal_year: entryFiscalYear,
      entry_month: entryMonth,
      is_archived: entryFiscalYear < currentFiscalYear,
      payment_channel: paymentChannel,
      tax_type: taxType,
      tax_amount: taxAmount,
      tax_status: taxStatus,
      spj_checklist: spjChecklist,
      spj_readiness: spjReadiness,
      is_month_closed: isMonthClosed,
    };
  });

  const availableFiscalYears = Array.from(yearsSet).sort((a, b) => b - a);
  const archivedYears = availableFiscalYears.filter((yr) => yr < currentFiscalYear);

  const filteredBudgets = allBudgets.filter((b) =>
    matchesFiscalYearFilter(b.fiscal_year, selectedFiscalYear, currentFiscalYear)
  );
  const filteredEntries = allEntries.filter((e) =>
    matchesFiscalYearFilter(e.fiscal_year, selectedFiscalYear, currentFiscalYear)
  );
  const filteredClosings = closingsRows.filter((c) =>
    matchesFiscalYearFilter(Number(c.fiscal_year), selectedFiscalYear, currentFiscalYear)
  );

  // Ringkasan 8 SNP
  const snpMap = new Map<string, { allocated: number; spent: number; count: number }>();
  for (const s of SNP_STANDARDS) {
    snpMap.set(s.code, { allocated: 0, spent: 0, count: 0 });
  }
  for (const b of filteredBudgets) {
    const key = b.snp_standard || 'UNMAPPED';
    const cur = snpMap.get(key) || { allocated: 0, spent: 0, count: 0 };
    cur.allocated += Number(b.allocated_amount || 0);
    cur.spent += Number(b.spent_amount || 0);
    cur.count += 1;
    snpMap.set(key, cur);
  }
  const snpSummary = SNP_STANDARDS.map((s) => {
    const stat = snpMap.get(s.code) || { allocated: 0, spent: 0, count: 0 };
    return {
      code: s.code,
      number: s.number,
      shortLabel: s.shortLabel,
      label: s.label,
      allocated: stat.allocated,
      spent: stat.spent,
      remaining: stat.allocated - stat.spent,
      absorptionPct: stat.allocated > 0 ? Math.round((stat.spent / stat.allocated) * 100) : 0,
      budgetCount: stat.count,
    };
  });

  // Ringkasan Buku Pembantu (Kas Tunai, Bank, Non-Tunai, Pajak, & SPJ)
  const tunai = { totalIn: 0, totalOut: 0, balance: 0 };
  const bank = { totalIn: 0, totalOut: 0, balance: 0 };
  const nonTunai = { totalIn: 0, totalOut: 0, balance: 0 };
  let totalTaxCollected = 0;
  let totalTaxPaid = 0;
  let totalTaxUnpaid = 0;
  let taxUnpaidCount = 0;
  let totalExpenseEntries = 0;
  let spjCompleteCount = 0;

  let totalIn = 0;
  let totalOut = 0;
  for (const e of filteredEntries) {
    const amt = Number(e.amount || 0);
    const channelTarget =
      e.payment_channel === 'BANK' ? bank : e.payment_channel === 'NON_TUNAI' ? nonTunai : tunai;

    if (e.entry_type === 'MASUK') {
      totalIn += amt;
      channelTarget.totalIn += amt;
    } else {
      totalOut += amt;
      channelTarget.totalOut += amt;
      totalExpenseEntries += 1;
      if (e.spj_readiness.isComplete) spjCompleteCount += 1;
    }

    if (e.tax_type !== 'NONE' && e.tax_amount > 0) {
      totalTaxCollected += e.tax_amount;
      if (e.tax_status === 'SUDAH_SETOR') {
        totalTaxPaid += e.tax_amount;
      } else {
        totalTaxUnpaid += e.tax_amount;
        taxUnpaidCount += 1;
      }
    }
  }
  tunai.balance = tunai.totalIn - tunai.totalOut;
  bank.balance = bank.totalIn - bank.totalOut;
  nonTunai.balance = nonTunai.totalIn - nonTunai.totalOut;

  const totalBudget = filteredBudgets.reduce((s, b) => s + Number(b.allocated_amount || 0), 0);

  return NextResponse.json({
    currentFiscalYear,
    selectedFiscalYear,
    availableFiscalYears,
    archivedYears,
    terminology,
    permissions,
    institution: {
      name: settings?.name || 'Institusi Pendidikan',
      short_name: settings?.short_name || null,
      address: settings?.address || null,
      headmaster_name: settings?.headmaster_name || null,
      head_title_label: settings?.head_title_label || terminology.headLabel,
    },
    budgets: filteredBudgets,
    entries: filteredEntries,
    closings: filteredClosings,
    snpSummary,
    subsidiarySummary: {
      tunai,
      bank,
      nonTunai,
      pajak: {
        totalCollected: totalTaxCollected,
        totalPaid: totalTaxPaid,
        totalUnpaid: totalTaxUnpaid,
        unpaidCount: taxUnpaidCount,
      },
      spj: {
        totalExpenseEntries,
        completeCount: spjCompleteCount,
        incompleteCount: totalExpenseEntries - spjCompleteCount,
        readinessPct:
          totalExpenseEntries > 0 ? Math.round((spjCompleteCount / totalExpenseEntries) * 100) : 100,
      },
    },
    summary: {
      totalIn,
      totalOut,
      balance: totalIn - totalOut,
      totalBudget,
    },
  });
}

export async function POST(request: Request) {
  const guard = await requireApiRoles([...VIEW_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  try {
    const body = await request.json();
    const supabase = createSupabaseAdminClient();
    const roles = guard.session.roles;
    const perms = resolveUserFinancePermissions(roles);

    const { data: instSettings } = await supabase
      .from('institution_settings')
      .select('institution_type, education_level, name')
      .limit(1)
      .maybeSingle();
    const terminology = resolveFinanceTerminology(
      instSettings?.institution_type,
      instSettings?.education_level
    );

    // 1. TAMBAH POS ANGGARAN (RKAM / RKAS)
    if (body.action === 'CREATE_BUDGET') {
      const p = z
        .object({
          fiscal_year: z.number().int().min(2020).max(2100),
          funding_source: FundingSourceEnum.default('BOS'),
          snp_standard: z.string().trim().max(80).optional().nullable(),
          bos_component: z.string().trim().max(80).optional().nullable(),
          code: z.string().trim().min(2, 'Kode pos anggaran minimal 2 karakter.').max(40, 'Kode pos maksimal 40 karakter.'),
          name: z.string().trim().min(3, 'Nama pos anggaran minimal 3 karakter.').max(200, 'Nama pos maksimal 200 karakter.'),
          allocated_amount: z.number().finite().min(0, 'Pagu anggaran tidak boleh negatif.').max(1_000_000_000_000, 'Pagu melebihi batas maksimum.'),
          q1_plan: z.number().finite().min(0).max(1_000_000_000_000).default(0),
          q2_plan: z.number().finite().min(0).max(1_000_000_000_000).default(0),
          q3_plan: z.number().finite().min(0).max(1_000_000_000_000).default(0),
          q4_plan: z.number().finite().min(0).max(1_000_000_000_000).default(0),
          notes: z.string().max(500).optional().nullable(),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || `Data pos ${terminology.planShort} tidak valid.` },
          { status: 400 }
        );
      }

      if (!canUserManageFundingSource(roles, p.data.funding_source)) {
        return NextResponse.json(
          {
            error: perms.canManageKomiteOnly
              ? `Bendahara Komite hanya berwenang mengelola pos ${terminology.planShort} bersumber Dana Komite.`
              : `Anda tidak memiliki izin mengelola pos anggaran ${terminology.planShort}.`,
          },
          { status: 403 }
        );
      }

      const quarterSum = p.data.q1_plan + p.data.q2_plan + p.data.q3_plan + p.data.q4_plan;
      const allocatedAmount =
        p.data.allocated_amount > 0 ? p.data.allocated_amount : quarterSum;

      if (quarterSum > 0 && quarterSum > allocatedAmount) {
        return NextResponse.json(
          {
            error: `Total rencana Triwulan 1–4 (${quarterSum.toLocaleString('id-ID')}) tidak boleh melebihi Pagu Anggaran (${allocatedAmount.toLocaleString('id-ID')}).`,
          },
          { status: 400 }
        );
      }

      const { data, error } = await supabase
        .from('budget_plans')
        .insert({
          fiscal_year: p.data.fiscal_year,
          funding_source: p.data.funding_source,
          snp_standard: p.data.snp_standard || null,
          bos_component: p.data.bos_component || null,
          code: p.data.code.toUpperCase(),
          name: p.data.name,
          allocated_amount: allocatedAmount,
          q1_plan: p.data.q1_plan,
          q2_plan: p.data.q2_plan,
          q3_plan: p.data.q3_plan,
          q4_plan: p.data.q4_plan,
          notes: p.data.notes?.trim() || null,
          created_by: guard.session.userId,
        })
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

      await recordAuditLog({
        session: guard.session,
        request,
        module: 'KEUANGAN_KAS_RKAS',
        action: 'BUDGET_PLAN_CREATED',
        entityType: 'budget_plans',
        entityId: data.id,
        summary: `Pos anggaran ${terminology.planShort} [${data.code}] ${data.name} ditambahkan (Pagu: Rp ${allocatedAmount.toLocaleString('id-ID')}).`,
        metadata: { fiscal_year: p.data.fiscal_year, funding_source: p.data.funding_source, allocated_amount: allocatedAmount },
      });

      return NextResponse.json({ budget: data });
    }

    // 2. TAMBAH ENTRI BKU
    if (body.action === 'CREATE_CASHBOOK') {
      const p = z
        .object({
          entry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Format tanggal transaksi tidak valid.'),
          entry_type: z.enum(['MASUK', 'KELUAR']),
          funding_source: FundingSourceEnum.default('BOS'),
          payment_channel: PaymentChannelEnum.default('TUNAI'),
          budget_plan_id: z.string().uuid().optional().nullable(),
          category: z.string().trim().min(2, 'Kategori minimal 2 karakter.').max(120, 'Kategori maksimal 120 karakter.'),
          description: z.string().trim().min(3, 'Uraian transaksi minimal 3 karakter.').max(500, 'Uraian transaksi maksimal 500 karakter.'),
          amount: z.number().finite().positive('Nominal harus lebih dari 0.').max(1_000_000_000_000, 'Nominal melebihi batas maksimum.'),
          reference_no: z.string().max(100).optional().nullable(),
          receipt_url: z
            .string()
            .trim()
            .max(1000)
            .refine(
              (val) => !val || /^https?:\/\//i.test(val) || val.startsWith('/'),
              'Tautan bukti harus diawali http://, https://, atau path internal (/).'
            )
            .optional()
            .nullable(),
          tax_type: TaxTypeEnum.default('NONE'),
          tax_amount: z.number().finite().min(0).max(1_000_000_000_000).default(0),
          tax_status: TaxStatusEnum.optional(),
          tax_ntpn: z.string().max(80).optional().nullable(),
          tax_paid_date: z.string().max(20).optional().nullable(),
          spj_checklist: SpjChecklistSchema.optional(),
          confirm_over_budget: z.boolean().optional().default(false),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data transaksi BKU tidak valid.' },
          { status: 400 }
        );
      }

      if (!canUserManageFundingSource(roles, p.data.funding_source)) {
        return NextResponse.json(
          {
            error: perms.canManageKomiteOnly
              ? 'Bendahara Komite hanya berwenang mencatat transaksi BKU bersumber Dana Komite.'
              : 'Anda tidak memiliki izin mencatat transaksi BKU.',
          },
          { status: 403 }
        );
      }

      const entryYear = Number(p.data.entry_date.slice(0, 4));
      const entryMonth = parseMonthFromDate(p.data.entry_date);

      // Cek kunci Tutup Buku Bulanan
      const closings = await fetchActiveClosings(supabase);
      if (isMonthClosedForFundingSource(closings, entryYear, entryMonth, p.data.funding_source)) {
        return NextResponse.json(
          {
            error: `Buku Kas bulan ${INDONESIAN_MONTHS[entryMonth - 1]} ${entryYear} sudah DITUTUP dan terkunci. Hubungi ${terminology.headLabel} atau Superadmin untuk membuka kunci (reopen) jika perlu koreksi.`,
          },
          { status: 403 }
        );
      }

      let guardrailExceeded = false;
      if (p.data.budget_plan_id) {
        const { data: linkedBudget } = await supabase
          .from('budget_plans')
          .select('id, fiscal_year, funding_source, allocated_amount, code, name')
          .eq('id', p.data.budget_plan_id)
          .maybeSingle();

        if (!linkedBudget) {
          return NextResponse.json(
            { error: `Pos anggaran ${terminology.planShort} tidak ditemukan.` },
            { status: 404 }
          );
        }
        if (Number(linkedBudget.fiscal_year) !== entryYear) {
          return NextResponse.json(
            {
              error: `Pos ${terminology.planShort} yang dipilih milik Tahun Anggaran ${linkedBudget.fiscal_year}, tidak sesuai dengan tahun tanggal transaksi (${entryYear}).`,
            },
            { status: 400 }
          );
        }
        if (perms.canManageKomiteOnly && linkedBudget.funding_source !== 'KOMITE') {
          return NextResponse.json(
            { error: `Bendahara Komite hanya dapat mengaitkan pos ${terminology.planShort} Dana Komite.` },
            { status: 403 }
          );
        }
        if (linkedBudget.funding_source !== p.data.funding_source) {
          return NextResponse.json(
            {
              error: `Sumber dana transaksi (${p.data.funding_source}) tidak cocok dengan sumber dana pos ${terminology.planShort} [${linkedBudget.code}] (${linkedBudget.funding_source}).`,
            },
            { status: 400 }
          );
        }

        if (p.data.entry_type === 'KELUAR') {
          const { data: existingSpentRows } = await supabase
            .from('cashbook_entries')
            .select('amount')
            .eq('budget_plan_id', linkedBudget.id)
            .eq('entry_type', 'KELUAR');

          const currentSpent = (existingSpentRows || []).reduce(
            (sum, row) => sum + Number(row.amount || 0),
            0
          );
          const guardrail = evaluateBudgetGuardrail(
            Number(linkedBudget.allocated_amount || 0),
            currentSpent,
            p.data.amount
          );
          if (guardrail.level === 'EXCEEDED' && !p.data.confirm_over_budget) {
            return NextResponse.json(
              {
                error: `Peringatan Pagu ${terminology.planShort}: Pengeluaran ini melampaui sisa pagu pos [${linkedBudget.code}] sebesar Rp ${guardrail.exceededBy.toLocaleString('id-ID')}. Centang konfirmasi over-budget bila tetap ingin mencatat.`,
                overBudget: true,
                exceededBy: guardrail.exceededBy,
              },
              { status: 409 }
            );
          }
          guardrailExceeded = guardrail.level === 'EXCEEDED';
        }
      }

      const hasTax = p.data.tax_type !== 'NONE' && p.data.tax_amount > 0;
      const effectiveTaxStatus = hasTax
        ? p.data.tax_status === 'SUDAH_SETOR'
          ? 'SUDAH_SETOR'
          : 'BELUM_SETOR'
        : 'TIDAK_ADA';

      const spjChecklist = p.data.spj_checklist || {
        kuitansi: Boolean(p.data.reference_no?.trim()),
        nota_faktur: Boolean(p.data.receipt_url?.trim()),
        bukti_pajak: effectiveTaxStatus === 'SUDAH_SETOR',
        dokumentasi_foto: false,
        bast: false,
      };

      const { data, error } = await supabase
        .from('cashbook_entries')
        .insert({
          entry_date: p.data.entry_date,
          entry_type: p.data.entry_type,
          funding_source: p.data.funding_source,
          payment_channel: p.data.payment_channel,
          budget_plan_id: p.data.budget_plan_id || null,
          category: p.data.category,
          description: p.data.description,
          amount: p.data.amount,
          reference_no: p.data.reference_no?.trim() || null,
          receipt_url: p.data.receipt_url?.trim() || null,
          tax_type: hasTax ? p.data.tax_type : 'NONE',
          tax_amount: hasTax ? p.data.tax_amount : 0,
          tax_status: effectiveTaxStatus,
          tax_ntpn: hasTax && effectiveTaxStatus === 'SUDAH_SETOR' ? p.data.tax_ntpn?.trim() || null : null,
          tax_paid_date:
            hasTax && effectiveTaxStatus === 'SUDAH_SETOR' ? p.data.tax_paid_date || null : null,
          spj_checklist: spjChecklist,
          source_module: 'MANUAL',
          created_by: guard.session.userId,
        })
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

      if (guardrailExceeded) {
        await recordAuditLog({
          session: guard.session,
          request,
          module: 'KEUANGAN_KAS_RKAS',
          action: 'CASHBOOK_OVER_BUDGET_RECORDED',
          entityType: 'cashbook_entries',
          entityId: data.id,
          summary: `Transaksi BKU melampaui pagu ${terminology.planShort} dicatat dengan konfirmasi: ${p.data.description}`,
          metadata: { amount: p.data.amount, budget_plan_id: p.data.budget_plan_id },
        });
      }

      return NextResponse.json({ entry: data });
    }

    // 3. PERBARUI CHECKLIST SPJ
    if (body.action === 'UPDATE_SPJ_CHECKLIST') {
      const p = z
        .object({
          entry_id: z.string().uuid(),
          spj_checklist: SpjChecklistSchema,
        })
        .safeParse(body);
      if (!p.success) {
        return NextResponse.json({ error: 'Data checklist SPJ tidak valid.' }, { status: 400 });
      }

      const { data: existing } = await supabase
        .from('cashbook_entries')
        .select('id, entry_date, funding_source')
        .eq('id', p.data.entry_id)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Entri BKU tidak ditemukan.' }, { status: 404 });
      }
      if (!canUserManageFundingSource(roles, existing.funding_source)) {
        return NextResponse.json({ error: 'Akses ditolak untuk sumber dana ini.' }, { status: 403 });
      }

      const entryYear = parseFiscalYearFromDate(existing.entry_date, getCurrentWibYear());
      const entryMonth = parseMonthFromDate(existing.entry_date);
      const closings = await fetchActiveClosings(supabase);
      if (isMonthClosedForFundingSource(closings, entryYear, entryMonth, existing.funding_source)) {
        return NextResponse.json(
          { error: 'Bulan transaksi ini sudah ditutup buku dan terkunci.' },
          { status: 403 }
        );
      }

      const { data, error } = await supabase
        .from('cashbook_entries')
        .update({ spj_checklist: p.data.spj_checklist, updated_at: new Date().toISOString() })
        .eq('id', p.data.entry_id)
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ entry: data });
    }

    // 4. PERBARUI STATUS SETOR PAJAK (BUKU PEMBANTU PAJAK)
    if (body.action === 'UPDATE_TAX_STATUS') {
      const p = z
        .object({
          entry_id: z.string().uuid(),
          tax_status: z.enum(['BELUM_SETOR', 'SUDAH_SETOR']),
          tax_ntpn: z.string().trim().optional().nullable(),
          tax_paid_date: z.string().optional().nullable(),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json({ error: 'Data penyetoran pajak tidak valid.' }, { status: 400 });
      }

      const { data: existing } = await supabase
        .from('cashbook_entries')
        .select('id, entry_date, funding_source, tax_type, spj_checklist')
        .eq('id', p.data.entry_id)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Entri BKU tidak ditemukan.' }, { status: 404 });
      }
      if (!canUserManageFundingSource(roles, existing.funding_source)) {
        return NextResponse.json({ error: 'Akses ditolak untuk sumber dana ini.' }, { status: 403 });
      }

      const entryYear = parseFiscalYearFromDate(existing.entry_date, getCurrentWibYear());
      const entryMonth = parseMonthFromDate(existing.entry_date);
      const closings = await fetchActiveClosings(supabase);
      if (isMonthClosedForFundingSource(closings, entryYear, entryMonth, existing.funding_source)) {
        return NextResponse.json(
          { error: 'Bulan transaksi ini sudah ditutup buku dan terkunci.' },
          { status: 403 }
        );
      }

      const nextChecklist = normalizeSpjChecklist(existing.spj_checklist);
      if (p.data.tax_status === 'SUDAH_SETOR') {
        nextChecklist.bukti_pajak = true;
      }

      const { data, error } = await supabase
        .from('cashbook_entries')
        .update({
          tax_status: p.data.tax_status,
          tax_ntpn: p.data.tax_status === 'SUDAH_SETOR' ? p.data.tax_ntpn || null : null,
          tax_paid_date:
            p.data.tax_status === 'SUDAH_SETOR'
              ? p.data.tax_paid_date || new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' })
              : null,
          spj_checklist: nextChecklist,
          updated_at: new Date().toISOString(),
        })
        .eq('id', p.data.entry_id)
        .select('*')
        .single();

      if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });
      return NextResponse.json({ entry: data });
    }

    // 5. TUTUP BUKU BULANAN (MONTHLY CLOSING + LEDGER QR VERIFIKASI)
    if (body.action === 'CLOSE_MONTH') {
      const p = z
        .object({
          fiscal_year: z.number().int().min(2020).max(2100),
          month: z.number().int().min(1).max(12),
          funding_source: z.string().trim().default('ALL'),
          notes: z.string().trim().optional().nullable(),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json({ error: 'Parameter tutup buku bulanan tidak valid.' }, { status: 400 });
      }

      const targetSource = p.data.funding_source.toUpperCase();
      if (!perms.canCloseMonth) {
        return NextResponse.json({ error: 'Anda tidak memiliki izin melakukan tutup buku bulanan.' }, { status: 403 });
      }
      if (perms.canManageKomiteOnly && targetSource !== 'KOMITE') {
        return NextResponse.json(
          { error: 'Bendahara Komite hanya dapat menutup buku khusus sumber dana KOMITE.' },
          { status: 403 }
        );
      }

      // Hitung saldo awal (sebelum bulan target dalam tahun anggaran tsb), mutasi bulan target, kas tunai, bank, & pajak belum setor
      const startDate = `${p.data.fiscal_year}-01-01`;
      const endMonthStr = String(p.data.month).padStart(2, '0');

      let query = supabase
        .from('cashbook_entries')
        .select('entry_date, entry_type, funding_source, payment_channel, amount, tax_type, tax_amount, tax_status')
        .gte('entry_date', startDate)
        .lte('entry_date', `${p.data.fiscal_year}-12-31`);

      if (targetSource !== 'ALL') {
        query = query.eq('funding_source', targetSource);
      }

      const { data: yearEntries, error: yearErr } = await query;
      if (yearErr) return NextResponse.json({ error: sanitizeApiError(yearErr) }, { status: 500 });

      let openingBalance = 0;
      let totalIn = 0;
      let totalOut = 0;
      let cashOnHand = 0;
      let bankBalance = 0;
      let taxUnpaidAmount = 0;

      for (const row of yearEntries || []) {
        const rowMonth = parseMonthFromDate(row.entry_date);
        if (rowMonth > p.data.month) continue;
        const amt = Number(row.amount || 0);
        const signed = row.entry_type === 'MASUK' ? amt : -amt;

        if (rowMonth < p.data.month) {
          openingBalance += signed;
        } else if (rowMonth === p.data.month) {
          if (row.entry_type === 'MASUK') totalIn += amt;
          else totalOut += amt;
        }

        const ch = (row.payment_channel || 'TUNAI').toUpperCase();
        if (ch === 'TUNAI') cashOnHand += signed;
        else bankBalance += signed;

        if (
          rowMonth === p.data.month &&
          row.tax_type &&
          row.tax_type !== 'NONE' &&
          row.tax_status !== 'SUDAH_SETOR'
        ) {
          taxUnpaidAmount += Number(row.tax_amount || 0);
        }
      }

      const closingBalance = openingBalance + totalIn - totalOut;
      const verificationCode = `BKU-${p.data.fiscal_year}${endMonthStr}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`;

      const { data: profileRow } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('id', guard.session.userId)
        .maybeSingle();

      const closedByName = profileRow?.full_name || guard.session.email || 'Bendahara';

      const { data: closingRow, error: closeErr } = await supabase
        .from('cashbook_monthly_closings')
        .upsert(
          {
            fiscal_year: p.data.fiscal_year,
            month: p.data.month,
            funding_source: targetSource,
            opening_balance: openingBalance,
            total_in: totalIn,
            total_out: totalOut,
            closing_balance: closingBalance,
            cash_on_hand: cashOnHand,
            bank_balance: bankBalance,
            tax_unpaid_amount: taxUnpaidAmount,
            status: 'CLOSED',
            notes: p.data.notes || null,
            verification_code: verificationCode,
            closed_by: guard.session.userId,
            closed_by_name: closedByName,
            closed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'fiscal_year,month,funding_source' }
        )
        .select('*')
        .single();

      if (closeErr) return NextResponse.json({ error: sanitizeApiError(closeErr) }, { status: 500 });

      // Daftarkan Berita Acara Tutup Kas ke document_verification_ledger (non-blocking)
      try {
        await supabase.from('document_verification_ledger').upsert(
          {
            reference_code: verificationCode,
            document_type: 'SURAT',
            title: `Berita Acara Tutup Kas BKU (${terminology.planShort}) — ${INDONESIAN_MONTHS[p.data.month - 1]} ${p.data.fiscal_year}`,
            issued_by: guard.session.userId,
            issued_at: new Date().toISOString(),
            metadata: {
              kind: 'BA_TUTUP_KAS_BKU',
              institutionName: instSettings?.name || 'Institusi',
              planShort: terminology.planShort,
              fiscalYear: p.data.fiscal_year,
              month: p.data.month,
              monthLabel: INDONESIAN_MONTHS[p.data.month - 1],
              fundingSource: targetSource,
              openingBalance,
              totalIn,
              totalOut,
              closingBalance,
              cashOnHand,
              bankBalance,
              closedByName,
            },
            is_revoked: false,
          },
          { onConflict: 'reference_code' }
        );
      } catch {
        // Abaikan jika tabel ledger belum dimigrasi
      }

      await recordAuditLog({
        session: guard.session,
        request,
        module: 'KEUANGAN_KAS_RKAS',
        action: 'MONTHLY_CLOSING_LOCKED',
        entityType: 'cashbook_monthly_closings',
        entityId: closingRow.id,
        summary: `Tutup Buku BKU ${INDONESIAN_MONTHS[p.data.month - 1]} ${p.data.fiscal_year} (${targetSource}) disahkan dengan saldo akhir Rp ${closingBalance.toLocaleString('id-ID')}.`,
        metadata: {
          fiscal_year: p.data.fiscal_year,
          month: p.data.month,
          funding_source: targetSource,
          closing_balance: closingBalance,
          verification_code: verificationCode,
        },
      });

      return NextResponse.json({ closing: closingRow });
    }

    // 6. BUKA KUNCI TUTUP BUKU BULANAN (REOPEN — KHUSUS KEPALA LEMBAGA / SUPERADMIN)
    if (body.action === 'REOPEN_MONTH') {
      if (!perms.canReopenClosing) {
        return NextResponse.json(
          {
            error: `Hanya ${terminology.headLabel} atau Superadmin yang berwenang membuka kunci Tutup Buku Bulanan.`,
          },
          { status: 403 }
        );
      }

      const p = z
        .object({
          closing_id: z.string().uuid(),
          reason: z.string().trim().min(10, 'Alasan pembukaan kunci wajib diisi minimal 10 karakter.'),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data pembukaan kunci tidak valid.' },
          { status: 400 }
        );
      }

      const { data: existing } = await supabase
        .from('cashbook_monthly_closings')
        .select('*')
        .eq('id', p.data.closing_id)
        .maybeSingle();

      if (!existing) {
        return NextResponse.json({ error: 'Data tutup buku bulanan tidak ditemukan.' }, { status: 404 });
      }

      const { data: reopened, error: reopenErr } = await supabase
        .from('cashbook_monthly_closings')
        .update({
          status: 'OPEN',
          reopen_count: Number(existing.reopen_count || 0) + 1,
          last_reopen_reason: p.data.reason,
          last_reopen_by: guard.session.userId,
          last_reopen_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', p.data.closing_id)
        .select('*')
        .single();

      if (reopenErr) return NextResponse.json({ error: sanitizeApiError(reopenErr) }, { status: 500 });

      await recordAuditLog({
        session: guard.session,
        request,
        module: 'KEUANGAN_KAS_RKAS',
        action: 'MONTHLY_CLOSING_REOPENED',
        entityType: 'cashbook_monthly_closings',
        entityId: reopened.id,
        summary: `Kunci Tutup Buku BKU ${INDONESIAN_MONTHS[(existing.month || 1) - 1]} ${existing.fiscal_year} (${existing.funding_source}) dibuka kembali. Alasan: ${p.data.reason}`,
        metadata: {
          fiscal_year: existing.fiscal_year,
          month: existing.month,
          funding_source: existing.funding_source,
          reason: p.data.reason,
          reopen_count: reopened.reopen_count,
        },
      });

      return NextResponse.json({ closing: reopened });
    }

    // 7. SINKRONISASI BELANJA MODAL BKU -> INVENTARIS SARPRAS (facilities)
    if (body.action === 'SYNC_TO_SARPRAS') {
      const p = z
        .object({
          entry_id: z.string().uuid(),
          name: z.string().trim().min(2, 'Nama barang/aset minimal 2 karakter.'),
          category: z.string().trim().min(2).default('Sarana & Prasarana'),
          quantity: z.number().int().min(1).default(1),
          condition: z.enum(['BAIK', 'RUSAK_RINGAN', 'RUSAK_BERAT']).default('BAIK'),
          description: z.string().trim().optional().nullable(),
        })
        .safeParse(body);

      if (!p.success) {
        return NextResponse.json(
          { error: p.error.issues[0]?.message || 'Data inventaris Sarpras tidak valid.' },
          { status: 400 }
        );
      }

      const { data: entryRow } = await supabase
        .from('cashbook_entries')
        .select('id, entry_date, entry_type, funding_source, amount, description, reference_no, linked_facility_id')
        .eq('id', p.data.entry_id)
        .maybeSingle();

      if (!entryRow) {
        return NextResponse.json({ error: 'Entri BKU tidak ditemukan.' }, { status: 404 });
      }
      if (entryRow.entry_type !== 'KELUAR') {
        return NextResponse.json(
          { error: 'Hanya transaksi pengeluaran (belanja modal) yang dapat dicatat ke Inventaris Sarpras.' },
          { status: 400 }
        );
      }
      if (!canUserManageFundingSource(roles, entryRow.funding_source)) {
        return NextResponse.json({ error: 'Akses ditolak untuk sumber dana ini.' }, { status: 403 });
      }
      const syncYear = parseFiscalYearFromDate(entryRow.entry_date, getCurrentWibYear());
      const syncMonth = parseMonthFromDate(entryRow.entry_date);
      const syncClosings = await fetchActiveClosings(supabase);
      if (isMonthClosedForFundingSource(syncClosings, syncYear, syncMonth, entryRow.funding_source)) {
        return NextResponse.json(
          { error: 'Bulan transaksi ini sudah ditutup buku dan terkunci.' },
          { status: 403 }
        );
      }
      if (entryRow.linked_facility_id) {
        return NextResponse.json(
          { error: 'Transaksi BKU ini sudah tercatat ke Inventaris Sarpras.' },
          { status: 409 }
        );
      }

      const facilityDesc = [
        p.data.description || entryRow.description,
        `Perolehan BKU: ${entryRow.entry_date} • Sumber: ${entryRow.funding_source} • Nilai: Rp ${Number(entryRow.amount || 0).toLocaleString('id-ID')}${entryRow.reference_no ? ` • Ref: ${entryRow.reference_no}` : ''}`,
      ]
        .filter(Boolean)
        .join(' — ');

      const { data: facility, error: facErr } = await supabase
        .from('facilities')
        .insert({
          name: p.data.name,
          category: p.data.category,
          quantity: p.data.quantity,
          condition: p.data.condition,
          description: facilityDesc,
        })
        .select('*')
        .single();

      if (facErr || !facility) {
        return NextResponse.json({ error: sanitizeApiError(facErr) }, { status: 500 });
      }

      await supabase
        .from('cashbook_entries')
        .update({ linked_facility_id: facility.id, updated_at: new Date().toISOString() })
        .eq('id', entryRow.id);

      await recordAuditLog({
        session: guard.session,
        request,
        module: 'KEUANGAN_KAS_RKAS',
        action: 'CASHBOOK_SYNCED_TO_SARPRAS',
        entityType: 'facilities',
        entityId: facility.id,
        summary: `Belanja modal BKU dicatat ke Inventaris Sarpras: ${facility.name} (x${facility.quantity}).`,
        metadata: { cashbook_entry_id: entryRow.id, amount: entryRow.amount },
      });

      return NextResponse.json({ facility });
    }

    return NextResponse.json({ error: 'Aksi tidak dikenal.' }, { status: 400 });
  } catch {
    return NextResponse.json({ error: 'Gagal memproses data kas & anggaran.' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const guard = await requireApiRoles([...VIEW_ROLES]);
  if (guard.errorResponse) return guard.errorResponse;
  if (!isSupabaseAdminConfigured()) {
    return NextResponse.json({ error: 'Supabase belum dikonfigurasi.' }, { status: 503 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const target = (searchParams.get('target') || 'entry').toLowerCase();
  if (!id || !z.string().uuid().safeParse(id).success) {
    return NextResponse.json({ error: 'ID tidak valid.' }, { status: 400 });
  }

  const supabase = createSupabaseAdminClient();
  const roles = guard.session.roles;

  if (target === 'budget') {
    const { data: budgetRow } = await supabase
      .from('budget_plans')
      .select('id, code, name, funding_source')
      .eq('id', id)
      .maybeSingle();

    if (!budgetRow) {
      return NextResponse.json({ error: 'Pos anggaran tidak ditemukan.' }, { status: 404 });
    }
    if (!canUserManageFundingSource(roles, budgetRow.funding_source)) {
      return NextResponse.json({ error: 'Akses ditolak untuk menghapus pos anggaran sumber dana ini.' }, { status: 403 });
    }

    const { count: linkedCount, error: countErr } = await supabase
      .from('cashbook_entries')
      .select('id', { count: 'exact', head: true })
      .eq('budget_plan_id', id);

    if (countErr) {
      return NextResponse.json({ error: sanitizeApiError(countErr) }, { status: 500 });
    }
    if ((linkedCount || 0) > 0) {
      return NextResponse.json(
        {
          error: `Pos anggaran [${budgetRow.code}] masih memiliki ${linkedCount} transaksi BKU terkait sehingga tidak dapat dihapus.`,
        },
        { status: 409 }
      );
    }

    const { error } = await supabase.from('budget_plans').delete().eq('id', id);
    if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

    await recordAuditLog({
      session: guard.session,
      request,
      module: 'KEUANGAN_KAS_RKAS',
      action: 'BUDGET_PLAN_DELETED',
      entityType: 'budget_plans',
      entityId: id,
      summary: `Pos anggaran [${budgetRow.code}] ${budgetRow.name} dihapus.`,
    });

    return NextResponse.json({ deleted: true });
  }

  const { data: entryRow } = await supabase
    .from('cashbook_entries')
    .select('id, entry_date, funding_source, description, amount')
    .eq('id', id)
    .maybeSingle();

  if (!entryRow) {
    return NextResponse.json({ error: 'Entri BKU tidak ditemukan.' }, { status: 404 });
  }
  if (!canUserManageFundingSource(roles, entryRow.funding_source)) {
    return NextResponse.json({ error: 'Akses ditolak untuk menghapus entri BKU sumber dana ini.' }, { status: 403 });
  }

  const entryYear = parseFiscalYearFromDate(entryRow.entry_date, getCurrentWibYear());
  const entryMonth = parseMonthFromDate(entryRow.entry_date);
  const closings = await fetchActiveClosings(supabase);
  if (isMonthClosedForFundingSource(closings, entryYear, entryMonth, entryRow.funding_source)) {
    return NextResponse.json(
      {
        error: `Entri BKU bulan ${INDONESIAN_MONTHS[entryMonth - 1]} ${entryYear} sudah ditutup buku dan terkunci sehingga tidak dapat dihapus.`,
      },
      { status: 403 }
    );
  }

  const { error } = await supabase.from('cashbook_entries').delete().eq('id', id);
  if (error) return NextResponse.json({ error: sanitizeApiError(error) }, { status: 500 });

  await recordAuditLog({
    session: guard.session,
    request,
    module: 'KEUANGAN_KAS_RKAS',
    action: 'CASHBOOK_ENTRY_DELETED',
    entityType: 'cashbook_entries',
    entityId: id,
    summary: `Entri BKU dihapus: ${entryRow.description} (Rp ${Number(entryRow.amount || 0).toLocaleString('id-ID')}).`,
  });

  return NextResponse.json({ deleted: true });
}
