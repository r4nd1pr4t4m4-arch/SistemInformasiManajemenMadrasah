'use client';

import { useCallback, useEffect, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Image as ImageIcon,
  Loader2,
  Music,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { resolveCbtMediaUrl } from '@/lib/cbt/media-url';

interface MediaAsset {
  id: string;
  asset_type: 'IMAGE' | 'AUDIO';
  title: string;
  file_url: string;
  mime_type: string;
  file_size: number;
  uploaded_by_name: string | null;
  created_at: string;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function CbtMediaGalleryPage() {
  const [tab, setTab] = useState<'IMAGE' | 'AUDIO'>('IMAGE');
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [r2Configured, setR2Configured] = useState(true);
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ type: tab });
      if (search.trim()) params.set('search', search.trim());
      const res = await fetch(`/api/cbt/media?${params.toString()}`, { cache: 'no-store' });
      const json = (await res.json()) as {
        assets?: MediaAsset[];
        r2Configured?: boolean;
        message?: string;
        configured?: boolean;
      };
      setR2Configured(json.r2Configured !== false);
      if (json.configured === false) {
        setToast({ type: 'err', text: json.message || 'DB-3 CBT belum dikonfigurasi.' });
      }
      setAssets(json.assets || []);
    } finally {
      setLoading(false);
    }
  }, [tab, search]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadAssets();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadAssets]);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploading(true);
    setToast(null);
    let okCount = 0;
    let lastErr = '';
    for (const f of files) {
      const fd = new FormData();
      fd.append('file', f);
      fd.append('title', f.name);
      try {
        const res = await fetch('/api/cbt/media', { method: 'POST', body: fd });
        const json = (await res.json()) as { ok?: boolean; error?: string };
        if (res.ok && json.ok) okCount += 1;
        else lastErr = json.error || 'Gagal unggah';
      } catch {
        lastErr = 'Kesalahan jaringan saat unggah.';
      }
    }
    e.target.value = '';
    setUploading(false);
    if (okCount > 0) {
      setToast({
        type: 'ok',
        text: `${okCount} berkas berhasil diunggah ke Cloudflare R2.${lastErr ? ` (${lastErr})` : ''}`,
      });
      await loadAssets();
    } else if (lastErr) {
      setToast({ type: 'err', text: lastErr });
    }
  }

  async function handleDelete(asset: MediaAsset) {
    if (!window.confirm(`Hapus media "${asset.title}" secara permanen dari R2?`)) return;
    const res = await fetch(`/api/cbt/media?id=${encodeURIComponent(asset.id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setToast({ type: 'ok', text: `Media "${asset.title}" berhasil dihapus.` });
      await loadAssets();
    } else {
      const json = (await res.json()) as { error?: string };
      setToast({ type: 'err', text: json.error || 'Gagal menghapus media.' });
    }
  }

  function handleCopy(asset: MediaAsset) {
    void navigator.clipboard.writeText(asset.file_url);
    setCopiedId(asset.id);
    setTimeout(() => setCopiedId(null), 1800);
  }

  return (
    <div className="space-y-5">
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
            Galeri Gambar &amp; Audio Soal CBT (Cloudflare R2)
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Unggah gambar ilustrasi (maks 5 MB) atau audio listening (maks 15 MB) untuk disisipkan ke Bank Soal.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setTab('IMAGE')}
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold ${
              tab === 'IMAGE'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            Folder Gambar
          </button>
          <button
            type="button"
            onClick={() => setTab('AUDIO')}
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold ${
              tab === 'AUDIO'
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            <Music className="w-3.5 h-3.5" />
            Folder Audio
          </button>
        </div>
      </div>

      {!r2Configured && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>Cloudflare R2 belum dikonfigurasi pada environment variables.</span>
        </div>
      )}

      {toast && (
        <div
          className={`rounded-2xl border p-3.5 text-xs flex items-center gap-2 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Upload & Search Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Cari nama ${tab === 'IMAGE' ? 'gambar' : 'audio'}...`}
            className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
          />
        </div>
        <div className="flex items-center gap-2">
          <label className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer transition">
            {uploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            <span>Unggah {tab === 'IMAGE' ? 'Gambar' : 'Audio'}</span>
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
            className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
        </div>
      ) : assets.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200/80 py-16 text-center text-xs text-slate-400">
          Belum ada berkas {tab === 'IMAGE' ? 'gambar' : 'audio'} di galeri CBT.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {assets.map((asset) => (
            <div
              key={asset.id}
              className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden flex flex-col"
            >
              {asset.asset_type === 'IMAGE' ? (
                <div className="aspect-video bg-slate-100 overflow-hidden flex items-center justify-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={resolveCbtMediaUrl(asset.file_url, 'IMAGE')}
                    alt={asset.title}
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : (
                <div className="p-4 bg-slate-50 border-b border-slate-100">
                  <audio
                    controls
                    preload="metadata"
                    src={resolveCbtMediaUrl(asset.file_url, 'AUDIO')}
                    className="w-full h-9"
                  />
                </div>
              )}
              <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-slate-900 truncate" title={asset.title}>
                    {asset.title}
                  </p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {formatBytes(asset.file_size)} · {asset.uploaded_by_name || 'Guru/Admin'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => handleCopy(asset)}
                    className="flex-1 min-h-[32px] inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700"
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
                    onClick={() => void handleDelete(asset)}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700"
                    title="Hapus media"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
