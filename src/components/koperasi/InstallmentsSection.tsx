'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  FileText,
  RefreshCw,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import type { KoperasiPaymentMethod } from '@/lib/koperasi/payment-calc';

interface InstallmentRow {
  id: string;
  installment_code: string;
  member_name: string;
  member_code: string;
  product_name_snapshot: string;
  cash_price: number;
  tenor_months: number;
  monthly_amount: number;
  total_amount: number;
  status: string;
  applicant_notes: string;
  admin_notes: string;
  agreement_pdf_url: string | null;
  created_at: string;
}

interface ScheduleRow {
  id: string;
  installment_number: number;
  due_date: string;
  base_amount: number;
  grand_total: number;
  payment_method: string | null;
  status: string;
  payment_proof_url: string | null;
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export function InstallmentsSection({
  isAdminMode,
  onToast,
}: {
  isAdminMode: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [rows, setRows] = useState<InstallmentRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);

  const [detail, setDetail] = useState<{
    installment: InstallmentRow;
    schedules: ScheduleRow[];
  } | null>(null);
  const [payingSched, setPayingSched] = useState<ScheduleRow | null>(null);
  const [payMethod, setPayMethod] = useState<KoperasiPaymentMethod>('TUNAI');
  const [proofKey, setProofKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = isAdminMode ? '?scope=all' : '';
      const res = await fetch(`/api/koperasi/installments${qs}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok) setRows(data.installments || []);
    } finally {
      setLoading(false);
    }
  }, [isAdminMode]);

  useEffect(() => {
    load();
  }, [load]);

  const openSchedule = async (id: string) => {
    const res = await fetch(`/api/koperasi/installments?id=${encodeURIComponent(id)}`, {
      cache: 'no-store',
    });
    const data = await res.json();
    if (res.ok) setDetail(data);
  };

  const handleApproval = async (inst: InstallmentRow, approve: boolean) => {
    const adminNotes = prompt(
      approve
        ? `Catatan persetujuan untuk ${inst.installment_code} (opsional):`
        : `Alasan penolakan untuk ${inst.installment_code}:`
    );
    if (adminNotes === null) return;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/installments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: approve ? 'APPROVE' : 'REJECT_APPLICATION',
          id: inst.id,
          adminNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Gagal memproses approval.', 'error');
      onToast(data.message, 'success');
      load();
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async (inst: InstallmentRow) => {
    const reason = prompt(`Alasan pembatalan ${inst.installment_code} (min. 5 karakter):`);
    if (!reason || reason.trim().length < 5) return;
    const res = await fetch('/api/koperasi/installments', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'CANCEL', id: inst.id, reason: reason.trim() }),
    });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal membatalkan cicilan.', 'error');
    onToast(data.message, 'success');
    load();
  };

  const handleGeneratePdf = async (instId: string) => {
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/installments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'GENERATE_AGREEMENT', id: instId }),
      });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Gagal membuat PDF perjanjian.', 'error');
      onToast(data.message, 'success');
      openSchedule(instId);
    } finally {
      setBusy(false);
    }
  };

  const uploadProof = async (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/koperasi/cart-checkout', { method: 'POST', body: fd });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Upload bukti gagal.', 'error');
    setProofKey(data.proofKey);
    onToast('Bukti bayar angsuran terunggah.', 'success');
  };

  const submitPaySchedule = async () => {
    if (!payingSched || !detail) return;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/installments', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'PAY_SCHEDULE',
          scheduleId: payingSched.id,
          paymentMethod: payMethod,
          paymentProofKey: proofKey,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Pembayaran angsuran gagal.', 'error');
      onToast(data.message, 'success');
      setPayingSched(null);
      setProofKey(null);
      openSchedule(detail.installment.id);
      load();
    } finally {
      setBusy(false);
    }
  };

  const adminDirectPay = async (sched: ScheduleRow) => {
    if (!detail) return;
    if (!confirm(`Tandai angsuran bulan ke-${sched.installment_number} sebagai LUNAS langsung?`)) return;
    const res = await fetch('/api/koperasi/installments', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'ADMIN_DIRECT_PAY', scheduleId: sched.id }),
    });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal mencatat pembayaran.', 'error');
    onToast(data.message, 'success');
    openSchedule(detail.installment.id);
    load();
  };

  const filtered = rows.filter((r) => statusFilter === 'ALL' || r.status === statusFilter);
  const counts = {
    Pending: rows.filter((r) => r.status === 'Pending').length,
    Berjalan: rows.filter((r) => r.status === 'Berjalan').length,
    Lunas: rows.filter((r) => r.status === 'Lunas').length,
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          { key: 'ALL', label: 'Semua', val: rows.length },
          { key: 'Pending', label: 'Pending', val: counts.Pending },
          { key: 'Berjalan', label: 'Berjalan', val: counts.Berjalan },
          { key: 'Lunas', label: 'Lunas', val: counts.Lunas },
        ].map((k) => (
          <button
            key={k.key}
            type="button"
            onClick={() => setStatusFilter(k.key)}
            className={`rounded-2xl border p-4 text-left transition ${
              statusFilter === k.key
                ? 'border-emerald-600 bg-emerald-50'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <p className="text-xs text-slate-500">{k.label}</p>
            <p className="text-2xl font-extrabold text-slate-900 mt-0.5">{k.val}</p>
          </button>
        ))}
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="space-y-3">
        {filtered.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            {loading ? 'Memuat data cicilan...' : 'Belum ada data cicilan.'}
          </p>
        ) : (
          filtered.map((inst) => (
            <div
              key={inst.id}
              className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="text-xs font-mono font-bold text-indigo-700">
                  {inst.installment_code} • {inst.status}
                </p>
                <p className="font-bold text-slate-900 mt-0.5">{inst.product_name_snapshot}</p>
                {isAdminMode && (
                  <p className="text-xs text-slate-600">
                    Pemohon: <b>{inst.member_name}</b> ({inst.member_code})
                  </p>
                )}
                <p className="text-xs text-slate-500 mt-1">
                  Tenor {inst.tenor_months} bulan × <b>{fmtRp(inst.monthly_amount)}/bln</b> (Total{' '}
                  {fmtRp(inst.total_amount)})
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {isAdminMode && inst.status === 'Pending' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleApproval(inst, true)}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleApproval(inst, false)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Tolak
                    </button>
                  </>
                )}
                {(inst.status === 'Berjalan' || inst.status === 'Lunas') && (
                  <button
                    type="button"
                    onClick={() => openSchedule(inst.id)}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700"
                  >
                    <Calendar className="h-3.5 w-3.5" /> Jadwal Angsuran
                  </button>
                )}
                {inst.status === 'Pending' && (
                  <button
                    type="button"
                    onClick={() => handleCancel(inst)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700"
                  >
                    Batalkan
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal Jadwal Angsuran & Surat Perjanjian PDF */}
      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-4 text-sm">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="font-bold text-slate-900">
                  Jadwal Angsuran — {detail.installment.installment_code}
                </h3>
                <p className="text-xs text-slate-500">{detail.installment.product_name_snapshot}</p>
              </div>
              <button type="button" onClick={() => setDetail(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>

            {/* Surat Perjanjian Cicilan PDF */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-slate-800">
                <FileText className="h-4 w-4 text-emerald-600" />
                Surat Perjanjian Cicilan 0% (PDF)
              </div>
              <div className="flex gap-2">
                {detail.installment.agreement_pdf_url && (
                  <a
                    href={detail.installment.agreement_pdf_url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white"
                  >
                    Buka PDF
                  </a>
                )}
                {isAdminMode && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleGeneratePdf(detail.installment.id)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700"
                  >
                    {detail.installment.agreement_pdf_url ? 'Generate Ulang PDF' : 'Generate PDF'}
                  </button>
                )}
              </div>
            </div>

            <div className="divide-y divide-slate-100 text-xs">
              {detail.schedules.map((s) => (
                <div key={s.id} className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900">
                      Bulan ke-{s.installment_number} • {fmtRp(s.base_amount)}
                    </p>
                    <p className="text-slate-500">
                      Jatuh tempo: {new Date(s.due_date).toLocaleDateString('id-ID')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-bold ${
                        s.status === 'Lunas'
                          ? 'bg-emerald-100 text-emerald-800'
                          : s.status === 'Menunggu Verifikasi'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {s.status}
                    </span>
                    {!isAdminMode && (s.status === 'Belum Lunas' || s.status === 'Terlambat') && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayingSched(s);
                          setPayMethod('TUNAI');
                          setProofKey(null);
                        }}
                        className="rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white"
                      >
                        Bayar
                      </button>
                    )}
                    {isAdminMode && s.status !== 'Lunas' && (
                      <button
                        type="button"
                        onClick={() => adminDirectPay(s)}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 font-bold text-white"
                      >
                        Bayar Langsung
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal Bayar Angsuran (Anggota — 4 Metode) */}
      {payingSched && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl space-y-4 text-sm">
            <div className="flex items-center justify-between">
              <h4 className="font-bold text-slate-900">
                Bayar Angsuran Bulan ke-{payingSched.installment_number}
              </h4>
              <button type="button" onClick={() => setPayingSched(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <p className="text-xs text-slate-600">
              Nominal angsuran: <b>{fmtRp(payingSched.base_amount)}</b>
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Metode Pembayaran</label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value as KoperasiPaymentMethod)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="TUNAI">Tunai ke Kasir</option>
                <option value="QRIS">QRIS (tagihan ≤ Rp 500.000, +1%)</option>
                <option value="TRANSFER_BANK">Transfer Bank (+Rp 2.500)</option>
                <option value="SALDO_SUKARELA">Potong Saldo Simpanan Sukarela (Langsung Lunas)</option>
              </select>
            </div>

            {(payMethod === 'QRIS' || payMethod === 'TRANSFER_BANK') && (
              <div className="rounded-xl bg-slate-50 p-3 border border-slate-200 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  {proofKey ? 'Bukti terunggah ✓' : 'Upload Bukti Bayar'}
                </span>
                <label className="cursor-pointer inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white">
                  <Upload className="h-3.5 w-3.5" />
                  Pilih File
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,application/pdf"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) uploadProof(f);
                    }}
                  />
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayingSched(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || ((payMethod === 'QRIS' || payMethod === 'TRANSFER_BANK') && !proofKey)}
                onClick={submitPaySchedule}
                className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                {busy ? 'Memproses...' : 'Kirim Pembayaran'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
