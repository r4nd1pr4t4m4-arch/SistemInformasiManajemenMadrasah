'use client';

import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Coins,
  CreditCard,
  Heart,
  Package,
  PiggyBank,
  RefreshCw,
  ShoppingBag,
  Tag,
  Users,
} from 'lucide-react';
import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';

function fmtRp(n: number): string {
  return `Rp ${Number(Number.isFinite(n) ? n : 0).toLocaleString('id-ID')}`;
}

function getMemberStatusBadgeClass(status: string): string {
  if (status === 'Aktif') return 'bg-emerald-100 text-emerald-700';
  if (status === 'Pending') return 'bg-amber-100 text-amber-800';
  return 'bg-rose-100 text-rose-700';
}

export default function KoperasiDashboardOverviewPage() {
  const { user, overview, overviewLoading, overviewError, hasPerm, reloadOverview } =
    useKoperasiDashboard();

  // Loading Skeleton (awal)
  if (!overview && overviewLoading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Memuat ringkasan dashboard">
        <div className="h-32 animate-pulse rounded-2xl bg-slate-200/80" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-slate-200/80" />
          ))}
        </div>
        <div className="h-48 animate-pulse rounded-2xl bg-slate-200/80" />
      </div>
    );
  }

  // Error State (mencegah UI stuck di loading saat /api/koperasi/overview gagal)
  if (!overview) {
    return (
      <div
        role="alert"
        className="mx-auto max-w-lg rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-xs space-y-3"
      >
        <AlertCircle className="h-8 w-8 mx-auto text-rose-600" aria-hidden="true" />
        <p className="font-bold text-slate-900">Ringkasan Dashboard Tidak Dapat Dimuat</p>
        <p className="text-xs text-slate-600 leading-relaxed">
          {overviewError || 'Terjadi kendala saat mengambil data ringkasan Koperasi.'}
        </p>
        <div className="pt-1">
          <button
            type="button"
            disabled={overviewLoading}
            onClick={() => void reloadOverview()}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-60 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
            <span>Coba Lagi</span>
          </button>
        </div>
      </div>
    );
  }

  // ==================== OVERVIEW ADMIN / STAFF ====================
  if (user.isStaff && overview.adminStats) {
    const stats = overview.adminStats;
    const canManageMembers = hasPerm('kelola_anggota');
    const canViewFinance = hasPerm('lihat_laporan') || hasPerm('lihat_analitik');
    const canApproveCicilan = hasPerm('approve_cicilan');
    const canViewStock = hasPerm('lihat_stok') || hasPerm('kelola_produk');

    const kpiCards: { label: string; val: string | number; href?: string }[] = [
      ...(canManageMembers
        ? [
            { label: 'Total Anggota', val: stats.totalMembers, href: '/koperasi/dashboard/anggota' },
            { label: 'Anggota Aktif', val: stats.activeMembers, href: '/koperasi/dashboard/anggota' },
            {
              label: 'Menunggu Aktivasi',
              val: stats.pendingMembers,
              href: '/koperasi/dashboard/anggota',
            },
          ]
        : []),
      ...(canViewStock
        ? [{ label: 'Produk Aktif', val: stats.activeProducts, href: '/koperasi/dashboard/produk' }]
        : []),
      {
        label: 'Total Transaksi',
        val: stats.totalTransactions,
        href: '/koperasi/dashboard/transaksi',
      },
      {
        label: 'Transaksi Selesai',
        val: stats.completedTransactions,
        href: '/koperasi/dashboard/transaksi',
      },
      ...(canViewFinance
        ? [
            {
              label: 'Total Omzet',
              val: fmtRp(stats.totalOmzet),
              href: hasPerm('lihat_laporan') ? '/koperasi/dashboard/laporan' : '/koperasi/dashboard/analitik',
            },
          ]
        : []),
      ...(canApproveCicilan
        ? [
            {
              label: 'Verifikasi Bayar Pending',
              val: stats.pendingPaymentVerifications,
              href: '/koperasi/dashboard/verifikasi-pembayaran',
            },
          ]
        : []),
    ];

    return (
      <div className="min-w-0 space-y-6">
        {/* Header Ringkasan & Tombol Muat Ulang */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-lg sm:text-xl font-bold tracking-tight truncate">
              Ringkasan Operasional Koperasi
            </h2>
            <p className="text-xs opacity-75 mt-0.5 truncate">
              Masuk sebagai <b>{user.fullName}</b>
              {user.staffRole ? ` (${user.staffRole.replace(/_/g, ' ')})` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={overviewLoading}
            onClick={() => void reloadOverview()}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 shrink-0 transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
            <span>Muat Ulang</span>
          </button>
        </div>

        {/* Error non-blocking jika gagal refresh */}
        {overviewError && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
              {overviewError}
            </span>
            <button
              type="button"
              onClick={() => void reloadOverview()}
              className="font-bold text-rose-700 underline"
            >
              Coba Lagi
            </button>
          </div>
        )}

        {/* Alert Aksi Prioritas sesuai RBAC */}
        <div className="space-y-3">
          {stats.criticalStockCount > 0 && canViewStock && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-900 text-sm">
              <div className="flex items-center gap-2 font-semibold min-w-0">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                <span className="break-words">
                  Ada {stats.criticalStockCount} produk dengan stok kritis.
                </span>
              </div>
              <Link
                href="/koperasi/dashboard/produk"
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-amber-700 shrink-0 transition"
              >
                Cek Produk
              </Link>
            </div>
          )}

          {stats.pendingPaymentVerifications > 0 && canApproveCicilan && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-emerald-900 text-sm">
              <div className="flex items-center gap-2 font-semibold min-w-0">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span className="break-words">
                  Ada {stats.pendingPaymentVerifications} pembayaran menunggu verifikasi.
                </span>
              </div>
              <Link
                href="/koperasi/dashboard/verifikasi-pembayaran"
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 shrink-0 transition"
              >
                Verifikasi Sekarang
              </Link>
            </div>
          )}

          {stats.pendingInstallments > 0 && canApproveCicilan && (
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-indigo-900 text-sm">
              <div className="flex items-center gap-2 font-semibold min-w-0">
                <CreditCard className="h-4 w-4 text-indigo-600 shrink-0" aria-hidden="true" />
                <span className="break-words">
                  Ada {stats.pendingInstallments} pengajuan cicilan menunggu review.
                </span>
              </div>
              <Link
                href="/koperasi/dashboard/cicilan-admin"
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700 shrink-0 transition"
              >
                Review Cicilan
              </Link>
            </div>
          )}
        </div>

        {/* Kartu KPI */}
        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
          {kpiCards.map((k) => {
            const inner = (
              <>
                <p className="text-xs font-medium text-slate-500">{k.label}</p>
                <p className="mt-1.5 text-2xl font-extrabold text-slate-900 truncate">{k.val}</p>
              </>
            );
            return k.href ? (
              <Link
                key={k.label}
                href={k.href}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs hover:border-emerald-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition block min-w-0"
              >
                {inner}
              </Link>
            ) : (
              <div
                key={k.label}
                className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xs min-w-0"
              >
                {inner}
              </div>
            );
          })}
        </div>

        {/* Daftar Anggota Terbaru (khusus pemegang izin kelola_anggota) */}
        {canManageMembers && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xs">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="font-bold text-sm flex items-center gap-2">
                <Users className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                <span>Anggota Terbaru</span>
              </h3>
              <Link
                href="/koperasi/dashboard/anggota"
                className="text-xs font-bold text-emerald-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded"
              >
                Lihat semua
              </Link>
            </div>
            {stats.recentMembers.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Belum ada anggota Koperasi yang terdaftar.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {stats.recentMembers.map((m) => (
                  <div key={m.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{m.full_name}</p>
                      <p className="text-slate-500 truncate">
                        {m.member_code} • {m.member_category}
                        {m.email ? ` • ${m.email}` : ''}
                      </p>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-semibold shrink-0 ${getMemberStatusBadgeClass(
                        m.status
                      )}`}
                    >
                      {m.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // ==================== OVERVIEW ANGGOTA ====================
  return (
    <div className="min-w-0 space-y-6">
      {overviewError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
            {overviewError}
          </span>
          <button
            type="button"
            onClick={() => void reloadOverview()}
            className="font-bold text-rose-700 underline"
          >
            Coba Lagi
          </button>
        </div>
      )}

      <div className="rounded-2xl bg-gradient-to-r from-emerald-700 to-teal-800 p-5 sm:p-6 text-white shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs text-emerald-200 font-semibold">Selamat Datang,</p>
            <h2 className="text-xl sm:text-2xl font-extrabold mt-0.5 break-words">
              {user.fullName}
            </h2>
            <p className="text-xs text-emerald-100 mt-1 break-words">
              {user.memberCategory} • {user.classOrPosition} • {user.memberCode}
            </p>
          </div>
          <button
            type="button"
            disabled={overviewLoading}
            onClick={() => void reloadOverview()}
            aria-label="Muat ulang ringkasan anggota"
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-60 shrink-0 self-start transition"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${overviewLoading ? 'animate-spin' : ''}`} />
            <span>Muat Ulang</span>
          </button>
        </div>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href="/koperasi"
            className="inline-flex min-h-[42px] items-center justify-center rounded-xl bg-white px-4 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-50 transition"
          >
            Lihat Katalog
          </Link>
          <Link
            href="/koperasi/dashboard/profil"
            className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-white/30 bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 transition"
          >
            Kartu &amp; Profil Saya
          </Link>
        </div>
      </div>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
        {[
          {
            label: 'Produk Tersedia',
            val: overview.memberStats.activeProducts,
            icon: Package,
            href: '/koperasi#produk',
          },
          {
            label: 'Transaksi Saya',
            val: overview.memberStats.myTransactions,
            icon: ShoppingBag,
            href: '/koperasi/dashboard/transaksi',
          },
          {
            label: 'Total Belanja',
            val: fmtRp(overview.memberStats.myTotalSpend),
            icon: Tag,
            href: '/koperasi/dashboard/transaksi',
          },
          {
            label: 'Poin Loyalitas',
            val: `${overview.memberStats.myPoints} poin`,
            icon: Coins,
            href: '/koperasi/dashboard/poin',
          },
          {
            label: 'Produk Tersimpan',
            val: overview.memberStats.myWishlist,
            icon: Heart,
            href: '/koperasi/dashboard/wishlist',
          },
          {
            label: 'Simpanan Sukarela',
            val: fmtRp(overview.memberStats.mySimpananSukarela),
            icon: PiggyBank,
            href: '/koperasi/dashboard/simpanan',
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.label}
              href={card.href}
              className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 flex items-center gap-4 hover:border-emerald-300 hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition min-w-0"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 shrink-0">
                <Icon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-xs text-slate-500">{card.label}</p>
                <p className="text-lg font-extrabold text-slate-900 truncate">{card.val}</p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
