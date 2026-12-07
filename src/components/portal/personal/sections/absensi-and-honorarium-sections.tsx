'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Banknote,
  BookOpen,
  CalendarDays,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  GraduationCap,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { formatRupiah } from '@/lib/domain/honorarium';
import type { HonorariumDutyItem, HonorariumSlipData } from '@/lib/cards/honorarium-slip-png';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  DAY_NAMES,
  PersonalEmptyState,
  PersonalStatCard,
  formatDateId,
  formatTimeShort,
  formatTimeValue,
  type PersonalPayload,
  type PersonalScope,
} from './types';

function getAttendanceStatusBadgeClass(status: string): string {
  const normalized = status.trim().toUpperCase();
  if (normalized === 'HADIR') return 'bg-emerald-100 text-emerald-800';
  if (normalized === 'ALPA') return 'bg-rose-100 text-rose-800';
  if (normalized === 'IZIN') return 'bg-sky-100 text-sky-800';
  return 'bg-amber-100 text-amber-800';
}

function StudentAttendanceDetailModal({
  record,
  onClose,
}: {
  record: Record<string, unknown>;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropDownRef = useRef(false);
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

  const sched = record.schedule as {
    day_of_week?: number | null;
    start_time?: string | null;
    end_time?: string | null;
    subject?: { name?: string | null } | null;
  } | null;
  const cls = record.classroom as { name?: string | null } | null;
  const status = String(record.status || '-').trim().toUpperCase();
  const dateVal = record.attendance_date ? String(record.attendance_date) : null;
  const isSubjectSession = Boolean(record.schedule_id || sched?.subject?.name);
  const dayLabel =
    typeof sched?.day_of_week === 'number' && DAY_NAMES[sched.day_of_week]
      ? DAY_NAMES[sched.day_of_week]
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="attendance-detail-modal-title"
      aria-describedby="attendance-detail-modal-desc"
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
        className="bg-white w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col overflow-hidden my-auto"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getAttendanceStatusBadgeClass(
                  status
                )}`}
              >
                {status}
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-semibold">
                {isSubjectSession ? 'Absensi Mata Pelajaran' : 'Absensi Harian Kelas'}
              </span>
            </div>
            <h2
              id="attendance-detail-modal-title"
              className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words"
            >
              {sched?.subject?.name || 'Absensi Harian Kelas'}
            </h2>
            <p id="attendance-detail-modal-desc" className="text-xs text-slate-500">
              Rincian catatan kehadiran resmi.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail absensi"
            className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto flex-1 min-h-0">
          <div className="rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
            <div className="px-4 py-3 flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                <CalendarDays className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Tanggal Kehadiran</p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5">
                  {dayLabel ? `${dayLabel}, ` : ''}
                  {formatDateId(dateVal)}
                </p>
              </div>
            </div>

            {sched?.start_time && (
              <div className="px-4 py-3 flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <Clock className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500">Jam Sesi Pelajaran</p>
                  <p className="text-xs sm:text-sm font-bold text-slate-900 tabular-nums mt-0.5">
                    {formatTimeShort(sched.start_time)}
                    {sched.end_time ? ` – ${formatTimeShort(sched.end_time)}` : ''}
                  </p>
                </div>
              </div>
            )}

            {cls?.name && (
              <div className="px-4 py-3 flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                  <GraduationCap className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500">Rombel Kelas</p>
                  <p className="text-xs sm:text-sm font-bold text-slate-900 break-words mt-0.5">
                    {cls.name}
                  </p>
                </div>
              </div>
            )}

            <div className="px-4 py-3 flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                <FileText className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Catatan Guru / Petugas</p>
                <p className="text-xs sm:text-sm text-slate-700 break-words leading-relaxed mt-0.5">
                  {record.notes ? String(record.notes) : 'Tidak ada catatan tambahan.'}
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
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

export function AbsensiSection({
  data,
  scope,
}: {
  data: PersonalPayload;
  scope: PersonalScope;
}) {
  const [absensiStatusFilter, setAbsensiStatusFilter] = useState<
    'ALL' | 'HADIR' | 'SAKIT' | 'IZIN' | 'ALPA'
  >('ALL');
  const [absensiKindFilter, setAbsensiKindFilter] = useState<'ALL' | 'HARIAN' | 'MAPEL'>('ALL');
  const [absensiSearch, setAbsensiSearch] = useState('');
  const [absensiVisibleCount, setAbsensiVisibleCount] = useState(20);
  const [selectedAttendanceId, setSelectedAttendanceId] = useState<string | null>(null);

  const attendances = useMemo(
    () => (Array.isArray(data.attendances) ? data.attendances : []),
    [data.attendances]
  );

  const q = absensiSearch.trim().toLowerCase();

  const filteredGtkAtt = useMemo(() => {
    if (scope !== 'gtk') return [];
    if (!q) return attendances;
    return attendances.filter((a) => {
      const sched = a.schedule as {
        subject?: { name?: string | null } | null;
        classroom?: { name?: string | null } | null;
      } | null;
      const dateVal = a.attendance_date ? String(a.attendance_date) : null;
      const attType = String(a.attendance_type || '');
      const geoLabel = a.is_within_geofence ? 'di lokasi' : 'luar radius';
      const haystack = `${attType} ${attType.replace(/_/g, ' ')} ${
        sched?.subject?.name || ''
      } ${sched?.classroom?.name || ''} ${a.attendance_date || ''} ${formatDateId(
        dateVal
      )} ${geoLabel}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [attendances, q, scope]);

  const studentStatusCounts = useMemo(() => {
    const counts = { HADIR: 0, SAKIT: 0, IZIN: 0, ALPA: 0 };
    for (const a of attendances) {
      const st = String(a.status || '').trim().toUpperCase();
      if (st === 'HADIR') counts.HADIR += 1;
      else if (st === 'SAKIT') counts.SAKIT += 1;
      else if (st === 'IZIN') counts.IZIN += 1;
      else if (st === 'ALPA') counts.ALPA += 1;
    }
    return counts;
  }, [attendances]);

  const filteredAttendances = useMemo(() => {
    if (scope === 'gtk') return [];
    return attendances.filter((a) => {
      const status = String(a.status || '').trim().toUpperCase();
      if (absensiStatusFilter !== 'ALL' && status !== absensiStatusFilter) return false;
      const isMapel = Boolean(
        a.schedule_id || (a.schedule as { subject?: { name?: string | null } | null } | null)?.subject?.name
      );
      if (absensiKindFilter === 'MAPEL' && !isMapel) return false;
      if (absensiKindFilter === 'HARIAN' && isMapel) return false;
      if (q) {
        const sched = a.schedule as {
          start_time?: string | null;
          end_time?: string | null;
          subject?: { name?: string | null } | null;
        } | null;
        const cls = a.classroom as { name?: string | null } | null;
        const dateVal = a.attendance_date ? String(a.attendance_date) : null;
        const haystack = `${sched?.subject?.name || 'Absensi Harian Kelas'} ${
          cls?.name || ''
        } ${a.notes || ''} ${a.attendance_date || ''} ${formatDateId(dateVal)} ${status}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [attendances, absensiStatusFilter, absensiKindFilter, q, scope]);

  const selectedAttendance = useMemo(
    () =>
      selectedAttendanceId
        ? attendances.find((a) => String(a.id) === selectedAttendanceId) ?? null
        : null,
    [attendances, selectedAttendanceId]
  );

  if (scope === 'gtk') {
    if (!data.teacher) {
      return (
        <div className="space-y-5">
          <PersonalEmptyState
            icon={<ClipboardCheck className="w-8 h-8 text-slate-300" />}
            title="Akun belum tertaut ke data GTK"
            description="Akun Anda belum ditautkan dengan data Guru/Tenaga Kependidikan. Silakan hubungi Operator atau Tata Usaha."
          />
        </div>
      );
    }

    const displayedGtkAtt = filteredGtkAtt.slice(0, absensiVisibleCount);
    const hasMoreGtkAtt = absensiVisibleCount < filteredGtkAtt.length;

    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 sm:gap-4">
          <PersonalStatCard
            label="Total Catatan Presensi"
            value={String(attendances.length)}
            tone="emerald"
          />
          <PersonalStatCard
            label="Total JTM Diperoleh"
            value={String(
              attendances.reduce(
                (acc, row) => acc + (Number(row.jtm_earned) || 0),
                0
              )
            )}
            tone="slate"
          />
          <div className="col-span-2 sm:col-span-1">
            <PersonalStatCard
              label="Dalam Radius Geofence"
              value={String(
                attendances.filter((row) => Boolean(row.is_within_geofence)).length
              )}
              tone="amber"
            />
          </div>
        </div>

        <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Riwayat Presensi &amp; Perolehan JTM</span>
            </h2>
            {attendances.length > 0 && (
              <span className="text-[11px] font-medium text-slate-500 tabular-nums">
                Menampilkan {displayedGtkAtt.length} dari {filteredGtkAtt.length} catatan
              </span>
            )}
          </div>

          {attendances.length > 0 && (
            <div className="relative min-w-0">
              <label htmlFor="gtk-absensi-search" className="sr-only">
                Cari riwayat presensi GTK
              </label>
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gtk-absensi-search"
                type="text"
                value={absensiSearch}
                onChange={(e) => {
                  setAbsensiSearch(e.target.value);
                  setAbsensiVisibleCount(20);
                }}
                placeholder="Cari tanggal, jenis presensi, mapel, atau kelas..."
                className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300/90 bg-white pl-9 pr-10 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              {absensiSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setAbsensiSearch('');
                    setAbsensiVisibleCount(20);
                  }}
                  aria-label="Hapus pencarian presensi"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {attendances.length === 0 ? (
            <p className="text-xs text-slate-400 text-center py-6">
              Belum ada riwayat presensi GTK.
            </p>
          ) : filteredGtkAtt.length === 0 ? (
            <div className="py-8 text-center space-y-2.5">
              <p className="text-xs font-semibold text-slate-600">
                Tidak ada catatan presensi yang sesuai pencarian.
              </p>
              <button
                type="button"
                onClick={() => {
                  setAbsensiSearch('');
                  setAbsensiVisibleCount(20);
                }}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Pencarian
              </button>
            </div>
          ) : (
            <>
              {/* Mobile Card List */}
              <div className="space-y-2.5 md:hidden">
                {displayedGtkAtt.map((a) => {
                  const sched = a.schedule as {
                    subject?: { name?: string | null } | null;
                    classroom?: { name?: string | null } | null;
                  } | null;
                  const attType = String(a.attendance_type || '-').replace(/_/g, ' ');
                  const dateVal = a.attendance_date
                    ? String(a.attendance_date)
                    : null;
                  const dist =
                    typeof a.distance_meters === 'number'
                      ? `${Math.round(a.distance_meters)} m`
                      : null;
                  return (
                    <div
                      key={String(a.id)}
                      className="modular-card rounded-2xl p-3.5 space-y-2 text-xs min-w-0"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">
                          {formatDateId(dateVal)}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                            a.is_within_geofence
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {a.is_within_geofence ? 'Di Lokasi' : 'Luar Radius'}
                          {dist ? ` (${dist})` : ''}
                        </span>
                      </div>
                      <p className="font-semibold text-slate-800 break-words">
                        {attType}
                        {sched?.subject?.name ? ` • ${sched.subject.name}` : ''}
                        {sched?.classroom?.name ? ` (${sched.classroom.name})` : ''}
                      </p>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-slate-100 text-[11px] text-slate-600">
                        <span>
                          Masuk: <strong>{formatTimeValue(a.check_in_time)}</strong> •
                          Pulang: <strong>{formatTimeValue(a.check_out_time)}</strong>
                        </span>
                        <span className="font-bold text-emerald-700">
                          {Number(a.jtm_earned) || 0} JTM
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                      <th className="py-2.5 px-3 whitespace-nowrap">Tanggal</th>
                      <th className="py-2.5 px-3">Jenis Presensi &amp; Sesi</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Masuk</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Pulang</th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">JTM</th>
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">Geofence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {displayedGtkAtt.map((a) => {
                      const sched = a.schedule as {
                        subject?: { name?: string | null } | null;
                        classroom?: { name?: string | null } | null;
                      } | null;
                      const attType = String(a.attendance_type || '-').replace(
                        /_/g,
                        ' '
                      );
                      const dateVal = a.attendance_date
                        ? String(a.attendance_date)
                        : null;
                      const dist =
                        typeof a.distance_meters === 'number'
                          ? ` (${Math.round(a.distance_meters)} m)`
                          : '';
                      return (
                        <tr key={String(a.id)} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-medium whitespace-nowrap text-slate-700">
                            {formatDateId(dateVal)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-800 break-words">
                            <span className="font-semibold">{attType}</span>
                            {sched?.subject?.name && (
                              <span className="text-slate-500">
                                {' '}
                                • {sched.subject.name}
                                {sched.classroom?.name
                                  ? ` (${sched.classroom.name})`
                                  : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {formatTimeValue(a.check_in_time)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">
                            {formatTimeValue(a.check_out_time)}
                          </td>
                          <td className="py-2.5 px-3 text-center font-bold whitespace-nowrap">
                            {Number(a.jtm_earned) || 0}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                a.is_within_geofence
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {a.is_within_geofence ? 'Di Lokasi' : 'Luar Radius'}
                              {dist}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {hasMoreGtkAtt && (
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => setAbsensiVisibleCount((c) => c + 20)}
                    className="min-h-[40px] px-5 py-2 rounded-xl bg-white border border-slate-200 hover:border-emerald-300 text-xs font-semibold text-slate-700 hover:text-emerald-800 transition"
                  >
                    Muat Lebih Banyak (
                    {filteredGtkAtt.length - displayedGtkAtt.length} tersisa)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  if (!data.student) {
    return (
      <div className="space-y-5">
        <PersonalEmptyState
          icon={<ClipboardCheck className="w-8 h-8 text-slate-300" />}
          title={
            scope === 'orang-tua'
              ? 'Belum ada data putra/putri terhubung'
              : 'Akun belum tertaut ke data siswa'
          }
          description="Akun Anda belum terhubung dengan data siswa pada buku induk. Silakan hubungi bagian Tata Usaha atau Operator Madrasah."
        />
      </div>
    );
  }

  const displayedAttendances = filteredAttendances.slice(0, absensiVisibleCount);
  const hasMoreAttendances = absensiVisibleCount < filteredAttendances.length;
  const hasAbsensiFilter =
    absensiSearch.trim().length > 0 ||
    absensiStatusFilter !== 'ALL' ||
    absensiKindFilter !== 'ALL';

  const attendanceRate =
    attendances.length > 0
      ? Math.round((studentStatusCounts.HADIR / attendances.length) * 100)
      : 0;

  return (
    <div className="space-y-5 min-w-0">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 sm:gap-4">
        {(['HADIR', 'SAKIT', 'IZIN', 'ALPA'] as const).map((status) => (
          <PersonalStatCard
            key={status}
            label={status}
            value={String(studentStatusCounts[status])}
            tone={
              status === 'HADIR'
                ? 'emerald'
                : status === 'ALPA'
                  ? 'rose'
                  : 'amber'
            }
          />
        ))}
      </div>

      <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="space-y-1 min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 flex flex-wrap items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Catatan Kehadiran</span>
              {attendances.length > 0 && (
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70 tabular-nums">
                  {attendanceRate}% Hadir
                </span>
              )}
            </h2>
            {attendances.length > 0 && (
              <div className="w-40 max-w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all"
                  style={{ width: `${attendanceRate}%` }}
                />
              </div>
            )}
          </div>
          {attendances.length > 0 && (
            <span className="text-[11px] font-medium text-slate-500 tabular-nums shrink-0">
              Menampilkan {displayedAttendances.length} dari {filteredAttendances.length} catatan
            </span>
          )}
        </div>

        {attendances.length > 0 && (
          <div className="space-y-2.5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 min-w-0">
                <label htmlFor="absensi-search-input" className="sr-only">
                  Cari riwayat absensi
                </label>
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="absensi-search-input"
                  type="text"
                  value={absensiSearch}
                  onChange={(e) => {
                    setAbsensiSearch(e.target.value);
                    setAbsensiVisibleCount(20);
                  }}
                  placeholder="Cari mata pelajaran, tanggal, atau catatan..."
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300/90 bg-white pl-9 pr-10 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {absensiSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setAbsensiSearch('');
                      setAbsensiVisibleCount(20);
                    }}
                    aria-label="Hapus pencarian absensi"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div
                role="group"
                aria-label="Filter status kehadiran"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:overflow-visible shrink-0"
              >
                {(['ALL', 'HADIR', 'SAKIT', 'IZIN', 'ALPA'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    aria-pressed={absensiStatusFilter === st}
                    onClick={() => {
                      setAbsensiStatusFilter(st);
                      setAbsensiVisibleCount(20);
                    }}
                    className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                      absensiStatusFilter === st
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                    }`}
                  >
                    {st === 'ALL' ? 'Semua' : st}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Filter jenis absensi"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5"
              >
                {(
                  [
                    { key: 'ALL', label: 'Semua Jenis' },
                    { key: 'HARIAN', label: 'Harian Kelas' },
                    { key: 'MAPEL', label: 'Per Mata Pelajaran' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={absensiKindFilter === item.key}
                    onClick={() => {
                      setAbsensiKindFilter(item.key);
                      setAbsensiVisibleCount(20);
                    }}
                    className={`min-h-[38px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                      absensiKindFilter === item.key
                        ? 'bg-emerald-700 text-white border-emerald-700'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:border-emerald-300'
                    }`}
                  >
                    {item.key === 'MAPEL' && <BookOpen className="w-3 h-3 shrink-0" />}
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>

              {hasAbsensiFilter && (
                <button
                  type="button"
                  onClick={() => {
                    setAbsensiSearch('');
                    setAbsensiStatusFilter('ALL');
                    setAbsensiKindFilter('ALL');
                    setAbsensiVisibleCount(20);
                  }}
                  className="min-h-[34px] px-2 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-emerald-700 transition"
                >
                  <RotateCcw className="w-3 h-3" /> Reset Filter
                </button>
              )}
            </div>
          </div>
        )}

        {attendances.length === 0 ? (
          <p className="text-xs text-slate-400 text-center py-6">
            Belum ada riwayat absensi tercatat.
          </p>
        ) : filteredAttendances.length === 0 ? (
          <div className="py-8 text-center space-y-2.5">
            <p className="text-xs font-semibold text-slate-600">
              Tidak ada catatan absensi yang sesuai filter.
            </p>
            {hasAbsensiFilter && (
              <button
                type="button"
                onClick={() => {
                  setAbsensiSearch('');
                  setAbsensiStatusFilter('ALL');
                  setAbsensiKindFilter('ALL');
                  setAbsensiVisibleCount(20);
                }}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Card List */}
            <div className="space-y-2.5 md:hidden">
              {displayedAttendances.map((a) => {
                const sched = a.schedule as {
                  start_time?: string | null;
                  end_time?: string | null;
                  subject?: { name?: string | null } | null;
                } | null;
                const cls = a.classroom as { name?: string | null } | null;
                const status = String(a.status || '-').trim().toUpperCase();
                const dateVal = a.attendance_date
                  ? String(a.attendance_date)
                  : null;
                return (
                  <button
                    key={String(a.id)}
                    type="button"
                    onClick={() => setSelectedAttendanceId(String(a.id))}
                    className="w-full text-left modular-card rounded-2xl p-3.5 space-y-1.5 text-xs min-w-0 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800">
                        {formatDateId(dateVal)}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${getAttendanceStatusBadgeClass(
                          status
                        )}`}
                      >
                        {status}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-slate-900 break-words min-w-0">
                        {sched?.subject?.name
                          ? `Mapel: ${sched.subject.name}`
                          : 'Absensi Harian Kelas'}
                      </p>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-emerald-600 shrink-0 transition" />
                    </div>
                    {(sched?.start_time || cls?.name) && (
                      <p className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums">
                        {sched?.start_time && (
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 shrink-0" />
                            {formatTimeShort(sched.start_time)}
                            {sched.end_time ? `–${formatTimeShort(sched.end_time)}` : ''}
                          </span>
                        )}
                        {cls?.name && <span>Kelas {cls.name}</span>}
                      </p>
                    )}
                    {Boolean(a.notes) && (
                      <p className="text-[11px] text-slate-500 break-words bg-slate-50 rounded-xl px-2.5 py-1.5 line-clamp-2">
                        Catatan: {String(a.notes)}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-semibold">
                    <th className="py-2.5 px-3 whitespace-nowrap">Tanggal</th>
                    <th className="py-2.5 px-3">Jenis / Mata Pelajaran</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Waktu / Kelas</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Status</th>
                    <th className="py-2.5 px-3">Catatan</th>
                    <th className="py-2.5 px-3 text-center whitespace-nowrap">Detail</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayedAttendances.map((a) => {
                    const sched = a.schedule as {
                      start_time?: string | null;
                      end_time?: string | null;
                      subject?: { name?: string | null } | null;
                    } | null;
                    const cls = a.classroom as { name?: string | null } | null;
                    const status = String(a.status || '-').trim().toUpperCase();
                    const dateVal = a.attendance_date
                      ? String(a.attendance_date)
                      : null;
                    return (
                      <tr key={String(a.id)} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-medium whitespace-nowrap text-slate-700">
                          {formatDateId(dateVal)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800 font-medium break-words">
                          {sched?.subject?.name
                            ? `Mapel: ${sched.subject.name}`
                            : 'Absensi Harian Kelas'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap tabular-nums">
                          {sched?.start_time
                            ? `${formatTimeShort(sched.start_time)}${
                                sched.end_time ? `–${formatTimeShort(sched.end_time)}` : ''
                              }`
                            : cls?.name
                              ? `Kelas ${cls.name}`
                              : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${getAttendanceStatusBadgeClass(
                              status
                            )}`}
                          >
                            {status}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 max-w-[240px] truncate">
                          {a.notes ? String(a.notes) : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setSelectedAttendanceId(String(a.id))}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 text-slate-700 font-semibold text-[11px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
                          >
                            <span>Detail</span>
                            <ChevronRight className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {hasMoreAttendances && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => setAbsensiVisibleCount((c) => c + 20)}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-white border border-slate-200 hover:border-emerald-300 text-xs font-semibold text-slate-700 hover:text-emerald-800 transition"
                >
                  Muat Lebih Banyak (
                  {filteredAttendances.length - displayedAttendances.length} tersisa)
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {selectedAttendance && (
        <StudentAttendanceDetailModal
          record={selectedAttendance}
          onClose={() => setSelectedAttendanceId(null)}
        />
      )}
    </div>
  );
}

const HONOR_MONTHS = [
  '',
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export function HonorariumSection({
  data,
  onSelectHonorSlip,
}: {
  data: PersonalPayload;
  onSelectHonorSlip: (slip: HonorariumSlipData) => void;
}) {
  if (!data.teacher) {
    return (
      <PersonalEmptyState
        icon={<Banknote className="w-8 h-8 text-slate-300" />}
        title="Akun belum tertaut ke data GTK"
        description="Akun Anda belum ditautkan dengan data Guru/Tenaga Kependidikan. Silakan hubungi Operator atau Tata Usaha."
      />
    );
  }

  if (data.honorariums.length === 0) {
    return (
      <PersonalEmptyState
        icon={<Banknote className="w-8 h-8 text-slate-300" />}
        title="Belum ada slip honorarium"
        description="Slip honorarium bulanan akan muncul setelah Bendahara menerbitkan rekap honorarium."
      />
    );
  }

  const totalHonorReceived = data.honorariums.reduce(
    (sum, h) => sum + (Number(h.total_amount) || 0),
    0
  );
  const totalHonorJtm = data.honorariums.reduce(
    (sum, h) => sum + (Number(h.total_jtm) || 0),
    0
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5 sm:gap-4">
        <PersonalStatCard
          label="Total Slip Tersedia"
          value={`${data.honorariums.length} Periode`}
          tone="slate"
        />
        <PersonalStatCard
          label="Akumulasi JTM"
          value={`${totalHonorJtm} JTM`}
          tone="amber"
        />
        <div className="col-span-2 sm:col-span-1">
          <PersonalStatCard
            label="Total Honorarium"
            value={formatRupiah(totalHonorReceived)}
            tone="emerald"
          />
        </div>
      </div>

      <div
        className={`grid gap-4 ${
          data.honorariums.length === 1
            ? 'grid-cols-1 max-w-xl'
            : 'grid-cols-1 md:grid-cols-2'
        }`}
      >
        {data.honorariums.map((h) => {
          const mNum = Number(h.period_month) || 0;
          const monthLabel = HONOR_MONTHS[mNum] || String(h.period_month || '-');
          const statusStr = String(h.status || 'DRAFT').toUpperCase();
          const statusBadge =
            statusStr === 'PAID' || statusStr === 'DIBAYAR' || statusStr === 'LUNAS'
              ? 'bg-emerald-100 text-emerald-800'
              : statusStr === 'APPROVED' || statusStr === 'DISETUJUI'
                ? 'bg-sky-100 text-sky-800'
                : 'bg-amber-100 text-amber-800';

          return (
            <div
              key={String(h.id)}
              className="glass-card rounded-3xl p-4 sm:p-5 space-y-3 border border-slate-200 min-w-0"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-2.5 flex-wrap">
                <span className="text-xs sm:text-sm font-bold text-slate-900">
                  {monthLabel} {String(h.period_year || '')}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${statusBadge}`}
                >
                  {statusStr}
                </span>
              </div>
              <div className="space-y-1.5 text-xs text-slate-600">
                <div className="flex justify-between gap-2">
                  <span>Total JTM:</span>
                  <strong className="text-slate-900 shrink-0">
                    {Number(h.total_jtm) || 0} JTM
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Honor JTM:</span>
                  <strong className="text-slate-900 shrink-0">
                    {formatRupiah(Number(h.jtm_honorarium_amount) || 0)}
                  </strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Tunjangan Tugas &amp; Transport:</span>
                  <strong className="text-slate-900 shrink-0">
                    {formatRupiah(
                      (Number(h.additional_duty_allowance) || 0) +
                        (Number(h.transport_allowance) || 0)
                    )}
                  </strong>
                </div>
                <div className="flex justify-between gap-2 pt-2 border-t border-slate-100 text-sm font-black text-emerald-800">
                  <span>Total Diterima Bersih:</span>
                  <span className="shrink-0">
                    {formatRupiah(Number(h.total_amount) || 0)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onSelectHonorSlip({
                    id: String(h.id),
                    teacherName: data.teacher?.full_name || data.profile.fullName,
                    teacherNip: data.teacher?.nip || null,
                    homeDistanceKm:
                      h.home_distance_km != null
                        ? Number(h.home_distance_km)
                        : data.teacher?.home_distance_km ?? null,
                    periodMonth: Number(h.period_month) || 1,
                    periodYear: Number(h.period_year) || new Date().getFullYear(),
                    teachingJtm: Number(h.teaching_jtm) || 0,
                    substituteJtm: Number(h.substitute_jtm) || 0,
                    examSupervisorJtm: Number(h.exam_supervisor_jtm) || 0,
                    examCommitteeJtm: Number(h.exam_committee_jtm) || 0,
                    eventJtm: Number(h.event_jtm) || 0,
                    picketJtm: Number(h.picket_jtm) || 0,
                    ceremonyJtm: Number(h.ceremony_jtm) || 0,
                    paidHolidayJtm: Number(h.paid_holiday_jtm) || 0,
                    totalJtm: Number(h.total_jtm) || 0,
                    ratePerJtm: Number(h.rate_per_jtm) || 0,
                    jtmHonorariumAmount: Number(h.jtm_honorarium_amount) || 0,
                    additionalDutyAllowance: Number(h.additional_duty_allowance) || 0,
                    transportAllowance: Number(h.transport_allowance) || 0,
                    totalAmount: Number(h.total_amount) || 0,
                    status: statusStr,
                    dutyItems: (h.items as HonorariumDutyItem[]) || [],
                  })
                }
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white font-semibold py-2 px-3 text-xs transition"
              >
                <Download className="w-3.5 h-3.5" /> Lihat &amp; Unduh Slip (PNG / PDF)
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
