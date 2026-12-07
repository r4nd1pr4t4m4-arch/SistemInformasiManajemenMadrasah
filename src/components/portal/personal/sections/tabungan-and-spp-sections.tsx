'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  CalendarRange,
  Clock,
  Download,
  FileDown,
  Loader2,
  Receipt,
  RotateCcw,
  Search,
  Wallet,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import {
  clampDateToToday,
  filterSavingsTransactions,
  getTodayWibIsoDate,
  resolveSavingsDateRange,
  type SavingsDatePreset,
  type SavingsTypeFilter,
} from '@/lib/domain/savings-history-filter';
import { exportSavingsHistoryToPdf } from '@/lib/domain/savings-statement-pdf';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import type { SavingsSlipData } from '@/lib/cards/savings-slip-png';
import type { SppSlipData } from '@/lib/cards/spp-slip-png';
import {
  PersonalEmptyState,
  PersonalStatCard,
  formatDateId,
  type PersonalPayload,
  type PersonalScope,
} from './types';
import { SppPersonalEnrichmentPanel } from './spp-personal-enrichment';
import { TabunganPersonalEnrichmentPanel } from './tabungan-personal-enrichment';

export function TabunganSection({
  data,
  scope,
  onSelectSlip,
  onSessionExpired,
}: {
  data: PersonalPayload;
  scope: PersonalScope;
  onSelectSlip: (slip: SavingsSlipData) => void;
  onSessionExpired?: () => void;
}) {
  const school = useInstitutionSettings();
  const todayIso = useMemo(() => getTodayWibIsoDate(), []);

  const [trxSearch, setTrxSearch] = useState('');
  const [trxTypeFilter, setTrxTypeFilter] = useState<SavingsTypeFilter>('ALL');
  const [trxDatePreset, setTrxDatePreset] = useState<SavingsDatePreset>('ALL');
  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [trxAccountFilter, setTrxAccountFilter] = useState<string>('ALL');
  const [trxVisibleCount, setTrxVisibleCount] = useState<number>(15);
  const [exportingPdfMode, setExportingPdfMode] = useState<'filtered' | 'all' | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const savingsAccounts = useMemo(
    () => (Array.isArray(data.savingsAccounts) ? data.savingsAccounts : []),
    [data.savingsAccounts]
  );
  const savingsTransactions = useMemo(
    () => (Array.isArray(data.savingsTransactions) ? data.savingsTransactions : []),
    [data.savingsTransactions]
  );

  const effectiveAccountFilter =
    trxAccountFilter !== 'ALL' && savingsAccounts.some((a) => a.id === trxAccountFilter)
      ? trxAccountFilter
      : 'ALL';

  const activeEnrichmentAccount = useMemo(
    () =>
      (effectiveAccountFilter !== 'ALL'
        ? savingsAccounts.find((a) => a.id === effectiveAccountFilter)
        : null) ||
      savingsAccounts.find((a) => a.is_active) ||
      savingsAccounts[0] ||
      null,
    [effectiveAccountFilter, savingsAccounts]
  );

  const { isInvalidRange } = useMemo(
    () =>
      resolveSavingsDateRange({
        datePreset: trxDatePreset,
        customStartDate,
        customEndDate,
        todayIso,
      }),
    [trxDatePreset, customStartDate, customEndDate, todayIso]
  );

  const filteredTrx = useMemo(
    () =>
      filterSavingsTransactions(savingsTransactions, {
        accountId: effectiveAccountFilter,
        typeFilter: trxTypeFilter,
        datePreset: trxDatePreset,
        customStartDate,
        customEndDate,
        searchQuery: trxSearch,
        todayIso,
      }),
    [
      savingsTransactions,
      effectiveAccountFilter,
      trxTypeFilter,
      trxDatePreset,
      customStartDate,
      customEndDate,
      trxSearch,
      todayIso,
    ]
  );

  const { totalSetor, totalTarik } = useMemo(() => {
    let setor = 0;
    let tarik = 0;
    for (const t of filteredTrx) {
      const amt = Number(t.amount) || 0;
      if (t.transaction_type === 'SETOR') setor += amt;
      else if (t.transaction_type === 'TARIK') tarik += amt;
    }
    return { totalSetor: setor, totalTarik: tarik };
  }, [filteredTrx]);

  if (savingsAccounts.length === 0) {
    return (
      <div className="space-y-6 min-w-0">
        <PersonalEmptyState
          icon={<Wallet className="w-8 h-8 text-slate-300" />}
          title={
            scope === 'orang-tua' && !data.student
              ? 'Belum ada data putra/putri terhubung'
              : scope === 'orang-tua'
                ? 'Putra/putri Anda belum memiliki rekening tabungan'
                : scope === 'gtk' && !data.teacher
                  ? 'Akun belum tertaut ke data GTK'
                  : 'Belum memiliki rekening tabungan'
          }
          description={
            scope === 'orang-tua' && !data.student
              ? 'Akun Anda belum terhubung dengan data siswa. Silakan hubungi bagian Tata Usaha atau Operator Madrasah.'
              : scope === 'gtk' && !data.teacher
                ? 'Akun Anda belum ditautkan dengan data Guru/Tenaga Kependidikan. Silakan hubungi Operator atau Tata Usaha.'
                : 'Silakan hubungi Pengelola Tabungan atau Bendahara Madrasah untuk membuka buku tabungan digital.'
          }
        />
      </div>
    );
  }

  const displayedTrx = filteredTrx.slice(0, trxVisibleCount);
  const hasMoreTrx = trxVisibleCount < filteredTrx.length;
  const hasTrxFilter =
    trxSearch.trim().length > 0 ||
    trxTypeFilter !== 'ALL' ||
    trxDatePreset !== 'ALL' ||
    effectiveAccountFilter !== 'ALL';

  function resetAllFilters() {
    setTrxSearch('');
    setTrxTypeFilter('ALL');
    setTrxDatePreset('ALL');
    setCustomStartDate('');
    setCustomEndDate('');
    setTrxAccountFilter('ALL');
    setTrxVisibleCount(15);
  }

  async function handleExportPdf(mode: 'filtered' | 'all') {
    const targetTransactions =
      mode === 'all' ? savingsTransactions : filteredTrx;
    if (targetTransactions.length === 0 || exportingPdfMode) return;

    setExportingPdfMode(mode);
    setPdfError(null);
    try {
      await exportSavingsHistoryToPdf({
        institutionName: school.name || school.short_name || 'SiM-M',
        institutionAddress: school.address,
        ownerDisplayName:
          data.student?.full_name ||
          data.teacher?.full_name ||
          data.profile.fullName ||
          'Nasabah',
        accounts: savingsAccounts,
        selectedAccountId: mode === 'all' ? 'ALL' : effectiveAccountFilter,
        transactions: targetTransactions,
        datePreset: mode === 'all' ? 'ALL' : trxDatePreset,
        typeFilter: mode === 'all' ? 'ALL' : trxTypeFilter,
        customStartDate: mode === 'all' ? undefined : customStartDate,
        customEndDate: mode === 'all' ? undefined : customEndDate,
      });
    } catch {
      setPdfError('Gagal membuat file PDF riwayat tabungan. Silakan coba lagi.');
    } finally {
      setExportingPdfMode(null);
    }
  }

  function openSlip(trx: PersonalPayload['savingsTransactions'][number]) {
    const acc = savingsAccounts.find((a) => a.id === trx.account_id);
    onSelectSlip({
      referenceNumber: trx.reference_number,
      accountNumber: acc?.account_number || '-',
      ownerName:
        acc?.owner_name ||
        data.student?.full_name ||
        data.teacher?.full_name ||
        data.profile.fullName ||
        'Nasabah',
      ownerType: acc?.owner_type || (scope === 'gtk' ? 'GTK' : 'UMUM'),
      transactionType: trx.transaction_type,
      amount: Number(trx.amount) || 0,
      feePercentage: Number(trx.fee_percentage) || 0,
      feeAmount: Number(trx.fee_amount) || 0,
      netAmount: Number(trx.net_amount ?? trx.amount) || 0,
      balanceAfter: Number(trx.balance_after) || 0,
      transactionDate: trx.transaction_date,
      notes: trx.notes,
    });
  }

  return (
    <div className="space-y-6 min-w-0">
      <div
        className={`grid gap-4 ${savingsAccounts.length === 1
            ? 'grid-cols-1 max-w-xl'
            : 'grid-cols-1 md:grid-cols-2'
          }`}
      >
        {savingsAccounts.map((acc) => (
          <div
            key={acc.id}
            className="rounded-3xl bg-gradient-to-br from-emerald-800 to-teal-900 text-white p-5 sm:p-6 shadow-md space-y-4 min-w-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-mono bg-white/15 px-3 py-1 rounded-full break-all">
                {acc.account_number}
              </span>
              <span
                className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full shrink-0 ${acc.is_active
                    ? 'bg-emerald-400 text-emerald-950'
                    : 'bg-slate-400 text-slate-900'
                  }`}
              >
                {acc.is_active ? 'REKENING AKTIF' : 'NONAKTIF'}
              </span>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-emerald-200 uppercase font-semibold">
                Saldo Tabungan Tersedia
              </p>
              <p className="text-2xl sm:text-3xl font-black mt-1 break-words tabular-nums">
                {formatRupiah(Number(acc.balance) || 0)}
              </p>
            </div>
            <div className="pt-2 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-100">
              <span className="break-words">Pemilik: {acc.owner_name}</span>
              <span className="shrink-0">Kategori: {acc.owner_type}</span>
            </div>
          </div>
        ))}
      </div>

      {activeEnrichmentAccount && (
        <TabunganPersonalEnrichmentPanel
          key={activeEnrichmentAccount.id}
          account={activeEnrichmentAccount}
          scope={scope}
          onSessionExpired={onSessionExpired}
        />
      )}

      {savingsTransactions.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <PersonalStatCard
            label={hasTrxFilter ? 'Total Setoran (Filter)' : 'Total Setoran'}
            value={formatRupiah(totalSetor)}
            tone="emerald"
          />
          <PersonalStatCard
            label={hasTrxFilter ? 'Total Penarikan (Filter)' : 'Total Penarikan'}
            value={formatRupiah(totalTarik)}
            tone="amber"
          />
          <PersonalStatCard
            label={hasTrxFilter ? 'Transaksi Terfilter' : 'Jumlah Transaksi'}
            value={`${filteredTrx.length} Kali`}
            tone="slate"
          />
        </div>
      )}

      <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <Banknote className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Riwayat Transaksi Setor &amp; Tarik Tabungan</span>
            </h2>
            {savingsTransactions.length > 0 && (
              <p className="text-[11px] font-medium text-slate-500 mt-0.5">
                Menampilkan {displayedTrx.length} dari {filteredTrx.length} transaksi
                {hasTrxFilter ? ` (total keseluruhan: ${savingsTransactions.length})` : ''}
              </p>
            )}
          </div>

          {savingsTransactions.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={filteredTrx.length === 0 || isInvalidRange || Boolean(exportingPdfMode)}
                onClick={() => handleExportPdf('filtered')}
                className="min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 text-white text-xs font-semibold transition shadow-xs"
                title={
                  hasTrxFilter
                    ? 'Unduh riwayat transaksi sesuai filter yang sedang aktif dalam format PDF'
                    : 'Unduh seluruh riwayat transaksi tabungan dalam format PDF'
                }
              >
                {exportingPdfMode === 'filtered' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                <span>
                  {hasTrxFilter
                    ? `Unduh PDF Filter (${filteredTrx.length})`
                    : `Unduh PDF Semua (${savingsTransactions.length})`}
                </span>
              </button>

              {hasTrxFilter && (
                <button
                  type="button"
                  disabled={Boolean(exportingPdfMode)}
                  onClick={() => handleExportPdf('all')}
                  className="min-h-[42px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 hover:border-emerald-300 text-slate-700 text-xs font-semibold transition disabled:opacity-45"
                  title="Unduh seluruh riwayat transaksi tanpa filter dalam format PDF"
                >
                  {exportingPdfMode === 'all' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>Unduh Semua ({savingsTransactions.length})</span>
                </button>
              )}
            </div>
          )}
        </div>

        {pdfError && (
          <div
            role="alert"
            className="rounded-2xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700 flex items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{pdfError}</span>
            </span>
            <button
              type="button"
              onClick={() => setPdfError(null)}
              aria-label="Tutup pesan gagal PDF"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-rose-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {savingsTransactions.length > 0 && (
          <div className="space-y-3 pt-1">
            {/* Baris 1: Pencarian, Rekening & Jenis Transaksi */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={trxSearch}
                  onChange={(e) => {
                    setTrxSearch(e.target.value);
                    setTrxVisibleCount(15);
                  }}
                  placeholder="Cari referensi, tanggal, atau keterangan..."
                  aria-label="Cari transaksi tabungan"
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300/90 bg-white pl-9 pr-11 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {trxSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setTrxSearch('');
                      setTrxVisibleCount(15);
                    }}
                    aria-label="Hapus pencarian transaksi"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {savingsAccounts.length > 1 && (
                  <select
                    value={effectiveAccountFilter}
                    onChange={(e) => {
                      setTrxAccountFilter(e.target.value);
                      setTrxVisibleCount(15);
                    }}
                    aria-label="Filter rekening tabungan"
                    className="min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm sm:text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                  >
                    <option value="ALL">Semua Rekening</option>
                    {savingsAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.account_number}
                      </option>
                    ))}
                  </select>
                )}
                {(['ALL', 'SETOR', 'TARIK'] as const).map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    aria-pressed={trxTypeFilter === tp}
                    onClick={() => {
                      setTrxTypeFilter(tp);
                      setTrxVisibleCount(15);
                    }}
                    className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition shrink-0 ${trxTypeFilter === tp
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                      }`}
                  >
                    {tp === 'ALL' ? 'Semua Jenis' : tp === 'SETOR' ? 'Transaksi Setor' : 'Transaksi Tarik'}
                  </button>
                ))}
              </div>
            </div>

            {/* Baris 2: Filter Periode (7 Hari, 30 Hari, 90 Hari, Rentang Tanggal) */}
            <div className="p-3 rounded-2xl bg-slate-50/85 border border-slate-200/80 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-1">
                    <CalendarRange className="w-3.5 h-3.5 text-emerald-700" />
                    Periode:
                  </span>
                  {(
                    [
                      { key: 'ALL', label: 'Semua Waktu' },
                      { key: '7D', label: '7 Hari' },
                      { key: '30D', label: '30 Hari' },
                      { key: '90D', label: '90 Hari' },
                      { key: 'CUSTOM', label: 'Rentang Tanggal' },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      aria-pressed={trxDatePreset === preset.key}
                      onClick={() => {
                        setTrxDatePreset(preset.key);
                        setTrxVisibleCount(15);
                        if (preset.key === 'CUSTOM') {
                          if (!customEndDate) setCustomEndDate(todayIso);
                          if (!customStartDate) setCustomStartDate(todayIso);
                        }
                      }}
                      className={`min-h-[42px] sm:min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${trxDatePreset === preset.key
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                        }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {hasTrxFilter && (
                  <button
                    type="button"
                    onClick={resetAllFilters}
                    className="min-h-[34px] px-2 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-emerald-700 transition"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset Filter
                  </button>
                )}
              </div>

              {trxDatePreset === 'CUSTOM' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200/70">
                  <div>
                    <label
                      htmlFor="tabungan-custom-start"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      Dari Tanggal (maks. hari ini: {todayIso})
                    </label>
                    <input
                      id="tabungan-custom-start"
                      type="date"
                      value={customStartDate}
                      max={customEndDate && customEndDate <= todayIso ? customEndDate : todayIso}
                      onChange={(e) => {
                        const clamped = clampDateToToday(e.target.value, todayIso);
                        setCustomStartDate(clamped);
                        setTrxVisibleCount(15);
                      }}
                      className="w-full min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="tabungan-custom-end"
                      className="block text-[11px] font-semibold text-slate-600 mb-1"
                    >
                      Sampai Tanggal (maks. hari ini: {todayIso})
                    </label>
                    <input
                      id="tabungan-custom-end"
                      type="date"
                      value={customEndDate}
                      min={customStartDate || undefined}
                      max={todayIso}
                      onChange={(e) => {
                        const clamped = clampDateToToday(e.target.value, todayIso);
                        setCustomEndDate(clamped);
                        setTrxVisibleCount(15);
                      }}
                      className="w-full min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-sm sm:text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                    />
                  </div>
                  {isInvalidRange && (
                    <div className="sm:col-span-2 flex items-center gap-2 rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>
                        Tanggal awal tidak boleh lebih besar dari tanggal akhir. Sesuaikan rentang
                        tanggal terlebih dahulu.
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {savingsTransactions.length === 0 ? (
          <p className="text-xs text-slate-400 py-6 text-center">
            Belum ada transaksi tercatat.
          </p>
        ) : filteredTrx.length === 0 ? (
          <div className="py-8 text-center space-y-2.5">
            <p className="text-xs font-semibold text-slate-600">
              {isInvalidRange
                ? 'Rentang tanggal tidak valid.'
                : 'Tidak ada transaksi yang sesuai filter.'}
            </p>
            {hasTrxFilter && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="space-y-3 md:hidden">
              {displayedTrx.map((trx) => {
                const isTarik = trx.transaction_type === 'TARIK';
                return (
                  <div
                    key={trx.id}
                    className="modular-card rounded-2xl p-4 space-y-2.5 text-xs min-w-0"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${isTarik
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-emerald-100 text-emerald-800'
                            }`}
                        >
                          {isTarik ? (
                            <ArrowDownRight className="w-3 h-3" />
                          ) : (
                            <ArrowUpRight className="w-3 h-3" />
                          )}
                          {trx.transaction_type}
                        </span>
                        <p className="font-mono text-[11px] text-slate-500 mt-1 break-all">
                          {trx.reference_number}
                        </p>
                      </div>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        {formatDateId(trx.transaction_date)}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-2 pt-1 border-t border-slate-100">
                      <span className="text-slate-500">Nominal</span>
                      <span className="text-sm font-extrabold text-slate-900 tabular-nums">
                        {formatRupiah(Number(trx.amount) || 0)}
                      </span>
                    </div>

                    {isTarik && Number(trx.fee_amount) > 0 && (
                      <div className="flex items-center justify-between gap-2 text-rose-600 tabular-nums">
                        <span>Fee Tarik</span>
                        <span>- {formatRupiah(Number(trx.fee_amount))}</span>
                      </div>
                    )}

                    {isTarik && (
                      <div className="flex items-center justify-between gap-2 text-emerald-700 font-semibold tabular-nums">
                        <span>Diterima Bersih</span>
                        <span>{formatRupiah(Number(trx.net_amount ?? trx.amount) || 0)}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Saldo Akhir</span>
                      <span className="font-mono font-bold text-slate-800 tabular-nums">
                        {formatRupiah(Number(trx.balance_after) || 0)}
                      </span>
                    </div>

                    {trx.notes && (
                      <p className="text-[11px] text-slate-500 break-words bg-slate-50 rounded-xl px-2.5 py-1.5">
                        {trx.notes}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() => openSlip(trx)}
                      className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white font-semibold text-xs transition"
                    >
                      <Download className="w-3.5 h-3.5" /> Lihat &amp; Unduh Slip PNG
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                    <th className="py-2.5 px-3 whitespace-nowrap">Tanggal</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Referensi</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Jenis</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Nominal</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Fee Tarik</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Diterima Bersih</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Saldo Akhir</th>
                    <th className="py-2.5 px-3">Keterangan</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Slip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayedTrx.map((trx) => {
                    const isTarik = trx.transaction_type === 'TARIK';
                    return (
                      <tr key={trx.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 whitespace-nowrap text-slate-600">
                          {formatDateId(trx.transaction_date)}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {trx.reference_number}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${isTarik
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-emerald-100 text-emerald-800'
                              }`}
                          >
                            {isTarik ? (
                              <ArrowDownRight className="w-3 h-3" />
                            ) : (
                              <ArrowUpRight className="w-3 h-3" />
                            )}
                            {trx.transaction_type}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-slate-900 whitespace-nowrap">
                          {formatRupiah(Number(trx.amount) || 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-rose-600 whitespace-nowrap">
                          {isTarik && Number(trx.fee_amount) > 0
                            ? `- ${formatRupiah(Number(trx.fee_amount))}`
                            : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-emerald-700 whitespace-nowrap">
                          {isTarik
                            ? formatRupiah(Number(trx.net_amount ?? trx.amount) || 0)
                            : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-800 whitespace-nowrap">
                          {formatRupiah(Number(trx.balance_after) || 0)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 max-w-[220px] break-words">
                          {trx.notes || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openSlip(trx)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-emerald-700 text-white font-semibold text-[11px] transition"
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

            {hasMoreTrx && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  onClick={() => setTrxVisibleCount((c) => c + 15)}
                  className="min-h-[44px] sm:min-h-[40px] px-5 py-2 rounded-xl bg-white border border-slate-200 hover:border-emerald-300 text-xs font-semibold text-slate-700 hover:text-emerald-800 transition"
                >
                  Muat Lebih Banyak ({filteredTrx.length - displayedTrx.length}{' '}
                  tersisa)
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const SPP_MONTH_NAMES = [
  '',
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

type SppProofRow = NonNullable<PersonalPayload['sppPaymentProofs']>[number];

interface ProofFormState {
  amount_claimed: string;
  payment_method: 'TRANSFER' | 'QRIS';
  transfer_date: string;
  proof_file_url: string;
  notes: string;
}

function createDefaultProofForm(amount = 0, todayIso = getTodayWibIsoDate()): ProofFormState {
  return {
    amount_claimed: amount > 0 ? String(amount) : '',
    payment_method: 'TRANSFER',
    transfer_date: todayIso,
    proof_file_url: '',
    notes: '',
  };
}

export function SppSection({
  data,
  scope,
  onSelectSppSlip,
  onSessionExpired,
}: {
  data: PersonalPayload;
  scope: PersonalScope;
  onSelectSppSlip: (slip: SppSlipData) => void;
  onSessionExpired?: () => void;
}) {
  const [todayIso, setTodayIso] = useState(() => getTodayWibIsoDate());
  const [sppStatusFilter, setSppStatusFilter] = useState<'ALL' | 'UNPAID' | 'CICILAN' | 'LUNAS'>(
    'ALL'
  );
  const [sppSearch, setSppSearch] = useState('');
  const [sppVisibleCount, setSppVisibleCount] = useState(24);
  const [addedProofs, setAddedProofs] = useState<SppProofRow[]>([]);
  const [proofBill, setProofBill] = useState<PersonalPayload['bills'][number] | null>(null);
  const [proofForm, setProofForm] = useState<ProofFormState>(() => createDefaultProofForm());
  const [proofSubmitting, setProofSubmitting] = useState(false);
  const [proofSubmittedOk, setProofSubmittedOk] = useState(false);
  const [proofMsg, setProofMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const proofDialogRef = useRef<HTMLFormElement>(null);
  const proofBackdropMouseDownRef = useRef(false);
  const proofCloseTimerRef = useRef<number | null>(null);

  useFocusTrap(proofDialogRef, Boolean(proofBill));

  const closeProofModal = useCallback(() => {
    if (proofSubmitting) return;
    if (proofCloseTimerRef.current !== null) {
      window.clearTimeout(proofCloseTimerRef.current);
      proofCloseTimerRef.current = null;
    }
    setProofBill(null);
    setProofSubmittedOk(false);
    setProofMsg(null);
    setProofForm(createDefaultProofForm());
  }, [proofSubmitting]);

  useEffect(() => {
    return () => {
      if (proofCloseTimerRef.current !== null) {
        window.clearTimeout(proofCloseTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!proofBill) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !proofSubmitting) {
        e.preventDefault();
        closeProofModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [proofBill, proofSubmitting, closeProofModal]);

  const bills = useMemo(() => (Array.isArray(data.bills) ? data.bills : []), [data.bills]);
  const payments = useMemo(
    () => (Array.isArray(data.payments) ? data.payments : []),
    [data.payments]
  );
  const serverProofs = useMemo(
    () => (Array.isArray(data.sppPaymentProofs) ? data.sppPaymentProofs : []),
    [data.sppPaymentProofs]
  );
  const paymentProofs = useMemo(() => {
    const seen = new Set<string>();
    const merged: SppProofRow[] = [];
    for (const p of [...addedProofs, ...serverProofs]) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        merged.push(p);
      }
    }
    return merged;
  }, [addedProofs, serverProofs]);

  const pendingProofBillIds = useMemo(() => {
    const set = new Set<string>();
    for (const p of paymentProofs) {
      if (p.status === 'MENUNGGU_VERIFIKASI') {
        set.add(p.bill_id);
      }
    }
    return set;
  }, [paymentProofs]);

  const { totalTagihan, totalDibayar, totalSisa, statusCounts } = useMemo(() => {
    let tagihan = 0;
    let dibayar = 0;
    let unpaidCount = 0;
    let cicilanCount = 0;
    let lunasCount = 0;
    for (const b of bills) {
      tagihan += Number(b.amount) || 0;
      dibayar += Number(b.paid_amount) || 0;
      if (b.status === 'LUNAS') lunasCount += 1;
      else unpaidCount += 1;
      if (b.status === 'CICILAN') cicilanCount += 1;
    }
    return {
      totalTagihan: tagihan,
      totalDibayar: dibayar,
      totalSisa: Math.max(0, tagihan - dibayar),
      statusCounts: {
        ALL: bills.length,
        UNPAID: unpaidCount,
        CICILAN: cicilanCount,
        LUNAS: lunasCount,
      },
    };
  }, [bills]);

  const q = sppSearch.trim().toLowerCase();
  const filteredBills = useMemo(
    () =>
      bills.filter((b) => {
        if (sppStatusFilter === 'LUNAS' && b.status !== 'LUNAS') return false;
        if (sppStatusFilter === 'CICILAN' && b.status !== 'CICILAN') return false;
        if (sppStatusFilter === 'UNPAID' && b.status === 'LUNAS') return false;
        if (q) {
          const feeName = b.title || b.fee_type?.name || 'Tagihan';
          const monthNum = Number(b.billing_month) || 0;
          const monthName = SPP_MONTH_NAMES[monthNum] || '';
          const paddedMonth = monthNum > 0 ? String(monthNum).padStart(2, '0') : '';
          const period =
            b.billing_month && b.billing_year
              ? `${b.billing_month}/${b.billing_year} ${paddedMonth}/${b.billing_year} ${monthName} ${b.billing_year}`
              : '';
          const haystack = `${feeName} ${period} ${b.status}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      }),
    [bills, sppStatusFilter, q]
  );

  if (!data.student) {
    return (
      <div className="space-y-6">
        <PersonalEmptyState
          icon={<Receipt className="w-8 h-8 text-slate-300" />}
          title={
            scope === 'orang-tua'
              ? 'Belum ada data putra/putri terhubung'
              : 'Akun belum tertaut ke data siswa'
          }
          description="Akun Anda belum terhubung dengan data siswa pada buku induk. Silakan hubungi bagian Tata Usaha atau Operator Madrasah."
        />
      </div>
    );
  }

  if (bills.length === 0) {
    return (
      <div className="space-y-6 min-w-0">
        <SppPersonalEnrichmentPanel data={data} onSessionExpired={onSessionExpired} />
        <PersonalEmptyState
          icon={<Receipt className="w-8 h-8 text-slate-300" />}
          title="Belum ada tagihan SPP / Komite"
          description="Belum ada tagihan yang diterbitkan untuk akun siswa ini."
        />
      </div>
    );
  }

  const displayedBills = filteredBills.slice(0, sppVisibleCount);
  const hasMoreBills = sppVisibleCount < filteredBills.length;

  const openSppSlip = (b: PersonalPayload['bills'][number]) => {
    const relatedPay = payments.find((p) => p.bill_id === b.id);
    onSelectSppSlip({
      billId: b.id,
      referenceNumber: relatedPay?.receipt_number || relatedPay?.reference_number || null,
      studentName: data.student?.full_name || data.profile.fullName,
      studentNis: data.student?.nis || null,
      feeName: b.title || b.fee_type?.name || 'SPP / Iuran Komite',
      feeCategory: b.fee_type?.category || null,
      periodLabel:
        b.billing_month && b.billing_year
          ? `${b.billing_month}/${b.billing_year}`
          : null,
      amount: Number(b.amount) || 0,
      originalAmount:
        b.original_amount !== null && b.original_amount !== undefined
          ? Number(b.original_amount)
          : null,
      discountAmount:
        b.discount_amount !== null && b.discount_amount !== undefined
          ? Number(b.discount_amount)
          : null,
      isSiblingExempt: Boolean(b.is_sibling_exempt),
      paidAmount: Number(b.paid_amount) || 0,
      status: b.status,
      paymentDate: relatedPay?.payment_date || null,
      paymentMethod: relatedPay?.payment_method || null,
      notes: b.notes || null,
    });
  };

  const hasSppFilter = sppSearch.trim().length > 0 || sppStatusFilter !== 'ALL';

  function openProofModal(b: PersonalPayload['bills'][number]) {
    const rem = Math.max(0, (Number(b.amount) || 0) - (Number(b.paid_amount) || 0));
    if (b.status === 'LUNAS' || rem <= 0) return;
    if (proofCloseTimerRef.current !== null) {
      window.clearTimeout(proofCloseTimerRef.current);
      proofCloseTimerRef.current = null;
    }
    const freshToday = getTodayWibIsoDate();
    setTodayIso(freshToday);
    setProofBill(b);
    setProofSubmittedOk(false);
    setProofMsg(null);
    setProofForm(createDefaultProofForm(rem, freshToday));
  }

  async function handleSubmitProof(e: React.FormEvent) {
    e.preventDefault();
    if (!proofBill || proofSubmitting || proofSubmittedOk) return;

    const freshToday = getTodayWibIsoDate();
    setTodayIso(freshToday);

    const parsedAmount = Number(proofForm.amount_claimed);
    const amountClaimed = Number.isFinite(parsedAmount) ? Math.round(parsedAmount) : 0;
    const trimmedUrl = proofForm.proof_file_url.trim();
    if (amountClaimed < 1000) {
      setProofMsg({ type: 'err', text: 'Nominal transfer minimal Rp 1.000.' });
      return;
    }
    if (!proofForm.transfer_date || proofForm.transfer_date > freshToday) {
      setProofMsg({ type: 'err', text: 'Tanggal transfer tidak boleh melebihi hari ini.' });
      return;
    }
    if (!/^https?:\/\//i.test(trimmedUrl)) {
      setProofMsg({
        type: 'err',
        text: 'URL bukti transfer harus diawali https:// atau http://.',
      });
      return;
    }

    setProofSubmitting(true);
    setProofMsg(null);
    try {
      const res = await fetch('/api/keuangan/spp/proofs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bill_id: proofBill.id,
          amount_claimed: amountClaimed,
          payment_method: proofForm.payment_method,
          transfer_date: proofForm.transfer_date,
          proof_file_url: trimmedUrl,
          notes: proofForm.notes.trim() || null,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          clearPortalSessionCache();
          setProofBill(null);
          onSessionExpired?.();
          return;
        }
        setProofMsg({
          type: 'err',
          text: json.error || 'Gagal mengirim bukti transfer.',
        });
      } else {
        const createdProof: SppProofRow =
          json.proof && typeof json.proof === 'object'
            ? (json.proof as SppProofRow)
            : {
                id: `local-${Date.now()}`,
                bill_id: proofBill.id,
                amount_claimed: amountClaimed,
                payment_method: proofForm.payment_method,
                transfer_date: proofForm.transfer_date,
                status: 'MENUNGGU_VERIFIKASI',
                reviewer_notes: null,
                created_at: new Date().toISOString(),
              };
        setAddedProofs((prev) => [createdProof, ...prev]);
        setProofSubmittedOk(true);
        setProofMsg({
          type: 'ok',
          text: 'Bukti transfer berhasil dikirim dan menunggu verifikasi Bendahara.',
        });
        proofCloseTimerRef.current = window.setTimeout(() => {
          proofCloseTimerRef.current = null;
          setProofBill(null);
          setProofSubmittedOk(false);
          setProofMsg(null);
          setProofForm(createDefaultProofForm());
        }, 1600);
      }
    } catch {
      setProofMsg({ type: 'err', text: 'Gagal terhubung ke server.' });
    } finally {
      setProofSubmitting(false);
    }
  }

  return (
    <div className="space-y-6 min-w-0">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <PersonalStatCard
          label="Total Tagihan"
          value={formatRupiah(totalTagihan)}
          tone="slate"
        />
        <PersonalStatCard
          label="Sudah Dibayar"
          value={formatRupiah(totalDibayar)}
          tone="emerald"
        />
        <PersonalStatCard
          label="Sisa Tagihan"
          value={formatRupiah(totalSisa)}
          tone={totalSisa > 0 ? 'rose' : 'emerald'}
        />
      </div>

      <SppPersonalEnrichmentPanel data={data} onSessionExpired={onSessionExpired} />

      <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
            <Receipt className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>Daftar Tagihan &amp; Status Pembayaran</span>
          </h2>
          <span className="text-[11px] font-medium text-slate-500 tabular-nums">
            Menampilkan {displayedBills.length} dari {filteredBills.length} tagihan
          </span>
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-0">
            <label htmlFor="spp-search-input" className="sr-only">
              Cari tagihan SPP
            </label>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="spp-search-input"
              type="text"
              value={sppSearch}
              onChange={(e) => {
                setSppSearch(e.target.value);
                setSppVisibleCount(24);
              }}
              placeholder="Cari jenis biaya atau periode (mis. 11/2026 atau November)..."
              className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300/90 bg-white pl-9 pr-10 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
            />
            {sppSearch && (
              <button
                type="button"
                onClick={() => {
                  setSppSearch('');
                  setSppVisibleCount(24);
                }}
                aria-label="Hapus pencarian tagihan"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Filter status tagihan"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:overflow-visible shrink-0"
          >
            {(
              [
                { key: 'ALL', label: 'Semua' },
                { key: 'UNPAID', label: 'Belum Lunas' },
                { key: 'CICILAN', label: 'Cicilan' },
                { key: 'LUNAS', label: 'Lunas' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                type="button"
                aria-pressed={sppStatusFilter === tab.key}
                onClick={() => {
                  setSppStatusFilter(tab.key);
                  setSppVisibleCount(24);
                }}
                className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 ${sppStatusFilter === tab.key
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                  }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${sppStatusFilter === tab.key
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-100 text-slate-600'
                    }`}
                >
                  {statusCounts[tab.key]}
                </span>
              </button>
            ))}
          </div>
        </div>

        {filteredBills.length === 0 ? (
          <div className="py-8 text-center space-y-2.5">
            <p className="text-xs font-semibold text-slate-600">
              Tidak ada tagihan yang sesuai filter.
            </p>
            {hasSppFilter && (
              <button
                type="button"
                onClick={() => {
                  setSppSearch('');
                  setSppStatusFilter('ALL');
                  setSppVisibleCount(24);
                }}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="space-y-3 md:hidden">
              {displayedBills.map((b) => {
                const amount = Number(b.amount) || 0;
                const paid = Number(b.paid_amount) || 0;
                const remaining = Math.max(0, amount - paid);
                const canDownloadSlip = paid > 0 || b.status === 'LUNAS';
                const isOverdue = Boolean(b.due_date && b.due_date < todayIso && b.status !== 'LUNAS' && remaining > 0);
                const hasPendingProof = pendingProofBillIds.has(b.id);
                const periodLabel =
                  b.billing_month && b.billing_year
                    ? `${b.billing_month}/${b.billing_year}`
                    : '-';
                return (
                  <div
                    key={b.id}
                    className={`modular-card rounded-2xl p-4 space-y-2.5 text-xs min-w-0 ${isOverdue ? 'border-rose-200/90' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 break-words">
                          {b.title || b.fee_type?.name || 'Tagihan'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Periode: {periodLabel}
                          {b.due_date ? ` • Tempo: ${formatDateId(b.due_date)}` : ''}
                        </p>
                        {(isOverdue || hasPendingProof) && (
                          <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                            {isOverdue && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">
                                <AlertCircle className="w-3 h-3 shrink-0" /> Lewat Jatuh Tempo
                              </span>
                            )}
                            {hasPendingProof && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                                <Clock className="w-3 h-3 shrink-0" /> Bukti Menunggu Verifikasi
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <span
                        className={`shrink-0 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${b.status === 'LUNAS'
                            ? 'bg-emerald-100 text-emerald-800'
                            : b.status === 'CICILAN'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-800'
                          }`}
                      >
                        {b.status}
                      </span>
                    </div>

                    <div className="space-y-1 pt-2 border-t border-slate-100 tabular-nums">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Nominal Tagihan</span>
                        <span className="font-bold text-slate-900">
                          {formatRupiah(amount)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500">Sudah Dibayar</span>
                        <span className="font-semibold text-emerald-700">
                          {formatRupiah(paid)}
                        </span>
                      </div>
                      {remaining > 0 && (
                        <div className="flex justify-between gap-2">
                          <span className="text-slate-500">Sisa</span>
                          <span className="font-semibold text-rose-600">
                            {formatRupiah(remaining)}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {remaining > 0 && (
                        <button
                          type="button"
                          onClick={() => openProofModal(b)}
                          className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs transition"
                        >
                          Kirim Bukti Transfer
                        </button>
                      )}
                      {canDownloadSlip && (
                        <button
                          type="button"
                          onClick={() => openSppSlip(b)}
                          className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white font-semibold text-xs transition"
                        >
                          <Download className="w-3.5 h-3.5" /> Slip PNG
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                    <th className="py-2.5 px-3">Jenis Biaya</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Periode / Tempo</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Nominal Tagihan</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Sudah Dibayar</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">Sisa</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Status</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Aksi / Slip</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayedBills.map((b) => {
                    const amount = Number(b.amount) || 0;
                    const paid = Number(b.paid_amount) || 0;
                    const remaining = Math.max(0, amount - paid);
                    const canDownloadSlip = paid > 0 || b.status === 'LUNAS';
                    const isOverdue = Boolean(b.due_date && b.due_date < todayIso && b.status !== 'LUNAS' && remaining > 0);
                    const hasPendingProof = pendingProofBillIds.has(b.id);
                    return (
                      <tr key={b.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-semibold text-slate-900 break-words">
                          <div>{b.title || b.fee_type?.name || 'Tagihan'}</div>
                          {hasPendingProof && (
                            <span className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
                              <Clock className="w-3 h-3 shrink-0" /> Bukti Menunggu Verifikasi
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                          <div>
                            {b.billing_month && b.billing_year
                              ? `${b.billing_month}/${b.billing_year}`
                              : '-'}
                          </div>
                          {b.due_date && (
                            <div
                              className={`text-[10px] mt-0.5 ${isOverdue ? 'text-rose-600 font-bold' : 'text-slate-400'}`}
                            >
                              Tempo: {formatDateId(b.due_date)}
                              {isOverdue ? ' (Lewat)' : ''}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold whitespace-nowrap">
                          {formatRupiah(amount)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-emerald-700 font-semibold whitespace-nowrap">
                          {formatRupiah(paid)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold whitespace-nowrap text-rose-600">
                          {remaining > 0 ? formatRupiah(remaining) : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${b.status === 'LUNAS'
                                ? 'bg-emerald-100 text-emerald-800'
                                : b.status === 'CICILAN'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                              }`}
                          >
                            {b.status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap space-x-1.5">
                          {remaining > 0 && (
                            <button
                              type="button"
                              onClick={() => openProofModal(b)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-[11px] transition"
                              title="Konfirmasi & Kirim Bukti Transfer"
                            >
                              Bayar / Bukti
                            </button>
                          )}
                          {canDownloadSlip && (
                            <button
                              type="button"
                              onClick={() => openSppSlip(b)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-emerald-700 text-white font-semibold text-[11px] transition"
                              title="Lihat & Unduh Slip PNG"
                            >
                              <Download className="w-3 h-3" /> PNG
                            </button>
                          )}
                          {!canDownloadSlip && remaining <= 0 && (
                            <span className="text-[10px] text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {hasMoreBills && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => setSppVisibleCount((c) => c + 24)}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-white border border-slate-200 hover:border-emerald-300 text-xs font-semibold text-slate-700 hover:text-emerald-800 transition"
                >
                  Muat Lebih Banyak ({filteredBills.length - displayedBills.length} tersisa)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {proofBill && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="spp-proof-modal-title"
          onMouseDown={(e) => {
            proofBackdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (proofBackdropMouseDownRef.current && e.target === e.currentTarget) {
              closeProofModal();
            }
            proofBackdropMouseDownRef.current = false;
          }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/55 backdrop-blur-xs p-0 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <form
            ref={proofDialogRef}
            onSubmit={handleSubmitProof}
            className="w-full sm:max-w-md max-h-[90dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-slate-200 text-xs my-auto"
          >
            {/* Sticky Header */}
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h3 id="spp-proof-modal-title" className="text-base font-bold text-slate-900">
                  Kirim Bukti Transfer SPP
                </h3>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">
                  {proofBill.title || proofBill.fee_type?.name || 'SPP'}
                </p>
              </div>
              <button
                type="button"
                disabled={proofSubmitting}
                onClick={closeProofModal}
                aria-label="Tutup modal bukti transfer"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
              {proofMsg && (
                <div
                  role={proofMsg.type === 'err' ? 'alert' : 'status'}
                  className={`p-3 rounded-xl border break-words ${proofMsg.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                >
                  {proofMsg.text}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="proof-amount-input" className="block font-semibold text-slate-700 mb-1">
                    Nominal Transfer (Rp) *
                  </label>
                  <input
                    id="proof-amount-input"
                    type="number"
                    inputMode="numeric"
                    required
                    min={1000}
                    step={1}
                    disabled={proofSubmitting || proofSubmittedOk}
                    value={proofForm.amount_claimed}
                    onChange={(e) =>
                      setProofForm({ ...proofForm, amount_claimed: e.target.value })
                    }
                    className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm sm:text-xs font-mono tabular-nums disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                  />
                  <p className="text-[10px] text-slate-500 mt-1 tabular-nums">
                    Sisa tagihan:{' '}
                    <strong className="text-slate-700">
                      {formatRupiah(
                        Math.max(
                          0,
                          (Number(proofBill.amount) || 0) - (Number(proofBill.paid_amount) || 0)
                        )
                      )}
                    </strong>
                  </p>
                </div>
                <div>
                  <label htmlFor="proof-method-select" className="block font-semibold text-slate-700 mb-1">
                    Metode *
                  </label>
                  <select
                    id="proof-method-select"
                    disabled={proofSubmitting || proofSubmittedOk}
                    value={proofForm.payment_method}
                    onChange={(e) =>
                      setProofForm({
                        ...proofForm,
                        payment_method: e.target.value as 'TRANSFER' | 'QRIS',
                      })
                    }
                    className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm sm:text-xs bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                  >
                    <option value="TRANSFER">Transfer Bank</option>
                    <option value="QRIS">QRIS</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="proof-date-input" className="block font-semibold text-slate-700 mb-1">
                  Tanggal Transfer *
                </label>
                <input
                  id="proof-date-input"
                  type="date"
                  required
                  max={todayIso}
                  disabled={proofSubmitting || proofSubmittedOk}
                  value={proofForm.transfer_date}
                  onChange={(e) => setProofForm({ ...proofForm, transfer_date: e.target.value })}
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
              </div>
              <div>
                <label htmlFor="proof-url-input" className="block font-semibold text-slate-700 mb-1">
                  URL Bukti Transfer (Foto/PDF) *
                </label>
                <input
                  id="proof-url-input"
                  type="url"
                  required
                  disabled={proofSubmitting || proofSubmittedOk}
                  value={proofForm.proof_file_url}
                  onChange={(e) => setProofForm({ ...proofForm, proof_file_url: e.target.value })}
                  placeholder="https://..."
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
              </div>
              <div>
                <label htmlFor="proof-notes-input" className="block font-semibold text-slate-700 mb-1">
                  Catatan (Opsional)
                </label>
                <input
                  id="proof-notes-input"
                  maxLength={500}
                  disabled={proofSubmitting || proofSubmittedOk}
                  value={proofForm.notes}
                  onChange={(e) => setProofForm({ ...proofForm, notes: e.target.value })}
                  placeholder="mis. Transfer via BSI a.n. ..."
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-sm sm:text-xs disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={proofSubmitting}
                onClick={closeProofModal}
                className="min-h-[44px] sm:min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-700 font-semibold transition"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={proofSubmitting || proofSubmittedOk}
                aria-busy={proofSubmitting || undefined}
                className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold transition"
              >
                {proofSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{proofSubmitting ? 'Mengirim...' : 'Kirim Bukti Transfer'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
