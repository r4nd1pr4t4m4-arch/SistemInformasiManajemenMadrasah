'use client';

import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FileText,
  Info,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import { getWibTodayDateString } from '@/lib/domain/jtm-late-penalty';
import { AkademikEmptyState, AkademikModal } from '../akademik-ui';
import {
  DAY_NAMES,
  type ConfirmationRow,
  type PicketAttOpt,
  type PostAcaraFn,
  type SchoolEvent,
  type ShowToastFn,
  type TeacherOpt,
} from './types';

interface KonfirmasiSectionProps {
  events: SchoolEvent[];
  teachers: TeacherOpt[];
  confirmations: ConfirmationRow[];
  confirmedPickets: PicketAttOpt[];
  canManageEvents: boolean;
  isPicketTeacher?: boolean;
  submitting: boolean;
  refreshing?: boolean;
  postAcara: PostAcaraFn;
  showToast: ShowToastFn;
}

const CONFIRM_PAGE_SIZE = 8;

interface ConfirmFormState {
  event_id: string;
  teacher_id: string;
  event_date: string;
  picket_attendance_id: string;
  notes: string;
}

function formatDayName(dayOfWeek: number | null | undefined): string {
  if (typeof dayOfWeek === 'number' && dayOfWeek >= 1 && dayOfWeek <= 7) {
    return DAY_NAMES[dayOfWeek];
  }
  return 'Belum ditentukan';
}

function formatEventRangeLabel(ev: SchoolEvent): string {
  if (ev.event_type === 'RUTIN_MINGGUAN') {
    return `Rutin ${formatDayName(ev.day_of_week)}`;
  }
  if (ev.start_date && ev.end_date && ev.end_date !== ev.start_date) {
    return `${ev.start_date} s.d. ${ev.end_date}`;
  }
  return ev.start_date || 'Insidental';
}

function formatEventTime(
  startTime: string | null | undefined,
  endTime: string | null | undefined
): string {
  const start = startTime ? startTime.slice(0, 5) : '';
  const end = endTime ? endTime.slice(0, 5) : '';
  if (start && end) return `${start}–${end} WIB`;
  if (start) return `Mulai ${start} WIB`;
  if (end) return `Hingga ${end} WIB`;
  return 'Waktu fleksibel';
}

function formatTimestampWib(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}

export function KonfirmasiSection({
  events,
  teachers,
  confirmations,
  confirmedPickets,
  canManageEvents,
  isPicketTeacher = false,
  submitting,
  refreshing = false,
  postAcara,
  showToast,
}: KonfirmasiSectionProps) {
  const todayWib = useMemo(() => getWibTodayDateString(), []);

  const defaultPicketId = useMemo(() => {
    if (canManageEvents || confirmedPickets.length === 0) return '';
    const todayMatch = confirmedPickets.find((p) => p.attendance_date === todayWib);
    if (todayMatch) return todayMatch.id;
    return confirmedPickets.length === 1 ? confirmedPickets[0].id : '';
  }, [canManageEvents, confirmedPickets, todayWib]);

  const [confirmForm, setConfirmForm] = useState<ConfirmFormState>(() => ({
    event_id: '',
    teacher_id: '',
    event_date: todayWib,
    picket_attendance_id: defaultPicketId,
    notes: '',
  }));
  const [confirmSearch, setConfirmSearch] = useState('');
  const [confirmRoleFilter, setConfirmRoleFilter] = useState<'ALL' | 'ADMIN' | 'GURU_PIKET'>(
    'ALL'
  );
  const [confirmPage, setConfirmPage] = useState(1);
  const [detailConfirmation, setDetailConfirmation] = useState<ConfirmationRow | null>(null);

  const effectivePicketId =
    confirmForm.picket_attendance_id &&
    confirmedPickets.some((p) => p.id === confirmForm.picket_attendance_id)
      ? confirmForm.picket_attendance_id
      : !canManageEvents
        ? defaultPicketId
        : '';

  const canConfirm = canManageEvents || confirmedPickets.length > 0;
  const activeEvents = useMemo(() => events.filter((ev) => ev.is_active), [events]);

  const selectedEvent = useMemo(
    () => activeEvents.find((ev) => ev.id === confirmForm.event_id),
    [activeEvents, confirmForm.event_id]
  );
  const selectedPicket = useMemo(
    () => confirmedPickets.find((p) => p.id === effectivePicketId),
    [confirmedPickets, effectivePicketId]
  );

  const dateMismatchError = useMemo(() => {
    if (!selectedEvent || !confirmForm.event_date) return null;
    const d = new Date(`${confirmForm.event_date}T00:00:00Z`);
    if (Number.isNaN(d.getTime())) {
      return 'Format tanggal pelaksanaan tidak valid.';
    }
    if (selectedEvent.event_type === 'RUTIN_MINGGUAN') {
      const isoDay = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
      if (selectedEvent.day_of_week !== isoDay) {
        return `Tanggal ${confirmForm.event_date} (${formatDayName(isoDay)}) tidak sesuai jadwal rutin setiap hari ${formatDayName(selectedEvent.day_of_week)}.`;
      }
    } else if (
      (selectedEvent.start_date && confirmForm.event_date < selectedEvent.start_date) ||
      (selectedEvent.end_date && confirmForm.event_date > selectedEvent.end_date)
    ) {
      return `Tanggal ${confirmForm.event_date} di luar rentang acara (${formatEventRangeLabel(selectedEvent)}).`;
    }
    return null;
  }, [selectedEvent, confirmForm.event_date]);

  const picketDateMismatch =
    Boolean(selectedPicket) &&
    Boolean(confirmForm.event_date) &&
    selectedPicket!.attendance_date !== confirmForm.event_date;

  const isDuplicateConfirmation = useMemo(() => {
    if (!confirmForm.event_id || !confirmForm.teacher_id || !confirmForm.event_date) return false;
    return confirmations.some(
      (c) =>
        (c.event_id === confirmForm.event_id || c.event?.id === confirmForm.event_id) &&
        (c.teacher_id === confirmForm.teacher_id || c.teacher?.id === confirmForm.teacher_id) &&
        c.event_date === confirmForm.event_date
    );
  }, [confirmations, confirmForm.event_id, confirmForm.teacher_id, confirmForm.event_date]);

  const stats = useMemo(() => {
    let adminCount = 0;
    let picketCount = 0;
    for (const c of confirmations) {
      if (c.confirmed_by_role === 'GURU_PIKET') picketCount += 1;
      else adminCount += 1;
    }
    return {
      total: confirmations.length,
      admin: adminCount,
      picket: picketCount,
      activeEvents: activeEvents.length,
      confirmedPickets: confirmedPickets.length,
    };
  }, [confirmations, activeEvents.length, confirmedPickets.length]);

  const filteredConfirmations = useMemo(() => {
    const filteredByRole =
      confirmRoleFilter === 'ALL'
        ? confirmations
        : confirmations.filter((c) => c.confirmed_by_role === confirmRoleFilter);

    const query = confirmSearch.trim().toLowerCase();
    if (!query) return filteredByRole;

    return filteredByRole.filter((c) => {
      const haystack = [
        c.teacher?.full_name,
        c.event?.title,
        c.event_date,
        c.confirmed_by_role === 'GURU_PIKET' ? 'guru piket' : 'admin',
        c.notes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [confirmations, confirmRoleFilter, confirmSearch]);

  const totalConfirmPages = Math.max(
    1,
    Math.ceil(filteredConfirmations.length / CONFIRM_PAGE_SIZE)
  );
  const safeConfirmPage = Math.min(confirmPage, totalConfirmPages);
  const paginatedConfirmations = useMemo(
    () =>
      filteredConfirmations.slice(
        (safeConfirmPage - 1) * CONFIRM_PAGE_SIZE,
        safeConfirmPage * CONFIRM_PAGE_SIZE
      ),
    [filteredConfirmations, safeConfirmPage]
  );

  const isFormDirty =
    confirmForm.event_id !== '' ||
    confirmForm.teacher_id !== '' ||
    confirmForm.notes.trim() !== '';

  const hasActiveFilter = confirmRoleFilter !== 'ALL' || confirmSearch.trim() !== '';

  async function handleConfirmSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canConfirm) {
      showToast(
        'error',
        'Anda tidak memiliki izin atau presensi Guru Piket terkonfirmasi untuk aksi ini.'
      );
      return;
    }
    if (!confirmForm.event_id || !confirmForm.teacher_id) {
      showToast('error', 'Pilih acara/kegiatan dan guru yang hadir.');
      return;
    }
    if (!confirmForm.event_date) {
      showToast('error', 'Tanggal pelaksanaan wajib diisi.');
      return;
    }
    if (!canManageEvents && !effectivePicketId) {
      showToast('error', 'Pilih presensi Guru Piket hari ini terlebih dahulu.');
      return;
    }
    if (dateMismatchError) {
      showToast('error', dateMismatchError);
      return;
    }
    if (picketDateMismatch) {
      showToast(
        'error',
        `Guru Piket hanya dapat mengonfirmasi acara pada tanggal piketnya (${selectedPicket?.attendance_date}).`
      );
      return;
    }
    if (isDuplicateConfirmation) {
      showToast(
        'error',
        'Kehadiran guru tersebut pada acara dan tanggal ini sudah dikonfirmasi sebelumnya.'
      );
      return;
    }

    const ok = await postAcara(
      {
        action: 'CONFIRM_EVENT_ATTENDANCE',
        event_id: confirmForm.event_id,
        teacher_id: confirmForm.teacher_id,
        event_date: confirmForm.event_date,
        picket_attendance_id: effectivePicketId || null,
        notes: confirmForm.notes.trim() || null,
      },
      'Kehadiran guru pada acara berhasil dikonfirmasi.'
    );
    if (ok) {
      setConfirmForm((prev) => ({
        ...prev,
        teacher_id: '',
        notes: '',
        picket_attendance_id: effectivePicketId,
      }));
      setConfirmPage(1);
    }
  }

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Total Konfirmasi</p>
            <UserCheck className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {stats.total}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Acara Aktif</p>
            <CalendarDays className="w-4 h-4 text-emerald-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {stats.activeEvents}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Oleh Guru Piket</p>
            <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-amber-700 mt-1 tabular-nums">
            {stats.picket}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Piket Terkonfirmasi</p>
            <CheckCircle2 className="w-4 h-4 text-sky-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-sky-700 mt-1 tabular-nums">
            {stats.confirmedPickets}
          </p>
        </div>
      </div>

      {!canConfirm && isPicketTeacher && (
        <div className="rounded-2xl bg-amber-50/90 border border-amber-200 p-4 flex items-start gap-3 text-xs text-amber-950">
          <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5 min-w-0">
            <p className="font-bold">Presensi Guru Piket Belum Terkonfirmasi</p>
            <p className="leading-relaxed text-amber-900">
              Untuk mengonfirmasi kehadiran guru pada acara sebagai Guru Piket, pastikan presensi
              piket Anda (geofencing) hari ini sudah dikonfirmasi oleh Admin terlebih dahulu.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {canConfirm && (
          <div className="lg:col-span-5 min-w-0 space-y-5">
            <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Konfirmasi Kehadiran Guru di Acara</span>
                </h2>
                {isFormDirty && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      setConfirmForm({
                        event_id: '',
                        teacher_id: '',
                        event_date: todayWib,
                        picket_attendance_id: defaultPicketId,
                        notes: '',
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-40 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                )}
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                Dapat dikonfirmasi oleh <strong>Admin</strong> atau{' '}
                <strong>Guru Piket hari itu</strong> (yang sudah dikonfirmasi kehadirannya).
                Setelah dikonfirmasi, guru dapat mengisi Jurnal Acara.
              </p>

              <form onSubmit={handleConfirmSubmit} className="space-y-3.5" noValidate>
                <div className="space-y-1">
                  <label
                    htmlFor="acara-konf-event-select"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Acara / Kegiatan Aktif <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="acara-konf-event-select"
                    required
                    value={confirmForm.event_id}
                    onChange={(e) => setConfirmForm({ ...confirmForm, event_id: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="">-- Pilih Acara / Kegiatan --</option>
                    {activeEvents.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title} ({formatEventRangeLabel(ev)} • {ev.jtm_allocated} JTM)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="acara-konf-teacher-select"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Guru yang Hadir <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="acara-konf-teacher-select"
                    required
                    value={confirmForm.teacher_id}
                    onChange={(e) => setConfirmForm({ ...confirmForm, teacher_id: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="">-- Pilih Guru yang Hadir --</option>
                    {teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.full_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="acara-konf-date-input"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Tanggal Pelaksanaan <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="acara-konf-date-input"
                    type="date"
                    required
                    value={confirmForm.event_date}
                    onChange={(e) => setConfirmForm({ ...confirmForm, event_date: e.target.value })}
                    className={`w-full min-w-0 max-w-full rounded-xl border bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 transition ${
                      dateMismatchError
                        ? 'border-rose-400 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-300 focus:ring-emerald-500/30 focus:border-emerald-500'
                    }`}
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="acara-konf-picket-select"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Aktor Konfirmasi {!canManageEvents && <span className="text-rose-500">*</span>}
                  </label>
                  <select
                    id="acara-konf-picket-select"
                    value={effectivePicketId}
                    onChange={(e) => {
                      const nextPicketId = e.target.value;
                      const matched = confirmedPickets.find((p) => p.id === nextPicketId);
                      setConfirmForm((prev) => ({
                        ...prev,
                        picket_attendance_id: nextPicketId,
                        event_date: matched ? matched.attendance_date : prev.event_date,
                      }));
                    }}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="">
                      {canManageEvents
                        ? '-- Konfirmasi sebagai Admin (atau pilih Guru Piket) --'
                        : '-- Pilih Presensi Guru Piket Anda --'}
                    </option>
                    {confirmedPickets.map((p) => (
                      <option key={p.id} value={p.id}>
                        Guru Piket: {p.teacher?.full_name || 'Guru'} ({p.attendance_date})
                      </option>
                    ))}
                  </select>
                </div>

                {dateMismatchError && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">{dateMismatchError}</span>
                  </div>
                )}

                {picketDateMismatch && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-col gap-2">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">
                        Tanggal Guru Piket (<strong>{selectedPicket?.attendance_date}</strong>)
                        berbeda dengan tanggal acara (<strong>{confirmForm.event_date}</strong>).
                      </span>
                    </div>
                    {selectedPicket && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmForm((prev) => ({
                            ...prev,
                            event_date: selectedPicket.attendance_date,
                          }))
                        }
                        className="self-start px-2.5 py-1 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 text-[11px] font-semibold transition cursor-pointer"
                      >
                        Samakan ke {selectedPicket.attendance_date}
                      </button>
                    )}
                  </div>
                )}

                {isDuplicateConfirmation && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                    <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span className="leading-relaxed">
                      Kehadiran guru ini pada acara dan tanggal yang sama sudah tercatat di riwayat
                      konfirmasi.
                    </span>
                  </div>
                )}

                <div className="space-y-1">
                  <label
                    htmlFor="acara-konf-notes-input"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Catatan Konfirmasi (Opsional)
                  </label>
                  <input
                    id="acara-konf-notes-input"
                    maxLength={500}
                    placeholder="Catatan konfirmasi (opsional)"
                    value={confirmForm.notes}
                    onChange={(e) => setConfirmForm({ ...confirmForm, notes: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                </div>

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    Boolean(dateMismatchError) ||
                    picketDateMismatch ||
                    isDuplicateConfirmation ||
                    (!canManageEvents && !effectivePicketId)
                  }
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-slate-900 hover:bg-emerald-700 active:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 text-white font-semibold py-2.5 rounded-xl text-xs transition cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Menyimpan Konfirmasi...
                    </>
                  ) : (
                    'Konfirmasi Kehadiran Acara'
                  )}
                </button>
              </form>
            </div>
          </div>
        )}

        <div className={`${canConfirm ? 'lg:col-span-7' : 'lg:col-span-12'} min-w-0 space-y-5`}>
          <div
            className={`glass-card rounded-3xl p-4 sm:p-6 space-y-4 transition-opacity ${
              refreshing ? 'opacity-70' : 'opacity-100'
            }`}
          >
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Riwayat Konfirmasi Kehadiran Acara ({filteredConfirmations.length})
                </h2>
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmRoleFilter('ALL');
                      setConfirmSearch('');
                      setConfirmPage(1);
                    }}
                    className="text-[11px] font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 cursor-pointer"
                  >
                    Reset Filter
                  </button>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: `Semua (${stats.total})` },
                      { id: 'ADMIN', label: `Admin (${stats.admin})` },
                      { id: 'GURU_PIKET', label: `Guru Piket (${stats.picket})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setConfirmRoleFilter(tab.id);
                        setConfirmPage(1);
                      }}
                      className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer ${
                        confirmRoleFilter === tab.id
                          ? 'bg-emerald-700 text-white shadow-xs'
                          : 'bg-white/85 text-slate-600 border border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="relative w-full sm:w-56 shrink-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={confirmSearch}
                    onChange={(e) => {
                      setConfirmSearch(e.target.value);
                      setConfirmPage(1);
                    }}
                    aria-label="Cari guru, acara, atau tanggal"
                    placeholder="Cari guru, acara, tanggal..."
                    className="w-full min-w-0 min-h-[36px] pl-8 pr-9 py-1.5 rounded-xl border border-slate-200 bg-white/95 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                  {confirmSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmSearch('');
                        setConfirmPage(1);
                      }}
                      aria-label="Hapus pencarian konfirmasi"
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {filteredConfirmations.length === 0 ? (
              <div className="space-y-3">
                <AkademikEmptyState
                  icon={<UserCheck className="w-6 h-6" />}
                  message={
                    confirmations.length === 0
                      ? 'Belum ada konfirmasi kehadiran guru pada acara.'
                      : 'Tidak ada riwayat konfirmasi yang cocok dengan filter atau pencarian Anda.'
                  }
                />
                {hasActiveFilter && confirmations.length > 0 && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmRoleFilter('ALL');
                        setConfirmSearch('');
                        setConfirmPage(1);
                      }}
                      className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                    >
                      Tampilkan Semua Konfirmasi
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-2.5">
                  {paginatedConfirmations.map((c) => (
                    <div
                      key={c.id}
                      className="modular-card rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setDetailConfirmation(c)}
                            className="font-bold text-slate-900 hover:text-emerald-700 text-left break-words transition cursor-pointer"
                          >
                            {c.teacher?.full_name || 'Guru'} • {c.event?.title || 'Acara'}
                          </button>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              c.confirmed_by_role === 'GURU_PIKET'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-sky-50 text-sky-700 border-sky-200'
                            }`}
                          >
                            {c.confirmed_by_role === 'GURU_PIKET' ? 'Guru Piket' : 'Admin'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Tanggal: <span className="font-medium text-slate-700">{c.event_date}</span>
                          {c.event?.location ? ` • ${c.event.location}` : ''}
                        </p>
                        {c.notes && (
                          <p className="text-[11px] text-slate-600 line-clamp-1 break-words">
                            Catatan: {c.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                        <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px] tabular-nums">
                          +{c.event?.jtm_allocated ?? 0} JTM
                        </span>
                        <button
                          type="button"
                          onClick={() => setDetailConfirmation(c)}
                          aria-label={`Lihat detail konfirmasi ${c.teacher?.full_name || 'Guru'}`}
                          className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Detail
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {totalConfirmPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/60 text-xs text-slate-600">
                    <span>
                      Halaman <strong>{safeConfirmPage}</strong> dari{' '}
                      <strong>{totalConfirmPages}</strong> ({filteredConfirmations.length}{' '}
                      konfirmasi)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeConfirmPage <= 1}
                        onClick={() => setConfirmPage((p) => Math.max(1, p - 1))}
                        className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold transition cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Sebelumnya
                      </button>
                      <button
                        type="button"
                        disabled={safeConfirmPage >= totalConfirmPages}
                        onClick={() => setConfirmPage((p) => Math.min(totalConfirmPages, p + 1))}
                        className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold transition cursor-pointer"
                      >
                        Berikutnya
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Modal Detail Konfirmasi Kehadiran */}
      <AkademikModal
        open={Boolean(detailConfirmation)}
        onClose={() => setDetailConfirmation(null)}
        title="Detail Konfirmasi Kehadiran"
      >
        {detailConfirmation && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900 break-words">
                {detailConfirmation.teacher?.full_name || 'Guru'}
              </h4>
              <p className="text-xs font-semibold text-emerald-800 break-words">
                {detailConfirmation.event?.title || 'Acara / Kegiatan'}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    detailConfirmation.confirmed_by_role === 'GURU_PIKET'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-sky-50 text-sky-700 border-sky-200'
                  }`}
                >
                  Dikonfirmasi oleh{' '}
                  {detailConfirmation.confirmed_by_role === 'GURU_PIKET' ? 'Guru Piket' : 'Admin'}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold tabular-nums">
                  +{detailConfirmation.event?.jtm_allocated ?? 0} JTM
                </span>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2">
                <CalendarDays className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Tanggal Pelaksanaan</p>
                  <p className="text-slate-900 font-medium">{detailConfirmation.event_date}</p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Waktu Acara</p>
                  <p className="text-slate-900 font-medium">
                    {formatEventTime(
                      detailConfirmation.event?.start_time,
                      detailConfirmation.event?.end_time
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500">Lokasi</p>
                  <p className="text-slate-900 font-medium break-words">
                    {detailConfirmation.event?.location || 'Tidak ditentukan'}
                  </p>
                </div>
              </div>
              {detailConfirmation.created_at && (
                <div className="flex items-start gap-2">
                  <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">Waktu Konfirmasi</p>
                    <p className="text-slate-900 font-medium">
                      {formatTimestampWib(detailConfirmation.created_at)} WIB
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-500">Catatan Konfirmasi</p>
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                {detailConfirmation.notes || 'Tidak ada catatan tambahan.'}
              </p>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDetailConfirmation(null)}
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
