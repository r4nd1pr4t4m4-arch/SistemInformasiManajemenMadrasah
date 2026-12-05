'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  FileCheck2,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useInstitutionSettings } from '@/lib/hooks/use-institution-settings';
import {
  getFundingSourceLabel,
  resolveFinanceTerminology,
  type FinanceFundingSource,
  type FinanceTerminology,
} from '@/lib/domain/finance-terminology';
import { formatRupiah, getCurrentWibYear, getTodayWibIso, isSafeReceiptUrl } from '@/components/portal/keuangan/kas-rkas/types';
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
  'w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600';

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
  const [saving, setSaving] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ALL');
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

  const totalRequested = useMemo(
    () => items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unit_price) || 0), 0),
    [items]
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/keuangan/rab?status=${statusFilter}`, { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (data.terminology) setApiTerm(data.terminology);
        setRequests(Array.isArray(data.requests) ? data.requests : []);
        setBudgets(Array.isArray(data.budgets) ? data.budgets : []);
      }
    } finally {
      setLoading(false);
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
    if (saving || totalRequested <= 0) return;
    setSaving(true);
    try {
      const validItems = items.filter((it) => it.name.trim().length > 0 && it.unit_price > 0);
      const res = await fetch('/api/keuangan/rab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_REQUEST',
          fiscal_year: getCurrentWibYear(),
          funding_source: form.funding_source,
          budget_plan_id: form.budget_plan_id || null,
          unit_label: form.unit_label,
          title: form.title,
          description: form.description || null,
          planned_date: form.planned_date,
          items: validItems,
          requested_amount: totalRequested,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Gagal mengajukan RAB.' });
        return;
      }
      setToast({
        type: 'ok',
        text: `Pengajuan RAB ${data.request?.request_number || ''} berhasil dikirim ke Tahap 1 (Verifikasi Bendahara).`,
      });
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
    } finally {
      setSaving(false);
    }
  }

  async function runTransition(payload: Record<string, unknown>, okMessage: string) {
    setSaving(true);
    try {
      const res = await fetch('/api/keuangan/rab', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Gagal memproses status RAB.' });
        return;
      }
      setToast({ type: 'ok', text: okMessage });
      setActionModal(null);
      await loadData();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-3xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold">
            <ClipboardList className="w-3.5 h-3.5" />
            Alur Persetujuan 2-Tahap • {terminology.planShort}
          </span>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1.5">
            Pengajuan RAB &amp; Pencairan Dana Internal
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Pengaju (GTK/Waka/Panitia) → Tahap 1 Verifikasi Pagu oleh Bendahara → Tahap 2 Persetujuan{' '}
            {terminology.headLabel} → Pencairan &amp; Unggah LPJ → Antrean Posting BKU.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Muat Ulang
        </button>
      </div>

      {toast && (
        <div
          className={`rounded-2xl px-4 py-3 text-xs font-semibold flex items-center justify-between gap-2 ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border border-rose-200 text-rose-800'
          }`}
        >
          <span className="flex items-center gap-2">
            {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
            {toast.text}
          </span>
          <button type="button" onClick={() => setToast(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Form Pengajuan RAB Baru */}
      <form onSubmit={handleCreateRab} className="glass-card rounded-2xl p-5 space-y-4">
        <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <Plus className="w-4 h-4 text-emerald-700" />
          Buat Pengajuan RAB Kegiatan / Operasional
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Unit / Bidang / Panitia Pengaju
            </label>
            <input
              type="text"
              required
              value={form.unit_label}
              onChange={(e) => setForm({ ...form, unit_label: e.target.value })}
              placeholder="Contoh: Waka Kesiswaan / Ekskul Pramuka"
              className={INPUT_CLS}
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Judul Kegiatan / Kebutuhan Dana
            </label>
            <input
              type="text"
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Contoh: Pengadaan Perlengkapan Lomba KSM / OSN Tingkat Kabupaten"
              className={INPUT_CLS}
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Usulan Sumber Dana
            </label>
            <select
              value={form.funding_source}
              onChange={(e) =>
                setForm({ ...form, funding_source: e.target.value as FinanceFundingSource })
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
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Pos {terminology.planShort} Terkait (Opsional)
            </label>
            <select
              value={form.budget_plan_id}
              onChange={(e) => setForm({ ...form, budget_plan_id: e.target.value })}
              className={INPUT_CLS}
            >
              <option value="">-- Biarkan Bendahara Memetakan --</option>
              {budgets.map((b) => (
                <option key={b.id} value={b.id}>
                  [{b.code}] {b.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1">
              Tanggal Rencana Pelaksanaan
            </label>
            <input
              type="date"
              required
              value={form.planned_date}
              onChange={(e) => setForm({ ...form, planned_date: e.target.value })}
              className={INPUT_CLS}
            />
          </div>
        </div>

        {/* Rincian Item RAB */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-bold text-slate-700">Rincian Anggaran Biaya (RAB)</label>
            <button
              type="button"
              onClick={() =>
                setItems((prev) => [...prev, { name: '', qty: 1, unit: 'unit', unit_price: 0 }])
              }
              className="text-[11px] font-bold text-emerald-700 hover:underline inline-flex items-center gap-1"
            >
              <Plus className="w-3 h-3" /> Tambah Baris Item
            </button>
          </div>
          {items.map((it, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center">
              <input
                type="text"
                required
                placeholder="Nama barang / jasa..."
                value={it.name}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                  )
                }
                className={`col-span-5 ${INPUT_CLS}`}
              />
              <input
                type="number"
                min={1}
                required
                value={it.qty}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((row, i) =>
                      i === idx ? { ...row, qty: Number(e.target.value) || 1 } : row
                    )
                  )
                }
                className={`col-span-2 ${INPUT_CLS}`}
              />
              <input
                type="text"
                required
                placeholder="satuan"
                value={it.unit}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((row, i) => (i === idx ? { ...row, unit: e.target.value } : row))
                  )
                }
                className={`col-span-2 ${INPUT_CLS}`}
              />
              <input
                type="number"
                min={0}
                required
                placeholder="Harga satuan"
                value={it.unit_price || ''}
                onChange={(e) =>
                  setItems((prev) =>
                    prev.map((row, i) =>
                      i === idx ? { ...row, unit_price: Number(e.target.value) || 0 } : row
                    )
                  )
                }
                className={`col-span-2 ${INPUT_CLS}`}
              />
              <div className="col-span-1 flex justify-end">
                {items.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <p className="text-xs font-bold text-slate-700">
            Total Usulan RAB: <span className="text-emerald-700 text-sm">{formatRupiah(totalRequested)}</span>
          </p>
          <button
            type="submit"
            disabled={saving || totalRequested <= 0}
            className="px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            Kirim Pengajuan RAB (Tahap 1)
          </button>
        </div>
      </form>

      {/* Daftar Pengajuan RAB */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            Daftar Pengajuan RAB ({requests.length})
          </h3>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
          >
            <option value="ALL">Semua Status</option>
            <option value="PENDING_TREASURER">Menunggu Verifikasi Bendahara</option>
            <option value="PENDING_HEADMASTER">Menunggu Persetujuan Kepala</option>
            <option value="APPROVED">Disetujui (Siap Cair)</option>
            <option value="DISBURSED">Dicairkan (Tunggu LPJ)</option>
            <option value="LPJ_SUBMITTED">LPJ Diunggah</option>
            <option value="CLOSED_POSTED">Selesai</option>
          </select>
        </div>

        {loading ? (
          <p className="text-xs text-slate-500 py-8 text-center">Memuat daftar pengajuan RAB...</p>
        ) : requests.length === 0 ? (
          <p className="text-xs text-slate-500 py-8 text-center">Belum ada pengajuan RAB.</p>
        ) : (
          <div className="space-y-3">
            {requests.map((r) => {
              const st = STATUS_META[r.status] || STATUS_META.DRAFT;
              return (
                <div
                  key={r.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold text-emerald-700">
                          {r.request_number}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${st.cls}`}>
                          {st.label}
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-semibold">
                          {getFundingSourceLabel(r.funding_source, terminology)}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-slate-900 mt-1">{r.title}</h4>
                      <p className="text-[11px] text-slate-500">
                        Pengaju: <strong>{r.requester_name}</strong> ({r.unit_label}) • Rencana:{' '}
                        {r.planned_date}
                        {r.budget ? ` • Pos ${terminology.planShort}: [${r.budget.code}] ${r.budget.name}` : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-extrabold text-slate-900">
                        {formatRupiah(r.approved_amount ?? r.requested_amount)}
                      </p>
                      {r.lpj_actual_amount != null && (
                        <p className="text-[11px] font-semibold text-indigo-700">
                          Realisasi LPJ: {formatRupiah(r.lpj_actual_amount)}
                        </p>
                      )}
                    </div>
                  </div>

                  {(r.treasurer_notes || r.headmaster_notes || r.lpj_receipt_url) && (
                    <div className="rounded-xl bg-slate-50 p-2.5 text-[11px] text-slate-600 space-y-1">
                      {r.treasurer_notes && <p>Catatan Bendahara: {r.treasurer_notes}</p>}
                      {r.headmaster_notes && (
                        <p>
                          Catatan {terminology.headLabel}: {r.headmaster_notes}
                        </p>
                      )}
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
                        onClick={() => {
                          setActionModal({ row: r, mode: 'TREASURER' });
                          setModalNotes('');
                          setModalAmount(r.requested_amount);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-amber-600 text-white text-xs font-bold hover:bg-amber-700"
                      >
                        Verifikasi Tahap 1 (Bendahara)
                      </button>
                    )}

                    {r.status === 'PENDING_HEADMASTER' && r.can_headmaster_review && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionModal({ row: r, mode: 'HEADMASTER' });
                          setModalNotes('');
                          setModalAmount(r.approved_amount ?? r.requested_amount);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700"
                      >
                        Persetujuan Tahap 2 ({terminology.headLabel})
                      </button>
                    )}

                    {r.status === 'APPROVED' && r.can_treasurer_review && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionModal({ row: r, mode: 'DISBURSE' });
                          setModalChannel('TUNAI');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center gap-1"
                      >
                        <Wallet className="w-3.5 h-3.5" /> Cairkan Dana
                      </button>
                    )}

                    {r.status === 'DISBURSED' && (r.is_requester || r.can_treasurer_review) && (
                      <button
                        type="button"
                        onClick={() => {
                          setActionModal({ row: r, mode: 'LPJ' });
                          setModalAmount(r.approved_amount ?? r.requested_amount);
                          setModalReceiptUrl('');
                          setModalNotes('');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 inline-flex items-center gap-1"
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
                        className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800"
                      >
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
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                      >
                        Ajukan Ulang
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Aksi Workflow RAB */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                {actionModal.mode === 'TREASURER'
                  ? 'Verifikasi Pagu Tahap 1 (Bendahara)'
                  : actionModal.mode === 'HEADMASTER'
                    ? `Persetujuan Tahap 2 (${terminology.headLabel})`
                    : actionModal.mode === 'DISBURSE'
                      ? 'Catat Pencairan Dana RAB'
                      : 'Unggah LPJ & Realisasi Belanja'}
              </h4>
              <button type="button" onClick={() => setActionModal(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            <p className="text-xs text-slate-600">
              <strong>{actionModal.row.title}</strong> ({actionModal.row.request_number})
            </p>

            {(actionModal.mode === 'TREASURER' || actionModal.mode === 'HEADMASTER') && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nominal Disetujui (Rp)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={modalAmount}
                    onChange={(e) => setModalAmount(Number(e.target.value) || 0)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Catatan Verifikasi / Revisi
                  </label>
                  <textarea
                    rows={3}
                    value={modalNotes}
                    onChange={(e) => setModalNotes(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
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
                          notes: modalNotes,
                        },
                        'Pengajuan RAB ditolak.'
                      )
                    }
                    className="px-3 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold"
                  >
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
                          notes: modalNotes,
                        },
                        'RAB dikembalikan untuk revisi.'
                      )
                    }
                    className="px-3 py-2 rounded-xl bg-amber-500 text-white text-xs font-bold"
                  >
                    Minta Revisi
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void runTransition(
                        {
                          action:
                            actionModal.mode === 'TREASURER'
                              ? 'TREASURER_APPROVE'
                              : 'HEADMASTER_APPROVE',
                          request_id: actionModal.row.id,
                          approved_amount: modalAmount,
                          notes: modalNotes,
                        },
                        actionModal.mode === 'TREASURER'
                          ? `Pagu terverifikasi. RAB diteruskan ke Tahap 2 (${terminology.headLabel}).`
                          : 'RAB disetujui final dan siap dicairkan Bendahara.'
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold"
                  >
                    Setujui
                  </button>
                </div>
              </div>
            )}

            {actionModal.mode === 'DISBURSE' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Kanal Pencairan Dana
                  </label>
                  <select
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
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setActionModal(null)}
                    className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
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
                    className="px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold"
                  >
                    Konfirmasi Cairkan Dana
                  </button>
                </div>
              </div>
            )}

            {actionModal.mode === 'LPJ' && (
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Nominal Realisasi Aktual (Rp)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={modalAmount}
                    onChange={(e) => setModalAmount(Number(e.target.value) || 0)}
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Tautan Nota / Foto LPJ (URL Google Drive / R2)
                  </label>
                  <input
                    type="text"
                    value={modalReceiptUrl}
                    onChange={(e) => setModalReceiptUrl(e.target.value)}
                    placeholder="https://..."
                    className={INPUT_CLS}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Catatan Realisasi LPJ
                  </label>
                  <textarea
                    rows={2}
                    value={modalNotes}
                    onChange={(e) => setModalNotes(e.target.value)}
                    className={INPUT_CLS}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setActionModal(null)}
                    className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={saving || modalAmount <= 0}
                    onClick={() =>
                      void runTransition(
                        {
                          action: 'SUBMIT_LPJ',
                          request_id: actionModal.row.id,
                          lpj_actual_amount: modalAmount,
                          lpj_receipt_url: modalReceiptUrl || null,
                          notes: modalNotes,
                        },
                        'LPJ berhasil diunggah dan menunggu verifikasi Bendahara.'
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold"
                  >
                    Kirim LPJ
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
