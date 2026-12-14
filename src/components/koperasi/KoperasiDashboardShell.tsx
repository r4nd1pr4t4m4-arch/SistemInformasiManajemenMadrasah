'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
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
  ShieldAlert,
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
import { loadKoperasiCart } from '@/lib/koperasi/cart-storage';

export interface KoperasiOverviewData {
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
  notifications: {
    id: string;
    title: string;
    message: string;
    link_section?: string | null;
    is_read: boolean;
    created_at: string;
  }[];
  unreadNotifications: number;
}

interface KoperasiDashboardContextValue {
  user: KoperasiSessionUser;
  branding: { nama_koperasi: string; logo_url: string };
  overview: KoperasiOverviewData | null;
  cartCount: number;
  hasPerm: (perm: KoperasiPermission) => boolean;
  refreshCartCount: () => void;
  reloadOverview: () => Promise<void>;
  showToast: (msg: string, type?: 'success' | 'error') => void;
}

const KoperasiDashboardContext = createContext<KoperasiDashboardContextValue | null>(null);

export function useKoperasiDashboard(): KoperasiDashboardContextValue {
  const ctx = useContext(KoperasiDashboardContext);
  if (!ctx) {
    throw new Error('useKoperasiDashboard harus digunakan di dalam KoperasiDashboardShell.');
  }
  return ctx;
}

export function KoperasiPermissionGate({
  permission,
  anyOf,
  children,
}: {
  permission?: KoperasiPermission;
  anyOf?: KoperasiPermission[];
  children: ReactNode;
}) {
  const { hasPerm } = useKoperasiDashboard();
  const allowed = permission
    ? hasPerm(permission)
    : anyOf
      ? anyOf.some((p) => hasPerm(p))
      : true;

  if (!allowed) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800 space-y-2 max-w-lg mx-auto">
        <ShieldAlert className="h-8 w-8 mx-auto text-rose-600" />
        <p className="font-bold text-sm">Akses Ditolak</p>
        <p className="text-xs">
          Anda tidak memiliki izin untuk membuka halaman Koperasi ini.
        </p>
        <Link
          href="/koperasi/dashboard"
          className="inline-flex mt-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white"
        >
          Kembali ke Beranda
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}

const ROUTE_TITLES: Record<string, string> = {
  '/koperasi/dashboard': 'Dashboard Koperasi',
  '/koperasi/dashboard/anggota': 'Manajemen Anggota Koperasi',
  '/koperasi/dashboard/produk': 'Manajemen Produk & Stok',
  '/koperasi/dashboard/keranjang': 'Keranjang & Checkout',
  '/koperasi/dashboard/transaksi': 'Riwayat Transaksi',
  '/koperasi/dashboard/wishlist': 'Produk Tersimpan (Wishlist)',
  '/koperasi/dashboard/cicilan': 'Cicilan Saya',
  '/koperasi/dashboard/cicilan-admin': 'Manajemen Cicilan',
  '/koperasi/dashboard/verifikasi-pembayaran': 'Verifikasi Pembayaran',
  '/koperasi/dashboard/simpanan': 'Simpanan Saya (Sinkron DB-1)',
  '/koperasi/dashboard/simpanan-admin': 'Manajemen Simpanan Anggota',
  '/koperasi/dashboard/poin': 'Poin Loyalitas & Tukar Poin',
  '/koperasi/dashboard/poin-admin': 'Manajemen Poin Loyalitas',
  '/koperasi/dashboard/katalog-poin': 'Katalog Tukar Poin',
  '/koperasi/dashboard/promo': 'Promo & Klaim Voucher',
  '/koperasi/dashboard/voucher': 'Voucher Saya',
  '/koperasi/dashboard/voucher-admin': 'Manajemen Voucher',
  '/koperasi/dashboard/program-promo': 'Program Promo Voucher',
  '/koperasi/dashboard/pengumuman': 'Manajemen Pengumuman',
  '/koperasi/dashboard/laporan': 'Laporan Keuangan & Operasional',
  '/koperasi/dashboard/analitik': 'Analitik Lanjutan (BI Dashboard)',
  '/koperasi/dashboard/wa-ekspor': 'WhatsApp Gateway, API & Ekspor Data',
  '/koperasi/dashboard/roles': 'Manajemen Role & Izin Akses',
  '/koperasi/dashboard/pengaturan': 'Pengaturan Sistem Koperasi',
  '/koperasi/dashboard/profil': 'Profil & Kartu Anggota Digital',
};

export function KoperasiDashboardShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname() || '/koperasi/dashboard';

  const [user, setUser] = useState<KoperasiSessionUser | null>(null);
  const [branding, setBranding] = useState({ nama_koperasi: 'Koperasi Madrasah', logo_url: '' });
  const [overview, setOverview] = useState<KoperasiOverviewData | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [cartCount, setCartCount] = useState(0);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const refreshCartCount = useCallback(
    (uid?: string) => {
      const targetId = uid || user?.userId;
      if (!targetId) return;
      const list = loadKoperasiCart(targetId);
      setCartCount(list.reduce((s, i) => s + i.qty, 0));
    },
    [user]
  );

  const hasPerm = useCallback(
    (perm: KoperasiPermission) => Boolean(user?.permissions.includes(perm)),
    [user]
  );

  const reloadOverview = useCallback(async () => {
    const ovRes = await fetch('/api/koperasi/overview', { cache: 'no-store' });
    if (ovRes.ok) {
      setOverview(await ovRes.json());
    }
  }, []);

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
      await reloadOverview();
    } finally {
      setLoading(false);
    }
  }, [router, refreshCartCount, reloadOverview]);

  useEffect(() => {
    loadSessionAndOverview();
  }, [loadSessionAndOverview]);

  // Tutup sidebar drawer saat route berpindah
  useEffect(() => {
    setSidebarOpen(false);
    setNotifOpen(false);
  }, [pathname]);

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
    href: string;
    label: string;
    icon: typeof LayoutDashboard;
    show: boolean;
    badge?: number;
  }[] = [
    {
      href: '/koperasi/dashboard',
      label: user.isStaff ? 'Dashboard Admin' : 'Beranda Anggota',
      icon: LayoutDashboard,
      show: true,
    },
    {
      href: '/koperasi/dashboard/anggota',
      label: 'Anggota',
      icon: Users,
      show: hasPerm('kelola_anggota'),
    },
    {
      href: '/koperasi/dashboard/produk',
      label: 'Produk & Stok',
      icon: Package,
      show: hasPerm('lihat_stok'),
    },
    {
      href: '/koperasi/dashboard/keranjang',
      label: 'Keranjang & Checkout',
      icon: ShoppingCart,
      show: true,
      badge: cartCount || undefined,
    },
    {
      href: '/koperasi/dashboard/transaksi',
      label: 'Riwayat Transaksi',
      icon: Receipt,
      show: true,
    },
    {
      href: '/koperasi/dashboard/wishlist',
      label: 'Wishlist Saya',
      icon: Heart,
      show: !user.isStaff,
    },
    {
      href: '/koperasi/dashboard/cicilan',
      label: 'Cicilan Saya',
      icon: CreditCard,
      show: !user.isStaff,
    },
    {
      href: '/koperasi/dashboard/cicilan-admin',
      label: 'Manajemen Cicilan',
      icon: CreditCard,
      show: hasPerm('approve_cicilan'),
    },
    {
      href: '/koperasi/dashboard/verifikasi-pembayaran',
      label: 'Verifikasi Pembayaran',
      icon: CheckCircle2,
      show: hasPerm('approve_cicilan'),
      badge: overview?.adminStats?.pendingPaymentVerifications || undefined,
    },
    {
      href: '/koperasi/dashboard/simpanan',
      label: 'Simpanan Saya',
      icon: PiggyBank,
      show: !user.isStaff,
    },
    {
      href: '/koperasi/dashboard/simpanan-admin',
      label: 'Manajemen Simpanan',
      icon: PiggyBank,
      show: hasPerm('kelola_simpanan'),
    },
    {
      href: '/koperasi/dashboard/poin',
      label: 'Poin Loyalitas Saya',
      icon: Award,
      show: !user.isStaff,
    },
    {
      href: '/koperasi/dashboard/poin-admin',
      label: 'Manajemen Poin',
      icon: Coins,
      show: hasPerm('kelola_poin'),
    },
    {
      href: '/koperasi/dashboard/katalog-poin',
      label: 'Katalog Tukar Poin',
      icon: Gift,
      show: hasPerm('kelola_poin'),
    },
    {
      href: '/koperasi/dashboard/promo',
      label: 'Promo & Klaim Voucher',
      icon: Gift,
      show: !user.isStaff,
    },
    {
      href: '/koperasi/dashboard/voucher',
      label: 'Voucher Saya',
      icon: Ticket,
      show: !user.isStaff,
    },
    {
      href: '/koperasi/dashboard/voucher-admin',
      label: 'Manajemen Voucher',
      icon: Ticket,
      show: hasPerm('kelola_voucher'),
    },
    {
      href: '/koperasi/dashboard/program-promo',
      label: 'Program Promo',
      icon: Tag,
      show: hasPerm('kelola_voucher'),
    },
    {
      href: '/koperasi/dashboard/pengumuman',
      label: 'Pengumuman',
      icon: Megaphone,
      show: hasPerm('kelola_pengumuman'),
    },
    {
      href: '/koperasi/dashboard/laporan',
      label: 'Laporan Keuangan',
      icon: BarChart3,
      show: hasPerm('lihat_laporan'),
    },
    {
      href: '/koperasi/dashboard/analitik',
      label: 'Analitik BI',
      icon: Activity,
      show: hasPerm('lihat_analitik'),
    },
    {
      href: '/koperasi/dashboard/wa-ekspor',
      label: 'WA, API & Ekspor',
      icon: MessageSquare,
      show: hasPerm('kirim_wa') || hasPerm('export_data'),
    },
    {
      href: '/koperasi/dashboard/roles',
      label: 'Manajemen Role',
      icon: Shield,
      show: hasPerm('lihat_role'),
    },
    {
      href: '/koperasi/dashboard/pengaturan',
      label: 'Pengaturan',
      icon: Settings,
      show: hasPerm('kelola_pengaturan'),
    },
    {
      href: '/koperasi/dashboard/profil',
      label: 'Profil & Kartu Anggota',
      icon: User,
      show: true,
    },
  ];

  const visibleNav = navItems.filter((i) => i.show);
  const pageTitle =
    pathname === '/koperasi/dashboard'
      ? user.isStaff
        ? 'Dashboard Admin Koperasi'
        : 'Dashboard Anggota Koperasi'
      : ROUTE_TITLES[pathname] || 'Dashboard Koperasi';

  return (
    <KoperasiDashboardContext.Provider
      value={{
        user,
        branding,
        overview,
        cartCount,
        hasPerm,
        refreshCartCount: () => refreshCartCount(user.userId),
        reloadOverview,
        showToast,
      }}
    >
      <div
        className={`min-h-screen w-full max-w-full overflow-x-hidden flex ${
          darkMode ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
        }`}
      >
        {sidebarOpen && (
          <div
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
          />
        )}

        <aside
          className={`fixed inset-y-0 left-0 z-50 w-64 transform border-r transition-transform lg:static lg:translate-x-0 flex flex-col shrink-0 ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full'
          } ${darkMode ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'}`}
        >
          <div className="flex items-center justify-between px-4 py-4 border-b border-slate-200/70">
            <Link href="/koperasi/dashboard" className="flex items-center gap-2.5 min-w-0">
              {branding.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={branding.logo_url} alt="Logo" className="h-9 w-9 rounded-xl object-cover shrink-0" />
              ) : (
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shrink-0">
                  <Store className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0">
                <p className="font-bold text-sm truncate">{branding.nama_koperasi}</p>
                <p className="text-[11px] text-slate-500 truncate">{user.memberCode}</p>
              </div>
            </Link>
            <button type="button" onClick={() => setSidebarOpen(false)} className="lg:hidden">
              <X className="h-5 w-5 text-slate-400" />
            </button>
          </div>

          <div className="px-4 py-3 border-b border-slate-200/60">
            <p className="font-semibold text-sm truncate">{user.fullName}</p>
            <p className="text-xs text-emerald-600 font-medium">
              {user.staffRole ? `${user.staffRole.replace('_', ' ')} • ` : ''}
              {user.memberCategory}
            </p>
          </div>

          <nav className="flex-1 overflow-y-auto p-3 space-y-1">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const isActive = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`w-full flex items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition ${
                    isActive
                      ? 'bg-emerald-600 text-white'
                      : darkMode
                        ? 'text-slate-300 hover:bg-slate-800'
                        : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge ? (
                    <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-bold text-white shrink-0">
                      {item.badge}
                    </span>
                  ) : null}
                </Link>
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

        <div className="flex-1 flex flex-col min-w-0 max-w-full overflow-x-hidden">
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
                <h1 className="font-bold text-sm sm:text-lg leading-tight truncate">{pageTitle}</h1>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <Link
                href="/koperasi"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold hover:bg-slate-100"
              >
                <ShoppingBag className="h-3.5 w-3.5 text-emerald-600" />
                Katalog
              </Link>

              <Link
                href="/koperasi/dashboard/keranjang"
                className="relative rounded-lg p-2 hover:bg-slate-100"
                title="Keranjang Belanja"
              >
                <ShoppingCart className="h-4 w-4" />
                {cartCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 rounded-full bg-emerald-600 px-1.5 text-[10px] font-bold text-white">
                    {cartCount}
                  </span>
                )}
              </Link>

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
                          reloadOverview();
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

          {toast && (
            <div className="fixed bottom-20 right-4 z-50 max-w-[calc(100vw-2rem)] lg:bottom-6">
              <div
                className={`rounded-xl px-4 py-3 text-xs font-bold shadow-lg flex items-center gap-2 ${
                  toast.type === 'error' ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'
                }`}
              >
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{toast.msg}</span>
              </div>
            </div>
          )}

          <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-8 min-w-0 max-w-full">{children}</main>

          <nav className="fixed bottom-0 inset-x-0 z-30 flex items-center justify-around border-t border-slate-200 bg-white py-2 lg:hidden text-[11px] font-semibold text-slate-600">
            <Link href="/koperasi/dashboard" className="flex flex-col items-center gap-0.5">
              <LayoutDashboard className="h-4 w-4 text-emerald-600" />
              Beranda
            </Link>
            <Link href="/koperasi" className="flex flex-col items-center gap-0.5">
              <ShoppingBag className="h-4 w-4 text-emerald-600" />
              Katalog
            </Link>
            <Link href="/koperasi/dashboard/keranjang" className="flex flex-col items-center gap-0.5">
              <ShoppingCart className="h-4 w-4 text-emerald-600" />
              Keranjang
            </Link>
            <Link href="/koperasi/dashboard/profil" className="flex flex-col items-center gap-0.5">
              <User className="h-4 w-4 text-emerald-600" />
              Profil
            </Link>
          </nav>
        </div>
      </div>
    </KoperasiDashboardContext.Provider>
  );
}
