'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Edit3,
  History,
  Package,
  Plus,
  Power,
  RefreshCw,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { KoperasiProduct, KoperasiProductTenor } from '@/lib/koperasi/types';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { KoperasiLightboxImage } from '@/components/koperasi/KoperasiLightboxImage';
import {
  MAX_KOPERASI_PRODUCT_IMAGES,
  buildProductLightboxSlides,
} from '@/lib/koperasi/media-utils';

interface Category {
  id: string;
  name: string;
}

interface StockLog {
  id: string;
  change_type: string;
  delta: number;
  stock_before: number;
  stock_after: number;
  notes: string;
  created_at: string;
}

interface ProductImageEntry {
  key: string;
  url: string;
}

function createInitialForm(defaultCategoryId = '') {
  return {
    id: '' as string,
    sku: '',
    name: '',
    category_id: defaultCategoryId,
    description: '',
    price: 0,
    stock: 0,
    images: [] as ProductImageEntry[],
    is_installment_allowed: false,
    installment_tenors: [] as KoperasiProductTenor[],
    is_active: true,
    stock_note: '',
  };
}

function formatDateTimeSafe(val?: string | null): string {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminProductsSection({
  canManage,
  onToast,
}: {
  canManage: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [products, setProducts] = useState<KoperasiProduct[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [critical, setCritical] = useState<KoperasiProduct[]>([]);
  const [threshold, setThreshold] = useState(5);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'AKTIF' | 'NONAKTIF' | 'KRITIS'>('ALL');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'detail' | 'logs'>('detail');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [logs, setLogs] = useState<StockLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [form, setForm] = useState(() => createInitialForm());

  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const logsAbortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const logsSeqRef = useRef(0);
  const modalRef = useRef<HTMLDivElement>(null);

  useFocusTrap(modalRef, modalOpen);

  const redirectExpired = useCallback(() => {
    onToast('Sesi Anda telah berakhir. Mengarahkan ke halaman masuk...', 'error');
    router.replace('/koperasi/login?expired=1');
  }, [onToast, router]);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/koperasi/products', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        redirectExpired();
        return;
      }

      const data = await parseJsonSafe<{
        products?: KoperasiProduct[];
        categories?: Category[];
        criticalProducts?: KoperasiProduct[];
        threshold?: number;
        error?: string;
      }>(res);

      if (!res.ok) {
        setLoadError(data?.error || 'Gagal memuat katalog produk.');
        return;
      }

      setProducts(Array.isArray(data?.products) ? data.products : []);
      setCategories(Array.isArray(data?.categories) ? data.categories : []);
      setCritical(Array.isArray(data?.criticalProducts) ? data.criticalProducts : []);
      if (typeof data?.threshold === 'number') setThreshold(data.threshold);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat katalog produk.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [redirectExpired]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
      logsAbortRef.current?.abort();
    };
  }, [load]);

  const closeModal = useCallback(() => {
    if (busyRef.current || uploading) return;
    logsAbortRef.current?.abort();
    setModalOpen(false);
    setLogs([]);
    setLogsError(null);
    setModalTab('detail');
    setForm(createInitialForm());
  }, [uploading]);

  useEffect(() => {
    if (!modalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current && !uploading) {
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modalOpen, uploading, closeModal]);

  const fetchProductLogs = useCallback(
    async (productId: string) => {
      logsAbortRef.current?.abort();
      const controller = new AbortController();
      logsAbortRef.current = controller;
      const seq = ++logsSeqRef.current;

      setLogsLoading(true);
      setLogsError(null);
      try {
        const res = await fetch(`/api/koperasi/products?logsFor=${encodeURIComponent(productId)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (seq !== logsSeqRef.current) return;
        if (res.status === 401) {
          redirectExpired();
          return;
        }
        const d = await parseJsonSafe<{ logs?: StockLog[]; error?: string }>(res);
        if (!res.ok) {
          setLogsError(d?.error || 'Gagal memuat riwayat stok.');
          return;
        }
        setLogs(Array.isArray(d?.logs) ? d.logs : []);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (seq === logsSeqRef.current) {
          setLogsError('Koneksi terputus saat memuat riwayat stok.');
        }
      } finally {
        if (seq === logsSeqRef.current) {
          setLogsLoading(false);
        }
      }
    },
    [redirectExpired]
  );

  const openModal = (p: KoperasiProduct | null, initialTab: 'detail' | 'logs' = 'detail') => {
    if (!p && !canManage) return;
    setModalTab(canManage ? initialTab : 'logs');
    setLogs([]);
    setLogsError(null);
    if (p) {
      const keys =
        Array.isArray(p.image_keys) && p.image_keys.length > 0
          ? p.image_keys
          : p.image_key
            ? [p.image_key]
            : [];
      const urls =
        Array.isArray(p.image_urls) && p.image_urls.length > 0
          ? p.image_urls
          : p.image_url
            ? [p.image_url]
            : [];
      const initialImages: ProductImageEntry[] = keys
        .map((key, idx) => ({ key, url: urls[idx] || (idx === 0 ? p.image_url : '') }))
        .filter((img) => Boolean(img.key && img.url));

      setForm({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category_id: p.category_id || '',
        description: p.description || '',
        price: p.price,
        stock: p.stock,
        images: initialImages,
        is_installment_allowed: p.is_installment_allowed,
        installment_tenors: p.installment_tenors || [],
        is_active: p.is_active,
        stock_note: '',
      });
      void fetchProductLogs(p.id);
    } else {
      setForm(createInitialForm(categories[0]?.id || ''));
    }
    setModalOpen(true);
  };

  const handleUploadImages = async (fileList: FileList | File[]) => {
    if (!canManage || uploading) return;
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const remainingSlots = MAX_KOPERASI_PRODUCT_IMAGES - form.images.length;
    if (remainingSlots <= 0) {
      onToast(`Maksimal ${MAX_KOPERASI_PRODUCT_IMAGES} foto per produk.`, 'error');
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      onToast(
        `Hanya ${remainingSlots} foto pertama yang diproses (maks. ${MAX_KOPERASI_PRODUCT_IMAGES} foto/produk).`,
        'error'
      );
    }

    setUploading(true);
    let successCount = 0;
    try {
      for (const file of toProcess) {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
          onToast(`${file.name}: Format gambar harus JPG, PNG, atau WebP.`, 'error');
          continue;
        }
        if (file.size > 5 * 1024 * 1024) {
          onToast(`${file.name}: Ukuran gambar maksimal 5 MB.`, 'error');
          continue;
        }

        const fd = new FormData();
        fd.append('file', file);
        const res = await fetch('/api/koperasi/products', { method: 'POST', body: fd });
        if (res.status === 401) {
          redirectExpired();
          return;
        }
        const data = await parseJsonSafe<{ image_key?: string; image_url?: string; error?: string }>(
          res
        );
        if (!res.ok || !data?.image_key || !data?.image_url) {
          onToast(data?.error || `Gagal mengunggah ${file.name}.`, 'error');
          continue;
        }
        setForm((prev) => {
          if (prev.images.length >= MAX_KOPERASI_PRODUCT_IMAGES) return prev;
          return {
            ...prev,
            images: [...prev.images, { key: data.image_key!, url: data.image_url! }],
          };
        });
        successCount += 1;
      }

      if (successCount > 0) {
        onToast(`${successCount} foto produk berhasil diunggah ke R2 Koperasi.`, 'success');
      }
    } catch {
      onToast('Koneksi terputus saat mengunggah foto produk.', 'error');
    } finally {
      setUploading(false);
    }
  };

  const setPrimaryImage = (index: number) => {
    if (index <= 0 || index >= form.images.length) return;
    setForm((prev) => {
      const next = [...prev.images];
      const [picked] = next.splice(index, 1);
      next.unshift(picked);
      return { ...prev, images: next };
    });
  };

  const moveImage = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= form.images.length) return;
    setForm((prev) => {
      const next = [...prev.images];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, images: next };
    });
  };

  const removeImageAt = (index: number) => {
    setForm((prev) => ({
      ...prev,
      images: prev.images.filter((_, idx) => idx !== index),
    }));
  };

  const clearAllImages = () => {
    setForm((prev) => ({ ...prev, images: [] }));
  };

  const saveProduct = async () => {
    if (!canManage || busyRef.current || uploading) return;
    if (form.name.trim().length < 2) {
      onToast('Nama produk minimal 2 karakter.', 'error');
      return;
    }
    if (form.is_installment_allowed && form.installment_tenors.length === 0) {
      onToast('Tambahkan minimal 1 pilihan tenor jika cicilan 0% diaktifkan.', 'error');
      return;
    }

    busyRef.current = true;
    setSaving(true);
    try {
      const imageKeys = form.images.map((img) => img.key);
      const res = await fetch('/api/koperasi/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: form.id || null,
          sku: form.sku.trim(),
          name: form.name.trim(),
          category_id: form.category_id || null,
          description: form.description,
          price: Math.max(0, Math.round(Number(form.price) || 0)),
          stock: Math.max(0, Math.round(Number(form.stock) || 0)),
          image_key: imageKeys[0] || null,
          image_keys: imageKeys,
          is_installment_allowed: form.is_installment_allowed,
          installment_tenors: form.installment_tenors,
          is_active: form.is_active,
          stock_note: form.stock_note.trim(),
        }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const data = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Gagal menyimpan produk.', 'error');
        return;
      }
      onToast(data?.message || 'Produk disimpan.', 'success');
      setModalOpen(false);
      setForm(createInitialForm());
      void load();
    } catch {
      onToast('Koneksi terputus saat menyimpan produk.', 'error');
    } finally {
      busyRef.current = false;
      setSaving(false);
    }
  };

  const toggleActive = async (p: KoperasiProduct) => {
    if (!canManage || busyRef.current) return;
    busyRef.current = true;
    setTogglingId(p.id);
    try {
      const res = await fetch('/api/koperasi/products', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: p.id, is_active: !p.is_active }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const data = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(data?.error || 'Gagal mengubah status.', 'error');
        return;
      }
      onToast(data?.message || 'Status produk diperbarui.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat mengubah status produk.', 'error');
    } finally {
      busyRef.current = false;
      setTogglingId(null);
    }
  };

  const filtered = products.filter((p) => {
    if (categoryFilter !== 'ALL' && String(p.category_id || '') !== categoryFilter) return false;
    if (statusFilter === 'AKTIF' && !p.is_active) return false;
    if (statusFilter === 'NONAKTIF' && p.is_active) return false;
    if (statusFilter === 'KRITIS' && !(p.is_active && Number(p.stock) < threshold)) return false;
    if (search.trim()) {
      const hay = `${p.name} ${p.sku} ${p.category_name || ''}`.toLowerCase();
      if (!hay.includes(search.trim().toLowerCase())) return false;
    }
    return true;
  });

  const hasFilter = Boolean(search.trim() || categoryFilter !== 'ALL' || statusFilter !== 'ALL');
  const activeCount = products.filter((p) => p.is_active).length;

  return (
    <div className="space-y-4">
      {critical.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              Peringatan Stok Kritis ({critical.length} produk di bawah {threshold} unit)
            </div>
            <button
              type="button"
              onClick={() => setStatusFilter(statusFilter === 'KRITIS' ? 'ALL' : 'KRITIS')}
              className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 transition hover:bg-amber-100"
            >
              {statusFilter === 'KRITIS' ? 'Tampilkan Semua' : 'Filter Stok Kritis'}
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {critical.slice(0, 8).map((c) => (
              <span
                key={c.id}
                className="rounded-lg border border-amber-200 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900"
              >
                {c.name} (sisa {c.stock})
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Katalog Produk &amp; Stok Koperasi</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {loading
              ? 'Memuat data produk...'
              : `${products.length} total produk • ${activeCount} aktif • ${critical.length} stok kritis`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => openModal(null)}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              Tambah Produk
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:min-w-[220px] sm:flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama produk, SKU, atau kategori..."
            aria-label="Cari produk koperasi"
            className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter kategori produk"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 sm:text-sm"
          >
            <option value="ALL">Semua Kategori</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'ALL' | 'AKTIF' | 'NONAKTIF' | 'KRITIS')
            }
            aria-label="Filter status produk"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 sm:text-sm"
          >
            <option value="ALL">Semua Status</option>
            <option value="AKTIF">Aktif</option>
            <option value="NONAKTIF">Nonaktif</option>
            <option value="KRITIS">Stok Kritis</option>
          </select>
        </div>
        {hasFilter && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setCategoryFilter('ALL');
              setStatusFilter('ALL');
            }}
            className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
          >
            Reset Filter
          </button>
        )}
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            <p className="font-medium leading-relaxed">{loadError}</p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Coba Lagi
          </button>
        </div>
      )}

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div
              key={idx}
              className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-white overflow-hidden"
            >
              <div className="h-36 bg-slate-100" />
              <div className="p-4 space-y-2">
                <div className="h-3 w-1/2 rounded bg-slate-200" />
                <div className="h-4 w-3/4 rounded bg-slate-200" />
                <div className="h-4 w-1/3 rounded bg-emerald-100" />
              </div>
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <Package className="mx-auto h-10 w-10 text-slate-300" />
          <p className="mt-2 text-sm font-semibold text-slate-700">
            {hasFilter ? 'Tidak ada produk yang cocok dengan filter.' : 'Belum ada produk di katalog.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((p) => {
            const isCritical = p.is_active && Number(p.stock) < threshold;
            return (
              <div
                key={p.id}
                className="flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm transition hover:border-slate-300"
              >
                <div>
                  <div className="relative flex h-36 items-center justify-center bg-slate-100 overflow-hidden">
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
                        priceLabel: `Rp ${Number(p.price).toLocaleString('id-ID')}`,
                        imageUrls: urls,
                      });
                      return urls.length > 0 ? (
                        <KoperasiLightboxImage
                          src={urls[0]}
                          slides={slides}
                          alt={p.name}
                          title={p.name}
                          photoCount={urls.length}
                          className="h-full w-full overflow-hidden"
                          imgClassName="h-full w-full object-cover transition duration-200 group-hover:scale-[1.03]"
                          fallback={<Package className="h-10 w-10 text-slate-300" />}
                        />
                      ) : (
                        <Package className="h-10 w-10 text-slate-300" />
                      );
                    })()}
                    <span
                      className={`pointer-events-none absolute top-2 right-2 z-10 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        p.is_active ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
                      }`}
                    >
                      {p.is_active ? 'Aktif' : 'Nonaktif'}
                    </span>
                    {p.is_installment_allowed && (
                      <span className="pointer-events-none absolute top-2 left-2 z-10 rounded-md bg-indigo-600/90 px-2 py-0.5 text-[10px] font-bold text-white">
                        Cicilan 0%
                      </span>
                    )}
                  </div>
                  <div className="p-4">
                    <p className="truncate text-[11px] font-semibold text-emerald-700">
                      {p.category_name} • {p.sku}
                    </p>
                    <h3 className="mt-0.5 break-words font-bold text-slate-900">{p.name}</h3>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <span className="text-sm font-extrabold text-emerald-700">
                        Rp {Number(p.price).toLocaleString('id-ID')}
                      </span>
                      <span
                        className={`font-semibold ${
                          isCritical ? 'text-amber-700' : 'text-slate-600'
                        }`}
                      >
                        Stok: {p.stock}
                      </span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap justify-between gap-2 border-t border-slate-100 bg-slate-50 px-4 py-3">
                  {canManage ? (
                    <>
                      <button
                        type="button"
                        onClick={() => openModal(p, 'detail')}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit &amp; Stok
                      </button>
                      <button
                        type="button"
                        disabled={togglingId === p.id}
                        onClick={() => void toggleActive(p)}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-50"
                      >
                        <Power className="h-3.5 w-3.5" />
                        {togglingId === p.id
                          ? 'Memproses...'
                          : p.is_active
                            ? 'Nonaktifkan'
                            : 'Aktifkan'}
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openModal(p, 'logs')}
                      className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                    >
                      <History className="h-3.5 w-3.5" />
                      Lihat Riwayat Stok
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Produk 2 Tab */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeModal();
          }}
        >
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="koperasi-product-modal-title"
            className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-product-modal-title" className="text-base font-bold text-slate-900">
                {!canManage
                  ? `Riwayat Stok — ${form.name}`
                  : form.id
                    ? 'Edit Produk & Riwayat Stok'
                    : 'Tambah Produk Baru'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                disabled={saving || uploading}
                aria-label="Tutup modal produk"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {form.id && canManage && (
              <div className="flex gap-2 border-b border-slate-200 px-5 py-2.5" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={modalTab === 'detail'}
                  onClick={() => setModalTab('detail')}
                  className={`min-h-[38px] rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                    modalTab === 'detail'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Detail Produk
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={modalTab === 'logs'}
                  onClick={() => setModalTab('logs')}
                  className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                    modalTab === 'logs'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <History className="h-3.5 w-3.5" />
                  Riwayat Stok ({logs.length})
                </button>
              </div>
            )}

            <div className="overflow-y-auto px-5 py-4">
              {modalTab === 'detail' && canManage ? (
                <div className="space-y-4 text-sm">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        Nama Produk
                      </label>
                      <input
                        value={form.name}
                        onChange={(e) => setForm({ ...form, name: e.target.value })}
                        placeholder="Minimal 2 karakter"
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        SKU (Opsional)
                      </label>
                      <input
                        value={form.sku}
                        onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })}
                        placeholder="Otomatis jika kosong"
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        Kategori
                      </label>
                      <select
                        value={form.category_id}
                        onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                      >
                        <option value="">-- Pilih Kategori --</option>
                        {categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600">
                          Harga (Rp)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={form.price}
                          onChange={(e) =>
                            setForm({ ...form, price: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600">
                          Stok
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={form.stock}
                          onChange={(e) =>
                            setForm({ ...form, stock: Math.max(0, Number(e.target.value) || 0) })
                          }
                          className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                        />
                      </div>
                    </div>
                  </div>

                  {form.id && (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        Catatan Perubahan Stok (Opsional)
                      </label>
                      <input
                        value={form.stock_note}
                        onChange={(e) => setForm({ ...form, stock_note: e.target.value })}
                        placeholder="Contoh: Restock dari supplier / Koreksi stok opname"
                        className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600">
                      Deskripsi
                    </label>
                    <textarea
                      rows={3}
                      value={form.description}
                      onChange={(e) => setForm({ ...form, description: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>

                  {/* Upload Multi-Foto R2 Koperasi (Maks. 8 Foto) */}
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="flex flex-col justify-between gap-2.5 sm:flex-row sm:items-center">
                      <div className="text-xs">
                        <p className="font-semibold text-slate-800">
                          Galeri Foto Produk ({form.images.length}/{MAX_KOPERASI_PRODUCT_IMAGES})
                        </p>
                        <p className="text-slate-500">
                          JPG / PNG / WebP maks. 5 MB per file • Foto pertama otomatis menjadi foto utama
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {form.images.length > 0 && (
                          <button
                            type="button"
                            onClick={clearAllImages}
                            disabled={uploading}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Hapus Semua</span>
                          </button>
                        )}
                        <label
                          className={`inline-flex min-h-[38px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 ${
                            uploading || form.images.length >= MAX_KOPERASI_PRODUCT_IMAGES
                              ? 'pointer-events-none opacity-60'
                              : ''
                          }`}
                        >
                          <Upload className="h-3.5 w-3.5" />
                          <span>
                            {uploading
                              ? 'Mengunggah...'
                              : form.images.length >= MAX_KOPERASI_PRODUCT_IMAGES
                                ? 'Kuota Penuh'
                                : 'Upload Foto'}
                          </span>
                          <input
                            type="file"
                            multiple
                            accept="image/jpeg,image/png,image/webp"
                            disabled={uploading || form.images.length >= MAX_KOPERASI_PRODUCT_IMAGES}
                            className="hidden"
                            onChange={(e) => {
                              const fl = e.target.files;
                              if (fl && fl.length > 0) void handleUploadImages(fl);
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    {form.images.length === 0 ? (
                      <div className="flex items-center gap-3 rounded-lg border border-dashed border-slate-300 bg-white p-3 text-xs text-slate-500">
                        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-100">
                          <Package className="h-5 w-5 text-slate-400" />
                        </div>
                        <span>Belum ada foto produk. Unggah hingga {MAX_KOPERASI_PRODUCT_IMAGES} foto.</span>
                      </div>
                    ) : (
                      (() => {
                        const formSlides = buildProductLightboxSlides({
                          name: form.name.trim() || 'Foto Produk',
                          priceLabel:
                            form.price > 0
                              ? `Rp ${Number(form.price).toLocaleString('id-ID')}`
                              : undefined,
                          imageUrls: form.images.map((img) => img.url),
                        });
                        return (
                          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                            {form.images.map((img, idx) => (
                              <div
                                key={`${img.key}-${idx}`}
                                className={`overflow-hidden rounded-xl border bg-white p-1.5 shadow-2xs ${
                                  idx === 0 ? 'border-emerald-400 ring-1 ring-emerald-200' : 'border-slate-200'
                                }`}
                              >
                                <div className="relative h-24 w-full overflow-hidden rounded-lg bg-slate-100">
                                  <KoperasiLightboxImage
                                    src={img.url}
                                    slides={formSlides}
                                    initialIndex={idx}
                                    alt={`${form.name || 'Produk'} foto ${idx + 1}`}
                                    title={form.name || 'Foto Produk'}
                                    compact
                                    photoCount={0}
                                    className="h-full w-full overflow-hidden"
                                    imgClassName="h-full w-full object-cover"
                                  />
                                  {idx === 0 && (
                                    <span className="pointer-events-none absolute top-1 left-1 z-10 inline-flex items-center gap-0.5 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
                                      <Star className="h-2.5 w-2.5 fill-current" /> Utama
                                    </span>
                                  )}
                                </div>

                                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1">
                                  <div className="flex items-center gap-0.5">
                                    <button
                                      type="button"
                                      onClick={() => moveImage(idx, -1)}
                                      disabled={idx === 0}
                                      aria-label={`Geser foto ${idx + 1} ke kiri`}
                                      title="Geser kiri"
                                      className="inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                                    >
                                      <ArrowLeft className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => moveImage(idx, 1)}
                                      disabled={idx === form.images.length - 1}
                                      aria-label={`Geser foto ${idx + 1} ke kanan`}
                                      title="Geser kanan"
                                      className="inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                                    >
                                      <ArrowRight className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-0.5">
                                    {idx > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => setPrimaryImage(idx)}
                                        title="Jadikan Utama"
                                        aria-label={`Jadikan foto ${idx + 1} sebagai foto utama`}
                                        className="inline-flex h-6 sm:h-7 items-center rounded-lg border border-emerald-200 bg-emerald-50 px-1.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100"
                                      >
                                        Utama
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => removeImageAt(idx)}
                                      title="Hapus foto"
                                      aria-label={`Hapus foto ${idx + 1}`}
                                      className="inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100"
                                    >
                                      <Trash2 className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        );
                      })()
                    )}
                  </div>

                  {/* Konfigurasi Multi-Tenor Cicilan */}
                  <div className="space-y-2 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3">
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-indigo-900">
                      <input
                        type="checkbox"
                        checked={form.is_installment_allowed}
                        onChange={(e) =>
                          setForm({ ...form, is_installment_allowed: e.target.checked })
                        }
                      />
                      Izinkan Pembelian dengan Cicilan 0%
                    </label>
                    {form.is_installment_allowed && (
                      <div className="space-y-2 pt-1">
                        {form.installment_tenors.map((t, idx) => (
                          <div key={idx} className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                            <input
                              type="number"
                              min={1}
                              max={36}
                              value={t.months}
                              aria-label={`Tenor bulan ke-${idx + 1}`}
                              onChange={(e) => {
                                const next = [...form.installment_tenors];
                                next[idx] = {
                                  ...t,
                                  months: Math.max(1, Number(e.target.value) || 1),
                                };
                                setForm({ ...form, installment_tenors: next });
                              }}
                              className="min-h-[38px] w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                              placeholder="Bulan"
                            />
                            <span className="text-xs text-slate-500">bln × Rp</span>
                            <input
                              type="number"
                              min={1000}
                              value={t.monthly_amount}
                              aria-label={`Nominal angsuran ke-${idx + 1}`}
                              onChange={(e) => {
                                const next = [...form.installment_tenors];
                                next[idx] = {
                                  ...t,
                                  monthly_amount: Math.max(1000, Number(e.target.value) || 1000),
                                };
                                setForm({ ...form, installment_tenors: next });
                              }}
                              className="min-h-[38px] flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                              placeholder="Angsuran/bulan"
                            />
                            <button
                              type="button"
                              aria-label={`Hapus tenor ke-${idx + 1}`}
                              onClick={() =>
                                setForm({
                                  ...form,
                                  installment_tenors: form.installment_tenors.filter(
                                    (_, i) => i !== idx
                                  ),
                                })
                              }
                              className="rounded-lg p-2 text-rose-600 transition hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ))}
                        <button
                          type="button"
                          onClick={() =>
                            setForm({
                              ...form,
                              installment_tenors: [
                                ...form.installment_tenors,
                                { months: 6, monthly_amount: Math.max(1000, Math.ceil((form.price || 60000) / 6)) },
                              ],
                            })
                          }
                          className="text-xs font-semibold text-indigo-700 hover:underline"
                        >
                          + Tambah Pilihan Tenor
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 text-xs">
                  {logsLoading ? (
                    <div className="space-y-2 py-4">
                      {[1, 2, 3].map((i) => (
                        <div key={i} className="h-12 animate-pulse rounded-xl bg-slate-100" />
                      ))}
                    </div>
                  ) : logsError ? (
                    <p className="py-6 text-center text-rose-600">{logsError}</p>
                  ) : logs.length === 0 ? (
                    <p className="py-6 text-center text-slate-500">
                      Belum ada riwayat perubahan stok.
                    </p>
                  ) : (
                    logs.map((l) => (
                      <div key={l.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <span className="font-bold text-slate-800">{l.change_type}</span>{' '}
                          <span
                            className={
                              l.delta >= 0
                                ? 'font-bold text-emerald-700'
                                : 'font-bold text-rose-700'
                            }
                          >
                            ({l.delta >= 0 ? `+${l.delta}` : l.delta})
                          </span>
                          <p className="break-words text-slate-500">{l.notes || '-'}</p>
                        </div>
                        <div className="shrink-0 text-right text-slate-500">
                          <p>
                            {l.stock_before} → <b>{l.stock_after}</b>
                          </p>
                          <p>{formatDateTimeSafe(l.created_at)}</p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeModal}
                disabled={saving || uploading}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {modalTab === 'detail' && canManage ? 'Batal' : 'Tutup'}
              </button>
              {modalTab === 'detail' && canManage && (
                <button
                  type="button"
                  disabled={saving || uploading || form.name.trim().length < 2}
                  onClick={() => void saveProduct()}
                  className="min-h-[42px] rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Produk'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
