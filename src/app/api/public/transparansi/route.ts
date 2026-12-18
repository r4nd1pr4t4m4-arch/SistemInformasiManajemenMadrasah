import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAdminClient, isSupabaseAdminConfigured } from '@/lib/supabase/admin';
import {
  getFundingSourceLabel,
  INDONESIAN_MONTHS,
  normalizeTransparencyConfig,
  resolveFinanceTerminology,
  SNP_STANDARDS,
} from '@/lib/domain/finance-terminology';
import { DEFAULT_WITHDRAWAL_FEE_TIERS } from '@/lib/domain/tabungan-fee';
import { getCurrentUserWithRoles, hasAnyRole } from '@/lib/auth/session';
import { enforceProxyRateLimit } from '@/lib/storage/safe-file-proxy';
import type { AppRole } from '@/types/database';

const TRANSPARENCY_MANAGER_ROLES: AppRole[] = [
  'SUPERADMIN',
  'OPERATOR',
  'KEPALA_LEMBAGA',
  'BENDAHARA',
  'KEPALA_TU',
  'WAKA_HUMAS',
];

function getCurrentWibYear(): number {
  const iso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });
  const parsed = Number(iso.slice(0, 4));
  return Number.isFinite(parsed) && parsed >= 2020 ? parsed : new Date().getFullYear();
}

/**
 * Endpoint publik 100% AGREGAT untuk Transparansi Keuangan (/transparansi).
 * Jaminan Privasi: TIDAK PERNAH mengekspos nama siswa/GTK/nasabah, NIS/NISN, nomor rekening,
 * tunggakan individu, maupun nomor rekening/QRIS pembayaran lembaga.
 */
export async function GET(request: NextRequest) {
  const rateLimitRes = await enforceProxyRateLimit(request, 'pub-transparansi', {
    ttlSeconds: 60,
    maxRequests: 60,
    lockoutMs: 60_000,
  });
  if (rateLimitRes) return rateLimitRes;

  const currentYear = getCurrentWibYear();
  const requestedYear = Number(request.nextUrl.searchParams.get('year')) || currentYear;
  const fiscalYear =
    Number.isInteger(requestedYear) && requestedYear >= 2020 && requestedYear <= 2100
      ? requestedYear
      : currentYear;

  if (!isSupabaseAdminConfigured()) {
    const terminology = resolveFinanceTerminology('MADRASAH', 'MA');
    return NextResponse.json({
      enabled: false,
      fiscalYear,
      availableYears: [currentYear],
      terminology,
      config: normalizeTransparencyConfig(null),
      institution: { name: 'Institusi Pendidikan', address: null },
      viewer: { isAuthenticated: false, canManageTransparency: false },
    });
  }

  const supabase = createSupabaseAdminClient();
  const [{ data: settings, error: settingsError }, session] = await Promise.all([
    supabase
      .from('institution_settings')
      .select('institution_type, education_level, name, short_name, address, finance_transparency_config')
      .limit(1)
      .maybeSingle(),
    getCurrentUserWithRoles(),
  ]);

  if (settingsError) {
    return NextResponse.json(
      { error: 'Gagal memuat konfigurasi transparansi keuangan dari server.' },
      { status: 500 }
    );
  }

  const viewer = {
    isAuthenticated: Boolean(session),
    canManageTransparency: session ? hasAnyRole(session, TRANSPARENCY_MANAGER_ROLES) : false,
  };

  const terminology = resolveFinanceTerminology(
    settings?.institution_type,
    settings?.education_level
  );
  const config = normalizeTransparencyConfig(settings?.finance_transparency_config);
  const institution = {
    name: settings?.name || 'Institusi Pendidikan',
    short_name: settings?.short_name || null,
    address: settings?.address || null,
  };

  if (!config.enabled) {
    return NextResponse.json(
      {
        enabled: false,
        fiscalYear,
        availableYears: [currentYear],
        terminology,
        config: viewer.canManageTransparency ? config : normalizeTransparencyConfig(null),
        institution,
        viewer,
      },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  }

  const [
    budgetsRes,
    entriesRes,
    closingsRes,
    feeTypesRes,
    schemesRes,
    activeScholarshipsRes,
    billsSubsidyRes,
    savingsAccountsRes,
    activeStudentsCountRes,
    savingsTrxCountRes,
    feeTiersRes,
    tellerClosingRes,
  ] = await Promise.all([
    config.show_rkam_rkas || config.show_komite_spp || config.show_philanthropy_summary
      ? supabase
          .from('budget_plans')
          .select('id, fiscal_year, funding_source, snp_standard, allocated_amount')
      : Promise.resolve({ data: [], error: null }),
    config.show_rkam_rkas || config.show_komite_spp || config.show_philanthropy_summary
      ? supabase
          .from('cashbook_entries')
          .select('entry_date, entry_type, funding_source, budget_plan_id, category, amount')
          .gte('entry_date', `${fiscalYear}-01-01`)
          .lte('entry_date', `${fiscalYear}-12-31`)
      : Promise.resolve({ data: [], error: null }),
    config.show_rkam_rkas
      ? supabase
          .from('cashbook_monthly_closings')
          .select('fiscal_year, month, status, verification_code')
          .eq('fiscal_year', fiscalYear)
          .eq('status', 'CLOSED')
          .order('month', { ascending: false })
          .limit(1)
      : Promise.resolve({ data: [], error: null }),
    config.show_komite_spp
      ? supabase
          .from('fee_types')
          .select('id, name, category, default_amount, is_recurring_monthly, description, is_public_visible')
          .order('category')
          .order('name')
      : Promise.resolve({ data: [], error: null }),
    config.show_komite_spp || config.show_philanthropy_summary
      ? supabase
          .from('scholarship_schemes')
          .select('id, name, scheme_type, discount_type, discount_value, description, is_public_visible, is_active')
          .eq('is_active', true)
          .eq('is_public_visible', true)
      : Promise.resolve({ data: [], error: null }),
    config.show_komite_spp || config.show_philanthropy_summary
      ? supabase
          .from('student_scholarships')
          .select('id, scheme:scholarship_schemes(scheme_type)', { count: 'exact' })
          .eq('status', 'AKTIF')
      : Promise.resolve({ data: [], count: 0, error: null }),
    config.show_komite_spp
      ? supabase
          .from('student_bills')
          .select('sibling_discount, scholarship_discount')
          .eq('billing_year', fiscalYear)
      : Promise.resolve({ data: [], error: null }),
    config.show_savings_stats || config.show_savings_aum
      ? supabase
          .from('savings_accounts')
          .select('owner_type, balance, is_active')
          .eq('is_active', true)
      : Promise.resolve({ data: [], error: null }),
    config.show_savings_stats
      ? supabase
          .from('students')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'AKTIF')
      : Promise.resolve({ count: 0, error: null }),
    config.show_savings_stats
      ? supabase
          .from('savings_transactions')
          .select('id', { count: 'exact', head: true })
          .gte('transaction_date', `${fiscalYear}-01-01T00:00:00+07:00`)
          .lte('transaction_date', `${fiscalYear}-12-31T23:59:59+07:00`)
      : Promise.resolve({ count: 0, error: null }),
    config.show_savings_stats
      ? supabase
          .from('savings_withdrawal_fee_tiers')
          .select('tier_order, label, min_amount, max_amount, fee_percentage, is_active')
          .eq('is_active', true)
          .order('tier_order')
      : Promise.resolve({ data: [], error: null }),
    config.show_savings_stats
      ? supabase
          .from('savings_daily_closings')
          .select('closing_date, cash_discrepancy')
          .order('closing_date', { ascending: false })
          .limit(1)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const allBudgets = budgetsRes.error ? [] : budgetsRes.data || [];
  const yearsSet = new Set<number>([currentYear]);
  for (const b of allBudgets) {
    const yr = Number(b.fiscal_year);
    if (Number.isInteger(yr) && yr >= 2020 && yr <= 2100) yearsSet.add(yr);
  }
  const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

  const yearBudgets = allBudgets.filter((b) => Number(b.fiscal_year) === fiscalYear);
  const yearEntries = entriesRes.error ? [] : entriesRes.data || [];

  // 1. Seksi RKAM/RKAS
  let rkamRkas: Record<string, unknown> | null = null;
  if (config.show_rkam_rkas) {
    const budgetToSnp = new Map<string, string>();
    const bySource = new Map<string, { allocated: number; totalIn: number; totalOut: number }>();
    const bySnp = new Map<string, { allocated: number; spent: number }>();

    for (const s of SNP_STANDARDS) {
      bySnp.set(s.code, { allocated: 0, spent: 0 });
    }

    let totalAllocated = 0;
    for (const b of yearBudgets) {
      const amt = Number(b.allocated_amount || 0);
      totalAllocated += amt;
      const src = String(b.funding_source || 'LAINNYA');
      const curSrc = bySource.get(src) || { allocated: 0, totalIn: 0, totalOut: 0 };
      curSrc.allocated += amt;
      bySource.set(src, curSrc);

      if (b.snp_standard && bySnp.has(b.snp_standard)) {
        budgetToSnp.set(b.id, b.snp_standard);
        const curSnp = bySnp.get(b.snp_standard)!;
        curSnp.allocated += amt;
      }
    }

    let totalIn = 0;
    let totalOut = 0;
    for (const e of yearEntries) {
      const amt = Number(e.amount || 0);
      const src = String(e.funding_source || 'LAINNYA');
      const curSrc = bySource.get(src) || { allocated: 0, totalIn: 0, totalOut: 0 };
      if (e.entry_type === 'MASUK') {
        totalIn += amt;
        curSrc.totalIn += amt;
      } else {
        totalOut += amt;
        curSrc.totalOut += amt;
        const snpKey = e.budget_plan_id ? budgetToSnp.get(e.budget_plan_id) : null;
        if (snpKey && bySnp.has(snpKey)) {
          bySnp.get(snpKey)!.spent += amt;
        }
      }
      bySource.set(src, curSrc);
    }

    const latestClosing = closingsRes.data?.[0] || null;

    rkamRkas = {
      totals: {
        allocated: totalAllocated,
        totalIn,
        totalOut,
        balance: totalIn - totalOut,
        absorptionPct: totalAllocated > 0 ? Math.min(100, Math.round((totalOut / totalAllocated) * 100)) : 0,
      },
      byFundingSource: Array.from(bySource.entries()).map(([code, v]) => ({
        code,
        label: getFundingSourceLabel(code, terminology),
        allocated: v.allocated,
        totalIn: v.totalIn,
        totalOut: v.totalOut,
        absorptionPct: v.allocated > 0 ? Math.min(100, Math.round((v.totalOut / v.allocated) * 100)) : 0,
      })),
      bySnp: SNP_STANDARDS.map((s) => {
        const st = bySnp.get(s.code) || { allocated: 0, spent: 0 };
        return {
          code: s.code,
          shortLabel: s.shortLabel,
          label: s.label,
          allocated: st.allocated,
          spent: st.spent,
          absorptionPct: st.allocated > 0 ? Math.min(100, Math.round((st.spent / st.allocated) * 100)) : 0,
        };
      }),
      latestClosingBadge: latestClosing
        ? {
            monthLabel: INDONESIAN_MONTHS[(Number(latestClosing.month) || 1) - 1] || '',
            fiscalYear: latestClosing.fiscal_year,
            verificationCode: latestClosing.verification_code,
          }
        : null,
    };
  }

  // 2. Seksi SPP, Iuran Komite & Subsidi Silang
  let komiteSpp: Record<string, unknown> | null = null;
  if (config.show_komite_spp) {
    const publicFeeTypes = (feeTypesRes.data || [])
      .filter((ft) => ft.is_public_visible !== false)
      .map((ft) => ({
        name: ft.name,
        category: ft.category,
        default_amount: Number(ft.default_amount || 0),
        is_recurring_monthly: Boolean(ft.is_recurring_monthly),
        description: ft.description || null,
      }));

    const publicSchemes = (schemesRes.data || []).map((s) => ({
      name: s.name,
      scheme_type: s.scheme_type,
      discount_type: s.discount_type,
      discount_value: Number(s.discount_value || 0),
      description: s.description || null,
    }));

    let totalSubsidyValue = 0;
    for (const b of billsSubsidyRes.data || []) {
      totalSubsidyValue += Number(b.sibling_discount || 0) + Number(b.scholarship_discount || 0);
    }

    let komiteIn = 0;
    let komiteOut = 0;
    const komiteByCategory = new Map<string, number>();
    for (const e of yearEntries) {
      if (e.funding_source !== 'KOMITE') continue;
      const amt = Number(e.amount || 0);
      if (e.entry_type === 'MASUK') komiteIn += amt;
      else {
        komiteOut += amt;
        const cat = String(e.category || 'Operasional Komite');
        komiteByCategory.set(cat, (komiteByCategory.get(cat) || 0) + amt);
      }
    }

    komiteSpp = {
      publicFeeTypes,
      publicSchemes,
      subsidySummary: {
        activeRecipientsCount: activeScholarshipsRes.count || 0,
        totalSubsidyValue,
      },
      komiteRealization: {
        totalIn: komiteIn,
        totalOut: komiteOut,
        balance: komiteIn - komiteOut,
        spendingBreakdown: Array.from(komiteByCategory.entries())
          .map(([category, amount]) => ({ category, amount }))
          .sort((a, b) => b.amount - a.amount),
      },
    };
  }

  // 3. Seksi Tabungan (Statistik Partisipasi + Kebijakan Fee + Optional AUM)
  let savings: Record<string, unknown> | null = null;
  if (config.show_savings_stats || config.show_savings_aum) {
    const accounts = savingsAccountsRes.data || [];
    const counts = { SISWA: 0, GTK: 0, UMUM: 0, TOTAL: 0 };
    const aum = { SISWA: 0, GTK: 0, UMUM: 0, TOTAL: 0 };

    for (const a of accounts) {
      const bal = Number(a.balance || 0);
      counts.TOTAL += 1;
      aum.TOTAL += bal;
      if (a.owner_type === 'SISWA') {
        counts.SISWA += 1;
        aum.SISWA += bal;
      } else if (a.owner_type === 'UMUM') {
        counts.UMUM += 1;
        aum.UMUM += bal;
      } else {
        counts.GTK += 1;
        aum.GTK += bal;
      }
    }

    const totalActiveStudents = activeStudentsCountRes.count || 0;
    const studentParticipationPct =
      totalActiveStudents > 0
        ? Math.min(100, Math.round((counts.SISWA / totalActiveStudents) * 100))
        : 0;

    const feeTiers =
      feeTiersRes.data && feeTiersRes.data.length > 0
        ? feeTiersRes.data
        : DEFAULT_WITHDRAWAL_FEE_TIERS;
    const latestTeller = tellerClosingRes.data?.[0] || null;

    savings = {
      stats: config.show_savings_stats
        ? {
            accountCounts: counts,
            studentParticipationPct,
            yearlyTransactionCount: savingsTrxCountRes.count || 0,
            feeTiers,
            latestReconciliation: latestTeller
              ? {
                  date: latestTeller.closing_date,
                  isBalanced: Number(latestTeller.cash_discrepancy || 0) === 0,
                }
              : null,
          }
        : null,
      aum: config.show_savings_aum ? aum : null,
    };
  }

  // 4. Seksi Filantropi / Orang Tua Asuh / ZIS Wakaf (Opsional)
  let philanthropy: Record<string, unknown> | null = null;
  if (config.show_philanthropy_summary) {
    let zisIn = 0;
    let zisOut = 0;
    for (const e of yearEntries) {
      if (e.funding_source !== 'ZIS_WAKAF' && e.funding_source !== 'HIBAH') continue;
      const amt = Number(e.amount || 0);
      if (e.entry_type === 'MASUK') zisIn += amt;
      else zisOut += amt;
    }
    const otaCount = (activeScholarshipsRes.data || []).filter((r) => {
      const sc = Array.isArray(r.scheme) ? r.scheme[0] : r.scheme;
      return sc?.scheme_type === 'SUBSIDI_ORANG_TUA_ASUH';
    }).length;

    philanthropy = {
      totalIn: zisIn,
      totalOut: zisOut,
      balance: zisIn - zisOut,
      fosterStudentCount: otaCount,
    };
  }

  return NextResponse.json(
    {
      enabled: true,
      fiscalYear,
      availableYears,
      terminology,
      config,
      institution,
      viewer,
      rkamRkas,
      komiteSpp,
      savings,
      philanthropy,
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
