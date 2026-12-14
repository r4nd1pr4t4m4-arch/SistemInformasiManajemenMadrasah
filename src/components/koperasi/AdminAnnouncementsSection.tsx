'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Edit3,
  Megaphone,
  Plus,
  Power,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';

interface AnnouncementRow {
  id: string;
  title: string;
  content: string;
  priority: 'MENDESAK' | 'PENTING' | 'BIASA';
  audience: 'SEMUA' | 'ANGGOTA_SAJA';
  expires_at: string | null;
  is_active: boolean;
  created_at: string;
}

function createInitialForm() {
  return {
    id: '',
    title: '',
    content: '',
    priority: 'BIASA' as AnnouncementRow['priority'],
    audience: 'SEMUA' as AnnouncementRow['audience'],
    expires_at: '',
    is_active: true,
  };
}

function formatDateSafe(val?: string | null): string {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminAnnouncementsSection({
  onToast,
}: {
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const router = useRouter();
  const [rows, setRows] = useState<AnnouncementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'AKTIF' | 'NONAKTIF'>('ALL');

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(createInitialForm);
  const [busy, setBusy] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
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
      const res = await fetch('/api/koperasi/announcements', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        redirectExpired();
        return;
      }

      const d = await parseJsonSafe<{ announcements?: AnnouncementRow[]; error?: string }>(res);
      if (!res.ok) {
        setLoadError(d?.error || 'Gagal memuat daftar pengumuman.');
        return;
      }

      setRows(Array.isArray(d?.announcements) ? d.announcements : []);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat daftar pengumuman.');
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
    };
  }, [load]);

  const closeModal = useCallback(() => {
    if (busyRef.current) return;
    setModalOpen(false);
    setForm(createInitialForm());
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        closeModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [modalOpen, closeModal]);

  const save = async () => {
    if (busyRef.current) return;
    if (form.title.trim().length < 3) {
      onToast('Judul pengumuman minimal 3 karakter.', 'error');
      return;
    }
    if (form.content.trim().length < 5) {
      onToast('Isi pengumuman minimal 5 karakter.', 'error');
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const res = await fetch('/api/koperasi/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          id: form.id || null,
          title: form.title.trim(),
          content: form.content.trim(),
          expires_at: form.expires_at || null,
        }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal menyimpan pengumuman.', 'error');
        return;
      }
      onToast(d?.message || 'Pengumuman berhasil disimpan.', 'success');
      setModalOpen(false);
      setForm(createInitialForm());
      void load();
    } catch {
      onToast('Koneksi terputus saat menyimpan pengumuman.', 'error');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const toggleActive = async (a: AnnouncementRow) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setTogglingId(a.id);
    try {
      const res = await fetch('/api/koperasi/announcements', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: a.id, is_active: !a.is_active }),
      });
      if (res.status === 401) {
        redirectExpired();
        return;
      }
      const d = await parseJsonSafe<{ message?: string; error?: string }>(res);
      if (!res.ok) {
        onToast(d?.error || 'Gagal mengubah status pengumuman.', 'error');
        return;
      }
      onToast(d?.message || 'Status pengumuman diperbarui.', 'success');
      void load();
    } catch {
      onToast('Koneksi terputus saat mengubah status pengumuman.', 'error');
    } finally {
      busyRef.current = false;
      setTogglingId(null);
    }
  };

  const q = search.trim().toLowerCase();
  const filtered = rows.filter((a) => {
    if (priorityFilter !== 'ALL' && a.priority !== priorityFilter) return false;
    if (statusFilter === 'AKTIF' && !a.is_active) return false;
    if (statusFilter === 'NONAKTIF' && a.is_active) return false;
    if (q) {
      const hay = `${a.title} ${a.content} ${a.priority} ${a.audience}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const activeCount = rows.filter((r) => r.is_active).length;
  const hasFilter = Boolean(q || priorityFilter !== 'ALL' || statusFilter !== 'ALL');

  const priorityBadgeClass = (p: AnnouncementRow['priority']) => {
    if (p === 'MENDESAK') return 'bg-rose-100 text-rose-800';
    if (p === 'PENTING') return 'bg-amber-100 text-amber-800';
    return 'bg-slate-100 text-slate-700';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Pengumuman &amp; Informasi Koperasi</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {loading
              ? 'Memuat daftar pengumuman...'
              : `${rows.length} total pengumuman • ${activeCount} aktif`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => {
              setForm(createInitialForm());
              setModalOpen(true);
            }}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" /> Tambah Pengumuman
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative w-full sm:min-w-[220px] sm:flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari judul atau isi pengumuman..."
            aria-label="Cari pengumuman"
            className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            aria-label="Filter prioritas pengumuman"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="ALL">Semua Prioritas</option>
            <option value="MENDESAK">Mendesak</option>
            <option value="PENTING">Penting</option>
            <option value="BIASA">Biasa</option>
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'AKTIF' | 'NONAKTIF')}
            aria-label="Filter status pengumuman"
            className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
          >
            <option value="ALL">Semua Status</option>
            <option value="AKTIF">Aktif</option>
            <option value="NONAKTIF">Nonaktif</option>
          </select>
        </div>
        {hasFilter && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setPriorityFilter('ALL');
              setStatusFilter('ALL');
            }}
            className="min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100"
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

      <div className="space-y-3">
        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white p-4" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <Megaphone className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-2 text-xs font-semibold text-slate-600">
              {hasFilter ? 'Tidak ada pengumuman yang cocok dengan filter.' : 'Belum ada pengumuman.'}
            </p>
          </div>
        ) : (
          filtered.map((a) => (
            <div
              key={a.id}
              className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                  <Megaphone className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                  <span className={`rounded-md px-2 py-0.5 ${priorityBadgeClass(a.priority)}`}>
                    {a.priority}
                  </span>
                  <span className="rounded-md bg-slate-50 px-2 py-0.5 text-slate-600">
                    {a.audience === 'ANGGOTA_SAJA' ? 'Anggota Saja' : 'Publik & Anggota'}
                  </span>
                  <span
                    className={`rounded-md px-2 py-0.5 ${
                      a.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {a.is_active ? 'Aktif' : 'Nonaktif'}
                  </span>
                </div>
                <p className="break-words text-sm font-bold text-slate-900">{a.title}</p>
                <p className="break-words text-xs leading-relaxed text-slate-600">{a.content}</p>
                <p className="text-[11px] text-slate-400">
                  Dibuat: {formatDateSafe(a.created_at)}
                  {a.expires_at ? ` • Kedaluwarsa: ${formatDateSafe(a.expires_at)}` : ''}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setForm({
                      id: a.id,
                      title: a.title,
                      content: a.content,
                      priority: a.priority,
                      audience: a.audience,
                      expires_at: a.expires_at ? a.expires_at.slice(0, 10) : '',
                      is_active: a.is_active,
                    });
                    setModalOpen(true);
                  }}
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 sm:flex-none"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Edit
                </button>
                <button
                  type="button"
                  disabled={togglingId === a.id || busy}
                  onClick={() => void toggleActive(a)}
                  className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 sm:flex-none"
                >
                  <Power className="h-3.5 w-3.5" />
                  {togglingId === a.id ? 'Memproses...' : a.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
              </div>
            </div>
          ))
        )}
      </div>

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
            aria-labelledby="koperasi-announcement-modal-title"
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 id="koperasi-announcement-modal-title" className="text-sm font-bold text-slate-900">
                {form.id ? 'Edit Pengumuman' : 'Tambah Pengumuman'}
              </h3>
              <button
                type="button"
                onClick={closeModal}
                disabled={busy}
                aria-label="Tutup modal pengumuman"
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto px-5 py-4 space-y-3">
              <div>
                <label className="mb-1 block font-semibold text-slate-700">Judul Pengumuman</label>
                <input
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="Minimal 3 karakter"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">Isi Pengumuman</label>
                <textarea
                  rows={4}
                  value={form.content}
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                  placeholder="Minimal 5 karakter..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Prioritas</label>
                  <select
                    value={form.priority}
                    onChange={(e) =>
                      setForm({ ...form, priority: e.target.value as AnnouncementRow['priority'] })
                    }
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="BIASA">BIASA</option>
                    <option value="PENTING">PENTING</option>
                    <option value="MENDESAK">MENDESAK</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-700">Audiens</label>
                  <select
                    value={form.audience}
                    onChange={(e) =>
                      setForm({ ...form, audience: e.target.value as AnnouncementRow['audience'] })
                    }
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="SEMUA">SEMUA (Publik &amp; Anggota)</option>
                    <option value="ANGGOTA_SAJA">ANGGOTA SAJA</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block font-semibold text-slate-700">
                  Tanggal Kedaluwarsa (Opsional)
                </label>
                <input
                  type="date"
                  value={form.expires_at}
                  onChange={(e) => setForm({ ...form, expires_at: e.target.value })}
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
                <span>Pengumuman Aktif (ditampilkan ke audiens)</span>
              </label>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeModal}
                disabled={busy}
                className="min-h-[42px] rounded-xl border border-slate-300 px-4 py-2 font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy || form.title.trim().length < 3 || form.content.trim().length < 5}
                onClick={() => void save()}
                className="min-h-[42px] rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
