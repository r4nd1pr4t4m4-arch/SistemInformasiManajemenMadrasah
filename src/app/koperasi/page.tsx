'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  CreditCard,
  Heart,
  Loader2,
  LogIn,
  Mail,
  MapPin,
  Menu,
  Package,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Users,
  X,
} from 'lucide-react';
import type { KoperasiProduct } from '@/lib/koperasi/types';
import { addItemToKoperasiCart } from '@/lib/koperasi/cart-storage';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { KoperasiLightboxImage } from '@/components/koperasi/KoperasiLightboxImage';
import { buildProductLightboxSlides } from '@/lib/koperasi/media-utils';

interface PublicData {
  db5Configured: boolean;
  dbError?: boolean;
  config: {
    nama_koperasi: string;
    tagline: string;
    deskripsi: string;
    alamat: string;
    no_wa: string;
    email_koperasi: string;
    jam_operasional: string;
    tahun_berdiri: string;
    logo_url: string;
    stok_kritis_threshold: number;
  };
  sessionUser: { userId?: string; fullName: string; isStaff: boolean } | null;
  stats: { totalAnggota: number; totalProduk: number; tahunBerdiri: string };
  announcements: {
    id: string;
    title: string;
    content: string;
    priority: string;
    created_at: string;
  }[];
  categories: { id: string; name: string; slug: string }[];
  products: KoperasiProduct[];
}

type ActionFeedback = {
  type: 'success' | 'error' | 'auth';
  message: string;
} | null;

type SubmittingAction = null | 'wishlist' | 'installment';

const PRODUCTS_PER_PAGE = 12;

function formatRupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(Number.isFinite(n) ? n : 0);
}

function formatDateSafe(raw: string): string {
  if (!raw) return '';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export default function KoperasiLandingPage() {
  const [data, setData] = useState<PublicData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const [visibleCount, setVisibleCount] = useState(PRODUCTS_PER_PAGE);

  // Modal Detail Produk & Form Pengajuan Cicilan
  const [selectedProduct, setSelectedProduct] = useState<KoperasiProduct | null>(null);
  const [selectedImageIdx, setSelectedImageIdx] = useState(0);
  const [selectedTenorIdx, setSelectedTenorIdx] = useState(0);
  const [installmentFormOpen, setInstallmentFormOpen] = useState(false);
  const [installmentNotes, setInstallmentNotes] = useState('');
  const [actionFeedback, setActionFeedback] = useState<ActionFeedback>(null);
  const [submittingAction, setSubmittingAction] = useState<SubmittingAction>(null);

  // Drawer Navigasi Mobile
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Fallback gambar rusak
  const [brokenLogo, setBrokenLogo] = useState(false);
  const [brokenImageIds, setBrokenImageIds] = useState<Record<string, true>>({});

  const mobileNavRef = useRef<HTMLElement>(null);
  const productModalRef = useRef<HTMLDivElement>(null);
  const requestSeqRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);

  useFocusTrap(mobileNavRef, mobileMenuOpen);
  useFocusTrap(productModalRef, Boolean(selectedProduct));

  const closeProductModal = useCallback((force = false) => {
    if (!force && submittingRef.current) return;
    setSelectedProduct(null);
    setSelectedImageIdx(0);
    setSelectedTenorIdx(0);
    setInstallmentFormOpen(false);
    setInstallmentNotes('');
    setActionFeedback(null);
  }, []);

  const openProductModal = useCallback((p: KoperasiProduct) => {
    setSelectedProduct(p);
    setSelectedImageIdx(0);
    setSelectedTenorIdx(0);
    setInstallmentFormOpen(false);
    setInstallmentNotes('');
    setActionFeedback(null);
  }, []);

  // Body scroll lock terpadu untuk mobile nav drawer & modal detail produk (mencegah konflik lock)
  useEffect(() => {
    if (!mobileMenuOpen && !selectedProduct) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [mobileMenuOpen, selectedProduct]);

  // Auto-close mobile nav drawer saat resize ke desktop (md >= 768px)
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const onViewportChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileMenuOpen(false);
    };
    mq.addEventListener('change', onViewportChange);
    return () => mq.removeEventListener('change', onViewportChange);
  }, [mobileMenuOpen]);

  // Tutup form cicilan / modal produk / mobile drawer dengan tombol Escape
  useEffect(() => {
    if (!selectedProduct && !mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedProduct) {
        if (submittingRef.current) return;
        e.preventDefault();
        if (installmentFormOpen) {
          setInstallmentFormOpen(false);
          setInstallmentNotes('');
        } else {
          closeProductModal();
        }
      } else if (mobileMenuOpen) {
        e.preventDefault();
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selectedProduct, mobileMenuOpen, installmentFormOpen, closeProductModal]);

  const fetchPublicData = useCallback(async () => {
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    const reqId = ++requestSeqRef.current;

    try {
      const res = await fetch('/api/koperasi/public', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (reqId !== requestSeqRef.current) return;

      const payload = await parseJsonSafe<PublicData & { error?: string }>(res);
      if (reqId !== requestSeqRef.current) return;

      if (!res.ok || !payload) {
        setLoadError(payload?.error || 'Gagal memuat katalog Koperasi. Silakan coba lagi.');
        return;
      }

      setData(payload);
      setBrokenLogo(false);
      setLoadError(
        payload.dbError
          ? 'Sebagian data katalog Koperasi sedang tidak dapat dimuat dari server.'
          : null
      );
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (reqId !== requestSeqRef.current) return;
      setLoadError('Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.');
    } finally {
      if (reqId === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const handleRetryLoad = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    void fetchPublicData();
  }, [fetchPublicData]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchPublicData();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      activeAbortRef.current?.abort();
    };
  }, [fetchPublicData]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(searchInput.trim().toLowerCase());
      setVisibleCount(PRODUCTS_PER_PAGE);
    }, 250);
    return () => window.clearTimeout(t);
  }, [searchInput]);

  const handleCategoryChange = (catId: string) => {
    setActiveCategory(catId);
    setVisibleCount(PRODUCTS_PER_PAGE);
  };

  const resetCatalogFilters = () => {
    setSearchInput('');
    setSearch('');
    setActiveCategory('ALL');
    setVisibleCount(PRODUCTS_PER_PAGE);
  };

  const handleSessionExpiredInAction = useCallback((status: number, fallbackMessage: string) => {
    if (status === 401) {
      setData((prev) => (prev ? { ...prev, sessionUser: null } : prev));
      setInstallmentFormOpen(false);
      setInstallmentNotes('');
      setActionFeedback({
        type: 'auth',
        message: 'Sesi login Koperasi Anda telah berakhir. Silakan masuk kembali untuk melanjutkan.',
      });
      return true;
    }
    if (status === 403) {
      setInstallmentFormOpen(false);
      setActionFeedback({
        type: 'error',
        message: fallbackMessage || 'Akun Anda tidak memiliki izin untuk melakukan aksi ini.',
      });
      return true;
    }
    return false;
  }, []);

  const handleAddToCart = (p: KoperasiProduct) => {
    if (!data?.sessionUser?.userId) {
      setActionFeedback({
        type: 'auth',
        message: 'Silakan masuk terlebih dahulu untuk menambahkan produk ke keranjang.',
      });
      return;
    }
    if (p.stock <= 0) {
      setActionFeedback({ type: 'error', message: 'Stok produk sedang habis.' });
      return;
    }
    const res = addItemToKoperasiCart(data.sessionUser.userId, p);
    setActionFeedback({
      type: res.ok ? 'success' : 'error',
      message: res.message,
    });
  };

  const handleToggleWishlist = async (p: KoperasiProduct) => {
    if (!data?.sessionUser?.userId) {
      setActionFeedback({
        type: 'auth',
        message: 'Silakan masuk terlebih dahulu untuk menyimpan produk ke wishlist.',
      });
      return;
    }
    if (submittingRef.current) return;

    submittingRef.current = true;
    setSubmittingAction('wishlist');
    setActionFeedback(null);

    try {
      const res = await fetch('/api/koperasi/wishlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId: p.id }),
      });

      const d = await parseJsonSafe<{ ok?: boolean; wishlisted?: boolean; message?: string; error?: string }>(res);
      if (handleSessionExpiredInAction(res.status, d?.error || '')) return;

      if (!res.ok || !d) {
        setActionFeedback({
          type: 'error',
          message: d?.error || 'Gagal memperbarui wishlist. Silakan coba lagi.',
        });
        return;
      }

      const nextWishlisted = Boolean(d.wishlisted);
      const delta = nextWishlisted === Boolean(p.is_wishlisted) ? 0 : nextWishlisted ? 1 : -1;

      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          products: prev.products.map((item) =>
            item.id === p.id
              ? {
                  ...item,
                  is_wishlisted: nextWishlisted,
                  wishlist_count: Math.max(0, (item.wishlist_count || 0) + delta),
                }
              : item
          ),
        };
      });

      setSelectedProduct((prev) =>
        prev && prev.id === p.id
          ? {
              ...prev,
              is_wishlisted: nextWishlisted,
              wishlist_count: Math.max(0, (prev.wishlist_count || 0) + delta),
            }
          : prev
      );

      setActionFeedback({
        type: 'success',
        message: d.message || (nextWishlisted ? 'Disimpan ke Wishlist.' : 'Dihapus dari Wishlist.'),
      });
    } catch {
      setActionFeedback({
        type: 'error',
        message: 'Gagal terhubung ke server saat memperbarui wishlist.',
      });
    } finally {
      submittingRef.current = false;
      setSubmittingAction(null);
    }
  };

  const handleSubmitInstallment = async (p: KoperasiProduct) => {
    if (!data?.sessionUser?.userId) {
      setActionFeedback({
        type: 'auth',
        message: 'Silakan masuk terlebih dahulu untuk mengajukan cicilan.',
      });
      return;
    }
    if (p.stock <= 0) {
      setActionFeedback({ type: 'error', message: 'Stok produk sedang habis.' });
      return;
    }
    const tenor = p.installment_tenors[selectedTenorIdx];
    if (!tenor || submittingRef.current) return;

    submittingRef.current = true;
    setSubmittingAction('installment');
    setActionFeedback(null);

    try {
      const res = await fetch('/api/koperasi/installments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: p.id,
          tenorMonths: tenor.months,
          notes: installmentNotes.trim().slice(0, 300),
        }),
      });

      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (handleSessionExpiredInAction(res.status, d?.error || '')) return;

      if (!res.ok || !d) {
        setActionFeedback({
          type: 'error',
          message: d?.error || 'Gagal mengajukan cicilan. Silakan coba lagi.',
        });
        return;
      }

      setInstallmentFormOpen(false);
      setInstallmentNotes('');
      setActionFeedback({
        type: 'success',
        message: d.message || 'Pengajuan cicilan berhasil dikirim dan menunggu persetujuan Admin.',
      });
    } catch {
      setActionFeedback({
        type: 'error',
        message: 'Gagal terhubung ke server saat mengajukan cicilan.',
      });
    } finally {
      submittingRef.current = false;
      setSubmittingAction(null);
    }
  };

  const filteredProducts = useMemo(() => {
    const list = data?.products || [];
    return list.filter((p) => {
      if (activeCategory === 'CICILAN' && !p.is_installment_allowed) return false;
      if (
        activeCategory !== 'ALL' &&
        activeCategory !== 'CICILAN' &&
        p.category_id !== activeCategory
      ) {
        return false;
      }
      if (search) {
        const hay = `${p.name} ${p.sku} ${p.category_name || ''} ${p.description}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }, [data, activeCategory, search]);

  const displayedProducts = useMemo(
    () => filteredProducts.slice(0, visibleCount),
    [filteredProducts, visibleCount]
  );

  const cfg = data?.config;
  const waDigits = (cfg?.no_wa || '').replace(/[^0-9]/g, '').replace(/^0/, '62');
  const waHref = waDigits.length >= 8 ? `https://wa.me/${waDigits}` : null;
  const hasActiveFilter = Boolean(search) || activeCategory !== 'ALL';
  const dashboardLabel = data?.sessionUser?.isStaff ? 'Dashboard Staff' : 'Dashboard';

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip flex flex-col bg-slate-50 text-slate-900">
      {/* Navbar */}
      <header className="sticky top-0 z-40 border-b border-slate-200/80 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
              aria-expanded={mobileMenuOpen}
              aria-controls="koperasi-public-mobile-nav"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 md:hidden shrink-0"
            >
              {mobileMenuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
            <Link href="/koperasi" className="flex items-center gap-2.5 min-w-0">
              {cfg?.logo_url && !brokenLogo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={cfg.logo_url}
                  alt={cfg.nama_koperasi}
                  onError={() => setBrokenLogo(true)}
                  className="h-10 w-10 rounded-xl object-cover border border-slate-200 shrink-0"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shrink-0">
                  <Store className="h-5 w-5" aria-hidden="true" />
                </div>
              )}
              <div className="min-w-0">
                <p className="font-bold text-slate-900 leading-tight truncate">
                  {cfg?.nama_koperasi || 'Koperasi Madrasah'}
                </p>
                <p className="text-xs text-slate-500 truncate">Unit Usaha Resmi Madrasah</p>
              </div>
            </Link>
          </div>

          <nav
            aria-label="Navigasi Publik Koperasi"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <a href="#produk" className="hover:text-emerald-600 transition">
              Katalog
            </a>
            <a href="#tentang" className="hover:text-emerald-600 transition">
              Tentang
            </a>
            <a href="#cara-bergabung" className="hover:text-emerald-600 transition">
              Cara Bergabung
            </a>
            <a href="#kontak" className="hover:text-emerald-600 transition">
              Kontak
            </a>
            <Link href="/" className="text-slate-500 hover:text-slate-800 transition">
              Website Utama
            </Link>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {data?.sessionUser ? (
              <Link
                href="/koperasi/dashboard"
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
              >
                <ShoppingBag className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{dashboardLabel}</span>
              </Link>
            ) : (
              <>
                <Link
                  href="/koperasi/login"
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
                >
                  <LogIn className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Masuk</span>
                </Link>
                <Link
                  href="/koperasi/register"
                  className="hidden sm:inline-flex min-h-[42px] items-center rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
                >
                  Daftar Masyarakat
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Mobile Navigation Drawer (< md) */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-50 md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu Navigasi Koperasi"
        >
          <div
            aria-hidden="true"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-slate-900/55 backdrop-blur-[1px]"
          />
          <nav
            ref={mobileNavRef}
            id="koperasi-public-mobile-nav"
            className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-white shadow-2xl border-r border-slate-200 flex flex-col"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-200">
              <p className="font-bold text-sm text-slate-900 truncate">
                {cfg?.nama_koperasi || 'Koperasi Madrasah'}
              </p>
              <button
                type="button"
                data-autofocus="true"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Tutup menu navigasi"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1 text-sm font-semibold text-slate-700">
              {[
                { href: '#produk', label: 'Katalog Produk' },
                { href: '#tentang', label: 'Tentang Koperasi' },
                { href: '#cara-bergabung', label: 'Cara Bergabung' },
                { href: '#kontak', label: 'Kontak & Layanan' },
              ].map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex min-h-[44px] items-center rounded-xl px-3 py-2.5 hover:bg-emerald-50 hover:text-emerald-700 transition"
                >
                  {link.label}
                </a>
              ))}
              <Link
                href="/"
                onClick={() => setMobileMenuOpen(false)}
                className="flex min-h-[44px] items-center rounded-xl px-3 py-2.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition"
              >
                Website Utama SiM-M
              </Link>
            </div>
            <div className="p-3 border-t border-slate-200 space-y-2">
              {data?.sessionUser ? (
                <Link
                  href="/koperasi/dashboard"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  Buka {dashboardLabel}
                </Link>
              ) : (
                <>
                  <Link
                    href="/koperasi/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                  >
                    <LogIn className="h-4 w-4" aria-hidden="true" />
                    Masuk Koperasi
                  </Link>
                  <Link
                    href="/koperasi/register"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-bold text-emerald-700 hover:bg-emerald-100"
                  >
                    Daftar Masyarakat
                  </Link>
                </>
              )}
            </div>
          </nav>
        </div>
      )}

      {/* Hero Section */}
      <section className="bg-gradient-to-br from-emerald-700 via-emerald-800 to-teal-900 text-white">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:py-20">
          <div className="max-w-3xl space-y-5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tracking-wide">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
              Koperasi Digital Terintegrasi SiM-M
            </span>
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-5xl break-words">
              {cfg?.nama_koperasi || 'Koperasi Madrasah'}
            </h1>
            <p className="text-base text-emerald-100 sm:text-lg leading-relaxed">
              {cfg?.tagline ||
                'Belanja Hemat, Menabung Berkah, Sejahtera Bersama Warga Madrasah'}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <a
                href="#produk"
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-emerald-800 shadow-sm hover:bg-emerald-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white transition"
              >
                Lihat Semua Produk
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </a>
              {data?.sessionUser ? (
                <Link
                  href="/koperasi/dashboard"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white transition"
                >
                  Kembali ke {dashboardLabel}
                </Link>
              ) : (
                <Link
                  href="/koperasi/register"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white transition"
                >
                  Daftar Jadi Anggota
                </Link>
              )}
            </div>
          </div>

          {/* 3 Kartu Statistik Live */}
          <div className="mt-10 grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl bg-white/10 p-5 backdrop-blur border border-white/15">
              <div className="flex items-center gap-3">
                <Users className="h-6 w-6 text-emerald-200 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-2xl font-extrabold">{data?.stats.totalAnggota ?? 0}+</p>
                  <p className="text-xs text-emerald-100">Anggota Aktif</p>
                </div>
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-5 backdrop-blur border border-white/15">
              <div className="flex items-center gap-3">
                <Package className="h-6 w-6 text-emerald-200 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-2xl font-extrabold">{data?.stats.totalProduk ?? 0}</p>
                  <p className="text-xs text-emerald-100">Produk Tersedia</p>
                </div>
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-5 backdrop-blur border border-white/15">
              <div className="flex items-center gap-3">
                <ShieldCheck className="h-6 w-6 text-emerald-200 shrink-0" aria-hidden="true" />
                <div>
                  <p className="text-2xl font-extrabold">{data?.stats.tahunBerdiri || '2024'}</p>
                  <p className="text-xs text-emerald-100">Tahun Berdiri</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Banner Error Koneksi / Server */}
      {loadError && (
        <div className="mx-auto w-full max-w-7xl px-4 pt-6 sm:px-6">
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-800 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertCircle className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="break-words">{loadError}</span>
            </div>
            <button
              type="button"
              disabled={loading}
              onClick={handleRetryLoad}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 transition shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Coba Lagi
            </button>
          </div>
        </div>
      )}

      {/* Pengumuman Publik */}
      {data && data.announcements.length > 0 && (
        <section aria-label="Pengumuman Koperasi" className="mx-auto w-full max-w-7xl px-4 pt-8 sm:px-6">
          <div className="grid gap-3 md:grid-cols-3">
            {data.announcements.map((a) => {
              const dateLabel = formatDateSafe(a.created_at);
              return (
                <article
                  key={a.id}
                  className={`rounded-2xl border p-4 ${
                    a.priority === 'MENDESAK'
                      ? 'border-rose-200 bg-rose-50'
                      : a.priority === 'PENTING'
                        ? 'border-amber-200 bg-amber-50'
                        : 'border-emerald-200 bg-emerald-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold uppercase tracking-wide">
                    <span className="inline-flex items-center gap-1.5">
                      <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {a.priority}
                    </span>
                    {dateLabel && (
                      <span className="text-[11px] font-medium normal-case text-slate-500">
                        {dateLabel}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 font-semibold text-slate-900 break-words">{a.title}</p>
                  <p className="mt-1 text-xs text-slate-600 line-clamp-3 leading-relaxed">
                    {a.content}
                  </p>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Katalog Produk */}
      <section id="produk" className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              Katalog Produk Koperasi
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Harga transparan, stok real-time, mendukung tunai, QRIS, transfer bank, saldo simpanan &amp; cicilan 0%.
            </p>
          </div>
          <div className="relative w-full md:w-80">
            <Search
              className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari nama produk atau SKU..."
              aria-label="Cari nama produk atau SKU"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-10 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearch('');
                  setVisibleCount(PRODUCTS_PER_PAGE);
                }}
                aria-label="Bersihkan pencarian produk"
                className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Tab Kategori */}
        <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label="Filter kategori produk">
          <button
            type="button"
            onClick={() => handleCategoryChange('ALL')}
            className={`min-h-[38px] rounded-full px-4 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
              activeCategory === 'ALL'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Semua
          </button>
          <button
            type="button"
            onClick={() => handleCategoryChange('CICILAN')}
            className={`min-h-[38px] rounded-full px-4 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              activeCategory === 'CICILAN'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50'
            }`}
          >
            Bisa Cicil 0%
          </button>
          {(data?.categories || []).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => handleCategoryChange(cat.id)}
              className={`min-h-[38px] rounded-full px-4 py-1.5 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
                activeCategory === cat.id
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {/* Ringkasan Hasil Filter */}
        {!loading && filteredProducts.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              Menampilkan <b className="text-slate-800">{displayedProducts.length}</b> dari{' '}
              <b className="text-slate-800">{filteredProducts.length}</b> produk
            </span>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetCatalogFilters}
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-800"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset Filter
              </button>
            )}
          </div>
        )}

        {/* Grid Produk */}
        {loading ? (
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className="h-72 animate-pulse rounded-2xl bg-slate-200/80" />
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white p-10 sm:p-12 text-center">
            <Package className="mx-auto h-10 w-10 text-slate-300" aria-hidden="true" />
            <p className="mt-3 font-semibold text-slate-800">Belum ada produk yang cocok</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
              {data?.db5Configured === false
                ? 'Database Koperasi (DB-5) belum dihubungkan oleh administrator.'
                : hasActiveFilter
                  ? 'Coba ubah kata kunci pencarian atau pilih kategori lain.'
                  : 'Saat ini belum ada produk aktif yang ditampilkan pada katalog.'}
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetCatalogFilters}
                className="mt-4 inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Tampilkan Semua Produk
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {displayedProducts.map((p) => {
                const threshold = cfg?.stok_kritis_threshold ?? 10;
                const minCicilan =
                  p.is_installment_allowed && p.installment_tenors.length > 0
                    ? Math.min(...p.installment_tenors.map((t) => t.monthly_amount))
                    : null;
                const imageFailed = Boolean(brokenImageIds[p.id]);

                return (
                  <div
                    key={p.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Lihat detail produk ${p.name}, harga ${formatRupiah(p.price)}`}
                    onClick={() => openProductModal(p)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openProductModal(p);
                      }
                    }}
                    className="group cursor-pointer overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs transition hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 flex flex-col text-left"
                  >
                    <div className="relative h-44 bg-slate-100 flex items-center justify-center overflow-hidden">
                      {(() => {
                        const urls =
                          Array.isArray(p.image_urls) && p.image_urls.length > 0
                            ? p.image_urls
                            : p.image_url
                              ? [p.image_url]
                              : [];
                        const slides = buildProductLightboxSlides({
                          name: p.name,
                          categoryName: p.category_name,
                          priceLabel: formatRupiah(p.price),
                          imageUrls: urls,
                        });
                        return urls.length > 0 && !imageFailed ? (
                          <KoperasiLightboxImage
                            src={urls[0]}
                            slides={slides}
                            alt={p.name}
                            title={p.name}
                            zoomTriggerMode="corner-only"
                            photoCount={urls.length}
                            onError={() =>
                              setBrokenImageIds((prev) =>
                                prev[p.id] ? prev : { ...prev, [p.id]: true }
                              )
                            }
                            className="h-full w-full overflow-hidden"
                            imgClassName="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                            fallback={<Package className="h-12 w-12 text-slate-300" aria-hidden="true" />}
                          />
                        ) : (
                          <Package className="h-12 w-12 text-slate-300" aria-hidden="true" />
                        );
                      })()}
                      <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 z-10 flex flex-wrap gap-1.5">
                        {p.stock <= 0 ? (
                          <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-xs">
                            Habis
                          </span>
                        ) : p.stock < threshold ? (
                          <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-xs">
                            Stok menipis ({p.stock})
                          </span>
                        ) : (
                          <span className="rounded-full bg-slate-900/75 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                            Stok: {p.stock}
                          </span>
                        )}
                        {p.is_installment_allowed && (
                          <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-xs">
                            Cicilan 0%
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-4 flex-1 flex flex-col justify-between">
                      <div>
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                          {p.category_name || 'Umum'}
                        </p>
                        <h3 className="mt-1 font-bold text-slate-900 line-clamp-2 leading-snug">
                          {p.name}
                        </h3>
                      </div>
                      <div className="mt-3 pt-3 border-t border-slate-100">
                        <p className="text-lg font-extrabold text-emerald-700">
                          {formatRupiah(p.price)}
                        </p>
                        {minCicilan !== null && (
                          <p className="text-xs text-indigo-600 font-medium mt-0.5">
                            Cicilan mulai {formatRupiah(minCicilan)}/bln
                          </p>
                        )}
                        {(p.wishlist_count || 0) > 0 && (
                          <p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500">
                            <Heart
                              className={`h-3 w-3 ${
                                p.is_wishlisted
                                  ? 'text-rose-600 fill-rose-600'
                                  : 'text-rose-500 fill-rose-500'
                              }`}
                              aria-hidden="true"
                            />
                            {p.wishlist_count} anggota menyimpan
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {visibleCount < filteredProducts.length && (
              <div className="mt-8 flex justify-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + PRODUCTS_PER_PAGE)}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 bg-white px-6 py-2.5 text-sm font-semibold text-slate-700 shadow-2xs hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
                >
                  Tampilkan Lebih Banyak ({filteredProducts.length - visibleCount} tersisa)
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Tentang & Cara Bergabung */}
      <section id="tentang" className="bg-white border-y border-slate-200 py-14">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 grid gap-10 lg:grid-cols-2">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">Tentang Koperasi</h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              {cfg?.deskripsi ||
                'Unit usaha koperasi resmi madrasah yang melayani kebutuhan warga madrasah dan masyarakat umum secara transparan dan modern.'}
            </p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {[
                'Belanja Tunai, QRIS, Transfer & Potong Saldo',
                'Program Cicilan Ringan 0% Tanpa Denda',
                'Simpanan Sukarela Tersinkron dengan Tabungan',
                'Poin Loyalitas 6 Level & Voucher Promo',
              ].map((item) => (
                <div key={item} className="flex items-start gap-2 text-sm text-slate-700">
                  <CheckCircle2
                    className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{item}</span>
                </div>
              ))}
            </div>
          </div>

          <div id="cara-bergabung" className="rounded-2xl bg-slate-50 p-6 border border-slate-200">
            <h3 className="text-lg font-bold text-slate-900">Cara Bergabung</h3>
            <ol className="mt-4 space-y-3 text-sm text-slate-700">
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
                  1
                </span>
                <span>
                  <b>Warga Madrasah (Siswa/Guru/Wali)</b> cukup masuk menggunakan akun SiM-M Anda di halaman Login Koperasi atau via pintasan Portal Utama.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
                  2
                </span>
                <span>
                  <b>Masyarakat Umum</b> mendaftar melalui halaman Daftar Masyarakat dengan verifikasi OTP email.
                </span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
                  3
                </span>
                <span>
                  Setelah disetujui Admin Koperasi, Anda langsung dapat berbelanja, menabung, dan mengumpulkan poin loyalitas.
                </span>
              </li>
            </ol>
          </div>
        </div>
      </section>

      {/* Kontak & Footer */}
      <footer id="kontak" className="mt-auto bg-slate-900 text-slate-300 py-12">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 grid gap-8 md:grid-cols-3">
          <div>
            <p className="text-lg font-bold text-white">
              {cfg?.nama_koperasi || 'Koperasi Madrasah'}
            </p>
            <p className="mt-2 text-xs text-slate-400 leading-relaxed">{cfg?.tagline}</p>
          </div>
          <div className="space-y-2 text-xs">
            <p className="font-semibold text-white">Kontak &amp; Jam Layanan</p>
            {cfg?.alamat && (
              <p className="flex items-start gap-2">
                <MapPin className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="break-words">{cfg.alamat}</span>
              </p>
            )}
            {cfg?.jam_operasional && (
              <p className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{cfg.jam_operasional}</span>
              </p>
            )}
            {cfg?.no_wa && (
              <p className="flex items-center gap-2">
                <Phone className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                {waHref ? (
                  <a
                    href={waHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-white underline"
                  >
                    {cfg.no_wa}
                  </a>
                ) : (
                  <span>{cfg.no_wa}</span>
                )}
              </p>
            )}
            {cfg?.email_koperasi && (
              <p className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span className="break-all">{cfg.email_koperasi}</span>
              </p>
            )}
          </div>
          <div className="flex flex-col justify-between items-start md:items-end gap-3">
            <div className="flex flex-wrap gap-2">
              {data?.sessionUser ? (
                <Link
                  href="/koperasi/dashboard"
                  className="inline-flex min-h-[42px] items-center rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                >
                  Buka {dashboardLabel}
                </Link>
              ) : (
                <Link
                  href="/koperasi/login"
                  className="inline-flex min-h-[42px] items-center rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                >
                  Masuk Koperasi
                </Link>
              )}
              <Link
                href="/"
                className="inline-flex min-h-[42px] items-center rounded-xl border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition"
              >
                Beranda SiM-M
              </Link>
            </div>
            <p className="text-[11px] text-slate-500">
              © {new Date().getFullYear()} {cfg?.nama_koperasi || 'Koperasi Madrasah'}. Terintegrasi dengan SiM-M.
            </p>
          </div>
        </div>
      </footer>

      {/* Modal Detail Produk */}
      {selectedProduct && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-product-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeProductModal();
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-[1px] p-3 sm:p-4"
        >
          <div
            ref={productModalRef}
            className="flex flex-col w-full max-w-2xl max-h-[90dvh] overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200"
          >
            {/* Header Gambar + Strip Thumbnail (Tetap di atas) */}
            {(() => {
              const detailUrls =
                Array.isArray(selectedProduct.image_urls) && selectedProduct.image_urls.length > 0
                  ? selectedProduct.image_urls
                  : selectedProduct.image_url
                    ? [selectedProduct.image_url]
                    : [];
              const safeImgIdx = Math.min(
                Math.max(0, selectedImageIdx),
                Math.max(0, detailUrls.length - 1)
              );
              const activeUrl = detailUrls[safeImgIdx] || '';
              const detailSlides = buildProductLightboxSlides({
                name: selectedProduct.name,
                categoryName: selectedProduct.category_name,
                priceLabel: formatRupiah(selectedProduct.price),
                imageUrls: detailUrls,
              });

              return (
                <div className="shrink-0 bg-slate-100">
                  <div className="relative h-48 sm:h-56 flex items-center justify-center overflow-hidden">
                    {activeUrl && !brokenImageIds[selectedProduct.id] ? (
                      <KoperasiLightboxImage
                        src={activeUrl}
                        slides={detailSlides}
                        initialIndex={safeImgIdx}
                        alt={selectedProduct.name}
                        title={selectedProduct.name}
                        photoCount={0}
                        loading="eager"
                        onError={() =>
                          setBrokenImageIds((prev) =>
                            prev[selectedProduct.id] ? prev : { ...prev, [selectedProduct.id]: true }
                          )
                        }
                        className="h-full w-full overflow-hidden"
                        imgClassName="h-full w-full object-cover"
                        fallback={<Package className="h-16 w-16 text-slate-300" aria-hidden="true" />}
                      />
                    ) : (
                      <Package className="h-16 w-16 text-slate-300" aria-hidden="true" />
                    )}
                    <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap gap-1.5">
                      {selectedProduct.stock <= 0 ? (
                        <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-bold text-white shadow">
                          Stok Habis
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-900/75 px-2.5 py-0.5 text-xs font-semibold text-white">
                          Stok tersedia: {selectedProduct.stock}
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      data-autofocus="true"
                      disabled={submittingAction !== null}
                      onClick={() => closeProductModal()}
                      aria-label="Tutup detail produk"
                      className="absolute top-3 right-3 z-10 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/95 text-slate-700 shadow hover:bg-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
                    >
                      <X className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </div>

                  {/* Strip Thumbnail Multi-Foto Produk */}
                  {detailUrls.length > 1 && (
                    <div className="flex items-center gap-2 overflow-x-auto border-t border-slate-200 bg-white px-4 py-2">
                      {detailUrls.map((thumbUrl, idx) => (
                        <button
                          key={`${thumbUrl}-${idx}`}
                          type="button"
                          onClick={() => setSelectedImageIdx(idx)}
                          aria-label={`Pilih foto produk ke-${idx + 1}`}
                          aria-current={idx === safeImgIdx ? 'true' : undefined}
                          className={`relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                            idx === safeImgIdx
                              ? 'border-emerald-600 ring-2 ring-emerald-200'
                              : 'border-slate-200 opacity-75 hover:opacity-100'
                          }`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={thumbUrl}
                            alt={`${selectedProduct.name} thumbnail ${idx + 1}`}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Konten Scrollable */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                  {selectedProduct.category_name || 'Umum'} • SKU: {selectedProduct.sku}
                </p>
                <h3
                  id="koperasi-product-modal-title"
                  className="text-lg sm:text-xl font-bold text-slate-900 mt-1 break-words"
                >
                  {selectedProduct.name}
                </h3>
                <p className="text-2xl font-extrabold text-emerald-700 mt-2">
                  {formatRupiah(selectedProduct.price)}
                </p>
              </div>

              {selectedProduct.description && (
                <p className="text-sm text-slate-600 whitespace-pre-line leading-relaxed break-words">
                  {selectedProduct.description}
                </p>
              )}

              {selectedProduct.is_installment_allowed &&
                selectedProduct.installment_tenors.length > 0 && (
                  <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 p-4 space-y-2.5">
                    <p className="text-xs font-bold text-indigo-800 flex items-center gap-1.5">
                      <CreditCard className="h-4 w-4 shrink-0" aria-hidden="true" />
                      Pilihan Tenor Cicilan 0%
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {selectedProduct.installment_tenors.map((t, idx) => (
                        <button
                          key={t.months}
                          type="button"
                          disabled={submittingAction !== null}
                          onClick={() => setSelectedTenorIdx(idx)}
                          className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                            selectedTenorIdx === idx
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                              : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50'
                          }`}
                        >
                          {t.months} Bulan • {formatRupiah(t.monthly_amount)}/bln
                        </button>
                      ))}
                    </div>
                  </div>
                )}

              {/* Form Konfirmasi Pengajuan Cicilan Inline (pengganti window.prompt) */}
              {installmentFormOpen &&
                selectedProduct.is_installment_allowed &&
                selectedProduct.installment_tenors[selectedTenorIdx] && (
                  <div className="rounded-xl border border-indigo-200 bg-white p-4 shadow-2xs space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-bold text-slate-900">
                          Konfirmasi Pengajuan Cicilan 0%
                        </p>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Tenor{' '}
                          <b>{selectedProduct.installment_tenors[selectedTenorIdx].months} bulan</b>{' '}
                          ({formatRupiah(selectedProduct.installment_tenors[selectedTenorIdx].monthly_amount)}
                          /bulan) untuk <b>{selectedProduct.name}</b>.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={submittingAction !== null}
                        onClick={() => {
                          setInstallmentFormOpen(false);
                          setInstallmentNotes('');
                        }}
                        aria-label="Tutup form cicilan"
                        className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                    <div>
                      <label
                        htmlFor="koperasi-installment-notes"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Catatan Tambahan (Opsional)
                      </label>
                      <textarea
                        id="koperasi-installment-notes"
                        rows={2}
                        maxLength={300}
                        disabled={submittingAction !== null}
                        value={installmentNotes}
                        onChange={(e) => setInstallmentNotes(e.target.value)}
                        placeholder="Contoh: Pengambilan barang di ruang koperasi hari Senin..."
                        className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:opacity-60"
                      />
                    </div>
                    <div className="flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        disabled={submittingAction !== null}
                        onClick={() => {
                          setInstallmentFormOpen(false);
                          setInstallmentNotes('');
                        }}
                        className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={submittingAction !== null}
                        onClick={() => void handleSubmitInstallment(selectedProduct)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50 transition"
                      >
                        {submittingAction === 'installment' && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        )}
                        {submittingAction === 'installment'
                          ? 'Mengirim Pengajuan...'
                          : 'Kirim Pengajuan Cicilan'}
                      </button>
                    </div>
                  </div>
                )}

              {/* Feedback Aksi (Sukses / Error / Sesi Berakhir) */}
              {actionFeedback && (
                <div
                  role={actionFeedback.type === 'success' ? 'status' : 'alert'}
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
                    actionFeedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : actionFeedback.type === 'auth'
                        ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {actionFeedback.type === 'success' ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                    <span className="break-words">{actionFeedback.message}</span>
                  </span>
                  {actionFeedback.type === 'auth' && (
                    <Link
                      href="/koperasi/login"
                      className="rounded-lg bg-amber-600 px-3 py-1 text-[11px] font-bold text-white hover:bg-amber-700 shrink-0"
                    >
                      Masuk Kembali
                    </Link>
                  )}
                </div>
              )}
            </div>

            {/* Footer Aksi Modal (Tetap di bawah) */}
            <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 sm:px-6 border-t border-slate-100 bg-slate-50/70 shrink-0">
              {data?.sessionUser ? (
                <>
                  <button
                    type="button"
                    disabled={submittingAction !== null}
                    onClick={() => void handleToggleWishlist(selectedProduct)}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-bold transition disabled:opacity-50 ${
                      selectedProduct.is_wishlisted
                        ? 'border-rose-300 bg-rose-600 text-white hover:bg-rose-700'
                        : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                    }`}
                  >
                    {submittingAction === 'wishlist' ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Heart
                        className={`h-4 w-4 ${selectedProduct.is_wishlisted ? 'fill-white' : ''}`}
                        aria-hidden="true"
                      />
                    )}
                    <span>{selectedProduct.is_wishlisted ? 'Di Wishlist' : 'Wishlist'}</span>
                  </button>
                  {selectedProduct.is_installment_allowed &&
                    selectedProduct.installment_tenors.length > 0 && (
                      <button
                        type="button"
                        disabled={selectedProduct.stock <= 0 || submittingAction !== null}
                        onClick={() => {
                          setActionFeedback(null);
                          setInstallmentFormOpen((prev) => !prev);
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50 transition"
                      >
                        <CreditCard className="h-4 w-4" aria-hidden="true" />
                        <span>Ajukan Cicilan</span>
                      </button>
                    )}
                  <button
                    type="button"
                    disabled={selectedProduct.stock <= 0 || submittingAction !== null}
                    onClick={() => handleAddToCart(selectedProduct)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50 transition"
                  >
                    <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                    <span>+ Keranjang</span>
                  </button>
                  <Link
                    href="/koperasi/dashboard"
                    className="inline-flex min-h-[44px] items-center rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 transition"
                  >
                    Buka {dashboardLabel}
                  </Link>
                </>
              ) : (
                <Link
                  href="/koperasi/login"
                  className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 transition"
                >
                  <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                  <span>Masuk untuk Belanja / Cicil</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
