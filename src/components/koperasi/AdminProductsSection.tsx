'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Edit3,
  History,
  Package,
  Plus,
  Power,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { KoperasiProduct, KoperasiProductTenor } from '@/lib/koperasi/types';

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

export function AdminProductsSection({
  canManage,
  onToast,
}: {
  canManage: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [products, setProducts] = useState<KoperasiProduct[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [critical, setCritical] = useState<KoperasiProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [modalTab, setModalTab] = useState<'detail' | 'logs'>('detail');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [logs, setLogs] = useState<StockLog[]>([]);

  const [form, setForm] = useState({
    id: '' as string,
    sku: '',
    name: '',
    category_id: '',
    description: '',
    price: 0,
    stock: 0,
    image_key: '',
    image_url: '',
    is_installment_allowed: false,
    installment_tenors: [] as KoperasiProductTenor[],
    is_active: true,
    stock_note: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/koperasi/products', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok) {
        setProducts(data.products || []);
        setCategories(data.categories || []);
        setCritical(data.criticalProducts || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openModal = async (p: KoperasiProduct | null) => {
    setModalTab('detail');
    setLogs([]);
    if (p) {
      setForm({
        id: p.id,
        sku: p.sku,
        name: p.name,
        category_id: p.category_id || '',
        description: p.description || '',
        price: p.price,
        stock: p.stock,
        image_key: p.image_key || '',
        image_url: p.image_url || '',
        is_installment_allowed: p.is_installment_allowed,
        installment_tenors: p.installment_tenors || [],
        is_active: p.is_active,
        stock_note: '',
      });
      fetch(`/api/koperasi/products?logsFor=${encodeURIComponent(p.id)}`)
        .then((r) => r.json())
        .then((d) => setLogs(d.logs || []))
        .catch(() => {});
    } else {
      setForm({
        id: '',
        sku: '',
        name: '',
        category_id: categories[0]?.id || '',
        description: '',
        price: 0,
        stock: 0,
        image_key: '',
        image_url: '',
        is_installment_allowed: false,
        installment_tenors: [],
        is_active: true,
        stock_note: '',
      });
    }
    setModalOpen(true);
  };

  const handleUploadImage = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/koperasi/products', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Gagal mengunggah gambar.', 'error');
      setForm((prev) => ({ ...prev, image_key: data.image_key, image_url: data.image_url }));
      onToast('Foto produk diunggah ke R2 Koperasi.', 'success');
    } finally {
      setUploading(false);
    }
  };

  const saveProduct = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/koperasi/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: form.id || null,
          sku: form.sku,
          name: form.name,
          category_id: form.category_id || null,
          description: form.description,
          price: Number(form.price),
          stock: Number(form.stock),
          image_key: form.image_key || null,
          is_installment_allowed: form.is_installment_allowed,
          installment_tenors: form.installment_tenors,
          is_active: form.is_active,
          stock_note: form.stock_note,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Gagal menyimpan produk.', 'error');
      onToast(data.message || 'Produk disimpan.', 'success');
      setModalOpen(false);
      load();
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (p: KoperasiProduct) => {
    const res = await fetch('/api/koperasi/products', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: p.id, is_active: !p.is_active }),
    });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal mengubah status.', 'error');
    onToast(data.message, 'success');
    load();
  };

  const filtered = products.filter((p) =>
    `${p.name} ${p.sku} ${p.category_name || ''}`.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {critical.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="flex items-center gap-2 font-bold">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            Peringatan Stok Kritis ({critical.length} produk)
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {critical.slice(0, 8).map((c) => (
              <span
                key={c.id}
                className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 border border-amber-200"
              >
                {c.name} (sisa {c.stock})
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama produk atau SKU..."
            className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm"
          />
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => openModal(null)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" />
            Tambah Produk
          </button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {loading ? (
          <p className="text-sm text-slate-500">Memuat katalog produk...</p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-slate-500">Belum ada produk.</p>
        ) : (
          filtered.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl border border-slate-200 bg-white overflow-hidden flex flex-col justify-between"
            >
              <div>
                <div className="h-36 bg-slate-100 flex items-center justify-center relative">
                  {p.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.image_url} alt={p.name} className="h-full w-full object-cover" />
                  ) : (
                    <Package className="h-10 w-10 text-slate-300" />
                  )}
                  <span
                    className={`absolute top-2 right-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                      p.is_active ? 'bg-emerald-600 text-white' : 'bg-slate-600 text-white'
                    }`}
                  >
                    {p.is_active ? 'Aktif' : 'Nonaktif'}
                  </span>
                </div>
                <div className="p-4">
                  <p className="text-[11px] font-semibold text-emerald-700">
                    {p.category_name} • {p.sku}
                  </p>
                  <h4 className="font-bold text-slate-900 mt-0.5">{p.name}</h4>
                  <div className="mt-2 flex items-center justify-between text-xs">
                    <span className="font-extrabold text-emerald-700 text-sm">
                      Rp {Number(p.price).toLocaleString('id-ID')}
                    </span>
                    <span className="font-semibold text-slate-600">Stok: {p.stock}</span>
                  </div>
                </div>
              </div>
              {canManage && (
                <div className="px-4 py-3 bg-slate-50 border-t border-slate-100 flex justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => openModal(p)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit & Stok
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleActive(p)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Power className="h-3.5 w-3.5" />
                    {p.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Modal Produk 2 Tab */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {form.id ? 'Edit Produk & Riwayat Stok' : 'Tambah Produk Baru'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>

            {form.id && (
              <div className="flex gap-2 border-b border-slate-200 pb-2">
                <button
                  type="button"
                  onClick={() => setModalTab('detail')}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                    modalTab === 'detail' ? 'bg-emerald-600 text-white' : 'text-slate-600'
                  }`}
                >
                  Detail Produk
                </button>
                <button
                  type="button"
                  onClick={() => setModalTab('logs')}
                  className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-bold ${
                    modalTab === 'logs' ? 'bg-emerald-600 text-white' : 'text-slate-600'
                  }`}
                >
                  <History className="h-3.5 w-3.5" />
                  Riwayat Stok ({logs.length})
                </button>
              </div>
            )}

            {modalTab === 'detail' ? (
              <div className="space-y-4 text-sm">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Nama Produk</label>
                    <input
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">SKU (Opsional)</label>
                    <input
                      value={form.sku}
                      onChange={(e) => setForm({ ...form, sku: e.target.value })}
                      placeholder="Otomatis jika kosong"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Kategori</label>
                    <select
                      value={form.category_id}
                      onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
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
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Harga (Rp)</label>
                      <input
                        type="number"
                        min={0}
                        value={form.price}
                        onChange={(e) => setForm({ ...form, price: Number(e.target.value) })}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-600 mb-1">Stok</label>
                      <input
                        type="number"
                        min={0}
                        value={form.stock}
                        onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Deskripsi</label>
                  <textarea
                    rows={3}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>

                {/* Upload Foto R2 Koperasi */}
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    {form.image_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={form.image_url}
                        alt="Preview"
                        className="h-14 w-14 rounded-lg object-cover border"
                      />
                    ) : (
                      <div className="h-14 w-14 rounded-lg bg-slate-200 flex items-center justify-center">
                        <Package className="h-6 w-6 text-slate-400" />
                      </div>
                    )}
                    <div className="text-xs">
                      <p className="font-semibold text-slate-800">Foto Produk (R2 Koperasi)</p>
                      <p className="text-slate-500">JPG / PNG / WebP maks. 5 MB</p>
                    </div>
                  </div>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 rounded-lg bg-white border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                    <Upload className="h-3.5 w-3.5" />
                    {uploading ? 'Mengunggah...' : 'Upload Foto'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleUploadImage(f);
                      }}
                    />
                  </label>
                </div>

                {/* Konfigurasi Multi-Tenor Cicilan */}
                <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-3 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-bold text-indigo-900 cursor-pointer">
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
                        <div key={idx} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            value={t.months}
                            onChange={(e) => {
                              const next = [...form.installment_tenors];
                              next[idx] = { ...t, months: Number(e.target.value) };
                              setForm({ ...form, installment_tenors: next });
                            }}
                            className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                            placeholder="Bulan"
                          />
                          <span className="text-xs text-slate-500">bln × Rp</span>
                          <input
                            type="number"
                            min={1000}
                            value={t.monthly_amount}
                            onChange={(e) => {
                              const next = [...form.installment_tenors];
                              next[idx] = { ...t, monthly_amount: Number(e.target.value) };
                              setForm({ ...form, installment_tenors: next });
                            }}
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs"
                            placeholder="Angsuran/bulan"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setForm({
                                ...form,
                                installment_tenors: form.installment_tenors.filter((_, i) => i !== idx),
                              })
                            }
                            className="text-rose-600 p-1"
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
                              { months: 6, monthly_amount: Math.ceil((form.price || 60000) / 6) },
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

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={saveProduct}
                    className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {saving ? 'Menyimpan...' : 'Simpan Produk'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 text-xs">
                {logs.length === 0 ? (
                  <p className="py-6 text-center text-slate-500">Belum ada riwayat perubahan stok.</p>
                ) : (
                  logs.map((l) => (
                    <div key={l.id} className="py-2.5 flex items-center justify-between">
                      <div>
                        <span className="font-bold text-slate-800">{l.change_type}</span>{' '}
                        <span className={l.delta >= 0 ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                          ({l.delta >= 0 ? `+${l.delta}` : l.delta})
                        </span>
                        <p className="text-slate-500">{l.notes}</p>
                      </div>
                      <div className="text-right text-slate-500">
                        <p>
                          {l.stock_before} → <b>{l.stock_after}</b>
                        </p>
                        <p>{new Date(l.created_at).toLocaleString('id-ID')}</p>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
