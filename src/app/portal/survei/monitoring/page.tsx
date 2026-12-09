'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Award,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Copy,
  Eye,
  Loader2,
  LogIn,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  EmptyState,
  ErrorState,
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';
import type { SurveyRespondentGroup } from '@/lib/domain/survei';

interface MonitoringPeriod {
  id: string;
  academic_year_label: string;
  semester: string;
  title: string;
  status: string;
}

interface MonitoringRow {
  entityId: string;
  name: string;
  identifier: string | null;
  classroomId: string | null;
  classroomName: string;
  gtkCategory: string | null;
  status: 'TUNTAS' | 'PROGRES' | 'BELUM';
  completedItemsCount: number;
  totalRequiredItems: number | null;
  completedAt: string | null;
}

interface ClassroomSummary {
  classroomId: string;
  classroomName: string;
  total: number;
  tuntas: number;
  ratePct: number;
}

interface MonitoringResponse {
  configured: boolean;
  configError?: string;
  periods: MonitoringPeriod[];
  selectedPeriod: MonitoringPeriod | null;
  effectiveGroup?: SurveyRespondentGroup;
  effectiveClassroomId?: string;
  classrooms: Array<{ id: string; name: string; grade_level: string }>;
  rows: MonitoringRow[];
  summary: {
    total: number;
    tuntas: number;
    progres: number;
    belum: number;
    ratePct: number;
  };
  classroomSummaries: ClassroomSummary[];
  homeroomRestricted: boolean;
}

interface ToastState {
  type: 'ok' | 'err';
  text: string;
}

const GROUP_TABS: ReadonlyArray<{ value: SurveyRespondentGroup; label: string }> =
  [
    { value: 'SISWA', label: 'Siswa' },
    { value: 'GTK', label: 'GTK (Guru & Tendik)' },
    { value: 'ORANG_TUA', label: 'Orang Tua / Wali' },
  ];

const GROUP_LABELS: Readonly<Record<SurveyRespondentGroup, string>> = {
  SISWA: 'Siswa',
  GTK: 'GTK (Guru & Tendik)',
  ORANG_TUA: 'Orang Tua / Wali',
};

const GTK_CATEGORY_LABEL: Readonly<Record<string, string>> = {
  GURU: 'Guru',
  TENDIK: 'Tendik',
  KEPALA_LEMBAGA: 'Kepala Lembaga',
};

const PAGE_SIZE = 25;

const INPUT_CLASS =
  'w-full max-w-full min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600 disabled:bg-slate-50 disabled:text-slate-400 sm:text-sm';

function formatCompletedAt(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatClassroomLabel(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed || trimmed === '-') return '-';
  if (/^kelas\b/i.test(trimmed)) return trimmed;
  return `Kelas ${trimmed}`;
}

function formatProgressText(row: MonitoringRow): string {
  if (row.totalRequiredItems && row.totalRequiredItems > 0) {
    return `${row.completedItemsCount} / ${row.totalRequiredItems} bagian`;
  }
  if (row.status === 'BELUM' && row.completedItemsCount === 0) {
    return 'Belum memulai';
  }
  return `${row.completedItemsCount} bagian`;
}

function computeRowProgressPct(row: MonitoringRow): number {
  if (row.status === 'TUNTAS') return 100;
  if (!row.totalRequiredItems || row.totalRequiredItems <= 0) {
    return 0;
  }
  return Math.min(
    100,
    Math.max(
      0,
      Math.round((row.completedItemsCount / row.totalRequiredItems) * 100)
    )
  );
}

function buildReminderMessage(params: {
  row: MonitoringRow;
  group: SurveyRespondentGroup;
  periodTitle: string;
}): string {
  const { row, group, periodTitle } = params;
  const periodLabel = periodTitle || 'Survei Evaluasi Akhir Semester';
  const progressInfo =
    row.totalRequiredItems && row.totalRequiredItems > 0
      ? ` (progres saat ini: ${row.completedItemsCount}/${row.totalRequiredItems} bagian)`
      : '';

  if (group === 'ORANG_TUA') {
    return `Assalamu'alaikum / Salam sejahtera Bapak/Ibu ${row.name}, mohon berkenan menuntaskan pengisian ${periodLabel}${progressInfo} melalui tautan resmi atau Portal Orang Tua agar akses nilai/rapor putra-putri dapat berjalan lancar. Terima kasih.`;
  }
  if (group === 'GTK') {
    return `Yth. Bapak/Ibu ${row.name}, mohon berkenan menuntaskan pengisian ${periodLabel}${progressInfo} melalui menu Survei Evaluasi pada Portal SiM-M. Terima kasih.`;
  }
  return `Halo ${row.name}, jangan lupa menuntaskan pengisian ${periodLabel}${progressInfo} melalui menu Survei Evaluasi pada Portal Siswa SiM-M agar status menjadi TUNTAS. Terima kasih.`;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Lanjut ke fallback textarea (non-HTTPS / LAN IP)
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function StatusBadge({ status }: { status: MonitoringRow['status'] }) {
  if (status === 'TUNTAS') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
        TUNTAS
      </span>
    );
  }
  if (status === 'PROGRES') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800">
        <Clock className="h-3.5 w-3.5 shrink-0" />
        PROGRES
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-bold text-rose-700">
      <XCircle className="h-3.5 w-3.5 shrink-0" />
      BELUM
    </span>
  );
}

export default function MonitoringSurveiPage() {
  const {
    user,
    roles,
    loading: sessionLoading,
    hasPermission,
  } = usePortalSession();
  const canMonitor = hasPermission(PERMISSIONS.SURVEI_MONITOR_PARTICIPATION);
  const hasFullScope = hasPermission(PERMISSIONS.SURVEI_MONITOR_FULL_SCOPE);
  const canManage = hasPermission(PERMISSIONS.SURVEI_MANAGE);
  const canViewReports = hasPermission(PERMISSIONS.SURVEI_REPORT_VIEW);

  const [authStatus, setAuthStatus] = useState<
    'ok' | 'unauthenticated' | 'forbidden'
  >('ok');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<MonitoringResponse | null>(null);

  const [periodId, setPeriodId] = useState('');
  const [group, setGroup] = useState<SurveyRespondentGroup>('SISWA');
  const [classroomId, setClassroomId] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'ALL' | 'TUNTAS' | 'PROGRES' | 'BELUM'
  >('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [detailRow, setDetailRow] = useState<MonitoringRow | null>(null);
  const [copiedReminder, setCopiedReminder] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backdropMouseDownRef = useRef(false);
  const detailModalRef = useRef<HTMLDivElement | null>(null);

  useFocusTrap(detailModalRef, Boolean(detailRow));

  const isHomeroomRestricted = Boolean(
    data?.homeroomRestricted || !hasFullScope
  );
  const effectiveRequestGroup: SurveyRespondentGroup =
    isHomeroomRestricted && group === 'GTK' ? 'SISWA' : group;

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  const closeDetailModal = useCallback(() => {
    setDetailRow(null);
    setCopiedReminder(false);
  }, []);

  const loadMonitoring = useCallback(
    async (mode: 'initial' | 'refresh' = 'refresh') => {
      if (!user || !canMonitor) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestIdRef.current;

      if (mode === 'refresh') setRefreshing(true);

      try {
        const params = new URLSearchParams();
        if (periodId) params.set('periodId', periodId);
        params.set('group', effectiveRequestGroup);
        if (classroomId && effectiveRequestGroup !== 'GTK') {
          params.set('classroomId', classroomId);
        }

        const res = await fetch(
          `/api/survei/monitoring?${params.toString()}`,
          {
            cache: 'no-store',
            signal: controller.signal,
          }
        );
        const json = (await res.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;

        if (reqId !== requestIdRef.current || controller.signal.aborted) return;

        if (res.status === 401) {
          clearPortalSessionCache();
          closeDetailModal();
          setAuthStatus('unauthenticated');
          return;
        }

        if (res.status === 403) {
          clearPortalSessionCache();
          closeDetailModal();
          setAuthStatus('forbidden');
          return;
        }

        if (!res.ok) {
          throw new Error(
            typeof json?.error === 'string'
              ? json.error
              : 'Gagal memuat monitoring survei.'
          );
        }

        const parsed = json as unknown as MonitoringResponse;
        hasLoadedOnceRef.current = true;
        setAuthStatus('ok');
        setData(parsed);

        if (parsed.effectiveGroup && parsed.effectiveGroup !== group) {
          setGroup(parsed.effectiveGroup);
        }

        if (
          typeof parsed.effectiveClassroomId === 'string' &&
          parsed.effectiveClassroomId !== classroomId &&
          classroomId !== ''
        ) {
          setClassroomId(parsed.effectiveClassroomId);
        }

        if (typeof parsed.configError === 'string') {
          setError(parsed.configError);
        } else {
          setError(null);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqId !== requestIdRef.current) return;
        setError((err as Error)?.message || 'Gagal terhubung ke server.');
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [
      user,
      canMonitor,
      periodId,
      effectiveRequestGroup,
      group,
      classroomId,
      closeDetailModal,
    ]
  );

  useEffect(() => {
    if (sessionLoading || !user || !canMonitor) {
      return;
    }
    const timer = window.setTimeout(() => {
      void loadMonitoring(hasLoadedOnceRef.current ? 'refresh' : 'initial');
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [sessionLoading, user, canMonitor, loadMonitoring]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Kunci scroll halaman (html & body) dan tangkap Escape saat modal terbuka
  const hasOpenModal = Boolean(detailRow);
  useEffect(() => {
    if (!hasOpenModal) return;

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeDetailModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      html.style.overflow =
        prevHtmlOverflow === 'hidden' ? '' : prevHtmlOverflow;
      body.style.overflow =
        prevBodyOverflow === 'hidden' ? '' : prevBodyOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hasOpenModal, closeDetailModal]);

  const activeGroup: SurveyRespondentGroup =
    data?.effectiveGroup ?? effectiveRequestGroup;
  const effectivePeriodId = periodId || data?.selectedPeriod?.id || '';

  const filteredRows = useMemo(() => {
    const rows = data?.rows ?? [];
    const q = search.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter !== 'ALL' && row.status !== statusFilter) return false;
      if (q) {
        const hay =
          `${row.name} ${row.identifier ?? ''} ${row.classroomName} ${row.gtkCategory ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const paginatedRows = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredRows.slice(start, start + PAGE_SIZE);
  }, [filteredRows, safePage]);

  const visibleTabs = isHomeroomRestricted
    ? GROUP_TABS.filter((t) => t.value !== 'GTK')
    : GROUP_TABS;

  const hasActiveClientFilter =
    statusFilter !== 'ALL' || search.trim().length > 0 || classroomId !== '';

  function handleResetFilters() {
    setClassroomId('');
    setStatusFilter('ALL');
    setSearch('');
    setPage(1);
  }

  function openDetailModal(row: MonitoringRow) {
    if (!user || !canMonitor || authStatus !== 'ok') return;
    setCopiedReminder(false);
    setDetailRow(row);
  }

  async function handleCopyReminder(row: MonitoringRow) {
    const text = buildReminderMessage({
      row,
      group: activeGroup,
      periodTitle: data?.selectedPeriod?.title ?? '',
    });
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedReminder(true);
      showToast('Pesan pengingat berhasil disalin ke clipboard.');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedReminder(false), 2500);
    } else {
      showToast('Gagal menyalin otomatis. Silakan salin secara manual.', 'err');
    }
  }

  // Gate 1: Verifikasi sesi
  if (sessionLoading) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
        <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-emerald-600" />
        Memverifikasi sesi dan hak akses monitoring survei...
      </div>
    );
  }

  // Gate 2: Tidak terautentikasi / 401
  if (!user || authStatus === 'unauthenticated') {
    return (
      <div
        role="alert"
        className="mx-auto max-w-xl rounded-3xl border border-amber-200 bg-white p-7 text-center shadow-sm space-y-4 sm:p-9"
      >
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-200 bg-amber-50 text-amber-600">
          <Clock className="h-6 w-6" />
        </div>
        <div className="space-y-1.5">
          <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-800">
            401 • Sesi Berakhir
          </span>
          <h1 className="text-lg font-bold text-slate-900">
            Sesi Login Tidak Aktif
          </h1>
          <p className="text-xs leading-relaxed text-slate-600 sm:text-sm">
            Anda harus masuk kembali menggunakan akun yang berwenang untuk
            memantau ketuntasan survei evaluasi 360°.
          </p>
        </div>
        <div className="pt-1">
          <Link
            href="/login?next=/portal/survei/monitoring"
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700"
          >
            <LogIn className="h-4 w-4" />
            <span>Masuk Kembali</span>
          </Link>
        </div>
      </div>
    );
  }

  // Gate 3: RBAC ditolak / 403
  if (!canMonitor || authStatus === 'forbidden') {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  return (
    <div className="min-w-0 max-w-full space-y-6 overflow-x-clip">
      {/* Toast Notification (z-[60] di atas modal & bottom nav mobile) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 right-4 z-[60] flex items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg lg:bottom-5 lg:left-auto lg:right-5 lg:max-w-md ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex min-w-0 items-start gap-2.5">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <span className="break-words">{toast.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg opacity-75 hover:bg-black/5 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-start gap-2.5 text-lg font-bold leading-tight text-slate-900 sm:items-center sm:text-xl">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <UserCheck className="h-5 w-5" />
            </span>
            <span className="break-words">
              Monitoring Ketuntasan Survei Evaluasi
            </span>
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Pantau status administratif ketuntasan pengisian Siswa, GTK, dan
            Orang Tua secara real-time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <Link
              href="/portal/survei/manajemen"
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800"
            >
              <Settings className="h-4 w-4 text-emerald-600" />
              <span>Manajemen Periode</span>
            </Link>
          )}
          {canViewReports && (
            <Link
              href="/portal/survei/laporan"
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800"
            >
              <Award className="h-4 w-4 text-emerald-600" />
              <span>Laporan Mutu</span>
            </Link>
          )}
          <button
            type="button"
            onClick={() => void loadMonitoring('refresh')}
            disabled={loading || refreshing}
            aria-busy={refreshing || undefined}
            className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading || refreshing ? 'animate-spin' : ''}`}
            />
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>

      {/* Catatan Privasi */}
      <div className="flex items-start gap-2.5 rounded-2xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
        <span className="leading-relaxed">
          <strong>Perlindungan Privasi:</strong> Halaman ini hanya menampilkan
          status administratif (<em>Tuntas / Progres / Belum</em>) untuk
          pendampingan partisipasi &amp; prasyarat rapor. Isi jawaban maupun
          status Quality Control personal tidak pernah ditampilkan di sini.
        </span>
      </div>

      {isHomeroomRestricted && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-medium text-sky-900">
          Mode Wali Kelas: daftar responden otomatis difilter khusus untuk rombel
          binaan Anda.
        </div>
      )}

      {error && data && (
        <ErrorState
          compact
          title="Perhatian Koneksi / Konfigurasi"
          message={error}
          onRetry={() => void loadMonitoring('refresh')}
          retrying={refreshing}
        />
      )}

      {/* Filter & Tab Kelompok Responden */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
        <div
          role="tablist"
          aria-label="Kelompok responden survei"
          className="flex flex-wrap items-center gap-2"
        >
          {visibleTabs.map((tab) => {
            const active = effectiveRequestGroup === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={loading}
                onClick={() => {
                  closeDetailModal();
                  setGroup(tab.value);
                  setClassroomId('');
                  setPage(1);
                }}
                className={`min-h-[40px] rounded-xl px-4 py-2 text-xs font-semibold transition sm:text-sm disabled:opacity-60 ${
                  active
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div
          className={`grid grid-cols-1 gap-3 ${
            effectiveRequestGroup === 'GTK'
              ? 'md:grid-cols-3'
              : 'md:grid-cols-2 lg:grid-cols-4'
          }`}
        >
          <div className="min-w-0">
            <label
              htmlFor="monitoring-period"
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500"
            >
              Periode Survei
            </label>
            <select
              id="monitoring-period"
              value={effectivePeriodId}
              disabled={loading || (data?.periods ?? []).length === 0}
              onChange={(e) => {
                closeDetailModal();
                setPeriodId(e.target.value);
                setClassroomId('');
                setPage(1);
              }}
              className={INPUT_CLASS}
            >
              {loading ? (
                <option value="">Memuat periode...</option>
              ) : (data?.periods ?? []).length === 0 ? (
                <option value="">Belum ada periode survei</option>
              ) : (
                (data?.periods ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title} ({p.status})
                  </option>
                ))
              )}
            </select>
          </div>

          {effectiveRequestGroup !== 'GTK' && (
            <div className="min-w-0">
              <label
                htmlFor="monitoring-classroom"
                className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500"
              >
                Rombel / Kelas
              </label>
              <select
                id="monitoring-classroom"
                value={classroomId}
                disabled={loading || (data?.classrooms ?? []).length === 0}
                onChange={(e) => {
                  setClassroomId(e.target.value);
                  setPage(1);
                }}
                className={INPUT_CLASS}
              >
                <option value="">Semua Rombel</option>
                {(data?.classrooms ?? []).map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    {formatClassroomLabel(cls.name)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="min-w-0">
            <label
              htmlFor="monitoring-status"
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500"
            >
              Status Ketuntasan
            </label>
            <select
              id="monitoring-status"
              value={statusFilter}
              disabled={loading}
              onChange={(e) => {
                setStatusFilter(
                  e.target.value as 'ALL' | 'TUNTAS' | 'PROGRES' | 'BELUM'
                );
                setPage(1);
              }}
              className={INPUT_CLASS}
            >
              <option value="ALL">Semua Status</option>
              <option value="TUNTAS">Tuntas</option>
              <option value="PROGRES">Sedang Mengisi (Progres)</option>
              <option value="BELUM">Belum Mengisi</option>
            </select>
          </div>

          <div className="min-w-0">
            <label
              htmlFor="monitoring-search"
              className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500"
            >
              Pencarian
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                id="monitoring-search"
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Cari nama / NIS / NIP..."
                className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-10 py-2 text-base text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:text-sm"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setPage(1);
                  }}
                  aria-label="Hapus pencarian"
                  className="absolute right-1.5 top-1/2 flex min-h-[34px] min-w-[34px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* KPI Ringkasan (Skeleton saat initial loading, Clickable saat siap) */}
      {loading && !data ? (
        <div
          aria-label="Memuat ringkasan KPI ketuntasan"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
        >
          {[0, 1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className={`animate-pulse rounded-2xl border border-slate-200 bg-white p-4 space-y-2 ${
                idx === 4 ? 'col-span-2 sm:col-span-2 lg:col-span-1' : ''
              }`}
            >
              <div className="h-3 w-1/2 rounded bg-slate-200" />
              <div className="h-7 w-1/3 rounded bg-slate-200" />
            </div>
          ))}
        </div>
      ) : (
        data && (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            <button
              type="button"
              aria-pressed={statusFilter === 'ALL'}
              onClick={() => {
                setStatusFilter('ALL');
                setPage(1);
              }}
              className={`min-h-[82px] rounded-2xl border p-4 text-left transition ${
                statusFilter === 'ALL'
                  ? 'border-slate-400 bg-white ring-1 ring-slate-300'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <p className="text-xs font-medium text-slate-500">Total Target</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
                {data.summary.total}
              </p>
            </button>

            <button
              type="button"
              aria-pressed={statusFilter === 'TUNTAS'}
              onClick={() => {
                setStatusFilter((prev) =>
                  prev === 'TUNTAS' ? 'ALL' : 'TUNTAS'
                );
                setPage(1);
              }}
              className={`min-h-[82px] rounded-2xl border p-4 text-left transition ${
                statusFilter === 'TUNTAS'
                  ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-500/30'
                  : 'border-emerald-200 bg-emerald-50/70 hover:border-emerald-400'
              }`}
            >
              <p className="text-xs font-medium text-emerald-700">Tuntas</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-900">
                {data.summary.tuntas}
              </p>
            </button>

            <button
              type="button"
              aria-pressed={statusFilter === 'PROGRES'}
              onClick={() => {
                setStatusFilter((prev) =>
                  prev === 'PROGRES' ? 'ALL' : 'PROGRES'
                );
                setPage(1);
              }}
              className={`min-h-[82px] rounded-2xl border p-4 text-left transition ${
                statusFilter === 'PROGRES'
                  ? 'border-amber-600 bg-amber-50 ring-1 ring-amber-500/30'
                  : 'border-amber-200 bg-amber-50/70 hover:border-amber-400'
              }`}
            >
              <p className="text-xs font-medium text-amber-700">Progres</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-amber-900">
                {data.summary.progres}
              </p>
            </button>

            <button
              type="button"
              aria-pressed={statusFilter === 'BELUM'}
              onClick={() => {
                setStatusFilter((prev) => (prev === 'BELUM' ? 'ALL' : 'BELUM'));
                setPage(1);
              }}
              className={`min-h-[82px] rounded-2xl border p-4 text-left transition ${
                statusFilter === 'BELUM'
                  ? 'border-rose-600 bg-rose-50 ring-1 ring-rose-500/30'
                  : 'border-rose-200 bg-rose-50/70 hover:border-rose-400'
              }`}
            >
              <p className="text-xs font-medium text-rose-700">Belum Mengisi</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-rose-900">
                {data.summary.belum}
              </p>
            </button>

            <div className="col-span-2 min-h-[82px] rounded-2xl border border-emerald-200 bg-white p-4 sm:col-span-2 lg:col-span-1">
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-500">Capaian</p>
                <span className="text-sm font-bold tabular-nums text-emerald-700">
                  {data.summary.ratePct}%
                </span>
              </div>
              <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                  style={{ width: `${data.summary.ratePct}%` }}
                />
              </div>
              <p className="mt-1.5 text-[11px] tabular-nums text-slate-500">
                {data.summary.tuntas} dari {data.summary.total} tuntas
              </p>
            </div>
          </div>
        )
      )}

      {/* Ringkasan per Rombel (Siswa / Orang Tua) */}
      {activeGroup !== 'GTK' && (data?.classroomSummaries?.length ?? 0) > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-600">
              <Users className="h-4 w-4 text-emerald-600" />
              <span>Progres Ketuntasan per Rombel</span>
            </div>
            {classroomId && (
              <button
                type="button"
                onClick={() => {
                  setClassroomId('');
                  setPage(1);
                }}
                className="inline-flex min-h-[36px] items-center rounded-lg px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
              >
                Tampilkan Semua Rombel
              </button>
            )}
          </div>
          <div
            className={`grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 ${
              (data?.classroomSummaries?.length ?? 0) > 8
                ? 'max-h-[280px] overflow-y-auto pr-1'
                : ''
            }`}
          >
            {data!.classroomSummaries.map((room) => {
              const selected = classroomId === room.classroomId;
              return (
                <button
                  key={room.classroomId}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setClassroomId((prev) =>
                      prev === room.classroomId ? '' : room.classroomId
                    );
                    setPage(1);
                  }}
                  className={`min-h-[76px] rounded-xl border p-3 text-left transition ${
                    selected
                      ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-500/20'
                      : 'border-slate-200 hover:border-emerald-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900">
                    <span className="truncate">
                      {formatClassroomLabel(room.classroomName)}
                    </span>
                    <span className="shrink-0 tabular-nums text-emerald-700">
                      {room.ratePct}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${room.ratePct}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] tabular-nums text-slate-500">
                    {room.tuntas} / {room.total} tuntas
                  </p>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Daftar Responden (Responsive: Card List di Mobile, Tabel di Desktop + Pagination) */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3 text-xs text-slate-600">
          <div className="flex items-center gap-2">
            <span className="font-semibold tabular-nums text-slate-800">
              Menampilkan {filteredRows.length} responden
            </span>
            {refreshing && (
              <span className="inline-flex items-center gap-1 text-emerald-700">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Memperbarui...
              </span>
            )}
          </div>
          {hasActiveClientFilter && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex min-h-[36px] items-center rounded-lg px-3 py-1.5 font-semibold text-emerald-700 hover:bg-emerald-50"
            >
              Reset Filter
            </button>
          )}
        </div>

        {loading && !data ? (
          <div className="flex items-center justify-center py-14 text-sm text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
            Memuat daftar ketuntasan...
          </div>
        ) : error && !data ? (
          <div className="p-4 sm:p-6">
            <ErrorState
              title="Gagal Memuat Data Monitoring"
              message={error}
              onRetry={() => void loadMonitoring('refresh')}
              retrying={refreshing}
            />
          </div>
        ) : data && data.configured && !data.selectedPeriod ? (
          <div className="p-4 sm:p-6">
            <EmptyState
              icon={<ClipboardCheck className="h-6 w-6" />}
              title="Belum Ada Periode Survei"
              description="Buat dan buka periode survei terlebih dahulu di halaman Manajemen Periode agar progres ketuntasan dapat dipantau."
              action={
                canManage ? (
                  <Link
                    href="/portal/survei/manajemen"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Settings className="h-4 w-4" />
                    <span>Buka Manajemen Periode</span>
                  </Link>
                ) : undefined
              }
              compact
            />
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-4 sm:p-6">
            <NoSearchResultState
              query={search}
              title="Tidak Ada Responden yang Cocok"
              description="Tidak ditemukan responden yang sesuai dengan filter kelas, status ketuntasan, atau kata kunci pencarian saat ini."
              onReset={hasActiveClientFilter ? handleResetFilters : undefined}
              resetLabel="Reset Filter"
              compact
            />
          </div>
        ) : (
          <>
            {/* Mobile Card View (< md) — 0% Horizontal Overflow */}
            <div className="divide-y divide-slate-100 md:hidden">
              {paginatedRows.map((row) => {
                const completedLabel = formatCompletedAt(row.completedAt);
                const progressPct = computeRowProgressPct(row);
                return (
                  <div key={row.entityId} className="space-y-2.5 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-bold text-slate-900">
                          {row.name}
                        </p>
                        {row.identifier && (
                          <p className="text-xs tabular-nums text-slate-500">
                            {activeGroup === 'GTK' ? 'NIP' : 'NIS'}:{' '}
                            {row.identifier}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={row.status} />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span>
                        {activeGroup === 'GTK' ? (
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700">
                            {GTK_CATEGORY_LABEL[row.gtkCategory ?? ''] ??
                              row.gtkCategory ??
                              '-'}
                          </span>
                        ) : (
                          <span>{formatClassroomLabel(row.classroomName)}</span>
                        )}
                      </span>
                      <span className="font-medium tabular-nums">
                        {formatProgressText(row)}
                      </span>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className={`h-full rounded-full transition-all ${
                          row.status === 'TUNTAS'
                            ? 'bg-emerald-600'
                            : row.status === 'PROGRES'
                              ? 'bg-amber-500'
                              : 'bg-slate-300'
                        }`}
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span className="text-[11px] text-slate-500">
                        {completedLabel
                          ? `Tuntas pada ${completedLabel}`
                          : 'Belum tuntas'}
                      </span>
                      <button
                        type="button"
                        onClick={() => openDetailModal(row)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Detail</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View (>= md) */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                  <tr>
                    <th className="px-4 py-3">Nama</th>
                    <th className="px-4 py-3">
                      {activeGroup === 'GTK' ? 'Kategori' : 'Rombel'}
                    </th>
                    <th className="px-4 py-3">Progres Bagian</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Waktu Tuntas</th>
                    <th className="px-4 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedRows.map((row) => {
                    const progressPct = computeRowProgressPct(row);
                    return (
                      <tr key={row.entityId} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <p className="break-words font-semibold text-slate-900">
                            {row.name}
                          </p>
                          {row.identifier && (
                            <p className="text-xs tabular-nums text-slate-500">
                              {activeGroup === 'GTK' ? 'NIP' : 'NIS'}:{' '}
                              {row.identifier}
                            </p>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-slate-700">
                          {activeGroup === 'GTK' ? (
                            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                              {GTK_CATEGORY_LABEL[row.gtkCategory ?? ''] ??
                                row.gtkCategory ??
                                '-'}
                            </span>
                          ) : (
                            formatClassroomLabel(row.classroomName)
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                          <div className="space-y-1">
                            <span className="font-medium tabular-nums">
                              {formatProgressText(row)}
                            </span>
                            <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
                              <div
                                className={`h-full rounded-full ${
                                  row.status === 'TUNTAS'
                                    ? 'bg-emerald-600'
                                    : row.status === 'PROGRES'
                                      ? 'bg-amber-500'
                                      : 'bg-slate-300'
                                }`}
                                style={{ width: `${progressPct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-slate-500">
                          {formatCompletedAt(row.completedAt) ?? '-'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openDetailModal(row)}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40 hover:text-emerald-800"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            <span>Detail</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <nav
                aria-label="Navigasi halaman daftar responden"
                className="flex flex-col gap-2.5 border-t border-slate-100 bg-slate-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-xs tabular-nums text-slate-600">
                  Menampilkan {(safePage - 1) * PAGE_SIZE + 1}–
                  {Math.min(safePage * PAGE_SIZE, filteredRows.length)} dari{' '}
                  {filteredRows.length} responden (Halaman{' '}
                  <strong>{safePage}</strong> / <strong>{totalPages}</strong>)
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span>Sebelumnya</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <span>Berikutnya</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </nav>
            )}
          </>
        )}
      </div>

      {/* Modal Detail Status & Pendampingan Responden (Read-Only Administratif) */}
      {detailRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="monitoring-detail-title"
          aria-describedby="monitoring-detail-desc"
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (backdropMouseDownRef.current && e.target === e.currentTarget) {
              closeDetailModal();
            }
            backdropMouseDownRef.current = false;
          }}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
        >
          <div
            ref={detailModalRef}
            className="my-auto flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={detailRow.status} />
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                    {GROUP_LABELS[activeGroup]}
                  </span>
                </div>
                <h3
                  id="monitoring-detail-title"
                  className="break-words text-base font-bold text-slate-900"
                >
                  {detailRow.name}
                </h3>
                {data?.selectedPeriod && (
                  <p className="text-xs text-slate-500">
                    {data.selectedPeriod.title}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={closeDetailModal}
                aria-label="Tutup modal detail responden"
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
              <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200/80 bg-slate-50 p-4 text-xs sm:grid-cols-2">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Kelompok
                  </p>
                  <p className="mt-0.5 font-semibold text-slate-900">
                    {GROUP_LABELS[activeGroup]}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {activeGroup === 'GTK' ? 'NIP' : 'NIS'}
                  </p>
                  <p className="mt-0.5 font-semibold tabular-nums text-slate-900">
                    {detailRow.identifier || '-'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {activeGroup === 'GTK' ? 'Kategori GTK' : 'Rombel / Kelas'}
                  </p>
                  <p className="mt-0.5 font-semibold text-slate-900">
                    {activeGroup === 'GTK'
                      ? GTK_CATEGORY_LABEL[detailRow.gtkCategory ?? ''] ??
                        detailRow.gtkCategory ??
                        '-'
                      : formatClassroomLabel(detailRow.classroomName)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Waktu Tuntas
                  </p>
                  <p className="mt-0.5 font-semibold tabular-nums text-slate-900">
                    {formatCompletedAt(detailRow.completedAt) ?? 'Belum tuntas'}
                  </p>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">
                    Progres Pengisian Administratif
                  </span>
                  <span className="font-bold tabular-nums text-slate-900">
                    {formatProgressText(detailRow)} (
                    {computeRowProgressPct(detailRow)}%)
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all ${
                      detailRow.status === 'TUNTAS'
                        ? 'bg-emerald-600'
                        : detailRow.status === 'PROGRES'
                          ? 'bg-amber-500'
                          : 'bg-slate-300'
                    }`}
                    style={{ width: `${computeRowProgressPct(detailRow)}%` }}
                  />
                </div>
              </div>

              <div
                id="monitoring-detail-desc"
                className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs text-emerald-900"
              >
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" />
                <span className="leading-relaxed">
                  Detail ini hanya memuat status ketuntasan administratif. Isi
                  jawaban survei maupun status Quality Control responden bersifat
                  anonim dan tidak dapat diakses dari halaman monitoring.
                </span>
              </div>

              {detailRow.status !== 'TUNTAS' && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                  <p className="text-xs font-semibold text-slate-800">
                    Pendampingan Partisipasi
                  </p>
                  <p className="text-xs leading-relaxed text-slate-600">
                    Salin templat pesan pengingat sopan (tanpa menyertakan data
                    sensitif) untuk diteruskan melalui WhatsApp atau kanal
                    komunikasi sekolah.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleCopyReminder(detailRow)}
                    className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-white px-3.5 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
                  >
                    {copiedReminder ? (
                      <>
                        <Check className="h-4 w-4" />
                        <span>Pesan Pengingat Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        <span>Salin Pesan Pengingat</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            <div className="flex shrink-0 justify-end border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={closeDetailModal}
                className="inline-flex min-h-[42px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 sm:w-auto"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
