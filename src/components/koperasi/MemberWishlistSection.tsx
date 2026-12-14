'use client';

import { useCallback, useEffect, useState } from 'react';
import { Heart, Package, RefreshCw, ShoppingCart, Trash2 } from 'lucide-react';
import type { KoperasiProduct } from '@/lib/koperasi/types';
import { addItemToKoperasiCart } from '@/lib/koperasi/cart-storage';

export function MemberWishlistSection({
  userId,
  onCartChanged,
  onToast,
}: {
  userId: string;
  onCartChanged: () => void;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [items, setItems] = useState<KoperasiProduct[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/koperasi/wishlist', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok) setItems(data.items || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const removeWish = async (productId: string) => {
    const res = await fetch('/api/koperasi/wishlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId }),
    });
    if (res.ok) {
      onToast('Dihapus dari Wishlist.', 'success');
      load();
    }
  };

  const addToCart = (p: KoperasiProduct) => {
    const res = addItemToKoperasiCart(userId, p);
    onToast(res.message, res.ok ? 'success' : 'error');
    if (res.ok) onCartChanged();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-slate-600">
          Total tersimpan: <b>{items.length}</b> produk
        </p>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Memuat wishlist...</p>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Heart className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 font-semibold text-slate-700">Wishlist masih kosong</p>
          <p className="text-xs text-slate-500 mt-1">Simpan produk favorit dari Katalog Publik.</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((p) => (
            <div key={p.id} className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between">
              <div>
                <div className="h-36 bg-slate-100 flex items-center justify-center">
                  {p.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.image_url} alt={p.name} className="h-full w-full object-cover" />
                  ) : (
                    <Package className="h-10 w-10 text-slate-300" />
                  )}
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-semibold text-emerald-700">{p.category_name}</p>
                  <h4 className="font-bold text-slate-900 mt-0.5">{p.name}</h4>
                  <p className="mt-2 font-extrabold text-emerald-700">
                    Rp {Number(p.price).toLocaleString('id-ID')}
                  </p>
                  <p className="text-xs text-slate-500">Stok: {p.stock}</p>
                </div>
              </div>
              <div className="px-4 py-3 bg-slate-50 border-t border-slate-100 flex gap-2">
                <button
                  type="button"
                  disabled={p.stock <= 0}
                  onClick={() => addToCart(p)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <ShoppingCart className="h-3.5 w-3.5" />
                  + Keranjang
                </button>
                <button
                  type="button"
                  onClick={() => removeWish(p.id)}
                  className="rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
