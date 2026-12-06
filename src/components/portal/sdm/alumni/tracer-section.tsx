'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { AkademikModal } from '@/components/portal/akademik/akademik-ui';
import { AlumniHistoryModal } from './alumni-history-modal';
import {
  ACTIVITY_LABELS,
  ALL_ENTRY_PATHWAYS,
  EMPTY_TRACER_FORM,
  ENTRY_PATHWAY_LABELS,
  PAGE_SIZE,
  type AlumniEntryPathway,
  type AlumniStudent,
  type AlumniTracer,
  type TracerFormState,
  type WorkspaceMessage,
} from './types';
import {
  ALL_ALUMNI_ACTIVITIES,
  getActivitiesForEducationLevel,
  getActivityFieldLabels,
  isContinuingStudyActivity,
} from '@/lib/alumni/education-level';

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    return {};
  } catch {
    return {};
  }
}

interface TracerFormModalProps {
  editingTracer: AlumniTracer | null;
  alumniStudents: AlumniStudent[];
  educationLevel: string;
  onClose: () => void;
  onMessage: (message: WorkspaceMessage | null) => void;
  onReload: () => Promise<void>;
  onAuthError?: (status: 401 | 403) => void;
}

function buildInitialTracerForm(item: AlumniTracer | null, educationLevel: string): TracerFormState {
  if (!item) {
    const defaultActs = getActivitiesForEducationLevel(educationLevel);
    return {
      ...EMPTY_TRACER_FORM,
      current_activity: defaultActs[0] || 'KULIAH',
    };
  }
  return {
    student_id: item.student_id || '',
    full_name: item.full_name,
    graduation_year: String(item.graduation_year),
    phone: item.phone || '',
    email: item.email || '',
    current_activity: item.current_activity,
    institution_or_company: item.institution_or_company || '',
    major_or_position: item.major_or_position || '',
    entry_pathway: item.entry_pathway || '',
    city: item.city || '',
    testimonial: item.testimonial || '',
    is_public_consent: item.is_public_consent ?? true,
    feedback_rating: item.feedback_rating ? String(item.feedback_rating) : '',
    feedback_notes: item.feedback_notes || '',
  };
}

function TracerFormModal({
  editingTracer,
  alumniStudents,
  educationLevel,
  onClose,
  onMessage,
  onReload,
  onAuthError,
}: TracerFormModalProps) {
  const editingTracerId = editingTracer?.id ?? null;
  const [tracerForm, setTracerForm] = useState<TracerFormState>(() =>
    buildInitialTracerForm(editingTracer, educationLevel)
  );
  const activityOptions = useMemo(
    () => getActivitiesForEducationLevel(educationLevel),
    [educationLevel]
  );
  const fieldLabels = useMemo(() => getActivityFieldLabels(educationLevel), [educationLevel]);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const savingRef = useRef(false);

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

  async function handleSubmitTracer(e: React.FormEvent) {
    e.preventDefault();
    if (savingRef.current) return;

    const trimmedName = tracerForm.full_name.trim();
    const gradYearNum = Number(tracerForm.graduation_year.trim());
    if (trimmedName.length < 2) {
      setModalError('Nama lengkap alumni minimal 2 karakter.');
      return;
    }
    if (!Number.isInteger(gradYearNum) || gradYearNum < 1980 || gradYearNum > 2100) {
      setModalError('Tahun lulus harus antara 1980 dan 2100.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setModalError(null);
    onMessage(null);
    try {
      const res = await fetch('/api/sdm', {
        method: editingTracerId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'alumni-tracer',
          ...(editingTracerId ? { id: editingTracerId } : {}),
          ...tracerForm,
          full_name: trimmedName,
          phone: tracerForm.phone.trim(),
          email: tracerForm.email.trim(),
          institution_or_company: tracerForm.institution_or_company.trim(),
          major_or_position: tracerForm.major_or_position.trim(),
          city: tracerForm.city.trim(),
          testimonial: tracerForm.testimonial.trim(),
          entry_pathway: tracerForm.entry_pathway || null,
          is_public_consent: tracerForm.is_public_consent,
          feedback_rating: tracerForm.feedback_rating ? Number(tracerForm.feedback_rating) : null,
          feedback_notes: tracerForm.feedback_notes.trim(),
          graduation_year: gradYearNum,
        }),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        onClose();
        onAuthError?.(401);
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menyimpan tracer alumni.'
        );
      }
      onClose();
      onMessage({
        type: 'ok',
        text: editingTracerId
          ? 'Data tracer alumni berhasil diperbarui.'
          : 'Data tracer alumni baru berhasil ditambahkan.',
      });
      await onReload();
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal menyimpan tracer alumni.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="tracer-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) {
          onClose();
        }
      }}
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-3 sm:p-4"
    >
      <div
        ref={containerRef}
        className="bg-white rounded-2xl max-w-2xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6 shrink-0">
          <h2 id="tracer-modal-title" className="text-base sm:text-lg font-bold text-slate-900">
            {editingTracerId ? 'Edit Tracer Alumni' : 'Tambah Tracer Alumni'}
          </h2>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup modal"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 transition cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmitTracer} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6 space-y-4">
            {modalError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span className="break-words">{modalError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 sm:gap-4 text-sm">
          <div>
            <label
              htmlFor="tracer-name"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Nama Lengkap *
            </label>
            <input
              id="tracer-name"
              required
              minLength={2}
              type="text"
              value={tracerForm.full_name}
              onChange={(e) => setTracerForm({ ...tracerForm, full_name: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>
          <div>
            <label
              htmlFor="tracer-year"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Tahun Lulus *
            </label>
            <input
              id="tracer-year"
              required
              min={1980}
              max={2100}
              type="number"
              value={tracerForm.graduation_year}
              onChange={(e) => setTracerForm({ ...tracerForm, graduation_year: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>
          <div>
            <label
              htmlFor="tracer-phone"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              No. HP / WA
            </label>
            <input
              id="tracer-phone"
              type="text"
              value={tracerForm.phone}
              onChange={(e) => setTracerForm({ ...tracerForm, phone: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>
          <div>
            <label
              htmlFor="tracer-email"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Email
            </label>
            <input
              id="tracer-email"
              type="email"
              value={tracerForm.email}
              onChange={(e) => setTracerForm({ ...tracerForm, email: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>
          <div>
            <label
              htmlFor="tracer-activity"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Aktivitas Saat Ini
            </label>
            <select
              id="tracer-activity"
              value={tracerForm.current_activity}
              onChange={(e) =>
                setTracerForm({
                  ...tracerForm,
                  current_activity: e.target.value as AlumniTracer['current_activity'],
                })
              }
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              {activityOptions.map((act) => (
                <option key={act} value={act}>
                  {ACTIVITY_LABELS[act]}
                </option>
              ))}
              {!activityOptions.includes(tracerForm.current_activity) && (
                <option value={tracerForm.current_activity}>
                  {ACTIVITY_LABELS[tracerForm.current_activity] || tracerForm.current_activity}
                </option>
              )}
            </select>
          </div>
          <div>
            <label
              htmlFor="tracer-pathway"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Jalur Masuk (Opsional)
            </label>
            <select
              id="tracer-pathway"
              value={tracerForm.entry_pathway}
              onChange={(e) =>
                setTracerForm({
                  ...tracerForm,
                  entry_pathway: e.target.value as AlumniEntryPathway | '',
                })
              }
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              <option value="">-- Pilih Jalur Masuk --</option>
              {ALL_ENTRY_PATHWAYS.map((pw) => (
                <option key={pw} value={pw}>
                  {ENTRY_PATHWAY_LABELS[pw]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label
              htmlFor="tracer-inst"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              {fieldLabels.institutionLabel}
            </label>
            <input
              id="tracer-inst"
              type="text"
              value={tracerForm.institution_or_company}
              placeholder={fieldLabels.institutionPlaceholder}
              onChange={(e) =>
                setTracerForm({ ...tracerForm, institution_or_company: e.target.value })
              }
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>
          <div>
            <label
              htmlFor="tracer-major"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              {fieldLabels.majorLabel}
            </label>
            <input
              id="tracer-major"
              type="text"
              value={tracerForm.major_or_position}
              placeholder={fieldLabels.majorPlaceholder}
              onChange={(e) =>
                setTracerForm({ ...tracerForm, major_or_position: e.target.value })
              }
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>
          <div>
            <label
              htmlFor="tracer-city"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Kota
            </label>
            <input
              id="tracer-city"
              type="text"
              value={tracerForm.city}
              onChange={(e) => setTracerForm({ ...tracerForm, city: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>
          <div className="sm:col-span-2">
            <label
              htmlFor="tracer-student"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Tautkan Data Siswa Lulus (Opsional)
            </label>
            <select
              id="tracer-student"
              value={tracerForm.student_id}
              onChange={(e) => {
                const selectedId = e.target.value;
                const selected = alumniStudents.find((s) => s.id === selectedId);
                setTracerForm((prev) => ({
                  ...prev,
                  student_id: selectedId,
                  full_name:
                    !editingTracerId && selected && !prev.full_name.trim()
                      ? selected.full_name
                      : prev.full_name,
                  graduation_year:
                    !editingTracerId && selected?.graduation_year
                      ? String(selected.graduation_year)
                      : prev.graduation_year,
                  phone:
                    !editingTracerId && selected?.phone && !prev.phone.trim()
                      ? selected.phone
                      : prev.phone,
                  email:
                    !editingTracerId && selected?.email && !prev.email.trim()
                      ? selected.email
                      : prev.email,
                }));
              }}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              <option value="">-- Tidak Ditautkan --</option>
              {alumniStudents.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.full_name} (Lulus {s.graduation_year || '-'})
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label
              htmlFor="tracer-testimonial"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Testimoni / Pesan
            </label>
            <textarea
              id="tracer-testimonial"
              rows={2}
              value={tracerForm.testimonial}
              onChange={(e) => setTracerForm({ ...tracerForm, testimonial: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            />
          </div>
          <div>
            <label
              htmlFor="tracer-rating"
              className="block text-xs font-semibold text-slate-600 mb-1"
            >
              Rating Mutu / EDM (1–5)
            </label>
            <select
              id="tracer-rating"
              value={tracerForm.feedback_rating}
              onChange={(e) => setTracerForm({ ...tracerForm, feedback_rating: e.target.value })}
              className="w-full min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              <option value="">-- Belum Diisi --</option>
              <option value="5">5 — Sangat Baik</option>
              <option value="4">4 — Baik</option>
              <option value="3">3 — Cukup</option>
              <option value="2">2 — Kurang</option>
              <option value="1">1 — Perlu Perbaikan</option>
            </select>
          </div>
          <div className="flex items-end pb-1">
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={tracerForm.is_public_consent}
                onChange={(e) =>
                  setTracerForm({ ...tracerForm, is_public_consent: e.target.checked })
                }
                className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              <span>Tampilkan di Direktori Publik Alumni</span>
            </label>
          </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 px-5 py-3.5 sm:px-6 border-t border-slate-200 bg-slate-50/60 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="px-4 py-2 min-h-[38px] rounded-xl border border-slate-200 bg-white text-slate-600 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 disabled:opacity-50 transition cursor-pointer"
            >
              {saving && <Loader2 className="w-4 h-4 animate-spin" />}
              {saving ? 'Menyimpan...' : 'Simpan Data'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface TracerSectionProps {
  tracers: AlumniTracer[];
  alumniStudents: AlumniStudent[];
  educationLevel?: string;
  loading: boolean;
  refreshing?: boolean;
  canManageTracer: boolean;
  createModalOpen: boolean;
  onCloseCreateModal: () => void;
  onMessage: (message: WorkspaceMessage | null) => void;
  onReload: () => Promise<void>;
  onAuthError?: (status: 401 | 403) => void;
}

export function TracerSection({
  tracers,
  alumniStudents,
  educationLevel = 'MA',
  loading,
  refreshing = false,
  canManageTracer,
  createModalOpen,
  onCloseCreateModal,
  onMessage,
  onReload,
  onAuthError,
}: TracerSectionProps) {
  const [search, setSearch] = useState('');
  const [activityFilter, setActivityFilter] = useState<
    'ALL' | AlumniTracer['current_activity']
  >('ALL');
  const [verificationFilter, setVerificationFilter] = useState<
    'ALL' | 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED'
  >('ALL');
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const [editingTracer, setEditingTracer] = useState<AlumniTracer | null>(null);
  const [historyTracer, setHistoryTracer] = useState<AlumniTracer | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AlumniTracer | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const verifyingRef = useRef(false);
  const deletingRef = useRef(false);

  const filteredTracers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tracers.filter((t) => {
      if (activityFilter !== 'ALL' && t.current_activity !== activityFilter) return false;
      if (
        verificationFilter !== 'ALL' &&
        (t.verification_status || 'APPROVED') !== verificationFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        t.full_name.toLowerCase().includes(q) ||
        (t.institution_or_company || '').toLowerCase().includes(q) ||
        (t.major_or_position || '').toLowerCase().includes(q) ||
        (t.city || '').toLowerCase().includes(q) ||
        String(t.graduation_year).includes(q)
      );
    });
  }, [tracers, activityFilter, verificationFilter, search]);

  const pendingCount = useMemo(
    () => tracers.filter((t) => t.verification_status === 'PENDING_VERIFICATION').length,
    [tracers]
  );

  const analytics = useMemo(() => {
    const approved = tracers.filter(
      (t) => (t.verification_status || 'APPROVED') === 'APPROVED'
    );
    const total = approved.length;
    const continuing = approved.filter((t) => isContinuingStudyActivity(t.current_activity)).length;
    const atsCount = approved.filter((t) => t.current_activity === 'TIDAK_LANJUT').length;
    const ratings = approved
      .map((t) => t.feedback_rating)
      .filter((r): r is number => typeof r === 'number' && r >= 1 && r <= 5);
    const avgRating =
      ratings.length > 0
        ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1)
        : null;

    const destMap = new Map<string, number>();
    for (const t of approved) {
      const inst = (t.institution_or_company || '').trim();
      if (inst) destMap.set(inst, (destMap.get(inst) || 0) + 1);
    }
    const topDestinations = Array.from(destMap.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    return {
      total,
      continuingRate: total > 0 ? Math.round((continuing / total) * 100) : 0,
      atsCount,
      avgRating,
      ratingCount: ratings.length,
      topDestinations,
    };
  }, [tracers]);

  function handleExportExcel() {
    const rows = filteredTracers.map((t, idx) => ({
      No: idx + 1,
      'Nama Lengkap': t.full_name,
      NISN: t.nisn || '-',
      'Tahun Lulus': t.graduation_year,
      Aktivitas: ACTIVITY_LABELS[t.current_activity] || t.current_activity,
      'Sekolah / Kampus / Instansi': t.institution_or_company || '-',
      'Jurusan / Jabatan': t.major_or_position || '-',
      'Jalur Masuk': t.entry_pathway ? ENTRY_PATHWAY_LABELS[t.entry_pathway] : '-',
      Kota: t.city || '-',
      'Status Verifikasi': t.verification_status || 'APPROVED',
      'Rating EDM (1-5)': t.feedback_rating ?? '-',
      'Catatan Umpan Balik': t.feedback_notes || '-',
      Testimoni: t.testimonial || '-',
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Tracer Alumni');
    XLSX.writeFile(wb, `tracer-study-alumni-${educationLevel.toLowerCase()}.xlsx`);
  }

  async function handleVerifyTracer(
    item: AlumniTracer,
    status: 'APPROVED' | 'REJECTED'
  ) {
    if (!canManageTracer) {
      onMessage({ type: 'err', text: 'Anda tidak memiliki izin memverifikasi data tracer.' });
      return;
    }
    if (verifyingRef.current) return;
    verifyingRef.current = true;
    setVerifyingId(item.id);
    try {
      const res = await fetch('/api/layanan/alumni', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, verification_status: status }),
      });
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        onAuthError?.(401);
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal memverifikasi data tracer.'
        );
      }
      onMessage({
        type: 'ok',
        text:
          status === 'APPROVED'
            ? `Data tracer ${item.full_name} disetujui dan dapat tampil publik.`
            : `Data tracer ${item.full_name} ditolak.`,
      });
      await onReload();
    } catch (e) {
      onMessage({
        type: 'err',
        text: e instanceof Error ? e.message : 'Gagal memverifikasi data tracer.',
      });
    } finally {
      verifyingRef.current = false;
      setVerifyingId(null);
    }
  }

  const activeCount = filteredTracers.length;
  const totalPages = Math.max(1, Math.ceil(activeCount / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;

  const pagedTracers = useMemo(
    () => filteredTracers.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredTracers, pageStart]
  );

  function closeTracerModal() {
    setEditingTracer(null);
    onCloseCreateModal();
  }

  async function handleConfirmDeleteTracer() {
    if (!deleteTarget) return;
    if (!canManageTracer) {
      setDeleteError('Anda tidak memiliki izin menghapus data tracer.');
      return;
    }
    if (deletingRef.current) return;

    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    const target = deleteTarget;
    try {
      const res = await fetch(
        `/api/sdm?scope=alumni-tracer&id=${encodeURIComponent(target.id)}`,
        { method: 'DELETE' }
      );
      const data = await parseJsonSafe(res);
      if (res.status === 401) {
        setDeleteTarget(null);
        onAuthError?.(401);
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menghapus data tracer.'
        );
      }
      setDeleteTarget(null);
      onMessage({ type: 'ok', text: `Data tracer ${target.full_name} berhasil dihapus.` });
      await onReload();
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Gagal menghapus data tracer.');
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  const isModalOpen = createModalOpen || editingTracer !== null;

  return (
    <>
      {/* Dashboard Analitik Mutu & EDM */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-[11px] font-semibold text-slate-500 uppercase">Angka Melanjutkan</p>
          <p className="text-2xl font-extrabold text-emerald-700 tabular-nums mt-1">
            {analytics.continuingRate}%
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Dari {analytics.total} alumni terverifikasi ({educationLevel})
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-[11px] font-semibold text-slate-500 uppercase">Deteksi Dini ATS</p>
          <p
            className={`text-2xl font-extrabold tabular-nums mt-1 ${
              analytics.atsCount > 0 ? 'text-rose-600' : 'text-slate-800'
            }`}
          >
            {analytics.atsCount}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">Lulusan tidak melanjutkan</p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-[11px] font-semibold text-slate-500 uppercase">Rating Mutu (EDM)</p>
          <p className="text-2xl font-extrabold text-amber-600 tabular-nums mt-1">
            {analytics.avgRating ? `${analytics.avgRating} / 5` : '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {analytics.ratingCount} responden alumni
          </p>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <p className="text-[11px] font-semibold text-slate-500 uppercase">Top Tujuan Lulusan</p>
          {analytics.topDestinations.length === 0 ? (
            <p className="text-xs text-slate-400 mt-1.5">Belum ada data tujuan.</p>
          ) : (
            <ul className="mt-1 space-y-0.5 text-[11px] text-slate-700">
              {analytics.topDestinations.slice(0, 3).map((d) => (
                <li key={d.name} className="flex justify-between gap-2 truncate">
                  <span className="truncate">{d.name}</span>
                  <strong className="shrink-0 tabular-nums">{d.count}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-sm font-bold text-slate-800">
              Tracer Study ({filteredTracers.length})
            </h2>
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredTracers.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-[11px] font-semibold hover:bg-emerald-100 disabled:opacity-40 transition"
            >
              <Download className="w-3.5 h-3.5" />
              Ekspor Excel
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
            <select
              aria-label="Filter verifikasi tracer"
              value={verificationFilter}
              onChange={(e) => {
                setVerificationFilter(
                  e.target.value as 'ALL' | 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED'
                );
                setPage(1);
              }}
              className="w-full sm:w-44 min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              <option value="ALL">Semua Verifikasi</option>
              <option value="PENDING_VERIFICATION">
                Menunggu Verifikasi ({pendingCount})
              </option>
              <option value="APPROVED">Disetujui</option>
              <option value="REJECTED">Ditolak</option>
            </select>

            <select
              aria-label="Filter aktivitas alumni"
              value={activityFilter}
              onChange={(e) => {
                setActivityFilter(e.target.value as 'ALL' | AlumniTracer['current_activity']);
                setPage(1);
              }}
              className="w-full sm:w-44 min-w-0 px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
            >
              <option value="ALL">Semua Aktivitas</option>
              {ALL_ALUMNI_ACTIVITIES.map((act) => (
                <option key={act} value={act}>
                  {ACTIVITY_LABELS[act]}
                </option>
              ))}
            </select>

            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari nama, instansi, kota, angkatan..."
                aria-label="Cari data alumni"
                className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setPage(1);
                  }}
                  aria-label="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="py-12 text-center text-sm text-slate-400 flex items-center justify-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
            Memuat tracer study...
          </div>
        ) : pagedTracers.length === 0 ? (
          <div className="py-10 text-center space-y-2.5">
            <p className="text-sm text-slate-500">
              {tracers.length === 0
                ? 'Belum ada data tracer study alumni.'
                : 'Tidak ada data tracer study yang cocok dengan pencarian.'}
            </p>
            {(Boolean(search.trim()) ||
              activityFilter !== 'ALL' ||
              verificationFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setActivityFilter('ALL');
                  setVerificationFilter('ALL');
                  setPage(1);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Filter
              </button>
            )}
          </div>
        ) : (
          <div className={`transition-opacity ${refreshing ? 'opacity-60 pointer-events-none' : ''}`}>
            {/* Mobile Cards for Tracer */}
            <div className="md:hidden space-y-3">
              {pagedTracers.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200/90 bg-slate-50/40 p-3.5 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-sm text-slate-900 break-words">
                        {item.full_name}
                      </p>
                      <p className="text-slate-500 mt-0.5">
                        Angkatan {item.graduation_year} · {item.city || '-'}
                      </p>
                    </div>
                    <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[11px] font-semibold">
                      {ACTIVITY_LABELS[item.current_activity]}
                    </span>
                  </div>

                  <div className="bg-white rounded-xl p-2 border border-slate-100 text-[11px] text-slate-600 space-y-0.5">
                    <p className="font-medium text-slate-800 break-words">
                      {item.institution_or_company || '-'}
                    </p>
                    <p className="text-slate-400 break-words">
                      {item.major_or_position || '-'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1.5 border-t border-slate-200/70">
                    {canManageTracer && item.verification_status === 'PENDING_VERIFICATION' && (
                      <>
                        <button
                          type="button"
                          disabled={verifyingId === item.id}
                          onClick={() => void handleVerifyTracer(item, 'APPROVED')}
                          className="px-3 py-1.5 min-h-[34px] rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50 transition cursor-pointer"
                        >
                          Setujui
                        </button>
                        <button
                          type="button"
                          disabled={verifyingId === item.id}
                          onClick={() => void handleVerifyTracer(item, 'REJECTED')}
                          className="px-3 py-1.5 min-h-[34px] rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold disabled:opacity-50 transition cursor-pointer"
                        >
                          Tolak
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setHistoryTracer(item)}
                      className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-sky-700 bg-white border border-sky-200 hover:bg-sky-50 transition cursor-pointer"
                      aria-label={`Riwayat ${item.full_name}`}
                      title="Riwayat Multi-Tahap"
                    >
                      <Clock className="w-4 h-4" />
                    </button>
                    {canManageTracer && (
                      <>
                        <button
                          type="button"
                          onClick={() => setEditingTracer(item)}
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 transition cursor-pointer"
                          aria-label={`Edit ${item.full_name}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteError(null);
                            setDeleteTarget(item);
                          }}
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-rose-600 bg-white border border-rose-200 hover:bg-rose-50 transition cursor-pointer"
                          aria-label={`Hapus ${item.full_name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table for Tracer */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm min-w-[700px]">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-500 uppercase whitespace-nowrap">
                    <th className="py-3 px-3">Nama Alumni</th>
                    <th className="py-3 px-3">Angkatan</th>
                    <th className="py-3 px-3">Aktivitas Saat Ini</th>
                    <th className="py-3 px-3">Instansi / Kampus</th>
                    <th className="py-3 px-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagedTracers.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50 transition-colors">
                      <td className="py-3 px-3">
                        <p className="font-semibold text-slate-900">{item.full_name}</p>
                        <p className="text-xs text-slate-500">{item.city || '-'}</p>
                      </td>
                      <td className="py-3 px-3 font-semibold text-slate-700 tabular-nums">
                        {item.graduation_year}
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-flex px-2 py-0.5 rounded-md text-xs font-semibold bg-blue-50 text-blue-700">
                          {ACTIVITY_LABELS[item.current_activity]}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-700">
                        <p className="font-medium">{item.institution_or_company || '-'}</p>
                        <p className="text-slate-400">{item.major_or_position || '-'}</p>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          {canManageTracer && item.verification_status === 'PENDING_VERIFICATION' && (
                            <>
                              <button
                                type="button"
                                disabled={verifyingId === item.id}
                                onClick={() => void handleVerifyTracer(item, 'APPROVED')}
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold disabled:opacity-50 transition cursor-pointer"
                              >
                                Setujui
                              </button>
                              <button
                                type="button"
                                disabled={verifyingId === item.id}
                                onClick={() => void handleVerifyTracer(item, 'REJECTED')}
                                className="px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-semibold disabled:opacity-50 transition cursor-pointer"
                              >
                                Tolak
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setHistoryTracer(item)}
                            className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-sky-700 hover:bg-sky-50 transition cursor-pointer"
                            aria-label={`Riwayat ${item.full_name}`}
                            title="Riwayat Multi-Tahap"
                          >
                            <Clock className="w-4 h-4" />
                          </button>
                          {canManageTracer && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditingTracer(item)}
                                className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 transition cursor-pointer"
                                title="Edit"
                                aria-label={`Edit ${item.full_name}`}
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteError(null);
                                  setDeleteTarget(item);
                                }}
                                className="min-w-[34px] min-h-[34px] inline-flex items-center justify-center rounded-lg text-rose-500 hover:bg-rose-50 transition cursor-pointer"
                                title="Hapus"
                                aria-label={`Hapus ${item.full_name}`}
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {!loading && activeCount > PAGE_SIZE && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
            <span>
              Menampilkan {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, activeCount)} dari{' '}
              {activeCount} data
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                aria-label="Halaman sebelumnya"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-medium text-slate-700 tabular-nums">
                Hal {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                aria-label="Halaman berikutnya"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {historyTracer && (
        <AlumniHistoryModal
          tracerId={historyTracer.id}
          alumniName={historyTracer.full_name}
          canEdit={canManageTracer}
          onClose={() => setHistoryTracer(null)}
          onUpdated={() => void onReload()}
          onAuthError={onAuthError}
        />
      )}

      {canManageTracer && isModalOpen && (
        <TracerFormModal
          key={editingTracer ? editingTracer.id : 'create'}
          editingTracer={editingTracer}
          alumniStudents={alumniStudents}
          educationLevel={educationLevel}
          onClose={closeTracerModal}
          onMessage={onMessage}
          onReload={onReload}
          onAuthError={onAuthError}
        />
      )}

      {canManageTracer && (
        <AkademikModal
          open={Boolean(deleteTarget)}
          onClose={() => {
            if (!deleting) {
              setDeleteTarget(null);
              setDeleteError(null);
            }
          }}
          disableClose={deleting}
          title="Hapus Data Tracer Alumni?"
        >
          {deleteTarget && (
            <div className="space-y-4">
              {deleteError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span className="break-words">{deleteError}</span>
                </div>
              )}

              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-rose-50 border border-rose-100 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5 text-rose-600" />
                </div>
                <div className="min-w-0 text-sm text-slate-600 leading-relaxed">
                  <p>
                    Data tracer study atas nama{' '}
                    <strong className="text-slate-900 break-words">
                      {deleteTarget.full_name}
                    </strong>{' '}
                    (Angkatan {deleteTarget.graduation_year}) akan dihapus permanen.
                  </p>
                  <p className="text-xs text-slate-500 mt-1.5">
                    Tindakan ini tidak dapat dibatalkan.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => {
                    setDeleteTarget(null);
                    setDeleteError(null);
                  }}
                  className="px-4 py-2 min-h-[38px] rounded-xl border border-slate-200 text-slate-600 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => void handleConfirmDeleteTracer()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[38px] rounded-xl bg-rose-600 text-white text-xs sm:text-sm font-semibold hover:bg-rose-700 disabled:opacity-50 transition cursor-pointer"
                >
                  {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {deleting ? 'Menghapus...' : 'Ya, Hapus Data'}
                </button>
              </div>
            </div>
          )}
        </AkademikModal>
      )}
    </>
  );
}
