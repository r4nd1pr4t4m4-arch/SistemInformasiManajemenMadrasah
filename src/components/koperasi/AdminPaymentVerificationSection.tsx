'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, RefreshCw, XCircle } from 'lucide-react';

interface PendingTrx {
  id: string;
  trx_code: string;
  member_name: string;
  payment_method: string;
  grand_total: number;
  payment_proof_url: string | null;
  created_at: string;
}

interface PendingSched {
  id: string;
  installment_code: string;
  product_name: string;
  member_name: string;
  installment_number: number;
  due_date: string;
  payment_method: string | null;
  grand_total: number;
  payment_proof_url: string | null;
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export function AdminPaymentVerificationSection({
  onToast,
  onVerified,
}: {
  onToast: (msg: string, type?: 'success' | 'error') => void;
  onVerified: () => void;
}) {
  const [trxList, setTrxList] = useState<PendingTrx[]>([]);
  const [schedList, setSchedList] = useState<PendingSched[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [trxRes, instRes] = await Promise.all([
        fetch('/api/koperasi/transactions?scope=all&status=Menunggu%20Konfirmasi', { cache: 'no-store' }),
        fetch('/api/koperasi/installments?pendingVerifications=true', { cache: 'no-store' }),
      ]);
      if (trxRes.ok) {
        const d = await trxRes.json();
        setTrxList(d.transactions || []);
      }
      if (instRes.ok) {
        const d = await instRes.json();
        setSchedList(d.pendingSchedules || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleTrx = async (t: PendingTrx, approve: boolean) => {
    let reason = '';
    if (!approve) {
      const input = prompt(`Alasan penolakan pembelian ${t.trx_code} (min. 5 karakter):`);
      if (!input || input.trim().length < 5) return;
      reason = input.trim();
    } else if (!confirm(`Konfirmasi pembayaran ${t.trx_code} sebesar ${fmtRp(t.grand_total)}?`)) {
      return;
    }

    const res = await fetch('/api/koperasi/transactions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: t.id, action: approve ? 'CONFIRM' : 'REJECT', reason }),
    });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal memproses verifikasi.', 'error');
    onToast(data.message, 'success');
    load();
    onVerified();
  };

  const handleSched = async (s: PendingSched, approve: boolean) => {
    let reason = '';
    if (!approve) {
      const input = prompt(
        `Alasan penolakan angsuran ke-${s.installment_number} (${s.installment_code}) — min. 10 karakter (akan cascade revert bulan berikutnya):`
      );
      if (!input || input.trim().length < 10) return;
      reason = input.trim();
    } else if (
      !confirm(`Setujui angsuran ke-${s.installment_number} (${s.installment_code}) sebesar ${fmtRp(s.grand_total)}?`)
    ) {
      return;
    }

    const res = await fetch('/api/koperasi/installments', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'VERIFY_SCHEDULE', scheduleId: s.id, approve, reason }),
    });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal memverifikasi angsuran.', 'error');
    onToast(data.message, 'success');
    load();
    onVerified();
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Antrean
        </button>
      </div>

      {/* Tabel 1: Pembelian Menunggu Konfirmasi */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50 font-bold text-sm text-slate-900">
          1. Verifikasi Pembayaran Pembelian ({trxList.length})
        </div>
        <div className="divide-y divide-slate-100">
          {trxList.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">Tidak ada pembayaran pembelian menunggu konfirmasi.</p>
          ) : (
            trxList.map((t) => (
              <div key={t.id} className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between text-xs">
                <div>
                  <p className="font-mono font-bold text-slate-900">
                    {t.trx_code} • {t.payment_method}
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    {t.member_name} — <b className="text-emerald-700">{fmtRp(t.grand_total)}</b>
                  </p>
                  {t.payment_proof_url && (
                    <a
                      href={t.payment_proof_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 font-semibold text-indigo-700 underline"
                    >
                      <ExternalLink className="h-3 w-3" /> Lihat Bukti Transfer/QRIS
                    </a>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleTrx(t, true)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Konfirmasi
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTrx(t, false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-bold text-rose-700"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Tolak
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Tabel 2: Angsuran Cicilan Menunggu Verifikasi */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 bg-slate-50 font-bold text-sm text-slate-900">
          2. Verifikasi Pembayaran Angsuran Cicilan ({schedList.length})
        </div>
        <div className="divide-y divide-slate-100">
          {schedList.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">Tidak ada angsuran menunggu verifikasi.</p>
          ) : (
            schedList.map((s) => (
              <div key={s.id} className="p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between text-xs">
                <div>
                  <p className="font-mono font-bold text-slate-900">
                    {s.installment_code} (Bulan ke-{s.installment_number}) • {s.payment_method || 'TUNAI'}
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    {s.member_name} • {s.product_name} — <b className="text-emerald-700">{fmtRp(s.grand_total)}</b>
                  </p>
                  {s.payment_proof_url && (
                    <a
                      href={s.payment_proof_url}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-1 inline-flex items-center gap-1 font-semibold text-indigo-700 underline"
                    >
                      <ExternalLink className="h-3 w-3" /> Lihat Bukti Transfer/QRIS
                    </a>
                  )}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => handleSched(s, true)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 font-bold text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Setujui
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSched(s, false)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-bold text-rose-700"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Tolak
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
