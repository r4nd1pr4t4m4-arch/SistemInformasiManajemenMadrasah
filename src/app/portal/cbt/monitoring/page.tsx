'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import Link from 'next/link';
import { useToast } from '@/components/providers/toast-provider';
import * as XLSX from 'xlsx';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Bell,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  History,
  LayoutGrid,
  List,
  Loader2,
  LogIn,
  LogOut,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Square,
  Unlock,
} from 'lucide-react';
import {
  generateCbtRoomAttendancePdf,
  type AttendancePdfMode,
} from '@/lib/cbt/exam-attendance-pdf';
import { generateCbtRoomBapPdf } from '@/lib/cbt/exam-bap-pdf';
import { groupExamsBySchedule } from '@/lib/cbt/exam-grouping';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { paginateItems } from '@/lib/cbt/bank-soal-helpers';
import {
  canBroadcastToAllExams,
  canExecuteMonitoringActions,
  computeAvailableRooms,
  computeMonitorCounts,
  filterMonitorRows,
  groupRowsIntoSeatMap,
  pruneSelectedMonitorIds,
  validateBroadcastPayload,
  type MonitorClientAppFilter,
  type MonitorExamMeta,
  type MonitorExamOption,
  type MonitorInstitutionMeta,
  type MonitorRow,
  type MonitorStatusFilter,
  type PendingConfirmAction,
} from '@/lib/cbt/monitoring-helpers';
import {
  AttendancePdfModal,
  BapPdfModal,
  BroadcastNotifModal,
  ConfirmMonitoringActionModal,
  MonitoringLogDrawer,
} from '@/components/portal/cbt/monitoring-modals';
import {
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';

const QUICK_MESSAGES = [
  'Waktu ujian tersisa 10 menit lagi. Periksa kembali jawaban Anda.',
  'Waktu ujian tersisa 5 menit lagi. Segera klik tombol Selesai.',
  'Dilarang berpindah tab atau membuka aplikasi lain selama ujian berlangsung.',
  'Jika mengalami kendala jaringan, jangan panik — jawaban Anda tersimpan otomatis.',
  'Pastikan seluruh soal esai telah diisi sebelum mengumpulkan.',
];

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

function renderClientAppBadge(row: Pick<MonitorRow, 'client_app_name' | 'client_app_version'>) {
  if (!row.client_app_name) return null;
  if (row.client_app_name === 'UjianGuard') {
    return (
      <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold">
        UjianGuard{row.client_app_version ? ` v${row.client_app_version}` : ''}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-bold">
      Browser
    </span>
  );
}

function getStatusBadgeClass(status: MonitorRow['monitor_status']): string {
  switch (status) {
    case 'CURANG':
      return 'bg-rose-50 text-rose-700 border border-rose-200';
    case 'MENGERJAKAN':
      return 'bg-amber-50 text-amber-800 border border-amber-200';
    case 'SELESAI':
      return 'bg-emerald-50 text-emerald-700 border border-emerald-200';
    case 'LOGIN':
      return 'bg-sky-50 text-sky-700 border border-sky-200';
    default:
      return 'bg-slate-100 text-slate-600 border border-slate-200';
  }
}

export default function CbtLiveMonitoringPage() {
  const { user, loading: sessionLoading, hasPermission } = usePortalSession();
  const canViewMonitoring = hasPermission(PERMISSIONS.CBT_MONITOR_VIEW);
  const canAct = user ? canExecuteMonitoringActions(user.roles) : false;
  const canBroadcastAll = user
    ? canBroadcastToAllExams(user.roles, user.teacherAssignments?.isExamCommittee)
    : false;

  const [authState, setAuthState] = useState<'OK' | 'UNAUTHENTICATED' | 'FORBIDDEN'>('OK');
  const [exams, setExams] = useState<MonitorExamOption[]>([]);
  const [selectedExamId, setSelectedExamId] = useState('');
  const [examPin, setExamPin] = useState<string | null>(null);
  const [rows, setRows] = useState<MonitorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [liveMode, setLiveMode] = useState(true);
  const [statusTab, setStatusTab] = useState<MonitorStatusFilter>('ALL');
  const [appFilter, setAppFilter] = useState<MonitorClientAppFilter>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const globalToast = useToast();
  const setToast = useCallback(
    (next: { type: 'ok' | 'err'; text: string } | null) => {
      if (!next) return;
      if (next.type === 'err') {
        globalToast.error(next.text);
      } else {
        globalToast.success(next.text);
      }
    },
    [globalToast]
  );

  // Modals & Drawer
  const [logPanelStudentId, setLogPanelStudentId] = useState<string | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifScope, setNotifScope] = useState<'EXAM' | 'STUDENTS' | 'ALL'>('EXAM');
  const [notifMsg, setNotifMsg] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingConfirmAction | null>(null);

  // Metadata & PDF Modals
  const [examMeta, setExamMeta] = useState<MonitorExamMeta | null>(null);
  const [institution, setInstitution] = useState<MonitorInstitutionMeta | null>(null);
  const [activeYearName, setActiveYearName] = useState<string | null>(null);
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [attMode, setAttMode] = useState<AttendancePdfMode>('LIVE_RECAP');
  const [attSelectedRoom, setAttSelectedRoom] = useState('');
  const [bapModalOpen, setBapModalOpen] = useState(false);
  const [bapSelectedRoom, setBapSelectedRoom] = useState('');
  const [bapNote, setBapNote] = useState('');
  const [viewMode, setViewMode] = useState<'TABLE' | 'SEATMAP'>('TABLE');

  const consumedUrlExamIdRef = useRef(false);
  const submittingRef = useRef(false);
  const examsAbortRef = useRef<AbortController | null>(null);
  const monitorAbortRef = useRef<AbortController | null>(null);
  const examsReqIdRef = useRef(0);
  const monitorReqIdRef = useRef(0);

  const handleApiAuthError = useCallback(
    (status: number): boolean => {
      if (status === 401) {
        clearPortalSessionCache();
        setAuthState('UNAUTHENTICATED');
        setExams([]);
        setRows([]);
        setSelectedIds(new Set());
        setLogPanelStudentId(null);
        setNotifOpen(false);
        setAttModalOpen(false);
        setBapModalOpen(false);
        setPendingAction(null);
        return true;
      }
      if (status === 403) {
        setAuthState('FORBIDDEN');
        setExams([]);
        setRows([]);
        setSelectedIds(new Set());
        setLogPanelStudentId(null);
        setNotifOpen(false);
        setAttModalOpen(false);
        setBapModalOpen(false);
        setPendingAction(null);
        return true;
      }
      return false;
    },
    [setLogPanelStudentId, setNotifOpen, setAttModalOpen, setBapModalOpen, setPendingAction]
  );

  const loadExamsList = useCallback(async () => {
    if (!canViewMonitoring) return;
    examsAbortRef.current?.abort();
    const controller = new AbortController();
    examsAbortRef.current = controller;
    const reqId = ++examsReqIdRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/cbt/monitoring?include_exams=1', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (handleApiAuthError(res.status)) return;
      const json = (await res.json().catch(() => ({}))) as {
        exams?: MonitorExamOption[];
        configured?: boolean;
        message?: string;
        error?: string;
      };
      if (reqId !== examsReqIdRef.current) return;

      if (!res.ok) {
        setLoadError(json.error || json.message || 'Gagal memuat daftar jadwal ujian.');
        return;
      }
      if (json.configured === false) {
        setLoadError(json.message || 'DB-3 CBT belum dikonfigurasi.');
      }

      const list = json.exams || [];
      setExams(list);
      const fromUrl = !consumedUrlExamIdRef.current
        ? new URLSearchParams(window.location.search).get('exam_id')
        : null;
      consumedUrlExamIdRef.current = true;

      setSelectedExamId((prev) => {
        if (fromUrl && list.some((e) => e.id === fromUrl)) return fromUrl;
        if (prev && list.some((e) => e.id === prev)) return prev;
        return list[0]?.id || '';
      });
      if (list.length === 0) {
        setLoading(false);
      }
    } catch (err) {
      if (isAbortError(err)) return;
      if (reqId === examsReqIdRef.current) {
        setLoadError('Koneksi jaringan bermasalah saat memuat daftar ujian CBT.');
        setLoading(false);
      }
    }
  }, [canViewMonitoring, handleApiAuthError]);

  const loadMonitor = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!canViewMonitoring || !selectedExamId) return;
      const isSilent = Boolean(options?.silent);
      monitorAbortRef.current?.abort();
      const controller = new AbortController();
      monitorAbortRef.current = controller;
      const reqId = ++monitorReqIdRef.current;

      if (isSilent) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setLoadError(null);
      }

      try {
        const res = await fetch(
          `/api/cbt/monitoring?exam_id=${encodeURIComponent(selectedExamId)}`,
          {
            cache: 'no-store',
            signal: controller.signal,
          }
        );
        if (handleApiAuthError(res.status)) return;
        const json = (await res.json().catch(() => ({}))) as {
          exam?: {
            title?: string | null;
            exam_pin?: string | null;
            subject_name?: string | null;
            exam_period_name?: string | null;
          } | null;
          institution?: MonitorInstitutionMeta | null;
          activeYear?: { id: string; name: string; semester?: string | null } | null;
          rows?: MonitorRow[];
          error?: string;
          message?: string;
        };
        if (reqId !== monitorReqIdRef.current) return;

        if (!res.ok) {
          if (!isSilent) {
            setLoadError(json.error || json.message || 'Gagal memuat data live monitoring.');
            setRows([]);
          }
          return;
        }

        const nextRows = json.rows || [];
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
            ? `${json.activeYear.name}${
                json.activeYear.semester ? ` (${json.activeYear.semester})` : ''
              }`
            : null
        );
        setRows(nextRows);
        setSelectedIds((prev) => pruneSelectedMonitorIds(prev, nextRows));
        setLoadError(null);
        setLastUpdatedAt(
          new Intl.DateTimeFormat('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZone: 'Asia/Jakarta',
          }).format(new Date())
        );
      } catch (err) {
        if (isAbortError(err)) return;
        if (!isSilent && reqId === monitorReqIdRef.current) {
          setLoadError('Koneksi jaringan bermasalah saat memuat live monitoring.');
        }
      } finally {
        if (reqId === monitorReqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [canViewMonitoring, selectedExamId, handleApiAuthError]
  );

  useEffect(() => {
    return () => {
      examsAbortRef.current?.abort();
      monitorAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (sessionLoading || !user || !canViewMonitoring) return;
    const id = window.setTimeout(() => {
      void loadExamsList();
    }, 0);
    return () => window.clearTimeout(id);
  }, [sessionLoading, user, canViewMonitoring, loadExamsList]);

  useEffect(() => {
    if (!selectedExamId || !canViewMonitoring) return;
    const id = window.setTimeout(() => {
      void loadMonitor({ silent: false });
    }, 0);
    return () => window.clearTimeout(id);
  }, [selectedExamId, canViewMonitoring, loadMonitor]);

  // Live auto-refresh setiap 15 detik (hanya saat tab aktif)
  useEffect(() => {
    if (!liveMode || !selectedExamId || !canViewMonitoring) return;
    const intervalId = window.setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void loadMonitor({ silent: true });
      }
    }, 15000);
    const handleVisibility = () => {
      if (!document.hidden) {
        void loadMonitor({ silent: true });
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [liveMode, selectedExamId, canViewMonitoring, loadMonitor]);

  function handleSelectExam(nextId: string) {
    setSelectedExamId(nextId);
    setStatusTab('ALL');
    setSearch('');
    setPage(1);
    setSelectedIds(new Set());
    setLogPanelStudentId(null);
    setPendingAction(null);
    setBapNote('');
    setLoadError(null);
  }

  const filtered = useMemo(
    () => filterMonitorRows(rows, statusTab, search, appFilter),
    [rows, statusTab, search, appFilter]
  );

  const counts = useMemo(() => computeMonitorCounts(rows), [rows]);

  const availableRooms = useMemo(() => computeAvailableRooms(rows), [rows]);

  const groupedSeatMap = useMemo(() => groupRowsIntoSeatMap(filtered), [filtered]);

  const paginatedTableRows = useMemo(
    () => paginateItems(filtered, page, pageSize),
    [filtered, page, pageSize]
  );

  const logPanelStudent = useMemo(
    () => (logPanelStudentId ? rows.find((r) => r.student_id === logPanelStudentId) ?? null : null),
    [rows, logPanelStudentId]
  );

  async function runAction(body: Record<string, unknown>): Promise<boolean> {
    if (!canAct || submittingRef.current) return false;
    submittingRef.current = true;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/cbt/monitoring', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.status === 401) {
        handleApiAuthError(401);
        return false;
      }
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Aksi monitoring gagal.' });
        return false;
      }
      setToast({ type: 'ok', text: json.message || 'Berhasil.' });
      setSelectedIds(new Set());
      await loadMonitor({ silent: true });
      return true;
    } catch {
      setToast({ type: 'err', text: 'Terjadi kesalahan jaringan saat menjalankan aksi pengawas.' });
      return false;
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function handleConfirmPendingAction() {
    if (!pendingAction || !canAct || !selectedExamId) return;
    const ok = await runAction({
      action: pendingAction.type,
      exam_id: selectedExamId,
      student_ids: pendingAction.studentIds,
    });
    if (ok) {
      setPendingAction(null);
    }
  }

  async function handleSendNotif(e: FormEvent) {
    e.preventDefault();
    if (!canAct) return;
    const selectedArr = Array.from(selectedIds);
    const errMsg = validateBroadcastPayload({
      scope: notifScope,
      examId: selectedExamId,
      studentIds: selectedArr,
      message: notifMsg,
      canBroadcastAll,
    });
    if (errMsg) {
      setToast({ type: 'err', text: errMsg });
      return;
    }

    const ok = await runAction({
      action: 'BROADCAST_NOTIF',
      exam_id: notifScope === 'ALL' ? null : selectedExamId,
      target_scope: notifScope,
      target_student_ids: notifScope === 'STUDENTS' ? selectedArr : [],
      message: notifMsg.trim(),
    });
    if (ok) {
      setNotifMsg('');
      setNotifOpen(false);
    }
  }

  function handleExportExcel() {
    if (filtered.length === 0) return;
    try {
      const ws = XLSX.utils.json_to_sheet(
        filtered.map((r, i) => ({
          No: i + 1,
          Nama: r.full_name,
          Kelas: r.classroom_name,
          Ruang: r.exam_room_name
            ? `${r.exam_room_name}${r.seat_number ? ` (${r.seat_number})` : ''}`
            : '-',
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
    } catch {
      setToast({ type: 'err', text: 'Gagal mengekspor data monitoring ke Excel.' });
    }
  }

  function handlePrintAttendancePdf() {
    if (rows.length === 0) return;
    try {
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
          text: `PDF ${
            attMode === 'LIVE_RECAP' ? 'Rekap Kehadiran Live CBT' : 'Daftar Hadir TTD Fisik'
          } untuk ${count} ruang ujian berhasil diunduh.`,
        });
        setAttModalOpen(false);
      } else {
        setToast({ type: 'err', text: 'Tidak ada data ruang yang cocok untuk dicetak.' });
      }
    } catch {
      setToast({ type: 'err', text: 'Gagal membuat file PDF Absensi Ruang.' });
    }
  }

  function handlePrintBapPdf() {
    if (rows.length === 0) return;
    try {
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
      } else {
        setToast({ type: 'err', text: 'Tidak ada data ruang yang cocok untuk dicetak.' });
      }
    } catch {
      setToast({ type: 'err', text: 'Gagal membuat file PDF Berita Acara Ujian.' });
    }
  }

  const allFilteredSelected =
    filtered.length > 0 && filtered.every((r) => selectedIds.has(r.student_id));

  function toggleSelectAllFiltered() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const r of filtered) next.delete(r.student_id);
      } else {
        for (const r of filtered) next.add(r.student_id);
      }
      return next;
    });
  }

  if (sessionLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-20 rounded-2xl bg-white border border-slate-200 animate-pulse" />
        <div className="h-72 rounded-2xl bg-white border border-slate-200 animate-pulse" />
      </div>
    );
  }

  if (authState === 'UNAUTHENTICATED' || !user) {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white rounded-2xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-base font-bold text-slate-900">Sesi Login Diperlukan</h1>
          <p className="text-xs text-slate-600">
            Sesi akun Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali untuk
            memantau pelaksanaan ujian CBT.
          </p>
        </div>
        <Link
          href="/login?next=/portal/cbt/monitoring"
          className="min-h-[40px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold"
        >
          <LogIn className="w-4 h-4" />
          Masuk ke Portal
        </Link>
      </div>
    );
  }

  if (authState === 'FORBIDDEN' || !canViewMonitoring) {
    return (
      <PermissionDeniedState
        title="Akses Live Monitoring Dibatasi"
        description="Hanya Admin, Kepala Lembaga, Waka Kurikulum, Tata Usaha, Pengawas, Guru, atau Wali Kelas yang memiliki akses memantau pelaksanaan CBT."
        currentRoles={user.roles}
        backHref="/portal/cbt"
        backLabel="Kembali ke Dashboard CBT"
      />
    );
  }

  return (
    <div className="space-y-5 max-w-full overflow-x-hidden">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-10 h-10 rounded-2xl bg-amber-50 border border-amber-100 text-amber-700 flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
                Live Monitoring &amp; Pengawasan Ujian
              </h1>
              {!canAct && (
                <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-bold">
                  Mode Pantau (Read-Only)
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Pantau progres peserta real-time, kirim pesan siaran, buka kunci pelanggaran (maks
              3x), atau reset ujian.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/portal/cbt"
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-600"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            CBT
          </Link>
          <button
            type="button"
            onClick={() => setLiveMode((v) => !v)}
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
              liveMode
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                liveMode ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
              }`}
            />
            Live Mode {liveMode ? 'ON' : 'OFF'}
          </button>
          {canAct && (
            <button
              type="button"
              disabled={!selectedExamId}
              onClick={() => {
                setNotifScope(selectedIds.size > 0 ? 'STUDENTS' : 'EXAM');
                setNotifOpen(true);
              }}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold disabled:opacity-40"
            >
              <Bell className="w-3.5 h-3.5" /> Kirim Pesan
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setAttSelectedRoom('');
              setAttModalOpen(true);
            }}
            disabled={rows.length === 0}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold disabled:opacity-40"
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
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-indigo-800 text-xs font-semibold disabled:opacity-40"
          >
            <FileText className="w-3.5 h-3.5" /> Berita Acara PDF
          </button>
          <button
            type="button"
            onClick={handleExportExcel}
            disabled={filtered.length === 0}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-40"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export
          </button>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              void (selectedExamId ? loadMonitor({ silent: false }) : loadExamsList())
            }
            className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white font-semibold shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Muat Ulang
          </button>
        </div>
      )}

      {/* Exam Selector & Active PIN */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex-1 max-w-xl min-w-0">
          <label
            htmlFor="cbt-monitor-exam-select"
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Pilih Jadwal Ujian / Kuis
          </label>
          <select
            id="cbt-monitor-exam-select"
            value={selectedExamId}
            onChange={(e) => handleSelectExam(e.target.value)}
            className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-semibold bg-white"
          >
            {exams.length === 0 && <option value="">Belum ada jadwal ujian</option>}
            {groupExamsBySchedule(exams).map((grp) => (
              <optgroup key={grp.groupLabel} label={grp.groupLabel}>
                {grp.items.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.title} ({ex.subject_name || 'Mapel'})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {examPin && (
            <div className="min-h-[38px] inline-flex items-center px-3.5 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
              PIN Sesi:{' '}
              <strong className="font-mono text-sm tracking-widest ml-1">{examPin}</strong>
            </div>
          )}
          {lastUpdatedAt && (
            <span className="text-[11px] text-slate-500 px-2">
              Update: {lastUpdatedAt} WIB
            </span>
          )}
          <button
            type="button"
            disabled={!selectedExamId || loading || refreshing}
            onClick={() => void loadMonitor({ silent: true })}
            aria-label="Muat ulang data monitoring"
            className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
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
            onClick={() => {
              setStatusTab(t.id);
              setPage(1);
            }}
            className={`min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition ${
              statusTab === t.id
                ? 'bg-emerald-700 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span>{t.label}</span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                statusTab === t.id ? 'bg-white/20' : 'bg-slate-100'
              }`}
            >
              {t.count}
            </span>
          </button>
        ))}
      </div>

      {/* Search + Bulk Actions + Table / Seatmap */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
            <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari nama, kelas, ruang, NIS, atau username..."
                className="w-full min-h-[38px] rounded-xl border border-slate-300 pl-9 pr-3 py-1 text-xs"
              />
            </div>
            {/* Filter cepat perangkat (Semua / UjianGuard / Browser) */}
            <div className="inline-flex max-w-full overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs shrink-0">
              {(
                [
                  { id: 'ALL', label: 'Semua' },
                  { id: 'UJIANGUARD', label: 'UjianGuard' },
                  { id: 'BROWSER', label: 'Browser' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setAppFilter(opt.id);
                    setPage(1);
                  }}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg font-semibold transition ${
                    appFilter === opt.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {/* Toggle Tampilan Tabel vs Denah Kursi Ruang */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('TABLE')}
                className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition ${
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
                className={`min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold transition ${
                  viewMode === 'SEATMAP'
                    ? 'bg-white text-emerald-800 shadow-2xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Denah Ruang
              </button>
            </div>
          </div>

          {canAct && selectedIds.size > 0 && (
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
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 font-semibold inline-flex items-center gap-1 disabled:opacity-40"
              >
                <Unlock className="w-3.5 h-3.5" /> Unlock ({selectedIds.size})
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  setPendingAction({
                    type: 'RESET_ATTEMPT',
                    studentIds: Array.from(selectedIds),
                    label: `${selectedIds.size} peserta terpilih`,
                  })
                }
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-800 font-semibold inline-flex items-center gap-1 disabled:opacity-40"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Reset Ujian ({selectedIds.size})
              </button>
            </div>
          )}
        </div>

        {loading ? (
          <div className="py-14 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
          </div>
        ) : rows.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
            Belum ada peserta terdaftar pada jadwal ujian ini.
          </div>
        ) : filtered.length === 0 ? (
          <NoSearchResultState
            compact
            query={search.trim() || undefined}
            title="Peserta Tidak Ditemukan"
            description="Tidak ada peserta ujian yang cocok dengan filter status atau pencarian saat ini."
            onReset={() => {
              setSearch('');
              setStatusTab('ALL');
              setPage(1);
            }}
          />
        ) : viewMode === 'SEATMAP' ? (
          <div className="space-y-5">
            {groupedSeatMap.map(({ room, students: roomStudents }) => (
              <div
                key={room}
                className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2">
                  <h3 className="text-xs font-extrabold text-slate-900">
                    {room}{' '}
                    <span className="font-normal text-slate-500">
                      ({roomStudents.length} peserta)
                    </span>
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold text-slate-500">
                    <span className="text-emerald-700">
                      Selesai: {roomStudents.filter((x) => x.monitor_status === 'SELESAI').length}
                    </span>
                    <span className="text-amber-700">
                      Mengerjakan:{' '}
                      {roomStudents.filter((x) => x.monitor_status === 'MENGERJAKAN').length}
                    </span>
                    <span className="text-rose-700">
                      Curang: {roomStudents.filter((x) => x.monitor_status === 'CURANG').length}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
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
                          {r.client_app_name && (
                            <div className="pt-0.5">{renderClientAppBadge(r)}</div>
                          )}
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
                          <div className="flex items-center justify-end gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setLogPanelStudentId(r.student_id)}
                              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-600"
                              title="Riwayat Log"
                              aria-label={`Riwayat log ${r.full_name}`}
                            >
                              <History className="w-3.5 h-3.5" />
                            </button>
                            {canAct &&
                              r.monitor_status === 'CURANG' &&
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
                                  className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center p-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40"
                                  title={`Unlock / Buka Kunci (${r.unlock_count ?? 0}/3)`}
                                  aria-label={`Unlock ujian ${r.full_name}`}
                                >
                                  <Unlock className="w-3.5 h-3.5" />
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
        ) : (
          <>
            {canAct && filtered.length > 0 && (
              <div className="md:hidden flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <label className="inline-flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleSelectAllFiltered}
                  />
                  <span>Pilih Semua ({filtered.length})</span>
                </label>
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="text-[11px] font-bold text-slate-500 hover:text-slate-800"
                  >
                    Batal ({selectedIds.size})
                  </button>
                )}
              </div>
            )}

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-600 font-semibold border-b border-slate-200">
                  <tr>
                    {canAct && (
                      <th className="px-3 py-2.5 w-9">
                        <input
                          type="checkbox"
                          aria-label="Pilih semua peserta terfilter"
                          checked={allFilteredSelected}
                          onChange={toggleSelectAllFiltered}
                        />
                      </th>
                    )}
                    <th className="px-3 py-2.5">Peserta &amp; Kelas</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-3 py-2.5">Progres</th>
                    <th className="px-3 py-2.5">Pelanggaran</th>
                    <th className="px-3 py-2.5 text-right">
                      {canAct ? 'Aksi Pengawas' : 'Riwayat'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedTableRows.items.map((r) => (
                    <tr key={r.student_id} className="hover:bg-slate-50/70">
                      {canAct && (
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            aria-label={`Pilih ${r.full_name}`}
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
                      )}
                      <td className="px-3 py-2.5">
                        <div className="font-bold text-slate-900">{r.full_name}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.classroom_name} {r.username ? `· ${r.username}` : ''}
                          {r.exam_room_name
                            ? ` · ${r.exam_room_name}${r.seat_number ? ` #${r.seat_number}` : ''}`
                            : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${getStatusBadgeClass(
                              r.monitor_status
                            )}`}
                          >
                            {r.monitor_status}
                          </span>
                          {renderClientAppBadge(r)}
                          {r.monitor_status === 'MENGERJAKAN' && r.unlocked_at && !r.resumed_at && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-bold">
                              Jeda Pasca-Unlock
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-700">
                        {r.answered_count}/{r.total_questions}
                      </td>
                      <td className="px-3 py-2.5">
                        {r.violation_count > 0 ? (
                          <button
                            type="button"
                            onClick={() => setLogPanelStudentId(r.student_id)}
                            className="min-h-[28px] inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-50 text-rose-700 font-bold text-[11px] hover:bg-rose-100"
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
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setLogPanelStudentId(r.student_id)}
                            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-600"
                            title="Riwayat Log"
                            aria-label={`Riwayat log ${r.full_name}`}
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                          {canAct &&
                            r.monitor_status === 'CURANG' &&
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
                                className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-lg border border-emerald-200 hover:bg-emerald-50 text-emerald-700 disabled:opacity-40"
                                title={`Unlock / Buka Kunci (${r.unlock_count ?? 0}/3)`}
                                aria-label={`Unlock ujian ${r.full_name}`}
                              >
                                <Unlock className="w-3.5 h-3.5" />
                              </button>
                            )}
                          {canAct && r.monitor_status === 'MENGERJAKAN' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setPendingAction({
                                  type: 'FORCE_SUBMIT',
                                  studentIds: [r.student_id],
                                  label: r.full_name,
                                })
                              }
                              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-lg border border-amber-200 hover:bg-amber-50 text-amber-700 disabled:opacity-40"
                              title="Paksa Selesai"
                              aria-label={`Paksa selesai ujian ${r.full_name}`}
                            >
                              <Square className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canAct && r.is_logged_in && (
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
                              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 disabled:opacity-40"
                              title="Reset Login Perangkat"
                              aria-label={`Reset login ${r.full_name}`}
                            >
                              <LogOut className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canAct && r.attempt_id && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setPendingAction({
                                  type: 'RESET_ATTEMPT',
                                  studentIds: [r.student_id],
                                  label: r.full_name,
                                })
                              }
                              className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center p-1.5 rounded-lg border border-rose-200 hover:bg-rose-50 text-rose-700 disabled:opacity-40"
                              title="Reset Ujian"
                              aria-label={`Reset ujian ${r.full_name}`}
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden space-y-2.5">
              {paginatedTableRows.items.map((r) => (
                <div
                  key={r.student_id}
                  className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {canAct && (
                        <input
                          type="checkbox"
                          aria-label={`Pilih ${r.full_name}`}
                          checked={selectedIds.has(r.student_id)}
                          onChange={() =>
                            setSelectedIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(r.student_id)) next.delete(r.student_id);
                              else next.add(r.student_id);
                              return next;
                            })
                          }
                          className="mt-1 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 break-words">
                          {r.full_name}
                        </p>
                        <p className="text-[11px] text-slate-500 break-words">
                          {r.classroom_name} {r.username ? `· ${r.username}` : ''}
                          {r.exam_room_name
                            ? ` · ${r.exam_room_name}${r.seat_number ? ` #${r.seat_number}` : ''}`
                            : ''}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${getStatusBadgeClass(
                        r.monitor_status
                      )}`}
                    >
                      {r.monitor_status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                    <span className="font-mono font-semibold">
                      Progres: {r.answered_count}/{r.total_questions}
                    </span>
                    {renderClientAppBadge(r)}
                    {r.violation_count > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 font-bold">
                        Pelanggaran: {r.violation_count}x
                      </span>
                    )}
                    {(r.unlock_count ?? 0) > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-bold">
                        Unlock {r.unlock_count}/3
                      </span>
                    )}
                    {r.attempt_status === 'DISQUALIFIED' && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold">
                        Diskualifikasi
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1 border-t border-slate-200/70">
                    <button
                      type="button"
                      onClick={() => setLogPanelStudentId(r.student_id)}
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <History className="w-3.5 h-3.5" /> Log
                    </button>
                    {canAct &&
                      r.monitor_status === 'CURANG' &&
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
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                        >
                          <Unlock className="w-3.5 h-3.5" /> Unlock
                        </button>
                      )}
                    {canAct && r.monitor_status === 'MENGERJAKAN' && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setPendingAction({
                            type: 'FORCE_SUBMIT',
                            studentIds: [r.student_id],
                            label: r.full_name,
                          })
                        }
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                      >
                        <Square className="w-3.5 h-3.5" /> Selesai
                      </button>
                    )}
                    {canAct && r.is_logged_in && (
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
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                      >
                        <LogOut className="w-3.5 h-3.5" /> Reset Login
                      </button>
                    )}
                    {canAct && r.attempt_id && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setPendingAction({
                            type: 'RESET_ATTEMPT',
                            studentIds: [r.student_id],
                            label: r.full_name,
                          })
                        }
                        className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 text-rose-700 text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Reset Ujian
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination */}
            {paginatedTableRows.totalItems > pageSize && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                <span>
                  Menampilkan {paginatedTableRows.startIndex + 1}–{paginatedTableRows.endIndex}{' '}
                  dari {paginatedTableRows.totalItems} peserta
                </span>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Jumlah peserta per halaman"
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value) || 15);
                      setPage(1);
                    }}
                    className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-2 text-xs"
                  >
                    <option value={15}>15 / hal</option>
                    <option value={30}>30 / hal</option>
                    <option value={50}>50 / hal</option>
                  </select>
                  <button
                    type="button"
                    disabled={paginatedTableRows.currentPage <= 1}
                    onClick={() => setPage(Math.max(1, paginatedTableRows.currentPage - 1))}
                    aria-label="Halaman peserta sebelumnya"
                    className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="font-semibold">
                    {paginatedTableRows.currentPage}/{paginatedTableRows.totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={paginatedTableRows.currentPage >= paginatedTableRows.totalPages}
                    onClick={() =>
                      setPage(
                        Math.min(paginatedTableRows.totalPages, paginatedTableRows.currentPage + 1)
                      )
                    }
                    aria-label="Halaman peserta berikutnya"
                    className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg border border-slate-300 disabled:opacity-40"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Modals & Drawer */}
      <MonitoringLogDrawer
        student={logPanelStudent}
        onClose={() => setLogPanelStudentId(null)}
      />

      <BroadcastNotifModal
        open={notifOpen}
        busy={busy}
        selectedCount={selectedIds.size}
        canBroadcastAll={canBroadcastAll}
        scope={notifScope}
        onChangeScope={setNotifScope}
        message={notifMsg}
        onChangeMessage={setNotifMsg}
        quickMessages={QUICK_MESSAGES}
        onClose={() => setNotifOpen(false)}
        onSubmit={handleSendNotif}
      />

      <AttendancePdfModal
        open={attModalOpen}
        mode={attMode}
        onChangeMode={setAttMode}
        selectedRoom={attSelectedRoom}
        onChangeSelectedRoom={setAttSelectedRoom}
        availableRooms={availableRooms}
        totalRows={rows.length}
        onClose={() => setAttModalOpen(false)}
        onDownload={handlePrintAttendancePdf}
      />

      <BapPdfModal
        open={bapModalOpen}
        selectedRoom={bapSelectedRoom}
        onChangeSelectedRoom={setBapSelectedRoom}
        note={bapNote}
        onChangeNote={setBapNote}
        availableRooms={availableRooms}
        onClose={() => setBapModalOpen(false)}
        onDownload={handlePrintBapPdf}
      />

      <ConfirmMonitoringActionModal
        pendingAction={pendingAction}
        busy={busy}
        onConfirm={() => void handleConfirmPendingAction()}
        onClose={() => setPendingAction(null)}
      />
    </div>
  );
}
