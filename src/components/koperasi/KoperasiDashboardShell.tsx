'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Activity,
  AlertCircle,
  Award,
  BarChart3,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Coins,
  CreditCard,
  Gift,
  Heart,
  Home,
  LayoutDashboard,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  MessageSquare,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  PiggyBank,
  Receipt,
  Search,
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
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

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

export interface KoperasiBrandingInfo {
  nama_koperasi: string;
  logo_url: string;
  no_wa?: string;
  email_koperasi?: string;
  jam_operasional?: string;
}

interface KoperasiDashboardContextValue {
  user: KoperasiSessionUser;
  branding: KoperasiBrandingInfo;
  overview: KoperasiOverviewData | null;
  overviewLoading: boolean;
  overviewError: string | null;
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
      <div
        role="alert"
        className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-rose-800 space-y-2 max-w-lg mx-auto my-8 shadow-sm"
      >
        <ShieldAlert className="h-8 w-8 mx-auto text-rose-600" aria-hidden="true" />
        <p className="font-bold text-sm">Akses Ditolak</p>
        <p className="text-xs leading-relaxed">
          Anda tidak memiliki izin untuk membuka halaman Koperasi ini.
        </p>
        <Link
          href="/koperasi/dashboard"
          className="inline-flex mt-2 min-h-[40px] items-center justify-center rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 transition"
        >
          Kembali ke Beranda
        </Link>
      </div>
    );
  }

  return <>{children}</>;
}

interface NavItemDef {
  href: string;
  label: string;
  pageTitle: string;
  group: 'utama' | 'belanja' | 'operasional' | 'loyalitas' | 'manajemen';
  icon: typeof LayoutDashboard;
  show: boolean;
  badge?: number;
}

const NAV_GROUP_LABELS: Record<NavItemDef['group'], string> = {
  utama: 'Utama',
  belanja: 'Belanja & Anggota',
  operasional: 'Operasional & Keuangan',
  loyalitas: 'Loyalitas & Promo',
  manajemen: 'Manajemen & Sistem',
};

const STORAGE_KEYS = {
  darkMode: 'kop_dark_mode',
  sidebarCollapsed: 'kop_sidebar_collapsed',
} as const;

const IDLE_TIMEOUT_MS = 60 * 60 * 1000; // 1 jam
const IDLE_CHECK_INTERVAL_MS = 60 * 1000; // Cek tiap 1 menit
const ACTIVITY_THROTTLE_MS = 15 * 1000; // Throttle update aktivitas tiap 15 detik

function normalizePath(path: string): string {
  if (!path) return '/koperasi/dashboard';
  const trimmed = path.replace(/\/+$/, '');
  return trimmed || '/koperasi/dashboard';
}

function isRouteActive(currentPath: string, targetHref: string): boolean {
  const current = normalizePath(currentPath);
  const target = normalizePath(targetHref);
  if (target === '/koperasi/dashboard') {
    return current === target;
  }
  return current === target || current.startsWith(`${target}/`);
}

function resolveNotificationHref(linkSection: string | null | undefined, isStaff: boolean): string | null {
  if (!linkSection) return null;
  const key = linkSection.trim().toLowerCase();
  const map: Record<string, string> = {
    'anggota-overview': '/koperasi/dashboard/anggota',
    'riwayat-transaksi': '/koperasi/dashboard/transaksi',
    'cicilan-saya': isStaff ? '/koperasi/dashboard/cicilan-admin' : '/koperasi/dashboard/cicilan',
    'cicilan-admin': '/koperasi/dashboard/cicilan-admin',
    'verifikasi-pembayaran': '/koperasi/dashboard/verifikasi-pembayaran',
    'simpanan': isStaff ? '/koperasi/dashboard/simpanan-admin' : '/koperasi/dashboard/simpanan',
    'poin': isStaff ? '/koperasi/dashboard/poin-admin' : '/koperasi/dashboard/poin',
    'voucher': isStaff ? '/koperasi/dashboard/voucher-admin' : '/koperasi/dashboard/voucher',
    'profil': '/koperasi/dashboard/profil',
  };
  return map[key] || null;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'KP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function safeReadBoolStorage(key: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function safeWriteBoolStorage(key: string, value: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Abaikan jika localStorage diblokir/penuh
  }
}

const PREF_EVENT = 'kop-pref-change';

function subscribeBoolStorage(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('storage', callback);
  window.addEventListener(PREF_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(PREF_EVENT, callback);
  };
}

function useBoolPreference(key: string): [boolean, () => void] {
  const value = useSyncExternalStore(
    subscribeBoolStorage,
    () => safeReadBoolStorage(key),
    () => false
  );
  const toggle = useCallback(() => {
    const next = !safeReadBoolStorage(key);
    safeWriteBoolStorage(key, next);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(PREF_EVENT));
    }
  }, [key]);
  return [value, toggle];
}

export function KoperasiDashboardShell({
  children,
  initialUser = null,
  initialBranding,
}: {
  children: ReactNode;
  initialUser?: KoperasiSessionUser | null;
  initialBranding?: KoperasiBrandingInfo;
}) {
  const router = useRouter();
  const rawPathname = usePathname() || '/koperasi/dashboard';
  const pathname = normalizePath(rawPathname);

  const [user, setUser] = useState<KoperasiSessionUser | null>(initialUser);
  const [branding, setBranding] = useState<KoperasiBrandingInfo>(
    initialBranding || { nama_koperasi: 'Koperasi Madrasah', logo_url: '' }
  );
  const [overview, setOverview] = useState<KoperasiOverviewData | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!initialUser);
  const [sessionError, setSessionError] = useState<string | null>(null);

  // Layout & UI states (persisted secara aman via useSyncExternalStore)
  const [darkMode, toggleDarkMode] = useBoolPreference(STORAGE_KEYS.darkMode);
  const [sidebarCollapsed, toggleSidebarCollapsed] = useBoolPreference(
    STORAGE_KEYS.sidebarCollapsed
  );
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [menuQuery, setMenuQuery] = useState('');

  // Overlays: mutually exclusive + otomatis tertutup saat pathname berubah
  const [openOverlay, setOpenOverlay] = useState<{
    kind: 'sidebar' | 'notif' | 'profile';
    path: string;
  } | null>(null);
  const sidebarOpen = openOverlay?.kind === 'sidebar' && openOverlay.path === pathname;
  const notifOpen = openOverlay?.kind === 'notif' && openOverlay.path === pathname;
  const profileMenuOpen = openOverlay?.kind === 'profile' && openOverlay.path === pathname;

  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [markingAllRead, setMarkingAllRead] = useState(false);

  const [cartCount, setCartCount] = useState(0);
  const [toast, setToast] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);
  const [isScrolled, setIsScrolled] = useState(false);

  // Refs untuk stabilitas, cleanup, scroll container, dan deteksi outside-click
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const redirectingRef = useRef(false);
  const logoutInFlightRef = useRef(false);
  const lastActivityRef = useRef<number>(0);
  const notifContainerRef = useRef<HTMLDivElement | null>(null);
  const profileContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const logoutModalRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(sidebarRef, sidebarOpen);
  useFocusTrap(logoutModalRef, logoutModalOpen);

  // Reset posisi scroll ke atas saat pindah halaman dashboard
  useEffect(() => {
    scrollContainerRef.current?.scrollTo({ top: 0 });
  }, [pathname]);

  const showToast = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToast({ msg, type });
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const redirectToLogin = useCallback(
    (expired = false) => {
      if (redirectingRef.current) return;
      redirectingRef.current = true;
      setUser(null);
      setOverview(null);
      router.replace(expired ? '/koperasi/login?expired=1' : '/koperasi/login');
    },
    [router]
  );

  const refreshCartCountByUserId = useCallback((uid?: string) => {
    if (!uid) return;
    const list = loadKoperasiCart(uid);
    setCartCount(list.reduce((sum, item) => sum + item.qty, 0));
  }, []);

  const hasPerm = useCallback(
    (perm: KoperasiPermission) => Boolean(user?.permissions.includes(perm)),
    [user]
  );

  const reloadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const ovRes = await fetch('/api/koperasi/overview', { cache: 'no-store' });
      if (ovRes.status === 401 || ovRes.status === 403) {
        redirectToLogin(true);
        return;
      }
      const data = (await ovRes.json().catch(() => null)) as
        | (KoperasiOverviewData & { error?: string })
        | null;
      if (ovRes.ok && data) {
        setOverview(data);
      } else {
        setOverviewError(data?.error || 'Gagal memuat ringkasan dashboard Koperasi.');
      }
    } catch {
      setOverviewError('Gagal terhubung ke server saat memuat ringkasan dashboard.');
    } finally {
      setOverviewLoading(false);
    }
  }, [redirectToLogin]);

  // Sinkronisasi awal sesi + overview (satu kali per mount, tanpa double-fetch)
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function bootstrap() {
      try {
        setSessionError(null);
        if (initialUser) {
          refreshCartCountByUserId(initialUser.userId);
          const ovRes = await fetch('/api/koperasi/overview', {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (cancelled) return;
          if (ovRes.status === 401 || ovRes.status === 403) {
            redirectToLogin(true);
            return;
          }
          if (ovRes.ok) {
            const ovData = (await ovRes.json().catch(() => null)) as KoperasiOverviewData | null;
            if (ovData) {
              setOverview(ovData);
              setOverviewError(null);
            } else {
              setOverviewError('Respons ringkasan dashboard tidak valid.');
            }
          } else {
            setOverviewError('Gagal memuat ringkasan dashboard Koperasi.');
          }
          setOverviewLoading(false);
          return;
        }

        const meRes = await fetch('/api/koperasi/auth/me', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (cancelled) return;
        if (!meRes.ok) {
          setSessionError('Gagal memverifikasi sesi Koperasi. Silakan coba lagi.');
          return;
        }
        const meData = await meRes.json();
        if (cancelled) return;

        if (!meData.authenticated || !meData.user) {
          redirectToLogin(false);
          return;
        }

        const sessionUser = meData.user as KoperasiSessionUser;
        setUser(sessionUser);
        refreshCartCountByUserId(sessionUser.userId);
        if (meData.branding) {
          setBranding((prev) => ({ ...prev, ...meData.branding }));
        }

        const ovRes = await fetch('/api/koperasi/overview', {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (cancelled) return;
        if (ovRes.status === 401 || ovRes.status === 403) {
          redirectToLogin(true);
          return;
        }
        if (ovRes.ok) {
          const ovData = (await ovRes.json().catch(() => null)) as KoperasiOverviewData | null;
          if (ovData) {
            setOverview(ovData);
            setOverviewError(null);
          } else {
            setOverviewError('Respons ringkasan dashboard tidak valid.');
          }
        } else {
          setOverviewError('Gagal memuat ringkasan dashboard Koperasi.');
        }
      } catch (err) {
        if (!cancelled && (err as Error)?.name !== 'AbortError') {
          setSessionError('Koneksi ke server Koperasi terputus. Periksa jaringan Anda.');
          setOverviewError('Koneksi ke server Koperasi terputus. Periksa jaringan Anda.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
          setOverviewLoading(false);
        }
      }
    }

    bootstrap();

    return () => {
      cancelled = true;
      controller.abort();
    };
    // Sengaja hanya bergantung pada initialUser & stable callbacks agar tidak fetch berulang
  }, [initialUser, refreshCartCountByUserId, redirectToLogin]);

  // Sinkronisasi keranjang lintas tab browser
  useEffect(() => {
    const uid = user?.userId;
    if (!uid) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key && e.key.startsWith('kop_keranjang_')) {
        refreshCartCountByUserId(uid);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [user?.userId, refreshCartCountByUserId]);

  // Kunci body scroll terpadu saat mobile drawer atau modal logout terbuka
  useEffect(() => {
    if (!sidebarOpen && !logoutModalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [sidebarOpen, logoutModalOpen]);

  // Otomatis tutup mobile drawer saat resize ke desktop (lg >= 1024px)
  useEffect(() => {
    if (!sidebarOpen) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const handleViewportChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setOpenOverlay(null);
      }
    };
    mq.addEventListener('change', handleViewportChange);

    return () => {
      mq.removeEventListener('change', handleViewportChange);
    };
  }, [sidebarOpen]);

  // Outside click untuk Notification Popover & Profile Dropdown
  useEffect(() => {
    if (!notifOpen && !profileMenuOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (notifOpen && notifContainerRef.current && !notifContainerRef.current.contains(target)) {
        setOpenOverlay(null);
      }
      if (
        profileMenuOpen &&
        profileContainerRef.current &&
        !profileContainerRef.current.contains(target)
      ) {
        setOpenOverlay(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [notifOpen, profileMenuOpen]);

  // Dukungan tombol Escape untuk seluruh overlay (prioritas: modal -> popover/dropdown -> drawer)
  useEffect(() => {
    if (!logoutModalOpen && !notifOpen && !profileMenuOpen && !sidebarOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (logoutModalOpen && !isLoggingOut) {
        setLogoutModalOpen(false);
      } else if (notifOpen || profileMenuOpen || sidebarOpen) {
        setOpenOverlay(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [logoutModalOpen, isLoggingOut, notifOpen, profileMenuOpen, sidebarOpen]);

  const executeLogout = useCallback(
    async (expired = false) => {
      if (logoutInFlightRef.current) return;
      logoutInFlightRef.current = true;
      setIsLoggingOut(true);
      try {
        await fetch('/api/koperasi/auth/logout', { method: 'POST' });
      } catch {
        // Tetap arahkan ke login walaupun request jaringan gagal
      } finally {
        setLogoutModalOpen(false);
        setIsLoggingOut(false);
        logoutInFlightRef.current = false;
        redirectToLogin(expired);
      }
    },
    [redirectToLogin]
  );

  // Auto-logout klien setelah 1 jam idle (throttled & mendukung sentuh/mobile)
  useEffect(() => {
    if (!user) return;
    lastActivityRef.current = Date.now();

    const markActivity = () => {
      const now = Date.now();
      if (now - lastActivityRef.current >= ACTIVITY_THROTTLE_MS) {
        lastActivityRef.current = now;
      }
    };

    const events: (keyof WindowEventMap)[] = [
      'mousemove',
      'keydown',
      'pointerdown',
      'touchstart',
    ];
    events.forEach((ev) => window.addEventListener(ev, markActivity, { passive: true }));
    document.addEventListener('scroll', markActivity, { passive: true, capture: true });

    const intervalId = setInterval(() => {
      if (Date.now() - lastActivityRef.current >= IDLE_TIMEOUT_MS) {
        void executeLogout(true);
      }
    }, IDLE_CHECK_INTERVAL_MS);

    return () => {
      clearInterval(intervalId);
      events.forEach((ev) => window.removeEventListener(ev, markActivity));
      document.removeEventListener('scroll', markActivity, { capture: true });
    };
  }, [user, executeLogout]);

  // Mutual exclusion helpers untuk membuka overlay
  const handleToggleSidebar = useCallback(() => {
    setOpenOverlay((prev) =>
      prev?.kind === 'sidebar' && prev.path === pathname
        ? null
        : { kind: 'sidebar', path: pathname }
    );
  }, [pathname]);

  const handleToggleNotif = useCallback(() => {
    setOpenOverlay((prev) =>
      prev?.kind === 'notif' && prev.path === pathname
        ? null
        : { kind: 'notif', path: pathname }
    );
  }, [pathname]);

  const handleToggleProfileMenu = useCallback(() => {
    setOpenOverlay((prev) =>
      prev?.kind === 'profile' && prev.path === pathname
        ? null
        : { kind: 'profile', path: pathname }
    );
  }, [pathname]);

  const handleRequestLogout = useCallback(() => {
    setOpenOverlay(null);
    setLogoutModalOpen(true);
  }, []);

  const handleMarkAllNotificationsRead = useCallback(async () => {
    if (markingAllRead) return;
    setMarkingAllRead(true);
    try {
      const res = await fetch('/api/koperasi/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markAll: true }),
      });
      if (res.status === 401 || res.status === 403) {
        redirectToLogin(true);
        return;
      }
      if (res.ok) {
        await reloadOverview();
      } else {
        showToast('Gagal menandai notifikasi sebagai dibaca.', 'error');
      }
    } catch {
      showToast('Gagal terhubung ke server.', 'error');
    } finally {
      setMarkingAllRead(false);
    }
  }, [markingAllRead, redirectToLogin, reloadOverview, showToast]);

  const handleNotificationClick = useCallback(
    async (notif: KoperasiOverviewData['notifications'][number]) => {
      setOpenOverlay(null);
      if (!notif.is_read) {
        try {
          const res = await fetch('/api/koperasi/notifications', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: notif.id }),
          });
          if (res.status === 401 || res.status === 403) {
            redirectToLogin(true);
            return;
          }
          if (res.ok) {
            void reloadOverview();
          }
        } catch {
          // Abaikan error read-receipt agar navigasi tetap berjalan
        }
      }
      const target = resolveNotificationHref(notif.link_section, Boolean(user?.isStaff));
      if (target) {
        router.push(target);
      }
    },
    [redirectToLogin, reloadOverview, router, user?.isStaff]
  );

  // Definisi tunggal navigasi + judul halaman + RBAC visibility
  const navItems = useMemo<NavItemDef[]>(() => {
    if (!user) return [];
    return [
      {
        href: '/koperasi/dashboard',
        label: user.isStaff ? 'Dashboard Admin' : 'Beranda Anggota',
        pageTitle: user.isStaff ? 'Dashboard Admin Koperasi' : 'Dashboard Anggota Koperasi',
        group: 'utama',
        icon: LayoutDashboard,
        show: true,
      },
      {
        href: '/koperasi/dashboard/keranjang',
        label: 'Keranjang & Checkout',
        pageTitle: 'Keranjang & Checkout',
        group: 'belanja',
        icon: ShoppingCart,
        show: true,
        badge: cartCount || undefined,
      },
      {
        href: '/koperasi/dashboard/transaksi',
        label: 'Riwayat Transaksi',
        pageTitle: 'Riwayat Transaksi',
        group: 'belanja',
        icon: Receipt,
        show: true,
      },
      {
        href: '/koperasi/dashboard/wishlist',
        label: 'Wishlist Saya',
        pageTitle: 'Produk Tersimpan (Wishlist)',
        group: 'belanja',
        icon: Heart,
        show: !user.isStaff,
      },
      {
        href: '/koperasi/dashboard/cicilan',
        label: 'Cicilan Saya',
        pageTitle: 'Cicilan Saya',
        group: 'belanja',
        icon: CreditCard,
        show: !user.isStaff,
      },
      {
        href: '/koperasi/dashboard/simpanan',
        label: 'Simpanan Saya',
        pageTitle: 'Simpanan Saya (Sinkron DB-1)',
        group: 'belanja',
        icon: PiggyBank,
        show: !user.isStaff,
      },
      {
        href: '/koperasi/dashboard/poin',
        label: 'Poin Loyalitas Saya',
        pageTitle: 'Poin Loyalitas & Tukar Poin',
        group: 'loyalitas',
        icon: Award,
        show: !user.isStaff,
      },
      {
        href: '/koperasi/dashboard/promo',
        label: 'Promo & Klaim Voucher',
        pageTitle: 'Promo & Klaim Voucher',
        group: 'loyalitas',
        icon: Gift,
        show: !user.isStaff,
      },
      {
        href: '/koperasi/dashboard/voucher',
        label: 'Voucher Saya',
        pageTitle: 'Voucher Saya',
        group: 'loyalitas',
        icon: Ticket,
        show: !user.isStaff,
      },
      {
        href: '/koperasi/dashboard/anggota',
        label: 'Anggota',
        pageTitle: 'Manajemen Anggota Koperasi',
        group: 'operasional',
        icon: Users,
        show: hasPerm('kelola_anggota'),
      },
      {
        href: '/koperasi/dashboard/produk',
        label: 'Produk & Stok',
        pageTitle: 'Manajemen Produk & Stok',
        group: 'operasional',
        icon: Package,
        show: hasPerm('lihat_stok'),
      },
      {
        href: '/koperasi/dashboard/cicilan-admin',
        label: 'Manajemen Cicilan',
        pageTitle: 'Manajemen Cicilan',
        group: 'operasional',
        icon: CreditCard,
        show: hasPerm('approve_cicilan'),
      },
      {
        href: '/koperasi/dashboard/verifikasi-pembayaran',
        label: 'Verifikasi Pembayaran',
        pageTitle: 'Verifikasi Pembayaran',
        group: 'operasional',
        icon: CheckCircle2,
        show: hasPerm('approve_cicilan'),
        badge: hasPerm('approve_cicilan')
          ? overview?.adminStats?.pendingPaymentVerifications || undefined
          : undefined,
      },
      {
        href: '/koperasi/dashboard/simpanan-admin',
        label: 'Manajemen Simpanan',
        pageTitle: 'Manajemen Simpanan Anggota',
        group: 'operasional',
        icon: PiggyBank,
        show: hasPerm('kelola_simpanan'),
      },
      {
        href: '/koperasi/dashboard/poin-admin',
        label: 'Manajemen Poin',
        pageTitle: 'Manajemen Poin Loyalitas',
        group: 'loyalitas',
        icon: Coins,
        show: hasPerm('kelola_poin'),
      },
      {
        href: '/koperasi/dashboard/katalog-poin',
        label: 'Katalog Tukar Poin',
        pageTitle: 'Katalog Tukar Poin',
        group: 'loyalitas',
        icon: Gift,
        show: hasPerm('kelola_poin'),
      },
      {
        href: '/koperasi/dashboard/voucher-admin',
        label: 'Manajemen Voucher',
        pageTitle: 'Manajemen Voucher',
        group: 'loyalitas',
        icon: Ticket,
        show: hasPerm('kelola_voucher'),
      },
      {
        href: '/koperasi/dashboard/program-promo',
        label: 'Program Promo',
        pageTitle: 'Program Promo Voucher',
        group: 'loyalitas',
        icon: Tag,
        show: hasPerm('kelola_voucher'),
      },
      {
        href: '/koperasi/dashboard/pengumuman',
        label: 'Pengumuman',
        pageTitle: 'Manajemen Pengumuman',
        group: 'manajemen',
        icon: Megaphone,
        show: hasPerm('kelola_pengumuman'),
      },
      {
        href: '/koperasi/dashboard/laporan',
        label: 'Laporan Keuangan',
        pageTitle: 'Laporan Keuangan & Operasional',
        group: 'manajemen',
        icon: BarChart3,
        show: hasPerm('lihat_laporan'),
      },
      {
        href: '/koperasi/dashboard/analitik',
        label: 'Analitik BI',
        pageTitle: 'Analitik Lanjutan (BI Dashboard)',
        group: 'manajemen',
        icon: Activity,
        show: hasPerm('lihat_analitik'),
      },
      {
        href: '/koperasi/dashboard/wa-ekspor',
        label: 'WA, API & Ekspor',
        pageTitle: 'WhatsApp Gateway, API & Ekspor Data',
        group: 'manajemen',
        icon: MessageSquare,
        show: hasPerm('kirim_wa') || hasPerm('export_data'),
      },
      {
        href: '/koperasi/dashboard/roles',
        label: 'Manajemen Role',
        pageTitle: 'Manajemen Role & Izin Akses',
        group: 'manajemen',
        icon: Shield,
        show: hasPerm('lihat_role'),
      },
      {
        href: '/koperasi/dashboard/pengaturan',
        label: 'Pengaturan',
        pageTitle: 'Pengaturan Sistem Koperasi',
        group: 'manajemen',
        icon: Settings,
        show: hasPerm('kelola_pengaturan'),
      },
      {
        href: '/koperasi/dashboard/profil',
        label: 'Profil & Kartu Anggota',
        pageTitle: 'Profil & Kartu Anggota Digital',
        group: 'utama',
        icon: User,
        show: true,
      },
    ];
  }, [user, cartCount, hasPerm, overview?.adminStats?.pendingPaymentVerifications]);

  const visibleNav = useMemo(() => navItems.filter((item) => item.show), [navItems]);

  const filteredNav = useMemo(() => {
    const q = menuQuery.trim().toLowerCase();
    if (!q) return visibleNav;
    return visibleNav.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.pageTitle.toLowerCase().includes(q)
    );
  }, [visibleNav, menuQuery]);

  const groupedNav = useMemo(() => {
    const order: NavItemDef['group'][] = [
      'utama',
      'belanja',
      'operasional',
      'loyalitas',
      'manajemen',
    ];
    return order
      .map((group) => ({
        group,
        label: NAV_GROUP_LABELS[group],
        items: filteredNav.filter((item) => item.group === group),
      }))
      .filter((section) => section.items.length > 0);
  }, [filteredNav]);

  const activeNavItem = useMemo(
    () => navItems.find((item) => isRouteActive(pathname, item.href)) || null,
    [navItems, pathname]
  );

  const pageTitle = activeNavItem?.pageTitle || 'Dashboard Koperasi';
  const breadcrumbSection = activeNavItem ? NAV_GROUP_LABELS[activeNavItem.group] : null;

  const currentUserId = user?.userId;
  const stableRefreshCart = useCallback(() => {
    if (currentUserId) {
      refreshCartCountByUserId(currentUserId);
    }
  }, [currentUserId, refreshCartCountByUserId]);

  const contextValue = useMemo<KoperasiDashboardContextValue | null>(() => {
    if (!user) return null;
    return {
      user,
      branding,
      overview,
      overviewLoading,
      overviewError,
      cartCount,
      hasPerm,
      refreshCartCount: stableRefreshCart,
      reloadOverview,
      showToast,
    };
  }, [
    user,
    branding,
    overview,
    overviewLoading,
    overviewError,
    cartCount,
    hasPerm,
    stableRefreshCart,
    reloadOverview,
    showToast,
  ]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 text-sm text-slate-600 p-4">
        <Loader2 className="h-6 w-6 animate-spin text-emerald-600" aria-hidden="true" />
        <p className="font-medium">Memuat Dashboard Koperasi...</p>
      </div>
    );
  }

  if (sessionError && !user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div
          role="alert"
          className="max-w-md w-full rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm space-y-3"
        >
          <AlertCircle className="h-8 w-8 mx-auto text-rose-600" aria-hidden="true" />
          <p className="font-bold text-slate-900">Sesi Tidak Dapat Dimuat</p>
          <p className="text-xs text-slate-600">{sessionError}</p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[40px] rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
            >
              Muat Ulang
            </button>
            <Link
              href="/koperasi/login"
              className="min-h-[40px] inline-flex items-center rounded-xl border border-slate-300 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              Ke Halaman Login
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const unreadCount = overview?.unreadNotifications || 0;
  const roleLabel = user.staffRole
    ? `${user.staffRole.replace(/_/g, ' ')} • ${user.memberCategory}`
    : user.memberCategory;

  const surfaceBg = darkMode ? 'bg-slate-900' : 'bg-white';
  const surfaceBorder = darkMode ? 'border-slate-800' : 'border-slate-200';
  const mutedText = darkMode ? 'text-slate-400' : 'text-slate-500';
  const iconBtnHover = darkMode ? 'hover:bg-slate-800 text-slate-200' : 'hover:bg-slate-100 text-slate-700';

  return (
    <KoperasiDashboardContext.Provider value={contextValue}>
      <div
        className={`h-dvh w-full max-w-full overflow-hidden flex ${
          darkMode ? 'bg-slate-950 text-slate-100' : 'bg-slate-50 text-slate-900'
        }`}
      >
        {/* Backdrop Mobile Sidebar Drawer */}
        {sidebarOpen && (
          <div
            aria-hidden="true"
            onClick={() => setOpenOverlay(null)}
            className="fixed inset-0 z-40 bg-slate-900/55 backdrop-blur-[1px] lg:hidden transition-opacity"
          />
        )}

        {/* Global Sidebar (Off-canvas drawer di mobile, terkunci setinggi viewport di desktop) */}
        <aside
          ref={sidebarRef}
          id="koperasi-sidebar"
          aria-label="Navigasi Utama Koperasi"
          className={`fixed inset-y-0 left-0 z-50 flex flex-col shrink-0 border-r transition-all duration-200 ease-out lg:static lg:h-full lg:z-30 lg:translate-x-0 ${
            sidebarOpen ? 'translate-x-0 shadow-2xl lg:shadow-none' : '-translate-x-full'
          } ${sidebarCollapsed ? 'w-64 lg:w-[4.75rem]' : 'w-64'} ${surfaceBg} ${surfaceBorder}`}
        >
          {/* Header Sidebar / Brand */}
          <div
            className={`flex items-center justify-between gap-2 px-3.5 py-3.5 border-b ${surfaceBorder}`}
          >
            <Link
              href="/koperasi/dashboard"
              className={`flex items-center gap-2.5 min-w-0 rounded-lg focus-visible:outline-none ${
                sidebarCollapsed ? 'lg:justify-center lg:w-full' : ''
              }`}
              title={branding.nama_koperasi}
            >
              {branding.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={branding.logo_url}
                  alt={branding.nama_koperasi}
                  className="h-9 w-9 rounded-xl object-cover shrink-0 border border-slate-200/60"
                />
              ) : (
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shrink-0 shadow-sm">
                  <Store className="h-5 w-5" aria-hidden="true" />
                </div>
              )}
              <div className={`min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <p className="font-bold text-sm leading-tight truncate">{branding.nama_koperasi}</p>
                <p className={`text-[11px] truncate ${mutedText}`}>{user.memberCode}</p>
              </div>
            </Link>

            <button
              type="button"
              onClick={() => setOpenOverlay(null)}
              aria-label="Tutup menu navigasi"
              className={`inline-flex h-11 w-11 items-center justify-center rounded-xl lg:hidden shrink-0 ${iconBtnHover}`}
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          {/* Info Ringkas Pengguna di Sidebar */}
          <div
            className={`px-3.5 py-3 border-b ${surfaceBorder} ${
              sidebarCollapsed ? 'lg:px-2 lg:flex lg:justify-center' : ''
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {user.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.avatarUrl}
                  alt={user.fullName}
                  className="h-9 w-9 rounded-full object-cover shrink-0 border border-emerald-500/30"
                />
              ) : (
                <div
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600/15 text-emerald-600 font-bold text-xs shrink-0"
                  title={user.fullName}
                >
                  {getInitials(user.fullName)}
                </div>
              )}
              <div className={`min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <p className="font-semibold text-xs sm:text-sm truncate">{user.fullName}</p>
                <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium truncate">
                  {roleLabel}
                </p>
              </div>
            </div>
          </div>

          {/* Pencarian Menu Cepat (untuk pengguna dengan banyak menu, tersembunyi saat mini-mode) */}
          {visibleNav.length > 6 && (
            <div className={`px-3 pt-3 pb-1 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
              <div className="relative">
                <Search
                  className={`h-3.5 w-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${mutedText}`}
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={menuQuery}
                  onChange={(e) => setMenuQuery(e.target.value)}
                  placeholder="Cari menu..."
                  aria-label="Cari menu navigasi Koperasi"
                  className={`w-full rounded-xl border pl-8 pr-3 py-2 text-xs focus:border-emerald-500 focus:outline-none ${
                    darkMode
                      ? 'bg-slate-800/80 border-slate-700 text-slate-100 placeholder:text-slate-400'
                      : 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400'
                  }`}
                />
              </div>
            </div>
          )}

          {/* Daftar Navigasi Berkelompok (Scroll Internal) */}
          <nav
            aria-label="Menu Koperasi"
            className="flex-1 overflow-y-auto overscroll-contain p-2.5 space-y-3"
          >
            {groupedNav.length === 0 ? (
              <p className={`px-3 py-4 text-center text-xs ${mutedText}`}>
                Menu tidak ditemukan.
              </p>
            ) : (
              groupedNav.map((section) => {
                const isGroupCollapsed = Boolean(collapsedGroups[section.group]) && !menuQuery.trim();
                const showGroupHeader = groupedNav.length > 1 && section.group !== 'utama';
                return (
                  <div key={section.group} className="space-y-1">
                    {showGroupHeader && (
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedGroups((prev) => ({
                            ...prev,
                            [section.group]: !prev[section.group],
                          }))
                        }
                        aria-expanded={!isGroupCollapsed}
                        className={`w-full flex items-center justify-between px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider rounded-lg transition ${mutedText} ${
                          darkMode ? 'hover:bg-slate-800/70' : 'hover:bg-slate-100/80'
                        } ${sidebarCollapsed ? 'lg:hidden' : ''}`}
                      >
                        <span>{section.label}</span>
                        {isGroupCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                      </button>
                    )}

                    {(!isGroupCollapsed || sidebarCollapsed) && (
                      <div className="space-y-1">
                        {section.items.map((item) => {
                          const Icon = item.icon;
                          const isActive = isRouteActive(pathname, item.href);
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              aria-current={isActive ? 'page' : undefined}
                              title={sidebarCollapsed ? item.label : undefined}
                              className={`relative w-full min-h-[44px] lg:min-h-[38px] flex items-center justify-between rounded-xl px-3 py-2 text-left text-xs font-semibold transition ${
                                sidebarCollapsed ? 'lg:justify-center lg:px-0' : ''
                              } ${
                                isActive
                                  ? 'bg-emerald-600 text-white shadow-sm'
                                  : darkMode
                                    ? 'text-slate-300 hover:bg-slate-800 hover:text-white'
                                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                              }`}
                            >
                              <span
                                className={`flex items-center gap-2.5 min-w-0 ${
                                  sidebarCollapsed ? 'lg:gap-0' : ''
                                }`}
                              >
                                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                                <span
                                  className={`truncate ${sidebarCollapsed ? 'lg:hidden' : ''}`}
                                >
                                  {item.label}
                                </span>
                              </span>
                              {item.badge ? (
                                <span
                                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                                    isActive
                                      ? 'bg-white text-emerald-700'
                                      : 'bg-rose-500 text-white'
                                  } ${
                                    sidebarCollapsed
                                      ? 'lg:absolute lg:top-1 lg:right-1 lg:px-1 lg:py-0 lg:text-[9px]'
                                      : ''
                                  }`}
                                >
                                  {item.badge > 99 ? '99+' : item.badge}
                                </span>
                              ) : null}
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </nav>

          {/* Footer Sidebar: Toggle Mini-Mode (Desktop) + Tombol Logout */}
          <div className={`p-2.5 border-t space-y-1.5 ${surfaceBorder}`}>
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              aria-expanded={!sidebarCollapsed}
              aria-label={sidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
              title={sidebarCollapsed ? 'Perluas sidebar' : 'Ciutkan sidebar'}
              className={`hidden lg:flex w-full min-h-[38px] items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                darkMode
                  ? 'text-slate-300 hover:bg-slate-800'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <>
                  <PanelLeftClose className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">Ciutkan Sidebar</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleRequestLogout}
              title={sidebarCollapsed ? 'Keluar Koperasi' : undefined}
              className={`w-full min-h-[44px] lg:min-h-[38px] flex items-center justify-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                darkMode
                  ? 'border-rose-900/70 text-rose-400 hover:bg-rose-950/60'
                  : 'border-rose-200 text-rose-600 hover:bg-rose-50'
              }`}
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className={sidebarCollapsed ? 'lg:hidden' : ''}>Keluar Koperasi</span>
            </button>
          </div>
        </aside>

        {/* Kolom Utama: Scroll Container Khusus dengan Sticky Navbar + Main Content + Global Footer */}
        <div
          ref={scrollContainerRef}
          onScroll={(e) => {
            const scrolled = e.currentTarget.scrollTop > 4;
            setIsScrolled((prev) => (prev === scrolled ? prev : scrolled));
          }}
          className="flex-1 flex flex-col min-w-0 max-w-full h-full overflow-y-auto overflow-x-clip overscroll-contain"
        >
          {/* Sticky Global Navbar (tetap menempel di atas saat konten discroll, dengan elevasi dinamis) */}
          <header
            className={`sticky top-0 z-30 shrink-0 flex items-center justify-between gap-2 border-b px-3 py-2.5 sm:px-6 backdrop-blur-md transition-shadow duration-200 ${
              darkMode
                ? isScrolled
                  ? 'bg-slate-900/95 border-slate-700/90 text-slate-100 shadow-lg shadow-slate-950/50'
                  : 'bg-slate-900/90 border-slate-800 text-slate-100'
                : isScrolled
                  ? 'bg-white/95 border-slate-200 text-slate-900 shadow-md shadow-slate-900/5'
                  : 'bg-white/90 border-slate-200/80 text-slate-900'
            }`}
          >
            <div className="flex items-center gap-2 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={handleToggleSidebar}
                aria-label={sidebarOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
                aria-expanded={sidebarOpen}
                aria-controls="koperasi-sidebar"
                className={`inline-flex h-11 w-11 items-center justify-center rounded-xl lg:hidden shrink-0 ${iconBtnHover}`}
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>

              <div className="min-w-0">
                <nav
                  aria-label="Breadcrumb"
                  className={`hidden sm:flex items-center gap-1 text-[11px] font-medium ${mutedText}`}
                >
                  <Link href="/koperasi/dashboard" className="hover:text-emerald-600 transition">
                    Koperasi
                  </Link>
                  {breadcrumbSection && pathname !== '/koperasi/dashboard' && (
                    <>
                      <ChevronRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span>{breadcrumbSection}</span>
                    </>
                  )}
                </nav>
                <h1 className="font-bold text-sm sm:text-base lg:text-lg leading-tight truncate">
                  {pageTitle}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
              <Link
                href="/koperasi"
                className={`hidden sm:inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  darkMode
                    ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <ShoppingBag className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                Katalog
              </Link>

              <Link
                href="/koperasi/dashboard/keranjang"
                aria-label={`Keranjang Belanja${cartCount > 0 ? `, ${cartCount} item` : ''}`}
                title="Keranjang Belanja"
                className={`relative inline-flex h-10 w-10 items-center justify-center rounded-xl transition ${iconBtnHover}`}
              >
                <ShoppingCart className="h-4 w-4" aria-hidden="true" />
                {cartCount > 0 && (
                  <span className="absolute top-1 right-1 min-w-[16px] h-4 flex items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white leading-none">
                    {cartCount > 99 ? '99+' : cartCount}
                  </span>
                )}
              </Link>

              {/* Popover Notifikasi */}
              <div className="relative" ref={notifContainerRef}>
                <button
                  type="button"
                  onClick={handleToggleNotif}
                  aria-label={`Notifikasi${unreadCount > 0 ? `, ${unreadCount} belum dibaca` : ''}`}
                  aria-expanded={notifOpen}
                  aria-haspopup="dialog"
                  title="Notifikasi"
                  className={`relative inline-flex h-10 w-10 items-center justify-center rounded-xl transition ${iconBtnHover}`}
                >
                  <Bell className="h-4 w-4" aria-hidden="true" />
                  {unreadCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 h-2.5 w-2.5 rounded-full bg-rose-500 ring-2 ring-white dark:ring-slate-900" />
                  )}
                </button>

                {notifOpen && (
                  <div
                    role="dialog"
                    aria-label="Daftar Notifikasi Terbaru"
                    className={`absolute right-0 mt-2 w-[min(21rem,calc(100vw-1.5rem))] rounded-2xl border p-3 shadow-xl z-50 ${
                      darkMode
                        ? 'bg-slate-900 border-slate-700 text-slate-100'
                        : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  >
                    <div
                      className={`flex items-center justify-between pb-2 border-b ${surfaceBorder}`}
                    >
                      <p className="text-xs font-bold">
                        Notifikasi Terbaru {unreadCount > 0 ? `(${unreadCount})` : ''}
                      </p>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          disabled={markingAllRead}
                          onClick={handleMarkAllNotificationsRead}
                          className="text-[11px] font-semibold text-emerald-600 hover:underline disabled:opacity-50"
                        >
                          {markingAllRead ? 'Memproses...' : 'Tandai semua dibaca'}
                        </button>
                      )}
                    </div>

                    <div
                      className={`max-h-72 overflow-y-auto divide-y ${
                        darkMode ? 'divide-slate-800' : 'divide-slate-100'
                      }`}
                    >
                      {(overview?.notifications || []).length === 0 ? (
                        <p className={`py-6 text-center text-xs ${mutedText}`}>
                          Belum ada notifikasi.
                        </p>
                      ) : (
                        overview!.notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => void handleNotificationClick(n)}
                            className={`w-full text-left py-2.5 px-2 rounded-lg text-xs transition ${
                              !n.is_read
                                ? darkMode
                                  ? 'bg-emerald-950/40 hover:bg-emerald-950/70'
                                  : 'bg-emerald-50/60 hover:bg-emerald-50'
                                : darkMode
                                  ? 'hover:bg-slate-800/70'
                                  : 'hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-semibold leading-snug">{n.title}</p>
                              {!n.is_read && (
                                <span
                                  aria-label="Belum dibaca"
                                  className="mt-1 h-2 w-2 rounded-full bg-emerald-500 shrink-0"
                                />
                              )}
                            </div>
                            <p className={`mt-0.5 line-clamp-2 ${mutedText}`}>{n.message}</p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Pengalih Tema Gelap/Terang */}
              <button
                type="button"
                onClick={toggleDarkMode}
                aria-label={darkMode ? 'Aktifkan mode terang' : 'Aktifkan mode gelap'}
                title={darkMode ? 'Mode Terang' : 'Mode Gelap'}
                className={`inline-flex h-10 w-10 items-center justify-center rounded-xl transition ${iconBtnHover}`}
              >
                {darkMode ? (
                  <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
                ) : (
                  <Moon className="h-4 w-4" aria-hidden="true" />
                )}
              </button>

              {/* Dropdown Profil Pengguna */}
              <div className="relative" ref={profileContainerRef}>
                <button
                  type="button"
                  onClick={handleToggleProfileMenu}
                  aria-label="Menu profil pengguna"
                  aria-expanded={profileMenuOpen}
                  aria-haspopup="menu"
                  className={`inline-flex h-10 items-center gap-2 rounded-xl px-1.5 sm:px-2 transition ${iconBtnHover}`}
                >
                  {user.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.avatarUrl}
                      alt={user.fullName}
                      className="h-7 w-7 rounded-full object-cover border border-emerald-500/40"
                    />
                  ) : (
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-[11px] font-bold text-white">
                      {getInitials(user.fullName)}
                    </span>
                  )}
                  <ChevronDown
                    className={`hidden sm:block h-3.5 w-3.5 transition-transform ${
                      profileMenuOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {profileMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Menu Akun Koperasi"
                    className={`absolute right-0 mt-2 w-60 rounded-2xl border p-2 shadow-xl z-50 ${
                      darkMode
                        ? 'bg-slate-900 border-slate-700 text-slate-100'
                        : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  >
                    <div className={`px-3 py-2.5 border-b mb-1 ${surfaceBorder}`}>
                      <p className="text-xs font-bold truncate">{user.fullName}</p>
                      <p className={`text-[11px] truncate ${mutedText}`}>{user.email}</p>
                      <span className="mt-1 inline-block rounded-full bg-emerald-600/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                        {roleLabel}
                      </span>
                    </div>

                    <Link
                      role="menuitem"
                      href="/koperasi/dashboard/profil"
                      onClick={() => setOpenOverlay(null)}
                      className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                        darkMode ? 'hover:bg-slate-800' : 'hover:bg-slate-100'
                      }`}
                    >
                      <User className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      Profil & Kartu Anggota
                    </Link>

                    <Link
                      role="menuitem"
                      href="/koperasi"
                      onClick={() => setOpenOverlay(null)}
                      className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                        darkMode ? 'hover:bg-slate-800' : 'hover:bg-slate-100'
                      }`}
                    >
                      <ShoppingBag className="h-4 w-4 text-emerald-600" aria-hidden="true" />
                      Katalog Publik
                    </Link>

                    <Link
                      role="menuitem"
                      href="/"
                      onClick={() => setOpenOverlay(null)}
                      className={`flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition ${
                        darkMode ? 'hover:bg-slate-800' : 'hover:bg-slate-100'
                      }`}
                    >
                      <Home className="h-4 w-4 text-slate-400" aria-hidden="true" />
                      Website Utama SIMMS
                    </Link>

                    <div className={`my-1 border-t ${surfaceBorder}`} />

                    <button
                      role="menuitem"
                      type="button"
                      onClick={handleRequestLogout}
                      className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-bold text-rose-600 transition ${
                        darkMode ? 'hover:bg-rose-950/60' : 'hover:bg-rose-50'
                      }`}
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      Keluar Koperasi
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* Area Konten Utama */}
          <main className="flex-1 p-4 sm:p-6 min-w-0 max-w-full">{children}</main>

          {/* Global Footer Dashboard (selalu berada di bawah konten, aman dari mobile bottom nav) */}
          <footer
            className={`mt-auto border-t px-4 py-4 sm:px-6 pb-24 lg:pb-5 text-xs ${surfaceBorder} ${
              darkMode ? 'bg-slate-900/60 text-slate-400' : 'bg-white/70 text-slate-500'
            }`}
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-0.5 min-w-0">
                <p className={`font-semibold truncate ${darkMode ? 'text-slate-200' : 'text-slate-700'}`}>
                  © {new Date().getFullYear()} {branding.nama_koperasi}
                </p>
                {branding.jam_operasional && (
                  <p className="inline-flex items-center gap-1.5 text-[11px]">
                    <Clock className="h-3.5 w-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>{branding.jam_operasional}</span>
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-medium">
                <Link href="/koperasi" className="hover:text-emerald-600 transition">
                  Katalog Produk
                </Link>
                <Link href="/koperasi/dashboard/profil" className="hover:text-emerald-600 transition">
                  Kartu Anggota
                </Link>
                <Link href="/" className="hover:text-emerald-600 transition">
                  Beranda SIMMS
                </Link>
              </div>
            </div>
          </footer>

          {/* Mobile Bottom Navigation */}
          <nav
            aria-label="Navigasi Cepat Mobile"
            className={`fixed bottom-0 inset-x-0 z-30 flex items-stretch justify-around border-t lg:hidden pb-[env(safe-area-inset-bottom)] ${
              darkMode
                ? 'bg-slate-900/95 border-slate-800 text-slate-400'
                : 'bg-white/95 border-slate-200 text-slate-600'
            } backdrop-blur`}
          >
            {[
              {
                href: '/koperasi/dashboard',
                label: 'Beranda',
                icon: LayoutDashboard,
                active: isRouteActive(pathname, '/koperasi/dashboard'),
              },
              {
                href: '/koperasi',
                label: 'Katalog',
                icon: ShoppingBag,
                active: false,
              },
              {
                href: '/koperasi/dashboard/keranjang',
                label: 'Keranjang',
                icon: ShoppingCart,
                active: isRouteActive(pathname, '/koperasi/dashboard/keranjang'),
                badge: cartCount,
              },
              {
                href: '/koperasi/dashboard/profil',
                label: 'Profil',
                icon: User,
                active: isRouteActive(pathname, '/koperasi/dashboard/profil'),
              },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={tab.active ? 'page' : undefined}
                  className={`relative flex-1 min-h-[52px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition ${
                    tab.active
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : darkMode
                        ? 'text-slate-400 hover:text-slate-200'
                        : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  {tab.active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 inset-x-4 h-0.5 rounded-full bg-emerald-600"
                    />
                  )}
                  <span className="relative">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {tab.badge && tab.badge > 0 ? (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 flex items-center justify-center rounded-full bg-emerald-600 px-1 text-[9px] font-bold text-white">
                        {tab.badge > 99 ? '99+' : tab.badge}
                      </span>
                    ) : null}
                  </span>
                  <span>{tab.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Toast Notifikasi Global */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-20 right-4 z-[70] max-w-[calc(100vw-2rem)] lg:bottom-6"
          >
            <div
              className={`rounded-xl px-4 py-3 text-xs font-bold shadow-lg flex items-center gap-2.5 ${
                toast.type === 'error' ? 'bg-rose-600 text-white' : 'bg-emerald-600 text-white'
              }`}
            >
              {toast.type === 'error' ? (
                <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="break-words">{toast.msg}</span>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Tutup notifikasi"
                className="ml-1 rounded-lg p-1 hover:bg-white/20 shrink-0"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* Modal Konfirmasi Logout (pengganti window.confirm, anti klik ganda) */}
        {logoutModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-logout-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isLoggingOut) {
                setLogoutModalOpen(false);
              }
            }}
            className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-4"
          >
            <div
              ref={logoutModalRef}
              className={`w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-2xl border p-6 shadow-2xl space-y-4 ${
                darkMode
                  ? 'bg-slate-900 border-slate-700 text-slate-100'
                  : 'bg-white border-slate-200 text-slate-900'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-100 text-rose-600 shrink-0">
                  <LogOut className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 id="koperasi-logout-title" className="text-sm font-bold">
                    Keluar dari Dashboard Koperasi?
                  </h2>
                  <p className={`mt-1 text-xs leading-relaxed ${mutedText}`}>
                    Sesi Koperasi Anda akan diakhiri dengan aman. Anda dapat masuk kembali kapan saja.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={isLoggingOut}
                  onClick={() => setLogoutModalOpen(false)}
                  className={`min-h-[40px] rounded-xl border px-4 py-2 text-xs font-semibold transition ${
                    darkMode
                      ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                      : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={isLoggingOut}
                  aria-busy={isLoggingOut}
                  onClick={() => void executeLogout(false)}
                  className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-60 transition"
                >
                  {isLoggingOut && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {isLoggingOut ? 'Keluar...' : 'Ya, Keluar'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </KoperasiDashboardContext.Provider>
  );
}
