'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  BookOpenCheck,
  CalendarRange,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  KeyRound,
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
  type CbtTypeQuotas,
} from '@/lib/cbt/types';
import { DEFAULT_CBT_TYPE_QUOTAS, normalizeCbtTypeQuotas } from '@/lib/domain/cbt';

interface ExamRow {
  id: string;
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
  duration_minutes: number;
  passing_grade: number;
  require_pin: boolean;
  exam_pin: string | null;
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
}

interface SubjectOpt {
  id: string;
  name: string;
}
interface ClassroomOpt {
  id: string;
  name: string;
}
interface PeriodOpt {
  id: string;
  name: string;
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

export default function CbtExamsPage() {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [exams, setExams] = useState<ExamRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectOpt[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomOpt[]>([]);
  const [examPeriods, setExamPeriods] = useState<PeriodOpt[]>([]);

  const [statusFilter, setStatusFilter] = useState<'ALL' | CbtExamStatus>('ALL');
  const [search, setSearch] = useState('');
  const [copiedPinId, setCopiedPinId] = useState<string | null>(null);

  // Modal Create/Edit
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<CbtExamCategory>('KUIS_HARIAN');
  const [examPeriodId, setExamPeriodId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [selectedClassrooms, setSelectedClassrooms] = useState<string[]>([]);
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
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
  const [remedialMode, setRemedialMode] = useState<'SUSULAN' | 'REMEDIAL' | 'BOTH'>('BOTH');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/cbt/exams', { cache: 'no-store' });
      const json = (await res.json()) as {
        configured?: boolean;
        message?: string;
        exams?: ExamRow[];
        subjects?: SubjectOpt[];
        classrooms?: ClassroomOpt[];
        examPeriods?: PeriodOpt[];
      };
      if (json.configured === false) {
        setToast({ type: 'err', text: json.message || 'DB-3 CBT belum dikonfigurasi.' });
      }
      setExams(json.exams || []);
      setSubjects(json.subjects || []);
      setClassrooms(json.classrooms || []);
      setExamPeriods(json.examPeriods || []);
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return exams.filter((e) => {
      if (statusFilter !== 'ALL' && e.status !== statusFilter) return false;
      if (!q) return true;
      return (
        e.title.toLowerCase().includes(q) ||
        (e.subject_name || '').toLowerCase().includes(q) ||
        (e.exam_pin || '').toLowerCase().includes(q) ||
        (e.classroom_names || []).some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [exams, statusFilter, search]);

  const counts = useMemo(
    () => ({
      ALL: exams.length,
      ACTIVE: exams.filter((e) => e.status === 'ACTIVE').length,
      DRAFT: exams.filter((e) => e.status === 'DRAFT').length,
      CLOSED: exams.filter((e) => e.status === 'CLOSED' || e.status === 'ARCHIVED').length,
    }),
    [exams]
  );

  function openCreateModal() {
    setEditingId(null);
    setTitle('');
    setCategory('KUIS_HARIAN');
    setExamPeriodId('');
    setSubjectId(subjects[0]?.id || '');
    setSelectedClassrooms([]);
    const now = new Date();
    const later = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    setStartAt(toLocalInput(now.toISOString()));
    setEndAt(toLocalInput(later.toISOString()));
    setDurationMinutes(60);
    setRequirePin(true);
    setExamPin('');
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
    setTitle(exam.title);
    setCategory(exam.category);
    setExamPeriodId(exam.exam_period_id || '');
    setSubjectId(exam.subject_id);
    setSelectedClassrooms(exam.classroom_ids || []);
    setStartAt(toLocalInput(exam.start_at));
    setEndAt(toLocalInput(exam.end_at));
    setDurationMinutes(exam.duration_minutes);
    setRequirePin(Boolean(exam.require_pin));
    setExamPin(exam.exam_pin || '');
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
    if (selectedClassrooms.length === 0) {
      setToast({ type: 'err', text: 'Pilih minimal 1 rombel peserta ujian.' });
      return;
    }
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/exams', {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingId || undefined,
          title,
          category,
          exam_period_id: examPeriodId || null,
          subject_id: subjectId,
          classroom_ids: selectedClassrooms,
          start_at: new Date(startAt).toISOString(),
          end_at: new Date(endAt).toISOString(),
          duration_minutes: Number(durationMinutes),
          require_pin: requirePin,
          exam_pin: examPin.trim() || null,
          shuffle_config: {
            shuffleQuestions,
            shuffleOptions,
            shuffleTrueFalseStatements,
            shuffleMatchingPairs,
          },
          type_quotas: normalizeCbtTypeQuotas(typeQuotas),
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
      const json = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan jadwal ujian.' });
      } else {
        setModalOpen(false);
        setToast({
          type: 'ok',
          text: editingId ? 'Jadwal ujian berhasil diperbarui.' : 'Jadwal ujian baru berhasil dibuat.',
        });
        await loadData();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateRemedial() {
    if (!remedialExam) return;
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
        }),
      });
      const json = (await res.json()) as { ok?: boolean; targetCount?: number; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal membuat sesi susulan/remedial.' });
      } else {
        setRemedialExam(null);
        setToast({
          type: 'ok',
          text: `Sesi susulan/remedial (DRAFT) berhasil dibuat untuk ${json.targetCount ?? 0} peserta. Silakan atur jadwal lalu aktifkan.`,
        });
        await loadData();
      }
    } finally {
      setBusy(false);
    }
  }

  async function quickAction(id: string, action: 'TOGGLE_STATUS' | 'REGENERATE_PIN', nextStatus?: CbtExamStatus) {
    setBusy(true);
    try {
      const res = await fetch('/api/cbt/exams', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, status: nextStatus }),
      });
      if (res.ok) {
        await loadData();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(exam: ExamRow) {
    if (!window.confirm(`Hapus jadwal ujian "${exam.title}" beserta seluruh soal & jawabannya?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/cbt/exams?id=${encodeURIComponent(exam.id)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setToast({ type: 'ok', text: `Jadwal "${exam.title}" dihapus.` });
        await loadData();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-sky-50 border border-sky-100 text-sky-700 flex items-center justify-center shrink-0">
            <CalendarRange className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Jadwal Ujian Resmi &amp; Kuis Harian
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Atur jadwal, rombel, PIN sesi, pengacakan soal/opsi, serta proteksi anti-curang.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCreateModal}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
          >
            <Plus className="w-4 h-4" />
            Buat Jadwal Ujian / Kuis
          </button>
          <button
            type="button"
            onClick={() => void loadData()}
            className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`rounded-2xl border p-3.5 text-xs flex items-center gap-2 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      {/* 4 Kartu Filter Cepat */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {(
          [
            { key: 'ALL', label: 'Semua Jadwal', count: counts.ALL, cls: 'text-slate-900' },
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

      {/* Search & Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari judul ujian, mapel, kelas, atau PIN..."
            className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1.5 text-xs"
          />
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5">Ujian &amp; Mapel</th>
                <th className="px-3 py-2.5">Rombel</th>
                <th className="px-3 py-2.5">Jadwal &amp; Durasi</th>
                <th className="px-3 py-2.5">PIN Sesi</th>
                <th className="px-3 py-2.5">Soal</th>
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
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-12 text-center text-slate-400">
                    Belum ada jadwal ujian yang cocok.
                  </td>
                </tr>
              ) : (
                filtered.map((ex) => (
                  <tr key={ex.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{ex.title}</div>
                      <div className="text-[11px] text-slate-500">
                        {ex.subject_name} ·{' '}
                        <span className="font-semibold text-emerald-700">
                          {CBT_EXAM_CATEGORY_LABELS[ex.category]}
                        </span>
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
                        })}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {ex.duration_minutes} menit · KKM {ex.passing_grade}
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
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void quickAction(ex.id, 'REGENERATE_PIN')}
                            className="p-1 rounded hover:bg-slate-100 text-slate-500"
                            title="Acak PIN Baru"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400 text-[11px]">Tanpa PIN</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-bold tabular-nums text-slate-700">
                      {ex.question_count ?? 0} butir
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
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setRemedialExam(ex);
                          setRemedialMode('BOTH');
                        }}
                        className="p-1.5 rounded-lg border border-violet-200 hover:bg-violet-50 text-violet-700"
                        title="Buat Sesi Susulan / Remedial 1-Klik"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                      </button>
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
                        title="Edit Jadwal"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDelete(ex)}
                        className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700"
                        title="Hapus Jadwal"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal Create / Edit Jadwal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white z-10">
              <h3 className="text-sm font-bold text-slate-900">
                {editingId ? 'Edit Jadwal Ujian / Kuis' : 'Buat Jadwal Ujian / Kuis Baru'}
              </h3>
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
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Judul Ujian / Kuis <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Contoh: PAS Ganjil Matematika Kelas IX"
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Kategori
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value as CbtExamCategory)}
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
                    Mata Pelajaran <span className="text-rose-600">*</span>
                  </label>
                  <select
                    required
                    value={subjectId}
                    onChange={(e) => setSubjectId(e.target.value)}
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
                    Tautan Periode Ujian Resmi (Opsional, DB-1)
                  </label>
                  <select
                    value={examPeriodId}
                    onChange={(e) => setExamPeriodId(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="">Tidak ditautkan (Kuis Mandiri)</option>
                    {examPeriods.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Status Awal
                  </label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as CbtExamStatus)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                  >
                    <option value="DRAFT">DRAFT (Belum Tampil di Siswa)</option>
                    <option value="ACTIVE">ACTIVE (Langsung Aktif)</option>
                    <option value="CLOSED">CLOSED (Ditutup)</option>
                  </select>
                </div>
              </div>

              {/* Multi-pilih Rombel */}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">
                  Rombel Peserta <span className="text-rose-600">*</span> ({selectedClassrooms.length} dipilih)
                </label>
                <div className="flex flex-wrap gap-1.5 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 max-h-32 overflow-y-auto">
                  {classrooms.map((c) => {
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

              {/* Waktu & Durasi */}
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Waktu Mulai <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={startAt}
                    onChange={(e) => setStartAt(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Waktu Selesai <span className="text-rose-600">*</span>
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={endAt}
                    onChange={(e) => setEndAt(e.target.value)}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Durasi (Menit)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={360}
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(Number(e.target.value))}
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    KKM (Otomatis DB Utama)
                  </label>
                  <div className="min-h-[38px] rounded-xl border border-emerald-200 bg-emerald-50/60 px-3 py-2 text-[11px] font-semibold text-emerald-800 flex items-center">
                    Ikuti Pengaturan KKM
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
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    PIN Sesi (Opsional)
                  </label>
                  <input
                    type="text"
                    value={examPin}
                    onChange={(e) => setExamPin(e.target.value)}
                    disabled={!requirePin}
                    placeholder="Otomatis 6 digit"
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono disabled:bg-slate-50"
                  />
                </div>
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
                  <span>
                    <span className="font-medium">Acak Pernyataan Benar/Salah</span>
                    <span className="block text-[10px] text-slate-400">
                      Unik tiap siswa &amp; tetap konsisten saat reload
                    </span>
                  </span>
                </label>
                <label className="flex items-start gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={shuffleMatchingPairs}
                    onChange={(e) => setShuffleMatchingPairs(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">Acak Pasangan Menjodohkan</span>
                    <span className="block text-[10px] text-slate-400">
                      Acak kiri &amp; kanan tiap siswa, tetap saat reload
                    </span>
                  </span>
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
                  <span>Wajib Layar Penuh (Fullscreen)</span>
                </label>
                <label className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={blockCopyPaste}
                    onChange={(e) => setBlockCopyPaste(e.target.checked)}
                  />
                  <span>Blokir Copy/Paste &amp; Klik Kanan</span>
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

              {/* Aturan Kuota & Batas Soal per Tipe */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-3">
                <div>
                  <h4 className="text-xs font-extrabold text-slate-900">
                    Aturan Tipe Soal, Bobot Poin Default &amp; Kuota Ketat
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Centang tipe soal yang diizinkan untuk diinput/diimpor guru, atur bobot poin default per tipe, serta batas kuota soal/opsi/pernyataan/pasangan (isi 0 jika kuota tidak dibatasi).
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
                              onChange={(e) => updateQuotaRule(qt, { enabled: e.target.checked })}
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
                            <label className="inline-flex items-center gap-1 text-slate-600">
                              <span>Bobot Default:</span>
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
                              <span>Maks. Soal:</span>
                              <input
                                type="number"
                                min={0}
                                max={200}
                                disabled={!rule.enabled}
                                value={rule.max}
                                onChange={(e) =>
                                  updateQuotaRule(qt, { max: Math.max(0, Number(e.target.value) || 0) })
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
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Simpan Jadwal
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Buat Sesi Susulan / Remedial 1-Klik */}
      {remedialExam && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Buat Sesi Susulan / Remedial 1-Klik</h3>
                <p className="text-[11px] text-slate-500 mt-0.5 truncate">{remedialExam.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setRemedialExam(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              <label className="block text-[11px] font-semibold text-slate-700">
                Pilih Target Peserta Otomatis:
              </label>
              {(
                [
                  {
                    id: 'BOTH',
                    title: 'Susulan + Remedial (Disarankan)',
                    desc: 'Otomatis menargetkan siswa yang belum hadir DAN siswa dengan nilai di bawah KKM.',
                  },
                  {
                    id: 'SUSULAN',
                    title: 'Susulan Saja',
                    desc: 'Hanya siswa yang belum mengerjakan / belum mengumpulkan ujian induk.',
                  },
                  {
                    id: 'REMEDIAL',
                    title: 'Remedial Saja (< KKM)',
                    desc: 'Hanya siswa yang sudah mengerjakan tetapi nilainya masih di bawah KKM.',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setRemedialMode(opt.id)}
                  className={`w-full text-left p-3 rounded-xl border transition ${
                    remedialMode === opt.id
                      ? 'border-violet-500 bg-violet-50/70 ring-1 ring-violet-500'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-xs font-bold text-slate-900">{opt.title}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">{opt.desc}</p>
                </button>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setRemedialExam(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleCreateRemedial()}
                className="px-4 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Buat Sesi Draft
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
