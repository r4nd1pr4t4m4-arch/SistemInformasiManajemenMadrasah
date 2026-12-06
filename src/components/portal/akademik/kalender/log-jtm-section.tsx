'use client';

import { type Dispatch, type SetStateAction, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Info,
  Loader2,
  MailCheck,
  MailX,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { AkademikEmptyState, AkademikModal } from '../akademik-ui';
import {
  PAGE_SIZE,
  type CalendarEventRow,
  type PaidHolidayLogRow,
  type PostKalenderFn,
  type ShowToastFn,
  computeLogStats,
} from './types';

interface LogJtmSectionProps {
  logs: PaidHolidayLogRow[];
  events?: CalendarEventRow[];
  canManageCalendar: boolean;
  isGlobalLogsViewer?: boolean;
  refreshing: boolean;
  runDate: string;
  setRunDate: Dispatch<SetStateAction<string>>;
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

export function LogJtmSection({
  logs,
  events = [],
  canManageCalendar,
  isGlobalLogsViewer = true,
  refreshing,
  runDate,
  setRunDate,
  onRefresh,
  postKalender,
  showToast,
}: LogJtmSectionProps) {
  const [runningAuto, setRunningAuto] = useState(false);
  const [confirmRunOpen, setConfirmRunOpen] = useState(false);
  const [detailLog, setDetailLog] = useState<PaidHolidayLogRow | null>(null);
  const [logSearch, setLogSearch] = useState('');
  const [emailFilter, setEmailFilter] = useState<'ALL' | 'SENT' | 'UNSENT'>('ALL');
  const [logPage, setLogPage] = useState(1);

  const logStats = useMemo(() => computeLogStats(logs), [logs]);

  const matchedPaidHoliday = useMemo(
    () =>
      runDate
        ? events.find((e) => e.event_date === runDate && e.category === 'LIBUR_BERBAYAR') || null
        : null,
    [events, runDate]
  );

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((log) => {
      if (emailFilter === 'SENT' && !log.email_sent) return false;
      if (emailFilter === 'UNSENT' && log.email_sent) return false;
      if (!q) return true;
      return (
        log.holiday_date.toLowerCase().includes(q) ||
        (log.teacher?.full_name || '').toLowerCase().includes(q) ||
        (log.calendar_event?.title || '').toLowerCase().includes(q) ||
        (log.details || '').toLowerCase().includes(q)
      );
    });
  }, [logs, emailFilter, logSearch]);

  const totalLogPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
  const currentLogPage = Math.min(logPage, totalLogPages);
  const logPageStart = (currentLogPage - 1) * PAGE_SIZE;
  const pagedLogs = useMemo(
    () => filteredLogs.slice(logPageStart, logPageStart + PAGE_SIZE),
    [filteredLogs, logPageStart]
  );

  const hasActiveFilter = emailFilter !== 'ALL' || logSearch.trim() !== '';

  async function handleExecuteAutoJtm() {
    if (!canManageCalendar) {
      showToast('error', 'Anda tidak memiliki izin untuk menjalankan otomasi JTM.');
      setConfirmRunOpen(false);
      return;
    }
    if (!runDate) {
      showToast('error', 'Pilih tanggal terlebih dahulu.');
      setConfirmRunOpen(false);
      return;
    }
    if (runningAuto) return;

    setRunningAuto(true);
    try {
      const res = await postKalender({
        action: 'RUN_AUTO_JTM_NOW',
        date: runDate,
      });
      if (res?.result) {
        showToast(res.result.isPaidHoliday ? 'success' : 'error', res.result.message);
        if (res.result.isPaidHoliday) {
          setLogPage(1);
        }
      }
      setConfirmRunOpen(false);
    } finally {
      setRunningAuto(false);
    }
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      <div className="glass-card rounded-3xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Otomasi JTM Libur Berbayar</span>
            </h1>
            {!isGlobalLogsViewer && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-sky-50 text-sky-700 border border-sky-200">
                Log JTM Pribadi
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            Setiap tanggal bertipe <strong>Libur Berbayar</strong> memicu sistem otomatis pada{' '}
            <strong>pukul 10.00 WIB</strong> untuk menambahkan JTM jadwal mengajar &amp; jadwal
            piket guru hari itu serta mengirimkan <strong>email notifikasi otomatis</strong>.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing || runningAuto}
            className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memuat...' : 'Muat Ulang'}
          </button>

          {canManageCalendar && (
            <>
              <input
                type="date"
                aria-label="Tanggal eksekusi otomasi JTM"
                value={runDate}
                onChange={(e) => setRunDate(e.target.value)}
                className="w-full sm:w-auto min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
              />
              <button
                type="button"
                disabled={runningAuto || !runDate}
                onClick={() => {
                  if (!runDate) {
                    showToast('error', 'Pilih tanggal terlebih dahulu.');
                    return;
                  }
                  setConfirmRunOpen(true);
                }}
                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:bg-emerald-900 disabled:opacity-50 text-white text-xs font-semibold transition shadow-sm cursor-pointer"
              >
                {runningAuto ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                Jalankan Otomasi JTM Sekarang
              </button>
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="glass-card rounded-2xl p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-slate-500">Total Log JTM</p>
          <p className="text-lg sm:text-xl font-bold text-slate-900 mt-1 tabular-nums">
            {logStats.total}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-slate-500">Akumulasi JTM</p>
          <p className="text-lg sm:text-xl font-bold text-emerald-700 mt-1 tabular-nums">
            +{logStats.totalJtm}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-slate-500">Email Terkirim</p>
          <p className="text-lg sm:text-xl font-bold text-sky-700 mt-1 tabular-nums">
            {logStats.emailSent}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-3.5 sm:p-4">
          <p className="text-[11px] font-medium text-slate-500">Email Belum Terkirim</p>
          <p className="text-lg sm:text-xl font-bold text-amber-700 mt-1 tabular-nums">
            {logStats.emailUnsent}
          </p>
        </div>
      </div>

      <div
        className={`glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0 transition-opacity ${
          refreshing ? 'opacity-70' : 'opacity-100'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm sm:text-base font-bold text-slate-900">
            Riwayat Penambahan JTM Otomatis Libur Berbayar ({filteredLogs.length})
          </h2>

          <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
            <select
              aria-label="Filter status email log JTM"
              value={emailFilter}
              onChange={(e) => {
                setEmailFilter(e.target.value as 'ALL' | 'SENT' | 'UNSENT');
                setLogPage(1);
              }}
              className="w-full sm:w-44 min-w-0 max-w-full min-h-[38px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
            >
              <option value="ALL">Semua Status Email</option>
              <option value="SENT">Email Terkirim</option>
              <option value="UNSENT">Email Tidak Terkirim</option>
            </select>

            <div className="relative w-full sm:w-56">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => {
                  setLogSearch(e.target.value);
                  setLogPage(1);
                }}
                placeholder="Cari guru, tanggal, agenda..."
                aria-label="Cari riwayat log JTM"
                className="w-full min-w-0 min-h-[38px] pl-8 pr-9 py-2 rounded-xl border border-slate-200 bg-white text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition"
              />
              {logSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setLogSearch('');
                    setLogPage(1);
                  }}
                  aria-label="Hapus pencarian log"
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {pagedLogs.length === 0 ? (
          <div className="space-y-3">
            <AkademikEmptyState
              icon={<Clock className="w-6 h-6 text-slate-300" />}
              message={
                logs.length === 0
                  ? 'Belum ada log JTM otomatis hari libur berbayar.'
                  : 'Tidak ada log JTM yang cocok dengan filter pencarian.'
              }
            />
            {hasActiveFilter && logs.length > 0 && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() => {
                    setEmailFilter('ALL');
                    setLogSearch('');
                    setLogPage(1);
                  }}
                  className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                >
                  Tampilkan Semua Log
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {pagedLogs.map((log) => (
              <div
                key={log.id}
                className="modular-card rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setDetailLog(log)}
                    className="font-bold text-slate-900 hover:text-emerald-700 text-left break-words tabular-nums transition cursor-pointer"
                  >
                    {log.holiday_date} • {log.teacher?.full_name || 'Guru'} —{' '}
                    {log.calendar_event?.title || 'Libur Berbayar'}
                  </button>
                  <p className="text-slate-600 line-clamp-2 break-words leading-relaxed">
                    Mengajar: {log.teaching_jtm} JTM • Piket: {log.picket_jtm} JTM
                    {log.details ? ` • ${log.details}` : ''}
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                  <div className="flex sm:flex-col items-center sm:items-end gap-1.5 sm:gap-1">
                    <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px] tabular-nums">
                      +{log.total_jtm} JTM
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                        log.email_sent ? 'text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {log.email_sent ? (
                        <MailCheck className="w-3 h-3" />
                      ) : (
                        <MailX className="w-3 h-3" />
                      )}
                      {log.email_sent ? 'Email Terkirim' : 'Email Tidak Terkirim'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDetailLog(log)}
                    aria-label={`Lihat detail log JTM ${log.teacher?.full_name || 'Guru'}`}
                    className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Detail
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {filteredLogs.length > PAGE_SIZE && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs text-slate-500">
            <span>
              Menampilkan {logPageStart + 1}–
              {Math.min(logPageStart + PAGE_SIZE, filteredLogs.length)} dari {filteredLogs.length}{' '}
              log
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLogPage((p) => Math.max(1, p - 1))}
                disabled={currentLogPage <= 1}
                aria-label="Halaman log sebelumnya"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-2 font-medium text-slate-700 tabular-nums">
                Hal {currentLogPage} / {totalLogPages}
              </span>
              <button
                type="button"
                onClick={() => setLogPage((p) => Math.min(totalLogPages, p + 1))}
                disabled={currentLogPage >= totalLogPages}
                aria-label="Halaman log berikutnya"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 transition cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Modal Konfirmasi Eksekusi Otomasi JTM */}
      <AkademikModal
        open={confirmRunOpen}
        onClose={() => {
          if (!runningAuto) setConfirmRunOpen(false);
        }}
        disableClose={runningAuto}
        title="Jalankan Otomasi JTM Libur Berbayar?"
      >
        <div className="space-y-4 text-xs">
          {matchedPaidHoliday ? (
            <div className="flex items-start gap-3 rounded-2xl bg-emerald-50/80 border border-emerald-200/80 p-3.5 text-emerald-950">
              <Info className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="font-bold break-words">
                  {runDate} — {matchedPaidHoliday.title}
                </p>
                <p className="leading-relaxed text-emerald-900">
                  Sistem akan memproses kredit JTM mengajar &amp; piket bagi seluruh guru yang
                  memiliki jadwal pada hari tersebut serta mengirimkan email notifikasi otomatis.
                </p>
                {matchedPaidHoliday.auto_jtm_processed && (
                  <p className="font-semibold text-amber-800 pt-1">
                    Catatan: Tanggal ini berstatus sudah pernah diproses. Guru yang sudah tercatat
                    tidak akan dikreditkan ganda.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3 rounded-2xl bg-amber-50/90 border border-amber-200 p-3.5 text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <p className="font-bold">Tanggal {runDate} Belum Terdaftar sebagai Libur Berbayar</p>
                <p className="leading-relaxed text-amber-900">
                  Pastikan tanggal tersebut sudah diatur bertipe <strong>Libur Berbayar</strong> di
                  halaman Kalender &amp; Agenda. Jika belum, eksekusi tidak akan mengkreditkan JTM.
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={runningAuto}
              onClick={() => setConfirmRunOpen(false)}
              className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="button"
              disabled={runningAuto}
              onClick={() => void handleExecuteAutoJtm()}
              className="min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-semibold disabled:opacity-50 transition cursor-pointer"
            >
              {runningAuto ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {runningAuto ? 'Memproses...' : 'Ya, Jalankan Sekarang'}
            </button>
          </div>
        </div>
      </AkademikModal>

      {/* Modal Detail Log JTM */}
      <AkademikModal
        open={Boolean(detailLog)}
        onClose={() => setDetailLog(null)}
        title="Detail Log JTM Otomatis"
      >
        {detailLog && (
          <div className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <h4 className="text-sm font-bold text-slate-900 break-words">
                {detailLog.teacher?.full_name || 'Guru'}
              </h4>
              <p className="text-xs font-semibold text-emerald-800 break-words">
                {detailLog.calendar_event?.title || 'Libur Berbayar'}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold tabular-nums">
                  +{detailLog.total_jtm} JTM Total
                </span>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                    detailLog.email_sent
                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : 'bg-slate-100 text-slate-600 border-slate-200'
                  }`}
                >
                  {detailLog.email_sent ? (
                    <MailCheck className="w-3 h-3" />
                  ) : (
                    <MailX className="w-3 h-3" />
                  )}
                  {detailLog.email_sent ? 'Email Terkirim' : 'Email Tidak Terkirim'}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border border-slate-200/80 rounded-2xl p-3 tabular-nums">
              <div>
                <p className="text-[11px] text-slate-500">JTM Mengajar</p>
                <p className="text-base font-bold text-slate-900 mt-0.5">
                  {detailLog.teaching_jtm}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">JTM Piket</p>
                <p className="text-base font-bold text-slate-900 mt-0.5">{detailLog.picket_jtm}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-500">Total JTM</p>
                <p className="text-base font-bold text-emerald-700 mt-0.5">
                  +{detailLog.total_jtm}
                </p>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/80 divide-y divide-slate-100">
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-slate-500">Tanggal Libur Berbayar</span>
                <strong className="text-slate-900 tabular-nums">{detailLog.holiday_date}</strong>
              </div>
              {detailLog.created_at && (
                <div className="flex items-center justify-between px-3.5 py-2.5">
                  <span className="text-slate-500">Waktu Diproses</span>
                  <strong className="text-slate-900">
                    {formatTimestampWib(detailLog.created_at)} WIB
                  </strong>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-500">Rincian / Catatan Sistem</p>
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                {detailLog.details || 'Tidak ada rincian tambahan.'}
              </p>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setDetailLog(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </AkademikModal>
    </div>
  );
}
