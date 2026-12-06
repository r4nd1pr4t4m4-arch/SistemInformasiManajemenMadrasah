'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  FileDown,
  Lock,
  Loader2,
  Receipt,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import {
  getFundingSourceLabel,
  INDONESIAN_MONTHS,
  type FinanceTerminology,
} from '@/lib/domain/finance-terminology';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { EmptyState } from '@/components/ui/state-views';
import {
  exportMonthlyClosingCertificatePdf,
  formatRupiah,
  getTodayWibIso,
  type CashbookRow,
  type FinancePermissions,
  type InstitutionInfo,
  type MonthlyClosingRow,
  type SubsidiarySummary,
} from './types';

export function SubsidiaryLedgersSection({
  entries,
  summary,
  terminology,
  permissions,
  onMarkTaxPaid,
}: {
  entries: CashbookRow[];
  summary: SubsidiarySummary;
  terminology: FinanceTerminology;
  permissions: FinancePermissions;
  onMarkTaxPaid: (entryId: string, ntpn: string, paidDate: string) => Promise<boolean | void>;
}) {
  const [subTab, setSubTab] = useState<'TUNAI' | 'BANK' | 'PAJAK'>('TUNAI');
  const [taxModalEntry, setTaxModalEntry] = useState<CashbookRow | null>(null);
  const [ntpnInput, setNtpnInput] = useState('');
  const [paidDateInput, setPaidDateInput] = useState(() => getTodayWibIso());
  const [savingTax, setSavingTax] = useState(false);

  const taxModalRef = useRef<HTMLDivElement>(null);

  const canManageTaxEntry = useCallback(
    (row: CashbookRow) =>
      !row.is_month_closed &&
      (permissions.canManageAll ||
        (permissions.canManageKomiteOnly && row.funding_source === 'KOMITE')),
    [permissions.canManageAll, permissions.canManageKomiteOnly]
  );

  const isTaxModalOpen = Boolean(taxModalEntry && canManageTaxEntry(taxModalEntry));
  useFocusTrap(taxModalRef, isTaxModalOpen);

  const closeTaxModal = useCallback(
    (force = false) => {
      if (!force && savingTax) return;
      setTaxModalEntry(null);
      setNtpnInput('');
      setPaidDateInput(getTodayWibIso());
    },
    [savingTax]
  );

  useEffect(() => {
    if (!isTaxModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingTax) {
        closeTaxModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isTaxModalOpen, savingTax, closeTaxModal]);

  const tunaiEntries = useMemo(
    () => entries.filter((e) => e.payment_channel === 'TUNAI'),
    [entries]
  );
  const bankEntries = useMemo(
    () => entries.filter((e) => e.payment_channel === 'BANK' || e.payment_channel === 'NON_TUNAI'),
    [entries]
  );
  const taxEntries = useMemo(
    () => entries.filter((e) => e.tax_type !== 'NONE' && e.tax_amount > 0),
    [entries]
  );

  async function handleConfirmTaxPaid() {
    if (!taxModalEntry || savingTax || !canManageTaxEntry(taxModalEntry)) return;
    setSavingTax(true);
    try {
      const ok = await onMarkTaxPaid(taxModalEntry.id, ntpnInput.trim(), paidDateInput);
      if (ok !== false) {
        closeTaxModal(true);
      }
    } finally {
      setSavingTax(false);
    }
  }

  return (
    <div className="space-y-5 min-w-0">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 min-w-0" role="group" aria-label="Pilih buku pembantu">
        <button
          type="button"
          aria-pressed={subTab === 'TUNAI'}
          onClick={() => setSubTab('TUNAI')}
          className={`text-left rounded-2xl p-4 border transition min-w-0 ${
            subTab === 'TUNAI'
              ? 'border-emerald-500 bg-emerald-50/70 shadow-sm'
              : 'border-slate-200 bg-white hover:border-emerald-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-600">
            <span>Buku Pembantu Kas Tunai</span>
            <Banknote className="w-4 h-4 text-emerald-600 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-slate-900 mt-2 tabular-nums break-words">
            {formatRupiah(summary.tunai.balance)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
            Masuk {formatRupiah(summary.tunai.totalIn)} • Keluar {formatRupiah(summary.tunai.totalOut)}
          </p>
        </button>

        <button
          type="button"
          aria-pressed={subTab === 'BANK'}
          onClick={() => setSubTab('BANK')}
          className={`text-left rounded-2xl p-4 border transition min-w-0 ${
            subTab === 'BANK'
              ? 'border-blue-500 bg-blue-50/70 shadow-sm'
              : 'border-slate-200 bg-white hover:border-blue-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-600">
            <span>Buku Pembantu Bank &amp; Non-Tunai</span>
            <Building2 className="w-4 h-4 text-blue-600 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-slate-900 mt-2 tabular-nums break-words">
            {formatRupiah(summary.bank.balance + summary.nonTunai.balance)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
            Masuk {formatRupiah(summary.bank.totalIn + summary.nonTunai.totalIn)} • Keluar{' '}
            {formatRupiah(summary.bank.totalOut + summary.nonTunai.totalOut)}
          </p>
        </button>

        <button
          type="button"
          aria-pressed={subTab === 'PAJAK'}
          onClick={() => setSubTab('PAJAK')}
          className={`text-left rounded-2xl p-4 border transition min-w-0 ${
            subTab === 'PAJAK'
              ? 'border-amber-500 bg-amber-50/70 shadow-sm'
              : 'border-slate-200 bg-white hover:border-amber-300'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-slate-600">
            <span>Buku Pembantu Pajak (PPN/PPh)</span>
            <Receipt className="w-4 h-4 text-amber-600 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-amber-700 mt-2 tabular-nums break-words">
            {formatRupiah(summary.pajak.totalUnpaid)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 tabular-nums">
            Belum setor ({summary.pajak.unpaidCount} item) • Sudah setor{' '}
            {formatRupiah(summary.pajak.totalPaid)}
          </p>
        </button>
      </div>

      {subTab !== 'PAJAK' ? (
        <div className="glass-card rounded-2xl p-5 min-w-0 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 tabular-nums">
            {subTab === 'TUNAI'
              ? `Mutasi Buku Pembantu Kas Tunai (${tunaiEntries.length} entri)`
              : `Mutasi Buku Pembantu Bank & Non-Tunai (${bankEntries.length} entri)`}
          </h3>
          {(subTab === 'TUNAI' ? tunaiEntries : bankEntries).length === 0 ? (
            <EmptyState
              icon={subTab === 'TUNAI' ? <Banknote className="w-6 h-6" /> : <Building2 className="w-6 h-6" />}
              title="Belum ada mutasi buku pembantu"
              description="Belum ada transaksi pada buku pembantu ini untuk filter aktif."
            />
          ) : (
            <div className="overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0">
              <table className="w-full min-w-[640px] text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Sumber Dana</th>
                    <th className="py-2 pr-3">Kanal</th>
                    <th className="py-2 pr-3">Uraian &amp; Referensi</th>
                    <th className="py-2 pr-3 text-right">Masuk (Debit)</th>
                    <th className="py-2 text-right">Keluar (Kredit)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(subTab === 'TUNAI' ? tunaiEntries : bankEntries).map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 whitespace-nowrap font-medium text-slate-700 tabular-nums">
                        {row.entry_date}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold text-[10px]">
                          {getFundingSourceLabel(row.funding_source, terminology)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap text-slate-600">
                        {row.payment_channel}
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-slate-900 break-words">{row.description}</p>
                        <p className="text-[10px] text-slate-500">
                          {row.category}
                          {row.reference_no ? ` • Ref: ${row.reference_no}` : ''}
                        </p>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-semibold text-emerald-700 whitespace-nowrap tabular-nums">
                        {row.entry_type === 'MASUK' ? formatRupiah(row.amount) : '-'}
                      </td>
                      <td className="py-2.5 text-right font-semibold text-rose-700 whitespace-nowrap tabular-nums">
                        {row.entry_type === 'KELUAR' ? formatRupiah(row.amount) : '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="glass-card rounded-2xl p-5 min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 tabular-nums">
                Buku Pembantu Pajak ({taxEntries.length} transaksi berpajak)
              </h3>
              <p className="text-[11px] text-slate-500">
                Rekap pemungutan &amp; penyetoran PPN, PPh 21, PPh 22, PPh 23, dan Pajak Daerah.
              </p>
            </div>
          </div>

          {taxEntries.length === 0 ? (
            <EmptyState
              icon={<Receipt className="w-6 h-6" />}
              title="Belum ada transaksi berpajak"
              description="Belum ada transaksi BKU yang memiliki catatan pajak pada filter aktif."
            />
          ) : (
            <div className="overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0">
              <table className="w-full min-w-[680px] text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Tanggal</th>
                    <th className="py-2 pr-3">Uraian Transaksi</th>
                    <th className="py-2 pr-3">Jenis Pajak</th>
                    <th className="py-2 pr-3 text-right">Nominal Pajak</th>
                    <th className="py-2 pr-3">Status &amp; NTPN</th>
                    <th className="py-2 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {taxEntries.map((row) => {
                    const canEditRow = canManageTaxEntry(row);

                    return (
                      <tr key={row.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3 whitespace-nowrap text-slate-700 tabular-nums">
                          {row.entry_date}
                        </td>
                        <td className="py-2.5 pr-3">
                          <p className="font-semibold text-slate-900 break-words">{row.description}</p>
                          <p className="text-[10px] text-slate-500 tabular-nums">
                            {getFundingSourceLabel(row.funding_source, terminology)} • Nilai Transaksi{' '}
                            {formatRupiah(row.amount)}
                          </p>
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold text-[10px]">
                            {row.tax_type}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-right font-bold text-slate-900 whitespace-nowrap tabular-nums">
                          {formatRupiah(row.tax_amount)}
                        </td>
                        <td className="py-2.5 pr-3">
                          {row.tax_status === 'SUDAH_SETOR' ? (
                            <div>
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold text-[10px]">
                                <CheckCircle2 className="w-3 h-3" /> Sudah Setor
                              </span>
                              {row.tax_ntpn && (
                                <p className="text-[10px] text-slate-500 mt-0.5">
                                  NTPN: <span className="font-mono">{row.tax_ntpn}</span>
                                  {row.tax_paid_date ? ` (${row.tax_paid_date})` : ''}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold text-[10px]">
                              <AlertTriangle className="w-3 h-3" /> Belum Setor
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap">
                          {row.tax_status !== 'SUDAH_SETOR' && canEditRow ? (
                            <button
                              type="button"
                              onClick={() => {
                                setTaxModalEntry(row);
                                setNtpnInput(row.tax_ntpn || '');
                                setPaidDateInput(getTodayWibIso());
                              }}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold hover:bg-emerald-700 transition"
                            >
                              Catat Setor Pajak
                            </button>
                          ) : row.is_month_closed ? (
                            <span className="text-[10px] text-slate-400 inline-flex items-center gap-1">
                              <Lock className="w-3 h-3" /> Terkunci
                            </span>
                          ) : (
                            <span className="text-[10px] text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {isTaxModalOpen && taxModalEntry && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="tax-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeTaxModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={taxModalRef}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 p-5 border-b border-slate-100 shrink-0">
              <h4 id="tax-modal-title" className="text-sm font-bold text-slate-900">
                Catat Penyetoran Pajak (NTPN)
              </h4>
              <button
                type="button"
                disabled={savingTax}
                onClick={() => closeTaxModal()}
                aria-label="Tutup modal setor pajak"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs space-y-1">
                <p className="font-semibold text-slate-800 break-words">{taxModalEntry.description}</p>
                <p className="text-slate-600 tabular-nums">
                  {taxModalEntry.tax_type} • Nominal:{' '}
                  <strong className="text-slate-900">{formatRupiah(taxModalEntry.tax_amount)}</strong>
                </p>
              </div>
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="tax-modal-ntpn"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Nomor NTPN / Kode Billing (Opsional)
                  </label>
                  <input
                    id="tax-modal-ntpn"
                    type="text"
                    disabled={savingTax}
                    value={ntpnInput}
                    onChange={(e) => setNtpnInput(e.target.value)}
                    placeholder="Contoh: 1A2B3C4D5E6F7G8H"
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="tax-modal-date"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Tanggal Setor Pajak
                  </label>
                  <input
                    id="tax-modal-date"
                    type="date"
                    disabled={savingTax}
                    value={paidDateInput}
                    onChange={(e) => setPaidDateInput(e.target.value)}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                  />
                </div>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 p-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={savingTax}
                onClick={() => closeTaxModal()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={savingTax}
                onClick={() => void handleConfirmTaxPaid()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
              >
                {savingTax && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Simpan &amp; Tandai Sudah Setor
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function MonthlyClosingSection({
  fiscalYear,
  closings,
  terminology,
  permissions,
  institution,
  onCloseMonth,
  onReopenMonth,
}: {
  fiscalYear: number;
  closings: MonthlyClosingRow[];
  terminology: FinanceTerminology;
  permissions: FinancePermissions;
  institution: InstitutionInfo;
  onCloseMonth: (payload: {
    fiscal_year: number;
    month: number;
    funding_source: string;
    notes: string;
  }) => Promise<boolean | void>;
  onReopenMonth: (closingId: string, reason: string) => Promise<boolean | void>;
}) {
  const [targetMonth, setTargetMonth] = useState<number>(() => new Date().getMonth() + 1);
  const [targetSource, setTargetSource] = useState<string>(
    permissions.canManageKomiteOnly ? 'KOMITE' : 'ALL'
  );
  const [notes, setNotes] = useState('');
  const [closingBusy, setClosingBusy] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);

  const [reopenTarget, setReopenTarget] = useState<MonthlyClosingRow | null>(null);
  const [reopenReason, setReopenReason] = useState('');
  const [reopening, setReopening] = useState(false);

  const reopenModalRef = useRef<HTMLDivElement>(null);
  const isReopenModalOpen = Boolean(permissions.canReopenClosing && reopenTarget);
  useFocusTrap(reopenModalRef, isReopenModalOpen);

  const closeReopenModal = useCallback(
    (force = false) => {
      if (!force && reopening) return;
      setReopenTarget(null);
      setReopenReason('');
    },
    [reopening]
  );

  useEffect(() => {
    if (!isReopenModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !reopening) {
        closeReopenModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isReopenModalOpen, reopening, closeReopenModal]);

  async function handleCloseSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (closingBusy || !permissions.canCloseMonth) return;
    setClosingBusy(true);
    try {
      const ok = await onCloseMonth({
        fiscal_year: fiscalYear,
        month: targetMonth,
        funding_source: permissions.canManageKomiteOnly ? 'KOMITE' : targetSource,
        notes: notes.trim(),
      });
      if (ok !== false) {
        setNotes('');
      }
    } finally {
      setClosingBusy(false);
    }
  }

  async function handleConfirmReopen() {
    if (!permissions.canReopenClosing || !reopenTarget || reopening || reopenReason.trim().length < 10)
      return;
    setReopening(true);
    try {
      const ok = await onReopenMonth(reopenTarget.id, reopenReason.trim());
      if (ok !== false) {
        closeReopenModal(true);
      }
    } finally {
      setReopening(false);
    }
  }

  async function handleExportClosingPdf(c: MonthlyClosingRow) {
    if (exportingId) return;
    setExportingId(c.id);
    try {
      await exportMonthlyClosingCertificatePdf({
        closing: c,
        terminology,
        institution,
      });
    } finally {
      setExportingId(null);
    }
  }

  return (
    <div className="space-y-5 min-w-0">
      {permissions.canCloseMonth && (
        <form onSubmit={handleCloseSubmit} className="glass-card rounded-2xl p-5 space-y-4 min-w-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Tutup Buku Bulanan &amp; Berita Acara Pemeriksaan Kas ({fiscalYear})</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Menutup bulan akan mengunci transaksi BKU agar tidak berubah tidak sengaja dan
                menerbitkan kode verifikasi QR resmi (`/verifikasi`). Hanya {terminology.headLabel}{' '}
                atau Superadmin yang dapat membuka kunci kembali dengan alasan tercatat di Audit Log.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label
                htmlFor="closing-month"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Bulan Tutup Buku
              </label>
              <select
                id="closing-month"
                disabled={closingBusy}
                value={targetMonth}
                onChange={(e) => setTargetMonth(Number(e.target.value))}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
              >
                {INDONESIAN_MONTHS.map((label, idx) => (
                  <option key={label} value={idx + 1}>
                    {idx + 1}. {label} {fiscalYear}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="closing-source"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Cakupan Sumber Dana
              </label>
              <select
                id="closing-source"
                value={permissions.canManageKomiteOnly ? 'KOMITE' : targetSource}
                disabled={permissions.canManageKomiteOnly || closingBusy}
                onChange={(e) => setTargetSource(e.target.value)}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
              >
                {!permissions.canManageKomiteOnly && (
                  <option value="ALL">Semua Sumber Dana (Konsolidasi)</option>
                )}
                {terminology.fundingSources.map((src) => (
                  <option key={src.code} value={src.code}>
                    {src.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="closing-notes"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Catatan Pemeriksaan Kas (Opsional)
              </label>
              <input
                id="closing-notes"
                type="text"
                disabled={closingBusy}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Contoh: Saldo kas fisik & rekening koran bank telah cocok 100%"
                className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={closingBusy}
              className="w-full sm:w-auto min-h-[42px] px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 transition inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {closingBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              Sahkan &amp; Kunci Tutup Buku Bulan Ini
            </button>
          </div>
        </form>
      )}

      <div className="glass-card rounded-2xl p-5 min-w-0 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 tabular-nums">
          Riwayat Tutup Buku Bulanan ({closings.length} catatan)
        </h3>
        {closings.length === 0 ? (
          <EmptyState
            icon={<Lock className="w-6 h-6" />}
            title="Belum ada tutup buku bulanan"
            description="Belum ada periode yang ditutup buku pada tahun anggaran ini."
          />
        ) : (
          <div className="overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0">
            <table className="w-full min-w-[700px] text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Periode</th>
                  <th className="py-2 pr-3">Sumber Dana</th>
                  <th className="py-2 pr-3 text-right">Saldo Akhir</th>
                  <th className="py-2 pr-3">Kas Tunai / Bank</th>
                  <th className="py-2 pr-3">Status &amp; Kode QR</th>
                  <th className="py-2 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {closings.map((c) => {
                  const monthName = INDONESIAN_MONTHS[(c.month || 1) - 1] || String(c.month);
                  const isClosed = c.status === 'CLOSED';
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 whitespace-nowrap font-bold text-slate-900">
                        {monthName} {c.fiscal_year}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        {c.funding_source === 'ALL'
                          ? 'Semua Sumber Dana'
                          : getFundingSourceLabel(c.funding_source, terminology)}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-bold text-emerald-700 whitespace-nowrap tabular-nums">
                        {formatRupiah(c.closing_balance)}
                      </td>
                      <td className="py-2.5 pr-3 text-[11px] text-slate-600 whitespace-nowrap tabular-nums">
                        Tunai {formatRupiah(c.cash_on_hand)} • Bank {formatRupiah(c.bank_balance)}
                      </td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isClosed
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {isClosed ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                          {isClosed ? 'TERKUNCI' : `DIBUKA (${c.reopen_count}x)`}
                        </span>
                        {c.verification_code && (
                          <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                            QR: {c.verification_code}
                          </p>
                        )}
                        {c.last_reopen_reason && !isClosed && (
                          <p className="text-[10px] text-amber-700 mt-0.5 break-words">
                            Alasan reopen: {c.last_reopen_reason}
                          </p>
                        )}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={exportingId === c.id}
                            onClick={() => void handleExportClosingPdf(c)}
                            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-semibold hover:bg-emerald-100 inline-flex items-center gap-1 transition disabled:opacity-60"
                          >
                            {exportingId === c.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FileDown className="w-3.5 h-3.5" />
                            )}
                            BA PDF
                          </button>
                          {isClosed && permissions.canReopenClosing && (
                            <button
                              type="button"
                              onClick={() => {
                                setReopenTarget(c);
                                setReopenReason('');
                              }}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-semibold hover:bg-amber-100 inline-flex items-center gap-1 transition"
                            >
                              <Unlock className="w-3.5 h-3.5" /> Buka Kunci
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {isReopenModalOpen && reopenTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="reopen-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeReopenModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={reopenModalRef}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 p-5 border-b border-slate-100 shrink-0">
              <h4
                id="reopen-modal-title"
                className="text-sm font-bold text-slate-900 flex items-center gap-1.5"
              >
                <Unlock className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Buka Kunci Tutup Buku (Audit Log)</span>
              </h4>
              <button
                type="button"
                disabled={reopening}
                onClick={() => closeReopenModal()}
                aria-label="Tutup modal buka kunci"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <p className="text-xs text-slate-600">
                Anda akan membuka kunci Buku Kas periode{' '}
                <strong>
                  {INDONESIAN_MONTHS[(reopenTarget.month || 1) - 1]} {reopenTarget.fiscal_year}
                </strong>
                . Alasan pembukaan kunci wajib diisi dan akan dicatat permanen di Audit Log Keamanan.
              </p>
              <div>
                <label
                  htmlFor="reopen-reason-input"
                  className="block text-[11px] font-semibold text-slate-700 mb-1"
                >
                  Alasan Wajib Pembukaan Kunci (min. 10 karakter)
                </label>
                <textarea
                  id="reopen-reason-input"
                  rows={3}
                  disabled={reopening}
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="Jelaskan kesalahan pencatatan atau dokumen SPJ susulan yang perlu dikoreksi..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-600 disabled:bg-slate-100"
                />
                <p className="text-[10px] text-slate-400 mt-1 tabular-nums">
                  {reopenReason.trim().length}/10 karakter minimum
                </p>
              </div>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 p-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={reopening}
                onClick={() => closeReopenModal()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={reopening || reopenReason.trim().length < 10}
                onClick={() => void handleConfirmReopen()}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
              >
                {reopening && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Konfirmasi Buka Kunci
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
