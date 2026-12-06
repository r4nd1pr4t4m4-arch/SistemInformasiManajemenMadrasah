'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  Loader2,
  Pencil,
  PlusCircle,
  Receipt,
  Search,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import { isSiblingDiscountCategory } from '@/lib/domain/sibling-discount';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  EmptyState,
  FormFieldFeedback,
  NoSearchResultState,
} from '@/components/ui/state-views';
import {
  FEE_CATEGORY_LABELS,
  type BillRow,
  type BillStatusFilter,
  type FeeCategory,
  type FeeTypeRow,
  type PostSppFn,
  type ShowToastFn,
  type SiblingGroupRow,
  type StudentOption,
} from './types';

const VALID_FEE_CATEGORIES: FeeCategory[] = ['SPP', 'KOMITE', 'UANG_GEDUNG', 'LAINNYA'];
const MAX_FEE_AMOUNT = 999_999_999_999;
const FEE_PAGE_SIZE = 10;

type CategoryFilter = 'ALL' | FeeCategory;

interface FeeFormState {
  name: string;
  category: FeeCategory;
  default_amount: string;
}

interface FeeFormErrors {
  name?: string;
  default_amount?: string;
}

const DEFAULT_CREATE_FORM: FeeFormState = {
  name: '',
  category: 'SPP',
  default_amount: '150000',
};

const EMPTY_EDIT_FORM: FeeFormState = {
  name: '',
  category: 'SPP',
  default_amount: '0',
};

const FEE_CATEGORY_BADGE_STYLES: Record<string, string> = {
  SPP: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  KOMITE: 'bg-sky-50 text-sky-700 border-sky-200/80',
  UANG_GEDUNG: 'bg-amber-50 text-amber-700 border-amber-200/80',
  LAINNYA: 'bg-slate-100 text-slate-700 border-slate-200/80',
};

function toFeeCategory(value: string): FeeCategory {
  return VALID_FEE_CATEGORIES.includes(value as FeeCategory)
    ? (value as FeeCategory)
    : 'LAINNYA';
}

function parseFeeAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > MAX_FEE_AMOUNT) return null;
  return num;
}

function validateFeeForm(form: FeeFormState): {
  errors: FeeFormErrors;
  trimmedName: string;
  parsedAmount: number | null;
} {
  const errors: FeeFormErrors = {};
  const trimmedName = form.name.trim();
  if (trimmedName.length < 2) {
    errors.name = 'Nama jenis biaya minimal 2 karakter.';
  } else if (trimmedName.length > 120) {
    errors.name = 'Nama jenis biaya maksimal 120 karakter.';
  }

  const parsedAmount = parseFeeAmount(form.default_amount);
  if (parsedAmount === null) {
    errors.default_amount = 'Masukkan nominal valid antara Rp 0 hingga Rp 999.999.999.999.';
  }

  return { errors, trimmedName, parsedAmount };
}

interface JenisBiayaSectionProps {
  canManage: boolean;
  submitting: boolean;
  feeTypes: FeeTypeRow[];
  postSpp: PostSppFn;
  showToast: ShowToastFn;
}

export function JenisBiayaSection({
  canManage,
  submitting,
  feeTypes,
  postSpp,
  showToast,
}: JenisBiayaSectionProps) {
  const [feeSearch, setFeeSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  const [feeForm, setFeeForm] = useState<FeeFormState>(DEFAULT_CREATE_FORM);
  const [createErrors, setCreateErrors] = useState<FeeFormErrors>({});

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingFeeType, setEditingFeeType] = useState<FeeTypeRow | null>(null);
  const [editFeeForm, setEditFeeForm] = useState<FeeFormState>(EMPTY_EDIT_FORM);
  const [editErrors, setEditErrors] = useState<FeeFormErrors>({});
  const [deleteTargets, setDeleteTargets] = useState<FeeTypeRow[] | null>(null);

  const editModalRef = useRef<HTMLDivElement>(null);
  const deleteModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(editModalRef, Boolean(editingFeeType && canManage));
  useFocusTrap(deleteModalRef, Boolean(deleteTargets && deleteTargets.length > 0 && canManage));

  const closeEditModal = useCallback(() => {
    if (submitting) return;
    setEditingFeeType(null);
    setEditFeeForm(EMPTY_EDIT_FORM);
    setEditErrors({});
  }, [submitting]);

  const closeDeleteModal = useCallback(() => {
    if (submitting) return;
    setDeleteTargets(null);
  }, [submitting]);

  // Dukungan tombol Escape untuk kedua modal (diblokir saat sedang submit)
  useEffect(() => {
    if (!canManage) return;
    if (!editingFeeType && (!deleteTargets || deleteTargets.length === 0)) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submitting) return;
      if (deleteTargets && deleteTargets.length > 0) {
        setDeleteTargets(null);
      } else if (editingFeeType) {
        setEditingFeeType(null);
        setEditFeeForm(EMPTY_EDIT_FORM);
        setEditErrors({});
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canManage, editingFeeType, deleteTargets, submitting]);

  const categoryCounts = useMemo(() => {
    const counts: Record<CategoryFilter, number> = {
      ALL: feeTypes.length,
      SPP: 0,
      KOMITE: 0,
      UANG_GEDUNG: 0,
      LAINNYA: 0,
    };
    for (const f of feeTypes) {
      const cat = toFeeCategory(f.category);
      counts[cat] += 1;
    }
    return counts;
  }, [feeTypes]);

  const filteredFeeTypes = useMemo(() => {
    const q = feeSearch.trim().toLowerCase();
    return feeTypes.filter((f) => {
      if (categoryFilter !== 'ALL' && toFeeCategory(f.category) !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        f.name.toLowerCase().includes(q) ||
        (FEE_CATEGORY_LABELS[f.category] || f.category).toLowerCase().includes(q)
      );
    });
  }, [feeTypes, feeSearch, categoryFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredFeeTypes.length / FEE_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedFeeTypes = useMemo(() => {
    const start = (safePage - 1) * FEE_PAGE_SIZE;
    return filteredFeeTypes.slice(start, start + FEE_PAGE_SIZE);
  }, [filteredFeeTypes, safePage]);

  const visibleIdSet = useMemo(
    () => new Set(filteredFeeTypes.map((f) => f.id)),
    [filteredFeeTypes]
  );

  const activeSelectedIds = useMemo(
    () => (canManage ? selectedIds.filter((id) => visibleIdSet.has(id)) : []),
    [canManage, selectedIds, visibleIdSet]
  );

  const activeSelectedIdSet = useMemo(() => new Set(activeSelectedIds), [activeSelectedIds]);

  const allVisibleSelected =
    filteredFeeTypes.length > 0 && activeSelectedIds.length === filteredFeeTypes.length;

  const hasActiveFilter = Boolean(feeSearch.trim()) || categoryFilter !== 'ALL';

  function toggleSelectOne(id: string) {
    if (!canManage) return;
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAll() {
    if (!canManage) return;
    if (allVisibleSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIdSet.has(id)));
    } else {
      const visibleIds = filteredFeeTypes.map((f) => f.id);
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  }

  function openEditModal(f: FeeTypeRow) {
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengedit jenis biaya.', 'err');
      return;
    }
    setDeleteTargets(null);
    setEditErrors({});
    setEditingFeeType(f);
    setEditFeeForm({
      name: f.name,
      category: toFeeCategory(f.category),
      default_amount: String(Number(f.default_amount) || 0),
    });
  }

  function openDeleteModal(targets: FeeTypeRow[]) {
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menghapus jenis biaya.', 'err');
      return;
    }
    if (targets.length === 0) return;
    setEditingFeeType(null);
    setDeleteTargets(targets);
  }

  async function handleCreateSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menambah jenis biaya.', 'err');
      return;
    }

    const { errors, trimmedName, parsedAmount } = validateFeeForm(feeForm);
    setCreateErrors(errors);
    if (errors.name || errors.default_amount || parsedAmount === null) {
      showToast(errors.name || errors.default_amount || 'Periksa kembali isian formulir.', 'err');
      return;
    }

    const ok = await postSpp(
      {
        action: 'CREATE_FEE_TYPE',
        name: trimmedName,
        category: feeForm.category,
        default_amount: parsedAmount,
      },
      'Jenis biaya berhasil ditambahkan.'
    );
    if (ok) {
      setFeeForm((prev) => ({ ...prev, name: '' }));
      setCreateErrors({});
    }
  }

  async function handleEditSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || !editingFeeType) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengubah jenis biaya.', 'err');
      return;
    }

    const { errors, trimmedName, parsedAmount } = validateFeeForm(editFeeForm);
    setEditErrors(errors);
    if (errors.name || errors.default_amount || parsedAmount === null) {
      showToast(errors.name || errors.default_amount || 'Periksa kembali isian formulir.', 'err');
      return;
    }

    const ok = await postSpp(
      {
        action: 'UPDATE_FEE_TYPE',
        id: editingFeeType.id,
        name: trimmedName,
        category: editFeeForm.category,
        default_amount: parsedAmount,
      },
      'Jenis biaya berhasil diperbarui.'
    );
    if (ok) {
      setEditingFeeType(null);
      setEditFeeForm(EMPTY_EDIT_FORM);
      setEditErrors({});
    }
  }

  async function handleConfirmDelete() {
    if (submitting || !deleteTargets || deleteTargets.length === 0) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menghapus jenis biaya.', 'err');
      return;
    }

    const ids = deleteTargets.map((t) => t.id);
    const ok = await postSpp(
      { action: 'DELETE_FEE_TYPES', ids },
      ids.length === 1
        ? 'Jenis biaya berhasil dihapus.'
        : `${ids.length} jenis biaya berhasil dihapus.`
    );
    if (ok) {
      const removed = new Set(ids);
      setSelectedIds((prev) => prev.filter((id) => !removed.has(id)));
      setDeleteTargets(null);
    }
  }

  const createAmountPreview = parseFeeAmount(feeForm.default_amount);
  const editAmountPreview = parseFeeAmount(editFeeForm.default_amount);

  return (
    <>
      <div className="grid lg:grid-cols-12 gap-5 sm:gap-6 min-w-0">
        {canManage && (
          <div className="lg:col-span-5 glass-card rounded-3xl p-5 sm:p-6 space-y-4 h-fit min-w-0">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
                <PlusCircle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-slate-900">Tambah Jenis Biaya</h2>
                <p className="text-[11px] text-slate-500">
                  Tetapkan nama, kategori, dan nominal default tagihan.
                </p>
              </div>
            </div>

            <form onSubmit={handleCreateSubmit} noValidate className="space-y-3.5">
              <div>
                <label
                  htmlFor="spp-fee-name"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Nama Jenis Biaya <span className="text-rose-500">*</span>
                </label>
                <input
                  id="spp-fee-name"
                  type="text"
                  required
                  minLength={2}
                  maxLength={120}
                  disabled={submitting}
                  aria-invalid={Boolean(createErrors.name) || undefined}
                  aria-describedby={createErrors.name ? 'spp-fee-name-error' : undefined}
                  placeholder="Mis. SPP Bulanan / Iuran Komite"
                  value={feeForm.name}
                  onChange={(e) => {
                    setFeeForm({ ...feeForm, name: e.target.value });
                    if (createErrors.name) setCreateErrors((prev) => ({ ...prev, name: undefined }));
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                />
                <FormFieldFeedback id="spp-fee-name-error" error={createErrors.name} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="spp-fee-category"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Kategori
                  </label>
                  <select
                    id="spp-fee-category"
                    disabled={submitting}
                    value={feeForm.category}
                    onChange={(e) =>
                      setFeeForm({
                        ...feeForm,
                        category: toFeeCategory(e.target.value),
                      })
                    }
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  >
                    <option value="SPP">SPP</option>
                    <option value="KOMITE">Iuran Komite</option>
                    <option value="UANG_GEDUNG">Uang Gedung</option>
                    <option value="LAINNYA">Lainnya</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="spp-fee-amount"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nominal Default (Rp) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="spp-fee-amount"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={MAX_FEE_AMOUNT}
                    step="any"
                    required
                    disabled={submitting}
                    aria-invalid={Boolean(createErrors.default_amount) || undefined}
                    aria-describedby={
                      createErrors.default_amount ? 'spp-fee-amount-error' : 'spp-fee-amount-hint'
                    }
                    placeholder="0"
                    value={feeForm.default_amount}
                    onChange={(e) => {
                      setFeeForm({ ...feeForm, default_amount: e.target.value });
                      if (createErrors.default_amount) {
                        setCreateErrors((prev) => ({ ...prev, default_amount: undefined }));
                      }
                    }}
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                  {createErrors.default_amount ? (
                    <FormFieldFeedback
                      id="spp-fee-amount-error"
                      error={createErrors.default_amount}
                    />
                  ) : (
                    <p id="spp-fee-amount-hint" className="mt-1 text-[11px] text-slate-500 tabular-nums">
                      Pratinjau:{' '}
                      <span className="font-semibold text-emerald-700">
                        {createAmountPreview !== null ? formatRupiah(createAmountPreview) : '—'}
                      </span>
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
                {submitting ? 'Menyimpan...' : 'Simpan Jenis Biaya'}
              </button>
            </form>
          </div>
        )}

        <div
          className={`${canManage ? 'lg:col-span-7' : 'lg:col-span-12'} glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">
                Daftar Jenis Biaya ({filteredFeeTypes.length})
              </h2>
              {hasActiveFilter && (
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Menampilkan {filteredFeeTypes.length} dari {feeTypes.length} total jenis biaya
                </p>
              )}
            </div>
            <div className="relative w-full sm:w-64 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={feeSearch}
                onChange={(e) => {
                  setFeeSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari nama atau kategori..."
                aria-label="Cari jenis biaya"
                className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
              {feeSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setFeeSearch('');
                    setCurrentPage(1);
                  }}
                  aria-label="Hapus pencarian jenis biaya"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Filter Kategori */}
          {feeTypes.length > 0 && (
            <div
              role="group"
              aria-label="Filter kategori jenis biaya"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(
                [
                  { value: 'ALL', label: 'Semua' },
                  { value: 'SPP', label: 'SPP' },
                  { value: 'KOMITE', label: 'Iuran Komite' },
                  { value: 'UANG_GEDUNG', label: 'Uang Gedung' },
                  { value: 'LAINNYA', label: 'Lainnya' },
                ] as const
              ).map((tab) => {
                const active = categoryFilter === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setCategoryFilter(tab.value);
                      setCurrentPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                      active
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                        active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {categoryCounts[tab.value]}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {canManage && filteredFeeTypes.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-50/90 border border-slate-200/80 text-xs">
              <label className="inline-flex items-center gap-2.5 font-semibold text-slate-700 cursor-pointer select-none min-h-[32px]">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAll}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  Pilih Semua{' '}
                  {activeSelectedIds.length > 0 && (
                    <span className="text-emerald-700 font-bold">
                      ({activeSelectedIds.length} dipilih)
                    </span>
                  )}
                </span>
              </label>
              {activeSelectedIds.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      setSelectedIds((prev) => prev.filter((id) => !visibleIdSet.has(id)))
                    }
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 hover:bg-slate-200/70 disabled:opacity-50 transition"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      openDeleteModal(
                        filteredFeeTypes.filter((f) => activeSelectedIdSet.has(f.id))
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-[11px] font-semibold transition shadow-xs"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus Terpilih ({activeSelectedIds.length})
                  </button>
                </div>
              )}
            </div>
          )}

          {filteredFeeTypes.length === 0 ? (
            feeTypes.length === 0 ? (
              <EmptyState
                compact
                icon={<Tag className="w-5 h-5" />}
                title="Belum Ada Jenis Biaya"
                description={
                  canManage
                    ? 'Tambahkan master jenis biaya (SPP, Iuran Komite, Uang Gedung, atau Lainnya) melalui formulir di samping.'
                    : 'Belum ada master jenis biaya yang terdaftar pada sistem saat ini.'
                }
              />
            ) : (
              <NoSearchResultState
                compact
                query={feeSearch}
                title="Jenis Biaya Tidak Ditemukan"
                description="Tidak ada jenis biaya yang cocok dengan kata kunci atau kategori yang dipilih."
                onReset={() => {
                  setFeeSearch('');
                  setCategoryFilter('ALL');
                  setCurrentPage(1);
                }}
              />
            )
          ) : (
            <>
              <div className="space-y-2.5">
                {paginatedFeeTypes.map((f) => {
                  const isSelected = activeSelectedIdSet.has(f.id);
                  const badgeStyle =
                    FEE_CATEGORY_BADGE_STYLES[f.category] || FEE_CATEGORY_BADGE_STYLES.LAINNYA;
                  return (
                    <div
                      key={f.id}
                      className={`modular-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition min-w-0 ${
                        isSelected ? 'ring-2 ring-emerald-500/40 bg-emerald-50/30' : ''
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {canManage && (
                          <label className="flex items-center justify-center p-1 -m-1 cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectOne(f.id)}
                              aria-label={`Pilih ${f.name}`}
                              className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                            />
                          </label>
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 text-sm sm:text-xs break-words leading-snug">
                            {f.name}
                          </p>
                          <span
                            className={`inline-flex items-center mt-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${badgeStyle}`}
                          >
                            {FEE_CATEGORY_LABELS[f.category] || f.category}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                        <span className="font-mono font-bold text-emerald-700 text-sm tabular-nums">
                          {formatRupiah(Number(f.default_amount) || 0)}
                        </span>
                        {canManage && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => openEditModal(f)}
                              title="Edit jenis biaya"
                              aria-label={`Edit ${f.name}`}
                              className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-slate-200/80 sm:border-transparent text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 hover:border-emerald-200 disabled:opacity-50 transition"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => openDeleteModal([f])}
                              title="Hapus jenis biaya"
                              aria-label={`Hapus ${f.name}`}
                              className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-slate-200/80 sm:border-transparent text-slate-600 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 disabled:opacity-50 transition"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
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
                    {filteredFeeTypes.length} item)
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
      </div>

      {/* Modal Edit Jenis Biaya */}
      {editingFeeType && canManage && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-fee-type-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditModal();
          }}
        >
          <div
            ref={editModalRef}
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden my-auto"
          >
            <div className="flex items-center justify-between gap-2 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <h3 id="edit-fee-type-title" className="text-base font-bold text-slate-900">
                Edit Jenis Biaya
              </h3>
              <button
                type="button"
                disabled={submitting}
                onClick={closeEditModal}
                aria-label="Tutup modal edit jenis biaya"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleEditSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 sm:p-6 space-y-3.5 overflow-y-auto flex-1 min-h-0">
                <div>
                  <label
                    htmlFor="edit-fee-name"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Nama Jenis Biaya <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="edit-fee-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    disabled={submitting}
                    aria-invalid={Boolean(editErrors.name) || undefined}
                    aria-describedby={editErrors.name ? 'edit-fee-name-error' : undefined}
                    value={editFeeForm.name}
                    onChange={(e) => {
                      setEditFeeForm({ ...editFeeForm, name: e.target.value });
                      if (editErrors.name) setEditErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                  <FormFieldFeedback id="edit-fee-name-error" error={editErrors.name} />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="edit-fee-category"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Kategori
                    </label>
                    <select
                      id="edit-fee-category"
                      disabled={submitting}
                      value={editFeeForm.category}
                      onChange={(e) =>
                        setEditFeeForm({
                          ...editFeeForm,
                          category: toFeeCategory(e.target.value),
                        })
                      }
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    >
                      <option value="SPP">SPP</option>
                      <option value="KOMITE">Iuran Komite</option>
                      <option value="UANG_GEDUNG">Uang Gedung</option>
                      <option value="LAINNYA">Lainnya</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="edit-fee-amount"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Nominal Default (Rp) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="edit-fee-amount"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={MAX_FEE_AMOUNT}
                      step="any"
                      required
                      disabled={submitting}
                      aria-invalid={Boolean(editErrors.default_amount) || undefined}
                      aria-describedby={
                        editErrors.default_amount ? 'edit-fee-amount-error' : 'edit-fee-amount-hint'
                      }
                      value={editFeeForm.default_amount}
                      onChange={(e) => {
                        setEditFeeForm({
                          ...editFeeForm,
                          default_amount: e.target.value,
                        });
                        if (editErrors.default_amount) {
                          setEditErrors((prev) => ({ ...prev, default_amount: undefined }));
                        }
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    />
                    {editErrors.default_amount ? (
                      <FormFieldFeedback
                        id="edit-fee-amount-error"
                        error={editErrors.default_amount}
                      />
                    ) : (
                      <p id="edit-fee-amount-hint" className="mt-1 text-[11px] text-slate-500 tabular-nums">
                        Pratinjau:{' '}
                        <span className="font-semibold text-emerald-700">
                          {editAmountPreview !== null ? formatRupiah(editAmountPreview) : '—'}
                        </span>
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={closeEditModal}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Jenis Biaya */}
      {deleteTargets && deleteTargets.length > 0 && canManage && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-fee-type-title"
          aria-describedby="delete-fee-type-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteModal();
          }}
        >
          <div
            ref={deleteModalRef}
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="p-2.5 rounded-2xl bg-rose-100 text-rose-600 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 id="delete-fee-type-title" className="text-base font-bold text-slate-900">
                    {deleteTargets.length === 1
                      ? 'Hapus Jenis Biaya'
                      : `Hapus ${deleteTargets.length} Jenis Biaya`}
                  </h3>
                  <p id="delete-fee-type-desc" className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {deleteTargets.length === 1 ? (
                      <>
                        Anda yakin ingin menghapus jenis biaya{' '}
                        <strong className="text-slate-900 break-words">
                          {deleteTargets[0].name}
                        </strong>
                        ?
                      </>
                    ) : (
                      <>
                        Anda yakin ingin menghapus{' '}
                        <strong className="text-slate-900">
                          {deleteTargets.length} jenis biaya
                        </strong>{' '}
                        yang dipilih?
                      </>
                    )}{' '}
                    Jenis biaya yang masih digunakan oleh tagihan siswa tidak dapat dihapus.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeDeleteModal}
                aria-label="Tutup modal konfirmasi hapus"
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pb-4 sm:px-6 overflow-y-auto flex-1 min-h-0">
              <div className="rounded-2xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/70 max-h-48 overflow-y-auto">
                {deleteTargets.map((item) => (
                  <div
                    key={item.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 break-words">{item.name}</p>
                      <p className="text-[10px] text-slate-500">
                        {FEE_CATEGORY_LABELS[item.category] || item.category}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-slate-700 tabular-nums shrink-0">
                      {formatRupiah(Number(item.default_amount) || 0)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={closeDeleteModal}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                aria-busy={submitting || undefined}
                onClick={handleConfirmDelete}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {submitting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

const BILL_PAGE_SIZE = 10;

interface CreateBillFormState {
  student_id: string;
  fee_type_id: string;
  billing_month: string;
  billing_year: string;
  amount: string;
}

interface CreateBillFormErrors {
  student_id?: string;
  fee_type_id?: string;
  billing_month?: string;
  billing_year?: string;
  amount?: string;
}

interface EditBillFormState {
  billing_month: string;
  billing_year: string;
  amount: string;
  notes: string;
}

interface EditBillFormErrors {
  billing_month?: string;
  billing_year?: string;
  amount?: string;
  notes?: string;
}

const EMPTY_EDIT_BILL_FORM: EditBillFormState = {
  billing_month: '',
  billing_year: '',
  amount: '0',
  notes: '',
};

const BILL_STATUS_LABELS: Record<string, string> = {
  ALL: 'Semua',
  BELUM_LUNAS: 'Belum Lunas',
  CICILAN: 'Cicilan',
  LUNAS: 'Lunas',
};

function parseIntegerInRange(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < min || num > max) return null;
  return num;
}

interface TerbitkanSectionProps {
  canManage: boolean;
  submitting: boolean;
  students: StudentOption[];
  feeTypes: FeeTypeRow[];
  bills: BillRow[];
  siblingGroups: SiblingGroupRow[];
  postSpp: PostSppFn;
  showToast: ShowToastFn;
}

export function TerbitkanSection({
  canManage,
  submitting,
  students,
  feeTypes,
  bills,
  siblingGroups,
  postSpp,
  showToast,
}: TerbitkanSectionProps) {
  const [studentQuery, setStudentQuery] = useState('');
  const [billForm, setBillForm] = useState<CreateBillFormState>(() => ({
    student_id: '',
    fee_type_id: '',
    billing_month: String(new Date().getMonth() + 1),
    billing_year: String(new Date().getFullYear()),
    amount: '150000',
  }));
  const [createErrors, setCreateErrors] = useState<CreateBillFormErrors>({});

  const [billSearch, setBillSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<BillStatusFilter>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  const [selectedBillIds, setSelectedBillIds] = useState<string[]>([]);
  const [editingBill, setEditingBill] = useState<BillRow | null>(null);
  const [editBillForm, setEditBillForm] = useState<EditBillFormState>(EMPTY_EDIT_BILL_FORM);
  const [editErrors, setEditErrors] = useState<EditBillFormErrors>({});
  const [deleteBillTargets, setDeleteBillTargets] = useState<BillRow[] | null>(null);

  const editBillModalRef = useRef<HTMLDivElement>(null);
  const deleteBillModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(editBillModalRef, Boolean(editingBill && canManage));
  useFocusTrap(deleteBillModalRef, Boolean(deleteBillTargets && deleteBillTargets.length > 0 && canManage));

  const closeEditBillModal = useCallback(() => {
    if (submitting) return;
    setEditingBill(null);
    setEditBillForm(EMPTY_EDIT_BILL_FORM);
    setEditErrors({});
  }, [submitting]);

  const closeDeleteBillModal = useCallback(() => {
    if (submitting) return;
    setDeleteBillTargets(null);
  }, [submitting]);

  // Dukungan tombol Escape untuk kedua modal tagihan (diblokir saat submitting)
  useEffect(() => {
    if (!canManage) return;
    if (!editingBill && (!deleteBillTargets || deleteBillTargets.length === 0)) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || submitting) return;
      if (deleteBillTargets && deleteBillTargets.length > 0) {
        setDeleteBillTargets(null);
      } else if (editingBill) {
        setEditingBill(null);
        setEditBillForm(EMPTY_EDIT_BILL_FORM);
        setEditErrors({});
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [canManage, editingBill, deleteBillTargets, submitting]);

  const activeStudents = useMemo(
    () => students.filter((s) => !s.status || s.status === 'AKTIF'),
    [students]
  );

  const filteredStudents = useMemo(() => {
    const q = studentQuery.trim().toLowerCase();
    if (!q) return activeStudents;
    return activeStudents.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        (s.nis ? s.nis.toLowerCase().includes(q) : false)
    );
  }, [activeStudents, studentQuery]);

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
      if (statusFilter !== 'ALL' && b.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (b.student?.full_name || '').toLowerCase().includes(q) ||
        (b.student?.nis || '').toLowerCase().includes(q) ||
        (b.fee_type?.name || '').toLowerCase().includes(q) ||
        (b.notes || '').toLowerCase().includes(q)
      );
    });
  }, [bills, billSearch, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredBills.length / BILL_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedBills = useMemo(() => {
    const start = (safePage - 1) * BILL_PAGE_SIZE;
    return filteredBills.slice(start, start + BILL_PAGE_SIZE);
  }, [filteredBills, safePage]);

  const visibleBillIdSet = useMemo(
    () => new Set(paginatedBills.map((b) => b.id)),
    [paginatedBills]
  );

  const activeSelectedBillIds = useMemo(
    () => (canManage ? selectedBillIds.filter((id) => visibleBillIdSet.has(id)) : []),
    [canManage, selectedBillIds, visibleBillIdSet]
  );

  const activeSelectedBillIdSet = useMemo(
    () => new Set(activeSelectedBillIds),
    [activeSelectedBillIds]
  );

  const allVisibleBillsSelected =
    paginatedBills.length > 0 && activeSelectedBillIds.length === paginatedBills.length;

  const hasActiveFilter = Boolean(billSearch.trim()) || statusFilter !== 'ALL';

  function toggleSelectBill(id: string) {
    if (!canManage) return;
    setSelectedBillIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  function toggleSelectAllBills() {
    if (!canManage) return;
    if (allVisibleBillsSelected) {
      setSelectedBillIds((prev) => prev.filter((id) => !visibleBillIdSet.has(id)));
    } else {
      const visibleIds = paginatedBills.map((b) => b.id);
      setSelectedBillIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  }

  function openEditBillModal(b: BillRow) {
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengedit tagihan.', 'err');
      return;
    }
    setDeleteBillTargets(null);
    setEditErrors({});
    setEditingBill(b);
    setEditBillForm({
      billing_month: b.billing_month != null ? String(b.billing_month) : '',
      billing_year: b.billing_year != null ? String(b.billing_year) : '',
      amount: String(Number(b.amount) || 0),
      notes: b.notes || '',
    });
  }

  function openDeleteBillModal(targets: BillRow[]) {
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menghapus tagihan.', 'err');
      return;
    }
    if (targets.length === 0) return;
    setEditingBill(null);
    setDeleteBillTargets(targets);
  }

  // Check if selected student in individual bill form has sibling exemption
  const { student_id: billStudentId, fee_type_id: billFeeTypeId } = billForm;
  const selectedBillSiblingStatus = useMemo(() => {
    if (!billStudentId || !billFeeTypeId) return null;
    const ft = feeTypes.find((f) => f.id === billFeeTypeId);
    if (!ft || !isSiblingDiscountCategory(ft.category)) return null;

    const matchedGroup = siblingGroups.find(
      (g) => g.is_active && g.members.some((m) => m.student_id === billStudentId)
    );
    if (!matchedGroup) return null;

    return {
      groupName: matchedGroup.name,
      totalSiblings: matchedGroup.billingSummary.totalSiblings,
      payableCount: matchedGroup.billingSummary.payableCount,
      isExempt: matchedGroup.billingSummary.exemptStudentId === billStudentId,
    };
  }, [billStudentId, billFeeTypeId, feeTypes, siblingGroups]);

  async function handleCreateBillSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menerbitkan tagihan.', 'err');
      return;
    }

    const errors: CreateBillFormErrors = {};
    if (!billForm.student_id) {
      errors.student_id = 'Pilih siswa terlebih dahulu.';
    }
    if (!billForm.fee_type_id) {
      errors.fee_type_id = 'Pilih jenis biaya terlebih dahulu.';
    }
    const parsedMonth = parseIntegerInRange(billForm.billing_month, 1, 12);
    if (parsedMonth === null) {
      errors.billing_month = 'Bulan harus angka bulat 1–12.';
    }
    const parsedYear = parseIntegerInRange(billForm.billing_year, 2020, 2100);
    if (parsedYear === null) {
      errors.billing_year = 'Tahun harus antara 2020–2100.';
    }
    const parsedAmount = parseFeeAmount(billForm.amount);
    if (parsedAmount === null) {
      errors.amount = 'Nominal valid antara Rp 0 hingga Rp 999.999.999.999.';
    }

    setCreateErrors(errors);
    const firstError =
      errors.student_id ||
      errors.fee_type_id ||
      errors.billing_month ||
      errors.billing_year ||
      errors.amount;
    if (firstError || parsedMonth === null || parsedYear === null || parsedAmount === null) {
      showToast(firstError || 'Periksa kembali isian formulir tagihan.', 'err');
      return;
    }

    const ok = await postSpp(
      {
        action: 'CREATE_BILL',
        student_id: billForm.student_id,
        fee_type_id: billForm.fee_type_id,
        billing_month: parsedMonth,
        billing_year: parsedYear,
        amount: parsedAmount,
      },
      selectedBillSiblingStatus?.isExempt
        ? 'Tagihan diterbitkan: Gratis Kelompok Saudara (Rp 0 / LUNAS).'
        : 'Tagihan siswa berhasil diterbitkan.'
    );
    if (ok) {
      setBillForm((prev) => ({ ...prev, student_id: '' }));
      setCreateErrors({});
    }
  }

  async function handleEditBillSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || !editingBill) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengubah tagihan.', 'err');
      return;
    }

    const errors: EditBillFormErrors = {};
    const monthRaw = editBillForm.billing_month.trim();
    const yearRaw = editBillForm.billing_year.trim();
    const parsedMonth = monthRaw === '' ? null : parseIntegerInRange(monthRaw, 1, 12);
    const parsedYear = yearRaw === '' ? null : parseIntegerInRange(yearRaw, 2020, 2100);

    if (monthRaw !== '' && parsedMonth === null) {
      errors.billing_month = 'Bulan harus 1–12.';
    }
    if (yearRaw !== '' && parsedYear === null) {
      errors.billing_year = 'Tahun harus 2020–2100.';
    }

    const parsedAmount = parseFeeAmount(editBillForm.amount);
    const paidAmount = Number(editingBill.paid_amount ?? 0);
    if (parsedAmount === null) {
      errors.amount = 'Nominal valid antara Rp 0 hingga Rp 999.999.999.999.';
    } else if (parsedAmount < paidAmount) {
      errors.amount = `Tidak boleh kurang dari jumlah sudah dibayar (${formatRupiah(paidAmount)}).`;
    }

    const trimmedNotes = editBillForm.notes.trim();
    if (trimmedNotes.length > 500) {
      errors.notes = 'Catatan maksimal 500 karakter.';
    }

    setEditErrors(errors);
    const firstError = errors.billing_month || errors.billing_year || errors.amount || errors.notes;
    if (firstError || parsedAmount === null) {
      showToast(firstError || 'Periksa kembali isian pembaruan tagihan.', 'err');
      return;
    }

    const ok = await postSpp(
      {
        action: 'UPDATE_BILL',
        id: editingBill.id,
        billing_month: parsedMonth,
        billing_year: parsedYear,
        amount: parsedAmount,
        notes: trimmedNotes || null,
      },
      'Tagihan siswa berhasil diperbarui.'
    );
    if (ok) {
      setEditingBill(null);
      setEditBillForm(EMPTY_EDIT_BILL_FORM);
      setEditErrors({});
    }
  }

  async function handleConfirmDeleteBills() {
    if (submitting || !deleteBillTargets || deleteBillTargets.length === 0) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menghapus tagihan.', 'err');
      return;
    }

    const ids = deleteBillTargets.map((b) => b.id);
    const ok = await postSpp(
      { action: 'DELETE_BILLS', ids },
      ids.length === 1
        ? 'Tagihan siswa berhasil dihapus.'
        : `${ids.length} tagihan siswa berhasil dihapus.`
    );
    if (ok) {
      const removed = new Set(ids);
      setSelectedBillIds((prev) => prev.filter((id) => !removed.has(id)));
      setDeleteBillTargets(null);
    }
  }

  if (!canManage) return null;

  const createAmountPreview = parseFeeAmount(billForm.amount);
  const editAmountPreview = parseFeeAmount(editBillForm.amount);
  const deleteTargetsHavePayments = Boolean(
    deleteBillTargets?.some((b) => Number(b.paid_amount ?? 0) > 0)
  );

  return (
    <>
      <div className="grid lg:grid-cols-12 gap-5 sm:gap-6 min-w-0">
        <div className="lg:col-span-5 glass-card rounded-3xl p-5 sm:p-6 space-y-4 h-fit min-w-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <FilePlus2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">Terbitkan Tagihan Siswa</h2>
              <p className="text-[11px] text-slate-500">
                Terbitkan tagihan perorangan dengan cek otomatis Kelompok Saudara.
              </p>
            </div>
          </div>

          <form onSubmit={handleCreateBillSubmit} noValidate className="space-y-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="bill-student"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Siswa Aktif <span className="text-rose-500">*</span>
                </label>
                <span className="text-[10px] font-medium text-slate-400 tabular-nums">
                  {filteredStudents.length} dari {activeStudents.length} siswa
                </span>
              </div>
              {activeStudents.length > 8 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={studentQuery}
                    onChange={(e) => setStudentQuery(e.target.value)}
                    disabled={submitting}
                    placeholder="Filter cepat nama atau NIS siswa..."
                    aria-label="Filter daftar siswa"
                    className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                  />
                  {studentQuery && (
                    <button
                      type="button"
                      onClick={() => setStudentQuery('')}
                      aria-label="Hapus filter siswa"
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
              <select
                id="bill-student"
                required
                disabled={submitting}
                aria-invalid={Boolean(createErrors.student_id) || undefined}
                aria-describedby={createErrors.student_id ? 'bill-student-error' : undefined}
                value={billForm.student_id}
                onChange={(e) => {
                  setBillForm({ ...billForm, student_id: e.target.value });
                  if (createErrors.student_id) {
                    setCreateErrors((prev) => ({ ...prev, student_id: undefined }));
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              >
                <option value="">-- Pilih Siswa --</option>
                {filteredStudents.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} {s.nis ? `(${s.nis})` : ''}
                  </option>
                ))}
              </select>
              <FormFieldFeedback id="bill-student-error" error={createErrors.student_id} />
            </div>

            <div>
              <label
                htmlFor="bill-fee-type"
                className="block text-xs font-semibold text-slate-700 mb-1"
              >
                Jenis Biaya <span className="text-rose-500">*</span>
              </label>
              <select
                id="bill-fee-type"
                required
                disabled={submitting}
                aria-invalid={Boolean(createErrors.fee_type_id) || undefined}
                aria-describedby={createErrors.fee_type_id ? 'bill-fee-type-error' : undefined}
                value={billForm.fee_type_id}
                onChange={(e) => {
                  const ft = feeTypes.find((f) => f.id === e.target.value);
                  setBillForm({
                    ...billForm,
                    fee_type_id: e.target.value,
                    amount: ft ? String(Number(ft.default_amount) || 0) : billForm.amount,
                  });
                  if (createErrors.fee_type_id || createErrors.amount) {
                    setCreateErrors((prev) => ({
                      ...prev,
                      fee_type_id: undefined,
                      amount: undefined,
                    }));
                  }
                }}
                className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
              >
                <option value="">-- Pilih Jenis Biaya --</option>
                {feeTypes.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({formatRupiah(Number(f.default_amount) || 0)})
                  </option>
                ))}
              </select>
              <FormFieldFeedback id="bill-fee-type-error" error={createErrors.fee_type_id} />
            </div>

            {selectedBillSiblingStatus && (
              <div
                className={`p-3 rounded-2xl text-[11px] border leading-relaxed ${
                  selectedBillSiblingStatus.isExempt
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-sky-50 border-sky-200 text-sky-900'
                }`}
              >
                Anggota Kelompok Saudara{' '}
                <strong>{selectedBillSiblingStatus.groupName}</strong> (
                {selectedBillSiblingStatus.totalSiblings} saudara → bayar{' '}
                {selectedBillSiblingStatus.payableCount} siswa).{' '}
                {selectedBillSiblingStatus.isExempt ? (
                  <strong>
                    Siswa ini mendapat slot GRATIS (Rp 0 / LUNAS otomatis).
                  </strong>
                ) : (
                  <span>Siswa ini termasuk yang berbayar penuh.</span>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="bill-month"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Bulan (1–12) <span className="text-rose-500">*</span>
                </label>
                <input
                  id="bill-month"
                  type="number"
                  inputMode="numeric"
                  required
                  min={1}
                  max={12}
                  step={1}
                  disabled={submitting}
                  aria-invalid={Boolean(createErrors.billing_month) || undefined}
                  aria-describedby={createErrors.billing_month ? 'bill-month-error' : undefined}
                  value={billForm.billing_month}
                  onChange={(e) => {
                    setBillForm({ ...billForm, billing_month: e.target.value });
                    if (createErrors.billing_month) {
                      setCreateErrors((prev) => ({ ...prev, billing_month: undefined }));
                    }
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                />
                <FormFieldFeedback id="bill-month-error" error={createErrors.billing_month} />
              </div>

              <div>
                <label
                  htmlFor="bill-year"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Tahun <span className="text-rose-500">*</span>
                </label>
                <input
                  id="bill-year"
                  type="number"
                  inputMode="numeric"
                  required
                  min={2020}
                  max={2100}
                  step={1}
                  disabled={submitting}
                  aria-invalid={Boolean(createErrors.billing_year) || undefined}
                  aria-describedby={createErrors.billing_year ? 'bill-year-error' : undefined}
                  value={billForm.billing_year}
                  onChange={(e) => {
                    setBillForm({ ...billForm, billing_year: e.target.value });
                    if (createErrors.billing_year) {
                      setCreateErrors((prev) => ({ ...prev, billing_year: undefined }));
                    }
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                />
                <FormFieldFeedback id="bill-year-error" error={createErrors.billing_year} />
              </div>

              <div className="col-span-2 sm:col-span-1">
                <label
                  htmlFor="bill-amount"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Nominal (Rp) <span className="text-rose-500">*</span>
                </label>
                <input
                  id="bill-amount"
                  type="number"
                  inputMode="numeric"
                  required
                  min={0}
                  max={MAX_FEE_AMOUNT}
                  step="any"
                  disabled={submitting}
                  aria-invalid={Boolean(createErrors.amount) || undefined}
                  aria-describedby={createErrors.amount ? 'bill-amount-error' : 'bill-amount-hint'}
                  value={billForm.amount}
                  onChange={(e) => {
                    setBillForm({ ...billForm, amount: e.target.value });
                    if (createErrors.amount) {
                      setCreateErrors((prev) => ({ ...prev, amount: undefined }));
                    }
                  }}
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                />
                {createErrors.amount ? (
                  <FormFieldFeedback id="bill-amount-error" error={createErrors.amount} />
                ) : (
                  <p id="bill-amount-hint" className="mt-1 text-[11px] text-slate-500 tabular-nums">
                    {selectedBillSiblingStatus?.isExempt ? (
                      <span className="font-semibold text-emerald-700">Rp 0 (Gratis Saudara)</span>
                    ) : createAmountPreview !== null ? (
                      <span className="font-semibold text-emerald-700">
                        {formatRupiah(createAmountPreview)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </p>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              aria-busy={submitting || undefined}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl text-xs transition shadow-sm"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {submitting ? 'Menerbitkan...' : 'Buat Tagihan'}
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 glass-card rounded-3xl p-5 sm:p-6 space-y-4 min-w-0">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900">
                Daftar Tagihan Terbaru ({filteredBills.length})
              </h2>
              {hasActiveFilter && (
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Menampilkan {filteredBills.length} dari {bills.length} total tagihan tercatat
                </p>
              )}
            </div>
            <div className="relative w-full sm:w-64 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={billSearch}
                onChange={(e) => {
                  setBillSearch(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Cari siswa, NIS, atau biaya..."
                aria-label="Cari tagihan siswa"
                className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
              {billSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setBillSearch('');
                    setCurrentPage(1);
                  }}
                  aria-label="Hapus pencarian tagihan"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {bills.length > 0 && (
            <div
              role="group"
              aria-label="Filter status tagihan"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(['ALL', 'BELUM_LUNAS', 'CICILAN', 'LUNAS'] as const).map((status) => {
                const active = statusFilter === status;
                return (
                  <button
                    key={status}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setStatusFilter(status);
                      setCurrentPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span>{BILL_STATUS_LABELS[status]}</span>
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

          {paginatedBills.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl bg-slate-50/90 border border-slate-200/80 text-xs">
              <label className="inline-flex items-center gap-2.5 font-semibold text-slate-700 cursor-pointer select-none min-h-[32px]">
                <input
                  type="checkbox"
                  checked={allVisibleBillsSelected}
                  onChange={toggleSelectAllBills}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  Pilih Halaman Ini{' '}
                  {activeSelectedBillIds.length > 0 && (
                    <span className="text-emerald-700 font-bold">
                      ({activeSelectedBillIds.length} dipilih)
                    </span>
                  )}
                </span>
              </label>
              {activeSelectedBillIds.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      setSelectedBillIds((prev) =>
                        prev.filter((id) => !visibleBillIdSet.has(id))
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
                      openDeleteBillModal(
                        paginatedBills.filter((b) => activeSelectedBillIdSet.has(b.id))
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-[11px] font-semibold transition shadow-xs"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Hapus Terpilih ({activeSelectedBillIds.length})
                  </button>
                </div>
              )}
            </div>
          )}

          {filteredBills.length === 0 ? (
            bills.length === 0 ? (
              <EmptyState
                compact
                icon={<Receipt className="w-5 h-5" />}
                title="Belum Ada Tagihan Diterbitkan"
                description="Pilih siswa aktif dan jenis biaya pada formulir di samping untuk mulai menerbitkan tagihan SPP atau Komite."
              />
            ) : (
              <NoSearchResultState
                compact
                query={billSearch}
                title="Tagihan Tidak Ditemukan"
                description="Tidak ada tagihan yang cocok dengan kata kunci pencarian atau filter status saat ini."
                onReset={() => {
                  setBillSearch('');
                  setStatusFilter('ALL');
                  setCurrentPage(1);
                }}
              />
            )
          ) : (
            <>
              <div className="space-y-2.5">
                {paginatedBills.map((b) => {
                  const isSelected = activeSelectedBillIdSet.has(b.id);
                  const periodLabel =
                    b.billing_month && b.billing_year
                      ? ` • ${String(b.billing_month).padStart(2, '0')}/${b.billing_year}`
                      : '';
                  const paidAmt = Number(b.paid_amount ?? 0);
                  return (
                    <div
                      key={b.id}
                      className={`modular-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition min-w-0 ${
                        isSelected ? 'ring-2 ring-emerald-500/40 bg-emerald-50/30' : ''
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <label className="flex items-center justify-center p-1 -m-1 cursor-pointer shrink-0">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectBill(b.id)}
                            aria-label={`Pilih tagihan ${b.student?.full_name || 'Siswa'}`}
                            className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                        </label>
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 text-sm sm:text-xs break-words leading-snug">
                            {b.student?.full_name || 'Siswa'}
                            {b.student?.nis ? (
                              <span className="ml-1.5 font-normal text-[11px] text-slate-400">
                                ({b.student.nis})
                              </span>
                            ) : null}
                          </p>
                          <p className="text-slate-600 break-words mt-0.5">
                            {b.fee_type?.name || '-'}
                            {periodLabel}
                            {b.is_sibling_exempt ? ' • Gratis Saudara' : ''}
                          </p>
                          {paidAmt > 0 && b.status !== 'LUNAS' && (
                            <p className="text-[11px] text-amber-700 font-medium mt-0.5 tabular-nums">
                              Terbayar: {formatRupiah(paidAmt)}
                            </p>
                          )}
                          {b.notes && (
                            <p className="text-[11px] text-slate-400 mt-0.5 break-words">
                              {b.notes}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100 shrink-0">
                        <div className="flex items-center sm:flex-col sm:items-end gap-1.5 sm:gap-1">
                          <span className="font-mono font-bold text-slate-900 text-sm sm:text-xs tabular-nums">
                            {formatRupiah(Number(b.amount) || 0)}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              b.status === 'LUNAS'
                                ? 'bg-emerald-100 text-emerald-700'
                                : b.status === 'CICILAN'
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-rose-100 text-rose-700'
                            }`}
                          >
                            {BILL_STATUS_LABELS[b.status] || b.status}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => openEditBillModal(b)}
                            title="Edit tagihan"
                            aria-label={`Edit tagihan ${b.student?.full_name || 'Siswa'}`}
                            className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-slate-200/80 sm:border-transparent text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 hover:border-emerald-200 disabled:opacity-50 transition"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => openDeleteBillModal([b])}
                            title="Hapus tagihan"
                            aria-label={`Hapus tagihan ${b.student?.full_name || 'Siswa'}`}
                            className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-slate-200/80 sm:border-transparent text-slate-600 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 disabled:opacity-50 transition"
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
                    {filteredBills.length} tagihan)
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
      </div>

      {/* Modal Edit Tagihan Siswa */}
      {editingBill && canManage && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-bill-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeEditBillModal();
          }}
        >
          <div
            ref={editBillModalRef}
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden my-auto"
          >
            <div className="flex items-start justify-between gap-2 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h3 id="edit-bill-title" className="text-base font-bold text-slate-900">
                  Edit Tagihan Siswa
                </h3>
                <p className="text-[11px] text-slate-500 break-words mt-0.5">
                  {editingBill.student?.full_name || 'Siswa'} •{' '}
                  {editingBill.fee_type?.name || '-'}
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeEditBillModal}
                aria-label="Tutup modal edit tagihan"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50 transition shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleEditBillSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0"
            >
              <div className="p-5 sm:p-6 space-y-3.5 overflow-y-auto flex-1 min-h-0">
                {Number(editingBill.paid_amount ?? 0) > 0 && (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 leading-relaxed">
                    Sudah dibayar:{' '}
                    <strong className="font-mono">
                      {formatRupiah(Number(editingBill.paid_amount))}
                    </strong>
                    . Nominal tagihan tidak dapat lebih kecil dari jumlah ini.
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="edit-bill-month"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Bulan (1–12)
                    </label>
                    <input
                      id="edit-bill-month"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={12}
                      step={1}
                      disabled={submitting}
                      placeholder="-"
                      aria-invalid={Boolean(editErrors.billing_month) || undefined}
                      aria-describedby={editErrors.billing_month ? 'edit-bill-month-error' : undefined}
                      value={editBillForm.billing_month}
                      onChange={(e) => {
                        setEditBillForm({ ...editBillForm, billing_month: e.target.value });
                        if (editErrors.billing_month) {
                          setEditErrors((prev) => ({ ...prev, billing_month: undefined }));
                        }
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    />
                    <FormFieldFeedback id="edit-bill-month-error" error={editErrors.billing_month} />
                  </div>

                  <div>
                    <label
                      htmlFor="edit-bill-year"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Tahun
                    </label>
                    <input
                      id="edit-bill-year"
                      type="number"
                      inputMode="numeric"
                      min={2020}
                      max={2100}
                      step={1}
                      disabled={submitting}
                      placeholder="-"
                      aria-invalid={Boolean(editErrors.billing_year) || undefined}
                      aria-describedby={editErrors.billing_year ? 'edit-bill-year-error' : undefined}
                      value={editBillForm.billing_year}
                      onChange={(e) => {
                        setEditBillForm({ ...editBillForm, billing_year: e.target.value });
                        if (editErrors.billing_year) {
                          setEditErrors((prev) => ({ ...prev, billing_year: undefined }));
                        }
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    />
                    <FormFieldFeedback id="edit-bill-year-error" error={editErrors.billing_year} />
                  </div>

                  <div className="col-span-2 sm:col-span-1">
                    <label
                      htmlFor="edit-bill-amount"
                      className="block text-xs font-semibold text-slate-700 mb-1"
                    >
                      Nominal (Rp) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="edit-bill-amount"
                      type="number"
                      inputMode="numeric"
                      required
                      min={Number(editingBill.paid_amount ?? 0)}
                      max={MAX_FEE_AMOUNT}
                      step="any"
                      disabled={submitting}
                      aria-invalid={Boolean(editErrors.amount) || undefined}
                      aria-describedby={
                        editErrors.amount ? 'edit-bill-amount-error' : 'edit-bill-amount-hint'
                      }
                      value={editBillForm.amount}
                      onChange={(e) => {
                        setEditBillForm({ ...editBillForm, amount: e.target.value });
                        if (editErrors.amount) {
                          setEditErrors((prev) => ({ ...prev, amount: undefined }));
                        }
                      }}
                      className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    />
                    {editErrors.amount ? (
                      <FormFieldFeedback id="edit-bill-amount-error" error={editErrors.amount} />
                    ) : (
                      <p id="edit-bill-amount-hint" className="mt-1 text-[11px] text-slate-500 tabular-nums">
                        <span className="font-semibold text-emerald-700">
                          {editAmountPreview !== null ? formatRupiah(editAmountPreview) : '—'}
                        </span>
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="edit-bill-notes"
                    className="block text-xs font-semibold text-slate-700 mb-1"
                  >
                    Catatan
                  </label>
                  <textarea
                    id="edit-bill-notes"
                    rows={2}
                    maxLength={500}
                    disabled={submitting}
                    placeholder="Catatan tambahan (opsional)"
                    aria-invalid={Boolean(editErrors.notes) || undefined}
                    aria-describedby={editErrors.notes ? 'edit-bill-notes-error' : undefined}
                    value={editBillForm.notes}
                    onChange={(e) => {
                      setEditBillForm({ ...editBillForm, notes: e.target.value });
                      if (editErrors.notes) {
                        setEditErrors((prev) => ({ ...prev, notes: undefined }));
                      }
                    }}
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 resize-none disabled:bg-slate-50"
                  />
                  <FormFieldFeedback id="edit-bill-notes-error" error={editErrors.notes} />
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={closeEditBillModal}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? 'Menyimpan...' : 'Simpan Perubahan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Tagihan Siswa */}
      {deleteBillTargets && deleteBillTargets.length > 0 && canManage && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-bill-title"
          aria-describedby="delete-bill-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteBillModal();
          }}
        >
          <div
            ref={deleteBillModalRef}
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="p-2.5 rounded-2xl bg-rose-100 text-rose-600 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 id="delete-bill-title" className="text-base font-bold text-slate-900">
                    {deleteBillTargets.length === 1
                      ? 'Hapus Tagihan Siswa'
                      : `Hapus ${deleteBillTargets.length} Tagihan Siswa`}
                  </h3>
                  <p id="delete-bill-desc" className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {deleteBillTargets.length === 1 ? (
                      <>
                        Anda yakin ingin menghapus tagihan{' '}
                        <strong className="text-slate-900 break-words">
                          {deleteBillTargets[0].fee_type?.name || 'SPP'}
                        </strong>{' '}
                        milik{' '}
                        <strong className="text-slate-900 break-words">
                          {deleteBillTargets[0].student?.full_name || 'Siswa'}
                        </strong>
                        ?
                      </>
                    ) : (
                      <>
                        Anda yakin ingin menghapus{' '}
                        <strong className="text-slate-900">
                          {deleteBillTargets.length} tagihan siswa
                        </strong>{' '}
                        yang dipilih?
                      </>
                    )}{' '}
                    Seluruh riwayat pembayaran terkait tagihan ini juga akan ikut terhapus permanen.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeDeleteBillModal}
                aria-label="Tutup modal konfirmasi hapus tagihan"
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pb-4 sm:px-6 space-y-2.5 overflow-y-auto flex-1 min-h-0">
              {deleteTargetsHavePayments && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-800 leading-relaxed">
                  Perhatian: Terdapat tagihan yang sudah memiliki pembayaran tercatat. Menghapus
                  tagihan ini akan menghapus riwayat pembayarannya.
                </div>
              )}
              <div className="rounded-2xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/70 max-h-48 overflow-y-auto">
                {deleteBillTargets.map((item) => {
                  const period =
                    item.billing_month && item.billing_year
                      ? ` • ${String(item.billing_month).padStart(2, '0')}/${item.billing_year}`
                      : '';
                  const paid = Number(item.paid_amount ?? 0);
                  return (
                    <div
                      key={item.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-800 break-words">
                          {item.student?.full_name || 'Siswa'}
                        </p>
                        <p className="text-[10px] text-slate-500 break-words">
                          {item.fee_type?.name || 'SPP'}
                          {period}
                          {paid > 0 ? ` • Terbayar ${formatRupiah(paid)}` : ''}
                        </p>
                      </div>
                      <span className="font-mono font-bold text-slate-700 tabular-nums shrink-0">
                        {formatRupiah(Number(item.amount) || 0)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={closeDeleteBillModal}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                aria-busy={submitting || undefined}
                onClick={handleConfirmDeleteBills}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {submitting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
