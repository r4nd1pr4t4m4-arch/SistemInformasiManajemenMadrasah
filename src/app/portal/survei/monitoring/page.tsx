'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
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

const GROUP_TABS: ReadonlyArray<{ value: SurveyRespondentGroup; label: string }> =
  [
    { value: 'SISWA', label: 'Siswa' },
    { value: 'GTK', label: 'GTK (Guru & Tendik)' },
    { value: 'ORANG_TUA', label: 'Orang Tua / Wali' },
  ];

const GTK_CATEGORY_LABEL: Record<string, string> = {
  GURU: 'Guru',
  TENDIK: 'Tendik',
  KEPALA_LEMBAGA: 'Kepala Lembaga',
};

const PAGE_SIZE = 25;

const INPUT_CLASS =
  'w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 transition focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600';

function formatCompletedAt(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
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
  const { hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.SURVEI_MANAGE);
  const canViewReports = hasPermission(PERMISSIONS.SURVEI_REPORT_VIEW);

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

  const abortRef = useRef<AbortController | null>(null);

  const loadMonitoring = useCallback(
    async (mode: 'initial' | 'refresh' = 'refresh') => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (mode === 'refresh') setRefreshing(true);

      try {
        const params = new URLSearchParams();
        if (periodId) params.set('periodId', periodId);
        params.set('group', group);
        if (classroomId && group !== 'GTK') {
          params.set('classroomId', classroomId);
        }

        const res = await fetch(`/api/survei/monitoring?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json?.error || 'Gagal memuat monitoring survei.');
        }

        if (controller.signal.aborted) return;

        const parsed = json as MonitoringResponse;
        setData(parsed);

        if (parsed.effectiveGroup && parsed.effectiveGroup !== group) {
          setGroup(parsed.effectiveGroup);
        }

        if (typeof parsed.configError === 'string') {
          setError(parsed.configError);
        } else {
          setError(null);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setError((err as Error)?.message || 'Gagal terhubung ke server.');
      } finally {
        if (abortRef.current === controller) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [periodId, group, classroomId]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void loadMonitoring(data ? 'refresh' : 'initial');
    }, 0);
    return () => {
      clearTimeout(t);
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadMonitoring]);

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

  const visibleTabs = data?.homeroomRestricted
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

  return (
    <div className="min-w-0 max-w-full space-y-6 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-lg font-bold text-slate-900 sm:text-xl">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <UserCheck className="h-5 w-5" />
            </span>
            <span className="truncate">
              Monitoring Ketuntasan Survei Evaluasi
            </span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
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

      {data?.homeroomRestricted && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-medium text-sky-900">
          Mode Wali Kelas: daftar responden otomatis difilter khusus untuk rombel
          binaan Anda.
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {/* Filter & Tab Kelompok Responden */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {visibleTabs.map((tab) => {
            const active = group === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => {
                  setGroup(tab.value);
                  setClassroomId('');
                  setPage(1);
                }}
                className={`min-h-[38px] rounded-xl px-4 py-2 text-xs font-semibold transition sm:text-sm ${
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
            group === 'GTK' ? 'md:grid-cols-3' : 'md:grid-cols-2 lg:grid-cols-4'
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
              onChange={(e) => {
                setPeriodId(e.target.value);
                setClassroomId('');
                setPage(1);
              }}
              className={INPUT_CLASS}
            >
              {(data?.periods ?? []).length === 0 ? (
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

          {group !== 'GTK' && (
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
                onChange={(e) => {
                  setClassroomId(e.target.value);
                  setPage(1);
                }}
                className={INPUT_CLASS}
              >
                <option value="">Semua Rombel</option>
                {(data?.classrooms ?? []).map((cls) => (
                  <option key={cls.id} value={cls.id}>
                    Kelas {cls.name}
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
                className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-8 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setPage(1);
                  }}
                  aria-label="Hapus pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* KPI Ringkasan (Clickable untuk filter cepat) */}
      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <button
            type="button"
            onClick={() => {
              setStatusFilter('ALL');
              setPage(1);
            }}
            className={`rounded-2xl border p-4 text-left transition ${
              statusFilter === 'ALL'
                ? 'border-slate-400 bg-white ring-1 ring-slate-300'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <p className="text-xs font-medium text-slate-500">Total Target</p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {data.summary.total}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter((prev) => (prev === 'TUNTAS' ? 'ALL' : 'TUNTAS'));
              setPage(1);
            }}
            className={`rounded-2xl border p-4 text-left transition ${
              statusFilter === 'TUNTAS'
                ? 'border-emerald-600 bg-emerald-50 ring-1 ring-emerald-500/30'
                : 'border-emerald-200 bg-emerald-50/70 hover:border-emerald-400'
            }`}
          >
            <p className="text-xs font-medium text-emerald-700">Tuntas</p>
            <p className="mt-1 text-2xl font-bold text-emerald-900">
              {data.summary.tuntas}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter((prev) =>
                prev === 'PROGRES' ? 'ALL' : 'PROGRES'
              );
              setPage(1);
            }}
            className={`rounded-2xl border p-4 text-left transition ${
              statusFilter === 'PROGRES'
                ? 'border-amber-600 bg-amber-50 ring-1 ring-amber-500/30'
                : 'border-amber-200 bg-amber-50/70 hover:border-amber-400'
            }`}
          >
            <p className="text-xs font-medium text-amber-700">Progres</p>
            <p className="mt-1 text-2xl font-bold text-amber-900">
              {data.summary.progres}
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setStatusFilter((prev) => (prev === 'BELUM' ? 'ALL' : 'BELUM'));
              setPage(1);
            }}
            className={`rounded-2xl border p-4 text-left transition ${
              statusFilter === 'BELUM'
                ? 'border-rose-600 bg-rose-50 ring-1 ring-rose-500/30'
                : 'border-rose-200 bg-rose-50/70 hover:border-rose-400'
            }`}
          >
            <p className="text-xs font-medium text-rose-700">Belum Mengisi</p>
            <p className="mt-1 text-2xl font-bold text-rose-900">
              {data.summary.belum}
            </p>
          </button>

          <div className="col-span-2 rounded-2xl border border-emerald-200 bg-white p-4 sm:col-span-2 lg:col-span-1">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-slate-500">Capaian</p>
              <span className="text-sm font-bold text-emerald-700">
                {data.summary.ratePct}%
              </span>
            </div>
            <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{ width: `${data.summary.ratePct}%` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-slate-500">
              {data.summary.tuntas} dari {data.summary.total} tuntas
            </p>
          </div>
        </div>
      )}

      {/* Ringkasan per Rombel (Siswa / Orang Tua) */}
      {group !== 'GTK' && (data?.classroomSummaries?.length ?? 0) > 0 && (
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
                className="text-xs font-semibold text-emerald-700 hover:underline"
              >
                Tampilkan Semua Rombel
              </button>
            )}
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {data!.classroomSummaries.map((room) => {
              const selected = classroomId === room.classroomId;
              return (
                <button
                  key={room.classroomId}
                  type="button"
                  onClick={() => {
                    setClassroomId((prev) =>
                      prev === room.classroomId ? '' : room.classroomId
                    );
                    setPage(1);
                  }}
                  className={`min-h-[72px] rounded-xl border p-3 text-left transition ${
                    selected
                      ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-500/20'
                      : 'border-slate-200 hover:border-emerald-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-900">
                    <span className="truncate">Kelas {room.classroomName}</span>
                    <span className="shrink-0 text-emerald-700">
                      {room.ratePct}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                      style={{ width: `${room.ratePct}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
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
            <span className="font-semibold text-slate-800">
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
              className="font-semibold text-emerald-700 hover:underline"
            >
              Reset Filter
            </button>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-14 text-sm text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
            Memuat daftar ketuntasan...
          </div>
        ) : data && data.configured && !data.selectedPeriod ? (
          <div className="p-8 text-center space-y-3 sm:p-10">
            <ClipboardCheck className="mx-auto h-10 w-10 text-slate-300" />
            <div>
              <p className="text-sm font-bold text-slate-800">
                Belum Ada Periode Survei
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Buat dan buka periode survei terlebih dahulu di halaman
                Manajemen Periode agar progres ketuntasan dapat dipantau.
              </p>
            </div>
            {canManage && (
              <Link
                href="/portal/survei/manajemen"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Settings className="h-4 w-4" />
                Buka Manajemen Periode
              </Link>
            )}
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 space-y-2">
            <p>Tidak ada responden yang cocok dengan filter saat ini.</p>
            {hasActiveClientFilter && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs font-semibold text-emerald-700 hover:underline"
              >
                Reset Filter
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Card View (< md) — 0% Horizontal Overflow */}
            <div className="divide-y divide-slate-100 md:hidden">
              {paginatedRows.map((row) => {
                const completedLabel = formatCompletedAt(row.completedAt);
                return (
                  <div key={row.entityId} className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="break-words text-sm font-bold text-slate-900">
                          {row.name}
                        </p>
                        {row.identifier && (
                          <p className="text-xs text-slate-500">
                            {group === 'GTK' ? 'NIP' : 'NIS'}: {row.identifier}
                          </p>
                        )}
                      </div>
                      <div className="shrink-0">
                        <StatusBadge status={row.status} />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                      <span>
                        {group === 'GTK' ? (
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold text-slate-700">
                            {GTK_CATEGORY_LABEL[row.gtkCategory ?? ''] ??
                              row.gtkCategory ??
                              '-'}
                          </span>
                        ) : (
                          <span>Kelas {row.classroomName}</span>
                        )}
                      </span>
                      <span className="font-medium">
                        {row.totalRequiredItems
                          ? `${row.completedItemsCount} / ${row.totalRequiredItems} bagian`
                          : '0 bagian'}
                      </span>
                    </div>

                    {completedLabel && (
                      <p className="text-[11px] text-emerald-700">
                        Tuntas pada {completedLabel}
                      </p>
                    )}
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
                      {group === 'GTK' ? 'Kategori' : 'Rombel'}
                    </th>
                    <th className="px-4 py-3">Progres Bagian</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Waktu Tuntas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedRows.map((row) => (
                    <tr key={row.entityId} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-slate-900">
                          {row.name}
                        </p>
                        {row.identifier && (
                          <p className="text-xs text-slate-500">
                            {group === 'GTK' ? 'NIP' : 'NIS'}: {row.identifier}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {group === 'GTK' ? (
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                            {GTK_CATEGORY_LABEL[row.gtkCategory ?? ''] ??
                              row.gtkCategory ??
                              '-'}
                          </span>
                        ) : (
                          row.classroomName
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {row.totalRequiredItems
                          ? `${row.completedItemsCount} / ${row.totalRequiredItems} bagian`
                          : '0 bagian'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={row.status} />
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-500">
                        {formatCompletedAt(row.completedAt) ?? '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-slate-600">
                  Halaman <strong>{safePage}</strong> dari{' '}
                  <strong>{totalPages}</strong> ({filteredRows.length} data)
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Sebelumnya
                  </button>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Berikutnya
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
