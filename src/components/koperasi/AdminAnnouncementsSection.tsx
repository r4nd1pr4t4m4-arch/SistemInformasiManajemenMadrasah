'use client';

import { useCallback, useEffect, useState } from 'react';
import { Megaphone, Plus, Power, X } from 'lucide-react';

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

export function AdminAnnouncementsSection({
  onToast,
}: {
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [rows, setRows] = useState<AnnouncementRow[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({
    id: '',
    title: '',
    content: '',
    priority: 'BIASA' as AnnouncementRow['priority'],
    audience: 'SEMUA' as AnnouncementRow['audience'],
    expires_at: '',
    is_active: true,
  });

  const load = useCallback(async () => {
    const res = await fetch('/api/koperasi/announcements', { cache: 'no-store' });
    const d = await res.json();
    if (res.ok) setRows(d.announcements || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    const res = await fetch('/api/koperasi/announcements', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, id: form.id || null, expires_at: form.expires_at || null }),
    });
    const d = await res.json();
    if (!res.ok) return onToast(d.error || 'Gagal menyimpan pengumuman.', 'error');
    onToast(d.message, 'success');
    setModalOpen(false);
    load();
  };

  const toggleActive = async (a: AnnouncementRow) => {
    const res = await fetch('/api/koperasi/announcements', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: a.id, is_active: !a.is_active }),
    });
    const d = await res.json();
    if (res.ok) {
      onToast(d.message, 'success');
      load();
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => {
            setForm({
              id: '',
              title: '',
              content: '',
              priority: 'BIASA',
              audience: 'SEMUA',
              expires_at: '',
              is_active: true,
            });
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white"
        >
          <Plus className="h-4 w-4" /> Tambah Pengumuman
        </button>
      </div>

      <div className="space-y-3">
        {rows.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
            Belum ada pengumuman.
          </p>
        ) : (
          rows.map((a) => (
            <div key={a.id} className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex items-center gap-2 text-[11px] font-bold">
                  <Megaphone className="h-3.5 w-3.5 text-emerald-600" />
                  <span>{a.priority}</span>
                  <span className="text-slate-400">•</span>
                  <span className="text-slate-600">{a.audience}</span>
                  <span className="text-slate-400">•</span>
                  <span className={a.is_active ? 'text-emerald-700' : 'text-slate-400'}>
                    {a.is_active ? 'Aktif' : 'Nonaktif'}
                  </span>
                </div>
                <p className="font-bold text-slate-900 mt-1">{a.title}</p>
                <p className="text-xs text-slate-600 mt-0.5">{a.content}</p>
              </div>
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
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
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold"
                >
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => toggleActive(a)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold"
                >
                  <Power className="h-3.5 w-3.5" /> {a.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">{form.id ? 'Edit Pengumuman' : 'Tambah Pengumuman'}</h3>
              <button type="button" onClick={() => setModalOpen(false)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <input
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              placeholder="Judul pengumuman"
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            />
            <textarea
              rows={4}
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              placeholder="Isi pengumuman..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value as AnnouncementRow['priority'] })}
                className="rounded-xl border border-slate-300 px-3 py-2"
              >
                <option value="BIASA">BIASA</option>
                <option value="PENTING">PENTING</option>
                <option value="MENDESAK">MENDESAK</option>
              </select>
              <select
                value={form.audience}
                onChange={(e) => setForm({ ...form, audience: e.target.value as AnnouncementRow['audience'] })}
                className="rounded-xl border border-slate-300 px-3 py-2"
              >
                <option value="SEMUA">SEMUA (Publik & Anggota)</option>
                <option value="ANGGOTA_SAJA">ANGGOTA SAJA</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={save}
                className="rounded-xl bg-emerald-600 px-5 py-2 font-bold text-white"
              >
                Simpan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
