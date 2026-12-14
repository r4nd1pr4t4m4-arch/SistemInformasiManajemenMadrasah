'use client';

import Link from 'next/link';
import {
  AlertTriangle,
  Coins,
  Heart,
  Package,
  PiggyBank,
  ShoppingBag,
  Tag,
} from 'lucide-react';
import { useKoperasiDashboard } from '@/components/koperasi/KoperasiDashboardShell';

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export default function KoperasiDashboardOverviewPage() {
  const { user, overview, hasPerm } = useKoperasiDashboard();

  if (!overview) {
    return <p className="text-sm text-slate-500">Memuat ringkasan dashboard...</p>;
  }

  // ==================== OVERVIEW ADMIN / STAFF ====================
  if (user.isStaff && overview.adminStats) {
    return (
      <div className="space-y-6">
        {overview.adminStats.criticalStockCount > 0 && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-amber-900 text-sm">
            <div className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
              Ada {overview.adminStats.criticalStockCount} produk dengan stok kritis.
            </div>
            <Link
              href="/koperasi/dashboard/produk"
              className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white text-center shrink-0"
            >
              Cek Produk
            </Link>
          </div>
        )}

        {overview.adminStats.pendingInstallments > 0 && hasPerm('approve_cicilan') && (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-indigo-900 text-sm">
            <div className="font-semibold">
              Ada {overview.adminStats.pendingInstallments} pengajuan cicilan menunggu review.
            </div>
            <Link
              href="/koperasi/dashboard/cicilan-admin"
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white text-center shrink-0"
            >
              Review Cicilan
            </Link>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: 'Total Anggota', val: overview.adminStats.totalMembers },
            { label: 'Anggota Aktif', val: overview.adminStats.activeMembers },
            { label: 'Menunggu Aktivasi', val: overview.adminStats.pendingMembers },
            { label: 'Produk Aktif', val: overview.adminStats.activeProducts },
            { label: 'Total Transaksi', val: overview.adminStats.totalTransactions },
            { label: 'Transaksi Selesai', val: overview.adminStats.completedTransactions },
            { label: 'Total Omzet', val: fmtRp(overview.adminStats.totalOmzet) },
          ].map((k) => (
            <div
              key={k.label}
              className="rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-sm"
            >
              <p className="text-xs font-medium text-slate-500">{k.label}</p>
              <p className="mt-1 text-2xl font-extrabold text-slate-900">{k.val}</p>
            </div>
          ))}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-bold text-sm">Anggota Terbaru</h3>
            {hasPerm('kelola_anggota') && (
              <Link
                href="/koperasi/dashboard/anggota"
                className="text-xs font-bold text-emerald-700 hover:underline"
              >
                Lihat semua
              </Link>
            )}
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            {overview.adminStats.recentMembers.map((m) => (
              <div key={m.id} className="py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900 truncate">{m.full_name}</p>
                  <p className="text-slate-500 truncate">
                    {m.member_code} • {m.member_category}
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700 shrink-0">
                  {m.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ==================== OVERVIEW ANGGOTA ====================
  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-gradient-to-r from-emerald-700 to-teal-800 p-6 text-white">
        <p className="text-xs text-emerald-200 font-semibold">Selamat Datang,</p>
        <h2 className="text-2xl font-extrabold mt-0.5">{user.fullName}</h2>
        <p className="text-xs text-emerald-100 mt-1">
          {user.memberCategory} • {user.classOrPosition} • {user.memberCode}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link
            href="/koperasi"
            className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-emerald-800"
          >
            Lihat Katalog
          </Link>
          <Link
            href="/koperasi/dashboard/profil"
            className="rounded-xl border border-white/30 bg-white/10 px-4 py-2 text-xs font-semibold text-white"
          >
            Kartu & Profil Saya
          </Link>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[
          { label: 'Produk Tersedia', val: overview.memberStats.activeProducts, icon: Package, href: '/koperasi#produk' },
          { label: 'Transaksi Saya', val: overview.memberStats.myTransactions, icon: ShoppingBag, href: '/koperasi/dashboard/transaksi' },
          { label: 'Total Belanja', val: fmtRp(overview.memberStats.myTotalSpend), icon: Tag, href: '/koperasi/dashboard/transaksi' },
          { label: 'Poin Loyalitas', val: `${overview.memberStats.myPoints} poin`, icon: Coins, href: '/koperasi/dashboard/poin' },
          { label: 'Produk Tersimpan', val: overview.memberStats.myWishlist, icon: Heart, href: '/koperasi/dashboard/wishlist' },
          { label: 'Simpanan Sukarela', val: fmtRp(overview.memberStats.mySimpananSukarela), icon: PiggyBank, href: '/koperasi/dashboard/simpanan' },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.label}
              href={card.href}
              className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 flex items-center gap-4 hover:border-emerald-300 hover:shadow-sm transition"
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 shrink-0">
                <Icon className="h-5 w-5" />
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
