'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  AkademikErrorBanner,
  AkademikLoading,
} from '@/components/portal/akademik/akademik-ui';
import { AssessmentWorkspace } from '@/components/portal/penilaian/assessment-workspace';
import { PenilaianConfirmModal } from '@/components/portal/penilaian/confirm-modal';
import { RaportWorkspace } from '@/components/portal/penilaian/raport-workspace';
import { PermissionDeniedState, SessionExpiredModal } from '@/components/ui/state-views';
import { PERMISSIONS } from '@/lib/auth/rbac';
import type { AssessmentMenuType, TaughtClassroomSummary } from '@/lib/domain/penilaian';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';

interface SubjectItem {
  id: string;
  code: string;
  name: string;
}

interface ClassroomItem {
  id: string;
  name: string;
  grade_level: string;
}

interface SchedulePair {
  subject_id: string;
  classroom_id: string;
  teacher_name: string | null;
}

interface TeacherProgressRow {
  subject_id: string;
  subject_name: string;
  classroom_id: string;
  classroom_name: string;
  teacher_name: string | null;
  hasFormatif: boolean;
  hasSumatif: boolean;
  hasSts: boolean;
  hasSas: boolean;
  completionPct: number;
}

type ProgressStatusFilter = 'ALL' | 'INCOMPLETE' | 'COMPLETE';

interface PendingActionModal {
  title: string;
  description: string;
  onConfirm: () => void;
}

const ASSESSMENT_TYPES: Array<{ value: AssessmentMenuType; label: string }> = [
  { value: 'FORMATIF', label: 'Formatif (Lingkup BAB)' },
  { value: 'SUMATIF', label: 'Sumatif (Lingkup Materi)' },
  { value: 'STS', label: 'STS (Sumatif Tengah Semester)' },
  { value: 'SAS', label: 'SAS (Sumatif Akhir Semester)' },
  { value: 'PRAKTIK', label: 'Praktik' },
  { value: 'RAPORT', label: 'Raport' },
];

export function MonitoringPenilaianWorkspace() {
  const { user, roles, loading: sessionLoading, hasPermission } = usePortalSession();
  const canAccessMonitoring = hasPermission(PERMISSIONS.PENILAIAN_ADMIN_READ);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [accessDenied, setAccessDenied] = useState(false);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | undefined>(undefined);

  const [academicYear, setAcademicYear] = useState<{ name: string; semester: string } | null>(null);
  const [isSuperadmin, setIsSuperadmin] = useState(false);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomItem[]>([]);
  const [schedulePairs, setSchedulePairs] = useState<SchedulePair[]>([]);
  const [teacherProgress, setTeacherProgress] = useState<TeacherProgressRow[]>([]);

  const [showProgressPanel, setShowProgressPanel] = useState(true);
  const [progressSearch, setProgressSearch] = useState('');
  const [progressStatusFilter, setProgressStatusFilter] = useState<ProgressStatusFilter>('ALL');

  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [preferredClassroomId, setPreferredClassroomId] = useState<string | null>(null);
  const [selectedType, setSelectedType] = useState<AssessmentMenuType>('FORMATIF');
  const [onlyScheduledClasses, setOnlyScheduledClasses] = useState(true);
  const [workspaceReloadKey, setWorkspaceReloadKey] = useState(0);

  const [childHasUnsavedChanges, setChildHasUnsavedChanges] = useState(false);
  const [pendingActionModal, setPendingActionModal] = useState<PendingActionModal | null>(null);

  const fetchControllerRef = useRef<AbortController | null>(null);

  const applyMonitoringData = useCallback((data: Record<string, unknown>) => {
    setAcademicYear(data.academicYear as { name: string; semester: string } | null);
    setIsSuperadmin(Boolean(data.isSuperadmin));
    const subList = (data.subjects as SubjectItem[]) || [];
    setSubjects(subList);
    setClassrooms((data.classrooms as ClassroomItem[]) || []);
    setSchedulePairs((data.schedulePairs as SchedulePair[]) || []);
    setTeacherProgress((data.teacherProgress as TeacherProgressRow[]) || []);
    if (subList.length > 0) {
      setSelectedSubjectId((prev) =>
        prev && subList.some((s) => s.id === prev) ? prev : subList[0].id
      );
    } else {
      setSelectedSubjectId('');
    }
  }, []);

  const runMonitoringFetch = useCallback(
    async (controller: AbortController, options?: { background?: boolean }) => {
      try {
        const res = await fetch('/api/penilaian/monitoring', {
          cache: 'no-store',
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (controller.signal.aborted) return;

        if (res.status === 401) {
          clearPortalSessionCache();
          setSessionExpired(true);
          return;
        }
        if (res.status === 403) {
          setAccessDenied(true);
          setAccessDeniedMessage(
            typeof data.error === 'string' ? data.error : undefined
          );
          return;
        }
        if (!res.ok) {
          throw new Error(
            typeof data.error === 'string' ? data.error : 'Gagal memuat data monitoring.'
          );
        }

        setError(null);
        setAccessDenied(false);
        applyMonitoringData(data);
        if (options?.background) {
          setWorkspaceReloadKey((k) => k + 1);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Terjadi kesalahan.');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [applyMonitoringData]
  );

  const loadData = useCallback(
    async (options?: { background?: boolean }) => {
      if (!user || !canAccessMonitoring) return;

      fetchControllerRef.current?.abort();
      const controller = new AbortController();
      fetchControllerRef.current = controller;

      if (options?.background) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      await runMonitoringFetch(controller, options);
    },
    [user, canAccessMonitoring, runMonitoringFetch]
  );

  useEffect(() => {
    if (sessionLoading || !user || !canAccessMonitoring) return;
    fetchControllerRef.current?.abort();
    const controller = new AbortController();
    fetchControllerRef.current = controller;
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        return runMonitoringFetch(controller);
      }
    });
    return () => {
      controller.abort();
    };
  }, [sessionLoading, user, canAccessMonitoring, runMonitoringFetch]);

  const handleChildAuthError = useCallback((status: 401 | 403, message?: string) => {
    if (status === 401) {
      clearPortalSessionCache();
      setSessionExpired(true);
    } else if (status === 403) {
      setAccessDenied(true);
      setAccessDeniedMessage(message);
    }
  }, []);

  const runWithDirtyCheck = useCallback(
    (actionLabel: string, proceed: () => void) => {
      if (!childHasUnsavedChanges) {
        proceed();
        return;
      }
      setPendingActionModal({
        title: 'Perubahan Belum Disimpan',
        description: `Anda memiliki perubahan nilai atau bobot yang belum disimpan sebelum ${actionLabel}.`,
        onConfirm: () => {
          setPendingActionModal(null);
          setChildHasUnsavedChanges(false);
          proceed();
        },
      });
    },
    [childHasUnsavedChanges]
  );

  const subjectSchedules = useMemo(
    () => schedulePairs.filter((p) => p.subject_id === selectedSubjectId),
    [schedulePairs, selectedSubjectId]
  );

  const scheduledClassroomIds = useMemo(
    () => new Set(subjectSchedules.map((p) => p.classroom_id)),
    [subjectSchedules]
  );

  const mappedClassrooms: TaughtClassroomSummary[] = useMemo(() => {
    const base =
      onlyScheduledClasses && scheduledClassroomIds.size > 0
        ? classrooms.filter((c) => scheduledClassroomIds.has(c.id))
        : classrooms;

    return base.map((c) => ({
      id: c.id,
      name: c.name,
      gradeLevel: c.grade_level,
    }));
  }, [classrooms, onlyScheduledClasses, scheduledClassroomIds]);

  const teacherNames = useMemo(
    () =>
      Array.from(
        new Set(
          subjectSchedules
            .map((p) => p.teacher_name)
            .filter((n): n is string => Boolean(n && n.trim()))
        )
      ),
    [subjectSchedules]
  );

  const progressStats = useMemo(() => {
    const total = teacherProgress.length;
    const completeCount = teacherProgress.filter((p) => p.completionPct === 100).length;
    const incompleteCount = total - completeCount;
    const avgPct =
      total > 0
        ? Math.round(teacherProgress.reduce((s, p) => s + p.completionPct, 0) / total)
        : 0;
    return { total, completeCount, incompleteCount, avgPct };
  }, [teacherProgress]);

  const filteredTeacherProgress = useMemo(() => {
    const q = progressSearch.trim().toLowerCase();
    return teacherProgress.filter((item) => {
      if (progressStatusFilter === 'COMPLETE' && item.completionPct !== 100) return false;
      if (progressStatusFilter === 'INCOMPLETE' && item.completionPct === 100) return false;
      if (!q) return true;
      return (
        item.subject_name.toLowerCase().includes(q) ||
        item.classroom_name.toLowerCase().includes(q) ||
        (item.teacher_name || '').toLowerCase().includes(q)
      );
    });
  }, [teacherProgress, progressSearch, progressStatusFilter]);

  const hasTaughtSubjects = Boolean(
    user?.teacherAssignments?.taughtSubjectIds &&
      user.teacherAssignments.taughtSubjectIds.length > 0
  );

  if (sessionLoading) {
    return <AkademikLoading label="Memverifikasi sesi dan hak akses..." />;
  }

  if (!user || sessionExpired) {
    return (
      <div className="max-w-7xl mx-auto py-8">
        <SessionExpiredModal
          open
          loginHref="/login?next=/portal/penilaian/monitoring"
        />
      </div>
    );
  }

  if (!canAccessMonitoring || accessDenied) {
    return (
      <div className="max-w-7xl mx-auto py-4">
        <PermissionDeniedState
          title="Akses Monitoring Penilaian Dibatasi"
          description={
            accessDeniedMessage ||
            'Halaman Monitoring Penilaian hanya dapat diakses oleh Superadmin, Operator, Kepala Lembaga, Waka Kurikulum, dan Tata Usaha.'
          }
          currentRoles={roles}
          backHref="/portal"
          backLabel="Kembali ke Dashboard Portal"
        />
      </div>
    );
  }

  if (loading) {
    return <AkademikLoading label="Memuat daftar mata pelajaran & kelas..." />;
  }

  if (error) {
    return <AkademikErrorBanner error={error} onRetry={() => void loadData()} />;
  }

  return (
    <div className="max-w-7xl mx-auto space-y-5 pb-6">
      {/* Progres Ketuntasan Input Nilai Guru */}
      {teacherProgress.length > 0 && (
        <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Progres Ketuntasan Input Nilai Guru ({progressStats.total} Mapel/Kelas)
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">
                Rata-rata kelengkapan komponen Formatif, Sumatif, STS, dan SAS:{' '}
                <strong className="text-emerald-700">{progressStats.avgPct}%</strong>
                <span className="mx-1.5 text-slate-300">•</span>
                <span className="text-emerald-700 font-semibold">
                  {progressStats.completeCount} tuntas
                </span>
                <span className="mx-1.5 text-slate-300">•</span>
                <span className="text-amber-700 font-semibold">
                  {progressStats.incompleteCount} belum lengkap
                </span>
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowProgressPanel((v) => !v)}
              aria-expanded={showProgressPanel}
              className="w-full sm:w-auto min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0 transition"
            >
              {showProgressPanel ? (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Sembunyikan</span>
                </>
              ) : (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Tampilkan Progres</span>
                </>
              )}
            </button>
          </div>

          {showProgressPanel && (
            <div className="space-y-3">
              {/* Filter & Pencarian Progres */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={progressSearch}
                    onChange={(e) => setProgressSearch(e.target.value)}
                    placeholder="Cari kelas, mata pelajaran, atau nama guru..."
                    aria-label="Cari progres input nilai guru"
                    className="w-full pl-8 pr-9 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  {progressSearch && (
                    <button
                      type="button"
                      onClick={() => setProgressSearch('')}
                      aria-label="Hapus pencarian progres"
                      className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg absolute right-1 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {(
                    [
                      { key: 'ALL', label: `Semua (${progressStats.total})` },
                      { key: 'INCOMPLETE', label: `Belum Lengkap (${progressStats.incompleteCount})` },
                      { key: 'COMPLETE', label: `Tuntas (${progressStats.completeCount})` },
                    ] as const
                  ).map((tab) => {
                    const active = progressStatusFilter === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setProgressStatusFilter(tab.key)}
                        className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-semibold transition ${
                          active
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {filteredTeacherProgress.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 p-5 text-center space-y-2">
                  <p className="text-xs text-slate-500">
                    Tidak ada data progres yang cocok dengan filter saat ini.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setProgressSearch('');
                      setProgressStatusFilter('ALL');
                    }}
                    className="inline-flex items-center justify-center px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition"
                  >
                    Reset Filter Progres
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto overscroll-contain pr-1">
                  {filteredTeacherProgress.map((item) => {
                    const isSelectedCard =
                      item.subject_id === selectedSubjectId &&
                      (preferredClassroomId === null || preferredClassroomId === item.classroom_id);
                    return (
                      <button
                        key={`${item.subject_id}-${item.classroom_id}`}
                        type="button"
                        onClick={() => {
                          runWithDirtyCheck(
                            `membuka ${item.subject_name} kelas ${item.classroom_name}`,
                            () => {
                              setSelectedSubjectId(item.subject_id);
                              setPreferredClassroomId(item.classroom_id);
                            }
                          );
                        }}
                        className={`modular-card rounded-2xl p-3 text-left text-xs space-y-1.5 border transition focus:outline-none focus:ring-2 focus:ring-emerald-500 ${
                          isSelectedCard
                            ? 'border-emerald-400 ring-1 ring-emerald-200/70 bg-emerald-50/30'
                            : 'border-slate-200/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 truncate">
                            {item.classroom_name} • {item.subject_name}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                              item.completionPct === 100
                                ? 'bg-emerald-100 text-emerald-800'
                                : item.completionPct >= 50
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-rose-100 text-rose-800'
                            }`}
                          >
                            {item.completionPct}%
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 truncate">
                          Guru: {item.teacher_name || '-'}
                        </p>
                        <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              item.completionPct === 100
                                ? 'bg-emerald-500'
                                : item.completionPct >= 50
                                  ? 'bg-amber-500'
                                  : 'bg-rose-500'
                            }`}
                            style={{ width: `${item.completionPct}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-semibold">
                          <span className={item.hasFormatif ? 'text-emerald-700' : 'text-slate-400'}>
                            {item.hasFormatif ? '✓' : '○'} Formatif
                          </span>
                          <span className={item.hasSumatif ? 'text-emerald-700' : 'text-slate-400'}>
                            {item.hasSumatif ? '✓' : '○'} Sumatif
                          </span>
                          <span className={item.hasSts ? 'text-emerald-700' : 'text-slate-400'}>
                            {item.hasSts ? '✓' : '○'} STS
                          </span>
                          <span className={item.hasSas ? 'text-emerald-700' : 'text-slate-400'}>
                            {item.hasSas ? '✓' : '○'} SAS
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Header & Filter Card */}
      <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
                  isSuperadmin
                    ? 'text-emerald-700 bg-emerald-50 border-emerald-200'
                    : 'text-sky-700 bg-sky-50 border-sky-200'
                }`}
              >
                {isSuperadmin ? (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Superadmin — Kelola Penilaian</span>
                  </>
                ) : hasTaughtSubjects ? (
                  <>
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>Admin — Monitoring (Edit Khusus Kelas Diampu)</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span>Admin — Monitoring (Read-Only)</span>
                  </>
                )}
              </span>
              {academicYear && (
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-700">
                  TA {academicYear.name} ({academicYear.semester})
                </span>
              )}
            </div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900">
              Monitoring Penilaian Seluruh Mata Pelajaran
            </h1>
            <p className="text-xs text-slate-500 leading-relaxed">
              Pilih mata pelajaran dan jenis penilaian untuk memantau atau mengekspor rekap nilai per kelas.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5 w-full lg:w-auto">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 flex-1 lg:min-w-[380px]">
              <div className="space-y-1">
                <label
                  htmlFor="monitoring-subject"
                  className="block text-[11px] font-semibold text-slate-600"
                >
                  Mata Pelajaran
                </label>
                <select
                  id="monitoring-subject"
                  value={selectedSubjectId}
                  onChange={(e) => {
                    const nextSubjectId = e.target.value;
                    runWithDirtyCheck('mengganti mata pelajaran', () => {
                      setSelectedSubjectId(nextSubjectId);
                      setPreferredClassroomId(null);
                    });
                  }}
                  disabled={subjects.length === 0}
                  className="w-full min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-100"
                >
                  {subjects.length === 0 ? (
                    <option value="">Belum ada mata pelajaran</option>
                  ) : (
                    subjects.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.code})
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="monitoring-type"
                  className="block text-[11px] font-semibold text-slate-600"
                >
                  Jenis Penilaian
                </label>
                <select
                  id="monitoring-type"
                  value={selectedType}
                  onChange={(e) => {
                    const nextType = e.target.value as AssessmentMenuType;
                    runWithDirtyCheck('mengganti jenis penilaian', () => {
                      setSelectedType(nextType);
                    });
                  }}
                  disabled={subjects.length === 0}
                  className="w-full min-h-[38px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-100"
                >
                  {ASSESSMENT_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              aria-busy={refreshing || undefined}
              disabled={refreshing}
              onClick={() => {
                runWithDirtyCheck('memuat ulang data monitoring', () => {
                  void loadData({ background: true });
                });
              }}
              className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 shrink-0 transition disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Memuat...' : 'Muat Ulang'}</span>
            </button>
          </div>
        </div>

        {/* Teacher & Schedule Filter Bar */}
        {selectedSubjectId && (
          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-slate-600 min-w-0">
              <Users className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span className="break-words">
                Guru Pengampu:{' '}
                <strong className="text-slate-800">
                  {teacherNames.length > 0 ? teacherNames.join(', ') : 'Belum terjadwal'}
                </strong>
              </span>
            </div>

            {scheduledClassroomIds.size > 0 && (
              <label className="min-h-[36px] inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={onlyScheduledClasses}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    runWithDirtyCheck('mengubah filter kelas terjadwal', () => {
                      setOnlyScheduledClasses(checked);
                      setPreferredClassroomId(null);
                    });
                  }}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
                <span>Hanya kelas terjadwal ({scheduledClassroomIds.size})</span>
              </label>
            )}
          </div>
        )}
      </div>

      {/* Empty States or Active Workspace */}
      {subjects.length === 0 ? (
        <div className="glass-card rounded-3xl p-8 text-center text-xs text-slate-500">
          Belum ada mata pelajaran terdaftar. Tambahkan mata pelajaran di menu Kelas &amp; Jadwal.
        </div>
      ) : classrooms.length === 0 ? (
        <div className="glass-card rounded-3xl p-8 text-center text-xs text-slate-500">
          Belum ada rombongan belajar pada tahun ajaran aktif.
        </div>
      ) : (
        selectedSubjectId &&
        (selectedType === 'RAPORT' ? (
          <RaportWorkspace
            key={`${selectedSubjectId}-RAPORT-${onlyScheduledClasses ? 'sched' : 'all'}-${preferredClassroomId || 'default'}-${workspaceReloadKey}`}
            subjectId={selectedSubjectId}
            initialClassroomId={preferredClassroomId}
            classrooms={mappedClassrooms}
            onDirtyChange={setChildHasUnsavedChanges}
            onAuthError={handleChildAuthError}
          />
        ) : (
          <AssessmentWorkspace
            key={`${selectedSubjectId}-${selectedType}-${onlyScheduledClasses ? 'sched' : 'all'}-${preferredClassroomId || 'default'}-${workspaceReloadKey}`}
            subjectId={selectedSubjectId}
            type={selectedType}
            initialClassroomId={preferredClassroomId}
            classrooms={mappedClassrooms}
            syncUrlParams={false}
            onDirtyChange={setChildHasUnsavedChanges}
            onAuthError={handleChildAuthError}
          />
        ))
      )}

      {pendingActionModal && (
        <PenilaianConfirmModal
          open
          title={pendingActionModal.title}
          description={pendingActionModal.description}
          details={[
            'Jika melanjutkan, perubahan yang belum disimpan pada tabel penilaian saat ini akan dibatalkan.',
            'Pilih "Batal" jika Anda ingin menekan tombol Simpan terlebih dahulu.',
          ]}
          variant="warning"
          confirmLabel="Lanjutkan Tanpa Simpan"
          onConfirm={pendingActionModal.onConfirm}
          onCancel={() => setPendingActionModal(null)}
        />
      )}
    </div>
  );
}
