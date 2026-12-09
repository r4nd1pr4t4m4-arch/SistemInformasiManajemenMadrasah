'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  Image as ImageIcon,
  Loader2,
  LogIn,
  Music,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { paginateItems } from '@/lib/cbt/bank-soal-helpers';
import {
  CBT_MEDIA_MAX_BATCH_FILES,
  canDeleteMediaAsset,
  computeMediaFolderStats,
  filterMediaAssetsByScope,
  formatMediaBytes,
  validateClientMediaFile,
  type CbtMediaAssetRow,
} from '@/lib/cbt/media-helpers';
import {
  ConfirmDeleteMediaModal,
  MediaPreviewModal,
} from '@/components/portal/cbt/media-modals';
import {
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export default function CbtMediaGalleryPage() {
  const { user, loading: sessionLoading, hasPermission } = usePortalSession();
  const canManageMedia = hasPermission(PERMISSIONS.CBT_TEACHER_MANAGE);
  const isAdminManager = hasPermission(PERMISSIONS.CBT_ADMIN_MANAGE);
  const currentUserId = user?.userId ?? null;

  const [authState, setAuthState] = useState<'OK' | 'UNAUTHENTICATED' | 'FORBIDDEN'>('OK');
  const [tab, setTab] = useState<'IMAGE' | 'AUDIO'>('IMAGE');
  const [scope, setScope] = useState<'ALL' | 'MINE'>('ALL');
  const [assets, setAssets] = useState<CbtMediaAssetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [r2Configured, setR2Configured] = useState(true);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [previewAsset, setPreviewAsset] = useState<CbtMediaAssetRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CbtMediaAssetRow | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const reqIdRef = useRef(0);
  const uploadingRef = useRef(false);
  const deletingRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  const handleApiAuthError = useCallback(
    (status: number, lockPageOn403 = true): boolean => {
      if (status === 401) {
        clearPortalSessionCache();
        setAuthState('UNAUTHENTICATED');
        setAssets([]);
        setPreviewAsset(null);
        setDeleteTarget(null);
        return true;
      }
      if (status === 403 && lockPageOn403) {
        setAuthState('FORBIDDEN');
        setAssets([]);
        setPreviewAsset(null);
        setDeleteTarget(null);
        return true;
      }
      return false;
    },
    [setPreviewAsset, setDeleteTarget]
  );

  const loadAssets = useCallback(async () => {
    if (!canManageMedia) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = ++reqIdRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ type: tab });
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim());
      const res = await fetch(`/api/cbt/media?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status, true)) return;

      const json = (await res.json().catch(() => ({}))) as {
        assets?: CbtMediaAssetRow[];
        r2Configured?: boolean;
        message?: string;
        error?: string;
        configured?: boolean;
      };
      if (reqId !== reqIdRef.current) return;

      setR2Configured(json.r2Configured !== false);
      if (!res.ok) {
        setLoadError(json.error || json.message || 'Gagal memuat galeri media CBT.');
        setAssets([]);
        return;
      }
      if (json.configured === false) {
        setLoadError(json.message || 'DB-3 CBT belum dikonfigurasi.');
      }
      setAssets(json.assets || []);
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === reqIdRef.current) {
        setLoadError('Koneksi jaringan bermasalah saat memuat galeri media CBT.');
      }
    } finally {
      if (reqId === reqIdRef.current) {
        setLoading(false);
      }
    }
  }, [canManageMedia, tab, debouncedSearch, handleApiAuthError]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [search]);

  useEffect(() => {
    if (sessionLoading || !user || !canManageMedia) return;
    const id = window.setTimeout(() => {
      void loadAssets();
    }, 0);
    return () => window.clearTimeout(id);
  }, [sessionLoading, user, canManageMedia, loadAssets]);

  const scopedAssets = useMemo(
    () => filterMediaAssetsByScope(assets, scope, currentUserId),
    [assets, scope, currentUserId]
  );

  const folderStats = useMemo(
    () => computeMediaFolderStats(assets, currentUserId),
    [assets, currentUserId]
  );

  const paginatedAssets = useMemo(
    () => paginateItems(scopedAssets, page, pageSize),
    [scopedAssets, page, pageSize]
  );

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const rawFiles = Array.from(e.target.files || []);
    e.target.value = '';
    if (!canManageMedia || !r2Configured || rawFiles.length === 0 || uploadingRef.current) return;

    const trimmedOverLimit = rawFiles.length > CBT_MEDIA_MAX_BATCH_FILES;
    const filesToProcess = rawFiles.slice(0, CBT_MEDIA_MAX_BATCH_FILES);

    const validFiles: File[] = [];
    const clientErrors: string[] = [];
    for (const file of filesToProcess) {
      const errMsg = validateClientMediaFile(file, tab);
      if (errMsg) {
        clientErrors.push(errMsg);
      } else {
        validFiles.push(file);
      }
    }

    if (validFiles.length === 0) {
      setToast({
        type: 'err',
        text: clientErrors[0] || 'Tidak ada berkas valid yang siap diunggah.',
      });
      return;
    }

    uploadingRef.current = true;
    setUploading(true);
    setUploadProgress({ current: 0, total: validFiles.length });
    setToast(null);

    let okCount = 0;
    let lastErr = clientErrors[0] || '';
    try {
      for (let i = 0; i < validFiles.length; i += 1) {
        const f = validFiles[i];
        setUploadProgress({ current: i + 1, total: validFiles.length });
        const fd = new FormData();
        fd.append('file', f);
        fd.append('title', f.name);
        try {
          const res = await fetch('/api/cbt/media', { method: 'POST', body: fd });
          if (handleApiAuthError(res.status, true)) {
            return;
          }
          const json = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
          };
          if (res.ok && json.ok) {
            okCount += 1;
          } else {
            lastErr = json.error || 'Gagal mengunggah berkas.';
          }
        } catch {
          lastErr = 'Kesalahan jaringan saat mengunggah berkas.';
        }
      }

      const notes: string[] = [];
      if (trimmedOverLimit) {
        notes.push(`maksimal ${CBT_MEDIA_MAX_BATCH_FILES} berkas per unggahan`);
      }
      if (clientErrors.length > 0) {
        notes.push(`${clientErrors.length} berkas dilewati karena tidak memenuhi syarat`);
      } else if (lastErr && okCount > 0) {
        notes.push(lastErr);
      }

      if (okCount > 0) {
        setToast({
          type: 'ok',
          text: `${okCount} berkas berhasil diunggah ke Cloudflare R2${
            notes.length > 0 ? ` (${notes.join('; ')})` : '.'
          }`,
        });
        setPage(1);
        await loadAssets();
      } else if (lastErr) {
        setToast({ type: 'err', text: lastErr });
      }
    } finally {
      uploadingRef.current = false;
      setUploading(false);
      setUploadProgress(null);
    }
  }

  function requestDeleteAsset(asset: CbtMediaAssetRow) {
    if (!canManageMedia) return;
    if (!canDeleteMediaAsset(asset, currentUserId, isAdminManager)) {
      setToast({
        type: 'err',
        text: 'Anda hanya dapat menghapus media yang Anda unggah sendiri.',
      });
      return;
    }
    setDeleteTarget(asset);
  }

  async function handleConfirmDelete() {
    if (!canManageMedia || !deleteTarget || deletingRef.current) return;
    if (!canDeleteMediaAsset(deleteTarget, currentUserId, isAdminManager)) {
      setDeleteTarget(null);
      setToast({
        type: 'err',
        text: 'Anda hanya dapat menghapus media yang Anda unggah sendiri.',
      });
      return;
    }

    deletingRef.current = true;
    setDeleting(true);
    setToast(null);
    const target = deleteTarget;
    try {
      const res = await fetch(`/api/cbt/media?id=${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
      });
      if (handleApiAuthError(res.status, false)) return;
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menghapus media.' });
        return;
      }

      setDeleteTarget(null);
      setPreviewAsset((prev) => (prev?.id === target.id ? null : prev));
      setToast({ type: 'ok', text: `Media "${target.title}" berhasil dihapus.` });
      await loadAssets();
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat menghapus media.' });
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  async function handleCopy(asset: CbtMediaAssetRow) {
    try {
      await navigator.clipboard.writeText(asset.file_url);
      setCopiedId(asset.id);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
      }, 1800);
    } catch {
      setToast({
        type: 'err',
        text: 'Browser tidak mengizinkan salin clipboard otomatis. Buka detail media untuk menyalin URL manual.',
      });
    }
  }

  if (sessionLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-20 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-52 rounded-2xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (authState === 'UNAUTHENTICATED' || !user) {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white rounded-2xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base font-bold text-slate-900">Sesi Login Diperlukan</h1>
          <p className="text-xs text-slate-600">
            Sesi akun Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali untuk
            mengelola Galeri Media CBT.
          </p>
        </div>
        <Link
          href="/login?next=/portal/cbt/media"
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
        >
          <LogIn className="w-4 h-4" />
          Masuk ke Portal
        </Link>
      </div>
    );
  }

  if (authState === 'FORBIDDEN' || !canManageMedia) {
    return (
      <PermissionDeniedState
        title="Akses Galeri Media CBT Dibatasi"
        description="Hanya Guru pengampu, Wali Kelas, Waka Kurikulum, Operator, atau Superadmin yang dapat mengakses Galeri Gambar & Audio R2."
        currentRoles={user.roles}
        backHref="/portal/cbt"
        backLabel="Kembali ke Dashboard CBT"
      />
    );
  }

  return (
    <div className="space-y-5 max-w-full overflow-x-hidden">
      {/* Header & Folder Tabs */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
            Galeri Gambar &amp; Audio Soal CBT (Cloudflare R2)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Unggah gambar ilustrasi (maks 5 MB) atau audio listening (maks 15 MB) untuk disisipkan
            ke Bank Soal.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/portal/cbt"
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            CBT
          </Link>
          <button
            type="button"
            onClick={() => {
              setTab('IMAGE');
              setPage(1);
            }}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              tab === 'IMAGE'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            Folder Gambar
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('AUDIO');
              setPage(1);
            }}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
              tab === 'AUDIO'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Music className="w-3.5 h-3.5" />
            Folder Audio
          </button>
        </div>
      </div>

      {!r2Configured && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>Cloudflare R2 belum dikonfigurasi pada environment variables.</span>
        </div>
      )}

      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border p-3.5 text-xs flex items-start justify-between gap-2.5 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAssets()}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-semibold shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Coba Lagi
          </button>
        </div>
      )}

      {/* Upload, Scope Filter & Search Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Cari nama ${tab === 'IMAGE' ? 'gambar' : 'audio'}...`}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label
              className={`min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold transition ${
                uploading || !r2Configured
                  ? 'opacity-50 cursor-not-allowed pointer-events-none'
                  : 'hover:bg-emerald-700 cursor-pointer'
              }`}
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>
                {uploading && uploadProgress
                  ? `Mengunggah ${uploadProgress.current}/${uploadProgress.total}...`
                  : `Unggah ${tab === 'IMAGE' ? 'Gambar' : 'Audio'}`}
              </span>
              <input
                type="file"
                multiple
                accept={tab === 'IMAGE' ? 'image/*' : 'audio/*'}
                onChange={handleFileChange}
                disabled={uploading || !r2Configured}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={() => void loadAssets()}
              disabled={loading}
              aria-label="Muat ulang daftar media"
              className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setScope('ALL');
                setPage(1);
              }}
              className={`min-h-[32px] px-3 py-1 rounded-lg font-semibold border transition ${
                scope === 'ALL'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              Semua Media ({folderStats.totalCount})
            </button>
            <button
              type="button"
              onClick={() => {
                setScope('MINE');
                setPage(1);
              }}
              className={`min-h-[32px] px-3 py-1 rounded-lg font-semibold border transition ${
                scope === 'MINE'
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              Unggahan Saya ({folderStats.ownedCount})
            </button>
          </div>
          <span className="text-slate-500 font-medium">
            Total ukuran folder: <strong className="text-slate-800">{formatMediaBytes(folderStats.totalBytes)}</strong>
          </span>
        </div>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
        </div>
      ) : scopedAssets.length === 0 ? (
        debouncedSearch.trim() || (scope === 'MINE' && assets.length > 0) ? (
          <NoSearchResultState
            compact
            query={debouncedSearch.trim() || undefined}
            title="Media Tidak Ditemukan"
            description="Tidak ada berkas media yang sesuai dengan pencarian atau filter kepemilikan saat ini."
            onReset={() => {
              setSearch('');
              setScope('ALL');
              setPage(1);
            }}
          />
        ) : (
          <div className="bg-white rounded-2xl border border-slate-200/80 py-16 px-4 text-center text-xs text-slate-500">
            Belum ada berkas {tab === 'IMAGE' ? 'gambar' : 'audio'} di galeri CBT.
          </div>
        )
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {paginatedAssets.items.map((asset) => {
              const canDelete = canDeleteMediaAsset(asset, currentUserId, isAdminManager);
              const isOwner = Boolean(currentUserId && asset.uploaded_by === currentUserId);
              const resolvedUrl = resolveCbtMediaUrl(asset.file_url, asset.asset_type);

              return (
                <div
                  key={asset.id}
                  className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden flex flex-col shadow-2xs"
                >
                  {asset.asset_type === 'IMAGE' ? (
                    <button
                      type="button"
                      onClick={() => setPreviewAsset(asset)}
                      aria-label={`Pratinjau gambar ${asset.title}`}
                      className="group relative aspect-video bg-slate-100 overflow-hidden flex items-center justify-center focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-600"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={resolvedUrl}
                        alt={asset.title}
                        className="w-full h-full object-contain group-hover:scale-[1.02] transition-transform"
                      />
                      <span className="absolute bottom-2 right-2 px-2 py-1 rounded-lg bg-slate-900/75 text-white text-[10px] font-semibold opacity-0 group-hover:opacity-100 group-focus:opacity-100 transition inline-flex items-center gap-1">
                        <Eye className="w-3 h-3" />
                        Pratinjau
                      </span>
                    </button>
                  ) : (
                    <div className="p-4 bg-slate-50 border-b border-slate-100">
                      <audio
                        controls
                        preload="metadata"
                        src={resolvedUrl}
                        className="w-full max-w-full h-9"
                      />
                    </div>
                  )}

                  <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-start justify-between gap-1.5">
                        <p className="text-xs font-bold text-slate-900 truncate" title={asset.title}>
                          {asset.title}
                        </p>
                        {isOwner && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-800 text-[9px] font-bold shrink-0">
                            Milik Anda
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 mt-0.5 truncate">
                        {formatMediaBytes(asset.file_size)} · {asset.uploaded_by_name || 'Guru/Admin'}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleCopy(asset)}
                        className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
                      >
                        {copiedId === asset.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" /> Tersalin
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" /> Salin URL
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewAsset(asset)}
                        className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
                        title="Lihat detail & pratinjau"
                        aria-label={`Detail media ${asset.title}`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() => requestDeleteAsset(asset)}
                          className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 disabled:opacity-40"
                          title="Hapus media"
                          aria-label={`Hapus media ${asset.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {paginatedAssets.totalItems > pageSize && (
            <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Menampilkan {paginatedAssets.startIndex + 1}–{paginatedAssets.endIndex} dari{' '}
                {paginatedAssets.totalItems} media
              </span>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Jumlah media per halaman"
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value) || 12);
                    setPage(1);
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                >
                  <option value={12}>12 / hal</option>
                  <option value={24}>24 / hal</option>
                  <option value={48}>48 / hal</option>
                </select>
                <button
                  type="button"
                  disabled={paginatedAssets.currentPage <= 1}
                  onClick={() => setPage(Math.max(1, paginatedAssets.currentPage - 1))}
                  aria-label="Halaman media sebelumnya"
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-semibold">
                  {paginatedAssets.currentPage}/{paginatedAssets.totalPages}
                </span>
                <button
                  type="button"
                  disabled={paginatedAssets.currentPage >= paginatedAssets.totalPages}
                  onClick={() =>
                    setPage(Math.min(paginatedAssets.totalPages, paginatedAssets.currentPage + 1))
                  }
                  aria-label="Halaman media berikutnya"
                  className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modals */}
      <MediaPreviewModal
        asset={previewAsset}
        copied={Boolean(previewAsset && copiedId === previewAsset.id)}
        canDelete={
          previewAsset
            ? canDeleteMediaAsset(previewAsset, currentUserId, isAdminManager)
            : false
        }
        onCopy={(asset) => void handleCopy(asset)}
        onRequestDelete={(asset) => requestDeleteAsset(asset)}
        onClose={() => setPreviewAsset(null)}
      />

      <ConfirmDeleteMediaModal
        asset={deleteTarget}
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
