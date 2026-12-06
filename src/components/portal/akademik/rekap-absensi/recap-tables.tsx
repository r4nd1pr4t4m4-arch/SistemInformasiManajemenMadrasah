'use client';

import { useState } from 'react';
import {
  BookOpenCheck,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  UserCheck,
  Users,
} from 'lucide-react';
import { AkademikEmptyState, AkademikModal } from '../akademik-ui';
import {
  PAGE_SIZE,
  type DailyStudentRecapRow,
  type RekapAbsensiSection,
  type SubjectStudentRecapRow,
  type TeacherRecapRow,
} from './types';

interface RecapTablesProps {
  tab: RekapAbsensiSection;
  loading: boolean;
  refreshing?: boolean;
  startDate?: string;
  endDate?: string;
  hasCustomFilter?: boolean;
  onResetFilters?: () => void;
  pagedGuru: TeacherRecapRow[];
  pagedDailyStudent: DailyStudentRecapRow[];
  pagedSubjectStudent: SubjectStudentRecapRow[];
  activeRowsCount: number;
  currentPage: number;
  totalPages: number;
  pageStart: number;
  onPrevPage: () => void;
  onNextPage: () => void;
}

function getPresenceBadgeClass(pct: number): string {
  if (pct >= 90) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (pct >= 75) return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-rose-50 text-rose-700 border-rose-200';
}

function getPresenceBarClass(pct: number): string {
  if (pct >= 90) return 'bg-emerald-600';
  if (pct >= 75) return 'bg-amber-500';
  return 'bg-rose-600';
}

export function RecapTables({
  tab,
  loading,
  refreshing = false,
  startDate,
  endDate,
  hasCustomFilter = false,
  onResetFilters,
  pagedGuru,
  pagedDailyStudent,
  pagedSubjectStudent,
  activeRowsCount,
  currentPage,
  totalPages,
  pageStart,
  onPrevPage,
  onNextPage,
}: RecapTablesProps) {
  const [detailGuru, setDetailGuru] = useState<TeacherRecapRow | null>(null);
  const [detailDailyStudent, setDetailDailyStudent] = useState<DailyStudentRecapRow | null>(null);
  const [detailSubjectStudent, setDetailSubjectStudent] =
    useState<SubjectStudentRecapRow | null>(null);

  return (
    <>
      <div
        className={`glass-card rounded-3xl p-4 sm:p-5 space-y-4 transition-opacity ${
          refreshing ? 'opacity-70' : 'opacity-100'
        }`}
      >
      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500 flex items-center justify-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-emerald-600" /> Memuat rekapitulasi
          absensi...
        </div>
      ) : (
        <>
          {tab === 'guru' && (
            <div className="md:hidden print:hidden space-y-3">
              {pagedGuru.length === 0 ? (
                <div className="space-y-3">
                  <AkademikEmptyState
                    compact
                    icon={<UserCheck className="w-6 h-6 text-slate-300" />}
                    message="Tidak ada data absensi guru pada periode ini."
                  />
                  {hasCustomFilter && onResetFilters && (
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={onResetFilters}
                        className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                      >
                        Reset Filter
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                pagedGuru.map((r) => (
                  <div
                    key={r.teacher_id}
                    className="rounded-2xl border border-slate-200/80 bg-white p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setDetailGuru(r)}
                          className="font-semibold text-sm text-slate-900 hover:text-emerald-700 text-left break-words transition cursor-pointer"
                        >
                          {r.full_name}
                        </button>
                        <p className="text-[11px] text-slate-400">NIP: {r.nip || '-'}</p>
                      </div>
                      <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-bold tabular-nums">
                        {r.total_jtm} JTM
                      </span>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center text-[11px] bg-slate-50 rounded-xl p-2">
                      <div>
                        <p className="text-slate-400">Hari Hadir</p>
                        <p className="font-bold text-slate-800 tabular-nums">
                          {r.total_days_present}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-400">Terkonfirmasi</p>
                        <p className="font-bold text-emerald-700 tabular-nums">
                          {r.confirmed_sessions}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-400">Rata-rata</p>
                        <p className="font-bold text-sky-700 tabular-nums">
                          {r.avg_presence_pct != null ? `${r.avg_presence_pct}%` : '-'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100">
                          Mengajar: <b>{r.teaching_sessions}</b>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100">
                          Piket: <b>{r.picket_sessions}</b>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100">
                          Ujian: <b>{r.exam_sessions}</b>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100">
                          Acara: <b>{r.event_sessions}</b>
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100">
                          Izin Keluar: <b>{r.total_short_leave_minutes} mnt</b>
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setDetailGuru(r)}
                        aria-label={`Lihat detail rekap ${r.full_name}`}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer shrink-0"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Detail
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'siswa-harian' && (
            <div className="md:hidden print:hidden space-y-3">
              {pagedDailyStudent.length === 0 ? (
                <div className="space-y-3">
                  <AkademikEmptyState
                    compact
                    icon={<Users className="w-6 h-6 text-slate-300" />}
                    message="Tidak ada data absensi siswa harian (piket) pada periode ini."
                  />
                  {hasCustomFilter && onResetFilters && (
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={onResetFilters}
                        className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                      >
                        Reset Filter
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                pagedDailyStudent.map((r) => (
                  <div
                    key={`${r.student_id}-${r.classroom_id}`}
                    className="rounded-2xl border border-slate-200/80 bg-white p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setDetailDailyStudent(r)}
                          className="font-semibold text-sm text-slate-900 hover:text-emerald-700 text-left break-words transition cursor-pointer"
                        >
                          {r.full_name}
                        </button>
                        <p className="text-[11px] text-slate-400 break-words">
                          NIS: {r.nis || '-'} • {r.classroom_name}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-2.5 py-0.5 rounded-full border text-[11px] font-bold tabular-nums ${getPresenceBadgeClass(
                          r.presence_pct
                        )}`}
                      >
                        {r.presence_pct}%
                      </span>
                    </div>

                    <div className="grid grid-cols-5 gap-1.5 text-center text-[11px] bg-slate-50 rounded-xl p-2 tabular-nums">
                      <div>
                        <p className="text-slate-400">Hadir</p>
                        <p className="font-bold text-emerald-700">{r.hadir}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Sakit</p>
                        <p className="font-bold text-amber-700">{r.sakit}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Izin</p>
                        <p className="font-bold text-sky-700">{r.izin}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Alpa</p>
                        <p className="font-bold text-rose-700">{r.alpa}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Total</p>
                        <p className="font-bold text-slate-800">{r.total}</p>
                      </div>
                    </div>

                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => setDetailDailyStudent(r)}
                        aria-label={`Lihat detail rekap harian ${r.full_name}`}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Detail
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'siswa-mapel' && (
            <div className="md:hidden print:hidden space-y-3">
              {pagedSubjectStudent.length === 0 ? (
                <div className="space-y-3">
                  <AkademikEmptyState
                    compact
                    icon={<BookOpenCheck className="w-6 h-6 text-slate-300" />}
                    message="Tidak ada data absensi siswa per mata pelajaran pada periode ini."
                  />
                  {hasCustomFilter && onResetFilters && (
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={onResetFilters}
                        className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                      >
                        Reset Filter
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                pagedSubjectStudent.map((r) => (
                  <div
                    key={r.key}
                    className="rounded-2xl border border-slate-200/80 bg-white p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setDetailSubjectStudent(r)}
                          className="font-semibold text-sm text-slate-900 hover:text-emerald-700 text-left break-words transition cursor-pointer"
                        >
                          {r.full_name}
                        </button>
                        <p className="text-[11px] text-slate-400 break-words">
                          NIS: {r.nis || '-'} • {r.classroom_name}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 px-2.5 py-0.5 rounded-full border text-[11px] font-bold tabular-nums ${getPresenceBadgeClass(
                          r.presence_pct
                        )}`}
                      >
                        {r.presence_pct}%
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 font-medium break-words">
                        {r.subject_name}
                      </span>
                      <span className="text-slate-500 break-words">Guru: {r.teacher_name}</span>
                    </div>

                    <div className="grid grid-cols-5 gap-1.5 text-center text-[11px] bg-slate-50 rounded-xl p-2 tabular-nums">
                      <div>
                        <p className="text-slate-400">H</p>
                        <p className="font-bold text-emerald-700">{r.hadir}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">S</p>
                        <p className="font-bold text-amber-700">{r.sakit}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">I</p>
                        <p className="font-bold text-sky-700">{r.izin}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">A</p>
                        <p className="font-bold text-rose-700">{r.alpa}</p>
                      </div>
                      <div>
                        <p className="text-slate-400">Total</p>
                        <p className="font-bold text-slate-800">{r.total}</p>
                      </div>
                    </div>

                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => setDetailSubjectStudent(r)}
                        aria-label={`Lihat detail rekap mapel ${r.full_name}`}
                        className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Detail
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0 hidden md:block print:block">
            {tab === 'guru' ? (
              <table className="w-full text-xs min-w-[760px]">
                <thead>
                  <tr className="border-b border-slate-200 text-left font-semibold text-slate-500 uppercase whitespace-nowrap">
                    <th className="py-3 px-3">Nama Guru</th>
                    <th className="py-3 px-3 text-center">Hari Hadir</th>
                    <th className="py-3 px-3 text-center">Mengajar</th>
                    <th className="py-3 px-3 text-center">Piket</th>
                    <th className="py-3 px-3 text-center">Ujian</th>
                    <th className="py-3 px-3 text-center">Acara</th>
                    <th className="py-3 px-3 text-center">Terkonfirmasi</th>
                    <th className="py-3 px-3 text-center">Total JTM</th>
                    <th className="py-3 px-3 text-center">Izin Keluar</th>
                    <th className="py-3 px-3 text-center">Rata-rata Hadir</th>
                    <th className="py-3 px-3 text-right print:hidden">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {pagedGuru.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-6">
                        <div className="space-y-3">
                          <AkademikEmptyState
                            compact
                            icon={<UserCheck className="w-6 h-6 text-slate-300" />}
                            message="Tidak ada data absensi guru pada periode ini."
                          />
                          {hasCustomFilter && onResetFilters && (
                            <div className="flex justify-center print:hidden">
                              <button
                                type="button"
                                onClick={onResetFilters}
                                className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                              >
                                Reset Filter
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    pagedGuru.map((r) => (
                      <tr key={r.teacher_id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => setDetailGuru(r)}
                            className="font-semibold text-slate-900 hover:text-emerald-700 text-left transition cursor-pointer"
                          >
                            {r.full_name}
                          </button>
                          <p className="text-[11px] text-slate-400">NIP: {r.nip || '-'}</p>
                        </td>
                        <td className="py-3 px-3 text-center font-semibold">
                          {r.total_days_present}
                        </td>
                        <td className="py-3 px-3 text-center">{r.teaching_sessions}</td>
                        <td className="py-3 px-3 text-center">{r.picket_sessions}</td>
                        <td className="py-3 px-3 text-center">{r.exam_sessions}</td>
                        <td className="py-3 px-3 text-center">{r.event_sessions}</td>
                        <td className="py-3 px-3 text-center font-semibold text-emerald-700">
                          {r.confirmed_sessions}
                        </td>
                        <td className="py-3 px-3 text-center font-bold text-slate-900">
                          {r.total_jtm}
                        </td>
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          {r.total_short_leave_minutes} mnt
                        </td>
                        <td className="py-3 px-3 text-center font-semibold">
                          {r.avg_presence_pct != null ? `${r.avg_presence_pct}%` : '-'}
                        </td>
                        <td className="py-3 px-3 text-right print:hidden">
                          <button
                            type="button"
                            onClick={() => setDetailGuru(r)}
                            aria-label={`Lihat detail rekap ${r.full_name}`}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Detail
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : tab === 'siswa-harian' ? (
              <table className="w-full text-xs min-w-[680px]">
                <thead>
                  <tr className="border-b border-slate-200 text-left font-semibold text-slate-500 uppercase whitespace-nowrap">
                    <th className="py-3 px-3">Nama Siswa</th>
                    <th className="py-3 px-3">NIS</th>
                    <th className="py-3 px-3">Kelas</th>
                    <th className="py-3 px-3 text-center text-emerald-700">Hadir</th>
                    <th className="py-3 px-3 text-center text-amber-700">Sakit</th>
                    <th className="py-3 px-3 text-center text-sky-700">Izin</th>
                    <th className="py-3 px-3 text-center text-rose-700">Alpa</th>
                    <th className="py-3 px-3 text-center">Total</th>
                    <th className="py-3 px-3 text-center">Persentase</th>
                    <th className="py-3 px-3 text-right print:hidden">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {pagedDailyStudent.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-6">
                        <div className="space-y-3">
                          <AkademikEmptyState
                            compact
                            icon={<Users className="w-6 h-6 text-slate-300" />}
                            message="Tidak ada data absensi siswa harian (piket) pada periode ini."
                          />
                          {hasCustomFilter && onResetFilters && (
                            <div className="flex justify-center print:hidden">
                              <button
                                type="button"
                                onClick={onResetFilters}
                                className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                              >
                                Reset Filter
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    pagedDailyStudent.map((r) => (
                      <tr
                        key={`${r.student_id}-${r.classroom_id}`}
                        className="hover:bg-slate-50/80 transition-colors"
                      >
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => setDetailDailyStudent(r)}
                            className="font-semibold text-slate-900 hover:text-emerald-700 text-left transition cursor-pointer"
                          >
                            {r.full_name}
                          </button>
                        </td>
                        <td className="py-3 px-3 text-slate-600">{r.nis || '-'}</td>
                        <td className="py-3 px-3 text-slate-600">{r.classroom_name}</td>
                        <td className="py-3 px-3 text-center font-bold text-emerald-700">
                          {r.hadir}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold text-amber-700">
                          {r.sakit}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold text-sky-700">
                          {r.izin}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold text-rose-700">
                          {r.alpa}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold">{r.total}</td>
                        <td className="py-3 px-3 text-center">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-bold ${getPresenceBadgeClass(
                              r.presence_pct
                            )}`}
                          >
                            {r.presence_pct}%
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right print:hidden">
                          <button
                            type="button"
                            onClick={() => setDetailDailyStudent(r)}
                            aria-label={`Lihat detail rekap harian ${r.full_name}`}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Detail
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-xs min-w-[780px]">
                <thead>
                  <tr className="border-b border-slate-200 text-left font-semibold text-slate-500 uppercase whitespace-nowrap">
                    <th className="py-3 px-3">Nama Siswa</th>
                    <th className="py-3 px-3">Kelas</th>
                    <th className="py-3 px-3">Mata Pelajaran</th>
                    <th className="py-3 px-3">Guru Mapel</th>
                    <th className="py-3 px-3 text-center text-emerald-700">H</th>
                    <th className="py-3 px-3 text-center text-amber-700">S</th>
                    <th className="py-3 px-3 text-center text-sky-700">I</th>
                    <th className="py-3 px-3 text-center text-rose-700">A</th>
                    <th className="py-3 px-3 text-center">Total</th>
                    <th className="py-3 px-3 text-center">Persentase</th>
                    <th className="py-3 px-3 text-right print:hidden">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {pagedSubjectStudent.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-6">
                        <div className="space-y-3">
                          <AkademikEmptyState
                            compact
                            icon={<BookOpenCheck className="w-6 h-6 text-slate-300" />}
                            message="Tidak ada data absensi siswa per mata pelajaran pada periode ini."
                          />
                          {hasCustomFilter && onResetFilters && (
                            <div className="flex justify-center print:hidden">
                              <button
                                type="button"
                                onClick={onResetFilters}
                                className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                              >
                                Reset Filter
                              </button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                    pagedSubjectStudent.map((r) => (
                      <tr key={r.key} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => setDetailSubjectStudent(r)}
                            className="font-semibold text-slate-900 hover:text-emerald-700 text-left transition cursor-pointer"
                          >
                            {r.full_name}
                          </button>
                          <p className="text-[11px] text-slate-400">NIS: {r.nis || '-'}</p>
                        </td>
                        <td className="py-3 px-3 text-slate-600">{r.classroom_name}</td>
                        <td className="py-3 px-3 font-medium text-slate-800">{r.subject_name}</td>
                        <td className="py-3 px-3 text-slate-600">{r.teacher_name}</td>
                        <td className="py-3 px-3 text-center font-bold text-emerald-700">
                          {r.hadir}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold text-amber-700">
                          {r.sakit}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold text-sky-700">
                          {r.izin}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold text-rose-700">
                          {r.alpa}
                        </td>
                        <td className="py-3 px-3 text-center font-semibold">{r.total}</td>
                        <td className="py-3 px-3 text-center">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full border text-[11px] font-bold ${getPresenceBadgeClass(
                              r.presence_pct
                            )}`}
                          >
                            {r.presence_pct}%
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right print:hidden">
                          <button
                            type="button"
                            onClick={() => setDetailSubjectStudent(r)}
                            aria-label={`Lihat detail rekap mapel ${r.full_name}`}
                            className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Detail
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>

          {activeRowsCount > PAGE_SIZE && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500 print:hidden">
              <span>
                Menampilkan {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, activeRowsCount)} dari{' '}
                {activeRowsCount} data
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onPrevPage}
                  disabled={currentPage <= 1}
                  aria-label="Halaman sebelumnya"
                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 font-medium text-slate-700 tabular-nums">
                  Hal {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={onNextPage}
                  disabled={currentPage >= totalPages}
                  aria-label="Halaman berikutnya"
                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </>
      )}
      </div>

      {/* Modal Detail Rekap Absensi Guru */}
      <AkademikModal
        open={Boolean(detailGuru)}
        onClose={() => setDetailGuru(null)}
        title="Detail Rekapitulasi Absensi Guru"
      >
        {detailGuru && (
          <div className="space-y-4 text-xs">
            <div className="space-y-1">
              <h4 className="text-sm font-bold text-slate-900 break-words">
                {detailGuru.full_name}
              </h4>
              <p className="text-[11px] text-slate-500">
                NIP: {detailGuru.nip || '-'}
                {startDate && endDate ? ` • Periode ${startDate} s.d. ${endDate}` : ''}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border border-slate-200/80 rounded-2xl p-3 tabular-nums">
              <div>
                <p className="text-[11px] text-slate-500">Hari Hadir</p>
                <p className="text-base font-bold text-slate-900 mt-0.5">
                  {detailGuru.total_days_present}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Total JTM</p>
                <p className="text-base font-bold text-emerald-700 mt-0.5">
                  {detailGuru.total_jtm}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Kehadiran</p>
                <p className="text-base font-bold text-sky-700 mt-0.5">
                  {detailGuru.avg_presence_pct != null ? `${detailGuru.avg_presence_pct}%` : '-'}
                </p>
              </div>
            </div>

            {detailGuru.avg_presence_pct != null && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-slate-600">
                  <span>Tingkat Kehadiran vs Jadwal</span>
                  <strong className="tabular-nums">{detailGuru.avg_presence_pct}%</strong>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600 transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, detailGuru.avg_presence_pct))}%` }}
                  />
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200/80 divide-y divide-slate-100 text-xs tabular-nums">
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-600">Sesi Mengajar</span>
                <strong className="text-slate-900">{detailGuru.teaching_sessions}</strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-600">Sesi Piket</span>
                <strong className="text-slate-900">{detailGuru.picket_sessions}</strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-600">Sesi Ujian</span>
                <strong className="text-slate-900">{detailGuru.exam_sessions}</strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-600">Sesi Acara / Upacara</span>
                <strong className="text-slate-900">{detailGuru.event_sessions}</strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-600">Sesi Terkonfirmasi Admin</span>
                <strong className="text-emerald-700">{detailGuru.confirmed_sessions}</strong>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-600">Akumulasi Izin Keluar</span>
                <strong className="text-slate-900">
                  {detailGuru.total_short_leave_minutes} menit
                </strong>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setDetailGuru(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </AkademikModal>

      {/* Modal Detail Rekap Absensi Siswa Harian */}
      <AkademikModal
        open={Boolean(detailDailyStudent)}
        onClose={() => setDetailDailyStudent(null)}
        title="Detail Rekap Absensi Siswa Harian"
      >
        {detailDailyStudent && (
          <div className="space-y-4 text-xs">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900 break-words">
                  {detailDailyStudent.full_name}
                </h4>
                <span
                  className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold tabular-nums ${getPresenceBadgeClass(
                    detailDailyStudent.presence_pct
                  )}`}
                >
                  {detailDailyStudent.presence_pct}% Hadir
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Kelas: <strong className="text-slate-700">{detailDailyStudent.classroom_name}</strong>{' '}
                • NIS: {detailDailyStudent.nis || '-'}
                {detailDailyStudent.nisn ? ` • NISN: ${detailDailyStudent.nisn}` : ''}
              </p>
              {startDate && endDate && (
                <p className="text-[11px] text-slate-400">
                  Periode {startDate} s.d. {endDate}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span>Tingkat Kehadiran Harian</span>
                <strong className="tabular-nums">{detailDailyStudent.presence_pct}%</strong>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${getPresenceBarClass(
                    detailDailyStudent.presence_pct
                  )}`}
                  style={{
                    width: `${Math.min(100, Math.max(0, detailDailyStudent.presence_pct))}%`,
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center bg-slate-50 border border-slate-200/80 rounded-2xl p-3 tabular-nums">
              <div>
                <p className="text-[11px] text-slate-500">Hadir</p>
                <p className="text-base font-bold text-emerald-700 mt-0.5">
                  {detailDailyStudent.hadir}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Sakit</p>
                <p className="text-base font-bold text-amber-700 mt-0.5">
                  {detailDailyStudent.sakit}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Izin</p>
                <p className="text-base font-bold text-sky-700 mt-0.5">
                  {detailDailyStudent.izin}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Alpa</p>
                <p className="text-base font-bold text-rose-700 mt-0.5">
                  {detailDailyStudent.alpa}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between tabular-nums">
              <span className="text-slate-600">Total Catatan Absensi Harian</span>
              <strong className="text-slate-900">{detailDailyStudent.total} hari</strong>
            </div>

            {(detailDailyStudent.presence_pct < 75 || detailDailyStudent.alpa >= 3) && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-800 text-[11px] leading-relaxed">
                Perlu perhatian pembinaan: persentase kehadiran rendah atau jumlah alpa mencapai{' '}
                <strong>{detailDailyStudent.alpa} hari</strong> pada periode ini.
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setDetailDailyStudent(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </AkademikModal>

      {/* Modal Detail Rekap Absensi Siswa per Mapel */}
      <AkademikModal
        open={Boolean(detailSubjectStudent)}
        onClose={() => setDetailSubjectStudent(null)}
        title="Detail Rekap Absensi Siswa per Mapel"
      >
        {detailSubjectStudent && (
          <div className="space-y-4 text-xs">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-bold text-slate-900 break-words">
                  {detailSubjectStudent.full_name}
                </h4>
                <span
                  className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold tabular-nums ${getPresenceBadgeClass(
                    detailSubjectStudent.presence_pct
                  )}`}
                >
                  {detailSubjectStudent.presence_pct}% Hadir
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Kelas:{' '}
                <strong className="text-slate-700">{detailSubjectStudent.classroom_name}</strong> •
                NIS: {detailSubjectStudent.nis || '-'}
              </p>
              {startDate && endDate && (
                <p className="text-[11px] text-slate-400">
                  Periode {startDate} s.d. {endDate}
                </p>
              )}
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Mata Pelajaran</span>
                <strong className="text-emerald-800 text-right break-words">
                  {detailSubjectStudent.subject_name}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Guru Pengampu</span>
                <strong className="text-slate-900 text-right break-words">
                  {detailSubjectStudent.teacher_name}
                </strong>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-600">
                <span>Tingkat Kehadiran Mapel</span>
                <strong className="tabular-nums">{detailSubjectStudent.presence_pct}%</strong>
              </div>
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${getPresenceBarClass(
                    detailSubjectStudent.presence_pct
                  )}`}
                  style={{
                    width: `${Math.min(100, Math.max(0, detailSubjectStudent.presence_pct))}%`,
                  }}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center bg-slate-50 border border-slate-200/80 rounded-2xl p-3 tabular-nums">
              <div>
                <p className="text-[11px] text-slate-500">Hadir</p>
                <p className="text-base font-bold text-emerald-700 mt-0.5">
                  {detailSubjectStudent.hadir}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Sakit</p>
                <p className="text-base font-bold text-amber-700 mt-0.5">
                  {detailSubjectStudent.sakit}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Izin</p>
                <p className="text-base font-bold text-sky-700 mt-0.5">
                  {detailSubjectStudent.izin}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Alpa</p>
                <p className="text-base font-bold text-rose-700 mt-0.5">
                  {detailSubjectStudent.alpa}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 px-3.5 py-2.5 flex items-center justify-between tabular-nums">
              <span className="text-slate-600">Total Pertemuan Tercatat</span>
              <strong className="text-slate-900">{detailSubjectStudent.total} sesi</strong>
            </div>

            {(detailSubjectStudent.presence_pct < 75 || detailSubjectStudent.alpa >= 3) && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-rose-800 text-[11px] leading-relaxed">
                Perlu perhatian pembinaan pada mapel{' '}
                <strong>{detailSubjectStudent.subject_name}</strong>: persentase kehadiran rendah
                atau jumlah alpa mencapai <strong>{detailSubjectStudent.alpa} sesi</strong>.
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setDetailSubjectStudent(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </AkademikModal>
    </>
  );
}
