'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  Clock,
  GraduationCap,
  Layers,
  RotateCcw,
  Search,
  Sparkles,
  User,
  Users,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  DAY_NAMES,
  PersonalEmptyState,
  formatDurationMinutes,
  formatTimeShort,
  parseTimeToMinutes,
  type PersonalPayload,
  type PersonalScope,
} from './types';

type ScheduleItem = PersonalPayload['schedules'][number];

function compareSchedulesByTime(a: ScheduleItem, b: ScheduleItem): number {
  const startA = parseTimeToMinutes(a.start_time) ?? Number.MAX_SAFE_INTEGER;
  const startB = parseTimeToMinutes(b.start_time) ?? Number.MAX_SAFE_INTEGER;
  if (startA !== startB) return startA - startB;
  const endA = parseTimeToMinutes(a.end_time) ?? Number.MAX_SAFE_INTEGER;
  const endB = parseTimeToMinutes(b.end_time) ?? Number.MAX_SAFE_INTEGER;
  if (endA !== endB) return endA - endB;
  return (a.subject?.name || '').localeCompare(b.subject?.name || '', 'id-ID');
}

function ScheduleDetailModal({
  item,
  scope,
  classroom,
  teacherName,
  todayDay,
  nowMinutes,
  onClose,
}: {
  item: ScheduleItem;
  scope: PersonalScope;
  classroom: PersonalPayload['classroom'];
  teacherName?: string | null;
  todayDay: number;
  nowMinutes: number | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const startMin = parseTimeToMinutes(item.start_time);
  const endMin = parseTimeToMinutes(item.end_time);
  const isToday = todayDay > 0 && item.day_of_week === todayDay;
  const isOngoing =
    isToday &&
    nowMinutes !== null &&
    startMin !== null &&
    endMin !== null &&
    nowMinutes >= startMin &&
    nowMinutes < endMin;
  const isUpcomingToday =
    isToday && nowMinutes !== null && startMin !== null && startMin > nowMinutes;
  const isFinishedToday =
    isToday && nowMinutes !== null && endMin !== null && nowMinutes >= endMin;

  const durationLabel = formatDurationMinutes(item.start_time, item.end_time);
  const className = item.classroom?.name || classroom?.name || '-';
  const gradeLevel = item.classroom?.grade_level || classroom?.grade_level || null;
  const resolvedTeacherName =
    item.teacher?.full_name || (scope === 'gtk' ? teacherName : null) || 'Belum ditetapkan';
  const homeroomName = classroom?.homeroom_teacher?.full_name || null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="schedule-detail-modal-title"
      aria-describedby="schedule-detail-modal-desc"
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropDownRef.current) onClose();
        backdropDownRef.current = false;
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div
        ref={dialogRef}
        className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col overflow-hidden mt-auto sm:my-auto"
      >
        {/* Header Modal */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">
                <CalendarDays className="w-3 h-3 text-emerald-600" />
                {DAY_NAMES[item.day_of_week] || `Hari ${item.day_of_week}`}
              </span>
              {item.subject?.code && (
                <span className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 font-mono text-[11px] font-semibold text-slate-600">
                  {item.subject.code}
                </span>
              )}
              {isOngoing && (
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                  BERLANGSUNG
                </span>
              )}
              {isUpcomingToday && (
                <span className="px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold">
                  AKAN DATANG HARI INI
                </span>
              )}
              {isFinishedToday && (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold">
                  SELESAI HARI INI
                </span>
              )}
            </div>
            <h2
              id="schedule-detail-modal-title"
              className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words"
            >
              {item.subject?.name || 'Mata Pelajaran'}
            </h2>
            <p id="schedule-detail-modal-desc" className="text-xs text-slate-500">
              Detail lengkap sesi pembelajaran aktif.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail jadwal"
            className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body Modal (Scrollable) */}
        <div className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 shrink-0" /> Waktu Pelajaran
              </p>
              <p className="text-sm font-black text-emerald-950 tabular-nums">
                {formatTimeShort(item.start_time)} – {formatTimeShort(item.end_time)}
              </p>
              {durationLabel && (
                <p className="text-[11px] font-medium text-emerald-800/80">
                  Durasi: {durationLabel}
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1.5">
                <BookOpen className="w-3.5 h-3.5 shrink-0" /> Beban Jam (JTM)
              </p>
              <p className="text-sm font-black text-slate-900 tabular-nums">
                {Number(item.jtm_count) || 0} JTM
              </p>
              <p className="text-[11px] text-slate-500">
                Jam Tatap Muka terjadwal
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
            <div className="px-4 py-3 flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  {scope === 'gtk' ? 'Guru Pengampu' : 'Guru Mata Pelajaran'}
                </p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 break-words mt-0.5">
                  {resolvedTeacherName}
                </p>
              </div>
            </div>

            <div className="px-4 py-3 flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                <GraduationCap className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Rombel Kelas</p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 break-words mt-0.5">
                  {className}
                  {gradeLevel ? (
                    <span className="ml-1.5 text-[11px] font-semibold text-slate-500">
                      (Tingkat {gradeLevel})
                    </span>
                  ) : null}
                </p>
                {scope !== 'gtk' && homeroomName && (
                  <p className="text-[11px] text-slate-500 mt-0.5 break-words">
                    Wali Kelas: {homeroomName}
                  </p>
                )}
              </div>
            </div>

            {item.subject?.subject_group && (
              <div className="px-4 py-3 flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <Layers className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500">Kelompok Mata Pelajaran</p>
                  <p className="text-xs sm:text-sm font-bold text-slate-900 break-words mt-0.5">
                    {item.subject.subject_group}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Modal */}
        <div className="px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function JadwalPelajaranSection({
  data,
  scope,
  todayDay,
  nowMinutes,
}: {
  data: PersonalPayload;
  scope: PersonalScope;
  todayDay: number;
  nowMinutes: number | null;
}) {
  const [scheduleDayFilter, setScheduleDayFilter] = useState<'ALL' | 'TODAY' | number>('ALL');
  const [classroomFilter, setClassroomFilter] = useState<string>('ALL');
  const [scheduleSearch, setScheduleSearch] = useState('');
  const [selectedScheduleId, setSelectedScheduleId] = useState<string | null>(null);

  const handleCloseScheduleModal = useCallback(() => {
    setSelectedScheduleId(null);
  }, []);

  const schedules = useMemo(
    () => (Array.isArray(data.schedules) ? data.schedules : []),
    [data.schedules]
  );

  const selectedSchedule = useMemo(
    () => (selectedScheduleId ? schedules.find((s) => s.id === selectedScheduleId) ?? null : null),
    [schedules, selectedScheduleId]
  );

  const activeDayNumbers = useMemo(() => {
    const hasSunday = schedules.some((s) => s.day_of_week === 7);
    return hasSunday ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6];
  }, [schedules]);

  const uniqueClassrooms = useMemo(() => {
    if (scope !== 'gtk') return [] as string[];
    const set = new Set<string>();
    for (const s of schedules) {
      const name = s.classroom?.name?.trim();
      if (name) set.add(name);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id-ID', { numeric: true }));
  }, [schedules, scope]);

  const uniqueSubjectsCount = useMemo(() => {
    const set = new Set<string>();
    for (const s of schedules) {
      const name = s.subject?.name?.trim();
      if (name) set.add(name);
    }
    return set.size;
  }, [schedules]);

  const effectiveClassroomFilter =
    classroomFilter !== 'ALL' && !uniqueClassrooms.includes(classroomFilter)
      ? 'ALL'
      : classroomFilter;

  const q = scheduleSearch.trim().toLowerCase();

  const matchingSchedules = useMemo(() => {
    return schedules.filter((s) => {
      if (
        effectiveClassroomFilter !== 'ALL' &&
        (s.classroom?.name?.trim() || '') !== effectiveClassroomFilter
      ) {
        return false;
      }
      if (!q) return true;
      const haystack = `${s.subject?.name || ''} ${s.subject?.code || ''} ${
        s.subject?.subject_group || ''
      } ${s.teacher?.full_name || ''} ${s.classroom?.name || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [schedules, q, effectiveClassroomFilter]);

  const effectiveDayFilter =
    (scheduleDayFilter === 'TODAY' && !activeDayNumbers.includes(todayDay)) ||
    (typeof scheduleDayFilter === 'number' && !activeDayNumbers.includes(scheduleDayFilter))
      ? 'ALL'
      : scheduleDayFilter;

  const schedulesByDay = useMemo(() => {
    const map = new Map<number, ScheduleItem[]>();
    for (const item of matchingSchedules) {
      const list = map.get(item.day_of_week);
      if (list) {
        list.push(item);
      } else {
        map.set(item.day_of_week, [item]);
      }
    }
    for (const list of map.values()) {
      list.sort(compareSchedulesByTime);
    }
    return map;
  }, [matchingSchedules]);

  const totalCountsByDay = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of schedules) {
      map.set(item.day_of_week, (map.get(item.day_of_week) || 0) + 1);
    }
    return map;
  }, [schedules]);

  const hasActiveFacetFilter = Boolean(q) || effectiveClassroomFilter !== 'ALL';

  const visibleDays = useMemo(() => {
    if (effectiveDayFilter === 'TODAY') return [todayDay];
    if (typeof effectiveDayFilter === 'number') return [effectiveDayFilter];
    if (hasActiveFacetFilter) {
      return activeDayNumbers.filter((d) => (schedulesByDay.get(d)?.length || 0) > 0);
    }
    return activeDayNumbers;
  }, [effectiveDayFilter, todayDay, activeDayNumbers, hasActiveFacetFilter, schedulesByDay]);

  const displayedSchedules = useMemo(
    () => matchingSchedules.filter((s) => visibleDays.includes(s.day_of_week)),
    [matchingSchedules, visibleDays]
  );

  const displayedJtm = useMemo(
    () => displayedSchedules.reduce((acc, s) => acc + (Number(s.jtm_count) || 0), 0),
    [displayedSchedules]
  );

  const totalWeeklyJtm = useMemo(
    () => schedules.reduce((acc, s) => acc + (Number(s.jtm_count) || 0), 0),
    [schedules]
  );

  const todaySchedules = useMemo(
    () =>
      todayDay > 0
        ? schedules.filter((s) => s.day_of_week === todayDay).sort(compareSchedulesByTime)
        : [],
    [schedules, todayDay]
  );

  const todayJtm = useMemo(
    () => todaySchedules.reduce((acc, s) => acc + (Number(s.jtm_count) || 0), 0),
    [todaySchedules]
  );

  const ongoingToday = useMemo(() => {
    if (nowMinutes === null) return undefined;
    return todaySchedules.find((s) => {
      const start = parseTimeToMinutes(s.start_time);
      const end = parseTimeToMinutes(s.end_time);
      return start !== null && end !== null && nowMinutes >= start && nowMinutes < end;
    });
  }, [todaySchedules, nowMinutes]);

  const nextToday = useMemo(() => {
    if (nowMinutes === null || ongoingToday) return undefined;
    return todaySchedules.find((s) => {
      const start = parseTimeToMinutes(s.start_time);
      return start !== null && start > nowMinutes;
    });
  }, [todaySchedules, nowMinutes, ongoingToday]);

  const emptyTitle =
    scope === 'orang-tua' && !data.student
      ? 'Belum ada data putra/putri terhubung'
      : scope === 'orang-tua' && !data.classroom
        ? 'Rombel kelas anak belum ditetapkan'
        : scope === 'gtk' && !data.teacher
          ? 'Akun belum tertaut ke data GTK'
          : 'Belum ada jadwal tersedia';

  const emptyDescription =
    scope === 'orang-tua' && !data.student
      ? 'Akun Anda belum terhubung dengan data siswa. Silakan hubungi bagian Tata Usaha atau Operator Madrasah.'
      : scope === 'orang-tua' && !data.classroom
        ? 'Putra/putri Anda belum ditempatkan pada rombongan belajar aktif pada tahun ajaran ini.'
        : scope === 'gtk' && !data.teacher
          ? 'Akun Anda belum ditautkan dengan data Guru/Tenaga Kependidikan. Silakan hubungi Operator atau Tata Usaha.'
          : scope === 'gtk'
            ? 'Jadwal mengajar Anda belum ditetapkan oleh bagian kurikulum.'
            : 'Jadwal pelajaran kelas belum tersedia atau Anda belum ditempatkan di rombel aktif.';

  return (
    <div className="space-y-4 min-w-0">
      {schedules.length === 0 ? (
        <PersonalEmptyState
          icon={<CalendarDays className="w-8 h-8 text-slate-300" />}
          title={emptyTitle}
          description={emptyDescription}
        />
      ) : (
        <>
          {/* Ringkasan Jadwal Sepekan & Hari Ini */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 flex items-center justify-between gap-3 min-w-0">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Total Sepekan
                </p>
                <p className="text-lg font-black text-slate-900 mt-0.5 tabular-nums">
                  {schedules.length} Sesi{' '}
                  <span className="text-xs font-bold text-slate-500">
                    • {totalWeeklyJtm} JTM
                  </span>
                </p>
                {scope === 'gtk' && (uniqueClassrooms.length > 0 || uniqueSubjectsCount > 0) && (
                  <p className="text-[11px] font-medium text-slate-500 mt-0.5 truncate">
                    {uniqueClassrooms.length} Rombel • {uniqueSubjectsCount} Mapel
                  </p>
                )}
              </div>
              <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                <CalendarDays className="w-4 h-4" />
              </div>
            </div>

            {activeDayNumbers.includes(todayDay) ? (
              <button
                type="button"
                onClick={() =>
                  setScheduleDayFilter((prev) => (prev === 'TODAY' ? 'ALL' : 'TODAY'))
                }
                className={`text-left rounded-2xl border p-4 flex items-center justify-between gap-3 min-w-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                  effectiveDayFilter === 'TODAY'
                    ? 'border-emerald-500 bg-emerald-50 ring-1 ring-emerald-400/50'
                    : 'border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Hari Ini ({DAY_NAMES[todayDay] || 'Hari Ini'})
                  </p>
                  <p className="text-lg font-black text-emerald-950 mt-0.5 tabular-nums">
                    {todaySchedules.length > 0 ? (
                      <>
                        {todaySchedules.length} Sesi{' '}
                        <span className="text-xs font-bold text-emerald-700">
                          • {todayJtm} JTM
                        </span>
                      </>
                    ) : (
                      <span className="text-sm font-bold text-emerald-800">
                        Tidak ada jadwal
                      </span>
                    )}
                  </p>
                  <p className="text-[11px] font-medium text-emerald-700/80 mt-0.5">
                    {effectiveDayFilter === 'TODAY'
                      ? 'Menampilkan hari ini • Klik untuk semua hari'
                      : 'Klik untuk fokus hari ini'}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <BookOpen className="w-4 h-4" />
                </div>
              </button>
            ) : (
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4 flex items-center justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Hari Ini{todayDay > 0 ? ` (${DAY_NAMES[todayDay] || 'Hari Ini'})` : ''}
                  </p>
                  <p className="text-lg font-black text-emerald-950 mt-0.5 tabular-nums">
                    <span className="text-sm font-bold text-emerald-800">
                      {todayDay > 0 ? 'Tidak ada jadwal' : 'Menyesuaikan...'}
                    </span>
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                  <BookOpen className="w-4 h-4" />
                </div>
              </div>
            )}

            {ongoingToday || nextToday ? (
              <button
                type="button"
                onClick={() => setSelectedScheduleId((ongoingToday ?? nextToday)!.id)}
                className={`sm:col-span-2 lg:col-span-1 text-left rounded-2xl border p-4 flex items-center justify-between gap-3 min-w-0 transition group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                  ongoingToday
                    ? 'border-emerald-300 bg-emerald-50/40 hover:bg-emerald-50/70'
                    : 'border-slate-200 bg-white hover:border-sky-300 hover:bg-sky-50/30'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {ongoingToday ? 'Sedang Berlangsung' : 'Sesi Berikutnya'}
                  </p>
                  {ongoingToday ? (
                    <div className="mt-0.5 space-y-0.5 min-w-0">
                      <p className="text-xs font-bold text-emerald-700 truncate">
                        {ongoingToday.subject?.name || 'Mapel'}
                        {scope === 'gtk' && ongoingToday.classroom?.name
                          ? ` • ${ongoingToday.classroom.name}`
                          : ''}
                      </p>
                      <p className="text-[11px] font-semibold text-emerald-600 tabular-nums">
                        {formatTimeShort(ongoingToday.start_time)}–
                        {formatTimeShort(ongoingToday.end_time)} • Lihat detail
                      </p>
                    </div>
                  ) : nextToday ? (
                    <div className="mt-0.5 space-y-0.5 min-w-0">
                      <p className="text-xs font-bold text-slate-900 truncate">
                        {nextToday.subject?.name || 'Mapel'}
                        {scope === 'gtk' && nextToday.classroom?.name
                          ? ` • ${nextToday.classroom.name}`
                          : ''}
                      </p>
                      <p className="text-[11px] font-semibold text-slate-500 tabular-nums">
                        Mulai {formatTimeShort(nextToday.start_time)} • Lihat detail
                      </p>
                    </div>
                  ) : null}
                </div>
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition ${
                    ongoingToday
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 text-slate-600 group-hover:bg-sky-100 group-hover:text-sky-700'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                </div>
              </button>
            ) : (
              <div className="sm:col-span-2 lg:col-span-1 rounded-2xl border border-slate-200 bg-white p-4 flex items-center justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Status Hari Ini
                  </p>
                  <p className="text-xs font-semibold text-slate-500 mt-0.5">
                    {todayDay === 0
                      ? 'Memeriksa jadwal...'
                      : todaySchedules.length > 0
                        ? 'Seluruh sesi hari ini selesai'
                        : 'Hari libur / di luar jam KBM'}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
              </div>
            )}
          </div>

          {/* Filter Hari, Rombel & Pencarian */}
          <div className="glass-card rounded-2xl p-3.5 sm:p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filter hari pelajaran"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:overflow-visible"
            >
              <button
                type="button"
                aria-pressed={effectiveDayFilter === 'ALL'}
                onClick={() => setScheduleDayFilter('ALL')}
                className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                  effectiveDayFilter === 'ALL'
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                Semua Hari
              </button>
              {activeDayNumbers.includes(todayDay) && (
                <button
                  type="button"
                  aria-pressed={effectiveDayFilter === 'TODAY'}
                  onClick={() => setScheduleDayFilter('TODAY')}
                  className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                    effectiveDayFilter === 'TODAY'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200/70'
                  }`}
                >
                  Hari Ini ({DAY_NAMES[todayDay]})
                </button>
              )}
              {activeDayNumbers.map((d) => {
                const count = totalCountsByDay.get(d) || 0;
                const isSelected = effectiveDayFilter === d;
                return (
                  <button
                    key={d}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setScheduleDayFilter(d)}
                    className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                      isSelected
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    <span>{DAY_NAMES[d]}</span>
                    {count > 0 && (
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full tabular-nums ${
                          isSelected
                            ? 'bg-white/20 text-white'
                            : 'bg-white text-slate-600 border border-slate-200/80'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 shrink-0">
              <span className="inline-flex items-center justify-center text-xs font-semibold text-slate-600 bg-slate-100 px-3 py-2 rounded-xl shrink-0 tabular-nums">
                {displayedSchedules.length} Sesi • {displayedJtm} JTM
              </span>
              {scope === 'gtk' && uniqueClassrooms.length > 1 && (
                <div className="min-w-0 sm:w-44">
                  <label htmlFor="schedule-classroom-filter" className="sr-only">
                    Filter rombel kelas
                  </label>
                  <select
                    id="schedule-classroom-filter"
                    value={effectiveClassroomFilter}
                    onChange={(e) => setClassroomFilter(e.target.value)}
                    className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm sm:text-xs font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                  >
                    <option value="ALL">Semua Kelas ({uniqueClassrooms.length})</option>
                    {uniqueClassrooms.map((clsName) => (
                      <option key={clsName} value={clsName}>
                        Kelas {clsName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div className="relative min-w-0 sm:w-60">
                <label htmlFor="schedule-search-input" className="sr-only">
                  {scope === 'gtk'
                    ? 'Cari mata pelajaran atau kelas'
                    : 'Cari mata pelajaran atau guru'}
                </label>
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="schedule-search-input"
                  type="text"
                  value={scheduleSearch}
                  onChange={(e) => setScheduleSearch(e.target.value)}
                  placeholder={
                    scope === 'gtk' ? 'Cari mapel atau kelas...' : 'Cari mapel atau guru...'
                  }
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-11 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {scheduleSearch && (
                  <button
                    type="button"
                    onClick={() => setScheduleSearch('')}
                    aria-label="Hapus pencarian"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {displayedSchedules.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
              <p className="text-xs sm:text-sm font-semibold text-slate-700 break-words">
                {scheduleSearch.trim()
                  ? `Tidak ada jadwal yang cocok dengan pencarian "${scheduleSearch.trim()}"${
                      effectiveClassroomFilter !== 'ALL'
                        ? ` pada kelas ${effectiveClassroomFilter}`
                        : ''
                    }${effectiveDayFilter !== 'ALL' ? ' di hari terpilih' : ''}.`
                  : effectiveClassroomFilter !== 'ALL'
                    ? `Tidak ada jadwal untuk kelas ${effectiveClassroomFilter}${
                        effectiveDayFilter !== 'ALL' ? ' pada hari yang dipilih' : ''
                      }.`
                    : 'Tidak ada jadwal pelajaran pada hari yang dipilih.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {effectiveDayFilter !== 'ALL' && matchingSchedules.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setScheduleDayFilter('ALL')}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition"
                  >
                    Lihat di Semua Hari ({matchingSchedules.length})
                  </button>
                )}
                {(scheduleSearch ||
                  effectiveDayFilter !== 'ALL' ||
                  effectiveClassroomFilter !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setScheduleSearch('');
                      setClassroomFilter('ALL');
                      setScheduleDayFilter('ALL');
                    }}
                    className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200 transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div
              className={`grid gap-4 ${
                visibleDays.length === 1
                  ? 'grid-cols-1'
                  : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
              }`}
            >
              {visibleDays.map((day) => {
                const dayItems = schedulesByDay.get(day) || [];
                const dayTotalJtm = dayItems.reduce(
                  (acc, s) => acc + (Number(s.jtm_count) || 0),
                  0
                );
                const isToday = todayDay > 0 && day === todayDay;
                return (
                  <div
                    key={day}
                    className={`rounded-3xl border p-4 sm:p-5 transition min-w-0 ${
                      isToday
                        ? 'border-emerald-400 bg-emerald-50/40 shadow-sm'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 mb-3 flex-wrap">
                      <div className="flex items-center gap-2 min-w-0">
                        <CalendarDays
                          className={`w-4 h-4 shrink-0 ${
                            isToday ? 'text-emerald-600' : 'text-slate-400'
                          }`}
                        />
                        <h3 className="font-bold text-slate-900 text-sm">
                          {DAY_NAMES[day] || `Hari ${day}`}
                        </h3>
                        {dayItems.length > 0 && (
                          <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                            ({dayItems.length} sesi • {dayTotalJtm} JTM)
                          </span>
                        )}
                      </div>
                      {isToday && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold shrink-0">
                          HARI INI
                        </span>
                      )}
                    </div>
                    {dayItems.length === 0 ? (
                      <p className="text-xs text-slate-400 italic py-6 text-center">
                        Tidak ada jadwal
                      </p>
                    ) : (
                      <div
                        className={
                          visibleDays.length === 1
                            ? 'grid grid-cols-1 md:grid-cols-2 gap-2.5'
                            : 'space-y-2.5'
                        }
                      >
                        {dayItems.map((item) => {
                          const startMin = parseTimeToMinutes(item.start_time);
                          const endMin = parseTimeToMinutes(item.end_time);
                          const isOngoing =
                            isToday &&
                            nowMinutes !== null &&
                            startMin !== null &&
                            endMin !== null &&
                            nowMinutes >= startMin &&
                            nowMinutes < endMin;
                          const isNext = Boolean(nextToday && nextToday.id === item.id);
                          const isFinished =
                            isToday &&
                            nowMinutes !== null &&
                            endMin !== null &&
                            nowMinutes >= endMin;

                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => setSelectedScheduleId(item.id)}
                              className={`w-full text-left rounded-2xl border p-3.5 space-y-1.5 min-w-0 transition group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                                isOngoing
                                  ? 'border-emerald-400 bg-emerald-50/80 ring-1 ring-emerald-300'
                                  : isNext
                                    ? 'border-sky-300 bg-sky-50/50 hover:bg-sky-50'
                                    : isFinished
                                      ? 'border-slate-100 bg-slate-50/50 opacity-80 hover:opacity-100 hover:bg-white hover:border-slate-200'
                                      : 'border-slate-100 bg-slate-50/70 hover:bg-white hover:border-emerald-200 hover:shadow-xs'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 tabular-nums">
                                  <Clock className="w-3 h-3 shrink-0" />
                                  {formatTimeShort(item.start_time)} –{' '}
                                  {formatTimeShort(item.end_time)}
                                </span>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  {isOngoing && (
                                    <span className="text-[10px] font-bold bg-emerald-600 text-white px-2 py-0.5 rounded-full">
                                      BERLANGSUNG
                                    </span>
                                  )}
                                  {isNext && (
                                    <span className="text-[10px] font-bold bg-sky-600 text-white px-2 py-0.5 rounded-full">
                                      BERIKUTNYA
                                    </span>
                                  )}
                                  {isFinished && (
                                    <span className="text-[10px] font-bold bg-slate-200 text-slate-600 px-2 py-0.5 rounded-full">
                                      SELESAI
                                    </span>
                                  )}
                                  <span className="text-[10px] font-semibold bg-white border border-slate-200 px-2 py-0.5 rounded-md text-slate-600 tabular-nums">
                                    {item.jtm_count || 0} JTM
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-start justify-between gap-2">
                                <p className="text-xs sm:text-[13px] font-bold text-slate-900 break-words leading-snug">
                                  {item.subject?.name || 'Mata Pelajaran'}
                                </p>
                                {item.subject?.code && (
                                  <span className="text-[10px] font-mono font-semibold text-slate-500 bg-white border border-slate-200 px-1.5 py-0.5 rounded shrink-0">
                                    {item.subject.code}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center justify-between gap-2">
                                <p className="text-[11px] text-slate-500 break-words min-w-0">
                                  {scope === 'gtk'
                                    ? `Kelas: ${item.classroom?.name || '-'}`
                                    : `Guru: ${item.teacher?.full_name || '-'}`}
                                </p>
                                <ChevronRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-emerald-600 shrink-0 transition" />
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {selectedSchedule && (
        <ScheduleDetailModal
          item={selectedSchedule}
          scope={scope}
          classroom={data.classroom}
          teacherName={data.teacher?.full_name}
          todayDay={todayDay}
          nowMinutes={nowMinutes}
          onClose={handleCloseScheduleModal}
        />
      )}
    </div>
  );
}

type PicketItem = PersonalPayload['pickets'][number];

function getNextPicketInfo(
  picketDays: readonly number[],
  todayDay: number
): { day: number; daysUntil: number } | null {
  if (todayDay < 1 || todayDay > 7 || picketDays.length === 0) return null;
  let best: { day: number; daysUntil: number } | null = null;
  for (const day of picketDays) {
    if (day < 1 || day > 7) continue;
    const diff = day === todayDay ? 0 : (day - todayDay + 7) % 7;
    if (!best || diff < best.daysUntil) {
      best = { day, daysUntil: diff };
    }
  }
  return best;
}

function GtkPicketDetailModal({
  item,
  teacherName,
  isToday,
  onClose,
}: {
  item: PicketItem;
  teacherName?: string | null;
  isToday: boolean;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const dayLabel = DAY_NAMES[item.day_of_week] || `Hari ${item.day_of_week}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gtk-picket-detail-modal-title"
      aria-describedby="gtk-picket-detail-modal-desc"
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropDownRef.current) onClose();
        backdropDownRef.current = false;
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div
        ref={dialogRef}
        className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col overflow-hidden mt-auto sm:my-auto"
      >
        {/* Header Modal */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">
                <CalendarDays className="w-3 h-3 text-emerald-600" />
                {dayLabel}
              </span>
              <span
                className={`px-2.5 py-0.5 rounded-full text-white text-[10px] font-bold ${
                  isToday ? 'bg-amber-500' : 'bg-emerald-600'
                }`}
              >
                {isToday ? 'PIKET HARI INI' : 'TUGAS PIKET GTK'}
              </span>
            </div>
            <h2
              id="gtk-picket-detail-modal-title"
              className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words"
            >
              Jadwal Piket Hari {dayLabel}
            </h2>
            <p id="gtk-picket-detail-modal-desc" className="text-xs text-slate-500">
              Rincian penugasan piket harian madrasah Anda.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail piket GTK"
            className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body Modal (Scrollable) */}
        <div className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
            <div className="px-4 py-3 flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Petugas Piket</p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 break-words mt-0.5">
                  {teacherName || 'GTK Madrasah'}
                </p>
              </div>
            </div>

            {item.academic_year?.name && (
              <div className="px-4 py-3 flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <CalendarDays className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500">Tahun Ajaran</p>
                  <p className="text-xs sm:text-sm font-bold text-slate-900 break-words mt-0.5">
                    {item.academic_year.name}
                  </p>
                </div>
              </div>
            )}

            <div className="px-4 py-3 flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
                <ClipboardCheck className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">
                  Catatan &amp; Rincian Tugas
                </p>
                <p className="text-xs sm:text-sm font-medium text-slate-800 break-words leading-relaxed mt-0.5 whitespace-pre-line">
                  {item.notes || 'Piket harian madrasah / pemantauan gerbang & KBM.'}
                </p>
              </div>
            </div>
          </div>

          {isToday && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 leading-relaxed">
              Hari ini merupakan jadwal piket aktif Anda. Pastikan melaksanakan pemantauan
              kehadiran, ketertiban gerbang, dan kelancaran KBM sesuai arahan madrasah.
            </div>
          )}
        </div>

        {/* Footer Modal */}
        <div className="px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

function PicketDayDetailModal({
  day,
  items,
  scope,
  studentId,
  classroom,
  isToday,
  isMyDay,
  onClose,
}: {
  day: number;
  items: PicketItem[];
  scope: PersonalScope;
  studentId?: string | null;
  classroom: PersonalPayload['classroom'];
  isToday: boolean;
  isMyDay: boolean;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
  useFocusTrap(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="picket-detail-modal-title"
      aria-describedby="picket-detail-modal-desc"
      onMouseDown={(e) => {
        backdropDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && backdropDownRef.current) onClose();
        backdropDownRef.current = false;
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div
        ref={dialogRef}
        className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col overflow-hidden mt-auto sm:my-auto"
      >
        {/* Header Modal */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-bold">
                <Users className="w-3 h-3 text-emerald-600" />
                {items.length} Petugas
              </span>
              {isToday && (
                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-white text-[10px] font-bold">
                  HARI INI
                </span>
              )}
              {isMyDay && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                  <Sparkles className="w-3 h-3" />
                  {scope === 'orang-tua' ? 'PIKET ANAK' : 'PIKET SAYA'}
                </span>
              )}
            </div>
            <h2
              id="picket-detail-modal-title"
              className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words"
            >
              Tim Piket Hari {DAY_NAMES[day] || `Hari ${day}`}
            </h2>
            <p id="picket-detail-modal-desc" className="text-xs text-slate-500 break-words">
              {classroom?.name
                ? `Kelas ${classroom.name}${
                    classroom.homeroom_teacher?.full_name
                      ? ` • Wali Kelas: ${classroom.homeroom_teacher.full_name}`
                      : ''
                  }`
                : 'Daftar petugas dan rincian tugas piket kebersihan kelas.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail piket"
            className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body Modal (Scrollable) */}
        <div className="p-5 space-y-2.5 overflow-y-auto flex-1 min-h-0">
          {items.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6 italic">
              Belum ada petugas piket yang ditetapkan pada hari ini.
            </p>
          ) : (
            <ul className="space-y-2">
              {items.map((p, idx) => {
                const isSelf = Boolean(studentId && p.student_id === studentId);
                return (
                  <li
                    key={p.id}
                    className={`rounded-2xl border px-4 py-3 flex items-start justify-between gap-3 min-w-0 ${
                      isSelf
                        ? 'bg-amber-50 border-amber-300 text-amber-950'
                        : 'bg-slate-50/80 border-slate-200/80 text-slate-800'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-lg text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums mt-0.5 ${
                          isSelf
                            ? 'bg-amber-200 text-amber-900'
                            : 'bg-white border border-slate-200 text-slate-600'
                        }`}
                      >
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-bold break-words leading-snug">
                          {p.student?.full_name || 'Siswa'}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5 break-words leading-relaxed">
                          {p.task_notes
                            ? `Tugas: ${p.task_notes}`
                            : 'Tugas: Kebersihan & kerapian ruang kelas.'}
                        </p>
                      </div>
                    </div>
                    {isSelf && (
                      <span className="text-[10px] font-black text-amber-800 bg-white px-2 py-0.5 rounded-md border border-amber-300 shrink-0">
                        ★ {scope === 'orang-tua' ? 'Anak' : 'Anda'}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer Modal */}
        <div className="px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function JadwalPiketSection({
  data,
  scope,
  todayDay,
}: {
  data: PersonalPayload;
  scope: PersonalScope;
  todayDay: number;
}) {
  const [picketFilter, setPicketFilter] = useState<'ALL' | 'MY_DAYS' | 'TODAY'>('ALL');
  const [gtkDayFilter, setGtkDayFilter] = useState<'ALL' | 'TODAY'>('ALL');
  const [picketSearch, setPicketSearch] = useState('');
  const [selectedPicketDay, setSelectedPicketDay] = useState<number | null>(null);
  const [selectedGtkPicketId, setSelectedGtkPicketId] = useState<string | null>(null);

  const handleClosePicketModal = useCallback(() => {
    setSelectedPicketDay(null);
  }, []);

  const handleCloseGtkPicketModal = useCallback(() => {
    setSelectedGtkPicketId(null);
  }, []);

  const pickets = useMemo(
    () => (Array.isArray(data.pickets) ? data.pickets : []),
    [data.pickets]
  );

  const studentId = data.student?.id ?? null;

  const myPicketDays = useMemo(() => {
    if (scope === 'gtk') {
      return Array.from(new Set(pickets.map((p) => p.day_of_week))).sort((a, b) => a - b);
    }
    if (!studentId) return [];
    return Array.from(
      new Set(
        pickets
          .filter((p) => p.student_id === studentId)
          .map((p) => p.day_of_week)
      )
    ).sort((a, b) => a - b);
  }, [pickets, studentId, scope]);

  const activePicketDays = useMemo(() => {
    const hasSundayPicket = pickets.some((p) => p.day_of_week === 7);
    return hasSundayPicket ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6];
  }, [pickets]);

  const effectivePicketFilter =
    (picketFilter === 'MY_DAYS' && myPicketDays.length === 0) ||
    (picketFilter === 'TODAY' && !activePicketDays.includes(todayDay))
      ? 'ALL'
      : picketFilter;

  const picketDaysToRender = useMemo(
    () =>
      effectivePicketFilter === 'TODAY'
        ? [todayDay]
        : effectivePicketFilter === 'MY_DAYS'
          ? myPicketDays.filter((d) => activePicketDays.includes(d))
          : activePicketDays,
    [effectivePicketFilter, todayDay, myPicketDays, activePicketDays]
  );

  const q = picketSearch.trim().toLowerCase();

  const allPicketsByDay = useMemo(() => {
    if (scope === 'gtk') return new Map<number, PicketItem[]>();
    const map = new Map<number, PicketItem[]>();
    for (const p of pickets) {
      const list = map.get(p.day_of_week);
      if (list) {
        list.push(p);
      } else {
        map.set(p.day_of_week, [p]);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        const aSelf = Boolean(studentId && a.student_id === studentId);
        const bSelf = Boolean(studentId && b.student_id === studentId);
        if (aSelf !== bSelf) return aSelf ? -1 : 1;
        return (a.student?.full_name || '').localeCompare(
          b.student?.full_name || '',
          'id-ID'
        );
      });
    }
    return map;
  }, [pickets, studentId, scope]);

  const filteredPicketsByDay = useMemo(() => {
    if (scope === 'gtk') return new Map<number, PicketItem[]>();
    if (!q) return allPicketsByDay;
    const map = new Map<number, PicketItem[]>();
    for (const [day, list] of allPicketsByDay.entries()) {
      const matched = list.filter((p) => {
        const haystack = `${p.student?.full_name || ''} ${p.task_notes || ''} ${
          DAY_NAMES[day] || ''
        }`.toLowerCase();
        return haystack.includes(q);
      });
      if (matched.length > 0) {
        map.set(day, matched);
      }
    }
    return map;
  }, [allPicketsByDay, q, scope]);

  const totalMatchingPickets = useMemo(() => {
    if (scope === 'gtk') return 0;
    let count = 0;
    for (const day of picketDaysToRender) {
      count += (filteredPicketsByDay.get(day) || []).length;
    }
    return count;
  }, [picketDaysToRender, filteredPicketsByDay, scope]);

  const totalMatchingAcrossAllDays = useMemo(() => {
    if (scope === 'gtk') return 0;
    let count = 0;
    for (const list of filteredPicketsByDay.values()) {
      count += list.length;
    }
    return count;
  }, [filteredPicketsByDay, scope]);

  const sortedGtkPickets = useMemo(
    () =>
      scope === 'gtk'
        ? [...pickets].sort((a, b) => {
            const dayDiff = (a.day_of_week || 0) - (b.day_of_week || 0);
            if (dayDiff !== 0) return dayDiff;
            return (a.notes || '').localeCompare(b.notes || '', 'id-ID') || a.id.localeCompare(b.id);
          })
        : [],
    [pickets, scope]
  );

  const selectedGtkPicket = useMemo(
    () =>
      selectedGtkPicketId
        ? sortedGtkPickets.find((p) => p.id === selectedGtkPicketId) ?? null
        : null,
    [sortedGtkPickets, selectedGtkPicketId]
  );

  const nextPicketInfo = useMemo(
    () => getNextPicketInfo(myPicketDays, todayDay),
    [myPicketDays, todayDay]
  );

  const effectiveGtkDayFilter =
    gtkDayFilter === 'TODAY' && !(todayDay > 0 && myPicketDays.includes(todayDay))
      ? 'ALL'
      : gtkDayFilter;

  const displayedGtkPickets = useMemo(() => {
    if (scope !== 'gtk') return [];
    return sortedGtkPickets.filter((p) => {
      if (effectiveGtkDayFilter === 'TODAY' && p.day_of_week !== todayDay) return false;
      if (!q) return true;
      const haystack = `${DAY_NAMES[p.day_of_week] || ''} ${p.notes || ''} ${
        p.academic_year?.name || ''
      }`.toLowerCase();
      return haystack.includes(q);
    });
  }, [scope, sortedGtkPickets, effectiveGtkDayFilter, todayDay, q]);

  const emptyPicketTitle =
    scope === 'orang-tua' && !data.student
      ? 'Belum ada data putra/putri terhubung'
      : scope === 'orang-tua' && !data.classroom
        ? 'Rombel kelas anak belum ditetapkan'
        : 'Jadwal piket kelas belum tersedia';

  const emptyPicketDescription =
    scope === 'orang-tua' && !data.student
      ? 'Akun Anda belum terhubung dengan data siswa. Silakan hubungi bagian Tata Usaha atau Operator Madrasah.'
      : scope === 'orang-tua' && !data.classroom
        ? 'Putra/putri Anda belum ditempatkan pada rombongan belajar aktif pada tahun ajaran ini.'
        : scope === 'orang-tua'
          ? 'Wali kelas belum menambahkan jadwal piket untuk kelas putra/putri Anda.'
          : 'Wali kelas belum menambahkan jadwal piket untuk kelas Anda.';

  if (scope !== 'gtk' && pickets.length === 0) {
    return (
      <PersonalEmptyState
        icon={<ClipboardCheck className="w-8 h-8 text-slate-300" />}
        title={emptyPicketTitle}
        description={emptyPicketDescription}
      />
    );
  }

  if (scope === 'gtk' && pickets.length === 0) {
    return (
      <PersonalEmptyState
        icon={<ClipboardCheck className="w-8 h-8 text-slate-300" />}
        title={
          !data.teacher ? 'Akun belum tertaut ke data GTK' : 'Belum ada jadwal piket guru'
        }
        description={
          !data.teacher
            ? 'Akun Anda belum ditautkan dengan data Guru/Tenaga Kependidikan. Silakan hubungi Operator atau Tata Usaha.'
            : 'Jadwal piket guru/petugas piket Anda belum ditetapkan.'
        }
      />
    );
  }

  const isMyPicketToday = todayDay > 0 && myPicketDays.includes(todayDay);
  const modalDayItems =
    selectedPicketDay !== null ? allPicketsByDay.get(selectedPicketDay) || null : null;

  return (
    <div className="space-y-4 min-w-0">
      {/* Ringkasan KPI Piket khusus GTK */}
      {scope === 'gtk' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 flex items-center justify-between gap-3 min-w-0">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Total Jadwal Piket
              </p>
              <p className="text-lg font-black text-slate-900 mt-0.5 tabular-nums">
                {sortedGtkPickets.length} Penugasan{' '}
                <span className="text-xs font-bold text-slate-500">
                  • {myPicketDays.length} Hari
                </span>
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-4 h-4" />
            </div>
          </div>

          <div
            className={`rounded-2xl border p-4 flex items-center justify-between gap-3 min-w-0 ${
              isMyPicketToday
                ? 'border-amber-300 bg-amber-50/80'
                : 'border-emerald-200 bg-emerald-50/50'
            }`}
          >
            <div className="min-w-0">
              <p
                className={`text-[11px] font-semibold uppercase tracking-wide ${
                  isMyPicketToday ? 'text-amber-700' : 'text-emerald-700'
                }`}
              >
                Status Hari Ini{todayDay > 0 ? ` (${DAY_NAMES[todayDay] || 'Hari Ini'})` : ''}
              </p>
              <p
                className={`text-sm font-black mt-1 ${
                  isMyPicketToday ? 'text-amber-950' : 'text-emerald-950'
                }`}
              >
                {todayDay === 0
                  ? 'Menyesuaikan...'
                  : isMyPicketToday
                    ? 'Anda Bertugas Piket Hari Ini'
                    : 'Tidak ada tugas piket hari ini'}
              </p>
            </div>
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isMyPicketToday
                  ? 'bg-amber-500 text-white'
                  : 'bg-emerald-100 text-emerald-700'
              }`}
            >
              <Sparkles className="w-4 h-4" />
            </div>
          </div>

          <div className="sm:col-span-2 lg:col-span-1 rounded-2xl border border-slate-200 bg-white p-4 flex items-center justify-between gap-3 min-w-0">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Piket Berikutnya
              </p>
              <p className="text-sm font-black text-slate-900 mt-1 truncate">
                {!nextPicketInfo
                  ? todayDay === 0
                    ? 'Memeriksa jadwal...'
                    : 'Belum terjadwal'
                  : nextPicketInfo.daysUntil === 0
                    ? `Hari Ini (${DAY_NAMES[nextPicketInfo.day]})`
                    : nextPicketInfo.daysUntil === 1
                      ? `Besok (${DAY_NAMES[nextPicketInfo.day]})`
                      : `${DAY_NAMES[nextPicketInfo.day]} (${nextPicketInfo.daysUntil} hari lagi)`}
              </p>
            </div>
            <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
              <CalendarDays className="w-4 h-4" />
            </div>
          </div>
        </div>
      )}

      {/* Banner penanda khusus hari piketnya */}
      <div
        className={`rounded-3xl border p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 ${
          isMyPicketToday
            ? 'border-amber-300 bg-amber-50 text-amber-950'
            : 'border-emerald-200 bg-emerald-50/60 text-emerald-950'
        }`}
      >
        <div className="flex items-start gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              isMyPicketToday
                ? 'bg-amber-100 text-amber-700'
                : 'bg-emerald-100 text-emerald-700'
            }`}
          >
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wide opacity-80">
              {scope === 'orang-tua'
                ? 'Jadwal Piket Putra/Putri Anda'
                : 'Jadwal Piket Anda'}
            </p>
            <p className="text-sm sm:text-base font-black mt-0.5 break-words">
              {myPicketDays.length > 0
                ? `Hari ${myPicketDays.map((d) => DAY_NAMES[d] || `Hari ${d}`).join(', ')}`
                : 'Belum ada hari piket yang ditetapkan'}
            </p>
            {isMyPicketToday && (
              <p className="text-xs font-semibold text-amber-800 mt-1 leading-relaxed">
                {scope === 'orang-tua'
                  ? `Hari ini (${DAY_NAMES[todayDay]}) adalah jadwal piket putra/putri Anda! Ingatkan ananda untuk melaksanakan tugas piket tepat waktu.`
                  : `Hari ini (${DAY_NAMES[todayDay]}) adalah jadwal piket! Pastikan melaksanakan tugas piket tepat waktu.`}
              </p>
            )}
          </div>
        </div>

        {scope === 'gtk' && sortedGtkPickets.length > 1 && isMyPicketToday && (
          <div
            role="group"
            aria-label="Filter jadwal piket GTK"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:overflow-visible shrink-0"
          >
            <button
              type="button"
              aria-pressed={effectiveGtkDayFilter === 'ALL'}
              onClick={() => setGtkDayFilter('ALL')}
              className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                effectiveGtkDayFilter === 'ALL'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white/85 hover:bg-white text-slate-700 border border-slate-200'
              }`}
            >
              Semua ({sortedGtkPickets.length})
            </button>
            <button
              type="button"
              aria-pressed={effectiveGtkDayFilter === 'TODAY'}
              onClick={() => setGtkDayFilter('TODAY')}
              className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 ${
                effectiveGtkDayFilter === 'TODAY'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'bg-white/85 hover:bg-white text-amber-800 border border-amber-200'
              }`}
            >
              Hari Ini ({DAY_NAMES[todayDay]})
            </button>
          </div>
        )}

        {scope !== 'gtk' && (
          <div
            role="group"
            aria-label="Filter jadwal piket"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:overflow-visible shrink-0"
          >
            <button
              type="button"
              aria-pressed={effectivePicketFilter === 'ALL'}
              onClick={() => setPicketFilter('ALL')}
              className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                effectivePicketFilter === 'ALL'
                  ? 'bg-slate-900 text-white shadow-xs'
                  : 'bg-white/85 hover:bg-white text-slate-700 border border-slate-200'
              }`}
            >
              Semua Hari
            </button>
            {myPicketDays.length > 0 && (
              <button
                type="button"
                aria-pressed={effectivePicketFilter === 'MY_DAYS'}
                onClick={() => setPicketFilter('MY_DAYS')}
                className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 ${
                  effectivePicketFilter === 'MY_DAYS'
                    ? 'bg-amber-500 text-white shadow-xs'
                    : 'bg-white/85 hover:bg-white text-amber-800 border border-amber-200'
                }`}
              >
                {scope === 'orang-tua' ? 'Piket Anak' : 'Piket Saya'} ({myPicketDays.length})
              </button>
            )}
            {todayDay > 0 && activePicketDays.includes(todayDay) && (
              <button
                type="button"
                aria-pressed={effectivePicketFilter === 'TODAY'}
                onClick={() => setPicketFilter('TODAY')}
                className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                  effectivePicketFilter === 'TODAY'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'bg-white/85 hover:bg-white text-emerald-800 border border-emerald-200'
                }`}
              >
                Hari Ini ({DAY_NAMES[todayDay]})
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bar Pencarian Petugas & Ringkasan (khusus Siswa / Orang Tua) */}
      {scope !== 'gtk' && (
        <div className="glass-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <span className="inline-flex items-center justify-center sm:justify-start gap-1.5 text-xs font-semibold text-slate-600 bg-slate-100 px-3 py-2 rounded-xl shrink-0 tabular-nums">
            <Users className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span>
              {totalMatchingPickets} Penugasan • {picketDaysToRender.length} Hari
            </span>
          </span>
          <div className="relative min-w-0 sm:w-72">
            <label htmlFor="picket-search-input" className="sr-only">
              Cari nama petugas piket atau tugas
            </label>
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="picket-search-input"
              type="text"
              value={picketSearch}
              onChange={(e) => setPicketSearch(e.target.value)}
              placeholder="Cari nama siswa atau tugas piket..."
              className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-11 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
            />
            {picketSearch && (
              <button
                type="button"
                onClick={() => setPicketSearch('')}
                aria-label="Hapus pencarian piket"
                className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {scope === 'gtk' ? (
        <div className="space-y-3.5 min-w-0">
          {sortedGtkPickets.length > 2 && (
            <div className="glass-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span className="inline-flex items-center justify-center sm:justify-start gap-1.5 text-xs font-semibold text-slate-600 bg-slate-100 px-3 py-2 rounded-xl shrink-0 tabular-nums">
                <ClipboardCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>
                  Menampilkan {displayedGtkPickets.length} dari {sortedGtkPickets.length} Jadwal
                </span>
              </span>
              <div className="relative min-w-0 sm:w-72">
                <label htmlFor="gtk-picket-search-input" className="sr-only">
                  Cari hari atau catatan tugas piket
                </label>
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="gtk-picket-search-input"
                  type="text"
                  value={picketSearch}
                  onChange={(e) => setPicketSearch(e.target.value)}
                  placeholder="Cari hari atau catatan piket..."
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-11 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {picketSearch && (
                  <button
                    type="button"
                    onClick={() => setPicketSearch('')}
                    aria-label="Hapus pencarian piket GTK"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {displayedGtkPickets.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
              <p className="text-xs sm:text-sm font-semibold text-slate-700 break-words">
                Tidak ada jadwal piket yang cocok dengan filter atau pencarian saat ini.
              </p>
              <button
                type="button"
                onClick={() => {
                  setPicketSearch('');
                  setGtkDayFilter('ALL');
                }}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
              </button>
            </div>
          ) : (
            <div
              className={`grid gap-4 ${
                displayedGtkPickets.length === 1
                  ? 'grid-cols-1 max-w-xl'
                  : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
              }`}
            >
              {displayedGtkPickets.map((p) => {
                const isToday = todayDay > 0 && p.day_of_week === todayDay;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedGtkPicketId(p.id)}
                    className={`w-full text-left rounded-3xl border p-4 sm:p-5 min-w-0 transition group flex flex-col justify-between focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                      isToday
                        ? 'border-amber-400 bg-amber-50/70 ring-1 ring-amber-300/60 shadow-sm hover:bg-amber-50'
                        : 'border-emerald-200 bg-white hover:border-emerald-300 hover:shadow-xs'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <span className="text-sm font-black text-slate-900">
                          {DAY_NAMES[p.day_of_week] || `Hari ${p.day_of_week}`}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-white text-[10px] font-bold shrink-0 ${
                            isToday ? 'bg-amber-500' : 'bg-emerald-600'
                          }`}
                        >
                          {isToday ? 'PIKET HARI INI' : 'TUGAS PIKET'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 mt-2.5 break-words leading-relaxed line-clamp-3">
                        {p.notes || 'Piket harian madrasah / pemantauan gerbang & KBM.'}
                      </p>
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-slate-100/90 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-slate-400 truncate">
                        {p.academic_year?.name
                          ? `TA ${p.academic_year.name}`
                          : 'Rincian tugas piket'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 group-hover:text-emerald-800 shrink-0">
                        Detail
                        <ChevronRight className="w-3.5 h-3.5 text-emerald-600 transition group-hover:translate-x-0.5" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ) : q && totalMatchingPickets === 0 ? (
        <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
          <p className="text-xs sm:text-sm font-semibold text-slate-700 break-words">
            Tidak ada petugas piket yang cocok dengan pencarian &ldquo;{picketSearch.trim()}&rdquo;
            {effectivePicketFilter !== 'ALL' ? ' pada filter hari terpilih' : ''}.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {effectivePicketFilter !== 'ALL' && totalMatchingAcrossAllDays > 0 && (
              <button
                type="button"
                onClick={() => setPicketFilter('ALL')}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition"
              >
                Lihat di Semua Hari ({totalMatchingAcrossAllDays})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPicketSearch('');
                setPicketFilter('ALL');
              }}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold hover:bg-slate-200 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
            </button>
          </div>
        </div>
      ) : (
        <div
          className={`grid gap-4 ${
            picketDaysToRender.length === 1
              ? 'grid-cols-1'
              : 'grid-cols-1 md:grid-cols-2 xl:grid-cols-3'
          }`}
        >
          {picketDaysToRender.map((day) => {
            const dayPickets = filteredPicketsByDay.get(day) || [];
            const fullDayCount = (allPicketsByDay.get(day) || []).length;
            const isMyDay = myPicketDays.includes(day);
            const isToday = todayDay > 0 && day === todayDay;
            return (
              <div
                key={day}
                className={`rounded-3xl border p-4 sm:p-5 transition min-w-0 flex flex-col ${
                  isMyDay
                    ? 'border-amber-400 bg-amber-50/60 ring-2 ring-amber-300/60 shadow-sm'
                    : isToday
                      ? 'border-emerald-300 bg-emerald-50/30'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3 mb-3 flex-wrap">
                  <div className="flex items-center gap-2 min-w-0">
                    <h3 className="font-bold text-slate-900 text-sm">
                      {DAY_NAMES[day] || `Hari ${day}`}
                    </h3>
                    <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                      ({dayPickets.length} petugas)
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {isToday && (
                      <span className="px-2 py-0.5 rounded-full bg-slate-800 text-white text-[10px] font-bold">
                        HARI INI
                      </span>
                    )}
                    {isMyDay && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                        <Sparkles className="w-3 h-3" />
                        {scope === 'orang-tua' ? 'PIKET ANAK' : 'PIKET SAYA'}
                      </span>
                    )}
                  </div>
                </div>

                {dayPickets.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-6 text-center flex-1">
                    {q ? 'Tidak ada petugas cocok' : 'Belum ada petugas'}
                  </p>
                ) : (
                  <ul
                    className={`flex-1 ${
                      picketDaysToRender.length === 1
                        ? 'grid grid-cols-1 md:grid-cols-2 gap-2.5'
                        : 'space-y-2'
                    }`}
                  >
                    {dayPickets.map((p) => {
                      const isSelf = Boolean(
                        data.student?.id && p.student_id === data.student.id
                      );
                      return (
                        <li
                          key={p.id}
                          className={`rounded-2xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 min-w-0 ${
                            isSelf
                              ? 'bg-amber-100 border border-amber-300 font-bold text-amber-950'
                              : 'bg-slate-50 border border-slate-100 text-slate-700'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="break-words leading-snug">
                              {p.student?.full_name || 'Siswa'}
                            </p>
                            {p.task_notes && (
                              <p className="text-[11px] text-slate-500 font-normal break-words mt-0.5">
                                Tugas: {p.task_notes}
                              </p>
                            )}
                          </div>
                          {isSelf && (
                            <span className="text-[10px] font-black text-amber-800 bg-white px-2 py-0.5 rounded-md border border-amber-300 shrink-0">
                              ★ {scope === 'orang-tua' ? 'Anak' : 'Anda'}
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                {fullDayCount > 0 && (
                  <div className="mt-3 pt-2.5 border-t border-slate-100/90">
                    <button
                      type="button"
                      onClick={() => setSelectedPicketDay(day)}
                      className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/90 hover:bg-slate-100 border border-slate-200/80 text-[11px] font-semibold text-slate-700 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                    >
                      <span>Lihat Detail Tim ({fullDayCount})</span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {scope === 'gtk' && selectedGtkPicket && (
        <GtkPicketDetailModal
          item={selectedGtkPicket}
          teacherName={data.teacher?.full_name}
          isToday={todayDay > 0 && selectedGtkPicket.day_of_week === todayDay}
          onClose={handleCloseGtkPicketModal}
        />
      )}

      {scope !== 'gtk' && selectedPicketDay !== null && modalDayItems && (
        <PicketDayDetailModal
          day={selectedPicketDay}
          items={modalDayItems}
          scope={scope}
          studentId={data.student?.id}
          classroom={data.classroom}
          isToday={todayDay > 0 && selectedPicketDay === todayDay}
          isMyDay={myPicketDays.includes(selectedPicketDay)}
          onClose={handleClosePicketModal}
        />
      )}
    </div>
  );
}
