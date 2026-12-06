'use client';

import { type Dispatch, type SetStateAction, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AkademikEmptyState, AkademikModal } from '../akademik-ui';
import {
  CATEGORY_BADGES,
  CATEGORY_LABELS,
  type CalendarEventCategory,
  type CalendarEventFormState,
  type CalendarEventRow,
  PAGE_SIZE,
  type PostKalenderFn,
  type ShowToastFn,
  computeAgendaStats,
} from './types';

interface AgendaSectionProps {
  events: CalendarEventRow[];
  canManageCalendar: boolean;
  refreshing: boolean;
  todayDate?: string;
  form: CalendarEventFormState;
  setForm: Dispatch<SetStateAction<CalendarEventFormState>>;
  externalDetailEvent?: CalendarEventRow | null;
  onClearExternalDetail?: () => void;
  onRefresh: () => void;
  postKalender: PostKalenderFn;
  showToast: ShowToastFn;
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

export function AgendaSection({
  events,
  canManageCalendar,
  refreshing,
  todayDate = '',
  form,
  setForm,
  externalDetailEvent = null,
  onClearExternalDetail,
  onRefresh,
  postKalender,
  showToast,
}: AgendaSectionProps) {
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CalendarEventRow | null>(null);
  const [localDetailEvent, setLocalDetailEvent] = useState<CalendarEventRow | null>(null);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | CalendarEventCategory>('ALL');
  const [eventPage, setEventPage] = useState(1);
  const formCardRef = useRef<HTMLDivElement>(null);

  const activeDetailEvent = externalDetailEvent || localDetailEvent;
  const closeDetailModal = () => {
    setLocalDetailEvent(null);
    onClearExternalDetail?.();
  };

  const agendaStats = useMemo(() => computeAgendaStats(events), [events]);

  const existingDateEvent = useMemo(
    () => (form.event_date ? events.find((e) => e.event_date === form.event_date) || null : null),
    [events, form.event_date]
  );

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (categoryFilter !== 'ALL' && ev.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.event_date.toLowerCase().includes(q) ||
        (ev.description || '').toLowerCase().includes(q)
      );
    });
  }, [events, categoryFilter, search]);

  const totalEventPages = Math.max(1, Math.ceil(filteredEvents.length / PAGE_SIZE));
  const currentEventPage = Math.min(eventPage, totalEventPages);
  const eventPageStart = (currentEventPage - 1) * PAGE_SIZE;
  const pagedEvents = useMemo(
    () => filteredEvents.slice(eventPageStart, eventPageStart + PAGE_SIZE),
    [filteredEvents, eventPageStart]
  );

  const hasActiveFilter = categoryFilter !== 'ALL' || search.trim() !== '';
  const isFormDirty = form.title.trim() !== '' || form.description.trim() !== '';

  function handleLoadIntoForm(ev: CalendarEventRow) {
    if (!canManageCalendar) return;
    setForm({
      event_date: ev.event_date,
      title: ev.title,
      category: ev.category,
      description: ev.description || '',
    });
    closeDetailModal();
    formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  async function handleSubmitForm(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManageCalendar) {
      showToast('error', 'Anda tidak memiliki izin untuk mengelola Kalender Pendidikan.');
      return;
    }
    if (submitting) return;
    const trimmedTitle = form.title.trim();
    if (!form.event_date) {
      showToast('error', 'Tanggal kalender wajib dipilih.');
      return;
    }
    if (trimmedTitle.length < 3) {
      showToast('error', 'Judul agenda/libur minimal 3 karakter.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await postKalender({
        action: 'CREATE_CALENDAR_EVENT',
        event_date: form.event_date,
        title: trimmedTitle,
        category: form.category,
        description: form.description.trim() || null,
      });
      if (res) {
        showToast(
          'success',
          existingDateEvent
            ? 'Tanggal kalender pendidikan berhasil diperbarui.'
            : 'Tanggal kalender pendidikan berhasil disimpan.'
        );
        setForm((prev) => ({ ...prev, title: '', description: '' }));
        setEventPage(1);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    if (!canManageCalendar) {
      showToast('error', 'Anda tidak memiliki izin untuk menghapus agenda kalender.');
      setDeleteTarget(null);
      return;
    }
    const targetId = deleteTarget.id;
    setDeletingId(targetId);
    try {
      const res = await postKalender({
        action: 'DELETE_CALENDAR_EVENT',
        event_id: targetId,
      });
      if (res) {
        showToast('success', `Agenda "${deleteTarget.title}" berhasil dihapus.`);
        setDeleteTarget(null);
        if (activeDetailEvent?.id === targetId) {
          closeDetailModal();
        }
      }
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Kalender Pendidikan &amp; Agenda
            </h1>
            {!canManageCalendar && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-relaxed">
            Kelola hari libur berbayar (otomasi JTM 10.00 WIB), libur tidak berbayar, hari
            efektif, dan agenda khusus lembaga.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={refreshing || submitting || Boolean(deletingId)}
          className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 transition self-start sm:self-auto shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          {refreshing ? 'Memuat...' : 'Muat Ulang'}
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-card rounded-2xl p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-slate-500">Total Agenda</p>
          <p className="text-lg sm:text-xl font-bold text-slate-900 mt-1 tabular-nums">
            {agendaStats.total}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-slate-500">Libur Berbayar</p>
          <p className="text-lg sm:text-xl font-bold text-emerald-700 mt-1 tabular-nums">
            {agendaStats.paidHolidays}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-slate-500">Otomasi JTM Selesai</p>
          <p className="text-lg sm:text-xl font-bold text-sky-700 mt-1 tabular-nums">
            {agendaStats.processedCount}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-slate-500">Menunggu Trigger</p>
          <p className="text-lg sm:text-xl font-bold text-amber-700 mt-1 tabular-nums">
            {agendaStats.pendingCount}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {canManageCalendar && (
          <div
            ref={formCardRef}
            className="lg:col-span-4 min-w-0 glass-card rounded-3xl p-4 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <CalendarDays className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>Atur Tanggal Kalender</span>
              </h2>
              {isFormDirty && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() =>
                    setForm({
                      event_date: todayDate || form.event_date,
                      title: '',
                      category: 'LIBUR_BERBAYAR',
                      description: '',
                    })
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-40 transition cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              )}
            </div>

            <form onSubmit={handleSubmitForm} noValidate className="space-y-3.5">
              <div>
                <label
                  htmlFor="kalender-date"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Tanggal <span className="text-rose-500">*</span>
                </label>
                <input
                  id="kalender-date"
                  type="date"
                  required
                  value={form.event_date}
                  onChange={(e) => setForm({ ...form, event_date: e.target.value })}
                  className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                />
                {existingDateEvent && (
                  <p className="mt-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1.5 leading-snug">
                    Tanggal ini sudah terdaftar (&ldquo;{existingDateEvent.title}&rdquo;).
                    Menyimpan akan memperbarui agenda pada tanggal ini.
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="kalender-category"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Kategori Hari
                </label>
                <select
                  id="kalender-category"
                  value={form.category}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      category: e.target.value as CalendarEventCategory,
                    })
                  }
                  className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                >
                  <option value="LIBUR_BERBAYAR">
                    Libur Berbayar (JTM Otomatis 10.00 WIB)
                  </option>
                  <option value="LIBUR_TIDAK_BERBAYAR">Libur Tidak Berbayar</option>
                  <option value="HARI_EFEKTIF">Hari Efektif Belajar</option>
                  <option value="AGENDA_KHUSUS">Agenda Khusus Lembaga</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="kalender-title"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Nama Agenda / Hari Libur <span className="text-rose-500">*</span>
                </label>
                <input
                  id="kalender-title"
                  required
                  minLength={3}
                  maxLength={160}
                  placeholder="Mis. Hari Kemerdekaan RI / Cuti Bersama"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                />
              </div>

              <div>
                <label
                  htmlFor="kalender-desc"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Keterangan (Opsional)
                </label>
                <textarea
                  id="kalender-desc"
                  rows={2}
                  maxLength={1000}
                  placeholder="Keterangan tambahan..."
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition resize-y"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl text-xs transition shadow-sm cursor-pointer"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {submitting
                  ? 'Menyimpan...'
                  : existingDateEvent
                    ? 'Perbarui Agenda Tanggal Ini'
                    : 'Simpan ke Kalender Pendidikan'}
              </button>
            </form>
          </div>
        )}

        <div
          className={`${canManageCalendar ? 'lg:col-span-8' : 'lg:col-span-12'} min-w-0 glass-card rounded-3xl p-4 sm:p-6 space-y-4 transition-opacity ${
            refreshing ? 'opacity-70' : 'opacity-100'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Daftar Tanggal Kalender ({filteredEvents.length})
            </h2>

            <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
              <select
                aria-label="Filter kategori agenda"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value as 'ALL' | CalendarEventCategory);
                  setEventPage(1);
                }}
                className="w-full sm:w-44 min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
              >
                <option value="ALL">Semua Kategori</option>
                <option value="LIBUR_BERBAYAR">Libur Berbayar</option>
                <option value="LIBUR_TIDAK_BERBAYAR">Libur Tidak Berbayar</option>
                <option value="HARI_EFEKTIF">Hari Efektif</option>
                <option value="AGENDA_KHUSUS">Agenda Khusus</option>
              </select>

              <div className="relative w-full sm:w-56">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setEventPage(1);
                  }}
                  placeholder="Cari tanggal atau agenda..."
                  aria-label="Cari agenda kalender"
                  className="w-full min-w-0 min-h-[38px] pl-8 pr-9 py-2 rounded-xl border border-slate-200 bg-white text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setEventPage(1);
                    }}
                    aria-label="Hapus pencarian"
                    className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>

          {pagedEvents.length === 0 ? (
            <div className="space-y-3">
              <AkademikEmptyState
                icon={<CalendarDays className="w-6 h-6 text-slate-300" />}
                message={
                  events.length === 0
                    ? 'Belum ada tanggal yang diatur pada Kalender Pendidikan.'
                    : 'Tidak ada agenda yang cocok dengan filter pencarian.'
                }
              />
              {hasActiveFilter && events.length > 0 && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryFilter('ALL');
                      setSearch('');
                      setEventPage(1);
                    }}
                    className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                  >
                    Tampilkan Semua Agenda
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {pagedEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="modular-card rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setLocalDetailEvent(ev)}
                        className="font-bold text-slate-900 hover:text-emerald-700 text-left break-words tabular-nums transition cursor-pointer"
                      >
                        {ev.event_date} — {ev.title}
                      </button>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${CATEGORY_BADGES[ev.category]}`}
                      >
                        {CATEGORY_LABELS[ev.category]}
                      </span>
                      {ev.category === 'LIBUR_BERBAYAR' && (
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            ev.auto_jtm_processed
                              ? 'bg-sky-50 text-sky-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          <Clock className="w-3 h-3" />
                          {ev.auto_jtm_processed
                            ? 'Otomasi JTM Selesai'
                            : 'Menunggu Trigger 10.00 WIB'}
                        </span>
                      )}
                    </div>
                    {ev.description && (
                      <p className="text-slate-500 line-clamp-2 break-words leading-relaxed">
                        {ev.description}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-1.5 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                    <button
                      type="button"
                      onClick={() => setLocalDetailEvent(ev)}
                      aria-label={`Lihat detail ${ev.title}`}
                      className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Detail
                    </button>
                    {canManageCalendar && (
                      <>
                        <button
                          type="button"
                          disabled={Boolean(deletingId) || submitting}
                          onClick={() => handleLoadIntoForm(ev)}
                          aria-label={`Edit ${ev.title}`}
                          title="Edit agenda"
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-emerald-700 disabled:opacity-40 transition cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(deletingId) || submitting}
                          onClick={() => setDeleteTarget(ev)}
                          className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-50 disabled:opacity-40 transition cursor-pointer"
                          title="Hapus tanggal"
                          aria-label={`Hapus ${ev.title}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {filteredEvents.length > PAGE_SIZE && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs text-slate-500">
              <span>
                Menampilkan {eventPageStart + 1}–
                {Math.min(eventPageStart + PAGE_SIZE, filteredEvents.length)} dari{' '}
                {filteredEvents.length} agenda
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setEventPage((p) => Math.max(1, p - 1))}
                  disabled={currentEventPage <= 1}
                  aria-label="Halaman sebelumnya"
                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-2 font-medium text-slate-700 tabular-nums">
                  Hal {currentEventPage} / {totalEventPages}
                </span>
                <button
                  type="button"
                  onClick={() => setEventPage((p) => Math.min(totalEventPages, p + 1))}
                  disabled={currentEventPage >= totalEventPages}
                  aria-label="Halaman berikutnya"
                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Modal Detail Agenda Kalender */}
      <AkademikModal
        open={Boolean(activeDetailEvent)}
        onClose={closeDetailModal}
        title="Detail Agenda Kalender Pendidikan"
      >
        {activeDetailEvent && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900 break-words">
                {activeDetailEvent.title}
              </h4>
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${CATEGORY_BADGES[activeDetailEvent.category]}`}
                >
                  {CATEGORY_LABELS[activeDetailEvent.category]}
                </span>
                {activeDetailEvent.category === 'LIBUR_BERBAYAR' && (
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                      activeDetailEvent.auto_jtm_processed
                        ? 'bg-sky-50 text-sky-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    <Clock className="w-3 h-3" />
                    {activeDetailEvent.auto_jtm_processed
                      ? 'Otomasi JTM Selesai'
                      : 'Menunggu Trigger 10.00 WIB'}
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500">Tanggal</span>
                <strong className="text-slate-900 tabular-nums">
                  {activeDetailEvent.event_date}
                </strong>
              </div>
              {activeDetailEvent.auto_jtm_processed_at && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">Waktu Otomasi JTM</span>
                  <strong className="text-slate-900">
                    {formatTimestampWib(activeDetailEvent.auto_jtm_processed_at)} WIB
                  </strong>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-500">Keterangan</p>
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                {activeDetailEvent.description || 'Tidak ada keterangan tambahan.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
              {canManageCalendar && (
                <>
                  <button
                    type="button"
                    onClick={() => handleLoadIntoForm(activeDetailEvent)}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = activeDetailEvent;
                      closeDetailModal();
                      setDeleteTarget(target);
                    }}
                    className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Hapus
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={closeDetailModal}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </AkademikModal>

      {/* Modal Konfirmasi Hapus Agenda */}
      <AkademikModal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deletingId) setDeleteTarget(null);
        }}
        disableClose={Boolean(deletingId)}
        title="Hapus Agenda Kalender?"
      >
        {deleteTarget && (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-3 rounded-2xl bg-rose-50/80 border border-rose-200/80 p-3.5 text-rose-950">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="font-bold break-words">
                  {deleteTarget.event_date} — {deleteTarget.title}
                </p>
                <p className="leading-relaxed text-rose-900">
                  Agenda ini akan dihapus secara permanen dari Kalender Pendidikan.
                  {deleteTarget.auto_jtm_processed
                    ? ' Perhatian: Otomasi JTM Libur Berbayar untuk tanggal ini sudah pernah dijalankan.'
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => setDeleteTarget(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={Boolean(deletingId)}
                onClick={() => void handleConfirmDelete()}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold disabled:opacity-50 transition cursor-pointer"
              >
                {deletingId && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Ya, Hapus Agenda
              </button>
            </div>
          </div>
        )}
      </AkademikModal>
    </>
  );
}
