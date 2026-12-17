'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useToast } from '@/components/providers/toast-provider';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  BookOpenCheck,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  FileSpreadsheet,
  KeyRound,
  Layers,
  LogIn,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {
  CBT_EXAM_CATEGORY_LABELS,
  type CbtExamCategory,
  type CbtExamStatus,
  type CbtQuestionType,
  type CbtRemedialMode,
  type CbtSemester,
  type CbtTimingMode,
  type CbtTypeQuotas,
} from '@/lib/cbt/types';
import {
  calculatePerTypeTotalDurationMinutes,
  DEFAULT_CBT_TYPE_QUOTAS,
  normalizeCbtTypeQuotas,
  type ExamQuotaCompletenessResult,
} from '@/lib/domain/cbt';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { NoSearchResultState, PermissionDeniedState } from '@/components/ui/state-views';
import { getCbtExamStatusMeta } from '@/lib/cbt/dashboard-helpers';
import {
  matchesExamStatusFilter,
  validateExamItemFormInput,
  validateRemedialFormInput,
  validateScheduleFormInput,
} from '@/lib/cbt/exams-helpers';
import {
  ExamItemFormModal,
  RemedialFormModal,
  ScheduleFormModal,
  UjianConfirmModal,
} from '@/components/portal/cbt/ujian-modals';

interface ScheduleRow {
  id: string;
  name: string;
  category: CbtExamCategory;
  academic_year_name: string;
  semester: CbtSemester;
  start_date: string;
  end_date: string;
  exam_period_id: string | null;
  exam_period_name?: string | null;
  parent_schedule_id?: string | null;
  exam_count?: number;
  active_count?: number;
  draft_count?: number;
  grade_levels?: string[];
}

interface ExamRow {
  id: string;
  schedule_id: string | null;
  grade_level: string | null;
  title: string;
  subject_id: string;
  subject_name?: string;
  classroom_ids: string[];
  classroom_names?: string[];
  start_at: string;
  end_at: string;
  timing_mode?: CbtTimingMode;
  duration_minutes: number;
  passing_grade: number;
  require_pin: boolean;
  exam_pin: string | null;
  parent_exam_id?: string | null;
  shuffle_config: {
    shuffleQuestions?: boolean;
    shuffleOptions?: boolean;
    shuffleTrueFalseStatements?: boolean;
    shuffleMatchingPairs?: boolean;
  };
  type_quotas?: CbtTypeQuotas;
  anti_cheat_config: {
    detectTabSwitch?: boolean;
    maxViolations?: number;
    requireFullscreen?: boolean;
    enablePortraitLock?: boolean;
    blockCopyPaste?: boolean;
  };
  show_result_to_student: boolean;
  show_review_after_closed?: boolean;
  exam_app_policy?: 'INHERIT' | 'REQUIRED' | 'OPTIONAL';
  status: CbtExamStatus;
  question_count?: number;
  quota_completeness?: ExamQuotaCompletenessResult;
}

interface SubjectOpt {
  id: string;
  name: string;
}

interface ClassroomOpt {
  id: string;
  name: string;
  grade_level: string;
}

interface PeriodOpt {
  id: string;
  name: string;
}

interface ActiveYearMeta {
  id: string;
  name: string;
  semester: CbtSemester;
}

type ConfirmDialogState =
  | {
      kind: 'DELETE_SCHEDULE';
      schedule: ScheduleRow;
      title: string;
      description: string;
      confirmLabel: string;
      tone: 'danger';
    }
  | {
      kind: 'DELETE_EXAM';
      exam: ExamRow;
      title: string;
      description: string;
      confirmLabel: string;
      tone: 'danger';
    }
  | {
      kind: 'CLOSE_EXAM';
      exam: ExamRow;
      title: string;
      description: string;
      confirmLabel: string;
      tone: 'danger';
    }
  | {
      kind: 'REGENERATE_PIN';
      exam: ExamRow;
      title: string;
      description: string;
      confirmLabel: string;
      tone: 'primary';
    };

const SCHEDULES_PER_PAGE = 12;
const EXAMS_PER_PAGE = 20;

function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function makeRandom6Pin(): string {
  return String(Math.floor(100000 + Math.random() * 900000));
}

function addDaysToYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function formatExamWindowWib(startIso: string, endIso: string): string {
  const s = new Date(startIso);
  const e = new Date(endIso);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '—';
  const startStr = s.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });
  const endStr = e.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });
  return `${startStr} – ${endStr} WIB`;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Lanjut ke fallback textarea
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function CbtExamsPage() {
  const {
    user: sessionUser,
    roles,
    loading: sessionLoading,
    hasPermission,
  } = usePortalSession();

  const canViewPage =
    !sessionLoading && Boolean(sessionUser) && hasPermission(PERMISSIONS.CBT_TEACHER_MANAGE);
  const clientCanAdmin =
    !sessionLoading && Boolean(sessionUser) && hasPermission(PERMISSIONS.CBT_ADMIN_MANAGE);

  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [serverIsAdmin, setServerIsAdmin] = useState(false);
  const [canManageExamAppPolicy, setCanManageExamAppPolicy] = useState(false);
  const [globalRequireExamApp, setGlobalRequireExamApp] = useState(false);
  const [authStatus, setAuthStatus] = useState<'ok' | 'unauthenticated' | 'forbidden'>('ok');
  const [authError, setAuthError] = useState<string | null>(null);
  const globalToast = useToast();
  const setToast = useCallback(
    (next: { type: 'ok' | 'err'; text: string } | null) => {
      if (!next) return;
      if (next.type === 'err') {
        globalToast.error(next.text);
      } else {
        globalToast.success(next.text);
      }
    },
    [globalToast]
  );

  const canManageAdmin = canViewPage && clientCanAdmin && serverIsAdmin;

  const [activeYear, setActiveYear] = useState<ActiveYearMeta | null>(null);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectOpt[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOpt[]>([]);
  const [gradeLevels, setGradeLevels] = useState<string[]>([]);
  const [examPeriods, setExamPeriods] = useState<PeriodOpt[]>([]);

  // Level navigation & pagination
  const [selectedScheduleId, setSelectedScheduleId] = useState<string | null>(null);
  const [scheduleSearch, setScheduleSearch] = useState('');
  const [schedulePage, setSchedulePage] = useState(1);

  // Level 2 filters & pagination
  const [gradeFilter, setGradeFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | CbtExamStatus>('ALL');
  const [search, setSearch] = useState('');
  const [examPage, setExamPage] = useState(1);
  const [copiedPinId, setCopiedPinId] = useState<string | null>(null);

  // Modal Level 1: Create/Edit Jadwal Induk
  const [schedModalOpen, setSchedModalOpen] = useState(false);
  const [editingSchedId, setEditingSchedId] = useState<string | null>(null);
  const [schedName, setSchedName] = useState('');
  const [schedCategory, setSchedCategory] = useState<CbtExamCategory>('PAS_SAS');
  const [schedStartDate, setSchedStartDate] = useState('');
  const [schedEndDate, setSchedEndDate] = useState('');
  const [schedExamPeriodId, setSchedExamPeriodId] = useState('');
  const [schedModalError, setSchedModalError] = useState<string | null>(null);

  // Modal Level 2: Create/Edit Mapel per Tingkat Kelas
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [itemScheduleId, setItemScheduleId] = useState('');
  const [gradeLevel, setGradeLevel] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [title, setTitle] = useState('');
  const [titleManuallyEdited, setTitleManuallyEdited] = useState(false);
  const [selectedClassrooms, setSelectedClassrooms] = useState<string[]>([]);
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [timingMode, setTimingMode] = useState<CbtTimingMode>('GLOBAL');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [requirePin, setRequirePin] = useState(true);
  const [examPin, setExamPin] = useState('');
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [shuffleTrueFalseStatements, setShuffleTrueFalseStatements] = useState(false);
  const [shuffleMatchingPairs, setShuffleMatchingPairs] = useState(false);
  const [detectTabSwitch, setDetectTabSwitch] = useState(true);
  const [maxViolations, setMaxViolations] = useState(3);
  const [requireFullscreen, setRequireFullscreen] = useState(false);
  const [blockCopyPaste, setBlockCopyPaste] = useState(true);
  const [enablePortraitLock, setEnablePortraitLock] = useState(false);
  const [typeQuotas, setTypeQuotas] = useState<CbtTypeQuotas>(DEFAULT_CBT_TYPE_QUOTAS);
  const [showResult, setShowResult] = useState(true);
  const [showReviewAfterClosed, setShowReviewAfterClosed] = useState(false);
  const [examAppPolicy, setExamAppPolicy] = useState<'INHERIT' | 'REQUIRED' | 'OPTIONAL'>('INHERIT');
  const [status, setStatus] = useState<CbtExamStatus>('DRAFT');
  const [examModalError, setExamModalError] = useState<string | null>(null);

  // Modal Susulan / Remedial 1-Klik
  const [remedialExam, setRemedialExam] = useState<ExamRow | null>(null);
  const [remedialMode, setRemedialMode] = useState<CbtRemedialMode>('BOTH');
  const [remedialStartAt, setRemedialStartAt] = useState('');
  const [remedialEndAt, setRemedialEndAt] = useState('');
  const [remedialModalError, setRemedialModalError] = useState<string | null>(null);

  // Modal Konfirmasi Aksi
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);

  // Refs
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const submittingRef = useRef(false);
  const copyPinTimerRef = useRef<number | null>(null);

  const closeSchedModal = useCallback(() => {
    setSchedModalOpen(false);
    setEditingSchedId(null);
    setSchedName('');
    setSchedExamPeriodId('');
    setSchedModalError(null);
  }, []);

  const closeExamModal = useCallback(() => {
    setModalOpen(false);
    setEditingId(null);
    setExamModalError(null);
  }, []);

  const closeRemedialModal = useCallback(() => {
    setRemedialExam(null);
    setRemedialStartAt('');
    setRemedialEndAt('');
    setRemedialModalError(null);
  }, []);

  const closeAllModals = useCallback(() => {
    closeSchedModal();
    closeExamModal();
    closeRemedialModal();
    setConfirmDialog(null);
  }, [closeSchedModal, closeExamModal, closeRemedialModal]);

  const handleAuthFailure = useCallback(
    (httpStatus: 401 | 403, message?: string) => {
      if (httpStatus === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        setAuthError(message || 'Sesi login Anda telah berakhir. Silakan masuk kembali.');
      } else {
        setAuthStatus('forbidden');
        setAuthError(
          message || 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk halaman ini.'
        );
      }
      setSchedules([]);
      setExams([]);
      closeAllModals();
    },
    [closeAllModals]
  );

  const loadData = useCallback(
    async (isManual = false) => {
      if (!canViewPage) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestIdRef.current;

      if (isManual || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        const [schedRes, examRes] = await Promise.all([
          fetch('/api/cbt/schedules', { cache: 'no-store', signal: controller.signal }),
          fetch('/api/cbt/exams', { cache: 'no-store', signal: controller.signal }),
        ]);

        const [schedParsed, examParsed] = await Promise.all([
          parseJsonSafe(schedRes),
          parseJsonSafe(examRes),
        ]);

        if (reqId !== requestIdRef.current) return;

        if (schedRes.status === 401 || examRes.status === 401) {
          const msg =
            (typeof schedParsed?.error === 'string' && schedParsed.error) ||
            (typeof examParsed?.error === 'string' && examParsed.error) ||
            undefined;
          handleAuthFailure(401, msg);
          return;
        }
        if (schedRes.status === 403 || examRes.status === 403) {
          const msg =
            (typeof schedParsed?.error === 'string' && schedParsed.error) ||
            (typeof examParsed?.error === 'string' && examParsed.error) ||
            undefined;
          handleAuthFailure(403, msg);
          return;
        }

        if (!schedParsed || !examParsed) {
          setToast({ type: 'err', text: 'Server mengembalikan respons tidak terduga.' });
          return;
        }

        const schedJson = schedParsed as {
          configured?: boolean;
          message?: string;
          error?: string;
          isAdmin?: boolean;
          canManageExamAppPolicy?: boolean;
          globalRequireExamApp?: boolean;
          activeYear?: ActiveYearMeta | null;
          schedules?: ScheduleRow[];
        };
        const examJson = examParsed as {
          configured?: boolean;
          message?: string;
          error?: string;
          isAdmin?: boolean;
          canManageExamAppPolicy?: boolean;
          globalRequireExamApp?: boolean;
          activeYear?: ActiveYearMeta | null;
          exams?: ExamRow[];
          subjects?: SubjectOpt[];
          classrooms?: ClassroomOpt[];
          gradeLevels?: string[];
          examPeriods?: PeriodOpt[];
        };

        if (schedJson.configured === false || examJson.configured === false) {
          setToast({
            type: 'err',
            text: schedJson.message || examJson.message || 'DB-3 CBT belum dikonfigurasi.',
          });
        } else if (!schedRes.ok || !examRes.ok) {
          setToast({
            type: 'err',
            text: schedJson.error || examJson.error || 'Gagal memuat data jadwal ujian CBT.',
          });
          return;
        }

        hasLoadedOnceRef.current = true;
        setHasLoadedOnce(true);
        setAuthStatus('ok');
        setAuthError(null);
        setServerIsAdmin(Boolean(examJson.isAdmin ?? schedJson.isAdmin));
        setCanManageExamAppPolicy(Boolean(examJson.canManageExamAppPolicy));
        setGlobalRequireExamApp(Boolean(examJson.globalRequireExamApp));
        setActiveYear(examJson.activeYear ?? schedJson.activeYear ?? null);
        setSchedules(schedJson.schedules || []);
        setExams(examJson.exams || []);
        setSubjects(examJson.subjects || []);
        setClassrooms(examJson.classrooms || []);
        setGradeLevels(examJson.gradeLevels || []);
        setExamPeriods(examJson.examPeriods || []);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqId !== requestIdRef.current) return;
        setToast({
          type: 'err',
          text: 'Tidak dapat terhubung ke server untuk memuat jadwal ujian CBT.',
        });
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [canViewPage, handleAuthFailure, setToast]
  );

  useEffect(() => {
    if (sessionLoading) return;
    if (!canViewPage) {
      const id = window.setTimeout(() => {
        setLoading(false);
      }, 0);
      return () => window.clearTimeout(id);
    }

    const id = window.setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => {
      window.clearTimeout(id);
      abortRef.current?.abort();
    };
  }, [sessionLoading, canViewPage, loadData]);

  // Clear copy-pin timer on unmount
  useEffect(() => {
    return () => {
      if (copyPinTimerRef.current !== null) {
        window.clearTimeout(copyPinTimerRef.current);
      }
    };
  }, []);

  // Global Escape handler for open modals
  useEffect(() => {
    if (!schedModalOpen && !modalOpen && !remedialExam && !confirmDialog) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      if (confirmDialog) {
        setConfirmDialog(null);
      } else if (remedialExam) {
        closeRemedialModal();
      } else if (modalOpen) {
        closeExamModal();
      } else if (schedModalOpen) {
        closeSchedModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    schedModalOpen,
    modalOpen,
    remedialExam,
    confirmDialog,
    busy,
    closeSchedModal,
    closeExamModal,
    closeRemedialModal,
  ]);

  const selectedSchedule = useMemo(
    () => schedules.find((s) => s.id === selectedScheduleId) || null,
    [schedules, selectedScheduleId]
  );

  const filteredSchedules = useMemo(() => {
    const q = scheduleSearch.trim().toLowerCase();
    if (!q) return schedules;
    return schedules.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        CBT_EXAM_CATEGORY_LABELS[s.category].toLowerCase().includes(q) ||
        (s.academic_year_name || '').toLowerCase().includes(q)
    );
  }, [schedules, scheduleSearch]);

  const totalSchedulePages = Math.max(1, Math.ceil(filteredSchedules.length / SCHEDULES_PER_PAGE));
  const safeSchedulePage = Math.min(schedulePage, totalSchedulePages);
  const paginatedSchedules = useMemo(() => {
    const start = (safeSchedulePage - 1) * SCHEDULES_PER_PAGE;
    return filteredSchedules.slice(start, start + SCHEDULES_PER_PAGE);
  }, [filteredSchedules, safeSchedulePage]);

  const scheduleExams = useMemo(() => {
    if (!selectedScheduleId) return [];
    return exams.filter((e) => e.schedule_id === selectedScheduleId);
  }, [exams, selectedScheduleId]);

  const legacyExams = useMemo(() => exams.filter((e) => !e.schedule_id), [exams]);

  const filteredScheduleExams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scheduleExams.filter((e) => {
      if (gradeFilter !== 'ALL' && (e.grade_level || '') !== gradeFilter) return false;
      if (!matchesExamStatusFilter(e.status, statusFilter)) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        (e.subject_name || '').toLowerCase().includes(q) ||
        (e.grade_level || '').toLowerCase().includes(q) ||
        (e.exam_pin || '').toLowerCase().includes(q) ||
        (e.classroom_names || []).some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [scheduleExams, gradeFilter, statusFilter, search]);

  const totalExamPages = Math.max(1, Math.ceil(filteredScheduleExams.length / EXAMS_PER_PAGE));
  const safeExamPage = Math.min(examPage, totalExamPages);
  const paginatedScheduleExams = useMemo(() => {
    const start = (safeExamPage - 1) * EXAMS_PER_PAGE;
    return filteredScheduleExams.slice(start, start + EXAMS_PER_PAGE);
  }, [filteredScheduleExams, safeExamPage]);

  const counts = useMemo(
    () => ({
      ALL: scheduleExams.length,
      ACTIVE: scheduleExams.filter((e) => e.status === 'ACTIVE').length,
      DRAFT: scheduleExams.filter((e) => e.status === 'DRAFT').length,
      CLOSED: scheduleExams.filter((e) => e.status === 'CLOSED' || e.status === 'ARCHIVED').length,
    }),
    [scheduleExams]
  );

  const perTypeTotalDuration = useMemo(
    () => calculatePerTypeTotalDurationMinutes(typeQuotas),
    [typeQuotas]
  );

  const gradeClassrooms = useMemo(() => {
    if (!gradeLevel) return classrooms;
    return classrooms.filter((c) => String(c.grade_level) === gradeLevel);
  }, [classrooms, gradeLevel]);

  // --- Level 1 Handlers ---
  function openCreateScheduleModal() {
    if (!canManageAdmin || busy) return;
    closeAllModals();
    setEditingSchedId(null);
    setSchedName('');
    setSchedCategory('PAS_SAS');
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    setSchedStartDate(today);
    setSchedEndDate(addDaysToYmd(today, 7));
    setSchedExamPeriodId('');
    setSchedModalError(null);
    setSchedModalOpen(true);
  }

  function openEditScheduleModal(sc: ScheduleRow) {
    if (!canManageAdmin || busy) return;
    closeAllModals();
    setEditingSchedId(sc.id);
    setSchedName(sc.name);
    setSchedCategory(sc.category);
    setSchedStartDate(sc.start_date);
    setSchedEndDate(sc.end_date);
    setSchedExamPeriodId(sc.exam_period_id || '');
    setSchedModalError(null);
    setSchedModalOpen(true);
  }

  async function handleSaveSchedule(e: FormEvent) {
    e.preventDefault();
    if (!canManageAdmin || submittingRef.current) return;

    const validationErr = validateScheduleFormInput({
      name: schedName,
      startDate: schedStartDate,
      endDate: schedEndDate,
    });
    if (validationErr) {
      setSchedModalError(validationErr);
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setSchedModalError(null);
    setToast(null);

    try {
      const res = await fetch('/api/cbt/schedules', {
        method: editingSchedId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingSchedId || undefined,
          name: schedName.trim(),
          category: schedCategory,
          start_date: schedStartDate,
          end_date: schedEndDate,
          exam_period_id: schedExamPeriodId || null,
        }),
      });

      const parsed = await parseJsonSafe(res);
      if (res.status === 401 || res.status === 403) {
        handleAuthFailure(
          res.status,
          typeof parsed?.error === 'string' ? parsed.error : undefined
        );
        return;
      }

      if (!parsed) {
        setSchedModalError(`Server mengembalikan respons tidak terduga (HTTP ${res.status}).`);
        return;
      }

      const json = parsed as { error?: string; schedule?: ScheduleRow };
      if (!res.ok) {
        setSchedModalError(json.error || 'Gagal menyimpan jadwal ujian induk.');
      } else {
        const createdId = !editingSchedId ? json.schedule?.id : undefined;
        const wasEdit = Boolean(editingSchedId);
        closeSchedModal();
        setToast({
          type: 'ok',
          text: wasEdit
            ? 'Jadwal ujian induk berhasil diperbarui.'
            : 'Jadwal ujian induk berhasil dibuat. Silakan tambahkan mata pelajaran per tingkat kelas.',
        });
        await loadData(true);
        if (createdId) {
          setSelectedScheduleId(createdId);
          setGradeFilter('ALL');
          setStatusFilter('ALL');
          setSearch('');
          setExamPage(1);
        }
      }
    } catch {
      setSchedModalError('Gagal terhubung ke server saat menyimpan jadwal induk.');
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  // --- Level 2 Handlers ---
  function buildDefaultTitle(schedNameStr: string, subjId: string, gLevel: string): string {
    const subjName = subjects.find((s) => s.id === subjId)?.name || 'Mapel';
    return `${schedNameStr} - ${subjName} (Kelas ${gLevel})`;
  }

  function applyGradeLevelSelection(nextGrade: string, schedNameStr?: string, subjIdStr?: string) {
    setGradeLevel(nextGrade);
    const matchingRooms = classrooms
      .filter((c) => String(c.grade_level) === nextGrade)
      .map((c) => c.id);
    setSelectedClassrooms(matchingRooms);
    if (!editingId && !titleManuallyEdited && schedNameStr && (subjIdStr || subjectId)) {
      setTitle(buildDefaultTitle(schedNameStr, subjIdStr || subjectId, nextGrade));
    }
  }

  function openCreateItemModal(targetSched: ScheduleRow) {
    if (!canManageAdmin || busy) return;
    closeAllModals();
    setEditingId(null);
    setItemScheduleId(targetSched.id);
    const initSubj = subjects[0]?.id || '';
    const initGrade = gradeLevels[0] || '';
    setSubjectId(initSubj);
    setGradeLevel(initGrade);
    setTitleManuallyEdited(false);
    setTitle(
      initSubj && initGrade
        ? buildDefaultTitle(targetSched.name, initSubj, initGrade)
        : targetSched.name
    );
    setSelectedClassrooms(
      initGrade
        ? classrooms.filter((c) => String(c.grade_level) === initGrade).map((c) => c.id)
        : []
    );
    setStartAt(`${targetSched.start_date}T07:30`);
    setEndAt(`${targetSched.start_date}T08:00`);
    setTimingMode('GLOBAL');
    setDurationMinutes(60);
    setRequirePin(true);
    setExamPin(makeRandom6Pin());
    setShuffleQuestions(true);
    setShuffleOptions(true);
    setShuffleTrueFalseStatements(false);
    setShuffleMatchingPairs(false);
    setDetectTabSwitch(true);
    setMaxViolations(3);
    setRequireFullscreen(false);
    setBlockCopyPaste(true);
    setEnablePortraitLock(false);
    setTypeQuotas(normalizeCbtTypeQuotas(DEFAULT_CBT_TYPE_QUOTAS));
    setShowResult(true);
    setShowReviewAfterClosed(false);
    setExamAppPolicy('INHERIT');
    setStatus('DRAFT');
    setExamModalError(null);
    setModalOpen(true);
  }

  function openEditModal(exam: ExamRow) {
    if (!canManageAdmin || busy) return;
    closeAllModals();
    setEditingId(exam.id);
    setItemScheduleId(exam.schedule_id || selectedScheduleId || '');
    setGradeLevel(exam.grade_level || '');
    setSubjectId(exam.subject_id);
    setTitle(exam.title);
    setTitleManuallyEdited(true);
    setSelectedClassrooms(exam.classroom_ids || []);
    setStartAt(toLocalInput(exam.start_at));
    setEndAt(toLocalInput(exam.end_at));
    setTimingMode(exam.timing_mode === 'PER_TYPE' ? 'PER_TYPE' : 'GLOBAL');
    setDurationMinutes(exam.duration_minutes);
    setRequirePin(Boolean(exam.require_pin));
    setExamPin(exam.exam_pin && /^\d{6}$/.test(exam.exam_pin) ? exam.exam_pin : makeRandom6Pin());
    setShuffleQuestions(Boolean(exam.shuffle_config?.shuffleQuestions ?? true));
    setShuffleOptions(Boolean(exam.shuffle_config?.shuffleOptions ?? true));
    setShuffleTrueFalseStatements(Boolean(exam.shuffle_config?.shuffleTrueFalseStatements ?? false));
    setShuffleMatchingPairs(Boolean(exam.shuffle_config?.shuffleMatchingPairs ?? false));
    setDetectTabSwitch(Boolean(exam.anti_cheat_config?.detectTabSwitch ?? true));
    setMaxViolations(Number(exam.anti_cheat_config?.maxViolations ?? 3));
    setRequireFullscreen(Boolean(exam.anti_cheat_config?.requireFullscreen ?? false));
    setBlockCopyPaste(exam.anti_cheat_config?.blockCopyPaste !== false);
    setEnablePortraitLock(Boolean(exam.anti_cheat_config?.enablePortraitLock ?? false));
    setTypeQuotas(normalizeCbtTypeQuotas(exam.type_quotas));
    setShowResult(Boolean(exam.show_result_to_student));
    setShowReviewAfterClosed(Boolean(exam.show_review_after_closed));
    setExamAppPolicy(
      exam.exam_app_policy === 'REQUIRED' || exam.exam_app_policy === 'OPTIONAL'
        ? exam.exam_app_policy
        : 'INHERIT'
    );
    setStatus(exam.status);
    setExamModalError(null);
    setModalOpen(true);
  }

  function updateQuotaRule(
    qType: CbtQuestionType,
    patch: Partial<CbtTypeQuotas[CbtQuestionType]>
  ) {
    setTypeQuotas((prev) => ({
      ...prev,
      [qType]: {
        ...prev[qType],
        ...patch,
      },
    }));
  }

  function toggleClassroom(id: string) {
    setSelectedClassrooms((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  const activeScheduleObj = schedules.find((s) => s.id === itemScheduleId) || selectedSchedule;

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!canManageAdmin || submittingRef.current) return;

    const normalizedQuotas = normalizeCbtTypeQuotas(typeQuotas);
    const validationErr = validateExamItemFormInput({
      scheduleId: itemScheduleId,
      scheduleStartDate: activeScheduleObj?.start_date,
      scheduleEndDate: activeScheduleObj?.end_date,
      subjectId,
      gradeLevel,
      title,
      classroomIds: selectedClassrooms,
      startAt,
      endAt,
      timingMode,
      durationMinutes: Number(durationMinutes),
      maxViolations: Number(maxViolations),
      typeQuotas: normalizedQuotas,
      isEditing: Boolean(editingId),
      status,
    });

    if (validationErr) {
      setExamModalError(validationErr);
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setExamModalError(null);
    setToast(null);

    try {
      const effectiveDuration =
        timingMode === 'PER_TYPE'
          ? calculatePerTypeTotalDurationMinutes(normalizedQuotas)
          : Number(durationMinutes);

      const res = await fetch('/api/cbt/exams', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingId || undefined,
          schedule_id: itemScheduleId,
          grade_level: gradeLevel,
          title: title.trim(),
          subject_id: subjectId,
          classroom_ids: selectedClassrooms,
          start_at: new Date(startAt).toISOString(),
          end_at: new Date(endAt).toISOString(),
          timing_mode: timingMode,
          duration_minutes: effectiveDuration,
          require_pin: requirePin,
          exam_pin: requirePin ? (/^\d{6}$/.test(examPin.trim()) ? examPin.trim() : makeRandom6Pin()) : null,
          shuffle_config: {
            shuffleQuestions,
            shuffleOptions,
            shuffleTrueFalseStatements,
            shuffleMatchingPairs,
          },
          type_quotas: normalizedQuotas,
          anti_cheat_config: {
            detectTabSwitch,
            maxViolations: Number(maxViolations),
            requireFullscreen,
            enablePortraitLock,
            blockCopyPaste,
          },
          show_result_to_student: showResult,
          show_review_after_closed: showReviewAfterClosed,
          ...(canManageExamAppPolicy ? { exam_app_policy: examAppPolicy } : {}),
          status,
        }),
      });

      const parsed = await parseJsonSafe(res);
      if (res.status === 401 || res.status === 403) {
        handleAuthFailure(
          res.status,
          typeof parsed?.error === 'string' ? parsed.error : undefined
        );
        return;
      }

      if (!parsed) {
        setExamModalError(`Server mengembalikan respons tidak terduga (HTTP ${res.status}).`);
        return;
      }

      const json = parsed as { error?: string };
      if (!res.ok) {
        setExamModalError(json.error || 'Gagal menyimpan jadwal ujian.');
      } else {
        const wasEdit = Boolean(editingId);
        closeExamModal();
        setToast({
          type: 'ok',
          text: wasEdit
            ? 'Jadwal mapel berhasil diperbarui.'
            : 'Mata pelajaran berhasil ditambahkan ke jadwal ujian.',
        });
        await loadData(true);
      }
    } catch {
      setExamModalError('Gagal terhubung ke server saat menyimpan item ujian.');
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function quickAction(
    id: string,
    action: 'TOGGLE_STATUS' | 'REGENERATE_PIN',
    nextStatus?: CbtExamStatus
  ): Promise<boolean> {
    if (!canManageAdmin || submittingRef.current) return false;
    submittingRef.current = true;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/exams', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, status: nextStatus }),
      });
      const parsed = await parseJsonSafe(res);
      if (res.status === 401 || res.status === 403) {
        handleAuthFailure(
          res.status,
          typeof parsed?.error === 'string' ? parsed.error : undefined
        );
        return false;
      }
      const json = (parsed || {}) as { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal memproses aksi jadwal ujian.' });
        return false;
      }
      setToast({
        type: 'ok',
        text:
          action === 'REGENERATE_PIN'
            ? 'PIN sesi ujian berhasil diperbarui.'
            : 'Status jadwal ujian berhasil diperbarui.',
      });
      await loadData(true);
      return true;
    } catch {
      setToast({ type: 'err', text: 'Gagal terhubung ke server.' });
      return false;
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  function openRemedialModal(ex: ExamRow) {
    if (!canManageAdmin || busy) return;
    closeAllModals();
    setRemedialExam(ex);
    setRemedialMode('BOTH');
    const baseDate = selectedSchedule?.end_date || toLocalInput(ex.end_at).slice(0, 10);
    const nextDay = addDaysToYmd(baseDate, 1);
    setRemedialStartAt(`${nextDay}T07:30`);
    setRemedialEndAt(`${nextDay}T09:30`);
    setRemedialModalError(null);
  }

  async function handleCreateRemedial(e: FormEvent) {
    e.preventDefault();
    if (!canManageAdmin || !remedialExam || submittingRef.current) return;

    const validationErr = validateRemedialFormInput({
      startAt: remedialStartAt,
      endAt: remedialEndAt,
      parentEndDate: selectedSchedule?.end_date,
    });
    if (validationErr) {
      setRemedialModalError(validationErr);
      return;
    }

    submittingRef.current = true;
    setBusy(true);
    setRemedialModalError(null);
    setToast(null);

    try {
      const res = await fetch('/api/cbt/exams', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: remedialExam.id,
          action: 'CREATE_REMEDIAL',
          remedial_mode: remedialMode,
          start_at: new Date(remedialStartAt).toISOString(),
          end_at: new Date(remedialEndAt).toISOString(),
        }),
      });
      const parsed = await parseJsonSafe(res);
      if (res.status === 401 || res.status === 403) {
        handleAuthFailure(
          res.status,
          typeof parsed?.error === 'string' ? parsed.error : undefined
        );
        return;
      }
      if (!parsed) {
        setRemedialModalError(`Server mengembalikan respons tidak terduga (HTTP ${res.status}).`);
        return;
      }

      const json = parsed as {
        error?: string;
        targetCount?: number;
        exam?: { title?: string };
        remedialScheduleId?: string | null;
      };
      if (!res.ok) {
        setRemedialModalError(json.error || 'Gagal membuat sesi susulan/remedial.');
      } else {
        closeRemedialModal();
        setToast({
          type: 'ok',
          text: `Sesi susulan/remedial "${json.exam?.title}" berhasil dibuat untuk ${json.targetCount ?? 0} peserta (status DRAFT).`,
        });
        await loadData(true);
        if (json.remedialScheduleId) {
          setSelectedScheduleId(json.remedialScheduleId);
          setGradeFilter('ALL');
          setStatusFilter('ALL');
          setSearch('');
          setExamPage(1);
        }
      }
    } catch {
      setRemedialModalError('Gagal terhubung ke server saat membuat sesi susulan/remedial.');
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  function requestDeleteSchedule(sc: ScheduleRow) {
    if (!canManageAdmin || busy) return;
    closeAllModals();
    setConfirmDialog({
      kind: 'DELETE_SCHEDULE',
      schedule: sc,
      title: 'Hapus Jadwal Ujian Induk',
      description: `Hapus jadwal ujian induk "${sc.name}" beserta seluruh item mapel di dalamnya? Jadwal yang sudah memiliki pengerjaan siswa tidak dapat dihapus.`,
      confirmLabel: 'Ya, Hapus Jadwal',
      tone: 'danger',
    });
  }

  function requestDeleteExam(ex: ExamRow) {
    if (!canManageAdmin || busy) return;
    closeAllModals();
    setConfirmDialog({
      kind: 'DELETE_EXAM',
      exam: ex,
      title: 'Hapus Jadwal Mapel Ujian',
      description: `Hapus jadwal ujian "${ex.title}" beserta seluruh soal di dalamnya?`,
      confirmLabel: 'Ya, Hapus Ujian',
      tone: 'danger',
    });
  }

  function handleStatusToggleClick(ex: ExamRow) {
    if (!canManageAdmin || busy) return;
    if (ex.status === 'ACTIVE') {
      closeAllModals();
      setConfirmDialog({
        kind: 'CLOSE_EXAM',
        exam: ex,
        title: 'Tutup Sesi Ujian Aktif',
        description: `Tutup sesi ujian "${ex.title}" sekarang? Siswa tidak akan dapat memulai sesi baru setelah ditutup.`,
        confirmLabel: 'Ya, Tutup Ujian',
        tone: 'danger',
      });
    } else {
      void quickAction(ex.id, 'TOGGLE_STATUS', 'ACTIVE');
    }
  }

  function handleRegeneratePinClick(ex: ExamRow) {
    if (!canManageAdmin || busy) return;
    if (ex.status === 'ACTIVE') {
      closeAllModals();
      setConfirmDialog({
        kind: 'REGENERATE_PIN',
        exam: ex,
        title: 'Acak Ulang PIN Ujian Aktif',
        description: `Ujian "${ex.title}" sedang berstatus AKTIF. Mengacak PIN baru akan menggantikan PIN yang sedang dipakai peserta/pengawas. Lanjutkan?`,
        confirmLabel: 'Ya, Acak PIN Baru',
        tone: 'primary',
      });
    } else {
      void quickAction(ex.id, 'REGENERATE_PIN');
    }
  }

  async function handleConfirmDialogAction() {
    if (!confirmDialog || !canManageAdmin) return;

    if (confirmDialog.kind === 'CLOSE_EXAM') {
      const ok = await quickAction(confirmDialog.exam.id, 'TOGGLE_STATUS', 'CLOSED');
      if (ok) setConfirmDialog(null);
      return;
    }

    if (confirmDialog.kind === 'REGENERATE_PIN') {
      const ok = await quickAction(confirmDialog.exam.id, 'REGENERATE_PIN');
      if (ok) setConfirmDialog(null);
      return;
    }

    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setToast(null);

    try {
      const url =
        confirmDialog.kind === 'DELETE_SCHEDULE'
          ? `/api/cbt/schedules?id=${encodeURIComponent(confirmDialog.schedule.id)}`
          : `/api/cbt/exams?id=${encodeURIComponent(confirmDialog.exam.id)}`;

      const res = await fetch(url, { method: 'DELETE' });
      const parsed = await parseJsonSafe(res);

      if (res.status === 401 || res.status === 403) {
        handleAuthFailure(
          res.status,
          typeof parsed?.error === 'string' ? parsed.error : undefined
        );
        return;
      }

      const json = (parsed || {}) as { error?: string };
      if (!res.ok) {
        setToast({
          type: 'err',
          text:
            json.error ||
            (confirmDialog.kind === 'DELETE_SCHEDULE'
              ? 'Gagal menghapus jadwal induk.'
              : 'Gagal menghapus jadwal ujian.'),
        });
      } else {
        if (
          confirmDialog.kind === 'DELETE_SCHEDULE' &&
          selectedScheduleId === confirmDialog.schedule.id
        ) {
          setSelectedScheduleId(null);
        }
        setConfirmDialog(null);
        setToast({
          type: 'ok',
          text:
            confirmDialog.kind === 'DELETE_SCHEDULE'
              ? `Jadwal induk "${confirmDialog.schedule.name}" berhasil dihapus.`
              : `Jadwal ujian "${confirmDialog.exam.title}" berhasil dihapus.`,
        });
        await loadData(true);
      }
    } catch {
      setToast({ type: 'err', text: 'Gagal terhubung ke server saat menghapus data.' });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function handleCopyPin(ex: ExamRow) {
    if (!ex.exam_pin) return;
    const ok = await copyTextSafe(ex.exam_pin);
    if (ok) {
      setCopiedPinId(ex.id);
      if (copyPinTimerRef.current !== null) window.clearTimeout(copyPinTimerRef.current);
      copyPinTimerRef.current = window.setTimeout(() => {
        setCopiedPinId(null);
        copyPinTimerRef.current = null;
      }, 1500);
      setToast({ type: 'ok', text: `PIN ujian "${ex.title}" berhasil disalin.` });
    } else {
      setToast({
        type: 'err',
        text: 'Clipboard diblokir browser. Sorot kode PIN pada kartu/tabel untuk menyalin manual.',
      });
    }
  }

  // Gate unauthenticated / forbidden early
  if ((!sessionLoading && !sessionUser) || authStatus === 'unauthenticated') {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white rounded-3xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
            Sesi Autentikasi Diperlukan
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {authError ||
              'Sesi login Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali untuk mengakses jadwal ujian CBT.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Link
            href="/login?next=/portal/cbt/ujian"
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition"
          >
            <LogIn className="w-4 h-4" />
            <span>Masuk Kembali</span>
          </Link>
        </div>
      </div>
    );
  }

  if (
    (!sessionLoading && sessionUser && !hasPermission(PERMISSIONS.CBT_TEACHER_MANAGE)) ||
    authStatus === 'forbidden'
  ) {
    return (
      <div className="mt-4">
        <PermissionDeniedState
          description={
            authError ||
            'Peran akun Anda tidak memiliki hak akses untuk membuka Jadwal & Pengaturan Ujian CBT.'
          }
          currentRoles={roles}
        />
      </div>
    );
  }

  const initialLoading = sessionLoading || (loading && !hasLoadedOnce);

  return (
    <div className="min-w-0 w-full max-w-full space-y-5">
      {/* Header */}
      <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <CalendarRange className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 break-words">
                Jadwal &amp; Pengaturan Ujian CBT
              </h1>
              {activeYear && (
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                  TA {activeYear.name} · Semester {activeYear.semester}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5 leading-relaxed break-words">
              {selectedSchedule
                ? `Daftar mata pelajaran per tingkat kelas pada "${selectedSchedule.name}".`
                : 'Kelola jadwal ujian induk (Level 1) lalu tambahkan mata pelajaran per tingkat kelas di dalamnya.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading || refreshing || busy}
            aria-busy={refreshing || undefined}
            onClick={() => void loadData(true)}
            className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Memuat...' : 'Muat Ulang'}</span>
          </button>
          {canManageAdmin && !selectedSchedule && (
            <button
              type="button"
              disabled={busy || initialLoading}
              onClick={openCreateScheduleModal}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs disabled:opacity-50"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Buat Jadwal Ujian Baru</span>
            </button>
          )}
          {canManageAdmin && selectedSchedule && (
            <button
              type="button"
              disabled={busy || initialLoading}
              onClick={() => openCreateItemModal(selectedSchedule)}
              className="min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs disabled:opacity-50"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Tambah Mapel ke Jadwal</span>
            </button>
          )}
        </div>
      </section>

      {!canManageAdmin && !initialLoading && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-900 flex items-start sm:items-center gap-2">
          <Layers className="w-4 h-4 shrink-0 text-sky-700 mt-0.5 sm:mt-0" />
          <span className="leading-relaxed">
            <strong>Mode Lihat Saja (Guru Mapel):</strong> Pembuatan dan pengaturan jadwal ujian
            dikelola oleh Admin/Kurikulum. Buka jadwal untuk mengisi <strong>Bank Soal</strong>,
            melihat <strong>Preview</strong>, <strong>Nilai</strong>, dan <strong>Analisis</strong>.
          </span>
        </div>
      )}

      {initialLoading ? (
        <div role="status" aria-live="polite" aria-label="Memuat jadwal ujian CBT" className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-44 rounded-2xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        </div>
      ) : !selectedSchedule ? (
        /* =================================================================== */
        /* LEVEL 1 VIEW: Daftar Jadwal Ujian Induk                             */
        /* =================================================================== */
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3.5">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={scheduleSearch}
                onChange={(e) => {
                  setScheduleSearch(e.target.value);
                  setSchedulePage(1);
                }}
                placeholder="Cari nama jadwal ujian atau kategori..."
                aria-label="Cari jadwal ujian induk"
                className="w-full min-h-[40px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
            </div>

            {filteredSchedules.length === 0 ? (
              <NoSearchResultState
                compact
                query={scheduleSearch}
                title={
                  schedules.length === 0
                    ? 'Belum Ada Jadwal Ujian Induk'
                    : 'Jadwal Induk Tidak Ditemukan'
                }
                description={
                  schedules.length === 0
                    ? canManageAdmin
                      ? 'Buat jadwal ujian induk pertama Anda untuk mulai menata ujian per mapel & tingkat.'
                      : 'Belum ada jadwal ujian CBT yang melibatkan mata pelajaran Anda.'
                    : 'Tidak ada jadwal induk yang cocok dengan kata kunci pencarian.'
                }
                onReset={
                  scheduleSearch
                    ? () => {
                        setScheduleSearch('');
                        setSchedulePage(1);
                      }
                    : undefined
                }
                resetLabel="Reset Pencarian"
              />
            ) : (
              <>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                  {paginatedSchedules.map((sc) => (
                    <div
                      key={sc.id}
                      className="rounded-2xl border border-slate-200 bg-white hover:border-emerald-300 transition p-4 flex flex-col justify-between gap-3 shadow-2xs min-w-0"
                    >
                      <div className="space-y-2 min-w-0">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                            {CBT_EXAM_CATEGORY_LABELS[sc.category]}
                          </span>
                          <span className="text-[10px] font-semibold text-slate-500">
                            TA {sc.academic_year_name} · {sc.semester}
                          </span>
                        </div>
                        <h2 className="text-sm font-extrabold text-slate-900 leading-snug break-words">
                          {sc.name}
                        </h2>
                        <div className="text-[11px] text-slate-600 space-y-1">
                          <p>
                            Pelaksanaan: <strong>{sc.start_date}</strong> s.d.{' '}
                            <strong>{sc.end_date}</strong>
                          </p>
                          {sc.exam_period_name && (
                            <p className="text-indigo-700 font-medium break-words">
                              Periode DB-1: {sc.exam_period_name}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[10px]">
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                            {sc.exam_count ?? 0} Mapel/Tingkat
                          </span>
                          {(sc.active_count ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                              {sc.active_count} Aktif
                            </span>
                          )}
                          {(sc.draft_count ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                              {sc.draft_count} Draft
                            </span>
                          )}
                          {sc.grade_levels && sc.grade_levels.length > 0 && (
                            <span className="px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 font-semibold">
                              Kls {sc.grade_levels.join(', ')}
                            </span>
                          )}
                          {sc.parent_schedule_id && (
                            <span className="px-2 py-0.5 rounded bg-violet-100 text-violet-800 font-bold">
                              Susulan/Remedial
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedScheduleId(sc.id);
                            setGradeFilter('ALL');
                            setStatusFilter('ALL');
                            setSearch('');
                            setExamPage(1);
                          }}
                          className="flex-1 min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                        >
                          <Layers className="w-3.5 h-3.5 shrink-0" />
                          <span>{canManageAdmin ? 'Kelola Mapel' : 'Lihat Mapel'}</span>
                        </button>
                        {canManageAdmin && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openEditScheduleModal(sc)}
                              aria-label={`Edit jadwal induk ${sc.name}`}
                              className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700"
                              title="Edit Jadwal Induk"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => requestDeleteSchedule(sc)}
                              aria-label={`Hapus jadwal induk ${sc.name}`}
                              className="min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center p-2 rounded-xl border border-rose-200 hover:bg-rose-50 text-rose-700"
                              title="Hapus Jadwal Induk"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {totalSchedulePages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600">
                    <span className="tabular-nums">
                      Menampilkan {(safeSchedulePage - 1) * SCHEDULES_PER_PAGE + 1}–
                      {Math.min(safeSchedulePage * SCHEDULES_PER_PAGE, filteredSchedules.length)} dari{' '}
                      {filteredSchedules.length} jadwal induk
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeSchedulePage <= 1}
                        onClick={() => setSchedulePage((p) => Math.max(1, p - 1))}
                        aria-label="Halaman jadwal induk sebelumnya"
                        className="min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-45"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <span className="px-2 text-[11px] font-bold tabular-nums">
                        {safeSchedulePage}/{totalSchedulePages}
                      </span>
                      <button
                        type="button"
                        disabled={safeSchedulePage >= totalSchedulePages}
                        onClick={() => setSchedulePage((p) => Math.min(totalSchedulePages, p + 1))}
                        aria-label="Halaman jadwal induk berikutnya"
                        className="min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-45"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {legacyExams.length > 0 && (
            <div className="bg-white rounded-2xl border border-amber-200 p-4 space-y-2.5">
              <h3 className="text-xs font-extrabold text-amber-900">
                Ujian Terdahulu Tanpa Jadwal Induk ({legacyExams.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {legacyExams.map((ex) => (
                  <div
                    key={ex.id}
                    className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2 min-w-0"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{ex.title}</p>
                      <p className="text-[11px] text-slate-500 truncate">{ex.subject_name}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Link
                        href={`/portal/cbt/bank-soal?exam_id=${encodeURIComponent(ex.id)}`}
                        className="min-h-[34px] inline-flex items-center px-2.5 py-1 rounded-lg border border-indigo-200 text-indigo-700 font-semibold hover:bg-indigo-50"
                      >
                        Soal
                      </Link>
                      {canManageAdmin && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => requestDeleteExam(ex)}
                          aria-label={`Hapus ujian terdahulu ${ex.title}`}
                          className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* =================================================================== */
        /* LEVEL 2 VIEW: Daftar Mapel per Tingkat Kelas dalam Jadwal Induk     */
        /* =================================================================== */
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedScheduleId(null);
                  setExamPage(1);
                }}
                className="min-h-[40px] sm:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Semua Jadwal
              </button>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-extrabold text-slate-900 break-words">
                    {selectedSchedule.name}
                  </h2>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                    {CBT_EXAM_CATEGORY_LABELS[selectedSchedule.category]}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5 break-words">
                  Rentang: <strong>{selectedSchedule.start_date}</strong> s.d.{' '}
                  <strong>{selectedSchedule.end_date}</strong> · TA{' '}
                  {selectedSchedule.academic_year_name} ({selectedSchedule.semester})
                  {selectedSchedule.exam_period_name ? ` · ${selectedSchedule.exam_period_name}` : ''}
                </p>
              </div>
            </div>
            {canManageAdmin && (
              <button
                type="button"
                disabled={busy}
                onClick={() => openEditScheduleModal(selectedSchedule)}
                className="min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" /> Edit Jadwal Induk
              </button>
            )}
          </div>

          {/* Summary Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {(
              [
                { key: 'ALL', label: 'Semua Mapel', count: counts.ALL, cls: 'text-slate-900' },
                {
                  key: 'ACTIVE',
                  label: 'Aktif / Berlangsung',
                  count: counts.ACTIVE,
                  cls: 'text-emerald-700',
                },
                {
                  key: 'DRAFT',
                  label: 'Draft / Akan Datang',
                  count: counts.DRAFT,
                  cls: 'text-amber-700',
                },
                {
                  key: 'CLOSED',
                  label: 'Selesai / Ditutup',
                  count: counts.CLOSED,
                  cls: 'text-slate-500',
                },
              ] as const
            ).map((card) => (
              <button
                key={card.key}
                type="button"
                onClick={() => {
                  setStatusFilter(card.key);
                  setExamPage(1);
                }}
                className={`text-left rounded-2xl border p-3.5 transition ${
                  statusFilter === card.key
                    ? 'border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-500/20'
                    : 'border-slate-200/80 bg-white hover:border-slate-300'
                }`}
              >
                <p className="text-[11px] font-medium text-slate-500">{card.label}</p>
                <p className={`text-xl font-extrabold mt-1 tabular-nums ${card.cls}`}>{card.count}</p>
              </button>
            ))}
          </div>

          {/* Search, Grade Filter & Data View */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="relative flex-1 sm:max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setExamPage(1);
                  }}
                  placeholder="Cari judul, mapel, tingkat, kelas, atau PIN..."
                  aria-label="Cari item ujian mapel"
                  className="w-full min-h-[40px] sm:min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setGradeFilter('ALL');
                    setExamPage(1);
                  }}
                  className={`min-h-[36px] sm:min-h-[32px] px-3 py-1.5 rounded-xl font-bold border ${
                    gradeFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  Semua Tingkat
                </button>
                {gradeLevels.map((gl) => (
                  <button
                    key={gl}
                    type="button"
                    onClick={() => {
                      setGradeFilter(gl);
                      setExamPage(1);
                    }}
                    className={`min-h-[36px] sm:min-h-[32px] px-3 py-1.5 rounded-xl font-bold border ${
                      gradeFilter === gl
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    Kelas {gl}
                  </button>
                ))}
              </div>
            </div>

            {filteredScheduleExams.length === 0 ? (
              <NoSearchResultState
                compact
                query={search}
                title={
                  scheduleExams.length === 0
                    ? 'Belum Ada Mata Pelajaran di Jadwal Ini'
                    : 'Item Ujian Tidak Ditemukan'
                }
                description={
                  scheduleExams.length === 0
                    ? 'Tambahkan mata pelajaran per tingkat kelas pada jadwal induk ini.'
                    : 'Tidak ada item ujian yang cocok dengan filter status, tingkat kelas, atau pencarian.'
                }
                onReset={
                  search || gradeFilter !== 'ALL' || statusFilter !== 'ALL'
                    ? () => {
                        setSearch('');
                        setGradeFilter('ALL');
                        setStatusFilter('ALL');
                        setExamPage(1);
                      }
                    : undefined
                }
                resetLabel="Reset Filter Mapel"
              />
            ) : (
              <>
                {/* Mobile Cards (< md) */}
                <div className="md:hidden space-y-2.5">
                  {paginatedScheduleExams.map((ex) => {
                    const qc = ex.quota_completeness;
                    const isPerType = ex.timing_mode === 'PER_TYPE';
                    const statusMeta = getCbtExamStatusMeta(ex.status);
                    return (
                      <div
                        key={ex.id}
                        className="rounded-xl border border-slate-200/90 bg-slate-50/40 p-3.5 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-slate-900 break-words">
                              {ex.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[11px] text-slate-500">
                              <span>{ex.subject_name}</span>
                              {ex.grade_level && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold text-[10px]">
                                  Kelas {ex.grade_level}
                                </span>
                              )}
                              {ex.parent_exam_id && (
                                <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 font-bold text-[10px]">
                                  Susulan/Remedial
                                </span>
                              )}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-[11px] bg-white rounded-xl border border-slate-200/70 p-2.5">
                          <div className="col-span-2">
                            <p className="text-[10px] text-slate-400">Waktu &amp; Durasi</p>
                            <p className="text-slate-700 font-medium">
                              {formatExamWindowWib(ex.start_at, ex.end_at)} ·{' '}
                              {isPerType ? 'Per Tipe' : 'Global'} {ex.duration_minutes} mnt (KKM{' '}
                              {ex.passing_grade})
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-400">Kuota Soal</p>
                            {qc ? (
                              <p
                                className={`font-bold ${
                                  qc.isComplete ? 'text-emerald-700' : 'text-amber-700'
                                }`}
                              >
                                {qc.totalActual}/{qc.totalTarget} butir ({qc.isComplete ? 'Lengkap' : 'Kurang'})
                              </p>
                            ) : (
                              <p className="font-bold text-slate-700">{ex.question_count ?? 0} butir</p>
                            )}
                          </div>
                          <div>
                            <p className="text-[10px] text-slate-400">PIN Sesi</p>
                            {ex.require_pin && ex.exam_pin ? (
                              <div className="flex items-center gap-1">
                                <span className="font-mono font-bold text-amber-900">
                                  {ex.exam_pin}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleCopyPin(ex)}
                                  aria-label={`Salin PIN ${ex.title}`}
                                  className="p-1 rounded hover:bg-slate-100 text-slate-500"
                                >
                                  {copiedPinId === ex.id ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <p className="text-slate-400">Tanpa PIN</p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {(ex.classroom_names || []).map((cn) => (
                            <span
                              key={cn}
                              className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700 text-[10px] font-medium"
                            >
                              {cn}
                            </span>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <Link
                            href={`/portal/cbt/bank-soal?exam_id=${encodeURIComponent(ex.id)}`}
                            className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-white text-indigo-700 text-[11px] font-semibold"
                          >
                            <BookOpenCheck className="w-3.5 h-3.5" /> Soal
                          </Link>
                          <Link
                            href={`/cbt/preview/${encodeURIComponent(ex.id)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[40px] flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-white text-emerald-700 text-[11px] font-semibold"
                          >
                            <Eye className="w-3.5 h-3.5" /> Preview
                          </Link>
                          <Link
                            href={`/portal/cbt/monitoring?exam_id=${encodeURIComponent(ex.id)}`}
                            className="min-h-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-amber-200 bg-white text-amber-700"
                            aria-label={`Live Monitoring ${ex.title}`}
                          >
                            <Activity className="w-3.5 h-3.5" />
                          </Link>
                          <Link
                            href={`/portal/cbt/nilai?exam_id=${encodeURIComponent(ex.id)}`}
                            className="min-h-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700"
                            aria-label={`Nilai dan koreksi ${ex.title}`}
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                          </Link>
                          {canManageAdmin && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => openEditModal(ex)}
                                aria-label={`Edit ujian ${ex.title}`}
                                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleStatusToggleClick(ex)}
                                aria-label={
                                  ex.status === 'ACTIVE'
                                    ? `Tutup ujian ${ex.title}`
                                    : `Aktifkan ujian ${ex.title}`
                                }
                                className={`min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border ${
                                  ex.status === 'ACTIVE'
                                    ? 'border-slate-200 bg-white text-slate-700'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {ex.status === 'ACTIVE' ? (
                                  <Square className="w-3.5 h-3.5" />
                                ) : (
                                  <Play className="w-3.5 h-3.5" />
                                )}
                              </button>
                              {!ex.parent_exam_id && (
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => openRemedialModal(ex)}
                                  aria-label={`Buat susulan atau remedial ${ex.title}`}
                                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-violet-200 bg-white text-violet-700"
                                >
                                  <UserPlus className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => requestDeleteExam(ex)}
                                aria-label={`Hapus ujian ${ex.title}`}
                                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white text-rose-700"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (>= md) */}
                <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2.5">Mapel &amp; Tingkat</th>
                        <th className="px-3 py-2.5">Rombel</th>
                        <th className="px-3 py-2.5">Jendela Mulai &amp; Durasi</th>
                        <th className="px-3 py-2.5">PIN Sesi</th>
                        <th className="px-3 py-2.5">Kuota Soal</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedScheduleExams.map((ex) => {
                        const qc = ex.quota_completeness;
                        const isPerType = ex.timing_mode === 'PER_TYPE';
                        const statusMeta = getCbtExamStatusMeta(ex.status);
                        return (
                          <tr key={ex.id} className="hover:bg-slate-50/70">
                            <td className="px-3 py-2.5">
                              <div className="font-bold text-slate-900">{ex.title}</div>
                              <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                                <span>{ex.subject_name}</span>
                                {ex.grade_level && (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold text-[10px]">
                                    Kelas {ex.grade_level}
                                  </span>
                                )}
                                {ex.parent_exam_id && (
                                  <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 font-bold text-[10px]">
                                    Susulan/Remedial
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 max-w-[180px]">
                              <div className="flex flex-wrap gap-1">
                                {(ex.classroom_names || []).slice(0, 3).map((cn) => (
                                  <span
                                    key={cn}
                                    className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium"
                                  >
                                    {cn}
                                  </span>
                                ))}
                                {(ex.classroom_names?.length || 0) > 3 && (
                                  <span className="text-[10px] text-slate-400">
                                    +{(ex.classroom_names?.length || 0) - 3}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              <div className="text-slate-700">
                                {formatExamWindowWib(ex.start_at, ex.end_at)}
                              </div>
                              <div className="flex items-center gap-1.5 text-[10px] mt-0.5">
                                <span
                                  className={`px-1.5 py-0.5 rounded font-bold ${
                                    isPerType
                                      ? 'bg-sky-50 text-sky-800 border border-sky-200'
                                      : 'bg-slate-100 text-slate-700'
                                  }`}
                                >
                                  {isPerType ? 'Per Tipe' : 'Global'}: {ex.duration_minutes} mnt
                                </span>
                                <span className="text-slate-400">KKM {ex.passing_grade}</span>
                              </div>
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {ex.require_pin && ex.exam_pin ? (
                                <div className="inline-flex items-center gap-1">
                                  <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 font-mono font-bold text-amber-900">
                                    {ex.exam_pin}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopyPin(ex)}
                                    aria-label={`Salin PIN ${ex.title}`}
                                    className="p-1 rounded hover:bg-slate-100 text-slate-500"
                                    title="Salin PIN"
                                  >
                                    {copiedPinId === ex.id ? (
                                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  {canManageAdmin && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => handleRegeneratePinClick(ex)}
                                      aria-label={`Acak PIN baru ${ex.title}`}
                                      className="p-1 rounded hover:bg-slate-100 text-slate-500"
                                      title="Acak PIN Baru"
                                    >
                                      <KeyRound className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span className="text-slate-400 text-[11px]">Tanpa PIN</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 whitespace-nowrap">
                              {qc ? (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-block ${
                                    qc.isComplete
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                                  }`}
                                >
                                  {qc.totalActual}/{qc.totalTarget} butir ·{' '}
                                  {qc.isComplete ? 'Lengkap' : 'Belum Lengkap'}
                                </span>
                              ) : (
                                <span className="font-bold tabular-nums text-slate-700">
                                  {ex.question_count ?? 0} butir
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                              <Link
                                href={`/portal/cbt/bank-soal?exam_id=${encodeURIComponent(ex.id)}`}
                                aria-label={`Kelola bank soal ${ex.title}`}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-indigo-200 hover:bg-indigo-50 text-indigo-700"
                                title="Kelola Bank Soal"
                              >
                                <BookOpenCheck className="w-3.5 h-3.5" />
                              </Link>
                              <Link
                                href={`/cbt/preview/${encodeURIComponent(ex.id)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                aria-label={`Preview tampilan siswa ${ex.title}`}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-emerald-200 hover:bg-emerald-50 text-emerald-700"
                                title="Preview Soal Tampilan Siswa"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </Link>
                              <Link
                                href={`/portal/cbt/monitoring?exam_id=${encodeURIComponent(ex.id)}`}
                                aria-label={`Live monitoring ${ex.title}`}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-amber-200 hover:bg-amber-50 text-amber-700"
                                title="Live Monitoring"
                              >
                                <Activity className="w-3.5 h-3.5" />
                              </Link>
                              <Link
                                href={`/portal/cbt/nilai?exam_id=${encodeURIComponent(ex.id)}`}
                                aria-label={`Nilai dan koreksi ${ex.title}`}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                                title="Nilai & Koreksi"
                              >
                                <FileSpreadsheet className="w-3.5 h-3.5" />
                              </Link>
                              <Link
                                href={`/portal/cbt/analisis?exam_id=${encodeURIComponent(ex.id)}`}
                                aria-label={`Analisis butir soal ${ex.title}`}
                                className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                                title="Analisis Butir Soal"
                              >
                                <BarChart3 className="w-3.5 h-3.5" />
                              </Link>
                              {canManageAdmin && (
                                <>
                                  {!ex.parent_exam_id && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => openRemedialModal(ex)}
                                      aria-label={`Buat sesi susulan atau remedial ${ex.title}`}
                                      className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-violet-200 hover:bg-violet-50 text-violet-700"
                                      title="Buat Sesi Susulan / Remedial"
                                    >
                                      <UserPlus className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => handleStatusToggleClick(ex)}
                                    aria-label={
                                      ex.status === 'ACTIVE'
                                        ? `Tutup ujian ${ex.title}`
                                        : `Aktifkan ujian ${ex.title}`
                                    }
                                    className={`min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border ${
                                      ex.status === 'ACTIVE'
                                        ? 'border-slate-200 hover:bg-slate-100 text-slate-700'
                                        : 'border-emerald-200 hover:bg-emerald-50 text-emerald-700'
                                    }`}
                                    title={ex.status === 'ACTIVE' ? 'Tutup Ujian' : 'Aktifkan Ujian'}
                                  >
                                    {ex.status === 'ACTIVE' ? (
                                      <Square className="w-3.5 h-3.5" />
                                    ) : (
                                      <Play className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => openEditModal(ex)}
                                    aria-label={`Edit ujian ${ex.title}`}
                                    className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                                    title="Edit Mapel Ujian"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => requestDeleteExam(ex)}
                                    aria-label={`Hapus ujian ${ex.title}`}
                                    className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700"
                                    title="Hapus Mapel Ujian"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {totalExamPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600">
                    <span className="tabular-nums">
                      Menampilkan {(safeExamPage - 1) * EXAMS_PER_PAGE + 1}–
                      {Math.min(safeExamPage * EXAMS_PER_PAGE, filteredScheduleExams.length)} dari{' '}
                      {filteredScheduleExams.length} mapel ujian
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeExamPage <= 1}
                        onClick={() => setExamPage((p) => Math.max(1, p - 1))}
                        aria-label="Halaman mapel sebelumnya"
                        className="min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-45"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Sebelumnya</span>
                      </button>
                      <span className="px-2 text-[11px] font-bold tabular-nums">
                        {safeExamPage}/{totalExamPages}
                      </span>
                      <button
                        type="button"
                        disabled={safeExamPage >= totalExamPages}
                        onClick={() => setExamPage((p) => Math.min(totalExamPages, p + 1))}
                        aria-label="Halaman mapel berikutnya"
                        className="min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-45"
                      >
                        <span>Berikutnya</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Modals */}
      <ScheduleFormModal
        open={schedModalOpen}
        busy={busy}
        editingSchedId={editingSchedId}
        activeYear={activeYear}
        schedName={schedName}
        onChangeSchedName={setSchedName}
        schedCategory={schedCategory}
        onChangeSchedCategory={setSchedCategory}
        schedStartDate={schedStartDate}
        onChangeSchedStartDate={setSchedStartDate}
        schedEndDate={schedEndDate}
        onChangeSchedEndDate={setSchedEndDate}
        schedExamPeriodId={schedExamPeriodId}
        onChangeSchedExamPeriodId={setSchedExamPeriodId}
        examPeriods={examPeriods}
        error={schedModalError}
        onClose={closeSchedModal}
        onSubmit={handleSaveSchedule}
      />

      <ExamItemFormModal
        open={modalOpen}
        busy={busy}
        editingId={editingId}
        activeScheduleObj={activeScheduleObj}
        subjects={subjects}
        subjectId={subjectId}
        onChangeSubjectId={(nextSubj) => {
          setSubjectId(nextSubj);
          if (!editingId && !titleManuallyEdited && activeScheduleObj && gradeLevel) {
            setTitle(buildDefaultTitle(activeScheduleObj.name, nextSubj, gradeLevel));
          }
        }}
        gradeLevels={gradeLevels}
        gradeLevel={gradeLevel}
        onChangeGradeLevel={(nextGrade) =>
          applyGradeLevelSelection(nextGrade, activeScheduleObj?.name, subjectId)
        }
        title={title}
        onChangeTitle={(v) => {
          setTitle(v);
          setTitleManuallyEdited(true);
        }}
        status={status}
        onChangeStatus={setStatus}
        gradeClassrooms={gradeClassrooms}
        selectedClassrooms={selectedClassrooms}
        onToggleClassroom={toggleClassroom}
        startAt={startAt}
        onChangeStartAt={setStartAt}
        endAt={endAt}
        onChangeEndAt={setEndAt}
        timingMode={timingMode}
        onChangeTimingMode={setTimingMode}
        durationMinutes={durationMinutes}
        onChangeDurationMinutes={setDurationMinutes}
        perTypeTotalDuration={perTypeTotalDuration}
        maxViolations={maxViolations}
        onChangeMaxViolations={setMaxViolations}
        requirePin={requirePin}
        onChangeRequirePin={setRequirePin}
        examPin={examPin}
        onRegenerateRandomPin={() => setExamPin(makeRandom6Pin())}
        shuffleQuestions={shuffleQuestions}
        onChangeShuffleQuestions={setShuffleQuestions}
        shuffleOptions={shuffleOptions}
        onChangeShuffleOptions={setShuffleOptions}
        shuffleTrueFalseStatements={shuffleTrueFalseStatements}
        onChangeShuffleTrueFalseStatements={setShuffleTrueFalseStatements}
        shuffleMatchingPairs={shuffleMatchingPairs}
        onChangeShuffleMatchingPairs={setShuffleMatchingPairs}
        detectTabSwitch={detectTabSwitch}
        onChangeDetectTabSwitch={setDetectTabSwitch}
        requireFullscreen={requireFullscreen}
        onChangeRequireFullscreen={setRequireFullscreen}
        blockCopyPaste={blockCopyPaste}
        onChangeBlockCopyPaste={setBlockCopyPaste}
        enablePortraitLock={enablePortraitLock}
        onChangeEnablePortraitLock={setEnablePortraitLock}
        showResult={showResult}
        onChangeShowResult={setShowResult}
        showReviewAfterClosed={showReviewAfterClosed}
        onChangeShowReviewAfterClosed={setShowReviewAfterClosed}
        examAppPolicy={examAppPolicy}
        onChangeExamAppPolicy={setExamAppPolicy}
        canManageExamAppPolicy={canManageExamAppPolicy}
        globalRequireExamApp={globalRequireExamApp}
        typeQuotas={typeQuotas}
        onUpdateQuotaRule={updateQuotaRule}
        error={examModalError}
        onClose={closeExamModal}
        onSubmit={handleSave}
      />

      <RemedialFormModal
        examTitle={remedialExam?.title || null}
        busy={busy}
        remedialMode={remedialMode}
        onChangeRemedialMode={setRemedialMode}
        remedialStartAt={remedialStartAt}
        onChangeRemedialStartAt={setRemedialStartAt}
        remedialEndAt={remedialEndAt}
        onChangeRemedialEndAt={setRemedialEndAt}
        parentEndDate={selectedSchedule?.end_date || null}
        error={remedialModalError}
        onClose={closeRemedialModal}
        onSubmit={handleCreateRemedial}
      />

      <UjianConfirmModal
        open={Boolean(confirmDialog)}
        busy={busy}
        title={confirmDialog?.title || ''}
        description={confirmDialog?.description || ''}
        confirmLabel={confirmDialog?.confirmLabel || 'Konfirmasi'}
        tone={confirmDialog?.tone || 'danger'}
        onClose={() => setConfirmDialog(null)}
        onConfirm={() => void handleConfirmDialogAction()}
      />
    </div>
  );
}
