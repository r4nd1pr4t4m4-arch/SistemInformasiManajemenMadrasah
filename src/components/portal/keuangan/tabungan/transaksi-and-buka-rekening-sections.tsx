'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Pencil,
  ReceiptText,
  Search,
  Trash2,
  User,
  Wallet,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { calculateWithdrawalFee, type SavingsFeeTier } from '@/lib/domain/tabungan-fee';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  EmptyState,
  FormFieldFeedback,
  NoSearchResultState,
} from '@/components/ui/state-views';
import type { SavingsSlipData } from '@/lib/cards/savings-slip-png';
import type {
  GtkCandidate,
  LastReceipt,
  OwnerType,
  PostTabunganFn,
  PublicCandidate,
  SavingsAccountRow,
  SavingsTransactionRow,
  StudentCandidate,
} from './types';

const TRX_PAGE_SIZE = 8;
const MAX_TRANSACTION_AMOUNT = 999_999_999_999;
const MAX_NOTES_LENGTH = 500;
const QUICK_NOMINALS = [10_000, 20_000, 50_000, 100_000, 250_000, 500_000] as const;

type TrxTypeFilter = 'ALL' | 'SETOR' | 'TARIK';

interface EditTrxFormState {
  transaction_type: 'SETOR' | 'TARIK';
  amount: string;
  notes: string;
}

const EMPTY_EDIT_TRX_FORM: EditTrxFormState = {
  transaction_type: 'SETOR',
  amount: '50000',
  notes: '',
};

function parseTransactionAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (
    !Number.isFinite(num) ||
    !Number.isInteger(num) ||
    num < 1000 ||
    num > MAX_TRANSACTION_AMOUNT ||
    num % 1000 !== 0
  ) {
    return null;
  }
  return num;
}

function formatTrxDate(dateStr: string): string {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface TransaksiSectionProps {
  canManage: boolean;
  accounts: SavingsAccountRow[];
  transactions: SavingsTransactionRow[];
  feeTiers: SavingsFeeTier[];
  submitting: boolean;
  postTabungan: PostTabunganFn;
  showToast: (type: 'ok' | 'err', msg: string) => void;
  onOpenSlip: (slip: SavingsSlipData) => void;
}

export function TransaksiSection({
  canManage,
  accounts,
  transactions,
  feeTiers,
  submitting,
  postTabungan,
  showToast,
  onOpenSlip,
}: TransaksiSectionProps) {
  const [accountQuery, setAccountQuery] = useState('');
  const [trxForm, setTrxForm] = useState({
    account_id: '',
    transaction_type: 'SETOR' as 'SETOR' | 'TARIK',
    amount: '50000',
    notes: '',
  });
  const [trxErrors, setTrxErrors] = useState<{
    account_id?: string;
    amount?: string;
    notes?: string;
  }>({});
  const [lastReceipt, setLastReceipt] = useState<LastReceipt | null>(null);

  const [trxSearch, setTrxSearch] = useState('');
  const [trxTypeFilter, setTrxTypeFilter] = useState<TrxTypeFilter>('ALL');
  const [trxPage, setTrxPage] = useState(1);

  const [selectedTrxIds, setSelectedTrxIds] = useState<string[]>([]);
  const [editingTrx, setEditingTrx] = useState<SavingsTransactionRow | null>(null);
  const [editTrxForm, setEditTrxForm] = useState<EditTrxFormState>(EMPTY_EDIT_TRX_FORM);
  const [editTrxErrors, setEditTrxErrors] = useState<{
    amount?: string;
    notes?: string;
  }>({});
  const [deleteTrxTargets, setDeleteTrxTargets] = useState<SavingsTransactionRow[] | null>(null);

  const editTrxModalRef = useRef<HTMLDivElement>(null);
  const deleteTrxModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(editTrxModalRef, Boolean(canManage && editingTrx));
  useFocusTrap(
    deleteTrxModalRef,
    Boolean(canManage && deleteTrxTargets && deleteTrxTargets.length > 0)
  );

  const closeEditTrxModal = useCallback(() => {
    if (submitting) return;
    setEditingTrx(null);
    setEditTrxForm(EMPTY_EDIT_TRX_FORM);
    setEditTrxErrors({});
  }, [submitting]);

  const closeDeleteTrxModal = useCallback(() => {
    if (submitting) return;
    setDeleteTrxTargets(null);
  }, [submitting]);

  useEffect(() => {
    if (!canManage) return;
    if (!editingTrx && (!deleteTrxTargets || deleteTrxTargets.length === 0)) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submitting) return;
      if (deleteTrxTargets && deleteTrxTargets.length > 0) {
        setDeleteTrxTargets(null);
      } else if (editingTrx) {
        setEditingTrx(null);
        setEditTrxForm(EMPTY_EDIT_TRX_FORM);
        setEditTrxErrors({});
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canManage, editingTrx, deleteTrxTargets, submitting]);

  const accountById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts]
  );

  const selectedAccount = useMemo(
    () => (trxForm.account_id ? accountById.get(trxForm.account_id) || null : null),
    [accountById, trxForm.account_id]
  );

  const filteredSelectAccounts = useMemo(() => {
    const q = accountQuery.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.id === trxForm.account_id ||
        a.owner_name.toLowerCase().includes(q) ||
        a.account_number.toLowerCase().includes(q) ||
        (a.owner_phone || '').toLowerCase().includes(q) ||
        a.owner_type.toLowerCase().includes(q)
    );
  }, [accounts, accountQuery, trxForm.account_id]);

  const parsedTrxAmount = useMemo(() => parseTransactionAmount(trxForm.amount), [trxForm.amount]);
  const parsedEditAmount = useMemo(
    () => parseTransactionAmount(editTrxForm.amount),
    [editTrxForm.amount]
  );

  const realTimeFeeCalc = useMemo(() => {
    if (trxForm.transaction_type !== 'TARIK') return null;
    const amountForCalc = parsedTrxAmount ?? (Number(trxForm.amount) > 0 ? Number(trxForm.amount) : 0);
    return calculateWithdrawalFee(amountForCalc, feeTiers);
  }, [trxForm.transaction_type, parsedTrxAmount, trxForm.amount, feeTiers]);

  const editFeeCalc = useMemo(() => {
    if (!editingTrx || editTrxForm.transaction_type !== 'TARIK') return null;
    const amountForCalc =
      parsedEditAmount ?? (Number(editTrxForm.amount) > 0 ? Number(editTrxForm.amount) : 0);
    return calculateWithdrawalFee(amountForCalc, feeTiers);
  }, [editingTrx, editTrxForm.transaction_type, parsedEditAmount, editTrxForm.amount, feeTiers]);

  const trxTypeCounts = useMemo(() => {
    let setor = 0;
    let tarik = 0;
    for (const t of transactions) {
      if (t.transaction_type === 'TARIK') tarik += 1;
      else setor += 1;
    }
    return { ALL: transactions.length, SETOR: setor, TARIK: tarik };
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    const q = trxSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (trxTypeFilter !== 'ALL' && t.transaction_type !== trxTypeFilter) return false;
      if (!q) return true;
      const fallbackAcc = accountById.get(t.account_id);
      const ownerName = (t.account?.owner_name || fallbackAcc?.owner_name || '').toLowerCase();
      const accountNumber = (
        t.account?.account_number ||
        fallbackAcc?.account_number ||
        ''
      ).toLowerCase();
      return (
        ownerName.includes(q) ||
        accountNumber.includes(q) ||
        t.reference_number.toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q)
      );
    });
  }, [transactions, trxSearch, trxTypeFilter, accountById]);

  const totalTrxPages = Math.max(1, Math.ceil(filteredTransactions.length / TRX_PAGE_SIZE));
  const safeTrxPage = Math.min(trxPage, totalTrxPages);
  const pagedTransactions = useMemo(() => {
    const start = (safeTrxPage - 1) * TRX_PAGE_SIZE;
    return filteredTransactions.slice(start, start + TRX_PAGE_SIZE);
  }, [filteredTransactions, safeTrxPage]);

  const visibleTrxIdSet = useMemo(
    () => new Set(pagedTransactions.map((t) => t.id)),
    [pagedTransactions]
  );

  const activeSelectedTrxIds = useMemo(
    () => (canManage ? selectedTrxIds.filter((id) => visibleTrxIdSet.has(id)) : []),
    [canManage, selectedTrxIds, visibleTrxIdSet]
  );

  const activeSelectedTrxIdSet = useMemo(
    () => new Set(activeSelectedTrxIds),
    [activeSelectedTrxIds]
  );

  const allVisibleTrxSelected =
    pagedTransactions.length > 0 && activeSelectedTrxIds.length === pagedTransactions.length;

  const hasActiveTrxFilter = Boolean(trxSearch.trim()) || trxTypeFilter !== 'ALL';

  function toggleTrxSelect(id: string) {
    if (!canManage) return;
    setSelectedTrxIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllTrx() {
    if (!canManage) return;
    if (allVisibleTrxSelected) {
      setSelectedTrxIds((prev) => prev.filter((id) => !visibleTrxIdSet.has(id)));
    } else {
      setSelectedTrxIds(pagedTransactions.map((t) => t.id));
    }
  }

  function openEditTrxModal(trx: SavingsTransactionRow) {
    if (!canManage || submitting) return;
    setEditingTrx(trx);
    setEditTrxForm({
      transaction_type: trx.transaction_type,
      amount: String(Number(trx.amount) || 0),
      notes: trx.notes || '',
    });
    setEditTrxErrors({});
  }

  function openDeleteTrxModal(targets: SavingsTransactionRow[]) {
    if (!canManage || submitting || targets.length === 0) return;
    setDeleteTrxTargets(targets);
  }

  function buildSlipFromTransaction(trx: SavingsTransactionRow): SavingsSlipData {
    const fallbackAcc = accountById.get(trx.account_id);
    return {
      referenceNumber: trx.reference_number,
      accountNumber: trx.account?.account_number || fallbackAcc?.account_number || '-',
      ownerName: trx.account?.owner_name || fallbackAcc?.owner_name || 'Nasabah',
      ownerType: trx.account?.owner_type || fallbackAcc?.owner_type || 'UMUM',
      transactionType: trx.transaction_type,
      amount: Number(trx.amount),
      feePercentage: Number(trx.fee_percentage || 0),
      feeAmount: Number(trx.fee_amount || 0),
      netAmount: Number(trx.net_amount ?? trx.amount),
      balanceAfter: Number(trx.balance_after),
      transactionDate: trx.transaction_date,
      notes: trx.notes ?? null,
    };
  }

  async function handleSubmitTransaction(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManage || submitting) return;

    const nextErrors: { account_id?: string; amount?: string; notes?: string } = {};
    if (!trxForm.account_id) {
      nextErrors.account_id = 'Pilih rekening tabungan terlebih dahulu.';
    } else if (!selectedAccount) {
      nextErrors.account_id = 'Data rekening tidak ditemukan. Silakan pilih ulang.';
    } else if (selectedAccount.is_active === false) {
      nextErrors.account_id = 'Rekening ini sedang nonaktif dan tidak dapat bertransaksi.';
    }

    if (parsedTrxAmount === null) {
      nextErrors.amount =
        'Nominal transaksi minimal Rp 1.000, kelipatan Rp 1.000, dan berupa bilangan bulat valid.';
    } else if (
      selectedAccount &&
      trxForm.transaction_type === 'TARIK' &&
      parsedTrxAmount > Number(selectedAccount.balance)
    ) {
      nextErrors.amount = `Saldo rekening tidak mencukupi (${formatRupiah(Number(selectedAccount.balance))}).`;
    }

    const trimmedNotes = trxForm.notes.trim();
    if (trimmedNotes.length > MAX_NOTES_LENGTH) {
      nextErrors.notes = `Catatan maksimal ${MAX_NOTES_LENGTH} karakter.`;
    }

    if (Object.keys(nextErrors).length > 0) {
      setTrxErrors(nextErrors);
      showToast('err', Object.values(nextErrors)[0] || 'Periksa kembali data transaksi.');
      return;
    }

    if (!selectedAccount || parsedTrxAmount === null) return;
    setTrxErrors({});

    const submittedType = trxForm.transaction_type;
    const submittedAmount = parsedTrxAmount;

    const result = await postTabungan(
      {
        action: 'TRANSACTION',
        account_id: selectedAccount.id,
        transaction_type: submittedType,
        amount: submittedAmount,
        notes: trimmedNotes || null,
      },
      submittedType === 'TARIK'
        ? 'Transaksi penarikan tabungan berhasil diproses.'
        : 'Transaksi setoran tabungan berhasil dicatat.'
    );

    if (result && result.transaction) {
      setLastReceipt({
        id: result.transaction.id,
        referenceNumber: result.transaction.reference_number,
        accountNumber: selectedAccount.account_number,
        ownerName: selectedAccount.owner_name,
        ownerType: selectedAccount.owner_type,
        type: submittedType,
        amount: submittedAmount,
        feePercentage: result.fee_percentage || 0,
        feeAmount: result.fee_amount || 0,
        netAmount: result.net_amount ?? submittedAmount,
        balanceAfter: Number(result.transaction.balance_after ?? result.balance ?? 0),
        transactionDate: result.transaction.transaction_date || new Date().toISOString(),
        notes: trimmedNotes || null,
      });
      setTrxForm((prev) => ({ ...prev, notes: '' }));
      setTrxPage(1);
    }
  }

  async function handleEditTrxSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManage || !editingTrx || submitting) return;

    const nextErrors: { amount?: string; notes?: string } = {};
    if (parsedEditAmount === null) {
      nextErrors.amount =
        'Nominal transaksi minimal Rp 1.000, kelipatan Rp 1.000, dan berupa bilangan bulat valid.';
    }

    const trimmedNotes = editTrxForm.notes.trim();
    if (trimmedNotes.length > MAX_NOTES_LENGTH) {
      nextErrors.notes = `Catatan maksimal ${MAX_NOTES_LENGTH} karakter.`;
    }

    if (Object.keys(nextErrors).length > 0) {
      setEditTrxErrors(nextErrors);
      showToast('err', Object.values(nextErrors)[0] || 'Periksa kembali data perubahan transaksi.');
      return;
    }

    if (parsedEditAmount === null) return;
    setEditTrxErrors({});

    const targetTrx = editingTrx;
    const nextType = editTrxForm.transaction_type;
    const nextAmount = parsedEditAmount;

    const res = await postTabungan(
      {
        action: 'UPDATE_TRANSACTION',
        id: targetTrx.id,
        transaction_type: nextType,
        amount: nextAmount,
        notes: trimmedNotes || null,
      },
      'Transaksi tabungan berhasil diperbarui dan saldo dihitung ulang.'
    );

    if (res) {
      if (
        lastReceipt &&
        (lastReceipt.id === targetTrx.id ||
          lastReceipt.referenceNumber === targetTrx.reference_number)
      ) {
        setLastReceipt({
          ...lastReceipt,
          type: nextType,
          amount: nextAmount,
          feePercentage: res.fee_percentage ?? 0,
          feeAmount: res.fee_amount ?? 0,
          netAmount: res.net_amount ?? nextAmount,
          balanceAfter: Number(
            res.transaction?.balance_after ?? res.balance ?? lastReceipt.balanceAfter
          ),
          notes: trimmedNotes || null,
        });
      }
      setEditingTrx(null);
      setEditTrxForm(EMPTY_EDIT_TRX_FORM);
      setEditTrxErrors({});
    }
  }

  async function handleConfirmDeleteTrx() {
    if (!canManage || !deleteTrxTargets || deleteTrxTargets.length === 0 || submitting) return;
    const idsToDelete = deleteTrxTargets.map((t) => t.id);
    const deletedRefSet = new Set(deleteTrxTargets.map((t) => t.reference_number));

    const res = await postTabungan(
      {
        action: 'DELETE_TRANSACTIONS',
        ids: idsToDelete,
      },
      idsToDelete.length > 1
        ? `${idsToDelete.length} transaksi berhasil dihapus dan saldo dihitung ulang.`
        : 'Transaksi berhasil dihapus dan saldo rekening dihitung ulang.'
    );

    if (res) {
      if (
        lastReceipt &&
        ((lastReceipt.id && idsToDelete.includes(lastReceipt.id)) ||
          deletedRefSet.has(lastReceipt.referenceNumber))
      ) {
        setLastReceipt(null);
      }
      setSelectedTrxIds((prev) => prev.filter((id) => !idsToDelete.includes(id)));
      setDeleteTrxTargets(null);
    }
  }

  if (!canManage) {
    return (
      <div className="glass-card rounded-3xl p-6 text-xs text-slate-500">
        Anda memiliki akses lihat saja atau sesi telah berakhir. Hubungi Petugas Tabungan untuk
        memproses transaksi setor atau tarik tunai.
      </div>
    );
  }

  const maxWithdrawableAmount = selectedAccount
    ? Math.floor(Math.max(0, Number(selectedAccount.balance) || 0) / 1000) * 1000
    : 0;

  return (
    <div className="grid lg:grid-cols-12 gap-5 sm:gap-6 min-w-0">
      {/* Kolom Kiri: Form Transaksi Setor / Tarik */}
      <div className="lg:col-span-7 glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0 self-start">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Transaksi Setor / Tarik Tabungan</span>
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
            Pilih rekening nasabah dan tentukan jenis transaksi. Pada penarikan tunai, fee transaksi
            dihitung secara otomatis sesuai tier aktif.
          </p>
        </div>

        <form onSubmit={handleSubmitTransaction} noValidate className="space-y-4">
          {/* Pencarian & Pilih Rekening */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <label
                htmlFor="trx-account"
                className="block text-xs font-semibold text-slate-700"
              >
                Pilih Rekening Tabungan <span className="text-rose-600">*</span>
              </label>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {filteredSelectAccounts.length} dari {accounts.length} rekening
              </span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Cari rekening berdasarkan nama atau nomor rekening"
                placeholder="Cari cepat nama pemilik / nomor rekening..."
                disabled={submitting}
                value={accountQuery}
                onChange={(e) => setAccountQuery(e.target.value)}
                className="w-full min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 pl-8 pr-8 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:opacity-60 transition"
              />
              {accountQuery && (
                <button
                  type="button"
                  onClick={() => setAccountQuery('')}
                  aria-label="Hapus pencarian rekening"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-200/60"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              id="trx-account"
              required
              disabled={submitting}
              aria-invalid={Boolean(trxErrors.account_id) || undefined}
              aria-describedby={trxErrors.account_id ? 'trx-account-error' : undefined}
              value={trxForm.account_id}
              onChange={(e) => {
                setTrxForm({ ...trxForm, account_id: e.target.value });
                if (trxErrors.account_id) {
                  setTrxErrors((prev) => ({ ...prev, account_id: undefined }));
                }
              }}
              className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
            >
              <option value="">-- Pilih Rekening Tabungan --</option>
              {filteredSelectAccounts.map((a) => {
                const inactive = a.is_active === false;
                return (
                  <option key={a.id} value={a.id} disabled={inactive}>
                    [{a.account_number}] {a.owner_name} ({a.owner_type}) — Saldo:{' '}
                    {formatRupiah(Number(a.balance))}
                    {inactive ? ' [Nonaktif]' : ''}
                  </option>
                );
              })}
            </select>

            <FormFieldFeedback id="trx-account-error" error={trxErrors.account_id} />

            {selectedAccount && (
              <div className="rounded-2xl bg-slate-50 border border-slate-200/80 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-slate-900 break-words">
                    {selectedAccount.owner_name}
                  </p>
                  <p className="text-[11px] text-slate-500 font-mono">
                    {selectedAccount.account_number} • {selectedAccount.owner_type}
                  </p>
                </div>
                <div className="text-left sm:text-right shrink-0">
                  <p className="text-[10px] font-semibold uppercase text-slate-400">
                    Saldo Tersedia
                  </p>
                  <p className="text-sm font-black text-emerald-700 tabular-nums">
                    {formatRupiah(Number(selectedAccount.balance))}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Jenis Transaksi & Nominal */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="min-w-0">
              <label
                htmlFor="trx-type"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Jenis Transaksi <span className="text-rose-600">*</span>
              </label>
              <select
                id="trx-type"
                disabled={submitting}
                value={trxForm.transaction_type}
                onChange={(e) => {
                  const nextType = e.target.value === 'TARIK' ? 'TARIK' : 'SETOR';
                  setTrxForm({ ...trxForm, transaction_type: nextType });
                  if (trxErrors.amount) {
                    setTrxErrors((prev) => ({ ...prev, amount: undefined }));
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              >
                <option value="SETOR">SETOR TABUNGAN (Simpanan)</option>
                <option value="TARIK">TARIK TABUNGAN (Penarikan Tunai)</option>
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="trx-amount"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Nominal Transaksi (Rp) <span className="text-rose-600">*</span>
              </label>
              <input
                id="trx-amount"
                type="number"
                inputMode="numeric"
                min={1000}
                max={MAX_TRANSACTION_AMOUNT}
                step={1000}
                required
                disabled={submitting}
                aria-invalid={Boolean(trxErrors.amount) || undefined}
                aria-describedby="trx-amount-feedback"
                value={trxForm.amount}
                onChange={(e) => {
                  setTrxForm({ ...trxForm, amount: e.target.value });
                  if (trxErrors.amount) {
                    setTrxErrors((prev) => ({ ...prev, amount: undefined }));
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              />
              <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                {formatRupiah(Number(trxForm.amount) || 0)}
                {trxForm.transaction_type === 'TARIK' ? ' (sebelum dikurangi fee)' : ''}
              </p>
              <FormFieldFeedback
                id="trx-amount-feedback"
                error={
                  trxErrors.amount ||
                  (trxForm.amount.trim() !== '' && parsedTrxAmount === null
                    ? 'Minimal Rp 1.000 dan harus kelipatan Rp 1.000.'
                    : selectedAccount &&
                        trxForm.transaction_type === 'TARIK' &&
                        parsedTrxAmount !== null &&
                        parsedTrxAmount > Number(selectedAccount.balance)
                      ? `Saldo rekening tidak mencukupi (${formatRupiah(Number(selectedAccount.balance))}).`
                      : null)
                }
                hint="Minimal Rp 1.000 & kelipatan Rp 1.000"
              />
            </div>
          </div>

          {/* Pilihan Nominal Cepat */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-slate-500">Pilih Nominal Cepat</p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_NOMINALS.map((nominal) => {
                const isSelected = parsedTrxAmount === nominal;
                const exceedsBalance =
                  trxForm.transaction_type === 'TARIK' &&
                  Boolean(selectedAccount) &&
                  nominal > Number(selectedAccount?.balance || 0);
                return (
                  <button
                    key={nominal}
                    type="button"
                    disabled={submitting || exceedsBalance}
                    onClick={() => {
                      setTrxForm((prev) => ({ ...prev, amount: String(nominal) }));
                      if (trxErrors.amount) {
                        setTrxErrors((prev) => ({ ...prev, amount: undefined }));
                      }
                    }}
                    className={`min-h-[34px] px-2.5 py-1 rounded-xl text-[11px] font-semibold tabular-nums border transition ${
                      isSelected
                        ? 'bg-emerald-700 border-emerald-700 text-white shadow-xs'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40'
                    }`}
                  >
                    {formatRupiah(nominal)}
                  </button>
                );
              })}
              {trxForm.transaction_type === 'TARIK' &&
                selectedAccount &&
                maxWithdrawableAmount >= 1000 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setTrxForm((prev) => ({ ...prev, amount: String(maxWithdrawableAmount) }));
                      if (trxErrors.amount) {
                        setTrxErrors((prev) => ({ ...prev, amount: undefined }));
                      }
                    }}
                    className="min-h-[34px] px-2.5 py-1 rounded-xl text-[11px] font-semibold border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 transition"
                  >
                    Tarik Maksimal ({formatRupiah(maxWithdrawableAmount)})
                  </button>
                )}
            </div>
          </div>

          {/* Catatan */}
          <div className="min-w-0">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="trx-notes" className="block text-xs font-semibold text-slate-700">
                Catatan / Keterangan (Opsional)
              </label>
              <span className="text-[10px] text-slate-400 tabular-nums">
                {trxForm.notes.length}/{MAX_NOTES_LENGTH}
              </span>
            </div>
            <input
              id="trx-notes"
              type="text"
              maxLength={MAX_NOTES_LENGTH}
              disabled={submitting}
              aria-invalid={Boolean(trxErrors.notes) || undefined}
              aria-describedby={trxErrors.notes ? 'trx-notes-error' : undefined}
              placeholder="Contoh: Keperluan bayar buku, biaya praktikum, dll"
              value={trxForm.notes}
              onChange={(e) => {
                setTrxForm({ ...trxForm, notes: e.target.value });
                if (trxErrors.notes) {
                  setTrxErrors((prev) => ({ ...prev, notes: undefined }));
                }
              }}
              className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
            />
            <FormFieldFeedback id="trx-notes-error" error={trxErrors.notes} />
          </div>

          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="w-full min-h-[44px] bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white font-semibold py-3 px-4 rounded-2xl text-xs transition flex items-center justify-center gap-2 shadow-sm"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Memproses Transaksi...
              </>
            ) : trxForm.transaction_type === 'TARIK' ? (
              <>
                <ArrowDownRight className="w-4 h-4 text-amber-400" /> Proses Penarikan Tunai
              </>
            ) : (
              <>
                <ArrowUpRight className="w-4 h-4 text-emerald-400" /> Proses Setor Tabungan
              </>
            )}
          </button>
        </form>
      </div>

      {/* Kolom Kanan: Rincian Fee, Kuitansi Terakhir & Riwayat Transaksi */}
      <div className="lg:col-span-5 space-y-4 min-w-0">
        {trxForm.transaction_type === 'TARIK' && realTimeFeeCalc && (
          <div className="rounded-3xl border border-amber-200 bg-amber-50/70 p-5 sm:p-6 space-y-4 min-w-0">
            <div className="flex items-center gap-2 text-amber-900">
              <Calculator className="w-4 h-4 text-amber-700 shrink-0" />
              <h3 className="text-xs font-bold uppercase tracking-wider">
                Rincian Fee Penarikan Otomatis
              </h3>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap justify-between gap-2 py-1 border-b border-amber-200/70 text-slate-600">
                <span>Nominal Penarikan Saldo:</span>
                <strong className="text-slate-900 tabular-nums">
                  {formatRupiah(realTimeFeeCalc.amount)}
                </strong>
              </div>

              <div className="flex flex-wrap justify-between items-center gap-2 py-1 border-b border-amber-200/70 text-slate-600">
                <span>Tarif Fee Dikenakan:</span>
                <span className="font-bold text-amber-800 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-lg text-[11px] break-words">
                  {realTimeFeeCalc.feePercentage}% ({realTimeFeeCalc.matchedTier?.label || '-'})
                </span>
              </div>

              <div className="flex flex-wrap justify-between items-start gap-2 py-1 border-b border-amber-200/70 text-rose-700">
                <span>Potongan Fee Transaksi:</span>
                <div className="text-right">
                  <strong className="text-rose-700 block tabular-nums">
                    - {formatRupiah(realTimeFeeCalc.feeAmount)}
                  </strong>
                  {realTimeFeeCalc.rawFeeAmount !== realTimeFeeCalc.feeAmount && (
                    <span className="text-[10px] text-amber-800 block tabular-nums">
                      (Dibulatkan dari {formatRupiah(realTimeFeeCalc.rawFeeAmount)})
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-2">
                <p className="text-[11px] font-semibold text-slate-500 uppercase">
                  Nominal Uang Yang Diterima Pemilik:
                </p>
                <p className="text-xl sm:text-2xl font-black text-emerald-700 mt-0.5 tabular-nums break-words">
                  {formatRupiah(realTimeFeeCalc.netAmount)}
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-white/80 border border-amber-200 p-3 text-[11px] text-amber-900 leading-relaxed space-y-1">
              <p>
                <strong>Ketentuan Fee:</strong> Nominal fee langsung mengurangi uang tunai yang
                diserahkan ke pemilik tabungan. Saldo rekening tetap berkurang sebesar nominal
                penarikan penuh (<strong className="tabular-nums">{formatRupiah(realTimeFeeCalc.amount)}</strong>).
              </p>
              <p className="text-amber-800">
                <strong>Aturan Pembulatan Fee:</strong> Ratusan &lt; 330 → 000 | 330–660 → 500 |
                &gt; 660 → 1.000.
              </p>
            </div>
          </div>
        )}

        {/* Bukti Transaksi Terakhir */}
        {lastReceipt && (
          <div className="rounded-3xl border border-emerald-200 bg-emerald-50/70 p-5 sm:p-6 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>Kuitansi Transaksi Terakhir</span>
              </span>
              <span className="text-[10px] font-mono text-emerald-700 bg-white px-2 py-0.5 rounded-md border border-emerald-200 break-all">
                {lastReceipt.referenceNumber}
              </span>
            </div>

            <div className="text-xs space-y-1.5 bg-white p-4 rounded-2xl border border-emerald-100">
              <p className="text-slate-600 break-words">
                Rekening:{' '}
                <strong className="text-slate-900">
                  {lastReceipt.accountNumber} ({lastReceipt.ownerName})
                </strong>
              </p>
              <p className="text-slate-600">
                Jenis:{' '}
                <strong className="text-slate-900">
                  {lastReceipt.type === 'TARIK' ? 'PENARIKAN TABUNGAN' : 'SETORAN TABUNGAN'}
                </strong>
              </p>
              <p className="text-slate-600">
                Nominal Transaksi:{' '}
                <strong className="text-slate-900 tabular-nums">
                  {formatRupiah(lastReceipt.amount)}
                </strong>
              </p>
              {lastReceipt.type === 'TARIK' && (
                <>
                  <p className="text-rose-600">
                    Fee Penarikan ({lastReceipt.feePercentage}%):{' '}
                    <strong className="tabular-nums">- {formatRupiah(lastReceipt.feeAmount)}</strong>
                  </p>
                  <p className="text-emerald-700 font-bold border-t border-slate-100 pt-1 tabular-nums">
                    Uang Diserahkan ke Nasabah: {formatRupiah(lastReceipt.netAmount)}
                  </p>
                </>
              )}
              <p className="text-slate-600 border-t border-slate-100 pt-1">
                Sisa Saldo Rekening:{' '}
                <strong className="text-emerald-700 tabular-nums">
                  {formatRupiah(lastReceipt.balanceAfter)}
                </strong>
              </p>
              {lastReceipt.notes && (
                <p className="text-[11px] text-slate-500 border-t border-slate-100 pt-1 break-words">
                  Catatan: {lastReceipt.notes}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() =>
                onOpenSlip({
                  referenceNumber: lastReceipt.referenceNumber,
                  accountNumber: lastReceipt.accountNumber,
                  ownerName: lastReceipt.ownerName,
                  ownerType: lastReceipt.ownerType,
                  transactionType: lastReceipt.type,
                  amount: lastReceipt.amount,
                  feePercentage: lastReceipt.feePercentage,
                  feeAmount: lastReceipt.feeAmount,
                  netAmount: lastReceipt.netAmount,
                  balanceAfter: lastReceipt.balanceAfter,
                  transactionDate: lastReceipt.transactionDate,
                  notes: lastReceipt.notes ?? null,
                })
              }
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-2 px-3 text-xs transition"
            >
              <Download className="w-3.5 h-3.5" /> Lihat &amp; Unduh Slip PNG
            </button>
          </div>
        )}

        {/* Daftar Riwayat & Kuitansi Transaksi */}
        <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-3.5 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ReceiptText className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Riwayat Transaksi ({filteredTransactions.length})</span>
            </h3>
            {canManage && pagedTransactions.length > 0 && (
              <label className="inline-flex items-center gap-1.5 min-h-[32px] text-[11px] font-semibold text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allVisibleTrxSelected}
                  onChange={toggleSelectAllTrx}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                Pilih Halaman Ini
              </label>
            )}
          </div>

          {/* Pencarian & Filter Jenis Transaksi */}
          {transactions.length > 0 && (
            <div className="space-y-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Cari transaksi berdasarkan nama, rekening, referensi, atau catatan"
                  placeholder="Cari nama, no. rekening, referensi, atau catatan..."
                  value={trxSearch}
                  onChange={(e) => {
                    setTrxSearch(e.target.value);
                    setTrxPage(1);
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-200 bg-white pl-8 pr-8 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                />
                {trxSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setTrxSearch('');
                      setTrxPage(1);
                    }}
                    aria-label="Hapus pencarian transaksi"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter jenis transaksi">
                {(
                  [
                    { key: 'ALL', label: 'Semua' },
                    { key: 'SETOR', label: 'Setor' },
                    { key: 'TARIK', label: 'Tarik' },
                  ] as const
                ).map((tab) => {
                  const active = trxTypeFilter === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setTrxTypeFilter(tab.key);
                        setTrxPage(1);
                      }}
                      className={`min-h-[32px] px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition inline-flex items-center gap-1.5 ${
                        active
                          ? 'bg-emerald-700 border-emerald-700 text-white shadow-xs'
                          : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                          active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {trxTypeCounts[tab.key]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Bulk Delete Bar */}
          {canManage && activeSelectedTrxIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs">
              <span className="font-semibold text-rose-800">
                {activeSelectedTrxIds.length} transaksi dipilih
              </span>
              <button
                type="button"
                disabled={submitting}
                onClick={() =>
                  openDeleteTrxModal(
                    pagedTransactions.filter((t) => activeSelectedTrxIdSet.has(t.id))
                  )
                }
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold px-3 py-1.5 text-[11px] transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus Terpilih ({activeSelectedTrxIds.length})
              </button>
            </div>
          )}

          {transactions.length === 0 ? (
            <EmptyState
              compact
              icon={<ReceiptText className="w-5 h-5" />}
              title="Belum Ada Transaksi Tabungan"
              description="Catat setoran atau penarikan pertama melalui formulir di samping."
            />
          ) : filteredTransactions.length === 0 ? (
            <NoSearchResultState
              compact
              query={trxSearch}
              title="Transaksi Tidak Ditemukan"
              description="Tidak ada transaksi yang cocok dengan kata kunci atau filter jenis yang dipilih."
              onReset={
                hasActiveTrxFilter
                  ? () => {
                      setTrxSearch('');
                      setTrxTypeFilter('ALL');
                      setTrxPage(1);
                    }
                  : undefined
              }
            />
          ) : (
            <>
              <div className="space-y-2.5">
                {pagedTransactions.map((trx) => {
                  const isSelected = activeSelectedTrxIdSet.has(trx.id);
                  const fallbackAcc = accountById.get(trx.account_id);
                  const ownerName =
                    trx.account?.owner_name || fallbackAcc?.owner_name || 'Nasabah';
                  const accountNumber =
                    trx.account?.account_number || fallbackAcc?.account_number || '-';
                  const isTarik = trx.transaction_type === 'TARIK';

                  return (
                    <div
                      key={trx.id}
                      className={`modular-card rounded-2xl p-3.5 space-y-2 text-xs transition min-w-0 ${
                        isSelected ? 'ring-2 ring-emerald-500/40 bg-emerald-50/30' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5 min-w-0">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          {canManage && (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleTrxSelect(trx.id)}
                              aria-label={`Pilih transaksi ${trx.reference_number}`}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                                  isTarik
                                    ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                    : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                }`}
                              >
                                {trx.transaction_type}
                              </span>
                              <span className="font-mono text-[10px] text-slate-500 break-all">
                                {trx.reference_number}
                              </span>
                            </div>
                            <p className="font-bold text-slate-900 mt-1 break-words">
                              {ownerName}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono break-all">
                              {accountNumber}
                            </p>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <p
                            className={`font-bold tabular-nums ${
                              isTarik ? 'text-amber-800' : 'text-emerald-700'
                            }`}
                          >
                            {isTarik ? '-' : '+'} {formatRupiah(Number(trx.amount))}
                          </p>
                          {isTarik && Number(trx.fee_amount || 0) > 0 && (
                            <p className="text-[10px] text-rose-600 tabular-nums">
                              Fee: -{formatRupiah(Number(trx.fee_amount || 0))}
                            </p>
                          )}
                          <p className="text-[10px] text-slate-500 tabular-nums">
                            Saldo: {formatRupiah(Number(trx.balance_after))}
                          </p>
                        </div>
                      </div>

                      {trx.notes && (
                        <p className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-2.5 py-1.5 break-words border border-slate-100">
                          {trx.notes}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                        <span className="text-[10px] text-slate-400">
                          {formatTrxDate(trx.transaction_date)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenSlip(buildSlipFromTransaction(trx))}
                            className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-2.5 py-1 text-[11px] font-semibold transition"
                            title="Lihat & Unduh Slip PNG"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Slip</span>
                          </button>
                          {canManage && (
                            <>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => openEditTrxModal(trx)}
                                aria-label={`Edit transaksi ${trx.reference_number}`}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-50 text-slate-700 p-1.5 transition"
                                title="Edit Transaksi"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => openDeleteTrxModal([trx])}
                                aria-label={`Hapus transaksi ${trx.reference_number}`}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 text-rose-700 p-1.5 transition"
                                title="Hapus Transaksi"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Pagination */}
              {totalTrxPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    Halaman <strong>{safeTrxPage}</strong> dari <strong>{totalTrxPages}</strong>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safeTrxPage <= 1}
                      onClick={() => setTrxPage((p) => Math.max(1, p - 1))}
                      aria-label="Halaman transaksi sebelumnya"
                      className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Sebelumnya</span>
                    </button>
                    <button
                      type="button"
                      disabled={safeTrxPage >= totalTrxPages}
                      onClick={() => setTrxPage((p) => Math.min(totalTrxPages, p + 1))}
                      aria-label="Halaman transaksi berikutnya"
                      className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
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

      {/* Modal Edit Transaksi */}
      {canManage && editingTrx && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-trx-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditTrxModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={editTrxModalRef}
            className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h3 id="edit-trx-modal-title" className="text-base font-bold text-slate-900">
                  Edit Transaksi Tabungan
                </h3>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 break-all">
                  {editingTrx.reference_number} •{' '}
                  {editingTrx.account?.owner_name ||
                    accountById.get(editingTrx.account_id)?.owner_name ||
                    'Nasabah'}
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeEditTrxModal}
                aria-label="Tutup modal edit transaksi"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 disabled:opacity-50 transition shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleEditTrxSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 sm:p-6 space-y-3.5 overflow-y-auto flex-1 min-h-0">
                <div>
                  <label
                    htmlFor="edit-trx-type"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Jenis Transaksi <span className="text-rose-600">*</span>
                  </label>
                  <select
                    id="edit-trx-type"
                    disabled={submitting}
                    value={editTrxForm.transaction_type}
                    onChange={(e) =>
                      setEditTrxForm({
                        ...editTrxForm,
                        transaction_type: e.target.value === 'TARIK' ? 'TARIK' : 'SETOR',
                      })
                    }
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  >
                    <option value="SETOR">SETOR TABUNGAN</option>
                    <option value="TARIK">TARIK TABUNGAN</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="edit-trx-amount"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nominal Transaksi (Rp) <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="edit-trx-amount"
                    type="number"
                    inputMode="numeric"
                    min={1000}
                    max={MAX_TRANSACTION_AMOUNT}
                    step={1000}
                    required
                    disabled={submitting}
                    aria-invalid={Boolean(editTrxErrors.amount) || undefined}
                    aria-describedby="edit-trx-amount-feedback"
                    value={editTrxForm.amount}
                    onChange={(e) => {
                      setEditTrxForm({ ...editTrxForm, amount: e.target.value });
                      if (editTrxErrors.amount) {
                        setEditTrxErrors((prev) => ({ ...prev, amount: undefined }));
                      }
                    }}
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                  <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
                    {formatRupiah(Number(editTrxForm.amount) || 0)}
                  </p>
                  <FormFieldFeedback
                    id="edit-trx-amount-feedback"
                    error={
                      editTrxErrors.amount ||
                      (editTrxForm.amount.trim() !== '' && parsedEditAmount === null
                        ? 'Minimal Rp 1.000 dan harus kelipatan Rp 1.000.'
                        : null)
                    }
                    hint="Minimal Rp 1.000 & kelipatan Rp 1.000"
                  />
                </div>

                {editFeeCalc && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] space-y-1 text-amber-900">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>Fee Penarikan ({editFeeCalc.feePercentage}%):</span>
                      <strong className="text-rose-700 tabular-nums">
                        - {formatRupiah(editFeeCalc.feeAmount)}
                      </strong>
                    </div>
                    <div className="flex flex-wrap justify-between gap-2">
                      <span>Uang Diterima Nasabah:</span>
                      <strong className="text-emerald-700 tabular-nums">
                        {formatRupiah(editFeeCalc.netAmount)}
                      </strong>
                    </div>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label
                      htmlFor="edit-trx-notes"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Catatan / Keterangan
                    </label>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {editTrxForm.notes.length}/{MAX_NOTES_LENGTH}
                    </span>
                  </div>
                  <input
                    id="edit-trx-notes"
                    type="text"
                    maxLength={MAX_NOTES_LENGTH}
                    disabled={submitting}
                    aria-invalid={Boolean(editTrxErrors.notes) || undefined}
                    aria-describedby={editTrxErrors.notes ? 'edit-trx-notes-error' : undefined}
                    value={editTrxForm.notes}
                    onChange={(e) => {
                      setEditTrxForm({ ...editTrxForm, notes: e.target.value });
                      if (editTrxErrors.notes) {
                        setEditTrxErrors((prev) => ({ ...prev, notes: undefined }));
                      }
                    }}
                    placeholder="Catatan transaksi (opsional)"
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                  <FormFieldFeedback id="edit-trx-notes-error" error={editTrxErrors.notes} />
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  onClick={closeEditTrxModal}
                  disabled={submitting}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Transaksi */}
      {canManage && deleteTrxTargets && deleteTrxTargets.length > 0 && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-trx-modal-title"
          aria-describedby="delete-trx-modal-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteTrxModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={deleteTrxModalRef}
            className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="rounded-2xl bg-rose-100 p-2.5 text-rose-700 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 id="delete-trx-modal-title" className="text-base font-bold text-slate-900">
                    {deleteTrxTargets.length === 1
                      ? 'Hapus Transaksi Tabungan?'
                      : `Hapus ${deleteTrxTargets.length} Transaksi Tabungan?`}
                  </h3>
                  <p
                    id="delete-trx-modal-desc"
                    className="text-xs text-slate-600 mt-1 leading-relaxed"
                  >
                    Saldo rekening terkait akan dihitung ulang secara otomatis. Tindakan ini tidak
                    dapat dibatalkan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeDeleteTrxModal}
                aria-label="Tutup modal konfirmasi hapus transaksi"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pb-4 sm:px-6 overflow-y-auto flex-1 min-h-0">
              <div className="rounded-2xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/70 max-h-52 overflow-y-auto">
                {deleteTrxTargets.map((item) => {
                  const fallbackAcc = accountById.get(item.account_id);
                  const ownerName =
                    item.account?.owner_name || fallbackAcc?.owner_name || 'Nasabah';
                  const isTarik = item.transaction_type === 'TARIK';
                  return (
                    <div
                      key={item.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 break-words">{ownerName}</p>
                        <p className="text-[10px] font-mono text-slate-500 break-all">
                          {item.reference_number} • {item.transaction_type}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-bold tabular-nums shrink-0 ${
                          isTarik ? 'text-amber-800' : 'text-emerald-700'
                        }`}
                      >
                        {isTarik ? '-' : '+'} {formatRupiah(Number(item.amount) || 0)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={closeDeleteTrxModal}
                disabled={submitting}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                aria-busy={submitting || undefined}
                onClick={handleConfirmDeleteTrx}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {submitting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const ACCOUNT_PAGE_SIZE = 10;
const MAX_DEPOSIT = 999_999_999_999;
const VALID_OWNER_TYPES: OwnerType[] = ['SISWA', 'GURU', 'TU', 'UMUM'];

type OwnerTypeFilter = 'ALL' | OwnerType;

const OWNER_TYPE_LABELS: Record<OwnerTypeFilter, string> = {
  ALL: 'Semua',
  SISWA: 'Siswa',
  GURU: 'Guru',
  TU: 'TU',
  UMUM: 'Umum',
};

const OWNER_TYPE_BADGE_STYLES: Record<string, string> = {
  SISWA: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  GURU: 'bg-sky-50 text-sky-700 border-sky-200/80',
  TU: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  UMUM: 'bg-amber-50 text-amber-700 border-amber-200/80',
};

function toOwnerType(value: string): OwnerType {
  return VALID_OWNER_TYPES.includes(value as OwnerType) ? (value as OwnerType) : 'UMUM';
}

function parseInitialDeposit(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num < 0 || num > MAX_DEPOSIT) return null;
  if (num > 0 && (num < 1000 || num % 1000 !== 0)) return null;
  return num;
}

interface BukaRekeningSectionProps {
  canManage: boolean;
  accounts: SavingsAccountRow[];
  students: StudentCandidate[];
  teachers: GtkCandidate[];
  tuStaff: GtkCandidate[];
  publicUsers: PublicCandidate[];
  submitting: boolean;
  postTabungan: PostTabunganFn;
  showToast: (type: 'ok' | 'err', msg: string) => void;
}

interface EditAccountFormState {
  owner_name: string;
  owner_phone: string;
  owner_type: OwnerType;
}

const EMPTY_EDIT_ACCOUNT_FORM: EditAccountFormState = {
  owner_name: '',
  owner_phone: '',
  owner_type: 'SISWA',
};

export function BukaRekeningSection({
  canManage,
  accounts,
  students,
  teachers,
  tuStaff,
  publicUsers,
  submitting,
  postTabungan,
  showToast,
}: BukaRekeningSectionProps) {
  const [selectedCandidateId, setSelectedCandidateId] = useState('');
  const [candidateQuery, setCandidateQuery] = useState('');
  const [openAccForm, setOpenAccForm] = useState({
    owner_type: 'SISWA' as OwnerType,
    student_id: null as string | null,
    teacher_id: null as string | null,
    owner_name: '',
    owner_phone: '',
    initial_deposit: '50000',
  });
  const [openErrors, setOpenErrors] = useState<{
    owner_name?: string;
    initial_deposit?: string;
  }>({});

  const [accountSearch, setAccountSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState<OwnerTypeFilter>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [editingAccount, setEditingAccount] = useState<SavingsAccountRow | null>(null);
  const [editAccountForm, setEditAccountForm] = useState<EditAccountFormState>(
    EMPTY_EDIT_ACCOUNT_FORM
  );
  const [editErrors, setEditErrors] = useState<{ owner_name?: string }>({});
  const [deleteAccountTargets, setDeleteAccountTargets] = useState<SavingsAccountRow[] | null>(
    null
  );

  const editAccountModalRef = useRef<HTMLDivElement>(null);
  const deleteAccountModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(editAccountModalRef, Boolean(canManage && editingAccount));
  useFocusTrap(
    deleteAccountModalRef,
    Boolean(canManage && deleteAccountTargets && deleteAccountTargets.length > 0)
  );

  const closeEditAccountModal = useCallback(() => {
    if (submitting) return;
    setEditingAccount(null);
    setEditAccountForm(EMPTY_EDIT_ACCOUNT_FORM);
    setEditErrors({});
  }, [submitting]);

  const closeDeleteAccountModal = useCallback(() => {
    if (submitting) return;
    setDeleteAccountTargets(null);
  }, [submitting]);

  useEffect(() => {
    if (!canManage) return;
    if (!editingAccount && (!deleteAccountTargets || deleteAccountTargets.length === 0)) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submitting) return;
      if (deleteAccountTargets && deleteAccountTargets.length > 0) {
        setDeleteAccountTargets(null);
      } else if (editingAccount) {
        setEditingAccount(null);
        setEditAccountForm(EMPTY_EDIT_ACCOUNT_FORM);
        setEditErrors({});
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canManage, editingAccount, deleteAccountTargets, submitting]);

  // Peta rekening eksisting per student_id / teacher_id untuk mencegah duplikasi tak sengaja
  const existingByStudentId = useMemo(() => {
    const map = new Map<string, SavingsAccountRow>();
    for (const acc of accounts) {
      if (acc.student_id) map.set(acc.student_id, acc);
    }
    return map;
  }, [accounts]);

  const existingByTeacherId = useMemo(() => {
    const map = new Map<string, SavingsAccountRow>();
    for (const acc of accounts) {
      if (acc.teacher_id) map.set(acc.teacher_id, acc);
    }
    return map;
  }, [accounts]);

  const filteredCandidates = useMemo(() => {
    const q = candidateQuery.trim().toLowerCase();
    if (openAccForm.owner_type === 'SISWA') {
      return !q
        ? students
        : students.filter(
            (s) =>
              s.full_name.toLowerCase().includes(q) ||
              (s.nis || '').toLowerCase().includes(q) ||
              (s.nisn || '').toLowerCase().includes(q)
          );
    }
    if (openAccForm.owner_type === 'GURU') {
      return !q
        ? teachers
        : teachers.filter(
            (g) =>
              g.full_name.toLowerCase().includes(q) || (g.nip || '').toLowerCase().includes(q)
          );
    }
    if (openAccForm.owner_type === 'TU') {
      return !q
        ? tuStaff
        : tuStaff.filter(
            (t) =>
              t.full_name.toLowerCase().includes(q) || (t.nip || '').toLowerCase().includes(q)
          );
    }
    return !q
      ? publicUsers
      : publicUsers.filter((u) => u.label.toLowerCase().includes(q));
  }, [candidateQuery, openAccForm.owner_type, students, teachers, tuStaff, publicUsers]);

  const ownerTypeCounts = useMemo(() => {
    const counts: Record<OwnerTypeFilter, number> = {
      ALL: accounts.length,
      SISWA: 0,
      GURU: 0,
      TU: 0,
      UMUM: 0,
    };
    for (const a of accounts) {
      const t = toOwnerType(a.owner_type);
      counts[t] += 1;
    }
    return counts;
  }, [accounts]);

  const filteredAccounts = useMemo(() => {
    const q = accountSearch.trim().toLowerCase();
    return accounts.filter((a) => {
      if (ownerFilter !== 'ALL' && toOwnerType(a.owner_type) !== ownerFilter) return false;
      if (!q) return true;
      return (
        a.owner_name.toLowerCase().includes(q) ||
        a.account_number.toLowerCase().includes(q) ||
        (a.owner_phone || '').toLowerCase().includes(q)
      );
    });
  }, [accounts, accountSearch, ownerFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredAccounts.length / ACCOUNT_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedAccounts = useMemo(() => {
    const start = (safePage - 1) * ACCOUNT_PAGE_SIZE;
    return filteredAccounts.slice(start, start + ACCOUNT_PAGE_SIZE);
  }, [filteredAccounts, safePage]);

  const visibleAccountIdSet = useMemo(
    () => new Set(pagedAccounts.map((a) => a.id)),
    [pagedAccounts]
  );

  const activeSelectedAccountIds = useMemo(
    () => (canManage ? selectedAccountIds.filter((id) => visibleAccountIdSet.has(id)) : []),
    [canManage, selectedAccountIds, visibleAccountIdSet]
  );

  const activeSelectedAccountIdSet = useMemo(
    () => new Set(activeSelectedAccountIds),
    [activeSelectedAccountIds]
  );

  const allVisibleAccountsSelected =
    pagedAccounts.length > 0 && activeSelectedAccountIds.length === pagedAccounts.length;

  const hasActiveFilter = Boolean(accountSearch.trim()) || ownerFilter !== 'ALL';

  function toggleAccountSelect(id: string) {
    if (!canManage) return;
    setSelectedAccountIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllAccounts() {
    if (!canManage) return;
    if (allVisibleAccountsSelected) {
      setSelectedAccountIds((prev) => prev.filter((id) => !visibleAccountIdSet.has(id)));
    } else {
      const visibleIds = pagedAccounts.map((a) => a.id);
      setSelectedAccountIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  }

  function openEditAccountModal(account: SavingsAccountRow) {
    if (!canManage) {
      showToast('err', 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengedit rekening.');
      return;
    }
    setDeleteAccountTargets(null);
    setEditErrors({});
    setEditingAccount(account);
    setEditAccountForm({
      owner_name: account.owner_name,
      owner_phone: account.owner_phone || '',
      owner_type: toOwnerType(account.owner_type),
    });
  }

  function openDeleteAccountModal(targets: SavingsAccountRow[]) {
    if (!canManage) {
      showToast('err', 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk menghapus rekening.');
      return;
    }
    if (targets.length === 0) return;
    setEditingAccount(null);
    setDeleteAccountTargets(targets);
  }

  async function handleOpenAccountSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    if (!canManage) {
      showToast('err', 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk membuka rekening.');
      return;
    }

    const errors: { owner_name?: string; initial_deposit?: string } = {};
    const trimmedName = openAccForm.owner_name.trim();
    if (trimmedName.length < 2) {
      errors.owner_name = 'Pilih atau masukkan nama pemilik rekening minimal 2 karakter.';
    } else if (trimmedName.length > 120) {
      errors.owner_name = 'Nama pemilik rekening maksimal 120 karakter.';
    }

    const parsedDeposit = parseInitialDeposit(openAccForm.initial_deposit);
    if (parsedDeposit === null) {
      errors.initial_deposit =
        'Setoran awal harus Rp 0 atau minimal Rp 1.000 dengan kelipatan Rp 1.000.';
    }

    setOpenErrors(errors);
    if (errors.owner_name || errors.initial_deposit || parsedDeposit === null) {
      showToast('err', errors.owner_name || errors.initial_deposit || 'Periksa isian formulir.');
      return;
    }

    const res = await postTabungan(
      {
        action: 'OPEN_ACCOUNT',
        owner_type: openAccForm.owner_type,
        student_id: openAccForm.student_id,
        teacher_id: openAccForm.teacher_id,
        owner_name: trimmedName,
        owner_phone: openAccForm.owner_phone.trim() || null,
        initial_deposit: parsedDeposit,
      },
      'Buku tabungan baru berhasil dibuka.'
    );
    if (res) {
      setSelectedCandidateId('');
      setCandidateQuery('');
      setOpenAccForm((prev) => ({
        ...prev,
        student_id: null,
        teacher_id: null,
        owner_name: '',
        owner_phone: '',
      }));
      setOpenErrors({});
    }
  }

  async function handleEditAccountSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || !editingAccount) return;
    if (!canManage) {
      showToast('err', 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengubah rekening.');
      return;
    }

    const trimmedName = editAccountForm.owner_name.trim();
    if (trimmedName.length < 2) {
      setEditErrors({ owner_name: 'Nama pemilik rekening minimal 2 karakter.' });
      showToast('err', 'Nama pemilik rekening minimal 2 karakter.');
      return;
    }
    if (trimmedName.length > 120) {
      setEditErrors({ owner_name: 'Nama pemilik rekening maksimal 120 karakter.' });
      showToast('err', 'Nama pemilik rekening maksimal 120 karakter.');
      return;
    }

    const res = await postTabungan(
      {
        action: 'UPDATE_ACCOUNT',
        id: editingAccount.id,
        owner_name: trimmedName,
        owner_phone: editAccountForm.owner_phone.trim() || null,
        owner_type: editAccountForm.owner_type,
      },
      'Data rekening tabungan berhasil diperbarui.'
    );
    if (res) {
      setEditingAccount(null);
      setEditAccountForm(EMPTY_EDIT_ACCOUNT_FORM);
      setEditErrors({});
    }
  }

  async function handleConfirmDeleteAccounts() {
    if (submitting || !deleteAccountTargets || deleteAccountTargets.length === 0) return;
    if (!canManage) {
      showToast('err', 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk menghapus rekening.');
      return;
    }

    const idsToDelete = deleteAccountTargets.map((a) => a.id);
    const res = await postTabungan(
      {
        action: 'DELETE_ACCOUNTS',
        ids: idsToDelete,
      },
      idsToDelete.length > 1
        ? `${idsToDelete.length} rekening tabungan berhasil dihapus.`
        : 'Rekening tabungan berhasil dihapus.'
    );
    if (res) {
      const removed = new Set(idsToDelete);
      setSelectedAccountIds((prev) => prev.filter((id) => !removed.has(id)));
      setDeleteAccountTargets(null);
    }
  }

  if (!canManage) return null;

  const existingDuplicateAccount = openAccForm.student_id
    ? existingByStudentId.get(openAccForm.student_id) || null
    : openAccForm.teacher_id
    ? existingByTeacherId.get(openAccForm.teacher_id) || null
    : null;

  const depositPreview = parseInitialDeposit(openAccForm.initial_deposit);
  const deleteTargetsHaveBalance = Boolean(
    deleteAccountTargets?.some((a) => Number(a.balance || 0) > 0)
  );
  const totalDeleteBalance = (deleteAccountTargets || []).reduce(
    (sum, a) => sum + Number(a.balance || 0),
    0
  );

  const totalCandidatesForType =
    openAccForm.owner_type === 'SISWA'
      ? students.length
      : openAccForm.owner_type === 'GURU'
      ? teachers.length
      : openAccForm.owner_type === 'TU'
      ? tuStaff.length
      : publicUsers.length;

  return (
    <div className="grid lg:grid-cols-12 gap-5 sm:gap-6 min-w-0">
      <div className="lg:col-span-5 glass-card rounded-3xl p-5 sm:p-6 space-y-4 h-fit min-w-0">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
            <User className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">Buka Buku Tabungan Digital</h2>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Daftarkan rekening tabungan baru untuk Siswa, Guru, Staf TU, atau Warga Umum.
            </p>
          </div>
        </div>

        <form onSubmit={handleOpenAccountSubmit} noValidate className="space-y-3.5">
          <div>
            <label
              htmlFor="open-owner-type"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Kategori Pemilik Rekening <span className="text-rose-600">*</span>
            </label>
            <select
              id="open-owner-type"
              disabled={submitting}
              value={openAccForm.owner_type}
              onChange={(e) => {
                const nextType = toOwnerType(e.target.value);
                setSelectedCandidateId('');
                setCandidateQuery('');
                setOpenErrors((p) => ({ ...p, owner_name: undefined }));
                setOpenAccForm({
                  ...openAccForm,
                  owner_type: nextType,
                  student_id: null,
                  teacher_id: null,
                  owner_name: '',
                  owner_phone: '',
                });
              }}
              className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
            >
              <option value="SISWA">Siswa Madrasah</option>
              <option value="GURU">Guru / Pendidik</option>
              <option value="TU">Tenaga Kependidikan (TU)</option>
              <option value="UMUM">Masyarakat Umum / Warga</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="open-candidate"
                className="block text-xs font-semibold text-slate-700"
              >
                Pilih Pemilik Rekening ({openAccForm.owner_type}){' '}
                <span className="text-rose-600">*</span>
              </label>
              <span className="text-[10px] text-slate-400 tabular-nums">
                {filteredCandidates.length} dari {totalCandidatesForType}
              </span>
            </div>

            {totalCandidatesForType > 8 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={candidateQuery}
                  onChange={(e) => setCandidateQuery(e.target.value)}
                  disabled={submitting}
                  placeholder="Filter cepat nama atau NIS/NIP..."
                  aria-label="Filter kandidat pemilik rekening"
                  className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
                {candidateQuery && (
                  <button
                    type="button"
                    onClick={() => setCandidateQuery('')}
                    aria-label="Hapus filter kandidat"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {openAccForm.owner_type === 'SISWA' && (
              <select
                id="open-candidate"
                required
                disabled={submitting}
                aria-invalid={Boolean(openErrors.owner_name) || undefined}
                value={selectedCandidateId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedCandidateId(id);
                  const s = students.find((item) => item.id === id);
                  setOpenAccForm({
                    ...openAccForm,
                    student_id: s ? s.id : null,
                    teacher_id: null,
                    owner_name: s ? s.full_name : '',
                    owner_phone: s?.phone || '',
                  });
                  if (openErrors.owner_name) setOpenErrors((p) => ({ ...p, owner_name: undefined }));
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              >
                <option value="">-- Pilih Siswa Aktif --</option>
                {(filteredCandidates as StudentCandidate[]).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name}{' '}
                    {s.nis ? `(NIS: ${s.nis})` : s.nisn ? `(NISN: ${s.nisn})` : ''}
                    {existingByStudentId.has(s.id) ? ' [Sudah Punya Rek.]' : ''}
                  </option>
                ))}
              </select>
            )}

            {openAccForm.owner_type === 'GURU' && (
              <select
                id="open-candidate"
                required
                disabled={submitting}
                aria-invalid={Boolean(openErrors.owner_name) || undefined}
                value={selectedCandidateId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedCandidateId(id);
                  const g = teachers.find((item) => item.id === id);
                  setOpenAccForm({
                    ...openAccForm,
                    student_id: null,
                    teacher_id: g ? g.id : null,
                    owner_name: g ? g.full_name : '',
                    owner_phone: g?.phone || '',
                  });
                  if (openErrors.owner_name) setOpenErrors((p) => ({ ...p, owner_name: undefined }));
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              >
                <option value="">-- Pilih Guru --</option>
                {(filteredCandidates as GtkCandidate[]).map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.full_name} {g.nip ? `(NIP: ${g.nip})` : ''}
                    {existingByTeacherId.has(g.id) ? ' [Sudah Punya Rek.]' : ''}
                  </option>
                ))}
              </select>
            )}

            {openAccForm.owner_type === 'TU' && (
              <select
                id="open-candidate"
                required
                disabled={submitting}
                aria-invalid={Boolean(openErrors.owner_name) || undefined}
                value={selectedCandidateId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedCandidateId(id);
                  const t = tuStaff.find((item) => item.id === id);
                  setOpenAccForm({
                    ...openAccForm,
                    student_id: null,
                    teacher_id: t ? t.id : null,
                    owner_name: t ? t.full_name : '',
                    owner_phone: t?.phone || '',
                  });
                  if (openErrors.owner_name) setOpenErrors((p) => ({ ...p, owner_name: undefined }));
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              >
                <option value="">-- Pilih Staf Tata Usaha --</option>
                {(filteredCandidates as GtkCandidate[]).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.full_name} {t.nip ? `(NIP: ${t.nip})` : ''}
                    {existingByTeacherId.has(t.id) ? ' [Sudah Punya Rek.]' : ''}
                  </option>
                ))}
              </select>
            )}

            {openAccForm.owner_type === 'UMUM' && (
              <div className="space-y-2">
                <select
                  id="open-candidate"
                  required={publicUsers.length > 0 && selectedCandidateId !== '__MANUAL__'}
                  disabled={submitting}
                  aria-invalid={Boolean(openErrors.owner_name) || undefined}
                  value={selectedCandidateId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedCandidateId(id);
                    if (id === '__MANUAL__') {
                      setOpenAccForm({
                        ...openAccForm,
                        student_id: null,
                        teacher_id: null,
                        owner_name: '',
                        owner_phone: '',
                      });
                      return;
                    }
                    const u = publicUsers.find((item) => item.id === id);
                    setOpenAccForm({
                      ...openAccForm,
                      student_id: null,
                      teacher_id: null,
                      owner_name: u ? u.full_name : '',
                      owner_phone: u?.phone || '',
                    });
                    if (openErrors.owner_name) setOpenErrors((p) => ({ ...p, owner_name: undefined }));
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                >
                  <option value="">-- Pilih Pengguna / Anggota Umum --</option>
                  {(filteredCandidates as PublicCandidate[]).map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.label}
                    </option>
                  ))}
                  <option value="__MANUAL__">+ Input Nama Masyarakat Umum Lainnya...</option>
                </select>

                {selectedCandidateId === '__MANUAL__' && (
                  <input
                    required
                    minLength={2}
                    maxLength={120}
                    disabled={submitting}
                    aria-invalid={Boolean(openErrors.owner_name) || undefined}
                    placeholder="Masukkan Nama Lengkap Masyarakat Umum"
                    aria-label="Nama lengkap masyarakat umum"
                    value={openAccForm.owner_name}
                    onChange={(e) => {
                      setOpenAccForm({ ...openAccForm, owner_name: e.target.value });
                      if (openErrors.owner_name) {
                        setOpenErrors((p) => ({ ...p, owner_name: undefined }));
                      }
                    }}
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                )}
              </div>
            )}

            <FormFieldFeedback error={openErrors.owner_name} />

            {existingDuplicateAccount && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 leading-relaxed">
                Catatan: <strong>{existingDuplicateAccount.owner_name}</strong> sudah memiliki
                rekening aktif{' '}
                <strong className="font-mono">{existingDuplicateAccount.account_number}</strong>{' '}
                (saldo {formatRupiah(Number(existingDuplicateAccount.balance) || 0)}).
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="open-owner-phone"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Nomor HP / WhatsApp
              </label>
              <input
                id="open-owner-phone"
                type="tel"
                maxLength={30}
                disabled={submitting}
                placeholder="08xxxxxxxxxx"
                value={openAccForm.owner_phone}
                onChange={(e) =>
                  setOpenAccForm({ ...openAccForm, owner_phone: e.target.value })
                }
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              />
            </div>
            <div>
              <label
                htmlFor="open-initial-deposit"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Setoran Awal (Rp)
              </label>
              <input
                id="open-initial-deposit"
                type="number"
                inputMode="numeric"
                min={0}
                max={MAX_DEPOSIT}
                step={1000}
                disabled={submitting}
                aria-invalid={Boolean(openErrors.initial_deposit) || undefined}
                aria-describedby={
                  openErrors.initial_deposit ? 'open-deposit-error' : 'open-deposit-hint'
                }
                placeholder="0"
                value={openAccForm.initial_deposit}
                onChange={(e) => {
                  setOpenAccForm({ ...openAccForm, initial_deposit: e.target.value });
                  if (openErrors.initial_deposit) {
                    setOpenErrors((p) => ({ ...p, initial_deposit: undefined }));
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              />
              {openErrors.initial_deposit ? (
                <FormFieldFeedback id="open-deposit-error" error={openErrors.initial_deposit} />
              ) : (
                <p id="open-deposit-hint" className="text-[10px] text-slate-500 mt-1 tabular-nums">
                  Pratinjau:{' '}
                  <strong className="text-emerald-700">
                    {depositPreview !== null ? formatRupiah(depositPreview) : 'Kelipatan Rp 1.000'}
                  </strong>
                </p>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl text-xs transition shadow-sm"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {submitting ? 'Membuka Rekening...' : 'Buka Rekening Tabungan'}
          </button>
        </form>
      </div>

      <div className="lg:col-span-7 glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900">
              Daftar Rekening ({filteredAccounts.length})
            </h2>
            {hasActiveFilter && (
              <p className="text-[11px] text-slate-500 mt-0.5">
                Menampilkan {filteredAccounts.length} dari {accounts.length} rekening terdaftar
              </p>
            )}
          </div>
          <div className="relative w-full sm:w-64 shrink-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={accountSearch}
              onChange={(e) => {
                setAccountSearch(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Cari nama, no. rekening, HP..."
              aria-label="Cari rekening tabungan"
              className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
            {accountSearch && (
              <button
                type="button"
                onClick={() => {
                  setAccountSearch('');
                  setCurrentPage(1);
                }}
                aria-label="Hapus pencarian rekening"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {accounts.length > 0 && (
          <div
            role="group"
            aria-label="Filter kategori pemilik rekening"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(['ALL', 'SISWA', 'GURU', 'TU', 'UMUM'] as const).map((t) => {
              const active = ownerFilter === t;
              return (
                <button
                  key={t}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setOwnerFilter(t);
                    setCurrentPage(1);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                    active
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span>{OWNER_TYPE_LABELS[t]}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {ownerTypeCounts[t]}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {pagedAccounts.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-50/90 border border-slate-200/80 text-xs">
            <label className="inline-flex items-center gap-2.5 font-semibold text-slate-700 cursor-pointer select-none min-h-[32px]">
              <input
                type="checkbox"
                checked={allVisibleAccountsSelected}
                onChange={toggleSelectAllAccounts}
                className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>
                Pilih Halaman Ini{' '}
                {activeSelectedAccountIds.length > 0 && (
                  <span className="text-emerald-700 font-bold">
                    ({activeSelectedAccountIds.length} dipilih)
                  </span>
                )}
              </span>
            </label>
            {activeSelectedAccountIds.length > 0 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    setSelectedAccountIds((prev) =>
                      prev.filter((id) => !visibleAccountIdSet.has(id))
                    )
                  }
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 hover:bg-slate-200/70 disabled:opacity-50 transition"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    openDeleteAccountModal(
                      pagedAccounts.filter((a) => activeSelectedAccountIdSet.has(a.id))
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white font-semibold px-3 py-1.5 text-[11px] transition shadow-xs"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Hapus Terpilih ({activeSelectedAccountIds.length})
                </button>
              </div>
            )}
          </div>
        )}

        {filteredAccounts.length === 0 ? (
          accounts.length === 0 ? (
            <EmptyState
              compact
              icon={<User className="w-5 h-5" />}
              title="Belum Ada Rekening Tabungan"
              description="Daftarkan buku tabungan pertama untuk Siswa, Guru, Staf TU, atau Warga Umum melalui formulir di samping."
            />
          ) : (
            <NoSearchResultState
              compact
              query={accountSearch}
              title="Rekening Tidak Ditemukan"
              description="Tidak ada rekening yang cocok dengan kata kunci atau filter kategori saat ini."
              onReset={() => {
                setAccountSearch('');
                setOwnerFilter('ALL');
                setCurrentPage(1);
              }}
            />
          )
        ) : (
          <>
            <div className="space-y-2.5">
              {pagedAccounts.map((a) => {
                const isSelected = activeSelectedAccountIdSet.has(a.id);
                const badgeStyle =
                  OWNER_TYPE_BADGE_STYLES[a.owner_type] || OWNER_TYPE_BADGE_STYLES.UMUM;
                return (
                  <div
                    key={a.id}
                    className={`modular-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition min-w-0 ${
                      isSelected ? 'ring-2 ring-emerald-500/40 bg-emerald-50/30' : ''
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <label className="flex items-center justify-center p-1 -m-1 cursor-pointer shrink-0">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleAccountSelect(a.id)}
                          aria-label={`Pilih rekening ${a.account_number}`}
                          className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                      </label>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-bold text-slate-900 text-sm sm:text-xs break-words">
                            {a.owner_name}
                          </p>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${badgeStyle}`}
                          >
                            {a.owner_type}
                          </span>
                        </div>
                        <p className="text-slate-500 font-mono text-[11px] mt-0.5 break-all">
                          {a.account_number}
                          {a.owner_phone ? ` • ${a.owner_phone}` : ''}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                      <span className="font-mono font-bold text-emerald-700 text-sm tabular-nums">
                        {formatRupiah(Number(a.balance) || 0)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => openEditAccountModal(a)}
                          aria-label={`Edit rekening ${a.account_number}`}
                          className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-slate-200/80 sm:border-transparent text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 hover:border-emerald-200 disabled:opacity-50 transition"
                          title="Edit Rekening"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={submitting}
                          onClick={() => openDeleteAccountModal([a])}
                          aria-label={`Hapus rekening ${a.account_number}`}
                          className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-rose-200/80 sm:border-transparent text-rose-600 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 disabled:opacity-50 transition"
                          title="Hapus Rekening"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-xs">
                <p className="text-[11px] text-slate-500 tabular-nums">
                  Halaman <strong className="text-slate-700">{safePage}</strong> dari{' '}
                  <strong className="text-slate-700">{totalPages}</strong> (
                  {filteredAccounts.length} rekening)
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    aria-label="Halaman sebelumnya"
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Sebelumnya</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    aria-label="Halaman berikutnya"
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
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

      {/* Modal Edit Rekening */}
      {canManage && editingAccount && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-account-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditAccountModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={editAccountModalRef}
            className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h3 id="edit-account-modal-title" className="text-base font-bold text-slate-900">
                  Edit Rekening Tabungan
                </h3>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5 break-all">
                  {editingAccount.account_number}
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeEditAccountModal}
                aria-label="Tutup modal edit rekening"
                className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-700 disabled:opacity-50 transition shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleEditAccountSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 sm:p-6 space-y-3.5 overflow-y-auto flex-1 min-h-0">
                <div>
                  <label
                    htmlFor="edit-acc-owner-name"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nama Pemilik Rekening <span className="text-rose-600">*</span>
                  </label>
                  <input
                    id="edit-acc-owner-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    disabled={submitting}
                    aria-invalid={Boolean(editErrors.owner_name) || undefined}
                    aria-describedby={editErrors.owner_name ? 'edit-acc-name-error' : undefined}
                    value={editAccountForm.owner_name}
                    onChange={(e) => {
                      setEditAccountForm({ ...editAccountForm, owner_name: e.target.value });
                      if (editErrors.owner_name) setEditErrors({});
                    }}
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                  <FormFieldFeedback id="edit-acc-name-error" error={editErrors.owner_name} />
                </div>

                <div>
                  <label
                    htmlFor="edit-acc-owner-type"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Kategori Pemilik <span className="text-rose-600">*</span>
                  </label>
                  <select
                    id="edit-acc-owner-type"
                    disabled={submitting}
                    value={editAccountForm.owner_type}
                    onChange={(e) =>
                      setEditAccountForm({
                        ...editAccountForm,
                        owner_type: toOwnerType(e.target.value),
                      })
                    }
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  >
                    <option value="SISWA">Siswa Madrasah</option>
                    <option value="GURU">Guru / Pendidik</option>
                    <option value="TU">Tenaga Kependidikan (TU)</option>
                    <option value="UMUM">Masyarakat Umum / Warga</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="edit-acc-owner-phone"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nomor HP / WhatsApp
                  </label>
                  <input
                    id="edit-acc-owner-phone"
                    type="tel"
                    maxLength={30}
                    disabled={submitting}
                    placeholder="08xxxxxxxxxx"
                    value={editAccountForm.owner_phone}
                    onChange={(e) =>
                      setEditAccountForm({ ...editAccountForm, owner_phone: e.target.value })
                    }
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  onClick={closeEditAccountModal}
                  disabled={submitting}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Rekening */}
      {canManage && deleteAccountTargets && deleteAccountTargets.length > 0 && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-account-modal-title"
          aria-describedby="delete-account-modal-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteAccountModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={deleteAccountModalRef}
            className="w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-3xl bg-white shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="rounded-2xl bg-rose-100 p-2.5 text-rose-700 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="delete-account-modal-title"
                    className="text-base font-bold text-slate-900"
                  >
                    {deleteAccountTargets.length === 1
                      ? 'Hapus Rekening Tabungan?'
                      : `Hapus ${deleteAccountTargets.length} Rekening Tabungan?`}
                  </h3>
                  <p
                    id="delete-account-modal-desc"
                    className="text-xs text-slate-600 mt-1 leading-relaxed"
                  >
                    Seluruh data rekening beserta riwayat transaksi setor/tariknya akan dihapus
                    permanen dan tidak dapat dibatalkan.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeDeleteAccountModal}
                aria-label="Tutup modal konfirmasi hapus rekening"
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pb-4 sm:px-6 space-y-2.5 overflow-y-auto flex-1 min-h-0">
              {deleteTargetsHaveBalance && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-800 leading-relaxed">
                  Perhatian: Terdapat rekening yang masih memiliki saldo aktif sebesar total{' '}
                  <strong className="font-mono">{formatRupiah(totalDeleteBalance)}</strong>.
                  Pastikan saldo telah ditarik atau dikembalikan sebelum menghapus.
                </div>
              )}

              <div className="rounded-2xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/70 max-h-48 overflow-y-auto">
                {deleteAccountTargets.map((item) => (
                  <div
                    key={item.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 break-words">{item.owner_name}</p>
                      <p className="text-[10px] font-mono text-slate-500">
                        {item.account_number} • {item.owner_type}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-slate-700 tabular-nums shrink-0">
                      {formatRupiah(Number(item.balance) || 0)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={closeDeleteAccountModal}
                disabled={submitting}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 text-xs font-semibold transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                aria-busy={submitting || undefined}
                onClick={handleConfirmDeleteAccounts}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {submitting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
