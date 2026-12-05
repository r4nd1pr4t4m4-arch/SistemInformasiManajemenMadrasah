'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Award,
  CheckCircle2,
  HeartHandshake,
  Landmark,
  Lock,
  PiggyBank,
  QrCode,
  Receipt,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { FinanceTerminology, FinanceTransparencyConfig } from '@/lib/domain/finance-terminology';
import { formatRupiah } from '@/components/portal/keuangan/kas-rkas/types';

interface PublicTransparencyPayload {
  enabled: boolean;
  fiscalYear: number;
  availableYears: number[];
  terminology: FinanceTerminology;
  config: FinanceTransparencyConfig;
  institution: {
    name: string;
    short_name?: string | null;
    address?: string | null;
  };
  rkamRkas?: {
    totals: {
      allocated: number;
      totalIn: number;
      totalOut: number;
      balance: number;
      absorptionPct: number;
    };
    byFundingSource: Array<{
      code: string;
      label: string;
      allocated: number;
      totalIn: number;
      totalOut: number;
      absorptionPct: number;
    }>;
    bySnp: Array<{
      code: string;
      shortLabel: string;
      label: string;
      allocated: number;
      spent: number;
      absorptionPct: number;
    }>;
    latestClosingBadge?: {
      monthLabel: string;
      fiscalYear: number;
      verificationCode: string | null;
    } | null;
  } | null;
  komiteSpp?: {
    publicFeeTypes: Array<{
      name: string;
      category: string;
      default_amount: number;
      is_recurring_monthly: boolean;
      description?: string | null;
    }>;
    publicSchemes: Array<{
      name: string;
      scheme_type: string;
      discount_type: string;
      discount_value: number;
      description?: string | null;
    }>;
    subsidySummary: {
      activeRecipientsCount: number;
      totalSubsidyValue: number;
    };
    komiteRealization: {
      totalIn: number;
      totalOut: number;
      balance: number;
      spendingBreakdown: Array<{ category: string; amount: number }>;
    };
  } | null;
  savings?: {
    stats?: {
      accountCounts: { SISWA: number; GTK: number; UMUM: number; TOTAL: number };
      studentParticipationPct: number;
      yearlyTransactionCount: number;
      feeTiers: Array<{
        tier_order: number;
        label?: string | null;
        min_amount: number;
        max_amount?: number | null;
        fee_percentage: number;
      }>;
      latestReconciliation?: { date: string; isBalanced: boolean } | null;
    } | null;
    aum?: { SISWA: number; GTK: number; UMUM: number; TOTAL: number } | null;
  } | null;
  philanthropy?: {
    totalIn: number;
    totalOut: number;
    balance: number;
    fosterStudentCount: number;
  } | null;
}

export function TransparansiClient() {
  const [selectedYear, setSelectedYear] = useState<number>(() => new Date().getFullYear());
  const [data, setData] = useState<PublicTransparencyPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async (yr: number) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/public/transparansi?year=${yr}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (res.ok && json) {
        setData(json as PublicTransparencyPayload);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(selectedYear);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedYear, loadData]);

  if (loading && !data) {
    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-6 animate-pulse">
        <div className="h-44 rounded-3xl bg-slate-200/80" />
        <div className="grid sm:grid-cols-4 gap-4">
          <div className="h-24 rounded-2xl bg-slate-200/70" />
          <div className="h-24 rounded-2xl bg-slate-200/70" />
          <div className="h-24 rounded-2xl bg-slate-200/70" />
          <div className="h-24 rounded-2xl bg-slate-200/70" />
        </div>
      </div>
    );
  }

  if (!data || !data.enabled) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
          <Lock className="w-7 h-7" />
        </div>
        <h1 className="text-2xl font-extrabold text-slate-900">
          Papan Transparansi Keuangan Publik Belum Diaktifkan
        </h1>
        <p className="text-sm text-slate-600">
          Pihak lembaga belum mengaktifkan publikasi papan transparansi keuangan publik. Orang
          Tua/Wali dan Siswa tetap dapat memantau tagihan serta tabungan masing-masing melalui{' '}
          <Link href="/login" className="text-emerald-700 font-bold hover:underline">
            Portal Terpadu
          </Link>
          .
        </p>
      </div>
    );
  }

  const { terminology } = data;

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-8">
      {/* Hero Banner */}
      <section className="rounded-3xl bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-900 text-white p-6 sm:p-8 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-emerald-100 text-xs font-bold">
            <ShieldCheck className="w-4 h-4" />
            Papan Transparansi Keuangan Publik • {terminology.planShort} &amp; {terminology.grantShort}
          </span>
          <div className="flex items-center gap-2">
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="rounded-xl bg-white/15 border border-white/25 px-3 py-1.5 text-xs font-bold text-white"
            >
              {data.availableYears.map((yr) => (
                <option key={yr} value={yr} className="text-slate-900">
                  Tahun Anggaran {yr}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void loadData(selectedYear)}
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 transition"
              title="Muat ulang"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight">
            Transparansi Keuangan {data.institution.name}
          </h1>
          <p className="text-xs sm:text-sm text-emerald-100/90 mt-1 max-w-3xl">
            Disajikan secara agregat dan akuntabel sesuai acuan {terminology.externalSystemLabel}{' '}
            dengan menjaga penuh kerahasiaan data pribadi siswa, GTK, dan nasabah.
          </p>
        </div>

        {data.config.public_note && (
          <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3 text-xs text-emerald-50">
            {data.config.public_note}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          {data.rkamRkas?.latestClosingBadge && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-400/20 border border-emerald-300/30 text-[11px] font-semibold text-emerald-100">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300" />
              Tutup Buku Terakhir: {data.rkamRkas.latestClosingBadge.monthLabel}{' '}
              {data.rkamRkas.latestClosingBadge.fiscalYear}
            </span>
          )}
          <Link
            href="/verifikasi"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-white text-emerald-900 text-xs font-bold hover:bg-emerald-50 transition"
          >
            <QrCode className="w-3.5 h-3.5" />
            Verifikasi Keaslian Kuitansi / Slip (QR)
          </Link>
        </div>
      </section>

      {/* SEKSI 1: RKAM / RKAS & BOS/BOSP */}
      {data.rkamRkas && (
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <Landmark className="w-5 h-5 text-emerald-700" />
            <h2 className="text-lg font-extrabold text-slate-900">
              Realisasi {terminology.planShort} &amp; {terminology.grantShort} (TA {data.fiscalYear})
            </h2>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-slate-500">Total Pagu {terminology.planShort}</p>
              <p className="text-lg sm:text-xl font-black text-slate-900 mt-1">
                {formatRupiah(data.rkamRkas.totals.allocated)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-emerald-700">Total Penerimaan</p>
              <p className="text-lg sm:text-xl font-black text-emerald-700 mt-1">
                {formatRupiah(data.rkamRkas.totals.totalIn)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-semibold text-rose-700">Total Realisasi Belanja</p>
              <p className="text-lg sm:text-xl font-black text-rose-700 mt-1">
                {formatRupiah(data.rkamRkas.totals.totalOut)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-4 border border-emerald-200 bg-emerald-50/40">
              <p className="text-[11px] font-semibold text-emerald-800">Serapan Anggaran</p>
              <p className="text-lg sm:text-xl font-black text-emerald-900 mt-1">
                {data.rkamRkas.totals.absorptionPct}%
              </p>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-5">
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Ringkasan per Sumber Dana</h3>
              {data.rkamRkas.byFundingSource.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">Belum ada data anggaran pada tahun ini.</p>
              ) : (
                <div className="space-y-3">
                  {data.rkamRkas.byFundingSource.map((src) => (
                    <div key={src.code} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-800">{src.label}</span>
                        <span className="font-bold text-emerald-700">{src.absorptionPct}%</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600"
                          style={{ width: `${src.absorptionPct}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Pagu {formatRupiah(src.allocated)} • Realisasi {formatRupiah(src.totalOut)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Alokasi &amp; Realisasi per 8 Standar Nasional Pendidikan (8 SNP)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {data.rkamRkas.bySnp.map((s) => (
                  <div key={s.code} className="rounded-xl border border-slate-200 bg-white p-3 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold text-slate-800">{s.shortLabel}</span>
                      <span className="font-bold text-emerald-700">{s.absorptionPct}%</span>
                    </div>
                    <p className="text-xs font-extrabold text-slate-900">
                      {formatRupiah(s.allocated)}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      Realisasi {formatRupiah(s.spent)}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* SEKSI 2: SPP, IURAN KOMITE & SUBSIDI SILANG */}
      {data.komiteSpp && (
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <Receipt className="w-5 h-5 text-emerald-700" />
            <h2 className="text-lg font-extrabold text-slate-900">
              Transparansi Tarif SPP, {terminology.committeeLabel} &amp; Kebijakan Keringanan
            </h2>
          </div>

          <div className="grid lg:grid-cols-3 gap-5">
            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Daftar Tarif Resmi Lembaga</h3>
              {data.komiteSpp.publicFeeTypes.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada tarif publik terdaftar.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.komiteSpp.publicFeeTypes.map((ft, idx) => (
                    <div key={idx} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-bold text-slate-900">{ft.name}</p>
                        <p className="text-[10px] text-slate-500">
                          {ft.category} • {ft.is_recurring_monthly ? 'Bulanan' : 'Insidental'}
                        </p>
                      </div>
                      <span className="font-extrabold text-emerald-700 whitespace-nowrap">
                        {formatRupiah(ft.default_amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-slate-500 pt-2 border-t border-slate-100">
                Informasi rekening resmi &amp; QRIS pembayaran hanya tersedia di Portal Orang
                Tua/Siswa setelah login demi keamanan transaksi.
              </p>
            </div>

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-emerald-700" />
                Kebijakan Beasiswa &amp; Subsidi Silang
              </h3>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs space-y-1">
                <p className="font-bold text-emerald-900">
                  {data.komiteSpp.subsidySummary.activeRecipientsCount} Siswa Penerima Beasiswa Aktif
                </p>
                <p className="text-emerald-800">
                  Total nilai subsidi silang &amp; pembebasan saudara ({data.fiscalYear}):{' '}
                  <strong>{formatRupiah(data.komiteSpp.subsidySummary.totalSubsidyValue)}</strong>
                </p>
              </div>
              <ul className="space-y-2 text-xs">
                <li className="rounded-xl bg-slate-50 px-3 py-2">
                  <p className="font-bold text-slate-900">Program Kelompok Saudara Kandung</p>
                  <p className="text-[11px] text-slate-600">
                    Keluarga dengan ≥ 2 anak aktif mendapat pembebasan 100% untuk 1 anak (dapat digabung dengan skema beasiswa).
                  </p>
                </li>
                {data.komiteSpp.publicSchemes.map((sc, idx) => (
                  <li key={idx} className="rounded-xl bg-slate-50 px-3 py-2">
                    <p className="font-bold text-slate-900">{sc.name}</p>
                    <p className="text-[11px] text-slate-600">
                      Potongan:{' '}
                      <strong>
                        {sc.discount_type === 'PERCENT'
                          ? `${sc.discount_value}%`
                          : formatRupiah(sc.discount_value)}
                      </strong>
                    </p>
                  </li>
                ))}
              </ul>
            </div>

            <div className="glass-card rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Realisasi &amp; Pemanfaatan Dana {terminology.committeeLabel}
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-slate-50 p-3">
                  <p className="text-[10px] font-semibold text-slate-500">Penerimaan Komite</p>
                  <p className="text-sm font-extrabold text-emerald-700 mt-0.5">
                    {formatRupiah(data.komiteSpp.komiteRealization.totalIn)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 p-3">
                  <p className="text-[10px] font-semibold text-slate-500">Realisasi Belanja</p>
                  <p className="text-sm font-extrabold text-rose-700 mt-0.5">
                    {formatRupiah(data.komiteSpp.komiteRealization.totalOut)}
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-slate-700">Proporsi Pemanfaatan:</p>
                {data.komiteSpp.komiteRealization.spendingBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500">Belum ada realisasi belanja komite pada tahun ini.</p>
                ) : (
                  data.komiteSpp.komiteRealization.spendingBreakdown.slice(0, 6).map((item) => (
                    <div
                      key={item.category}
                      className="flex items-center justify-between text-xs py-1 border-b border-slate-100"
                    >
                      <span className="text-slate-700">{item.category}</span>
                      <span className="font-bold text-slate-900">{formatRupiah(item.amount)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* SEKSI 3: TABUNGAN DIGITAL & LITERASI KEUANGAN */}
      {data.savings && (data.savings.stats || data.savings.aum) && (
        <section className="space-y-4">
          <div className="flex items-center gap-2">
            <PiggyBank className="w-5 h-5 text-emerald-700" />
            <h2 className="text-lg font-extrabold text-slate-900">
              Tata Kelola &amp; Partisipasi Layanan Tabungan Digital
            </h2>
          </div>

          {data.savings.stats && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="glass-card rounded-2xl p-4">
                <p className="text-[11px] font-semibold text-slate-500">Total Nasabah Aktif</p>
                <p className="text-xl font-black text-slate-900 mt-1">
                  {data.savings.stats.accountCounts.TOTAL} Rekening
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Siswa {data.savings.stats.accountCounts.SISWA} • GTK{' '}
                  {data.savings.stats.accountCounts.GTK} • Umum{' '}
                  {data.savings.stats.accountCounts.UMUM}
                </p>
              </div>
              <div className="glass-card rounded-2xl p-4">
                <p className="text-[11px] font-semibold text-emerald-700">Partisipasi Siswa Menabung</p>
                <p className="text-xl font-black text-emerald-700 mt-1">
                  {data.savings.stats.studentParticipationPct}%
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">Indikator budaya literasi finansial</p>
              </div>
              <div className="glass-card rounded-2xl p-4">
                <p className="text-[11px] font-semibold text-slate-500">Frekuensi Transaksi ({data.fiscalYear})</p>
                <p className="text-xl font-black text-slate-900 mt-1">
                  {data.savings.stats.yearlyTransactionCount}x
                </p>
              </div>
              <div className="glass-card rounded-2xl p-4">
                <p className="text-[11px] font-semibold text-slate-500">Status Rekonsiliasi Teller</p>
                <p className="text-sm font-extrabold text-emerald-700 mt-1.5">
                  {data.savings.stats.latestReconciliation
                    ? data.savings.stats.latestReconciliation.isBalanced
                      ? `Terkonsiliasi (${data.savings.stats.latestReconciliation.date})`
                      : `Tercatat (${data.savings.stats.latestReconciliation.date})`
                    : 'Aktif & Diaudit Berkala'}
                </p>
              </div>
            </div>
          )}

          {data.savings.aum && (
            <div className="glass-card rounded-2xl p-5 border border-emerald-200 bg-emerald-50/40 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="text-xs font-bold text-emerald-900">
                  Total Dana Kelolaan Tabungan Agregat
                </p>
                <p className="text-2xl font-black text-emerald-900 mt-0.5">
                  {formatRupiah(data.savings.aum.TOTAL)}
                </p>
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-emerald-900">
                <span>
                  Siswa: <strong>{formatRupiah(data.savings.aum.SISWA)}</strong>
                </span>
                <span>
                  GTK: <strong>{formatRupiah(data.savings.aum.GTK)}</strong>
                </span>
                <span>
                  Masyarakat Umum: <strong>{formatRupiah(data.savings.aum.UMUM)}</strong>
                </span>
              </div>
            </div>
          )}

          {data.savings.stats && (
            <div className="glass-card rounded-2xl p-5 overflow-x-auto">
              <h3 className="text-sm font-bold text-slate-900 mb-2">
                Transparansi Aturan Fee Penarikan Tabungan
              </h3>
              <p className="text-xs text-slate-500 mb-3">
                Berlaku seragam bagi nasabah Siswa, GTK, dan Masyarakat Umum. Seluruh pendapatan fee
                administrasi dicatat secara akuntabel ke Buku Kas Umum lembaga.
              </p>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Rentang Nominal Penarikan</th>
                    <th className="py-2 pr-3">Keterangan</th>
                    <th className="py-2 text-right">Tarif Fee</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.savings.stats.feeTiers.map((t) => (
                    <tr key={t.tier_order}>
                      <td className="py-2 pr-3 font-semibold text-slate-800">
                        {formatRupiah(t.min_amount)} —{' '}
                        {t.max_amount ? formatRupiah(t.max_amount) : 'Ke Atas'}
                      </td>
                      <td className="py-2 pr-3 text-slate-600">{t.label || `Tier ${t.tier_order}`}</td>
                      <td className="py-2 text-right font-extrabold text-emerald-700">
                        {t.fee_percentage}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SEKSI 4: FILANTROPI / ORANG TUA ASUH / ZIS WAKAF */}
      {data.philanthropy && (
        <section className="glass-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 border border-teal-200 bg-teal-50/40">
          <div className="space-y-1">
            <h2 className="text-base font-extrabold text-teal-950 flex items-center gap-2">
              <HeartHandshake className="w-5 h-5 text-teal-700" />
              Program Orang Tua Asuh, Infaq &amp; Filantropi Pendidikan
            </h2>
            <p className="text-xs text-teal-900/80">
              Sinergi Alumni, Komite, dan Masyarakat Umum mendukung siswa penerima manfaat.
            </p>
          </div>
          <div className="flex flex-wrap gap-5 text-xs">
            <div>
              <p className="text-[10px] font-semibold text-teal-700">Dihimpun ({data.fiscalYear})</p>
              <p className="text-base font-black text-teal-950">
                {formatRupiah(data.philanthropy.totalIn)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold text-teal-700">Disalurkan</p>
              <p className="text-base font-black text-teal-950">
                {formatRupiah(data.philanthropy.totalOut)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold text-teal-700">Penerima Orang Tua Asuh</p>
              <p className="text-base font-black text-teal-950">
                {data.philanthropy.fosterStudentCount} Siswa
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
