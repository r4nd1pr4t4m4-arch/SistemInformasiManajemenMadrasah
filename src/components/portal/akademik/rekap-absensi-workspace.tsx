'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Download,
  FileSpreadsheet,
  Loader2,
  Lock,
  LogIn,
  Printer,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import { AkademikErrorBanner, AkademikToast, useAkademikToast } from './akademik-ui';
import {
  buildExportPayload,
  exportRecapToPdf,
  exportRecapToXlsx,
  getExportTitle,
} from './rekap-absensi/export-helpers';
import { RecapFilterBar, RecapSummaryCards } from './rekap-absensi/recap-controls';
import { RecapTables } from './rekap-absensi/recap-tables';
import {
  computeGuruRecapStats,
  computeStudentRecapStats,
  getCurrentMonthValue,
  getMonthRange,
  PAGE_SIZE,
  SECTION_META,
  type DailyStudentRecapRow,
  type FilterOption,
  type RekapAbsensiSection,
  type SubjectStudentRecapRow,
  type TeacherRecapRow,
} from './rekap-absensi/types';

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function RekapAbsensiWorkspace({ section }: { section: RekapAbsensiSection }) {
  const initialMonth = useMemo(() => getCurrentMonthValue(), []);
  const initialRange = useMemo(() => getMonthRange(initialMonth), [initialMonth]);

  const tab = section;
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<'ok' | 'unauthenticated' | 'forbidden'>('ok');
  const [isGlobalRecapViewer, setIsGlobalRecapViewer] = useState(true);
  const [isPicketTeacher, setIsPicketTeacher] = useState(false);
  const { toast, showToast, dismissToast } = useAkademikToast();

  const [monthValue, setMonthValue] = useState(initialMonth);
  const [startDate, setStartDate] = useState(initialRange.start);
  const [endDate, setEndDate] = useState(initialRange.end);
  const [classroomId, setClassroomId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [teacherId, setTeacherId] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [teacherRecap, setTeacherRecap] = useState<TeacherRecapRow[]>([]);
  const [dailyStudentRecap, setDailyStudentRecap] = useState<DailyStudentRecapRow[]>([]);
  const [subjectStudentRecap, setSubjectStudentRecap] = useState<SubjectStudentRecapRow[]>([]);
  const [classrooms, setClassrooms] = useState<FilterOption[]>([]);
  const [subjects, setSubjects] = useState<FilterOption[]>([]);
  const [teachers, setTeachers] = useState<FilterOption[]>([]);

  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const exportingPdfRef = useRef(false);

  const isMissingDate = !startDate || !endDate;
  const isInvalidRange = Boolean(startDate && endDate && startDate > endDate);

  const loadData = useCallback(
    async (isManualRefresh = false) => {
      if (!startDate || !endDate || startDate > endDate) {
        setLoading(false);
        setRefreshing(false);
        return;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      const currentRequestId = ++requestIdRef.current;
      if (isManualRefresh || hasLoadedOnceRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        const params = new URLSearchParams({ startDate, endDate });
        if (tab !== 'guru' && classroomId) params.set('classroomId', classroomId);
        if (tab === 'siswa-mapel' && subjectId) params.set('subjectId', subjectId);
        if (tab !== 'siswa-harian' && teacherId) params.set('teacherId', teacherId);

        const res = await fetch(`/api/akademik/rekap-absensi?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await parseJsonSafe(res);
        if (currentRequestId !== requestIdRef.current) return;

        if (res.status === 401) {
          clearPortalSessionCache();
          setAuthStatus('unauthenticated');
          setLoadError(
            typeof data.error === 'string'
              ? data.error
              : 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
          );
          return;
        }

        if (res.status === 403) {
          setAuthStatus('forbidden');
          setLoadError(
            typeof data.error === 'string'
              ? data.error
              : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk halaman ini.'
          );
          return;
        }

        if (!res.ok) {
          throw new Error(
            typeof data.error === 'string' ? data.error : 'Gagal memuat rekapitulasi absensi.'
          );
        }

        hasLoadedOnceRef.current = true;
        setAuthStatus('ok');
        setLoadError(null);
        setIsGlobalRecapViewer(
          typeof data.isGlobalRecapViewer === 'boolean' ? data.isGlobalRecapViewer : true
        );
        setIsPicketTeacher(Boolean(data.isPicketTeacher));
        setTeacherRecap(
          Array.isArray(data.teacherRecap) ? (data.teacherRecap as TeacherRecapRow[]) : []
        );
        setDailyStudentRecap(
          Array.isArray(data.dailyStudentRecap)
            ? (data.dailyStudentRecap as DailyStudentRecapRow[])
            : []
        );
        setSubjectStudentRecap(
          Array.isArray(data.subjectStudentRecap)
            ? (data.subjectStudentRecap as SubjectStudentRecapRow[])
            : []
        );
        const filtersObj =
          data.filters && typeof data.filters === 'object'
            ? (data.filters as Record<string, unknown>)
            : {};
        setClassrooms(
          Array.isArray(filtersObj.classrooms) ? (filtersObj.classrooms as FilterOption[]) : []
        );
        setSubjects(
          Array.isArray(filtersObj.subjects) ? (filtersObj.subjects as FilterOption[]) : []
        );
        setTeachers(
          Array.isArray(filtersObj.teachers) ? (filtersObj.teachers as FilterOption[]) : []
        );
      } catch (err) {
        if (
          (err instanceof DOMException && err.name === 'AbortError') ||
          controller.signal.aborted ||
          currentRequestId !== requestIdRef.current
        ) {
          return;
        }
        setLoadError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
      } finally {
        if (currentRequestId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [startDate, endDate, classroomId, subjectId, teacherId, tab]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => {
      clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadData]);

  const filteredGuru = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return teacherRecap;
    return teacherRecap.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) || (r.nip || '').toLowerCase().includes(q)
    );
  }, [teacherRecap, search]);

  const filteredDailyStudent = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dailyStudentRecap;
    return dailyStudentRecap.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        (r.nis || '').toLowerCase().includes(q) ||
        (r.nisn || '').toLowerCase().includes(q) ||
        r.classroom_name.toLowerCase().includes(q)
    );
  }, [dailyStudentRecap, search]);

  const filteredSubjectStudent = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return subjectStudentRecap;
    return subjectStudentRecap.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        (r.nis || '').toLowerCase().includes(q) ||
        r.subject_name.toLowerCase().includes(q) ||
        r.teacher_name.toLowerCase().includes(q) ||
        r.classroom_name.toLowerCase().includes(q)
    );
  }, [subjectStudentRecap, search]);

  function handleExportXlsx() {
    const payload = buildExportPayload({
      section: tab,
      startDate,
      endDate,
      filteredGuru,
      filteredDailyStudent,
      filteredSubjectStudent,
    });
    if (payload.rows.length === 0) {
      showToast('error', 'Tidak ada data pada periode ini untuk diekspor ke Excel.');
      return;
    }
    try {
      exportRecapToXlsx(payload);
      showToast('success', 'File Excel berhasil diunduh.');
    } catch {
      showToast('error', 'Gagal mengekspor data ke Excel.');
    }
  }

  async function handleExportPdf() {
    if (exportingPdfRef.current) return;
    const payload = buildExportPayload({
      section: tab,
      startDate,
      endDate,
      filteredGuru,
      filteredDailyStudent,
      filteredSubjectStudent,
    });
    if (payload.rows.length === 0) {
      showToast('error', 'Tidak ada data pada periode ini untuk diekspor ke PDF.');
      return;
    }
    exportingPdfRef.current = true;
    setExportingPdf(true);
    try {
      await exportRecapToPdf({ payload, section, startDate, endDate });
      showToast('success', 'File PDF berhasil diunduh.');
    } catch {
      showToast('error', 'Gagal membuat file PDF.');
    } finally {
      exportingPdfRef.current = false;
      setExportingPdf(false);
    }
  }

  const activeRowsCount =
    tab === 'guru'
      ? filteredGuru.length
      : tab === 'siswa-harian'
      ? filteredDailyStudent.length
      : filteredSubjectStudent.length;

  const totalPages = Math.max(1, Math.ceil(activeRowsCount / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;

  const pagedGuru = useMemo(
    () => filteredGuru.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredGuru, pageStart]
  );
  const pagedDailyStudent = useMemo(
    () => filteredDailyStudent.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredDailyStudent, pageStart]
  );
  const pagedSubjectStudent = useMemo(
    () => filteredSubjectStudent.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredSubjectStudent, pageStart]
  );

  const guruStats = useMemo(() => computeGuruRecapStats(filteredGuru), [filteredGuru]);
  const dailyStudentStats = useMemo(
    () => computeStudentRecapStats(filteredDailyStudent),
    [filteredDailyStudent]
  );
  const subjectStudentStats = useMemo(
    () => computeStudentRecapStats(filteredSubjectStudent),
    [filteredSubjectStudent]
  );

  const hasCustomFilter =
    monthValue !== initialMonth ||
    startDate !== initialRange.start ||
    endDate !== initialRange.end ||
    Boolean(classroomId) ||
    Boolean(subjectId) ||
    Boolean(teacherId) ||
    Boolean(search.trim());

  function handleResetFilters() {
    setMonthValue(initialMonth);
    setStartDate(initialRange.start);
    setEndDate(initialRange.end);
    setClassroomId('');
    setSubjectId('');
    setTeacherId('');
    setSearch('');
    setPage(1);
  }

  const sectionMeta = SECTION_META[tab];
  const disableActions = loading || activeRowsCount === 0 || isInvalidRange || isMissingDate;

  if (authStatus === 'unauthenticated') {
    const nextPath = `/portal/akademik/rekap-absensi/${section}`;
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">Sesi Login Berakhir</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Silakan login kembali untuk melanjutkan akses ke Rekapitulasi Absensi.'}
            </p>
          </div>
          <div className="flex justify-center pt-1">
            <Link
              href={`/login?next=${encodeURIComponent(nextPath)}`}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
            >
              <LogIn className="w-4 h-4" /> Masuk Kembali
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (authStatus === 'forbidden') {
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">Akses Ditolak</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Peran akun Anda tidak memiliki izin untuk mengakses modul ini.'}
            </p>
          </div>
          <div className="flex justify-center pt-1">
            <Link
              href="/portal"
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
            >
              Kembali ke Beranda Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-7xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 print:hidden">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              {sectionMeta.heading}
            </h1>
            {tab === 'guru' && !isGlobalRecapViewer && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                Rekap Pribadi
              </span>
            )}
            {tab === 'siswa-harian' && !isGlobalRecapViewer && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                {isPicketTeacher ? 'Mode Guru Piket' : 'Cakupan Kelas / Siswa Binaan'}
              </span>
            )}
            {tab === 'siswa-mapel' && !isGlobalRecapViewer && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                Cakupan Mapel / Kelas Ampuan
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-relaxed">
            {sectionMeta.description}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={loading || refreshing || isInvalidRange || isMissingDate}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memuat...' : 'Muat Ulang'}
          </button>
          <button
            type="button"
            onClick={handleExportXlsx}
            disabled={disableActions}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 disabled:opacity-50 transition shadow-sm cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export .xlsx
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            disabled={disableActions || exportingPdf}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-50 transition shadow-sm cursor-pointer"
          >
            {exportingPdf ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            Download PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            disabled={disableActions}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Cetak
          </button>
        </div>
      </div>

      <AkademikToast toast={toast} onDismiss={dismissToast} />
      <AkademikErrorBanner error={loadError} onRetry={() => void loadData(true)} />

      {/* Print Header */}
      <div className="hidden print:block border-b border-slate-300 pb-3 mb-4">
        <h2 className="text-lg font-bold text-slate-900">
          {getExportTitle(tab, startDate, endDate)}
        </h2>
        <p className="text-xs text-slate-600">
          Periode: {startDate} s.d. {endDate}
        </p>
      </div>

      <RecapSummaryCards
        tab={tab}
        guruStats={guruStats}
        dailyStudentStats={dailyStudentStats}
        subjectStudentStats={subjectStudentStats}
      />

      <RecapFilterBar
        tab={tab}
        monthValue={monthValue}
        startDate={startDate}
        endDate={endDate}
        classroomId={classroomId}
        subjectId={subjectId}
        teacherId={teacherId}
        search={search}
        classrooms={classrooms}
        subjects={subjects}
        teachers={teachers}
        isGlobalRecapViewer={isGlobalRecapViewer}
        isInvalidRange={isInvalidRange}
        isMissingDate={isMissingDate}
        hasCustomFilter={hasCustomFilter}
        activeRowsCount={activeRowsCount}
        onMonthChange={(month, start, end) => {
          setMonthValue(month);
          if (month) {
            setStartDate(start);
            setEndDate(end);
            setPage(1);
          }
        }}
        onStartDateChange={(value) => {
          setMonthValue('');
          setStartDate(value);
          setPage(1);
        }}
        onEndDateChange={(value) => {
          setMonthValue('');
          setEndDate(value);
          setPage(1);
        }}
        onClassroomChange={(value) => {
          setClassroomId(value);
          setPage(1);
        }}
        onSubjectChange={(value) => {
          setSubjectId(value);
          setPage(1);
        }}
        onTeacherChange={(value) => {
          setTeacherId(value);
          setPage(1);
        }}
        onSearchChange={(value) => {
          setSearch(value);
          setPage(1);
        }}
        onResetFilters={handleResetFilters}
      />

      <RecapTables
        tab={tab}
        loading={loading}
        refreshing={refreshing}
        startDate={startDate}
        endDate={endDate}
        hasCustomFilter={hasCustomFilter}
        onResetFilters={handleResetFilters}
        pagedGuru={pagedGuru}
        pagedDailyStudent={pagedDailyStudent}
        pagedSubjectStudent={pagedSubjectStudent}
        activeRowsCount={activeRowsCount}
        currentPage={currentPage}
        totalPages={totalPages}
        pageStart={pageStart}
        onPrevPage={() => setPage((p) => Math.max(1, p - 1))}
        onNextPage={() => setPage((p) => Math.min(totalPages, p + 1))}
      />
    </div>
  );
}
