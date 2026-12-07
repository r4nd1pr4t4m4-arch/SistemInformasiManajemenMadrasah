'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  AlertCircle,
  Award,
  BookOpen,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  FileText,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { LoadingState, PermissionDeniedState } from '@/components/ui/state-views';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import {
  exportAssessmentToPdf,
  exportAssessmentToXlsx,
} from '@/lib/domain/penilaian-export';

interface ScoreItem {
  label: string;
  score: number | null;
}

interface ExamSummary {
  score: number | null;
  remedial_score: number | null;
  enrichment_score: number | null;
  effective_score?: number | null;
  notes: string | null;
}

interface SubjectGrades {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  kkm: number;
  formatif: Array<{
    chapterLabel: string;
    items: ScoreItem[];
    average: number | null;
  }>;
  formatifAverage?: number | null;
  sumatif: {
    items: ScoreItem[];
    average: number | null;
  };
  praktik: {
    items: ScoreItem[];
    average: number | null;
  };
  sts: ExamSummary | null;
  sas: ExamSummary | null;
  raportScore?: number | null;
}

interface StudentGradesWorkspaceProps {
  scope: 'siswa' | 'orang-tua';
}

function canAccessGradesScope(
  scope: 'siswa' | 'orang-tua',
  roles: readonly string[]
): boolean {
  if (roles.length === 0) return false;
  if (roles.includes('SUPERADMIN')) return true;
  if (scope === 'siswa') return roles.includes('SISWA');
  return roles.includes('ORANG_TUA');
}

function ScoreBadge({
  score,
  kkm,
}: {
  score: number | null | undefined;
  kkm: number;
}) {
  if (score === null || score === undefined) {
    return <span className="text-slate-400 font-semibold">-</span>;
  }
  const passed = score >= kkm;
  return (
    <span
      className={`font-bold tabular-nums ${passed ? 'text-emerald-700' : 'text-rose-600'}`}
    >
      {score}
    </span>
  );
}

function SubjectGradesDetailModal({
  sub,
  onClose,
}: {
  sub: SubjectGrades;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const hasRaport = sub.raportScore !== null && sub.raportScore !== undefined;
  const raportPassed = hasRaport && (sub.raportScore ?? 0) >= sub.kkm;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="subject-grades-modal-title"
      aria-describedby="subject-grades-modal-desc"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div
        ref={dialogRef}
        className="bg-white w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col overflow-hidden my-auto"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-0.5 rounded-md bg-slate-100 font-mono text-[11px] font-semibold text-slate-600">
                {sub.subjectCode}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[11px] font-semibold tabular-nums">
                KKM: {sub.kkm}
              </span>
              {hasRaport && (
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
                    raportPassed
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-rose-100 text-rose-800'
                  }`}
                >
                  <CheckCircle2 className="w-3 h-3" />
                  Raport: {sub.raportScore} ({raportPassed ? 'Tuntas' : 'Di Bawah KKM'})
                </span>
              )}
            </div>
            <h2
              id="subject-grades-modal-title"
              className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words"
            >
              {sub.subjectName}
            </h2>
            <p id="subject-grades-modal-desc" className="text-xs text-slate-500">
              Rincian lengkap komponen Formatif, Sumatif, Praktik, STS, dan SAS.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup rincian nilai"
            className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto flex-1 min-h-0 text-xs">
          {/* Formatif */}
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="font-bold text-slate-900">Formatif (Lingkup BAB)</p>
              <span className="text-[11px] font-bold text-emerald-700 tabular-nums">
                Rata-rata: {sub.formatifAverage ?? '-'}
              </span>
            </div>
            {sub.formatif.length === 0 ? (
              <p className="text-slate-400 italic">Belum ada data formatif.</p>
            ) : (
              <div className="space-y-2.5">
                {sub.formatif.map((ch, chIdx) => (
                  <div key={`${ch.chapterLabel}-${chIdx}`} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 font-semibold text-slate-700">
                      <span className="break-words">{ch.chapterLabel}</span>
                      <span className="text-emerald-700 shrink-0 tabular-nums">
                        Rata: {ch.average ?? '-'}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {ch.items.map((it, itIdx) => (
                        <span
                          key={`${it.label}-${itIdx}`}
                          className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px]"
                        >
                          {it.label}: <ScoreBadge score={it.score} kkm={sub.kkm} />
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Sumatif & Praktik */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-slate-900">Sumatif</p>
                <span className="text-[11px] font-bold text-emerald-700 tabular-nums">
                  Rata: {sub.sumatif.average ?? '-'}
                </span>
              </div>
              {sub.sumatif.items.length === 0 ? (
                <p className="text-slate-400 italic">Belum ada data sumatif.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {sub.sumatif.items.map((it, idx) => (
                    <span
                      key={`${it.label}-${idx}`}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px]"
                    >
                      {it.label}: <ScoreBadge score={it.score} kkm={sub.kkm} />
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-slate-900">Praktik</p>
                <span className="text-[11px] font-bold text-emerald-700 tabular-nums">
                  Rata: {sub.praktik.average ?? '-'}
                </span>
              </div>
              {sub.praktik.items.length === 0 ? (
                <p className="text-slate-400 italic">Belum ada data praktik.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {sub.praktik.items.map((it, idx) => (
                    <span
                      key={`${it.label}-${idx}`}
                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px]"
                    >
                      {it.label}: <ScoreBadge score={it.score} kkm={sub.kkm} />
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* STS & SAS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                { title: 'STS (Tengah Semester)', exam: sub.sts },
                { title: 'SAS (Akhir Semester)', exam: sub.sas },
              ] as const
            ).map(({ title, exam }) => (
              <div
                key={title}
                className="rounded-2xl border border-slate-200 bg-white p-4 space-y-1.5"
              >
                <p className="font-bold text-slate-900">{title}</p>
                {!exam || exam.score === null ? (
                  <p className="text-slate-400 italic">Belum ada nilai.</p>
                ) : (
                  <div className="space-y-1 text-[11px] tabular-nums">
                    <p>
                      Nilai Utama: <ScoreBadge score={exam.score} kkm={sub.kkm} />
                    </p>
                    {exam.remedial_score !== null && (
                      <p>
                        Remedial: <strong>{exam.remedial_score}</strong>
                      </p>
                    )}
                    {exam.enrichment_score !== null && (
                      <p>
                        Pengayaan: <strong>{exam.enrichment_score}</strong>
                      </p>
                    )}
                    {exam.effective_score !== null &&
                      exam.effective_score !== undefined &&
                      exam.effective_score !== exam.score && (
                        <p className="text-emerald-700 font-semibold">
                          Nilai Akhir Efektif: {exam.effective_score}
                        </p>
                      )}
                    {exam.notes && (
                      <p className="text-slate-600 bg-slate-50 rounded-xl px-2.5 py-1.5 break-words mt-1">
                        Catatan: {exam.notes}
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function StudentGradesWorkspace({ scope }: StudentGradesWorkspaceProps) {
  const pathname = usePathname();
  const { user: sessionUser, roles: sessionRoles, loading: sessionLoading } = usePortalSession();
  const sessionUserId = sessionUser?.userId ?? null;
  const isClientScopeAuthorized =
    sessionLoading || !sessionUser || canAccessGradesScope(scope, sessionRoles);

  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [academicYear, setAcademicYear] = useState<{ name: string; semester: string } | null>(null);
  const [students, setStudents] = useState<
    Array<{ id: string; full_name: string; nis: string | null }>
  >([]);
  const [requestedStudentId, setRequestedStudentId] = useState<string>('');
  const [selectedStudent, setSelectedStudent] = useState<{
    id: string;
    full_name: string;
    nis: string | null;
  } | null>(null);
  const [classroom, setClassroom] = useState<{
    id: string;
    name: string;
    grade_level: string;
  } | null>(null);
  const [subjects, setSubjects] = useState<SubjectGrades[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [kkmFilter, setKkmFilter] = useState<'ALL' | 'PASSED' | 'BELOW' | 'PENDING'>('ALL');
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null);
  const [exportingMode, setExportingMode] = useState<'pdf' | 'xlsx' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [surveyGate, setSurveyGate] = useState<{
    blocked: boolean;
    missingStudentSurvey: boolean;
    missingParentSurvey: boolean;
    message: string | null;
    periodTitle: string | null;
    surveyPath?: string;
  } | null>(null);
  const requestSeqRef = useRef(0);

  const applyGradesData = useCallback((data: Record<string, unknown>) => {
    setAcademicYear(data.academicYear as { name: string; semester: string } | null);
    setStudents(
      Array.isArray(data.students)
        ? (data.students as Array<{ id: string; full_name: string; nis: string | null }>)
        : []
    );
    setSelectedStudent(
      (data.selectedStudent as { id: string; full_name: string; nis: string | null } | null) ??
        null
    );
    setClassroom(
      (data.classroom as { id: string; name: string; grade_level: string } | null) ?? null
    );
    setSubjects(Array.isArray(data.subjects) ? (data.subjects as SubjectGrades[]) : []);
    setHasLoadedOnce(true);
  }, []);

  useEffect(() => {
    if (sessionLoading || !sessionUserId || !isClientScopeAuthorized) return;

    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    const params = new URLSearchParams({ scope });
    if (requestedStudentId) params.set('studentId', requestedStudentId);

    Promise.all([
      fetch(`/api/penilaian/student-view?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      }).then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const err = new Error(json?.error || 'Gagal memuat data nilai.') as Error & {
            status?: number;
          };
          err.status = res.status;
          throw err;
        }
        return json as Record<string, unknown>;
      }),
      fetch(`/api/survei/completion-check?${params.toString()}`, {
        cache: 'no-store',
        signal: controller.signal,
      })
        .then(async (res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
      .then(([data, gateData]) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) return;
        setError(null);
        setErrorStatus(null);
        applyGradesData(data);
        setSurveyGate(gateData && gateData.blocked ? gateData : null);
      })
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (seq !== requestSeqRef.current) return;
        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : null;
        if (status === 401 || status === 403) {
          if (status === 401) clearPortalSessionCache();
          setSubjects([]);
          setSelectedStudent(null);
          setSelectedSubjectId(null);
        }
        setErrorStatus(status);
        setError(err instanceof Error ? err.message : 'Terjadi kesalahan.');
      })
      .finally(() => {
        if (!controller.signal.aborted && seq === requestSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [
    scope,
    requestedStudentId,
    reloadTick,
    applyGradesData,
    sessionLoading,
    sessionUserId,
    isClientScopeAuthorized,
  ]);

  const filteredSubjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return subjects.filter((s) => {
      const hasRaport = s.raportScore !== null && s.raportScore !== undefined;
      if (kkmFilter === 'PASSED' && (!hasRaport || (s.raportScore ?? 0) < s.kkm)) return false;
      if (kkmFilter === 'BELOW' && (!hasRaport || (s.raportScore ?? 0) >= s.kkm)) return false;
      if (kkmFilter === 'PENDING' && hasRaport) return false;
      if (q) {
        return (
          s.subjectName.toLowerCase().includes(q) || s.subjectCode.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [subjects, searchQuery, kkmFilter]);

  const selectedSubject = useMemo(
    () =>
      selectedSubjectId
        ? subjects.find((s) => s.subjectId === selectedSubjectId) ?? null
        : null,
    [subjects, selectedSubjectId]
  );

  const summaryStats = useMemo(() => {
    const withRaport = subjects.filter(
      (s) => s.raportScore !== null && s.raportScore !== undefined
    );
    const passedCount = withRaport.filter((s) => (s.raportScore ?? 0) >= s.kkm).length;
    const belowCount = withRaport.length - passedCount;
    const pendingCount = subjects.length - withRaport.length;
    const avgRaport =
      withRaport.length > 0
        ? Math.round(
            (withRaport.reduce((acc, s) => acc + (s.raportScore ?? 0), 0) / withRaport.length) *
              100
          ) / 100
        : null;
    return {
      totalSubjects: subjects.length,
      raportReady: withRaport.length,
      passedCount,
      avgRaport,
      filterCounts: {
        ALL: subjects.length,
        PASSED: passedCount,
        BELOW: belowCount,
        PENDING: pendingCount,
      },
    };
  }, [subjects]);

  function resetFilters() {
    setSearchQuery('');
    setKkmFilter('ALL');
  }

  function buildExportPayload() {
    const headers = [
      'Mata Pelajaran',
      'KKM',
      'Rata Formatif',
      'Rata Sumatif',
      'STS',
      'Remedial STS',
      'SAS',
      'Remedial SAS',
      'Rata Praktik',
      'Raport',
    ];
    const rows = subjects.map((s) => [
      s.subjectName,
      s.kkm,
      s.formatifAverage ?? '-',
      s.sumatif.average ?? '-',
      s.sts?.score ?? '-',
      s.sts?.remedial_score ?? '-',
      s.sas?.score ?? '-',
      s.sas?.remedial_score ?? '-',
      s.praktik.average ?? '-',
      s.raportScore ?? '-',
    ]);
    return {
      fileName: `rekap-nilai-${selectedStudent?.full_name || 'siswa'}`.replace(
        /[^a-zA-Z0-9-_]/g,
        '_'
      ),
      title: `Rekapitulasi Nilai — ${selectedStudent?.full_name || ''}`,
      subtitle: `Kelas ${classroom?.name || '-'} | TA ${academicYear?.name || ''} (${academicYear?.semester || ''})`,
      headers,
      rows,
    };
  }

  async function handleExport(mode: 'pdf' | 'xlsx') {
    if (exportingMode || subjects.length === 0 || surveyGate?.blocked) return;
    setExportingMode(mode);
    setExportError(null);
    try {
      const payload = buildExportPayload();
      if (mode === 'pdf') {
        await Promise.resolve(exportAssessmentToPdf(payload));
      } else {
        await Promise.resolve(exportAssessmentToXlsx(payload));
      }
    } catch {
      setExportError(
        `Gagal mengekspor rekap nilai ke ${mode.toUpperCase()}. Silakan coba lagi.`
      );
    } finally {
      setExportingMode(null);
    }
  }

  const isUnauthenticated = !sessionLoading && !sessionUserId;
  const effectiveError = isUnauthenticated
    ? 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
    : error;
  const effectiveErrorStatus = isUnauthenticated ? 401 : errorStatus;
  const isInitialLoading = (loading || sessionLoading) && !hasLoadedOnce && !effectiveError;
  const isRefreshing = loading && hasLoadedOnce;
  const loginHref = pathname ? `/login?next=${encodeURIComponent(pathname)}` : '/login';
  const hasFilter = searchQuery.trim().length > 0 || kkmFilter !== 'ALL';

  if (!sessionLoading && !isClientScopeAuthorized) {
    return (
      <div className="py-4">
        <PermissionDeniedState currentRoles={sessionRoles} />
      </div>
    );
  }

  if (isInitialLoading) {
    return (
      <LoadingState
        variant="skeleton"
        rows={6}
        title="Memuat data nilai & rapor..."
      />
    );
  }

  if (effectiveError && effectiveErrorStatus === 403) {
    return (
      <div className="py-4">
        <PermissionDeniedState description={effectiveError} currentRoles={sessionRoles} />
      </div>
    );
  }

  if (effectiveError) {
    return (
      <div
        role="alert"
        className="max-w-3xl mx-auto rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="flex items-start sm:items-center gap-2 min-w-0">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 sm:mt-0" />
          <span className="leading-relaxed break-words">{effectiveError}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {effectiveErrorStatus === 401 && (
            <Link
              href={loginHref}
              className="min-h-[40px] inline-flex items-center px-3.5 py-2 rounded-xl bg-rose-700 text-white font-semibold hover:bg-rose-800 transition"
            >
              Masuk Kembali
            </Link>
          )}
          {effectiveErrorStatus !== 401 && (
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                setError(null);
                setErrorStatus(null);
                setReloadTick((t) => t + 1);
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-rose-200 font-semibold hover:bg-rose-100/60 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5 pb-6 min-w-0 overflow-x-clip">
      {/* Header Card */}
      <div className="glass-card rounded-3xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-full">
            <Award className="w-3.5 h-3.5" />
            <span>
              {scope === 'siswa' ? 'Rekap Nilai Saya (Read-Only)' : 'Rekap Nilai Anak (Read-Only)'}
            </span>
          </div>
          <h1 className="text-base sm:text-lg font-bold text-slate-900 break-words">
            {selectedStudent?.full_name || 'Data Siswa'}{' '}
            <span className="text-slate-400 font-normal">—</span>{' '}
            <span className="text-emerald-700">
              {classroom ? `Kelas ${classroom.name}` : 'Belum Masuk Rombel'}
            </span>
          </h1>
          {academicYear && (
            <p className="text-xs text-slate-500">
              Tahun Ajaran {academicYear.name} ({academicYear.semester})
              {selectedStudent?.nis ? ` • NIS: ${selectedStudent.nis}` : ''}
            </p>
          )}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          {students.length > 1 && (
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <label
                htmlFor="student-switcher"
                className="text-xs font-semibold text-slate-600 shrink-0"
              >
                {scope === 'orang-tua' ? 'Anak:' : 'Siswa:'}
              </label>
              <select
                id="student-switcher"
                disabled={loading}
                value={requestedStudentId || selectedStudent?.id || ''}
                aria-label="Pilih siswa"
                onChange={(e) => {
                  setLoading(true);
                  setHasLoadedOnce(false);
                  setExportError(null);
                  setSurveyGate(null);
                  setSearchQuery('');
                  setKkmFilter('ALL');
                  setSelectedSubjectId(null);
                  setRequestedStudentId(e.target.value);
                }}
                className="flex-1 sm:w-auto min-h-[42px] sm:min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-sm sm:text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-100"
              >
                {students.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.full_name} {st.nis ? `(${st.nis})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {subjects.length > 0 && !surveyGate?.blocked && (
              <>
                <button
                  type="button"
                  disabled={Boolean(exportingMode)}
                  aria-busy={exportingMode === 'pdf' || undefined}
                  onClick={() => void handleExport('pdf')}
                  className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 disabled:opacity-50 text-xs font-semibold transition"
                >
                  {exportingMode === 'pdf' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileText className="w-3.5 h-3.5" />
                  )}
                  <span>PDF</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(exportingMode)}
                  aria-busy={exportingMode === 'xlsx' || undefined}
                  onClick={() => void handleExport('xlsx')}
                  className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 text-xs font-semibold transition"
                >
                  {exportingMode === 'xlsx' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                  )}
                  <span>XLSX</span>
                </button>
              </>
            )}
            <button
              type="button"
              disabled={loading}
              aria-busy={loading || undefined}
              onClick={() => {
                setLoading(true);
                setError(null);
                setErrorStatus(null);
                setReloadTick((t) => t + 1);
              }}
              className="flex-1 sm:flex-initial min-h-[42px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 disabled:opacity-50 text-xs font-semibold transition"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isRefreshing ? 'Menyegarkan...' : 'Segarkan'}</span>
            </button>
          </div>
        </div>
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 flex items-center justify-between gap-2"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="break-words">{exportError}</span>
          </span>
          <button
            type="button"
            onClick={() => setExportError(null)}
            aria-label="Tutup pesan gagal ekspor"
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg hover:bg-rose-100 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Gerbang Blokir Sementara Survei Evaluasi Akhir Semester */}
      {surveyGate?.blocked ? (
        <div className="rounded-2xl border border-amber-200 bg-white p-6 shadow-sm space-y-5">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
              <Lock className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wide text-amber-700">
                Prasyarat Administrasi Survei Evaluasi
              </p>
              <h2 className="mt-0.5 text-base font-bold text-slate-900">
                {surveyGate.periodTitle || 'Survei Evaluasi Akhir Semester'}
              </h2>
              <p className="mt-1 text-sm text-slate-600">{surveyGate.message}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div
              className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
                surveyGate.missingStudentSurvey
                  ? 'border-amber-200 bg-amber-50/70 text-amber-900'
                  : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
              }`}
            >
              <span className="font-semibold">Survei Evaluasi Siswa</span>
              <span className="inline-flex items-center gap-1 text-xs font-bold">
                {surveyGate.missingStudentSurvey ? (
                  <>
                    <Clock className="h-3.5 w-3.5" /> Belum Tuntas
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" /> Tuntas
                  </>
                )}
              </span>
            </div>

            {scope === 'orang-tua' && (
              <div
                className={`flex items-center justify-between rounded-xl border px-4 py-3 text-sm ${
                  surveyGate.missingParentSurvey
                    ? 'border-amber-200 bg-amber-50/70 text-amber-900'
                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                }`}
              >
                <span className="font-semibold">Survei Orang Tua / Wali</span>
                <span className="inline-flex items-center gap-1 text-xs font-bold">
                  {surveyGate.missingParentSurvey ? (
                    <>
                      <Clock className="h-3.5 w-3.5" /> Belum Tuntas
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5" /> Tuntas
                    </>
                  )}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {((scope === 'siswa' && surveyGate.missingStudentSurvey) ||
              (scope === 'orang-tua' && surveyGate.missingParentSurvey)) && (
              <Link
                href={
                  surveyGate.surveyPath ||
                  (scope === 'siswa'
                    ? '/portal/siswa/survei'
                    : '/portal/orang-tua/survei')
                }
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-emerald-700"
              >
                <ClipboardCheck className="h-4 w-4" />
                {scope === 'siswa'
                  ? 'Isi Survei Siswa Sekarang'
                  : 'Isi Survei Orang Tua Sekarang'}
              </Link>
            )}
            <p className="text-xs text-slate-500">
              Halaman nilai & rapor akan langsung terbuka otomatis segera setelah
              status berubah menjadi <strong>TUNTAS</strong>.
            </p>
          </div>
        </div>
      ) : (
        <>

      {/* Summary Stats & Search */}
      {subjects.length > 0 && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="glass-card rounded-2xl p-4">
            <p className="text-[11px] font-semibold text-slate-500">Total Mata Pelajaran</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5 tabular-nums">
              {summaryStats.totalSubjects}
            </p>
          </div>
          <div className="glass-card rounded-2xl p-4">
            <p className="text-[11px] font-semibold text-slate-500">Nilai Raport Tersedia</p>
            <p className="text-lg font-bold text-emerald-700 mt-0.5 tabular-nums">
              {summaryStats.raportReady}{' '}
              <span className="text-xs font-normal text-slate-400">
                / {summaryStats.totalSubjects}
              </span>
            </p>
          </div>
          <div className="glass-card rounded-2xl p-4">
            <p className="text-[11px] font-semibold text-slate-500">Tuntas KKM (Raport)</p>
            <p className="text-lg font-bold text-emerald-700 mt-0.5 tabular-nums">
              {summaryStats.passedCount}
            </p>
          </div>
          <div className="glass-card rounded-2xl p-4">
            <p className="text-[11px] font-semibold text-slate-500">Rata-rata Raport</p>
            <p className="text-lg font-bold text-slate-900 mt-0.5 tabular-nums">
              {summaryStats.avgRaport ?? '-'}
            </p>
          </div>
        </div>
      )}

      {subjects.length > 0 && (
        <div className="glass-card rounded-2xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari mata pelajaran atau kode mapel..."
                aria-label="Cari mata pelajaran"
                className="w-full min-h-[42px] sm:min-h-[40px] pl-9 pr-10 py-2 rounded-xl border border-slate-200 bg-white text-sm sm:text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div
              role="group"
              aria-label="Filter status KKM"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:overflow-visible shrink-0"
            >
              {(
                [
                  { key: 'ALL', label: 'Semua' },
                  { key: 'PASSED', label: 'Tuntas KKM' },
                  { key: 'BELOW', label: 'Di Bawah KKM' },
                  { key: 'PENDING', label: 'Belum Raport' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  aria-pressed={kkmFilter === tab.key}
                  onClick={() => setKkmFilter(tab.key)}
                  className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 ${
                    kkmFilter === tab.key
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                      kkmFilter === tab.key
                        ? 'bg-white/20 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {summaryStats.filterCounts[tab.key]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-500 tabular-nums">
            <span>
              Menampilkan {filteredSubjects.length} dari {subjects.length} mata pelajaran
            </span>
            {hasFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="min-h-[36px] px-2.5 py-1 rounded-lg inline-flex items-center gap-1 text-emerald-700 font-semibold hover:bg-emerald-50 transition"
              >
                <RotateCcw className="w-3 h-3" /> Reset Filter
              </button>
            )}
          </div>
        </div>
      )}

      {!selectedStudent ? (
        <div className="glass-card rounded-3xl p-8 text-center text-xs text-slate-500 leading-relaxed">
          {scope === 'orang-tua'
            ? 'Belum ada data anak yang tertaut ke akun Orang Tua/Wali Anda. Silakan hubungi admin lembaga untuk penautan data siswa.'
            : 'Akun Anda belum tertaut ke data siswa aktif. Silakan hubungi admin lembaga.'}
        </div>
      ) : !classroom ? (
        <div className="glass-card rounded-3xl p-8 text-center text-xs text-slate-500 leading-relaxed">
          {selectedStudent.full_name} belum terdaftar pada rombongan belajar di tahun ajaran aktif.
        </div>
      ) : subjects.length === 0 ? (
        <div className="glass-card rounded-3xl p-8 text-center text-xs text-slate-500">
          Belum ada data penilaian pada tahun ajaran/semester aktif.
        </div>
      ) : filteredSubjects.length === 0 ? (
        <div className="glass-card rounded-3xl p-8 text-center space-y-3">
          <p className="text-xs sm:text-sm font-semibold text-slate-600 break-words">
            {searchQuery.trim()
              ? `Tidak ada mata pelajaran yang cocok dengan pencarian "${searchQuery.trim()}".`
              : 'Tidak ada mata pelajaran yang cocok dengan filter status KKM terpilih.'}
          </p>
          {hasFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {filteredSubjects.map((sub) => {
            const hasRaport = sub.raportScore !== null && sub.raportScore !== undefined;
            const raportPassed = hasRaport && (sub.raportScore ?? 0) >= sub.kkm;
            return (
              <div key={sub.subjectId} className="glass-card rounded-3xl p-4 sm:p-5 space-y-4 min-w-0">
                {/* Subject Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <BookOpen className="w-4 h-4 text-emerald-600 shrink-0" />
                    <h2 className="text-sm font-bold text-slate-900 break-words">
                      {sub.subjectName}
                    </h2>
                    <span className="text-[11px] font-mono text-slate-400 shrink-0">
                      ({sub.subjectCode})
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800 tabular-nums">
                      KKM: {sub.kkm}
                    </span>
                    {hasRaport && (
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold tabular-nums ${
                          raportPassed
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        Raport: {sub.raportScore}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedSubjectId(sub.subjectId)}
                      className="min-h-[40px] sm:min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 text-slate-700 text-xs sm:text-[11px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition"
                    >
                      <span>Rincian</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* 3-column Assessment Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                  {/* Formatif */}
                  <div className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-100 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-slate-800">Formatif (Lingkup BAB)</p>
                      <span className="text-[11px] font-semibold text-emerald-700 tabular-nums">
                        Rata: {sub.formatifAverage ?? '-'}
                      </span>
                    </div>
                    {sub.formatif.length === 0 ? (
                      <p className="text-slate-400 italic">Belum ada data.</p>
                    ) : (
                      <div className="space-y-2">
                        {sub.formatif.map((ch, chIdx) => (
                          <div key={`${ch.chapterLabel}-${chIdx}`} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 font-semibold text-slate-700">
                              <span className="break-words">{ch.chapterLabel}</span>
                              <span className="text-emerald-700 shrink-0 tabular-nums">
                                Rata: {ch.average ?? '-'}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {ch.items.map((it, itIdx) => (
                                <span
                                  key={`${it.label}-${itIdx}`}
                                  className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px]"
                                >
                                  {it.label}: <ScoreBadge score={it.score} kkm={sub.kkm} />
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Sumatif & Praktik */}
                  <div className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-100 space-y-3">
                    <div>
                      <div className="flex items-center justify-between gap-2 font-bold text-slate-800 mb-1.5">
                        <span>Sumatif (Lingkup Materi)</span>
                        <span className="text-emerald-700 shrink-0 tabular-nums">
                          Rata: {sub.sumatif.average ?? '-'}
                        </span>
                      </div>
                      {sub.sumatif.items.length === 0 ? (
                        <p className="text-slate-400 italic">Belum ada data.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {sub.sumatif.items.map((it, idx) => (
                            <span
                              key={`${it.label}-${idx}`}
                              className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px]"
                            >
                              {it.label}: <ScoreBadge score={it.score} kkm={sub.kkm} />
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-slate-200/70">
                      <div className="flex items-center justify-between gap-2 font-bold text-slate-800 mb-1.5">
                        <span>Praktik</span>
                        <span className="text-emerald-700 shrink-0 tabular-nums">
                          Rata: {sub.praktik.average ?? '-'}
                        </span>
                      </div>
                      {sub.praktik.items.length === 0 ? (
                        <p className="text-slate-400 italic">Belum ada data.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {sub.praktik.items.map((it, idx) => (
                            <span
                              key={`${it.label}-${idx}`}
                              className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 text-[11px]"
                            >
                              {it.label}: <ScoreBadge score={it.score} kkm={sub.kkm} />
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* STS & SAS */}
                  <div className="p-3.5 rounded-2xl bg-slate-50/80 border border-slate-100 space-y-2.5 md:col-span-2 lg:col-span-1">
                    <div>
                      <p className="font-bold text-slate-800 mb-1">STS (Tengah Semester)</p>
                      {!sub.sts || sub.sts.score === null ? (
                        <p className="text-slate-400 italic">Belum ada nilai.</p>
                      ) : (
                        <div className="space-y-1 text-[11px]">
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>
                              Nilai: <ScoreBadge score={sub.sts.score} kkm={sub.kkm} />
                            </span>
                            {sub.sts.remedial_score !== null && (
                              <span>
                                | Remedial: <strong>{sub.sts.remedial_score}</strong>
                              </span>
                            )}
                            {sub.sts.enrichment_score !== null && (
                              <span>
                                | Pengayaan: <strong>{sub.sts.enrichment_score}</strong>
                              </span>
                            )}
                            {sub.sts.effective_score !== null &&
                              sub.sts.effective_score !== undefined &&
                              sub.sts.effective_score !== sub.sts.score && (
                                <span className="text-emerald-700 font-semibold">
                                  (Nilai Akhir: {sub.sts.effective_score})
                                </span>
                              )}
                          </p>
                          {sub.sts.notes && (
                            <p className="text-slate-500 break-words">Catatan: {sub.sts.notes}</p>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-slate-200/70">
                      <p className="font-bold text-slate-800 mb-1">SAS (Akhir Semester)</p>
                      {!sub.sas || sub.sas.score === null ? (
                        <p className="text-slate-400 italic">Belum ada nilai.</p>
                      ) : (
                        <div className="space-y-1 text-[11px]">
                          <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <span>
                              Nilai: <ScoreBadge score={sub.sas.score} kkm={sub.kkm} />
                            </span>
                            {sub.sas.remedial_score !== null && (
                              <span>
                                | Remedial: <strong>{sub.sas.remedial_score}</strong>
                              </span>
                            )}
                            {sub.sas.enrichment_score !== null && (
                              <span>
                                | Pengayaan: <strong>{sub.sas.enrichment_score}</strong>
                              </span>
                            )}
                            {sub.sas.effective_score !== null &&
                              sub.sas.effective_score !== undefined &&
                              sub.sas.effective_score !== sub.sas.score && (
                                <span className="text-emerald-700 font-semibold">
                                  (Nilai Akhir: {sub.sas.effective_score})
                                </span>
                              )}
                          </p>
                          {sub.sas.notes && (
                            <p className="text-slate-500 break-words">Catatan: {sub.sas.notes}</p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {!surveyGate?.blocked && selectedSubject && (
        <SubjectGradesDetailModal
          sub={selectedSubject}
          onClose={() => setSelectedSubjectId(null)}
        />
      )}
    </div>
  );
}
