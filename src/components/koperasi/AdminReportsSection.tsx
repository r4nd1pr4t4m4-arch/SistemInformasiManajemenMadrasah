'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Chart from 'chart.js/auto';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { AlertCircle, Download, FileSpreadsheet, FileText, RefreshCw } from 'lucide-react';

interface ReportPayload {
  kpi: {
    totalTransaksi: number;
    totalOmzet: number;
    cicilanBerjalan: number;
    anggotaAktif: number;
    simpananMasukPeriode: number;
    totalSimpananKumulatif: number;
    angsuranDiterimaPeriode: number;
  };
  charts: {
    monthlyOmzet: number[];
    instStatusCount: Record<string, number>;
    incomeComposition: Record<string, number>;
  };
  topProducts: { name: string; qty: number; revenue: number }[];
  lowStockProducts: { id: string; name: string; stock: number }[];
  exportData: {
    transactions: Record<string, unknown>[];
    savings: Record<string, unknown>[];
    installments: Record<string, unknown>[];
  };
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

function sanitizeSpreadsheetCell(val: unknown): unknown {
  if (typeof val === 'string' && /^[=+\-@\t\r]/.test(val)) {
    return `'${val}`;
  }
  return val;
}

function sanitizeRowsForExcel(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      out[k] = sanitizeSpreadsheetCell(v);
    }
    return out;
  });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminReportsSection({
  onToast,
}: {
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const currentYear = new Date().getFullYear();
  const [month, setMonth] = useState(0);
  const [year, setYear] = useState(currentYear);
  const [data, setData] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);

  const omzetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cicilanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const komposisiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartInstances = useRef<Chart[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const redirectExpired = useCallback(() => {
    onToast('Sesi Anda telah berakhir. Mengarahkan ke halaman masuk...', 'error');
    router.replace('/koperasi/login?expired=1');
  }, [onToast, router]);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    const safeYear = Math.min(2100, Math.max(2000, Math.round(Number(year) || currentYear)));
    const safeMonth = Math.min(12, Math.max(0, Math.round(Number(month) || 0)));

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(
        `/api/koperasi/reports?view=laporan&year=${safeYear}&month=${safeMonth}`,
        { cache: 'no-store', signal: controller.signal }
      );
      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        redirectExpired();
        return;
      }

      const d = await parseJsonSafe<ReportPayload & { error?: string }>(res);
      if (!res.ok || !d?.kpi) {
        setLoadError(d?.error || 'Gagal memuat laporan koperasi.');
        return;
      }

      setData(d);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat laporan koperasi.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [year, month, currentYear, redirectExpired]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  useEffect(() => {
    chartInstances.current.forEach((c) => c.destroy());
    chartInstances.current = [];
    if (!data) return;

    if (omzetCanvasRef.current) {
      chartInstances.current.push(
        new Chart(omzetCanvasRef.current, {
          type: 'bar',
          data: {
            labels: ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'],
            datasets: [
              {
                label: `Omzet ${year} (Rp)`,
                data: data.charts.monthlyOmzet,
                backgroundColor: '#059669',
                borderRadius: 6,
              },
            ],
          },
          options: { responsive: true, maintainAspectRatio: true, plugins: { legend: { display: false } } },
        })
      );
    }

    if (cicilanCanvasRef.current) {
      chartInstances.current.push(
        new Chart(cicilanCanvasRef.current, {
          type: 'doughnut',
          data: {
            labels: Object.keys(data.charts.instStatusCount),
            datasets: [
              {
                data: Object.values(data.charts.instStatusCount),
                backgroundColor: ['#f59e0b', '#3b82f6', '#10b981', '#ef4444', '#94a3b8'],
              },
            ],
          },
          options: { responsive: true, maintainAspectRatio: true },
        })
      );
    }

    if (komposisiCanvasRef.current) {
      chartInstances.current.push(
        new Chart(komposisiCanvasRef.current, {
          type: 'doughnut',
          data: {
            labels: Object.keys(data.charts.incomeComposition),
            datasets: [
              {
                data: Object.values(data.charts.incomeComposition),
                backgroundColor: ['#059669', '#0ea5e9', '#6366f1'],
              },
            ],
          },
          options: { responsive: true, maintainAspectRatio: true },
        })
      );
    }

    return () => {
      chartInstances.current.forEach((c) => c.destroy());
      chartInstances.current = [];
    };
  }, [data, year]);

  const exportReport = (
    type: 'Ringkasan' | 'Simpanan' | 'Transaksi' | 'Cicilan',
    format: 'pdf' | 'xlsx'
  ) => {
    if (!data || exportingKey) return;
    const key = `${type}-${format}`;
    setExportingKey(key);
    try {
      const periodLabel = month > 0 ? `${year}-${String(month).padStart(2, '0')}` : `${year}`;
      const filename = `Laporan_Koperasi_${type}_${periodLabel}`;

      const rows: Record<string, unknown>[] =
        type === 'Ringkasan'
          ? [
              { Metrik: 'Total Transaksi', Nilai: data.kpi.totalTransaksi },
              { Metrik: 'Total Omzet (Rp)', Nilai: data.kpi.totalOmzet },
              { Metrik: 'Cicilan Berjalan', Nilai: data.kpi.cicilanBerjalan },
              { Metrik: 'Anggota Aktif', Nilai: data.kpi.anggotaAktif },
              { Metrik: 'Simpanan Masuk Periode (Rp)', Nilai: data.kpi.simpananMasukPeriode },
              { Metrik: 'Total Simpanan Kumulatif (Rp)', Nilai: data.kpi.totalSimpananKumulatif },
              { Metrik: 'Angsuran Diterima Periode (Rp)', Nilai: data.kpi.angsuranDiterimaPeriode },
            ]
          : type === 'Simpanan'
            ? data.exportData.savings
            : type === 'Cicilan'
              ? data.exportData.installments
              : data.exportData.transactions;

      if (format === 'xlsx') {
        const safeRows = rows.length > 0 ? sanitizeRowsForExcel(rows) : [{ Info: 'Tidak ada data' }];
        const ws = XLSX.utils.json_to_sheet(safeRows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, type);
        XLSX.writeFile(wb, `${filename}.xlsx`);
        onToast(`File ${filename}.xlsx diunduh.`, 'success');
        return;
      }

      const doc = new jsPDF();
      doc.setFontSize(13);
      doc.text(`Laporan ${type} Koperasi (${periodLabel})`, 14, 16);
      const cols = rows.length > 0 ? Object.keys(rows[0]).slice(0, 6) : ['Info'];
      const body =
        rows.length > 0
          ? rows.slice(0, 100).map((r) => cols.map((c) => String(r[c] ?? '')))
          : [['Tidak ada data']];
      autoTable(doc, {
        startY: 22,
        head: [cols],
        body,
        styles: { fontSize: 7.5 },
        headStyles: { fillColor: [5, 150, 105] },
      });
      doc.save(`${filename}.pdf`);
      onToast(`File ${filename}.pdf diunduh.`, 'success');
    } catch {
      onToast(`Gagal mengekspor laporan ${type} (${format.toUpperCase()}).`, 'error');
    } finally {
      setExportingKey(null);
    }
  };

  const yearOptions = Array.from({ length: 6 }, (_, i) => currentYear - 4 + i);

  return (
    <div className="min-w-0 space-y-6">
      {/* Filter Periode */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Laporan Keuangan &amp; Operasional</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Periode aktif: {month > 0 ? `Bulan ${month} / ` : 'Sepanjang Tahun '}
            {year}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={month}
            onChange={(e) => setMonth(Number(e.target.value))}
            aria-label="Pilih bulan laporan"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
          >
            <option value={0}>Semua Bulan</option>
            {[
              'Januari',
              'Februari',
              'Maret',
              'April',
              'Mei',
              'Juni',
              'Juli',
              'Agustus',
              'September',
              'Oktober',
              'November',
              'Desember',
            ].map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
          <select
            value={year}
            onChange={(e) => setYear(Number(e.target.value))}
            aria-label="Pilih tahun laporan"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
          >
            {yearOptions.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Tampilkan
          </button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <p className="font-medium leading-relaxed">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Coba Lagi
          </button>
        </div>
      )}

      {loading && !data ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-200/80" />
            ))}
          </div>
          <div className="grid gap-4 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-56 animate-pulse rounded-2xl bg-slate-200/80" />
            ))}
          </div>
        </div>
      ) : data ? (
        <>
          {/* 7 Kartu KPI */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Total Transaksi', val: data.kpi.totalTransaksi },
              { label: 'Total Omzet', val: fmtRp(data.kpi.totalOmzet) },
              { label: 'Cicilan Berjalan', val: data.kpi.cicilanBerjalan },
              { label: 'Anggota Aktif', val: data.kpi.anggotaAktif },
              { label: 'Simpanan Masuk (Periode)', val: fmtRp(data.kpi.simpananMasukPeriode) },
              { label: 'Total Simpanan Kumulatif', val: fmtRp(data.kpi.totalSimpananKumulatif) },
              { label: 'Angsuran Diterima (Periode)', val: fmtRp(data.kpi.angsuranDiterimaPeriode) },
            ].map((k) => (
              <div key={k.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
                <p className="text-xs text-slate-500">{k.label}</p>
                <p className="mt-0.5 truncate text-lg font-extrabold text-slate-900">{k.val}</p>
              </div>
            ))}
          </div>

          {/* 3 Grafik Chart.js */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4">
              <p className="mb-3 text-xs font-bold text-slate-800">Omzet 12 Bulan ({year})</p>
              <div className="relative w-full max-w-full overflow-hidden">
                <canvas ref={omzetCanvasRef} />
              </div>
            </div>
            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4">
              <p className="mb-3 text-xs font-bold text-slate-800">Status Cicilan</p>
              <div className="relative w-full max-w-full overflow-hidden">
                <canvas ref={cicilanCanvasRef} />
              </div>
            </div>
            <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4">
              <p className="mb-3 text-xs font-bold text-slate-800">Komposisi Pemasukan Periode</p>
              <div className="relative w-full max-w-full overflow-hidden">
                <canvas ref={komposisiCanvasRef} />
              </div>
            </div>
          </div>

          {/* Top 5 Produk & Stok Rendah */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="mb-3 text-sm font-bold text-slate-900">Top 5 Produk Terlaris</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {data.topProducts.length === 0 ? (
                  <p className="py-4 text-center text-slate-500">Belum ada penjualan pada periode ini.</p>
                ) : (
                  data.topProducts.map((p, i) => (
                    <div key={p.name} className="flex items-center justify-between gap-2 py-2.5">
                      <span className="min-w-0 break-words">
                        #{i + 1} <b>{p.name}</b> ({p.qty} pcs)
                      </span>
                      <span className="shrink-0 font-bold text-emerald-700">{fmtRp(p.revenue)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h3 className="mb-3 text-sm font-bold text-slate-900">Produk Stok Rendah (&lt; 10)</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {data.lowStockProducts.length === 0 ? (
                  <p className="py-4 text-center text-slate-500">Semua stok produk aman.</p>
                ) : (
                  data.lowStockProducts.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-2 py-2.5">
                      <span className="min-w-0 break-words font-semibold text-slate-800">{p.name}</span>
                      <span className="shrink-0 font-bold text-rose-600">Sisa {p.stock}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Export 8 Tombol (PDF & XLSX untuk 4 jenis laporan) */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(['Ringkasan', 'Simpanan', 'Transaksi', 'Cicilan'] as const).map((type) => (
              <div key={type} className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-4">
                <p className="flex items-center gap-1.5 text-xs font-bold text-slate-900">
                  <Download className="h-3.5 w-3.5 text-emerald-600" /> Export {type}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={Boolean(exportingKey)}
                    onClick={() => exportReport(type, 'pdf')}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-xl border border-rose-200 bg-rose-50 py-2 text-xs font-bold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                  >
                    <FileText className="h-3.5 w-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(exportingKey)}
                    onClick={() => exportReport(type, 'xlsx')}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 py-2 text-xs font-bold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> XLSX
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
