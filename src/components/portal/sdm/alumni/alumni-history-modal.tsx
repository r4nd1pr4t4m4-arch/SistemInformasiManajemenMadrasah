'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Clock, Loader2, Plus, Trash2, X } from 'lucide-react';
import {
  ACTIVITY_LABELS,
  ALL_ALUMNI_ACTIVITIES,
  ALL_ENTRY_PATHWAYS,
  ENTRY_PATHWAY_LABELS,
  type AlumniActivityType,
  type AlumniEntryPathway,
} from '@/lib/alumni/education-level';

interface AlumniHistoryRow {
  id: string;
  alumni_tracer_id: string;
  stage_label: string;
  activity_type: AlumniActivityType;
  institution_or_company: string | null;
  major_or_position: string | null;
  entry_pathway: AlumniEntryPathway | null;
  city: string | null;
  start_year: number | null;
  end_year: number | null;
  is_current: boolean;
}

interface AlumniHistoryModalProps {
  tracerId: string;
  alumniName: string;
  canEdit: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

export function AlumniHistoryModal({
  tracerId,
  alumniName,
  canEdit,
  onClose,
  onUpdated,
}: AlumniHistoryModalProps) {
  const [histories, setHistories] = useState<AlumniHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [form, setForm] = useState({
    stage_label: '',
    activity_type: 'LANJUT_MA' as AlumniActivityType,
    institution_or_company: '',
    major_or_position: '',
    entry_pathway: '' as AlumniEntryPathway | '',
    city: '',
    start_year: String(new Date().getFullYear()),
    end_year: '',
    is_current: true,
  });

  const loadHistories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/layanan/alumni/histories?tracerId=${encodeURIComponent(tracerId)}`,
        { cache: 'no-store' }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal memuat riwayat alumni.');
      setHistories(Array.isArray(data.histories) ? data.histories : []);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [tracerId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadHistories();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadHistories]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/layanan/alumni/histories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alumni_tracer_id: tracerId,
          stage_label: form.stage_label.trim(),
          activity_type: form.activity_type,
          institution_or_company: form.institution_or_company.trim() || null,
          major_or_position: form.major_or_position.trim() || null,
          entry_pathway: form.entry_pathway || null,
          city: form.city.trim() || null,
          start_year: form.start_year ? Number(form.start_year) : null,
          end_year: form.end_year ? Number(form.end_year) : null,
          is_current: form.is_current,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal menambahkan riwayat.');
      setForm({
        stage_label: '',
        activity_type: 'KULIAH',
        institution_or_company: '',
        major_or_position: '',
        entry_pathway: '',
        city: '',
        start_year: String(new Date().getFullYear()),
        end_year: '',
        is_current: false,
      });
      await loadHistories();
      onUpdated?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (saving) return;
    setSaving(true);
    try {
      const res = await fetch(
        `/api/layanan/alumni/histories?id=${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        await loadHistories();
        onUpdated?.();
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
    >
      <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Clock className="w-4 h-4 text-emerald-600" />
              Riwayat Multi-Tahap Alumni
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">{alumniName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800">
            {error}
          </div>
        )}

        {canEdit && (
          <form
            onSubmit={handleAdd}
            className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs"
          >
            <p className="font-bold text-slate-800">Tambah Tahap Pendidikan / Karir</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                required
                minLength={2}
                value={form.stage_label}
                onChange={(e) => setForm({ ...form, stage_label: e.target.value })}
                placeholder="Label Tahap (mis. Jenjang MA / Kuliah S1 / Kerja)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
              <select
                value={form.activity_type}
                onChange={(e) =>
                  setForm({ ...form, activity_type: e.target.value as AlumniActivityType })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                {ALL_ALUMNI_ACTIVITIES.map((act) => (
                  <option key={act} value={act}>
                    {ACTIVITY_LABELS[act]}
                  </option>
                ))}
              </select>
              <input
                value={form.institution_or_company}
                onChange={(e) => setForm({ ...form, institution_or_company: e.target.value })}
                placeholder="Nama Sekolah / Kampus / Perusahaan"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
              <input
                value={form.major_or_position}
                onChange={(e) => setForm({ ...form, major_or_position: e.target.value })}
                placeholder="Jurusan / Prodi / Jabatan"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
              <select
                value={form.entry_pathway}
                onChange={(e) =>
                  setForm({ ...form, entry_pathway: e.target.value as AlumniEntryPathway | '' })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">-- Jalur Masuk (Opsional) --</option>
                {ALL_ENTRY_PATHWAYS.map((pw) => (
                  <option key={pw} value={pw}>
                    {ENTRY_PATHWAY_LABELS[pw]}
                  </option>
                ))}
              </select>
              <input
                value={form.city}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                placeholder="Kota"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
              <input
                type="number"
                value={form.start_year}
                onChange={(e) => setForm({ ...form, start_year: e.target.value })}
                placeholder="Tahun Mulai (mis. 2023)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
              <input
                type="number"
                value={form.end_year}
                onChange={(e) => setForm({ ...form, end_year: e.target.value })}
                placeholder="Tahun Selesai (kosongkan jika aktif)"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
              />
            </div>

            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.is_current}
                onChange={(e) => setForm({ ...form, is_current: e.target.checked })}
              />
              <span>Tandai sebagai aktivitas terkini (otomatis memperbarui status utama profil)</span>
            </label>

            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Tambah Riwayat
            </button>
          </form>
        )}

        <div className="space-y-2.5">
          <h3 className="text-xs font-bold text-slate-700 uppercase">Jejak Perjalanan Alumni</h3>
          {loading ? (
            <div className="py-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
              Memuat riwayat...
            </div>
          ) : histories.length === 0 ? (
            <p className="text-xs text-slate-500 py-4 text-center bg-slate-50 rounded-xl border border-dashed border-slate-200">
              Belum ada catatan riwayat multi-tahap untuk alumni ini.
            </p>
          ) : (
            histories.map((h) => (
              <div
                key={h.id}
                className="p-3.5 rounded-xl border border-slate-200 bg-white flex items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-bold text-xs text-slate-900">{h.stage_label}</span>
                    <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-semibold">
                      {ACTIVITY_LABELS[h.activity_type] || h.activity_type}
                    </span>
                    {h.is_current && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                        Terkini
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 font-medium">
                    {h.institution_or_company || '-'}{' '}
                    {h.major_or_position ? `· ${h.major_or_position}` : ''}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {h.start_year || '?'} – {h.end_year || 'Sekarang'}
                    {h.city ? ` · ${h.city}` : ''}
                    {h.entry_pathway ? ` · ${ENTRY_PATHWAY_LABELS[h.entry_pathway]}` : ''}
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleDelete(h.id)}
                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 shrink-0"
                    title="Hapus Riwayat"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
