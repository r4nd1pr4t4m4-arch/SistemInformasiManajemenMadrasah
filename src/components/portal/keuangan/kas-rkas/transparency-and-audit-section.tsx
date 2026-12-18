'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import {
  BarChart3,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  Loader2,
  Save,
  ShieldCheck,
} from 'lucide-react';
import {
  computeMonthlyCashflowSeries,
  DEFAULT_TRANSPARENCY_CONFIG,
  getFundingSourceLabel,
  getSnpLabel,
  INDONESIAN_MONTHS,
  type FinanceTerminology,
  type FinanceTransparencyConfig,
} from '@/lib/domain/finance-terminology';
import {
  formatRupiah,
  type BudgetRow,
  type CashbookRow,
  type MonthlyClosingRow,
  type SnpSummaryRow,
} from './types';

export function TransparencyAndAuditSection({
  fiscalYear,
  budgets,
  entries,
  closings,
  snpSummary,
  terminology,
  canConfigureTransparency,
  onToast,
  onSessionExpired,
}: {
  fiscalYear: number;
  budgets: BudgetRow[];
  entries: CashbookRow[];
  closings: MonthlyClosingRow[];
  snpSummary: SnpSummaryRow[];
  terminology: FinanceTerminology;
  canConfigureTransparency: boolean;
  onToast: (text: string, type?: 'ok' | 'err') => void;
  onSessionExpired?: () => void;
}) {
  const [config, setConfig] = useState<FinanceTransparencyConfig>(DEFAULT_TRANSPARENCY_CONFIG);
  const [loadingConfig, setLoadingConfig] = useState(canConfigureTransparency);
  const [savingConfig, setSavingConfig] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const loadConfig = useCallback(async () => {
    if (!canConfigureTransparency) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoadingConfig(true);
    try {
      const res = await fetch('/api/keuangan/transparency-settings', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (res.status === 403) {
        onToast('Anda tidak memiliki izin mengakses pengaturan transparansi publik.', 'err');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.config) {
        setConfig(data.config);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
    } finally {
      if (abortRef.current === controller) {
        setLoadingConfig(false);
      }
    }
  }, [canConfigureTransparency, onSessionExpired, onToast]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadConfig();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadConfig]);

  const cashflowSeries = useMemo(
    () => computeMonthlyCashflowSeries(entries, fiscalYear),
    [entries, fiscalYear]
  );
  const maxBarValue = useMemo(() => {
    let m = 1;
    for (const p of cashflowSeries) {
      if (p.totalIn > m) m = p.totalIn;
      if (p.totalOut > m) m = p.totalOut;
    }
    return m;
  }, [cashflowSeries]);

  async function handleSaveConfig() {
    if (savingConfig || loadingConfig || !canConfigureTransparency) return;
    setSavingConfig(true);
    try {
      const res = await fetch('/api/keuangan/transparency-settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...config,
          public_note: config.public_note.slice(0, 600),
        }),
      });
      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }
      if (res.status === 403) {
        onToast('Anda tidak memiliki izin mengubah pengaturan transparansi publik.', 'err');
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        onToast(data.error || 'Gagal menyimpan pengaturan transparansi publik.', 'err');
        return;
      }
      if (data.config) setConfig(data.config);
      onToast('Pengaturan Transparansi Keuangan Publik (/transparansi) berhasil disimpan.');
    } catch {
      onToast('Gagal terhubung ke server saat menyimpan pengaturan transparansi.', 'err');
    } finally {
      setSavingConfig(false);
    }
  }

  function exportExternalBundle(mode: 'ERKAM_ARKAS' | 'KOMITE_YAYASAN' | 'AUDIT_BAN_PDM') {
    try {
      const wb = XLSX.utils.book_new();

    const targetBudgets =
      mode === 'KOMITE_YAYASAN'
        ? budgets.filter((b) => b.funding_source === 'KOMITE' || b.funding_source === 'YAYASAN')
        : budgets;
    const targetEntries =
      mode === 'KOMITE_YAYASAN'
        ? entries.filter((e) => e.funding_source === 'KOMITE' || e.funding_source === 'YAYASAN')
        : entries;

    // Sheet 1: Ringkasan 8 SNP
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        snpSummary.map((s) => ({
          'No SNP': s.number,
          'Standar Nasional Pendidikan': s.label,
          'Jumlah Pos': s.budgetCount,
          'Pagu Anggaran (Rp)': s.allocated,
          'Realisasi (Rp)': s.spent,
          'Sisa (Rp)': s.remaining,
          'Serapan (%)': s.absorptionPct,
        }))
      ),
      'Rekap 8 SNP'
    );

    // Sheet 2: Pos Anggaran RKAM/RKAS + Tahap 1/2
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        targetBudgets.map((b, i) => ({
          No: i + 1,
          Kode: b.code,
          'Nama Pos': b.name,
          'Sumber Dana': getFundingSourceLabel(b.funding_source, terminology),
          '8 SNP': getSnpLabel(b.snp_standard),
          'Komponen BOS/BOSP': b.bos_component || '-',
          'Pagu (Rp)': b.allocated_amount,
          'TW 1': b.q1_plan,
          'TW 2': b.q2_plan,
          'Tahap 1': b.stage1_plan,
          'TW 3': b.q3_plan,
          'TW 4': b.q4_plan,
          'Tahap 2': b.stage2_plan,
          'Realisasi (Rp)': b.spent_amount,
          'Sisa (Rp)': b.remaining_amount,
        }))
      ),
      `Pos ${terminology.planShort}`
    );

    // Sheet 3: BKU Lengkap
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.json_to_sheet(
        targetEntries.map((e, i) => ({
          No: i + 1,
          Tanggal: e.entry_date,
          Jenis: e.entry_type,
          'Sumber Dana': getFundingSourceLabel(e.funding_source, terminology),
          Kanal: e.payment_channel,
          Kategori: e.category,
          Uraian: e.description,
          'Masuk (Rp)': e.entry_type === 'MASUK' ? e.amount : 0,
          'Keluar (Rp)': e.entry_type === 'KELUAR' ? e.amount : 0,
          'No Ref': e.reference_no || '-',
          'Kesiapan SPJ': e.entry_type === 'KELUAR' ? `${e.spj_readiness.completed}/${e.spj_readiness.total}` : '-',
        }))
      ),
      'BKU'
    );

    if (mode === 'AUDIT_BAN_PDM') {
      // Sheet 4: Buku Pembantu Pajak
      const taxRows = targetEntries.filter((e) => e.tax_type !== 'NONE' && e.tax_amount > 0);
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          taxRows.map((e, i) => ({
            No: i + 1,
            Tanggal: e.entry_date,
            Uraian: e.description,
            'Jenis Pajak': e.tax_type,
            'Nominal Pajak (Rp)': e.tax_amount,
            Status: e.tax_status,
            NTPN: e.tax_ntpn || '-',
            'Tanggal Setor': e.tax_paid_date || '-',
          }))
        ),
        'Buku Pajak'
      );

      // Sheet 5: Riwayat Tutup Buku Bulanan
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(
          closings.map((c) => ({
            Periode: `${INDONESIAN_MONTHS[(c.month || 1) - 1]} ${c.fiscal_year}`,
            'Sumber Dana': c.funding_source,
            'Saldo Awal': c.opening_balance,
            'Total Masuk': c.total_in,
            'Total Keluar': c.total_out,
            'Saldo Akhir': c.closing_balance,
            'Kas Tunai': c.cash_on_hand,
            Bank: c.bank_balance,
            Status: c.status,
            'Kode QR': c.verification_code || '-',
          }))
        ),
        'Tutup Buku'
      );
    }

    const fileSuffix =
      mode === 'ERKAM_ARKAS'
        ? `${terminology.isMadrasah ? 'eRKAM' : 'ARKAS'}`
        : mode === 'KOMITE_YAYASAN'
          ? 'Komite-Yayasan'
          : 'Audit-BAN-PDM';
    XLSX.writeFile(wb, `Paket-${fileSuffix}-${fiscalYear}.xlsx`);
      onToast(`Paket ekspor ${fileSuffix} (${fiscalYear}) berhasil diunduh.`);
    } catch {
      onToast('Gagal mengekspor paket Excel.', 'err');
    }
  }

  return (
    <div className="space-y-6 min-w-0">
      {/* 1. ANALITIK ARUS KAS BULANAN */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-emerald-700" />
              Analitik Arus Kas Bulanan BKU (TA {fiscalYear})
            </h3>
            <p className="text-xs text-slate-500">
              Perbandingan penerimaan (hijau) vs pengeluaran (merah) per bulan untuk pemantauan eksekutif.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1.5 text-emerald-700">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600 inline-block" /> Penerimaan
            </span>
            <span className="inline-flex items-center gap-1.5 text-rose-700">
              <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Pengeluaran
            </span>
          </div>
        </div>

        <div className="grid grid-cols-6 sm:grid-cols-12 gap-2 items-end h-44 pt-4">
          {cashflowSeries.map((pt) => {
            const inH = Math.round((pt.totalIn / maxBarValue) * 100);
            const outH = Math.round((pt.totalOut / maxBarValue) * 100);
            return (
              <div key={pt.month} className="flex flex-col items-center gap-1 h-full justify-end">
                <div className="w-full flex items-end justify-center gap-1 flex-1">
                  <div
                    className="w-2.5 sm:w-3 rounded-t bg-emerald-600 transition-all"
                    style={{ height: `${Math.max(pt.totalIn > 0 ? 6 : 2, inH)}%` }}
                    title={`${pt.label} Masuk: ${formatRupiah(pt.totalIn)}`}
                  />
                  <div
                    className="w-2.5 sm:w-3 rounded-t bg-rose-500 transition-all"
                    style={{ height: `${Math.max(pt.totalOut > 0 ? 6 : 2, outH)}%` }}
                    title={`${pt.label} Keluar: ${formatRupiah(pt.totalOut)}`}
                  />
                </div>
                <span className="text-[10px] font-bold text-slate-500">{pt.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. PAKET EKSPOR EKSTERNAL 1-KLIK */}
      <div className="glass-card rounded-2xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            Paket Laporan Eksternal Siap Lapor (1-Klik Excel Multi-Sheet)
          </h3>
          <p className="text-xs text-slate-500">
            Disusun khusus untuk kebutuhan pelaporan ke {terminology.externalSystemLabel}, Komite,
            Yayasan, Auditor, dan Akreditasi BAN-PDM.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <button
            type="button"
            onClick={() => exportExternalBundle('ERKAM_ARKAS')}
            className="text-left rounded-2xl border border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50 p-4 space-y-1.5 transition"
          >
            <p className="text-xs font-extrabold text-emerald-900">
              Paket {terminology.isMadrasah ? 'e-RKAM (Kemenag)' : 'ARKAS (Kemendikdasmen)'}
            </p>
            <p className="text-[11px] text-emerald-800/80">
              3 Sheet: Rekap 8 SNP, Pos {terminology.planShort} (Tahap 1 &amp; 2), dan BKU TA {fiscalYear}.
            </p>
          </button>

          <button
            type="button"
            onClick={() => exportExternalBundle('KOMITE_YAYASAN')}
            className="text-left rounded-2xl border border-blue-200 bg-blue-50/50 hover:bg-blue-50 p-4 space-y-1.5 transition"
          >
            <p className="text-xs font-extrabold text-blue-900">
              Paket Laporan {terminology.committeeLabel} &amp; Yayasan
            </p>
            <p className="text-[11px] text-blue-800/80">
              Khusus sumber dana Komite &amp; Yayasan untuk rapat pertanggungjawaban orang tua/pengurus.
            </p>
          </button>

          <button
            type="button"
            onClick={() => exportExternalBundle('AUDIT_BAN_PDM')}
            className="text-left rounded-2xl border border-indigo-200 bg-indigo-50/50 hover:bg-indigo-50 p-4 space-y-1.5 transition"
          >
            <p className="text-xs font-extrabold text-indigo-900">
              Paket Audit &amp; Akreditasi BAN-PDM (5 Sheet)
            </p>
            <p className="text-[11px] text-indigo-800/80">
              Bundel lengkap: 8 SNP, Pos {terminology.planShort}, BKU + SPJ, Buku Pajak, &amp; Tutup Buku Bulanan.
            </p>
          </button>
        </div>
      </div>

      {/* 3. PENGATURAN 5 TOGGLE TRANSPARANSI KEUANGAN PUBLIK */}
      {canConfigureTransparency && (
        <div className="glass-card rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Globe className="w-4 h-4 text-emerald-700" />
                Pengaturan Papan Transparansi Keuangan Publik (/transparansi)
              </h3>
              <p className="text-xs text-slate-500">
                Kendalikan data agregat apa saja yang ditayangkan di website resmi. Data pribadi
                siswa/nasabah dan nomor rekening pembayaran tidak pernah ditampilkan di halaman publik.
              </p>
            </div>
            <Link
              href="/transparansi"
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[36px] px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-bold hover:bg-emerald-100 inline-flex items-center gap-1.5 transition"
            >
              Pratinjau /transparansi <ExternalLink className="w-3.5 h-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            {(
              [
                {
                  key: 'enabled',
                  title: 'Aktifkan Halaman Publik /transparansi',
                  desc: 'Sakelar utama untuk menayangkan atau menyembunyikan papan transparansi publik.',
                },
                {
                  key: 'show_rkam_rkas',
                  title: `Tampilkan Agregat ${terminology.planShort} & ${terminology.grantShort} (8 SNP)`,
                  desc: 'Menampilkan pagu, serapan per sumber dana, per 8 SNP, dan status tutup buku terakhir.',
                },
                {
                  key: 'show_komite_spp',
                  title: `Tampilkan Tarif SPP, ${terminology.committeeLabel} & Subsidi Silang`,
                  desc: 'Daftar tarif resmi, skema beasiswa/saudara, dan agregat pemanfaatan Dana Komite (tanpa rekening/QRIS).',
                },
                {
                  key: 'show_savings_stats',
                  title: 'Tampilkan Statistik Partisipasi & Aturan Fee Tabungan',
                  desc: 'Jumlah nasabah per segmen, persentase siswa menabung, tabel fee penarikan, & status rekonsiliasi.',
                },
                {
                  key: 'show_savings_aum',
                  title: 'Tampilkan Total Nominal Dana Kelolaan Tabungan (Default Nonaktif)',
                  desc: 'Toggle terpisah untuk menampilkan total agregat saldo dana pihak ketiga tabungan.',
                },
                {
                  key: 'show_philanthropy_summary',
                  title: 'Tampilkan Ringkasan Program Orang Tua Asuh / ZIS & Wakaf',
                  desc: 'Progres agregat penghimpunan & penyaluran donasi/filantropi pendidikan.',
                },
              ] as const
            ).map((item) => (
              <label
                key={item.key}
                className="flex items-start gap-3 p-3.5 rounded-xl border border-slate-200 bg-white hover:border-emerald-300 cursor-pointer"
              >
                <input
                  type="checkbox"
                  disabled={loadingConfig || savingConfig}
                  checked={config[item.key]}
                  onChange={(e) => setConfig((prev) => ({ ...prev, [item.key]: e.target.checked }))}
                  className="mt-0.5 rounded border-slate-300 text-emerald-600 disabled:opacity-50"
                />
                <div>
                  <p className="font-bold text-slate-900">{item.title}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{item.desc}</p>
                </div>
              </label>
            ))}
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <label className="block text-[11px] font-semibold text-slate-700">
                Catatan Resmi di Header Halaman Publik (Opsional)
              </label>
              <span className="text-[10px] text-slate-400 tabular-nums">
                {config.public_note.length}/600
              </span>
            </div>
            <textarea
              rows={2}
              maxLength={600}
              disabled={loadingConfig || savingConfig}
              value={config.public_note}
              onChange={(e) => setConfig((prev) => ({ ...prev, public_note: e.target.value }))}
              placeholder="Contoh: Laporan keuangan ini diperbarui setiap akhir bulan setelah verifikasi Kepala Lembaga..."
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-60"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500 inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              Perubahan tercatat otomatis di Audit Log Keamanan
            </span>
            <button
              type="button"
              disabled={savingConfig || loadingConfig}
              onClick={() => void handleSaveConfig()}
              className="w-full sm:w-auto min-h-[42px] px-4 py-2.5 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 inline-flex items-center justify-center gap-1.5 transition disabled:opacity-60"
            >
              {savingConfig || loadingConfig ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              {loadingConfig ? 'Memuat Pengaturan...' : 'Simpan Pengaturan Transparansi'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
