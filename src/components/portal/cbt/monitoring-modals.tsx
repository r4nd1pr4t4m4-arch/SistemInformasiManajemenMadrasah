'use client';

import { useEffect, useRef, type FormEvent } from 'react';
import {
  AlertTriangle,
  FileText,
  History,
  Loader2,
  Printer,
  RotateCcw,
  Send,
  ShieldAlert,
  Square,
  X,
} from 'lucide-react';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import type { AttendancePdfMode } from '@/lib/cbt/exam-attendance-pdf';
import type {
  MonitorRow,
  PendingConfirmAction,
} from '@/lib/cbt/monitoring-helpers';

function useModalEscape(active: boolean, onClose: () => void, blocked = false) {
  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !blocked) {
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [active, onClose, blocked]);
}

function formatWibDateTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  }).format(dt);
}

export interface MonitoringLogDrawerProps {
  student: MonitorRow | null;
  onClose: () => void;
}

export function MonitoringLogDrawer({ student, onClose }: MonitoringLogDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const open = Boolean(student);
  useFocusTrap(drawerRef, open);
  useModalEscape(open, onClose);

  if (!student) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-monitor-log-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex justify-end"
    >
      <div
        ref={drawerRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
              <History className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="cbt-monitor-log-title"
                className="text-sm font-bold text-slate-900 truncate"
              >
                Riwayat Pengawasan &amp; Pelanggaran
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {student.full_name} ({student.classroom_name})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel riwayat pengawasan"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-slate-100 bg-white flex flex-wrap items-center gap-2 text-[11px] shrink-0">
          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">
            Status: {student.monitor_status}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-rose-50 text-rose-700 font-bold inline-flex items-center gap-1">
            <ShieldAlert className="w-3 h-3" />
            Pelanggaran: {student.violation_count}x
          </span>
          <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 font-bold">
            Unlock: {student.unlock_count ?? 0}/3
          </span>
        </div>

        <div className="p-5 overflow-y-auto overflow-x-hidden flex-1">
          {student.logs.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-12">
              Belum ada log aktivitas pengawasan untuk peserta ini.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {student.logs.map((l) => {
                const isResumePin = l.event_type === 'RESUME';
                const resumeSource =
                  isResumePin && typeof l.detail_json?.source === 'string'
                    ? l.detail_json.source
                    : null;
                return (
                  <li
                    key={l.id}
                    className="p-3 rounded-xl border border-slate-200 bg-slate-50/50 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <span className="font-mono font-bold text-slate-800 break-words">
                          {l.event_type}
                        </span>
                        {isResumePin && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[10px] font-semibold text-amber-800">
                            Lanjutkan Ujian (PIN)
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-500 shrink-0">
                        {formatWibDateTime(l.created_at)}
                      </span>
                    </div>
                    {isResumePin && (
                      <p className="text-[11px] text-slate-600 break-words">
                        {resumeSource === 'direct_url'
                          ? 'Verifikasi ulang PIN melalui akses langsung ruang ujian.'
                          : 'Verifikasi ulang PIN melalui tombol Lanjutkan di dashboard CBT.'}
                      </p>
                    )}
                    {l.actor_name && (
                      <p className="text-[11px] text-slate-600">Oleh: {l.actor_name}</p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
          >
            Tutup Panel
          </button>
        </div>
      </div>
    </div>
  );
}

export interface BroadcastNotifModalProps {
  open: boolean;
  busy: boolean;
  selectedCount: number;
  canBroadcastAll: boolean;
  scope: 'EXAM' | 'STUDENTS' | 'ALL';
  onChangeScope: (scope: 'EXAM' | 'STUDENTS' | 'ALL') => void;
  message: string;
  onChangeMessage: (msg: string) => void;
  quickMessages: readonly string[];
  onClose: () => void;
  onSubmit: (e: FormEvent) => void;
}

export function BroadcastNotifModal({
  open,
  busy,
  selectedCount,
  canBroadcastAll,
  scope,
  onChangeScope,
  message,
  onChangeMessage,
  quickMessages,
  onClose,
  onSubmit,
}: BroadcastNotifModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose, busy);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-monitor-notif-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <h2 id="cbt-monitor-notif-title" className="text-sm font-bold text-slate-900 truncate">
            Kirim Pesan Siaran ke Peserta
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup modal kirim pesan siaran"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="p-5 overflow-y-auto space-y-3.5 flex-1">
            <div>
              <label
                htmlFor="cbt-notif-scope"
                className="block text-[11px] font-semibold text-slate-700 mb-1"
              >
                Target Penerima
              </label>
              <select
                id="cbt-notif-scope"
                value={scope}
                onChange={(e) => onChangeScope(e.target.value as typeof scope)}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
              >
                <option value="EXAM">Seluruh Peserta Ujian Ini</option>
                {selectedCount > 0 && (
                  <option value="STUDENTS">{selectedCount} Siswa Terpilih</option>
                )}
                {canBroadcastAll && <option value="ALL">Semua Peserta CBT Aktif</option>}
              </select>
            </div>

            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-600">Pesan Cepat:</p>
              <div className="flex flex-wrap gap-1.5">
                {quickMessages.map((qm) => (
                  <button
                    key={qm}
                    type="button"
                    onClick={() => onChangeMessage(qm)}
                    className="min-h-[32px] text-left px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-amber-50 hover:text-amber-900 text-[11px] text-slate-700"
                  >
                    {qm.slice(0, 48)}...
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label
                  htmlFor="cbt-notif-msg"
                  className="text-[11px] font-semibold text-slate-700"
                >
                  Isi Pesan
                </label>
                <span className="text-[10px] text-slate-500">{message.length}/500</span>
              </div>
              <textarea
                id="cbt-notif-msg"
                required
                rows={4}
                maxLength={500}
                value={message}
                onChange={(e) => onChangeMessage(e.target.value)}
                placeholder="Tulis pesan untuk peserta..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 disabled:opacity-40"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={busy || message.trim().length < 2}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              {busy ? 'Mengirim...' : 'Kirim Sekarang'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export interface AttendancePdfModalProps {
  open: boolean;
  mode: AttendancePdfMode;
  onChangeMode: (mode: AttendancePdfMode) => void;
  selectedRoom: string;
  onChangeSelectedRoom: (room: string) => void;
  availableRooms: ReadonlyArray<[string, number]>;
  totalRows: number;
  onClose: () => void;
  onDownload: () => void;
}

export function AttendancePdfModal({
  open,
  mode,
  onChangeMode,
  selectedRoom,
  onChangeSelectedRoom,
  availableRooms,
  totalRows,
  onClose,
  onDownload,
}: AttendancePdfModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-att-pdf-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 id="cbt-att-pdf-title" className="text-sm font-bold text-slate-900 truncate">
              Cetak PDF Absensi per Ruang Ujian
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Pilih format absensi dan ruang ujian yang ingin dicetak.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal absensi PDF"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3.5 flex-1">
          <div>
            <p className="text-[11px] font-semibold text-slate-700 mb-1.5">
              Format Dokumen Absensi
            </p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => onChangeMode('LIVE_RECAP')}
                className={`text-left p-3 rounded-xl border transition ${
                  mode === 'LIVE_RECAP'
                    ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">Rekap Kehadiran Live CBT</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Otomatis menampilkan status hadir (Selesai/Mengerjakan/Login/Belum Hadir),
                  progres soal, dan rekap jumlah hadir/tidak hadir.
                </p>
              </button>
              <button
                type="button"
                onClick={() => onChangeMode('SIGNATURE_FORM')}
                className={`text-left p-3 rounded-xl border transition ${
                  mode === 'SIGNATURE_FORM'
                    ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <p className="text-xs font-bold text-slate-900">Form Daftar Hadir TTD Fisik</p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Blanko daftar hadir dengan kolom tanda tangan zig-zag peserta &amp; pengesahan
                  pengawas ruang.
                </p>
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="cbt-att-room-select"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Ruang Ujian
            </label>
            <select
              id="cbt-att-room-select"
              value={selectedRoom}
              onChange={(e) => onChangeSelectedRoom(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
            >
              <option value="">
                Semua Ruang ({availableRooms.length} ruang · {totalRows} peserta)
              </option>
              {availableRooms.map(([room, count]) => (
                <option key={room} value={room}>
                  {room} ({count} peserta)
                </option>
              ))}
            </select>
            <p className="text-[10px] text-slate-500 mt-1">
              Jika memilih Semua Ruang, setiap ruang akan otomatis dimulai pada halaman baru dalam
              1 file PDF.
            </p>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onDownload}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" /> Unduh PDF
          </button>
        </div>
      </div>
    </div>
  );
}

export interface BapPdfModalProps {
  open: boolean;
  selectedRoom: string;
  onChangeSelectedRoom: (room: string) => void;
  note: string;
  onChangeNote: (note: string) => void;
  availableRooms: ReadonlyArray<[string, number]>;
  onClose: () => void;
  onDownload: () => void;
}

export function BapPdfModal({
  open,
  selectedRoom,
  onChangeSelectedRoom,
  note,
  onChangeNote,
  availableRooms,
  onClose,
  onDownload,
}: BapPdfModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-bap-pdf-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h2 id="cbt-bap-pdf-title" className="text-sm font-bold text-slate-900 truncate">
              Cetak Berita Acara Ujian (BAP) PDF
            </h2>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Otomatis merangkum hadir/absen &amp; catatan pelanggaran per ruang ujian.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal berita acara PDF"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3.5 flex-1">
          <div>
            <label
              htmlFor="cbt-bap-room-select"
              className="block text-[11px] font-semibold text-slate-700 mb-1"
            >
              Ruang Ujian
            </label>
            <select
              id="cbt-bap-room-select"
              value={selectedRoom}
              onChange={(e) => onChangeSelectedRoom(e.target.value)}
              className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
            >
              <option value="">
                Semua Ruang ({availableRooms.length} ruang · 1 halaman per ruang)
              </option>
              {availableRooms.map(([room, count]) => (
                <option key={room} value={room}>
                  {room} ({count} peserta)
                </option>
              ))}
            </select>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="cbt-bap-note"
                className="text-[11px] font-semibold text-slate-700"
              >
                Catatan Tambahan Pengawas (Opsional)
              </label>
              <span className="text-[10px] text-slate-500">{note.length}/1000</span>
            </div>
            <textarea
              id="cbt-bap-note"
              rows={3}
              maxLength={1000}
              value={note}
              onChange={(e) => onChangeNote(e.target.value)}
              placeholder="Misal: Koneksi Wi-Fi sempat melambat 3 menit di awal sesi, ujian dilanjutkan normal."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap justify-end gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onDownload}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <FileText className="w-3.5 h-3.5" /> Unduh BAP PDF
          </button>
        </div>
      </div>
    </div>
  );
}

export interface ConfirmMonitoringActionModalProps {
  pendingAction: PendingConfirmAction | null;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmMonitoringActionModal({
  pendingAction,
  busy,
  onConfirm,
  onClose,
}: ConfirmMonitoringActionModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const open = Boolean(pendingAction);
  useFocusTrap(modalRef, open);
  useModalEscape(open, onClose, busy);

  if (!pendingAction) return null;

  const isReset = pendingAction.type === 'RESET_ATTEMPT';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="cbt-monitor-confirm-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-2xl border border-slate-200 shadow-2xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                isReset ? 'bg-rose-50 text-rose-600' : 'bg-amber-50 text-amber-600'
              }`}
            >
              <AlertTriangle className="w-4 h-4" />
            </div>
            <h2
              id="cbt-monitor-confirm-title"
              className="text-sm font-bold text-slate-900 truncate"
            >
              {isReset ? 'Konfirmasi Reset Ujian Peserta' : 'Konfirmasi Paksa Selesai Ujian'}
            </h2>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup konfirmasi aksi pengawas"
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-3 text-xs text-slate-700 leading-relaxed">
          {isReset ? (
            <>
              <p>
                Anda akan <strong>menghapus seluruh jawaban dan sesi ujian</strong> untuk{' '}
                <strong>{pendingAction.label}</strong> ({pendingAction.studentIds.length}{' '}
                peserta) agar dapat mengulang ujian dari awal.
              </p>
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-900 font-medium">
                Tindakan ini bersifat permanen — jawaban peserta sebelumnya tidak dapat
                dipulihkan.
              </div>
            </>
          ) : (
            <p>
              Anda akan <strong>memaksa selesai</strong> sesi ujian{' '}
              <strong>{pendingAction.label}</strong> ({pendingAction.studentIds.length} peserta).
              Sistem akan langsung menyimpan dan mengoreksi jawaban objektif secara otomatis.
            </p>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50 flex flex-wrap justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-700 disabled:opacity-40"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40 ${
              isReset
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-amber-600 hover:bg-amber-700'
            }`}
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : isReset ? (
              <RotateCcw className="w-3.5 h-3.5" />
            ) : (
              <Square className="w-3.5 h-3.5" />
            )}
            {busy ? 'Memproses...' : isReset ? 'Ya, Reset Ujian' : 'Ya, Paksa Selesai'}
          </button>
        </div>
      </div>
    </div>
  );
}
