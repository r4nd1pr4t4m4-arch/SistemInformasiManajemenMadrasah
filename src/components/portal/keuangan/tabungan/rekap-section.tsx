'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  History,
  Search,
  Users,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { EmptyState, NoSearchResultState } from '@/components/ui/state-views';
import type { SavingsSlipData } from '@/lib/cards/savings-slip-png';
import type { OwnerType, SavingsAccountRow, SavingsTransactionRow } from './types';

interface RekapSectionProps {
  accounts: SavingsAccountRow[];
  transactions: SavingsTransactionRow[];
  onOpenSlip: (slip: SavingsSlipData) => void;
}

type TrxTypeFilter = 'ALL' | 'SETOR' | 'TARIK';
type OwnerTypeFilter = 'ALL' | OwnerType;

const TRX_PAGE_SIZE = 10;
const ACC_PAGE_SIZE = 9;
const VALID_OWNER_FILTERS: readonly OwnerTypeFilter[] = ['ALL', 'SISWA', 'GURU', 'TU', 'UMUM'];

const OWNER_TYPE_BADGE_STYLES: Record<string, string> = {
  SISWA: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  GURU: 'bg-sky-50 text-sky-700 border-sky-200/80',
  TU: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  UMUM: 'bg-amber-50 text-amber-700 border-amber-200/80',
};

function toTrxTypeFilter(value: string): TrxTypeFilter {
  if (value === 'SETOR' || value === 'TARIK') return value;
  return 'ALL';
}

function toOwnerTypeFilter(value: string): OwnerTypeFilter {
  return VALID_OWNER_FILTERS.includes(value as OwnerTypeFilter)
    ? (value as OwnerTypeFilter)
    : 'ALL';
}

function formatRekapDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
}

export function RekapSection({ accounts, transactions, onOpenSlip }: RekapSectionProps) {
  const [trxSearch, setTrxSearch] = useState('');
  const [trxTypeFilter, setTrxTypeFilter] = useState<TrxTypeFilter>('ALL');
  const [trxPage, setTrxPage] = useState(1);
  const [accSearch, setAccSearch] = useState('');
  const [accOwnerFilter, setAccOwnerFilter] = useState<OwnerTypeFilter>('ALL');
  const [accPage, setAccPage] = useState(1);

  const trxSectionRef = useRef<HTMLDivElement>(null);

  const accountById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a])),
    [accounts]
  );

  const resolveAccountInfo = useCallback(
    (t: SavingsTransactionRow) => {
      const fallback = accountById.get(t.account_id);
      return {
        ownerName: t.account?.owner_name || fallback?.owner_name || 'Nasabah',
        accountNumber: t.account?.account_number || fallback?.account_number || '-',
        ownerType: t.account?.owner_type || fallback?.owner_type || 'UMUM',
      };
    },
    [accountById]
  );

  const buildSlipFromTransaction = useCallback(
    (t: SavingsTransactionRow): SavingsSlipData => {
      const info = resolveAccountInfo(t);
      const amount = Number(t.amount) || 0;
      return {
        referenceNumber: t.reference_number,
        accountNumber: info.accountNumber,
        ownerName: info.ownerName,
        ownerType: info.ownerType,
        transactionType: t.transaction_type,
        amount,
        feePercentage: Number(t.fee_percentage) || 0,
        feeAmount: Number(t.fee_amount) || 0,
        netAmount: Number(t.net_amount ?? amount),
        balanceAfter: Number(t.balance_after) || 0,
        transactionDate: t.transaction_date,
        notes: t.notes ?? null,
      };
    },
    [resolveAccountInfo]
  );

  const filteredTransactions = useMemo(() => {
    const q = trxSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (trxTypeFilter !== 'ALL' && t.transaction_type !== trxTypeFilter) return false;
      if (!q) return true;
      const info = resolveAccountInfo(t);
      return (
        t.reference_number.toLowerCase().includes(q) ||
        info.ownerName.toLowerCase().includes(q) ||
        info.accountNumber.toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q)
      );
    });
  }, [transactions, trxTypeFilter, trxSearch, resolveAccountInfo]);

  const filteredTrxSummary = useMemo(() => {
    let totalSetor = 0;
    let totalTarik = 0;
    let totalFee = 0;
    for (const t of filteredTransactions) {
      const amt = Number(t.amount) || 0;
      if (t.transaction_type === 'TARIK') {
        totalTarik += amt;
        totalFee += Number(t.fee_amount) || 0;
      } else {
        totalSetor += amt;
      }
    }
    return { totalSetor, totalTarik, totalFee };
  }, [filteredTransactions]);

  const totalTrxPages = Math.max(1, Math.ceil(filteredTransactions.length / TRX_PAGE_SIZE));
  const currentTrxPage = Math.min(trxPage, totalTrxPages);
  const trxPageStart = (currentTrxPage - 1) * TRX_PAGE_SIZE;
  const pagedTransactions = useMemo(
    () => filteredTransactions.slice(trxPageStart, trxPageStart + TRX_PAGE_SIZE),
    [filteredTransactions, trxPageStart]
  );

  const filteredAccounts = useMemo(() => {
    const q = accSearch.trim().toLowerCase();
    return accounts.filter((a) => {
      if (accOwnerFilter !== 'ALL' && a.owner_type !== accOwnerFilter) return false;
      if (!q) return true;
      return (
        a.owner_name.toLowerCase().includes(q) ||
        a.account_number.toLowerCase().includes(q) ||
        (a.owner_phone || '').toLowerCase().includes(q)
      );
    });
  }, [accounts, accOwnerFilter, accSearch]);

  const totalFilteredBalance = useMemo(
    () => filteredAccounts.reduce((sum, a) => sum + (Number(a.balance) || 0), 0),
    [filteredAccounts]
  );

  const totalAccPages = Math.max(1, Math.ceil(filteredAccounts.length / ACC_PAGE_SIZE));
  const currentAccPage = Math.min(accPage, totalAccPages);
  const accPageStart = (currentAccPage - 1) * ACC_PAGE_SIZE;
  const pagedAccounts = useMemo(
    () => filteredAccounts.slice(accPageStart, accPageStart + ACC_PAGE_SIZE),
    [filteredAccounts, accPageStart]
  );

  const hasActiveTrxFilter = Boolean(trxSearch.trim()) || trxTypeFilter !== 'ALL';
  const hasActiveAccFilter = Boolean(accSearch.trim()) || accOwnerFilter !== 'ALL';

  function handleInspectAccountTransactions(accountNumber: string) {
    setTrxSearch(accountNumber);
    setTrxTypeFilter('ALL');
    setTrxPage(1);
    trxSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div className="space-y-5 sm:space-y-6 min-w-0">
      {/* Rekapitulasi Riwayat Transaksi & Fee */}
      <div
        ref={trxSectionRef}
        className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0 scroll-mt-24"
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="break-words">
                Rekapitulasi Riwayat Transaksi &amp; Fee ({filteredTransactions.length})
              </span>
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Menampilkan hingga 100 transaksi tabungan terbaru beserta rincian fee penarikan.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto min-w-0">
            <select
              aria-label="Filter jenis transaksi"
              value={trxTypeFilter}
              onChange={(e) => {
                setTrxTypeFilter(toTrxTypeFilter(e.target.value));
                setTrxPage(1);
              }}
              className="w-full sm:w-40 min-w-0 min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            >
              <option value="ALL">Semua Transaksi</option>
              <option value="SETOR">Setor</option>
              <option value="TARIK">Tarik</option>
            </select>
            <div className="relative w-full sm:w-64 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={trxSearch}
                onChange={(e) => {
                  setTrxSearch(e.target.value);
                  setTrxPage(1);
                }}
                placeholder="Cari ref, nama, rekening, catatan..."
                aria-label="Cari riwayat transaksi"
                className="w-full min-w-0 min-h-[38px] pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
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
          </div>
        </div>

        {/* Ringkasan Subtotal Hasil Filter */}
        {filteredTransactions.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-2xl bg-emerald-50/70 border border-emerald-200/70 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
              <span className="text-emerald-800 font-medium">Total Setoran</span>
              <strong className="text-emerald-900 font-bold tabular-nums">
                {formatRupiah(filteredTrxSummary.totalSetor)}
              </strong>
            </div>
            <div className="rounded-2xl bg-amber-50/70 border border-amber-200/70 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
              <span className="text-amber-800 font-medium">Total Penarikan</span>
              <strong className="text-amber-900 font-bold tabular-nums">
                {formatRupiah(filteredTrxSummary.totalTarik)}
              </strong>
            </div>
            <div className="rounded-2xl bg-rose-50/70 border border-rose-200/70 px-3.5 py-2.5 flex items-center justify-between gap-2 min-w-0">
              <span className="text-rose-800 font-medium">Total Fee Penarikan</span>
              <strong className="text-rose-900 font-bold tabular-nums">
                {formatRupiah(filteredTrxSummary.totalFee)}
              </strong>
            </div>
          </div>
        )}

        {transactions.length === 0 ? (
          <EmptyState
            compact
            icon={<History className="w-5 h-5" />}
            title="Belum Ada Riwayat Transaksi"
            description="Transaksi setoran dan penarikan tabungan yang tercatat akan muncul otomatis di sini."
          />
        ) : pagedTransactions.length === 0 ? (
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
            {/* Mobile Transaction Cards */}
            <div className="md:hidden space-y-2.5">
              {pagedTransactions.map((t) => {
                const info = resolveAccountInfo(t);
                const amount = Number(t.amount) || 0;
                const netAmount = Number(t.net_amount ?? amount);
                const feeAmount = Number(t.fee_amount) || 0;
                const isTarik = t.transaction_type === 'TARIK';

                return (
                  <div
                    key={t.id}
                    className="modular-card rounded-2xl p-3.5 space-y-2.5 text-xs min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-slate-900 break-words">{info.ownerName}</p>
                        <p className="text-[11px] text-slate-500 font-mono break-all">
                          {t.reference_number} • {info.accountNumber}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          isTarik
                            ? 'bg-amber-100 text-amber-800 border border-amber-200'
                            : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        }`}
                      >
                        {t.transaction_type}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 bg-slate-50 rounded-xl p-2.5 text-[11px] tabular-nums">
                      <div className="min-w-0">
                        <span className="text-slate-400 block">Nominal</span>
                        <span className="font-bold text-slate-900 break-words">
                          {formatRupiah(amount)}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="text-slate-400 block">Diterima / Masuk</span>
                        <span className="font-bold text-emerald-700 break-words">
                          {formatRupiah(netAmount)}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="text-slate-400 block">Potongan Fee</span>
                        <span className="font-semibold text-rose-600 break-words">
                          {isTarik && feeAmount > 0
                            ? `- ${formatRupiah(feeAmount)} (${Number(t.fee_percentage) || 0}%)`
                            : '-'}
                        </span>
                      </div>
                      <div className="min-w-0">
                        <span className="text-slate-400 block">Saldo Akhir</span>
                        <span className="font-mono font-semibold text-slate-700 break-words">
                          {formatRupiah(Number(t.balance_after) || 0)}
                        </span>
                      </div>
                    </div>

                    {t.notes && (
                      <p className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-2.5 py-1.5 break-words border border-slate-100">
                        {t.notes}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                      <span className="text-[11px] text-slate-400">
                        {formatRekapDate(t.transaction_date)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenSlip(buildSlipFromTransaction(t))}
                        className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-emerald-700 text-white font-semibold text-[11px] transition"
                      >
                        <Download className="w-3.5 h-3.5" /> Slip PNG
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Transaction Table */}
            <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-100">
              <table className="w-full text-left text-xs border-collapse min-w-[780px]">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-semibold bg-slate-50/70 whitespace-nowrap">
                    <th className="py-2.5 px-3">Tanggal</th>
                    <th className="py-2.5 px-3">No. Ref</th>
                    <th className="py-2.5 px-3">Rekening &amp; Nasabah</th>
                    <th className="py-2.5 px-3">Jenis</th>
                    <th className="py-2.5 px-3 text-right">Nominal Transaksi</th>
                    <th className="py-2.5 px-3 text-right">Potongan Fee</th>
                    <th className="py-2.5 px-3 text-right">Uang Diterima / Masuk</th>
                    <th className="py-2.5 px-3 text-right">Saldo Akhir</th>
                    <th className="py-2.5 px-3 text-center">Slip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums bg-white">
                  {pagedTransactions.map((t) => {
                    const info = resolveAccountInfo(t);
                    const amount = Number(t.amount) || 0;
                    const netAmount = Number(t.net_amount ?? amount);
                    const feeAmount = Number(t.fee_amount) || 0;
                    const isTarik = t.transaction_type === 'TARIK';

                    return (
                      <tr key={t.id} className="hover:bg-slate-50/80 transition">
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          {formatRekapDate(t.transaction_date)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {t.reference_number}
                        </td>
                        <td className="py-2.5 px-3 max-w-[240px]">
                          <p className="font-semibold text-slate-900 break-words">
                            {info.ownerName}
                          </p>
                          <p className="text-[10px] text-slate-400 font-mono">
                            {info.accountNumber} • {info.ownerType}
                          </p>
                          {t.notes && (
                            <p className="text-[10px] text-slate-500 mt-0.5 line-clamp-1 break-words">
                              {t.notes}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              isTarik
                                ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                            }`}
                          >
                            {isTarik ? 'TARIK' : 'SETOR'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-900 whitespace-nowrap">
                          {formatRupiah(amount)}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {isTarik && feeAmount > 0 ? (
                            <span className="text-rose-600 font-semibold">
                              - {formatRupiah(feeAmount)} ({Number(t.fee_percentage) || 0}%)
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-700 whitespace-nowrap">
                          {formatRupiah(netAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-700 whitespace-nowrap">
                          {formatRupiah(Number(t.balance_after) || 0)}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onOpenSlip(buildSlipFromTransaction(t))}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-emerald-700 text-white font-semibold text-[11px] transition"
                            title="Lihat & Unduh Slip PNG"
                          >
                            <Download className="w-3 h-3" /> PNG
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {filteredTransactions.length > TRX_PAGE_SIZE && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
                <span className="tabular-nums">
                  Menampilkan {trxPageStart + 1}–
                  {Math.min(trxPageStart + TRX_PAGE_SIZE, filteredTransactions.length)} dari{' '}
                  {filteredTransactions.length} transaksi
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTrxPage((p) => Math.max(1, p - 1))}
                    disabled={currentTrxPage <= 1}
                    aria-label="Halaman transaksi sebelumnya"
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Sebelumnya</span>
                  </button>
                  <span className="px-2 font-medium text-slate-700 tabular-nums">
                    {currentTrxPage} / {totalTrxPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setTrxPage((p) => Math.min(totalTrxPages, p + 1))}
                    disabled={currentTrxPage >= totalTrxPages}
                    aria-label="Halaman transaksi berikutnya"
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

      {/* Daftar Rekening Buku Tabungan */}
      <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 min-w-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="break-words">
                Daftar Rekening Buku Tabungan ({filteredAccounts.length})
              </span>
            </h2>
            {filteredAccounts.length > 0 && (
              <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                Total saldo terfilter:{' '}
                <strong className="text-emerald-700">{formatRupiah(totalFilteredBalance)}</strong>
              </p>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 w-full lg:w-auto min-w-0">
            <select
              aria-label="Filter kategori pemilik rekening"
              value={accOwnerFilter}
              onChange={(e) => {
                setAccOwnerFilter(toOwnerTypeFilter(e.target.value));
                setAccPage(1);
              }}
              className="w-full sm:w-40 min-w-0 min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            >
              <option value="ALL">Semua Pemilik</option>
              <option value="SISWA">Siswa</option>
              <option value="GURU">Guru</option>
              <option value="TU">Tata Usaha</option>
              <option value="UMUM">Umum</option>
            </select>
            <div className="relative w-full sm:w-64 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={accSearch}
                onChange={(e) => {
                  setAccSearch(e.target.value);
                  setAccPage(1);
                }}
                placeholder="Cari nama, no. rekening, atau HP..."
                aria-label="Cari rekening tabungan"
                className="w-full min-w-0 min-h-[38px] pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
              {accSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setAccSearch('');
                    setAccPage(1);
                  }}
                  aria-label="Hapus pencarian rekening"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {accounts.length === 0 ? (
          <EmptyState
            compact
            icon={<Users className="w-5 h-5" />}
            title="Belum Ada Rekening Terdaftar"
            description="Buku tabungan yang dibuka untuk Siswa, Guru, TU, dan Warga Umum akan tampil di sini."
          />
        ) : pagedAccounts.length === 0 ? (
          <NoSearchResultState
            compact
            query={accSearch}
            title="Rekening Tidak Ditemukan"
            description="Tidak ada rekening yang cocok dengan kata kunci atau kategori pemilik yang dipilih."
            onReset={
              hasActiveAccFilter
                ? () => {
                    setAccSearch('');
                    setAccOwnerFilter('ALL');
                    setAccPage(1);
                  }
                : undefined
            }
          />
        ) : (
          <>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {pagedAccounts.map((acc) => {
                const badgeStyle =
                  OWNER_TYPE_BADGE_STYLES[acc.owner_type] ||
                  'bg-slate-100 text-slate-600 border-slate-200';
                const isInactive = acc.is_active === false;

                return (
                  <div
                    key={acc.id}
                    className={`modular-card rounded-2xl p-4 flex flex-col justify-between text-xs space-y-2.5 min-w-0 ${
                      isInactive ? 'opacity-75' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 min-w-0">
                      <div className="min-w-0 flex-1">
                        <p className="font-mono text-[11px] text-emerald-700 font-bold break-all">
                          {acc.account_number}
                        </p>
                        <p className="font-bold text-slate-900 text-sm mt-0.5 break-words">
                          {acc.owner_name}
                        </p>
                        {acc.owner_phone && (
                          <p className="text-[11px] text-slate-400 font-mono mt-0.5 break-all">
                            {acc.owner_phone}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeStyle}`}
                        >
                          {acc.owner_type}
                        </span>
                        {isInactive && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
                            Nonaktif
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-slate-500">Saldo Rekening:</span>
                        <span className="font-bold text-emerald-700 text-sm tabular-nums">
                          {formatRupiah(Number(acc.balance) || 0)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleInspectAccountTransactions(acc.account_number)}
                        className="w-full min-h-[34px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-emerald-50 hover:border-emerald-200 hover:text-emerald-800 text-slate-600 text-[11px] font-semibold px-3 py-1.5 transition"
                      >
                        <History className="w-3.5 h-3.5" />
                        Filter Riwayat Transaksi
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {filteredAccounts.length > ACC_PAGE_SIZE && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
                <span className="tabular-nums">
                  Menampilkan {accPageStart + 1}–
                  {Math.min(accPageStart + ACC_PAGE_SIZE, filteredAccounts.length)} dari{' '}
                  {filteredAccounts.length} rekening
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAccPage((p) => Math.max(1, p - 1))}
                    disabled={currentAccPage <= 1}
                    aria-label="Halaman rekening sebelumnya"
                    className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Sebelumnya</span>
                  </button>
                  <span className="px-2 font-medium text-slate-700 tabular-nums">
                    {currentAccPage} / {totalAccPages}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAccPage((p) => Math.min(totalAccPages, p + 1))}
                    disabled={currentAccPage >= totalAccPages}
                    aria-label="Halaman rekening berikutnya"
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
    </div>
  );
}
