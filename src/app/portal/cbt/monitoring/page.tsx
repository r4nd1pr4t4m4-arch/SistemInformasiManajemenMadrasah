'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import {
  Activity,
  AlertTriangle,
  Bell,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  History,
  LayoutGrid,
  List,
  Loader2,
  LogOut,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Square,
  Unlock,
  X,
} from 'lucide-react';
import {
  generateCbtRoomAttendancePdf,
  type AttendancePdfMode,
} from '@/lib/cbt/exam-attendance-pdf';
import { generateCbtRoomBapPdf } from '@/lib/cbt/exam-bap-pdf';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';

interface ExamOpt {
  id: string;
  title: string;
  subject_name?: string;
  schedule_name?: string | null;
  exam_pin?: string | null;
}

interface MonitorRow {
  student_id: string;
  full_name: string;
  nis: string | null;
  classroom_name: string;
  exam_room_name?: string | null;
  seat_number?: string | null;
  username: string | null;
  is_logged_in: boolean;
  monitor_status: 'BELUM_LOGIN' | 'LOGIN' | 'MENGERJAKAN' | 'SELESAI' | 'CURANG';
  attempt_id: string | null;
  attempt_status?: string | null;
  answered_count: number;
  total_questions: number;
  violation_count: number;
  unlock_count?: number;
  unlocked_at?: string | null;
  resumed_at?: string | null;
  final_score: number | null;
  logs: Array<{ id: string; event_type: string; created_at: string; actor_name?: string | null }>;
}

const QUICK_MESSAGES = [
  'Waktu ujian tersisa 10 menit lagi. Periksa kembali jawaban Anda.',
  'Waktu ujian tersisa 5 menit lagi. Segera klik tombol Selesai.',
  'Dilarang berpindah tab atau membuka aplikasi lain selama ujian berlangsung.',
  'Jika mengalami kendala jaringan, jangan panik — jawaban Anda tersimpan otomatis.',
  'Pastikan seluruh soal esai telah diisi sebelum mengumpulkan.',
];

export default function CbtLiveMonitoringPage() {
  const [exams, setExams] = useState<ExamOpt[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [examPin, setExamPin] = useState<string | null>(null);
  const [rows, setRows] = useState<MonitorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [liveMode, setLiveMode] = useState(true);
  const [statusTab, setStatusTab] = useState<'ALL' | MonitorRow['monitor_status']>('ALL');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modals
  const [logPanelStudent, setLogPanelStudent] = useState<MonitorRow | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifScope, setNotifScope] = useState<'EXAM' | 'STUDENTS' | 'ALL'>('EXAM');
  const [notifMsg, setNotifMsg] = useState('');

  // Metadata & Modal Cetak Absensi Ruang PDF
  const [examMeta, setExamMeta] = useState<{
    title?: string | null;
    subject_name?: string | null;
    exam_period_name?: string | null;
  } | null>(null);
  const [institution, setInstitution] = useState<{
    name?: string | null;
    address?: string | null;
    headmaster_name?: string | null;
    head_title_label?: string | null;
  } | null>(null);
  const [activeYearName, setActiveYearName] = useState<string | null>(null);
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [attMode, setAttMode] = useState<AttendancePdfMode>('LIVE_RECAP');
  const [attSelectedRoom, setAttSelectedRoom] = useState('');

  // Fase A4 & A5: Modal Berita Acara PDF + Toggle Denah Ruang
  const [bapModalOpen, setBapModalOpen] = useState(false);
  const [bapSelectedRoom, setBapSelectedRoom] = useState('');
  const [bapNote, setBapNote] = useState('');
  const [viewMode, setViewMode] = useState<'TABLE' | 'SEATMAP'>('TABLE');

  useEffect(() => {
    fetch('/api/cbt/exams', { cache: 'no-store' })
      .then((r) => r.json())
      .then((json: { exams?: ExamOpt[] }) => {
        const list = json.exams || [];
        setExams(list);
        const fromUrl = new URLSearchParams(window.location.search).get('exam_id');
        if (fromUrl && list.some((e) => e.id === fromUrl)) setSelectedExamId(fromUrl);
        else if (list.length > 0) setSelectedExamId(list[0].id);
      })
      .finally(() => setLoading(false));
  }, []);

  const loadMonitor = useCallback(async () => {
    if (!selectedExamId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/cbt/monitoring?exam_id=${encodeURIComponent(selectedExamId)}`, {
        cache: 'no-store',
      });
      const json = (await res.json()) as {
        exam?: {
          title?: string | null;
          exam_pin?: string | null;
          subject_name?: string | null;
          exam_period_name?: string | null;
        } | null;
        institution?: {
          name?: string | null;
          address?: string | null;
          headmaster_name?: string | null;
          head_title_label?: string | null;
        } | null;
        activeYear?: { id: string; name: string; semester?: string | null } | null;
        rows?: MonitorRow[];
      };
      setExamPin(json.exam?.exam_pin ?? null);
      setExamMeta(
        json.exam
          ? {
              title: json.exam.title ?? null,
              subject_name: json.exam.subject_name ?? null,
              exam_period_name: json.exam.exam_period_name ?? null,
            }
          : null
      );
      setInstitution(json.institution ?? null);
      setActiveYearName(
        json.activeYear
          ? `${json.activeYear.name}${json.activeYear.semester ? ` (${json.activeYear.semester})` : ''}`
          : null
      );
      setRows(json.rows || []);
    } finally {
      setLoading(false);
    }
  }, [selectedExamId]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadMonitor();
    }, 0);
    return () => window.clearTimeout(id);
  }, [loadMonitor]);

  // Live auto-refresh every 15s
  useEffect(() => {
    if (!liveMode || !selectedExamId) return;
    const t = window.setInterval(() => {
      void loadMonitor();
    }, 15000);
    return () => window.clearInterval(t);
  }, [liveMode, selectedExamId, loadMonitor]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusTab !== 'ALL' && r.monitor_status !== statusTab) return false;
      if (!q) return true;
      return (
        r.full_name.toLowerCase().includes(q) ||
        r.classroom_name.toLowerCase().includes(q) ||
        (r.username || '').toLowerCase().includes(q)
      );
    });
  }, [rows, statusTab, search]);

  const counts = useMemo(
    () => ({
      ALL: rows.length,
      BELUM_LOGIN: rows.filter((r) => r.monitor_status === 'BELUM_LOGIN').length,
      LOGIN: rows.filter((r) => r.monitor_status === 'LOGIN').length,
      MENGERJAKAN: rows.filter((r) => r.monitor_status === 'MENGERJAKAN').length,
      SELESAI: rows.filter((r) => r.monitor_status === 'SELESAI').length,
      CURANG: rows.filter((r) => r.monitor_status === 'CURANG').length,
    }),
    [rows]
  );

  async function runAction(body: Record<string, unknown>) {
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/monitoring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Aksi monitoring gagal.' });
      } else {
        setToast({ type: 'ok', text: json.message || 'Berhasil.' });
        setSelectedIds(new Set());
        await loadMonitor();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSendNotif(e: FormEvent) {
    e.preventDefault();
    if (!notifMsg.trim()) return;
    await runAction({
      action: 'BROADCAST_NOTIF',
      exam_id: notifScope === 'ALL' ? null : selectedExamId,
      target_scope: notifScope,
      target_student_ids: notifScope === 'STUDENTS' ? Array.from(selectedIds) : [],
      message: notifMsg.trim(),
    });
    setNotifMsg('');
    setNotifOpen(false);
  }

  function handleExportExcel() {
    const ws = XLSX.utils.json_to_sheet(
      filtered.map((r, i) => ({
        No: i + 1,
        Nama: r.full_name,
        Kelas: r.classroom_name,
        Ruang: r.exam_room_name ? `${r.exam_room_name}${r.seat_number ? ` (${r.seat_number})` : ''}` : '-',
        Username: r.username || '-',
        Status: r.monitor_status,
        Terjawab: `${r.answered_count}/${r.total_questions}`,
        Pelanggaran: r.violation_count,
        Nilai: r.final_score ?? '-',
      }))
    );
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Monitoring_CBT');
    XLSX.writeFile(wb, `monitoring-cbt-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  const availableRooms = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rows) {
      const label = (r.exam_room_name || '').trim() || 'Belum Ditempatkan ke Ruang';
      map.set(label, (map.get(label) || 0) + 1);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b, 'id', { numeric: true }));
  }, [rows]);

  function handlePrintAttendancePdf() {
    if (rows.length === 0) return;
    const count = generateCbtRoomAttendancePdf(
      rows.map((r) => ({
        full_name: r.full_name,
        nis: r.nis,
        classroom_name: r.classroom_name,
        username: r.username,
        exam_room_name: r.exam_room_name,
        seat_number: r.seat_number,
        monitor_status: r.monitor_status,
        answered_count: r.answered_count,
        total_questions: r.total_questions,
      })),
      {
        mode: attMode,
        institutionName: institution?.name || 'LEMBAGA PENDIDIKAN',
        institutionAddress: institution?.address || '',
        headTitleLabel: institution?.head_title_label || 'Kepala Madrasah/Sekolah',
        headmasterName: institution?.headmaster_name || '',
        examPeriodName: examMeta?.exam_period_name || null,
        examTitle: examMeta?.title || null,
        subjectName: examMeta?.subject_name || null,
        academicYear: activeYearName,
        selectedRoomName: attSelectedRoom || null,
      }
    );
    if (count > 0) {
      setToast({
        type: 'ok',
        text: `PDF ${attMode === 'LIVE_RECAP' ? 'Rekap Kehadiran Live CBT' : 'Daftar Hadir TTD Fisik'} untuk ${count} ruang ujian berhasil diunduh.`,
      });
      setAttModalOpen(false);
    }
  }

  function handlePrintBapPdf() {
    if (rows.length === 0) return;
    const count = generateCbtRoomBapPdf(rows, {
      institutionName: institution?.name || 'LEMBAGA PENDIDIKAN',
      institutionAddress: institution?.address || '',
      headTitleLabel: institution?.head_title_label || 'Kepala Madrasah/Sekolah',
      headmasterName: institution?.headmaster_name || '',
      examPeriodName: examMeta?.exam_period_name || null,
      examTitle: examMeta?.title || null,
      subjectName: examMeta?.subject_name || null,
      academicYear: activeYearName,
      selectedRoomName: bapSelectedRoom || null,
      proctorNote: bapNote.trim() || null,
    });
    if (count > 0) {
      setToast({
        type: 'ok',
        text: `Berita Acara Pelaksanaan Ujian (BAP) PDF untuk ${count} ruang berhasil diunduh.`,
      });
      setBapModalOpen(false);
    }
  }

  const groupedSeatMap = useMemo(() => {
    const map = new Map<string, MonitorRow[]>();
    for (const r of filtered) {
      const roomLabel = (r.exam_room_name || '').trim() || 'Belum Ditempatkan ke Ruang';
      const list = map.get(roomLabel) || [];
      list.push(r);
      map.set(roomLabel, list);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b, 'id', { numeric: true }))
      .map(([room, list]) => ({
        room,
        students: [...list].sort((a, b) => {
          const sa = (a.seat_number || '').trim();
          const sb = (b.seat_number || '').trim();
          if (sa && sb) return sa.localeCompare(sb, 'id', { numeric: true });
          if (sa) return -1;
          if (sb) return 1;
          return a.full_name.localeCompare(b.full_name, 'id');
        }),
      }));
  }, [filtered]);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
              Live Monitoring &amp; Pengawasan Ujian
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Pantau progres peserta real-time, kirim pesan siaran, buka kunci pelanggaran (maks 3x), atau reset ujian.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLiveMode((v) => !v)}
            className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
              liveMode
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-white border-slate-200 text-slate-600'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${liveMode ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'}`} />
            Live Mode {liveMode ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            disabled={!selectedExamId}
            onClick={() => {
              setNotifScope(selectedIds.size > 0 ? 'STUDENTS' : 'EXAM');
              setNotifOpen(true);
            }}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
          >
            <Bell className="w-3.5 h-3.5" /> Kirim Pesan
          </button>
          <button
            type="button"
            onClick={() => {
              setAttSelectedRoom('');
              setAttModalOpen(true);
            }}
            disabled={rows.length === 0}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold disabled:opacity-40"
          >
            <Printer className="w-3.5 h-3.5" /> Absensi Ruang PDF
          </button>
          <button
            type="button"
            onClick={() => {
              setBapSelectedRoom('');
              setBapModalOpen(true);
            }}
            disabled={rows.length === 0}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold disabled:opacity-40"
          >
            <FileText className="w-3.5 h-3.5" /> Berita Acara PDF
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filtered.length === 0}
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold disabled:opacity-40"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export
          </button>
        </div>
      </div>

      {toast && (
        <div
          className={`rounded-2xl border p-3.5 text-xs flex items-center gap-2 ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {toast.type === 'ok' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* Exam Selector & Active PIN */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex-1 max-w-xl">
          <select
            value={selectedExamId}
            onChange={(e) => setSelectedExamId(e.target.value)}
            className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold bg-white"
          >
            {exams.length === 0 && <option value="">Belum ada jadwal ujian</option>}
            {groupExamsBySchedule(exams).map((grp) => (
              <optgroup key={grp.groupLabel} label={grp.groupLabel}>
                {grp.items.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} ({ex.subject_name})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-2">
          {examPin && (
            <div className="px-3.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
              PIN Sesi: <strong className="font-mono text-sm tracking-widest ml-1">{examPin}</strong>
            </div>
          )}
          <button
            type="button"
            onClick={() => void loadMonitor()}
            className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Status Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'ALL', label: 'Semua', count: counts.ALL },
            { id: 'BELUM_LOGIN', label: 'Belum Login', count: counts.BELUM_LOGIN },
            { id: 'LOGIN', label: 'Sudah Login', count: counts.LOGIN },
            { id: 'MENGERJAKAN', label: 'Mengerjakan', count: counts.MENGERJAKAN },
            { id: 'SELESAI', label: 'Selesai', count: counts.SELESAI },
            { id: 'CURANG', label: 'Terkunci / Curang', count: counts.CURANG },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setStatusTab(t.id)}
            className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap ${
              statusTab === t.id
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600'
            }`}
          >
            <span>{t.label}</span>
            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${statusTab === t.id ? 'bg-white/20' : 'bg-slate-100'}`}>
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* Search + Bulk Actions + Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama siswa, kelas, atau username..."
                className="w-full min-h-[36px] rounded-xl border border-slate-300 pl-9 pr-3 py-1 text-xs"
              />
            </div>
            {/* Toggle Tampilan Tabel vs Denah Kursi Ruang */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode('TABLE')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold transition ${
                  viewMode === 'TABLE'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <List className="w-3.5 h-3.5" /> Tabel
              </button>
              <button
                type="button"
                onClick={() => setViewMode('SEATMAP')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-semibold transition ${
                  viewMode === 'SEATMAP'
                    ? 'bg-white text-emerald-800 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Denah Ruang
              </button>
            </div>
          </div>
          {selectedIds.size > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void runAction({
                    action: 'UNLOCK_ATTEMPT',
                    exam_id: selectedExamId,
                    student_ids: Array.from(selectedIds),
                  })
                }
                className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold inline-flex items-center gap-1"
              >
                <Unlock className="w-3.5 h-3.5" /> Unlock ({selectedIds.size})
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`Reset ulang ujian ${selectedIds.size} peserta terpilih?`)) return;
                  void runAction({
                    action: 'RESET_ATTEMPT',
                    exam_id: selectedExamId,
                    student_ids: Array.from(selectedIds),
                  });
                }}
                className="px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-semibold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Ujian
              </button>
            </div>
          )}
        </div>

        {viewMode === 'SEATMAP' ? (
          loading ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
            </div>
          ) : groupedSeatMap.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              Tidak ada peserta pada filter ini.
            </div>
          ) : (
            <div className="space-y-5">
              {groupedSeatMap.map(({ room, students: roomStudents }) => (
                <div key={room} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                    <h3 className="text-xs font-extrabold text-slate-900">
                      {room} <span className="font-normal text-slate-500">({roomStudents.length} peserta)</span>
                    </h3>
                    <div className="flex items-center gap-2 text-[10px] font-semibold text-slate-500">
                      <span className="text-emerald-700">
                        Selesai: {roomStudents.filter((x) => x.monitor_status === 'SELESAI').length}
                      </span>
                      <span className="text-amber-700">
                        Mengerjakan: {roomStudents.filter((x) => x.monitor_status === 'MENGERJAKAN').length}
                      </span>
                      <span className="text-rose-700">
                        Curang: {roomStudents.filter((x) => x.monitor_status === 'CURANG').length}
                      </span>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5">
                    {roomStudents.map((r) => {
                      const pct =
                        r.total_questions > 0
                          ? Math.min(100, Math.round((r.answered_count / r.total_questions) * 100))
                          : 0;
                      const cardTone =
                        r.monitor_status === 'CURANG'
                          ? 'border-rose-300 bg-rose-50/90 ring-1 ring-rose-300'
                          : r.monitor_status === 'SELESAI'
                          ? 'border-emerald-300 bg-emerald-50/70'
                          : r.monitor_status === 'MENGERJAKAN'
                          ? 'border-amber-300 bg-amber-50/70'
                          : r.monitor_status === 'LOGIN'
                          ? 'border-sky-300 bg-sky-50/70'
                          : 'border-slate-200 bg-white';
                      return (
                        <div
                          key={r.student_id}
                          className={`rounded-xl border p-2.5 flex flex-col justify-between gap-2 ${cardTone}`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-1">
                              <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white font-mono text-[10px] font-bold">
                                {r.seat_number ? `#${r.seat_number}` : 'Kursi -'}
                              </span>
                              <span className="text-[9px] font-extrabold uppercase tracking-tight text-slate-600">
                                {r.monitor_status}
                              </span>
                            </div>
                            <p className="text-xs font-bold text-slate-900 leading-tight line-clamp-1">
                              {r.full_name}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate">{r.classroom_name}</p>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[10px] font-mono text-slate-600">
                              <span>
                                {r.answered_count}/{r.total_questions}
                              </span>
                              {r.violation_count > 0 && (
                                <span className="text-rose-700 font-bold">⚠ {r.violation_count}x</span>
                              )}
                            </div>
                            {((r.unlock_count ?? 0) > 0 ||
                              r.attempt_status === 'DISQUALIFIED' ||
                              (r.monitor_status === 'MENGERJAKAN' &&
                                r.unlocked_at &&
                                !r.resumed_at)) && (
                              <div className="flex flex-wrap items-center gap-1">
                                {(r.unlock_count ?? 0) > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[9px] font-bold">
                                    Unlock {r.unlock_count}/3
                                  </span>
                                )}
                                {r.attempt_status === 'DISQUALIFIED' && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[9px] font-bold">
                                    Diskualifikasi
                                  </span>
                                )}
                                {r.monitor_status === 'MENGERJAKAN' &&
                                  r.unlocked_at &&
                                  !r.resumed_at && (
                                    <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[9px] font-bold">
                                      Jeda Pasca-Unlock
                                    </span>
                                  )}
                              </div>
                            )}
                            <div className="w-full h-1.5 rounded-full bg-white/80 overflow-hidden border border-slate-200/70">
                              <div
                                style={{ width: `${pct}%` }}
                                className={`h-full rounded-full ${
                                  r.monitor_status === 'SELESAI'
                                    ? 'bg-emerald-500'
                                    : r.monitor_status === 'CURANG'
                                    ? 'bg-rose-500'
                                    : 'bg-amber-500'
                                }`}
                              />
                            </div>
                            <div className="flex items-center justify-end gap-1 pt-0.5">
                              <button
                                type="button"
                                onClick={() => setLogPanelStudent(r)}
                                className="p-1 rounded-md bg-white border border-slate-200 hover:bg-slate-100 text-slate-600"
                                title="Riwayat Log"
                              >
                                <History className="w-3 h-3" />
                              </button>
                              {r.monitor_status === 'CURANG' &&
                                r.attempt_status !== 'DISQUALIFIED' &&
                                (r.unlock_count ?? 0) < 3 && (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() =>
                                      void runAction({
                                        action: 'UNLOCK_ATTEMPT',
                                        exam_id: selectedExamId,
                                        student_ids: [r.student_id],
                                      })
                                    }
                                    className="p-1 rounded-md bg-emerald-600 text-white hover:bg-emerald-700"
                                    title={`Unlock / Buka Kunci (${r.unlock_count ?? 0}/3)`}
                                  >
                                    <Unlock className="w-3 h-3" />
                                  </button>
                                )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )
        ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
              <tr>
                <th className="px-3 py-2.5 w-9">
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && selectedIds.size === filtered.length}
                    onChange={() =>
                      setSelectedIds(
                        selectedIds.size === filtered.length
                          ? new Set()
                          : new Set(filtered.map((r) => r.student_id))
                      )
                    }
                  />
                </th>
                <th className="px-3 py-2.5">Peserta &amp; Kelas</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Progres</th>
                <th className="px-3 py-2.5">Pelanggaran</th>
                <th className="px-3 py-2.5 text-right">Aksi Pengawas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-3 py-12 text-center">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto text-slate-400" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-12 text-center text-slate-400">
                    Tidak ada peserta pada filter ini.
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.student_id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(r.student_id)}
                        onChange={() =>
                          setSelectedIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(r.student_id)) next.delete(r.student_id);
                            else next.add(r.student_id);
                            return next;
                          })
                        }
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="font-bold text-slate-900">{r.full_name}</div>
                      <div className="text-[11px] text-slate-500">
                        {r.classroom_name} {r.username ? `· ${r.username}` : ''}
                        {r.exam_room_name ? ` · ${r.exam_room_name}${r.seat_number ? ` #${r.seat_number}` : ''}` : ''}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          r.monitor_status === 'CURANG'
                            ? 'bg-rose-50 text-rose-700 border border-rose-200'
                            : r.monitor_status === 'MENGERJAKAN'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : r.monitor_status === 'SELESAI'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : r.monitor_status === 'LOGIN'
                            ? 'bg-sky-50 text-sky-700 border border-sky-200'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {r.monitor_status}
                      </span>
                      {r.monitor_status === 'MENGERJAKAN' && r.unlocked_at && !r.resumed_at && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">
                          Jeda Pasca-Unlock
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-slate-700">
                      {r.answered_count}/{r.total_questions}
                    </td>
                    <td className="px-3 py-2.5">
                        {r.violation_count > 0 ? (
                          <button
                            type="button"
                            onClick={() => setLogPanelStudent(r)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 font-bold text-[11px] hover:bg-rose-100"
                          >
                            <ShieldAlert className="w-3.5 h-3.5" /> {r.violation_count}x
                          </button>
                        ) : (
                          <span className="text-slate-400">0</span>
                        )}
                        {(r.unlock_count ?? 0) > 0 && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold">
                            Unlock {r.unlock_count}/3
                          </span>
                        )}
                        {r.attempt_status === 'DISQUALIFIED' && (
                          <span className="ml-1.5 px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                            Diskualifikasi
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => setLogPanelStudent(r)}
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600"
                          title="Riwayat Log"
                        >
                          <History className="w-3.5 h-3.5" />
                        </button>
                        {r.monitor_status === 'CURANG' &&
                          r.attempt_status !== 'DISQUALIFIED' &&
                          (r.unlock_count ?? 0) < 3 && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void runAction({
                                  action: 'UNLOCK_ATTEMPT',
                                  exam_id: selectedExamId,
                                  student_ids: [r.student_id],
                                })
                              }
                              className="p-1.5 rounded-lg border border-emerald-200 hover:bg-emerald-50 text-emerald-700"
                              title={`Unlock / Buka Kunci (${r.unlock_count ?? 0}/3)`}
                            >
                              <Unlock className="w-3.5 h-3.5" />
                            </button>
                          )}
                        {r.monitor_status === 'MENGERJAKAN' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void runAction({
                                action: 'FORCE_SUBMIT',
                                exam_id: selectedExamId,
                                student_ids: [r.student_id],
                              })
                            }
                            className="p-1.5 rounded-lg border border-amber-200 hover:bg-amber-50 text-amber-700"
                            title="Paksa Selesai"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                        )}
                      {r.is_logged_in && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction({
                              action: 'RESET_LOGIN',
                              exam_id: selectedExamId,
                              student_ids: [r.student_id],
                            })
                          }
                          className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700"
                          title="Reset Login Perangkat"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {r.attempt_id && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (!window.confirm(`Reset ulang ujian untuk ${r.full_name}?`)) return;
                            void runAction({
                              action: 'RESET_ATTEMPT',
                              exam_id: selectedExamId,
                              student_ids: [r.student_id],
                            });
                          }}
                          className="p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700"
                          title="Reset Ujian"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        )}
      </div>

      {/* Slide Panel Riwayat Pelanggaran */}
      {logPanelStudent && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex justify-end">
          <div className="bg-white w-full max-w-md h-full p-5 overflow-y-auto space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Riwayat Pengawasan &amp; Pelanggaran</h3>
                <p className="text-xs text-slate-500">
                  {logPanelStudent.full_name} ({logPanelStudent.classroom_name})
                </p>
              </div>
              <button type="button" onClick={() => setLogPanelStudent(null)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            {logPanelStudent.logs.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-10">Belum ada log aktivitas.</p>
            ) : (
              <ul className="space-y-2.5">
                {logPanelStudent.logs.map((l) => (
                  <li key={l.id} className="p-3 rounded-xl border border-slate-200 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-slate-800">{l.event_type}</span>
                      <span className="text-[10px] text-slate-400">
                        {new Date(l.created_at).toLocaleString('id-ID')}
                      </span>
                    </div>
                    {l.actor_name && (
                      <p className="text-[11px] text-slate-500 mt-0.5">Oleh: {l.actor_name}</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Modal Kirim Pesan Siaran */}
      {notifOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-sm font-bold text-slate-900">Kirim Pesan Siaran ke Peserta</h3>
              <button type="button" onClick={() => setNotifOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <form onSubmit={handleSendNotif} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Target Penerima</label>
                <select
                  value={notifScope}
                  onChange={(e) => setNotifScope(e.target.value as typeof notifScope)}
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="EXAM">Seluruh Peserta Ujian Ini</option>
                  {selectedIds.size > 0 && (
                    <option value="STUDENTS">{selectedIds.size} Siswa Terpilih</option>
                  )}
                  <option value="ALL">Semua Peserta CBT Aktif</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-600">Pesan Cepat:</p>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_MESSAGES.map((qm) => (
                    <button
                      key={qm}
                      type="button"
                      onClick={() => setNotifMsg(qm)}
                      className="text-left px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-amber-50 text-[11px] text-slate-700"
                    >
                      {qm.slice(0, 48)}...
                    </button>
                  ))}
                </div>
              </div>
              <textarea
                required
                rows={3}
                maxLength={500}
                value={notifMsg}
                onChange={(e) => setNotifMsg(e.target.value)}
                placeholder="Tulis pesan untuk peserta..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNotifOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" /> Kirim Sekarang
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal Cetak PDF Absensi per Ruang Ujian */}
      {attModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Cetak PDF Absensi per Ruang Ujian</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Pilih format absensi dan ruang ujian yang ingin dicetak.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAttModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">
                  Format Dokumen Absensi
                </label>
                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    onClick={() => setAttMode('LIVE_RECAP')}
                    className={`text-left p-3 rounded-xl border transition ${
                      attMode === 'LIVE_RECAP'
                        ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <p className="text-xs font-bold text-slate-900">Rekap Kehadiran Live CBT</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Otomatis menampilkan status hadir (Selesai/Mengerjakan/Login/Belum Hadir), progres soal, dan rekap jumlah hadir/tidak hadir.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setAttMode('SIGNATURE_FORM')}
                    className={`text-left p-3 rounded-xl border transition ${
                      attMode === 'SIGNATURE_FORM'
                        ? 'border-emerald-500 bg-emerald-50/70 ring-1 ring-emerald-500'
                        : 'border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <p className="text-xs font-bold text-slate-900">Form Daftar Hadir TTD Fisik</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Blanko daftar hadir dengan kolom tanda tangan zig-zag peserta &amp; pengesahan pengawas ruang.
                    </p>
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Ruang Ujian
                </label>
                <select
                  value={attSelectedRoom}
                  onChange={(e) => setAttSelectedRoom(e.target.value)}
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
                >
                  <option value="">
                    Semua Ruang ({availableRooms.length} ruang · {rows.length} peserta)
                  </option>
                  {availableRooms.map(([room, count]) => (
                    <option key={room} value={room}>
                      {room} ({count} peserta)
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-500 mt-1">
                  Jika memilih Semua Ruang, setiap ruang akan otomatis dimulai pada halaman baru dalam 1 file PDF.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setAttModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handlePrintAttendancePdf}
                className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" /> Unduh PDF
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal Cetak Berita Acara Pelaksanaan Ujian (BAP) PDF */}
      {bapModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Cetak Berita Acara Ujian (BAP) PDF</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Otomatis merangkum hadir/absen &amp; catatan pelanggaran per ruang ujian.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBapModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Ruang Ujian
                </label>
                <select
                  value={bapSelectedRoom}
                  onChange={(e) => setBapSelectedRoom(e.target.value)}
                  className="w-full min-h-[38px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs bg-white"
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
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Catatan Tambahan Pengawas (Opsional)
                </label>
                <textarea
                  rows={3}
                  value={bapNote}
                  onChange={(e) => setBapNote(e.target.value)}
                  placeholder="Misal: Koneksi Wi-Fi sempat melambat 3 menit di awal sesi, ujian dilanjutkan normal."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setBapModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handlePrintBapPdf}
                className="px-4 py-2 rounded-xl bg-indigo-700 hover:bg-indigo-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <FileText className="w-3.5 h-3.5" /> Unduh BAP PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
