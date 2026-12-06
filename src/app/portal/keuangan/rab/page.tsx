'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ExternalLink,
  FileCheck2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import {
  getFundingSourceLabel,
  resolveFinanceTerminology,
  type FinanceFundingSource,
  type FinanceTerminology,
} from '@/lib/domain/finance-terminology';
import {
  formatRupiah,
  getCurrentWibYear,
  getTodayWibIso,
  isSafeReceiptUrl,
} from '@/components/portal/keuangan/kas-rkas/types';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoSearchResultState,
  PermissionDeniedState,
  SessionExpiredModal,
} from '@/components/ui/state-views';
import type { RabStatus } from '@/lib/domain/finance-posting-queue';

interface RabItemRow {
  name: string;
  qty: number;
  unit: string;
  unit_price: number;
  subtotal?: number;
}

interface RabRequestRow {
  id: string;
  request_number: string;
  fiscal_year: number;
  funding_source: string;
  budget_plan_id: string | null;
  requester_name: string;
  unit_label: string;
  title: string;
  description: string | null;
  items: RabItemRow[];
  requested_amount: number;
  approved_amount: number | null;
  planned_date: string;
  status: RabStatus;
  treasurer_notes: string | null;
  headmaster_notes: string | null;
  disbursement_channel: string | null;
  lpj_actual_amount: number | null;
  lpj_receipt_url: string | null;
  lpj_notes: string | null;
  is_requester: boolean;
  can_treasurer_review: boolean;
  can_headmaster_review: boolean;
  budget?: { id: string; code: string; name: string } | null;
}

interface BudgetOption {
  id: string;
  code: string;
  name: string;
  funding_source: string;
  allocated_amount: number;
}

const RAB_PAGE_SIZE = 15;

const STATUS_META: Record<RabStatus, { label: string; cls: string }> = {
  DRAFT: { label: 'Draf', cls: 'bg-slate-100 text-slate-700' },
  PENDING_TREASURER: { label: 'Tahap 1: Verifikasi Bendahara', cls: 'bg-amber-100 text-amber-800' },
  REVISION_REQUESTED: { label: 'Perlu Revisi', cls: 'bg-orange-100 text-orange-800' },
  PENDING_HEADMASTER: { label: 'Tahap 2: Persetujuan Kepala', cls: 'bg-blue-100 text-blue-800' },
  APPROVED: { label: 'Disetujui (Siap Cair)', cls: 'bg-emerald-100 text-emerald-800' },
  REJECTED: { label: 'Ditolak', cls: 'bg-rose-100 text-rose-800' },
  DISBURSED: { label: 'Dana Dicairkan (Tunggu LPJ)', cls: 'bg-indigo-100 text-indigo-800' },
  LPJ_SUBMITTED: { label: 'LPJ Diunggah (Verifikasi Bendahara)', cls: 'bg-purple-100 text-purple-800' },
  CLOSED_POSTED: { label: 'Selesai & Masuk Antrean BKU', cls: 'bg-emerald-700 text-white' },
};

const INPUT_CLS =
  'w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-100 disabled:opacity-60';

function canActorOpenMode(
  row: RabRequestRow,
  mode: 'TREASURER' | 'HEADMASTER' | 'DISBURSE' | 'LPJ'
): boolean {
  if (mode === 'TREASURER') return row.status === 'PENDING_TREASURER' && row.can_treasurer_review;
  if (mode === 'HEADMASTER')
    return row.status === 'PENDING_HEADMASTER' && row.can_headmaster_review;
  if (mode === 'DISBURSE') return row.status === 'APPROVED' && row.can_treasurer_review;
  return row.status === 'DISBURSED' && (row.is_requester || row.can_treasurer_review);
}

export default function RabPage() {
  const school = useInstitutionSettings();
  const fallbackTerm = useMemo(
    () => resolveFinanceTerminology(school.institution_type, school.education_level),
    [school.institution_type, school.education_level]
  );

  const [apiTerm, setApiTerm] = useState<FinanceTerminology | null>(null);
  const terminology = apiTerm ?? fallbackTerm;

  const [requests, setRequests] = useState<RabRequestRow[]>([]);
  const [budgets, setBudgets] = useState<BudgetOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [form, setForm] = useState({
    unit_label: '',
    title: '',
    description: '',
    funding_source: 'BOS' as FinanceFundingSource,
    budget_plan_id: '',
    planned_date: getTodayWibIso(),
  });
  const [items, setItems] = useState<RabItemRow[]>([
    { name: '', qty: 1, unit: 'paket', unit_price: 0 },
  ]);

  const [actionModal, setActionModal] = useState<{
    row: RabRequestRow;
    mode: 'TREASURER' | 'HEADMASTER' | 'DISBURSE' | 'LPJ';
  } | null>(null);
  const [modalNotes, setModalNotes] = useState('');
  const [modalAmount, setModalAmount] = useState(0);
  const [modalChannel, setModalChannel] = useState<'TUNAI' | 'BANK' | 'NON_TUNAI'>('TUNAI');
  const [modalReceiptUrl, setModalReceiptUrl] = useState('');

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const actionModalRef = useRef<HTMLDivElement>(null);

  const isActionModalOpen = Boolean(
    actionModal && canActorOpenMode(actionModal.row, actionModal.mode)
  );
  useFocusTrap(actionModalRef, isActionModalOpen);

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 5000);
  }, []);

  const closeActionModal = useCallback(
    (force = false) => {
      if (!force && saving) return;
      setActionModal(null);
      setModalNotes('');
      setModalAmount(0);
      setModalChannel('TUNAI');
      setModalReceiptUrl('');
    },
    [saving]
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isActionModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        closeActionModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isActionModalOpen, saving, closeActionModal]);

  const totalRequested = useMemo(
    () => items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unit_price) || 0), 0),
    [items]
  );

  const selectableBudgets = useMemo(
    () => budgets.filter((b) => b.funding_source === form.funding_source),
    [budgets, form.funding_source]
  );

  const filteredRequests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return requests;
    return requests.filter((r) => {
      const hay = `${r.request_number} ${r.title} ${r.requester_name} ${r.unit_label} ${
        r.budget?.code || ''
      } ${r.budget?.name || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [requests, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredRequests.length / RAB_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedRequests = useMemo(() => {
    const start = (safePage - 1) * RAB_PAGE_SIZE;
    return filteredRequests.slice(start, start + RAB_PAGE_SIZE);
  }, [filteredRequests, safePage]);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/keuangan/rab?status=${encodeURIComponent(statusFilter)}`, {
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
        if (data.terminology) setApiTerm(data.terminology);
        setRequests(Array.isArray(data.requests) ? data.requests : []);
        setBudgets(Array.isArray(data.budgets) ? data.budgets : []);
      } else {
        setLoadError(data.error || 'Gagal memuat daftar pengajuan RAB.');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLoadError('Tidak dapat terhubung ke server untuk memuat data pengajuan RAB.');
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadData]);

  async function handleCreateRab(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (form.unit_label.trim().length < 2) {
      showToast('Unit / bidang pengaju minimal 2 karakter.', 'err');
      return;
    }
    if (form.title.trim().length < 3) {
      showToast('Judul kegiatan RAB minimal 3 karakter.', 'err');
      return;
    }
    const validItems = items.filter((it) => it.name.trim().length > 0 && it.qty > 0 && it.unit_price > 0);
    if (validItems.length === 0 || totalRequested <= 0) {
      showToast('Lengkapi minimal 1 baris rincian item RAB dengan harga satuan > 0.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/keuangan/rab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_REQUEST',
          fiscal_year: getCurrentWibYear(),
          funding_source: form.funding_source,
          budget_plan_id: form.budget_plan_id || null,
          unit_label: form.unit_label.trim(),
          title: form.title.trim(),
          description: form.description.trim() || null,
          planned_date: form.planned_date,
          items: validItems,
          requested_amount: totalRequested,
        }),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal mengajukan RAB.', 'err');
        return;
      }
      showToast(
        `Pengajuan RAB ${data.request?.request_number || ''} berhasil dikirim ke Tahap 1 (Verifikasi Bendahara).`,
        'ok'
      );
      setForm({
        unit_label: '',
        title: '',
        description: '',
        funding_source: 'BOS',
        budget_plan_id: '',
        planned_date: getTodayWibIso(),
      });
      setItems([{ name: '', qty: 1, unit: 'paket', unit_price: 0 }]);
      await loadData();
    } catch {
      showToast('Gagal terhubung ke server saat mengirim pengajuan RAB.', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function runTransition(payload: Record<string, unknown>, okMessage: string) {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/keuangan/rab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.status === 401) {
        setSessionExpired(true);
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal memproses status RAB.', 'err');
        return;
      }
      showToast(okMessage, 'ok');
      closeActionModal(true);
      await loadData();
    } catch {
      showToast('Gagal terhubung ke server saat memperbarui status RAB.', 'err');
    } finally {
      setSaving(false);
    }
  }

  if (accessDenied) {
    return (
      <>
        <PermissionDeniedState
          title="Akses Pengajuan RAB Dibatasi"
          description="Peran akun Anda tidak memiliki izin untuk mengakses modul Pengajuan RAB & Pencairan Dana Internal."
        />
        <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/keuangan/rab" />
      </>
    );
  }

  if (loading && !hasLoadedOnce) {
    return (
      <>
        <LoadingState title="Memuat data pengajuan RAB..." />
        <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/keuangan/rab" />
      </>
    );
  }

  if (loadError && !hasLoadedOnce) {
    return (
      <>
        <ErrorState
          title="Gagal Memuat Data Pengajuan RAB"
          message={loadError}
          onRetry={() => void loadData()}
        />
        <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/keuangan/rab" />
      </>
    );
  }

  return (
    <div className="space-y-6 min-w-0">
      <div className="glass-card rounded-3xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0">
        <div className="min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
            <ClipboardList className="w-3.5 h-3.5 shrink-0" />
            Alur Persetujuan 2-Tahap • {terminology.planShort}
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1.5 break-words">
            Pengajuan RAB &amp; Pencairan Dana Internal
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Pengaju (GTK/Waka/Panitia) → Tahap 1 Verifikasi Pagu oleh Bendahara → Tahap 2 Persetujuan{' '}
            {terminology.headLabel} → Pencairan &amp; Unggah LPJ → Antrean Posting BKU.
          </p>
        </div>
        <button
          type="button"
          disabled={loading || saving}
          onClick={() => void loadData()}
          className="min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 self-start shrink-0 transition disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Muat Ulang
        </button>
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
            onClick={() => void loadData()}
            className="px-2.5 py-1 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-900 font-semibold shrink-0 transition"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Form Pengajuan RAB Baru */}
      <form
        onSubmit={handleCreateRab}
        noValidate
        className="glass-card rounded-2xl p-5 space-y-4 min-w-0"
      >
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <Plus className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>Buat Pengajuan RAB Kegiatan / Operasional</span>
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label
              htmlFor="rab-unit-label"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Unit / Bidang / Panitia Pengaju
            </label>
            <input
              id="rab-unit-label"
              type="text"
              required
              disabled={saving}
              value={form.unit_label}
              onChange={(e) => setForm({ ...form, unit_label: e.target.value })}
              placeholder="Contoh: Waka Kesiswaan / Ekskul Pramuka"
              className={INPUT_CLS}
            />
          </div>
          <div className="md:col-span-2">
            <label
              htmlFor="rab-title"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Judul Kegiatan / Kebutuhan Dana
            </label>
            <input
              id="rab-title"
              type="text"
              required
              disabled={saving}
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Contoh: Pengadaan Perlengkapan Lomba KSM / OSN Tingkat Kabupaten"
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label
              htmlFor="rab-funding-source"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Usulan Sumber Dana
            </label>
            <select
              id="rab-funding-source"
              disabled={saving}
              value={form.funding_source}
              onChange={(e) =>
                setForm({
                  ...form,
                  funding_source: e.target.value as FinanceFundingSource,
                  budget_plan_id: '',
                })
              }
              className={INPUT_CLS}
            >
              {terminology.fundingSources.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="rab-budget-plan"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Pos {terminology.planShort} Terkait (Opsional)
            </label>
            <select
              id="rab-budget-plan"
              disabled={saving}
              value={form.budget_plan_id}
              onChange={(e) => setForm({ ...form, budget_plan_id: e.target.value })}
              className={INPUT_CLS}
            >
              <option value="">-- Biarkan Bendahara Memetakan --</option>
              {selectableBudgets.map((b) => (
                <option key={b.id} value={b.id}>
                  [{b.code}] {b.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="rab-planned-date"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Tanggal Rencana Pelaksanaan
            </label>
            <input
              id="rab-planned-date"
              type="date"
              required
              disabled={saving}
              value={form.planned_date}
              onChange={(e) => setForm({ ...form, planned_date: e.target.value })}
              className={INPUT_CLS}
            />
          </div>
          <div className="md:col-span-3">
            <label
              htmlFor="rab-description"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Keterangan / Latar Belakang Kegiatan (Opsional)
            </label>
            <input
              id="rab-description"
              type="text"
              disabled={saving}
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              placeholder="Ringkasan tujuan kegiatan atau catatan pendukung untuk Bendahara..."
              className={INPUT_CLS}
            />
          </div>
        </div>

        {/* Rincian Item RAB */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-700">
              Rincian Anggaran Biaya (RAB)
            </span>
            <button
              type="button"
              disabled={saving || items.length >= 100}
              onClick={() =>
                setItems((prev) => [...prev, { name: '', qty: 1, unit: 'unit', unit_price: 0 }])
              }
              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[11px] font-bold text-emerald-700 inline-flex items-center gap-1 transition disabled:opacity-50"
            >
              <Plus className="w-3 h-3" /> Tambah Baris Item
            </button>
          </div>

          <div className="space-y-2">
            {items.map((it, idx) => {
              const rowSubtotal = (Number(it.qty) || 0) * (Number(it.unit_price) || 0);
              return (
                <div
                  key={idx}
                  className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-2.5 sm:p-2 grid grid-cols-2 sm:grid-cols-12 gap-2 items-center"
                >
                  <div className="col-span-2 sm:col-span-4">
                    <input
                      type="text"
                      required
                      disabled={saving}
                      aria-label={`Nama barang atau jasa baris ${idx + 1}`}
                      placeholder="Nama barang / jasa..."
                      value={it.name}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                        )
                      }
                      className={INPUT_CLS}
                    />
                  </div>
                  <div className="col-span-1 sm:col-span-2">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      required
                      disabled={saving}
                      aria-label={`Jumlah baris ${idx + 1}`}
                      placeholder="Qty"
                      value={it.qty}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((row, i) =>
                            i === idx ? { ...row, qty: Math.max(1, Number(e.target.value) || 1) } : row
                          )
                        )
                      }
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                    />
                  </div>
                  <div className="col-span-1 sm:col-span-2">
                    <input
                      type="text"
                      required
                      disabled={saving}
                      aria-label={`Satuan baris ${idx + 1}`}
                      placeholder="satuan"
                      value={it.unit}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, unit: e.target.value } : row))
                        )
                      }
                      className={INPUT_CLS}
                    />
                  </div>
                  <div className="col-span-1 sm:col-span-2">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      required
                      disabled={saving}
                      aria-label={`Harga satuan baris ${idx + 1}`}
                      placeholder="Harga satuan (Rp)"
                      value={it.unit_price || ''}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((row, i) =>
                            i === idx
                              ? { ...row, unit_price: Math.max(0, Number(e.target.value) || 0) }
                              : row
                          )
                        )
                      }
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                    />
                  </div>
                  <div className="col-span-1 sm:col-span-2 flex items-center justify-between sm:justify-end gap-1.5">
                    <span className="text-[11px] font-mono font-semibold text-slate-700 tabular-nums truncate">
                      {formatRupiah(rowSubtotal)}
                    </span>
                    {items.length > 1 && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label={`Hapus baris item ${idx + 1}`}
                        className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center text-rose-500 hover:bg-rose-50 rounded-lg shrink-0 transition disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <p className="text-xs font-bold text-slate-700 tabular-nums">
            Total Usulan RAB:{' '}
            <span className="text-emerald-700 text-sm font-mono">
              {formatRupiah(totalRequested)}
            </span>
          </p>
          <button
            type="submit"
            disabled={saving || totalRequested <= 0}
            className="w-full sm:w-auto min-h-[42px] px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Kirim Pengajuan RAB (Tahap 1)
          </button>
        </div>
      </form>

      {/* Daftar Pengajuan RAB */}
      <div className="glass-card rounded-2xl p-5 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900 tabular-nums">
            Daftar Pengajuan RAB ({filteredRequests.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-none min-w-[180px] sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Cari nomor, judul, atau pengaju RAB"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari nomor, judul, pengaju..."
                className="w-full min-h-[36px] rounded-xl border border-slate-300 bg-white pl-8 pr-8 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setPage(1);
                  }}
                  aria-label="Hapus pencarian RAB"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <select
              aria-label="Filter status RAB"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
            >
              <option value="ALL">Semua Status</option>
              <option value="PENDING_TREASURER">Menunggu Verifikasi Bendahara</option>
              <option value="REVISION_REQUESTED">Perlu Revisi</option>
              <option value="PENDING_HEADMASTER">Menunggu Persetujuan Kepala</option>
              <option value="APPROVED">Disetujui (Siap Cair)</option>
              <option value="DISBURSED">Dicairkan (Tunggu LPJ)</option>
              <option value="LPJ_SUBMITTED">LPJ Diunggah</option>
              <option value="CLOSED_POSTED">Selesai</option>
              <option value="REJECTED">Ditolak</option>
            </select>
          </div>
        </div>

        {loading ? (
          <LoadingState title="Memuat daftar pengajuan RAB..." />
        ) : filteredRequests.length === 0 ? (
          requests.length === 0 && statusFilter === 'ALL' ? (
            <EmptyState
              icon={<ClipboardList className="w-6 h-6" />}
              title="Belum ada pengajuan RAB"
              description="Gunakan formulir di atas untuk membuat pengajuan RAB kegiatan atau operasional baru."
            />
          ) : (
            <NoSearchResultState
              query={searchQuery || statusFilter}
              onReset={() => {
                setSearchQuery('');
                setStatusFilter('ALL');
                setPage(1);
              }}
            />
          )
        ) : (
          <>
            <div className="space-y-3">
              {paginatedRequests.map((r) => {
                const st = STATUS_META[r.status] || STATUS_META.DRAFT;
                return (
                  <div
                    key={r.id}
                    className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5 min-w-0"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-bold text-emerald-700">
                            {r.request_number}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${st.cls}`}>
                            {st.label}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-semibold">
                            {getFundingSourceLabel(r.funding_source, terminology)}
                          </span>
                          {Array.isArray(r.items) && r.items.length > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold tabular-nums">
                              {r.items.length} item
                            </span>
                          )}
                        </div>
                        <h4 className="text-sm font-bold text-slate-900 mt-1 break-words">
                          {r.title}
                        </h4>
                        <p className="text-[11px] text-slate-500 break-words">
                          Pengaju: <strong>{r.requester_name}</strong> ({r.unit_label}) • Rencana:{' '}
                          <span className="tabular-nums">{r.planned_date}</span>
                          {r.budget
                            ? ` • Pos ${terminology.planShort}: [${r.budget.code}] ${r.budget.name}`
                            : ''}
                        </p>
                        {r.description && (
                          <p className="text-[11px] text-slate-600 mt-1 break-words">
                            {r.description}
                          </p>
                        )}
                      </div>
                      <div className="sm:text-right shrink-0 tabular-nums">
                        <p className="text-sm font-extrabold font-mono text-slate-900">
                          {formatRupiah(r.approved_amount ?? r.requested_amount)}
                        </p>
                        {r.lpj_actual_amount != null && (
                          <p className="text-[11px] font-semibold text-indigo-700">
                            Realisasi LPJ: {formatRupiah(r.lpj_actual_amount)}
                          </p>
                        )}
                      </div>
                    </div>

                    {(r.treasurer_notes || r.headmaster_notes || r.lpj_notes || r.lpj_receipt_url) && (
                      <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-2.5 text-[11px] text-slate-600 space-y-1">
                        {r.treasurer_notes && (
                          <p className="break-words">Catatan Bendahara: {r.treasurer_notes}</p>
                        )}
                        {r.headmaster_notes && (
                          <p className="break-words">
                            Catatan {terminology.headLabel}: {r.headmaster_notes}
                          </p>
                        )}
                        {r.lpj_notes && <p className="break-words">Catatan LPJ: {r.lpj_notes}</p>}
                        {isSafeReceiptUrl(r.lpj_receipt_url) && (
                          <a
                            href={r.lpj_receipt_url!}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline"
                          >
                            Lihat Berkas LPJ / Nota <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    )}

                    {/* Aksi sesuai peran & status */}
                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      {r.status === 'PENDING_TREASURER' && r.can_treasurer_review && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setActionModal({ row: r, mode: 'TREASURER' });
                            setModalNotes('');
                            setModalAmount(r.requested_amount);
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 transition disabled:opacity-50"
                        >
                          Verifikasi Tahap 1 (Bendahara)
                        </button>
                      )}

                      {r.status === 'PENDING_HEADMASTER' && r.can_headmaster_review && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setActionModal({ row: r, mode: 'HEADMASTER' });
                            setModalNotes('');
                            setModalAmount(r.approved_amount ?? r.requested_amount);
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 transition disabled:opacity-50"
                        >
                          Persetujuan Tahap 2 ({terminology.headLabel})
                        </button>
                      )}

                      {r.status === 'APPROVED' && r.can_treasurer_review && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setActionModal({ row: r, mode: 'DISBURSE' });
                            setModalChannel('TUNAI');
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1 transition disabled:opacity-50"
                        >
                          <Wallet className="w-3.5 h-3.5" /> Cairkan Dana
                        </button>
                      )}

                      {r.status === 'DISBURSED' && (r.is_requester || r.can_treasurer_review) && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setActionModal({ row: r, mode: 'LPJ' });
                            setModalAmount(r.approved_amount ?? r.requested_amount);
                            setModalReceiptUrl('');
                            setModalNotes('');
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 inline-flex items-center gap-1 transition disabled:opacity-50"
                        >
                          <FileCheck2 className="w-3.5 h-3.5" /> Unggah LPJ &amp; Nota
                        </button>
                      )}

                      {r.status === 'LPJ_SUBMITTED' && r.can_treasurer_review && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            void runTransition(
                              { action: 'VERIFY_LPJ', request_id: r.id },
                              'LPJ diverifikasi & realisasi otomatis masuk Antrean Posting BKU.'
                            )
                          }
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 transition disabled:opacity-50"
                        >
                          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Verifikasi LPJ &amp; Kirim ke Antrean BKU
                        </button>
                      )}

                      {r.status === 'REVISION_REQUESTED' && r.is_requester && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() =>
                            void runTransition(
                              { action: 'SUBMIT_TO_TREASURER', request_id: r.id },
                              'RAB diajukan ulang ke Tahap 1 (Bendahara).'
                            )
                          }
                          className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 inline-flex items-center gap-1.5 transition disabled:opacity-50"
                        >
                          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                          Ajukan Ulang
                        </button>
                      )}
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
                  {filteredRequests.length} pengajuan)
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

      {/* Modal Aksi Workflow RAB */}
      {isActionModalOpen && actionModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="rab-action-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeActionModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={actionModalRef}
            className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl border border-slate-200 my-auto"
          >
            <div className="flex items-center justify-between gap-2 p-5 border-b border-slate-100 shrink-0">
              <h4 id="rab-action-modal-title" className="text-sm font-bold text-slate-900">
                {actionModal.mode === 'TREASURER'
                  ? 'Verifikasi Pagu Tahap 1 (Bendahara)'
                  : actionModal.mode === 'HEADMASTER'
                    ? `Persetujuan Tahap 2 (${terminology.headLabel})`
                    : actionModal.mode === 'DISBURSE'
                      ? 'Catat Pencairan Dana RAB'
                      : 'Unggah LPJ & Realisasi Belanja'}
              </h4>
              <button
                type="button"
                disabled={saving}
                onClick={() => closeActionModal()}
                aria-label="Tutup modal aksi RAB"
                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto flex-1">
              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 text-xs text-slate-600">
                <p className="font-bold text-slate-900 break-words">{actionModal.row.title}</p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {actionModal.row.request_number} • Usulan:{' '}
                  {formatRupiah(actionModal.row.requested_amount)}
                </p>
              </div>

              {(actionModal.mode === 'TREASURER' || actionModal.mode === 'HEADMASTER') && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="rab-modal-amount"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Nominal Disetujui (Rp)
                    </label>
                    <input
                      id="rab-modal-amount"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      disabled={saving}
                      value={modalAmount || ''}
                      onChange={(e) => setModalAmount(Math.max(0, Number(e.target.value) || 0))}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rab-modal-notes"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Catatan Verifikasi / Revisi
                    </label>
                    <textarea
                      id="rab-modal-notes"
                      rows={3}
                      disabled={saving}
                      value={modalNotes}
                      onChange={(e) => setModalNotes(e.target.value)}
                      placeholder="Tambahkan catatan verifikasi, alasan revisi, atau penolakan..."
                      className={INPUT_CLS}
                    />
                  </div>
                </div>
              )}

              {actionModal.mode === 'DISBURSE' && (
                <div>
                  <label
                    htmlFor="rab-modal-channel"
                    className="block text-[11px] font-semibold text-slate-700 mb-1"
                  >
                    Kanal Pencairan Dana
                  </label>
                  <select
                    id="rab-modal-channel"
                    disabled={saving}
                    value={modalChannel}
                    onChange={(e) =>
                      setModalChannel(e.target.value as 'TUNAI' | 'BANK' | 'NON_TUNAI')
                    }
                    className={INPUT_CLS}
                  >
                    <option value="TUNAI">Kas Tunai</option>
                    <option value="BANK">Transfer Bank</option>
                    <option value="NON_TUNAI">Non-Tunai / QRIS</option>
                  </select>
                </div>
              )}

              {actionModal.mode === 'LPJ' && (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="rab-lpj-amount"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Nominal Realisasi Aktual (Rp)
                    </label>
                    <input
                      id="rab-lpj-amount"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      disabled={saving}
                      value={modalAmount || ''}
                      onChange={(e) => setModalAmount(Math.max(0, Number(e.target.value) || 0))}
                      className={`${INPUT_CLS} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rab-lpj-url"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Tautan Nota / Foto LPJ (URL Google Drive / R2)
                    </label>
                    <input
                      id="rab-lpj-url"
                      type="url"
                      disabled={saving}
                      value={modalReceiptUrl}
                      onChange={(e) => setModalReceiptUrl(e.target.value)}
                      placeholder="https://..."
                      className={INPUT_CLS}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="rab-lpj-notes"
                      className="block text-[11px] font-semibold text-slate-700 mb-1"
                    >
                      Catatan Realisasi LPJ
                    </label>
                    <textarea
                      id="rab-lpj-notes"
                      rows={2}
                      disabled={saving}
                      value={modalNotes}
                      onChange={(e) => setModalNotes(e.target.value)}
                      className={INPUT_CLS}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:flex-wrap sm:justify-end gap-2 p-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
              {(actionModal.mode === 'TREASURER' || actionModal.mode === 'HEADMASTER') && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void runTransition(
                        {
                          action:
                            actionModal.mode === 'TREASURER'
                              ? 'TREASURER_REJECT'
                              : 'HEADMASTER_REJECT',
                          request_id: actionModal.row.id,
                          notes: modalNotes.trim() || null,
                        },
                        'Pengajuan RAB ditolak.'
                      )
                    }
                    className="min-h-[44px] sm:min-h-[38px] px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Tolak
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void runTransition(
                        {
                          action:
                            actionModal.mode === 'TREASURER'
                              ? 'TREASURER_REVISE'
                              : 'HEADMASTER_REVISE',
                          request_id: actionModal.row.id,
                          notes: modalNotes.trim() || null,
                        },
                        'RAB dikembalikan untuk revisi.'
                      )
                    }
                    className="min-h-[44px] sm:min-h-[38px] px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Minta Revisi
                  </button>
                  <button
                    type="button"
                    disabled={saving || modalAmount <= 0}
                    onClick={() =>
                      void runTransition(
                        {
                          action:
                            actionModal.mode === 'TREASURER'
                              ? 'TREASURER_APPROVE'
                              : 'HEADMASTER_APPROVE',
                          request_id: actionModal.row.id,
                          approved_amount: modalAmount,
                          notes: modalNotes.trim() || null,
                        },
                        actionModal.mode === 'TREASURER'
                          ? `Pagu terverifikasi. RAB diteruskan ke Tahap 2 (${terminology.headLabel}).`
                          : 'RAB disetujui final dan siap dicairkan Bendahara.'
                      )
                    }
                    className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Setujui
                  </button>
                </>
              )}

              {actionModal.mode === 'DISBURSE' && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => closeActionModal()}
                    className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void runTransition(
                        {
                          action: 'DISBURSE',
                          request_id: actionModal.row.id,
                          disbursement_channel: modalChannel,
                        },
                        'Dana RAB dicatat cair. Menunggu pengaju mengunggah LPJ.'
                      )
                    }
                    className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Konfirmasi Cairkan Dana
                  </button>
                </>
              )}

              {actionModal.mode === 'LPJ' && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => closeActionModal()}
                    className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition disabled:opacity-60"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={saving || modalAmount <= 0}
                    onClick={() => {
                      const trimmedUrl = modalReceiptUrl.trim();
                      if (trimmedUrl && !isSafeReceiptUrl(trimmedUrl)) {
                        showToast(
                          'Tautan berkas LPJ harus diawali http://, https://, atau path internal (/).',
                          'err'
                        );
                        return;
                      }
                      void runTransition(
                        {
                          action: 'SUBMIT_LPJ',
                          request_id: actionModal.row.id,
                          lpj_actual_amount: modalAmount,
                          lpj_receipt_url: trimmedUrl || null,
                          notes: modalNotes.trim() || null,
                        },
                        'LPJ berhasil diunggah dan menunggu verifikasi Bendahara.'
                      );
                    }}
                    className="min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition disabled:opacity-50"
                  >
                    {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Kirim LPJ
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <SessionExpiredModal open={sessionExpired} loginHref="/login?next=/portal/keuangan/rab" />
    </div>
  );
}
