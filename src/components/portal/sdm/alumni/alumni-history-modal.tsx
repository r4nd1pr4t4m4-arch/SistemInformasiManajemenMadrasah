'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Clock, Loader2, Plus, Trash2, X } from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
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
  onAuthError?: (status: 401 | 403) => void;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return {};
  } catch {
    return {};
  }
}

export function AlumniHistoryModal({
  tracerId,
  alumniName,
  canEdit,
  onClose,
  onUpdated,
  onAuthError,
}: AlumniHistoryModalProps) {
  const [histories, setHistories] = useState<AlumniHistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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

  const containerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const savingRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useFocusTrap(containerRef, true);

  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !savingRef.current) {
        e.preventDefault();
        onCloseRef.current();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const loadHistories = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/layanan/alumni/histories?tracerId=${encodeURIComponent(tracerId)}`,
        { cache: 'no-store', signal: controller.signal }
      );
      const data = await parseJsonSafe(res);
      if (controller.signal.aborted) return;

      if (res.status === 401) {
        clearPortalSessionCache();
        onAuthError?.(401);
        onCloseRef.current();
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal memuat riwayat alumni.'
        );
      }
      setHistories(Array.isArray(data.histories) ? (data.histories as AlumniHistoryRow[]) : []);
    } catch (e) {
      if (controller.signal.aborted) return;
      setError(e instanceof Error ? e.message : 'Gagal memuat riwayat alumni.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [tracerId, onAuthError]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadHistories();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadHistories]);

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!canEdit) {
      setError('Anda tidak memiliki izin menambahkan riwayat alumni.');
      return;
    }
    if (savingRef.current) return;

    const trimmedLabel = form.stage_label.trim();
    if (trimmedLabel.length < 2) {
      setError('Label tahap minimal 2 karakter.');
      return;
    }

    const startYr = form.start_year.trim() ? Number(form.start_year.trim()) : null;
    const endYr = form.end_year.trim() ? Number(form.end_year.trim()) : null;
    if (startYr !== null && (!Number.isInteger(startYr) || startYr < 1980 || startYr > 2100)) {
      setError('Tahun mulai harus antara 1980 dan 2100.');
      return;
    }
    if (endYr !== null && (!Number.isInteger(endYr) || endYr < 1980 || endYr > 2100)) {
      setError('Tahun selesai harus antara 1980 dan 2100.');
      return;
    }
    if (startYr !== null && endYr !== null && endYr < startYr) {
      setError('Tahun selesai tidak boleh lebih awal dari tahun mulai.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/layanan/alumni/histories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alumni_tracer_id: tracerId,
          stage_label: trimmedLabel,
          activity_type: form.activity_type,
          institution_or_company: form.institution_or_company.trim() || null,
          major_or_position: form.major_or_position.trim() || null,
          entry_pathway: form.entry_pathway || null,
          city: form.city.trim() || null,
          start_year: startYr,
          end_year: endYr,
          is_current: form.is_current,
        }),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        clearPortalSessionCache();
        onAuthError?.(401);
        onClose();
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menambahkan riwayat.'
        );
      }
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
      setError(e instanceof Error ? e.message : 'Gagal menambahkan riwayat.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleDelete(id: string) {
    if (!canEdit) {
      setError('Anda tidak memiliki izin menghapus riwayat alumni.');
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/layanan/alumni/histories?id=${encodeURIComponent(id)}`,
        { method: 'DELETE' }
      );
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        clearPortalSessionCache();
        onAuthError?.(401);
        onClose();
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menghapus riwayat alumni.'
        );
      }
      setConfirmDeleteId(null);
      await loadHistories();
      onUpdated?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal menghapus riwayat alumni.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="alumni-history-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={containerRef}
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6 shrink-0">
          <div className="min-w-0">
            <h2
              id="alumni-history-modal-title"
              className="text-base font-bold text-slate-900 flex items-center gap-2"
            >
              <Clock className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="truncate">Riwayat Multi-Tahap Alumni</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 truncate">{alumniName}</p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup modal riwayat alumni"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 break-words"
            >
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
                  aria-label="Label tahap"
                  value={form.stage_label}
                  onChange={(e) => setForm({ ...form, stage_label: e.target.value })}
                  placeholder="Label Tahap (mis. Jenjang MA / Kuliah S1 / Kerja)"
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
                <select
                  aria-label="Jenis aktivitas"
                  value={form.activity_type}
                  onChange={(e) =>
                    setForm({ ...form, activity_type: e.target.value as AlumniActivityType })
                  }
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  {ALL_ALUMNI_ACTIVITIES.map((act) => (
                    <option key={act} value={act}>
                      {ACTIVITY_LABELS[act]}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Nama sekolah, kampus, atau perusahaan"
                  value={form.institution_or_company}
                  onChange={(e) => setForm({ ...form, institution_or_company: e.target.value })}
                  placeholder="Nama Sekolah / Kampus / Perusahaan"
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
                <input
                  aria-label="Jurusan, prodi, atau jabatan"
                  value={form.major_or_position}
                  onChange={(e) => setForm({ ...form, major_or_position: e.target.value })}
                  placeholder="Jurusan / Prodi / Jabatan"
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
                <select
                  aria-label="Jalur masuk"
                  value={form.entry_pathway}
                  onChange={(e) =>
                    setForm({ ...form, entry_pathway: e.target.value as AlumniEntryPathway | '' })
                  }
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">-- Jalur Masuk (Opsional) --</option>
                  {ALL_ENTRY_PATHWAYS.map((pw) => (
                    <option key={pw} value={pw}>
                      {ENTRY_PATHWAY_LABELS[pw]}
                    </option>
                  ))}
                </select>
                <input
                  aria-label="Kota"
                  value={form.city}
                  onChange={(e) => setForm({ ...form, city: e.target.value })}
                  placeholder="Kota"
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
                <input
                  type="number"
                  min={1980}
                  max={2100}
                  aria-label="Tahun mulai"
                  value={form.start_year}
                  onChange={(e) => setForm({ ...form, start_year: e.target.value })}
                  placeholder="Tahun Mulai (mis. 2023)"
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white"
                />
                <input
                  type="number"
                  min={1980}
                  max={2100}
                  aria-label="Tahun selesai"
                  value={form.end_year}
                  onChange={(e) => setForm({ ...form, end_year: e.target.value })}
                  placeholder="Tahun Selesai (kosongkan jika aktif)"
                  className="w-full min-w-0 min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 bg-white"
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
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold disabled:opacity-50 transition cursor-pointer"
              >
                {saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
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
                      <span className="font-bold text-xs text-slate-900 break-words">
                        {h.stage_label}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-semibold">
                        {ACTIVITY_LABELS[h.activity_type] || h.activity_type}
                      </span>
                      {h.is_current && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                          Terkini
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-700 font-medium break-words">
                      {h.institution_or_company || '-'}{' '}
                      {h.major_or_position ? `· ${h.major_or_position}` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {h.start_year || '?'} – {h.end_year || 'Sekarang'}
                      {h.city ? ` · ${h.city}` : ''}
                      {h.entry_pathway ? ` · ${ENTRY_PATHWAY_LABELS[h.entry_pathway]}` : ''}
                    </p>
                  </div>
                  {canEdit &&
                    (confirmDeleteId === h.id ? (
                      <div className="inline-flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDelete(h.id)}
                          className="px-2.5 py-1.5 min-h-[32px] rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold disabled:opacity-50 inline-flex items-center gap-1 transition cursor-pointer"
                        >
                          {saving && <Loader2 className="w-3 h-3 animate-spin" />}
                          Hapus
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1.5 min-h-[32px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[11px] font-semibold disabled:opacity-50 transition cursor-pointer"
                        >
                          Batal
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setConfirmDeleteId(h.id)}
                        className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-rose-600 hover:bg-rose-50 disabled:opacity-40 shrink-0 transition cursor-pointer"
                        title="Hapus Riwayat"
                        aria-label={`Hapus riwayat ${h.stage_label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
