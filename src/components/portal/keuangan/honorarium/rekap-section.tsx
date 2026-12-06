'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { parseDecimalInput } from '@/lib/validation/decimal';
import { DecimalInput } from '@/components/ui/decimal-input';
import { EmptyState, NoSearchResultState } from '@/components/ui/state-views';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type { HonorariumSlipData } from '@/lib/cards/honorarium-slip-png';
import {
  MONTH_OPTIONS,
  type CallHonorApiFn,
  type HonorariumRow,
  type ShowToastFn,
  type TeacherOption,
} from './types';

const REKAP_PAGE_SIZE = 15;
const MAX_TOTAL_JTM = 500;
const MAX_ALLOWANCE_AMOUNT = 100_000_000;

type HonorStatus = 'DRAFT' | 'APPROVED' | 'PAID';

interface EditHonorariumFormState {
  total_jtm: string;
  rate_per_jtm: string;
  additional_duty_allowance: string;
  transport_allowance: string;
  status: HonorStatus;
}

const INITIAL_EDIT_FORM: EditHonorariumFormState = {
  total_jtm: '0',
  rate_per_jtm: '0',
  additional_duty_allowance: '0',
  transport_allowance: '0',
  status: 'DRAFT',
};

interface RekapSectionProps {
  canManage: boolean;
  teachers: TeacherOption[];
  honorariums: HonorariumRow[];
  ratePerJtm: number;
  refreshing: boolean;
  submittingAction: string | null;
  onRefresh: () => void;
  onOpenSlip: (slip: HonorariumSlipData) => void;
  callHonorApi: CallHonorApiFn;
  showToast: ShowToastFn;
}

export function RekapSection({
  canManage,
  teachers,
  honorariums,
  ratePerJtm,
  refreshing,
  submittingAction,
  onRefresh,
  onOpenSlip,
  callHonorApi,
  showToast,
}: RekapSectionProps) {
  const [genForm, setGenForm] = useState(() => {
    const now = new Date();
    return {
      teacher_id: '',
      period_month: now.getMonth() + 1,
      period_year: now.getFullYear(),
    };
  });
  const [rekapSearch, setRekapSearch] = useState('');
  const [rekapStatusFilter, setRekapStatusFilter] = useState<'ALL' | HonorStatus>('ALL');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingHonorarium, setEditingHonorarium] = useState<HonorariumRow | null>(null);
  const [editForm, setEditForm] = useState<EditHonorariumFormState>(INITIAL_EDIT_FORM);
  const [deleteTargetIds, setDeleteTargetIds] = useState<string[] | null>(null);

  const editModalRef = useRef<HTMLDivElement>(null);
  const deleteModalRef = useRef<HTMLDivElement>(null);

  const isEditModalOpen = Boolean(canManage && editingHonorarium);
  const deleteTargetItems = useMemo(() => {
    if (!canManage || !deleteTargetIds || deleteTargetIds.length === 0) return [];
    const targetSet = new Set(deleteTargetIds);
    return honorariums.filter((h) => targetSet.has(h.id));
  }, [canManage, deleteTargetIds, honorariums]);
  const isDeleteModalOpen = deleteTargetItems.length > 0;

  useFocusTrap(editModalRef, isEditModalOpen);
  useFocusTrap(deleteModalRef, isDeleteModalOpen);

  const closeEditModal = useCallback(
    (force = false) => {
      if (!force && submittingAction) return;
      setEditingHonorarium(null);
      setEditForm(INITIAL_EDIT_FORM);
    },
    [submittingAction]
  );

  const closeDeleteModal = useCallback(
    (force = false) => {
      if (!force && submittingAction) return;
      setDeleteTargetIds(null);
    },
    [submittingAction]
  );

  useEffect(() => {
    if (!isEditModalOpen && !isDeleteModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submittingAction) return;
      if (isDeleteModalOpen) {
        closeDeleteModal();
      } else if (isEditModalOpen) {
        closeEditModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isEditModalOpen, isDeleteModalOpen, submittingAction, closeEditModal, closeDeleteModal]);

  const statusCounts = useMemo(() => {
    const counts = { ALL: honorariums.length, DRAFT: 0, APPROVED: 0, PAID: 0 };
    for (const h of honorariums) {
      if (h.status === 'DRAFT') counts.DRAFT += 1;
      else if (h.status === 'APPROVED') counts.APPROVED += 1;
      else if (h.status === 'PAID') counts.PAID += 1;
    }
    return counts;
  }, [honorariums]);

  const filteredHonorariums = useMemo(() => {
    const q = rekapSearch.trim().toLowerCase();
    return honorariums.filter((h) => {
      if (rekapStatusFilter !== 'ALL' && h.status !== rekapStatusFilter) return false;
      if (q) {
        const name = (h.teacher?.full_name || '').toLowerCase();
        const periodStr = `${h.period_month}/${h.period_year}`;
        const monthName = (
          MONTH_OPTIONS.find((m) => m.value === h.period_month)?.label || ''
        ).toLowerCase();
        if (!name.includes(q) && !periodStr.includes(q) && !monthName.includes(q)) return false;
      }
      return true;
    });
  }, [honorariums, rekapSearch, rekapStatusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredHonorariums.length / REKAP_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedHonorariums = useMemo(() => {
    const start = (safePage - 1) * REKAP_PAGE_SIZE;
    return filteredHonorariums.slice(start, start + REKAP_PAGE_SIZE);
  }, [filteredHonorariums, safePage]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedHonorariumsList = useMemo(() => {
    if (!canManage || selectedIdSet.size === 0) return [];
    return honorariums.filter((h) => selectedIdSet.has(h.id));
  }, [canManage, honorariums, selectedIdSet]);

  const allFilteredSelected = useMemo(() => {
    if (filteredHonorariums.length === 0) return false;
    return filteredHonorariums.every((h) => selectedIdSet.has(h.id));
  }, [filteredHonorariums, selectedIdSet]);

  const editPreview = useMemo(() => {
    const totalJtm = parseDecimalInput(editForm.total_jtm) ?? NaN;
    const rate = Number(editForm.rate_per_jtm);
    const dutyAllowance = Number(editForm.additional_duty_allowance);
    const transportAllowance = Number(editForm.transport_allowance);

    const safeJtm = Number.isFinite(totalJtm) && totalJtm >= 0 ? totalJtm : 0;
    const safeRate = Number.isFinite(rate) && rate >= 0 ? rate : 0;
    const safeDuty = Number.isFinite(dutyAllowance) && dutyAllowance >= 0 ? dutyAllowance : 0;
    const safeTransport =
      Number.isFinite(transportAllowance) && transportAllowance >= 0 ? transportAllowance : 0;

    const jtmHonorariumAmount = Math.round(safeJtm * safeRate);
    const totalAmount = jtmHonorariumAmount + safeDuty + safeTransport;
    return {
      jtmHonorariumAmount,
      totalAmount,
    };
  }, [editForm]);

  const rekapSummary = useMemo(() => {
    let totalNominal = 0;
    let paidCount = 0;
    for (const h of honorariums) {
      totalNominal += Number(h.total_amount ?? 0);
      if (h.status === 'PAID') paidCount += 1;
    }
    return { totalNominal, paidCount };
  }, [honorariums]);

  function toggleSelection(id: string) {
    if (!canManage || submittingAction) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function handleToggleSelectAllFiltered() {
    if (!canManage || submittingAction) return;
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredHonorariums.map((h) => h.id));
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
      return;
    }
    setSelectedIds((prev) => {
      const merged = new Set(prev);
      for (const h of filteredHonorariums) {
        merged.add(h.id);
      }
      return Array.from(merged);
    });
  }

  function openEditModal(h: HonorariumRow) {
    if (!canManage || submittingAction) return;
    const normalizedStatus: HonorStatus =
      h.status === 'PAID' || h.status === 'APPROVED' ? h.status : 'DRAFT';
    setEditingHonorarium(h);
    setEditForm({
      total_jtm: String(Number(h.total_jtm ?? 0)),
      rate_per_jtm: String(Number(h.rate_per_jtm ?? ratePerJtm)),
      additional_duty_allowance: String(Number(h.additional_duty_allowance ?? 0)),
      transport_allowance: String(Number(h.transport_allowance ?? 0)),
      status: normalizedStatus,
    });
  }

  function handleStatusChange(h: HonorariumRow, nextValue: string) {
    if (!canManage || submittingAction) return;
    if (nextValue !== 'DRAFT' && nextValue !== 'APPROVED' && nextValue !== 'PAID') return;
    if (nextValue === h.status) return;
    void callHonorApi(
      'PATCH',
      {
        action: 'UPDATE_STATUS',
        honorarium_id: h.id,
        status: nextValue,
      },
      'Status honorarium diperbarui.'
    );
  }

  async function handleSaveEditHonorarium(e: FormEvent) {
    e.preventDefault();
    if (!canManage || !editingHonorarium || submittingAction) return;

    const totalJtm = parseDecimalInput(editForm.total_jtm) ?? NaN;
    const rate = editForm.rate_per_jtm.trim() === '' ? NaN : Number(editForm.rate_per_jtm);
    const dutyAllowance =
      editForm.additional_duty_allowance.trim() === ''
        ? NaN
        : Number(editForm.additional_duty_allowance);
    const transportAllowance =
      editForm.transport_allowance.trim() === '' ? NaN : Number(editForm.transport_allowance);

    if (
      !Number.isFinite(totalJtm) ||
      totalJtm < 0 ||
      totalJtm > MAX_TOTAL_JTM ||
      !Number.isFinite(rate) ||
      rate < 0 ||
      rate > MAX_ALLOWANCE_AMOUNT ||
      !Number.isFinite(dutyAllowance) ||
      dutyAllowance < 0 ||
      dutyAllowance > MAX_ALLOWANCE_AMOUNT ||
      !Number.isFinite(transportAllowance) ||
      transportAllowance < 0 ||
      transportAllowance > MAX_ALLOWANCE_AMOUNT
    ) {
      showToast(
        `Nilai tidak valid. JTM maksimal ${MAX_TOTAL_JTM} dan nominal maksimal ${formatRupiah(MAX_ALLOWANCE_AMOUNT)}.`,
        'error'
      );
      return;
    }

    const ok = await callHonorApi(
      'PATCH',
      {
        action: 'UPDATE_HONORARIUM',
        honorarium_id: editingHonorarium.id,
        total_jtm: totalJtm,
        rate_per_jtm: Math.round(rate),
        additional_duty_allowance: Math.round(dutyAllowance),
        transport_allowance: Math.round(transportAllowance),
        status: editForm.status,
      },
      'Data honorarium guru berhasil diperbarui.'
    );
    if (ok) {
      closeEditModal(true);
    }
  }

  async function handleConfirmDeleteHonorariums() {
    if (!canManage || deleteTargetItems.length === 0 || submittingAction) return;
    const ids = deleteTargetItems.map((h) => h.id);
    const ok = await callHonorApi(
      'DELETE',
      {
        action: 'DELETE_HONORARIUMS',
        ids,
      },
      ids.length === 1
        ? 'Data honorarium guru berhasil dihapus.'
        : `${ids.length} data honorarium guru berhasil dihapus.`
    );
    if (ok) {
      const deletedSet = new Set(ids);
      setSelectedIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      closeDeleteModal(true);
    }
  }

  async function handleGenerateHonorarium(e: FormEvent) {
    e.preventDefault();
    if (!canManage || submittingAction) return;
    if (!genForm.teacher_id) {
      showToast('Pilih guru terlebih dahulu.', 'error');
      return;
    }
    if (
      !Number.isInteger(genForm.period_month) ||
      genForm.period_month < 1 ||
      genForm.period_month > 12
    ) {
      showToast('Bulan periode harus antara 1 sampai 12.', 'error');
      return;
    }
    if (
      !Number.isInteger(genForm.period_year) ||
      genForm.period_year < 2020 ||
      genForm.period_year > 2100
    ) {
      showToast('Tahun periode harus antara 2020 sampai 2100.', 'error');
      return;
    }
    await callHonorApi(
      'POST',
      { action: 'GENERATE_HONORARIUM', ...genForm },
      'Honorarium guru berhasil dihitung dari JTM & tunjangan.'
    );
  }

  return (
    <div className="space-y-6 min-w-0">
      <div className="glass-card rounded-3xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 min-w-0">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <Coins className="w-5 h-5 text-amber-600 shrink-0" />
              <span>Rekap &amp; Slip Honorarium Guru</span>
            </h1>
            {!canManage && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
                <ShieldAlert className="w-3 h-3" /> Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Hitung honorarium bulanan dari akumulasi JTM, tunjangan tugas tambahan, dan tunjangan
            transport, lalu cetak atau ubah status pembayaran slip.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          <div className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200/80 text-[11px] tabular-nums">
            <span className="text-slate-500">Total: </span>
            <span className="font-bold font-mono text-emerald-800">
              {formatRupiah(rekapSummary.totalNominal)}
            </span>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px] tabular-nums">
            <span className="text-slate-500">Lunas (PAID): </span>
            <span className="font-bold text-slate-800">
              {rekapSummary.paidCount}/{honorariums.length}
            </span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing || Boolean(submittingAction)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition disabled:opacity-60"
            title="Muat ulang rekap honorarium dari server"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Segarkan</span>
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-6 items-start min-w-0">
        {canManage && (
          <div className="lg:col-span-5 glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
            <div className="space-y-0.5">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Coins className="w-4 h-4 text-amber-600 shrink-0" />
                <span>Generate Honorarium Bulanan</span>
              </h2>
              <p className="text-[11px] text-slate-500">
                Jika slip berstatus DRAFT pada periode yang sama sudah ada, sistem akan menghitung
                ulang dan memperbarui nominalnya.
              </p>
            </div>

            <form onSubmit={handleGenerateHonorarium} noValidate className="space-y-3.5">
              <div className="space-y-1">
                <label
                  htmlFor="honor-gen-teacher"
                  className="block text-[11px] font-semibold text-slate-700"
                >
                  Nama Guru
                </label>
                <select
                  id="honor-gen-teacher"
                  required
                  disabled={Boolean(submittingAction)}
                  value={genForm.teacher_id}
                  onChange={(e) => setGenForm({ ...genForm, teacher_id: e.target.value })}
                  className="w-full min-w-0 min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                >
                  <option value="">-- Pilih Guru --</option>
                  {teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.full_name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label
                    htmlFor="honor-gen-month"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Bulan Periode
                  </label>
                  <select
                    id="honor-gen-month"
                    disabled={Boolean(submittingAction)}
                    value={genForm.period_month}
                    onChange={(e) =>
                      setGenForm({ ...genForm, period_month: Number(e.target.value) })
                    }
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                  >
                    {MONTH_OPTIONS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="honor-gen-year"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Tahun Periode
                  </label>
                  <input
                    id="honor-gen-year"
                    type="number"
                    inputMode="numeric"
                    min={2020}
                    max={2100}
                    step={1}
                    required
                    disabled={Boolean(submittingAction)}
                    value={genForm.period_year}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setGenForm({
                        ...genForm,
                        period_year: Number.isFinite(val) ? Math.trunc(val) : new Date().getFullYear(),
                      });
                    }}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={Boolean(submittingAction) || !genForm.teacher_id}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition disabled:opacity-60"
              >
                {submittingAction === 'GENERATE_HONORARIUM' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Coins className="w-3.5 h-3.5" />
                )}
                <span>Hitung &amp; Simpan Slip Honorarium</span>
              </button>
            </form>
          </div>
        )}

        <div
          className={`${canManage ? 'lg:col-span-7' : 'lg:col-span-12'} glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 tabular-nums">
              Rekap Honorarium Guru ({filteredHonorariums.length})
            </h2>

            <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Filter status honorarium">
              {(
                [
                  { key: 'ALL', label: 'Semua' },
                  { key: 'DRAFT', label: 'DRAFT' },
                  { key: 'APPROVED', label: 'APPROVED' },
                  { key: 'PAID', label: 'PAID' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  aria-pressed={rekapStatusFilter === tab.key}
                  onClick={() => {
                    setRekapStatusFilter(tab.key);
                    setPage(1);
                  }}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold tabular-nums transition ${
                    rekapStatusFilter === tab.key
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                  }`}
                >
                  {tab.label} ({statusCounts[tab.key]})
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <label htmlFor="honor-rekap-search" className="sr-only">
              Cari nama guru atau periode
            </label>
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="honor-rekap-search"
              type="search"
              value={rekapSearch}
              onChange={(e) => {
                setRekapSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama guru, bulan, atau periode (mis. 11/2026)..."
              className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white pl-8 pr-9 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
            />
            {rekapSearch && (
              <button
                type="button"
                onClick={() => {
                  setRekapSearch('');
                  setPage(1);
                }}
                aria-label="Hapus pencarian rekap honorarium"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {canManage && filteredHonorariums.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/80 px-3 py-2 text-xs">
              <label className="inline-flex items-center gap-2 cursor-pointer select-none text-slate-700 font-medium min-h-[32px]">
                <input
                  type="checkbox"
                  checked={allFilteredSelected}
                  onChange={handleToggleSelectAllFiltered}
                  disabled={Boolean(submittingAction)}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 accent-emerald-600"
                />
                <span className="tabular-nums">Pilih Semua ({filteredHonorariums.length})</span>
              </label>

              {selectedHonorariumsList.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    disabled={Boolean(submittingAction)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-600 text-[11px] font-semibold transition disabled:opacity-60"
                  >
                    Batal Pilih
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDeleteTargetIds(selectedHonorariumsList.map((h) => h.id))
                    }
                    disabled={Boolean(submittingAction)}
                    className="min-h-[34px] inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition disabled:opacity-60"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span className="tabular-nums">
                      Hapus Terpilih ({selectedHonorariumsList.length})
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {filteredHonorariums.length === 0 ? (
            honorariums.length === 0 ? (
              <EmptyState
                icon={<Coins className="w-6 h-6" />}
                title="Belum ada slip honorarium"
                description="Gunakan formulir Generate Honorarium Bulanan untuk menghitung slip honorarium guru pertama."
              />
            ) : (
              <NoSearchResultState
                query={rekapSearch || rekapStatusFilter}
                onReset={() => {
                  setRekapSearch('');
                  setRekapStatusFilter('ALL');
                  setPage(1);
                }}
              />
            )
          ) : (
            <>
              <div className="space-y-2.5">
                {paginatedHonorariums.map((h) => {
                  const monthName =
                    MONTH_OPTIONS.find((m) => m.value === h.period_month)?.label ||
                    String(h.period_month);
                  const statusBadgeClass =
                    h.status === 'PAID'
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : h.status === 'APPROVED'
                        ? 'bg-sky-50 text-sky-700 border-sky-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200';
                  const isSelected = selectedIdSet.has(h.id);

                  return (
                    <div
                      key={h.id}
                      className={`modular-card rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs transition min-w-0 ${
                        isSelected ? 'ring-1 ring-emerald-400 bg-emerald-50/30' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        {canManage && (
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelection(h.id)}
                            disabled={Boolean(submittingAction)}
                            aria-label={`Pilih honorarium ${h.teacher?.full_name || 'GTK'} periode ${monthName} ${h.period_year}`}
                            className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 accent-emerald-600"
                          />
                        )}
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-bold text-slate-900 break-words">
                            {h.teacher?.full_name || 'GTK'}{' '}
                            <span className="font-medium text-slate-500">
                              ({monthName} {h.period_year})
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-500 break-words tabular-nums">
                            {h.total_jtm} JTM ({formatRupiah(Number(h.jtm_honorarium_amount))}) +
                            Tunjangan ({formatRupiah(Number(h.additional_duty_allowance))}) +
                            Transport ({formatRupiah(Number(h.transport_allowance ?? 0))})
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2 flex-wrap shrink-0">
                        <span className="font-bold font-mono tabular-nums text-emerald-700 text-sm">
                          {formatRupiah(Number(h.total_amount))}
                        </span>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenSlip({
                                id: h.id,
                                teacherName: h.teacher?.full_name || 'GTK',
                                teacherNip: h.teacher?.nip || null,
                                homeDistanceKm: h.teacher?.home_distance_km ?? null,
                                periodMonth: h.period_month,
                                periodYear: h.period_year,
                                teachingJtm: Number(h.teaching_jtm) || 0,
                                substituteJtm: Number(h.substitute_jtm) || 0,
                                examSupervisorJtm: Number(h.exam_supervisor_jtm) || 0,
                                examCommitteeJtm: Number(h.exam_committee_jtm) || 0,
                                eventJtm: Number(h.event_jtm) || 0,
                                picketJtm: Number(h.picket_jtm) || 0,
                                ceremonyJtm: Number(h.ceremony_jtm) || 0,
                                paidHolidayJtm: Number(h.paid_holiday_jtm) || 0,
                                totalJtm: Number(h.total_jtm) || 0,
                                ratePerJtm: Number(h.rate_per_jtm) || ratePerJtm,
                                jtmHonorariumAmount: Number(h.jtm_honorarium_amount) || 0,
                                additionalDutyAllowance: Number(h.additional_duty_allowance) || 0,
                                transportAllowance: Number(h.transport_allowance) || 0,
                                totalAmount: Number(h.total_amount) || 0,
                                status: h.status,
                                dutyItems: h.items || [],
                              })
                            }
                            className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-emerald-700 text-white font-semibold text-[11px] transition"
                            title="Lihat & Unduh Slip PNG / PDF"
                          >
                            <Download className="w-3 h-3" /> Slip
                          </button>
                          {canManage ? (
                            <>
                              <select
                                aria-label={`Status honorarium ${h.teacher?.full_name || 'GTK'}`}
                                disabled={Boolean(submittingAction)}
                                value={h.status}
                                onChange={(e) => handleStatusChange(h, e.target.value)}
                                className={`min-h-[34px] rounded-lg border px-2 py-1.5 text-[11px] font-semibold disabled:opacity-60 ${statusBadgeClass}`}
                              >
                                <option value="DRAFT">DRAFT</option>
                                <option value="APPROVED">APPROVED</option>
                                <option value="PAID">PAID</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => openEditModal(h)}
                                disabled={Boolean(submittingAction)}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-amber-50 hover:border-amber-300 text-slate-600 hover:text-amber-700 transition disabled:opacity-60"
                                title="Edit Honorarium"
                                aria-label={`Edit honorarium ${h.teacher?.full_name || 'GTK'}`}
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTargetIds([h.id])}
                                disabled={Boolean(submittingAction)}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white hover:bg-rose-50 hover:border-rose-300 text-slate-600 hover:text-rose-700 transition disabled:opacity-60"
                                title="Hapus Honorarium"
                                aria-label={`Hapus honorarium ${h.teacher?.full_name || 'GTK'}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          ) : (
                            <span
                              className={`px-2.5 py-1 rounded-full border text-[11px] font-semibold ${statusBadgeClass}`}
                            >
                              {h.status}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                  <p className="text-[11px] text-slate-500 tabular-nums">
                    Halaman <span className="font-semibold text-slate-800">{safePage}</span> dari{' '}
                    <span className="font-semibold text-slate-800">{totalPages}</span> (
                    {filteredHonorariums.length} slip)
                  </p>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition disabled:opacity-50"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Sebelumnya</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      disabled={safePage >= totalPages}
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

      {isEditModalOpen && editingHonorarium && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-honorarium-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditModal();
          }}
        >
          <div
            ref={editModalRef}
            className="w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl bg-white border border-slate-200 shadow-xl my-auto"
          >
            <div className="flex items-start justify-between gap-3 p-5 sm:p-6 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <Pencil className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 id="edit-honorarium-modal-title" className="text-sm font-bold text-slate-900">
                    Edit Honorarium Guru
                  </h3>
                  <p className="text-[11px] text-slate-500 truncate">
                    {editingHonorarium.teacher?.full_name || 'GTK'} ·{' '}
                    {MONTH_OPTIONS.find((m) => m.value === editingHonorarium.period_month)?.label ||
                      editingHonorarium.period_month}{' '}
                    {editingHonorarium.period_year}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => closeEditModal()}
                disabled={Boolean(submittingAction)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
                aria-label="Tutup modal edit"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveEditHonorarium}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 sm:p-6 space-y-3.5 overflow-y-auto flex-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="edit-honor-total-jtm"
                      className="block text-[11px] font-semibold text-slate-700"
                    >
                      Total JTM
                    </label>
                    <DecimalInput
                      id="edit-honor-total-jtm"
                      maxDecimals={2}
                      required
                      disabled={Boolean(submittingAction)}
                      value={editForm.total_jtm}
                      onValueChange={(next) =>
                        setEditForm((prev) => ({ ...prev, total_jtm: next }))
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="edit-honor-rate-jtm"
                      className="block text-[11px] font-semibold text-slate-700"
                    >
                      Tarif per JTM (Rp)
                    </label>
                    <input
                      id="edit-honor-rate-jtm"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={MAX_ALLOWANCE_AMOUNT}
                      step="1"
                      required
                      disabled={Boolean(submittingAction)}
                      value={editForm.rate_per_jtm}
                      onChange={(e) =>
                        setEditForm((prev) => ({ ...prev, rate_per_jtm: e.target.value }))
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="edit-honor-duty"
                      className="block text-[11px] font-semibold text-slate-700"
                    >
                      Tunjangan Tugas Tambahan (Rp)
                    </label>
                    <input
                      id="edit-honor-duty"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={MAX_ALLOWANCE_AMOUNT}
                      step="1"
                      required
                      disabled={Boolean(submittingAction)}
                      value={editForm.additional_duty_allowance}
                      onChange={(e) =>
                        setEditForm((prev) => ({
                          ...prev,
                          additional_duty_allowance: e.target.value,
                        }))
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="edit-honor-transport"
                      className="block text-[11px] font-semibold text-slate-700"
                    >
                      Tunjangan Transport (Rp)
                    </label>
                    <input
                      id="edit-honor-transport"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={MAX_ALLOWANCE_AMOUNT}
                      step="1"
                      required
                      disabled={Boolean(submittingAction)}
                      value={editForm.transport_allowance}
                      onChange={(e) =>
                        setEditForm((prev) => ({ ...prev, transport_allowance: e.target.value }))
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="edit-honor-status"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Status Pembayaran
                  </label>
                  <select
                    id="edit-honor-status"
                    disabled={Boolean(submittingAction)}
                    value={editForm.status}
                    onChange={(e) =>
                      setEditForm((prev) => ({
                        ...prev,
                        status: e.target.value as HonorStatus,
                      }))
                    }
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100"
                  >
                    <option value="DRAFT">DRAFT</option>
                    <option value="APPROVED">APPROVED</option>
                    <option value="PAID">PAID</option>
                  </select>
                </div>

                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-3.5 space-y-1.5 text-xs tabular-nums">
                  <div className="flex items-center justify-between gap-2 text-slate-600">
                    <span>Honor JTM (JTM × Tarif)</span>
                    <span className="font-mono font-semibold text-slate-800 shrink-0">
                      {formatRupiah(editPreview.jtmHonorariumAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-emerald-200/80">
                    <span className="font-bold text-slate-900">Total Honorarium</span>
                    <span className="font-mono font-bold text-sm text-emerald-700 shrink-0">
                      {formatRupiah(editPreview.totalAmount)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 p-4 sm:p-5 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  onClick={() => closeEditModal()}
                  disabled={Boolean(submittingAction)}
                  className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={Boolean(submittingAction)}
                  className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-xs font-semibold text-white transition"
                >
                  {submittingAction === 'UPDATE_HONORARIUM' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  <span>Simpan Perubahan</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {isDeleteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-honorarium-modal-title"
          aria-describedby="delete-honorarium-modal-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteModal();
          }}
        >
          <div
            ref={deleteModalRef}
            className="w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-2xl bg-white border border-slate-200 shadow-xl my-auto"
          >
            <div className="flex items-start justify-between gap-3 p-5 sm:p-6 border-b border-slate-100 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3
                    id="delete-honorarium-modal-title"
                    className="text-sm font-bold text-slate-900"
                  >
                    {deleteTargetItems.length === 1
                      ? 'Hapus Data Honorarium Guru'
                      : `Hapus ${deleteTargetItems.length} Data Honorarium Guru`}
                  </h3>
                  <p id="delete-honorarium-modal-desc" className="text-[11px] text-slate-500">
                    {deleteTargetItems.length === 1
                      ? 'Slip honorarium dan rincian tunjangannya akan dihapus secara permanen.'
                      : 'Seluruh slip honorarium terpilih beserta rincian tunjangannya akan dihapus permanen.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => closeDeleteModal()}
                disabled={Boolean(submittingAction)}
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
                aria-label="Tutup modal hapus"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 overflow-y-auto flex-1">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-2 text-xs">
                {deleteTargetItems.map((item) => {
                  const mLabel =
                    MONTH_OPTIONS.find((m) => m.value === item.period_month)?.label ||
                    String(item.period_month);
                  return (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200/70 last:border-b-0 last:pb-0"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          {item.teacher?.full_name || 'GTK'}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          Periode {mLabel} {item.period_year} · Status {item.status}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums font-bold text-emerald-700 shrink-0">
                        {formatRupiah(Number(item.total_amount))}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 p-4 sm:p-5 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={() => closeDeleteModal()}
                disabled={Boolean(submittingAction)}
                className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteHonorariums}
                disabled={Boolean(submittingAction)}
                className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-xs font-semibold text-white transition"
              >
                {submittingAction === 'DELETE_HONORARIUMS' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {deleteTargetItems.length === 1
                    ? 'Hapus Honorarium'
                    : `Hapus ${deleteTargetItems.length} Honorarium`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
