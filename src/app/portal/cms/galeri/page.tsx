'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { validateMediaUrlLive } from '@/lib/cbt/media-url';
import {
  DriveUrlStatusBadge,
  type DriveUrlValidationState,
} from '@/components/shared/drive-url-status-badge';

interface GalleryItem {
  id: string;
  title: string;
  media_type: 'FOTO' | 'VIDEO_PROFIL' | 'YOUTUBE';
  media_url: string;
  thumbnail_url: string | null;
  description: string | null;
  event_date: string | null;
  created_at: string;
}

const EMPTY_FORM = {
  title: '',
  media_type: 'FOTO' as 'FOTO' | 'VIDEO_PROFIL' | 'YOUTUBE',
  media_url: '',
  thumbnail_url: '',
  description: '',
  event_date: '',
};

const INPUT_CLASS =
  'w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition';

const MEDIA_TYPE_LABELS: Record<GalleryItem['media_type'], string> = {
  FOTO: 'Foto',
  YOUTUBE: 'YouTube',
  VIDEO_PROFIL: 'Video Profil',
};

async function requestGalleryItems(signal: AbortSignal): Promise<{
  items: GalleryItem[];
  unauthorized: boolean;
  error?: string;
}> {
  const res = await fetch('/api/cms/gallery', { cache: 'no-store', signal });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    return {
      items: [],
      unauthorized: true,
      error: data?.error || 'Sesi Anda telah berakhir. Silakan login kembali.',
    };
  }
  if (!res.ok) {
    return {
      items: [],
      unauthorized: false,
      error: data?.error || 'Gagal memuat daftar galeri.',
    };
  }
  return {
    items: Array.isArray(data?.items) ? data.items : [],
    unauthorized: false,
  };
}

export default function CmsGaleriPage() {
  const { hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.CMS_MANAGE);

  const [items, setItems] = useState<GalleryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUnauthorized, setIsUnauthorized] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mediaUrlState, setMediaUrlState] = useState<DriveUrlValidationState>({
    active: false,
    checking: false,
    valid: true,
    result: null,
  });
  const [thumbUrlState, setThumbUrlState] = useState<DriveUrlValidationState>({
    active: false,
    checking: false,
    valid: true,
    result: null,
  });
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDeleteItem, setConfirmDeleteItem] = useState<GalleryItem | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const isGalleryUrlBlocked =
    (form.media_type !== 'YOUTUBE' &&
      Boolean(form.media_url.trim()) &&
      (mediaUrlState.checking || !mediaUrlState.valid)) ||
    (Boolean(form.thumbnail_url.trim()) &&
      (thumbUrlState.checking || !thumbUrlState.valid));
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(deleteModalRef, Boolean(confirmDeleteItem));

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!confirmDeleteItem) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !deletingId) setConfirmDeleteItem(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [confirmDeleteItem, deletingId]);

  const loadItems = useCallback(async (isSilent = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (!isSilent) setLoading(true);
    else setRefreshing(true);
    setLoadError(null);
    try {
      const result = await requestGalleryItems(controller.signal);
      if (controller.signal.aborted) return;
      setIsUnauthorized(result.unauthorized);
      if (result.error) {
        setLoadError(result.error);
      } else {
        setItems(result.items);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLoadError('Tidak dapat terhubung ke server untuk memuat galeri.');
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    requestGalleryItems(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setIsUnauthorized(result.unauthorized);
        if (result.error) {
          setLoadError(result.error);
        } else {
          setItems(result.items);
          setLoadError(null);
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setLoadError('Tidak dapat terhubung ke server untuk memuat galeri.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!canManage || saving) return;

    const trimmedTitle = form.title.trim();
    const trimmedMedia = form.media_url.trim();
    const trimmedThumb = form.thumbnail_url.trim();

    if (trimmedTitle.length < 2) {
      showToast('Judul media minimal 2 karakter.', 'err');
      return;
    }
    if (trimmedMedia.length < 4) {
      showToast('URL media wajib diisi.', 'err');
      return;
    }

    setSaving(true);
    try {
      if (form.media_type === 'FOTO') {
        const mediaCheck = await validateMediaUrlLive(trimmedMedia, 'CMS_IMAGE');
        if (!mediaCheck.valid) {
          showToast(`URL Foto Galeri: ${mediaCheck.message}`, 'err');
          return;
        }
      }
      if (form.media_type === 'VIDEO_PROFIL') {
        const videoCheck = await validateMediaUrlLive(trimmedMedia, 'CMS_VIDEO');
        if (!videoCheck.valid) {
          showToast(`URL Video Profil: ${videoCheck.message}`, 'err');
          return;
        }
      }
      if (trimmedThumb) {
        const thumbCheck = await validateMediaUrlLive(trimmedThumb, 'CMS_IMAGE');
        if (!thumbCheck.valid) {
          showToast(`URL Thumbnail: ${thumbCheck.message}`, 'err');
          return;
        }
      }

      const activeEditId = editingId;
      const payload = {
        title: trimmedTitle,
        media_type: form.media_type,
        media_url: trimmedMedia,
        thumbnail_url: trimmedThumb || null,
        description: form.description.trim() || null,
        event_date: form.event_date.trim() || null,
      };
      const res = await fetch('/api/cms/gallery', {
        method: activeEditId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(activeEditId ? { id: activeEditId, ...payload } : payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(data.error || 'Gagal menyimpan media galeri.', 'err');
        return;
      }
      showToast(
        activeEditId ? 'Item galeri berhasil diperbarui.' : 'Item galeri berhasil ditambahkan.'
      );
      setEditingId(null);
      setForm(EMPTY_FORM);
      await loadItems(true);
    } catch {
      showToast('Terjadi kesalahan jaringan saat menyimpan media galeri.', 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(item: GalleryItem) {
    if (!canManage || deletingId) return;
    setDeletingId(item.id);
    try {
      const res = await fetch(`/api/cms/gallery?id=${encodeURIComponent(item.id)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setConfirmDeleteItem(null);
        if (editingId === item.id) {
          setEditingId(null);
          setForm(EMPTY_FORM);
        }
        showToast('Item galeri berhasil dihapus.');
        await loadItems(true);
      } else {
        showToast(data.error || 'Gagal menghapus item galeri.', 'err');
      }
    } catch {
      showToast('Terjadi kesalahan jaringan saat menghapus item galeri.', 'err');
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 min-w-0 overflow-x-clip">
      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          aria-live="polite"
          className={`p-3.5 rounded-2xl border text-xs font-medium flex items-center justify-between gap-2 ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <span className="[overflow-wrap:anywhere]">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0 -mr-1.5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {canManage && (
        <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-emerald-700 shrink-0" />
                <span>{editingId ? 'Edit Item Galeri' : 'Tambah Foto / Video Galeri Publik'}</span>
              </h1>
              <p className="text-xs text-slate-500">
                Kelola dokumentasi foto kegiatan, video profil, dan tautan YouTube yang tampil di halaman /galeri.
              </p>
            </div>
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setForm(EMPTY_FORM);
                }}
                className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition"
              >
                <X className="w-3.5 h-3.5" /> Batal Edit
              </button>
            )}
          </div>

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Judul Kegiatan / Media *
              </label>
              <input
                required
                minLength={2}
                maxLength={200}
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="mis. Wisuda Tahfidz Angkatan 2026"
                className={INPUT_CLASS}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 min-w-0">
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Jenis Media *
                </label>
                <select
                  value={form.media_type}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      media_type: e.target.value as GalleryItem['media_type'],
                    }))
                  }
                  className={INPUT_CLASS}
                >
                  <option value="FOTO">Foto</option>
                  <option value="YOUTUBE">YouTube</option>
                  <option value="VIDEO_PROFIL">Video Profil (MP4/URL)</option>
                </select>
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tanggal Kegiatan
                </label>
                <input
                  type="date"
                  value={form.event_date}
                  onChange={(e) => setForm((prev) => ({ ...prev, event_date: e.target.value }))}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                URL Media (Gambar / YouTube / Video) *
              </label>
              <input
                required
                type="text"
                inputMode="url"
                maxLength={2048}
                value={form.media_url}
                onChange={(e) => setForm((prev) => ({ ...prev, media_url: e.target.value }))}
                placeholder={
                  form.media_type === 'YOUTUBE'
                    ? 'https://www.youtube.com/watch?v=...'
                    : 'https://drive.google.com/file/d/...'
                }
                className={INPUT_CLASS}
              />
              {form.media_type !== 'YOUTUBE' && (
                <DriveUrlStatusBadge
                  url={form.media_url}
                  profile={form.media_type === 'VIDEO_PROFIL' ? 'CMS_VIDEO' : 'CMS_IMAGE'}
                  onStatusChange={setMediaUrlState}
                />
              )}
            </div>
            <div className="min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                URL Thumbnail (Opsional)
              </label>
              <input
                type="text"
                inputMode="url"
                maxLength={2048}
                value={form.thumbnail_url}
                onChange={(e) => setForm((prev) => ({ ...prev, thumbnail_url: e.target.value }))}
                placeholder="https://drive.google.com/file/d/..."
                className={INPUT_CLASS}
              />
              <DriveUrlStatusBadge
                url={form.thumbnail_url}
                profile="CMS_IMAGE"
                onStatusChange={setThumbUrlState}
              />
            </div>
            <div className="sm:col-span-2 min-w-0">
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Deskripsi Singkat
              </label>
              <textarea
                rows={2}
                maxLength={2000}
                value={form.description}
                onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))}
                placeholder="Keterangan singkat dokumentasi..."
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 transition"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <button
                type="submit"
                disabled={saving || isGalleryUrlBlocked}
                aria-busy={saving}
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold transition"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>{editingId ? 'Simpan Perubahan' : 'Publikasikan ke Galeri'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900">Daftar Galeri ({items.length})</h2>
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void loadItems(true)}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} /> Segarkan
          </button>
        </div>

        {loadError && (
          <div
            role="alert"
            className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex flex-wrap items-center justify-between gap-2"
          >
            <span className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{loadError}</span>
            </span>
            {isUnauthorized ? (
              <Link
                href="/login?redirect=/portal/cms/galeri"
                className="min-h-[36px] inline-flex items-center px-3 py-1 rounded-lg bg-emerald-600 text-white font-semibold hover:bg-emerald-700 transition"
              >
                Masuk Kembali
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => void loadItems(false)}
                className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-rose-200 font-semibold hover:bg-rose-100/60 transition"
              >
                Coba Lagi
              </button>
            )}
          </div>
        )}

        {loading ? (
          <div className="py-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            <span>Memuat galeri...</span>
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
            Belum ada item galeri yang dipublikasikan.
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {items.map((item) => (
              <div
                key={item.id}
                className={`modular-card rounded-2xl p-4 space-y-2.5 text-xs border border-slate-200/80 min-w-0 ${
                  editingId === item.id ? 'ring-2 ring-emerald-500/60 border-emerald-400' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 font-bold text-[10px]">
                    {item.media_type === 'FOTO' ? (
                      <ImageIcon className="w-3 h-3" />
                    ) : (
                      <Video className="w-3 h-3" />
                    )}
                    {MEDIA_TYPE_LABELS[item.media_type] || item.media_type}
                  </span>
                  <span className="text-[11px] text-slate-400">{item.event_date || '-'}</span>
                </div>
                <p className="font-bold text-slate-900 line-clamp-2 [overflow-wrap:anywhere]">
                  {item.title}
                </p>
                {item.description && (
                  <p className="text-slate-600 line-clamp-2 [overflow-wrap:anywhere]">
                    {item.description}
                  </p>
                )}
                <p className="text-[11px] text-slate-400 truncate">{item.media_url}</p>
                {canManage && (
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={saving || Boolean(deletingId)}
                      onClick={() => {
                        setEditingId(item.id);
                        setForm({
                          title: item.title,
                          media_type: item.media_type,
                          media_url: item.media_url,
                          thumbnail_url: item.thumbnail_url || '',
                          description: item.description || '',
                          event_date: item.event_date || '',
                        });
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }}
                      className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-emerald-300 text-slate-700 font-semibold disabled:opacity-50 transition"
                    >
                      <Pencil className="w-3 h-3" /> Edit
                    </button>
                    <button
                      type="button"
                      disabled={deletingId === item.id || saving}
                      onClick={() => setConfirmDeleteItem(item)}
                      className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold disabled:opacity-50 transition"
                    >
                      {deletingId === item.id ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Trash2 className="w-3 h-3" />
                      )}
                      Hapus
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmDeleteItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-gallery-title"
          onClick={() => {
            if (!deletingId) setConfirmDeleteItem(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
        >
          <div
            ref={deleteModalRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-3xl bg-white p-5 sm:p-6 shadow-2xl border border-slate-200 space-y-4"
          >
            <h2 id="delete-gallery-title" className="text-base font-bold text-slate-900">
              Hapus Item Galeri?
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed [overflow-wrap:anywhere]">
              Media <strong>&ldquo;{confirmDeleteItem.title}&rdquo;</strong> akan dihapus permanen
              dari galeri publik.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setConfirmDeleteItem(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                aria-busy={Boolean(deletingId)}
                onClick={() => void handleDelete(confirmDeleteItem)}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white text-xs font-semibold transition"
              >
                {deletingId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Ya, Hapus</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
