'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  HeartHandshake,
  Landmark,
  Lock,
  PiggyBank,
  QrCode,
  Receipt,
  RefreshCw,
  Settings2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { FinanceTerminology, FinanceTransparencyConfig } from '@/lib/domain/finance-terminology';
import { formatRupiah } from '@/components/portal/keuangan/kas-rkas/types';
import { EmptyState, ErrorState } from '@/components/ui/state-views';

interface PublicTransparencyPayload {
  enabled: boolean;
  fiscalYear: number;
  availableYears: number[];
  terminology: FinanceTerminology;
  config: FinanceTransparencyConfig;
  institution: {
    name: string;
    address?: string | null;
  };
  viewer?: {
    isAuthenticated: boolean;
    canManageTransparency: boolean;
  };
  rkamRkas?: {
    totals: {
      allocated: number;
      totalIn: number;
      totalOut: number;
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
    fosterStudentCount: number;
  } | null;
}

function formatShortDateId(rawDate?: string | null): string {
  if (!rawDate) return '-';
  const d = new Date(`${rawDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return rawDate;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function TransparansiClient() {
  const [selectedYear, setSelectedYear] = useState<number>(() => new Date().getFullYear());
  const [data, setData] = useState<PublicTransparencyPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [showAllKomiteModal, setShowAllKomiteModal] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!showAllKomiteModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAllKomiteModal(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showAllKomiteModal]);

  const loadData = useCallback(async (yr: number) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setFetchError(null);
    try {
      const res = await fetch(`/api/public/transparansi?year=${yr}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const json = await res.json().catch(() => null);
      if (controller.signal.aborted) return;

      if (!res.ok || !json) {
        throw new Error(
          (json && typeof json.error === 'string' && json.error) ||
            (res.status === 429
              ? 'Terlalu banyak permintaan. Silakan tunggu sebentar lalu coba lagi.'
              : 'Gagal memuat data transparansi keuangan dari server.')
        );
      }

      setData(json as PublicTransparencyPayload);
      setFetchError(null);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setFetchError(
        err instanceof Error && err.message
          ? err.message
          : 'Tidak dapat terhubung ke server transparansi keuangan.'
      );
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData(selectedYear);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [selectedYear, loadData]);

  if (loading && !data) {
    return (
      <div
        className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6 animate-pulse"
        aria-busy="true"
        aria-label="Memuat papan transparansi keuangan"
      >
        <div className="h-44 rounded-3xl bg-slate-200/80" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="h-24 rounded-2xl bg-slate-200/70" />
          <div className="h-24 rounded-2xl bg-slate-200/70" />
          <div className="h-24 rounded-2xl bg-slate-200/70" />
          <div className="h-24 rounded-2xl bg-slate-200/70" />
        </div>
      </div>
    );
  }

  if (fetchError && !data) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12">
        <ErrorState
          title="Gagal Memuat Papan Transparansi"
          message={fetchError}
          onRetry={() => void loadData(selectedYear)}
        />
      </div>
    );
  }

  if (!data || !data.enabled) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
          <Lock className="w-7 h-7" />
        </div>
        <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900">
          Papan Transparansi Keuangan Publik Belum Diaktifkan
        </h1>
        <p className="text-sm text-slate-600 leading-relaxed">
          Pihak lembaga belum mengaktifkan publikasi papan transparansi keuangan publik. Orang
          Tua/Wali dan Siswa tetap dapat memantau tagihan serta tabungan masing-masing melalui{' '}
          <Link href="/login" className="text-emerald-700 font-bold hover:underline">
            Portal Terpadu
          </Link>
          .
        </p>
        {data?.viewer?.canManageTransparency && (
          <div className="pt-2">
            <Link
              href="/portal/keuangan/kas-rkas"
              className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition shadow-xs"
            >
              <Settings2 className="w-4 h-4 shrink-0" />
              <span>Aktifkan di Portal Keuangan</span>
            </Link>
          </div>
        )}
      </div>
    );
  }

  const { terminology } = data;
  const hasAnyVisibleSection = Boolean(
    data.rkamRkas ||
      data.komiteSpp ||
      (data.savings && (data.savings.stats || data.savings.aum)) ||
      data.philanthropy
  );
  const closingBadge = data.rkamRkas?.latestClosingBadge ?? null;

  const yearOptions = Array.from(
    new Set([data.fiscalYear, ...(data.availableYears || [])])
  ).sort((a, b) => b - a);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-12 space-y-6 sm:space-y-8 overflow-x-clip">
      {/* Hero Banner */}
      <section className="rounded-3xl bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-900 text-white p-5 sm:p-8 shadow-xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-emerald-100 text-xs font-bold max-w-full">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span className="truncate">
              Papan Transparansi Keuangan Publik • {terminology.planShort} &amp;{' '}
              {terminology.grantShort}
            </span>
          </span>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <select
              aria-label="Pilih Tahun Anggaran"
              value={selectedYear}
              disabled={loading}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="flex-1 sm:flex-none min-h-[40px] rounded-xl bg-white/15 border border-white/25 px-3 py-2 text-xs font-bold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:opacity-60"
            >
              {yearOptions.map((yr) => (
                <option key={yr} value={yr} className="text-slate-900">
                  Tahun Anggaran {yr}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={loading}
              aria-busy={loading || undefined}
              aria-label="Muat ulang data transparansi"
              onClick={() => void loadData(selectedYear)}
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-xl bg-white/15 hover:bg-white/25 disabled:opacity-60 transition shrink-0"
              title="Muat ulang"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight [overflow-wrap:anywhere]">
            Transparansi Keuangan {data.institution.name}
          </h1>
          <p className="text-xs sm:text-sm text-emerald-100/90 max-w-3xl leading-relaxed">
            Disajikan secara agregat dan akuntabel sesuai acuan {terminology.externalSystemLabel}{' '}
            dengan menjaga penuh kerahasiaan data pribadi siswa, GTK, dan nasabah.
          </p>
          {data.institution.address && (
            <p className="text-[11px] text-emerald-200/80 [overflow-wrap:anywhere]">
              {data.institution.address}
            </p>
          )}
        </div>

        {data.config.public_note && (
          <div className="rounded-2xl bg-white/10 border border-white/15 px-4 py-3 text-xs text-emerald-50 leading-relaxed [overflow-wrap:anywhere]">
            {data.config.public_note}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          {closingBadge &&
            (closingBadge.verificationCode ? (
              <Link
                href={`/verifikasi?ref=${encodeURIComponent(closingBadge.verificationCode)}&type=BA_TUTUP_KAS_BKU`}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-400/20 hover:bg-emerald-400/30 border border-emerald-300/35 text-[11px] font-semibold text-emerald-100 transition"
                title="Verifikasi Berita Acara Tutup Kas BKU"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>
                  Tutup Buku Terakhir: {closingBadge.monthLabel} {closingBadge.fiscalYear}
                </span>
              </Link>
            ) : (
              <span className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-400/20 border border-emerald-300/30 text-[11px] font-semibold text-emerald-100">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>
                  Tutup Buku Terakhir: {closingBadge.monthLabel} {closingBadge.fiscalYear}
                </span>
              </span>
            ))}

          <Link
            href="/verifikasi"
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-emerald-900 text-xs font-bold hover:bg-emerald-50 transition"
          >
            <QrCode className="w-3.5 h-3.5 shrink-0" />
            <span>Verifikasi Keaslian Kuitansi / Slip (QR)</span>
          </Link>

          {data.viewer?.canManageTransparency && (
            <Link
              href="/portal/keuangan/kas-rkas"
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold transition"
            >
              <Settings2 className="w-3.5 h-3.5 shrink-0" />
              <span>Kelola Pengaturan</span>
            </Link>
          )}
        </div>
      </section>

      {/* Inline error feedback saat gagal refresh / ganti tahun */}
      {fetchError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2.5"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span className="[overflow-wrap:anywhere]">{fetchError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadData(selectedYear)}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold transition shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {!hasAnyVisibleSection && (
        <EmptyState
          icon={<Landmark className="w-6 h-6" />}
          title="Belum Ada Ringkasan Publik yang Ditampilkan"
          description="Pengelola lembaga belum mengaktifkan bagian ringkasan anggaran, komite, tabungan, atau filantropi untuk ditampilkan pada halaman ini."
        />
      )}

      {/* SEKSI 1: RKAM / RKAS & BOS/BOSP */}
      {data.rkamRkas && (
        <section
          aria-busy={loading || undefined}
          className={`space-y-4 transition-opacity duration-200 ${loading ? 'opacity-65' : 'opacity-100'}`}
        >
          <div className="flex items-center gap-2">
            <Landmark className="w-5 h-5 text-emerald-700 shrink-0" />
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              Realisasi {terminology.planShort} &amp; {terminology.grantShort} (TA {data.fiscalYear})
            </h2>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="glass-card rounded-2xl p-3.5 sm:p-4 min-w-0">
              <p className="text-[11px] font-semibold text-slate-500">
                Total Pagu {terminology.planShort}
              </p>
              <p className="text-base sm:text-xl font-black text-slate-900 mt-1 tabular-nums [overflow-wrap:anywhere]">
                {formatRupiah(data.rkamRkas.totals.allocated)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-3.5 sm:p-4 min-w-0">
              <p className="text-[11px] font-semibold text-emerald-700">Total Penerimaan</p>
              <p className="text-base sm:text-xl font-black text-emerald-700 mt-1 tabular-nums [overflow-wrap:anywhere]">
                {formatRupiah(data.rkamRkas.totals.totalIn)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-3.5 sm:p-4 min-w-0">
              <p className="text-[11px] font-semibold text-rose-700">Total Realisasi Belanja</p>
              <p className="text-base sm:text-xl font-black text-rose-700 mt-1 tabular-nums [overflow-wrap:anywhere]">
                {formatRupiah(data.rkamRkas.totals.totalOut)}
              </p>
            </div>
            <div className="glass-card rounded-2xl p-3.5 sm:p-4 border border-emerald-200 bg-emerald-50/40 min-w-0">
              <p className="text-[11px] font-semibold text-emerald-800">Serapan Anggaran</p>
              <p className="text-base sm:text-xl font-black text-emerald-900 mt-1 tabular-nums">
                {data.rkamRkas.totals.absorptionPct}%
              </p>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-5">
            <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-slate-900">Ringkasan per Sumber Dana</h3>
              {data.rkamRkas.byFundingSource.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">Belum ada data anggaran pada tahun ini.</p>
              ) : (
                <div className="space-y-3">
                  {data.rkamRkas.byFundingSource.map((src) => (
                    <div key={src.code} className="space-y-1 min-w-0">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-800 truncate">{src.label}</span>
                        <span className="font-bold text-emerald-700 tabular-nums shrink-0">
                          {src.absorptionPct}%
                        </span>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`Serapan ${src.label}`}
                        aria-valuenow={src.absorptionPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="w-full h-2 rounded-full bg-slate-100 overflow-hidden"
                      >
                        <div
                          className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(0, src.absorptionPct))}%` }}
                        />
                      </div>
                      <p className="text-[11px] text-slate-500 tabular-nums [overflow-wrap:anywhere]">
                        Pagu {formatRupiah(src.allocated)} • Realisasi {formatRupiah(src.totalOut)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-slate-900">
                Alokasi &amp; Realisasi per 8 Standar Nasional Pendidikan (8 SNP)
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {data.rkamRkas.bySnp.map((s) => (
                  <div
                    key={s.code}
                    className="rounded-xl border border-slate-200 bg-white p-3 space-y-1 min-w-0"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-slate-800 truncate" title={s.label}>
                        {s.shortLabel}
                      </span>
                      <span className="font-bold text-emerald-700 tabular-nums shrink-0">
                        {s.absorptionPct}%
                      </span>
                    </div>
                    <p className="text-xs font-extrabold text-slate-900 tabular-nums [overflow-wrap:anywhere]">
                      {formatRupiah(s.allocated)}
                    </p>
                    <p className="text-[10px] text-slate-500 tabular-nums">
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
            <Receipt className="w-5 h-5 text-emerald-700 shrink-0" />
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              Transparansi Tarif SPP, {terminology.committeeLabel} &amp; Kebijakan Keringanan
            </h2>
          </div>

          <div className="grid lg:grid-cols-3 gap-5">
            <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-slate-900">Daftar Tarif Resmi Lembaga</h3>
              {data.komiteSpp.publicFeeTypes.length === 0 ? (
                <p className="text-xs text-slate-500">Belum ada tarif publik terdaftar.</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {data.komiteSpp.publicFeeTypes.map((ft, idx) => (
                    <div
                      key={`${ft.name}-${idx}`}
                      className="py-2.5 flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 [overflow-wrap:anywhere]">{ft.name}</p>
                        <p className="text-[10px] text-slate-500">
                          {ft.category} • {ft.is_recurring_monthly ? 'Bulanan' : 'Insidental'}
                        </p>
                        {ft.description && (
                          <p className="text-[10px] text-slate-500 mt-0.5 [overflow-wrap:anywhere]">
                            {ft.description}
                          </p>
                        )}
                      </div>
                      <span className="font-extrabold text-emerald-700 whitespace-nowrap tabular-nums shrink-0">
                        {formatRupiah(ft.default_amount)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-slate-500 pt-2 border-t border-slate-100 leading-relaxed">
                Informasi rekening resmi &amp; QRIS pembayaran hanya tersedia di Portal Orang
                Tua/Siswa setelah login demi keamanan transaksi.
              </p>
            </div>

            <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Award className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Kebijakan Beasiswa &amp; Subsidi Silang</span>
              </h3>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs space-y-1">
                <p className="font-bold text-emerald-900 tabular-nums">
                  {data.komiteSpp.subsidySummary.activeRecipientsCount.toLocaleString('id-ID')} Siswa
                  Penerima Beasiswa Aktif
                </p>
                <p className="text-emerald-800 leading-relaxed">
                  Total nilai subsidi silang &amp; pembebasan saudara ({data.fiscalYear}):{' '}
                  <strong className="tabular-nums">
                    {formatRupiah(data.komiteSpp.subsidySummary.totalSubsidyValue)}
                  </strong>
                </p>
              </div>
              <ul className="space-y-2 text-xs">
                <li className="rounded-xl bg-slate-50 px-3 py-2">
                  <p className="font-bold text-slate-900">Program Kelompok Saudara Kandung</p>
                  <p className="text-[11px] text-slate-600 leading-relaxed">
                    Keluarga dengan ≥ 2 anak aktif mendapat pembebasan 100% untuk 1 anak (dapat
                    digabung dengan skema beasiswa).
                  </p>
                </li>
                {data.komiteSpp.publicSchemes.map((sc, idx) => (
                  <li key={`${sc.name}-${idx}`} className="rounded-xl bg-slate-50 px-3 py-2">
                    <p className="font-bold text-slate-900 [overflow-wrap:anywhere]">{sc.name}</p>
                    <p className="text-[11px] text-slate-600 tabular-nums">
                      Potongan:{' '}
                      <strong>
                        {sc.discount_type === 'PERCENT'
                          ? `${sc.discount_value}%`
                          : formatRupiah(sc.discount_value)}
                      </strong>
                    </p>
                    {sc.description && (
                      <p className="text-[10px] text-slate-500 mt-0.5 [overflow-wrap:anywhere]">
                        {sc.description}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-3 min-w-0">
              <h3 className="text-sm font-bold text-slate-900">
                Realisasi &amp; Pemanfaatan Dana {terminology.committeeLabel}
              </h3>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl bg-slate-50 p-3 min-w-0">
                  <p className="text-[10px] font-semibold text-slate-500">Penerimaan Komite</p>
                  <p className="text-sm font-extrabold text-emerald-700 mt-0.5 tabular-nums [overflow-wrap:anywhere]">
                    {formatRupiah(data.komiteSpp.komiteRealization.totalIn)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 min-w-0">
                  <p className="text-[10px] font-semibold text-slate-500">Realisasi Belanja</p>
                  <p className="text-sm font-extrabold text-rose-700 mt-0.5 tabular-nums [overflow-wrap:anywhere]">
                    {formatRupiah(data.komiteSpp.komiteRealization.totalOut)}
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-bold text-slate-700">Proporsi Pemanfaatan:</p>
                {data.komiteSpp.komiteRealization.spendingBreakdown.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Belum ada realisasi belanja komite pada tahun ini.
                  </p>
                ) : (
                  <>
                    {data.komiteSpp.komiteRealization.spendingBreakdown.slice(0, 6).map((item) => (
                      <div
                        key={item.category}
                        className="flex items-center justify-between gap-2 text-xs py-1 border-b border-slate-100"
                      >
                        <span className="text-slate-700 truncate">{item.category}</span>
                        <span className="font-bold text-slate-900 tabular-nums shrink-0">
                          {formatRupiah(item.amount)}
                        </span>
                      </div>
                    ))}
                    {data.komiteSpp.komiteRealization.spendingBreakdown.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setShowAllKomiteModal(true)}
                        className="w-full min-h-[36px] mt-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 text-emerald-800 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        Lihat Semua ({data.komiteSpp.komiteRealization.spendingBreakdown.length}{' '}
                        Kategori)
                      </button>
                    )}
                  </>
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
            <PiggyBank className="w-5 h-5 text-emerald-700 shrink-0" />
            <h2 className="text-base sm:text-lg font-extrabold text-slate-900">
              Tata Kelola &amp; Partisipasi Layanan Tabungan Digital
            </h2>
          </div>

          {data.savings.stats && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="glass-card rounded-2xl p-3.5 sm:p-4 min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Total Nasabah Aktif</p>
                <p className="text-lg sm:text-xl font-black text-slate-900 mt-1 tabular-nums">
                  {data.savings.stats.accountCounts.TOTAL.toLocaleString('id-ID')} Rekening
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                  Siswa {data.savings.stats.accountCounts.SISWA} • GTK{' '}
                  {data.savings.stats.accountCounts.GTK} • Umum{' '}
                  {data.savings.stats.accountCounts.UMUM}
                </p>
              </div>
              <div className="glass-card rounded-2xl p-3.5 sm:p-4 min-w-0">
                <p className="text-[11px] font-semibold text-emerald-700">
                  Partisipasi Siswa Menabung
                </p>
                <p className="text-lg sm:text-xl font-black text-emerald-700 mt-1 tabular-nums">
                  {data.savings.stats.studentParticipationPct}%
                </p>
                <p className="text-[10px] text-slate-500 mt-0.5">
                  Indikator budaya literasi finansial
                </p>
              </div>
              <div className="glass-card rounded-2xl p-3.5 sm:p-4 min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  Frekuensi Transaksi ({data.fiscalYear})
                </p>
                <p className="text-lg sm:text-xl font-black text-slate-900 mt-1 tabular-nums">
                  {data.savings.stats.yearlyTransactionCount.toLocaleString('id-ID')}x
                </p>
              </div>
              <div className="glass-card rounded-2xl p-3.5 sm:p-4 min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Status Rekonsiliasi Teller</p>
                <p className="text-xs sm:text-sm font-extrabold text-emerald-700 mt-1.5 [overflow-wrap:anywhere]">
                  {data.savings.stats.latestReconciliation
                    ? data.savings.stats.latestReconciliation.isBalanced
                      ? `Terkonsiliasi (${formatShortDateId(data.savings.stats.latestReconciliation.date)})`
                      : `Tercatat (${formatShortDateId(data.savings.stats.latestReconciliation.date)})`
                    : 'Aktif & Diaudit Berkala'}
                </p>
              </div>
            </div>
          )}

          {data.savings.aum && (
            <div className="glass-card rounded-2xl p-4 sm:p-5 border border-emerald-200 bg-emerald-50/40 flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs font-bold text-emerald-900">
                  Total Dana Kelolaan Tabungan Agregat
                </p>
                <p className="text-xl sm:text-2xl font-black text-emerald-900 mt-0.5 tabular-nums [overflow-wrap:anywhere]">
                  {formatRupiah(data.savings.aum.TOTAL)}
                </p>
              </div>
              <div className="flex flex-wrap gap-3 sm:gap-4 text-xs text-emerald-900 tabular-nums">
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
            <div className="glass-card rounded-2xl p-4 sm:p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Transparansi Aturan Fee Penarikan Tabungan
                </h3>
                <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                  Berlaku seragam bagi nasabah Siswa, GTK, dan Masyarakat Umum. Seluruh pendapatan
                  fee administrasi dicatat secara akuntabel ke Buku Kas Umum lembaga.
                </p>
              </div>
              {data.savings.stats.feeTiers.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  Belum ada aturan tarif fee penarikan yang terdaftar.
                </p>
              ) : (
                <>
                  {/* Mobile Responsive Cards (< sm) */}
                  <div className="sm:hidden space-y-2">
                    {data.savings.stats.feeTiers.map((t) => (
                      <div
                        key={t.tier_order}
                        className="rounded-xl border border-slate-200 bg-white p-3 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="font-bold text-slate-900 tabular-nums [overflow-wrap:anywhere]">
                            {formatRupiah(t.min_amount)} —{' '}
                            {t.max_amount ? formatRupiah(t.max_amount) : 'Ke Atas'}
                          </p>
                          <p className="text-[11px] text-slate-500 [overflow-wrap:anywhere]">
                            {t.label || `Tier ${t.tier_order}`}
                          </p>
                        </div>
                        <span className="font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg whitespace-nowrap tabular-nums shrink-0">
                          {t.fee_percentage}%
                        </span>
                      </div>
                    ))}
                  </div>

                  {/* Desktop Table (>= sm) */}
                  <div className="hidden sm:block overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500 text-left">
                          <th className="py-2 pr-3 font-semibold">Rentang Nominal Penarikan</th>
                          <th className="py-2 pr-3 font-semibold">Keterangan</th>
                          <th className="py-2 text-right font-semibold">Tarif Fee</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {data.savings.stats.feeTiers.map((t) => (
                          <tr key={t.tier_order}>
                            <td className="py-2.5 pr-3 font-semibold text-slate-800 whitespace-nowrap tabular-nums">
                              {formatRupiah(t.min_amount)} —{' '}
                              {t.max_amount ? formatRupiah(t.max_amount) : 'Ke Atas'}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-600">
                              {t.label || `Tier ${t.tier_order}`}
                            </td>
                            <td className="py-2.5 text-right font-extrabold text-emerald-700 whitespace-nowrap tabular-nums">
                              {t.fee_percentage}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      )}

      {/* SEKSI 4: FILANTROPI / ORANG TUA ASUH / ZIS WAKAF */}
      {data.philanthropy && (
        <section className="glass-card rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 border border-teal-200 bg-teal-50/40">
          <div className="space-y-1 min-w-0">
            <h2 className="text-base font-extrabold text-teal-950 flex items-center gap-2">
              <HeartHandshake className="w-5 h-5 text-teal-700 shrink-0" />
              <span>Program Orang Tua Asuh, Infaq &amp; Filantropi Pendidikan</span>
            </h2>
            <p className="text-xs text-teal-900/80 leading-relaxed">
              Sinergi Alumni, Komite, dan Masyarakat Umum mendukung siswa penerima manfaat.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-3 sm:gap-5 text-xs w-full sm:w-auto">
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-teal-700">
                Dihimpun ({data.fiscalYear})
              </p>
              <p className="text-sm sm:text-base font-black text-teal-950 tabular-nums [overflow-wrap:anywhere]">
                {formatRupiah(data.philanthropy.totalIn)}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-semibold text-teal-700">Disalurkan</p>
              <p className="text-sm sm:text-base font-black text-teal-950 tabular-nums [overflow-wrap:anywhere]">
                {formatRupiah(data.philanthropy.totalOut)}
              </p>
            </div>
            <div className="min-w-0 col-span-2 sm:col-span-1">
              <p className="text-[10px] font-semibold text-teal-700">Orang Tua Asuh</p>
              <p className="text-sm sm:text-base font-black text-teal-950 tabular-nums">
                {data.philanthropy.fosterStudentCount.toLocaleString('id-ID')} Siswa
              </p>
            </div>
          </div>
        </section>
      )}

      {/* MODAL RINCIAN PEMANFAATAN DANA KOMITE */}
      {showAllKomiteModal && data.komiteSpp && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="transparansi-komite-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAllKomiteModal(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
        >
          <div className="bg-white rounded-3xl max-w-lg w-full max-h-[85dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 shrink-0">
              <div className="min-w-0">
                <h3
                  id="transparansi-komite-modal-title"
                  className="text-sm sm:text-base font-bold text-slate-900 truncate"
                >
                  Rincian Pemanfaatan Dana {terminology.committeeLabel}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Tahun Anggaran {data.fiscalYear} • Total{' '}
                  {formatRupiah(data.komiteSpp.komiteRealization.totalOut)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAllKomiteModal(false)}
                aria-label="Tutup rincian pemanfaatan dana komite"
                className="p-2 rounded-xl hover:bg-slate-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-contain divide-y divide-slate-100 px-5 py-2">
              {data.komiteSpp.komiteRealization.spendingBreakdown.map((item) => (
                <div
                  key={item.category}
                  className="py-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <span className="text-slate-700 [overflow-wrap:anywhere]">{item.category}</span>
                  <span className="font-bold text-slate-900 tabular-nums shrink-0">
                    {formatRupiah(item.amount)}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex justify-end border-t border-slate-200 px-5 py-3 bg-slate-50/70 shrink-0">
              <button
                type="button"
                onClick={() => setShowAllKomiteModal(false)}
                className="min-h-[38px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold transition"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
