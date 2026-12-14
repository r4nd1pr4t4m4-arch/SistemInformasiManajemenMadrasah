'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Chart from 'chart.js/auto';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { Download, FileSpreadsheet, FileText, RefreshCw } from 'lucide-react';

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

export function AdminReportsSection({
  onToast,
}: {
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [month, setMonth] = useState(0);
  const [year, setYear] = useState(new Date().getFullYear());
  const [data, setData] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const omzetCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cicilanCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const komposisiCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartInstances = useRef<Chart[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/koperasi/reports?view=laporan&year=${year}&month=${month}`, {
        cache: 'no-store',
      });
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => {
    load();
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
          options: { responsive: true, plugins: { legend: { display: false } } },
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
          options: { responsive: true },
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
          options: { responsive: true },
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
    if (!data) return;
    const periodLabel = month > 0 ? `${year}-${String(month).padStart(2, '0')}` : `${year}`;
    const filename = `Laporan_Koperasi_${type}_${periodLabel}`;

    const rows =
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
      const ws = XLSX.utils.json_to_sheet(rows.length > 0 ? rows : [{ Info: 'Tidak ada data' }]);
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
        ? rows.slice(0, 100).map((r) => cols.map((c) => String((r as Record<string, unknown>)[c] ?? '')))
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
  };

  return (
    <div className="space-y-6">
      {/* Filter Periode */}
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={month}
          onChange={(e) => setMonth(Number(e.target.value))}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
        >
          <option value={0}>Semua Bulan</option>
          {['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'].map(
            (m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            )
          )}
        </select>
        <input
          type="number"
          value={year}
          onChange={(e) => setYear(Number(e.target.value))}
          className="w-24 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold"
        />
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Tampilkan
        </button>
      </div>

      {data && (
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
              <div key={k.label} className="rounded-2xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">{k.label}</p>
                <p className="text-lg font-extrabold text-slate-900 mt-0.5">{k.val}</p>
              </div>
            ))}
          </div>

          {/* 3 Grafik Chart.js */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 min-w-0 overflow-hidden">
              <p className="text-xs font-bold text-slate-800 mb-3">Omzet 12 Bulan ({year})</p>
              <div className="relative w-full max-w-full overflow-hidden">
                <canvas ref={omzetCanvasRef} />
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 min-w-0 overflow-hidden">
              <p className="text-xs font-bold text-slate-800 mb-3">Status Cicilan</p>
              <div className="relative w-full max-w-full overflow-hidden">
                <canvas ref={cicilanCanvasRef} />
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 min-w-0 overflow-hidden">
              <p className="text-xs font-bold text-slate-800 mb-3">Komposisi Pemasukan Periode</p>
              <div className="relative w-full max-w-full overflow-hidden">
                <canvas ref={komposisiCanvasRef} />
              </div>
            </div>
          </div>

          {/* Top 5 Produk & Stok Rendah */}
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h4 className="font-bold text-sm text-slate-900 mb-3">Top 5 Produk Terlaris</h4>
              <div className="divide-y divide-slate-100 text-xs">
                {data.topProducts.length === 0 ? (
                  <p className="text-slate-500">Belum ada penjualan.</p>
                ) : (
                  data.topProducts.map((p, i) => (
                    <div key={p.name} className="py-2 flex justify-between">
                      <span>
                        #{i + 1} <b>{p.name}</b> ({p.qty} pcs)
                      </span>
                      <span className="font-bold text-emerald-700">{fmtRp(p.revenue)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <h4 className="font-bold text-sm text-slate-900 mb-3">Produk Stok Rendah (&lt; 10)</h4>
              <div className="divide-y divide-slate-100 text-xs">
                {data.lowStockProducts.length === 0 ? (
                  <p className="text-slate-500">Semua stok produk aman.</p>
                ) : (
                  data.lowStockProducts.map((p) => (
                    <div key={p.id} className="py-2 flex justify-between">
                      <span className="font-semibold text-slate-800">{p.name}</span>
                      <span className="font-bold text-rose-600">Sisa {p.stock}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Export 8 Tombol (PDF & XLSX untuk 4 jenis laporan) */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {(['Ringkasan', 'Simpanan', 'Transaksi', 'Cicilan'] as const).map((type) => (
              <div key={type} className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2.5">
                <p className="font-bold text-xs text-slate-900 flex items-center gap-1.5">
                  <Download className="h-3.5 w-3.5 text-emerald-600" /> Export {type}
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => exportReport(type, 'pdf')}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-rose-50 border border-rose-200 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                  >
                    <FileText className="h-3.5 w-3.5" /> PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => exportReport(type, 'xlsx')}
                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 py-1.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" /> XLSX
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
