'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Calendar,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Megaphone,
  Plus,
  Trash2,
} from 'lucide-react';

export interface AlumniBoardPost {
  id: string;
  title: string;
  category: 'BEASISWA' | 'REUNI' | 'LOWONGAN' | 'MENTORING' | 'INFO_ALUMNI';
  content: string;
  event_date: string | null;
  location_or_url: string | null;
  target_audience: 'UMUM' | 'ALUMNI' | 'SISWA_KELAS_AKHIR';
  status: 'PENDING_REVIEW' | 'PUBLISHED' | 'ARCHIVED';
  submitted_by_name: string | null;
  created_at: string;
}

export const BOARD_CATEGORY_LABELS: Record<AlumniBoardPost['category'], string> = {
  BEASISWA: 'Beasiswa',
  REUNI: 'Reuni & Temu Alumni',
  LOWONGAN: 'Lowongan & Magang',
  MENTORING: 'Mentoring / Bimbingan',
  INFO_ALUMNI: 'Info Jejaring Alumni',
};

export function AlumniBoardSection() {
  const [posts, setPosts] = useState<AlumniBoardPost[]>([]);
  const [isStaff, setIsStaff] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [form, setForm] = useState({
    title: '',
    category: 'BEASISWA' as AlumniBoardPost['category'],
    content: '',
    event_date: '',
    location_or_url: '',
    target_audience: 'UMUM' as AlumniBoardPost['target_audience'],
  });

  const loadBoard = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/layanan/alumni/board', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setPosts(Array.isArray(data.posts) ? data.posts : []);
        setIsStaff(Boolean(data.isStaff));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBoard();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadBoard]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/layanan/alumni/board', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          event_date: form.event_date || null,
          location_or_url: form.location_or_url.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ type: 'err', text: data?.error || 'Gagal mengirim info.' });
      } else {
        setFeedback({
          type: 'ok',
          text: data?.message || 'Informasi berhasil disimpan.',
        });
        setForm({
          title: '',
          category: 'BEASISWA',
          content: '',
          event_date: '',
          location_or_url: '',
          target_audience: 'UMUM',
        });
        await loadBoard();
      }
    } catch {
      setFeedback({ type: 'err', text: 'Gagal terhubung ke server.' });
    } finally {
      setSaving(false);
    }
  }

  async function handleModerate(id: string, status: 'PUBLISHED' | 'ARCHIVED') {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/layanan/alumni/board', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      });
      if (res.ok) {
        setFeedback({
          type: 'ok',
          text:
            status === 'PUBLISHED'
              ? 'Info alumni disetujui dan langsung tayang di halaman publik.'
              : 'Info alumni diarsipkan.',
        });
        await loadBoard();
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/layanan/alumni/board?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        await loadBoard();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="glass-card rounded-3xl p-5 sm:p-6 space-y-5">
      <div className="space-y-1">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
          <Megaphone className="w-4 h-4 text-emerald-700" />
          Papan Info Reuni, Beasiswa, &amp; Jejaring Alumni
        </h2>
        <p className="text-xs text-slate-500">
          {isStaff
            ? 'Kelola dan kurasi info reuni, beasiswa, lowongan, atau mentoring alumni. Info berstatus Terbit otomatis tampil di halaman publik /alumni.'
            : 'Ajukan informasi beasiswa, agenda reuni, atau lowongan untuk dibagikan ke adik kelas & sesama alumni (akan dikurasi Admin/Humas/BK sebelum tayang).'}
        </p>
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-xl border text-xs ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3 text-xs"
      >
        <div className="grid sm:grid-cols-2 gap-3">
          <input
            required
            minLength={4}
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="Judul Info (mis. Beasiswa MAN IC / Reuni Akbar Angkatan 2022)"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
          />
          <select
            value={form.category}
            onChange={(e) =>
              setForm({ ...form, category: e.target.value as AlumniBoardPost['category'] })
            }
            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
          >
            {Object.entries(BOARD_CATEGORY_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={form.event_date}
            onChange={(e) => setForm({ ...form, event_date: e.target.value })}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
            title="Tanggal Acara / Batas Pendaftaran (Opsional)"
          />
          <input
            value={form.location_or_url}
            onChange={(e) => setForm({ ...form, location_or_url: e.target.value })}
            placeholder="Lokasi acara atau URL pendaftaran (opsional)"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
          />
        </div>
        <textarea
          required
          minLength={10}
          rows={2}
          value={form.content}
          onChange={(e) => setForm({ ...form, content: e.target.value })}
          placeholder="Tuliskan detail syarat, jadwal, atau informasi penting..."
          className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white"
        />
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-semibold"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
          {isStaff ? 'Terbitkan Info' : 'Ajukan Info ke Kurator'}
        </button>
      </form>

      {loading ? (
        <div className="py-6 text-center text-xs text-slate-400">Memuat papan info alumni...</div>
      ) : posts.length === 0 ? (
        <p className="text-xs text-slate-500 text-center py-4">
          Belum ada informasi pada papan alumni.
        </p>
      ) : (
        <div className="grid sm:grid-cols-2 gap-3">
          {posts.map((item) => (
            <article
              key={item.id}
              className="p-4 rounded-2xl border border-slate-200/80 bg-white space-y-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-bold text-[10px]">
                  {BOARD_CATEGORY_LABELS[item.category]}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                    item.status === 'PUBLISHED'
                      ? 'bg-sky-50 text-sky-700'
                      : item.status === 'PENDING_REVIEW'
                      ? 'bg-amber-50 text-amber-800'
                      : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {item.status === 'PUBLISHED'
                    ? 'Terbit Publik'
                    : item.status === 'PENDING_REVIEW'
                    ? 'Menunggu Kurasi'
                    : 'Arsip'}
                </span>
              </div>
              <h3 className="font-bold text-slate-900 text-sm">{item.title}</h3>
              <p className="text-slate-600 leading-relaxed whitespace-pre-line">{item.content}</p>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 pt-1">
                {item.event_date && (
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3 h-3 text-emerald-600" />
                    {item.event_date}
                  </span>
                )}
                {item.location_or_url && (
                  /^https?:\/\//i.test(item.location_or_url) ? (
                    <a
                      href={item.location_or_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Buka Tautan
                    </a>
                  ) : (
                    <span>Lokasi: {item.location_or_url}</span>
                  )
                )}
              </div>
              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <span className="text-[10px] text-slate-400">
                  Oleh: {item.submitted_by_name || 'Alumni'}
                </span>
                <div className="flex items-center gap-1.5">
                  {isStaff && item.status === 'PENDING_REVIEW' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleModerate(item.id, 'PUBLISHED')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-semibold"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      Setujui
                    </button>
                  )}
                  {isStaff && item.status === 'PUBLISHED' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleModerate(item.id, 'ARCHIVED')}
                      className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-[11px] font-semibold hover:bg-slate-50"
                    >
                      Arsipkan
                    </button>
                  )}
                  {(isStaff || item.status === 'PENDING_REVIEW') && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleDelete(item.id)}
                      className="p-1 rounded-lg text-rose-600 hover:bg-rose-50"
                      title="Hapus"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
