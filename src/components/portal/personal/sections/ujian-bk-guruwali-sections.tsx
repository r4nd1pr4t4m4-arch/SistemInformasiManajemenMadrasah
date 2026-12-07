'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  HeartHandshake,
  MapPin,
  RotateCcw,
  Search,
  ShieldAlert,
  User,
  X,
} from 'lucide-react';
import { getTodayWibIsoDate } from '@/lib/domain/savings-history-filter';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import {
  PersonalEmptyState,
  PersonalStatCard,
  formatDateId,
  type PersonalPayload,
  type PersonalScope,
} from './types';
import { CbtStudentExamCard } from '@/components/cbt/cbt-student-exam-card';

type ExamRoomRow = PersonalPayload['examRooms'][number];

function getExamPeriodStatus(
  startDate?: string | null,
  endDate?: string | null,
  todayIso?: string
): { label: string; className: string } | null {
  if (!todayIso || (!startDate && !endDate)) return null;
  const start = startDate ? String(startDate).slice(0, 10) : null;
  const end = endDate ? String(endDate).slice(0, 10) : start;
  if (start && end && todayIso >= start && todayIso <= end) {
    return { label: 'BERLANGSUNG', className: 'bg-emerald-600 text-white' };
  }
  if (start && todayIso < start) {
    return { label: 'AKAN DATANG', className: 'bg-sky-100 text-sky-800' };
  }
  if (end && todayIso > end) {
    return { label: 'SELESAI', className: 'bg-slate-200 text-slate-700' };
  }
  return null;
}

function ExamRoomDetailModal({
  item,
  todayIso,
  onClose,
}: {
  item: ExamRoomRow;
  todayIso: string;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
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

  const period = item.exam_room?.period;
  const statusBadge = getExamPeriodStatus(period?.start_date, period?.end_date, todayIso);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="exam-room-detail-title"
      aria-describedby="exam-room-detail-desc"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto overscroll-contain"
    >
      <div
        ref={dialogRef}
        className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 max-h-[90dvh] flex flex-col overflow-hidden my-auto"
      >
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold">
                Penempatan Ruang Ujian
              </span>
              {statusBadge && (
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadge.className}`}>
                  {statusBadge.label}
                </span>
              )}
            </div>
            <h2
              id="exam-room-detail-title"
              className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words"
            >
              {period?.name || 'Periode Ujian'}
            </h2>
            <p id="exam-room-detail-desc" className="text-xs text-slate-500">
              Informasi resmi lokasi ruang dan nomor kursi peserta.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail ruang ujian"
            className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 overflow-y-auto flex-1 min-h-0">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> Ruang
              </p>
              <p className="text-sm font-black text-slate-900 mt-1 break-words">
                {item.exam_room?.room_name || '-'}
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                Nomor Kursi
              </p>
              <p className="text-sm font-black font-mono text-emerald-950 mt-1 tabular-nums">
                {item.seat_number || '-'}
              </p>
            </div>
          </div>

          {(period?.start_date || period?.end_date) && (
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex items-start gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0 mt-0.5">
                <CalendarDays className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Tanggal Pelaksanaan</p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 mt-0.5">
                  {formatDateId(period?.start_date)} – {formatDateId(period?.end_date)}
                </p>
              </div>
            </div>
          )}

          <p className="rounded-2xl bg-amber-50/80 border border-amber-200/80 px-3.5 py-2.5 text-[11px] text-amber-900 leading-relaxed">
            Hadir di ruang ujian minimal 15 menit sebelum jadwal dimulai dengan membawa kartu peserta
            dan alat tulis sesuai ketentuan panitia.
          </p>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function UjianSection({ data }: { data: PersonalPayload }) {
  const todayIso = useMemo(() => getTodayWibIsoDate(), []);
  const [examSearch, setExamSearch] = useState('');
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);

  const examRooms = useMemo(
    () => (Array.isArray(data.examRooms) ? data.examRooms : []),
    [data.examRooms]
  );

  const q = examSearch.trim().toLowerCase();

  const sortedRooms = useMemo(
    () =>
      [...examRooms].sort((a, b) => {
        const dateA = a.exam_room?.period?.start_date || '';
        const dateB = b.exam_room?.period?.start_date || '';
        if (dateA !== dateB) return dateB.localeCompare(dateA);
        return (a.exam_room?.room_name || '').localeCompare(
          b.exam_room?.room_name || '',
          'id-ID'
        );
      }),
    [examRooms]
  );

  const filteredRooms = useMemo(() => {
    if (!q) return sortedRooms;
    return sortedRooms.filter((er) => {
      const haystack = `${er.exam_room?.period?.name || ''} ${
        er.exam_room?.room_name || ''
      } ${er.seat_number || ''} ${er.exam_room?.period?.start_date || ''} ${formatDateId(
        er.exam_room?.period?.start_date
      )}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [sortedRooms, q]);

  const selectedRoom = useMemo(
    () => (selectedRoomId ? examRooms.find((r) => r.id === selectedRoomId) ?? null : null),
    [examRooms, selectedRoomId]
  );

  if (!data.student) {
    return (
      <PersonalEmptyState
        icon={<BookOpen className="w-8 h-8 text-slate-300" />}
        title={
          data.scope === 'orang-tua'
            ? 'Belum ada data putra/putri terhubung'
            : 'Akun belum tertaut ke data siswa'
        }
        description="Akun Anda belum terhubung dengan data siswa pada buku induk. Silakan hubungi bagian Tata Usaha atau Operator Madrasah."
      />
    );
  }

  return (
    <div className="space-y-4 min-w-0">
      {data.scope === 'siswa' && data.cbtExamCard && (
        <CbtStudentExamCard result={data.cbtExamCard} />
      )}
      {examRooms.length === 0 ? (
        <PersonalEmptyState
          icon={<BookOpen className="w-8 h-8 text-slate-300" />}
          title="Belum ada penempatan ruang ujian"
          description="Penempatan ruang dan nomor kursi ujian akan muncul saat periode ujian aktif."
        />
      ) : (
        <>
          {examRooms.length > 2 && (
            <div className="glass-card rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <span className="text-xs font-semibold text-slate-700 tabular-nums">
                Menampilkan {filteredRooms.length} dari {examRooms.length} ruang ujian
              </span>
              <div className="relative min-w-0 sm:w-64">
                <label htmlFor="exam-search-input" className="sr-only">
                  Cari ruang atau periode ujian
                </label>
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="exam-search-input"
                  type="text"
                  value={examSearch}
                  onChange={(e) => setExamSearch(e.target.value)}
                  placeholder="Cari ruang, kursi, atau periode..."
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300 bg-white pl-9 pr-10 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {examSearch && (
                  <button
                    type="button"
                    onClick={() => setExamSearch('')}
                    aria-label="Hapus pencarian ruang ujian"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {filteredRooms.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
              <p className="text-xs sm:text-sm font-semibold text-slate-700 break-words">
                Tidak ada ruang ujian yang cocok dengan pencarian &ldquo;{examSearch.trim()}&rdquo;.
              </p>
              <button
                type="button"
                onClick={() => setExamSearch('')}
                className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Pencarian
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredRooms.map((er) => {
                const period = er.exam_room?.period;
                const statusBadge = getExamPeriodStatus(
                  period?.start_date,
                  period?.end_date,
                  todayIso
                );
                return (
                  <button
                    key={er.id}
                    type="button"
                    onClick={() => setSelectedRoomId(er.id)}
                    className="w-full text-left glass-card rounded-3xl p-5 space-y-3 min-w-0 border border-slate-200/80 hover:border-emerald-300 transition group"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-xs font-bold text-emerald-700 break-words">
                            {period?.name || 'Periode Ujian'}
                          </p>
                          {statusBadge && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${statusBadge.className}`}
                            >
                              {statusBadge.label}
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-black text-slate-900 break-words">
                          Ruang: {er.exam_room?.room_name || '-'}
                        </h3>
                      </div>
                      <span className="shrink-0 px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold font-mono tabular-nums">
                        Kursi: {er.seat_number || '-'}
                      </span>
                    </div>

                    <div className="pt-2 border-t border-slate-100 text-xs text-slate-500 flex items-center justify-between gap-2">
                      {(period?.start_date || period?.end_date) ? (
                        <p className="flex items-center gap-1.5 flex-wrap min-w-0">
                          <CalendarDays className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>
                            Periode: {formatDateId(period?.start_date)} –{' '}
                            {formatDateId(period?.end_date)}
                          </span>
                        </p>
                      ) : (
                        <span className="text-[11px] text-slate-400">Lihat detail ruang</span>
                      )}
                      <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 shrink-0 transition" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}

      {selectedRoom && (
        <ExamRoomDetailModal
          item={selectedRoom}
          todayIso={todayIso}
          onClose={() => setSelectedRoomId(null)}
        />
      )}
    </div>
  );
}

type BkRecordRow = PersonalPayload['bkRecords'][number];

function getBkBadgeClass(recType: string): string {
  if (recType === 'PELANGGARAN') return 'bg-rose-50 text-rose-700 border-rose-200';
  if (recType === 'PRESTASI') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  return 'bg-sky-50 text-sky-700 border-sky-200';
}

function extractBkCounselorName(counselor: BkRecordRow['counselor']): string {
  if (!counselor) return '';
  const obj = Array.isArray(counselor) ? counselor[0] : counselor;
  return typeof obj?.full_name === 'string' ? obj.full_name.trim() : '';
}

function formatBkPointsBadge(recType: string, points?: number | null): string | null {
  const numeric = Math.abs(Number(points) || 0);
  if (numeric <= 0) return null;
  if (recType === 'PRESTASI') return `+${numeric} Poin`;
  if (recType === 'PELANGGARAN') return `${numeric} Poin`;
  return `${numeric} Poin`;
}

function BkRecordDetailModal({
  rec,
  onClose,
}: {
  rec: BkRecordRow;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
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

  const recType = String(rec.record_type || '').trim().toUpperCase() || 'CATATAN';
  const counselorName = extractBkCounselorName(rec.counselor);
  const pointsLabel = formatBkPointsBadge(recType, rec.points);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bk-detail-modal-title"
      aria-describedby="bk-detail-modal-desc"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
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
                className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${getBkBadgeClass(
                  recType
                )}`}
              >
                {recType}
              </span>
              {pointsLabel && (
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-bold tabular-nums ${
                    recType === 'PELANGGARAN'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  {pointsLabel}
                </span>
              )}
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500">
                <CalendarDays className="w-3 h-3 shrink-0" />
                {formatDateId(rec.incident_date)}
              </span>
            </div>
            <h2
              id="bk-detail-modal-title"
              className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words"
            >
              {rec.title || `Catatan ${recType}`}
            </h2>
            <p id="bk-detail-modal-desc" className="text-xs text-slate-500">
              Rincian catatan bimbingan konseling &amp; tindak lanjut.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail catatan BK"
            className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Uraian Catatan
            </p>
            <p className="text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-line break-words">
              {rec.description || '-'}
            </p>
          </div>

          {rec.follow_up && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                Tindak Lanjut &amp; Rekomendasi
              </p>
              <p className="text-xs sm:text-sm text-emerald-950 leading-relaxed whitespace-pre-line break-words">
                {rec.follow_up}
              </p>
            </div>
          )}

          {counselorName && (
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Guru BK / Konselor</p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 break-words">
                  {counselorName}
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function BkSection({
  data,
  scope,
}: {
  data: PersonalPayload;
  scope: PersonalScope;
}) {
  const [bkTypeFilter, setBkTypeFilter] = useState<
    'ALL' | 'KONSULTASI' | 'PRESTASI' | 'PELANGGARAN'
  >('ALL');
  const [bkSearch, setBkSearch] = useState('');
  const [bkVisibleCount, setBkVisibleCount] = useState(15);
  const [selectedBkId, setSelectedBkId] = useState<string | null>(null);

  const bkRecords = useMemo(
    () => (Array.isArray(data.bkRecords) ? data.bkRecords : []),
    [data.bkRecords]
  );

  const bkCounts = useMemo(() => {
    let konsultasi = 0;
    let prestasi = 0;
    let pelanggaran = 0;
    for (const r of bkRecords) {
      const t = String(r.record_type || '').trim().toUpperCase();
      if (t === 'KONSULTASI') konsultasi += 1;
      else if (t === 'PRESTASI') prestasi += 1;
      else if (t === 'PELANGGARAN') pelanggaran += 1;
    }
    return {
      ALL: bkRecords.length,
      KONSULTASI: konsultasi,
      PRESTASI: prestasi,
      PELANGGARAN: pelanggaran,
    };
  }, [bkRecords]);

  const q = bkSearch.trim().toLowerCase();

  const filteredBk = useMemo(() => {
    const sorted = [...bkRecords].sort((a, b) =>
      String(b.incident_date || '').localeCompare(String(a.incident_date || ''))
    );
    return sorted.filter((rec) => {
      const recType = String(rec.record_type || '').trim().toUpperCase();
      if (bkTypeFilter !== 'ALL' && recType !== bkTypeFilter) return false;
      if (q) {
        const counselorName = extractBkCounselorName(rec.counselor);
        const haystack = `${recType} ${rec.title || ''} ${rec.description || ''} ${
          rec.follow_up || ''
        } ${counselorName} ${rec.incident_date || ''} ${formatDateId(
          rec.incident_date
        )}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [bkRecords, bkTypeFilter, q]);

  const selectedBk = useMemo(
    () => (selectedBkId ? bkRecords.find((r) => r.id === selectedBkId) ?? null : null),
    [bkRecords, selectedBkId]
  );

  if (!data.student) {
    return (
      <PersonalEmptyState
        icon={<ShieldAlert className="w-8 h-8 text-slate-300" />}
        title={
          scope === 'orang-tua'
            ? 'Belum ada data putra/putri terhubung'
            : 'Akun belum tertaut ke data siswa'
        }
        description="Akun Anda belum terhubung dengan data siswa pada buku induk. Silakan hubungi bagian Tata Usaha atau Operator Madrasah."
      />
    );
  }

  const displayedBk = filteredBk.slice(0, bkVisibleCount);
  const hasMoreBk = bkVisibleCount < filteredBk.length;
  const hasBkFilter = bkSearch.trim().length > 0 || bkTypeFilter !== 'ALL';

  function resetBkFilters() {
    setBkSearch('');
    setBkTypeFilter('ALL');
    setBkVisibleCount(15);
  }

  return (
    <div className="space-y-4 min-w-0">
      {bkRecords.length === 0 ? (
        <PersonalEmptyState
          icon={<ShieldAlert className="w-8 h-8 text-slate-300" />}
          title="Tidak ada catatan BK"
          description={
            scope === 'orang-tua'
              ? 'Belum ada catatan bimbingan konseling atau pembinaan yang tercatat untuk putra/putri Anda.'
              : 'Belum ada catatan bimbingan konseling atau pembinaan yang tercatat.'
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <PersonalStatCard
              label="Konsultasi"
              value={String(bkCounts.KONSULTASI)}
              tone="slate"
            />
            <PersonalStatCard
              label="Prestasi"
              value={String(bkCounts.PRESTASI)}
              tone="emerald"
            />
            <div className="col-span-2 sm:col-span-1">
              <PersonalStatCard
                label="Pelanggaran"
                value={String(bkCounts.PELANGGARAN)}
                tone={bkCounts.PELANGGARAN > 0 ? 'rose' : 'slate'}
              />
            </div>
          </div>

          <div className="glass-card rounded-2xl p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 min-w-0">
                <label htmlFor="personal-bk-search" className="sr-only">
                  Cari catatan BK
                </label>
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="personal-bk-search"
                  type="text"
                  value={bkSearch}
                  onChange={(e) => {
                    setBkSearch(e.target.value);
                    setBkVisibleCount(15);
                  }}
                  placeholder="Cari catatan, tindak lanjut, tanggal, atau konselor..."
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300/90 bg-white pl-9 pr-10 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {bkSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setBkSearch('');
                      setBkVisibleCount(15);
                    }}
                    aria-label="Hapus pencarian catatan BK"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div
                role="group"
                aria-label="Filter kategori catatan BK"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:overflow-visible shrink-0"
              >
                {(
                  [
                    { key: 'ALL', label: 'Semua' },
                    { key: 'KONSULTASI', label: 'Konsultasi' },
                    { key: 'PRESTASI', label: 'Prestasi' },
                    { key: 'PELANGGARAN', label: 'Pelanggaran' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={bkTypeFilter === tab.key}
                    onClick={() => {
                      setBkTypeFilter(tab.key);
                      setBkVisibleCount(15);
                    }}
                    className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 ${
                      bkTypeFilter === tab.key
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-300'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                        bkTypeFilter === tab.key
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {bkCounts[tab.key]}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-500 tabular-nums">
              <span>
                Menampilkan {displayedBk.length} dari {filteredBk.length} catatan
              </span>
              {hasBkFilter && (
                <button
                  type="button"
                  onClick={resetBkFilters}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg inline-flex items-center gap-1 text-emerald-700 font-semibold hover:bg-emerald-50 transition"
                >
                  <RotateCcw className="w-3 h-3" /> Reset Filter
                </button>
              )}
            </div>
          </div>

          {filteredBk.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
              <p className="text-xs sm:text-sm font-semibold text-slate-700">
                Tidak ada catatan BK yang sesuai dengan filter pencarian.
              </p>
              {hasBkFilter && (
                <button
                  type="button"
                  onClick={resetBkFilters}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {displayedBk.map((rec) => {
                const recType = String(rec.record_type || '').trim().toUpperCase() || 'CATATAN';
                const badgeClass = getBkBadgeClass(recType);
                const counselorName = extractBkCounselorName(rec.counselor);
                const pointsLabel = formatBkPointsBadge(recType, rec.points);
                return (
                  <button
                    key={rec.id}
                    type="button"
                    onClick={() => setSelectedBkId(rec.id)}
                    className="w-full text-left glass-card rounded-3xl p-4 sm:p-5 space-y-2.5 min-w-0 border border-slate-200/70 hover:border-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition group"
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span
                          className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${badgeClass}`}
                        >
                          {recType}
                        </span>
                        {pointsLabel && (
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-bold tabular-nums shrink-0 ${
                              recType === 'PELANGGARAN'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            }`}
                          >
                            {pointsLabel}
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 shrink-0">
                        <CalendarDays className="w-3 h-3 shrink-0" />
                        {formatDateId(rec.incident_date)}
                      </span>
                    </div>
                    {rec.title && (
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900 break-words leading-snug">
                        {rec.title}
                      </h3>
                    )}
                    <p className="text-xs sm:text-[13px] text-slate-700 break-words leading-relaxed line-clamp-3">
                      {rec.description || '-'}
                    </p>
                    {rec.follow_up && (
                      <p className="text-[11px] text-emerald-800 bg-emerald-50/70 border border-emerald-100 rounded-xl px-3 py-2 break-words line-clamp-2">
                        <span className="font-semibold">Tindak Lanjut:</span> {rec.follow_up}
                      </p>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <p className="text-[11px] text-slate-500 break-words min-w-0">
                        {counselorName
                          ? `Guru BK: ${counselorName}`
                          : 'Klik untuk lihat rincian lengkap'}
                      </p>
                      <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 shrink-0 transition" />
                    </div>
                  </button>
                );
              })}

              {hasMoreBk && (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => setBkVisibleCount((c) => c + 15)}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-white border border-slate-200 hover:border-emerald-300 text-xs font-semibold text-slate-700 hover:text-emerald-800 transition"
                  >
                    Muat Lebih Banyak ({filteredBk.length - displayedBk.length} tersisa)
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {selectedBk && (
        <BkRecordDetailModal rec={selectedBk} onClose={() => setSelectedBkId(null)} />
      )}
    </div>
  );
}

const GW_ASPECT_LABELS: Record<string, string> = {
  AKADEMIK: 'Akademik',
  IBADAH_KARAKTER: 'Ibadah & Karakter',
  SETORAN_HAFALAN: 'Setoran Hafalan',
  SOSIAL: 'Sosial',
  KESEHATAN: 'Kesehatan',
  LAINNYA: 'Lainnya',
};

const GW_ASPECT_BADGE_CLASS: Record<string, string> = {
  SETORAN_HAFALAN: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  AKADEMIK: 'bg-amber-50 text-amber-800 border-amber-200',
  IBADAH_KARAKTER: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  SOSIAL: 'bg-sky-50 text-sky-800 border-sky-200',
  KESEHATAN: 'bg-teal-50 text-teal-800 border-teal-200',
  LAINNYA: 'bg-slate-100 text-slate-700 border-slate-200',
};

function normalizeGwAspect(aspect?: string | null): string {
  return String(aspect || 'AKADEMIK').trim().toUpperCase() || 'AKADEMIK';
}

function extractGuruWaliTeacherName(assignment: unknown): string {
  if (!assignment || typeof assignment !== 'object') return '';
  const assignObj = Array.isArray(assignment) ? assignment[0] : assignment;
  if (!assignObj || typeof assignObj !== 'object') return '';
  const teacherRaw = (assignObj as { teacher?: unknown }).teacher;
  const teacherObj = Array.isArray(teacherRaw) ? teacherRaw[0] : teacherRaw;
  if (!teacherObj || typeof teacherObj !== 'object') return '';
  const fullName = (teacherObj as { full_name?: unknown }).full_name;
  return typeof fullName === 'string' ? fullName.trim() : '';
}

const GW_PAGE_SIZE = 10;

type GuruWaliLogRow = NonNullable<PersonalPayload['guruWaliLogs']>[number];

function GuruWaliLogDetailModal({
  log,
  onClose,
}: {
  log: GuruWaliLogRow;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const backdropMouseDownRef = useRef(false);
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

  const aspKey = normalizeGwAspect(log.aspect);
  const aspLabel = GW_ASPECT_LABELS[aspKey] || aspKey;
  const isHafalan = aspKey === 'SETORAN_HAFALAN';
  const badgeClass =
    GW_ASPECT_BADGE_CLASS[aspKey] || 'bg-sky-50 text-sky-800 border-sky-200';
  const teacherName = extractGuruWaliTeacherName(log.assignment);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gw-detail-modal-title"
      aria-describedby="gw-detail-modal-desc"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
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
              <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass}`}>
                {aspLabel}
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500">
                <CalendarDays className="w-3 h-3 shrink-0" />
                {formatDateId(log.mentoring_date)}
              </span>
            </div>
            <h2
              id="gw-detail-modal-title"
              className="text-base sm:text-lg font-black text-slate-900 leading-snug break-words"
            >
              {isHafalan ? `Hafalan: ${log.topic || '-'}` : log.topic || 'Bimbingan Umum'}
            </h2>
            <p id="gw-detail-modal-desc" className="text-xs text-slate-500">
              Rincian lengkap catatan pendampingan Guru Wali.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail bimbingan"
            className="min-w-[40px] min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 overflow-y-auto flex-1 min-h-0">
          <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Catatan Pendampingan
            </p>
            <p className="text-xs sm:text-sm text-slate-800 leading-relaxed whitespace-pre-line break-words">
              {log.notes || 'Tidak ada uraian catatan tambahan.'}
            </p>
          </div>

          {log.recommendation && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-1">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                Rekomendasi Guru Wali
              </p>
              <p className="text-xs sm:text-sm text-emerald-950 leading-relaxed whitespace-pre-line break-words">
                {log.recommendation}
              </p>
            </div>
          )}

          {teacherName && (
            <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 flex items-center gap-3">
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <User className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Guru Wali Pendamping</p>
                <p className="text-xs sm:text-sm font-bold text-slate-900 break-words">
                  {teacherName}
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export function GuruWaliSection({
  data,
  scope,
}: {
  data: PersonalPayload;
  scope: PersonalScope;
}) {
  const [gwAspectFilter, setGwAspectFilter] = useState<
    'ALL' | 'AKADEMIK' | 'IBADAH_KARAKTER' | 'SETORAN_HAFALAN' | 'SOSIAL' | 'KESEHATAN' | 'LAINNYA'
  >('ALL');
  const [gwSearch, setGwSearch] = useState('');
  const [gwPage, setGwPage] = useState(1);
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);

  const allLogs = useMemo(() => {
    const raw = Array.isArray(data.guruWaliLogs) ? data.guruWaliLogs : [];
    return [...raw].sort((a, b) =>
      String(b.mentoring_date || '').localeCompare(String(a.mentoring_date || ''))
    );
  }, [data.guruWaliLogs]);

  const aspectCounts = useMemo(() => {
    const counts: Record<
      'ALL' | 'AKADEMIK' | 'IBADAH_KARAKTER' | 'SETORAN_HAFALAN' | 'SOSIAL' | 'KESEHATAN' | 'LAINNYA',
      number
    > = {
      ALL: allLogs.length,
      AKADEMIK: 0,
      IBADAH_KARAKTER: 0,
      SETORAN_HAFALAN: 0,
      SOSIAL: 0,
      KESEHATAN: 0,
      LAINNYA: 0,
    };
    for (const l of allLogs) {
      const asp = normalizeGwAspect(l.aspect);
      if (asp in counts && asp !== 'ALL') {
        counts[asp as keyof typeof counts] += 1;
      }
    }
    return counts;
  }, [allLogs]);

  const q = gwSearch.trim().toLowerCase();

  const filteredLogs = useMemo(
    () =>
      allLogs.filter((log) => {
        const asp = normalizeGwAspect(log.aspect);
        if (gwAspectFilter !== 'ALL' && asp !== gwAspectFilter) return false;
        if (q) {
          const teacherName = extractGuruWaliTeacherName(log.assignment);
          const haystack = `${asp} ${GW_ASPECT_LABELS[asp] || ''} ${log.topic || ''} ${
            log.notes || ''
          } ${log.recommendation || ''} ${teacherName} ${log.mentoring_date || ''} ${formatDateId(
            log.mentoring_date
          )}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      }),
    [allLogs, gwAspectFilter, q]
  );

  const selectedLog = useMemo(
    () => (selectedLogId ? allLogs.find((l) => l.id === selectedLogId) ?? null : null),
    [allLogs, selectedLogId]
  );

  if ((scope === 'orang-tua' || scope === 'siswa') && !data.student) {
    return (
      <PersonalEmptyState
        icon={<HeartHandshake className="w-8 h-8 text-slate-300" />}
        title={
          scope === 'orang-tua'
            ? 'Belum ada data putra/putri terhubung'
            : 'Akun siswa belum tertaut ke Buku Induk'
        }
        description={
          scope === 'orang-tua'
            ? 'Akun Anda belum terhubung dengan data siswa. Silakan hubungi bagian Tata Usaha atau Operator Madrasah.'
            : 'Akun Anda belum terhubung dengan data peserta didik di Buku Induk. Silakan hubungi bagian Tata Usaha atau Operator Madrasah.'
        }
      />
    );
  }

  const hasFilter = gwSearch.trim().length > 0 || gwAspectFilter !== 'ALL';
  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / GW_PAGE_SIZE));
  const safePage = Math.min(gwPage, totalPages);
  const paginatedLogs = filteredLogs.slice(
    (safePage - 1) * GW_PAGE_SIZE,
    safePage * GW_PAGE_SIZE
  );

  function resetGwFilters() {
    setGwSearch('');
    setGwAspectFilter('ALL');
    setGwPage(1);
  }

  return (
    <div className="space-y-4 min-w-0">
      {data.guruWaliTeacher?.full_name && (
        <div className="glass-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 border border-emerald-200/70 bg-emerald-50/40 min-w-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <HeartHandshake className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-emerald-700 uppercase tracking-wider">
                Guru Wali Pendamping Aktif
              </p>
              <p className="text-sm font-bold text-slate-900 break-words">
                {data.guruWaliTeacher.full_name}
              </p>
            </div>
          </div>
        </div>
      )}

      {allLogs.length === 0 ? (
        <PersonalEmptyState
          icon={<HeartHandshake className="w-8 h-8 text-slate-300" />}
          title="Belum ada rekam jejak bimbingan Guru Wali"
          description={
            scope === 'orang-tua'
              ? 'Belum ada catatan bimbingan atau setoran hafalan Guru Wali yang tercatat untuk putra/putri Anda.'
              : 'Belum ada catatan bimbingan atau setoran hafalan Guru Wali yang tercatat untuk akun Anda.'
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
            <button
              type="button"
              aria-pressed={gwAspectFilter === 'ALL'}
              onClick={() => {
                setGwAspectFilter('ALL');
                setGwPage(1);
              }}
              className={`col-span-2 sm:col-span-1 text-left rounded-2xl transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                gwAspectFilter === 'ALL' ? 'ring-2 ring-slate-900/20' : ''
              }`}
            >
              <PersonalStatCard
                label="Total Bimbingan"
                value={String(aspectCounts.ALL)}
                tone="slate"
              />
            </button>
            <button
              type="button"
              aria-pressed={gwAspectFilter === 'SETORAN_HAFALAN'}
              onClick={() => {
                setGwAspectFilter('SETORAN_HAFALAN');
                setGwPage(1);
              }}
              className={`text-left rounded-2xl transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                gwAspectFilter === 'SETORAN_HAFALAN' ? 'ring-2 ring-emerald-500/40' : ''
              }`}
            >
              <PersonalStatCard
                label="Setoran Hafalan"
                value={String(aspectCounts.SETORAN_HAFALAN)}
                tone="emerald"
              />
            </button>
            <button
              type="button"
              aria-pressed={gwAspectFilter === 'AKADEMIK'}
              onClick={() => {
                setGwAspectFilter('AKADEMIK');
                setGwPage(1);
              }}
              className={`text-left rounded-2xl transition hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 ${
                gwAspectFilter === 'AKADEMIK' ? 'ring-2 ring-amber-500/40' : ''
              }`}
            >
              <PersonalStatCard
                label="Akademik"
                value={String(aspectCounts.AKADEMIK)}
                tone="amber"
              />
            </button>
          </div>

          <div className="glass-card rounded-2xl p-3.5 sm:p-4 space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="relative flex-1 min-w-0">
                <label htmlFor="personal-gw-search" className="sr-only">
                  Cari rekam jejak bimbingan Guru Wali
                </label>
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="personal-gw-search"
                  type="text"
                  value={gwSearch}
                  onChange={(e) => {
                    setGwSearch(e.target.value);
                    setGwPage(1);
                  }}
                  placeholder="Cari topik, hafalan, catatan, rekomendasi, atau tanggal..."
                  className="w-full min-h-[42px] sm:min-h-[40px] rounded-xl border border-slate-300/90 bg-white pl-9 pr-10 py-2 text-sm sm:text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
                />
                {gwSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setGwSearch('');
                      setGwPage(1);
                    }}
                    aria-label="Hapus pencarian bimbingan Guru Wali"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div
                role="group"
                aria-label="Filter aspek bimbingan Guru Wali"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5 sm:flex-wrap sm:overflow-visible shrink-0"
              >
                {(
                  [
                    { key: 'ALL', label: 'Semua' },
                    { key: 'SETORAN_HAFALAN', label: 'Setoran Hafalan' },
                    { key: 'AKADEMIK', label: 'Akademik' },
                    { key: 'IBADAH_KARAKTER', label: 'Ibadah & Karakter' },
                    { key: 'SOSIAL', label: 'Sosial' },
                    { key: 'KESEHATAN', label: 'Kesehatan' },
                    { key: 'LAINNYA', label: 'Lainnya' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={gwAspectFilter === tab.key}
                    onClick={() => {
                      setGwAspectFilter(tab.key);
                      setGwPage(1);
                    }}
                    className={`min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-xl text-xs sm:text-[11px] font-semibold border transition shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 ${
                      gwAspectFilter === tab.key
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-emerald-300'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold tabular-nums ${
                        gwAspectFilter === tab.key
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {aspectCounts[tab.key]}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-slate-500 tabular-nums">
              <span>
                Menampilkan {paginatedLogs.length} dari {filteredLogs.length} catatan
                {hasFilter ? ` (total: ${allLogs.length})` : ''}
              </span>
              {hasFilter && (
                <button
                  type="button"
                  onClick={resetGwFilters}
                  className="min-h-[36px] px-2.5 py-1 rounded-lg inline-flex items-center gap-1 font-semibold text-emerald-700 hover:bg-emerald-50 transition"
                >
                  <RotateCcw className="w-3 h-3" /> Reset Filter
                </button>
              )}
            </div>
          </div>

          {filteredLogs.length === 0 ? (
            <div className="glass-card rounded-2xl p-8 text-center space-y-3">
              <p className="text-xs sm:text-sm font-semibold text-slate-700">
                Tidak ada rekam jejak bimbingan yang cocok dengan filter.
              </p>
              {hasFilter && (
                <button
                  type="button"
                  onClick={resetGwFilters}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset Filter
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {paginatedLogs.map((log) => {
                  const aspKey = normalizeGwAspect(log.aspect);
                  const aspLabel = GW_ASPECT_LABELS[aspKey] || aspKey;
                  const isHafalan = aspKey === 'SETORAN_HAFALAN';
                  const badgeClass =
                    GW_ASPECT_BADGE_CLASS[aspKey] || 'bg-sky-50 text-sky-800 border-sky-200';
                  const teacherName = extractGuruWaliTeacherName(log.assignment);
                  return (
                    <button
                      key={log.id}
                      type="button"
                      onClick={() => setSelectedLogId(log.id)}
                      className="w-full text-left glass-card rounded-2xl p-4 sm:p-5 space-y-2.5 border border-slate-200/80 hover:border-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 transition min-w-0 group"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badgeClass}`}
                        >
                          {aspLabel}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 shrink-0">
                          <CalendarDays className="w-3 h-3 shrink-0" />
                          {formatDateId(log.mentoring_date)}
                        </span>
                      </div>
                      <h3 className="text-sm font-bold text-slate-900 break-words leading-snug">
                        {isHafalan ? `Hafalan: ${log.topic || '-'}` : log.topic || 'Bimbingan Umum'}
                      </h3>
                      {log.notes && (
                        <p className="text-xs sm:text-[13px] text-slate-700 break-words leading-relaxed whitespace-pre-line line-clamp-3">
                          {log.notes}
                        </p>
                      )}
                      {log.recommendation && (
                        <p className="text-[11px] text-emerald-800 bg-emerald-50/70 border border-emerald-100 rounded-xl px-3 py-2 break-words line-clamp-2">
                          <span className="font-semibold">Rekomendasi:</span> {log.recommendation}
                        </p>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <p className="text-[11px] text-slate-500 break-words min-w-0">
                          {teacherName
                            ? `Guru Wali: ${teacherName}`
                            : 'Klik untuk lihat rincian lengkap'}
                        </p>
                        <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-emerald-600 shrink-0 transition" />
                      </div>
                    </button>
                  );
                })}
              </div>

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 text-xs text-slate-600 tabular-nums">
                  <span>
                    Halaman <strong className="text-slate-900">{safePage}</strong> dari{' '}
                    {totalPages}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setGwPage((p) => Math.max(1, p - 1))}
                      className="min-h-[42px] sm:min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-40 transition"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Sebelumnya</span>
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setGwPage((p) => Math.min(totalPages, p + 1))}
                      className="min-h-[42px] sm:min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-40 transition"
                    >
                      <span>Berikutnya</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </>
      )}

      {selectedLog && (
        <GuruWaliLogDetailModal log={selectedLog} onClose={() => setSelectedLogId(null)} />
      )}
    </div>
  );
}
