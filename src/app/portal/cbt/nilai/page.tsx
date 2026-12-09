'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Eye,
  FileSpreadsheet,
  Layers,
  Loader2,
  LogIn,
  RefreshCw,
  Search,
  UploadCloud,
  X,
} from 'lucide-react';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { paginateItems } from '@/lib/cbt/bank-soal-helpers';
import {
  filterAttemptResults,
  validateEssayScoreEntry,
  type AnswerDetailRow,
  type AttemptResultRow,
  type EssayByQuestionItem,
  type EssayScoreDraft,
  type NilaiExamOption,
  type NilaiFilterStatus,
  type ResultSummary,
} from '@/lib/cbt/nilai-helpers';
import {
  GradingDetailModal,
  PerQuestionEssayModal,
  SyncPenilaianModal,
} from '@/components/portal/cbt/nilai-modals';
import {
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export default function CbtResultsAndGradingPage() {
  const { user, loading: sessionLoading, hasPermission } = usePortalSession();
  const canManageNilai = hasPermission(PERMISSIONS.CBT_TEACHER_MANAGE);

  const [authState, setAuthState] = useState<'OK' | 'UNAUTHENTICATED' | 'FORBIDDEN'>('OK');
  const [exams, setExams] = useState<NilaiExamOption[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [attempts, setAttempts] = useState<AttemptResultRow[]>([]);
  const [summary, setSummary] = useState<ResultSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filter & Pagination
  const [filterStatus, setFilterStatus] = useState<NilaiFilterStatus>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Grading / Detail Modal
  const [gradingTarget, setGradingTarget] = useState<AttemptResultRow | null>(null);
  const [details, setDetails] = useState<AnswerDetailRow[]>([]);
  const [essayScores, setEssayScores] = useState<Record<string, EssayScoreDraft>>({});
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  // Sync Modal
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncTargetType, setSyncTargetType] = useState<'STS' | 'SAS' | 'SUMATIF'>('SUMATIF');
  const [syncLabel, setSyncLabel] = useState('');

  // Modal Koreksi Esai per Nomor Soal + Mode Blind Grading
  const [perQOpen, setPerQOpen] = useState(false);
  const [perQLoading, setPerQLoading] = useState(false);
  const [perQError, setPerQError] = useState<string | null>(null);
  const [perQList, setPerQList] = useState<EssayByQuestionItem[]>([]);
  const [activeEssayIdx, setActiveEssayIdx] = useState(0);
  const [blindMode, setBlindMode] = useState(true);
  const [perQDraft, setPerQDraft] = useState<Record<string, EssayScoreDraft>>({});
  const [savingAttemptId, setSavingAttemptId] = useState<string | null>(null);
  const [savedPerQKeys, setSavedPerQKeys] = useState<Set<string>>(new Set());

  const consumedUrlExamIdRef = useRef(false);
  const submittingRef = useRef(false);
  const examsAbortRef = useRef<AbortController | null>(null);
  const resultsAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const perQAbortRef = useRef<AbortController | null>(null);
  const examsReqIdRef = useRef(0);
  const resultsReqIdRef = useRef(0);
  const detailReqIdRef = useRef(0);
  const perQReqIdRef = useRef(0);

  const handleApiAuthError = useCallback(
    (status: number): boolean => {
      if (status === 401) {
        clearPortalSessionCache();
        setAuthState('UNAUTHENTICATED');
        setExams([]);
        setAttempts([]);
        setSummary(null);
        setGradingTarget(null);
        setSyncOpen(false);
        setPerQOpen(false);
        return true;
      }
      if (status === 403) {
        setAuthState('FORBIDDEN');
        setExams([]);
        setAttempts([]);
        setSummary(null);
        setGradingTarget(null);
        setSyncOpen(false);
        setPerQOpen(false);
        return true;
      }
      return false;
    },
    [setGradingTarget, setSyncOpen, setPerQOpen]
  );

  const loadExams = useCallback(async () => {
    if (!canManageNilai) return;
    examsAbortRef.current?.abort();
    const controller = new AbortController();
    examsAbortRef.current = controller;
    const reqId = ++examsReqIdRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/cbt/exams', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        exams?: NilaiExamOption[];
        configured?: boolean;
        message?: string;
        error?: string;
      };
      if (reqId !== examsReqIdRef.current) return;

      if (!res.ok) {
        setLoadError(json.error || json.message || 'Gagal memuat daftar jadwal ujian.');
        return;
      }
      if (json.configured === false) {
        setLoadError(json.message || 'DB-3 CBT belum dikonfigurasi.');
      }

      const list = json.exams || [];
      setExams(list);
      const urlExamId = !consumedUrlExamIdRef.current
        ? new URLSearchParams(window.location.search).get('exam_id')
        : null;
      consumedUrlExamIdRef.current = true;

      setSelectedExamId((prev) => {
        if (urlExamId && list.some((e) => e.id === urlExamId)) return urlExamId;
        if (prev && list.some((e) => e.id === prev)) return prev;
        return list[0]?.id || '';
      });
      if (list.length === 0) {
        setLoading(false);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === examsReqIdRef.current) {
        setLoadError('Koneksi jaringan bermasalah saat memuat daftar jadwal ujian.');
        setLoading(false);
      }
    }
  }, [canManageNilai, handleApiAuthError]);

  const loadResults = useCallback(async () => {
    if (!canManageNilai || !selectedExamId) return;
    resultsAbortRef.current?.abort();
    const controller = new AbortController();
    resultsAbortRef.current = controller;
    const reqId = ++resultsReqIdRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/cbt/results?exam_id=${encodeURIComponent(selectedExamId)}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        summary?: ResultSummary;
        attempts?: AttemptResultRow[];
        error?: string;
        message?: string;
      };
      if (reqId !== resultsReqIdRef.current) return;

      if (!res.ok) {
        setLoadError(json.error || json.message || 'Gagal memuat rekap nilai CBT.');
        setSummary(null);
        setAttempts([]);
        return;
      }

      setSummary(json.summary || null);
      setAttempts(json.attempts || []);
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === resultsReqIdRef.current) {
        setLoadError('Koneksi jaringan bermasalah saat memuat hasil ujian CBT.');
      }
    } finally {
      if (reqId === resultsReqIdRef.current) {
        setLoading(false);
      }
    }
  }, [canManageNilai, selectedExamId, handleApiAuthError]);

  useEffect(() => {
    return () => {
      examsAbortRef.current?.abort();
      resultsAbortRef.current?.abort();
      detailAbortRef.current?.abort();
      perQAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (sessionLoading || !user || !canManageNilai) return;
    const id = window.setTimeout(() => {
      void loadExams();
    }, 0);
    return () => window.clearTimeout(id);
  }, [sessionLoading, user, canManageNilai, loadExams]);

  useEffect(() => {
    if (!selectedExamId || !canManageNilai) return;
    const id = window.setTimeout(() => {
      void loadResults();
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedExamId, canManageNilai, loadResults]);

  function handleSelectExam(nextId: string) {
    setSelectedExamId(nextId);
    setFilterStatus('ALL');
    setSearch('');
    setPage(1);
    setGradingTarget(null);
    setSyncOpen(false);
    setSyncLabel('');
    setPerQOpen(false);
    setSavedPerQKeys(new Set());
    setLoadError(null);
  }

  const kkmValue = summary?.kkm ?? 75;
  const filteredAttempts = useMemo(
    () => filterAttemptResults(attempts, filterStatus, search, kkmValue),
    [attempts, filterStatus, search, kkmValue]
  );

  const paginatedAttempts = useMemo(
    () => paginateItems(filteredAttempts, page, pageSize),
    [filteredAttempts, page, pageSize]
  );

  const openGradingModal = useCallback(
    async (att: AttemptResultRow) => {
      if (!canManageNilai) return;
      detailAbortRef.current?.abort();
      const controller = new AbortController();
      detailAbortRef.current = controller;
      const reqId = ++detailReqIdRef.current;

      setGradingTarget(att);
      setDetails([]);
      setEssayScores({});
      setDetailsLoading(true);
      setDetailsError(null);
      try {
        const res = await fetch(`/api/cbt/results?attempt_id=${encodeURIComponent(att.id)}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (handleApiAuthError(res.status)) return;
        const json = (await res.json().catch(() => ({}))) as {
          details?: AnswerDetailRow[];
          error?: string;
        };
        if (reqId !== detailReqIdRef.current) return;

        if (!res.ok) {
          setDetailsError(json.error || 'Gagal memuat rincian jawaban peserta.');
          return;
        }

        const list = json.details || [];
        setDetails(list);
        const initScores: Record<string, EssayScoreDraft> = {};
        for (const d of list) {
          if (d.question_type === 'ESAI') {
            initScores[d.question_id] = {
              score: d.score_awarded,
              note: d.grader_note || '',
            };
          }
        }
        setEssayScores(initScores);
      } catch (err) {
        if (isAbortError(err)) return;
        if (reqId === detailReqIdRef.current) {
          setDetailsError('Koneksi jaringan bermasalah saat memuat detail jawaban.');
        }
      } finally {
        if (reqId === detailReqIdRef.current) {
          setDetailsLoading(false);
        }
      }
    },
    [canManageNilai, handleApiAuthError]
  );

  async function handleSaveEssayGrades() {
    if (!canManageNilai || !gradingTarget || submittingRef.current) return;

    const weightMap = new Map(details.map((d) => [d.question_id, d.weight]));
    const entries: Array<{ question_id: string; score_awarded: number; grader_note: string | null }> =
      [];

    for (const [question_id, v] of Object.entries(essayScores)) {
      const maxWeight = weightMap.get(question_id) ?? 100;
      const scoreVal = Number(v.score);
      const errMsg = validateEssayScoreEntry(scoreVal, maxWeight);
      if (errMsg) {
        setToast({ type: 'err', text: errMsg });
        return;
      }
      entries.push({
        question_id,
        score_awarded: scoreVal,
        grader_note: v.note.trim() || null,
      });
    }
    if (entries.length === 0) return;

    submittingRef.current = true;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GRADE_ESSAY',
          attempt_id: gradingTarget.id,
          scores: entries,
        }),
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan koreksi esai.' });
        return;
      }
      setToast({ type: 'ok', text: json.message || 'Nilai esai tersimpan.' });
      setGradingTarget(null);
      await loadResults();
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan nilai esai.' });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function handleSyncPenilaian() {
    if (!canManageNilai || !selectedExamId || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SYNC_TO_PENILAIAN',
          exam_id: selectedExamId,
          target_type: syncTargetType,
          column_label: syncLabel.trim() || undefined,
        }),
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal sinkronisasi nilai.' });
        return;
      }
      setToast({ type: 'ok', text: json.message || 'Nilai berhasil disinkronkan.' });
      setSyncOpen(false);
      await loadResults();
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat sinkronisasi nilai.' });
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  const openPerQuestionGrading = useCallback(async () => {
    if (!canManageNilai || !selectedExamId) return;
    perQAbortRef.current?.abort();
    const controller = new AbortController();
    perQAbortRef.current = controller;
    const reqId = ++perQReqIdRef.current;

    setPerQOpen(true);
    setPerQLoading(true);
    setPerQError(null);
    setActiveEssayIdx(0);
    setSavedPerQKeys(new Set());
    try {
      const res = await fetch(
        `/api/cbt/results?exam_id=${encodeURIComponent(selectedExamId)}&mode=essay_by_question`,
        {
          cache: 'no-store',
          signal: controller.signal,
        }
      );
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        essayQuestions?: EssayByQuestionItem[];
        error?: string;
      };
      if (reqId !== perQReqIdRef.current) return;

      if (!res.ok) {
        setPerQError(json.error || 'Gagal memuat daftar jawaban esai per soal.');
        setPerQList([]);
        return;
      }

      const list = json.essayQuestions || [];
      setPerQList(list);
      const draft: Record<string, EssayScoreDraft> = {};
      for (const q of list) {
        for (const r of q.responses) {
          draft[`${r.attempt_id}:${q.question_id}`] = {
            score: r.score_awarded,
            note: r.grader_note || '',
          };
        }
      }
      setPerQDraft(draft);
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === perQReqIdRef.current) {
        setPerQError('Koneksi jaringan bermasalah saat memuat soal esai.');
      }
    } finally {
      if (reqId === perQReqIdRef.current) {
        setPerQLoading(false);
      }
    }
  }, [canManageNilai, selectedExamId, handleApiAuthError]);

  async function handleSaveSinglePerQGrade(attemptId: string, questionId: string) {
    if (!canManageNilai || submittingRef.current) return;
    const key = `${attemptId}:${questionId}`;
    const entry = perQDraft[key];
    if (!entry) return;

    const activeQ = perQList.find((q) => q.question_id === questionId);
    const maxWeight = activeQ?.weight ?? 100;
    const scoreVal = Number(entry.score);
    const errMsg = validateEssayScoreEntry(scoreVal, maxWeight);
    if (errMsg) {
      setToast({ type: 'err', text: errMsg });
      return;
    }

    submittingRef.current = true;
    setSavingAttemptId(key);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'GRADE_ESSAY',
          attempt_id: attemptId,
          scores: [
            {
              question_id: questionId,
              score_awarded: scoreVal,
              grader_note: entry.note.trim() || null,
            },
          ],
        }),
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan skor esai.' });
        return;
      }
      setSavedPerQKeys((prev) => {
        const next = new Set(prev);
        next.add(key);
        return next;
      });
      setToast({ type: 'ok', text: 'Skor esai berhasil disimpan.' });
      await loadResults();
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat menyimpan skor esai.' });
    } finally {
      submittingRef.current = false;
      setSavingAttemptId(null);
    }
  }

  function handleExportExcel() {
    if (filteredAttempts.length === 0) return;
    try {
      const ws = XLSX.utils.json_to_sheet(
        filteredAttempts.map((a, i) => ({
          No: i + 1,
          Nama: a.student_name,
          NIS: a.student_nis || '-',
          Kelas: a.classroom_name,
          Status: a.status,
          Poin_Objektif: a.auto_score,
          Poin_Esai: a.essay_score,
          Nilai_Akhir: a.final_score,
          Ketuntasan: summary && a.final_score >= summary.kkm ? 'Tuntas' : 'Belum Tuntas',
        }))
      );
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Nilai_CBT');
      XLSX.writeFile(wb, `rekap-nilai-cbt-${new Date().toISOString().slice(0, 10)}.xlsx`);
    } catch {
      setToast({ type: 'err', text: 'Gagal mengekspor rekap nilai ke Excel.' });
    }
  }

  if (sessionLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-20 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-64 rounded-2xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (authState === 'UNAUTHENTICATED' || !user) {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white rounded-2xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base font-bold text-slate-900">Sesi Login Diperlukan</h1>
          <p className="text-xs text-slate-600">
            Sesi akun Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali untuk
            mengakses hasil dan koreksi nilai CBT.
          </p>
        </div>
        <Link
          href="/login?next=/portal/cbt/nilai"
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
        >
          <LogIn className="w-4 h-4" />
          Masuk ke Portal
        </Link>
      </div>
    );
  }

  if (authState === 'FORBIDDEN' || !canManageNilai) {
    return (
      <PermissionDeniedState
        title="Akses Hasil & Koreksi Nilai Dibatasi"
        description="Hanya Guru pengampu, Wali Kelas, Waka Kurikulum, Operator, atau Superadmin yang memiliki akses mengoreksi nilai dan sinkronisasi ke Modul Penilaian."
        currentRoles={user.roles}
        backHref="/portal/cbt"
        backLabel="Kembali ke Dashboard CBT"
      />
    );
  }

  return (
    <div className="space-y-5 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-violet-50 border border-violet-100 text-violet-700 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Hasil Ujian, Koreksi Esai &amp; Sinkronisasi Nilai
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Koreksi jawaban esai, ekspor rekap nilai Excel, dan kirim nilai langsung ke Modul
              Penilaian (<code>/portal/penilaian</code>).
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/portal/cbt"
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            CBT
          </Link>
          <button
            type="button"
            disabled={!selectedExamId || attempts.length === 0}
            onClick={() => void openPerQuestionGrading()}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold disabled:opacity-40"
          >
            <Layers className="w-4 h-4" /> Koreksi Esai per Soal
          </button>
          <button
            type="button"
            disabled={!selectedExamId || attempts.length === 0}
            onClick={() => setSyncOpen(true)}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-40"
          >
            <UploadCloud className="w-4 h-4" /> Sinkron ke Penilaian
          </button>
          <button
            type="button"
            disabled={filteredAttempts.length === 0}
            onClick={handleExportExcel}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-40"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
          </button>
        </div>
      </div>

      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border p-3.5 text-xs flex items-start justify-between gap-2.5 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-h-[28px] min-w-[28px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void (selectedExamId ? loadResults() : loadExams())}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-semibold shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Muat Ulang
          </button>
        </div>
      )}

      {/* Exam Selector */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="flex-1 max-w-xl min-w-0">
          <label
            htmlFor="cbt-nilai-exam-select"
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Pilih Jadwal Ujian / Kuis
          </label>
          <select
            id="cbt-nilai-exam-select"
            value={selectedExamId}
            onChange={(e) => handleSelectExam(e.target.value)}
            className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold bg-white"
          >
            {exams.length === 0 && <option value="">Belum ada jadwal ujian</option>}
            {groupExamsBySchedule(exams).map((grp) => (
              <optgroup key={grp.groupLabel} label={grp.groupLabel}>
                {grp.items.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} ({ex.subject_name || 'Mapel'})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <button
          type="button"
          disabled={!selectedExamId || loading}
          onClick={() => void loadResults()}
          aria-label="Muat ulang hasil nilai"
          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center px-3 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Summary Stats */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            { label: 'Rata-Rata Kelas', val: summary.avg, cls: 'text-slate-900' },
            { label: 'Nilai Tertinggi', val: summary.highest, cls: 'text-emerald-700' },
            { label: 'Nilai Terendah', val: summary.lowest, cls: 'text-rose-700' },
            { label: `Tuntas KKM (${summary.kkm})`, val: `${summary.passRate}%`, cls: 'text-sky-700' },
            { label: 'Esai Belum Dikoreksi', val: summary.pendingEssayCount, cls: 'text-amber-700' },
          ].map((s) => (
            <div key={s.label} className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
              <p className="text-[11px] text-slate-500 font-medium">{s.label}</p>
              <p className={`text-xl font-extrabold mt-1 tabular-nums ${s.cls}`}>{s.val}</p>
            </div>
          ))}
        </div>
      )}

      {/* Search, Filter Pills & Results Table / Cards */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Cari nama siswa, NIS, atau kelas..."
              className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1 text-xs"
            />
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
            {(
              [
                { id: 'ALL', label: 'Semua' },
                { id: 'ESSAY_PENDING', label: 'Perlu Koreksi Esai' },
                { id: 'PASSED', label: 'Tuntas KKM' },
                { id: 'FAILED', label: 'Belum Tuntas' },
                { id: 'UNSYNCED', label: 'Belum Sinkron' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setFilterStatus(f.id);
                  setPage(1);
                }}
                className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap border transition ${
                  filterStatus === f.id
                    ? 'bg-emerald-700 border-emerald-700 text-white'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="py-12 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
          </div>
        ) : attempts.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
            Belum ada peserta yang mengumpulkan ujian ini.
          </div>
        ) : filteredAttempts.length === 0 ? (
          <NoSearchResultState
            compact
            query={search.trim() || undefined}
            title="Data Nilai Tidak Ditemukan"
            description="Tidak ada peserta yang cocok dengan kata kunci pencarian atau filter status saat ini."
            onReset={() => {
              setSearch('');
              setFilterStatus('ALL');
              setPage(1);
            }}
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2.5">Siswa &amp; Kelas</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5 text-center">Objektif</th>
                    <th className="px-3 py-2.5 text-center">Esai</th>
                    <th className="px-3 py-2.5 text-center">Nilai Akhir</th>
                    <th className="px-3 py-2.5">Sinkron Penilaian</th>
                    <th className="px-3 py-2.5 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedAttempts.items.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-slate-900">{a.student_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {a.classroom_name}
                          {a.student_nis ? ` · NIS ${a.student_nis}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        {a.essay_pending ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                            Perlu Koreksi Esai
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            {a.status}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono">{a.auto_score}</td>
                      <td className="px-3 py-2.5 text-center font-mono">{a.essay_score}</td>
                      <td className="px-3 py-2.5 text-center font-extrabold text-sm text-slate-900">
                        {a.final_score}
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-500">
                        {a.synced_to_assessment_at
                          ? `Tersinkron (${new Date(a.synced_to_assessment_at).toLocaleDateString(
                              'id-ID'
                            )})`
                          : 'Belum'}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => void openGradingModal(a)}
                          className="min-h-[34px] px-3 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          {a.essay_pending ? (
                            <>
                              <ClipboardCheck className="w-3.5 h-3.5" /> Koreksi Esai
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" /> Detail / Edit Esai
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {paginatedAttempts.items.map((a) => (
                <div
                  key={a.id}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 break-words">
                        {a.student_name}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {a.classroom_name}
                        {a.student_nis ? ` · NIS ${a.student_nis}` : ''}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-extrabold tabular-nums shrink-0">
                      {a.final_score}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    {a.essay_pending ? (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-bold">
                        Perlu Koreksi Esai
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                        {a.status}
                      </span>
                    )}
                    <span className="font-mono">Obj: {a.auto_score}</span>
                    <span className="font-mono">Esai: {a.essay_score}</span>
                    <span>
                      {a.synced_to_assessment_at ? 'Tersinkron' : 'Belum sinkron'}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void openGradingModal(a)}
                    className="w-full min-h-[38px] px-3 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    {a.essay_pending ? (
                      <>
                        <ClipboardCheck className="w-3.5 h-3.5" /> Koreksi Esai
                      </>
                    ) : (
                      <>
                        <Eye className="w-3.5 h-3.5" /> Detail / Edit Esai
                      </>
                    )}
                  </button>
                </div>
              ))}
            </div>

            {/* Pagination */}
            {paginatedAttempts.totalItems > pageSize && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                <span>
                  Menampilkan {paginatedAttempts.startIndex + 1}–{paginatedAttempts.endIndex} dari{' '}
                  {paginatedAttempts.totalItems} peserta
                </span>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Jumlah data nilai per halaman"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value) || 15);
                      setPage(1);
                    }}
                    className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                  >
                    <option value={15}>15 / hal</option>
                    <option value={30}>30 / hal</option>
                    <option value={50}>50 / hal</option>
                  </select>
                  <button
                    type="button"
                    disabled={paginatedAttempts.currentPage <= 1}
                    onClick={() => setPage(Math.max(1, paginatedAttempts.currentPage - 1))}
                    aria-label="Halaman nilai sebelumnya"
                    className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-semibold">
                    {paginatedAttempts.currentPage}/{paginatedAttempts.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={paginatedAttempts.currentPage >= paginatedAttempts.totalPages}
                    onClick={() =>
                      setPage(
                        Math.min(paginatedAttempts.totalPages, paginatedAttempts.currentPage + 1)
                      )
                    }
                    aria-label="Halaman nilai berikutnya"
                    className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Modals */}
      <GradingDetailModal
        target={gradingTarget}
        details={details}
        loading={detailsLoading}
        error={detailsError}
        onRetry={() => gradingTarget && void openGradingModal(gradingTarget)}
        essayScores={essayScores}
        onChangeEssayScore={(qId, next) =>
          setEssayScores((prev) => ({
            ...prev,
            [qId]: next,
          }))
        }
        busy={busy}
        onSave={() => void handleSaveEssayGrades()}
        onClose={() => setGradingTarget(null)}
      />

      <SyncPenilaianModal
        open={syncOpen}
        busy={busy}
        pendingEssayCount={summary?.pendingEssayCount ?? 0}
        targetType={syncTargetType}
        onChangeTargetType={setSyncTargetType}
        label={syncLabel}
        onChangeLabel={setSyncLabel}
        onConfirm={() => void handleSyncPenilaian()}
        onClose={() => setSyncOpen(false)}
      />

      <PerQuestionEssayModal
        open={perQOpen}
        loading={perQLoading}
        error={perQError}
        onRetry={() => void openPerQuestionGrading()}
        list={perQList}
        activeIdx={activeEssayIdx}
        onChangeActiveIdx={setActiveEssayIdx}
        blindMode={blindMode}
        onToggleBlindMode={() => setBlindMode((v) => !v)}
        draft={perQDraft}
        onChangeDraft={(key, next) =>
          setPerQDraft((prev) => ({
            ...prev,
            [key]: next,
          }))
        }
        savingKey={savingAttemptId}
        savedKeys={savedPerQKeys}
        onSaveSingle={(attemptId, questionId) =>
          void handleSaveSinglePerQGrade(attemptId, questionId)
        }
        onClose={() => setPerQOpen(false)}
      />
    </div>
  );
}
