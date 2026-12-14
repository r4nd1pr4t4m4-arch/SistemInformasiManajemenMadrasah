'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Heart,
  Loader2,
  Package,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import type { KoperasiProduct } from '@/lib/koperasi/types';
import { addItemToKoperasiCart } from '@/lib/koperasi/cart-storage';
import { KoperasiLightboxImage } from '@/components/koperasi/KoperasiLightboxImage';
import { buildProductLightboxSlides } from '@/lib/koperasi/media-utils';

function fmtRp(n: number): string {
  return `Rp ${Number(Number.isFinite(n) ? n : 0).toLocaleString('id-ID')}`;
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function MemberWishlistSection({
  userId,
  onCartChanged,
  onWishlistChanged,
  onToast,
}: {
  userId: string;
  onCartChanged: () => void;
  onWishlistChanged?: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [items, setItems] = useState<KoperasiProduct[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [removingIds, setRemovingIds] = useState<Record<string, true>>({});
  const [brokenImages, setBrokenImages] = useState<Record<string, true>>({});

  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const removingSetRef = useRef<Set<string>>(new Set());

  const handleAuthExpired = useCallback(
    (status: number): boolean => {
      if (status === 401 || status === 403) {
        onToast('Sesi Koperasi Anda telah berakhir. Silakan masuk kembali.', 'error');
        router.replace('/koperasi/login?expired=1');
        return true;
      }
      return false;
    },
    [onToast, router]
  );

  const fetchWishlist = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++loadSeqRef.current;

    try {
      const res = await fetch('/api/koperasi/wishlist', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (reqId !== loadSeqRef.current) return;
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ items?: KoperasiProduct[]; error?: string }>(res);
      if (reqId !== loadSeqRef.current) return;

      if (!res.ok || !data) {
        setLoadError(data?.error || 'Gagal memuat daftar wishlist.');
        return;
      }

      setItems(Array.isArray(data.items) ? data.items : []);
      setLoadError(null);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (reqId !== loadSeqRef.current) return;
      setLoadError('Gagal terhubung ke server saat memuat wishlist.');
    } finally {
      if (reqId === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [handleAuthExpired]);

  const handleRefresh = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    void fetchWishlist();
  }, [fetchWishlist]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchWishlist();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [fetchWishlist]);

  const removeWish = async (productId: string) => {
    // Guard anti double-click agar toggle POST tidak menghapus lalu menambahkan kembali
    if (removingSetRef.current.has(productId)) return;
    removingSetRef.current.add(productId);
    setRemovingIds((prev) => ({ ...prev, [productId]: true }));

    try {
      const res = await fetch('/api/koperasi/wishlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId }),
      });
      if (handleAuthExpired(res.status)) return;

      const data = await parseJsonSafe<{ ok?: boolean; message?: string; error?: string }>(res);
      if (!res.ok || !data) {
        onToast(data?.error || 'Gagal menghapus produk dari Wishlist.', 'error');
        return;
      }

      setItems((prev) => prev.filter((item) => item.id !== productId));
      onToast(data.message || 'Dihapus dari Wishlist.', 'success');
      onWishlistChanged?.();
    } catch {
      onToast('Gagal terhubung ke server saat menghapus dari Wishlist.', 'error');
    } finally {
      removingSetRef.current.delete(productId);
      setRemovingIds((prev) => {
        const next = { ...prev };
        delete next[productId];
        return next;
      });
    }
  };

  const addToCart = (p: KoperasiProduct) => {
    if (!userId) return;
    if (p.stock <= 0) {
      onToast('Stok produk sedang habis.', 'error');
      return;
    }
    const res = addItemToKoperasiCart(userId, p);
    onToast(res.message, res.ok ? 'success' : 'error');
    if (res.ok) onCartChanged();
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((p) => {
      const hay = `${p.name} ${p.sku || ''} ${p.category_name || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [items, searchQuery]);

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-slate-600">
          Total tersimpan: <b className="text-slate-900">{items.length}</b> produk
        </p>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          {items.length > 0 && (
            <div className="relative flex-1 sm:w-64">
              <Search
                className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari di wishlist..."
                aria-label="Cari produk di wishlist"
                className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Bersihkan pencarian wishlist"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={handleRefresh}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
            <span className="break-words">{loadError}</span>
          </span>
          <button
            type="button"
            disabled={loading}
            onClick={handleRefresh}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700 shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-64 animate-pulse rounded-2xl bg-slate-200/80" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Heart className="mx-auto h-10 w-10 text-slate-300" aria-hidden="true" />
          <p className="mt-2.5 font-bold text-slate-800">Wishlist masih kosong</p>
          <p className="text-xs text-slate-500 mt-1">
            Simpan produk favorit Anda dari Katalog Publik Koperasi.
          </p>
          <Link
            href="/koperasi#produk"
            className="mt-4 inline-flex min-h-[42px] items-center justify-center rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
          >
            Jelajahi Katalog Produk
          </Link>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="font-bold text-slate-800 text-sm">Produk tidak ditemukan di wishlist</p>
          <p className="text-xs text-slate-500 mt-1">
            Coba kata kunci lain atau bersihkan pencarian.
          </p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="mt-4 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Pencarian
          </button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredItems.map((p) => {
            const isRemoving = Boolean(removingIds[p.id]);
            const imgBroken = Boolean(brokenImages[p.id]);
            return (
              <div
                key={p.id}
                className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between shadow-2xs"
              >
                <div>
                  <div className="relative h-40 bg-slate-100 flex items-center justify-center overflow-hidden">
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
                        priceLabel: fmtRp(p.price),
                        imageUrls: urls,
                      });
                      return urls.length > 0 && !imgBroken ? (
                        <KoperasiLightboxImage
                          src={urls[0]}
                          slides={slides}
                          alt={p.name}
                          title={p.name}
                          photoCount={urls.length}
                          onError={() =>
                            setBrokenImages((prev) => (prev[p.id] ? prev : { ...prev, [p.id]: true }))
                          }
                          className="h-full w-full overflow-hidden"
                          imgClassName="h-full w-full object-cover"
                          fallback={<Package className="h-10 w-10 text-slate-300" aria-hidden="true" />}
                        />
                      ) : (
                        <Package className="h-10 w-10 text-slate-300" aria-hidden="true" />
                      );
                    })()}
                    {p.stock <= 0 && (
                      <span className="pointer-events-none absolute top-2.5 left-2.5 z-10 rounded-full bg-rose-600 px-2.5 py-0.5 text-[11px] font-bold text-white shadow-xs">
                        Stok Habis
                      </span>
                    )}
                  </div>
                  <div className="p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                      {p.category_name || 'Umum'}
                    </p>
                    <h4 className="font-bold text-slate-900 mt-0.5 line-clamp-2 leading-snug">
                      {p.name}
                    </h4>
                    <p className="mt-2 font-extrabold text-emerald-700">{fmtRp(p.price)}</p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {p.stock <= 0 ? 'Stok sedang habis' : `Stok tersedia: ${p.stock}`}
                    </p>
                  </div>
                </div>
                <div className="px-4 py-3 bg-slate-50 border-t border-slate-100 flex gap-2">
                  <button
                    type="button"
                    disabled={p.stock <= 0 || isRemoving}
                    onClick={() => addToCart(p)}
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
                  >
                    <ShoppingCart className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>+ Keranjang</span>
                  </button>
                  <button
                    type="button"
                    disabled={isRemoving}
                    aria-label={`Hapus ${p.name} dari wishlist`}
                    onClick={() => void removeWish(p.id)}
                    className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-xl border border-rose-200 bg-white text-rose-600 hover:bg-rose-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 shrink-0 transition"
                  >
                    {isRemoving ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
