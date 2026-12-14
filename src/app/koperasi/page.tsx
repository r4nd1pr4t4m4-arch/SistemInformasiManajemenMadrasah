'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  CreditCard,
  Heart,
  LogIn,
  Mail,
  MapPin,
  Menu,
  Package,
  Phone,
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

interface PublicData {
  db5Configured: boolean;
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

function formatRupiah(n: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(n || 0);
}

export default function KoperasiLandingPage() {
  const [data, setData] = useState<PublicData | null>(null);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('ALL');
  const [selectedProduct, setSelectedProduct] = useState<KoperasiProduct | null>(null);
  const [selectedTenorIdx, setSelectedTenorIdx] = useState(0);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Kunci scroll body saat mobile nav drawer terbuka & auto-close saat resize ke desktop (md >= 768px)
  useEffect(() => {
    if (!mobileMenuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const mq = window.matchMedia('(min-width: 768px)');
    const onViewportChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileMenuOpen(false);
    };
    mq.addEventListener('change', onViewportChange);

    return () => {
      document.body.style.overflow = prevOverflow;
      mq.removeEventListener('change', onViewportChange);
    };
  }, [mobileMenuOpen]);

  // Tutup modal produk atau mobile drawer dengan tombol Escape
  useEffect(() => {
    if (!selectedProduct && !mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedProduct) {
        setSelectedProduct(null);
      } else if (mobileMenuOpen) {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [selectedProduct, mobileMenuOpen]);

  const handleAddToCart = (p: KoperasiProduct) => {
    if (!data?.sessionUser?.userId) return;
    const res = addItemToKoperasiCart(data.sessionUser.userId, p);
    setActionMsg(res.message);
  };

  const handleToggleWishlist = async (p: KoperasiProduct) => {
    const res = await fetch('/api/koperasi/wishlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: p.id }),
    });
    const d = await res.json();
    if (res.ok) setActionMsg(d.message);
  };

  const handleApplyInstallment = async (p: KoperasiProduct) => {
    const tenor = p.installment_tenors[selectedTenorIdx];
    if (!tenor) return;
    const notes = prompt(`Ajukan cicilan ${tenor.months} bulan (${formatRupiah(tenor.monthly_amount)}/bln) untuk ${p.name}. Catatan opsional:`);
    if (notes === null) return;
    const res = await fetch('/api/koperasi/installments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId: p.id, tenorMonths: tenor.months, notes }),
    });
    const d = await res.json();
    setActionMsg(res.ok ? d.message : d.error || 'Gagal mengajukan cicilan.');
  };

  useEffect(() => {
    fetch('/api/koperasi/public', { cache: 'no-store' })
      .then((r) => r.json())
      .then((res) => setData(res))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim().toLowerCase()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const filteredProducts = useMemo(() => {
    const list = data?.products || [];
    return list.filter((p) => {
      if (activeCategory === 'CICILAN' && !p.is_installment_allowed) return false;
      if (activeCategory !== 'ALL' && activeCategory !== 'CICILAN' && p.category_id !== activeCategory) {
        return false;
      }
      if (search) {
        const hay = `${p.name} ${p.sku} ${p.category_name || ''} ${p.description}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }, [data, activeCategory, search]);

  const cfg = data?.config;
  const waHref = cfg?.no_wa
    ? `https://wa.me/${cfg.no_wa.replace(/[^0-9]/g, '').replace(/^0/, '62')}`
    : '#kontak';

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
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 md:hidden shrink-0"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
            <Link href="/koperasi" className="flex items-center gap-2.5 min-w-0">
              {cfg?.logo_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={cfg.logo_url}
                  alt={cfg.nama_koperasi}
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

          <nav aria-label="Navigasi Publik Koperasi" className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#produk" className="hover:text-emerald-600 transition">Katalog</a>
            <a href="#tentang" className="hover:text-emerald-600 transition">Tentang</a>
            <a href="#cara-bergabung" className="hover:text-emerald-600 transition">Cara Bergabung</a>
            <a href="#kontak" className="hover:text-emerald-600 transition">Kontak</a>
            <Link href="/" className="text-slate-500 hover:text-slate-800 transition">
              Website Utama
            </Link>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {data?.sessionUser ? (
              <Link
                href="/koperasi/dashboard"
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-emerald-600 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-700 transition"
              >
                <ShoppingBag className="h-4 w-4" aria-hidden="true" />
                Dashboard
              </Link>
            ) : (
              <>
                <Link
                  href="/koperasi/login"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-emerald-700 transition"
                >
                  <LogIn className="h-4 w-4" aria-hidden="true" />
                  Masuk
                </Link>
                <Link
                  href="/koperasi/register"
                  className="hidden sm:inline-flex min-h-[40px] items-center rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-700 hover:bg-emerald-100 transition"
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
            id="koperasi-public-mobile-nav"
            className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-white shadow-2xl border-r border-slate-200 flex flex-col"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-200">
              <p className="font-bold text-sm text-slate-900 truncate">
                {cfg?.nama_koperasi || 'Koperasi Madrasah'}
              </p>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Tutup menu navigasi"
                className="inline-flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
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
                Website Utama SIMMS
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
                  Buka Dashboard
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
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 lg:py-20">
          <div className="max-w-3xl space-y-5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold tracking-wide">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              Koperasi Digital Terintegrasi SIMMS
            </span>
            <h1 className="text-3xl font-extrabold tracking-tight sm:text-5xl">
              {cfg?.nama_koperasi || 'Koperasi Madrasah'}
            </h1>
            <p className="text-base text-emerald-100 sm:text-lg">
              {cfg?.tagline || 'Belanja Hemat, Menabung Berkah, Sejahtera Bersama Warga Madrasah'}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <a
                href="#produk"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-sm font-bold text-emerald-800 shadow-sm hover:bg-emerald-50"
              >
                Lihat Semua Produk
                <ArrowRight className="h-4 w-4" />
              </a>
              {data?.sessionUser ? (
                <Link
                  href="/koperasi/dashboard"
                  className="inline-flex items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/20"
                >
                  Kembali ke Dashboard
                </Link>
              ) : (
                <Link
                  href="/koperasi/register"
                  className="inline-flex items-center gap-2 rounded-xl border border-white/30 bg-white/10 px-5 py-3 text-sm font-semibold text-white hover:bg-white/20"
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
                <Users className="h-6 w-6 text-emerald-200" />
                <div>
                  <p className="text-2xl font-extrabold">{data?.stats.totalAnggota ?? 0}+</p>
                  <p className="text-xs text-emerald-100">Anggota Aktif</p>
                </div>
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-5 backdrop-blur border border-white/15">
              <div className="flex items-center gap-3">
                <Package className="h-6 w-6 text-emerald-200" />
                <div>
                  <p className="text-2xl font-extrabold">{data?.stats.totalProduk ?? 0}</p>
                  <p className="text-xs text-emerald-100">Produk Tersedia</p>
                </div>
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 p-5 backdrop-blur border border-white/15">
              <div className="flex items-center gap-3">
                <ShieldCheck className="h-6 w-6 text-emerald-200" />
                <div>
                  <p className="text-2xl font-extrabold">{data?.stats.tahunBerdiri || '2024'}</p>
                  <p className="text-xs text-emerald-100">Tahun Berdiri</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Pengumuman Publik */}
      {data && data.announcements.length > 0 && (
        <section className="mx-auto max-w-7xl px-4 pt-8 sm:px-6">
          <div className="grid gap-3 md:grid-cols-3">
            {data.announcements.map((a) => (
              <div
                key={a.id}
                className={`rounded-xl border p-4 ${
                  a.priority === 'MENDESAK'
                    ? 'border-rose-200 bg-rose-50'
                    : a.priority === 'PENTING'
                      ? 'border-amber-200 bg-amber-50'
                      : 'border-emerald-200 bg-emerald-50/70'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
                  <Bell className="h-3.5 w-3.5" />
                  <span>{a.priority}</span>
                </div>
                <p className="mt-1 font-semibold text-slate-900">{a.title}</p>
                <p className="mt-1 text-xs text-slate-600 line-clamp-3">{a.content}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Katalog Produk */}
      <section id="produk" className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">Katalog Produk Koperasi</h2>
            <p className="text-sm text-slate-600 mt-1">
              Harga transparan, stok real-time, mendukung tunai, QRIS, transfer bank, saldo simpanan & cicilan 0%.
            </p>
          </div>
          <div className="relative w-full md:w-80">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Cari nama produk atau SKU..."
              className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2.5 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Tab Kategori */}
        <div className="mt-5 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveCategory('ALL')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              activeCategory === 'ALL'
                ? 'bg-emerald-600 text-white'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            Semua
          </button>
          <button
            type="button"
            onClick={() => setActiveCategory('CICILAN')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              activeCategory === 'CICILAN'
                ? 'bg-indigo-600 text-white'
                : 'bg-white text-indigo-700 border border-indigo-200 hover:bg-indigo-50'
            }`}
          >
            Bisa Cicil 0%
          </button>
          {(data?.categories || []).map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategory(cat.id)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                activeCategory === cat.id
                  ? 'bg-emerald-600 text-white'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        {/* Grid Produk */}
        {loading ? (
          <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-72 animate-pulse rounded-2xl bg-slate-200" />
            ))}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="mt-8 rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
            <Package className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 font-semibold text-slate-700">Belum ada produk yang cocok</p>
            <p className="text-xs text-slate-500 mt-1">
              {data?.db5Configured === false
                ? 'Database Koperasi (DB-5) belum dihubungkan oleh administrator.'
                : 'Coba ubah kata kunci atau pilih kategori lain.'}
            </p>
            {(search || activeCategory !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setActiveCategory('ALL');
                }}
                className="mt-4 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Tampilkan Semua Produk
              </button>
            )}
          </div>
        ) : (
          <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {filteredProducts.map((p) => {
              const threshold = cfg?.stok_kritis_threshold ?? 10;
              const minCicilan =
                p.is_installment_allowed && p.installment_tenors.length > 0
                  ? Math.min(...p.installment_tenors.map((t) => t.monthly_amount))
                  : null;
              return (
                <div
                  key={p.id}
                  onClick={() => {
                    setSelectedProduct(p);
                    setSelectedTenorIdx(0);
                    setActionMsg(null);
                  }}
                  className="group cursor-pointer overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md flex flex-col"
                >
                  <div className="relative h-44 bg-slate-100 flex items-center justify-center overflow-hidden">
                    {p.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={p.image_url}
                        alt={p.name}
                        className="h-full w-full object-cover transition group-hover:scale-105"
                      />
                    ) : (
                      <Package className="h-12 w-12 text-slate-300" />
                    )}
                    <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
                      {p.stock <= 0 ? (
                        <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                          Habis
                        </span>
                      ) : p.stock < threshold ? (
                        <span className="rounded-full bg-amber-500 px-2.5 py-0.5 text-[11px] font-bold text-white">
                          Stok menipis ({p.stock})
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-900/70 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                          Stok: {p.stock}
                        </span>
                      )}
                      {p.is_installment_allowed && (
                        <span className="rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-bold text-white">
                          Cicilan
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="p-4 flex-1 flex flex-col justify-between">
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-wide text-emerald-700">
                        {p.category_name || 'Umum'}
                      </p>
                      <h3 className="mt-1 font-bold text-slate-900 line-clamp-2">{p.name}</h3>
                    </div>
                    <div className="mt-3 pt-3 border-t border-slate-100">
                      <p className="text-lg font-extrabold text-emerald-700">{formatRupiah(p.price)}</p>
                      {minCicilan && (
                        <p className="text-xs text-indigo-600 font-medium mt-0.5">
                          Cicilan mulai {formatRupiah(minCicilan)}/bln
                        </p>
                      )}
                      {(p.wishlist_count || 0) > 0 && (
                        <p className="mt-1.5 flex items-center gap-1 text-[11px] text-slate-500">
                          <Heart className="h-3 w-3 text-rose-500 fill-rose-500" />
                          {p.wishlist_count} anggota menyimpan
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Tentang & Cara Bergabung */}
      <section id="tentang" className="bg-white border-y border-slate-200 py-14">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 grid gap-10 lg:grid-cols-2">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">Tentang Koperasi</h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">{cfg?.deskripsi}</p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {[
                'Belanja Tunai, QRIS, Transfer & Potong Saldo',
                'Program Cicilan Ringan 0% Tanpa Denda',
                'Simpanan Sukarela Tersinkron dengan Tabungan',
                'Poin Loyalitas 6 Level & Voucher Promo',
              ].map((item) => (
                <div key={item} className="flex items-start gap-2 text-sm text-slate-700">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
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
                  <b>Warga Madrasah (Siswa/Guru/Wali)</b> cukup masuk menggunakan akun SIMMS Anda di halaman Login Koperasi atau via pintasan Portal Utama.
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
            <p className="text-lg font-bold text-white">{cfg?.nama_koperasi || 'Koperasi Madrasah'}</p>
            <p className="mt-2 text-xs text-slate-400">{cfg?.tagline}</p>
          </div>
          <div className="space-y-2 text-xs">
            <p className="font-semibold text-white">Kontak & Jam Layanan</p>
            {cfg?.alamat && (
              <p className="flex items-start gap-2">
                <MapPin className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{cfg.alamat}</span>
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
                <a href={waHref} target="_blank" rel="noreferrer" className="hover:text-white underline">
                  {cfg.no_wa}
                </a>
              </p>
            )}
            {cfg?.email_koperasi && (
              <p className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <span>{cfg.email_koperasi}</span>
              </p>
            )}
          </div>
          <div className="flex flex-col justify-between items-start md:items-end gap-3">
            <div className="flex flex-wrap gap-2">
              {data?.sessionUser ? (
                <Link
                  href="/koperasi/dashboard"
                  className="inline-flex min-h-[40px] items-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                >
                  Buka Dashboard
                </Link>
              ) : (
                <Link
                  href="/koperasi/login"
                  className="inline-flex min-h-[40px] items-center rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                >
                  Masuk Koperasi
                </Link>
              )}
              <Link
                href="/"
                className="inline-flex min-h-[40px] items-center rounded-lg border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 transition"
              >
                Beranda SIMMS
              </Link>
            </div>
            <p className="text-[11px] text-slate-500">
              © {new Date().getFullYear()} {cfg?.nama_koperasi || 'Koperasi Madrasah'}. Terintegrasi dengan SIMMS.
            </p>
          </div>
        </div>
      </footer>

      {/* Modal Detail Produk */}
      {selectedProduct && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Detail produk ${selectedProduct.name}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedProduct(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
        >
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="relative h-56 bg-slate-100 flex items-center justify-center">
              {selectedProduct.image_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={selectedProduct.image_url}
                  alt={selectedProduct.name}
                  className="h-full w-full object-cover"
                />
              ) : (
                <Package className="h-16 w-16 text-slate-300" aria-hidden="true" />
              )}
              <button
                type="button"
                onClick={() => setSelectedProduct(null)}
                aria-label="Tutup detail produk"
                className="absolute top-3 right-3 inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/90 text-slate-700 shadow hover:bg-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase text-emerald-700">
                  {selectedProduct.category_name || 'Umum'} • SKU: {selectedProduct.sku}
                </p>
                <h3 className="text-xl font-bold text-slate-900 mt-1">{selectedProduct.name}</h3>
                <p className="text-2xl font-extrabold text-emerald-700 mt-2">
                  {formatRupiah(selectedProduct.price)}
                </p>
              </div>
              {selectedProduct.description && (
                <p className="text-sm text-slate-600 whitespace-pre-line">
                  {selectedProduct.description}
                </p>
              )}
              {selectedProduct.is_installment_allowed && selectedProduct.installment_tenors.length > 0 && (
                <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 p-4 space-y-2">
                  <p className="text-xs font-bold text-indigo-800 flex items-center gap-1.5">
                    <CreditCard className="h-4 w-4" /> Pilihan Tenor Cicilan 0%
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {selectedProduct.installment_tenors.map((t, idx) => (
                      <button
                        key={t.months}
                        type="button"
                        onClick={() => setSelectedTenorIdx(idx)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold border ${
                          selectedTenorIdx === idx
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-indigo-700 border-indigo-200'
                        }`}
                      >
                        {t.months} Bulan • {formatRupiah(t.monthly_amount)}/bln
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {actionMsg && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-800">
                  {actionMsg}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slate-100">
                {data?.sessionUser ? (
                  <>
                    <button
                      type="button"
                      onClick={() => handleToggleWishlist(selectedProduct)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100"
                    >
                      <Heart className="h-4 w-4" />
                      Wishlist
                    </button>
                    {selectedProduct.is_installment_allowed && selectedProduct.installment_tenors.length > 0 && (
                      <button
                        type="button"
                        disabled={selectedProduct.stock <= 0}
                        onClick={() => handleApplyInstallment(selectedProduct)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        <CreditCard className="h-4 w-4" />
                        Ajukan Cicilan
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={selectedProduct.stock <= 0}
                      onClick={() => handleAddToCart(selectedProduct)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      <ShoppingBag className="h-4 w-4" />
                      + Keranjang
                    </button>
                    <Link
                      href="/koperasi/dashboard"
                      className="inline-flex items-center rounded-xl border border-slate-300 px-3.5 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                    >
                      Buka Dashboard
                    </Link>
                  </>
                ) : (
                  <Link
                    href="/koperasi/login"
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    <ShoppingBag className="h-4 w-4" />
                    Masuk untuk Belanja / Cicil
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
