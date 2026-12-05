'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  BookOpenCheck,
  CalendarRange,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  FileSpreadsheet,
  KeyRound,
  Layers,
  Loader2,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import {
  CBT_EXAM_CATEGORY_LABELS,
  CBT_QUESTION_TYPE_LABELS,
  CBT_QUESTION_TYPE_ORDER,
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
  CBT_MAX_DURATION_MINUTES,
  CBT_MIN_DURATION_MINUTES,
  DEFAULT_CBT_TYPE_QUOTAS,
  normalizeCbtTypeQuotas,
  type ExamQuotaCompletenessResult,
} from '@/lib/domain/cbt';

interface ScheduleRow {
  id: string;
  name: string;
  category: CbtExamCategory;
  academic_year_id: string;
  academic_year_name: string;
  semester: CbtSemester;
  start_date: string;
  end_date: string;
  exam_period_id: string | null;
  exam_period_name?: string | null;
  parent_schedule_id?: string | null;
  remedial_mode?: CbtRemedialMode | null;
  exam_count?: number;
  active_count?: number;
  draft_count?: number;
  closed_count?: number;
  grade_levels?: string[];
}

interface ExamRow {
  id: string;
  schedule_id: string | null;
  schedule_name?: string | null;
  grade_level: string | null;
  title: string;
  category: CbtExamCategory;
  exam_period_id: string | null;
  exam_period_name?: string | null;
  subject_id: string;
  subject_name?: string;
  classroom_ids: string[];
  classroom_names?: string[];
  theme_color: string;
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
  start_date: string;
  end_date: string;
}
interface ActiveYearMeta {
  id: string;
  name: string;
  semester: CbtSemester;
}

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

export default function CbtExamsPage() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [activeYear, setActiveYear] = useState<ActiveYearMeta | null>(null);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const [exams, setExams] = useState<ExamRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectOpt[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOpt[]>([]);
  const [gradeLevels, setGradeLevels] = useState<string[]>([]);
  const [examPeriods, setExamPeriods] = useState<PeriodOpt[]>([]);

  // Level navigation (Level 1 = list jadwal induk, Level 2 = detail mapel per tingkat kelas)
  const [selectedScheduleId, setSelectedScheduleId] = useState<string | null>(null);
  const [scheduleSearch, setScheduleSearch] = useState('');

  // Level 2 filters
  const [gradeFilter, setGradeFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | CbtExamStatus>('ALL');
  const [search, setSearch] = useState('');
  const [copiedPinId, setCopiedPinId] = useState<string | null>(null);

  // Modal Level 1: Create/Edit Jadwal Induk
  const [schedModalOpen, setSchedModalOpen] = useState(false);
  const [editingSchedId, setEditingSchedId] = useState<string | null>(null);
  const [schedName, setSchedName] = useState('');
  const [schedCategory, setSchedCategory] = useState<CbtExamCategory>('PAS_SAS');
  const [schedStartDate, setSchedStartDate] = useState('');
  const [schedEndDate, setSchedEndDate] = useState('');
  const [schedExamPeriodId, setSchedExamPeriodId] = useState('');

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
  const [status, setStatus] = useState<CbtExamStatus>('DRAFT');

  // Modal Susulan / Remedial 1-Klik
  const [remedialExam, setRemedialExam] = useState<ExamRow | null>(null);
  const [remedialMode, setRemedialMode] = useState<CbtRemedialMode>('BOTH');
  const [remedialStartAt, setRemedialStartAt] = useState('');
  const [remedialEndAt, setRemedialEndAt] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [schedRes, examRes] = await Promise.all([
        fetch('/api/cbt/schedules', { cache: 'no-store' }),
        fetch('/api/cbt/exams', { cache: 'no-store' }),
      ]);
      const schedJson = (await schedRes.json()) as {
        configured?: boolean;
        message?: string;
        isAdmin?: boolean;
        activeYear?: ActiveYearMeta | null;
        schedules?: ScheduleRow[];
      };
      const examJson = (await examRes.json()) as {
        configured?: boolean;
        message?: string;
        isAdmin?: boolean;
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
      }
      setIsAdmin(Boolean(examJson.isAdmin ?? schedJson.isAdmin));
      setActiveYear(examJson.activeYear ?? schedJson.activeYear ?? null);
      setSchedules(schedJson.schedules || []);
      setExams(examJson.exams || []);
      setSubjects(examJson.subjects || []);
      setClassrooms(examJson.classrooms || []);
      setGradeLevels(examJson.gradeLevels || []);
      setExamPeriods(examJson.examPeriods || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadData();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadData]);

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

  const scheduleExams = useMemo(() => {
    if (!selectedScheduleId) return [];
    return exams.filter((e) => e.schedule_id === selectedScheduleId);
  }, [exams, selectedScheduleId]);

  const legacyExams = useMemo(
    () => exams.filter((e) => !e.schedule_id),
    [exams]
  );

  const filteredScheduleExams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scheduleExams.filter((e) => {
      if (gradeFilter !== 'ALL' && (e.grade_level || '') !== gradeFilter) return false;
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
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
    setEditingSchedId(null);
    setSchedName('');
    setSchedCategory('PAS_SAS');
    const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
    setSchedStartDate(today);
    setSchedEndDate(addDaysToYmd(today, 7));
    setSchedExamPeriodId('');
    setSchedModalOpen(true);
  }

  function openEditScheduleModal(sc: ScheduleRow) {
    setEditingSchedId(sc.id);
    setSchedName(sc.name);
    setSchedCategory(sc.category);
    setSchedStartDate(sc.start_date);
    setSchedEndDate(sc.end_date);
    setSchedExamPeriodId(sc.exam_period_id || '');
    setSchedModalOpen(true);
  }

  async function handleSaveSchedule(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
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
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        schedule?: ScheduleRow;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan jadwal ujian induk.' });
      } else {
        setSchedModalOpen(false);
        setToast({
          type: 'ok',
          text: editingSchedId
            ? 'Jadwal ujian induk berhasil diperbarui.'
            : 'Jadwal ujian induk berhasil dibuat. Silakan tambahkan mata pelajaran per tingkat kelas.',
        });
        await loadData();
        if (!editingSchedId && json.schedule?.id) {
          setSelectedScheduleId(json.schedule.id);
          setGradeFilter('ALL');
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSchedule(sc: ScheduleRow) {
    if (
      !window.confirm(
        `Hapus jadwal ujian induk "${sc.name}" beserta seluruh item mapel di dalamnya?`
      )
    ) {
      return;
    }
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch(`/api/cbt/schedules?id=${encodeURIComponent(sc.id)}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menghapus jadwal induk.' });
      } else {
        setToast({ type: 'ok', text: `Jadwal induk "${sc.name}" berhasil dihapus.` });
        if (selectedScheduleId === sc.id) setSelectedScheduleId(null);
        await loadData();
      }
    } finally {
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
    setStatus('DRAFT');
    setModalOpen(true);
  }

  function openEditModal(exam: ExamRow) {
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
    setExamPin(exam.exam_pin || makeRandom6Pin());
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
    setStatus(exam.status);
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

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!itemScheduleId) {
      setToast({ type: 'err', text: 'Jadwal ujian induk wajib dipilih.' });
      return;
    }
    if (!gradeLevel) {
      setToast({ type: 'err', text: 'Pilih tingkat kelas terlebih dahulu.' });
      return;
    }
    if (selectedClassrooms.length === 0) {
      setToast({ type: 'err', text: 'Pilih minimal 1 rombel peserta ujian.' });
      return;
    }
    if (timingMode === 'PER_TYPE' && (perTypeTotalDuration < 2 || perTypeTotalDuration > 360)) {
      setToast({
        type: 'err',
        text: `Total durasi per tipe (${perTypeTotalDuration} menit) harus di antara 2 sampai 360 menit.`,
      });
      return;
    }

    setBusy(true);
    setToast(null);
    try {
      const normalizedQuotas = normalizeCbtTypeQuotas(typeQuotas);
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
          title,
          subject_id: subjectId,
          classroom_ids: selectedClassrooms,
          start_at: new Date(startAt).toISOString(),
          end_at: new Date(endAt).toISOString(),
          timing_mode: timingMode,
          duration_minutes: effectiveDuration,
          require_pin: requirePin,
          exam_pin: examPin.trim() || null,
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
          status,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan jadwal ujian.' });
      } else {
        setModalOpen(false);
        setToast({
          type: 'ok',
          text: editingId
            ? 'Jadwal mapel berhasil diperbarui.'
            : 'Mata pelajaran berhasil ditambahkan ke jadwal ujian.',
        });
        await loadData();
      }
    } finally {
      setBusy(false);
    }
  }

  async function quickAction(
    id: string,
    action: 'TOGGLE_STATUS' | 'REGENERATE_PIN',
    nextStatus?: CbtExamStatus
  ) {
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/exams', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, status: nextStatus }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal memproses aksi.' });
      } else {
        setToast({ type: 'ok', text: 'Jadwal ujian berhasil diperbarui.' });
        await loadData();
      }
    } finally {
      setBusy(false);
    }
  }

  function openRemedialModal(ex: ExamRow) {
    setRemedialExam(ex);
    setRemedialMode('BOTH');
    const baseDate = selectedSchedule?.end_date || toLocalInput(ex.end_at).slice(0, 10);
    const nextDay = addDaysToYmd(baseDate, 1);
    setRemedialStartAt(`${nextDay}T07:30`);
    setRemedialEndAt(`${nextDay}T09:30`);
  }

  async function handleCreateRemedial() {
    if (!remedialExam) return;
    if (!remedialStartAt || !remedialEndAt) {
      setToast({ type: 'err', text: 'Waktu mulai dan batas akhir masuk susulan wajib diisi.' });
      return;
    }
    const startDateObj = new Date(remedialStartAt);
    const endDateObj = new Date(remedialEndAt);
    if (Number.isNaN(startDateObj.getTime()) || Number.isNaN(endDateObj.getTime())) {
      setToast({ type: 'err', text: 'Format tanggal/waktu susulan tidak valid.' });
      return;
    }
    if (endDateObj.getTime() <= startDateObj.getTime()) {
      setToast({ type: 'err', text: 'Batas akhir masuk harus lebih besar dari waktu mulai susulan.' });
      return;
    }
    if (selectedSchedule && remedialStartAt.slice(0, 10) < selectedSchedule.end_date) {
      setToast({
        type: 'err',
        text: `Tanggal mulai susulan tidak boleh sebelum hari terakhir jadwal induk asal (${selectedSchedule.end_date}).`,
      });
      return;
    }

    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/exams', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: remedialExam.id,
          action: 'CREATE_REMEDIAL',
          remedial_mode: remedialMode,
          start_at: startDateObj.toISOString(),
          end_at: endDateObj.toISOString(),
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        targetCount?: number;
        exam?: { title?: string };
        remedialScheduleId?: string | null;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal membuat sesi susulan/remedial.' });
      } else {
        setToast({
          type: 'ok',
          text: `Sesi susulan/remedial "${json.exam?.title}" berhasil dibuat untuk ${json.targetCount ?? 0} peserta (status DRAFT).`,
        });
        setRemedialExam(null);
        await loadData();
        if (json.remedialScheduleId) {
          setSelectedScheduleId(json.remedialScheduleId);
          setGradeFilter('ALL');
        }
      }
    } catch {
      setToast({ type: 'err', text: 'Gagal terhubung ke server saat membuat sesi susulan/remedial.' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(exam: ExamRow) {
    if (!window.confirm(`Hapus jadwal ujian "${exam.title}" beserta seluruh soal dan nilai di dalamnya?`)) {
      return;
    }
    setBusy(true);
    const res = await fetch(`/api/cbt/exams?id=${encodeURIComponent(exam.id)}`, { method: 'DELETE' });
    setBusy(false);
    if (res.ok) {
      setToast({ type: 'ok', text: 'Jadwal ujian berhasil dihapus.' });
      await loadData();
    } else {
      const j = (await res.json().catch(() => ({}))) as { error?: string };
      setToast({ type: 'err', text: j.error || 'Gagal menghapus jadwal ujian.' });
    }
  }

  const activeScheduleObj = schedules.find((s) => s.id === itemScheduleId) || selectedSchedule;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
            <CalendarRange className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
                Jadwal &amp; Pengaturan Ujian CBT
              </h1>
              {activeYear && (
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold">
                  TA {activeYear.name} · Semester {activeYear.semester}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {selectedSchedule
                ? `Daftar mata pelajaran per tingkat kelas pada "${selectedSchedule.name}".`
                : 'Kelola jadwal ujian induk (Level 1) lalu tambahkan mata pelajaran per tingkat kelas di dalamnya.'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
          {isAdmin && !selectedSchedule && (
            <button
              type="button"
              onClick={openCreateScheduleModal}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs"
            >
              <Plus className="w-4 h-4" />
              Buat Jadwal Ujian Baru
            </button>
          )}
          {isAdmin && selectedSchedule && (
            <button
              type="button"
              onClick={() => openCreateItemModal(selectedSchedule)}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs"
            >
              <Plus className="w-4 h-4" />
              Tambah Mapel ke Jadwal
            </button>
          )}
        </div>
      </div>

      {!isAdmin && !loading && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-xs text-sky-900 flex items-center gap-2">
          <Layers className="w-4 h-4 shrink-0 text-sky-700" />
          <span>
            <strong>Mode Lihat Saja (Guru Mapel):</strong> Pembuatan dan pengaturan jadwal ujian dikelola oleh Admin/Kurikulum. Buka jadwal untuk mengisi <strong>Bank Soal</strong>, melihat <strong>Preview</strong>, <strong>Nilai</strong>, dan <strong>Analisis</strong>.
          </span>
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
          {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* =================================================================== */}
      {/* LEVEL 1 VIEW: Daftar Jadwal Ujian Induk                             */}
      {/* =================================================================== */}
      {!selectedSchedule ? (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={scheduleSearch}
                onChange={(e) => setScheduleSearch(e.target.value)}
                placeholder="Cari nama jadwal ujian atau kategori..."
                className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
              />
            </div>

            {loading ? (
              <div className="py-12 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
              </div>
            ) : filteredSchedules.length === 0 ? (
              <div className="py-12 text-center space-y-2 text-xs text-slate-500">
                <p>Belum ada jadwal ujian induk untuk ditampilkan.</p>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={openCreateScheduleModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-bold"
                  >
                    <Plus className="w-3.5 h-3.5" /> Buat Jadwal Ujian Pertama
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                {filteredSchedules.map((sc) => (
                  <div
                    key={sc.id}
                    className="rounded-2xl border border-slate-200 bg-white hover:border-emerald-300 transition p-4 flex flex-col justify-between gap-3 shadow-2xs"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                          {CBT_EXAM_CATEGORY_LABELS[sc.category]}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-500">
                          TA {sc.academic_year_name} · {sc.semester}
                        </span>
                      </div>
                      <h2 className="text-sm font-extrabold text-slate-900 leading-snug">
                        {sc.name}
                      </h2>
                      <div className="text-[11px] text-slate-600 space-y-1">
                        <p>
                          Pelaksanaan: <strong>{sc.start_date}</strong> s.d. <strong>{sc.end_date}</strong>
                        </p>
                        {sc.exam_period_name && (
                          <p className="text-indigo-700 font-medium">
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
                        }}
                        className="flex-1 min-h-[34px] px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        {isAdmin ? 'Kelola Mapel' : 'Lihat Mapel'}
                      </button>
                      {isAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditScheduleModal(sc)}
                            className="p-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700"
                            title="Edit Jadwal Induk"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteSchedule(sc)}
                            className="p-2 rounded-xl border border-rose-200 hover:bg-rose-50 text-rose-700"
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
            )}
          </div>

          {legacyExams.length > 0 && (
            <div className="bg-white rounded-2xl border border-amber-200 p-4 space-y-2">
              <h3 className="text-xs font-extrabold text-amber-900">
                Ujian Terdahulu Tanpa Jadwal Induk ({legacyExams.length})
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                {legacyExams.map((ex) => (
                  <div
                    key={ex.id}
                    className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">{ex.title}</p>
                      <p className="text-[11px] text-slate-500">{ex.subject_name}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Link
                        href={`/portal/cbt/bank-soal?exam_id=${ex.id}`}
                        className="px-2.5 py-1 rounded-lg border border-indigo-200 text-indigo-700 font-semibold"
                      >
                        Soal
                      </Link>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(ex)}
                          className="p-1.5 rounded-lg border border-rose-200 text-rose-700"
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
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSelectedScheduleId(null)}
                className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Semua Jadwal
              </button>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-extrabold text-slate-900">{selectedSchedule.name}</h2>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                    {CBT_EXAM_CATEGORY_LABELS[selectedSchedule.category]}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  Rentang: <strong>{selectedSchedule.start_date}</strong> s.d.{' '}
                  <strong>{selectedSchedule.end_date}</strong> · TA {selectedSchedule.academic_year_name} (
                  {selectedSchedule.semester})
                  {selectedSchedule.exam_period_name ? ` · ${selectedSchedule.exam_period_name}` : ''}
                </p>
              </div>
            </div>
            {isAdmin && (
              <button
                type="button"
                onClick={() => openEditScheduleModal(selectedSchedule)}
                className="min-h-[34px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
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
                { key: 'ACTIVE', label: 'Aktif / Berlangsung', count: counts.ACTIVE, cls: 'text-emerald-700' },
                { key: 'DRAFT', label: 'Draft / Akan Datang', count: counts.DRAFT, cls: 'text-amber-700' },
                { key: 'CLOSED', label: 'Selesai / Ditutup', count: counts.CLOSED, cls: 'text-slate-500' },
              ] as const
            ).map((card) => (
              <button
                key={card.key}
                type="button"
                onClick={() => setStatusFilter(card.key)}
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

          {/* Search, Grade Filter & Table */}
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="relative flex-1 min-w-[220px] max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari judul, mapel, tingkat, kelas, atau PIN..."
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() => setGradeFilter('ALL')}
                  className={`px-3 py-1.5 rounded-xl font-bold border ${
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
                    onClick={() => setGradeFilter(gl)}
                    className={`px-3 py-1.5 rounded-xl font-bold border ${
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

            <div className="overflow-x-auto rounded-xl border border-slate-200">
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
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-12 text-center">
                        <Loader2 className="w-5 h-5 animate-spin mx-auto text-slate-400" />
                      </td>
                    </tr>
                  ) : filteredScheduleExams.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-12 text-center text-slate-400">
                        Belum ada mata pelajaran pada filter ini.
                      </td>
                    </tr>
                  ) : (
                    filteredScheduleExams.map((ex) => {
                      const qc = ex.quota_completeness;
                      const isPerType = ex.timing_mode === 'PER_TYPE';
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
                              {new Date(ex.start_at).toLocaleString('id-ID', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}{' '}
                              –{' '}
                              {new Date(ex.end_at).toLocaleString('id-ID', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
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
                                  onClick={() => {
                                    void navigator.clipboard.writeText(ex.exam_pin || '');
                                    setCopiedPinId(ex.id);
                                    setTimeout(() => setCopiedPinId(null), 1500);
                                  }}
                                  className="p-1 rounded hover:bg-slate-100 text-slate-500"
                                  title="Salin PIN"
                                >
                                  {copiedPinId === ex.id ? (
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                  ) : (
                                    <Copy className="w-3.5 h-3.5" />
                                  )}
                                </button>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void quickAction(ex.id, 'REGENERATE_PIN')}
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
                              <div className="space-y-0.5">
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
                              </div>
                            ) : (
                              <span className="font-bold tabular-nums text-slate-700">
                                {ex.question_count ?? 0} butir
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                ex.status === 'ACTIVE'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : ex.status === 'DRAFT'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {ex.status}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                            <Link
                              href={`/portal/cbt/bank-soal?exam_id=${ex.id}`}
                              className="inline-flex p-1.5 rounded-lg border border-indigo-200 hover:bg-indigo-50 text-indigo-700"
                              title="Kelola Bank Soal"
                            >
                              <BookOpenCheck className="w-3.5 h-3.5" />
                            </Link>
                            <Link
                              href={`/cbt/preview/${ex.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex p-1.5 rounded-lg border border-emerald-200 hover:bg-emerald-50 text-emerald-700"
                              title="Preview Soal Tampilan Siswa"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </Link>
                            <Link
                              href={`/portal/cbt/monitoring?exam_id=${ex.id}`}
                              className="inline-flex p-1.5 rounded-lg border border-amber-200 hover:bg-amber-50 text-amber-700"
                              title="Live Monitoring"
                            >
                              <Activity className="w-3.5 h-3.5" />
                            </Link>
                            <Link
                              href={`/portal/cbt/nilai?exam_id=${ex.id}`}
                              className="inline-flex p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                              title="Nilai & Koreksi"
                            >
                              <FileSpreadsheet className="w-3.5 h-3.5" />
                            </Link>
                            <Link
                              href={`/portal/cbt/analisis?exam_id=${ex.id}`}
                              className="inline-flex p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                              title="Analisis Butir Soal"
                            >
                              <BarChart3 className="w-3.5 h-3.5" />
                            </Link>
                            {isAdmin && (
                              <>
                                {!ex.parent_exam_id && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => openRemedialModal(ex)}
                                    className="p-1.5 rounded-lg border border-violet-200 hover:bg-violet-50 text-violet-700"
                                    title="Buat Sesi Susulan / Remedial"
                                  >
                                    <UserPlus className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() =>
                                    void quickAction(
                                      ex.id,
                                      'TOGGLE_STATUS',
                                      ex.status === 'ACTIVE' ? 'CLOSED' : 'ACTIVE'
                                    )
                                  }
                                  className={`p-1.5 rounded-lg border ${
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
                                  onClick={() => openEditModal(ex)}
                                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                                  title="Edit Mapel Ujian"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDelete(ex)}
                                  className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700"
                                  title="Hapus Mapel Ujian"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* Modal Level 1: Create / Edit Jadwal Ujian Induk                     */}
      {/* =================================================================== */}
      {schedModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">
                {editingSchedId ? 'Edit Jadwal Ujian Induk' : 'Buat Jadwal Ujian Induk Baru'}
              </h3>
              <button
                type="button"
                onClick={() => setSchedModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSchedule} className="p-5 space-y-3.5 text-xs">
              {activeYear && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 font-semibold">
                  Terikat otomatis ke Tahun Pelajaran <strong>{activeYear.name}</strong> · Semester{' '}
                  <strong>{activeYear.semester}</strong>
                </div>
              )}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Nama Jadwal Ujian <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={schedName}
                  onChange={(e) => setSchedName(e.target.value)}
                  placeholder="Contoh: PAS Ganjil 2026/2027"
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Kategori Ujian
                  </label>
                  <select
                    value={schedCategory}
                    onChange={(e) => setSchedCategory(e.target.value as CbtExamCategory)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    {Object.entries(CBT_EXAM_CATEGORY_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Tautan Periode Resmi (Opsional, DB-1)
                  </label>
                  <select
                    value={schedExamPeriodId}
                    onChange={(e) => setSchedExamPeriodId(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="">Tidak ditautkan (Kuis / Tryout Mandiri)</option>
                    {examPeriods.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Tanggal Mulai Pelaksanaan <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={schedStartDate}
                    onChange={(e) => setSchedStartDate(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Tanggal Selesai Pelaksanaan <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    min={schedStartDate || undefined}
                    value={schedEndDate}
                    onChange={(e) => setSchedEndDate(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSchedModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingSchedId ? 'Simpan Perubahan' : 'Buat Jadwal Induk'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* =================================================================== */}
      {/* Modal Level 2: Create / Edit Mapel per Tingkat Kelas                */}
      {/* =================================================================== */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white z-10">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {editingId ? 'Edit Mapel & Pengaturan Ujian' : 'Tambah Mata Pelajaran ke Jadwal'}
                </h3>
                {activeScheduleObj && (
                  <p className="text-[11px] text-slate-500">
                    Jadwal Induk: <strong>{activeScheduleObj.name}</strong> ({activeScheduleObj.start_date} s.d.{' '}
                    {activeScheduleObj.end_date})
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Mata Pelajaran <span className="text-rose-600">*</span>
                  </label>
                  <select
                    required
                    value={subjectId}
                    onChange={(e) => {
                      const nextSubj = e.target.value;
                      setSubjectId(nextSubj);
                      if (!editingId && !titleManuallyEdited && activeScheduleObj && gradeLevel) {
                        setTitle(buildDefaultTitle(activeScheduleObj.name, nextSubj, gradeLevel));
                      }
                    }}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="">-- Pilih Mapel --</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Tingkat Kelas <span className="text-rose-600">*</span>
                  </label>
                  <select
                    required
                    value={gradeLevel}
                    onChange={(e) =>
                      applyGradeLevelSelection(e.target.value, activeScheduleObj?.name, subjectId)
                    }
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="">-- Pilih Tingkat --</option>
                    {gradeLevels.map((gl) => (
                      <option key={gl} value={gl}>
                        Kelas {gl}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Judul Item Ujian <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setTitleManuallyEdited(true);
                    }}
                    placeholder="Otomatis: [Nama Jadwal] - [Mapel] (Kelas)"
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Status Sesi
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as CbtExamStatus)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="DRAFT">DRAFT (Belum Tampil di Siswa)</option>
                    <option value="ACTIVE">ACTIVE (Wajib Kuota Soal Lengkap)</option>
                    <option value="CLOSED">CLOSED (Ditutup)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    KKM (Otomatis DB Utama)
                  </label>
                  <div className="min-h-[38px] rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] font-semibold text-emerald-800 flex items-center">
                    Ikuti Pengaturan KKM
                  </div>
                </div>
              </div>

              {/* Rombel per Tingkat Kelas */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">
                  Rombel Peserta Tingkat {gradeLevel || '-'} <span className="text-rose-600">*</span> (
                  {selectedClassrooms.length} dipilih — otomatis memilih semua, hapus centang bila ada pengecualian)
                </label>
                <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 max-h-32 overflow-y-auto">
                  {gradeClassrooms.map((c) => {
                    const active = selectedClassrooms.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleClassroom(c.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                          active
                            ? 'bg-emerald-600 text-white'
                            : 'bg-white border border-slate-200 text-slate-600 hover:border-emerald-300'
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Jendela Masuk, Mode Durasi, & PIN */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Jendela Mulai Masuk <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Batas Akhir Masuk <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={endAt}
                    onChange={(e) => setEndAt(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              {/* Mode Pengaturan Waktu Ujian */}
              <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-sky-700" />
                    Pengaturan Durasi Pengerjaan Ujian
                  </span>
                  <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() => setTimingMode('GLOBAL')}
                      className={`px-3 py-1 rounded-lg transition ${
                        timingMode === 'GLOBAL' ? 'bg-slate-900 text-white' : 'text-slate-600'
                      }`}
                    >
                      Durasi Global
                    </button>
                    <button
                      type="button"
                      onClick={() => setTimingMode('PER_TYPE')}
                      className={`px-3 py-1 rounded-lg transition ${
                        timingMode === 'PER_TYPE' ? 'bg-sky-600 text-white' : 'text-slate-600'
                      }`}
                    >
                      Durasi Per Tipe Soal
                    </button>
                  </div>
                </div>
                {timingMode === 'GLOBAL' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Durasi Total (Menit)
                      </label>
                      <input
                        type="number"
                        min={CBT_MIN_DURATION_MINUTES}
                        max={CBT_MAX_DURATION_MINUTES}
                        value={durationMinutes}
                        onChange={(e) => setDurationMinutes(Number(e.target.value))}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Batas Pelanggaran
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={maxViolations}
                        onChange={(e) => setMaxViolations(Number(e.target.value))}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        PIN Sesi (6 Digit)
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={examPin}
                          onChange={(e) => setExamPin(e.target.value)}
                          disabled={!requirePin}
                          placeholder="Otomatis 6 digit"
                          className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono bg-white disabled:bg-slate-100"
                        />
                        <button
                          type="button"
                          disabled={!requirePin}
                          onClick={() => setExamPin(makeRandom6Pin())}
                          className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40"
                          title="Generate Ulang PIN 6 Digit"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Total Durasi Otomatis
                      </label>
                      <div className="min-h-[38px] rounded-xl border border-sky-300 bg-white px-3 py-2 text-xs font-extrabold text-sky-900 flex items-center">
                        {perTypeTotalDuration} menit
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Batas Pelanggaran
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        value={maxViolations}
                        onChange={(e) => setMaxViolations(Number(e.target.value))}
                        className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        PIN Sesi (6 Digit)
                      </label>
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={examPin}
                          onChange={(e) => setExamPin(e.target.value)}
                          disabled={!requirePin}
                          placeholder="Otomatis 6 digit"
                          className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono bg-white disabled:bg-slate-100"
                        />
                        <button
                          type="button"
                          disabled={!requirePin}
                          onClick={() => setExamPin(makeRandom6Pin())}
                          className="min-h-[38px] px-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 disabled:opacity-40"
                          title="Generate Ulang PIN 6 Digit"
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="sm:col-span-3 text-[11px] text-sky-900">
                      Bagian dikerjakan berurutan (PG → PGK → B/S → Jodoh → Isian → Esai) dan terkunci setelah pindah. Siswa boleh lanjut bagian jika sisa waktu kurang dari <strong>1 + 10% × durasi dasar</strong>, dengan sisa waktu ditambahkan ke bagian berikutnya.
                    </p>
                  </div>
                )}
              </div>

              {/* Toggles */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input type="checkbox" checked={requirePin} onChange={(e) => setRequirePin(e.target.checked)} />
                  <span>Wajib PIN Sesi</span>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={shuffleQuestions}
                    onChange={(e) => setShuffleQuestions(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">Acak Urutan Soal</span>
                    <span className="block text-[10px] text-slate-400">
                      Tetap urut per tipe: PG → PGK → B/S → Jodoh → Isian → Esai
                    </span>
                  </span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input type="checkbox" checked={shuffleOptions} onChange={(e) => setShuffleOptions(e.target.checked)} />
                  <span>Acak Opsi PG</span>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={shuffleTrueFalseStatements}
                    onChange={(e) => setShuffleTrueFalseStatements(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>Acak Pernyataan B/S</span>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={shuffleMatchingPairs}
                    onChange={(e) => setShuffleMatchingPairs(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>Acak Pasangan Menjodohkan</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input type="checkbox" checked={detectTabSwitch} onChange={(e) => setDetectTabSwitch(e.target.checked)} />
                  <span>Deteksi Pindah Tab &amp; Fokus</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={requireFullscreen}
                    onChange={(e) => setRequireFullscreen(e.target.checked)}
                  />
                  <span>Wajib Layar Penuh</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={blockCopyPaste}
                    onChange={(e) => setBlockCopyPaste(e.target.checked)}
                  />
                  <span>Blokir Copy/Paste</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input type="checkbox" checked={enablePortraitLock} onChange={(e) => setEnablePortraitLock(e.target.checked)} />
                  <span>Kunci Landscape HP</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input type="checkbox" checked={showResult} onChange={(e) => setShowResult(e.target.checked)} />
                  <span>Tampilkan Hasil Siswa</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showReviewAfterClosed}
                    onChange={(e) => setShowReviewAfterClosed(e.target.checked)}
                  />
                  <span>Pembahasan Pasca-Tutup</span>
                </label>
              </div>

              {/* Aturan Kuota, Bobot, & Durasi Per Tipe */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
                <div>
                  <h4 className="text-xs font-extrabold text-slate-900">
                    Aturan Tipe Soal, Bobot Poin, Kuota Wajib Lengkap {timingMode === 'PER_TYPE' && '& Durasi Per Tipe'}
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Setiap tipe yang diaktifkan wajib memiliki <strong>Maks. Soal &ge; 1</strong> dan harus terpenuhi seluruhnya sebelum ujian dapat diaktifkan.
                  </p>
                </div>
                <div className="space-y-2">
                  {CBT_QUESTION_TYPE_ORDER.map((qt) => {
                    const rule = typeQuotas[qt];
                    return (
                      <div
                        key={qt}
                        className={`rounded-xl border p-2.5 flex flex-col gap-2 transition ${
                          rule.enabled
                            ? 'border-slate-200 bg-white'
                            : 'border-slate-200/70 bg-slate-100/70 opacity-65'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={rule.enabled}
                              onChange={(e) =>
                                updateQuotaRule(qt, {
                                  enabled: e.target.checked,
                                  max: e.target.checked
                                    ? Math.max(1, rule.max || DEFAULT_CBT_TYPE_QUOTAS[qt].max)
                                    : 0,
                                })
                              }
                              className="rounded text-emerald-600"
                            />
                            <span className="text-xs font-bold text-slate-800">
                              {CBT_QUESTION_TYPE_LABELS[qt]}
                            </span>
                            {!rule.enabled && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-bold">
                                Dinonaktifkan
                              </span>
                            )}
                          </label>
                          <div className={`flex flex-wrap items-center gap-2 text-[11px] ${!rule.enabled ? 'pointer-events-none' : ''}`}>
                            {timingMode === 'PER_TYPE' && (
                              <label className="inline-flex items-center gap-1 text-sky-800 font-semibold">
                                <span>Durasi (mnt):</span>
                                <input
                                  type="number"
                                  min={CBT_MIN_DURATION_MINUTES}
                                  max={CBT_MAX_DURATION_MINUTES}
                                  disabled={!rule.enabled}
                                  value={rule.durationMinutes ?? 10}
                                  onChange={(e) =>
                                    updateQuotaRule(qt, {
                                      durationMinutes: Math.max(
                                        CBT_MIN_DURATION_MINUTES,
                                        Number(e.target.value) || CBT_MIN_DURATION_MINUTES
                                      ),
                                    })
                                  }
                                  className="w-16 rounded-lg border border-sky-300 bg-sky-50/50 px-2 py-1 text-xs text-center font-bold text-sky-900"
                                />
                              </label>
                            )}
                            <label className="inline-flex items-center gap-1 text-slate-600">
                              <span>Bobot:</span>
                              <input
                                type="number"
                                min={0.5}
                                max={100}
                                step={0.5}
                                disabled={!rule.enabled}
                                value={rule.defaultWeight}
                                onChange={(e) =>
                                  updateQuotaRule(qt, {
                                    defaultWeight: Math.max(0.5, Number(e.target.value) || 1),
                                  })
                                }
                                className="w-16 rounded-lg border border-emerald-300 bg-emerald-50/40 px-2 py-1 text-xs text-center font-bold text-emerald-900"
                              />
                            </label>
                            <label className="inline-flex items-center gap-1 text-slate-600">
                              <span>Target Soal:</span>
                              <input
                                type="number"
                                min={1}
                                max={200}
                                disabled={!rule.enabled}
                                value={rule.max}
                                onChange={(e) =>
                                  updateQuotaRule(qt, { max: Math.max(1, Number(e.target.value) || 1) })
                                }
                                className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                              />
                            </label>

                            {(qt === 'PG' || qt === 'PG_KOMPLEKS') && (
                              <label className="inline-flex items-center gap-1 text-slate-600">
                                <span>Maks. Opsi:</span>
                                <input
                                  type="number"
                                  min={2}
                                  max={6}
                                  value={rule.optionCount ?? 5}
                                  onChange={(e) =>
                                    updateQuotaRule(qt, {
                                      optionCount: Math.max(2, Math.min(6, Number(e.target.value) || 4)),
                                    })
                                  }
                                  className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                />
                              </label>
                            )}

                            {qt === 'BENAR_SALAH' && (
                              <>
                                <label className="inline-flex items-center gap-1 text-slate-600">
                                  <span>Min. Pernyataan:</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={15}
                                    value={rule.minStatements ?? 2}
                                    onChange={(e) => {
                                      const v = Math.max(1, Math.min(15, Number(e.target.value) || 1));
                                      updateQuotaRule(qt, {
                                        minStatements: v,
                                        maxStatements: Math.max(v, rule.maxStatements ?? 5),
                                      });
                                    }}
                                    className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                  />
                                </label>
                                <label className="inline-flex items-center gap-1 text-slate-600">
                                  <span>Maks. Pernyataan:</span>
                                  <input
                                    type="number"
                                    min={rule.minStatements ?? 1}
                                    max={15}
                                    value={rule.maxStatements ?? 5}
                                    onChange={(e) => {
                                      const v = Math.max(
                                        rule.minStatements ?? 1,
                                        Math.min(15, Number(e.target.value) || 5)
                                      );
                                      updateQuotaRule(qt, { maxStatements: v });
                                    }}
                                    className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                  />
                                </label>
                              </>
                            )}

                            {qt === 'MENJODOHKAN' && (
                              <>
                                <label className="inline-flex items-center gap-1 text-slate-600">
                                  <span>Min. Pasangan:</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={15}
                                    value={rule.minPairs ?? 2}
                                    onChange={(e) => {
                                      const v = Math.max(1, Math.min(15, Number(e.target.value) || 2));
                                      updateQuotaRule(qt, {
                                        minPairs: v,
                                        maxPairs: Math.max(v, rule.maxPairs ?? 6),
                                      });
                                    }}
                                    className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                  />
                                </label>
                                <label className="inline-flex items-center gap-1 text-slate-600">
                                  <span>Maks. Pasangan:</span>
                                  <input
                                    type="number"
                                    min={rule.minPairs ?? 1}
                                    max={15}
                                    value={rule.maxPairs ?? 6}
                                    onChange={(e) => {
                                      const v = Math.max(
                                        rule.minPairs ?? 1,
                                        Math.min(15, Number(e.target.value) || 6)
                                      );
                                      updateQuotaRule(qt, { maxPairs: v });
                                    }}
                                    className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                  />
                                </label>
                                <label className="inline-flex items-center gap-1 text-slate-600">
                                  <span>Min. Pengecoh:</span>
                                  <input
                                    type="number"
                                    min={0}
                                    max={10}
                                    value={rule.minDistractors ?? 0}
                                    onChange={(e) =>
                                      updateQuotaRule(qt, {
                                        minDistractors: Math.max(0, Math.min(10, Number(e.target.value) || 0)),
                                      })
                                    }
                                    className="w-14 rounded-lg border border-slate-300 px-2 py-1 text-xs text-center font-semibold"
                                  />
                                </label>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {editingId ? 'Simpan Perubahan' : 'Tambahkan ke Jadwal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Buat Sesi Susulan / Remedial */}
      {remedialExam && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Buat Sesi Susulan / Remedial</h3>
                <p className="text-[11px] text-slate-500 truncate">{remedialExam.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setRemedialExam(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3.5 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Sistem akan mengelompokkan ke Jadwal Induk turunan berlabel Susulan/Remedial serta menyalin soal dan pengaturan durasi ujian ini.
              </p>
              <div className="space-y-2">
                {(
                  [
                    {
                      val: 'BOTH',
                      title: 'Susulan + Remedial (Gabungan)',
                      desc: 'Siswa yang belum ikut ujian DAN siswa dengan nilai akhir di bawah KKM.',
                    },
                    {
                      val: 'SUSULAN',
                      title: 'Khusus Ujian Susulan',
                      desc: 'Hanya siswa aktif di rombel peserta yang belum mengumpulkan ujian.',
                    },
                    {
                      val: 'REMEDIAL',
                      title: 'Khusus Remedial Nilai < KKM',
                      desc: 'Hanya siswa yang sudah mengerjakan tetapi nilai akhirnya di bawah KKM.',
                    },
                  ] as const
                ).map((opt) => (
                  <label
                    key={opt.val}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer transition ${
                      remedialMode === opt.val
                        ? 'border-violet-500 bg-violet-50/50'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="radio"
                      name="remedialMode"
                      checked={remedialMode === opt.val}
                      onChange={() => setRemedialMode(opt.val)}
                      className="mt-0.5"
                    />
                    <span>
                      <span className="font-bold text-slate-900 block">{opt.title}</span>
                      <span className="text-[11px] text-slate-500">{opt.desc}</span>
                    </span>
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Mulai Susulan <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    required
                    min={selectedSchedule ? `${selectedSchedule.end_date}T00:00` : undefined}
                    value={remedialStartAt}
                    onChange={(e) => setRemedialStartAt(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Batas Akhir Masuk <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    required
                    min={remedialStartAt || (selectedSchedule ? `${selectedSchedule.end_date}T00:00` : undefined)}
                    value={remedialEndAt}
                    onChange={(e) => setRemedialEndAt(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                {selectedSchedule && (
                  <p className="sm:col-span-2 text-[10px] text-slate-500">
                    Tanggal mulai susulan tidak boleh sebelum hari terakhir jadwal induk asal ({selectedSchedule.end_date}).
                  </p>
                )}
              </div>
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRemedialExam(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleCreateRemedial()}
                  className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-700 text-white font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Buat Sesi Susulan/Remedial
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
