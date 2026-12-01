'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileSpreadsheet,
  FileText,
  Filter,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Tag,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { usePortalSession } from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  exportSurveyReportToExcel,
  exportSurveyReportToPdf,
} from '@/lib/domain/survei-export';

interface QualityMeta {
  category: 'SANGAT_BAIK' | 'BAIK' | 'PERLU_PERBAIKAN' | 'KRITIS';
  label: string;
  recommendation: string;
}

interface SummaryData {
  configured: boolean;
  configError?: string;
  periods: Array<{
    id: string;
    academic_year_label: string;
    semester: string;
    title: string;
    status: string;
    min_respondents_k_anonymity: number;
  }>;
  selectedPeriod: {
    id: string;
    academic_year_label: string;
    semester: string;
    title: string;
    status: string;
    min_respondents_k_anonymity: number;
  } | null;
  mode: 'clean' | 'raw';
  canViewPeerSensitive: boolean;
  canReviewQc: boolean;
  dataHealth?: {
    totalResponses: number;
    validCount: number;
    suspectCount: number;
    excludedCount: number;
    validPct: number;
    suspectPct: number;
    excludedPct: number;
    completionCounts: {
      siswaTuntas: number;
      gtkTuntas: number;
      ortuTuntas: number;
    };
  };
  overallQuality?: {
    avgScore: number | null;
    meta: QualityMeta | null;
    filteredResponseCount: number;
  };
  dimensionScores?: Array<{
    respondentGroup: string;
    dimension: string;
    avg: number | null;
    responseCount: number;
    quality: QualityMeta | null;
  }>;
  weeklyActivities?: {
    upacaraSenin: {
      avg: number | null;
      responseCount: number;
      quality: QualityMeta | null;
    };
    rohisJumat: {
      avg: number | null;
      responseCount: number;
      quality: QualityMeta | null;
    };
    senamSabtu: {
      avg: number | null;
      responseCount: number;
      quality: QualityMeta | null;
    };
    suggestions: string[];
  };
  triangulation?: {
    sarpras: {
      siswa: { avg: number | null; responseCount: number };
      gtk: { avg: number | null; responseCount: number };
      orangTua: { avg: number | null; responseCount: number };
    };
    administrasi: {
      siswa: { avg: number | null; responseCount: number };
      orangTua: { avg: number | null; responseCount: number };
      gtk: { avg: number | null; responseCount: number };
    };
  };
  subjectEvaluations?: Array<{
    subjectId: string;
    subjectName: string;
    teacherId: string;
    teacherName: string;
    respondentCount: number;
    kAnonymityHidden: boolean;
    avgScore: number | null;
    quality: QualityMeta | null;
    suggestions: string[];
  }>;
}

interface PeerGtkItem {
  teacherId: string;
  teacherName: string;
  raterCount: number;
  kAnonymityHidden: boolean;
  overallAvg: number | null;
  aspectAverages: Record<string, number | null> | null;
  quality: QualityMeta | null;
  feedbacks: string[];
}

interface QcReviewItem {
  id: string;
  respondent_group: string;
  module_code: string;
  classroom_name_snapshot: string | null;
  gtk_category_snapshot: string | null;
  numeric_avg: number | null;
  duration_seconds: number | null;
  score_min: number | null;
  score_max: number | null;
  score_std_dev: number | null;
  attention_check_passed: boolean | null;
  qc_flags: string[];
  qc_penalty_score: number;
  quality_status: 'VALID' | 'SUSPECT' | 'EXCLUDED';
  qc_overridden_by_name_snapshot: string | null;
  qc_override_reason: string | null;
  submitted_date: string;
}

interface QualitativeItem {
  responseId: string;
  respondentGroup: string;
  moduleCode: string;
  segmentLabel: string;
  questionCode: string;
  dimension: string;
  text: string;
  qualityStatus: string;
  tags: string[];
}

interface ToastState {
  type: 'ok' | 'err';
  text: string;
}

type ReportTab =
  | 'SUMMARY'
  | 'WEEKLY'
  | 'TRIANGULATION'
  | 'SUBJECTS'
  | 'PEER_GTK'
  | 'QUALITATIVE'
  | 'QC_REVIEW';

const QUAL_PAGE_SIZE = 20;

function qualityBadgeClass(category?: string | null): string {
  switch (category) {
    case 'SANGAT_BAIK':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'BAIK':
      return 'border-sky-200 bg-sky-50 text-sky-800';
    case 'PERLU_PERBAIKAN':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'KRITIS':
      return 'border-rose-200 bg-rose-50 text-rose-800';
    default:
      return 'border-slate-200 bg-slate-50 text-slate-600';
  }
}

export default function LaporanSurveiPage() {
  const { hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.SURVEI_MANAGE);
  const canViewMonitoring = hasPermission(
    PERMISSIONS.SURVEI_MONITOR_PARTICIPATION
  );

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [periodId, setPeriodId] = useState('');
  const [mode, setMode] = useState<'clean' | 'raw'>('clean');
  const [activeTab, setActiveTab] = useState<ReportTab>('SUMMARY');

  const [summary, setSummary] = useState<SummaryData | null>(null);

  // State tab sekunder (Peer GTK, QC Review, Kualitatif) + loading/error masing-masing
  const [tabLoading, setTabLoading] = useState(false);
  const [tabError, setTabError] = useState<string | null>(null);
  const [peerItems, setPeerItems] = useState<PeerGtkItem[]>([]);
  const [qcItems, setQcItems] = useState<QcReviewItem[]>([]);
  const [qualItems, setQualItems] = useState<QualitativeItem[]>([]);
  const [qualThemes, setQualThemes] = useState<string[]>([]);
  const [qualThemeCounts, setQualThemeCounts] = useState<Record<string, number>>(
    {}
  );
  const [qualGroupFilter, setQualGroupFilter] = useState<
    'ALL' | 'SISWA' | 'GTK' | 'ORANG_TUA'
  >('ALL');
  const [qualThemeFilter, setQualThemeFilter] = useState<string>('ALL');
  const [qualPage, setQualPage] = useState(1);
  const [busyTagKey, setBusyTagKey] = useState<string | null>(null);

  const [expandedSubjectKey, setExpandedSubjectKey] = useState<string | null>(
    null
  );

  const [overrideTarget, setOverrideTarget] = useState<QcReviewItem | null>(
    null
  );
  const [overrideStatus, setOverrideStatus] = useState<'VALID' | 'EXCLUDED'>(
    'VALID'
  );
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const [savingOverride, setSavingOverride] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const summaryAbortRef = useRef<AbortController | null>(null);
  const tabAbortRef = useRef<AbortController | null>(null);
  const overrideModalRef = useRef<HTMLFormElement | null>(null);

  useFocusTrap(overrideModalRef, Boolean(overrideTarget));

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  const loadSummary = useCallback(
    async (fetchMode: 'initial' | 'refresh' = 'refresh') => {
      summaryAbortRef.current?.abort();
      const controller = new AbortController();
      summaryAbortRef.current = controller;

      if (fetchMode === 'refresh') setRefreshing(true);

      try {
        const qs = new URLSearchParams({ mode });
        if (periodId) qs.set('periodId', periodId);
        const res = await fetch(`/api/survei/reports/summary?${qs.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json?.error || 'Gagal memuat laporan survei.');
        }

        if (controller.signal.aborted) return;

        const parsed = json as SummaryData;
        setSummary(parsed);
        if (typeof parsed.configError === 'string') {
          setError(parsed.configError);
        } else {
          setError(null);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setError((err as Error)?.message || 'Gagal terhubung ke server.');
      } finally {
        if (summaryAbortRef.current === controller) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [periodId, mode]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void loadSummary(summary ? 'refresh' : 'initial');
    }, 0);
    return () => {
      clearTimeout(t);
      summaryAbortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadSummary]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      tabAbortRef.current?.abort();
    };
  }, []);

  // Kunci scroll body & tombol Escape saat Modal Override QC terbuka
  useEffect(() => {
    if (!overrideTarget) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !savingOverride) {
        setOverrideTarget(null);
        setOverrideError(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [overrideTarget, savingOverride]);

  const effectivePeriodId = periodId || summary?.selectedPeriod?.id || '';

  const loadSecondaryTab = useCallback(async () => {
    if (!effectivePeriodId) return;
    if (
      activeTab !== 'PEER_GTK' &&
      activeTab !== 'QC_REVIEW' &&
      activeTab !== 'QUALITATIVE'
    ) {
      return;
    }

    if (activeTab === 'PEER_GTK' && !summary?.canViewPeerSensitive) return;
    if (activeTab === 'QC_REVIEW' && !summary?.canReviewQc) return;

    tabAbortRef.current?.abort();
    const controller = new AbortController();
    tabAbortRef.current = controller;

    setTabLoading(true);
    setTabError(null);

    try {
      let url = '';
      if (activeTab === 'PEER_GTK') {
        url = `/api/survei/reports/peer-gtk?periodId=${encodeURIComponent(effectivePeriodId)}&mode=${mode}`;
      } else if (activeTab === 'QC_REVIEW') {
        url = `/api/survei/reports/qc-review?periodId=${encodeURIComponent(effectivePeriodId)}&status=ALL`;
      } else {
        url = `/api/survei/reports/qualitative?periodId=${encodeURIComponent(effectivePeriodId)}&mode=${mode}&group=${qualGroupFilter}`;
      }

      const res = await fetch(url, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Gagal memuat rincian tab laporan.');
      }
      if (controller.signal.aborted) return;

      if (activeTab === 'PEER_GTK') {
        setPeerItems(json.items ?? []);
      } else if (activeTab === 'QC_REVIEW') {
        setQcItems(json.items ?? []);
      } else {
        setQualItems(json.items ?? []);
        setQualThemes(json.themes ?? []);
        setQualThemeCounts(json.themeCounts ?? {});
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setTabError((err as Error)?.message || 'Gagal memuat data tab.');
    } finally {
      if (tabAbortRef.current === controller) {
        setTabLoading(false);
      }
    }
  }, [
    activeTab,
    effectivePeriodId,
    mode,
    qualGroupFilter,
    summary?.canViewPeerSensitive,
    summary?.canReviewQc,
  ]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadSecondaryTab();
    }, 0);
    return () => {
      clearTimeout(t);
      tabAbortRef.current?.abort();
    };
  }, [loadSecondaryTab]);

  async function handleToggleTag(item: QualitativeItem, theme: string) {
    if (!effectivePeriodId || busyTagKey) return;
    const tagKey = `${item.responseId}:${item.questionCode}:${theme}`;
    const hasTag = item.tags.includes(theme);
    setBusyTagKey(tagKey);
    try {
      const res = await fetch('/api/survei/reports/qualitative', {
        method: hasTag ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodId: effectivePeriodId,
          responseId: item.responseId,
          questionCode: item.questionCode,
          themeLabel: theme,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Gagal memperbarui tag tema.');
      }
      await loadSecondaryTab();
    } catch (err) {
      showToast((err as Error)?.message || 'Gagal menyimpan tag tema.', 'err');
    } finally {
      setBusyTagKey(null);
    }
  }

  async function handleSaveOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!overrideTarget || savingOverride) return;

    const trimmedReason = overrideReason.trim();
    if (trimmedReason.length < 5) {
      setOverrideError('Tuliskan alasan peninjauan minimal 5 karakter.');
      return;
    }

    setOverrideError(null);
    setSavingOverride(true);
    try {
      const res = await fetch('/api/survei/reports/qc-review', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          responseId: overrideTarget.id,
          nextStatus: overrideStatus,
          reason: trimmedReason,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || 'Gagal menyimpan keputusan override.');
      }

      setOverrideTarget(null);
      setOverrideReason('');
      showToast(`Status QC respons anonim diperbarui menjadi ${overrideStatus}.`);
      await Promise.all([loadSummary('refresh'), loadSecondaryTab()]);
    } catch (err) {
      const msg = (err as Error)?.message || 'Gagal menyimpan override QC.';
      setOverrideError(msg);
      showToast(msg, 'err');
    } finally {
      setSavingOverride(false);
    }
  }

  const filteredQualItems = useMemo(() => {
    if (qualThemeFilter === 'ALL') return qualItems;
    return qualItems.filter((item) => item.tags.includes(qualThemeFilter));
  }, [qualItems, qualThemeFilter]);

  const qualTotalPages = Math.max(
    1,
    Math.ceil(filteredQualItems.length / QUAL_PAGE_SIZE)
  );
  const safeQualPage = Math.min(qualPage, qualTotalPages);
  const paginatedQualItems = useMemo(() => {
    const start = (safeQualPage - 1) * QUAL_PAGE_SIZE;
    return filteredQualItems.slice(start, start + QUAL_PAGE_SIZE);
  }, [filteredQualItems, safeQualPage]);

  function handleExport(type: 'excel' | 'pdf') {
    if (!summary?.selectedPeriod || !summary.dataHealth) return;
    try {
      const payload = {
        periodTitle: summary.selectedPeriod.title,
        academicYearLabel: summary.selectedPeriod.academic_year_label,
        semester: summary.selectedPeriod.semester,
        mode,
        dataHealth: summary.dataHealth,
        overallAvg: summary.overallQuality?.avgScore ?? null,
        overallLabel: summary.overallQuality?.meta?.label ?? '-',
        dimensionScores: (summary.dimensionScores ?? []).map((d) => ({
          respondentGroup: d.respondentGroup,
          dimension: d.dimension,
          avg: d.avg,
          responseCount: d.responseCount,
          qualityLabel: d.quality?.label ?? '-',
        })),
        weeklyActivities: {
          upacaraAvg: summary.weeklyActivities?.upacaraSenin.avg ?? null,
          rohisAvg: summary.weeklyActivities?.rohisJumat.avg ?? null,
          senamAvg: summary.weeklyActivities?.senamSabtu.avg ?? null,
        },
        subjectEvaluations: (summary.subjectEvaluations ?? []).map((s) => ({
          subjectName: s.subjectName,
          teacherName: s.teacherName,
          respondentCount: s.respondentCount,
          kAnonymityHidden: s.kAnonymityHidden,
          avgScore: s.avgScore,
          qualityLabel: s.quality?.label ?? '-',
        })),
      };
      if (type === 'excel') exportSurveyReportToExcel(payload);
      else exportSurveyReportToPdf(payload);
      showToast(
        `Laporan ${type === 'excel' ? 'Excel' : 'PDF'} anonim berhasil diunduh.`
      );
    } catch {
      showToast('Gagal mengekspor laporan. Coba lagi sebentar.', 'err');
    }
  }

  return (
    <div className="min-w-0 max-w-full space-y-6 overflow-x-hidden">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-4 left-4 right-4 z-50 flex items-center justify-between gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg sm:bottom-5 sm:left-auto sm:right-5 sm:max-w-md ${
            toast.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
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
            className="shrink-0 rounded-lg p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Header & Navigasi Cepat */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2.5 text-lg font-bold text-slate-900 sm:text-xl">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <Award className="h-5 w-5" />
            </span>
            <span className="truncate">
              Laporan Mutu &amp; Triangulasi Survei Evaluasi
            </span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Dashboard Evaluasi Diri Sekolah/Madrasah (EDS/EDM) anonim lengkap
            dengan penyaringan Quality Control 4-Lapis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <Link
              href="/portal/survei/manajemen"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40"
            >
              <Settings className="h-3.5 w-3.5 text-emerald-600" />
              <span>Manajemen</span>
            </Link>
          )}
          {canViewMonitoring && (
            <Link
              href="/portal/survei/monitoring"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40"
            >
              <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>Monitoring</span>
            </Link>
          )}
          <button
            type="button"
            disabled={!summary?.selectedPeriod}
            onClick={() => handleExport('pdf')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>
          <button
            type="button"
            disabled={!summary?.selectedPeriod}
            onClick={() => handleExport('excel')}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void loadSummary('refresh');
              void loadSecondaryTab();
            }}
            disabled={loading || refreshing}
            aria-label="Muat ulang laporan"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading || refreshing ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">Muat Ulang</span>
          </button>
        </div>
      </div>

      {/* Bar Kontrol: Pilih Periode + Sakelar Data Bersih vs Mentah */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 flex-1">
          <label
            htmlFor="laporan-period"
            className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500"
          >
            Periode Survei
          </label>
          <select
            id="laporan-period"
            value={effectivePeriodId}
            onChange={(e) => {
              setPeriodId(e.target.value);
              setExpandedSubjectKey(null);
              setQualPage(1);
            }}
            className="min-h-[40px] w-full max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:max-w-md"
          >
            {(summary?.periods ?? []).length === 0 ? (
              <option value="">Belum ada periode survei</option>
            ) : (
              (summary?.periods ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.status})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="shrink-0">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Mode Penyaringan QC
          </p>
          <div className="grid grid-cols-2 rounded-xl border border-slate-300 bg-slate-100 p-0.5 text-xs font-semibold sm:inline-flex">
            <button
              type="button"
              onClick={() => setMode('clean')}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 transition ${
                mode === 'clean'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Data Bersih (VALID)
            </button>
            <button
              type="button"
              onClick={() => setMode('raw')}
              className={`min-h-[36px] rounded-lg px-3 py-1.5 transition ${
                mode === 'raw'
                  ? 'bg-slate-800 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Data Mentah (Semua)
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {/* Ringkasan Kesehatan Data (Data Health Summary) */}
      {summary?.dataHealth && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-xs font-medium text-slate-500">
              Indeks Mutu ({mode === 'clean' ? 'Bersih' : 'Mentah'})
            </p>
            <p className="mt-1 text-2xl font-bold text-slate-900">
              {summary.overallQuality?.avgScore !== null &&
              summary.overallQuality?.avgScore !== undefined
                ? summary.overallQuality.avgScore.toFixed(2)
                : '-'}
              <span className="ml-1 text-xs font-normal text-slate-400">
                / 4.00
              </span>
            </p>
            {summary.overallQuality?.meta && (
              <span
                className={`mt-1 inline-block rounded-full border px-2 py-0.5 text-[11px] font-bold ${qualityBadgeClass(
                  summary.overallQuality.meta.category
                )}`}
              >
                {summary.overallQuality.meta.label}
              </span>
            )}
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4">
            <p className="text-xs font-medium text-emerald-700">
              Data Health: VALID
            </p>
            <p className="mt-1 text-2xl font-bold text-emerald-900">
              {summary.dataHealth.validCount}
            </p>
            <p className="text-xs text-emerald-700">
              {summary.dataHealth.validPct}% dari{' '}
              {summary.dataHealth.totalResponses} respons
            </p>
          </div>

          <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
            <p className="text-xs font-medium text-amber-700">
              Data Health: SUSPECT
            </p>
            <p className="mt-1 text-2xl font-bold text-amber-900">
              {summary.dataHealth.suspectCount}
            </p>
            <p className="text-xs text-amber-700">
              {summary.dataHealth.suspectPct}% (antrean tinjauan)
            </p>
          </div>

          <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4">
            <p className="text-xs font-medium text-rose-700">
              Data Health: EXCLUDED
            </p>
            <p className="mt-1 text-2xl font-bold text-rose-900">
              {summary.dataHealth.excludedCount}
            </p>
            <p className="text-xs text-rose-700">
              {summary.dataHealth.excludedPct}% (dikecualikan)
            </p>
          </div>

          <div className="col-span-2 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-1">
            <p className="text-xs font-medium text-slate-500">
              Responden Tuntas
            </p>
            <div className="mt-1.5 grid grid-cols-3 gap-1 text-xs font-semibold text-slate-800 lg:grid-cols-1 lg:space-y-0.5">
              <p>Siswa: {summary.dataHealth.completionCounts.siswaTuntas}</p>
              <p>GTK: {summary.dataHealth.completionCounts.gtkTuntas}</p>
              <p>Ortu: {summary.dataHealth.completionCounts.ortuTuntas}</p>
            </div>
          </div>
        </div>
      )}

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-slate-200 pb-3">
        {(
          [
            { id: 'SUMMARY', label: 'Ringkasan & Dimensi' },
            { id: 'WEEKLY', label: 'Kegiatan Rutin Mingguan' },
            { id: 'TRIANGULATION', label: 'Triangulasi Lintas Responden' },
            { id: 'SUBJECTS', label: 'Evaluasi Mapel' },
            ...(summary?.canViewPeerSensitive
              ? [{ id: 'PEER_GTK', label: 'Rekap Sejawat Guru' }]
              : []),
            { id: 'QUALITATIVE', label: 'Pemetaan Kualitatif' },
            ...(summary?.canReviewQc
              ? [
                  {
                    id: 'QC_REVIEW',
                    label: `Tinjauan QC${
                      summary.dataHealth?.suspectCount
                        ? ` (${summary.dataHealth.suspectCount})`
                        : ''
                    }`,
                  },
                ]
              : []),
          ] as Array<{ id: ReportTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`min-h-[38px] rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              activeTab === tab.id
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
          Memuat laporan evaluasi...
        </div>
      ) : !summary?.selectedPeriod ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3 sm:p-10">
          <ClipboardCheck className="mx-auto h-10 w-10 text-slate-300" />
          <div>
            <p className="text-sm font-bold text-slate-800">
              Belum Ada Periode Survei
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Buat dan buka periode survei terlebih dahulu di Manajemen Periode
              untuk melihat laporan mutu dan triangulasi.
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
      ) : (
        <>
          {/* TAB 1: RINGKASAN & DIMENSI (Responsive Card + Table) */}
          {activeTab === 'SUMMARY' && (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {/* Mobile Cards (< md) */}
              <div className="divide-y divide-slate-100 md:hidden">
                {(summary.dimensionScores ?? []).map((row) => (
                  <div
                    key={`${row.respondentGroup}-${row.dimension}`}
                    className="space-y-2 p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <span className="inline-block rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
                          {row.respondentGroup}
                        </span>
                        <h3 className="mt-1 break-words text-sm font-bold text-slate-900">
                          {row.dimension}
                        </h3>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-lg font-bold text-slate-900">
                          {row.avg !== null ? row.avg.toFixed(2) : '-'}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          n={row.responseCount}
                        </p>
                      </div>
                    </div>
                    {row.quality ? (
                      <div className="space-y-1">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${qualityBadgeClass(
                            row.quality.category
                          )}`}
                        >
                          {row.quality.label}
                        </span>
                        <p className="text-xs leading-relaxed text-slate-600">
                          {row.quality.recommendation}
                        </p>
                      </div>
                    ) : (
                      <p className="text-xs text-slate-400">Belum ada data</p>
                    )}
                  </div>
                ))}
              </div>

              {/* Desktop Table (>= md) */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Kelompok</th>
                      <th className="px-4 py-3">Dimensi Evaluasi</th>
                      <th className="px-4 py-3">Respons</th>
                      <th className="px-4 py-3">Skor (1–4)</th>
                      <th className="px-4 py-3">
                        Kategori Mutu &amp; Tindak Lanjut
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(summary.dimensionScores ?? []).map((row) => (
                      <tr
                        key={`${row.respondentGroup}-${row.dimension}`}
                        className="hover:bg-slate-50/70"
                      >
                        <td className="px-4 py-3">
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                            {row.respondentGroup}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-900">
                          {row.dimension}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {row.responseCount}
                        </td>
                        <td className="px-4 py-3 font-bold text-slate-900">
                          {row.avg !== null ? row.avg.toFixed(2) : '-'}
                        </td>
                        <td className="px-4 py-3">
                          {row.quality ? (
                            <div className="space-y-1">
                              <span
                                className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${qualityBadgeClass(
                                  row.quality.category
                                )}`}
                              >
                                {row.quality.label}
                              </span>
                              <p className="text-xs text-slate-500">
                                {row.quality.recommendation}
                              </p>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-400">
                              Belum ada data
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: KEGIATAN RUTIN MINGGUAN (TERPISAH) */}
          {activeTab === 'WEEKLY' && summary.weeklyActivities && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {[
                  {
                    title: 'Upacara Bendera Hari Senin',
                    codes: 'S-K01 – S-K04',
                    data: summary.weeklyActivities.upacaraSenin,
                  },
                  {
                    title: 'Rohis Hari Jumat',
                    codes: 'S-K05 – S-K08',
                    data: summary.weeklyActivities.rohisJumat,
                  },
                  {
                    title: 'Senam Pagi Bersama Hari Sabtu',
                    codes: 'S-K09 – S-K12',
                    data: summary.weeklyActivities.senamSabtu,
                  },
                ].map((card) => (
                  <div
                    key={card.title}
                    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-2"
                  >
                    <p className="text-xs font-semibold text-emerald-700">
                      {card.codes}
                    </p>
                    <h3 className="text-base font-bold text-slate-900">
                      {card.title}
                    </h3>
                    <p className="text-3xl font-bold text-slate-900">
                      {card.data.avg !== null ? card.data.avg.toFixed(2) : '-'}
                      <span className="ml-1 text-xs font-normal text-slate-400">
                        / 4.00 ({card.data.responseCount} respons)
                      </span>
                    </p>
                    {card.data.quality && (
                      <span
                        className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${qualityBadgeClass(
                          card.data.quality.category
                        )}`}
                      >
                        {card.data.quality.label}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <MessageSquare className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>
                    Saran Perbaikan Kegiatan Mingguan (Kode S-K13 — Anonim)
                  </span>
                </h3>
                {summary.weeklyActivities.suggestions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Belum ada saran masuk untuk kegiatan mingguan.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {summary.weeklyActivities.suggestions.map((text, idx) => (
                      <li
                        key={idx}
                        className="break-words rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700"
                      >
                        “{text}”
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: TRIANGULASI LINTAS RESPONDEN */}
          {activeTab === 'TRIANGULATION' && summary.triangulation && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Triangulasi Sarana &amp; Prasarana
                  </h3>
                  <p className="text-xs text-slate-500">
                    Bandingkan persepsi fasilitas kelas/siswa, sarana kerja GTK,
                    dan kebersihan lingkungan menurut Orang Tua.
                  </p>
                </div>
                <div className="space-y-3">
                  {[
                    {
                      label: 'Siswa (S-U06 – S-U11)',
                      data: summary.triangulation.sarpras.siswa,
                    },
                    {
                      label: 'GTK (G-U11 – G-U15)',
                      data: summary.triangulation.sarpras.gtk,
                    },
                    {
                      label: 'Orang Tua (OT-U14)',
                      data: summary.triangulation.sarpras.orangTua,
                    },
                  ].map((item) => {
                    const pct = item.data.avg
                      ? Math.round((item.data.avg / 4) * 100)
                      : 0;
                    return (
                      <div key={item.label} className="space-y-1">
                        <div className="flex flex-wrap justify-between gap-1 text-xs font-semibold text-slate-700">
                          <span>{item.label}</span>
                          <span>
                            {item.data.avg?.toFixed(2) ?? '-'} / 4.00 (n=
                            {item.data.responseCount})
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Triangulasi Layanan Administrasi &amp; TU
                  </h3>
                  <p className="text-xs text-slate-500">
                    Bandingkan kepuasan layanan TU (Siswa &amp; Orang Tua)
                    terhadap efisiensi sistem &amp; beban administrasi GTK.
                  </p>
                </div>
                <div className="space-y-3">
                  {[
                    {
                      label: 'Siswa (S-U01)',
                      data: summary.triangulation.administrasi.siswa,
                    },
                    {
                      label: 'Orang Tua (OT-U05 – OT-U08)',
                      data: summary.triangulation.administrasi.orangTua,
                    },
                    {
                      label: 'GTK (G-U06 – G-U10)',
                      data: summary.triangulation.administrasi.gtk,
                    },
                  ].map((item) => {
                    const pct = item.data.avg
                      ? Math.round((item.data.avg / 4) * 100)
                      : 0;
                    return (
                      <div key={item.label} className="space-y-1">
                        <div className="flex flex-wrap justify-between gap-1 text-xs font-semibold text-slate-700">
                          <span>{item.label}</span>
                          <span>
                            {item.data.avg?.toFixed(2) ?? '-'} / 4.00 (n=
                            {item.data.responseCount})
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-teal-600 transition-all duration-300"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: EVALUASI MAPEL (Responsive Card + Table + Expandable Saran Anonim S-M07) */}
          {activeTab === 'SUBJECTS' && (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-start gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                <span>
                  K-Anonymity aktif: skor &amp; saran mapel hanya tampil jika
                  jumlah penilai ≥{' '}
                  <strong>
                    {summary.selectedPeriod.min_respondents_k_anonymity}
                  </strong>
                  .
                </span>
              </div>

              {(summary.subjectEvaluations ?? []).length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Belum ada data evaluasi mata pelajaran.
                </div>
              ) : (
                <>
                  {/* Mobile Cards (< md) */}
                  <div className="divide-y divide-slate-100 md:hidden">
                    {(summary.subjectEvaluations ?? []).map((row) => {
                      const rowKey = `${row.subjectId}-${row.teacherId}`;
                      const expanded = expandedSubjectKey === rowKey;
                      return (
                        <div key={rowKey} className="space-y-2 p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="break-words text-sm font-bold text-slate-900">
                                {row.subjectName}
                              </p>
                              <p className="text-xs text-slate-600">
                                {row.teacherName} • {row.respondentCount}{' '}
                                penilai
                              </p>
                            </div>
                            <div className="shrink-0 text-right">
                              {row.kAnonymityHidden ? (
                                <span className="text-[11px] text-slate-400">
                                  &lt; K-Anon
                                </span>
                              ) : (
                                <p className="text-base font-bold text-slate-900">
                                  {row.avgScore?.toFixed(2) ?? '-'}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {row.quality ? (
                              <span
                                className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${qualityBadgeClass(
                                  row.quality.category
                                )}`}
                              >
                                {row.quality.label}
                              </span>
                            ) : (
                              <span className="text-xs text-slate-400">-</span>
                            )}

                            {!row.kAnonymityHidden &&
                              row.suggestions.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedSubjectKey(
                                      expanded ? null : rowKey
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
                                >
                                  <span>
                                    {expanded ? 'Sembunyikan' : 'Lihat'}{' '}
                                    {row.suggestions.length} saran
                                  </span>
                                  <ChevronDown
                                    className={`h-3.5 w-3.5 transition ${
                                      expanded ? 'rotate-180' : ''
                                    }`}
                                  />
                                </button>
                              )}
                          </div>
                          {expanded && row.suggestions.length > 0 && (
                            <ul className="space-y-1.5 pt-1">
                              {row.suggestions.map((s, idx) => (
                                <li
                                  key={idx}
                                  className="break-words rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700"
                                >
                                  “{s}”
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Desktop Table (>= md) */}
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold uppercase text-slate-600">
                        <tr>
                          <th className="px-4 py-3">Mata Pelajaran</th>
                          <th className="px-4 py-3">Guru Pengampu</th>
                          <th className="px-4 py-3">Penilai</th>
                          <th className="px-4 py-3">Skor (1–4)</th>
                          <th className="px-4 py-3">Kategori</th>
                          <th className="px-4 py-3">Saran Anonim</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(summary.subjectEvaluations ?? []).map((row) => {
                          const rowKey = `${row.subjectId}-${row.teacherId}`;
                          const expanded = expandedSubjectKey === rowKey;
                          return (
                            <tr key={rowKey} className="align-top">
                              <td className="px-4 py-3 font-semibold text-slate-900">
                                {row.subjectName}
                              </td>
                              <td className="px-4 py-3 text-slate-700">
                                {row.teacherName}
                              </td>
                              <td className="px-4 py-3 text-slate-600">
                                {row.respondentCount}
                              </td>
                              <td className="px-4 py-3 font-bold text-slate-900">
                                {row.kAnonymityHidden ? (
                                  <span className="text-xs font-normal text-slate-400">
                                    Tersembunyi (&lt; K-Anon)
                                  </span>
                                ) : (
                                  row.avgScore?.toFixed(2) ?? '-'
                                )}
                              </td>
                              <td className="px-4 py-3">
                                {row.quality ? (
                                  <span
                                    className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-bold ${qualityBadgeClass(
                                      row.quality.category
                                    )}`}
                                  >
                                    {row.quality.label}
                                  </span>
                                ) : (
                                  '-'
                                )}
                              </td>
                              <td className="px-4 py-3">
                                {!row.kAnonymityHidden &&
                                row.suggestions.length > 0 ? (
                                  <div className="space-y-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedSubjectKey(
                                          expanded ? null : rowKey
                                        )
                                      }
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
                                    >
                                      <span>
                                        {expanded ? 'Tutup' : 'Lihat'}{' '}
                                        {row.suggestions.length} saran
                                      </span>
                                      <ChevronDown
                                        className={`h-3.5 w-3.5 transition ${
                                          expanded ? 'rotate-180' : ''
                                        }`}
                                      />
                                    </button>
                                    {expanded && (
                                      <ul className="space-y-1">
                                        {row.suggestions.map((s, idx) => (
                                          <li
                                            key={idx}
                                            className="max-w-xs break-words rounded-lg bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
                                          >
                                            “{s}”
                                          </li>
                                        ))}
                                      </ul>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-xs text-slate-400">
                                    -
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 5: REKAP SEJAWAT GURU (SENSITIF) */}
          {activeTab === 'PEER_GTK' && summary.canViewPeerSensitive && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Akses Terbatas (Kepala Lembaga, Superadmin, Operator): hanya
                  menampilkan skor rata-rata agregat per Guru dan umpan balik
                  anonim tanpa identitas pemberi nilai.
                </span>
              </div>

              {tabLoading ? (
                <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
                  Memuat rekap penilaian rekan sejawat...
                </div>
              ) : tabError ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                  {tabError}
                </div>
              ) : peerItems.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                  Belum ada data penilaian rekan sejawat pada periode ini.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4">
                  {peerItems.map((item) => (
                    <div
                      key={item.teacherId}
                      className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 sm:p-5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                            <Users className="h-4 w-4 shrink-0 text-emerald-600" />
                            <span className="truncate">{item.teacherName}</span>
                          </h3>
                          <p className="text-xs text-slate-500">
                            Jumlah Penilai Valid: {item.raterCount} rekan guru
                          </p>
                        </div>
                        {item.kAnonymityHidden ? (
                          <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500">
                            Tersembunyi (Sampel &lt; K-Anonymity)
                          </span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="text-xl font-bold text-slate-900">
                              {item.overallAvg?.toFixed(2) ?? '-'}
                            </span>
                            {item.quality && (
                              <span
                                className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${qualityBadgeClass(
                                  item.quality.category
                                )}`}
                              >
                                {item.quality.label}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {!item.kAnonymityHidden && item.aspectAverages && (
                        <>
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                            {[
                              ['G-P01', 'Kedisiplinan'],
                              ['G-P02', 'Kerja Sama'],
                              ['G-P03', 'Komunikasi'],
                              ['G-P04', 'Inisiatif'],
                              ['G-P05', 'Keteladanan'],
                            ].map(([code, label]) => (
                              <div
                                key={code}
                                className="rounded-xl bg-slate-50 px-3 py-2 text-xs"
                              >
                                <p className="text-slate-500">{label}</p>
                                <p className="font-bold text-slate-900">
                                  {item.aspectAverages?.[code]?.toFixed(2) ??
                                    '-'}
                                </p>
                              </div>
                            ))}
                          </div>
                          {item.feedbacks.length > 0 && (
                            <div className="space-y-1.5 pt-1">
                              <p className="text-xs font-bold text-slate-600">
                                Apresiasi &amp; Saran Anonim (Kode G-P06):
                              </p>
                              <ul className="space-y-1">
                                {item.feedbacks.map((fb, idx) => (
                                  <li
                                    key={idx}
                                    className="break-words rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700"
                                  >
                                    “{fb}”
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 6: PEMETAAN KUALITATIF (Dengan Pagination & Busy State Tag) */}
          {activeTab === 'QUALITATIVE' && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Filter className="mr-1 h-4 w-4 text-slate-400" />
                  {(['ALL', 'SISWA', 'GTK', 'ORANG_TUA'] as const).map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() => {
                        setQualGroupFilter(g);
                        setQualPage(1);
                      }}
                      className={`min-h-[34px] rounded-xl px-3 py-1 text-xs font-semibold transition ${
                        qualGroupFilter === g
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {g === 'ALL' ? 'Semua Responden' : g}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setQualThemeFilter('ALL');
                      setQualPage(1);
                    }}
                    className={`min-h-[32px] rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                      qualThemeFilter === 'ALL'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    Semua Tema
                  </button>
                  {qualThemes.map((theme) => (
                    <button
                      key={theme}
                      type="button"
                      onClick={() => {
                        setQualThemeFilter(theme);
                        setQualPage(1);
                      }}
                      className={`min-h-[32px] rounded-full px-2.5 py-1 text-xs font-semibold transition ${
                        qualThemeFilter === theme
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {theme} ({qualThemeCounts[theme] ?? 0})
                    </button>
                  ))}
                </div>
              </div>

              {tabLoading ? (
                <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
                  Memuat jawaban kualitatif...
                </div>
              ) : tabError ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                  {tabError}
                </div>
              ) : filteredQualItems.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                  Belum ada isian kualitatif pada filter ini.
                </div>
              ) : (
                <>
                  <div className="space-y-3">
                    {paginatedQualItems.map((item) => (
                      <div
                        key={`${item.responseId}-${item.questionCode}`}
                        className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-bold text-emerald-800">
                            {item.respondentGroup} • {item.segmentLabel}
                          </span>
                          <span className="font-mono text-slate-500">
                            {item.questionCode}
                          </span>
                          <span className="font-medium text-slate-600">
                            {item.dimension}
                          </span>
                        </div>
                        <p className="break-words text-sm leading-relaxed text-slate-800">
                          “{item.text}”
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <Tag className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          {qualThemes.map((theme) => {
                            const tagged = item.tags.includes(theme);
                            const tKey = `${item.responseId}:${item.questionCode}:${theme}`;
                            return (
                              <button
                                key={theme}
                                type="button"
                                disabled={Boolean(busyTagKey)}
                                onClick={() =>
                                  void handleToggleTag(item, theme)
                                }
                                className={`min-h-[30px] rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition disabled:opacity-50 ${
                                  tagged
                                    ? 'border-emerald-600 bg-emerald-600 text-white'
                                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-emerald-400'
                                }`}
                              >
                                {busyTagKey === tKey
                                  ? '...'
                                  : tagged
                                  ? '✓ '
                                  : '+ '}
                                {theme}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>

                  {qualTotalPages > 1 && (
                    <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-xs text-slate-600">
                        Halaman <strong>{safeQualPage}</strong> dari{' '}
                        <strong>{qualTotalPages}</strong> (
                        {filteredQualItems.length} masukan)
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safeQualPage <= 1}
                          onClick={() => setQualPage((p) => Math.max(1, p - 1))}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-4 w-4" />
                          Sebelumnya
                        </button>
                        <button
                          type="button"
                          disabled={safeQualPage >= qualTotalPages}
                          onClick={() =>
                            setQualPage((p) => Math.min(qualTotalPages, p + 1))
                          }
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
          )}

          {/* TAB 7: TINJAUAN KUALITAS (QC REVIEW — Responsive Card + Table) */}
          {activeTab === 'QC_REVIEW' && summary.canReviewQc && (
            <div className="space-y-3">
              <div className="flex items-start gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Tinjauan Kualitas bersifat <strong>100% anonim</strong> (tanpa
                  nama responden). Gunakan tombol <em>Override</em> untuk
                  memutuskan apakah respons berstatus <strong>SUSPECT</strong>{' '}
                  layak dimasukkan sebagai <strong>VALID</strong> atau
                  dieksklusi (<strong>EXCLUDED</strong>).
                </span>
              </div>

              {tabLoading ? (
                <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
                  Memuat daftar tinjauan Quality Control...
                </div>
              ) : tabError ? (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
                  {tabError}
                </div>
              ) : qcItems.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
                  <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-500" />
                  Tidak ada respons berstatus SUSPECT atau EXCLUDED pada periode
                  ini.
                </div>
              ) : (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  {/* Mobile Cards (< md) */}
                  <div className="divide-y divide-slate-100 md:hidden">
                    {qcItems.map((item) => (
                      <div key={item.id} className="space-y-2.5 p-4 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900">
                              {item.module_code}
                            </p>
                            <p className="text-slate-500">
                              {item.respondent_group}
                              {item.classroom_name_snapshot
                                ? ` • Kelas ${item.classroom_name_snapshot}`
                                : ''}
                              {' • '}
                              {item.submitted_date}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-0.5 font-bold ${
                              item.quality_status === 'SUSPECT'
                                ? 'bg-amber-50 text-amber-800'
                                : 'bg-rose-50 text-rose-800'
                            }`}
                          >
                            {item.quality_status}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {(item.qc_flags ?? []).map((f) => (
                            <span
                              key={f}
                              className="rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-700"
                            >
                              {f}
                            </span>
                          ))}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                          <span>
                            Durasi:{' '}
                            <strong>
                              {item.duration_seconds !== null
                                ? `${item.duration_seconds} dtk`
                                : '-'}
                            </strong>{' '}
                            • Penalti: <strong>+{item.qc_penalty_score}</strong>
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setOverrideTarget(item);
                              setOverrideStatus('VALID');
                              setOverrideReason('');
                              setOverrideError(null);
                            }}
                            className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Override
                          </button>
                        </div>

                        {item.qc_override_reason && (
                          <p className="break-words text-[11px] text-slate-500">
                            Override: {item.qc_override_reason}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>

                  {/* Desktop Table (>= md) */}
                  <div className="hidden overflow-x-auto md:block">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 font-bold uppercase text-slate-600">
                        <tr>
                          <th className="px-4 py-3">Modul (Anonim)</th>
                          <th className="px-4 py-3">Durasi &amp; Statistik</th>
                          <th className="px-4 py-3">Flags QC &amp; Penalti</th>
                          <th className="px-4 py-3">Status</th>
                          <th className="px-4 py-3">Aksi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {qcItems.map((item) => (
                          <tr key={item.id} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3">
                              <p className="font-bold text-slate-900">
                                {item.module_code}
                              </p>
                              <p className="text-slate-500">
                                {item.respondent_group}
                                {item.classroom_name_snapshot
                                  ? ` • Kelas ${item.classroom_name_snapshot}`
                                  : ''}
                                {' • '}
                                {item.submitted_date}
                              </p>
                            </td>
                            <td className="px-4 py-3 text-slate-700">
                              <p>
                                Durasi:{' '}
                                <strong>
                                  {item.duration_seconds !== null
                                    ? `${item.duration_seconds} dtk`
                                    : '-'}
                                </strong>
                              </p>
                              <p className="text-slate-500">
                                Min/Max: {item.score_min ?? '-'}/
                                {item.score_max ?? '-'} • σ:{' '}
                                {item.score_std_dev ?? '-'}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1">
                                {(item.qc_flags ?? []).map((f) => (
                                  <span
                                    key={f}
                                    className="rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-rose-700"
                                  >
                                    {f}
                                  </span>
                                ))}
                              </div>
                              <p className="mt-1 font-semibold text-slate-700">
                                Penalti: +{item.qc_penalty_score}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-block rounded-full px-2.5 py-0.5 font-bold ${
                                  item.quality_status === 'SUSPECT'
                                    ? 'bg-amber-50 text-amber-800'
                                    : 'bg-rose-50 text-rose-800'
                                }`}
                              >
                                {item.quality_status}
                              </span>
                              {item.qc_override_reason && (
                                <p className="mt-1 max-w-xs break-words text-[11px] text-slate-500">
                                  Override: {item.qc_override_reason}
                                </p>
                              )}
                            </td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setOverrideTarget(item);
                                  setOverrideStatus('VALID');
                                  setOverrideReason('');
                                  setOverrideError(null);
                                }}
                                className="min-h-[34px] rounded-lg border border-slate-300 bg-white px-3 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                Override
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Modal Override QC (Accessible + Focus Trap + Scrollable + Escape/Backdrop) */}
      {overrideTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="qc-override-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingOverride) {
              setOverrideTarget(null);
              setOverrideError(null);
            }
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
        >
          <form
            ref={overrideModalRef}
            onSubmit={handleSaveOverride}
            noValidate
            className="flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3
                id="qc-override-title"
                className="text-base font-bold text-slate-900"
              >
                Override Status Quality Control
              </h3>
              <button
                type="button"
                disabled={savingOverride}
                onClick={() => {
                  setOverrideTarget(null);
                  setOverrideError(null);
                }}
                aria-label="Tutup modal override"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
              <p className="break-words text-xs text-slate-600">
                Modul <strong>{overrideTarget.module_code}</strong> • Flags:{' '}
                {(overrideTarget.qc_flags ?? []).join(', ') || '-'} (Penalti +
                {overrideTarget.qc_penalty_score})
              </p>

              {overrideError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{overrideError}</span>
                </div>
              )}

              <div>
                <label
                  htmlFor="qc-override-status"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Keputusan Status Baru
                </label>
                <select
                  id="qc-override-status"
                  value={overrideStatus}
                  onChange={(e) =>
                    setOverrideStatus(e.target.value as 'VALID' | 'EXCLUDED')
                  }
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                >
                  <option value="VALID">VALID (Hitung di Data Bersih)</option>
                  <option value="EXCLUDED">EXCLUDED (Kecualikan)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="qc-override-reason"
                  className="mb-1 block text-xs font-semibold text-slate-700"
                >
                  Alasan Peninjauan (Tercatat di Audit Log)
                </label>
                <textarea
                  id="qc-override-reason"
                  rows={3}
                  value={overrideReason}
                  onChange={(e) => {
                    setOverrideError(null);
                    setOverrideReason(e.target.value);
                  }}
                  required
                  minLength={5}
                  maxLength={300}
                  placeholder="Contoh: Jawaban teks bermakna dan durasi masih wajar."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
                />
              </div>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={savingOverride}
                onClick={() => {
                  setOverrideTarget(null);
                  setOverrideError(null);
                }}
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingOverride}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savingOverride && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {savingOverride ? 'Menyimpan...' : 'Simpan Keputusan'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
