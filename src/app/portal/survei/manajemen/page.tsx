'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Award,
  Calendar,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  Clock,
  Copy,
  Database,
  Edit3,
  ExternalLink,
  Loader2,
  Lock,
  LogIn,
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
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  EmptyState,
  ErrorState,
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';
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

type PeriodFieldName =
  | 'academic_year_id'
  | 'title'
  | 'public_parent_slug'
  | 'starts_at'
  | 'ends_at'
  | 'min_respondents_k_anonymity';

type PeriodFieldErrors = Partial<Record<PeriodFieldName, string>>;

type BusyActionType = 'OPEN' | 'CLOSED' | 'ARCHIVED' | 'EDIT' | 'DELETE';

interface BusyActionState {
  periodId: string;
  type: BusyActionType;
}

interface PeriodFormState {
  academic_year_id: string;
  semester: 'GANJIL' | 'GENAP';
  title: string;
  public_parent_slug: string;
  starts_at: string;
  ends_at: string;
  subject_sampling_rounding: SurveySamplingRounding;
  require_student_completion_for_report: boolean;
  min_respondents_k_anonymity: string;
}

interface EditFormState {
  title: string;
  public_parent_slug: string;
  starts_at: string;
  ends_at: string;
  subject_sampling_rounding: SurveySamplingRounding;
  require_student_completion_for_report: boolean;
  min_respondents_k_anonymity: string;
}

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PAGE_SIZE = 10;

const INPUT_CLASS =
  'w-full max-w-full min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50 disabled:text-slate-400 sm:text-sm';

const EMPTY_CREATE_FORM: PeriodFormState = {
  academic_year_id: '',
  semester: 'GANJIL',
  title: '',
  public_parent_slug: '',
  starts_at: '',
  ends_at: '',
  subject_sampling_rounding: 'FLOOR',
  require_student_completion_for_report: true,
  min_respondents_k_anonymity: '5',
};

const EMPTY_EDIT_FORM: EditFormState = {
  title: '',
  public_parent_slug: '',
  starts_at: '',
  ends_at: '',
  subject_sampling_rounding: 'FLOOR',
  require_student_completion_for_report: true,
  min_respondents_k_anonymity: '5',
};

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
  return ['evaluasi', cleanYear, semester.toLowerCase()]
    .filter(Boolean)
    .join('-');
}

function sanitizeSlugInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '');
}

function normalizeSlugOnBlur(value: string): string {
  return sanitizeSlugInput(value)
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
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

function formatCreatedDate(iso: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function buildInitialCreateForm(
  years: AcademicYearOption[],
  existingPeriods: SurveyPeriodRow[]
): PeriodFormState {
  if (years.length === 0) return EMPTY_CREATE_FORM;
  const activeYear = years.find((y) => y.is_active) ?? years[0];
  let sem: 'GANJIL' | 'GENAP' =
    activeYear.semester === 'GENAP' ? 'GENAP' : 'GANJIL';

  const hasCurrentCombo = existingPeriods.some(
    (p) => p.academic_year_id === activeYear.id && p.semester === sem
  );
  if (hasCurrentCombo) {
    const opposite: 'GANJIL' | 'GENAP' = sem === 'GANJIL' ? 'GENAP' : 'GANJIL';
    const hasOppositeCombo = existingPeriods.some(
      (p) => p.academic_year_id === activeYear.id && p.semester === opposite
    );
    if (!hasOppositeCombo) {
      sem = opposite;
    }
  }

  return {
    ...EMPTY_CREATE_FORM,
    academic_year_id: activeYear.id,
    semester: sem,
    title: `Survei Evaluasi Akhir Semester ${sem === 'GANJIL' ? 'Ganjil' : 'Genap'} ${activeYear.name}`,
    public_parent_slug: slugifyPeriod(activeYear.name, sem),
  };
}

function validatePeriodFields(fields: {
  title: string;
  public_parent_slug: string;
  starts_at: string;
  ends_at: string;
  min_respondents_k_anonymity: string;
}): { summary: string; fieldErrors: PeriodFieldErrors } | null {
  const fieldErrors: PeriodFieldErrors = {};

  const title = fields.title.trim();
  if (title.length < 5) {
    fieldErrors.title = 'Judul periode survei minimal 5 karakter.';
  } else if (title.length > 160) {
    fieldErrors.title = 'Judul periode survei maksimal 160 karakter.';
  }

  const slug = normalizeSlugOnBlur(fields.public_parent_slug);
  if (slug.length < 4 || slug.length > 80 || !SLUG_REGEX.test(slug)) {
    fieldErrors.public_parent_slug =
      'Slug tautan orang tua harus 4–80 karakter (huruf kecil, angka, dan tanda hubung).';
  }

  const kRaw = fields.min_respondents_k_anonymity.trim();
  const kVal = /^\d+$/.test(kRaw) ? Number(kRaw) : Number.NaN;
  if (!Number.isInteger(kVal) || kVal < 1 || kVal > 50) {
    fieldErrors.min_respondents_k_anonymity =
      'Ambang K-Anonymity harus berupa angka bulat antara 1 sampai 50.';
  }

  const hasStartText = fields.starts_at.trim().length > 0;
  const hasEndText = fields.ends_at.trim().length > 0;
  const startIso = fromLocalDateTimeInput(fields.starts_at);
  const endIso = fromLocalDateTimeInput(fields.ends_at);

  if (hasStartText && !startIso) {
    fieldErrors.starts_at = 'Format tanggal/waktu jadwal mulai tidak valid.';
  }
  if (hasEndText && !endIso) {
    fieldErrors.ends_at = 'Format tanggal/waktu jadwal selesai tidak valid.';
  }
  if (
    startIso &&
    endIso &&
    new Date(endIso).getTime() <= new Date(startIso).getTime()
  ) {
    fieldErrors.ends_at =
      'Jadwal selesai harus lebih besar dari jadwal mulai.';
  }

  const firstMessage = Object.values(fieldErrors)[0];
  if (!firstMessage) return null;
  return { summary: firstMessage, fieldErrors };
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
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function ManajemenPeriodeSurveiPage() {
  const {
    user,
    roles,
    loading: sessionLoading,
    hasPermission,
  } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.SURVEI_MANAGE);
  const canViewMonitoring = hasPermission(
    PERMISSIONS.SURVEI_MONITOR_PARTICIPATION
  );
  const canViewReports = hasPermission(PERMISSIONS.SURVEI_REPORT_VIEW);

  const [authStatus, setAuthStatus] = useState<
    'ok' | 'unauthenticated' | 'forbidden'
  >('ok');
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
  const [page, setPage] = useState(1);

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formFieldErrors, setFormFieldErrors] = useState<PeriodFieldErrors>({});

  const [busyAction, setBusyAction] = useState<BusyActionState | null>(null);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  const [editingPeriod, setEditingPeriod] = useState<SurveyPeriodRow | null>(
    null
  );
  const [editFormError, setEditFormError] = useState<string | null>(null);
  const [editFieldErrors, setEditFieldErrors] = useState<PeriodFieldErrors>({});

  const [confirmDelete, setConfirmDelete] = useState<SurveyPeriodRow | null>(
    null
  );
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [statusConfirm, setStatusConfirm] = useState<{
    period: SurveyPeriodRow;
    nextStatus: SurveyPeriodStatus;
  } | null>(null);
  const [statusConfirmError, setStatusConfirmError] = useState<string | null>(
    null
  );

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const mutatingRef = useRef(false);
  const backdropMouseDownRef = useRef(false);

  const editModalRef = useRef<HTMLFormElement | null>(null);
  const deleteModalRef = useRef<HTMLDivElement | null>(null);
  const statusModalRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(editModalRef, Boolean(editingPeriod));
  useFocusTrap(deleteModalRef, Boolean(confirmDelete));
  useFocusTrap(statusModalRef, Boolean(statusConfirm));

  const [form, setForm] = useState<PeriodFormState>(EMPTY_CREATE_FORM);
  const [editForm, setEditForm] = useState<EditFormState>(EMPTY_EDIT_FORM);

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  const closeAllModals = useCallback(() => {
    setEditingPeriod(null);
    setEditForm(EMPTY_EDIT_FORM);
    setEditFormError(null);
    setEditFieldErrors({});
    setConfirmDelete(null);
    setDeleteError(null);
    setStatusConfirm(null);
    setStatusConfirmError(null);
  }, []);

  const handleAuthHttpFailure = useCallback(
    (res: Response, data: Record<string, unknown>): boolean => {
      if (res.status === 401) {
        clearPortalSessionCache();
        closeAllModals();
        setAuthStatus('unauthenticated');
        const msg =
          typeof data?.error === 'string'
            ? data.error
            : 'Sesi login Anda telah berakhir. Silakan masuk kembali.';
        showToast(msg, 'err');
        return true;
      }
      if (res.status === 403) {
        clearPortalSessionCache();
        closeAllModals();
        setAuthStatus('forbidden');
        const msg =
          typeof data?.error === 'string'
            ? data.error
            : 'Peran akun Anda tidak memiliki izin untuk mengelola periode survei.';
        showToast(msg, 'err');
        return true;
      }
      return false;
    },
    [closeAllModals, showToast]
  );

  const loadData = useCallback(
    async (mode: 'initial' | 'refresh' = 'refresh') => {
      if (!user || !canManage) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestIdRef.current;

      if (mode === 'refresh') setRefreshing(true);

      try {
        const res = await fetch('/api/survei/periods', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        if (reqId !== requestIdRef.current || controller.signal.aborted) return;

        if (handleAuthHttpFailure(res, data)) {
          return;
        }

        if (!res.ok) {
          throw new Error(
            typeof data?.error === 'string'
              ? data.error
              : 'Gagal memuat data periode survei.'
          );
        }

        setAuthStatus('ok');
        setConfigured(Boolean(data?.configured));
        setPepperConfigured(Boolean(data?.pepperConfigured));
        setQuestionBankCount(Number(data?.questionBankCount ?? 0));
        setExpectedBankCount(Number(data?.expectedQuestionBankCount ?? 108));
        setLoadError(
          typeof data?.configError === 'string' ? data.configError : null
        );

        const years: AcademicYearOption[] = Array.isArray(data?.academicYears)
          ? (data.academicYears as AcademicYearOption[])
          : [];
        const loadedPeriods: SurveyPeriodRow[] = Array.isArray(data?.periods)
          ? (data.periods as SurveyPeriodRow[])
          : [];
        setAcademicYears(years);
        setPeriods(loadedPeriods);

        if (!hasInitializedFormToggleRef.current) {
          hasInitializedFormToggleRef.current = true;
          setShowCreateForm(loadedPeriods.length === 0);
        }

        // Auto-isi form awal dari Tahun Ajaran aktif (hanya jika belum pernah diisi)
        setForm((prev) => {
          if (prev.academic_year_id || years.length === 0) return prev;
          return buildInitialCreateForm(years, loadedPeriods);
        });
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqId !== requestIdRef.current) return;
        setLoadError((err as Error)?.message || 'Gagal terhubung ke server.');
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, canManage, handleAuthHttpFailure]
  );

  useEffect(() => {
    if (sessionLoading || !user || !canManage) {
      return;
    }
    const timer = window.setTimeout(() => {
      void loadData('initial');
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [sessionLoading, user, canManage, loadData]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Kunci scroll halaman (html & body) dan tangkap Escape saat ada modal terbuka
  const hasOpenModal = Boolean(editingPeriod || confirmDelete || statusConfirm);
  useEffect(() => {
    if (!hasOpenModal) return;

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !mutatingRef.current) {
        closeAllModals();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      html.style.overflow =
        prevHtmlOverflow === 'hidden' ? '' : prevHtmlOverflow;
      body.style.overflow =
        prevBodyOverflow === 'hidden' ? '' : prevBodyOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hasOpenModal, closeAllModals]);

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

  const totalPages = Math.max(1, Math.ceil(filteredPeriods.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedPeriods = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredPeriods.slice(start, start + PAGE_SIZE);
  }, [filteredPeriods, safePage]);

  const activeOpenPeriod = useMemo(
    () => periods.find((p) => p.status === 'OPEN') ?? null,
    [periods]
  );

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

  const isAnyBusy = Boolean(busyAction) || saving;

  function handleYearOrSemesterChange(
    nextYearId: string,
    nextSemester: 'GANJIL' | 'GENAP'
  ) {
    const yearObj = academicYears.find((y) => y.id === nextYearId);
    setFormError(null);
    setFormFieldErrors((prev) => ({
      ...prev,
      academic_year_id: undefined,
      title: undefined,
      public_parent_slug: undefined,
    }));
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
    if (
      !user ||
      !canManage ||
      authStatus !== 'ok' ||
      !configured ||
      mutatingRef.current
    ) {
      return;
    }

    if (!form.academic_year_id) {
      setFormError('Silakan pilih Tahun Ajaran terlebih dahulu.');
      setFormFieldErrors({ academic_year_id: 'Tahun Ajaran wajib dipilih.' });
      return;
    }

    const normalizedSlug = normalizeSlugOnBlur(form.public_parent_slug);
    const validation = validatePeriodFields({
      ...form,
      public_parent_slug: normalizedSlug,
    });
    if (validation) {
      setFormError(validation.summary);
      setFormFieldErrors(validation.fieldErrors);
      return;
    }

    mutatingRef.current = true;
    setFormError(null);
    setFormFieldErrors({});
    setSaving(true);
    try {
      const res = await fetch('/api/survei/periods', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          academic_year_id: form.academic_year_id,
          semester: form.semester,
          title: form.title.trim(),
          public_parent_slug: normalizedSlug,
          status: 'DRAFT',
          starts_at: fromLocalDateTimeInput(form.starts_at),
          ends_at: fromLocalDateTimeInput(form.ends_at),
          subject_sampling_rounding: form.subject_sampling_rounding,
          require_student_completion_for_report:
            form.require_student_completion_for_report,
          min_respondents_k_anonymity: Number(form.min_respondents_k_anonymity),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (handleAuthHttpFailure(res, data)) return;

      if (res.status === 202 && data?.queuedOffline) {
        setShowCreateForm(false);
        showToast(
          typeof data?.message === 'string'
            ? data.message
            : 'Permintaan pembuatan periode disimpan ke antrean offline.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : 'Gagal membuat periode survei.'
        );
      }

      const oppositeSemester: 'GANJIL' | 'GENAP' =
        form.semester === 'GANJIL' ? 'GENAP' : 'GANJIL';
      const selectedYearObj = academicYears.find(
        (y) => y.id === form.academic_year_id
      );
      setForm((prev) => ({
        ...prev,
        semester: oppositeSemester,
        title: selectedYearObj
          ? `Survei Evaluasi Akhir Semester ${oppositeSemester === 'GANJIL' ? 'Ganjil' : 'Genap'} ${selectedYearObj.name}`
          : '',
        public_parent_slug: selectedYearObj
          ? slugifyPeriod(selectedYearObj.name, oppositeSemester)
          : '',
        starts_at: '',
        ends_at: '',
      }));
      setShowCreateForm(false);
      setPage(1);
      showToast('Periode survei baru berhasil dibuat dengan status DRAFT.');
      await loadData('refresh');
    } catch (err) {
      const message = (err as Error)?.message || 'Gagal membuat periode.';
      setFormError(message);
      showToast(message, 'err');
    } finally {
      mutatingRef.current = false;
      setSaving(false);
    }
  }

  function openStatusModal(
    period: SurveyPeriodRow,
    nextStatus: SurveyPeriodStatus
  ) {
    if (!user || !canManage || authStatus !== 'ok' || mutatingRef.current) {
      return;
    }
    closeAllModals();
    setStatusConfirm({ period, nextStatus });
    setStatusConfirmError(null);
  }

  async function handleConfirmStatusChange() {
    if (
      !user ||
      !canManage ||
      authStatus !== 'ok' ||
      !statusConfirm ||
      mutatingRef.current
    ) {
      return;
    }

    const { period, nextStatus } = statusConfirm;
    const actionType: BusyActionType =
      nextStatus === 'OPEN'
        ? 'OPEN'
        : nextStatus === 'CLOSED'
          ? 'CLOSED'
          : 'ARCHIVED';

    mutatingRef.current = true;
    setStatusConfirmError(null);
    setBusyAction({ periodId: period.id, type: actionType });
    try {
      const res = await fetch(`/api/survei/periods/${period.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (handleAuthHttpFailure(res, data)) return;

      if (res.status === 202 && data?.queuedOffline) {
        closeAllModals();
        showToast(
          typeof data?.message === 'string'
            ? data.message
            : 'Perubahan status disimpan ke antrean offline.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : 'Gagal mengubah status periode.'
        );
      }
      closeAllModals();
      showToast(
        `Status periode "${period.title}" diperbarui menjadi ${STATUS_BADGE[nextStatus].label}.`
      );
      await loadData('refresh');
    } catch (err) {
      const message = (err as Error)?.message || 'Gagal mengubah status.';
      setStatusConfirmError(message);
      showToast(message, 'err');
    } finally {
      mutatingRef.current = false;
      setBusyAction(null);
    }
  }

  function openEditModal(period: SurveyPeriodRow) {
    if (!user || !canManage || authStatus !== 'ok' || mutatingRef.current) {
      return;
    }
    closeAllModals();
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
    if (
      !user ||
      !canManage ||
      authStatus !== 'ok' ||
      !editingPeriod ||
      mutatingRef.current
    ) {
      return;
    }

    const normalizedSlug = normalizeSlugOnBlur(editForm.public_parent_slug);
    const validation = validatePeriodFields({
      ...editForm,
      public_parent_slug: normalizedSlug,
    });
    if (validation) {
      setEditFormError(validation.summary);
      setEditFieldErrors(validation.fieldErrors);
      return;
    }

    mutatingRef.current = true;
    setEditFormError(null);
    setEditFieldErrors({});
    setBusyAction({ periodId: editingPeriod.id, type: 'EDIT' });
    try {
      const res = await fetch(`/api/survei/periods/${editingPeriod.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: editForm.title.trim(),
          public_parent_slug: normalizedSlug,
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
      const data = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (handleAuthHttpFailure(res, data)) return;

      if (res.status === 202 && data?.queuedOffline) {
        closeAllModals();
        showToast(
          typeof data?.message === 'string'
            ? data.message
            : 'Perubahan periode disimpan ke antrean offline.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : 'Gagal menyimpan perubahan periode.'
        );
      }
      closeAllModals();
      showToast('Pengaturan periode survei berhasil diperbarui.');
      await loadData('refresh');
    } catch (err) {
      const message = (err as Error)?.message || 'Gagal menyimpan perubahan.';
      setEditFormError(message);
      showToast(message, 'err');
    } finally {
      mutatingRef.current = false;
      setBusyAction(null);
    }
  }

  function openDeleteModal(period: SurveyPeriodRow) {
    if (!user || !canManage || authStatus !== 'ok' || mutatingRef.current) {
      return;
    }
    closeAllModals();
    setConfirmDelete(period);
    setDeleteError(null);
  }

  async function handleDeletePeriod() {
    if (
      !user ||
      !canManage ||
      authStatus !== 'ok' ||
      !confirmDelete ||
      mutatingRef.current
    ) {
      return;
    }

    mutatingRef.current = true;
    setDeleteError(null);
    setBusyAction({ periodId: confirmDelete.id, type: 'DELETE' });
    try {
      const res = await fetch(`/api/survei/periods/${confirmDelete.id}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (handleAuthHttpFailure(res, data)) return;

      if (res.status === 202 && data?.queuedOffline) {
        closeAllModals();
        showToast(
          typeof data?.message === 'string'
            ? data.message
            : 'Permintaan hapus periode disimpan ke antrean offline.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data?.error === 'string'
            ? data.error
            : 'Gagal menghapus periode.'
        );
      }
      closeAllModals();
      showToast('Periode survei kosong berhasil dihapus.');
      await loadData('refresh');
    } catch (err) {
      const message = (err as Error)?.message || 'Gagal menghapus periode.';
      setDeleteError(message);
      showToast(message, 'err');
    } finally {
      mutatingRef.current = false;
      setBusyAction(null);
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

  function handleResetFilters() {
    setStatusFilter('ALL');
    setSearchQuery('');
    setPage(1);
  }

  // Gate 1: Sesi sedang diverifikasi
  if (sessionLoading) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
        <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-emerald-600" />
        Memverifikasi sesi dan hak akses manajemen survei...
      </div>
    );
  }

  // Gate 2: Tidak terautentikasi atau sesi berakhir (401)
  if (!user || authStatus === 'unauthenticated') {
    return (
      <div
        role="alert"
        className="mx-auto max-w-xl rounded-3xl border border-amber-200 bg-white p-7 text-center shadow-sm space-y-4 sm:p-9"
      >
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-200 bg-amber-50 text-amber-600">
          <Clock className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-800">
            401 • Sesi Berakhir
          </span>
          <h1 className="text-lg font-bold text-slate-900">
            Sesi Login Tidak Aktif
          </h1>
          <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">
            Anda harus masuk kembali menggunakan akun yang berwenang untuk
            mengelola periode survei evaluasi 360°.
          </p>
        </div>
        <div className="pt-1">
          <Link
            href="/login?next=/portal/survei/manajemen"
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
          >
            <LogIn className="h-4 w-4" />
            <span>Masuk Kembali</span>
          </Link>
        </div>
      </div>
    );
  }

  // Gate 3: RBAC ditolak (UI guard + 403 backend)
  if (!canManage || authStatus === 'forbidden') {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  const normalizedEditSlug = normalizeSlugOnBlur(editForm.public_parent_slug);

  return (
    <div className="min-w-0 max-w-full space-y-6 overflow-x-clip">
      {/* Toast Notification (z-[60] di atas modal z-50 & di atas bottom nav mobile) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 right-4 z-[60] flex items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg lg:bottom-5 lg:left-auto lg:right-5 lg:max-w-md ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex min-w-0 items-start gap-2.5">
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
            className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg opacity-75 hover:bg-black/5 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-start gap-2.5 text-lg font-bold leading-tight text-slate-900 sm:items-center sm:text-xl">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <ClipboardCheck className="h-5 w-5" />
            </span>
            <span className="break-words">
              Manajemen Periode Survei Evaluasi
            </span>
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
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
            disabled={loading || refreshing || isAnyBusy}
            aria-busy={refreshing || undefined}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading || refreshing ? 'animate-spin' : ''}`}
            />
            <span>Muat Ulang</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFormError(null);
              setFormFieldErrors({});
              setShowCreateForm((v) => !v);
            }}
            aria-expanded={showCreateForm}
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
        </div>
      </div>

      {/* Status Kesehatan Database Survei (DB-2) */}
      {loading ? (
        <div
          aria-label="Memuat status kesehatan database survei"
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="animate-pulse rounded-2xl border border-slate-200 bg-white p-4 space-y-2"
            >
              <div className="h-3.5 w-1/2 rounded bg-slate-200" />
              <div className="h-4 w-2/3 rounded bg-slate-200" />
              <div className="h-3 w-3/4 rounded bg-slate-100" />
            </div>
          ))}
        </div>
      ) : (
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
            <p className="mt-1 text-sm font-bold tabular-nums text-slate-900">
              {questionBankCount} / {expectedBankCount} Butir Aktif
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              {questionBankCount >= expectedBankCount
                ? '99 baku + 3 Attention Check + 6 Reverse-Coded'
                : 'Jalankan SQL 0001–0004 pada DB Survei'}
            </p>
          </div>
        </div>
      )}

      {loadError && periods.length > 0 && (
        <ErrorState
          compact
          title="Perhatian Koneksi / Konfigurasi"
          message={loadError}
          onRetry={() => void loadData('refresh')}
          retrying={refreshing}
        />
      )}

      {/* Form Buat Periode Baru (Collapsible) */}
      {showCreateForm && (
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
            <button
              type="button"
              onClick={() => {
                setFormError(null);
                setFormFieldErrors({});
                setShowCreateForm(false);
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-700"
            >
              <ChevronUp className="h-4 w-4" />
              <span>Sembunyikan</span>
            </button>
          </div>

          {formError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span className="break-words">{formError}</span>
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
                aria-invalid={
                  Boolean(formFieldErrors.academic_year_id) || undefined
                }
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
              {formFieldErrors.academic_year_id && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {formFieldErrors.academic_year_id}
                </p>
              )}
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
                aria-invalid={Boolean(formFieldErrors.title) || undefined}
                onChange={(e) => {
                  setFormError(null);
                  setFormFieldErrors((prev) => ({ ...prev, title: undefined }));
                  setForm((p) => ({ ...p, title: e.target.value }));
                }}
                placeholder="Contoh: Survei Evaluasi Akhir Semester Ganjil 2026/2027"
                required
                maxLength={160}
                className={INPUT_CLASS}
              />
              {formFieldErrors.title && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {formFieldErrors.title}
                </p>
              )}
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
                aria-invalid={
                  Boolean(formFieldErrors.public_parent_slug) || undefined
                }
                onChange={(e) => {
                  setFormError(null);
                  setFormFieldErrors((prev) => ({
                    ...prev,
                    public_parent_slug: undefined,
                  }));
                  setForm((p) => ({
                    ...p,
                    public_parent_slug: sanitizeSlugInput(e.target.value),
                  }));
                }}
                onBlur={() =>
                  setForm((p) => ({
                    ...p,
                    public_parent_slug: normalizeSlugOnBlur(
                      p.public_parent_slug
                    ),
                  }))
                }
                placeholder="evaluasi-2026-2027-ganjil"
                required
                maxLength={80}
                className={`${INPUT_CLASS} font-mono`}
              />
              {formFieldErrors.public_parent_slug && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {formFieldErrors.public_parent_slug}
                </p>
              )}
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
                aria-invalid={
                  Boolean(formFieldErrors.min_respondents_k_anonymity) ||
                  undefined
                }
                onChange={(e) => {
                  setFormError(null);
                  setFormFieldErrors((prev) => ({
                    ...prev,
                    min_respondents_k_anonymity: undefined,
                  }));
                  setForm((p) => ({
                    ...p,
                    min_respondents_k_anonymity: e.target.value,
                  }));
                }}
                className={INPUT_CLASS}
              />
              {formFieldErrors.min_respondents_k_anonymity && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {formFieldErrors.min_respondents_k_anonymity}
                </p>
              )}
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
                aria-invalid={Boolean(formFieldErrors.starts_at) || undefined}
                onChange={(e) => {
                  setFormError(null);
                  setFormFieldErrors((prev) => ({
                    ...prev,
                    starts_at: undefined,
                    ends_at: undefined,
                  }));
                  setForm((p) => ({ ...p, starts_at: e.target.value }));
                }}
                className={INPUT_CLASS}
              />
              {formFieldErrors.starts_at && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {formFieldErrors.starts_at}
                </p>
              )}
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
                aria-invalid={Boolean(formFieldErrors.ends_at) || undefined}
                onChange={(e) => {
                  setFormError(null);
                  setFormFieldErrors((prev) => ({
                    ...prev,
                    ends_at: undefined,
                  }));
                  setForm((p) => ({ ...p, ends_at: e.target.value }));
                }}
                className={INPUT_CLASS}
              />
              {formFieldErrors.ends_at && (
                <p className="mt-1 text-[11px] font-medium text-rose-600">
                  {formFieldErrors.ends_at}
                </p>
              )}
            </div>

            <p className="text-[11px] leading-relaxed text-slate-500 md:col-span-2 lg:col-span-4">
              Otomatisasi jadwal: periode <strong>DRAFT</strong> dengan Jadwal
              Mulai akan otomatis aktif (<strong>OPEN</strong>) saat waktunya
              tiba, dan periode <strong>OPEN</strong> akan otomatis ditutup (
              <strong>CLOSED</strong>) setelah melewati Jadwal Selesai.
            </p>

            <div className="flex min-w-0 items-center md:col-span-2">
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
                  Blokir sementara halaman nilai Siswa &amp; Orang Tua saat
                  periode OPEN hingga berstatus TUNTAS.
                </span>
              </label>
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setFormError(null);
                setFormFieldErrors({});
                setShowCreateForm(false);
              }}
              className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              aria-busy={saving || undefined}
              disabled={
                saving || !configured || !form.academic_year_id || isAnyBusy
              }
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              <span>
                {saving ? 'Menyimpan...' : 'Simpan Periode (DRAFT)'}
              </span>
            </button>
          </div>
        </form>
      )}

      {/* Daftar Periode Survei + Filter & Pencarian */}
      <div className="space-y-4">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">
              Daftar Periode Survei ({filteredPeriods.length}
              {filteredPeriods.length !== periods.length
                ? ` dari ${periods.length}`
                : ''}
              )
            </h2>
            {filteredPeriods.length > PAGE_SIZE && (
              <span className="text-xs font-medium text-slate-500">
                Halaman {safePage} dari {totalPages}
              </span>
            )}
          </div>

          {periods.length > 0 && (
            <div className="flex flex-col gap-2.5 md:flex-row md:items-center md:justify-between">
              <div
                role="group"
                aria-label="Filter status periode"
                className="flex flex-wrap gap-1.5"
              >
                {STATUS_FILTER_OPTIONS.map((opt) => {
                  const active = statusFilter === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setStatusFilter(opt.value);
                        setPage(1);
                      }}
                      className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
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

              <div className="relative w-full md:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Cari periode, tahun, slug..."
                  aria-label="Cari periode survei"
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-10 py-1.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:text-xs"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setPage(1);
                    }}
                    aria-label="Hapus pencarian"
                    className="absolute right-1.5 top-1/2 flex min-h-[32px] min-w-[32px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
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
        ) : loadError && periods.length === 0 ? (
          <ErrorState
            title="Gagal Memuat Daftar Periode Survei"
            message={loadError}
            onRetry={() => void loadData('refresh')}
            retrying={refreshing}
          />
        ) : periods.length === 0 ? (
          <EmptyState
            icon={<ClipboardCheck className="h-6 w-6" />}
            title="Belum Ada Periode Survei"
            description="Buat periode survei akhir semester pertama melalui formulir di atas untuk mulai mengumpulkan umpan balik Siswa, GTK, dan Orang Tua."
            action={
              !showCreateForm ? (
                <button
                  type="button"
                  onClick={() => setShowCreateForm(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Plus className="h-4 w-4" />
                  <span>Buat Periode Pertama</span>
                </button>
              ) : undefined
            }
          />
        ) : filteredPeriods.length === 0 ? (
          <NoSearchResultState
            query={searchQuery}
            title="Tidak Ada Periode Survei yang Cocok"
            description="Tidak ditemukan periode survei yang sesuai dengan filter status atau kata kunci pencarian saat ini."
            onReset={handleResetFilters}
            resetLabel="Reset Filter"
            compact
          />
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-4">
              {paginatedPeriods.map((period) => {
                const badge = STATUS_BADGE[period.status];
                const isPeriodBusy = busyAction?.periodId === period.id;
                const resp = period.stats?.responses ?? {
                  total: 0,
                  valid: 0,
                  suspect: 0,
                  excluded: 0,
                };
                const startText = formatScheduleDate(period.starts_at);
                const endText = formatScheduleDate(period.ends_at);
                const createdText = formatCreatedDate(period.created_at);

                return (
                  <article
                    key={period.id}
                    className={`min-w-0 rounded-2xl border bg-white p-4 shadow-sm space-y-4 transition sm:p-5 ${
                      period.status === 'OPEN'
                        ? 'border-emerald-200 ring-1 ring-emerald-500/15'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="flex flex-col gap-3.5 lg:flex-row lg:items-start lg:justify-between">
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
                            Sampling: {period.subject_sampling_rounding} •
                            K-Anon ≥ {period.min_respondents_k_anonymity}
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
                          <code className="min-w-0 max-w-full break-all rounded-lg bg-slate-100 px-2 py-1 font-mono text-[11px] text-slate-800">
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
                              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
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
                              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:border-emerald-300 hover:text-emerald-700"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        </div>
                      </div>

                      {/* Tombol Aksi */}
                      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center lg:shrink-0">
                        {period.status !== 'OPEN' &&
                          period.status !== 'ARCHIVED' && (
                            <button
                              type="button"
                              disabled={isAnyBusy}
                              aria-busy={
                                (isPeriodBusy &&
                                  busyAction?.type === 'OPEN') ||
                                undefined
                              }
                              onClick={() => openStatusModal(period, 'OPEN')}
                              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                            >
                              {isPeriodBusy && busyAction?.type === 'OPEN' ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Play className="h-3.5 w-3.5" />
                              )}
                              <span>Buka Survei</span>
                            </button>
                          )}
                        {period.status === 'OPEN' && (
                          <button
                            type="button"
                            disabled={isAnyBusy}
                            aria-busy={
                              (isPeriodBusy &&
                                busyAction?.type === 'CLOSED') ||
                              undefined
                            }
                            onClick={() => openStatusModal(period, 'CLOSED')}
                            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
                          >
                            {isPeriodBusy && busyAction?.type === 'CLOSED' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Square className="h-3.5 w-3.5" />
                            )}
                            <span>Tutup Survei</span>
                          </button>
                        )}
                        {period.status === 'CLOSED' && (
                          <button
                            type="button"
                            disabled={isAnyBusy}
                            aria-busy={
                              (isPeriodBusy &&
                                busyAction?.type === 'ARCHIVED') ||
                              undefined
                            }
                            onClick={() => openStatusModal(period, 'ARCHIVED')}
                            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                          >
                            {isPeriodBusy &&
                            busyAction?.type === 'ARCHIVED' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Archive className="h-3.5 w-3.5" />
                            )}
                            <span>Arsipkan</span>
                          </button>
                        )}
                        {period.status !== 'ARCHIVED' && (
                          <button
                            type="button"
                            disabled={isAnyBusy}
                            aria-busy={
                              (isPeriodBusy && busyAction?.type === 'EDIT') ||
                              undefined
                            }
                            onClick={() => openEditModal(period)}
                            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>Edit</span>
                          </button>
                        )}
                        {resp.total === 0 && period.status !== 'OPEN' && (
                          <button
                            type="button"
                            disabled={isAnyBusy}
                            aria-busy={
                              (isPeriodBusy &&
                                busyAction?.type === 'DELETE') ||
                              undefined
                            }
                            onClick={() => openDeleteModal(period)}
                            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Hapus</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Ringkasan Ketuntasan & Data Health */}
                    <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-3 lg:grid-cols-6">
                      <div className="rounded-xl bg-slate-50 px-3 py-2">
                        <p className="text-[11px] font-medium text-slate-500">
                          Siswa Tuntas
                        </p>
                        <p className="text-sm font-bold tabular-nums text-slate-900">
                          {period.stats?.siswaTuntas ?? 0}
                        </p>
                      </div>
                      <div className="rounded-xl bg-slate-50 px-3 py-2">
                        <p className="text-[11px] font-medium text-slate-500">
                          GTK Tuntas
                        </p>
                        <p className="text-sm font-bold tabular-nums text-slate-900">
                          {period.stats?.gtkTuntas ?? 0}
                        </p>
                      </div>
                      <div className="rounded-xl bg-slate-50 px-3 py-2">
                        <p className="text-[11px] font-medium text-slate-500">
                          Ortu Tuntas
                        </p>
                        <p className="text-sm font-bold tabular-nums text-slate-900">
                          {period.stats?.ortuTuntas ?? 0}
                        </p>
                      </div>
                      <div className="rounded-xl bg-emerald-50/70 px-3 py-2">
                        <p className="text-[11px] font-medium text-emerald-700">
                          QC Valid
                        </p>
                        <p className="text-sm font-bold tabular-nums text-emerald-900">
                          {resp.valid}
                        </p>
                      </div>
                      <div className="rounded-xl bg-amber-50/70 px-3 py-2">
                        <p className="text-[11px] font-medium text-amber-700">
                          QC Suspect
                        </p>
                        <p className="text-sm font-bold tabular-nums text-amber-900">
                          {resp.suspect}
                        </p>
                      </div>
                      <div className="rounded-xl bg-rose-50/70 px-3 py-2">
                        <p className="text-[11px] font-medium text-rose-700">
                          QC Excluded
                        </p>
                        <p className="text-sm font-bold tabular-nums text-rose-900">
                          {resp.excluded}
                        </p>
                      </div>
                    </div>

                    {(period.created_by_name_snapshot || createdText) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] text-slate-500">
                        <span className="truncate">
                          Dibuat oleh:{' '}
                          <strong className="font-semibold text-slate-700">
                            {period.created_by_name_snapshot || 'Admin Portal'}
                          </strong>
                        </span>
                        {createdText && (
                          <span className="tabular-nums">
                            Tanggal buat: {createdText}
                          </span>
                        )}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>

            {totalPages > 1 && (
              <nav
                aria-label="Navigasi halaman daftar periode survei"
                className="flex flex-col items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 sm:flex-row"
              >
                <p className="text-xs text-slate-600 tabular-nums">
                  Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
                  {Math.min(safePage * PAGE_SIZE, filteredPeriods.length)} dari{' '}
                  {filteredPeriods.length} periode
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>Sebelumnya</span>
                  </button>
                  <span className="px-2 text-xs font-bold tabular-nums text-slate-700">
                    {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <span>Berikutnya</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </nav>
            )}
          </div>
        )}
      </div>

      {/* Modal 1: Edit Pengaturan Periode */}
      {editingPeriod && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-period-title"
          aria-describedby="edit-period-desc"
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (
              backdropMouseDownRef.current &&
              e.target === e.currentTarget &&
              !mutatingRef.current
            ) {
              closeAllModals();
            }
            backdropMouseDownRef.current = false;
          }}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
        >
          <form
            ref={editModalRef}
            onSubmit={handleSaveEdit}
            noValidate
            className="my-auto flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="min-w-0">
                <h3
                  id="edit-period-title"
                  className="text-base font-bold text-slate-900"
                >
                  Edit Pengaturan Periode
                </h3>
                <p
                  id="edit-period-desc"
                  className="mt-0.5 text-xs text-slate-500"
                >
                  TA {editingPeriod.academic_year_label} •{' '}
                  {editingPeriod.semester} ({STATUS_BADGE[editingPeriod.status].label})
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={closeAllModals}
                aria-label="Tutup modal edit"
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-5 py-4">
              {editingPeriod.status === 'OPEN' && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    Periode ini sedang <strong>TERBUKA (AKTIF)</strong>.
                    Mengubah slug akan membuat tautan publik Orang Tua lama
                    tidak lagi berlaku.
                  </span>
                </div>
              )}

              {editFormError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="break-words">{editFormError}</span>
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
                  aria-invalid={Boolean(editFieldErrors.title) || undefined}
                  onChange={(e) => {
                    setEditFormError(null);
                    setEditFieldErrors((prev) => ({
                      ...prev,
                      title: undefined,
                    }));
                    setEditForm((p) => ({ ...p, title: e.target.value }));
                  }}
                  required
                  maxLength={160}
                  className={INPUT_CLASS}
                />
                {editFieldErrors.title && (
                  <p className="mt-1 text-[11px] font-medium text-rose-600">
                    {editFieldErrors.title}
                  </p>
                )}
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
                  aria-invalid={
                    Boolean(editFieldErrors.public_parent_slug) || undefined
                  }
                  onChange={(e) => {
                    setEditFormError(null);
                    setEditFieldErrors((prev) => ({
                      ...prev,
                      public_parent_slug: undefined,
                    }));
                    setEditForm((p) => ({
                      ...p,
                      public_parent_slug: sanitizeSlugInput(e.target.value),
                    }));
                  }}
                  onBlur={() =>
                    setEditForm((p) => ({
                      ...p,
                      public_parent_slug: normalizeSlugOnBlur(
                        p.public_parent_slug
                      ),
                    }))
                  }
                  required
                  maxLength={80}
                  className={`${INPUT_CLASS} font-mono`}
                />
                {editFieldErrors.public_parent_slug && (
                  <p className="mt-1 text-[11px] font-medium text-rose-600">
                    {editFieldErrors.public_parent_slug}
                  </p>
                )}
                <p className="mt-1 break-all text-[11px] text-slate-500">
                  Pratinjau:{' '}
                  <span className="font-mono text-slate-700">
                    /survei/orang-tua/{normalizedEditSlug || '...'}
                  </span>
                </p>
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
                    aria-invalid={
                      Boolean(editFieldErrors.min_respondents_k_anonymity) ||
                      undefined
                    }
                    onChange={(e) => {
                      setEditFormError(null);
                      setEditFieldErrors((prev) => ({
                        ...prev,
                        min_respondents_k_anonymity: undefined,
                      }));
                      setEditForm((p) => ({
                        ...p,
                        min_respondents_k_anonymity: e.target.value,
                      }));
                    }}
                    className={INPUT_CLASS}
                  />
                  {editFieldErrors.min_respondents_k_anonymity && (
                    <p className="mt-1 text-[11px] font-medium text-rose-600">
                      {editFieldErrors.min_respondents_k_anonymity}
                    </p>
                  )}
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
                    aria-invalid={
                      Boolean(editFieldErrors.starts_at) || undefined
                    }
                    onChange={(e) => {
                      setEditFormError(null);
                      setEditFieldErrors((prev) => ({
                        ...prev,
                        starts_at: undefined,
                        ends_at: undefined,
                      }));
                      setEditForm((p) => ({ ...p, starts_at: e.target.value }));
                    }}
                    className={INPUT_CLASS}
                  />
                  {editFieldErrors.starts_at && (
                    <p className="mt-1 text-[11px] font-medium text-rose-600">
                      {editFieldErrors.starts_at}
                    </p>
                  )}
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
                    aria-invalid={
                      Boolean(editFieldErrors.ends_at) || undefined
                    }
                    onChange={(e) => {
                      setEditFormError(null);
                      setEditFieldErrors((prev) => ({
                        ...prev,
                        ends_at: undefined,
                      }));
                      setEditForm((p) => ({ ...p, ends_at: e.target.value }));
                    }}
                    className={INPUT_CLASS}
                  />
                  {editFieldErrors.ends_at && (
                    <p className="mt-1 text-[11px] font-medium text-rose-600">
                      {editFieldErrors.ends_at}
                    </p>
                  )}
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
                  Aktifkan Gerbang Blokir Nilai/Rapor Siswa &amp; Orang Tua
                </span>
              </label>
            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={closeAllModals}
                className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                aria-busy={
                  (busyAction?.periodId === editingPeriod.id &&
                    busyAction?.type === 'EDIT') ||
                  undefined
                }
                disabled={isAnyBusy}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busyAction?.periodId === editingPeriod.id &&
                busyAction?.type === 'EDIT' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Save className="h-4 w-4" />
                )}
                <span>
                  {busyAction?.periodId === editingPeriod.id &&
                  busyAction?.type === 'EDIT'
                    ? 'Menyimpan...'
                    : 'Simpan Perubahan'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal 2: Konfirmasi Perubahan Status Periode */}
      {statusConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="status-period-title"
          aria-describedby="status-period-desc"
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (
              backdropMouseDownRef.current &&
              e.target === e.currentTarget &&
              !mutatingRef.current
            ) {
              closeAllModals();
            }
            backdropMouseDownRef.current = false;
          }}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
        >
          <div
            ref={statusModalRef}
            className="my-auto flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="min-w-0">
                <h3
                  id="status-period-title"
                  className="text-base font-bold text-slate-900"
                >
                  {statusConfirm.nextStatus === 'OPEN'
                    ? 'Buka Periode Survei?'
                    : statusConfirm.nextStatus === 'CLOSED'
                      ? 'Tutup Periode Survei?'
                      : 'Arsipkan Periode Survei?'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  TA {statusConfirm.period.academic_year_label} •{' '}
                  {statusConfirm.period.semester}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={closeAllModals}
                aria-label="Tutup modal konfirmasi status"
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-4">
              {statusConfirmError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="break-words">{statusConfirmError}</span>
                </div>
              )}

              <p
                id="status-period-desc"
                className="break-words text-sm leading-relaxed text-slate-600"
              >
                {statusConfirm.nextStatus === 'OPEN' && (
                  <>
                    Periode{' '}
                    <strong className="text-slate-900">
                      {statusConfirm.period.title}
                    </strong>{' '}
                    akan dibuka untuk seluruh responden (Siswa, GTK, dan tautan
                    publik Orang Tua).
                    {statusConfirm.period
                      .require_student_completion_for_report &&
                      ' Gerbang blokir nilai/rapor akan langsung aktif bagi Siswa & Orang Tua yang belum TUNTAS.'}
                  </>
                )}
                {statusConfirm.nextStatus === 'CLOSED' && (
                  <>
                    Periode{' '}
                    <strong className="text-slate-900">
                      {statusConfirm.period.title}
                    </strong>{' '}
                    akan ditutup. Responden tidak lagi dapat mengirim jawaban
                    baru dan blokir gerbang rapor sementara akan dicabut.
                  </>
                )}
                {statusConfirm.nextStatus === 'ARCHIVED' && (
                  <>
                    Periode{' '}
                    <strong className="text-slate-900">
                      {statusConfirm.period.title}
                    </strong>{' '}
                    akan diarsipkan secara <strong>permanen</strong>. Periode
                    yang diarsipkan tidak dapat dibuka atau diubah kembali,
                    tetapi laporan mutunya tetap dapat diakses.
                  </>
                )}
              </p>

              {statusConfirm.nextStatus === 'OPEN' &&
                activeOpenPeriod &&
                activeOpenPeriod.id !== statusConfirm.period.id && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <span>
                      Saat ini periode{' '}
                      <strong>&ldquo;{activeOpenPeriod.title}&rdquo;</strong>{' '}
                      masih berstatus <strong>OPEN</strong>. Tutup periode
                      tersebut terlebih dahulu agar pengisian dapat dibuka.
                    </span>
                  </div>
                )}

              {statusConfirm.nextStatus === 'OPEN' &&
                statusConfirm.period.ends_at &&
                new Date(statusConfirm.period.ends_at).getTime() <=
                  new Date().getTime() && (
                  <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-800">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                    <span>
                      Jadwal Selesai periode ini sudah terlewati. Silakan ubah
                      atau kosongkan Jadwal Selesai lewat tombol{' '}
                      <strong>Edit</strong> terlebih dahulu.
                    </span>
                  </div>
                )}
            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={closeAllModals}
                className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                aria-busy={Boolean(busyAction) || undefined}
                disabled={isAnyBusy}
                onClick={() => void handleConfirmStatusChange()}
                className={`inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
                  statusConfirm.nextStatus === 'OPEN'
                    ? 'bg-emerald-600 hover:bg-emerald-700'
                    : statusConfirm.nextStatus === 'CLOSED'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-slate-800 hover:bg-slate-900'
                }`}
              >
                {busyAction ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : statusConfirm.nextStatus === 'OPEN' ? (
                  <Play className="h-4 w-4" />
                ) : statusConfirm.nextStatus === 'CLOSED' ? (
                  <Square className="h-4 w-4" />
                ) : (
                  <Archive className="h-4 w-4" />
                )}
                <span>
                  {busyAction
                    ? 'Memproses...'
                    : statusConfirm.nextStatus === 'OPEN'
                      ? 'Ya, Buka Survei'
                      : statusConfirm.nextStatus === 'CLOSED'
                        ? 'Ya, Tutup Survei'
                        : 'Ya, Arsipkan'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Konfirmasi Hapus */}
      {confirmDelete && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-period-title"
          aria-describedby="delete-period-desc"
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (
              backdropMouseDownRef.current &&
              e.target === e.currentTarget &&
              !mutatingRef.current
            ) {
              closeAllModals();
            }
            backdropMouseDownRef.current = false;
          }}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
        >
          <div
            ref={deleteModalRef}
            className="my-auto flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="min-w-0">
                <h3
                  id="delete-period-title"
                  className="text-base font-bold text-slate-900"
                >
                  Hapus Periode Survei?
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  TA {confirmDelete.academic_year_label} •{' '}
                  {confirmDelete.semester}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={closeAllModals}
                aria-label="Tutup modal konfirmasi hapus"
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-4">
              {deleteError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="break-words">{deleteError}</span>
                </div>
              )}

              <p
                id="delete-period-desc"
                className="break-words text-sm leading-relaxed text-slate-600"
              >
                Anda yakin ingin menghapus periode{' '}
                <strong className="text-slate-900">
                  {confirmDelete.title}
                </strong>
                ? Tindakan ini hanya diizinkan untuk periode yang belum memiliki
                progres atau jawaban responden.
              </p>
            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={closeAllModals}
                className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                aria-busy={
                  (busyAction?.periodId === confirmDelete.id &&
                    busyAction?.type === 'DELETE') ||
                  undefined
                }
                disabled={isAnyBusy}
                onClick={() => void handleDeletePeriod()}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busyAction?.periodId === confirmDelete.id &&
                busyAction?.type === 'DELETE' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="h-4 w-4" />
                )}
                <span>
                  {busyAction?.periodId === confirmDelete.id &&
                  busyAction?.type === 'DELETE'
                    ? 'Menghapus...'
                    : 'Ya, Hapus'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
