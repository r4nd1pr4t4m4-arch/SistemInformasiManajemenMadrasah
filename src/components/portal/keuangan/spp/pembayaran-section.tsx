'use client';

import { useMemo, useRef, useState } from 'react';
import {
  Banknote,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Receipt,
  Search,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import {
  EmptyState,
  FormFieldFeedback,
  NoSearchResultState,
} from '@/components/ui/state-views';
import type { SppSlipData } from '@/lib/cards/spp-slip-png';
import type {
  BillRow,
  BillStatusFilter,
  PaymentMethod,
  PostSppFn,
  ShowToastFn,
} from './types';

const BILL_PAGE_SIZE = 10;
const MAX_PAYMENT_AMOUNT = 999_999_999_999;
const VALID_PAYMENT_METHODS: PaymentMethod[] = ['TUNAI', 'TRANSFER', 'QRIS'];

const STATUS_LABELS: Record<BillStatusFilter, string> = {
  ALL: 'Semua',
  BELUM_LUNAS: 'Belum Lunas',
  CICILAN: 'Cicilan',
  LUNAS: 'Lunas',
};

interface PayFormState {
  bill_id: string;
  amount_paid: string;
  payment_method: PaymentMethod;
  notes: string;
}

interface PayFormErrors {
  bill_id?: string;
  amount_paid?: string;
  notes?: string;
}

function toPaymentMethod(value: string): PaymentMethod {
  return VALID_PAYMENT_METHODS.includes(value as PaymentMethod)
    ? (value as PaymentMethod)
    : 'TUNAI';
}

function parsePaymentAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 1 || num > MAX_PAYMENT_AMOUNT) return null;
  return num;
}

function formatBillPeriod(b: BillRow): string | null {
  if (!b.billing_month || !b.billing_year) return null;
  return `${String(b.billing_month).padStart(2, '0')}/${b.billing_year}`;
}

interface PembayaranSectionProps {
  canManage: boolean;
  submitting: boolean;
  bills: BillRow[];
  postSpp: PostSppFn;
  showToast: ShowToastFn;
  onOpenSlip: (slip: SppSlipData) => void;
}

export function PembayaranSection({
  canManage,
  submitting,
  bills,
  postSpp,
  showToast,
  onOpenSlip,
}: PembayaranSectionProps) {
  const [billSearch, setBillSearch] = useState('');
  const [billStatusFilter, setBillStatusFilter] = useState<BillStatusFilter>('ALL');
  const [billPage, setBillPage] = useState(1);
  const [payForm, setPayForm] = useState<PayFormState>({
    bill_id: '',
    amount_paid: '',
    payment_method: 'TUNAI',
    notes: '',
  });
  const [payErrors, setPayErrors] = useState<PayFormErrors>({});

  const payFormRef = useRef<HTMLFormElement>(null);
  const payAmountInputRef = useRef<HTMLInputElement>(null);

  const unpaidBills = useMemo(
    () =>
      bills.filter(
        (b) => b.status !== 'LUNAS' && Math.max(0, Number(b.amount) - Number(b.paid_amount)) > 0
      ),
    [bills]
  );

  const selectedUnpaidBill = useMemo(
    () => unpaidBills.find((b) => b.id === payForm.bill_id) || null,
    [unpaidBills, payForm.bill_id]
  );

  const selectedBillRemaining = selectedUnpaidBill
    ? Math.max(0, Number(selectedUnpaidBill.amount) - Number(selectedUnpaidBill.paid_amount))
    : null;

  const statusCounts = useMemo(() => {
    const counts: Record<BillStatusFilter, number> = {
      ALL: bills.length,
      BELUM_LUNAS: 0,
      CICILAN: 0,
      LUNAS: 0,
    };
    for (const b of bills) {
      if (b.status === 'BELUM_LUNAS' || b.status === 'CICILAN' || b.status === 'LUNAS') {
        counts[b.status] += 1;
      }
    }
    return counts;
  }, [bills]);

  const filteredBills = useMemo(() => {
    const q = billSearch.trim().toLowerCase();
    return bills.filter((b) => {
      if (billStatusFilter !== 'ALL' && b.status !== billStatusFilter) return false;
      if (!q) return true;
      return (
        (b.student?.full_name || '').toLowerCase().includes(q) ||
        (b.student?.nis || '').toLowerCase().includes(q) ||
        (b.fee_type?.name || '').toLowerCase().includes(q) ||
        (b.notes || '').toLowerCase().includes(q)
      );
    });
  }, [bills, billStatusFilter, billSearch]);

  const totalBillPages = Math.max(1, Math.ceil(filteredBills.length / BILL_PAGE_SIZE));
  const currentBillPage = Math.min(billPage, totalBillPages);
  const billPageStart = (currentBillPage - 1) * BILL_PAGE_SIZE;
  const pagedBills = useMemo(
    () => filteredBills.slice(billPageStart, billPageStart + BILL_PAGE_SIZE),
    [filteredBills, billPageStart]
  );

  const hasActiveFilter = Boolean(billSearch.trim()) || billStatusFilter !== 'ALL';

  function handleQuickSelectBill(bill: BillRow) {
    if (!canManage || submitting) return;
    const remaining = Math.max(0, Number(bill.amount) - Number(bill.paid_amount));
    if (remaining <= 0 || bill.status === 'LUNAS') return;
    setPayForm((prev) => ({
      ...prev,
      bill_id: bill.id,
      amount_paid: String(remaining),
    }));
    setPayErrors({});
    payFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setTimeout(() => {
      payAmountInputRef.current?.focus();
    }, 150);
  }

  async function handlePaymentSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk mencatat pembayaran.', 'err');
      return;
    }

    const errors: PayFormErrors = {};
    if (!payForm.bill_id || !selectedUnpaidBill) {
      errors.bill_id = 'Pilih tagihan belum lunas yang akan dibayar.';
    }

    const parsedAmount = parsePaymentAmount(payForm.amount_paid);
    if (parsedAmount === null) {
      errors.amount_paid = 'Masukkan nominal pembayaran minimal Rp 1.';
    } else if (selectedBillRemaining !== null && parsedAmount > selectedBillRemaining) {
      errors.amount_paid = `Nominal melebihi sisa tagihan (${formatRupiah(selectedBillRemaining)}).`;
    }

    const trimmedNotes = payForm.notes.trim();
    if (trimmedNotes.length > 500) {
      errors.notes = 'Catatan pembayaran maksimal 500 karakter.';
    }

    setPayErrors(errors);
    const firstError = errors.bill_id || errors.amount_paid || errors.notes;
    if (firstError || parsedAmount === null) {
      showToast(firstError || 'Periksa kembali data pembayaran.', 'err');
      return;
    }

    const ok = await postSpp(
      {
        action: 'RECORD_PAYMENT',
        bill_id: payForm.bill_id,
        amount_paid: parsedAmount,
        payment_method: payForm.payment_method,
        notes: trimmedNotes || null,
      },
      'Pembayaran SPP/Komite berhasil dicatat.'
    );
    if (ok) {
      setPayForm({
        bill_id: '',
        amount_paid: '',
        payment_method: payForm.payment_method,
        notes: '',
      });
      setPayErrors({});
    }
  }

  const payAmountPreview = parsePaymentAmount(payForm.amount_paid);

  return (
    <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-5 min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900">
            {canManage ? 'Catat Pembayaran & Daftar Tagihan' : 'Daftar Tagihan SPP & Komite'}
          </h2>
          {hasActiveFilter && (
            <p className="text-[11px] text-slate-500 mt-0.5">
              Menampilkan {filteredBills.length} dari {bills.length} total tagihan tercatat
            </p>
          )}
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-50 border border-rose-200/70 text-xs font-semibold text-rose-700 tabular-nums self-start sm:self-auto shrink-0">
          {unpaidBills.length} tagihan belum lunas
        </span>
      </div>

      {canManage && (
        <form
          ref={payFormRef}
          onSubmit={handlePaymentSubmit}
          noValidate
          className="space-y-3 bg-slate-50/90 border border-slate-200/80 p-4 rounded-2xl"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
            <div className="sm:col-span-2 lg:col-span-5 min-w-0">
              <label
                htmlFor="pay-bill"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Tagihan Belum Lunas <span className="text-rose-500">*</span>
              </label>
              <select
                id="pay-bill"
                required
                disabled={submitting || unpaidBills.length === 0}
                aria-invalid={Boolean(payErrors.bill_id) || undefined}
                aria-describedby={payErrors.bill_id ? 'pay-bill-error' : undefined}
                value={payForm.bill_id}
                onChange={(e) => {
                  const selected = unpaidBills.find((b) => b.id === e.target.value);
                  const remaining = selected
                    ? Math.max(1, Number(selected.amount) - Number(selected.paid_amount))
                    : '';
                  setPayForm({
                    ...payForm,
                    bill_id: e.target.value,
                    amount_paid: remaining === '' ? '' : String(remaining),
                  });
                  setPayErrors((prev) => ({
                    ...prev,
                    bill_id: undefined,
                    amount_paid: undefined,
                  }));
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-100"
              >
                <option value="">
                  {unpaidBills.length === 0
                    ? '-- Semua Tagihan Sudah Lunas --'
                    : '-- Pilih Tagihan Belum Lunas --'}
                </option>
                {unpaidBills.map((b) => {
                  const period = formatBillPeriod(b);
                  return (
                    <option key={b.id} value={b.id}>
                      {b.student?.full_name || 'Siswa'} — {b.fee_type?.name || 'SPP'}
                      {period ? ` (${period})` : ''} • Sisa:{' '}
                      {formatRupiah(Math.max(0, Number(b.amount) - Number(b.paid_amount)))}
                    </option>
                  );
                })}
              </select>
              <FormFieldFeedback id="pay-bill-error" error={payErrors.bill_id} />
            </div>

            <div className="lg:col-span-3 min-w-0">
              <label
                htmlFor="pay-amount"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Nominal Bayar (Rp) <span className="text-rose-500">*</span>
              </label>
              <input
                ref={payAmountInputRef}
                id="pay-amount"
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={selectedBillRemaining ?? MAX_PAYMENT_AMOUNT}
                step="any"
                disabled={submitting || !selectedUnpaidBill}
                placeholder="0"
                aria-invalid={Boolean(payErrors.amount_paid) || undefined}
                aria-describedby={payErrors.amount_paid ? 'pay-amount-error' : 'pay-amount-hint'}
                value={payForm.amount_paid}
                onChange={(e) => {
                  setPayForm({ ...payForm, amount_paid: e.target.value });
                  if (payErrors.amount_paid) {
                    setPayErrors((prev) => ({ ...prev, amount_paid: undefined }));
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-100"
              />
              {payErrors.amount_paid ? (
                <FormFieldFeedback id="pay-amount-error" error={payErrors.amount_paid} />
              ) : (
                <p id="pay-amount-hint" className="mt-1 text-[11px] text-slate-500 tabular-nums">
                  {payAmountPreview !== null ? (
                    <span className="font-semibold text-emerald-700">
                      {formatRupiah(payAmountPreview)}
                    </span>
                  ) : (
                    'Pilih tagihan terlebih dahulu'
                  )}
                </p>
              )}
            </div>

            <div className="lg:col-span-2 min-w-0">
              <label
                htmlFor="pay-method"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Metode
              </label>
              <select
                id="pay-method"
                disabled={submitting}
                value={payForm.payment_method}
                onChange={(e) =>
                  setPayForm({
                    ...payForm,
                    payment_method: toPaymentMethod(e.target.value),
                  })
                }
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-100"
              >
                <option value="TUNAI">Tunai</option>
                <option value="TRANSFER">Transfer</option>
                <option value="QRIS">QRIS</option>
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-2 flex items-start lg:pt-[22px]">
              <button
                type="submit"
                disabled={submitting || unpaidBills.length === 0}
                aria-busy={submitting || undefined}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold rounded-xl text-xs py-2.5 px-3 transition shadow-xs"
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Banknote className="w-3.5 h-3.5" />
                )}
                {submitting ? 'Memproses...' : 'Catat Bayar'}
              </button>
            </div>
          </div>

          {selectedUnpaidBill && selectedBillRemaining !== null && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2.5 border-t border-slate-200/70 text-[11px]">
              <div className="text-slate-600 min-w-0 break-words">
                Sisa tagihan{' '}
                <strong className="text-slate-900">{selectedUnpaidBill.student?.full_name}</strong>:{' '}
                <strong className="font-mono text-slate-900 tabular-nums">
                  {formatRupiah(selectedBillRemaining)}
                </strong>
                {payAmountPreview !== null && payAmountPreview <= selectedBillRemaining && (
                  <span className="ml-1.5 font-semibold text-emerald-700">
                    {payAmountPreview === selectedBillRemaining
                      ? '→ Status akan menjadi LUNAS'
                      : `→ Cicilan (sisa ${formatRupiah(selectedBillRemaining - payAmountPreview)})`}
                  </span>
                )}
              </div>
              <div className="w-full sm:w-64 shrink-0">
                <input
                  type="text"
                  maxLength={500}
                  disabled={submitting}
                  placeholder="Catatan kwitansi (opsional)..."
                  aria-label="Catatan pembayaran"
                  value={payForm.notes}
                  onChange={(e) => {
                    setPayForm({ ...payForm, notes: e.target.value });
                    if (payErrors.notes) {
                      setPayErrors((prev) => ({ ...prev, notes: undefined }));
                    }
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
                <FormFieldFeedback error={payErrors.notes} />
              </div>
            </div>
          )}
        </form>
      )}

      <div className="space-y-3 pt-1">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-0 sm:max-w-sm">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={billSearch}
              onChange={(e) => {
                setBillSearch(e.target.value);
                setBillPage(1);
              }}
              placeholder="Cari nama siswa, NIS, jenis biaya, atau catatan..."
              aria-label="Cari daftar tagihan"
              className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
            {billSearch && (
              <button
                type="button"
                onClick={() => {
                  setBillSearch('');
                  setBillPage(1);
                }}
                aria-label="Hapus pencarian tagihan"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {bills.length > 0 && (
            <div
              role="group"
              aria-label="Filter status tagihan"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(['ALL', 'BELUM_LUNAS', 'CICILAN', 'LUNAS'] as const).map((status) => {
                const active = billStatusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setBillStatusFilter(status);
                      setBillPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span>{STATUS_LABELS[status]}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                        active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {statusCounts[status]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {pagedBills.length === 0 ? (
        bills.length === 0 ? (
          <EmptyState
            compact
            icon={<Receipt className="w-5 h-5" />}
            title="Belum Ada Tagihan Tercatat"
            description="Tagihan SPP atau iuran komite yang diterbitkan akan muncul di sini beserta status pembayaran dan slip kwitansinya."
          />
        ) : (
          <NoSearchResultState
            compact
            query={billSearch}
            title="Tagihan Tidak Ditemukan"
            description="Tidak ada tagihan yang cocok dengan kata kunci pencarian atau filter status saat ini."
            onReset={() => {
              setBillSearch('');
              setBillStatusFilter('ALL');
              setBillPage(1);
            }}
          />
        )
      ) : (
        <div className="space-y-2.5">
          {pagedBills.map((b) => {
            const periodLabel = formatBillPeriod(b);
            const remaining = Math.max(0, Number(b.amount) - Number(b.paid_amount));
            const canQuickPay = canManage && b.status !== 'LUNAS' && remaining > 0;
            const canViewSlip =
              Number(b.paid_amount) > 0 || b.status === 'LUNAS' || Boolean(b.is_sibling_exempt);

            return (
              <div
                key={b.id}
                className="modular-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs min-w-0"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-bold text-slate-900 text-sm sm:text-xs break-words">
                      {b.student?.full_name || 'Siswa'}
                      {b.student?.nis ? (
                        <span className="ml-1 font-normal text-[11px] text-slate-400">
                          ({b.student.nis})
                        </span>
                      ) : null}{' '}
                      • {b.fee_type?.name || 'SPP'}
                      {periodLabel ? (
                        <span className="ml-1 font-medium text-slate-500">({periodLabel})</span>
                      ) : null}
                    </p>
                    {b.is_sibling_exempt && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold text-[10px]">
                        Gratis Saudara
                      </span>
                    )}
                  </div>
                  <p className="text-slate-600 tabular-nums break-words">
                    Tagihan:{' '}
                    {b.is_sibling_exempt && b.original_amount ? (
                      <>
                        <span className="line-through text-slate-400 mr-1">
                          {formatRupiah(Number(b.original_amount))}
                        </span>
                        <span className="font-semibold text-emerald-700">Rp 0</span>
                      </>
                    ) : (
                      <span className="font-semibold text-slate-800">
                        {formatRupiah(Number(b.amount) || 0)}
                      </span>
                    )}{' '}
                    • Dibayar:{' '}
                    <span className="font-semibold text-emerald-700">
                      {formatRupiah(Number(b.paid_amount) || 0)}
                    </span>
                    {remaining > 0 && (
                      <>
                        {' '}
                        • Sisa:{' '}
                        <span className="font-semibold text-rose-600">
                          {formatRupiah(remaining)}
                        </span>
                      </>
                    )}
                  </p>
                  {b.notes && (
                    <p className="text-[11px] text-slate-400 break-words">{b.notes}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10px] font-bold shrink-0 ${
                      b.status === 'LUNAS'
                        ? 'bg-emerald-100 text-emerald-700'
                        : b.status === 'CICILAN'
                        ? 'bg-amber-100 text-amber-700'
                        : 'bg-rose-100 text-rose-700'
                    }`}
                  >
                    {STATUS_LABELS[b.status as BillStatusFilter] || b.status}
                  </span>

                  <div className="flex items-center gap-1.5">
                    {canQuickPay && (
                      <button
                        type="button"
                        disabled={submitting}
                        onClick={() => handleQuickSelectBill(b)}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold text-[11px] transition shadow-xs"
                        title="Pilih tagihan ini untuk dicatat pembayarannya"
                      >
                        <Banknote className="w-3.5 h-3.5" />
                        Bayar
                      </button>
                    )}

                    {canViewSlip && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenSlip({
                            billId: b.id,
                            studentName: b.student?.full_name || 'Siswa',
                            studentNis: b.student?.nis || null,
                            feeName: b.fee_type?.name || 'SPP / Iuran',
                            feeCategory: b.fee_type?.category || null,
                            periodLabel,
                            amount: Number(b.amount) || 0,
                            originalAmount: b.original_amount ?? null,
                            discountAmount: b.discount_amount ?? null,
                            isSiblingExempt: Boolean(b.is_sibling_exempt),
                            paidAmount: Number(b.paid_amount) || 0,
                            status: b.status,
                            notes: b.notes || null,
                          })
                        }
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white font-semibold text-[11px] transition shadow-xs"
                        title="Lihat & Unduh Slip PNG"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Slip PNG
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {filteredBills.length > BILL_PAGE_SIZE && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-3 border-t border-slate-200/70 text-xs text-slate-500">
          <span className="tabular-nums">
            Menampilkan <strong className="text-slate-700">{billPageStart + 1}</strong>–
            <strong className="text-slate-700">
              {Math.min(billPageStart + BILL_PAGE_SIZE, filteredBills.length)}
            </strong>{' '}
            dari <strong className="text-slate-700">{filteredBills.length}</strong> tagihan
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setBillPage((p) => Math.max(1, p - 1))}
              disabled={currentBillPage <= 1}
              aria-label="Halaman tagihan sebelumnya"
              className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Sebelumnya</span>
            </button>
            <span className="px-2 font-semibold text-slate-700 tabular-nums">
              {currentBillPage} / {totalBillPages}
            </span>
            <button
              type="button"
              onClick={() => setBillPage((p) => Math.min(totalBillPages, p + 1))}
              disabled={currentBillPage >= totalBillPages}
              aria-label="Halaman tagihan berikutnya"
              className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-45 transition"
            >
              <span>Berikutnya</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
