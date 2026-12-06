'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  AkademikErrorBanner,
  AkademikLoading,
  AkademikToast,
  useAkademikToast,
} from './akademik-ui';
import type {
  ClassroomRow,
  EnrollmentRow,
  KelasJadwalSection,
  ScheduleRow,
  StudentOpt,
  SubjectRow,
  TeacherOpt,
} from './kelas-jadwal/types';
import { RombelSection } from './kelas-jadwal/rombel-section';
import { MapelSection } from './kelas-jadwal/mapel-section';
import { JadwalSection } from './kelas-jadwal/jadwal-section';

export type { KelasJadwalSection } from './kelas-jadwal/types';

async function requestKelasJadwalData(signal: AbortSignal): Promise<{
  teachers: TeacherOpt[];
  homeroomTeacherCandidates: TeacherOpt[];
  canManageSchedule: boolean;
  homeroomClassroomIds: string[];
  students: StudentOpt[];
  classrooms: ClassroomRow[];
  enrollments: EnrollmentRow[];
  subjects: SubjectRow[];
  schedules: ScheduleRow[];
  unauthorized: boolean;
  error?: string;
}> {
  const [biRes, kjRes] = await Promise.all([
    fetch('/api/akademik/buku-induk', { cache: 'no-store', signal }),
    fetch('/api/akademik/kelas-jadwal', { cache: 'no-store', signal }),
  ]);
  const [bi, kj] = await Promise.all([
    biRes.json().catch(() => ({})),
    kjRes.json().catch(() => ({})),
  ]);
  if (biRes.status === 401 || kjRes.status === 401) {
    return {
      teachers: [],
      homeroomTeacherCandidates: [],
      canManageSchedule: false,
      homeroomClassroomIds: [],
      students: [],
      classrooms: [],
      enrollments: [],
      subjects: [],
      schedules: [],
      unauthorized: true,
      error: bi?.error || kj?.error || 'Sesi Anda telah berakhir. Silakan login kembali.',
    };
  }
  if (!biRes.ok) {
    return {
      teachers: [],
      homeroomTeacherCandidates: [],
      canManageSchedule: false,
      homeroomClassroomIds: [],
      students: [],
      classrooms: [],
      enrollments: [],
      subjects: [],
      schedules: [],
      unauthorized: false,
      error: bi?.error || 'Gagal memuat data GTK & siswa.',
    };
  }
  if (!kjRes.ok) {
    return {
      teachers: [],
      homeroomTeacherCandidates: [],
      canManageSchedule: false,
      homeroomClassroomIds: [],
      students: [],
      classrooms: [],
      enrollments: [],
      subjects: [],
      schedules: [],
      unauthorized: false,
      error: kj?.error || 'Gagal memuat data kelas & jadwal.',
    };
  }
  const rawStudents: StudentOpt[] = Array.isArray(bi?.students) ? bi.students : [];
  return {
    teachers: Array.isArray(bi?.teachers) ? bi.teachers : [],
    homeroomTeacherCandidates: Array.isArray(kj?.homeroomTeacherCandidates)
      ? kj.homeroomTeacherCandidates
      : [],
    canManageSchedule: Boolean(kj?.canManageSchedule),
    homeroomClassroomIds: Array.isArray(kj?.homeroomClassroomIds) ? kj.homeroomClassroomIds : [],
    students: rawStudents.filter((s) => !s.status || s.status === 'AKTIF'),
    classrooms: Array.isArray(kj?.classrooms) ? kj.classrooms : [],
    enrollments: Array.isArray(kj?.enrollments) ? kj.enrollments : [],
    subjects: Array.isArray(kj?.subjects) ? kj.subjects : [],
    schedules: Array.isArray(kj?.schedules) ? kj.schedules : [],
    unauthorized: false,
  };
}

export function KelasJadwalWorkspace({ section }: { section: KelasJadwalSection }) {
  const { hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.KELAS_JADWAL_MANAGE);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isUnauthorized, setIsUnauthorized] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { toast, showToast, dismissToast } = useAkademikToast();

  const [teachers, setTeachers] = useState<TeacherOpt[]>([]);
  const [homeroomTeacherCandidates, setHomeroomTeacherCandidates] = useState<TeacherOpt[]>([]);
  const [canManageScheduleApi, setCanManageScheduleApi] = useState(false);
  const [homeroomClassroomIds, setHomeroomClassroomIds] = useState<string[]>([]);
  const [students, setStudents] = useState<StudentOpt[]>([]);
  const [enrollments, setEnrollments] = useState<EnrollmentRow[]>([]);
  const [classrooms, setClassrooms] = useState<ClassroomRow[]>([]);
  const [subjects, setSubjects] = useState<SubjectRow[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRow[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await requestKelasJadwalData(controller.signal);
      if (controller.signal.aborted) return;
      setIsUnauthorized(result.unauthorized);
      if (result.error) {
        setLoadError(result.error);
      } else {
        setLoadError(null);
        setTeachers(result.teachers);
        setHomeroomTeacherCandidates(result.homeroomTeacherCandidates);
        setCanManageScheduleApi(result.canManageSchedule);
        setHomeroomClassroomIds(result.homeroomClassroomIds);
        setStudents(result.students);
        setClassrooms(result.classrooms);
        setEnrollments(result.enrollments);
        setSubjects(result.subjects);
        setSchedules(result.schedules);
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (!controller.signal.aborted) {
        setLoadError(err instanceof Error ? err.message : 'Gagal memuat data.');
      }
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const controller = new AbortController();
    abortRef.current = controller;

    requestKelasJadwalData(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setIsUnauthorized(result.unauthorized);
        if (result.error) {
          setLoadError(result.error);
        } else {
          setLoadError(null);
          setTeachers(result.teachers);
          setHomeroomTeacherCandidates(result.homeroomTeacherCandidates);
          setCanManageScheduleApi(result.canManageSchedule);
          setHomeroomClassroomIds(result.homeroomClassroomIds);
          setStudents(result.students);
          setClassrooms(result.classrooms);
          setEnrollments(result.enrollments);
          setSubjects(result.subjects);
          setSchedules(result.schedules);
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setLoadError(err instanceof Error ? err.message : 'Gagal memuat data.');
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

  const postAction = useCallback(
    async (body: unknown, msg: string) => {
      if (submitting) return false;
      setSubmitting(true);
      try {
        const res = await fetch('/api/akademik/kelas-jadwal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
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
    [loadData, showToast, submitting]
  );

  if (loading) {
    return <AkademikLoading label="Memuat kelas & jadwal pelajaran..." />;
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
            href={`/login?redirect=${encodeURIComponent(`/portal/akademik/kelas-jadwal/${section}`)}`}
            className="min-h-[36px] inline-flex items-center px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition"
          >
            Masuk Kembali
          </Link>
        </div>
      ) : (
        <AkademikErrorBanner error={loadError} onRetry={handleRefresh} />
      )}

      {section === 'rombel' && (
        <RombelSection
          canManage={canManage}
          refreshing={refreshing}
          submitting={submitting}
          teachers={teachers}
          homeroomTeacherCandidates={homeroomTeacherCandidates}
          students={students}
          enrollments={enrollments}
          classrooms={classrooms}
          onRefresh={handleRefresh}
          postAction={postAction}
          showToast={showToast}
        />
      )}

      {section === 'mapel' && (
        <MapelSection
          canManage={canManage}
          refreshing={refreshing}
          submitting={submitting}
          subjects={subjects}
          schedules={schedules}
          onRefresh={handleRefresh}
          postAction={postAction}
          showToast={showToast}
        />
      )}

      {section === 'jadwal' && (
        <JadwalSection
          canManage={canManage}
          canManageScheduleApi={canManageScheduleApi}
          homeroomClassroomIds={homeroomClassroomIds}
          refreshing={refreshing}
          submitting={submitting}
          teachers={teachers}
          classrooms={classrooms}
          subjects={subjects}
          schedules={schedules}
          onRefresh={handleRefresh}
          postAction={postAction}
          showToast={showToast}
        />
      )}
    </div>
  );
}
