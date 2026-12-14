'use client';

import { useEffect, useState } from 'react';
import { Activity, TrendingUp } from 'lucide-react';

interface AnalyticsPayload {
  executive: {
    thisOmzet: number;
    omzetDeltaPct: number;
    thisTrx: number;
    trxDeltaPct: number;
    totalSimpanan: number;
  };
  heatmap: number[][];
  forecasting: {
    id: string;
    name: string;
    stock: number;
    sold90Days: number;
    daysLeft: number;
    status: 'kritis' | 'waspada' | 'aman';
  }[];
  cohorts: {
    month: string;
    size: number;
    retentionPct: number[];
  }[];
}

const DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

function heatColor(val: number): string {
  if (val === 0) return 'bg-slate-100';
  if (val <= 1) return 'bg-emerald-100';
  if (val <= 3) return 'bg-emerald-300';
  if (val <= 6) return 'bg-emerald-500 text-white';
  return 'bg-emerald-700 text-white';
}

export function AdminAnalyticsSection() {
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [forecastFilter, setForecastFilter] = useState<'all' | 'kritis' | 'waspada' | 'aman'>('all');

  useEffect(() => {
    fetch('/api/koperasi/reports?view=analitik', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setData(d))
      .catch(() => {});
  }, []);

  if (!data) {
    return <p className="text-sm text-slate-500">Memuat analitik BI...</p>;
  }

  const filteredForecast = data.forecasting.filter(
    (f) => forecastFilter === 'all' || f.status === forecastFilter
  );

  return (
    <div className="space-y-6">
      {/* Ringkasan Eksekutif */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs text-slate-500">Omzet Bulan Ini</p>
          <p className="text-xl font-extrabold text-slate-900 mt-1">
            Rp {Number(data.executive.thisOmzet).toLocaleString('id-ID')}
          </p>
          <p className="text-xs font-semibold text-emerald-700 mt-1 flex items-center gap-1">
            <TrendingUp className="h-3.5 w-3.5" />
            {data.executive.omzetDeltaPct >= 0 ? '+' : ''}
            {data.executive.omzetDeltaPct}% vs bulan lalu
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs text-slate-500">Transaksi Bulan Ini</p>
          <p className="text-xl font-extrabold text-slate-900 mt-1">{data.executive.thisTrx}</p>
          <p className="text-xs font-semibold text-indigo-700 mt-1">
            {data.executive.trxDeltaPct >= 0 ? '+' : ''}
            {data.executive.trxDeltaPct}% vs bulan lalu
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs text-slate-500">Total Akumulasi Simpanan</p>
          <p className="text-xl font-extrabold text-emerald-700 mt-1">
            Rp {Number(data.executive.totalSimpanan).toLocaleString('id-ID')}
          </p>
        </div>
      </div>

      {/* Heat Map 7x24 */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 overflow-x-auto">
        <h3 className="font-bold text-sm text-slate-900 mb-3 flex items-center gap-2">
          <Activity className="h-4 w-4 text-emerald-600" /> Heat Map Transaksi (7 Hari × 24 Jam WIB)
        </h3>
        <div className="min-w-[640px] space-y-1 text-[10px]">
          <div className="grid grid-cols-[40px_repeat(24,minmax(0,1fr))] gap-1 text-center text-slate-400">
            <span />
            {Array.from({ length: 24 }, (_, h) => (
              <span key={h}>{String(h).padStart(2, '0')}</span>
            ))}
          </div>
          {data.heatmap.map((row, dayIdx) => (
            <div key={DAYS[dayIdx]} className="grid grid-cols-[40px_repeat(24,minmax(0,1fr))] gap-1 items-center">
              <span className="font-semibold text-slate-600">{DAYS[dayIdx]}</span>
              {row.map((val, hr) => (
                <div
                  key={hr}
                  title={`${DAYS[dayIdx]} ${hr}:00 WIB — ${val} transaksi`}
                  className={`h-6 rounded flex items-center justify-center font-bold ${heatColor(val)}`}
                >
                  {val > 0 ? val : ''}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Forecasting Stok */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-sm text-slate-900">Forecasting Stok Produk (Rata-rata 90 Hari)</h3>
          <div className="flex gap-1.5 text-xs">
            {(['all', 'kritis', 'waspada', 'aman'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setForecastFilter(st)}
                className={`rounded-full px-3 py-1 font-semibold capitalize ${
                  forecastFilter === st ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
        <div className="divide-y divide-slate-100 text-xs">
          {filteredForecast.map((f) => (
            <div key={f.id} className="py-2 flex items-center justify-between">
              <div>
                <p className="font-bold text-slate-900">{f.name}</p>
                <p className="text-slate-500">
                  Stok: {f.stock} • Terjual 90 hari: {f.sold90Days}
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 font-bold ${
                  f.status === 'kritis'
                    ? 'bg-rose-100 text-rose-700'
                    : f.status === 'waspada'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-emerald-800'
                }`}
              >
                {f.daysLeft >= 999 ? 'Aman' : `~${f.daysLeft} hari`}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Cohort Retensi 6 Bulan */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 overflow-x-auto">
        <h3 className="font-bold text-sm text-slate-900 mb-3">Cohort Retensi Transaksi Anggota (6 Bulan)</h3>
        <table className="min-w-full divide-y divide-slate-200 text-xs text-center">
          <thead className="bg-slate-50 font-semibold text-slate-600">
            <tr>
              <th className="px-3 py-2 text-left">Bulan Gabung</th>
              <th className="px-3 py-2">Anggota</th>
              {[0, 1, 2, 3, 4, 5].map((m) => (
                <th key={m} className="px-3 py-2">
                  B+{m}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.cohorts.map((c) => (
              <tr key={c.month}>
                <td className="px-3 py-2 text-left font-bold">{c.month}</td>
                <td className="px-3 py-2">{c.size}</td>
                {c.retentionPct.map((pct, i) => (
                  <td
                    key={i}
                    className={`px-3 py-2 font-bold ${
                      pct >= 50
                        ? 'bg-emerald-600 text-white'
                        : pct >= 25
                          ? 'bg-emerald-200 text-emerald-900'
                          : pct > 0
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'text-slate-300'
                    }`}
                  >
                    {pct}%
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
