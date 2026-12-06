'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  Globe,
  Inbox,
  Landmark,
  Loader2,
  Lock,
  PackagePlus,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoSearchResultState,
  PermissionDeniedState,
  SessionExpiredModal,
} from '@/components/ui/state-views';
import {
  BOS_COMPONENTS,
  DEFAULT_SPJ_CHECKLIST,
  evaluateBudgetGuardrail,
  getFundingSourceLabel,
  getSnpLabel,
  PAYMENT_CHANNEL_OPTIONS,
  resolveFinanceTerminology,
  SNP_STANDARDS,
  SPJ_CHECKLIST_ITEMS,
  TAX_TYPE_OPTIONS,
  type CashbookPaymentChannel,
  type CashbookTaxType,
  type FinanceFundingSource,
  type FinanceTerminology,
  type SpjChecklist,
} from '@/lib/domain/finance-terminology';
import {
  formatRupiah,
  getCurrentWibYear,
  getTodayWibIso,
  isSafeReceiptUrl,
  type BudgetRow,
  type CashbookRow,
  type FinancePermissions,
  type InstitutionInfo,
  type MonthlyClosingRow,
  type SnpSummaryRow,
  type SubsidiarySummary,
} from '@/components/portal/keuangan/kas-rkas/types';
import {
  MonthlyClosingSection,
  SubsidiaryLedgersSection,
} from '@/components/portal/keuangan/kas-rkas/subsidiary-and-closing-sections';
import { PostingQueueSection } from '@/components/portal/keuangan/kas-rkas/posting-queue-section';
import { TransparencyAndAuditSection } from '@/components/portal/keuangan/kas-rkas/transparency-and-audit-section';

const INPUT_CLASS =
  'w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50 disabled:opacity-60';

const LABEL_CLASS = 'block text-[11px] font-semibold text-slate-700 mb-1';

const PAGE_SIZE = 20;

const INITIAL_SARPRAS_FORM = {
  name: '',
  category: 'Sarana & Prasarana',
  quantity: 1,
  condition: 'BAIK' as 'BAIK' | 'RUSAK_RINGAN' | 'RUSAK_BERAT',
  description: '',
};

const EMPTY_SUBSIDIARY: SubsidiarySummary = {
  tunai: { totalIn: 0, totalOut: 0, balance: 0 },
  bank: { totalIn: 0, totalOut: 0, balance: 0 },
  nonTunai: { totalIn: 0, totalOut: 0, balance: 0 },
  pajak: { totalCollected: 0, totalPaid: 0, totalUnpaid: 0, unpaidCount: 0 },
  spj: { totalExpenseEntries: 0, completeCount: 0, incompleteCount: 0, readinessPct: 100 },
};

const DEFAULT_PERMS: FinancePermissions = {
  canManageAll: false,
  canManageKomiteOnly: false,
  canManageAny: false,
  canReopenClosing: false,
  canCloseMonth: false,
};

export default function KasRkasPage() {
  const school = useInstitutionSettings();
  const fallbackTerminology = useMemo(
    () => resolveFinanceTerminology(school.institution_type, school.education_level),
    [school.institution_type, school.education_level]
  );

  const [tab, setTab] = useState<'BKU' | 'RKAM' | 'PEMBANTU' | 'CLOSING' | 'QUEUE' | 'AUDIT'>('BKU');
  const [pendingQueueCount, setPendingQueueCount] = useState<number>(0);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [sarprasModalEntry, setSarprasModalEntry] = useState<CashbookRow | null>(null);
  const [sarprasForm, setSarprasForm] = useState(INITIAL_SARPRAS_FORM);
  const [savingSarpras, setSavingSarpras] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteEntry, setConfirmDeleteEntry] = useState<CashbookRow | null>(null);
  const [confirmDeleteBudget, setConfirmDeleteBudget] = useState<BudgetRow | null>(null);
  const [spjModalEntry, setSpjModalEntry] = useState<CashbookRow | null>(null);
  const [spjDraft, setSpjDraft] = useState<SpjChecklist>({ ...DEFAULT_SPJ_CHECKLIST });
  const [savingSpj, setSavingSpj] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [bkuPage, setBkuPage] = useState(1);
  const [budgetPage, setBudgetPage] = useState(1);

  const [apiTerminology, setApiTerminology] = useState<FinanceTerminology | null>(null);
  const terminology = apiTerminology ?? fallbackTerminology;
  const [permissions, setPermissions] = useState<FinancePermissions>(DEFAULT_PERMS);
  const [institution, setInstitution] = useState<InstitutionInfo>({
    name: school.name || 'Institusi Pendidikan',
    short_name: school.short_name,
    address: school.address,
    headmaster_name: school.headmaster_name,
    head_title_label: school.head_title_label,
  });

  const [currentFiscalYear, setCurrentFiscalYear] = useState<number>(() => getCurrentWibYear());
  const [availableFiscalYears, setAvailableFiscalYears] = useState<number[]>(() => [
    getCurrentWibYear(),
  ]);
  const [archivedYears, setArchivedYears] = useState<number[]>([]);

  const [fiscalYearFilter, setFiscalYearFilter] = useState<string>('ACTIVE');
  const [fundingSourceFilter, setFundingSourceFilter] = useState<string>('ALL');
  const [entryTypeFilter, setEntryTypeFilter] = useState<'ALL' | 'MASUK' | 'KELUAR'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [budgets, setBudgets] = useState<BudgetRow[]>([]);
  const [entries, setEntries] = useState<CashbookRow[]>([]);
  const [closings, setClosings] = useState<MonthlyClosingRow[]>([]);
  const [snpSummary, setSnpSummary] = useState<SnpSummaryRow[]>([]);
  const [subsidiarySummary, setSubsidiarySummary] = useState<SubsidiarySummary>(EMPTY_SUBSIDIARY);

  const [bkuForm, setBkuForm] = useState(() => ({
    entry_date: getTodayWibIso(),
    entry_type: 'KELUAR' as 'MASUK' | 'KELUAR',
    funding_source: 'BOS' as FinanceFundingSource,
    payment_channel: 'TUNAI' as CashbookPaymentChannel,
    budget_plan_id: '',
    category: 'Operasional',
    description: '',
    amount: 0,
    reference_no: '',
    receipt_url: '',
    tax_type: 'NONE' as CashbookTaxType,
    tax_amount: 0,
    tax_status: 'BELUM_SETOR' as 'BELUM_SETOR' | 'SUDAH_SETOR',
    tax_ntpn: '',
    confirm_over_budget: false,
  }));

  const [budgetForm, setBudgetForm] = useState(() => ({
    fiscal_year: getCurrentWibYear(),
    funding_source: 'BOS' as FinanceFundingSource,
    snp_standard: 'SNP_3_PROSES',
    bos_component: 'PEMBELAJARAN_EKSKUL',
    code: '',
    name: '',
    allocated_amount: 0,
    q1_plan: 0,
    q2_plan: 0,
    q3_plan: 0,
    q4_plan: 0,
    notes: '',
  }));

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sarprasModalRef = useRef<HTMLDivElement>(null);
  const spjModalRef = useRef<HTMLDivElement>(null);
  const deleteEntryModalRef = useRef<HTMLDivElement>(null);
  const deleteBudgetModalRef = useRef<HTMLDivElement>(null);

  const canModifyCashbookEntry = useCallback(
    (row: CashbookRow) =>
      !row.is_month_closed &&
      (permissions.canManageAll ||
        (permissions.canManageKomiteOnly && row.funding_source === 'KOMITE')),
    [permissions.canManageAll, permissions.canManageKomiteOnly]
  );

  const canDeleteBudgetRow = useCallback(
    (b: BudgetRow) =>
      b.spent_amount === 0 &&
      (permissions.canManageAll ||
        (permissions.canManageKomiteOnly && b.funding_source === 'KOMITE')),
    [permissions.canManageAll, permissions.canManageKomiteOnly]
  );

  const isSarprasModalOpen = Boolean(sarprasModalEntry && canModifyCashbookEntry(sarprasModalEntry));
  const isSpjModalOpen = Boolean(spjModalEntry);
  const isDeleteEntryModalOpen = Boolean(
    confirmDeleteEntry && canModifyCashbookEntry(confirmDeleteEntry)
  );
  const isDeleteBudgetModalOpen = Boolean(
    confirmDeleteBudget && canDeleteBudgetRow(confirmDeleteBudget)
  );
  const canEditSpjModal = Boolean(spjModalEntry && canModifyCashbookEntry(spjModalEntry));

  useFocusTrap(sarprasModalRef, isSarprasModalOpen);
  useFocusTrap(spjModalRef, isSpjModalOpen);
  useFocusTrap(deleteEntryModalRef, isDeleteEntryModalOpen);
  useFocusTrap(deleteBudgetModalRef, isDeleteBudgetModalOpen);

  const closeSarprasModal = useCallback(
    (force = false) => {
      if (!force && savingSarpras) return;
      setSarprasModalEntry(null);
      setSarprasForm(INITIAL_SARPRAS_FORM);
    },
    [savingSarpras]
  );

  const closeSpjModal = useCallback(
    (force = false) => {
      if (!force && savingSpj) return;
      setSpjModalEntry(null);
      setSpjDraft({ ...DEFAULT_SPJ_CHECKLIST });
    },
    [savingSpj]
  );

  const closeDeleteEntryModal = useCallback(
    (force = false) => {
      if (!force && deletingId) return;
      setConfirmDeleteEntry(null);
    },
    [deletingId]
  );

  const closeDeleteBudgetModal = useCallback(
    (force = false) => {
      if (!force && deletingId) return;
      setConfirmDeleteBudget(null);
    },
    [deletingId]
  );

  useEffect(() => {
    if (
      !isSarprasModalOpen &&
      !isSpjModalOpen &&
      !isDeleteEntryModalOpen &&
      !isDeleteBudgetModalOpen
    ) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (isDeleteBudgetModalOpen) closeDeleteBudgetModal();
      else if (isDeleteEntryModalOpen) closeDeleteEntryModal();
      else if (isSpjModalOpen) closeSpjModal();
      else if (isSarprasModalOpen) closeSarprasModal();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isSarprasModalOpen,
    isSpjModalOpen,
    isDeleteEntryModalOpen,
    isDeleteBudgetModalOpen,
    closeSarprasModal,
    closeSpjModal,
    closeDeleteEntryModal,
    closeDeleteBudgetModal,
  ]);

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 5000);
  }, []);

  const handleSessionExpired = useCallback(() => {
    setSessionExpired(true);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  const loadData = useCallback(
    async (targetFiscalYear: string = fiscalYearFilter) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setLoadError(null);
      try {
        const qs = `?fiscalYear=${encodeURIComponent(targetFiscalYear)}`;
        const res = await fetch(`/api/keuangan/kas-rkas${qs}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (res.status === 401) {
          setSessionExpired(true);
          return;
        }
        if (res.status === 403) {
          setAccessDenied(true);
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (res.ok) {
          setAccessDenied(false);
          setHasLoadedOnce(true);
          if (data.terminology) setApiTerminology(data.terminology);
          if (data.permissions) {
            setPermissions(data.permissions);
            if (data.permissions.canManageKomiteOnly) {
              setBkuForm((prev) => ({ ...prev, funding_source: 'KOMITE' }));
              setBudgetForm((prev) => ({ ...prev, funding_source: 'KOMITE' }));
            }
          }
          if (data.institution) setInstitution(data.institution);
          if (typeof data.currentFiscalYear === 'number') {
            setCurrentFiscalYear(data.currentFiscalYear);
          }
          if (Array.isArray(data.availableFiscalYears)) {
            setAvailableFiscalYears(data.availableFiscalYears);
          }
          if (Array.isArray(data.archivedYears)) {
            setArchivedYears(data.archivedYears);
          }
          setBudgets(Array.isArray(data.budgets) ? data.budgets : []);
          setEntries(Array.isArray(data.entries) ? data.entries : []);
          setClosings(Array.isArray(data.closings) ? data.closings : []);
          setSnpSummary(Array.isArray(data.snpSummary) ? data.snpSummary : []);
          if (data.subsidiarySummary) setSubsidiarySummary(data.subsidiarySummary);
          // Ambil jumlah item antrean posting PENDING (non-blocking, terikat signal)
          fetch('/api/keuangan/posting-queue?status=PENDING', {
            cache: 'no-store',
            signal: controller.signal,
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((qData) => {
              if (!controller.signal.aborted && qData && typeof qData.pendingCount === 'number') {
                setPendingQueueCount(qData.pendingCount);
              }
            })
            .catch(() => {});
        } else {
          setLoadError(data.error || 'Gagal memuat data BKU & anggaran.');
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setLoadError('Tidak dapat terhubung ke server untuk memuat data keuangan.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [fiscalYearFilter]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(fiscalYearFilter);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fiscalYearFilter, loadData]);

  const bkuEntryYear = useMemo(() => {
    const parsed = Number(String(bkuForm.entry_date || '').slice(0, 4));
    return Number.isFinite(parsed) && parsed >= 2000 ? parsed : currentFiscalYear;
  }, [bkuForm.entry_date, currentFiscalYear]);

  const selectableBudgetsForBku = useMemo(() => {
    return budgets.filter((b) => {
      if (b.fiscal_year !== bkuEntryYear) return false;
      if (permissions.canManageKomiteOnly && b.funding_source !== 'KOMITE') return false;
      return true;
    });
  }, [budgets, bkuEntryYear, permissions.canManageKomiteOnly]);

  const selectedBudgetForBku = useMemo(
    () => budgets.find((b) => b.id === bkuForm.budget_plan_id) || null,
    [budgets, bkuForm.budget_plan_id]
  );

  const guardrailPreview = useMemo(() => {
    if (!selectedBudgetForBku || bkuForm.entry_type !== 'KELUAR' || bkuForm.amount <= 0) {
      return null;
    }
    return evaluateBudgetGuardrail(
      selectedBudgetForBku.allocated_amount,
      selectedBudgetForBku.spent_amount,
      bkuForm.amount
    );
  }, [selectedBudgetForBku, bkuForm.entry_type, bkuForm.amount]);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return entries.filter((e) => {
      if (fundingSourceFilter !== 'ALL' && e.funding_source !== fundingSourceFilter) return false;
      if (entryTypeFilter !== 'ALL' && e.entry_type !== entryTypeFilter) return false;
      if (q) {
        const hay = `${e.description} ${e.category} ${e.reference_no || ''} ${e.budget?.code || ''} ${e.budget?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, fundingSourceFilter, entryTypeFilter, searchQuery]);

  const filteredBudgets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return budgets.filter((b) => {
      if (fundingSourceFilter !== 'ALL' && b.funding_source !== fundingSourceFilter) return false;
      if (q) {
        const hay = `${b.code} ${b.name} ${b.notes || ''} ${getSnpLabel(b.snp_standard)}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [budgets, fundingSourceFilter, searchQuery]);

  const bkuTotalPages = Math.max(1, Math.ceil(filteredEntries.length / PAGE_SIZE));
  const safeBkuPage = Math.min(bkuPage, bkuTotalPages);
  const paginatedEntries = useMemo(() => {
    const start = (safeBkuPage - 1) * PAGE_SIZE;
    return filteredEntries.slice(start, start + PAGE_SIZE);
  }, [filteredEntries, safeBkuPage]);

  const budgetTotalPages = Math.max(1, Math.ceil(filteredBudgets.length / PAGE_SIZE));
  const safeBudgetPage = Math.min(budgetPage, budgetTotalPages);
  const paginatedBudgets = useMemo(() => {
    const start = (safeBudgetPage - 1) * PAGE_SIZE;
    return filteredBudgets.slice(start, start + PAGE_SIZE);
  }, [filteredBudgets, safeBudgetPage]);

  const summary = useMemo(() => {
    let totalIn = 0;
    let totalOut = 0;
    for (const e of filteredEntries) {
      if (e.entry_type === 'MASUK') totalIn += Number(e.amount || 0);
      else totalOut += Number(e.amount || 0);
    }
    const totalBudget = filteredBudgets.reduce((s, b) => s + Number(b.allocated_amount || 0), 0);
    return {
      totalIn,
      totalOut,
      balance: totalIn - totalOut,
      totalBudget,
    };
  }, [filteredEntries, filteredBudgets]);

  const activeClosingYear = useMemo(() => {
    const parsed = Number(fiscalYearFilter);
    return Number.isInteger(parsed) && parsed >= 2020 ? parsed : currentFiscalYear;
  }, [fiscalYearFilter, currentFiscalYear]);

  async function handleCreateCashbook(e: FormEvent) {
    e.preventDefault();
    if (saving || !permissions.canManageAny) return;
    setSaving(true);
    try {
      const res = await fetch('/api/keuangan/kas-rkas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_CASHBOOK',
          ...bkuForm,
          funding_source: permissions.canManageKomiteOnly ? 'KOMITE' : bkuForm.funding_source,
          budget_plan_id: bkuForm.budget_plan_id || null,
          amount: Number(bkuForm.amount),
          tax_amount: bkuForm.tax_type === 'NONE' ? 0 : Number(bkuForm.tax_amount),
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal mencatat transaksi BKU.', 'err');
        return;
      }
      showToast('Transaksi BKU berhasil dicatat.');
      setBkuForm((prev) => ({
        ...prev,
        description: '',
        amount: 0,
        reference_no: '',
        receipt_url: '',
        tax_type: 'NONE',
        tax_amount: 0,
        tax_ntpn: '',
        confirm_over_budget: false,
      }));
      await loadData(fiscalYearFilter);
    } catch {
      showToast('Gagal terhubung ke server saat mencatat transaksi BKU.', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateBudget(e: FormEvent) {
    e.preventDefault();
    if (saving || !permissions.canManageAny) return;
    setSaving(true);
    try {
      const qSum =
        Number(budgetForm.q1_plan) +
        Number(budgetForm.q2_plan) +
        Number(budgetForm.q3_plan) +
        Number(budgetForm.q4_plan);
      const effectiveAllocated =
        Number(budgetForm.allocated_amount) > 0 ? Number(budgetForm.allocated_amount) : qSum;

      const res = await fetch('/api/keuangan/kas-rkas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_BUDGET',
          ...budgetForm,
          funding_source: permissions.canManageKomiteOnly ? 'KOMITE' : budgetForm.funding_source,
          allocated_amount: effectiveAllocated,
          q1_plan: Number(budgetForm.q1_plan),
          q2_plan: Number(budgetForm.q2_plan),
          q3_plan: Number(budgetForm.q3_plan),
          q4_plan: Number(budgetForm.q4_plan),
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || `Gagal menambah pos ${terminology.planShort}.`, 'err');
        return;
      }
      showToast(`Pos anggaran ${terminology.planShort} berhasil disimpan.`);
      setBudgetForm((prev) => ({
        ...prev,
        code: '',
        name: '',
        allocated_amount: 0,
        q1_plan: 0,
        q2_plan: 0,
        q3_plan: 0,
        q4_plan: 0,
        notes: '',
      }));
      await loadData(fiscalYearFilter);
    } catch {
      showToast(`Gagal terhubung ke server saat menyimpan pos ${terminology.planShort}.`, 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteEntry(entry: CashbookRow) {
    if (deletingId || !canModifyCashbookEntry(entry)) return;
    setDeletingId(entry.id);
    try {
      const res = await fetch(`/api/keuangan/kas-rkas?id=${encodeURIComponent(entry.id)}`, {
        method: 'DELETE',
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal menghapus transaksi BKU.', 'err');
        return;
      }
      showToast('Entri BKU berhasil dihapus.');
      closeDeleteEntryModal(true);
      await loadData(fiscalYearFilter);
    } catch {
      showToast('Gagal terhubung ke server saat menghapus entri BKU.', 'err');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleDeleteBudget(budget: BudgetRow) {
    if (deletingId || !canDeleteBudgetRow(budget)) return;
    setDeletingId(budget.id);
    try {
      const res = await fetch(
        `/api/keuangan/kas-rkas?id=${encodeURIComponent(budget.id)}&target=budget`,
        { method: 'DELETE' }
      );
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || `Gagal menghapus pos ${terminology.planShort}.`, 'err');
        return;
      }
      showToast(`Pos ${terminology.planShort} [${budget.code}] berhasil dihapus.`);
      closeDeleteBudgetModal(true);
      await loadData(fiscalYearFilter);
    } catch {
      showToast(`Gagal terhubung ke server saat menghapus pos ${terminology.planShort}.`, 'err');
    } finally {
      setDeletingId(null);
    }
  }

  async function handleSaveSpjChecklist() {
    if (!spjModalEntry || savingSpj || !canModifyCashbookEntry(spjModalEntry)) return;
    setSavingSpj(true);
    try {
      const res = await fetch('/api/keuangan/kas-rkas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_SPJ_CHECKLIST',
          entry_id: spjModalEntry.id,
          spj_checklist: spjDraft,
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal menyimpan checklist SPJ.', 'err');
        return;
      }
      showToast('Checklist kelengkapan SPJ berhasil diperbarui.');
      closeSpjModal(true);
      await loadData(fiscalYearFilter);
    } catch {
      showToast('Gagal terhubung ke server saat menyimpan checklist SPJ.', 'err');
    } finally {
      setSavingSpj(false);
    }
  }

  async function handleMarkTaxPaid(entryId: string, ntpn: string, paidDate: string) {
    try {
      const res = await fetch('/api/keuangan/kas-rkas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_TAX_STATUS',
          entry_id: entryId,
          tax_status: 'SUDAH_SETOR',
          tax_ntpn: ntpn || null,
          tax_paid_date: paidDate,
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return false;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal memperbarui status setor pajak.', 'err');
        return false;
      }
      showToast('Status penyetoran pajak & checklist bukti pajak berhasil diperbarui.');
      await loadData(fiscalYearFilter);
      return true;
    } catch {
      showToast('Gagal terhubung ke server saat memperbarui status setor pajak.', 'err');
      return false;
    }
  }

  async function handleCloseMonth(payload: {
    fiscal_year: number;
    month: number;
    funding_source: string;
    notes: string;
  }) {
    try {
      const res = await fetch('/api/keuangan/kas-rkas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CLOSE_MONTH', ...payload }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return false;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal menutup buku bulanan.', 'err');
        return false;
      }
      showToast('Tutup Buku Bulanan disahkan, terkunci, dan kode QR Verifikasi telah diterbitkan.');
      await loadData(fiscalYearFilter);
      return true;
    } catch {
      showToast('Gagal terhubung ke server saat menutup buku bulanan.', 'err');
      return false;
    }
  }

  async function handleReopenMonth(closingId: string, reason: string) {
    try {
      const res = await fetch('/api/keuangan/kas-rkas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'REOPEN_MONTH',
          closing_id: closingId,
          reason,
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return false;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal membuka kunci tutup buku.', 'err');
        return false;
      }
      showToast('Kunci Tutup Buku berhasil dibuka kembali dan tercatat di Audit Log.');
      await loadData(fiscalYearFilter);
      return true;
    } catch {
      showToast('Gagal terhubung ke server saat membuka kunci tutup buku.', 'err');
      return false;
    }
  }

  async function handleSyncToSarpras() {
    if (
      !sarprasModalEntry ||
      !canModifyCashbookEntry(sarprasModalEntry) ||
      savingSarpras ||
      sarprasForm.name.trim().length < 2
    ) {
      return;
    }
    setSavingSarpras(true);
    try {
      const res = await fetch('/api/keuangan/kas-rkas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SYNC_TO_SARPRAS',
          entry_id: sarprasModalEntry.id,
          ...sarprasForm,
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal mencatat aset ke Inventaris Sarpras.', 'err');
        return;
      }
      showToast(`Aset "${sarprasForm.name}" berhasil dicatat ke Inventaris Sarpras.`);
      closeSarprasModal(true);
      await loadData(fiscalYearFilter);
    } catch {
      showToast('Gagal terhubung ke server saat mencatat aset ke Sarpras.', 'err');
    } finally {
      setSavingSarpras(false);
    }
  }

  function handleExportExcel() {
    try {
      const wb = XLSX.utils.book_new();
      const bkuSheetData = filteredEntries.map((e, i) => ({
        No: i + 1,
        Tanggal: e.entry_date,
        Jenis: e.entry_type,
        'Sumber Dana': getFundingSourceLabel(e.funding_source, terminology),
        Kanal: e.payment_channel,
        [`Pos ${terminology.planShort}`]: e.budget ? `${e.budget.code} - ${e.budget.name}` : '-',
        Kategori: e.category,
        Uraian: e.description,
        'Masuk (Rp)': e.entry_type === 'MASUK' ? e.amount : 0,
        'Keluar (Rp)': e.entry_type === 'KELUAR' ? e.amount : 0,
        'Jenis Pajak': e.tax_type,
        'Nominal Pajak (Rp)': e.tax_amount,
        'Status Pajak': e.tax_status,
        'Kesiapan SPJ':
          e.entry_type === 'KELUAR' ? `${e.spj_readiness.completed}/${e.spj_readiness.total}` : '-',
        'No. Ref': e.reference_no || '-',
      }));
      const rkamSheetData = filteredBudgets.map((b, i) => ({
        No: i + 1,
        'Tahun Anggaran': b.fiscal_year,
        Kode: b.code,
        'Nama Pos Anggaran': b.name,
        'Sumber Dana': getFundingSourceLabel(b.funding_source, terminology),
        '8 SNP': getSnpLabel(b.snp_standard),
        'Komponen BOS/BOSP': b.bos_component || '-',
        'Pagu (Rp)': b.allocated_amount,
        'Tahap 1 (TW1+TW2)': b.stage1_plan,
        'Tahap 2 (TW3+TW4)': b.stage2_plan,
        'Realisasi (Rp)': b.spent_amount,
        'Sisa Pagu (Rp)': b.remaining_amount,
        'Serapan (%)': b.absorption_pct,
      }));

      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(bkuSheetData), 'BKU');
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(rkamSheetData),
        terminology.planShort
      );
      XLSX.writeFile(wb, `BKU-${terminology.planShort}-${fiscalYearFilter}.xlsx`);
    } catch {
      showToast('Gagal mengekspor data ke Excel.', 'err');
    }
  }

  function handleExportPdf() {
    setExportingPdf(true);
    try {
      const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.text(
        `${institution.name.toUpperCase()} — ${terminology.modulePageTitle.toUpperCase()}`,
        14,
        15
      );
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.text(
        `Acuan: ${terminology.externalSystemLabel} • Filter Tahun: ${fiscalYearFilter} • Saldo Kas: ${formatRupiah(summary.balance)}`,
        14,
        21
      );

      autoTable(doc, {
        startY: 26,
        theme: 'grid',
        headStyles: { fillColor: [6, 95, 70], textColor: 255, fontSize: 8 },
        bodyStyles: { fontSize: 7.5 },
        head: [
          [
            'Tanggal',
            'Sumber Dana',
            'Kanal',
            `Pos ${terminology.planShort}`,
            'Uraian',
            'Masuk',
            'Keluar',
            'Pajak',
            'SPJ',
          ],
        ],
        body: filteredEntries.map((e) => [
          e.entry_date,
          getFundingSourceLabel(e.funding_source, terminology),
          e.payment_channel,
          e.budget ? e.budget.code : '-',
          e.description,
          e.entry_type === 'MASUK' ? formatRupiah(e.amount) : '-',
          e.entry_type === 'KELUAR' ? formatRupiah(e.amount) : '-',
          e.tax_type !== 'NONE' ? `${e.tax_type} (${formatRupiah(e.tax_amount)})` : '-',
          e.entry_type === 'KELUAR' ? `${e.spj_readiness.completed}/${e.spj_readiness.total}` : '-',
        ]),
      });

      doc.save(`Laporan-BKU-${terminology.planShort}-${fiscalYearFilter}.pdf`);
    } catch {
      showToast('Gagal mencetak laporan PDF BKU.', 'err');
    } finally {
      setExportingPdf(false);
    }
  }

  if (accessDenied) {
    return (
      <>
        <PermissionDeniedState
          title="Akses Buku Kas & Anggaran Dibatasi"
          description="Peran akun Anda tidak memiliki izin untuk melihat modul Buku Kas Umum (BKU) & RKAM/RKAS."
        />
        <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/keuangan/kas-rkas" />
      </>
    );
  }

  if (loading && !hasLoadedOnce) {
    return (
      <>
        <LoadingState title="Memuat data Buku Kas Umum & Anggaran..." />
        <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/keuangan/kas-rkas" />
      </>
    );
  }

  if (loadError && !hasLoadedOnce) {
    return (
      <>
        <ErrorState
          title="Gagal Memuat Data Keuangan"
          message={loadError}
          onRetry={() => void loadData(fiscalYearFilter)}
        />
        <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/keuangan/kas-rkas" />
      </>
    );
  }

  return (
    <div className="space-y-6 min-w-0">
      {/* Header Dinamis RKAM / RKAS */}
      <div className="glass-card rounded-3xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 min-w-0">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
              <Landmark className="w-3.5 h-3.5 shrink-0" />
              {terminology.planShort} • {terminology.grantShort}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
              Acuan: {terminology.externalSystemLabel}
            </span>
            {permissions.canManageKomiteOnly && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-bold">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                Akses Kelola: Khusus Dana Komite ({terminology.grantShort} Read-Only)
              </span>
            )}
          </div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 break-words">
            {terminology.modulePageTitle}
          </h1>
          <p className="text-xs text-slate-600">
            {terminology.planFull} berbasis 8 SNP, Buku Pembantu Kas/Bank/Pajak, Checklist SPJ, dan
            Tutup Buku Bulanan ber-QR Verifikasi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData(fiscalYearFilter)}
            className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 transition disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            className="min-h-[38px] px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 inline-flex items-center gap-1.5 transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Excel ({terminology.planShort})
          </button>
          <button
            type="button"
            disabled={exportingPdf}
            onClick={handleExportPdf}
            className="min-h-[38px] px-3 py-2 rounded-xl bg-emerald-700 text-xs font-semibold text-white hover:bg-emerald-800 inline-flex items-center gap-1.5 transition disabled:opacity-60"
          >
            {exportingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileDown className="w-3.5 h-3.5" />
            )}
            Cetak PDF BKU
          </button>
        </div>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-center gap-2 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="break-words">{toast.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="rounded-2xl bg-rose-50 border border-rose-200 p-4 text-xs text-rose-800 flex items-center justify-between gap-3"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{loadError}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadData(fiscalYearFilter)}
            className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-900 font-semibold shrink-0 transition"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Ringkasan KPI Utama */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3.5 min-w-0">
        <div className="glass-card rounded-2xl p-4 min-w-0">
          <p className="text-[11px] font-semibold text-slate-500">Total Pagu {terminology.planShort}</p>
          <p className="text-base sm:text-lg font-extrabold text-slate-900 mt-1 tabular-nums break-words">
            {formatRupiah(summary.totalBudget)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4 min-w-0">
          <p className="text-[11px] font-semibold text-emerald-700">Total Penerimaan</p>
          <p className="text-base sm:text-lg font-extrabold text-emerald-700 mt-1 tabular-nums break-words">
            {formatRupiah(summary.totalIn)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4 min-w-0">
          <p className="text-[11px] font-semibold text-rose-700">Total Pengeluaran</p>
          <p className="text-base sm:text-lg font-extrabold text-rose-700 mt-1 tabular-nums break-words">
            {formatRupiah(summary.totalOut)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4 border border-emerald-200/80 bg-emerald-50/40 min-w-0">
          <p className="text-[11px] font-semibold text-emerald-800">Saldo Kas Umum</p>
          <p className="text-base sm:text-lg font-extrabold text-emerald-900 mt-1 tabular-nums break-words">
            {formatRupiah(summary.balance)}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4 min-w-0">
          <p className="text-[11px] font-semibold text-amber-700">Pajak Belum Setor</p>
          <p className="text-base sm:text-lg font-extrabold text-amber-700 mt-1 tabular-nums break-words">
            {formatRupiah(subsidiarySummary.pajak.totalUnpaid)}
          </p>
          <p className="text-[10px] text-slate-500 tabular-nums">{subsidiarySummary.pajak.unpaidCount} transaksi</p>
        </div>
        <div className="glass-card rounded-2xl p-4 min-w-0">
          <p className="text-[11px] font-semibold text-indigo-700">Kesiapan Audit SPJ</p>
          <p className="text-base sm:text-lg font-extrabold text-indigo-700 mt-1 tabular-nums">
            {subsidiarySummary.spj.readinessPct}%
          </p>
          <p className="text-[10px] text-slate-500 tabular-nums">
            {subsidiarySummary.spj.completeCount}/{subsidiarySummary.spj.totalExpenseEntries} lengkap
          </p>
        </div>
      </div>

      {/* Bar Filter Global & Navigasi 6 Tab */}
      <div className="glass-card rounded-2xl p-4 space-y-3 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Navigasi modul BKU dan anggaran">
            {(
              [
                { id: 'BKU', label: 'Buku Kas Umum (BKU)', icon: BookOpen },
                { id: 'RKAM', label: `Pos ${terminology.planShort} & 8 SNP`, icon: Landmark },
                { id: 'PEMBANTU', label: 'Buku Pembantu (Kas/Bank/Pajak)', icon: Receipt },
                { id: 'CLOSING', label: 'Tutup Buku Bulanan', icon: Lock },
                { id: 'QUEUE', label: 'Antrean Posting BKU', icon: Inbox },
                { id: 'AUDIT', label: 'Transparansi, Analitik & Audit', icon: Globe },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={`min-h-[36px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                    tab === item.id
                      ? 'bg-emerald-700 text-white shadow-sm'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{item.label}</span>
                  {item.id === 'QUEUE' && pendingQueueCount > 0 && (
                    <span className="ml-1 px-1.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-extrabold tabular-nums">
                      {pendingQueueCount}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <select
              aria-label="Filter tahun anggaran"
              value={fiscalYearFilter}
              onChange={(e) => {
                setFiscalYearFilter(e.target.value);
                setBkuPage(1);
                setBudgetPage(1);
              }}
              className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="ACTIVE">Tahun Aktif ({currentFiscalYear})</option>
              <option value="ALL">Semua Tahun</option>
              {archivedYears.length > 0 && (
                <option value="ARCHIVE">Arsip Tahun Lalu ({archivedYears.length})</option>
              )}
              {availableFiscalYears.map((yr) => (
                <option key={yr} value={String(yr)}>
                  Tahun Anggaran {yr}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter sumber dana"
              value={fundingSourceFilter}
              onChange={(e) => {
                setFundingSourceFilter(e.target.value);
                setBkuPage(1);
                setBudgetPage(1);
              }}
              className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">Semua Sumber Dana</option>
              {terminology.fundingSources.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.label}
                </option>
              ))}
            </select>

            {(tab === 'BKU' || tab === 'RKAM') && (
              <div className="relative flex-1 sm:flex-none min-w-[180px] sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Cari uraian atau kode pos"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setBkuPage(1);
                    setBudgetPage(1);
                  }}
                  placeholder="Cari uraian / kode pos..."
                  className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white pl-8 pr-8 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setBkuPage(1);
                      setBudgetPage(1);
                    }}
                    aria-label="Hapus pencarian"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {(fundingSourceFilter !== 'ALL' || entryTypeFilter !== 'ALL' || searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setFundingSourceFilter('ALL');
                  setEntryTypeFilter('ALL');
                  setSearchQuery('');
                  setBkuPage(1);
                  setBudgetPage(1);
                }}
                className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 inline-flex items-center gap-1 transition"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            )}
          </div>
        </div>
      </div>

      {/* TAB 1: BUKU KAS UMUM (BKU) */}
      {tab === 'BKU' && (
        <div className="space-y-5">
          {permissions.canManageAny && (
            <form onSubmit={handleCreateCashbook} className="glass-card rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-700" />
                Catat Transaksi Buku Kas Umum (BKU)
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Tanggal Transaksi</label>
                  <input
                    type="date"
                    required
                    value={bkuForm.entry_date}
                    onChange={(e) => setBkuForm({ ...bkuForm, entry_date: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Jenis Arus Kas</label>
                  <select
                    value={bkuForm.entry_type}
                    onChange={(e) =>
                      setBkuForm({
                        ...bkuForm,
                        entry_type: e.target.value as 'MASUK' | 'KELUAR',
                      })
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="KELUAR">Pengeluaran (Kredit)</option>
                    <option value="MASUK">Penerimaan (Debit)</option>
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Sumber Dana</label>
                  <select
                    value={permissions.canManageKomiteOnly ? 'KOMITE' : bkuForm.funding_source}
                    disabled={permissions.canManageKomiteOnly}
                    onChange={(e) =>
                      setBkuForm({
                        ...bkuForm,
                        funding_source: e.target.value as FinanceFundingSource,
                      })
                    }
                    className={INPUT_CLASS}
                  >
                    {terminology.fundingSources.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Kanal Kas (Buku Pembantu)</label>
                  <select
                    value={bkuForm.payment_channel}
                    onChange={(e) =>
                      setBkuForm({
                        ...bkuForm,
                        payment_channel: e.target.value as CashbookPaymentChannel,
                      })
                    }
                    className={INPUT_CLASS}
                  >
                    {PAYMENT_CHANNEL_OPTIONS.map((ch) => (
                      <option key={ch.code} value={ch.code}>
                        {ch.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label className={LABEL_CLASS}>
                    Kaitkan Pos {terminology.planShort} (TA {bkuEntryYear}) — Opsional
                  </label>
                  <select
                    value={bkuForm.budget_plan_id}
                    onChange={(e) =>
                      setBkuForm({
                        ...bkuForm,
                        budget_plan_id: e.target.value,
                        confirm_over_budget: false,
                      })
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="">-- Tanpa Pos {terminology.planShort} --</option>
                    {selectableBudgetsForBku.map((b) => (
                      <option key={b.id} value={b.id}>
                        [{b.code}] {b.name} (Sisa {formatRupiah(b.remaining_amount)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Kategori Belanja / Penerimaan</label>
                  <input
                    type="text"
                    required
                    value={bkuForm.category}
                    onChange={(e) => setBkuForm({ ...bkuForm, category: e.target.value })}
                    placeholder="Operasional / Sarpras / Honor..."
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Nominal Transaksi (Rp)</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={bkuForm.amount || ''}
                    onChange={(e) =>
                      setBkuForm({ ...bkuForm, amount: Number(e.target.value) || 0 })
                    }
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="md:col-span-2">
                  <label className={LABEL_CLASS}>Uraian Transaksi</label>
                  <input
                    type="text"
                    required
                    value={bkuForm.description}
                    onChange={(e) => setBkuForm({ ...bkuForm, description: e.target.value })}
                    placeholder="Contoh: Pembelian ATK Ujian Semester Ganjil..."
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>No. Bukti / Kuitansi</label>
                  <input
                    type="text"
                    value={bkuForm.reference_no}
                    onChange={(e) => setBkuForm({ ...bkuForm, reference_no: e.target.value })}
                    placeholder="KWT-2026-001"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Tautan Bukti / Nota (URL)</label>
                  <input
                    type="text"
                    value={bkuForm.receipt_url}
                    onChange={(e) => setBkuForm({ ...bkuForm, receipt_url: e.target.value })}
                    placeholder="https://..."
                    className={INPUT_CLASS}
                  />
                </div>

                {/* Pencatatan Pajak Transaksi */}
                <div>
                  <label className={LABEL_CLASS}>Jenis Pajak (Opsional)</label>
                  <select
                    value={bkuForm.tax_type}
                    onChange={(e) =>
                      setBkuForm({
                        ...bkuForm,
                        tax_type: e.target.value as CashbookTaxType,
                      })
                    }
                    className={INPUT_CLASS}
                  >
                    {TAX_TYPE_OPTIONS.map((t) => (
                      <option key={t.code} value={t.code}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                {bkuForm.tax_type !== 'NONE' && (
                  <>
                    <div>
                      <label className={LABEL_CLASS}>Nominal Pajak (Rp)</label>
                      <input
                        type="number"
                        min={0}
                        value={bkuForm.tax_amount || ''}
                        onChange={(e) =>
                          setBkuForm({ ...bkuForm, tax_amount: Number(e.target.value) || 0 })
                        }
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className={LABEL_CLASS}>Status Setor Pajak</label>
                      <select
                        value={bkuForm.tax_status}
                        onChange={(e) =>
                          setBkuForm({
                            ...bkuForm,
                            tax_status: e.target.value as 'BELUM_SETOR' | 'SUDAH_SETOR',
                          })
                        }
                        className={INPUT_CLASS}
                      >
                        <option value="BELUM_SETOR">Belum Disetor</option>
                        <option value="SUDAH_SETOR">Sudah Disetor</option>
                      </select>
                    </div>
                    {bkuForm.tax_status === 'SUDAH_SETOR' && (
                      <div>
                        <label className={LABEL_CLASS}>Nomor NTPN</label>
                        <input
                          type="text"
                          value={bkuForm.tax_ntpn}
                          onChange={(e) => setBkuForm({ ...bkuForm, tax_ntpn: e.target.value })}
                          placeholder="Nomor NTPN..."
                          className={INPUT_CLASS}
                        />
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Budget Guardrail Alert */}
              {guardrailPreview && guardrailPreview.level !== 'OK' && (
                <div
                  className={`rounded-xl p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                    guardrailPreview.level === 'EXCEEDED'
                      ? 'bg-rose-50 border border-rose-200 text-rose-800'
                      : 'bg-amber-50 border border-amber-200 text-amber-800'
                  }`}
                >
                  <span className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    {guardrailPreview.level === 'EXCEEDED'
                      ? `Peringatan Over-Budget: Pengeluaran ini melampaui pagu pos ${terminology.planShort} sebesar ${formatRupiah(guardrailPreview.exceededBy)} (${guardrailPreview.projectedPct}%).`
                      : `Perhatian Pagu: Serapan pos ${terminology.planShort} akan mencapai ${guardrailPreview.projectedPct}%.`}
                  </span>
                  {guardrailPreview.level === 'EXCEEDED' && (
                    <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={bkuForm.confirm_over_budget}
                        onChange={(e) =>
                          setBkuForm({ ...bkuForm, confirm_over_budget: e.target.checked })
                        }
                      />
                      Konfirmasi catat over-budget (tercatat di Audit Log)
                    </label>
                  )}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 transition inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-4 h-4" />}
                  Simpan Transaksi BKU
                </button>
              </div>
            </form>
          )}

          {/* Tabel BKU */}
          <div className="glass-card rounded-2xl p-5 min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 tabular-nums">
                Daftar Transaksi Buku Kas Umum ({filteredEntries.length} entri)
              </h3>
              <div className="flex gap-1" role="group" aria-label="Filter jenis arus kas">
                {(['ALL', 'MASUK', 'KELUAR'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={entryTypeFilter === t}
                    onClick={() => {
                      setEntryTypeFilter(t);
                      setBkuPage(1);
                    }}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                      entryTypeFilter === t
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {t === 'ALL' ? 'Semua' : t === 'MASUK' ? 'Penerimaan' : 'Pengeluaran'}
                  </button>
                ))}
              </div>
            </div>

            {filteredEntries.length === 0 ? (
              entries.length === 0 ? (
                <EmptyState
                  icon={<BookOpen className="w-6 h-6" />}
                  title="Belum ada transaksi BKU"
                  description="Belum ada transaksi Buku Kas Umum untuk tahun anggaran yang dipilih."
                />
              ) : (
                <NoSearchResultState
                  query={searchQuery || entryTypeFilter}
                  onReset={() => {
                    setFundingSourceFilter('ALL');
                    setEntryTypeFilter('ALL');
                    setSearchQuery('');
                    setBkuPage(1);
                  }}
                />
              )
            ) : (
              <>
                <div className="overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0">
                  <table className="w-full min-w-[740px] text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left">
                        <th className="py-2 pr-3">Tanggal</th>
                        <th className="py-2 pr-3">Sumber &amp; Kanal</th>
                        <th className="py-2 pr-3">Uraian &amp; Pos {terminology.planShort}</th>
                        <th className="py-2 pr-3 text-right">Nominal</th>
                        <th className="py-2 pr-3">Pajak &amp; SPJ</th>
                        <th className="py-2 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedEntries.map((row) => {
                        const canModifyRow = canModifyCashbookEntry(row);

                        return (
                          <tr key={row.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              <p className="font-semibold text-slate-800 tabular-nums">
                                {row.entry_date}
                              </p>
                              {row.is_month_closed && (
                                <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700">
                                  <Lock className="w-2.5 h-2.5" /> Tutup Buku
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px]">
                                {getFundingSourceLabel(row.funding_source, terminology)}
                              </span>
                              <p className="text-[10px] text-slate-500 mt-0.5">
                                {row.payment_channel}
                              </p>
                            </td>
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-slate-900 break-words">
                                {row.description}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                {row.category}
                                {row.budget ? ` • [${row.budget.code}] ${row.budget.name}` : ''}
                                {row.reference_no ? ` • Ref: ${row.reference_no}` : ''}
                              </p>
                              {isSafeReceiptUrl(row.receipt_url) && (
                                <a
                                  href={row.receipt_url!}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 hover:underline mt-0.5"
                                >
                                  Lihat Bukti <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              )}
                            </td>
                            <td
                              className={`py-2.5 pr-3 text-right font-extrabold whitespace-nowrap tabular-nums ${
                                row.entry_type === 'MASUK' ? 'text-emerald-700' : 'text-rose-700'
                              }`}
                            >
                              {row.entry_type === 'MASUK' ? '+' : '-'} {formatRupiah(row.amount)}
                            </td>
                            <td className="py-2.5 pr-3 whitespace-nowrap space-y-1">
                              {row.tax_type !== 'NONE' && row.tax_amount > 0 && (
                                <div>
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                                      row.tax_status === 'SUDAH_SETOR'
                                        ? 'bg-emerald-100 text-emerald-800'
                                        : 'bg-amber-100 text-amber-800'
                                    }`}
                                  >
                                    {row.tax_type}: {formatRupiah(row.tax_amount)}
                                  </span>
                                </div>
                              )}
                              {row.entry_type === 'KELUAR' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSpjModalEntry(row);
                                    setSpjDraft({ ...row.spj_checklist });
                                  }}
                                  className={`min-h-[28px] inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums transition ${
                                    row.spj_readiness.isComplete
                                      ? 'bg-indigo-100 text-indigo-800 hover:bg-indigo-200'
                                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                  }`}
                                >
                                  <ClipboardCheck className="w-3 h-3" />
                                  SPJ {row.spj_readiness.completed}/{row.spj_readiness.total}
                                </button>
                              )}
                            </td>
                            <td className="py-2.5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1">
                                {row.entry_type === 'KELUAR' &&
                                  (row.linked_facility_id ? (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                                      <CheckCircle2 className="w-3 h-3" /> Sarpras
                                    </span>
                                  ) : canModifyRow ? (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSarprasModalEntry(row);
                                        setSarprasForm({
                                          name: row.description.slice(0, 80),
                                          category: row.category || 'Sarana & Prasarana',
                                          quantity: 1,
                                          condition: 'BAIK',
                                          description: row.description,
                                        });
                                      }}
                                      aria-label={`Catat ${row.description} ke Inventaris Sarpras`}
                                      className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-emerald-700 hover:bg-emerald-50 transition"
                                      title="Catat belanja modal ini ke Inventaris Sarpras"
                                    >
                                      <PackagePlus className="w-3.5 h-3.5" />
                                    </button>
                                  ) : null)}
                                {canModifyRow ? (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteEntry(row)}
                                    aria-label={`Hapus entri BKU ${row.description}`}
                                    className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 transition"
                                    title="Hapus entri BKU"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                ) : (
                                  <span className="text-[10px] text-slate-400">
                                    {row.is_month_closed ? 'Terkunci' : 'Read-Only'}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {bkuTotalPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Halaman <span className="font-semibold text-slate-800">{safeBkuPage}</span>{' '}
                      dari <span className="font-semibold text-slate-800">{bkuTotalPages}</span> (
                      {filteredEntries.length} entri)
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBkuPage((p) => Math.max(1, p - 1))}
                        disabled={safeBkuPage <= 1}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition disabled:opacity-50"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBkuPage((p) => Math.min(bkuTotalPages, p + 1))}
                        disabled={safeBkuPage >= bkuTotalPages}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition disabled:opacity-50"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: POS RKAM / RKAS & 8 SNP */}
      {tab === 'RKAM' && (
        <div className="space-y-5">
          {/* Ringkasan Serapan 8 SNP */}
          <div className="glass-card rounded-2xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Ringkasan Pagu &amp; Serapan {terminology.planShort} per 8 Standar Nasional Pendidikan (8 SNP)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {snpSummary.map((snp) => (
                <div key={snp.code} className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-800">{snp.shortLabel}</span>
                    <span className="text-[10px] font-bold text-emerald-700">
                      {snp.absorptionPct}%
                    </span>
                  </div>
                  <p className="text-xs font-extrabold text-slate-900">
                    {formatRupiah(snp.allocated)}
                  </p>
                  <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        snp.absorptionPct > 100
                          ? 'bg-rose-600'
                          : snp.absorptionPct >= 90
                            ? 'bg-amber-500'
                            : 'bg-emerald-600'
                      }`}
                      style={{ width: `${Math.min(100, snp.absorptionPct)}%` }}
                    />
                  </div>
                  <p className="text-[10px] text-slate-500">
                    Realisasi {formatRupiah(snp.spent)} • {snp.budgetCount} pos
                  </p>
                </div>
              ))}
            </div>
          </div>

          {permissions.canManageAny && (
            <form onSubmit={handleCreateBudget} className="glass-card rounded-2xl p-5 space-y-4">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-emerald-700" />
                Tambah Pos Anggaran {terminology.planShort} (8 SNP &amp; Jadwal Triwulan/Tahap)
              </h2>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className={LABEL_CLASS}>Tahun Anggaran</label>
                  <input
                    type="number"
                    min={2020}
                    max={2100}
                    required
                    value={budgetForm.fiscal_year}
                    onChange={(e) =>
                      setBudgetForm({ ...budgetForm, fiscal_year: Number(e.target.value) })
                    }
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Sumber Dana</label>
                  <select
                    value={permissions.canManageKomiteOnly ? 'KOMITE' : budgetForm.funding_source}
                    disabled={permissions.canManageKomiteOnly}
                    onChange={(e) =>
                      setBudgetForm({
                        ...budgetForm,
                        funding_source: e.target.value as FinanceFundingSource,
                      })
                    }
                    className={INPUT_CLASS}
                  >
                    {terminology.fundingSources.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Kode Pos {terminology.planShort}</label>
                  <input
                    type="text"
                    required
                    value={budgetForm.code}
                    onChange={(e) => setBudgetForm({ ...budgetForm, code: e.target.value })}
                    placeholder="Contoh: 03.01.01"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Pagu Anggaran Total (Rp)</label>
                  <input
                    type="number"
                    min={0}
                    value={budgetForm.allocated_amount || ''}
                    onChange={(e) =>
                      setBudgetForm({
                        ...budgetForm,
                        allocated_amount: Number(e.target.value) || 0,
                      })
                    }
                    placeholder="Kosongkan untuk auto dari TW1–4"
                    className={INPUT_CLASS}
                  />
                </div>

                <div className="md:col-span-2">
                  <label className={LABEL_CLASS}>Nama Kegiatan / Pos Anggaran</label>
                  <input
                    type="text"
                    required
                    value={budgetForm.name}
                    onChange={(e) => setBudgetForm({ ...budgetForm, name: e.target.value })}
                    placeholder="Contoh: Pengadaan Buku Perpustakaan & Literasi Digital"
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Standar Nasional Pendidikan (8 SNP)</label>
                  <select
                    value={budgetForm.snp_standard}
                    onChange={(e) => setBudgetForm({ ...budgetForm, snp_standard: e.target.value })}
                    className={INPUT_CLASS}
                  >
                    {SNP_STANDARDS.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL_CLASS}>Komponen {terminology.grantShort}</label>
                  <select
                    value={budgetForm.bos_component}
                    onChange={(e) => setBudgetForm({ ...budgetForm, bos_component: e.target.value })}
                    className={INPUT_CLASS}
                  >
                    {BOS_COMPONENTS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className={LABEL_CLASS}>Rencana TW 1 (Tahap 1)</label>
                  <input
                    type="number"
                    min={0}
                    value={budgetForm.q1_plan || ''}
                    onChange={(e) =>
                      setBudgetForm({ ...budgetForm, q1_plan: Number(e.target.value) || 0 })
                    }
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Rencana TW 2 (Tahap 1)</label>
                  <input
                    type="number"
                    min={0}
                    value={budgetForm.q2_plan || ''}
                    onChange={(e) =>
                      setBudgetForm({ ...budgetForm, q2_plan: Number(e.target.value) || 0 })
                    }
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Rencana TW 3 (Tahap 2)</label>
                  <input
                    type="number"
                    min={0}
                    value={budgetForm.q3_plan || ''}
                    onChange={(e) =>
                      setBudgetForm({ ...budgetForm, q3_plan: Number(e.target.value) || 0 })
                    }
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Rencana TW 4 (Tahap 2)</label>
                  <input
                    type="number"
                    min={0}
                    value={budgetForm.q4_plan || ''}
                    onChange={(e) =>
                      setBudgetForm({ ...budgetForm, q4_plan: Number(e.target.value) || 0 })
                    }
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-slate-500">
                  Tahap 1 (TW1+TW2):{' '}
                  <strong>{formatRupiah(budgetForm.q1_plan + budgetForm.q2_plan)}</strong> • Tahap 2
                  (TW3+TW4): <strong>{formatRupiah(budgetForm.q3_plan + budgetForm.q4_plan)}</strong>
                </p>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 transition inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-4 h-4" />}
                  Simpan Pos {terminology.planShort}
                </button>
              </div>
            </form>
          )}

          {/* Tabel Pos RKAM / RKAS */}
          <div className="glass-card rounded-2xl p-5 min-w-0 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 tabular-nums">
              Daftar Pos Anggaran {terminology.planShort} ({filteredBudgets.length} pos)
            </h3>
            {filteredBudgets.length === 0 ? (
              budgets.length === 0 ? (
                <EmptyState
                  icon={<Landmark className="w-6 h-6" />}
                  title={`Belum ada pos anggaran ${terminology.planShort}`}
                  description={`Tambahkan pos anggaran ${terminology.planShort} untuk tahun anggaran ini.`}
                />
              ) : (
                <NoSearchResultState
                  query={searchQuery || fundingSourceFilter}
                  onReset={() => {
                    setFundingSourceFilter('ALL');
                    setSearchQuery('');
                    setBudgetPage(1);
                  }}
                />
              )
            ) : (
              <>
                <div className="overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0">
                  <table className="w-full min-w-[720px] text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-left">
                        <th className="py-2 pr-3">Kode &amp; Nama Pos</th>
                        <th className="py-2 pr-3">Sumber Dana &amp; 8 SNP</th>
                        <th className="py-2 pr-3 text-right">Pagu &amp; Tahap 1/2</th>
                        <th className="py-2 pr-3 text-right">Realisasi</th>
                        <th className="py-2 text-right">Serapan &amp; Sisa</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedBudgets.map((b) => (
                        <tr key={b.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 pr-3">
                            <p className="font-bold text-slate-900 break-words">
                              <span className="font-mono text-emerald-700 mr-1.5">[{b.code}]</span>
                              {b.name}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              TA {b.fiscal_year}
                              {b.is_archived ? ' (Arsip)' : ''}
                              {b.bos_component ? ` • ${b.bos_component}` : ''}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-bold text-[10px]">
                              {getFundingSourceLabel(b.funding_source, terminology)}
                            </span>
                            <p className="text-[10px] text-slate-500 mt-0.5">
                              {getSnpLabel(b.snp_standard)}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums">
                            <p className="font-bold text-slate-900">
                              {formatRupiah(b.allocated_amount)}
                            </p>
                            <p className="text-[10px] text-slate-500">
                              T1 {formatRupiah(b.stage1_plan)} • T2 {formatRupiah(b.stage2_plan)}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3 text-right font-semibold text-rose-700 whitespace-nowrap tabular-nums">
                            {formatRupiah(b.spent_amount)}
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap tabular-nums">
                            <p
                              className={`font-bold ${
                                b.absorption_pct > 100
                                  ? 'text-rose-700'
                                  : b.absorption_pct >= 90
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {b.absorption_pct}%
                            </p>
                            <p className="text-[10px] text-slate-500">
                              Sisa {formatRupiah(b.remaining_amount)}
                            </p>
                            {canDeleteBudgetRow(b) && (
                              <button
                                type="button"
                                disabled={deletingId === b.id}
                                onClick={() => setConfirmDeleteBudget(b)}
                                className="mt-1 text-[10px] font-bold text-rose-600 hover:underline disabled:opacity-50"
                              >
                                Hapus Pos
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {budgetTotalPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Halaman{' '}
                      <span className="font-semibold text-slate-800">{safeBudgetPage}</span> dari{' '}
                      <span className="font-semibold text-slate-800">{budgetTotalPages}</span> (
                      {filteredBudgets.length} pos)
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setBudgetPage((p) => Math.max(1, p - 1))}
                        disabled={safeBudgetPage <= 1}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition disabled:opacity-50"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setBudgetPage((p) => Math.min(budgetTotalPages, p + 1))}
                        disabled={safeBudgetPage >= budgetTotalPages}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition disabled:opacity-50"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: BUKU PEMBANTU (KAS TUNAI, BANK, & PAJAK) */}
      {tab === 'PEMBANTU' && (
        <SubsidiaryLedgersSection
          entries={filteredEntries}
          summary={subsidiarySummary}
          terminology={terminology}
          permissions={permissions}
          onMarkTaxPaid={handleMarkTaxPaid}
        />
      )}

      {/* TAB 4: TUTUP BUKU BULANAN */}
      {tab === 'CLOSING' && (
        <MonthlyClosingSection
          fiscalYear={activeClosingYear}
          closings={closings}
          terminology={terminology}
          permissions={permissions}
          institution={institution}
          onCloseMonth={handleCloseMonth}
          onReopenMonth={handleReopenMonth}
        />
      )}

      {/* TAB 5: ANTREAN POSTING SEMI-OTOMATIS BKU */}
      {tab === 'QUEUE' && (
        <PostingQueueSection
          budgets={budgets}
          terminology={terminology}
          onPostedSuccess={() => loadData(fiscalYearFilter)}
          onToast={showToast}
          onSessionExpired={handleSessionExpired}
        />
      )}

      {/* TAB 6: TRANSPARANSI PUBLIK, ANALITIK ARUS KAS & PAKET EKSPOR AUDIT */}
      {tab === 'AUDIT' && (
        <TransparencyAndAuditSection
          fiscalYear={activeClosingYear}
          budgets={budgets}
          entries={entries}
          closings={closings}
          snpSummary={snpSummary}
          terminology={terminology}
          canConfigureTransparency={permissions.canManageAll || permissions.canReopenClosing}
          onToast={showToast}
          onSessionExpired={handleSessionExpired}
        />
      )}

      {/* Modal Sinkronisasi Belanja Modal -> Inventaris Sarpras */}
      {isSarprasModalOpen && sarprasModalEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sarpras-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSarprasModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={sarprasModalRef}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 p-5 border-b border-slate-100 shrink-0">
              <h4
                id="sarpras-modal-title"
                className="text-sm font-bold text-slate-900 flex items-center gap-1.5"
              >
                <PackagePlus className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Catat Belanja Modal ke Inventaris Sarpras</span>
              </h4>
              <button
                type="button"
                disabled={savingSarpras}
                onClick={() => closeSarprasModal()}
                aria-label="Tutup modal inventaris Sarpras"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs text-slate-600 tabular-nums">
                Sumber BKU: <strong className="break-words">{sarprasModalEntry.description}</strong>{' '}
                ({formatRupiah(sarprasModalEntry.amount)})
              </div>
              <div className="space-y-3">
                <div>
                  <label htmlFor="sarpras-name" className={LABEL_CLASS}>
                    Nama Barang / Aset
                  </label>
                  <input
                    id="sarpras-name"
                    type="text"
                    disabled={savingSarpras}
                    value={sarprasForm.name}
                    onChange={(e) => setSarprasForm({ ...sarprasForm, name: e.target.value })}
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="sarpras-category" className={LABEL_CLASS}>
                      Kategori Aset
                    </label>
                    <input
                      id="sarpras-category"
                      type="text"
                      disabled={savingSarpras}
                      value={sarprasForm.category}
                      onChange={(e) => setSarprasForm({ ...sarprasForm, category: e.target.value })}
                      className={INPUT_CLASS}
                    />
                  </div>
                  <div>
                    <label htmlFor="sarpras-qty" className={LABEL_CLASS}>
                      Jumlah Unit
                    </label>
                    <input
                      id="sarpras-qty"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      disabled={savingSarpras}
                      value={sarprasForm.quantity}
                      onChange={(e) =>
                        setSarprasForm({ ...sarprasForm, quantity: Math.max(1, Number(e.target.value) || 1) })
                      }
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="sarpras-condition" className={LABEL_CLASS}>
                    Kondisi Awal
                  </label>
                  <select
                    id="sarpras-condition"
                    disabled={savingSarpras}
                    value={sarprasForm.condition}
                    onChange={(e) =>
                      setSarprasForm({
                        ...sarprasForm,
                        condition: e.target.value as 'BAIK' | 'RUSAK_RINGAN' | 'RUSAK_BERAT',
                      })
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="BAIK">Baik</option>
                    <option value="RUSAK_RINGAN">Rusak Ringan</option>
                    <option value="RUSAK_BERAT">Rusak Berat</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 p-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={savingSarpras}
                onClick={() => closeSarprasModal()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingSarpras || sarprasForm.name.trim().length < 2}
                onClick={() => void handleSyncToSarpras()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
              >
                {savingSarpras && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan ke Inventaris Sarpras
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Edit Checklist SPJ */}
      {isSpjModalOpen && spjModalEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="spj-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSpjModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={spjModalRef}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 p-5 border-b border-slate-100 shrink-0">
              <h4
                id="spj-modal-title"
                className="text-sm font-bold text-slate-900 flex items-center gap-1.5"
              >
                <ClipboardCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>Checklist Kelengkapan Bukti SPJ</span>
              </h4>
              <button
                type="button"
                disabled={savingSpj}
                onClick={() => closeSpjModal()}
                aria-label="Tutup modal checklist SPJ"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <p className="text-xs text-slate-600 tabular-nums">
                <strong className="break-words">{spjModalEntry.description}</strong> (
                {formatRupiah(spjModalEntry.amount)})
              </p>
              <div className="space-y-2">
                {SPJ_CHECKLIST_ITEMS.map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer text-xs font-medium text-slate-800 min-h-[42px]"
                  >
                    <input
                      type="checkbox"
                      disabled={!canEditSpjModal || savingSpj}
                      checked={spjDraft[item.key]}
                      onChange={(e) =>
                        setSpjDraft((prev) => ({ ...prev, [item.key]: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600"
                    />
                    <span>{item.label}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 p-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={savingSpj}
                onClick={() => closeSpjModal()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
              >
                Tutup
              </button>
              {canEditSpjModal && (
                <button
                  type="button"
                  disabled={savingSpj}
                  onClick={() => void handleSaveSpjChecklist()}
                  className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
                >
                  {savingSpj && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan Checklist SPJ
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus BKU */}
      {isDeleteEntryModalOpen && confirmDeleteEntry && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-entry-modal-title"
          aria-describedby="delete-entry-modal-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteEntryModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={deleteEntryModalRef}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 p-5 border-b border-slate-100 shrink-0">
              <h4
                id="delete-entry-modal-title"
                className="text-sm font-bold text-slate-900 flex items-center gap-2"
              >
                <Archive className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Konfirmasi Hapus Entri BKU</span>
              </h4>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => closeDeleteEntryModal()}
                aria-label="Tutup modal konfirmasi hapus entri BKU"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <p id="delete-entry-modal-desc" className="text-xs text-slate-600 tabular-nums">
                Hapus transaksi <strong className="break-words">{confirmDeleteEntry.description}</strong>{' '}
                sebesar <strong>{formatRupiah(confirmDeleteEntry.amount)}</strong>? Tindakan ini
                permanen dan tercatat di Audit Log.
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 p-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => closeDeleteEntryModal()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingId === confirmDeleteEntry.id}
                onClick={() => void handleDeleteEntry(confirmDeleteEntry)}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
              >
                {deletingId === confirmDeleteEntry.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                Ya, Hapus Entri
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Pos RKAM / RKAS */}
      {isDeleteBudgetModalOpen && confirmDeleteBudget && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-budget-modal-title"
          aria-describedby="delete-budget-modal-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteBudgetModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={deleteBudgetModalRef}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 p-5 border-b border-slate-100 shrink-0">
              <h4
                id="delete-budget-modal-title"
                className="text-sm font-bold text-slate-900 flex items-center gap-2"
              >
                <Trash2 className="w-4 h-4 text-rose-600 shrink-0" />
                <span>Konfirmasi Hapus Pos {terminology.planShort}</span>
              </h4>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => closeDeleteBudgetModal()}
                aria-label={`Tutup modal hapus pos ${terminology.planShort}`}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto flex-1">
              <p id="delete-budget-modal-desc" className="text-xs text-slate-600 tabular-nums">
                Hapus pos anggaran{' '}
                <strong className="break-words">
                  [{confirmDeleteBudget.code}] {confirmDeleteBudget.name}
                </strong>{' '}
                (Pagu {formatRupiah(confirmDeleteBudget.allocated_amount)})? Tindakan ini permanen
                dan tercatat di Audit Log.
              </p>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 p-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => closeDeleteBudgetModal()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deletingId === confirmDeleteBudget.id}
                onClick={() => void handleDeleteBudget(confirmDeleteBudget)}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
              >
                {deletingId === confirmDeleteBudget.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                Ya, Hapus Pos
              </button>
            </div>
          </div>
        </div>
      )}

      <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/keuangan/kas-rkas" />
    </div>
  );
}
