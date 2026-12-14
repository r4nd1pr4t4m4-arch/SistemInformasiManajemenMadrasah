'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Activity, AlertCircle, RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';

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

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminAnalyticsSection() {
  const router = useRouter();
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [forecastFilter, setForecastFilter] = useState<'all' | 'kritis' | 'waspada' | 'aman'>('all');

  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/koperasi/reports?view=analitik', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        router.replace('/koperasi/login?expired=1');
        return;
      }

      const d = await parseJsonSafe<AnalyticsPayload & { error?: string }>(res);
      if (!res.ok || !d?.executive || !Array.isArray(d.forecasting) || !Array.isArray(d.heatmap)) {
        setLoadError(d?.error || 'Gagal memuat data analitik BI Koperasi.');
        return;
      }

      setData(d);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat analitik BI.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="grid gap-4 sm:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl bg-slate-200/80" />
          ))}
        </div>
        <div className="h-56 animate-pulse rounded-2xl bg-slate-200/80" />
        <div className="h-44 animate-pulse rounded-2xl bg-slate-200/80" />
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <p className="font-medium leading-relaxed">{loadError}</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Coba Lagi
        </button>
      </div>
    );
  }

  if (!data) return null;

  const forecastCounts = {
    all: data.forecasting.length,
    kritis: data.forecasting.filter((f) => f.status === 'kritis').length,
    waspada: data.forecasting.filter((f) => f.status === 'waspada').length,
    aman: data.forecasting.filter((f) => f.status === 'aman').length,
  };

  const filteredForecast = data.forecasting.filter(
    (f) => forecastFilter === 'all' || f.status === forecastFilter
  );

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Analitik Business Intelligence (BI)</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Ringkasan performa bulanan, jam sibuk WIB, prediksi stok 90 hari, dan cohort retensi.
          </p>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => void load()}
          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            {loadError}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg bg-rose-600 px-3 py-1 font-bold text-white"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Ringkasan Eksekutif */}
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs text-slate-500">Omzet Bulan Ini</p>
          <p className="mt-1 truncate text-xl font-extrabold text-slate-900">
            Rp {Number(data.executive.thisOmzet || 0).toLocaleString('id-ID')}
          </p>
          <p
            className={`mt-1 flex items-center gap-1 text-xs font-semibold ${
              data.executive.omzetDeltaPct >= 0 ? 'text-emerald-700' : 'text-rose-600'
            }`}
          >
            {data.executive.omzetDeltaPct >= 0 ? (
              <TrendingUp className="h-3.5 w-3.5" />
            ) : (
              <TrendingDown className="h-3.5 w-3.5" />
            )}
            {data.executive.omzetDeltaPct >= 0 ? '+' : ''}
            {data.executive.omzetDeltaPct}% vs bulan lalu
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs text-slate-500">Transaksi Bulan Ini</p>
          <p className="mt-1 text-xl font-extrabold text-slate-900">{data.executive.thisTrx}</p>
          <p
            className={`mt-1 text-xs font-semibold ${
              data.executive.trxDeltaPct >= 0 ? 'text-indigo-700' : 'text-rose-600'
            }`}
          >
            {data.executive.trxDeltaPct >= 0 ? '+' : ''}
            {data.executive.trxDeltaPct}% vs bulan lalu
          </p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5">
          <p className="text-xs text-slate-500">Total Akumulasi Simpanan</p>
          <p className="mt-1 truncate text-xl font-extrabold text-emerald-700">
            Rp {Number(data.executive.totalSimpanan || 0).toLocaleString('id-ID')}
          </p>
        </div>
      </div>

      {/* Heat Map 7x24 */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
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
            <div
              key={DAYS[dayIdx] || dayIdx}
              className="grid grid-cols-[40px_repeat(24,minmax(0,1fr))] items-center gap-1"
            >
              <span className="font-semibold text-slate-600">{DAYS[dayIdx] || '-'}</span>
              {row.map((val, hr) => (
                <div
                  key={hr}
                  title={`${DAYS[dayIdx] || '-'} ${hr}:00 WIB — ${val} transaksi`}
                  className={`flex h-6 items-center justify-center rounded font-bold ${heatColor(val)}`}
                >
                  {val > 0 ? val : ''}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* Forecasting Stok */}
      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900">
            Forecasting Stok Produk (Rata-rata 90 Hari)
          </h3>
          <div className="flex flex-wrap gap-1.5 text-xs" role="group" aria-label="Filter status stok">
            {(['all', 'kritis', 'waspada', 'aman'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setForecastFilter(st)}
                className={`min-h-[38px] rounded-full px-3.5 py-1.5 font-semibold capitalize transition ${
                  forecastFilter === st
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {st === 'all' ? 'Semua' : st} ({forecastCounts[st]})
              </button>
            ))}
          </div>
        </div>
        <div className="divide-y divide-slate-100 text-xs">
          {filteredForecast.length === 0 ? (
            <p className="py-6 text-center text-slate-500">
              Tidak ada produk pada kategori forecasting ini.
            </p>
          ) : (
            filteredForecast.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="break-words font-bold text-slate-900">{f.name}</p>
                  <p className="text-slate-500">
                    Stok: {f.stock} • Terjual 90 hari: {f.sold90Days}
                  </p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 font-bold ${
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
            ))
          )}
        </div>
      </div>

      {/* Cohort Retensi 6 Bulan */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5">
        <h3 className="mb-3 text-sm font-bold text-slate-900">
          Cohort Retensi Transaksi Anggota (6 Bulan)
        </h3>
        {data.cohorts.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            Belum ada data cohort retensi anggota.
          </p>
        ) : (
          <table className="min-w-full divide-y divide-slate-200 text-center text-xs">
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
        )}
      </div>
    </div>
  );
}
