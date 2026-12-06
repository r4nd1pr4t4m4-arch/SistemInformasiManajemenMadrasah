'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Loader2,
  Plus,
  Receipt,
  Search,
  Trash2,
  Users,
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
  type FeeTypeRow,
  type PostSppFn,
  type ShowToastFn,
  type SiblingGroupRow,
  type StudentOption,
} from './types';

const GROUP_PAGE_SIZE = 8;
const MAX_AMOUNT = 999_999_999_999;

type GroupStatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

interface GroupFormState {
  name: string;
  notes: string;
  is_active: boolean;
  student_ids: string[];
  exempt_student_id: string;
}

interface GroupFormErrors {
  name?: string;
  notes?: string;
  student_ids?: string;
}

interface GenFormState {
  fee_type_id: string;
  billing_month: string;
  billing_year: string;
  amount: string;
}

interface GenFormErrors {
  fee_type_id?: string;
  billing_month?: string;
  billing_year?: string;
  amount?: string;
}

const EMPTY_GROUP_FORM: GroupFormState = {
  name: '',
  notes: '',
  is_active: true,
  student_ids: [],
  exempt_student_id: '',
};

const EMPTY_GEN_FORM: GenFormState = {
  fee_type_id: '',
  billing_month: String(new Date().getMonth() + 1),
  billing_year: String(new Date().getFullYear()),
  amount: '150000',
};

function parseIntegerInRange(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isInteger(num) || num < min || num > max) return null;
  return num;
}

function parseAmount(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > MAX_AMOUNT) return null;
  return num;
}

interface KelompokSaudaraSectionProps {
  canManage: boolean;
  submitting: boolean;
  students: StudentOption[];
  feeTypes: FeeTypeRow[];
  siblingGroups: SiblingGroupRow[];
  postSpp: PostSppFn;
  showToast: ShowToastFn;
}

export function KelompokSaudaraSection({
  canManage,
  submitting,
  students,
  feeTypes,
  siblingGroups,
  postSpp,
  showToast,
}: KelompokSaudaraSectionProps) {
  const [groupSearch, setGroupSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<GroupStatusFilter>('ALL');
  const [currentPage, setCurrentPage] = useState(1);

  // Modal Tambah / Edit Kelompok
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [groupForm, setGroupForm] = useState<GroupFormState>(EMPTY_GROUP_FORM);
  const [groupErrors, setGroupErrors] = useState<GroupFormErrors>({});
  const [studentPickerId, setStudentPickerId] = useState('');
  const [studentPickerQuery, setStudentPickerQuery] = useState('');

  // Modal Terbitkan Tagihan Kelompok
  const [genModalGroup, setGenModalGroup] = useState<SiblingGroupRow | null>(null);
  const [genForm, setGenForm] = useState<GenFormState>(EMPTY_GEN_FORM);
  const [genErrors, setGenErrors] = useState<GenFormErrors>({});

  // Modal Konfirmasi Hapus Kelompok
  const [deleteTargetGroup, setDeleteTargetGroup] = useState<SiblingGroupRow | null>(null);

  const groupModalRef = useRef<HTMLDivElement>(null);
  const genModalRef = useRef<HTMLDivElement>(null);
  const deleteModalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(groupModalRef, Boolean(canManage && groupModalOpen));
  useFocusTrap(genModalRef, Boolean(canManage && genModalGroup));
  useFocusTrap(deleteModalRef, Boolean(canManage && deleteTargetGroup));

  const closeGroupModal = useCallback(() => {
    if (submitting) return;
    setGroupModalOpen(false);
    setEditingGroupId(null);
    setGroupForm(EMPTY_GROUP_FORM);
    setGroupErrors({});
    setStudentPickerId('');
    setStudentPickerQuery('');
  }, [submitting]);

  const closeGenModal = useCallback(() => {
    if (submitting) return;
    setGenModalGroup(null);
    setGenErrors({});
  }, [submitting]);

  const closeDeleteGroupModal = useCallback(() => {
    if (submitting) return;
    setDeleteTargetGroup(null);
  }, [submitting]);

  const anyModalOpen = groupModalOpen || Boolean(genModalGroup) || Boolean(deleteTargetGroup);
  useEffect(() => {
    if (!canManage || !anyModalOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape' || submitting) return;
      if (deleteTargetGroup) {
        setDeleteTargetGroup(null);
      } else if (genModalGroup) {
        setGenModalGroup(null);
        setGenErrors({});
      } else if (groupModalOpen) {
        setGroupModalOpen(false);
        setEditingGroupId(null);
        setGroupForm(EMPTY_GROUP_FORM);
        setGroupErrors({});
        setStudentPickerId('');
        setStudentPickerQuery('');
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [canManage, anyModalOpen, deleteTargetGroup, genModalGroup, groupModalOpen, submitting]);

  const activeStudents = useMemo(
    () => students.filter((s) => !s.status || s.status === 'AKTIF'),
    [students]
  );

  const availablePickerStudents = useMemo(() => {
    const selectedSet = new Set(groupForm.student_ids);
    const q = studentPickerQuery.trim().toLowerCase();
    return activeStudents.filter((s) => {
      if (selectedSet.has(s.id)) return false;
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        (s.nis ? s.nis.toLowerCase().includes(q) : false)
      );
    });
  }, [activeStudents, groupForm.student_ids, studentPickerQuery]);

  const statusCounts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    for (const g of siblingGroups) {
      if (g.is_active) active += 1;
      else inactive += 1;
    }
    return { ALL: siblingGroups.length, ACTIVE: active, INACTIVE: inactive };
  }, [siblingGroups]);

  const filteredSiblingGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    return siblingGroups.filter((g) => {
      if (statusFilter === 'ACTIVE' && !g.is_active) return false;
      if (statusFilter === 'INACTIVE' && g.is_active) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        (g.notes || '').toLowerCase().includes(q) ||
        g.members.some(
          (m) =>
            (m.student?.full_name || '').toLowerCase().includes(q) ||
            (m.student?.nis || '').toLowerCase().includes(q)
        )
      );
    });
  }, [siblingGroups, groupSearch, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredSiblingGroups.length / GROUP_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pagedGroups = useMemo(() => {
    const start = (safePage - 1) * GROUP_PAGE_SIZE;
    return filteredSiblingGroups.slice(start, start + GROUP_PAGE_SIZE);
  }, [filteredSiblingGroups, safePage]);

  const hasActiveFilter = Boolean(groupSearch.trim()) || statusFilter !== 'ALL';

  function openCreateGroup() {
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menambah kelompok.', 'err');
      return;
    }
    setGenModalGroup(null);
    setDeleteTargetGroup(null);
    setEditingGroupId(null);
    setGroupForm(EMPTY_GROUP_FORM);
    setGroupErrors({});
    setStudentPickerId('');
    setStudentPickerQuery('');
    setGroupModalOpen(true);
  }

  function openEditGroup(g: SiblingGroupRow) {
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk mengedit kelompok.', 'err');
      return;
    }
    setGenModalGroup(null);
    setDeleteTargetGroup(null);
    setEditingGroupId(g.id);
    setGroupForm({
      name: g.name,
      notes: g.notes || '',
      is_active: g.is_active,
      student_ids: g.members.map((m) => m.student_id),
      exempt_student_id: g.billingSummary.exemptStudentId || g.members[0]?.student_id || '',
    });
    setGroupErrors({});
    setStudentPickerId('');
    setStudentPickerQuery('');
    setGroupModalOpen(true);
  }

  function openGenModal(g: SiblingGroupRow) {
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menerbitkan tagihan.', 'err');
      return;
    }
    setGroupModalOpen(false);
    setDeleteTargetGroup(null);
    const firstFee = feeTypes.find((f) => isSiblingDiscountCategory(f.category)) || feeTypes[0];
    setGenModalGroup(g);
    setGenForm({
      fee_type_id: firstFee?.id || '',
      billing_month: String(new Date().getMonth() + 1),
      billing_year: String(new Date().getFullYear()),
      amount: firstFee ? String(Number(firstFee.default_amount) || 0) : '150000',
    });
    setGenErrors({});
  }

  function openDeleteGroupModal(g: SiblingGroupRow) {
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menghapus kelompok.', 'err');
      return;
    }
    setGroupModalOpen(false);
    setGenModalGroup(null);
    setDeleteTargetGroup(g);
  }

  function addStudentToGroup() {
    if (!studentPickerId || groupForm.student_ids.includes(studentPickerId)) return;
    if (groupForm.student_ids.length >= 20) {
      showToast('Maksimal 20 anggota siswa dalam satu kelompok saudara.', 'err');
      return;
    }
    const nextIds = [...groupForm.student_ids, studentPickerId];
    setGroupForm({
      ...groupForm,
      student_ids: nextIds,
      exempt_student_id: groupForm.exempt_student_id || (nextIds.length >= 2 ? nextIds[0] : ''),
    });
    setStudentPickerId('');
    if (groupErrors.student_ids) {
      setGroupErrors((prev) => ({ ...prev, student_ids: undefined }));
    }
  }

  function removeStudentFromGroup(sid: string) {
    const nextIds = groupForm.student_ids.filter((id) => id !== sid);
    setGroupForm({
      ...groupForm,
      student_ids: nextIds,
      exempt_student_id:
        groupForm.exempt_student_id === sid ? nextIds[0] || '' : groupForm.exempt_student_id,
    });
  }

  async function handleGroupSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menyimpan kelompok.', 'err');
      return;
    }

    const errors: GroupFormErrors = {};
    const trimmedName = groupForm.name.trim();
    const trimmedNotes = groupForm.notes.trim();

    if (trimmedName.length < 2) {
      errors.name = 'Nama kelompok saudara minimal 2 karakter.';
    } else if (trimmedName.length > 120) {
      errors.name = 'Nama kelompok saudara maksimal 120 karakter.';
    }
    if (trimmedNotes.length > 500) {
      errors.notes = 'Catatan maksimal 500 karakter.';
    }
    if (groupForm.student_ids.length === 0) {
      errors.student_ids = 'Minimal pilih 1 anggota siswa.';
    } else if (groupForm.student_ids.length > 20) {
      errors.student_ids = 'Maksimal 20 anggota siswa per kelompok.';
    }

    setGroupErrors(errors);
    const firstError = errors.name || errors.notes || errors.student_ids;
    if (firstError) {
      showToast(firstError, 'err');
      return;
    }

    const ok = await postSpp(
      {
        action: editingGroupId ? 'UPDATE_SIBLING_GROUP' : 'CREATE_SIBLING_GROUP',
        ...(editingGroupId ? { group_id: editingGroupId } : {}),
        name: trimmedName,
        notes: trimmedNotes || null,
        is_active: groupForm.is_active,
        student_ids: groupForm.student_ids,
        exempt_student_id: groupForm.exempt_student_id || null,
      },
      editingGroupId
        ? 'Kelompok saudara berhasil diperbarui.'
        : 'Kelompok saudara berhasil dibuat.'
    );
    if (ok) {
      setGroupModalOpen(false);
      setEditingGroupId(null);
      setGroupForm(EMPTY_GROUP_FORM);
      setGroupErrors({});
      setStudentPickerId('');
      setStudentPickerQuery('');
    }
  }

  async function handleGenSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || !genModalGroup) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menerbitkan tagihan.', 'err');
      return;
    }

    const errors: GenFormErrors = {};
    if (!genForm.fee_type_id) {
      errors.fee_type_id = 'Pilih jenis biaya terlebih dahulu.';
    }
    const parsedMonth = parseIntegerInRange(genForm.billing_month, 1, 12);
    if (parsedMonth === null) {
      errors.billing_month = 'Bulan harus 1–12.';
    }
    const parsedYear = parseIntegerInRange(genForm.billing_year, 2020, 2100);
    if (parsedYear === null) {
      errors.billing_year = 'Tahun harus 2020–2100.';
    }
    const parsedAmount = parseAmount(genForm.amount);
    if (parsedAmount === null) {
      errors.amount = 'Nominal valid antara Rp 0 hingga Rp 999.999.999.999.';
    }

    setGenErrors(errors);
    const firstError =
      errors.fee_type_id || errors.billing_month || errors.billing_year || errors.amount;
    if (firstError || parsedMonth === null || parsedYear === null || parsedAmount === null) {
      showToast(firstError || 'Periksa kembali data penerbitan tagihan.', 'err');
      return;
    }

    const selectedFee = feeTypes.find((f) => f.id === genForm.fee_type_id);
    const discountApplies = selectedFee ? isSiblingDiscountCategory(selectedFee.category) : false;
    const payCount = discountApplies
      ? genModalGroup.billingSummary.payableCount
      : genModalGroup.billingSummary.totalSiblings;
    const freeCount = discountApplies ? genModalGroup.billingSummary.exemptCount : 0;

    const ok = await postSpp(
      {
        action: 'GENERATE_SIBLING_GROUP_BILLS',
        group_id: genModalGroup.id,
        fee_type_id: genForm.fee_type_id,
        billing_month: parsedMonth,
        billing_year: parsedYear,
        amount: parsedAmount,
      },
      `Tagihan kelompok "${genModalGroup.name}" berhasil diterbitkan (${payCount} bayar, ${freeCount} gratis).`
    );
    if (ok) {
      setGenModalGroup(null);
      setGenErrors({});
    }
  }

  async function handleConfirmDeleteGroup() {
    if (submitting || !deleteTargetGroup) return;
    if (!canManage) {
      showToast('Akses ditolak. Peran akun Anda tidak memiliki izin untuk menghapus kelompok.', 'err');
      return;
    }

    const ok = await postSpp(
      { action: 'DELETE_SIBLING_GROUP', group_id: deleteTargetGroup.id },
      `Kelompok saudara "${deleteTargetGroup.name}" berhasil dihapus.`
    );
    if (ok) {
      setDeleteTargetGroup(null);
    }
  }

  // Kalkulasi dinamis modal Terbitkan Tagihan Kelompok
  const selectedGenFeeType = feeTypes.find((f) => f.id === genForm.fee_type_id) || null;
  const genDiscountApplies = selectedGenFeeType
    ? isSiblingDiscountCategory(selectedGenFeeType.category)
    : true;
  const genAmountPreview = parseAmount(genForm.amount);
  const genEffectivePayableCount = genModalGroup
    ? genDiscountApplies
      ? genModalGroup.billingSummary.payableCount
      : genModalGroup.billingSummary.totalSiblings
    : 0;
  const genEffectiveExemptCount = genModalGroup
    ? genDiscountApplies
      ? genModalGroup.billingSummary.exemptCount
      : 0
    : 0;

  return (
    <>
      <div className="space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-xs text-emerald-900 leading-relaxed">
          <div className="min-w-0">
            <strong>Aturan Kelompok Saudara (SPP &amp; Iuran Komite):</strong> Jika terdapat{' '}
            <strong>2 saudara</strong> aktif dalam satu kelompok maka cukup membayar untuk{' '}
            <strong>1 siswa</strong> (1 siswa gratis). Jika ada <strong>3 saudara</strong> maka
            cukup membayar untuk <strong>2 siswa</strong> (1 siswa gratis), mengikuti pola{' '}
            <strong>N saudara → bayar (N - 1) siswa</strong>.
          </div>
          {canManage && (
            <button
              type="button"
              disabled={submitting}
              onClick={openCreateGroup}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs shrink-0 self-start sm:self-center"
            >
              <Plus className="w-4 h-4" />
              Tambah Kelompok Saudara
            </button>
          )}
        </div>

        {siblingGroups.length > 0 && (
          <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Daftar Kelompok Saudara ({filteredSiblingGroups.length})
                </h2>
                {hasActiveFilter && (
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Menampilkan {filteredSiblingGroups.length} dari {siblingGroups.length} total kelompok
                  </p>
                )}
              </div>
              <div className="relative w-full sm:w-72 shrink-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={groupSearch}
                  onChange={(e) => {
                    setGroupSearch(e.target.value);
                    setCurrentPage(1);
                  }}
                  placeholder="Cari kelompok, catatan, nama/NIS..."
                  aria-label="Cari kelompok saudara"
                  className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-white text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
                {groupSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setGroupSearch('');
                      setCurrentPage(1);
                    }}
                    aria-label="Hapus pencarian kelompok"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div
              role="group"
              aria-label="Filter status kelompok saudara"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(
                [
                  { value: 'ALL', label: 'Semua' },
                  { value: 'ACTIVE', label: 'Aktif' },
                  { value: 'INACTIVE', label: 'Nonaktif' },
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.value;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setStatusFilter(tab.value);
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
                      {statusCounts[tab.value]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {filteredSiblingGroups.length === 0 ? (
          siblingGroups.length === 0 ? (
            <EmptyState
              icon={<Users className="w-6 h-6" />}
              title="Belum Ada Kelompok Saudara"
              description={
                canManage
                  ? 'Kelompokkan siswa bersaudara kandung agar sistem otomatis menerapkan potongan SPP & Iuran Komite (N saudara → bayar N-1).'
                  : 'Belum ada kelompok saudara yang terdaftar pada sistem saat ini.'
              }
              action={
                canManage ? (
                  <button
                    type="button"
                    onClick={openCreateGroup}
                    className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition shadow-xs"
                  >
                    <Plus className="w-4 h-4" />
                    Tambah Kelompok Saudara
                  </button>
                ) : undefined
              }
            />
          ) : (
            <NoSearchResultState
              compact
              query={groupSearch}
              title="Kelompok Saudara Tidak Ditemukan"
              description="Tidak ada kelompok saudara yang cocok dengan kata kunci atau filter status saat ini."
              onReset={() => {
                setGroupSearch('');
                setStatusFilter('ALL');
                setCurrentPage(1);
              }}
            />
          )
        ) : (
          <>
            <div className="grid md:grid-cols-2 gap-4 min-w-0">
              {pagedGroups.map((g) => (
                <div
                  key={g.id}
                  className="glass-card rounded-3xl p-5 flex flex-col justify-between gap-3.5 min-w-0"
                >
                  <div className="space-y-3 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-bold text-slate-900 text-sm break-words">{g.name}</h3>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              g.is_active
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-slate-200 text-slate-600'
                            }`}
                          >
                            {g.is_active ? 'Aktif' : 'Nonaktif'}
                          </span>
                        </div>
                        {g.notes && (
                          <p className="text-xs text-slate-500 mt-1 break-words">{g.notes}</p>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => openEditGroup(g)}
                            className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-slate-200/80 sm:border-transparent text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 hover:border-emerald-200 disabled:opacity-50 transition"
                            title="Edit Kelompok"
                            aria-label={`Edit ${g.name}`}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={submitting}
                            onClick={() => openDeleteGroupModal(g)}
                            className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] sm:min-h-[34px] sm:min-w-[34px] rounded-xl border border-slate-200/80 sm:border-transparent text-rose-500 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200 disabled:opacity-50 transition"
                            title="Hapus Kelompok"
                            aria-label={`Hapus ${g.name}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3 text-xs flex flex-wrap items-center justify-between gap-2 tabular-nums">
                      <span>
                        Saudara Aktif: <strong className="text-slate-900">{g.billingSummary.totalSiblings}</strong>
                      </span>
                      <span>
                        Bayar: <strong className="text-slate-900">{g.billingSummary.payableCount}</strong>{' '}
                        siswa
                      </span>
                      <span>
                        Gratis:{' '}
                        <strong className="text-emerald-700">{g.billingSummary.exemptCount}</strong>{' '}
                        siswa
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      {g.members.map((m) => {
                        const isExempt = g.billingSummary.exemptStudentId === m.student_id;
                        const isInactiveStudent =
                          Boolean(m.student?.status) && m.student?.status !== 'AKTIF';
                        return (
                          <div
                            key={m.id}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200/80 bg-white text-xs min-w-0"
                          >
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-900 break-words">
                                {m.student?.full_name || '-'}
                              </span>
                              <span className="text-slate-400 ml-2">
                                NIS: {m.student?.nis || '-'}
                              </span>
                            </div>
                            {isInactiveStudent ? (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 font-semibold text-[10px] shrink-0">
                                {m.student?.status}
                              </span>
                            ) : isExempt ? (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10px] shrink-0">
                                Gratis SPP &amp; Komite
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold text-[10px] shrink-0">
                                Bayar Normal
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {canManage && g.is_active && g.billingSummary.totalSiblings > 0 && (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => openGenModal(g)}
                      className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold transition shadow-xs"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      Terbitkan Tagihan Kelompok Ini
                    </button>
                  )}
                </div>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs">
                <p className="text-[11px] text-slate-500 tabular-nums">
                  Halaman <strong className="text-slate-700">{safePage}</strong> dari{' '}
                  <strong className="text-slate-700">{totalPages}</strong> (
                  {filteredSiblingGroups.length} kelompok)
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

      {/* Modal Tambah / Edit Kelompok Saudara */}
      {canManage && groupModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="group-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeGroupModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={groupModalRef}
            className="bg-white rounded-3xl max-w-xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <h2 id="group-modal-title" className="text-base font-bold text-slate-900">
                {editingGroupId ? 'Edit Kelompok Saudara' : 'Tambah Kelompok Saudara'}
              </h2>
              <button
                type="button"
                disabled={submitting}
                onClick={closeGroupModal}
                aria-label="Tutup modal kelompok saudara"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleGroupSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0 text-xs"
            >
              <div className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1 min-h-0">
                <div>
                  <label
                    htmlFor="group-name"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Nama Kelompok / Keluarga <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="group-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    disabled={submitting}
                    aria-invalid={Boolean(groupErrors.name) || undefined}
                    aria-describedby={groupErrors.name ? 'group-name-error' : undefined}
                    placeholder="Contoh: Keluarga Bpk. Ahmad"
                    value={groupForm.name}
                    onChange={(e) => {
                      setGroupForm({ ...groupForm, name: e.target.value });
                      if (groupErrors.name) setGroupErrors((prev) => ({ ...prev, name: undefined }));
                    }}
                    className="w-full min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                  <FormFieldFeedback id="group-name-error" error={groupErrors.name} />
                </div>

                <div>
                  <label
                    htmlFor="group-notes"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Catatan
                  </label>
                  <input
                    id="group-notes"
                    type="text"
                    maxLength={500}
                    disabled={submitting}
                    aria-invalid={Boolean(groupErrors.notes) || undefined}
                    aria-describedby={groupErrors.notes ? 'group-notes-error' : undefined}
                    placeholder="Opsional (mis. alamat / nama wali)"
                    value={groupForm.notes}
                    onChange={(e) => {
                      setGroupForm({ ...groupForm, notes: e.target.value });
                      if (groupErrors.notes) setGroupErrors((prev) => ({ ...prev, notes: undefined }));
                    }}
                    className="w-full min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  />
                  <FormFieldFeedback id="group-notes-error" error={groupErrors.notes} />
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="group-student-picker"
                      className="block font-semibold text-slate-700"
                    >
                      Tambah Anggota Siswa Aktif <span className="text-rose-500">*</span>
                    </label>
                    <span className="text-[10px] text-slate-400 tabular-nums">
                      {availablePickerStudents.length} tersedia
                    </span>
                  </div>

                  {activeStudents.length > 8 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={studentPickerQuery}
                        onChange={(e) => setStudentPickerQuery(e.target.value)}
                        disabled={submitting}
                        placeholder="Filter cepat nama atau NIS siswa..."
                        aria-label="Filter daftar siswa untuk kelompok"
                        className="w-full min-w-0 pl-8 pr-8 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                      />
                      {studentPickerQuery && (
                        <button
                          type="button"
                          onClick={() => setStudentPickerQuery('')}
                          aria-label="Hapus filter siswa"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-slate-400 hover:text-slate-600"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      id="group-student-picker"
                      disabled={submitting}
                      value={studentPickerId}
                      onChange={(e) => setStudentPickerId(e.target.value)}
                      className="flex-1 min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    >
                      <option value="">-- Pilih Siswa Aktif --</option>
                      {availablePickerStudents.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name} {s.nis ? `(NIS: ${s.nis})` : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={addStudentToGroup}
                      disabled={submitting || !studentPickerId}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold shrink-0 transition"
                    >
                      Tambah
                    </button>
                  </div>
                  <FormFieldFeedback error={groupErrors.student_ids} />
                </div>

                <div className="space-y-2">
                  <p className="font-semibold text-slate-700">
                    Anggota ({groupForm.student_ids.length} siswa →{' '}
                    {groupForm.student_ids.length >= 2
                      ? `bayar ${groupForm.student_ids.length - 1}, 1 gratis`
                      : 'bayar penuh'}
                    )
                  </p>
                  {groupForm.student_ids.length === 0 ? (
                    <p className="text-[11px] text-slate-400 py-3 text-center rounded-xl border border-dashed border-slate-200">
                      Belum ada anggota siswa dipilih.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {groupForm.student_ids.map((sid) => {
                        const st = students.find((s) => s.id === sid);
                        return (
                          <div
                            key={sid}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50"
                          >
                            <span className="font-medium text-slate-900 break-words">
                              {st?.full_name || sid}
                            </span>
                            <div className="flex items-center gap-3 shrink-0">
                              {groupForm.student_ids.length >= 2 && (
                                <label className="inline-flex items-center gap-1.5 text-[11px] text-emerald-700 font-semibold cursor-pointer min-h-[28px]">
                                  <input
                                    type="radio"
                                    name="exempt_student"
                                    disabled={submitting}
                                    checked={groupForm.exempt_student_id === sid}
                                    onChange={() =>
                                      setGroupForm({ ...groupForm, exempt_student_id: sid })
                                    }
                                    className="w-3.5 h-3.5 text-emerald-600 focus:ring-emerald-500"
                                  />
                                  Slot Gratis
                                </label>
                              )}
                              <button
                                type="button"
                                disabled={submitting}
                                onClick={() => removeStudentFromGroup(sid)}
                                className="px-2 py-1 rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-50 font-semibold transition"
                              >
                                Hapus
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <label className="inline-flex items-center gap-2.5 font-semibold text-slate-700 cursor-pointer min-h-[32px]">
                  <input
                    type="checkbox"
                    disabled={submitting}
                    checked={groupForm.is_active}
                    onChange={(e) => setGroupForm({ ...groupForm, is_active: e.target.checked })}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  Kelompok Aktif
                </label>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={closeGroupModal}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting || groupForm.student_ids.length === 0}
                  aria-busy={submitting || undefined}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 transition shadow-xs"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? 'Menyimpan...' : 'Simpan Kelompok'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Terbitkan Tagihan Kelompok */}
      {canManage && genModalGroup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="gen-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeGenModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={genModalRef}
            className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-2 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h2 id="gen-modal-title" className="text-base font-bold text-slate-900 break-words">
                  Terbitkan Tagihan Kelompok
                </h2>
                <p className="text-[11px] text-slate-500 break-words mt-0.5">
                  {genModalGroup.name}
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeGenModal}
                aria-label="Tutup modal tagihan kelompok"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleGenSubmit}
              noValidate
              className="flex flex-col flex-1 min-h-0 text-xs"
            >
              <div className="p-5 sm:p-6 space-y-3.5 overflow-y-auto flex-1 min-h-0">
                {genDiscountApplies ? (
                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 leading-relaxed">
                    {genModalGroup.billingSummary.totalSiblings} saudara aktif → akan diterbitkan
                    tagihan berbayar untuk{' '}
                    <strong>{genEffectivePayableCount} siswa</strong> dan{' '}
                    <strong>{genEffectiveExemptCount} siswa Gratis</strong> (Rp 0).
                  </div>
                ) : (
                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                    Kategori{' '}
                    <strong>
                      {selectedGenFeeType
                        ? FEE_CATEGORY_LABELS[selectedGenFeeType.category] ||
                          selectedGenFeeType.category
                        : 'ini'}
                    </strong>{' '}
                    tidak termasuk potongan Kelompok Saudara (khusus SPP &amp; Iuran Komite). Seluruh{' '}
                    <strong>{genEffectivePayableCount} saudara aktif</strong> akan ditagih penuh.
                  </div>
                )}

                <div>
                  <label
                    htmlFor="gen-fee-type"
                    className="block font-semibold text-slate-700 mb-1"
                  >
                    Jenis Biaya <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="gen-fee-type"
                    required
                    disabled={submitting}
                    aria-invalid={Boolean(genErrors.fee_type_id) || undefined}
                    aria-describedby={genErrors.fee_type_id ? 'gen-fee-type-error' : undefined}
                    value={genForm.fee_type_id}
                    onChange={(e) => {
                      const ft = feeTypes.find((f) => f.id === e.target.value);
                      setGenForm({
                        ...genForm,
                        fee_type_id: e.target.value,
                        amount: ft ? String(Number(ft.default_amount) || 0) : genForm.amount,
                      });
                      setGenErrors((prev) => ({
                        ...prev,
                        fee_type_id: undefined,
                        amount: undefined,
                      }));
                    }}
                    className="w-full min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                  >
                    <option value="">-- Pilih Jenis Biaya --</option>
                    {feeTypes.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({FEE_CATEGORY_LABELS[f.category] || f.category})
                      </option>
                    ))}
                  </select>
                  <FormFieldFeedback id="gen-fee-type-error" error={genErrors.fee_type_id} />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label
                      htmlFor="gen-month"
                      className="block font-semibold text-slate-700 mb-1"
                    >
                      Bulan <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="gen-month"
                      type="number"
                      inputMode="numeric"
                      required
                      min={1}
                      max={12}
                      step={1}
                      disabled={submitting}
                      aria-invalid={Boolean(genErrors.billing_month) || undefined}
                      aria-describedby={genErrors.billing_month ? 'gen-month-error' : undefined}
                      value={genForm.billing_month}
                      onChange={(e) => {
                        setGenForm({ ...genForm, billing_month: e.target.value });
                        if (genErrors.billing_month) {
                          setGenErrors((prev) => ({ ...prev, billing_month: undefined }));
                        }
                      }}
                      className="w-full min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    />
                    <FormFieldFeedback id="gen-month-error" error={genErrors.billing_month} />
                  </div>

                  <div>
                    <label
                      htmlFor="gen-year"
                      className="block font-semibold text-slate-700 mb-1"
                    >
                      Tahun <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="gen-year"
                      type="number"
                      inputMode="numeric"
                      required
                      min={2020}
                      max={2100}
                      step={1}
                      disabled={submitting}
                      aria-invalid={Boolean(genErrors.billing_year) || undefined}
                      aria-describedby={genErrors.billing_year ? 'gen-year-error' : undefined}
                      value={genForm.billing_year}
                      onChange={(e) => {
                        setGenForm({ ...genForm, billing_year: e.target.value });
                        if (genErrors.billing_year) {
                          setGenErrors((prev) => ({ ...prev, billing_year: undefined }));
                        }
                      }}
                      className="w-full min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    />
                    <FormFieldFeedback id="gen-year-error" error={genErrors.billing_year} />
                  </div>

                  <div className="col-span-2 sm:col-span-1">
                    <label
                      htmlFor="gen-amount"
                      className="block font-semibold text-slate-700 mb-1"
                    >
                      Nominal/Siswa <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="gen-amount"
                      type="number"
                      inputMode="numeric"
                      required
                      min={0}
                      max={MAX_AMOUNT}
                      step="any"
                      disabled={submitting}
                      aria-invalid={Boolean(genErrors.amount) || undefined}
                      aria-describedby={genErrors.amount ? 'gen-amount-error' : undefined}
                      value={genForm.amount}
                      onChange={(e) => {
                        setGenForm({ ...genForm, amount: e.target.value });
                        if (genErrors.amount) {
                          setGenErrors((prev) => ({ ...prev, amount: undefined }));
                        }
                      }}
                      className="w-full min-w-0 px-3 py-2.5 rounded-xl border border-slate-300 bg-white tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 disabled:bg-slate-50"
                    />
                    <FormFieldFeedback id="gen-amount-error" error={genErrors.amount} />
                  </div>
                </div>

                <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3 text-[11px] text-slate-700 tabular-nums">
                  Total Tagihan Kelompok:{' '}
                  <strong className="text-slate-900">
                    {genAmountPreview !== null
                      ? formatRupiah(genAmountPreview * genEffectivePayableCount)
                      : '—'}
                  </strong>{' '}
                  ({genEffectivePayableCount} ×{' '}
                  {genAmountPreview !== null ? formatRupiah(genAmountPreview) : '—'})
                </div>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={closeGenModal}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 font-semibold hover:bg-slate-50 disabled:opacity-40 transition"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 transition shadow-xs"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? 'Menerbitkan...' : 'Terbitkan Tagihan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Kelompok Saudara */}
      {canManage && deleteTargetGroup && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-group-title"
          aria-describedby="delete-group-desc"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteGroupModal();
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={deleteModalRef}
            className="bg-white rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 my-auto"
          >
            <div className="flex items-start justify-between gap-3 px-5 pt-5 pb-3 sm:px-6 sm:pt-6 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <div className="p-2.5 rounded-2xl bg-rose-100 text-rose-600 shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 id="delete-group-title" className="text-base font-bold text-slate-900">
                    Hapus Kelompok Saudara
                  </h3>
                  <p id="delete-group-desc" className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Anda yakin ingin menghapus kelompok{' '}
                    <strong className="text-slate-900 break-words">{deleteTargetGroup.name}</strong>?
                    Tagihan yang sudah diterbitkan sebelumnya tidak akan dihapus, namun potongan
                    otomatis kelompok ini tidak lagi berlaku untuk penerbitan baru.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={closeDeleteGroupModal}
                aria-label="Tutup modal konfirmasi hapus kelompok"
                className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-50 shrink-0 transition"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteTargetGroup.members.length > 0 && (
              <div className="px-5 pb-4 sm:px-6 overflow-y-auto flex-1 min-h-0">
                <div className="rounded-2xl bg-slate-50 border border-slate-200/80 divide-y divide-slate-200/70 max-h-40 overflow-y-auto">
                  {deleteTargetGroup.members.map((m) => (
                    <div
                      key={m.id}
                      className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-medium text-slate-800 break-words">
                        {m.student?.full_name || '-'}
                      </span>
                      <span className="text-[10px] text-slate-500 shrink-0">
                        NIS: {m.student?.nis || '-'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 px-5 py-4 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={closeDeleteGroupModal}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                aria-busy={submitting || undefined}
                onClick={handleConfirmDeleteGroup}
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
