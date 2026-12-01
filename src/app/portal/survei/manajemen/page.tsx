'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Archive,
  Award,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  Database,
  Edit3,
  ExternalLink,
  Loader2,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Square,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PERMISSIONS } from '@/lib/auth/rbac';
import type {
  SurveyPeriodStatus,
  SurveySamplingRounding,
} from '@/lib/domain/survei';

interface AcademicYearOption {
  id: string;
  name: string;
  semester: string;
  is_active: boolean;
}

interface SurveyPeriodRow {
  id: string;
  academic_year_id: string;
  academic_year_label: string;
  semester: 'GANJIL' | 'GENAP';
  title: string;
  public_parent_slug: string;
  status: SurveyPeriodStatus;
  starts_at: string | null;
  ends_at: string | null;
  subject_sampling_rounding: SurveySamplingRounding;
  require_student_completion_for_report: boolean;
  min_respondents_k_anonymity: number;
  created_by_name_snapshot: string | null;
  created_at: string;
  stats?: {
    siswaTuntas: number;
    gtkTuntas: number;
    ortuTuntas: number;
    responses: {
      total: number;
      valid: number;
      suspect: number;
      excluded: number;
    };
  };
}

interface ToastState {
  type: 'ok' | 'err';
  text: string;
}

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const INPUT_CLASS =
  'w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50 disabled:text-slate-400';

const STATUS_BADGE: Record<
  SurveyPeriodStatus,
  { label: string; className: string }
> = {
  DRAFT: {
    label: 'DRAFT',
    className: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  OPEN: {
    label: 'TERBUKA (AKTIF)',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  CLOSED: {
    label: 'DITUTUP',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  ARCHIVED: {
    label: 'DIARSIPKAN',
    className: 'bg-slate-100 text-slate-500 border-slate-200',
  },
};

const STATUS_FILTER_OPTIONS: ReadonlyArray<{
  value: 'ALL' | SurveyPeriodStatus;
  label: string;
}> = [
  { value: 'ALL', label: 'Semua' },
  { value: 'OPEN', label: 'Aktif' },
  { value: 'DRAFT', label: 'Draft' },
  { value: 'CLOSED', label: 'Ditutup' },
  { value: 'ARCHIVED', label: 'Arsip' },
];

function slugifyPeriod(yearLabel: string, semester: 'GANJIL' | 'GENAP'): string {
  const cleanYear = yearLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `evaluasi-${cleanYear}-${semester.toLowerCase()}`;
}

function sanitizeSlugInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

function toLocalDateTimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalDateTimeInput(val: string): string | null {
  if (!val.trim()) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function formatScheduleDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function validatePeriodFields(fields: {
  title: string;
  public_parent_slug: string;
  starts_at: string;
  ends_at: string;
  min_respondents_k_anonymity: string;
}): string | null {
  const title = fields.title.trim();
  if (title.length < 5) {
    return 'Judul periode survei minimal 5 karakter.';
  }
  if (title.length > 160) {
    return 'Judul periode survei maksimal 160 karakter.';
  }

  const slug = fields.public_parent_slug.trim().toLowerCase();
  if (slug.length < 4 || slug.length > 80 || !SLUG_REGEX.test(slug)) {
    return 'Slug tautan orang tua harus 4–80 karakter (hanya huruf kecil, angka, dan tanda hubung).';
  }

  const kVal = Number(fields.min_respondents_k_anonymity);
  if (!Number.isInteger(kVal) || kVal < 1 || kVal > 50) {
    return 'Ambang K-Anonymity harus berupa angka bulat antara 1 sampai 50.';
  }

  const startIso = fromLocalDateTimeInput(fields.starts_at);
  const endIso = fromLocalDateTimeInput(fields.ends_at);
  if (
    startIso &&
    endIso &&
    new Date(endIso).getTime() <= new Date(startIso).getTime()
  ) {
    return 'Jadwal selesai harus lebih besar dari jadwal mulai.';
  }

  return null;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Lanjut ke fallback textarea (untuk context non-HTTPS / LAN IP)
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function ManajemenPeriodeSurveiPage() {
  const { hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.SURVEI_MANAGE);
  const canViewMonitoring = hasPermission(
    PERMISSIONS.SURVEI_MONITOR_PARTICIPATION
  );
  const canViewReports = hasPermission(PERMISSIONS.SURVEI_REPORT_VIEW);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [configured, setConfigured] = useState(true);
  const [pepperConfigured, setPepperConfigured] = useState(true);
  const [questionBankCount, setQuestionBankCount] = useState(0);
  const [expectedBankCount, setExpectedBankCount] = useState(108);

  const [academicYears, setAcademicYears] = useState<AcademicYearOption[]>([]);
  const [periods, setPeriods] = useState<SurveyPeriodRow[]>([]);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const hasInitializedFormToggleRef = useRef(false);

  const [statusFilter, setStatusFilter] = useState<'ALL' | SurveyPeriodStatus>(
    'ALL'
  );
  const [searchQuery, setSearchQuery] = useState('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editFormError, setEditFormError] = useState<string | null>(null);
  const [busyPeriodId, setBusyPeriodId] = useState<string | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  const [editingPeriod, setEditingPeriod] = useState<SurveyPeriodRow | null>(
    null
  );
  const [confirmDelete, setConfirmDelete] = useState<SurveyPeriodRow | null>(
    null
  );

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const editModalRef = useRef<HTMLFormElement | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(editModalRef, Boolean(editingPeriod));
  useFocusTrap(deleteModalRef, Boolean(confirmDelete));

  const [form, setForm] = useState({
    academic_year_id: '',
    semester: 'GANJIL' as 'GANJIL' | 'GENAP',
    title: '',
    public_parent_slug: '',
    starts_at: '',
    ends_at: '',
    subject_sampling_rounding: 'FLOOR' as SurveySamplingRounding,
    require_student_completion_for_report: true,
    min_respondents_k_anonymity: '5',
  });

  const [editForm, setEditForm] = useState({
    title: '',
    public_parent_slug: '',
    starts_at: '',
    ends_at: '',
    subject_sampling_rounding: 'FLOOR' as SurveySamplingRounding,
    require_student_completion_for_report: true,
    min_respondents_k_anonymity: '5',
  });

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  const loadData = useCallback(async (mode: 'initial' | 'refresh' = 'refresh') => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (mode === 'refresh') setRefreshing(true);

    try {
      const res = await fetch('/api/survei/periods', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal memuat data periode survei.');
      }

      if (controller.signal.aborted) return;

      setConfigured(Boolean(data?.configured));
      setPepperConfigured(Boolean(data?.pepperConfigured));
      setQuestionBankCount(Number(data?.questionBankCount ?? 0));
      setExpectedBankCount(Number(data?.expectedQuestionBankCount ?? 108));
      setLoadError(
        typeof data?.configError === 'string' ? data.configError : null
      );

      const years: AcademicYearOption[] = Array.isArray(data?.academicYears)
        ? data.academicYears
        : [];
      const loadedPeriods: SurveyPeriodRow[] = Array.isArray(data?.periods)
        ? data.periods
        : [];
      setAcademicYears(years);
      setPeriods(loadedPeriods);

      if (!hasInitializedFormToggleRef.current) {
        hasInitializedFormToggleRef.current = true;
        setShowCreateForm(loadedPeriods.length === 0);
      }

      // Auto-isi form awal dari Tahun Ajaran aktif
      setForm((prev) => {
        if (prev.academic_year_id || years.length === 0) return prev;
        const activeYear = years.find((y) => y.is_active) ?? years[0];
        const sem =
          activeYear.semester === 'GENAP' ? 'GENAP' : ('GANJIL' as const);
        return {
          ...prev,
          academic_year_id: activeYear.id,
          semester: sem,
          title: `Survei Evaluasi Akhir Semester ${sem === 'GANJIL' ? 'Ganjil' : 'Genap'} ${activeYear.name}`,
          public_parent_slug: slugifyPeriod(activeYear.name, sem),
        };
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setLoadError((err as Error)?.message || 'Gagal terhubung ke server.');
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData('initial');
    }, 0);
    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, [loadData]);

  // Kunci body scroll & tangkap tombol Escape saat modal terbuka
  const hasOpenModal = Boolean(editingPeriod || confirmDelete);
  useEffect(() => {
    if (!hasOpenModal) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyPeriodId) {
        setEditingPeriod(null);
        setConfirmDelete(null);
        setEditFormError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hasOpenModal, busyPeriodId]);

  const filteredPeriods = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return periods.filter((period) => {
      if (statusFilter !== 'ALL' && period.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay =
          `${period.title} ${period.academic_year_label} ${period.semester} ${period.public_parent_slug}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [periods, statusFilter, searchQuery]);

  const statusCounts = useMemo(() => {
    const counts: Record<'ALL' | SurveyPeriodStatus, number> = {
      ALL: periods.length,
      OPEN: 0,
      DRAFT: 0,
      CLOSED: 0,
      ARCHIVED: 0,
    };
    for (const p of periods) {
      counts[p.status]++;
    }
    return counts;
  }, [periods]);

  function handleYearOrSemesterChange(
    nextYearId: string,
    nextSemester: 'GANJIL' | 'GENAP'
  ) {
    const yearObj = academicYears.find((y) => y.id === nextYearId);
    setFormError(null);
    setForm((prev) => ({
      ...prev,
      academic_year_id: nextYearId,
      semester: nextSemester,
      title: yearObj
        ? `Survei Evaluasi Akhir Semester ${nextSemester === 'GANJIL' ? 'Ganjil' : 'Genap'} ${yearObj.name}`
        : prev.title,
      public_parent_slug: yearObj
        ? slugifyPeriod(yearObj.name, nextSemester)
        : prev.public_parent_slug,
    }));
  }

  async function handleCreatePeriod(e: React.FormEvent) {
    e.preventDefault();
    if (!canManage || !configured || saving) return;

    if (!form.academic_year_id) {
      setFormError('Silakan pilih Tahun Ajaran terlebih dahulu.');
      return;
    }

    const validationError = validatePeriodFields(form);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setFormError(null);
    setSaving(true);
    try {
      const res = await fetch('/api/survei/periods', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          academic_year_id: form.academic_year_id,
          semester: form.semester,
          title: form.title.trim(),
          public_parent_slug: form.public_parent_slug.trim().toLowerCase(),
          status: 'DRAFT',
          starts_at: fromLocalDateTimeInput(form.starts_at),
          ends_at: fromLocalDateTimeInput(form.ends_at),
          subject_sampling_rounding: form.subject_sampling_rounding,
          require_student_completion_for_report:
            form.require_student_completion_for_report,
          min_respondents_k_anonymity: Number(form.min_respondents_k_anonymity),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal membuat periode survei.');
      }

      setForm((prev) => ({ ...prev, starts_at: '', ends_at: '' }));
      setShowCreateForm(false);
      showToast('Periode survei baru berhasil dibuat dengan status DRAFT.');
      await loadData('refresh');
    } catch (err) {
      const message = (err as Error)?.message || 'Gagal membuat periode.';
      setFormError(message);
      showToast(message, 'err');
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(
    period: SurveyPeriodRow,
    nextStatus: SurveyPeriodStatus
  ) {
    if (busyPeriodId) return;
    setBusyPeriodId(period.id);
    try {
      const res = await fetch(`/api/survei/periods/${period.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal mengubah status periode.');
      }
      showToast(
        `Status periode "${period.title}" diperbarui menjadi ${STATUS_BADGE[nextStatus].label}.`
      );
      await loadData('refresh');
    } catch (err) {
      showToast((err as Error)?.message || 'Gagal mengubah status.', 'err');
    } finally {
      setBusyPeriodId(null);
    }
  }

  function openEditModal(period: SurveyPeriodRow) {
    setEditFormError(null);
    setEditingPeriod(period);
    setEditForm({
      title: period.title,
      public_parent_slug: period.public_parent_slug,
      starts_at: toLocalDateTimeInput(period.starts_at),
      ends_at: toLocalDateTimeInput(period.ends_at),
      subject_sampling_rounding: period.subject_sampling_rounding,
      require_student_completion_for_report:
        period.require_student_completion_for_report,
      min_respondents_k_anonymity: String(period.min_respondents_k_anonymity),
    });
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingPeriod || busyPeriodId) return;

    const validationError = validatePeriodFields(editForm);
    if (validationError) {
      setEditFormError(validationError);
      return;
    }

    setEditFormError(null);
    setBusyPeriodId(editingPeriod.id);
    try {
      const res = await fetch(`/api/survei/periods/${editingPeriod.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editForm.title.trim(),
          public_parent_slug: editForm.public_parent_slug.trim().toLowerCase(),
          starts_at: fromLocalDateTimeInput(editForm.starts_at),
          ends_at: fromLocalDateTimeInput(editForm.ends_at),
          subject_sampling_rounding: editForm.subject_sampling_rounding,
          require_student_completion_for_report:
            editForm.require_student_completion_for_report,
          min_respondents_k_anonymity: Number(
            editForm.min_respondents_k_anonymity
          ),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal menyimpan perubahan periode.');
      }
      setEditingPeriod(null);
      setEditFormError(null);
      showToast('Pengaturan periode survei berhasil diperbarui.');
      await loadData('refresh');
    } catch (err) {
      const message = (err as Error)?.message || 'Gagal menyimpan perubahan.';
      setEditFormError(message);
      showToast(message, 'err');
    } finally {
      setBusyPeriodId(null);
    }
  }

  async function handleDeletePeriod() {
    if (!confirmDelete || busyPeriodId) return;
    setBusyPeriodId(confirmDelete.id);
    try {
      const res = await fetch(`/api/survei/periods/${confirmDelete.id}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Gagal menghapus periode.');
      }
      setConfirmDelete(null);
      showToast('Periode survei kosong berhasil dihapus.');
      await loadData('refresh');
    } catch (err) {
      showToast((err as Error)?.message || 'Gagal menghapus periode.', 'err');
    } finally {
      setBusyPeriodId(null);
    }
  }

  async function handleCopyParentLink(slug: string) {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : '';
    const fullUrl = `${origin}/survei/orang-tua/${slug}`;
    const copied = await copyTextToClipboard(fullUrl);
    if (copied) {
      setCopiedSlug(slug);
      showToast('Tautan survei publik Orang Tua berhasil disalin.');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedSlug(null), 2500);
    } else {
      showToast(
        'Gagal menyalin otomatis. Silakan salin tautan secara manual.',
        'err'
      );
    }
  }

  return (
    <div className="min-w-0 max-w-full space-y-6 overflow-x-hidden">
      {/* Toast Notification (Responsive Mobile + Desktop) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-4 left-4 right-4 z-50 flex items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg sm:bottom-5 sm:left-auto sm:right-5 sm:max-w-md ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="shrink-0 rounded-lg p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-lg font-bold text-slate-900 sm:text-xl">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <ClipboardCheck className="h-5 w-5" />
            </span>
            <span className="truncate">Manajemen Periode Survei Evaluasi</span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Kelola jadwal survei akhir semester (Siswa, GTK, Orang Tua), tautan
            publik Orang Tua, gerbang nilai/rapor, dan aturan Quality Control.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canViewMonitoring && (
            <Link
              href="/portal/survei/monitoring"
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800"
            >
              <UserCheck className="h-4 w-4 text-emerald-600" />
              <span>Monitoring</span>
            </Link>
          )}
          {canViewReports && (
            <Link
              href="/portal/survei/laporan"
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800"
            >
              <Award className="h-4 w-4 text-emerald-600" />
              <span>Laporan Mutu</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => void loadData('refresh')}
            disabled={loading || refreshing}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading || refreshing ? 'animate-spin' : ''}`}
            />
            <span>Muat Ulang</span>
          </button>
          {canManage && (
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700"
            >
              {showCreateForm ? (
                <>
                  <ChevronUp className="h-4 w-4" />
                  <span>Tutup Form</span>
                </>
              ) : (
                <>
                  <Plus className="h-4 w-4" />
                  <span>Buat Periode Baru</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Status Kesehatan Database Survei (DB-2) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div
          className={`min-w-0 rounded-2xl border p-4 transition ${
            configured
              ? 'border-emerald-200 bg-emerald-50/60'
              : 'border-amber-200 bg-amber-50'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <Database
              className={`h-4 w-4 shrink-0 ${
                configured ? 'text-emerald-600' : 'text-amber-600'
              }`}
            />
            <span className="truncate">Database Survei (DB-2)</span>
          </div>
          <p className="mt-1 text-sm font-bold text-slate-900">
            {configured ? 'Terhubung (Server-Only)' : 'Perlu Konfigurasi'}
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            {configured
              ? 'Isolasi kuota & privasi aktif'
              : 'Periksa SURVEY_SUPABASE_URL & Secret Key'}
          </p>
        </div>

        <div
          className={`min-w-0 rounded-2xl border p-4 transition ${
            pepperConfigured
              ? 'border-emerald-200 bg-emerald-50/60'
              : 'border-amber-200 bg-amber-50'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <ShieldCheck
              className={`h-4 w-4 shrink-0 ${
                pepperConfigured ? 'text-emerald-600' : 'text-amber-600'
              }`}
            />
            <span className="truncate">Enkripsi Anonimitas (HMAC)</span>
          </div>
          <p className="mt-1 text-sm font-bold text-slate-900">
            {pepperConfigured ? 'Pepper Aktif' : 'Pepper Belum Diset'}
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            {pepperConfigured
              ? 'Token partisipasi & QC terpisah penuh'
              : 'Set SURVEY_ANONYMITY_PEPPER (min. 16 karakter)'}
          </p>
        </div>

        <div
          className={`min-w-0 rounded-2xl border p-4 transition ${
            questionBankCount >= expectedBankCount
              ? 'border-emerald-200 bg-emerald-50/60'
              : 'border-amber-200 bg-amber-50'
          }`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-600">
            <ClipboardCheck
              className={`h-4 w-4 shrink-0 ${
                questionBankCount >= expectedBankCount
                  ? 'text-emerald-600'
                  : 'text-amber-600'
              }`}
            />
            <span className="truncate">Bank Instrumen + QC</span>
          </div>
          <p className="mt-1 text-sm font-bold text-slate-900">
            {questionBankCount} / {expectedBankCount} Butir Aktif
          </p>
          <p className="mt-0.5 text-xs text-slate-600">
            {questionBankCount >= expectedBankCount
              ? '99 baku + 3 Attention Check + 6 Reverse-Coded'
              : 'Jalankan SQL 0001–0004 pada DB Survei'}
          </p>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div className="min-w-0">
            <p className="font-semibold">Perhatian Koneksi / Konfigurasi</p>
            <p className="mt-0.5 break-words text-rose-700">{loadError}</p>
          </div>
        </div>
      )}

      {/* Form Buat Periode Baru (Collapsible) */}
      {canManage && showCreateForm && (
        <form
          onSubmit={handleCreatePeriod}
          noValidate
          className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4 sm:p-5"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Plus className="h-5 w-5 text-emerald-600" />
              <h2 className="text-base font-bold text-slate-900">
                Buat Periode Survei Baru
              </h2>
            </div>
            {periods.length > 0 && (
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              >
                <ChevronDown className="h-4 w-4 rotate-180" />
                Sembunyikan
              </button>
            )}
          </div>

          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
            <div className="min-w-0">
              <label
                htmlFor="create-academic-year"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Tahun Ajaran (DB Utama)
              </label>
              <select
                id="create-academic-year"
                value={form.academic_year_id}
                onChange={(e) =>
                  handleYearOrSemesterChange(e.target.value, form.semester)
                }
                required
                className={INPUT_CLASS}
              >
                <option value="">-- Pilih Tahun Ajaran --</option>
                {academicYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name} ({y.semester}){y.is_active ? ' — Aktif' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="create-semester"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Semester Evaluasi
              </label>
              <select
                id="create-semester"
                value={form.semester}
                onChange={(e) =>
                  handleYearOrSemesterChange(
                    form.academic_year_id,
                    e.target.value as 'GANJIL' | 'GENAP'
                  )
                }
                className={INPUT_CLASS}
              >
                <option value="GANJIL">GANJIL</option>
                <option value="GENAP">GENAP</option>
              </select>
            </div>

            <div className="min-w-0 md:col-span-2">
              <label
                htmlFor="create-title"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Judul Periode Survei
              </label>
              <input
                id="create-title"
                type="text"
                value={form.title}
                onChange={(e) => {
                  setFormError(null);
                  setForm((p) => ({ ...p, title: e.target.value }));
                }}
                placeholder="Contoh: Survei Evaluasi Akhir Semester Ganjil 2026/2027"
                required
                maxLength={160}
                className={INPUT_CLASS}
              />
            </div>

            <div className="min-w-0 md:col-span-2">
              <label
                htmlFor="create-slug"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Slug Tautan Publik Orang Tua
              </label>
              <input
                id="create-slug"
                type="text"
                value={form.public_parent_slug}
                onChange={(e) => {
                  setFormError(null);
                  setForm((p) => ({
                    ...p,
                    public_parent_slug: sanitizeSlugInput(e.target.value),
                  }));
                }}
                placeholder="evaluasi-2026-2027-ganjil"
                required
                maxLength={80}
                className={`${INPUT_CLASS} font-mono`}
              />
              <p className="mt-1 break-all text-[11px] text-slate-500">
                Pratinjau:{' '}
                <span className="font-mono text-slate-700">
                  /survei/orang-tua/{form.public_parent_slug || '...'}
                </span>
              </p>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="create-rounding"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Pembulatan Kuota Mapel (50% + 1)
              </label>
              <select
                id="create-rounding"
                value={form.subject_sampling_rounding}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    subject_sampling_rounding: e.target
                      .value as SurveySamplingRounding,
                  }))
                }
                className={INPUT_CLASS}
              >
                <option value="FLOOR">FLOOR — ⌊N/2⌋ + 1 (Default)</option>
                <option value="CEIL">CEIL — ⌈N/2⌉ + 1</option>
              </select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="create-k-anon"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Ambang K-Anonymity (1–50)
              </label>
              <input
                id="create-k-anon"
                type="number"
                inputMode="numeric"
                min={1}
                max={50}
                value={form.min_respondents_k_anonymity}
                onChange={(e) => {
                  setFormError(null);
                  setForm((p) => ({
                    ...p,
                    min_respondents_k_anonymity: e.target.value,
                  }));
                }}
                className={INPUT_CLASS}
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="create-starts-at"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Jadwal Mulai (Opsional)
              </label>
              <input
                id="create-starts-at"
                type="datetime-local"
                value={form.starts_at}
                onChange={(e) => {
                  setFormError(null);
                  setForm((p) => ({ ...p, starts_at: e.target.value }));
                }}
                className={INPUT_CLASS}
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="create-ends-at"
                className="mb-1 block text-xs font-semibold text-slate-700"
              >
                Jadwal Selesai (Opsional)
              </label>
              <input
                id="create-ends-at"
                type="datetime-local"
                value={form.ends_at}
                onChange={(e) => {
                  setFormError(null);
                  setForm((p) => ({ ...p, ends_at: e.target.value }));
                }}
                className={INPUT_CLASS}
              />
            </div>

            <p className="md:col-span-2 lg:col-span-4 text-[11px] text-slate-500">
              Otomatisasi jadwal: periode <strong>DRAFT</strong> dengan Jadwal
              Mulai akan otomatis aktif (<strong>OPEN</strong>) saat waktunya
              tiba, dan periode <strong>OPEN</strong> akan otomatis ditutup (
              <strong>CLOSED</strong>) setelah melewati Jadwal Selesai.
            </p>

            <div className="min-w-0 md:col-span-2 flex items-center">
              <label className="flex w-full cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700 sm:text-sm">
                <input
                  type="checkbox"
                  checked={form.require_student_completion_for_report}
                  onChange={(e) =>
                    setForm((p) => ({
                      ...p,
                      require_student_completion_for_report: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>
                  <strong className="text-slate-900">
                    Gerbang Nilai/Rapor Aktif:
                  </strong>{' '}
                  Blokir sementara halaman nilai Siswa & Orang Tua saat periode
                  OPEN hingga berstatus TUNTAS.
                </span>
              </label>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
            {periods.length > 0 && (
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
            )}
            <button
              type="submit"
              disabled={saving || !configured || !form.academic_year_id}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              <span>Simpan Periode (DRAFT)</span>
            </button>
          </div>
        </form>
      )}

      {/* Daftar Periode Survei + Filter & Pencarian */}
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 className="text-base font-bold text-slate-900">
            Daftar Periode Survei ({filteredPeriods.length}
            {filteredPeriods.length !== periods.length
              ? ` dari ${periods.length}`
              : ''}
            )
          </h2>

          {periods.length > 0 && (
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="flex flex-wrap gap-1">
                {STATUS_FILTER_OPTIONS.map((opt) => {
                  const active = statusFilter === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setStatusFilter(opt.value)}
                      className={`min-h-[34px] rounded-xl px-2.5 py-1 text-xs font-semibold transition ${
                        active
                          ? 'bg-emerald-600 text-white shadow-sm'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {opt.label} ({statusCounts[opt.value]})
                    </button>
                  );
                })}
              </div>

              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cari periode / tahun..."
                  aria-label="Cari periode survei"
                  className="min-h-[36px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-8 py-1.5 text-xs text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Hapus pencarian"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
            Memuat daftar periode survei...
          </div>
        ) : periods.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3 sm:p-10">
            <ClipboardCheck className="mx-auto h-10 w-10 text-slate-300" />
            <div>
              <p className="text-sm font-bold text-slate-800">
                Belum Ada Periode Survei
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Buat periode survei akhir semester pertama melalui formulir di
                atas untuk mulai mengumpulkan umpan balik Siswa, GTK, dan Orang
                Tua.
              </p>
            </div>
            {canManage && !showCreateForm && (
              <button
                type="button"
                onClick={() => setShowCreateForm(true)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Plus className="h-4 w-4" />
                Buat Periode Pertama
              </button>
            )}
          </div>
        ) : filteredPeriods.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 space-y-2">
            <p>Tidak ada periode survei yang cocok dengan filter saat ini.</p>
            <button
              type="button"
              onClick={() => {
                setStatusFilter('ALL');
                setSearchQuery('');
              }}
              className="text-xs font-semibold text-emerald-700 hover:underline"
            >
              Reset Filter
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {filteredPeriods.map((period) => {
              const badge = STATUS_BADGE[period.status];
              const isBusy = busyPeriodId === period.id;
              const resp = period.stats?.responses ?? {
                total: 0,
                valid: 0,
                suspect: 0,
                excluded: 0,
              };
              const startText = formatScheduleDate(period.starts_at);
              const endText = formatScheduleDate(period.ends_at);

              return (
                <div
                  key={period.id}
                  className={`min-w-0 rounded-2xl border bg-white p-4 shadow-sm space-y-4 transition sm:p-5 ${
                    period.status === 'OPEN'
                      ? 'border-emerald-200 ring-1 ring-emerald-500/15'
                      : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                          TA {period.academic_year_label} • {period.semester}
                        </span>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-600">
                          Sampling: {period.subject_sampling_rounding} • K-Anon
                          ≥ {period.min_respondents_k_anonymity}
                        </span>
                        {period.require_student_completion_for_report && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800">
                            <Lock className="h-3 w-3 shrink-0" />
                            Gerbang Rapor Aktif
                          </span>
                        )}
                      </div>

                      <h3 className="break-words text-base font-bold text-slate-900">
                        {period.title}
                      </h3>

                      {(startText || endText) && (
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                          <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span>
                            Jadwal: {startText ?? 'Segera'} —{' '}
                            {endText ?? 'Tanpa batas'}
                          </span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                        <span className="shrink-0 font-medium">
                          Tautan Orang Tua:
                        </span>
                        <code className="min-w-0 break-all rounded-lg bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-800">
                          /survei/orang-tua/{period.public_parent_slug}
                        </code>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopyParentLink(
                                period.public_parent_slug
                              )
                            }
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
                          >
                            {copiedSlug === period.public_parent_slug ? (
                              <>
                                <Check className="h-3.5 w-3.5" /> Tersalin
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" /> Salin Link
                              </>
                            )}
                          </button>
                          <a
                            href={`/survei/orang-tua/${period.public_parent_slug}`}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Buka tautan publik ${period.title}`}
                            className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-emerald-300 hover:text-emerald-700"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      </div>
                    </div>

                    {/* Tombol Aksi */}
                    {canManage && (
                      <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                        {period.status !== 'OPEN' &&
                          period.status !== 'ARCHIVED' && (
                            <button
                              type="button"
                              disabled={Boolean(busyPeriodId)}
                              onClick={() =>
                                void handleStatusChange(period, 'OPEN')
                              }
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Play className="h-3.5 w-3.5" />
                              )}
                              Buka Survei
                            </button>
                          )}
                        {period.status === 'OPEN' && (
                          <button
                            type="button"
                            disabled={Boolean(busyPeriodId)}
                            onClick={() =>
                              void handleStatusChange(period, 'CLOSED')
                            }
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Square className="h-3.5 w-3.5" />
                            )}
                            Tutup Survei
                          </button>
                        )}
                        {period.status === 'CLOSED' && (
                          <button
                            type="button"
                            disabled={Boolean(busyPeriodId)}
                            onClick={() =>
                              void handleStatusChange(period, 'ARCHIVED')
                            }
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Archive className="h-3.5 w-3.5" />
                            Arsipkan
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(busyPeriodId)}
                          onClick={() => openEditModal(period)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        {resp.total === 0 && (
                          <button
                            type="button"
                            disabled={Boolean(busyPeriodId)}
                            onClick={() => setConfirmDelete(period)}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Hapus
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Ringkasan Ketuntasan & Data Health */}
                  <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-3 lg:grid-cols-6">
                    <div className="rounded-xl bg-slate-50 px-3 py-2">
                      <p className="text-[11px] font-medium text-slate-500">
                        Siswa Tuntas
                      </p>
                      <p className="text-sm font-bold text-slate-900">
                        {period.stats?.siswaTuntas ?? 0}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 px-3 py-2">
                      <p className="text-[11px] font-medium text-slate-500">
                        GTK Tuntas
                      </p>
                      <p className="text-sm font-bold text-slate-900">
                        {period.stats?.gtkTuntas ?? 0}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 px-3 py-2">
                      <p className="text-[11px] font-medium text-slate-500">
                        Ortu Tuntas
                      </p>
                      <p className="text-sm font-bold text-slate-900">
                        {period.stats?.ortuTuntas ?? 0}
                      </p>
                    </div>
                    <div className="rounded-xl bg-emerald-50/70 px-3 py-2">
                      <p className="text-[11px] font-medium text-emerald-700">
                        QC Valid
                      </p>
                      <p className="text-sm font-bold text-emerald-900">
                        {resp.valid}
                      </p>
                    </div>
                    <div className="rounded-xl bg-amber-50/70 px-3 py-2">
                      <p className="text-[11px] font-medium text-amber-700">
                        QC Suspect
                      </p>
                      <p className="text-sm font-bold text-amber-900">
                        {resp.suspect}
                      </p>
                    </div>
                    <div className="rounded-xl bg-rose-50/70 px-3 py-2">
                      <p className="text-[11px] font-medium text-rose-700">
                        QC Excluded
                      </p>
                      <p className="text-sm font-bold text-rose-900">
                        {resp.excluded}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal Edit Periode (Responsive + Scrollable + Focus Trap + Escape/Backdrop) */}
      {editingPeriod && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-period-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busyPeriodId) {
              setEditingPeriod(null);
              setEditFormError(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
        >
          <form
            ref={editModalRef}
            onSubmit={handleSaveEdit}
            noValidate
            className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3
                id="edit-period-title"
                className="text-base font-bold text-slate-900"
              >
                Edit Pengaturan Periode
              </h3>
              <button
                type="button"
                disabled={Boolean(busyPeriodId)}
                onClick={() => {
                  setEditingPeriod(null);
                  setEditFormError(null);
                }}
                aria-label="Tutup modal edit"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
              {editFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{editFormError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="edit-title"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Judul Periode
                </label>
                <input
                  id="edit-title"
                  type="text"
                  value={editForm.title}
                  onChange={(e) => {
                    setEditFormError(null);
                    setEditForm((p) => ({ ...p, title: e.target.value }));
                  }}
                  required
                  maxLength={160}
                  className={INPUT_CLASS}
                />
              </div>

              <div>
                <label
                  htmlFor="edit-slug"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Slug Tautan Publik Orang Tua
                </label>
                <input
                  id="edit-slug"
                  type="text"
                  value={editForm.public_parent_slug}
                  onChange={(e) => {
                    setEditFormError(null);
                    setEditForm((p) => ({
                      ...p,
                      public_parent_slug: sanitizeSlugInput(e.target.value),
                    }));
                  }}
                  required
                  maxLength={80}
                  className={`${INPUT_CLASS} font-mono`}
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <label
                    htmlFor="edit-rounding"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Pembulatan Mapel
                  </label>
                  <select
                    id="edit-rounding"
                    value={editForm.subject_sampling_rounding}
                    onChange={(e) =>
                      setEditForm((p) => ({
                        ...p,
                        subject_sampling_rounding: e.target
                          .value as SurveySamplingRounding,
                      }))
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="FLOOR">FLOOR (⌊N/2⌋ + 1)</option>
                    <option value="CEIL">CEIL (⌈N/2⌉ + 1)</option>
                  </select>
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor="edit-k-anon"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Ambang K-Anonymity (1–50)
                  </label>
                  <input
                    id="edit-k-anon"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={50}
                    value={editForm.min_respondents_k_anonymity}
                    onChange={(e) => {
                      setEditFormError(null);
                      setEditForm((p) => ({
                        ...p,
                        min_respondents_k_anonymity: e.target.value,
                      }));
                    }}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <label
                    htmlFor="edit-starts-at"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Jadwal Mulai
                  </label>
                  <input
                    id="edit-starts-at"
                    type="datetime-local"
                    value={editForm.starts_at}
                    onChange={(e) => {
                      setEditFormError(null);
                      setEditForm((p) => ({ ...p, starts_at: e.target.value }));
                    }}
                    className={INPUT_CLASS}
                  />
                </div>
                <div className="min-w-0">
                  <label
                    htmlFor="edit-ends-at"
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    Jadwal Selesai
                  </label>
                  <input
                    id="edit-ends-at"
                    type="datetime-local"
                    value={editForm.ends_at}
                    onChange={(e) => {
                      setEditFormError(null);
                      setEditForm((p) => ({ ...p, ends_at: e.target.value }));
                    }}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={editForm.require_student_completion_for_report}
                  onChange={(e) =>
                    setEditForm((p) => ({
                      ...p,
                      require_student_completion_for_report: e.target.checked,
                    }))
                  }
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600"
                />
                <span>
                  Aktifkan Gerbang Blokir Nilai/Rapor Siswa & Orang Tua
                </span>
              </label>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={Boolean(busyPeriodId)}
                onClick={() => {
                  setEditingPeriod(null);
                  setEditFormError(null);
                }}
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={busyPeriodId === editingPeriod.id}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busyPeriodId === editingPeriod.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                <span>Simpan Perubahan</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Konfirmasi Hapus */}
      {confirmDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-period-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busyPeriodId) {
              setConfirmDelete(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
        >
          <div
            ref={deleteModalRef}
            className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-5 shadow-xl space-y-4 sm:p-6"
          >
            <h3
              id="delete-period-title"
              className="text-base font-bold text-slate-900"
            >
              Hapus Periode Survei?
            </h3>
            <p className="break-words text-sm text-slate-600">
              Anda yakin ingin menghapus periode{' '}
              <strong className="text-slate-900">{confirmDelete.title}</strong>?
              Tindakan ini hanya diizinkan untuk periode yang belum memiliki
              jawaban masuk.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={Boolean(busyPeriodId)}
                onClick={() => setConfirmDelete(null)}
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyPeriodId === confirmDelete.id}
                onClick={() => void handleDeletePeriod()}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busyPeriodId === confirmDelete.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                <span>Ya, Hapus</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
