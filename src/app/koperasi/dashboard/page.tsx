'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  Bell,
  CheckCircle2,
  Coins,
  CreditCard,
  Gift,
  Heart,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  Package,
  PiggyBank,
  Receipt,
  Settings,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Store,
  Sun,
  Tag,
  Ticket,
  User,
  Users,
  X,
} from 'lucide-react';
import type { KoperasiPermission, KoperasiSessionUser } from '@/lib/koperasi/types';
import { AdminMembersSection } from '@/components/koperasi/AdminMembersSection';
import { AdminProductsSection } from '@/components/koperasi/AdminProductsSection';
import { AdminSettingsSection } from '@/components/koperasi/AdminSettingsSection';
import { AdminRolesSection } from '@/components/koperasi/AdminRolesSection';
import { ProfileSection } from '@/components/koperasi/ProfileSection';
import { MemberWishlistSection } from '@/components/koperasi/MemberWishlistSection';
import { MemberCartCheckoutSection } from '@/components/koperasi/MemberCartCheckoutSection';
import { TransactionsSection } from '@/components/koperasi/TransactionsSection';
import { InstallmentsSection } from '@/components/koperasi/InstallmentsSection';
import { AdminPaymentVerificationSection } from '@/components/koperasi/AdminPaymentVerificationSection';
import { SavingsSection } from '@/components/koperasi/SavingsSection';
import { PointsSection } from '@/components/koperasi/PointsSection';
import { VouchersSection } from '@/components/koperasi/VouchersSection';
import { AdminAnnouncementsSection } from '@/components/koperasi/AdminAnnouncementsSection';
import { AdminReportsSection } from '@/components/koperasi/AdminReportsSection';
import { AdminAnalyticsSection } from '@/components/koperasi/AdminAnalyticsSection';
import { AdminWaExportSection } from '@/components/koperasi/AdminWaExportSection';
import { loadKoperasiCart } from '@/lib/koperasi/cart-storage';

type SectionId =
  | 'admin-overview'
  | 'anggota-overview'
  | 'manajemen-anggota'
  | 'admin-produk'
  | 'keranjang'
  | 'riwayat-transaksi'
  | 'wishlist'
  | 'cicilan-saya'
  | 'admin-cicilan'
  | 'admin-verifikasi-bayar'
  | 'simpanan-saya'
  | 'admin-simpanan'
  | 'poin-saya'
  | 'admin-poin'
  | 'admin-tukar-poin'
  | 'voucher-saya'
  | 'voucher-promo'
  | 'admin-voucher'
  | 'admin-program-voucher'
  | 'admin-pengumuman'
  | 'admin-laporan'
  | 'admin-analitik'
  | 'admin-wa-ekspor'
  | 'admin-roles'
  | 'admin-pengaturan'
  | 'profil';

interface OverviewResponse {
  memberStats: {
    activeProducts: number;
    myTransactions: number;
    myTotalSpend: number;
    myPoints: number;
    myWishlist: number;
    mySimpananSukarela: number;
  };
  adminStats: {
    totalMembers: number;
    activeMembers: number;
    pendingMembers: number;
    activeProducts: number;
    totalTransactions: number;
    completedTransactions: number;
    totalOmzet: number;
    criticalStockCount: number;
    pendingInstallments: number;
    pendingPaymentVerifications: number;
    recentMembers: {
      id: string;
      member_code: string;
      full_name: string;
      email: string;
      member_category: string;
      status: string;
    }[];
  } | null;
  notifications: { id: string; title: string; message: string; is_read: boolean; created_at: string }[];
  unreadNotifications: number;
}

function fmtRp(n: number): string {
  return `Rp ${Number(n || 0).toLocaleString('id-ID')}`;
}

export default function KoperasiDashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<KoperasiSessionUser | null>(null);
  const [branding, setBranding] = useState({ nama_koperasi: 'Koperasi Madrasah', logo_url: '' });
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>('anggota-overview');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [cartCount, setCartCount] = useState(0);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const refreshCartCount = useCallback((uid?: string) => {
    const targetId = uid || user?.userId;
    if (!targetId) return;
    const list = loadKoperasiCart(targetId);
    setCartCount(list.reduce((s, i) => s + i.qty, 0));
  }, [user]);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const hasPerm = useCallback(
    (perm: KoperasiPermission) => Boolean(user?.permissions.includes(perm)),
    [user]
  );

  const loadSessionAndOverview = useCallback(async () => {
    try {
      const meRes = await fetch('/api/koperasi/auth/me', { cache: 'no-store' });
      const meData = await meRes.json();
      if (!meData.authenticated || !meData.user) {
        router.replace('/koperasi/login');
        return;
      }
      const sessionUser = meData.user as KoperasiSessionUser;
      setUser(sessionUser);
      refreshCartCount(sessionUser.userId);
      if (meData.branding) setBranding(meData.branding);
      setActiveSection((prev) =>
        prev === 'anggota-overview' && sessionUser.isStaff ? 'admin-overview' : prev
      );

      const ovRes = await fetch('/api/koperasi/overview', { cache: 'no-store' });
      if (ovRes.ok) {
        setOverview(await ovRes.json());
      }
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    loadSessionAndOverview();
  }, [loadSessionAndOverview]);

  // Auto-logout klien setelah 1 jam idle
  useEffect(() => {
    if (!user) return;
    let timer = setTimeout(async () => {
      await fetch('/api/koperasi/auth/logout', { method: 'POST' });
      router.replace('/koperasi/login');
    }, 3600000);

    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        await fetch('/api/koperasi/auth/logout', { method: 'POST' });
        router.replace('/koperasi/login');
      }, 3600000);
    };

    window.addEventListener('mousemove', reset);
    window.addEventListener('keydown', reset);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('mousemove', reset);
      window.removeEventListener('keydown', reset);
    };
  }, [user, router]);

  const handleLogout = async () => {
    if (!confirm('Keluar dari Dashboard Koperasi?')) return;
    await fetch('/api/koperasi/auth/logout', { method: 'POST' });
    router.replace('/koperasi/login');
  };

  if (loading || !user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-sm text-slate-600">
        Memuat Dashboard Koperasi...
      </div>
    );
  }

  const navItems: {
    id: SectionId;
    label: string;
    icon: typeof LayoutDashboard;
    show: boolean;
    badge?: number;
  }[] = [
    { id: 'admin-overview', label: 'Dashboard Admin', icon: LayoutDashboard, show: user.isStaff },
    { id: 'anggota-overview', label: 'Beranda Anggota', icon: LayoutDashboard, show: !user.isStaff },
    { id: 'manajemen-anggota', label: 'Anggota', icon: Users, show: hasPerm('kelola_anggota') },
    { id: 'admin-produk', label: 'Produk & Stok', icon: Package, show: hasPerm('lihat_stok') },
    { id: 'keranjang', label: 'Keranjang & Checkout', icon: ShoppingCart, show: true, badge: cartCount || undefined },
    { id: 'riwayat-transaksi', label: 'Riwayat Transaksi', icon: Receipt, show: true },
    { id: 'wishlist', label: 'Wishlist Saya', icon: Heart, show: !user.isStaff },
    { id: 'cicilan-saya', label: 'Cicilan Saya', icon: CreditCard, show: !user.isStaff },
    { id: 'admin-cicilan', label: 'Manajemen Cicilan', icon: CreditCard, show: hasPerm('approve_cicilan') },
    {
      id: 'admin-verifikasi-bayar',
      label: 'Verifikasi Pembayaran',
      icon: CheckCircle2,
      show: hasPerm('approve_cicilan'),
      badge: overview?.adminStats?.pendingPaymentVerifications || undefined,
    },
    { id: 'simpanan-saya', label: 'Simpanan Saya', icon: PiggyBank, show: !user.isStaff },
    { id: 'admin-simpanan', label: 'Manajemen Simpanan', icon: PiggyBank, show: hasPerm('kelola_simpanan') },
    { id: 'poin-saya', label: 'Poin Loyalitas Saya', icon: Award, show: !user.isStaff },
    { id: 'admin-poin', label: 'Manajemen Poin', icon: Coins, show: hasPerm('kelola_poin') },
    { id: 'admin-tukar-poin', label: 'Katalog Tukar Poin', icon: Gift, show: hasPerm('kelola_poin') },
    { id: 'voucher-promo', label: 'Promo & Klaim Voucher', icon: Gift, show: !user.isStaff },
    { id: 'voucher-saya', label: 'Voucher Saya', icon: Ticket, show: !user.isStaff },
    { id: 'admin-voucher', label: 'Manajemen Voucher', icon: Ticket, show: hasPerm('kelola_voucher') },
    { id: 'admin-program-voucher', label: 'Program Promo', icon: Tag, show: hasPerm('kelola_voucher') },
    { id: 'admin-pengumuman', label: 'Pengumuman', icon: Megaphone, show: hasPerm('kelola_pengumuman') },
    { id: 'admin-laporan', label: 'Laporan Keuangan', icon: BarChart3, show: hasPerm('lihat_laporan') },
    { id: 'admin-analitik', label: 'Analitik BI', icon: Activity, show: hasPerm('lihat_analitik') },
    {
      id: 'admin-wa-ekspor',
      label: 'WA, API & Ekspor',
      icon: MessageSquare,
      show: hasPerm('kirim_wa') || hasPerm('export_data'),
    },
    { id: 'admin-roles', label: 'Manajemen Role', icon: Shield, show: hasPerm('lihat_role') },
    { id: 'admin-pengaturan', label: 'Pengaturan', icon: Settings, show: hasPerm('kelola_pengaturan') },
    { id: 'profil', label: 'Profil & Kartu Anggota', icon: User, show: true },
  ];

  const visibleNav = navItems.filter((i) => i.show);

  return (
    <div className={`min-h-screen w-full max-w-full overflow-x-hidden flex ${darkMode ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'}`}>
      {/* Sidebar Desktop + Drawer Mobile */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 transform border-r transition-transform lg:static lg:translate-x-0 flex flex-col ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        } ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}
      >
        <div className="flex items-center justify-between px-4 py-4 border-b border-slate-200/70">
          <div className="flex items-center gap-2.5 min-w-0">
            {branding.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={branding.logo_url} alt="Logo" className="h-9 w-9 rounded-xl object-cover" />
            ) : (
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shrink-0">
                <Store className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="font-bold text-sm truncate">{branding.nama_koperasi}</p>
              <p className="text-[11px] text-slate-500 truncate">{user.memberCode}</p>
            </div>
          </div>
          <button type="button" onClick={() => setSidebarOpen(false)} className="lg:hidden">
            <X className="h-5 w-5 text-slate-400" />
          </button>
        </div>

        {/* User Card */}
        <div className="px-4 py-3 border-b border-slate-200/60">
          <p className="font-semibold text-sm truncate">{user.fullName}</p>
          <p className="text-xs text-emerald-600 font-medium">
            {user.staffRole ? `${user.staffRole.replace('_', ' ')} • ` : ''}
            {user.memberCategory}
          </p>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto p-3 space-y-1">
          {visibleNav.map((item, idx) => {
            const Icon = item.icon;
            const isActive = item.id === activeSection;
            return (
              <button
                key={`${item.id}-${idx}`}
                type="button"
                onClick={() => {
                  setActiveSection(item.id);
                  setSidebarOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition ${
                  isActive
                    ? 'bg-emerald-600 text-white'
                    : darkMode
                      ? 'text-slate-300 hover:bg-slate-800'
                      : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge ? (
                  <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white">
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200/70">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50"
          >
            <LogOut className="h-4 w-4" />
            Keluar Koperasi
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 max-w-full overflow-x-hidden">
        {/* Sticky Top Header */}
        <header
          className={`sticky top-0 z-30 flex items-center justify-between gap-2 border-b px-3 py-3 sm:px-6 ${
            darkMode ? 'bg-slate-900/95 border-slate-800' : 'bg-white/95 border-slate-200'
          } backdrop-blur`}
        >
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="rounded-lg p-1.5 hover:bg-slate-100 lg:hidden shrink-0"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="font-bold text-sm sm:text-lg leading-tight truncate">
                {activeSection === 'admin-overview' && 'Dashboard Admin Koperasi'}
                {activeSection === 'anggota-overview' && 'Dashboard Anggota Koperasi'}
                {activeSection === 'manajemen-anggota' && 'Manajemen Anggota Koperasi'}
                {activeSection === 'admin-produk' && 'Manajemen Produk & Stok'}
                {activeSection === 'keranjang' && 'Keranjang & Checkout'}
                {activeSection === 'riwayat-transaksi' && 'Riwayat Transaksi'}
                {activeSection === 'wishlist' && 'Produk Tersimpan (Wishlist)'}
                {activeSection === 'cicilan-saya' && 'Cicilan Saya'}
                {activeSection === 'admin-cicilan' && 'Manajemen Cicilan'}
                {activeSection === 'admin-verifikasi-bayar' && 'Verifikasi Pembayaran'}
                {activeSection === 'simpanan-saya' && 'Simpanan Saya (Sinkron DB-1)'}
                {activeSection === 'admin-simpanan' && 'Manajemen Simpanan Anggota'}
                {activeSection === 'poin-saya' && 'Poin Loyalitas & Tukar Poin'}
                {activeSection === 'admin-poin' && 'Manajemen Poin Loyalitas'}
                {activeSection === 'admin-tukar-poin' && 'Katalog Tukar Poin'}
                {activeSection === 'voucher-promo' && 'Promo & Klaim Voucher'}
                {activeSection === 'voucher-saya' && 'Voucher Saya'}
                {activeSection === 'admin-voucher' && 'Manajemen Voucher'}
                {activeSection === 'admin-program-voucher' && 'Program Promo Voucher'}
                {activeSection === 'admin-pengumuman' && 'Manajemen Pengumuman'}
                {activeSection === 'admin-laporan' && 'Laporan Keuangan & Operasional'}
                {activeSection === 'admin-analitik' && 'Analitik Lanjutan (BI Dashboard)'}
                {activeSection === 'admin-wa-ekspor' && 'WhatsApp Gateway, API & Ekspor Data'}
                {activeSection === 'admin-roles' && 'Manajemen Role & Izin Akses'}
                {activeSection === 'admin-pengaturan' && 'Pengaturan Sistem Koperasi'}
                {activeSection === 'profil' && 'Profil & Kartu Anggota Digital'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/koperasi"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100"
            >
              <ShoppingBag className="h-3.5 w-3.5 text-emerald-600" />
              Katalog
            </Link>

            <button
              type="button"
              onClick={() => setActiveSection('keranjang')}
              className="relative rounded-lg p-2 hover:bg-slate-100"
              title="Keranjang Belanja"
            >
              <ShoppingCart className="h-4 w-4" />
              {cartCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 rounded-full bg-emerald-600 px-1.5 text-[10px] font-bold text-white">
                  {cartCount}
                </span>
              )}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                className="relative rounded-lg p-2 hover:bg-slate-100"
              >
                <Bell className="h-4 w-4" />
                {(overview?.unreadNotifications || 0) > 0 && (
                  <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-rose-500" />
                )}
              </button>
              {notifOpen && (
                <div className="absolute right-0 mt-2 w-[min(20rem,calc(100vw-2rem))] rounded-2xl border border-slate-200 bg-white p-3 text-slate-900 shadow-xl z-50">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                    <p className="text-xs font-bold text-slate-800">Notifikasi Terbaru</p>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch('/api/koperasi/notifications', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ markAll: true }),
                        });
                        loadSessionAndOverview();
                      }}
                      className="text-[11px] font-semibold text-emerald-700 hover:underline"
                    >
                      Tandai semua dibaca
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                    {(overview?.notifications || []).length === 0 ? (
                      <p className="py-4 text-center text-xs text-slate-400">Belum ada notifikasi.</p>
                    ) : (
                      overview!.notifications.map((n) => (
                        <div key={n.id} className="py-2 text-xs">
                          <p className="font-semibold text-slate-900">{n.title}</p>
                          <p className="text-slate-500">{n.message}</p>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              className="rounded-lg p-2 hover:bg-slate-100"
              title="Mode Gelap/Terang"
            >
              {darkMode ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Toast */}
        {toast && (
          <div className="fixed bottom-20 right-4 z-50 max-w-[calc(100vw-2rem)] lg:bottom-6">
            <div
              className={`rounded-xl px-4 py-3 text-xs font-bold shadow-lg flex items-center gap-2 ${
                toast.type === 'error'
                  ? 'bg-rose-600 text-white'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              <CheckCircle2 className="h-4 w-4" />
              {toast.msg}
            </div>
          </div>
        )}

        {/* Active Section */}
        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-8">
          {/* Overview Admin */}
          {activeSection === 'admin-overview' && overview?.adminStats && (
            <div className="space-y-6">
              {overview.adminStats.criticalStockCount > 0 && (
                <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-center justify-between text-amber-900 text-sm">
                  <div className="flex items-center gap-2 font-semibold">
                    <AlertTriangle className="h-4 w-4 text-amber-600" />
                    Ada {overview.adminStats.criticalStockCount} produk dengan stok kritis.
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveSection('admin-produk')}
                    className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    Cek Produk
                  </button>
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
                    <button
                      type="button"
                      onClick={() => setActiveSection('manajemen-anggota')}
                      className="text-xs font-bold text-emerald-700 hover:underline"
                    >
                      Lihat semua
                    </button>
                  )}
                </div>
                <div className="divide-y divide-slate-100 text-xs">
                  {overview.adminStats.recentMembers.map((m) => (
                    <div key={m.id} className="py-2.5 flex items-center justify-between">
                      <div>
                        <p className="font-semibold text-slate-900">{m.full_name}</p>
                        <p className="text-slate-500">
                          {m.member_code} • {m.member_category}
                        </p>
                      </div>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700">
                        {m.status}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Overview Anggota */}
          {activeSection === 'anggota-overview' && overview?.memberStats && (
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
                  <button
                    type="button"
                    onClick={() => setActiveSection('profil')}
                    className="rounded-xl border border-white/30 bg-white/10 px-4 py-2 text-xs font-semibold text-white"
                  >
                    Kartu & Profil Saya
                  </button>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {[
                  { label: 'Produk Tersedia', val: overview.memberStats.activeProducts, icon: Package },
                  { label: 'Transaksi Saya', val: overview.memberStats.myTransactions, icon: ShoppingBag },
                  { label: 'Total Belanja', val: fmtRp(overview.memberStats.myTotalSpend), icon: Tag },
                  { label: 'Poin Loyalitas', val: `${overview.memberStats.myPoints} poin`, icon: Coins },
                  { label: 'Produk Tersimpan', val: overview.memberStats.myWishlist, icon: Heart },
                  { label: 'Simpanan Sukarela', val: fmtRp(overview.memberStats.mySimpananSukarela), icon: PiggyBank },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <div
                      key={card.label}
                      className="rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 flex items-center gap-4"
                    >
                      <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                        <Icon className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-xs text-slate-500">{card.label}</p>
                        <p className="text-lg font-extrabold text-slate-900">{card.val}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeSection === 'manajemen-anggota' && (
            <AdminMembersSection canDelete={hasPerm('hapus_anggota')} onToast={showToast} />
          )}

          {activeSection === 'admin-produk' && (
            <AdminProductsSection canManage={hasPerm('kelola_produk')} onToast={showToast} />
          )}

          {activeSection === 'keranjang' && (
            <MemberCartCheckoutSection
              userId={user.userId}
              onCartChanged={() => refreshCartCount(user.userId)}
              onCheckoutDone={() => {
                loadSessionAndOverview();
                setActiveSection('riwayat-transaksi');
              }}
              onToast={showToast}
            />
          )}

          {activeSection === 'riwayat-transaksi' && (
            <TransactionsSection
              isStaff={user.isStaff}
              canVerify={hasPerm('approve_cicilan')}
              onToast={showToast}
            />
          )}

          {activeSection === 'wishlist' && (
            <MemberWishlistSection
              userId={user.userId}
              onCartChanged={() => refreshCartCount(user.userId)}
              onToast={showToast}
            />
          )}

          {activeSection === 'cicilan-saya' && (
            <InstallmentsSection isAdminMode={false} onToast={showToast} />
          )}

          {activeSection === 'admin-cicilan' && (
            <InstallmentsSection isAdminMode={true} onToast={showToast} />
          )}

          {activeSection === 'admin-verifikasi-bayar' && (
            <AdminPaymentVerificationSection
              onToast={showToast}
              onVerified={() => loadSessionAndOverview()}
            />
          )}

          {activeSection === 'simpanan-saya' && (
            <SavingsSection isAdminMode={false} onToast={showToast} />
          )}

          {activeSection === 'admin-simpanan' && (
            <SavingsSection isAdminMode={true} onToast={showToast} />
          )}

          {activeSection === 'poin-saya' && (
            <PointsSection mode="member" onToast={showToast} />
          )}

          {activeSection === 'admin-poin' && (
            <PointsSection mode="admin-leaderboard" onToast={showToast} />
          )}

          {activeSection === 'admin-tukar-poin' && (
            <PointsSection mode="admin-catalog" onToast={showToast} />
          )}

          {activeSection === 'voucher-promo' && (
            <VouchersSection mode="member-promo" onToast={showToast} />
          )}

          {activeSection === 'voucher-saya' && (
            <VouchersSection mode="member-my" onToast={showToast} />
          )}

          {activeSection === 'admin-voucher' && (
            <VouchersSection mode="admin-vouchers" onToast={showToast} />
          )}

          {activeSection === 'admin-program-voucher' && (
            <VouchersSection mode="admin-programs" onToast={showToast} />
          )}

          {activeSection === 'admin-pengumuman' && (
            <AdminAnnouncementsSection onToast={showToast} />
          )}

          {activeSection === 'admin-laporan' && <AdminReportsSection onToast={showToast} />}

          {activeSection === 'admin-analitik' && <AdminAnalyticsSection />}

          {activeSection === 'admin-wa-ekspor' && (
            <AdminWaExportSection
              canManageSettings={hasPerm('kelola_pengaturan')}
              onToast={showToast}
            />
          )}

          {activeSection === 'admin-roles' && <AdminRolesSection />}

          {activeSection === 'admin-pengaturan' && <AdminSettingsSection onToast={showToast} />}

          {activeSection === 'profil' && (
            <ProfileSection namaKoperasi={branding.nama_koperasi} onToast={showToast} />
          )}
        </main>

        {/* Mobile Bottom Nav */}
        <nav className="fixed bottom-0 inset-x-0 z-30 flex items-center justify-around border-t border-slate-200 bg-white py-2 lg:hidden text-[11px] font-semibold text-slate-600">
          <button
            type="button"
            onClick={() => setActiveSection(user.isStaff ? 'admin-overview' : 'anggota-overview')}
            className="flex flex-col items-center gap-0.5"
          >
            <LayoutDashboard className="h-4 w-4 text-emerald-600" />
            Beranda
          </button>
          <Link href="/koperasi" className="flex flex-col items-center gap-0.5">
            <ShoppingBag className="h-4 w-4 text-emerald-600" />
            Katalog
          </Link>
          <button
            type="button"
            onClick={() => setActiveSection('profil')}
            className="flex flex-col items-center gap-0.5"
          >
            <User className="h-4 w-4 text-emerald-600" />
            Profil
          </button>
        </nav>
      </div>
    </div>
  );
}
