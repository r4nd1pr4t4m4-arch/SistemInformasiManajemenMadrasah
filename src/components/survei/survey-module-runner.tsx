'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Circle,
  ListChecks,
  Loader2,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type {
  SurveyModuleCode,
  SurveyQuestionItem,
} from '@/lib/domain/survei';

export interface SurveyTaskDescriptor {
  key: string; // `${moduleCode}::${targetKey}`
  moduleCode: SurveyModuleCode;
  targetKey: string;
  title: string;
  subtitle?: string;
  badge?: string;
  questions: SurveyQuestionItem[];
}

interface SurveyDraftModuleSummary {
  taskKey: string;
  title: string;
  answeredCount: number;
  totalCount: number;
}

export interface SurveyDraftState {
  activeTaskKey: string | null;
  activeTaskTitle: string | null;
  activeAnsweredCount: number;
  activeTotalCount: number;
  draftModules: SurveyDraftModuleSummary[];
  totalDraftAnswers: number;
  isSubmitting: boolean;
}

interface SurveyModuleRunnerProps {
  periodTitle: string;
  periodSubtitle: string;
  respondentLabel: string;
  tasks: SurveyTaskDescriptor[];
  completedKeys: string[];
  totalRequiredItems: number;
  startTokens: Record<string, string>;
  completedAction?: {
    href: string;
    label: string;
  };
  onDraftStateChange?: (state: SurveyDraftState) => void;
  onSubmitTask: (payload: {
    moduleCode: SurveyModuleCode;
    targetKey: string;
    qcStartToken: string | null;
    answers: Record<string, number | string>;
  }) => Promise<{
    ok: boolean;
    error?: string;
    fieldErrors?: Record<string, string>;
  }>;
}

const LIKERT_OPTIONS: ReadonlyArray<{
  value: 1 | 2 | 3 | 4;
  short: string;
  label: string;
}> = [
  { value: 1, short: '1', label: 'Sangat Tidak Setuju' },
  { value: 2, short: '2', label: 'Tidak Setuju' },
  { value: 3, short: '3', label: 'Setuju' },
  { value: 4, short: '4', label: 'Sangat Setuju' },
];

const MAX_TEXT_CHARS = 2000;

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

function validateTextClient(
  text: string,
  minChars: number,
  isRequired: boolean
): string | null {
  const trimmed = text.trim();
  if (isRequired && trimmed.length === 0) {
    return 'Isian teks ini wajib diisi.';
  }
  if (trimmed.length === 0) return null;

  if (trimmed.length > MAX_TEXT_CHARS) {
    return `Maksimal ${MAX_TEXT_CHARS} karakter (saat ini ${trimmed.length} karakter).`;
  }
  if (minChars > 0 && trimmed.length < minChars) {
    return `Minimal ${minChars} karakter (saat ini ${trimmed.length} karakter).`;
  }
  if (/(.)\1{3,}/.test(trimmed.toLowerCase())) {
    return 'Hindari pengulangan karakter yang sama secara berulang-ulang.';
  }
  const words = trimmed.split(/\s+/).filter(Boolean);
  const uniqueLetters = new Set(
    trimmed.toLowerCase().match(/[a-z\u00C0-\u024F]/g) ?? []
  ).size;
  if (words.length < 3 || uniqueLetters < 6) {
    return 'Mohon tuliskan masukan minimal 3 kata yang jelas dan bermakna.';
  }
  return null;
}

function scrollToQuestion(code: string) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(`survey-q-${code}`);
  if (el) {
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function scrollNearestScrollContainerToTop(anchorEl: HTMLElement | null) {
  if (typeof window === 'undefined') return;
  let parent = anchorEl?.parentElement ?? null;
  while (parent) {
    const style = window.getComputedStyle(parent);
    if (
      (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
      parent.scrollHeight > parent.clientHeight
    ) {
      parent.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    parent = parent.parentElement;
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function SurveyModuleRunner({
  periodTitle,
  periodSubtitle,
  respondentLabel,
  tasks,
  completedKeys,
  totalRequiredItems,
  startTokens,
  completedAction,
  onDraftStateChange,
  onSubmitTask,
}: SurveyModuleRunnerProps) {
  const completedSet = useMemo(() => new Set(completedKeys), [completedKeys]);
  const completedTasksCount = useMemo(
    () => tasks.filter((t) => completedSet.has(t.key)).length,
    [tasks, completedSet]
  );
  const displayedCompletedCount =
    totalRequiredItems > 0
      ? Math.min(completedSet.size, totalRequiredItems)
      : completedTasksCount;
  const isAllDone =
    totalRequiredItems > 0 && completedSet.size >= totalRequiredItems;

  const firstPendingKey = useMemo(() => {
    const pending = tasks.find((t) => !completedSet.has(t.key));
    return pending?.key ?? tasks[0]?.key ?? '';
  }, [tasks, completedSet]);

  const [selectedTaskKey, setSelectedTaskKey] =
    useState<string>(firstPendingKey);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [justSavedTitle, setJustSavedTitle] = useState<string | null>(null);
  const [taskSearch, setTaskSearch] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState<
    'ALL' | 'PENDING' | 'DONE'
  >('ALL');

  const activeTask =
    tasks.find((t) => t.key === selectedTaskKey) ??
    tasks.find((t) => !completedSet.has(t.key)) ??
    tasks[0] ??
    null;

  const nextPendingTask = useMemo(() => {
    if (!activeTask) return null;
    const currentIdx = tasks.findIndex((t) => t.key === activeTask.key);
    const orderedCandidates =
      currentIdx >= 0
        ? [...tasks.slice(currentIdx + 1), ...tasks.slice(0, currentIdx)]
        : tasks;
    return (
      orderedCandidates.find(
        (t) => t.key !== activeTask.key && !completedSet.has(t.key)
      ) ?? null
    );
  }, [activeTask, tasks, completedSet]);

  const [answersByTask, setAnswersByTask] = useState<
    Record<string, Record<string, number | string>>
  >({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);

  const submittingRef = useRef(false);
  const formContainerRef = useRef<HTMLDivElement | null>(null);
  const confirmModalRef = useRef<HTMLDivElement | null>(null);
  const confirmBackdropDownRef = useRef(false);

  useFocusTrap(confirmModalRef, confirmSubmitOpen);

  useEffect(() => {
    if (!confirmSubmitOpen && !mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmSubmitOpen) {
        if (!submittingRef.current) {
          e.preventDefault();
          e.stopPropagation();
          setConfirmSubmitOpen(false);
        }
        return;
      }
      if (mobileNavOpen) {
        e.preventDefault();
        e.stopPropagation();
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmSubmitOpen, mobileNavOpen]);

  const currentAnswers = useMemo(
    () => (activeTask ? answersByTask[activeTask.key] ?? {} : {}),
    [activeTask, answersByTask]
  );

  const isCurrentCompleted = activeTask
    ? completedSet.has(activeTask.key)
    : false;

  // Hitung progres butir dalam bagian aktif
  const { answeredCount, totalQuestionsCount } = useMemo(() => {
    if (!activeTask) return { answeredCount: 0, totalQuestionsCount: 0 };
    let answered = 0;
    for (const q of activeTask.questions) {
      const val = currentAnswers[q.code];
      if (q.question_type === 'LIKERT_4') {
        if (typeof val === 'number' && val >= 1 && val <= 4) answered += 1;
      } else if (
        typeof val === 'string' &&
        val.trim().length > 0 &&
        validateTextClient(val, q.min_chars, q.is_required) === null
      ) {
        answered += 1;
      }
    }
    return {
      answeredCount: answered,
      totalQuestionsCount: activeTask.questions.length,
    };
  }, [activeTask, currentAnswers]);

  const draftState = useMemo<SurveyDraftState>(() => {
    const draftModules: SurveyDraftModuleSummary[] = [];
    let totalDraftAnswers = 0;

    for (const task of tasks) {
      if (completedSet.has(task.key)) continue;
      const draftAnswers = answersByTask[task.key];
      if (!draftAnswers) continue;
      let count = 0;
      for (const q of task.questions) {
        const val = draftAnswers[q.code];
        if (q.question_type === 'LIKERT_4') {
          if (typeof val === 'number' && val >= 1 && val <= 4) count += 1;
        } else if (typeof val === 'string' && val.trim().length > 0) {
          count += 1;
        }
      }
      if (count > 0) {
        draftModules.push({
          taskKey: task.key,
          title: task.title,
          answeredCount: count,
          totalCount: task.questions.length,
        });
        totalDraftAnswers += count;
      }
    }

    const activeDraft =
      activeTask && !isCurrentCompleted
        ? draftModules.find((m) => m.taskKey === activeTask.key)
        : undefined;

    return {
      activeTaskKey: activeTask?.key ?? null,
      activeTaskTitle: activeTask?.title ?? null,
      activeAnsweredCount: activeDraft?.answeredCount ?? 0,
      activeTotalCount: activeTask?.questions.length ?? 0,
      draftModules,
      totalDraftAnswers,
      isSubmitting: submitting,
    };
  }, [tasks, completedSet, answersByTask, activeTask, isCurrentCompleted, submitting]);

  useEffect(() => {
    onDraftStateChange?.(draftState);
  }, [draftState, onDraftStateChange]);

  // Kelompokkan pertanyaan per dimensi berurutan dengan key unik per grup
  // (penting karena butir QC Attention Check & Reverse-Coded disisipkan di tengah dimensi)
  const groupedQuestions = useMemo(() => {
    if (!activeTask) return [];
    const groups: Array<{
      id: string;
      dimension: string;
      items: SurveyQuestionItem[];
    }> = [];
    for (const q of activeTask.questions) {
      const last = groups[groups.length - 1];
      if (last && last.dimension === q.dimension) {
        last.items.push(q);
      } else {
        groups.push({
          id: `${activeTask.key}::${groups.length}::${q.dimension}`,
          dimension: q.dimension,
          items: [q],
        });
      }
    }
    return groups;
  }, [activeTask]);

  function scrollFormIntoViewIfNeeded() {
    if (typeof window === 'undefined') return;
    const container = formContainerRef.current;
    if (!container) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const rect = container.getBoundingClientRect();
    if (rect.top < 0 || rect.top > window.innerHeight * 0.45) {
      container.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function selectTask(taskKey: string) {
    if (submittingRef.current) return;
    const isChangingTask = taskKey !== activeTask?.key;
    setSelectedTaskKey(taskKey);
    setFieldErrors({});
    setSubmitError(null);
    setConfirmSubmitOpen(false);
    setMobileNavOpen(false);
    if (isChangingTask) {
      requestAnimationFrame(() => {
        scrollFormIntoViewIfNeeded();
      });
    }
  }

  function setAnswer(taskKey: string, code: string, value: number | string) {
    if (!taskKey || submittingRef.current) return;
    setAnswersByTask((prev) => ({
      ...prev,
      [taskKey]: {
        ...(prev[taskKey] ?? {}),
        [code]: value,
      },
    }));
    if (fieldErrors[code]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[code];
        return next;
      });
    }
    if (submitError) {
      setSubmitError(null);
    }
  }

  function handleRequestSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (
      !activeTask ||
      isCurrentCompleted ||
      submittingRef.current ||
      activeTask.questions.length === 0
    ) {
      return;
    }

    // Validasi client-side: kelengkapan skala + Lapis 4 teks aktif (TIDAK memblokir straight-lining/speeding!)
    const localErrors: Record<string, string> = {};
    for (const q of activeTask.questions) {
      const val = currentAnswers[q.code];
      if (q.question_type === 'LIKERT_4') {
        if (q.is_required && (typeof val !== 'number' || val < 1 || val > 4)) {
          localErrors[q.code] = 'Pilih salah satu skala (1–4).';
        }
      } else {
        const textErr = validateTextClient(
          typeof val === 'string' ? val : '',
          q.min_chars,
          q.is_required
        );
        if (textErr) localErrors[q.code] = textErr;
      }
    }

    const errorCodes = Object.keys(localErrors);
    if (errorCodes.length > 0) {
      setFieldErrors(localErrors);
      setSubmitError(
        `Masih ada ${errorCodes.length} butir yang perlu dilengkapi atau diperbaiki. Silakan periksa bagian bertanda merah.`
      );
      scrollToQuestion(errorCodes[0]);
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setConfirmSubmitOpen(true);
  }

  async function executeConfirmedSubmit() {
    if (!activeTask || isCurrentCompleted || submittingRef.current) return;

    const targetTask = activeTask;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    setFieldErrors({});
    setJustSavedTitle(null);

    try {
      const result = await onSubmitTask({
        moduleCode: targetTask.moduleCode,
        targetKey: targetTask.targetKey,
        qcStartToken: startTokens[targetTask.key] ?? null,
        answers: currentAnswers,
      });

      if (!result.ok) {
        setConfirmSubmitOpen(false);
        if (result.fieldErrors) {
          setFieldErrors(result.fieldErrors);
          const firstServerErr = Object.keys(result.fieldErrors)[0];
          if (firstServerErr) scrollToQuestion(firstServerErr);
        }
        setSubmitError(result.error || 'Gagal menyimpan jawaban.');
        return;
      }

      setConfirmSubmitOpen(false);
      setJustSavedTitle(targetTask.title);
      setAnswersByTask((prev) => {
        if (!(targetTask.key in prev)) return prev;
        const next = { ...prev };
        delete next[targetTask.key];
        return next;
      });

      // Pindah otomatis ke item berikutnya yang belum selesai (urut ke depan, lalu wrap)
      const currentIdx = tasks.findIndex((t) => t.key === targetTask.key);
      const orderedCandidates =
        currentIdx >= 0
          ? [...tasks.slice(currentIdx + 1), ...tasks.slice(0, currentIdx)]
          : tasks;
      const nextPending = orderedCandidates.find(
        (t) => t.key !== targetTask.key && !completedSet.has(t.key)
      );
      if (nextPending) {
        setSelectedTaskKey(nextPending.key);
        setMobileNavOpen(false);
        scrollNearestScrollContainerToTop(formContainerRef.current);
      }
    } catch (err) {
      setConfirmSubmitOpen(false);
      setSubmitError(
        (err as Error)?.message ||
          'Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.'
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const progressPct =
    totalRequiredItems > 0
      ? Math.min(
          100,
          Math.round((displayedCompletedCount / totalRequiredItems) * 100)
        )
      : 0;

  const moduleProgressPct =
    totalQuestionsCount > 0
      ? Math.min(100, Math.round((answeredCount / totalQuestionsCount) * 100))
      : 0;

  const errorCount = Object.keys(fieldErrors).length;
  const showTaskControls = tasks.length >= 8;

  const filteredTasks = useMemo(() => {
    if (!showTaskControls) {
      return tasks.map((task, idx) => ({ task, originalIndex: idx }));
    }
    const q = taskSearch.trim().toLowerCase();
    return tasks
      .map((task, idx) => ({ task, originalIndex: idx }))
      .filter(({ task }) => {
        const done = completedSet.has(task.key);
        if (taskStatusFilter === 'PENDING' && done) return false;
        if (taskStatusFilter === 'DONE' && !done) return false;
        if (!q) return true;
        return (
          task.title.toLowerCase().includes(q) ||
          (task.subtitle?.toLowerCase().includes(q) ?? false) ||
          (task.badge?.toLowerCase().includes(q) ?? false)
        );
      });
  }, [tasks, showTaskControls, taskSearch, taskStatusFilter, completedSet]);

  function renderTaskList(isMobile = false) {
    return (
      <div className="space-y-2.5">
        {showTaskControls && (
          <div className={isMobile ? 'space-y-2 pt-2' : 'space-y-2'}>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                aria-label="Cari bagian survei"
                value={taskSearch}
                onChange={(e) => setTaskSearch(e.target.value)}
                placeholder="Cari bagian, mapel, atau nama rekan..."
                className="w-full min-h-[42px] sm:min-h-[38px] rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-8 pr-3 text-sm sm:text-xs text-slate-800 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 text-[11px] font-semibold">
              {(
                [
                  { id: 'ALL', label: `Semua (${tasks.length})` },
                  {
                    id: 'PENDING',
                    label: `Belum (${Math.max(0, tasks.length - completedTasksCount)})`,
                  },
                  { id: 'DONE', label: `Selesai (${completedTasksCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={taskStatusFilter === tab.id}
                  onClick={() => setTaskStatusFilter(tab.id)}
                  className={`min-h-[38px] sm:min-h-[34px] min-w-0 truncate rounded-lg px-1.5 sm:px-2 py-1.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                    taskStatusFilter === tab.id
                      ? 'bg-white text-emerald-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div
          className={
            isMobile
              ? 'space-y-1.5 pt-1 max-h-[55dvh] overflow-y-auto pr-0.5'
              : 'space-y-1.5 max-h-[calc(100dvh-14rem)] overflow-y-auto pr-1'
          }
        >
          {filteredTasks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 text-center text-xs text-slate-500">
              Tidak ada bagian yang cocok dengan filter saat ini.
            </div>
          ) : (
            filteredTasks.map(({ task, originalIndex }) => {
              const done = completedSet.has(task.key);
              const selected = activeTask?.key === task.key;
              const draftAnswers = answersByTask[task.key];
              const draftCount = draftAnswers
                ? Object.values(draftAnswers).filter((v) =>
                    typeof v === 'number'
                      ? v >= 1 && v <= 4
                      : typeof v === 'string' && v.trim().length > 0
                  ).length
                : 0;

              return (
                <button
                  key={task.key}
                  type="button"
                  onClick={() => selectTask(task.key)}
                  aria-current={selected ? 'step' : undefined}
                  className={`flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left transition ${
                    selected
                      ? 'border-emerald-600 bg-emerald-50/80 ring-1 ring-emerald-500/30 shadow-xs'
                      : done
                        ? 'border-slate-200/80 bg-slate-50/80 text-slate-600 hover:bg-slate-100/80'
                        : 'border-slate-200 bg-white hover:border-emerald-300 hover:bg-emerald-50/30'
                  }`}
                >
                  <div className="flex min-w-0 items-start gap-2.5">
                    {done ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <Circle
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          selected ? 'text-emerald-600' : 'text-slate-300'
                        }`}
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-slate-400">
                          {originalIndex + 1}.
                        </span>
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {task.title}
                        </p>
                      </div>
                      {task.subtitle && (
                        <p className="truncate text-xs text-slate-500">
                          {task.subtitle}
                        </p>
                      )}
                      {!done && draftCount > 0 && (
                        <p className="mt-0.5 text-[11px] font-medium text-emerald-700">
                          Draf: {draftCount}/{task.questions.length} butir
                        </p>
                      )}
                    </div>
                  </div>
                  <ChevronRight
                    className={`h-4 w-4 shrink-0 ${
                      selected ? 'text-emerald-600' : 'text-slate-400'
                    }`}
                  />
                </button>
              );
            })
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 max-w-full overflow-x-clip space-y-5">
      {/* Header Progres & Privasi */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
              {periodSubtitle}
            </p>
            <h1 className="mt-0.5 text-lg font-bold text-slate-900 break-words">
              {periodTitle}
            </h1>
            <p className="mt-1 text-xs text-slate-600 break-words">
              {respondentLabel}
            </p>
          </div>
          <div className="flex max-w-full flex-wrap shrink-0 items-center gap-2">
            {isAllDone ? (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3.5 py-1.5 text-xs font-bold text-emerald-800">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                STATUS: TUNTAS ({displayedCompletedCount}/{totalRequiredItems})
              </span>
            ) : (
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3.5 py-1.5 text-xs font-bold text-amber-800 tabular-nums">
                PROGRES: {displayedCompletedCount}/{totalRequiredItems} Bagian (
                {progressPct}%)
              </span>
            )}
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-1">
          <div
            className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progres pengisian survei evaluasi"
          >
            <div
              className="h-full rounded-full bg-emerald-600 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900 leading-relaxed">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
          <span className="min-w-0 break-words">
            <strong>Jaminan Anonimitas:</strong> Seluruh jawaban Anda disimpan
            secara anonim terpisah dari identitas akun. Sistem hanya mencatat
            status <em>Tuntas</em> untuk keperluan administrasi.
          </span>
        </div>
      </div>

      {/* Notifikasi Bagian Baru Saja Tersimpan */}
      {justSavedTitle && !isAllDone && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs sm:text-sm text-emerald-900"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            <span className="break-words">
              Bagian <strong>{justSavedTitle}</strong> berhasil disimpan secara
              anonim. Silakan lanjutkan bagian berikutnya.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setJustSavedTitle(null)}
            aria-label="Tutup notifikasi"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center shrink-0 rounded-lg text-emerald-700 hover:bg-emerald-100 -mr-1"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Banner Tuntas */}
      {isAllDone && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-900">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3 min-w-0">
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-600" />
              <div className="min-w-0">
                <h2 className="text-base font-bold">
                  Terima Kasih! Seluruh Survei Evaluasi Telah Tuntas
                </h2>
                <p className="mt-1 text-sm text-emerald-800 leading-relaxed">
                  Status Anda sudah tercatat <strong>TUNTAS</strong>. Masukan
                  objektif Anda sangat berarti untuk peningkatan mutu
                  madrasah/sekolah pada semester berikutnya.
                </p>
              </div>
            </div>
            {completedAction && (
              <Link
                href={completedAction.href}
                className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 transition"
              >
                {completedAction.label}
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>
        </div>
      )}

      {/* Mobile Collapsible Task Switcher (< lg) — bebas nested scroll trap */}
      <div className="lg:hidden rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <button
          type="button"
          onClick={() => setMobileNavOpen((prev) => !prev)}
          aria-expanded={mobileNavOpen}
          className="flex min-h-[44px] w-full items-center justify-between gap-3 text-left"
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <ListChecks className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Daftar Bagian ({completedTasksCount}/{tasks.length})
              </p>
              <p className="truncate text-sm font-semibold text-slate-900">
                {activeTask?.title ?? 'Pilih bagian survei'}
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700">
            {mobileNavOpen ? 'Tutup' : 'Ganti'}
            {mobileNavOpen ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </span>
        </button>

        {mobileNavOpen && (
          <div className="mt-2 border-t border-slate-100">
            {renderTaskList(true)}
          </div>
        )}
      </div>

      {/* Layout 2 Kolom: Sidebar Desktop (Kiri) + Form Aktif (Kanan) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
        {/* Sidebar Daftar Bagian (Desktop Sticky) */}
        <aside className="hidden lg:block lg:col-span-4 lg:sticky lg:top-4 space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Daftar Bagian Survei
            </p>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
              {completedTasksCount}/{tasks.length} selesai
            </span>
          </div>
          {renderTaskList(false)}
        </aside>

        {/* Form Bagian Aktif */}
        <div
          ref={formContainerRef}
          className="lg:col-span-8 min-w-0 scroll-mt-4"
        >
          {activeTask ? (
            <form
              key={activeTask.key}
              onSubmit={handleRequestSubmit}
              noValidate
              className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm space-y-6"
            >
              <div className="border-b border-slate-100 pb-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {activeTask.badge && (
                    <span className="inline-block rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                      {activeTask.badge}
                    </span>
                  )}
                  {!isCurrentCompleted && totalQuestionsCount > 0 && (
                    <span className="text-xs font-semibold text-slate-500">
                      Terjawab {answeredCount}/{totalQuestionsCount} butir
                    </span>
                  )}
                </div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900 break-words">
                  {activeTask.title}
                </h2>
                {activeTask.subtitle && (
                  <p className="text-sm text-slate-600 break-words">
                    {activeTask.subtitle}
                  </p>
                )}
                {!isCurrentCompleted && totalQuestionsCount > 0 && (
                  <div className="pt-1">
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${moduleProgressPct}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {isCurrentCompleted ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-6 text-center space-y-3">
                  <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-600" />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-emerald-900">
                      Bagian ini sudah selesai dan tersimpan secara anonim.
                    </p>
                    <p className="text-xs text-emerald-700">
                      {nextPendingTask
                        ? 'Masih ada bagian survei lain yang belum diisi.'
                        : 'Seluruh bagian survei pada periode ini sudah selesai.'}
                    </p>
                  </div>
                  {nextPendingTask && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => selectTask(nextPendingTask.key)}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 transition"
                      >
                        Lanjut: {nextPendingTask.title}
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              ) : activeTask.questions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center space-y-2">
                  <p className="text-sm font-semibold text-slate-700">
                    Butir pertanyaan untuk bagian ini belum tersedia.
                  </p>
                  <p className="text-xs text-slate-500">
                    Silakan hubungi Operator/TU atau pilih bagian survei lainnya.
                  </p>
                </div>
              ) : (
                <>
                  {/* Panduan Skala (hanya tampil jika modul memiliki butir Likert 1-4) */}
                  {activeTask.questions.some((q) => q.question_type === 'LIKERT_4') && (
                    <div className="grid grid-cols-2 gap-2 rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs text-slate-600 sm:grid-cols-4">
                      <div>
                        <strong className="text-slate-900">1</strong> = Sangat
                        Tidak Setuju
                      </div>
                      <div>
                        <strong className="text-slate-900">2</strong> = Tidak
                        Setuju
                      </div>
                      <div>
                        <strong className="text-slate-900">3</strong> = Setuju
                      </div>
                      <div>
                        <strong className="text-slate-900">4</strong> = Sangat
                        Setuju
                      </div>
                    </div>
                  )}

                  {submitError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="min-w-0 break-words">{submitError}</span>
                    </div>
                  )}

                  {/* Daftar Pertanyaan Terkelompok per Dimensi */}
                  <div className="space-y-6">
                    {groupedQuestions.map((group) => (
                      <div key={group.id} className="space-y-3">
                        <h3 className="text-xs font-bold uppercase tracking-wide text-emerald-800 border-b border-emerald-100 pb-1.5">
                          {group.dimension}
                        </h3>

                        <div className="space-y-4">
                          {group.items.map((q) => {
                            const val = currentAnswers[q.code];
                            const err = fieldErrors[q.code];
                            const textStr = typeof val === 'string' ? val : '';
                            const trimmedLen = textStr.trim().length;
                            const wordsCount = countWords(textStr);
                            const requiredMinChars = q.min_chars > 0 ? q.min_chars : 0;
                            const isLikertAnswered =
                              q.question_type === 'LIKERT_4' &&
                              typeof val === 'number' &&
                              val >= 1 &&
                              val <= 4;
                            const textValidationErr =
                              q.question_type === 'TEXT' && trimmedLen > 0
                                ? validateTextClient(
                                    textStr,
                                    q.min_chars,
                                    q.is_required
                                  )
                                : null;
                            const textMeetsBasic =
                              trimmedLen > 0 && textValidationErr === null;
                            const isQuestionAnswered =
                              q.question_type === 'LIKERT_4'
                                ? isLikertAnswered
                                : textMeetsBasic;

                            return (
                              <div
                                key={`${activeTask.key}::${q.code}`}
                                id={`survey-q-${q.code}`}
                                data-answered={isQuestionAnswered ? 'true' : 'false'}
                                className={`scroll-mt-24 rounded-xl border p-3.5 sm:p-4 transition ${
                                  err
                                    ? 'border-rose-300 bg-rose-50/40 ring-1 ring-rose-200'
                                    : isQuestionAnswered
                                      ? 'border-emerald-200/90 bg-emerald-50/15'
                                      : 'border-slate-200 bg-white'
                                }`}
                              >
                                <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-2">
                                  <p className="min-w-0 flex-1 text-sm font-medium text-slate-900 leading-relaxed break-words">
                                    <span className="mr-2 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-600">
                                      {q.code}
                                    </span>
                                    {q.prompt}
                                    {q.is_required && (
                                      <span
                                        className="ml-1 text-rose-600"
                                        aria-hidden="true"
                                      >
                                        *
                                      </span>
                                    )}
                                  </p>
                                  <span
                                    className={`mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                      err
                                        ? 'bg-rose-100 text-rose-700'
                                        : isQuestionAnswered
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : q.question_type === 'TEXT' &&
                                              trimmedLen > 0
                                            ? 'bg-amber-100 text-amber-800'
                                            : 'bg-slate-100 text-slate-500'
                                    }`}
                                  >
                                    {isQuestionAnswered && !err && (
                                      <Check className="h-3 w-3 shrink-0" />
                                    )}
                                    {err
                                      ? trimmedLen > 0
                                        ? 'Perlu diperbaiki'
                                        : 'Perlu diisi'
                                      : isLikertAnswered
                                        ? `Terjawab (${val})`
                                        : isQuestionAnswered
                                          ? 'Terjawab'
                                          : q.question_type === 'TEXT' &&
                                              trimmedLen > 0
                                            ? 'Belum lengkap'
                                            : 'Belum dijawab'}
                                  </span>
                                </div>

                                {q.question_type === 'LIKERT_4' ? (
                                  <div
                                    role="radiogroup"
                                    aria-label={q.prompt}
                                    className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
                                  >
                                    {LIKERT_OPTIONS.map((opt) => {
                                      const active =
                                        typeof val === 'number' &&
                                        val === opt.value;
                                      const isTabStop =
                                        active ||
                                        (!isLikertAnswered && opt.value === 1);
                                      return (
                                        <button
                                          key={opt.value}
                                          type="button"
                                          role="radio"
                                          tabIndex={isTabStop ? 0 : -1}
                                          aria-checked={active}
                                          data-selected={
                                            active ? 'true' : 'false'
                                          }
                                          data-likert-value={opt.value}
                                          disabled={submitting}
                                          onClick={() =>
                                            setAnswer(
                                              activeTask.key,
                                              q.code,
                                              opt.value
                                            )
                                          }
                                          onKeyDown={(e) => {
                                            let targetVal: number | null = null;
                                            if (
                                              e.key === 'ArrowRight' ||
                                              e.key === 'ArrowDown'
                                            ) {
                                              e.preventDefault();
                                              targetVal =
                                                opt.value < 4
                                                  ? opt.value + 1
                                                  : 1;
                                            } else if (
                                              e.key === 'ArrowLeft' ||
                                              e.key === 'ArrowUp'
                                            ) {
                                              e.preventDefault();
                                              targetVal =
                                                opt.value > 1
                                                  ? opt.value - 1
                                                  : 4;
                                            }
                                            if (targetVal !== null) {
                                              setAnswer(
                                                activeTask.key,
                                                q.code,
                                                targetVal
                                              );
                                              e.currentTarget.parentElement
                                                ?.querySelector<HTMLButtonElement>(
                                                  `button[data-likert-value="${targetVal}"]`
                                                )
                                                ?.focus();
                                            }
                                          }}
                                          className={`relative flex min-h-[60px] flex-col items-center justify-center rounded-xl border px-2.5 py-2.5 text-center transition disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                                            active
                                              ? 'border-2 border-emerald-700 bg-emerald-600 text-white shadow-sm ring-2 ring-emerald-500/25'
                                              : 'border-slate-200 bg-slate-50/70 text-slate-700 hover:border-emerald-400 hover:bg-emerald-50/50'
                                          }`}
                                        >
                                          <span
                                            aria-hidden="true"
                                            className={`absolute right-2 top-2 flex h-4 w-4 items-center justify-center rounded-full border transition ${
                                              active
                                                ? 'border-white bg-white text-emerald-700'
                                                : 'border-slate-300 bg-white text-transparent'
                                            }`}
                                          >
                                            <Check
                                              className="h-2.5 w-2.5"
                                              strokeWidth={3}
                                            />
                                          </span>
                                          <span className="text-base font-bold">
                                            {opt.short}
                                          </span>
                                          <span
                                            className={`mt-0.5 text-[11px] leading-tight ${
                                              active
                                                ? 'font-medium text-emerald-50'
                                                : 'text-slate-500'
                                            }`}
                                          >
                                            {opt.label}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <div className="mt-3 space-y-1.5">
                                    <textarea
                                      rows={3}
                                      maxLength={MAX_TEXT_CHARS}
                                      disabled={submitting}
                                      aria-label={q.prompt}
                                      aria-invalid={Boolean(err)}
                                      value={textStr}
                                      onChange={(e) =>
                                        setAnswer(
                                          activeTask.key,
                                          q.code,
                                          e.target.value
                                        )
                                      }
                                      placeholder="Tuliskan masukan yang jelas, jujur, dan membangun..."
                                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:bg-slate-50 disabled:opacity-60"
                                    />
                                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-slate-500">
                                      <span>
                                        {requiredMinChars > 0
                                          ? `Minimal ${requiredMinChars} karakter & 3 kata bermakna`
                                          : 'Minimal 3 kata bermakna'}
                                      </span>
                                      <span
                                        className={
                                          textMeetsBasic
                                            ? 'font-semibold text-emerald-700'
                                            : 'text-slate-500'
                                        }
                                      >
                                        {trimmedLen}/{MAX_TEXT_CHARS} karakter •{' '}
                                        {wordsCount} kata
                                      </span>
                                    </div>
                                  </div>
                                )}

                                {err && (
                                  <p
                                    role="alert"
                                    className="mt-2 flex items-center gap-1.5 text-xs font-medium text-rose-600"
                                  >
                                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                                    <span>{err}</span>
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Footer & Tombol Submit Bagian */}
                  <div className="border-t border-slate-100 pt-4 space-y-3">
                    {errorCount > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                        <span className="flex min-w-0 items-center gap-1.5 break-words">
                          <AlertCircle className="h-4 w-4 shrink-0" />
                          <span className="min-w-0">
                            {errorCount} butir belum lengkap atau perlu diperbaiki.
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            scrollToQuestion(Object.keys(fieldErrors)[0])
                          }
                          className="min-h-[34px] shrink-0 rounded-lg px-2.5 py-1 font-bold underline hover:bg-rose-100/70 hover:text-rose-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/40"
                        >
                          Lihat Butir
                        </button>
                      </div>
                    )}

                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-xs text-slate-500">
                        Progres bagian ini:{' '}
                        <strong className="text-slate-800">
                          {answeredCount}/{totalQuestionsCount}
                        </strong>{' '}
                        butir terjawab
                      </p>
                      <button
                        type="submit"
                        disabled={submitting}
                        aria-busy={submitting || undefined}
                        className="inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                      >
                        {submitting ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Send className="h-4 w-4" />
                        )}
                        {submitting
                          ? 'Menyimpan...'
                          : 'Simpan & Kirim Bagian Ini'}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </form>
          ) : null}
        </div>
      </div>

      {/* Modal Konfirmasi Pengiriman Jawaban Anonim */}
      {confirmSubmitOpen && activeTask && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-confirm-survey-title"
          onMouseDown={(e) => {
            confirmBackdropDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (
              e.target === e.currentTarget &&
              confirmBackdropDownRef.current &&
              !submittingRef.current
            ) {
              setConfirmSubmitOpen(false);
            }
            confirmBackdropDownRef.current = false;
          }}
          className="fixed inset-0 z-[70] bg-slate-900/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
        >
          <div
            ref={confirmModalRef}
            className="bg-white rounded-t-3xl sm:rounded-3xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl border border-slate-200 mt-auto sm:my-auto"
          >
            <div className="sm:hidden mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-slate-200 shrink-0" />

            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 shrink-0">
              <div className="flex items-start gap-3 min-w-0">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-700">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <div className="space-y-1 min-w-0">
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-900">
                    Konfirmasi Pengiriman Anonim
                  </span>
                  <h3
                    id="modal-confirm-survey-title"
                    className="text-base font-bold text-slate-900 break-words leading-snug"
                  >
                    Kirim Jawaban Bagian Ini?
                  </h3>
                </div>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSubmitOpen(false)}
                aria-label="Tutup modal konfirmasi kirim survei"
                className="p-2 min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] inline-flex items-center justify-center rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 shrink-0 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto px-5 py-4 space-y-3.5 text-xs sm:text-sm text-slate-600 flex-1 min-h-0">
              <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3.5 space-y-2">
                {activeTask.badge && (
                  <p className="text-[11px] font-semibold text-emerald-700">
                    {activeTask.badge}
                  </p>
                )}
                <p className="font-bold text-slate-900 break-words leading-snug">
                  {activeTask.title}
                </p>
                {activeTask.subtitle && (
                  <p className="text-xs text-slate-500 break-words">
                    {activeTask.subtitle}
                  </p>
                )}
                <div className="pt-1 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 tabular-nums">
                    <span>Kelengkapan Butir</span>
                    <span className="text-emerald-700">
                      {answeredCount}/{totalQuestionsCount} ({moduleProgressPct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200/80">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${moduleProgressPct}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50/80 border border-emerald-200/70 p-3 text-xs leading-relaxed text-emerald-950">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <p className="min-w-0 break-words">
                  Setelah dikirim, jawaban disimpan secara{' '}
                  <strong>100% anonim</strong> terpisah dari identitas akun dan
                  tidak dapat diubah kembali.
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 border-t border-slate-200 bg-slate-50/80 px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] shrink-0">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSubmitOpen(false)}
                className="min-h-[44px] sm:min-h-[42px] w-full sm:w-auto rounded-xl bg-slate-200/80 hover:bg-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
              >
                Periksa Kembali
              </button>
              <button
                type="button"
                disabled={submitting}
                aria-busy={submitting || undefined}
                onClick={() => void executeConfirmedSubmit()}
                className="inline-flex min-h-[44px] sm:min-h-[42px] w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>{submitting ? 'Mengirim...' : 'Ya, Kirim Anonim'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
