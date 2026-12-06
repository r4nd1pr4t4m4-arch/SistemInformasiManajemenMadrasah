'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { MapPin } from 'lucide-react';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  AkademikErrorBanner,
  AkademikLoading,
  AkademikToast,
  useAkademikToast,
} from './akademik-ui';
import type {
  BapRow,
  ClassroomOpt,
  CommitteeAttRow,
  CommitteeDailyReportRow,
  CommitteeRow,
  DailyGeofenceAttRow,
  EnrollmentRow,
  ExamPeriodRow,
  ExamRoomRow,
  ExamRoomStudentRow,
  ExamStudentAttendanceRow,
  RemoveRoomMemberModalState,
  StudentOpt,
  SupAdjustModalState,
  SupDiffModalState,
  SupervisorAttRow,
  SupervisorRow,
  SupervisorSessionConfirmationRow,
  TeacherOpt,
  UjianSection,
} from './ujian/types';
import { PeriodeSection } from './ujian/periode-section';
import {
  PanitiaSection,
  PengawasSection,
} from './ujian/pengawas-and-panitia-sections';
import {
  BapSection,
  KonfirmasiPengawasSection,
} from './ujian/konfirmasi-and-bap-sections';
import { PenggantiSection } from './ujian/pengganti-section';
import {
  AbsensiSiswaSection,
  LpjPanitiaSection,
} from './ujian/absensi-and-lpj-sections';
import { UjianModals } from './ujian/ujian-modals';

export type { UjianSection };

async function requestUjianData(signal: AbortSignal): Promise<{
  teachers: TeacherOpt[];
  periods: ExamPeriodRow[];
  rooms: ExamRoomRow[];
  supervisors: SupervisorRow[];
  committees: CommitteeRow[];
  bapReports: BapRow[];
  committeeDailyReports: CommitteeDailyReportRow[];
  supervisorAttendances: SupervisorAttRow[];
  committeeAttendances: CommitteeAttRow[];
  dailyGeofenceAttendances: DailyGeofenceAttRow[];
  supervisorSessionConfirmations: SupervisorSessionConfirmationRow[];
  students: StudentOpt[];
  classrooms: ClassroomOpt[];
  enrollments: EnrollmentRow[];
  examRoomStudents: ExamRoomStudentRow[];
  studentAttendances: ExamStudentAttendanceRow[];
  canManageCommittees: boolean;
  geofenceEnabled: boolean;
  unauthorized: boolean;
  error?: string;
}> {
  const [biRes, ujRes] = await Promise.all([
    fetch('/api/akademik/buku-induk', { cache: 'no-store', signal }),
    fetch('/api/akademik/ujian', { cache: 'no-store', signal }),
  ]);
  const [bi, uj] = await Promise.all([
    biRes.json().catch(() => ({})),
    ujRes.json().catch(() => ({})),
  ]);
  if (biRes.status === 401 || ujRes.status === 401) {
    return {
      teachers: [],
      periods: [],
      rooms: [],
      supervisors: [],
      committees: [],
      bapReports: [],
      committeeDailyReports: [],
      supervisorAttendances: [],
      committeeAttendances: [],
      dailyGeofenceAttendances: [],
      supervisorSessionConfirmations: [],
      students: [],
      classrooms: [],
      enrollments: [],
      examRoomStudents: [],
      studentAttendances: [],
      canManageCommittees: false,
      geofenceEnabled: true,
      unauthorized: true,
      error: bi?.error || uj?.error || 'Sesi Anda telah berakhir. Silakan login kembali.',
    };
  }
  if (!biRes.ok) {
    return {
      teachers: [],
      periods: [],
      rooms: [],
      supervisors: [],
      committees: [],
      bapReports: [],
      committeeDailyReports: [],
      supervisorAttendances: [],
      committeeAttendances: [],
      dailyGeofenceAttendances: [],
      supervisorSessionConfirmations: [],
      students: [],
      classrooms: [],
      enrollments: [],
      examRoomStudents: [],
      studentAttendances: [],
      canManageCommittees: false,
      geofenceEnabled: true,
      unauthorized: false,
      error: bi?.error || 'Gagal memuat data GTK.',
    };
  }
  if (!ujRes.ok) {
    return {
      teachers: [],
      periods: [],
      rooms: [],
      supervisors: [],
      committees: [],
      bapReports: [],
      committeeDailyReports: [],
      supervisorAttendances: [],
      committeeAttendances: [],
      dailyGeofenceAttendances: [],
      supervisorSessionConfirmations: [],
      students: [],
      classrooms: [],
      enrollments: [],
      examRoomStudents: [],
      studentAttendances: [],
      canManageCommittees: false,
      geofenceEnabled: true,
      unauthorized: false,
      error: uj?.error || 'Gagal memuat data ujian.',
    };
  }
  return {
    teachers: Array.isArray(bi?.teachers) ? bi.teachers : [],
    periods: Array.isArray(uj?.periods) ? uj.periods : [],
    rooms: Array.isArray(uj?.rooms) ? uj.rooms : [],
    supervisors: Array.isArray(uj?.supervisors) ? uj.supervisors : [],
    committees: Array.isArray(uj?.committees) ? uj.committees : [],
    bapReports: Array.isArray(uj?.bapReports) ? uj.bapReports : [],
    committeeDailyReports: Array.isArray(uj?.committeeDailyReports) ? uj.committeeDailyReports : [],
    supervisorAttendances: Array.isArray(uj?.supervisorAttendances) ? uj.supervisorAttendances : [],
    committeeAttendances: Array.isArray(uj?.committeeAttendances) ? uj.committeeAttendances : [],
    dailyGeofenceAttendances: Array.isArray(uj?.dailyGeofenceAttendances)
      ? uj.dailyGeofenceAttendances
      : [],
    supervisorSessionConfirmations: Array.isArray(uj?.supervisorSessionConfirmations)
      ? uj.supervisorSessionConfirmations
      : [],
    students: Array.isArray(uj?.students) ? uj.students : [],
    classrooms: Array.isArray(uj?.classrooms) ? uj.classrooms : [],
    enrollments: Array.isArray(uj?.enrollments) ? uj.enrollments : [],
    examRoomStudents: Array.isArray(uj?.examRoomStudents) ? uj.examRoomStudents : [],
    studentAttendances: Array.isArray(uj?.studentAttendances) ? uj.studentAttendances : [],
    canManageCommittees: Boolean(uj?.canManageCommittees),
    geofenceEnabled: uj?.geofenceEnabled ?? true,
    unauthorized: false,
  };
}

export function UjianWorkspace({ section }: { section: UjianSection }) {
  const { hasPermission } = usePortalSession();
  const canManageUjian = hasPermission(PERMISSIONS.UJIAN_MANAGE);
  const canSubmitUjian = hasPermission(PERMISSIONS.PRESENSI_SUBMIT);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUnauthorized, setIsUnauthorized] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [removeRoomMemberModal, setRemoveRoomMemberModal] =
    useState<RemoveRoomMemberModalState | null>(null);
  const { toast, showToast, dismissToast } = useAkademikToast();
  const abortRef = useRef<AbortController | null>(null);

  const [teachers, setTeachers] = useState<TeacherOpt[]>([]);
  const [examPeriods, setExamPeriods] = useState<ExamPeriodRow[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorRow[]>([]);
  const [committees, setCommittees] = useState<CommitteeRow[]>([]);
  const [bapReports, setBapReports] = useState<BapRow[]>([]);
  const [committeeDailyReports, setCommitteeDailyReports] = useState<
    CommitteeDailyReportRow[]
  >([]);
  const [supervisorAttendances, setSupervisorAttendances] = useState<SupervisorAttRow[]>([]);
  const [committeeAttendances, setCommitteeAttendances] = useState<CommitteeAttRow[]>([]);
  const [dailyGeofenceAttendances, setDailyGeofenceAttendances] = useState<
    DailyGeofenceAttRow[]
  >([]);
  const [supervisorSessionConfirmations, setSupervisorSessionConfirmations] = useState<
    SupervisorSessionConfirmationRow[]
  >([]);
  const [classrooms, setClassrooms] = useState<ClassroomOpt[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRow[]>([]);
  const [canManageCommittees, setCanManageCommittees] = useState(false);
  const [geofenceEnabled, setGeofenceEnabled] = useState(true);
  const [confirmCommitteeId, setConfirmCommitteeId] = useState('');
  const [supAdjustModal, setSupAdjustModal] = useState<SupAdjustModalState | null>(null);
  const [supDiffModal, setSupDiffModal] = useState<SupDiffModalState | null>(null);
  const [students, setStudents] = useState<StudentOpt[]>([]);
  const [rooms, setRooms] = useState<ExamRoomRow[]>([]);
  const [examRoomStudents, setExamRoomStudents] = useState<ExamRoomStudentRow[]>([]);
  const [roomForm, setRoomForm] = useState({
    exam_period_id: '',
    room_name: '',
    capacity: 30,
  });
  const [selectedExamPeriodId, setSelectedExamPeriodId] = useState('');
  const [selectedExamRoomId, setSelectedExamRoomId] = useState('');
  const [examStudentAttendances, setExamStudentAttendances] = useState<
    ExamStudentAttendanceRow[]
  >([]);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await requestUjianData(controller.signal);
      if (controller.signal.aborted) return;
      setIsUnauthorized(result.unauthorized);
      if (result.error) {
        setLoadError(result.error);
      } else {
        setLoadError(null);
        setTeachers(result.teachers);
        setExamPeriods(result.periods);
        setSupervisors(result.supervisors);
        setCommittees(result.committees);
        setBapReports(result.bapReports);
        setCommitteeDailyReports(result.committeeDailyReports);
        setSupervisorAttendances(result.supervisorAttendances);
        setCommitteeAttendances(result.committeeAttendances);
        setDailyGeofenceAttendances(result.dailyGeofenceAttendances);
        setSupervisorSessionConfirmations(result.supervisorSessionConfirmations);
        setStudents(result.students);
        setClassrooms(result.classrooms);
        setEnrollments(result.enrollments);
        setRooms(result.rooms);
        setExamRoomStudents(result.examRoomStudents);

        const fallbackPeriodId = result.periods[0]?.id || '';
        setSelectedExamPeriodId((prevPeriodId) =>
          prevPeriodId && result.periods.some((p) => p.id === prevPeriodId)
            ? prevPeriodId
            : fallbackPeriodId
        );
        setRoomForm((prev) =>
          prev.exam_period_id ? prev : { ...prev, exam_period_id: fallbackPeriodId }
        );
        setSelectedExamRoomId((prevRoomId) => {
          if (prevRoomId && result.rooms.some((r) => r.id === prevRoomId)) {
            return prevRoomId;
          }
          const periodRooms = result.rooms.filter((r) => r.exam_period_id === fallbackPeriodId);
          return periodRooms[0]?.id || result.rooms[0]?.id || '';
        });

        setExamStudentAttendances(result.studentAttendances);
        setCanManageCommittees(result.canManageCommittees);
        setGeofenceEnabled(result.geofenceEnabled);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLoadError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    requestUjianData(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setIsUnauthorized(result.unauthorized);
        if (result.error) {
          setLoadError(result.error);
        } else {
          setLoadError(null);
          setTeachers(result.teachers);
          setExamPeriods(result.periods);
          setSupervisors(result.supervisors);
          setCommittees(result.committees);
          setBapReports(result.bapReports);
          setCommitteeDailyReports(result.committeeDailyReports);
          setSupervisorAttendances(result.supervisorAttendances);
          setCommitteeAttendances(result.committeeAttendances);
          setDailyGeofenceAttendances(result.dailyGeofenceAttendances);
          setSupervisorSessionConfirmations(result.supervisorSessionConfirmations);
          setStudents(result.students);
          setClassrooms(result.classrooms);
          setEnrollments(result.enrollments);
          setRooms(result.rooms);
          setExamRoomStudents(result.examRoomStudents);

          const fallbackPeriodId = result.periods[0]?.id || '';
          setSelectedExamPeriodId((prevPeriodId) =>
            prevPeriodId && result.periods.some((p) => p.id === prevPeriodId)
              ? prevPeriodId
              : fallbackPeriodId
          );
          setRoomForm((prev) =>
            prev.exam_period_id ? prev : { ...prev, exam_period_id: fallbackPeriodId }
          );
          setSelectedExamRoomId((prevRoomId) => {
            if (prevRoomId && result.rooms.some((r) => r.id === prevRoomId)) {
              return prevRoomId;
            }
            const periodRooms = result.rooms.filter((r) => r.exam_period_id === fallbackPeriodId);
            return periodRooms[0]?.id || result.rooms[0]?.id || '';
          });

          setExamStudentAttendances(result.studentAttendances);
          setCanManageCommittees(result.canManageCommittees);
          setGeofenceEnabled(result.geofenceEnabled);
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      });

    return () => controller.abort();
  }, []);

  const handleRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    await loadData();
  }, [refreshing, loadData]);

  const postUjian = useCallback(
    async (body: unknown, msg: string) => {
      if (submitting) return false;
      setSubmitting(true);
      try {
        const res = await fetch('/api/akademik/ujian', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
          setIsUnauthorized(true);
          setLoadError(data?.error || 'Sesi Anda telah berakhir. Silakan login kembali.');
          showToast('error', data?.error || 'Sesi Anda telah berakhir. Silakan login kembali.');
          return false;
        }
        if (!res.ok) {
          showToast('error', data?.error || 'Terjadi kesalahan.');
          return false;
        }
        showToast('success', msg);
        await loadData();
        return true;
      } catch {
        showToast('error', 'Terjadi kesalahan jaringan. Silakan coba lagi.');
        return false;
      } finally {
        setSubmitting(false);
      }
    },
    [submitting, showToast, loadData]
  );

  const bapSupervisorIds = useMemo(
    () => new Set(bapReports.map((b) => b.exam_supervisor_id)),
    [bapReports]
  );

  const attendedSupervisorIds = useMemo(
    () =>
      new Set(
        supervisorAttendances
          .map((a) => a.exam_supervisor_id)
          .filter((x): x is string => Boolean(x))
      ),
    [supervisorAttendances]
  );

  const confirmedSupervisorIds = useMemo(() => {
    const ids = new Set<string>();
    for (const sc of supervisorSessionConfirmations) {
      if (sc.exam_supervisor_id) ids.add(sc.exam_supervisor_id);
    }
    for (const a of supervisorAttendances) {
      if (a.admin_confirmed && a.exam_supervisor_id) ids.add(a.exam_supervisor_id);
    }
    return ids;
  }, [supervisorSessionConfirmations, supervisorAttendances]);

  const dailyCheckedInKeys = useMemo(
    () => new Set(dailyGeofenceAttendances.map((a) => `${a.teacher_id}:${a.attendance_date}`)),
    [dailyGeofenceAttendances]
  );

  // Jadwal pengawas ujian yang siap dikonfirmasi:
  // - Jika geofencing aktif: wajib sudah presensi geofencing 1x di hari ujian
  // - Jika geofencing nonaktif: pengawas / pengawas pengganti tidak wajib presensi geofencing
  const pendingSupervisorSessions = useMemo(
    () =>
      supervisors.filter(
        (s) =>
          !confirmedSupervisorIds.has(s.id) &&
          !bapSupervisorIds.has(s.id) &&
          (!geofenceEnabled || dailyCheckedInKeys.has(`${s.teacher_id}:${s.exam_date}`))
      ),
    [supervisors, confirmedSupervisorIds, bapSupervisorIds, dailyCheckedInKeys, geofenceEnabled]
  );

  const confirmedCommitteeAtts = useMemo(
    () => committeeAttendances.filter((c) => c.admin_confirmed),
    [committeeAttendances]
  );

  const confirmedCommitteeIds = useMemo(
    () =>
      new Set(
        confirmedCommitteeAtts
          .map((c) => c.exam_committee_id)
          .filter((x): x is string => Boolean(x))
      ),
    [confirmedCommitteeAtts]
  );

  const reportedCommitteeAttIds = useMemo(
    () => new Set(committeeDailyReports.map((r) => r.attendance_id)),
    [committeeDailyReports]
  );

  const reportedCommitteeIds = useMemo(
    () => new Set(committeeDailyReports.map((r) => r.exam_committee_id)),
    [committeeDailyReports]
  );

  const pendingCommitteeReports = useMemo(
    () => confirmedCommitteeAtts.filter((c) => !reportedCommitteeAttIds.has(c.id)),
    [confirmedCommitteeAtts, reportedCommitteeAttIds]
  );

  if (loading) {
    return <AkademikLoading label="Memuat data periode ujian..." />;
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 min-w-0 overflow-x-clip">
      <AkademikToast toast={toast} onDismiss={dismissToast} />
      {isUnauthorized ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50/90 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900"
        >
          <span>{loadError || 'Sesi Anda telah berakhir. Silakan login kembali.'}</span>
          <Link
            href={`/login?redirect=${encodeURIComponent(`/portal/akademik/ujian/${section}`)}`}
            className="min-h-[36px] inline-flex items-center px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition"
          >
            Masuk Kembali
          </Link>
        </div>
      ) : (
        <AkademikErrorBanner error={loadError} onRetry={loadData} />
      )}

      {/* Banner Alur Presensi, BAP & Konfirmasi Panitia */}
      <div className="glass-card rounded-3xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-sm font-bold text-slate-900">
            Alur Periode Ujian (Pengawas &amp; Panitia Ujian){' '}
            {!geofenceEnabled && (
              <span className="ml-1.5 inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                Geofencing Nonaktif
              </span>
            )}
          </p>
          <p className="text-xs text-slate-600">
            {geofenceEnabled ? (
              <>
                Karena fitur geofencing diaktifkan Admin, Pengawas/Pengganti &amp; Panitia Ujian/Pengganti{' '}
                <strong>wajib melakukan Presensi GPS Geofencing</strong> terlebih dahulu. Pengawas wajib
                mengisi <strong>Berita Acara Pengawasan (BAP)</strong> agar JTM dihitung, sedangkan Panitia
                Ujian wajib <strong>dikonfirmasi Admin</strong> sebelum menunjuk pengawas pengganti.
              </>
            ) : (
              <>
                Fitur geofencing sedang <strong>dinonaktifkan oleh Admin</strong>. Pengawas/Pengganti dan
                Panitia Ujian/Pengganti <strong>tidak wajib presensi geofencing</strong> dan dapat
                langsung dikonfirmasi kehadirannya oleh Admin atau Panitia Ujian.
              </>
            )}
          </p>
        </div>
        <Link
          href="/portal/akademik/presensi/gps"
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold shrink-0 transition"
        >
          <MapPin className="w-4 h-4" /> {geofenceEnabled ? 'Buka Presensi GPS' : 'Buka Presensi'}
        </Link>
      </div>

      {section === 'periode' && (
        <PeriodeSection
          canManageUjian={canManageUjian}
          submitting={submitting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          postUjian={postUjian}
          showToast={showToast}
          examPeriods={examPeriods}
          rooms={rooms}
          examRoomStudents={examRoomStudents}
          students={students}
          classrooms={classrooms}
          enrollments={enrollments}
          selectedExamPeriodId={selectedExamPeriodId}
          setSelectedExamPeriodId={setSelectedExamPeriodId}
          selectedExamRoomId={selectedExamRoomId}
          setSelectedExamRoomId={setSelectedExamRoomId}
          roomForm={roomForm}
          setRoomForm={setRoomForm}
          setRemoveRoomMemberModal={setRemoveRoomMemberModal}
        />
      )}

      {section === 'pengawas' && (
        <PengawasSection
          canManageUjian={canManageUjian}
          submitting={submitting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          postUjian={postUjian}
          showToast={showToast}
          teachers={teachers}
          examPeriods={examPeriods}
          rooms={rooms}
          supervisors={supervisors}
          attendedSupervisorIds={attendedSupervisorIds}
          dailyCheckedInKeys={dailyCheckedInKeys}
          confirmedSupervisorIds={confirmedSupervisorIds}
          bapSupervisorIds={bapSupervisorIds}
        />
      )}

      {section === 'panitia' && (
        <PanitiaSection
          canManageUjian={canManageUjian}
          submitting={submitting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          postUjian={postUjian}
          showToast={showToast}
          teachers={teachers}
          examPeriods={examPeriods}
          committees={committees}
          confirmedCommitteeIds={confirmedCommitteeIds}
          reportedCommitteeIds={reportedCommitteeIds}
        />
      )}

      {section === 'konfirmasi-pengawas' && (
        <KonfirmasiPengawasSection
          canManageCommittees={canManageCommittees}
          geofenceEnabled={geofenceEnabled}
          submitting={submitting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          postUjian={postUjian}
          showToast={showToast}
          committees={committees}
          pendingSupervisorSessions={pendingSupervisorSessions}
          confirmedSupervisorIds={confirmedSupervisorIds}
          confirmedCommitteeAtts={confirmedCommitteeAtts}
          dailyCheckedInKeys={dailyCheckedInKeys}
          confirmCommitteeId={confirmCommitteeId}
          setConfirmCommitteeId={setConfirmCommitteeId}
          setSupAdjustModal={setSupAdjustModal}
        />
      )}

      {section === 'bap' && (
        <BapSection
          geofenceEnabled={geofenceEnabled}
          submitting={submitting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          postUjian={postUjian}
          showToast={showToast}
          supervisors={supervisors}
          bapReports={bapReports}
          confirmedSupervisorIds={confirmedSupervisorIds}
          bapSupervisorIds={bapSupervisorIds}
          classrooms={classrooms}
          enrollments={enrollments}
        />
      )}

      {section === 'pengganti' && (
        <PenggantiSection
          canManageCommittees={canManageCommittees}
          geofenceEnabled={geofenceEnabled}
          submitting={submitting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          postUjian={postUjian}
          showToast={showToast}
          teachers={teachers}
          supervisors={supervisors}
          committees={committees}
          bapSupervisorIds={bapSupervisorIds}
          confirmedCommitteeAtts={confirmedCommitteeAtts}
        />
      )}

      {section === 'absensi-siswa' && (
        <AbsensiSiswaSection
          canManageCommittees={canManageCommittees}
          submitting={submitting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          postUjian={postUjian}
          showToast={showToast}
          examPeriods={examPeriods}
          rooms={rooms}
          examRoomStudents={examRoomStudents}
          students={students}
          examStudentAttendances={examStudentAttendances}
          confirmedCommitteeAtts={confirmedCommitteeAtts}
        />
      )}

      {section === 'lpj-panitia' && (
        <LpjPanitiaSection
          canSubmitUjian={canSubmitUjian}
          submitting={submitting}
          refreshing={refreshing}
          onRefresh={handleRefresh}
          postUjian={postUjian}
          showToast={showToast}
          committees={committees}
          committeeDailyReports={committeeDailyReports}
          confirmedCommitteeAtts={confirmedCommitteeAtts}
          pendingCommitteeReports={pendingCommitteeReports}
        />
      )}

      <UjianModals
        submitting={submitting}
        setSubmitting={setSubmitting}
        loadData={loadData}
        postUjian={postUjian}
        showToast={showToast}
        onUnauthorized={(msg) => {
          setIsUnauthorized(true);
          setLoadError(msg);
        }}
        teachers={teachers}
        confirmCommitteeId={confirmCommitteeId}
        supAdjustModal={supAdjustModal}
        setSupAdjustModal={setSupAdjustModal}
        supDiffModal={supDiffModal}
        setSupDiffModal={setSupDiffModal}
        removeRoomMemberModal={removeRoomMemberModal}
        setRemoveRoomMemberModal={setRemoveRoomMemberModal}
      />
    </div>
  );
}
