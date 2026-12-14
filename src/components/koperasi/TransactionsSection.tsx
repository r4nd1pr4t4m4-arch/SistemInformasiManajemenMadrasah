'use client';

import { useCallback, useEffect, useState } from 'react';
import { Eye, RefreshCw, X } from 'lucide-react';

interface TrxRow {
  id: string;
  trx_code: string;
  member_name: string;
  member_code: string;
  subtotal: number;
  discount_amount: number;
  net_bill_amount: number;
  payment_method: string;
  service_fee: number;
  grand_total: number;
  status: string;
  payment_proof_url: string | null;
  cashier_notes: string;
  reject_reason: string | null;
  created_at: string;
}

interface TrxItem {
  id: string;
  product_name_snapshot: string;
  unit_price: number;
  qty: number;
  line_total: number;
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export function TransactionsSection({
  isStaff,
  canVerify,
  onToast,
}: {
  isStaff: boolean;
  canVerify: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [rows, setRows] = useState<TrxRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<{ transaction: TrxRow; items: TrxItem[] } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (isStaff) qs.set('scope', 'all');
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      const res = await fetch(`/api/koperasi/transactions?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok) setRows(data.transactions || []);
    } finally {
      setLoading(false);
    }
  }, [isStaff, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openDetail = async (id: string) => {
    const res = await fetch(`/api/koperasi/transactions?id=${encodeURIComponent(id)}`, { cache: 'no-store' });
    const data = await res.json();
    if (res.ok) setDetail(data);
  };

  const cancelTrx = async (trx: TrxRow) => {
    const reason = prompt(`Masukkan alasan pembatalan transaksi ${trx.trx_code} (min. 5 karakter):`);
    if (!reason || reason.trim().length < 5) return;
    const res = await fetch('/api/koperasi/transactions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: trx.id, action: 'CANCEL', reason: reason.trim() }),
    });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal membatalkan transaksi.', 'error');
    onToast(data.message, 'success');
    setDetail(null);
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {['ALL', 'Menunggu Konfirmasi', 'Selesai', 'Dibatalkan'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                statusFilter === st
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {st === 'ALL' ? 'Semua' : st}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-600">
            <tr>
              <th className="px-4 py-3">Kode & Tanggal</th>
              {isStaff && <th className="px-4 py-3">Anggota</th>}
              <th className="px-4 py-3">Metode</th>
              <th className="px-4 py-3">Grand Total</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={isStaff ? 6 : 5} className="px-4 py-8 text-center text-slate-500">
                  {loading ? 'Memuat riwayat transaksi...' : 'Belum ada transaksi.'}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-mono text-xs font-bold text-slate-900">{r.trx_code}</p>
                    <p className="text-[11px] text-slate-500">
                      {new Date(r.created_at).toLocaleString('id-ID')}
                    </p>
                  </td>
                  {isStaff && (
                    <td className="px-4 py-3 text-xs">
                      <p className="font-semibold text-slate-900">{r.member_name}</p>
                      <p className="text-slate-500">{r.member_code}</p>
                    </td>
                  )}
                  <td className="px-4 py-3 text-xs font-semibold text-slate-700">
                    {r.payment_method.replace('_', ' ')}
                  </td>
                  <td className="px-4 py-3 text-xs font-extrabold text-emerald-700">
                    {fmtRp(r.grand_total)}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        r.status === 'Selesai'
                          ? 'bg-emerald-100 text-emerald-800'
                          : r.status === 'Dibatalkan'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {r.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => openDetail(r.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="h-3.5 w-3.5" /> Detail
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal Detail Transaksi */}
      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-4 text-sm">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-bold text-slate-900">{detail.transaction.trx_code}</h3>
                <p className="text-xs text-slate-500">
                  {detail.transaction.member_name} • {detail.transaction.payment_method}
                </p>
              </div>
              <button type="button" onClick={() => setDetail(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 border-y border-slate-100 text-xs">
              {detail.items.map((it) => (
                <div key={it.id} className="py-2 flex justify-between">
                  <span>
                    {it.product_name_snapshot} × {it.qty}
                  </span>
                  <b>{fmtRp(it.line_total)}</b>
                </div>
              ))}
            </div>

            <div className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{fmtRp(detail.transaction.subtotal)}</span>
              </div>
              {detail.transaction.discount_amount > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Diskon Voucher</span>
                  <span>-{fmtRp(detail.transaction.discount_amount)}</span>
                </div>
              )}
              {detail.transaction.service_fee > 0 && (
                <div className="flex justify-between">
                  <span>Biaya Layanan</span>
                  <span>{fmtRp(detail.transaction.service_fee)}</span>
                </div>
              )}
              <div className="flex justify-between font-extrabold text-sm pt-1 border-t">
                <span>Grand Total</span>
                <span className="text-emerald-700">{fmtRp(detail.transaction.grand_total)}</span>
              </div>
            </div>

            {detail.transaction.payment_proof_url && (
              <div className="rounded-xl bg-slate-50 p-3 border border-slate-200">
                <p className="text-xs font-bold text-slate-700 mb-2">Bukti Pembayaran:</p>
                <a
                  href={detail.transaction.payment_proof_url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-semibold text-emerald-700 underline"
                >
                  Buka / Unduh Bukti Pembayaran (R2 Koperasi)
                </a>
              </div>
            )}

            {canVerify && detail.transaction.status !== 'Dibatalkan' && (
              <div className="flex justify-end gap-2 pt-2 border-t">
                <button
                  type="button"
                  onClick={() => cancelTrx(detail.transaction)}
                  className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100"
                >
                  Batalkan Transaksi
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
