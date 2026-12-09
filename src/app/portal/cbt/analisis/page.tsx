'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Loader2,
  LogIn,
  RefreshCw,
  Search,
  Users,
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
  computeAnalysisOverview,
  filterAnalysisQuestionItems,
  filterStudentReports,
  type AnalisisExamOption,
  type AnalysisData,
  type AnalysisTab,
  type ClassRecapItem,
  type EsaiAnalysisItem,
  type IsianAnalysisItem,
  type PgAnalysisItem,
  type PgkAnalysisItem,
  type SimpleWrongItem,
  type StudentPassFilter,
} from '@/lib/cbt/analisis-helpers';
import {
  WrongStudentsModal,
  type WrongStudentsModalData,
} from '@/components/portal/cbt/analisis-modals';
import {
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function getRecommendationBadgeClass(recommendation: string): string {
  switch (recommendation) {
    case 'Baik (Pertahankan)':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Cukup (Revisi Ringan)':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Revisi / Ganti':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

function getDifficultyBadgeClass(label: string): string {
  switch (label) {
    case 'Mudah':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'Sedang':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    default:
      return 'bg-amber-50 text-amber-800 border-amber-200';
  }
}

function EmptyAnalysisTabPanel({
  hasActiveFilter,
  emptyTitle,
  onResetFilter,
}: {
  hasActiveFilter: boolean;
  emptyTitle: string;
  onResetFilter: () => void;
}) {
  if (hasActiveFilter) {
    return (
      <div className="p-6">
        <NoSearchResultState onReset={onResetFilter} />
      </div>
    );
  }
  return (
    <div className="py-14 px-4 text-center space-y-1.5">
      <p className="text-xs font-semibold text-slate-600">{emptyTitle}</p>
      <p className="text-[11px] text-slate-400">
        Data akan muncul otomatis setelah soal tersedia dan peserta menyelesaikan ujian.
      </p>
    </div>
  );
}

export default function CbtItemAnalysisPage() {
  const { user, loading: sessionLoading, hasPermission } = usePortalSession();
  const canManageAnalisis = hasPermission(PERMISSIONS.CBT_TEACHER_MANAGE);

  const [authState, setAuthState] = useState<'OK' | 'UNAUTHENTICATED' | 'FORBIDDEN'>('OK');
  const [exams, setExams] = useState<AnalisisExamOption[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [tab, setTab] = useState<AnalysisTab>('PG');
  const [data, setData] = useState<AnalysisData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filter, Search & Pagination
  const [search, setSearch] = useState('');
  const [studentFilter, setStudentFilter] = useState<StudentPassFilter>('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  // Modal Siswa Keliru
  const [wrongModal, setWrongModal] = useState<WrongStudentsModalData | null>(null);

  const consumedUrlExamIdRef = useRef(false);
  const examsAbortRef = useRef<AbortController | null>(null);
  const analysisAbortRef = useRef<AbortController | null>(null);
  const examsReqIdRef = useRef(0);
  const analysisReqIdRef = useRef(0);

  const handleApiAuthError = useCallback(
    (status: number): boolean => {
      if (status === 401) {
        clearPortalSessionCache();
        setAuthState('UNAUTHENTICATED');
        setExams([]);
        setSelectedExamId('');
        setData(null);
        setWrongModal(null);
        return true;
      }
      if (status === 403) {
        setAuthState('FORBIDDEN');
        setExams([]);
        setSelectedExamId('');
        setData(null);
        setWrongModal(null);
        return true;
      }
      return false;
    },
    [setWrongModal]
  );

  const loadExams = useCallback(async () => {
    if (!canManageAnalisis) return;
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
        exams?: AnalisisExamOption[];
        configured?: boolean;
        message?: string;
        error?: string;
      };
      if (reqId !== examsReqIdRef.current) return;

      if (!res.ok) {
        setLoadError(json.error || json.message || 'Gagal memuat daftar jadwal ujian.');
        setLoading(false);
        return;
      }
      if (json.configured === false) {
        setLoadError(json.message || 'Database CBT belum dikonfigurasi.');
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
        setData(null);
        setLoading(false);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === examsReqIdRef.current) {
        setLoadError('Koneksi jaringan bermasalah saat memuat daftar jadwal ujian.');
        setLoading(false);
      }
    }
  }, [canManageAnalisis, handleApiAuthError]);

  const loadAnalysis = useCallback(async () => {
    if (!canManageAnalisis || !selectedExamId) return;
    analysisAbortRef.current?.abort();
    const controller = new AbortController();
    analysisAbortRef.current = controller;
    const reqId = ++analysisReqIdRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/cbt/analysis?exam_id=${encodeURIComponent(selectedExamId)}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status)) return;

      const json = (await res.json().catch(() => ({}))) as Partial<AnalysisData> & {
        ok?: boolean;
        configured?: boolean;
        message?: string;
        error?: string;
      };
      if (reqId !== analysisReqIdRef.current) return;

      if (!res.ok) {
        setData(null);
        setLoadError(json.error || json.message || 'Gagal menghitung analisis butir soal.');
        return;
      }

      if (json.configured === false) {
        setData(null);
        setLoadError(json.message || 'Database CBT belum dikonfigurasi.');
        return;
      }

      if (json.ok && json.exam) {
        setData({
          exam: json.exam,
          totalParticipants: json.totalParticipants ?? 0,
          pgItems: json.pgItems || [],
          pgkItems: json.pgkItems || [],
          bsItems: json.bsItems || [],
          jodohItems: json.jodohItems || [],
          isianItems: json.isianItems || [],
          esaiItems: json.esaiItems || [],
          studentReports: json.studentReports || [],
          classRecaps: json.classRecaps || [],
        });
      } else {
        setData(null);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === analysisReqIdRef.current) {
        setData(null);
        setLoadError('Koneksi jaringan bermasalah saat memuat analisis butir soal.');
      }
    } finally {
      if (reqId === analysisReqIdRef.current) {
        setLoading(false);
      }
    }
  }, [canManageAnalisis, selectedExamId, handleApiAuthError]);

  useEffect(() => {
    return () => {
      examsAbortRef.current?.abort();
      analysisAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (sessionLoading || !user || !canManageAnalisis) return;
    const id = window.setTimeout(() => {
      void loadExams();
    }, 0);
    return () => window.clearTimeout(id);
  }, [sessionLoading, user, canManageAnalisis, loadExams]);

  useEffect(() => {
    if (!selectedExamId || !canManageAnalisis) return;
    const id = window.setTimeout(() => {
      void loadAnalysis();
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedExamId, canManageAnalisis, loadAnalysis]);

  function handleSelectExam(nextId: string) {
    setSelectedExamId(nextId);
    setSearch('');
    setStudentFilter('ALL');
    setPage(1);
    setWrongModal(null);
    setLoadError(null);
    setToast(null);
  }

  function handleChangeTab(nextTab: AnalysisTab) {
    setTab(nextTab);
    setSearch('');
    setPage(1);
  }

  const resetFilters = useCallback(() => {
    setSearch('');
    setStudentFilter('ALL');
    setPage(1);
  }, []);

  const overview = useMemo(() => computeAnalysisOverview(data), [data]);

  const rawPgItems = data?.pgItems;
  const rawPgkItems = data?.pgkItems;
  const rawBsItems = data?.bsItems;
  const rawJodohItems = data?.jodohItems;
  const rawIsianItems = data?.isianItems;
  const rawEsaiItems = data?.esaiItems;
  const rawStudentReports = data?.studentReports;
  const rawClassRecaps = data?.classRecaps;

  const filteredPg = useMemo(
    () => filterAnalysisQuestionItems<PgAnalysisItem>(rawPgItems || [], search),
    [rawPgItems, search]
  );
  const filteredPgk = useMemo(
    () => filterAnalysisQuestionItems<PgkAnalysisItem>(rawPgkItems || [], search),
    [rawPgkItems, search]
  );
  const filteredBs = useMemo(
    () => filterAnalysisQuestionItems<SimpleWrongItem>(rawBsItems || [], search),
    [rawBsItems, search]
  );
  const filteredJodoh = useMemo(
    () => filterAnalysisQuestionItems<SimpleWrongItem>(rawJodohItems || [], search),
    [rawJodohItems, search]
  );
  const filteredIsian = useMemo(
    () => filterAnalysisQuestionItems<IsianAnalysisItem>(rawIsianItems || [], search),
    [rawIsianItems, search]
  );
  const filteredEsai = useMemo(
    () => filterAnalysisQuestionItems<EsaiAnalysisItem>(rawEsaiItems || [], search),
    [rawEsaiItems, search]
  );
  const filteredStudents = useMemo(
    () => filterStudentReports(rawStudentReports || [], search, studentFilter),
    [rawStudentReports, search, studentFilter]
  );
  const filteredClasses = useMemo(() => {
    const list = rawClassRecaps || [];
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((c) => c.classroom.toLowerCase().includes(q));
  }, [rawClassRecaps, search]);

  const activeTotalCount = useMemo(() => {
    switch (tab) {
      case 'PG':
        return filteredPg.length;
      case 'PGK':
        return filteredPgk.length;
      case 'BS':
        return filteredBs.length;
      case 'JODOH':
        return filteredJodoh.length;
      case 'ISIAN':
        return filteredIsian.length;
      case 'ESAI':
        return filteredEsai.length;
      case 'SISWA':
        return filteredStudents.length;
      case 'KELAS':
        return filteredClasses.length;
    }
  }, [
    tab,
    filteredPg.length,
    filteredPgk.length,
    filteredBs.length,
    filteredJodoh.length,
    filteredIsian.length,
    filteredEsai.length,
    filteredStudents.length,
    filteredClasses.length,
  ]);

  const pgPage = useMemo(() => paginateItems(filteredPg, page, pageSize), [filteredPg, page, pageSize]);
  const pgkPage = useMemo(() => paginateItems(filteredPgk, page, pageSize), [filteredPgk, page, pageSize]);
  const bsPage = useMemo(() => paginateItems(filteredBs, page, pageSize), [filteredBs, page, pageSize]);
  const jodohPage = useMemo(
    () => paginateItems(filteredJodoh, page, pageSize),
    [filteredJodoh, page, pageSize]
  );
  const isianPage = useMemo(
    () => paginateItems(filteredIsian, page, pageSize),
    [filteredIsian, page, pageSize]
  );
  const esaiPage = useMemo(
    () => paginateItems(filteredEsai, page, pageSize),
    [filteredEsai, page, pageSize]
  );
  const studentPage = useMemo(
    () => paginateItems(filteredStudents, page, pageSize),
    [filteredStudents, page, pageSize]
  );
  const classPage = useMemo(
    () => paginateItems(filteredClasses, page, pageSize),
    [filteredClasses, page, pageSize]
  );

  const activePagination = useMemo(() => {
    switch (tab) {
      case 'PG':
        return pgPage;
      case 'PGK':
        return pgkPage;
      case 'BS':
        return bsPage;
      case 'JODOH':
        return jodohPage;
      case 'ISIAN':
        return isianPage;
      case 'ESAI':
        return esaiPage;
      case 'SISWA':
        return studentPage;
      case 'KELAS':
        return classPage;
    }
  }, [tab, pgPage, pgkPage, bsPage, jodohPage, isianPage, esaiPage, studentPage, classPage]);

  function handleExportExcel() {
    if (!data || !canManageAnalisis) return;
    setToast(null);
    try {
      const wb = XLSX.utils.book_new();
      if (data.pgItems.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            data.pgItems.map((i) => ({
              No: i.no,
              Soal: i.stem,
              Kunci: i.correctKey,
              Benar: i.correctCount,
              Total_Peserta: i.totalN,
              Indeks_P: i.pIndex,
              Daya_Beda_D: i.dIndex,
              Kesukaran: i.difficultyLabel,
              Efektivitas_Pengecoh: i.distractorStatus || '-',
              Rekomendasi: i.recommendation,
            }))
          ),
          'Analisis_PG'
        );
      }
      if (data.pgkItems.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            data.pgkItems.map((i) => ({
              No: i.no,
              Soal: i.stem,
              Benar_Tepat: i.correctCount,
              Total_Peserta: i.totalN,
              Indeks_P: i.pIndex,
              Kesukaran: i.difficultyLabel,
            }))
          ),
          'Analisis_PGK'
        );
      }
      if (data.bsItems.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            data.bsItems.map((i) => ({
              No: i.no,
              Soal: i.stem,
              Benar: i.correctCount,
              Total_Peserta: i.totalN,
              Akurasi_Persen: Math.round(i.pIndex * 100),
              Jumlah_Siswa_Keliru: i.wrongStudents.length,
              Siswa_Keliru: i.wrongStudents.join(', ') || '-',
            }))
          ),
          'Analisis_BS'
        );
      }
      if (data.jodohItems.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            data.jodohItems.map((i) => ({
              No: i.no,
              Soal: i.stem,
              Benar: i.correctCount,
              Total_Peserta: i.totalN,
              Akurasi_Persen: Math.round(i.pIndex * 100),
              Jumlah_Siswa_Keliru: i.wrongStudents.length,
              Siswa_Keliru: i.wrongStudents.join(', ') || '-',
            }))
          ),
          'Analisis_Jodoh'
        );
      }
      if (data.isianItems.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            data.isianItems.map((i) => ({
              No: i.no,
              Soal: i.stem,
              Benar: i.correctCount,
              Total_Peserta: i.totalN,
              Indeks_P: i.pIndex,
              Daya_Beda_D: i.dIndex,
              Kesukaran: i.difficultyLabel,
              Jumlah_Siswa_Keliru: i.wrongStudents.length,
              Siswa_Keliru: i.wrongStudents.join(', ') || '-',
            }))
          ),
          'Analisis_Isian'
        );
      }
      if (data.esaiItems.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            data.esaiItems.map((i) => ({
              No: i.no,
              Soal: i.stem,
              Bobot_Maks: i.weight,
              Rata_Rata_Skor: i.avgScore,
              Jumlah_Jawaban: i.responsesCount,
              Belum_Dikoreksi: i.ungradedCount,
            }))
          ),
          'Analisis_Esai'
        );
      }
      if (data.classRecaps.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            data.classRecaps.map((c) => ({
              Kelas: c.classroom,
              Peserta: c.count,
              Rata_Rata: c.avg,
              Tertinggi: c.highest,
              Terendah: c.lowest,
              Tuntas_KKM: c.passed,
              Persen_Tuntas: `${c.passRate}%`,
            }))
          ),
          'Rekap_Kelas'
        );
      }
      if (data.studentReports.length > 0) {
        XLSX.utils.book_append_sheet(
          wb,
          XLSX.utils.json_to_sheet(
            data.studentReports.map((s, idx) => ({
              No: idx + 1,
              Nama_Siswa: s.student_name,
              Kelas: s.classroom_name,
              Benar: s.correct,
              Salah: s.wrong,
              Nilai_Akhir: s.final_score,
              Status_KKM: s.passed ? 'Tuntas' : 'Belum Tuntas',
            }))
          ),
          'Laporan_Siswa'
        );
      }

      if (wb.SheetNames.length === 0) {
        setToast({ type: 'err', text: 'Belum ada data butir soal atau peserta yang dapat diekspor.' });
        return;
      }

      XLSX.writeFile(wb, `analisis-butir-cbt-${new Date().toISOString().slice(0, 10)}.xlsx`);
      setToast({ type: 'ok', text: `File Excel (${wb.SheetNames.length} sheet) berhasil diunduh.` });
    } catch {
      setToast({ type: 'err', text: 'Gagal mengekspor laporan analisis ke Excel.' });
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
            mengakses analisis butir soal CBT.
          </p>
        </div>
        <Link
          href="/login?next=/portal/cbt/analisis"
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
        >
          <LogIn className="w-4 h-4" />
          Masuk ke Portal
        </Link>
      </div>
    );
  }

  if (authState === 'FORBIDDEN' || !canManageAnalisis) {
    return (
      <PermissionDeniedState
        title="Akses Analisis Butir Soal Dibatasi"
        description="Hanya Guru pengampu, Wali Kelas, Waka Kurikulum, Operator, atau Superadmin yang memiliki akses melihat analisis butir soal dan laporan ketuntasan siswa."
        currentRoles={user.roles}
        backHref="/portal/cbt"
        backLabel="Kembali ke Dashboard CBT"
      />
    );
  }

  const hasActiveFilter = search.trim().length > 0 || (tab === 'SISWA' && studentFilter !== 'ALL');
  const activeWrongList: SimpleWrongItem[] =
    tab === 'BS'
      ? bsPage.items
      : tab === 'JODOH'
      ? jodohPage.items
      : isianPage.items;

  return (
    <div className="space-y-5 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-teal-50 border border-teal-100 text-teal-700 flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Analisis Butir Soal (8 Sub-Tab)
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Indeks kesukaran (P), daya beda (D), efektivitas pengecoh, akurasi BS/Menjodohkan/Isian, laporan siswa &amp; rekap kelas.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/portal/cbt"
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            CBT
          </Link>
          <button
            type="button"
            disabled={!data || overview.totalQuestions === 0}
            onClick={handleExportExcel}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-40 transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel Lengkap
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {loadError && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 text-xs text-rose-800"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void (selectedExamId ? loadAnalysis() : loadExams())}
            className="min-h-[36px] self-start sm:self-auto px-3 py-1.5 rounded-xl bg-white border border-rose-200 hover:bg-rose-100 font-semibold text-rose-700 shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border p-3.5 flex items-center justify-between gap-3 text-xs font-medium ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <span className="truncate">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Exam Selector */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div className="flex-1 min-w-0">
          <label
            htmlFor="analisis-exam-select"
            className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5"
          >
            Pilih Jadwal Ujian
          </label>
          <select
            id="analisis-exam-select"
            value={selectedExamId}
            onChange={(e) => handleSelectExam(e.target.value)}
            className="w-full max-w-2xl min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
          >
            {exams.length === 0 && <option value="">Belum ada jadwal ujian</option>}
            {groupExamsBySchedule(exams).map((grp) => (
              <optgroup key={grp.groupLabel} label={grp.groupLabel}>
                {grp.items.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} {ex.subject_name ? `(${ex.subject_name})` : ''}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="flex items-center justify-between sm:justify-end gap-2 text-xs text-slate-600 shrink-0">
          {data && (
            <span className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
              N = {data.totalParticipants} peserta
            </span>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void (selectedExamId ? loadAnalysis() : loadExams())}
            aria-label="Muat ulang analisis butir soal"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="sm:hidden">Muat Ulang</span>
          </button>
        </div>
      </div>

      {/* Overview Summary KPI Cards */}
      {data && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Peserta Dinilai</p>
            <p className="text-lg font-extrabold text-slate-900 mt-1">
              {overview.totalParticipants}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">{overview.totalQuestions} butir soal</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">KKM Ujian</p>
            <p className="text-lg font-extrabold text-indigo-700 mt-1">{overview.kkm}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Ambang ketuntasan</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Rata-Rata Nilai</p>
            <p className="text-lg font-extrabold text-slate-900 mt-1">{overview.avgScore}</p>
            <p className="text-[11px] text-slate-400 mt-0.5">Skor akhir peserta</p>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Ketuntasan KKM</p>
            <p className="text-lg font-extrabold text-emerald-700 mt-1">{overview.passRate}%</p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {overview.passedCount}/{overview.totalParticipants} siswa tuntas
            </p>
          </div>
          <div className="col-span-2 sm:col-span-1 bg-white rounded-2xl border border-slate-200/80 p-3.5">
            <p className="text-[11px] font-semibold text-slate-500">Perlu Tindak Lanjut</p>
            <p className="text-lg font-extrabold text-rose-700 mt-1">
              {overview.needsRevisionCount} soal
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {overview.ungradedEssayTotal > 0
                ? `${overview.ungradedEssayTotal} esai belum dikoreksi`
                : 'D < 0,2 (revisi/ganti)'}
            </p>
          </div>
        </div>
      )}

      {/* 8 Sub-Tabs */}
      <div
        role="tablist"
        aria-label="Kategori analisis butir soal dan laporan"
        className="flex items-center gap-1.5 overflow-x-auto pb-1"
      >
        {(
          [
            { id: 'PG', label: `PG (${data?.pgItems.length ?? 0})` },
            { id: 'PGK', label: `PG Kompleks (${data?.pgkItems.length ?? 0})` },
            { id: 'BS', label: `Benar/Salah (${data?.bsItems.length ?? 0})` },
            { id: 'JODOH', label: `Menjodohkan (${data?.jodohItems.length ?? 0})` },
            { id: 'ISIAN', label: `Isian / Cloze (${data?.isianItems?.length ?? 0})` },
            { id: 'ESAI', label: `Esai (${data?.esaiItems.length ?? 0})` },
            { id: 'SISWA', label: `Laporan Siswa (${data?.studentReports.length ?? 0})` },
            { id: 'KELAS', label: `Rekap Kelas (${data?.classRecaps.length ?? 0})` },
          ] as const
        ).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleChangeTab(t.id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? 'bg-emerald-700 text-white shadow-xs'
                  : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Filter & Search Toolbar inside active view */}
      {data && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder={
                tab === 'SISWA'
                  ? 'Cari nama siswa atau kelas...'
                  : tab === 'KELAS'
                  ? 'Cari nama rombel / kelas...'
                  : 'Cari nomor soal (#3) atau cuplikan soal...'
              }
              aria-label="Pencarian data analisis"
              className="w-full min-h-[38px] rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white pl-8 pr-3 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
          </div>
          {tab === 'SISWA' && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'Semua' },
                  { id: 'PASSED', label: 'Tuntas' },
                  { id: 'FAILED', label: 'Belum Tuntas' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setStudentFilter(f.id);
                    setPage(1);
                  }}
                  className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                    studentFilter === f.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab Panels */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
            <span>Menghitung analisis butir soal...</span>
          </div>
        ) : !data ? (
          <div className="py-16 px-4 text-center text-xs text-slate-400">
            Pilih jadwal ujian untuk menampilkan analisis butir soal.
          </div>
        ) : activeTotalCount === 0 ? (
          <EmptyAnalysisTabPanel
            hasActiveFilter={hasActiveFilter}
            emptyTitle="Belum ada data pada kategori ini."
            onResetFilter={resetFilters}
          />
        ) : (
          <>
            {/* PG */}
            {tab === 'PG' && (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2.5">No</th>
                        <th className="px-3 py-2.5">Cuplikan Soal</th>
                        <th className="px-3 py-2.5 text-center">Kunci</th>
                        <th className="px-3 py-2.5 text-center">Indeks P</th>
                        <th className="px-3 py-2.5 text-center">Daya Beda D</th>
                        <th className="px-3 py-2.5">Sebaran Opsi</th>
                        <th className="px-3 py-2.5">Pengecoh (&ge;5%)</th>
                        <th className="px-3 py-2.5">Rekomendasi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pgPage.items.map((i) => (
                        <tr key={i.question_id || i.no} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-bold text-slate-900">#{i.no}</td>
                          <td className="px-3 py-2.5 max-w-xs truncate text-slate-700" title={i.stem}>
                            {i.stem}
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono font-bold text-slate-900">
                            {i.correctKey}
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            <span className="font-semibold text-slate-900">{i.pIndex}</span>{' '}
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-semibold ${getDifficultyBadgeClass(
                                i.difficultyLabel
                              )}`}
                            >
                              {i.difficultyLabel}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-center font-mono text-slate-800">{i.dIndex}</td>
                          <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                            {Object.entries(i.distribution)
                              .map(([k, v]) => `${k}:${v}`)
                              .join(' · ') || '-'}
                          </td>
                          <td className="px-3 py-2.5 text-[11px] font-semibold text-indigo-700">
                            {i.distractorStatus || '-'}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${getRecommendationBadgeClass(
                                i.recommendation
                              )}`}
                            >
                              {i.recommendation}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {pgPage.items.map((i) => (
                    <div key={i.question_id || i.no} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold">
                            #{i.no}
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-800 text-[11px] font-mono font-bold">
                            Kunci {i.correctKey}
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${getRecommendationBadgeClass(
                            i.recommendation
                          )}`}
                        >
                          {i.recommendation}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 leading-relaxed">{i.stem}</p>
                      <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-50 rounded-xl p-2.5">
                        <div>
                          <span className="text-slate-400">Indeks P:</span>{' '}
                          <span className="font-bold text-slate-800">
                            {i.pIndex} ({i.difficultyLabel})
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Daya Beda D:</span>{' '}
                          <span className="font-mono font-bold text-slate-800">{i.dIndex}</span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-400">Sebaran:</span>{' '}
                          <span className="font-mono text-slate-700">
                            {Object.entries(i.distribution)
                              .map(([k, v]) => `${k}:${v}`)
                              .join(' · ') || '-'}
                          </span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-400">Pengecoh:</span>{' '}
                          <span className="font-semibold text-indigo-700">
                            {i.distractorStatus || '-'}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* PGK */}
            {tab === 'PGK' && (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2.5">No</th>
                        <th className="px-3 py-2.5">Soal</th>
                        <th className="px-3 py-2.5 text-center">Benar Tepat</th>
                        <th className="px-3 py-2.5 text-center">Indeks P</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pgkPage.items.map((i) => (
                        <tr key={i.question_id || i.no} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-bold text-slate-900">#{i.no}</td>
                          <td className="px-3 py-2.5 text-slate-700">{i.stem}</td>
                          <td className="px-3 py-2.5 text-center font-semibold">
                            {i.correctCount}/{i.totalN}
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            {i.pIndex}{' '}
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-semibold ${getDifficultyBadgeClass(
                                i.difficultyLabel
                              )}`}
                            >
                              {i.difficultyLabel}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {pgkPage.items.map((i) => (
                    <div key={i.question_id || i.no} className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold">
                          #{i.no}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold ${getDifficultyBadgeClass(
                            i.difficultyLabel
                          )}`}
                        >
                          P = {i.pIndex} ({i.difficultyLabel})
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">{i.stem}</p>
                      <p className="text-[11px] text-slate-500">
                        Menjawab tepat:{' '}
                        <span className="font-bold text-slate-800">
                          {i.correctCount}/{i.totalN}
                        </span>{' '}
                        peserta
                      </p>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* BS / JODOH / ISIAN */}
            {(tab === 'BS' || tab === 'JODOH' || tab === 'ISIAN') && (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2.5">No</th>
                        <th className="px-3 py-2.5">Soal</th>
                        <th className="px-3 py-2.5 text-center">Akurasi</th>
                        <th className="px-3 py-2.5 text-right">Siswa Keliru</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeWrongList.map((i) => (
                        <tr key={i.question_id || i.no} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-bold text-slate-900">#{i.no}</td>
                          <td className="px-3 py-2.5 text-slate-700">{i.stem}</td>
                          <td className="px-3 py-2.5 text-center font-bold text-slate-900">
                            {Math.round(i.pIndex * 100)}%{' '}
                            <span className="text-[11px] font-normal text-slate-400">
                              ({i.correctCount}/{i.totalN})
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                setWrongModal({
                                  title: `Siswa Keliru Soal #${i.no}`,
                                  names: i.wrongStudents,
                                })
                              }
                              className="min-h-[36px] px-3 py-1 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-semibold text-[11px] inline-flex items-center gap-1.5 transition-colors"
                            >
                              <Users className="w-3.5 h-3.5" /> {i.wrongStudents.length} siswa
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {activeWrongList.map((i) => (
                    <div key={i.question_id || i.no} className="p-4 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold">
                          #{i.no}
                        </span>
                        <span className="text-xs font-bold text-slate-800">
                          Akurasi {Math.round(i.pIndex * 100)}% ({i.correctCount}/{i.totalN})
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">{i.stem}</p>
                      <button
                        type="button"
                        onClick={() =>
                          setWrongModal({
                            title: `Siswa Keliru Soal #${i.no}`,
                            names: i.wrongStudents,
                          })
                        }
                        className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-semibold text-xs inline-flex items-center justify-center gap-1.5"
                      >
                        <Users className="w-3.5 h-3.5" /> Lihat {i.wrongStudents.length} Siswa Keliru
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* ESAI */}
            {tab === 'ESAI' && (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2.5">No</th>
                        <th className="px-3 py-2.5">Soal Esai</th>
                        <th className="px-3 py-2.5 text-center">Bobot Maks</th>
                        <th className="px-3 py-2.5 text-center">Rata-Rata Skor</th>
                        <th className="px-3 py-2.5 text-center">Belum Dikoreksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {esaiPage.items.map((i) => (
                        <tr key={i.question_id || i.no} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-bold text-slate-900">#{i.no}</td>
                          <td className="px-3 py-2.5 text-slate-700">{i.stem}</td>
                          <td className="px-3 py-2.5 text-center font-semibold">{i.weight}</td>
                          <td className="px-3 py-2.5 text-center font-bold text-emerald-700">
                            {i.avgScore}
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                i.ungradedCount > 0
                                  ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                  : 'bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {i.ungradedCount}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {esaiPage.items.map((i) => (
                    <div key={i.question_id || i.no} className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-lg bg-slate-900 text-white text-[11px] font-bold">
                          #{i.no}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-600">
                          Bobot Maks: {i.weight}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700">{i.stem}</p>
                      <div className="flex items-center justify-between text-xs bg-slate-50 rounded-xl p-2.5">
                        <span>
                          Rata-rata:{' '}
                          <strong className="text-emerald-700">{i.avgScore}</strong>
                        </span>
                        <span>
                          Belum dikoreksi:{' '}
                          <strong className={i.ungradedCount > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                            {i.ungradedCount}
                          </strong>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* SISWA */}
            {tab === 'SISWA' && (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2.5">Nama Siswa</th>
                        <th className="px-3 py-2.5">Kelas</th>
                        <th className="px-3 py-2.5 text-center">Benar</th>
                        <th className="px-3 py-2.5 text-center">Salah</th>
                        <th className="px-3 py-2.5 text-center">Nilai Akhir</th>
                        <th className="px-3 py-2.5">Status KKM</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentPage.items.map((s) => (
                        <tr key={s.attempt_id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-bold text-slate-900">{s.student_name}</td>
                          <td className="px-3 py-2.5 text-slate-600">{s.classroom_name}</td>
                          <td className="px-3 py-2.5 text-center text-emerald-700 font-bold">
                            {s.correct}
                          </td>
                          <td className="px-3 py-2.5 text-center text-rose-600 font-bold">{s.wrong}</td>
                          <td className="px-3 py-2.5 text-center font-extrabold text-slate-900">
                            {s.final_score}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${
                                s.passed
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {s.passed ? 'Tuntas' : 'Belum Tuntas'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {studentPage.items.map((s) => (
                    <div key={s.attempt_id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 truncate">{s.student_name}</p>
                          <p className="text-[11px] text-slate-500">{s.classroom_name}</p>
                        </div>
                        <span
                          className={`shrink-0 px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${
                            s.passed
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {s.passed ? 'Tuntas' : 'Belum Tuntas'}
                        </span>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-xl p-2 text-[11px]">
                        <div>
                          <span className="text-slate-400 block">Benar</span>
                          <span className="font-bold text-emerald-700">{s.correct}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Salah</span>
                          <span className="font-bold text-rose-600">{s.wrong}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Nilai</span>
                          <span className="font-extrabold text-slate-900">{s.final_score}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* KELAS */}
            {tab === 'KELAS' && (
              <>
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                      <tr>
                        <th className="px-3 py-2.5">Rombel / Kelas</th>
                        <th className="px-3 py-2.5 text-center">Peserta</th>
                        <th className="px-3 py-2.5 text-center">Rata-Rata</th>
                        <th className="px-3 py-2.5 text-center">Tertinggi</th>
                        <th className="px-3 py-2.5 text-center">Terendah</th>
                        <th className="px-3 py-2.5 text-center">Ketuntasan KKM</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {classPage.items.map((c: ClassRecapItem) => (
                        <tr key={c.classroom} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2.5 font-bold text-slate-900">{c.classroom}</td>
                          <td className="px-3 py-2.5 text-center">{c.count}</td>
                          <td className="px-3 py-2.5 text-center font-bold">{c.avg}</td>
                          <td className="px-3 py-2.5 text-center font-semibold text-emerald-700">
                            {c.highest}
                          </td>
                          <td className="px-3 py-2.5 text-center font-semibold text-rose-600">
                            {c.lowest}
                          </td>
                          <td className="px-3 py-2.5 text-center font-bold text-sky-700">
                            {c.passed}/{c.count} ({c.passRate}%)
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="md:hidden divide-y divide-slate-100">
                  {classPage.items.map((c: ClassRecapItem) => (
                    <div key={c.classroom} className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-slate-900">{c.classroom}</p>
                        <span className="px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-700 text-[11px] font-bold">
                          Tuntas {c.passed}/{c.count} ({c.passRate}%)
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-2 text-center bg-slate-50 rounded-xl p-2 text-[11px]">
                        <div>
                          <span className="text-slate-400 block">Peserta</span>
                          <span className="font-bold text-slate-800">{c.count}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Rata</span>
                          <span className="font-bold text-slate-900">{c.avg}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Maks</span>
                          <span className="font-bold text-emerald-700">{c.highest}</span>
                        </div>
                        <div>
                          <span className="text-slate-400 block">Min</span>
                          <span className="font-bold text-rose-600">{c.lowest}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* Pagination Footer */}
            {activePagination.totalItems > 15 && (
              <div className="border-t border-slate-100 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600 bg-slate-50/60">
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    Menampilkan{' '}
                    <strong className="text-slate-900">
                      {activePagination.startIndex + 1}–{activePagination.endIndex}
                    </strong>{' '}
                    dari <strong className="text-slate-900">{activePagination.totalItems}</strong> data
                  </span>
                  <select
                    aria-label="Jumlah baris per halaman"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                    className="min-h-[34px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700"
                  >
                    <option value={15}>15 / hal</option>
                    <option value={30}>30 / hal</option>
                    <option value={50}>50 / hal</option>
                  </select>
                </div>
                <div className="flex items-center gap-1.5 self-end sm:self-auto">
                  <button
                    type="button"
                    disabled={activePagination.currentPage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Halaman sebelumnya"
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="px-2.5 font-semibold text-slate-700">
                    Hal {activePagination.currentPage} / {activePagination.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={activePagination.currentPage >= activePagination.totalPages}
                    onClick={() =>
                      setPage((p) => Math.min(activePagination.totalPages, p + 1))
                    }
                    aria-label="Halaman berikutnya"
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Modal Daftar Siswa Keliru */}
      <WrongStudentsModal modal={wrongModal} onClose={() => setWrongModal(null)} />
    </div>
  );
}
