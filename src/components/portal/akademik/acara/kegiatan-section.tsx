'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Loader2,
  MapPin,
  PlusCircle,
  Power,
  Repeat,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { getWibTodayDateString } from '@/lib/domain/jtm-late-penalty';
import { AkademikEmptyState, AkademikModal } from '../akademik-ui';
import {
  DAY_NAMES,
  type PostAcaraFn,
  type SchoolEvent,
  type ShowToastFn,
} from './types';

interface KegiatanSectionProps {
  events: SchoolEvent[];
  canManageEvents: boolean;
  isGlobalEventAdmin?: boolean;
  currentUserId?: string | null;
  submitting: boolean;
  refreshing?: boolean;
  postAcara: PostAcaraFn;
  showToast: ShowToastFn;
}

const EVENT_PAGE_SIZE = 6;

interface EventFormState {
  title: string;
  description: string;
  event_type: 'RUTIN_MINGGUAN' | 'INSIDENTAL';
  day_of_week: number;
  start_date: string;
  end_date: string;
  start_time: string;
  end_time: string;
  location: string;
  jtm_input: string;
}

function createInitialFormState(): EventFormState {
  const today = getWibTodayDateString();
  return {
    title: '',
    description: '',
    event_type: 'RUTIN_MINGGUAN',
    day_of_week: 1,
    start_date: today,
    end_date: today,
    start_time: '07:00',
    end_time: '08:30',
    location: '',
    jtm_input: '2',
  };
}

function formatDayName(dayOfWeek: number | null | undefined): string {
  if (typeof dayOfWeek === 'number' && dayOfWeek >= 1 && dayOfWeek <= 7) {
    return DAY_NAMES[dayOfWeek];
  }
  return 'Belum ditentukan';
}

function formatEventTime(startTime: string | null | undefined, endTime: string | null | undefined): string {
  const start = startTime ? startTime.slice(0, 5) : '';
  const end = endTime ? endTime.slice(0, 5) : '';
  if (start && end) return `${start}–${end} WIB`;
  if (start) return `Mulai ${start} WIB`;
  if (end) return `Hingga ${end} WIB`;
  return 'Waktu fleksibel';
}

function formatEventSchedule(ev: SchoolEvent): string {
  if (ev.event_type === 'RUTIN_MINGGUAN') {
    return `Rutin: Setiap ${formatDayName(ev.day_of_week)}`;
  }
  const start = ev.start_date || '-';
  const end = ev.end_date && ev.end_date !== ev.start_date ? ` s.d. ${ev.end_date}` : '';
  return `Insidental: ${start}${end}`;
}

export function KegiatanSection({
  events,
  canManageEvents,
  isGlobalEventAdmin = false,
  currentUserId = null,
  submitting,
  refreshing = false,
  postAcara,
  showToast,
}: KegiatanSectionProps) {
  const [eventForm, setEventForm] = useState<EventFormState>(createInitialFormState);
  const [eventSearch, setEventSearch] = useState('');
  const [eventFilter, setEventFilter] = useState<
    'ALL' | 'RUTIN_MINGGUAN' | 'INSIDENTAL' | 'INACTIVE'
  >('ALL');
  const [eventPage, setEventPage] = useState(1);

  // Modal states
  const [detailEvent, setDetailEvent] = useState<SchoolEvent | null>(null);
  const [toggleTarget, setToggleTarget] = useState<SchoolEvent | null>(null);

  const canToggleEvent = (ev: SchoolEvent): boolean => {
    if (!canManageEvents) return false;
    if (isGlobalEventAdmin) return true;
    return Boolean(ev.created_by && currentUserId && ev.created_by === currentUserId);
  };

  const stats = useMemo(() => {
    let active = 0;
    let rutin = 0;
    let insidental = 0;
    let inactive = 0;
    for (const ev of events) {
      if (ev.is_active) active += 1;
      else inactive += 1;
      if (ev.event_type === 'RUTIN_MINGGUAN') rutin += 1;
      else insidental += 1;
    }
    return { total: events.length, active, rutin, insidental, inactive };
  }, [events]);

  const filteredEvents = useMemo(() => {
    const filteredByType =
      eventFilter === 'ALL'
        ? events
        : eventFilter === 'INACTIVE'
          ? events.filter((ev) => !ev.is_active)
          : events.filter((ev) => ev.event_type === eventFilter);

    const query = eventSearch.trim().toLowerCase();
    if (!query) return filteredByType;

    return filteredByType.filter((ev) => {
      const haystack = [
        ev.title,
        ev.description,
        ev.location,
        ev.start_date,
        ev.end_date,
        ev.day_of_week ? formatDayName(ev.day_of_week) : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [events, eventFilter, eventSearch]);

  const totalEventPages = Math.max(1, Math.ceil(filteredEvents.length / EVENT_PAGE_SIZE));
  const safeEventPage = Math.min(eventPage, totalEventPages);
  const paginatedEvents = useMemo(
    () =>
      filteredEvents.slice(
        (safeEventPage - 1) * EVENT_PAGE_SIZE,
        safeEventPage * EVENT_PAGE_SIZE
      ),
    [filteredEvents, safeEventPage]
  );

  const hasDateRangeError =
    eventForm.event_type === 'INSIDENTAL' &&
    Boolean(eventForm.start_date) &&
    Boolean(eventForm.end_date) &&
    eventForm.end_date < eventForm.start_date;

  const hasTimeRangeError =
    Boolean(eventForm.start_time) &&
    Boolean(eventForm.end_time) &&
    eventForm.end_time <= eventForm.start_time;

  const parsedJtm = Number.parseInt(eventForm.jtm_input, 10);
  const hasJtmError =
    eventForm.jtm_input.trim() !== '' &&
    (!Number.isInteger(parsedJtm) || parsedJtm < 1 || parsedJtm > 24);

  const isFormDirty =
    eventForm.title.trim() !== '' ||
    eventForm.location.trim() !== '' ||
    eventForm.description.trim() !== '';

  const hasActiveFilter = eventFilter !== 'ALL' || eventSearch.trim() !== '';

  async function handleCreateSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManageEvents) {
      showToast('error', 'Anda tidak memiliki izin untuk menambah acara/kegiatan.');
      return;
    }

    const trimmedTitle = eventForm.title.trim();
    if (trimmedTitle.length < 3) {
      showToast('error', 'Judul acara minimal 3 karakter.');
      return;
    }
    if (eventForm.event_type === 'INSIDENTAL') {
      if (!eventForm.start_date) {
        showToast('error', 'Tanggal mulai wajib diisi untuk acara insidental.');
        return;
      }
      if (eventForm.end_date && eventForm.end_date < eventForm.start_date) {
        showToast('error', 'Tanggal selesai tidak boleh sebelum tanggal mulai.');
        return;
      }
    }
    if (hasTimeRangeError) {
      showToast('error', 'Jam selesai harus lebih besar dari jam mulai.');
      return;
    }

    const jtmValue = Number.parseInt(eventForm.jtm_input, 10);
    if (!Number.isInteger(jtmValue) || jtmValue < 1 || jtmValue > 24) {
      showToast('error', 'Alokasi JTM harus berupa bilangan bulat antara 1 sampai 24.');
      return;
    }

    const ok = await postAcara(
      {
        action: 'CREATE_EVENT',
        title: trimmedTitle,
        description: eventForm.description.trim() || null,
        event_type: eventForm.event_type,
        day_of_week:
          eventForm.event_type === 'RUTIN_MINGGUAN' ? eventForm.day_of_week : null,
        start_date:
          eventForm.event_type === 'INSIDENTAL' ? eventForm.start_date : null,
        end_date:
          eventForm.event_type === 'INSIDENTAL'
            ? eventForm.end_date || eventForm.start_date
            : null,
        start_time: eventForm.start_time || null,
        end_time: eventForm.end_time || null,
        location: eventForm.location.trim() || null,
        jtm_allocated: jtmValue,
      },
      'Acara/kegiatan berhasil ditambahkan.'
    );
    if (ok) {
      setEventForm((prev) => ({
        ...prev,
        title: '',
        description: '',
        location: '',
      }));
      setEventPage(1);
    }
  }

  async function handleConfirmToggle() {
    if (!toggleTarget) return;
    if (!canToggleEvent(toggleTarget)) {
      showToast('error', 'Anda tidak memiliki izin mengubah status acara/kegiatan ini.');
      setToggleTarget(null);
      return;
    }
    const nextActive = !toggleTarget.is_active;
    const targetId = toggleTarget.id;
    const ok = await postAcara(
      {
        action: 'TOGGLE_EVENT',
        event_id: targetId,
        is_active: nextActive,
      },
      `Acara "${toggleTarget.title}" berhasil ${nextActive ? 'diaktifkan' : 'dinonaktifkan'}.`
    );
    if (ok) {
      setToggleTarget(null);
      setDetailEvent((prev) =>
        prev && prev.id === targetId ? { ...prev, is_active: nextActive } : prev
      );
    }
  }

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Total Acara</p>
            <CalendarDays className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {stats.total}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Acara Aktif</p>
            <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {stats.active}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Rutin Mingguan</p>
            <Repeat className="w-4 h-4 text-sky-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-sky-700 mt-1 tabular-nums">
            {stats.rutin}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Insidental</p>
            <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-amber-700 mt-1 tabular-nums">
            {stats.insidental}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {canManageEvents && (
          <div className="lg:col-span-5 min-w-0 space-y-5">
            <div className="glass-card rounded-3xl p-4 sm:p-6 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <PlusCircle className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Tambah Acara / Kegiatan</span>
                </h2>
                {isFormDirty && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setEventForm(createInitialFormState())}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-40 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset
                  </button>
                )}
              </div>

              <form onSubmit={handleCreateSubmit} className="space-y-3.5" noValidate>
                <div className="space-y-1">
                  <label
                    htmlFor="acara-event-title"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Nama Acara / Kegiatan <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="acara-event-title"
                    required
                    minLength={3}
                    maxLength={160}
                    placeholder="Contoh: Upacara Bendera / Rapat Kerja"
                    value={eventForm.title}
                    onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1 min-w-0">
                    <label
                      htmlFor="acara-event-type"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Jenis Acara
                    </label>
                    <select
                      id="acara-event-type"
                      value={eventForm.event_type}
                      onChange={(e) =>
                        setEventForm({
                          ...eventForm,
                          event_type: e.target.value as 'RUTIN_MINGGUAN' | 'INSIDENTAL',
                        })
                      }
                      className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                    >
                      <option value="RUTIN_MINGGUAN">Rutin Mingguan</option>
                      <option value="INSIDENTAL">Insidental (Tanggal/Rentang)</option>
                    </select>
                  </div>
                  <div className="space-y-1 min-w-0">
                    <label
                      htmlFor="acara-event-jtm"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Alokasi JTM (1–24) <span className="text-rose-500">*</span>
                    </label>
                    <input
                      id="acara-event-jtm"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={24}
                      step={1}
                      value={eventForm.jtm_input}
                      onChange={(e) =>
                        setEventForm({ ...eventForm, jtm_input: e.target.value })
                      }
                      onBlur={() => {
                        const val = Number.parseInt(eventForm.jtm_input, 10);
                        if (!Number.isInteger(val)) {
                          setEventForm((prev) => ({ ...prev, jtm_input: '2' }));
                        } else {
                          const clamped = Math.min(24, Math.max(1, val));
                          setEventForm((prev) => ({ ...prev, jtm_input: String(clamped) }));
                        }
                      }}
                      placeholder="2"
                      className={`w-full min-w-0 max-w-full rounded-xl border bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 transition ${
                        hasJtmError
                          ? 'border-rose-400 focus:ring-rose-500/30 focus:border-rose-500'
                          : 'border-slate-300 focus:ring-emerald-500/30 focus:border-emerald-500'
                      }`}
                    />
                    {hasJtmError && (
                      <p className="text-[11px] text-rose-600">Masukkan angka bulat 1–24.</p>
                    )}
                  </div>
                </div>

                {eventForm.event_type === 'RUTIN_MINGGUAN' ? (
                  <div className="space-y-1">
                    <label
                      htmlFor="acara-event-day"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Hari Pelaksanaan
                    </label>
                    <select
                      id="acara-event-day"
                      value={eventForm.day_of_week}
                      onChange={(e) =>
                        setEventForm({ ...eventForm, day_of_week: Number(e.target.value) })
                      }
                      className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                    >
                      {DAY_NAMES.slice(1).map((d, idx) => (
                        <option key={d} value={idx + 1}>
                          Setiap Hari {d}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1 min-w-0">
                        <label
                          htmlFor="acara-event-start-date"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Tanggal Mulai <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id="acara-event-start-date"
                          type="date"
                          required
                          value={eventForm.start_date}
                          onChange={(e) => {
                            const nextStart = e.target.value;
                            setEventForm((prev) => ({
                              ...prev,
                              start_date: nextStart,
                              end_date:
                                prev.end_date && prev.end_date < nextStart
                                  ? nextStart
                                  : prev.end_date,
                            }));
                          }}
                          className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                        />
                      </div>
                      <div className="space-y-1 min-w-0">
                        <label
                          htmlFor="acara-event-end-date"
                          className="block text-xs font-semibold text-slate-700"
                        >
                          Tanggal Selesai <span className="text-rose-500">*</span>
                        </label>
                        <input
                          id="acara-event-end-date"
                          type="date"
                          required
                          min={eventForm.start_date || undefined}
                          value={eventForm.end_date}
                          onChange={(e) =>
                            setEventForm({ ...eventForm, end_date: e.target.value })
                          }
                          className={`w-full min-w-0 max-w-full rounded-xl border bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 transition ${
                            hasDateRangeError
                              ? 'border-rose-400 focus:ring-rose-500/30 focus:border-rose-500'
                              : 'border-slate-300 focus:ring-emerald-500/30 focus:border-emerald-500'
                          }`}
                        />
                      </div>
                    </div>
                    {hasDateRangeError && (
                      <p className="text-[11px] text-rose-600">
                        Tanggal selesai tidak boleh sebelum tanggal mulai.
                      </p>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1 min-w-0">
                      <label
                        htmlFor="acara-event-start-time"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Jam Mulai (WIB)
                      </label>
                      <input
                        id="acara-event-start-time"
                        type="time"
                        value={eventForm.start_time}
                        onChange={(e) =>
                          setEventForm({ ...eventForm, start_time: e.target.value })
                        }
                        className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                      />
                    </div>
                    <div className="space-y-1 min-w-0">
                      <label
                        htmlFor="acara-event-end-time"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Jam Selesai (WIB)
                      </label>
                      <input
                        id="acara-event-end-time"
                        type="time"
                        value={eventForm.end_time}
                        onChange={(e) =>
                          setEventForm({ ...eventForm, end_time: e.target.value })
                        }
                        className={`w-full min-w-0 max-w-full rounded-xl border bg-white px-3 py-2.5 text-xs font-mono text-slate-900 focus:outline-none focus:ring-2 transition ${
                          hasTimeRangeError
                            ? 'border-rose-400 focus:ring-rose-500/30 focus:border-rose-500'
                            : 'border-slate-300 focus:ring-emerald-500/30 focus:border-emerald-500'
                        }`}
                      />
                    </div>
                  </div>
                  {hasTimeRangeError && (
                    <p className="text-[11px] text-rose-600">
                      Jam selesai harus lebih besar dari jam mulai.
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="acara-event-location"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Lokasi (Opsional)
                  </label>
                  <input
                    id="acara-event-location"
                    maxLength={160}
                    placeholder="Contoh: Lapangan Utama / Aula"
                    value={eventForm.location}
                    onChange={(e) => setEventForm({ ...eventForm, location: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="acara-event-description"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Deskripsi Singkat (Opsional)
                  </label>
                  <textarea
                    id="acara-event-description"
                    rows={2}
                    maxLength={1000}
                    placeholder="Deskripsi singkat kegiatan (opsional)"
                    value={eventForm.description}
                    onChange={(e) => setEventForm({ ...eventForm, description: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition resize-y"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting || hasDateRangeError || hasTimeRangeError || hasJtmError}
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl text-xs transition cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Menyimpan...
                    </>
                  ) : (
                    'Simpan Acara / Kegiatan'
                  )}
                </button>
              </form>
            </div>
          </div>
        )}

        <div className={`${canManageEvents ? 'lg:col-span-7' : 'lg:col-span-12'} min-w-0 space-y-5`}>
          <div
            className={`glass-card rounded-3xl p-4 sm:p-6 space-y-4 transition-opacity ${
              refreshing ? 'opacity-70' : 'opacity-100'
            }`}
          >
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Daftar Acara / Kegiatan ({filteredEvents.length})
                </h2>
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      setEventFilter('ALL');
                      setEventSearch('');
                      setEventPage(1);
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
                      { id: 'RUTIN_MINGGUAN', label: `Rutin (${stats.rutin})` },
                      { id: 'INSIDENTAL', label: `Insidental (${stats.insidental})` },
                      { id: 'INACTIVE', label: `Nonaktif (${stats.inactive})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setEventFilter(tab.id);
                        setEventPage(1);
                      }}
                      className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-semibold transition-colors cursor-pointer ${
                        eventFilter === tab.id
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
                    value={eventSearch}
                    onChange={(e) => {
                      setEventSearch(e.target.value);
                      setEventPage(1);
                    }}
                    aria-label="Cari acara, lokasi, atau hari"
                    placeholder="Cari acara, lokasi, hari..."
                    className="w-full min-w-0 min-h-[36px] pl-8 pr-9 py-1.5 rounded-xl border border-slate-200 bg-white/95 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  />
                  {eventSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setEventSearch('');
                        setEventPage(1);
                      }}
                      aria-label="Hapus pencarian acara"
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="space-y-3">
                <AkademikEmptyState
                  icon={<CalendarDays className="w-6 h-6" />}
                  message={
                    events.length === 0
                      ? 'Belum ada acara/kegiatan yang terdaftar.'
                      : 'Tidak ada acara/kegiatan yang cocok dengan filter atau pencarian Anda.'
                  }
                />
                {hasActiveFilter && events.length > 0 && (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => {
                        setEventFilter('ALL');
                        setEventSearch('');
                        setEventPage(1);
                      }}
                      className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                    >
                      Tampilkan Semua Acara
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-2.5">
                  {paginatedEvents.map((ev) => {
                    const allowToggle = canToggleEvent(ev);
                    return (
                      <div
                        key={ev.id}
                        className={`modular-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${
                          !ev.is_active ? 'opacity-80 bg-slate-50/70' : ''
                        }`}
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailEvent(ev)}
                              className="font-bold text-slate-900 hover:text-emerald-700 text-left break-words transition cursor-pointer"
                            >
                              {ev.title}
                            </button>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                ev.event_type === 'RUTIN_MINGGUAN'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {formatEventSchedule(ev)}
                            </span>
                            {!ev.is_active && (
                              <span className="px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                                Nonaktif
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                              {formatEventTime(ev.start_time, ev.end_time)}
                            </span>
                            {ev.location && (
                              <span className="inline-flex items-center gap-1 min-w-0 break-words">
                                <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                                <span className="break-words">{ev.location}</span>
                              </span>
                            )}
                          </div>
                          {ev.description && (
                            <p className="text-[11px] text-slate-600 line-clamp-2 break-words">
                              {ev.description}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                          <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px] tabular-nums">
                            +{ev.jtm_allocated} JTM
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailEvent(ev)}
                              aria-label={`Lihat detail ${ev.title}`}
                              className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Detail
                            </button>
                            {allowToggle && (
                              <button
                                type="button"
                                disabled={submitting}
                                title={
                                  ev.is_active
                                    ? 'Klik untuk menonaktifkan acara'
                                    : 'Klik untuk mengaktifkan acara'
                                }
                                onClick={() => setToggleTarget(ev)}
                                className={`min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-semibold disabled:opacity-40 transition cursor-pointer ${
                                  ev.is_active
                                    ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                                    : 'bg-rose-50 text-rose-700 hover:bg-rose-100'
                                }`}
                              >
                                <Power className="w-3 h-3" />
                                {ev.is_active ? 'Aktif' : 'Nonaktif'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {totalEventPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/60 text-xs text-slate-600">
                    <span>
                      Halaman <strong>{safeEventPage}</strong> dari{' '}
                      <strong>{totalEventPages}</strong> ({filteredEvents.length} acara)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeEventPage <= 1}
                        onClick={() => setEventPage((p) => Math.max(1, p - 1))}
                        className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold transition cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Sebelumnya
                      </button>
                      <button
                        type="button"
                        disabled={safeEventPage >= totalEventPages}
                        onClick={() => setEventPage((p) => Math.min(totalEventPages, p + 1))}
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

      {/* Modal Detail Acara */}
      <AkademikModal
        open={Boolean(detailEvent)}
        onClose={() => setDetailEvent(null)}
        title="Detail Acara / Kegiatan"
      >
        {detailEvent && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900 break-words">
                {detailEvent.title}
              </h4>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                    detailEvent.event_type === 'RUTIN_MINGGUAN'
                      ? 'bg-sky-50 text-sky-700 border border-sky-200'
                      : 'bg-amber-50 text-amber-700 border border-amber-200'
                  }`}
                >
                  {formatEventSchedule(detailEvent)}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    detailEvent.is_active
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  {detailEvent.is_active ? 'Aktif' : 'Nonaktif'}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold tabular-nums">
                  +{detailEvent.jtm_allocated} JTM
                </span>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2">
                <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Waktu Pelaksanaan</p>
                  <p className="text-slate-900 font-medium">
                    {formatEventTime(detailEvent.start_time, detailEvent.end_time)}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500">Lokasi</p>
                  <p className="text-slate-900 font-medium break-words">
                    {detailEvent.location || 'Tidak ditentukan'}
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-500">Deskripsi</p>
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                {detailEvent.description || 'Tidak ada deskripsi tambahan.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              {canToggleEvent(detailEvent) && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    const ev = detailEvent;
                    setDetailEvent(null);
                    setToggleTarget(ev);
                  }}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer ${
                    detailEvent.is_active
                      ? 'bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200'
                      : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200'
                  }`}
                >
                  <Power className="w-3.5 h-3.5" />
                  {detailEvent.is_active ? 'Nonaktifkan Acara' : 'Aktifkan Acara'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetailEvent(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </AkademikModal>

      {/* Modal Konfirmasi Ubah Status Acara */}
      <AkademikModal
        open={Boolean(toggleTarget)}
        onClose={() => {
          if (!submitting) setToggleTarget(null);
        }}
        disableClose={submitting}
        title={toggleTarget?.is_active ? 'Nonaktifkan Acara?' : 'Aktifkan Kembali Acara?'}
      >
        {toggleTarget && (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-3 rounded-2xl bg-amber-50/80 border border-amber-200/80 p-3.5 text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="font-bold break-words">{toggleTarget.title}</p>
                <p className="leading-relaxed text-amber-900">
                  {toggleTarget.is_active
                    ? 'Acara yang dinonaktifkan tidak akan muncul pada pilihan Konfirmasi Kehadiran Acara sampai diaktifkan kembali.'
                    : 'Acara yang diaktifkan akan kembali tersedia untuk Konfirmasi Kehadiran Acara dan pencatatan Jurnal Acara.'}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setToggleTarget(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmToggle()}
                className={`min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-white font-semibold disabled:opacity-50 transition cursor-pointer ${
                  toggleTarget.is_active
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {toggleTarget.is_active ? 'Ya, Nonaktifkan' : 'Ya, Aktifkan'}
              </button>
            </div>
          </div>
        )}
      </AkademikModal>
    </>
  );
}
