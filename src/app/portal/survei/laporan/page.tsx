'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  FileText,
  Filter,
  Loader2,
  Lock,
  LogIn,
  MessageSquare,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Tag,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  exportSurveyReportToExcel,
  exportSurveyReportToPdf,
} from '@/lib/domain/survei-export';
import {
  EmptyState,
  ErrorState,
  NoSearchResultState,
  PermissionDeniedState,
} from '@/components/ui/state-views';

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

const SUBJECTS_PAGE_SIZE = 15;
const PEER_PAGE_SIZE = 15;
const QUAL_PAGE_SIZE = 20;
const QC_PAGE_SIZE = 15;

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

function formatClassroomLabel(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (!trimmed || trimmed === '-') return '';
  return /^kelas\b/i.test(trimmed) ? trimmed : `Kelas ${trimmed}`;
}

export default function LaporanSurveiPage() {
  const {
    user,
    roles,
    loading: sessionLoading,
    hasPermission,
  } = usePortalSession();
  const canViewReports = hasPermission(PERMISSIONS.SURVEI_REPORT_VIEW);
  const canViewPeerClient = hasPermission(
    PERMISSIONS.SURVEI_REPORT_PEER_SENSITIVE
  );
  const canReviewQcClient = hasPermission(PERMISSIONS.SURVEI_QC_REVIEW);
  const canManage = hasPermission(PERMISSIONS.SURVEI_MANAGE);
  const canViewMonitoring = hasPermission(
    PERMISSIONS.SURVEI_MONITOR_PARTICIPATION
  );

  const [authStatus, setAuthStatus] = useState<
    'ok' | 'unauthenticated' | 'forbidden'
  >('ok');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [periodId, setPeriodId] = useState('');
  const [mode, setMode] = useState<'clean' | 'raw'>('clean');
  const [activeTab, setActiveTab] = useState<ReportTab>('SUMMARY');

  const [summary, setSummary] = useState<SummaryData | null>(null);

  // State tab sekunder & filter/pencarian per tab
  const [tabLoading, setTabLoading] = useState(false);
  const [tabError, setTabError] = useState<string | null>(null);
  const [peerItems, setPeerItems] = useState<PeerGtkItem[]>([]);
  const [qcItems, setQcItems] = useState<QcReviewItem[]>([]);
  const [qualItems, setQualItems] = useState<QualitativeItem[]>([]);
  const [qualThemes, setQualThemes] = useState<string[]>([]);
  const [qualThemeCounts, setQualThemeCounts] = useState<Record<string, number>>(
    {}
  );

  const [subjectSearch, setSubjectSearch] = useState('');
  const [subjectPage, setSubjectPage] = useState(1);
  const [expandedSubjectKey, setExpandedSubjectKey] = useState<string | null>(
    null
  );
  const [showAllWeeklySuggestions, setShowAllWeeklySuggestions] =
    useState(false);

  const [peerSearch, setPeerSearch] = useState('');
  const [peerPage, setPeerPage] = useState(1);

  const [qualGroupFilter, setQualGroupFilter] = useState<
    'ALL' | 'SISWA' | 'GTK' | 'ORANG_TUA'
  >('ALL');
  const [qualThemeFilter, setQualThemeFilter] = useState<string>('ALL');
  const [qualSearch, setQualSearch] = useState('');
  const [qualPage, setQualPage] = useState(1);
  const [busyTagKey, setBusyTagKey] = useState<string | null>(null);

  const [qcStatusFilter, setQcStatusFilter] = useState<
    'ALL' | 'SUSPECT' | 'EXCLUDED'
  >('ALL');
  const [qcSearch, setQcSearch] = useState('');
  const [qcPage, setQcPage] = useState(1);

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
  const summaryReqIdRef = useRef(0);
  const tabReqIdRef = useRef(0);
  const hasLoadedSummaryRef = useRef(false);
  const tagMutatingRef = useRef(false);
  const overrideMutatingRef = useRef(false);
  const backdropMouseDownRef = useRef(false);
  const overrideModalRef = useRef<HTMLFormElement | null>(null);

  useFocusTrap(overrideModalRef, Boolean(overrideTarget));

  const canViewPeer = Boolean(
    summary?.canViewPeerSensitive && canViewPeerClient
  );
  const canReviewQc = Boolean(summary?.canReviewQc && canReviewQcClient);

  const effectiveActiveTab: ReportTab =
    (activeTab === 'PEER_GTK' && !canViewPeer) ||
    (activeTab === 'QC_REVIEW' && !canReviewQc)
      ? 'SUMMARY'
      : activeTab;

  const showToast = useCallback((text: string, type: 'ok' | 'err' = 'ok') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  const closeOverrideModal = useCallback(() => {
    setOverrideTarget(null);
    setOverrideStatus('VALID');
    setOverrideReason('');
    setOverrideError(null);
  }, []);

  const handleAuthHttpFailure = useCallback(
    (res: Response, data: Record<string, unknown>): boolean => {
      if (res.status === 401) {
        clearPortalSessionCache();
        closeOverrideModal();
        setAuthStatus('unauthenticated');
        const msg =
          typeof data?.error === 'string'
            ? data.error
            : 'Sesi login Anda telah berakhir. Silakan masuk kembali.';
        showToast(msg, 'err');
        return true;
      }
      if (res.status === 403) {
        clearPortalSessionCache();
        closeOverrideModal();
        setAuthStatus('forbidden');
        const msg =
          typeof data?.error === 'string'
            ? data.error
            : 'Peran akun Anda tidak memiliki izin untuk mengakses data ini.';
        showToast(msg, 'err');
        return true;
      }
      return false;
    },
    [closeOverrideModal, showToast]
  );

  const loadSummary = useCallback(
    async (fetchMode: 'initial' | 'refresh' = 'refresh') => {
      if (!user || !canViewReports) return;

      summaryAbortRef.current?.abort();
      const controller = new AbortController();
      summaryAbortRef.current = controller;
      const reqId = ++summaryReqIdRef.current;

      if (fetchMode === 'refresh') setRefreshing(true);

      try {
        const qs = new URLSearchParams({ mode });
        if (periodId) qs.set('periodId', periodId);
        const res = await fetch(`/api/survei/reports/summary?${qs.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const json = (await res.json().catch(() => ({}))) as Record<
          string,
          unknown
        >;
        if (reqId !== summaryReqIdRef.current || controller.signal.aborted) {
          return;
        }

        if (handleAuthHttpFailure(res, json)) return;

        if (!res.ok) {
          throw new Error(
            typeof json?.error === 'string'
              ? json.error
              : 'Gagal memuat laporan survei.'
          );
        }

        const parsed = json as unknown as SummaryData;
        hasLoadedSummaryRef.current = true;
        setAuthStatus('ok');
        setSummary(parsed);
        if (typeof parsed.configError === 'string') {
          setError(parsed.configError);
        } else {
          setError(null);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqId !== summaryReqIdRef.current) return;
        setError((err as Error)?.message || 'Gagal terhubung ke server.');
      } finally {
        if (reqId === summaryReqIdRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [user, canViewReports, periodId, mode, handleAuthHttpFailure]
  );

  useEffect(() => {
    if (sessionLoading || !user || !canViewReports) return;
    const t = window.setTimeout(() => {
      void loadSummary(hasLoadedSummaryRef.current ? 'refresh' : 'initial');
    }, 0);
    return () => {
      window.clearTimeout(t);
      summaryAbortRef.current?.abort();
    };
  }, [sessionLoading, user, canViewReports, loadSummary]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      tabAbortRef.current?.abort();
    };
  }, []);

  // Kunci scroll (html & body) & tangkap Escape saat Modal Override QC terbuka
  const hasOpenModal = Boolean(overrideTarget);
  useEffect(() => {
    if (!hasOpenModal) return;

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !overrideMutatingRef.current) {
        closeOverrideModal();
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
  }, [hasOpenModal, closeOverrideModal]);

  const effectivePeriodId = periodId || summary?.selectedPeriod?.id || '';

  const loadSecondaryTab = useCallback(async () => {
    if (!user || !canViewReports || !effectivePeriodId) return;
    if (
      effectiveActiveTab !== 'PEER_GTK' &&
      effectiveActiveTab !== 'QC_REVIEW' &&
      effectiveActiveTab !== 'QUALITATIVE'
    ) {
      return;
    }

    if (effectiveActiveTab === 'PEER_GTK' && !canViewPeer) return;
    if (effectiveActiveTab === 'QC_REVIEW' && !canReviewQc) return;

    tabAbortRef.current?.abort();
    const controller = new AbortController();
    tabAbortRef.current = controller;
    const reqId = ++tabReqIdRef.current;

    setTabLoading(true);
    setTabError(null);

    try {
      let url = '';
      if (effectiveActiveTab === 'PEER_GTK') {
        url = `/api/survei/reports/peer-gtk?periodId=${encodeURIComponent(effectivePeriodId)}&mode=${mode}`;
      } else if (effectiveActiveTab === 'QC_REVIEW') {
        url = `/api/survei/reports/qc-review?periodId=${encodeURIComponent(effectivePeriodId)}&status=ALL`;
      } else {
        url = `/api/survei/reports/qualitative?periodId=${encodeURIComponent(effectivePeriodId)}&mode=${mode}&group=${qualGroupFilter}`;
      }

      const res = await fetch(url, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (reqId !== tabReqIdRef.current || controller.signal.aborted) return;

      if (res.status === 401) {
        clearPortalSessionCache();
        closeOverrideModal();
        setAuthStatus('unauthenticated');
        return;
      }

      // Catatan: 403 pada tab sensitif (PEER_GTK/QC_REVIEW) ditangani terlokalisasi tanpa memblokir seluruh laporan umum jika hanya tab sensitif yang ditolak
      if (res.status === 403) {
        if (
          effectiveActiveTab === 'PEER_GTK' ||
          effectiveActiveTab === 'QC_REVIEW'
        ) {
          setTabError(
            typeof json?.error === 'string'
              ? json.error
              : 'Akses ditolak untuk rincian tab ini.'
          );
          return;
        }
        handleAuthHttpFailure(res, json);
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof json?.error === 'string'
            ? json.error
            : 'Gagal memuat rincian tab laporan.'
        );
      }

      if (effectiveActiveTab === 'PEER_GTK') {
        setPeerItems(
          Array.isArray(json.items) ? (json.items as PeerGtkItem[]) : []
        );
      } else if (effectiveActiveTab === 'QC_REVIEW') {
        setQcItems(
          Array.isArray(json.items) ? (json.items as QcReviewItem[]) : []
        );
      } else {
        setQualItems(
          Array.isArray(json.items) ? (json.items as QualitativeItem[]) : []
        );
        setQualThemes(
          Array.isArray(json.themes) ? (json.themes as string[]) : []
        );
        setQualThemeCounts(
          json.themeCounts && typeof json.themeCounts === 'object'
            ? (json.themeCounts as Record<string, number>)
            : {}
        );
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (reqId !== tabReqIdRef.current) return;
      setTabError((err as Error)?.message || 'Gagal memuat data tab.');
    } finally {
      if (reqId === tabReqIdRef.current) {
        setTabLoading(false);
      }
    }
  }, [
    user,
    canViewReports,
    effectiveActiveTab,
    effectivePeriodId,
    mode,
    qualGroupFilter,
    canViewPeer,
    canReviewQc,
    closeOverrideModal,
    handleAuthHttpFailure,
  ]);

  useEffect(() => {
    if (sessionLoading || !user || !canViewReports) return;
    const t = window.setTimeout(() => {
      void loadSecondaryTab();
    }, 0);
    return () => {
      window.clearTimeout(t);
      tabAbortRef.current?.abort();
    };
  }, [sessionLoading, user, canViewReports, loadSecondaryTab]);

  async function handleToggleTag(item: QualitativeItem, theme: string) {
    if (
      !user ||
      !canViewReports ||
      authStatus !== 'ok' ||
      !effectivePeriodId ||
      tagMutatingRef.current
    ) {
      return;
    }

    const tagKey = `${item.responseId}:${item.questionCode}:${theme}`;
    const hasTag = item.tags.includes(theme);
    tagMutatingRef.current = true;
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
      const json = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (handleAuthHttpFailure(res, json)) return;

      if (res.status === 202 && json?.queuedOffline) {
        showToast(
          typeof json?.message === 'string'
            ? json.message
            : 'Perubahan tag disimpan ke antrean offline.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof json?.error === 'string'
            ? json.error
            : 'Gagal memperbarui tag tema.'
        );
      }

      // Perbarui state lokal secara langsung agar posisi scroll & halaman tetap terjaga
      setQualItems((prev) =>
        prev.map((q) => {
          if (
            q.responseId !== item.responseId ||
            q.questionCode !== item.questionCode
          ) {
            return q;
          }
          const nextTags = hasTag
            ? q.tags.filter((t) => t !== theme)
            : q.tags.includes(theme)
              ? q.tags
              : [...q.tags, theme];
          return { ...q, tags: nextTags };
        })
      );
      setQualThemeCounts((prev) => ({
        ...prev,
        [theme]: Math.max(0, (prev[theme] ?? 0) + (hasTag ? -1 : 1)),
      }));
    } catch (err) {
      showToast((err as Error)?.message || 'Gagal menyimpan tag tema.', 'err');
    } finally {
      tagMutatingRef.current = false;
      setBusyTagKey(null);
    }
  }

  function openOverrideModal(item: QcReviewItem) {
    if (
      !user ||
      !canReviewQc ||
      authStatus !== 'ok' ||
      overrideMutatingRef.current
    ) {
      return;
    }
    setOverrideTarget(item);
    setOverrideStatus(
      item.quality_status === 'EXCLUDED' ? 'VALID' : 'EXCLUDED'
    );
    setOverrideReason(item.qc_override_reason ?? '');
    setOverrideError(null);
  }

  async function handleSaveOverride(e: React.FormEvent) {
    e.preventDefault();
    if (
      !user ||
      !canReviewQc ||
      authStatus !== 'ok' ||
      !overrideTarget ||
      overrideMutatingRef.current
    ) {
      return;
    }

    const trimmedReason = overrideReason.trim();
    if (trimmedReason.length < 5) {
      setOverrideError('Tuliskan alasan peninjauan minimal 5 karakter.');
      return;
    }
    if (trimmedReason.length > 300) {
      setOverrideError('Alasan peninjauan maksimal 300 karakter.');
      return;
    }

    overrideMutatingRef.current = true;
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
      const json = (await res.json().catch(() => ({}))) as Record<
        string,
        unknown
      >;
      if (handleAuthHttpFailure(res, json)) return;

      if (res.status === 202 && json?.queuedOffline) {
        closeOverrideModal();
        showToast(
          typeof json?.message === 'string'
            ? json.message
            : 'Keputusan override QC disimpan ke antrean offline.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof json?.error === 'string'
            ? json.error
            : 'Gagal menyimpan keputusan override.'
        );
      }

      const nextStatusLabel = overrideStatus;
      closeOverrideModal();
      showToast(
        `Status QC respons anonim diperbarui menjadi ${nextStatusLabel}.`
      );
      await Promise.all([loadSummary('refresh'), loadSecondaryTab()]);
    } catch (err) {
      const msg = (err as Error)?.message || 'Gagal menyimpan override QC.';
      setOverrideError(msg);
      showToast(msg, 'err');
    } finally {
      overrideMutatingRef.current = false;
      setSavingOverride(false);
    }
  }

  // Filter & Pagination: Mapel
  const filteredSubjectEvaluations = useMemo(() => {
    const list = summary?.subjectEvaluations ?? [];
    const q = subjectSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter((row) =>
      `${row.subjectName} ${row.teacherName}`.toLowerCase().includes(q)
    );
  }, [summary?.subjectEvaluations, subjectSearch]);

  const subjectTotalPages = Math.max(
    1,
    Math.ceil(filteredSubjectEvaluations.length / SUBJECTS_PAGE_SIZE)
  );
  const safeSubjectPage = Math.min(subjectPage, subjectTotalPages);
  const paginatedSubjects = useMemo(() => {
    const start = (safeSubjectPage - 1) * SUBJECTS_PAGE_SIZE;
    return filteredSubjectEvaluations.slice(start, start + SUBJECTS_PAGE_SIZE);
  }, [filteredSubjectEvaluations, safeSubjectPage]);

  // Filter & Pagination: Peer GTK
  const filteredPeerItems = useMemo(() => {
    const q = peerSearch.trim().toLowerCase();
    if (!q) return peerItems;
    return peerItems.filter((item) =>
      item.teacherName.toLowerCase().includes(q)
    );
  }, [peerItems, peerSearch]);

  const peerTotalPages = Math.max(
    1,
    Math.ceil(filteredPeerItems.length / PEER_PAGE_SIZE)
  );
  const safePeerPage = Math.min(peerPage, peerTotalPages);
  const paginatedPeerItems = useMemo(() => {
    const start = (safePeerPage - 1) * PEER_PAGE_SIZE;
    return filteredPeerItems.slice(start, start + PEER_PAGE_SIZE);
  }, [filteredPeerItems, safePeerPage]);

  // Filter & Pagination: Kualitatif
  const filteredQualItems = useMemo(() => {
    const q = qualSearch.trim().toLowerCase();
    return qualItems.filter((item) => {
      if (qualThemeFilter !== 'ALL' && !item.tags.includes(qualThemeFilter)) {
        return false;
      }
      if (q) {
        const hay =
          `${item.text} ${item.dimension} ${item.segmentLabel} ${item.questionCode}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [qualItems, qualThemeFilter, qualSearch]);

  const qualTotalPages = Math.max(
    1,
    Math.ceil(filteredQualItems.length / QUAL_PAGE_SIZE)
  );
  const safeQualPage = Math.min(qualPage, qualTotalPages);
  const paginatedQualItems = useMemo(() => {
    const start = (safeQualPage - 1) * QUAL_PAGE_SIZE;
    return filteredQualItems.slice(start, start + QUAL_PAGE_SIZE);
  }, [filteredQualItems, safeQualPage]);

  // Filter & Pagination: QC Review
  const filteredQcItems = useMemo(() => {
    const q = qcSearch.trim().toLowerCase();
    return qcItems.filter((item) => {
      if (qcStatusFilter !== 'ALL' && item.quality_status !== qcStatusFilter) {
        return false;
      }
      if (q) {
        const hay =
          `${item.module_code} ${item.respondent_group} ${item.classroom_name_snapshot ?? ''} ${item.gtk_category_snapshot ?? ''} ${(item.qc_flags ?? []).join(' ')} ${item.qc_override_reason ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [qcItems, qcStatusFilter, qcSearch]);

  const qcTotalPages = Math.max(
    1,
    Math.ceil(filteredQcItems.length / QC_PAGE_SIZE)
  );
  const safeQcPage = Math.min(qcPage, qcTotalPages);
  const paginatedQcItems = useMemo(() => {
    const start = (safeQcPage - 1) * QC_PAGE_SIZE;
    return filteredQcItems.slice(start, start + QC_PAGE_SIZE);
  }, [filteredQcItems, safeQcPage]);

  function handleExport(type: 'excel' | 'pdf') {
    if (
      !user ||
      !canViewReports ||
      authStatus !== 'ok' ||
      !summary?.selectedPeriod ||
      !summary.dataHealth
    ) {
      return;
    }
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

  // Gate 1: Verifikasi sesi
  if (sessionLoading) {
    return (
      <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-16 text-sm text-slate-500">
        <Loader2 className="mr-2.5 h-5 w-5 animate-spin text-emerald-600" />
        Memverifikasi sesi dan hak akses laporan survei...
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
            melihat laporan mutu dan triangulasi survei evaluasi 360°.
          </p>
        </div>
        <div className="pt-1">
          <Link
            href="/login?next=/portal/survei/laporan"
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
  if (!canViewReports || authStatus === 'forbidden') {
    return <PermissionDeniedState currentRoles={roles} />;
  }

  const tabs: Array<{ id: ReportTab; label: string }> = [
    { id: 'SUMMARY', label: 'Ringkasan & Dimensi' },
    { id: 'WEEKLY', label: 'Kegiatan Rutin Mingguan' },
    { id: 'TRIANGULATION', label: 'Triangulasi Lintas Responden' },
    { id: 'SUBJECTS', label: 'Evaluasi Mapel' },
    ...(canViewPeer
      ? [{ id: 'PEER_GTK' as const, label: 'Rekap Sejawat Guru' }]
      : []),
    { id: 'QUALITATIVE', label: 'Pemetaan Kualitatif' },
    ...(canReviewQc
      ? [
          {
            id: 'QC_REVIEW' as const,
            label: `Tinjauan QC${
              summary?.dataHealth?.suspectCount
                ? ` (${summary.dataHealth.suspectCount})`
                : ''
            }`,
          },
        ]
      : []),
  ];

  const weeklySuggestions = summary?.weeklyActivities?.suggestions ?? [];
  const displayedWeeklySuggestions = showAllWeeklySuggestions
    ? weeklySuggestions
    : weeklySuggestions.slice(0, 10);

  return (
    <div className="min-w-0 max-w-full space-y-6 overflow-x-clip">
      {/* Toast Notification (z-[60] di atas modal z-50 & bottom nav mobile) */}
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

      {/* Header & Navigasi Cepat */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="flex items-start gap-2.5 text-lg font-bold leading-tight text-slate-900 sm:items-center sm:text-xl">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600">
              <Award className="h-5 w-5" />
            </span>
            <span className="break-words">
              Laporan Mutu &amp; Triangulasi Survei Evaluasi
            </span>
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
            Dashboard Evaluasi Diri Sekolah/Madrasah (EDS/EDM) anonim lengkap
            dengan penyaringan Quality Control 4-Lapis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <Link
              href="/portal/survei/manajemen"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40"
            >
              <Settings className="h-3.5 w-3.5 text-emerald-600" />
              <span>Manajemen</span>
            </Link>
          )}
          {canViewMonitoring && (
            <Link
              href="/portal/survei/monitoring"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:border-emerald-300 hover:bg-emerald-50/40"
            >
              <UserCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>Monitoring</span>
            </Link>
          )}
          <button
            type="button"
            disabled={
              !summary?.selectedPeriod ||
              !summary?.dataHealth ||
              loading ||
              refreshing
            }
            onClick={() => handleExport('pdf')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>
          <button
            type="button"
            disabled={
              !summary?.selectedPeriod ||
              !summary?.dataHealth ||
              loading ||
              refreshing
            }
            onClick={() => handleExport('excel')}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"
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
            aria-busy={refreshing || undefined}
            aria-label="Muat ulang laporan"
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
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
            disabled={loading || (summary?.periods ?? []).length === 0}
            onChange={(e) => {
              closeOverrideModal();
              setPeriodId(e.target.value);
              setExpandedSubjectKey(null);
              setSubjectSearch('');
              setSubjectPage(1);
              setPeerSearch('');
              setPeerPage(1);
              setQualSearch('');
              setQualPage(1);
              setQcSearch('');
              setQcPage(1);
              setShowAllWeeklySuggestions(false);
            }}
            className="min-h-[42px] w-full max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base font-semibold text-slate-800 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 disabled:bg-slate-50 disabled:text-slate-400 sm:max-w-md sm:text-sm"
          >
            {loading ? (
              <option value="">Memuat periode...</option>
            ) : (summary?.periods ?? []).length === 0 ? (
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
          <div
            role="group"
            aria-label="Mode penyaringan Quality Control"
            className="grid grid-cols-2 rounded-xl border border-slate-300 bg-slate-100 p-0.5 text-xs font-semibold sm:inline-flex"
          >
            <button
              type="button"
              aria-pressed={mode === 'clean'}
              onClick={() => {
                setMode('clean');
                setSubjectPage(1);
                setPeerPage(1);
                setQualPage(1);
              }}
              className={`min-h-[38px] rounded-lg px-3 py-1.5 transition ${
                mode === 'clean'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Data Bersih (VALID)
            </button>
            <button
              type="button"
              aria-pressed={mode === 'raw'}
              onClick={() => {
                setMode('raw');
                setSubjectPage(1);
                setPeerPage(1);
                setQualPage(1);
              }}
              className={`min-h-[38px] rounded-lg px-3 py-1.5 transition ${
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

      {error && summary && (
        <ErrorState
          compact
          title="Perhatian Koneksi / Konfigurasi"
          message={error}
          onRetry={() => {
            void loadSummary('refresh');
            void loadSecondaryTab();
          }}
          retrying={refreshing}
        />
      )}

      {/* Ringkasan Kesehatan Data (Skeleton saat loading awal, KPI saat siap) */}
      {loading && !summary ? (
        <div
          aria-label="Memuat ringkasan kesehatan data"
          className="grid grid-cols-2 gap-3 lg:grid-cols-5"
        >
          {[0, 1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className={`animate-pulse rounded-2xl border border-slate-200 bg-white p-4 space-y-2 ${
                idx === 4 ? 'col-span-2 lg:col-span-1' : ''
              }`}
            >
              <div className="h-3 w-1/2 rounded bg-slate-200" />
              <div className="h-7 w-1/3 rounded bg-slate-200" />
              <div className="h-3 w-2/3 rounded bg-slate-100" />
            </div>
          ))}
        </div>
      ) : (
        summary?.dataHealth && (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-xs font-medium text-slate-500">
                Indeks Mutu ({mode === 'clean' ? 'Bersih' : 'Mentah'})
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-slate-900">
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
              <p className="mt-1 text-2xl font-bold tabular-nums text-emerald-900">
                {summary.dataHealth.validCount}
              </p>
              <p className="text-xs tabular-nums text-emerald-700">
                {summary.dataHealth.validPct}% dari{' '}
                {summary.dataHealth.totalResponses} respons
              </p>
            </div>

            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4">
              <p className="text-xs font-medium text-amber-700">
                Data Health: SUSPECT
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-amber-900">
                {summary.dataHealth.suspectCount}
              </p>
              <p className="text-xs tabular-nums text-amber-700">
                {summary.dataHealth.suspectPct}% (antrean tinjauan)
              </p>
            </div>

            <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4">
              <p className="text-xs font-medium text-rose-700">
                Data Health: EXCLUDED
              </p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-rose-900">
                {summary.dataHealth.excludedCount}
              </p>
              <p className="text-xs tabular-nums text-rose-700">
                {summary.dataHealth.excludedPct}% (dikecualikan)
              </p>
            </div>

            <div className="col-span-2 rounded-2xl border border-slate-200 bg-white p-4 lg:col-span-1">
              <p className="text-xs font-medium text-slate-500">
                Responden Tuntas
              </p>
              <div className="mt-1.5 grid grid-cols-3 gap-1 text-xs font-semibold tabular-nums text-slate-800 lg:grid-cols-1 lg:space-y-0.5">
                <p>Siswa: {summary.dataHealth.completionCounts.siswaTuntas}</p>
                <p>GTK: {summary.dataHealth.completionCounts.gtkTuntas}</p>
                <p>Ortu: {summary.dataHealth.completionCounts.ortuTuntas}</p>
              </div>
            </div>
          </div>
        )
      )}

      {/* Navigation Tabs (Swipeable on Mobile, Wrap on Desktop) */}
      <div
        role="tablist"
        aria-label="Bagian laporan survei"
        className="no-scrollbar flex gap-1.5 overflow-x-auto border-b border-slate-200 pb-3 sm:flex-wrap"
      >
        {tabs.map((tab) => {
          const active = effectiveActiveTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                closeOverrideModal();
                setActiveTab(tab.id);
              }}
              className={`min-h-[40px] shrink-0 whitespace-nowrap rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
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

      {loading && !summary ? (
        <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-14 text-sm text-slate-500">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
          Memuat laporan evaluasi...
        </div>
      ) : error && !summary ? (
        <ErrorState
          title="Gagal Memuat Laporan Evaluasi"
          message={error}
          onRetry={() => void loadSummary('refresh')}
          retrying={refreshing}
        />
      ) : !summary?.selectedPeriod ? (
        <EmptyState
          icon={<ClipboardCheck className="h-6 w-6" />}
          title="Belum Ada Periode Survei"
          description="Buat dan buka periode survei terlebih dahulu di Manajemen Periode untuk melihat laporan mutu dan triangulasi."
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
        />
      ) : (
        <>
          {/* TAB 1: RINGKASAN & DIMENSI */}
          {effectiveActiveTab === 'SUMMARY' && (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              {(summary.dimensionScores ?? []).length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    title="Belum Ada Skor Dimensi"
                    description="Belum ada respons yang masuk pada mode penyaringan QC yang dipilih."
                    compact
                  />
                </div>
              ) : (
                <>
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
                            <p className="text-lg font-bold tabular-nums text-slate-900">
                              {row.avg !== null ? row.avg.toFixed(2) : '-'}
                            </p>
                            <p className="text-[11px] tabular-nums text-slate-500">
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
                          <p className="text-xs text-slate-400">
                            Belum ada data
                          </p>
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
                            <td className="whitespace-nowrap px-4 py-3">
                              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
                                {row.respondentGroup}
                              </span>
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-900">
                              {row.dimension}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-600">
                              {row.responseCount}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 font-bold tabular-nums text-slate-900">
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
                </>
              )}
            </div>
          )}

          {/* TAB 2: KEGIATAN RUTIN MINGGUAN */}
          {effectiveActiveTab === 'WEEKLY' && summary.weeklyActivities && (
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
                    <p className="text-3xl font-bold tabular-nums text-slate-900">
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <MessageSquare className="h-4 w-4 shrink-0 text-emerald-600" />
                    <span>
                      Saran Perbaikan Kegiatan Mingguan (Kode S-K13 — Anonim)
                    </span>
                  </h3>
                  {weeklySuggestions.length > 0 && (
                    <span className="text-xs font-medium tabular-nums text-slate-500">
                      {weeklySuggestions.length} saran masuk
                    </span>
                  )}
                </div>
                {weeklySuggestions.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Belum ada saran masuk untuk kegiatan mingguan.
                  </p>
                ) : (
                  <>
                    <ul className="space-y-2">
                      {displayedWeeklySuggestions.map((text, idx) => (
                        <li
                          key={idx}
                          className="break-words rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-slate-700"
                        >
                          “{text}”
                        </li>
                      ))}
                    </ul>
                    {weeklySuggestions.length > 10 && (
                      <button
                        type="button"
                        onClick={() => setShowAllWeeklySuggestions((v) => !v)}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
                      >
                        <span>
                          {showAllWeeklySuggestions
                            ? 'Tampilkan Ringkas (10 saran)'
                            : `Tampilkan Semua (${weeklySuggestions.length} saran)`}
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: TRIANGULASI LINTAS RESPONDEN */}
          {effectiveActiveTab === 'TRIANGULATION' && summary.triangulation && (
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
                          <span className="tabular-nums">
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
                          <span className="tabular-nums">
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

          {/* TAB 4: EVALUASI MAPEL (Search + Pagination + Expandable Saran Anonim) */}
          {effectiveActiveTab === 'SUBJECTS' && (
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-col gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2 text-xs text-slate-600">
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
                {(summary.subjectEvaluations ?? []).length > 0 && (
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={subjectSearch}
                      onChange={(e) => {
                        setSubjectSearch(e.target.value);
                        setSubjectPage(1);
                      }}
                      placeholder="Cari mapel / guru..."
                      aria-label="Cari evaluasi mata pelajaran"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-10 py-1.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:text-xs"
                    />
                    {subjectSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setSubjectSearch('');
                          setSubjectPage(1);
                        }}
                        aria-label="Hapus pencarian mapel"
                        className="absolute right-1.5 top-1/2 flex min-h-[32px] min-w-[32px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {(summary.subjectEvaluations ?? []).length === 0 ? (
                <div className="p-6">
                  <EmptyState
                    title="Belum Ada Data Evaluasi Mapel"
                    description="Belum ada respons evaluasi mata pelajaran siswa pada periode dan mode QC ini."
                    compact
                  />
                </div>
              ) : filteredSubjectEvaluations.length === 0 ? (
                <div className="p-6">
                  <NoSearchResultState
                    query={subjectSearch}
                    title="Mata Pelajaran Tidak Ditemukan"
                    onReset={() => {
                      setSubjectSearch('');
                      setSubjectPage(1);
                    }}
                    resetLabel="Reset Pencarian"
                    compact
                  />
                </div>
              ) : (
                <>
                  {/* Mobile Cards (< md) */}
                  <div className="divide-y divide-slate-100 md:hidden">
                    {paginatedSubjects.map((row) => {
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
                                <p className="text-base font-bold tabular-nums text-slate-900">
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
                                  aria-expanded={expanded}
                                  onClick={() =>
                                    setExpandedSubjectKey(
                                      expanded ? null : rowKey
                                    )
                                  }
                                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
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
                        {paginatedSubjects.map((row) => {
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
                              <td className="whitespace-nowrap px-4 py-3 tabular-nums text-slate-600">
                                {row.respondentCount}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3 font-bold tabular-nums text-slate-900">
                                {row.kAnonymityHidden ? (
                                  <span className="text-xs font-normal text-slate-400">
                                    Tersembunyi (&lt; K-Anon)
                                  </span>
                                ) : (
                                  row.avgScore?.toFixed(2) ?? '-'
                                )}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3">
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
                                      aria-expanded={expanded}
                                      onClick={() =>
                                        setExpandedSubjectKey(
                                          expanded ? null : rowKey
                                        )
                                      }
                                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"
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

                  {subjectTotalPages > 1 && (
                    <nav
                      aria-label="Navigasi halaman evaluasi mapel"
                      className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <p className="text-xs tabular-nums text-slate-600">
                        Halaman <strong>{safeSubjectPage}</strong> dari{' '}
                        <strong>{subjectTotalPages}</strong> (
                        {filteredSubjectEvaluations.length} mapel)
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safeSubjectPage <= 1}
                          onClick={() =>
                            setSubjectPage((p) => Math.max(1, p - 1))
                          }
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-4 w-4" />
                          <span>Sebelumnya</span>
                        </button>
                        <button
                          type="button"
                          disabled={safeSubjectPage >= subjectTotalPages}
                          onClick={() =>
                            setSubjectPage((p) =>
                              Math.min(subjectTotalPages, p + 1)
                            )
                          }
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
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
          )}

          {/* TAB 5: REKAP SEJAWAT GURU (SENSITIF) */}
          {effectiveActiveTab === 'PEER_GTK' && canViewPeer && (
            <div className="space-y-3">
              <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Akses Terbatas (Kepala Lembaga, Superadmin, Operator): hanya
                    menampilkan skor rata-rata agregat per Guru dan umpan
                    balik anonim tanpa identitas pemberi nilai.
                  </span>
                </div>
                {peerItems.length > 0 && (
                  <div className="relative w-full shrink-0 sm:w-60">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={peerSearch}
                      onChange={(e) => {
                        setPeerSearch(e.target.value);
                        setPeerPage(1);
                      }}
                      placeholder="Cari nama guru..."
                      aria-label="Cari rekap sejawat guru"
                      className="min-h-[38px] w-full rounded-xl border border-amber-200 bg-white pl-9 pr-9 py-1.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:text-xs"
                    />
                    {peerSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setPeerSearch('');
                          setPeerPage(1);
                        }}
                        aria-label="Hapus pencarian guru"
                        className="absolute right-1.5 top-1/2 flex min-h-[30px] min-w-[30px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {tabLoading ? (
                <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
                  Memuat rekap penilaian rekan sejawat...
                </div>
              ) : tabError ? (
                <ErrorState
                  compact
                  title="Gagal Memuat Rekap Sejawat"
                  message={tabError}
                  onRetry={() => void loadSecondaryTab()}
                  retrying={tabLoading}
                />
              ) : peerItems.length === 0 ? (
                <EmptyState
                  title="Belum Ada Data Penilaian Sejawat"
                  description="Belum ada data penilaian rekan sejawat pada periode dan mode ini."
                  compact
                />
              ) : filteredPeerItems.length === 0 ? (
                <NoSearchResultState
                  query={peerSearch}
                  title="Guru Tidak Ditemukan"
                  onReset={() => {
                    setPeerSearch('');
                    setPeerPage(1);
                  }}
                  resetLabel="Reset Pencarian"
                  compact
                />
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4">
                    {paginatedPeerItems.map((item) => (
                      <div
                        key={item.teacherId}
                        className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3 sm:p-5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
                              <Users className="h-4 w-4 shrink-0 text-emerald-600" />
                              <span className="break-words">
                                {item.teacherName}
                              </span>
                            </h3>
                            <p className="text-xs tabular-nums text-slate-500">
                              Jumlah Penilai Valid: {item.raterCount} rekan guru
                            </p>
                          </div>
                          {item.kAnonymityHidden ? (
                            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-500">
                              Tersembunyi (Sampel &lt; K-Anonymity)
                            </span>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="text-xl font-bold tabular-nums text-slate-900">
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
                                  <p className="font-bold tabular-nums text-slate-900">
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

                  {peerTotalPages > 1 && (
                    <nav
                      aria-label="Navigasi halaman rekap sejawat guru"
                      className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <p className="text-xs tabular-nums text-slate-600">
                        Halaman <strong>{safePeerPage}</strong> dari{' '}
                        <strong>{peerTotalPages}</strong> (
                        {filteredPeerItems.length} guru)
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safePeerPage <= 1}
                          onClick={() => setPeerPage((p) => Math.max(1, p - 1))}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-4 w-4" />
                          <span>Sebelumnya</span>
                        </button>
                        <button
                          type="button"
                          disabled={safePeerPage >= peerTotalPages}
                          onClick={() =>
                            setPeerPage((p) => Math.min(peerTotalPages, p + 1))
                          }
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <span>Berikutnya</span>
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </nav>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 6: PEMETAAN KUALITATIF */}
          {effectiveActiveTab === 'QUALITATIVE' && (
            <div className="space-y-4">
              <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Filter className="mr-1 h-4 w-4 text-slate-400" />
                    {(['ALL', 'SISWA', 'GTK', 'ORANG_TUA'] as const).map(
                      (g) => (
                        <button
                          key={g}
                          type="button"
                          aria-pressed={qualGroupFilter === g}
                          onClick={() => {
                            setQualGroupFilter(g);
                            setQualPage(1);
                          }}
                          className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                            qualGroupFilter === g
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {g === 'ALL' ? 'Semua Responden' : g}
                        </button>
                      )
                    )}
                  </div>

                  <div className="relative w-full lg:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={qualSearch}
                      onChange={(e) => {
                        setQualSearch(e.target.value);
                        setQualPage(1);
                      }}
                      placeholder="Cari teks masukan / dimensi..."
                      aria-label="Cari masukan kualitatif"
                      className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-10 py-1.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:text-xs"
                    />
                    {qualSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setQualSearch('');
                          setQualPage(1);
                        }}
                        aria-label="Hapus pencarian kualitatif"
                        className="absolute right-1.5 top-1/2 flex min-h-[32px] min-w-[32px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    aria-pressed={qualThemeFilter === 'ALL'}
                    onClick={() => {
                      setQualThemeFilter('ALL');
                      setQualPage(1);
                    }}
                    className={`min-h-[36px] rounded-full px-3 py-1 text-xs font-semibold transition ${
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
                      aria-pressed={qualThemeFilter === theme}
                      onClick={() => {
                        setQualThemeFilter(theme);
                        setQualPage(1);
                      }}
                      className={`min-h-[36px] rounded-full px-3 py-1 text-xs font-semibold tabular-nums transition ${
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
                <ErrorState
                  compact
                  title="Gagal Memuat Pemetaan Kualitatif"
                  message={tabError}
                  onRetry={() => void loadSecondaryTab()}
                  retrying={tabLoading}
                />
              ) : filteredQualItems.length === 0 ? (
                qualItems.length === 0 ? (
                  <EmptyState
                    title="Belum Ada Isian Kualitatif"
                    description="Belum ada masukan atau refleksi teks pada kelompok responden ini."
                    compact
                  />
                ) : (
                  <NoSearchResultState
                    query={qualSearch}
                    title="Tidak Ada Isian yang Cocok"
                    onReset={() => {
                      setQualThemeFilter('ALL');
                      setQualSearch('');
                      setQualPage(1);
                    }}
                    resetLabel="Reset Filter Tema & Pencarian"
                    compact
                  />
                )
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
                          {mode === 'raw' && item.qualityStatus !== 'VALID' && (
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                item.qualityStatus === 'SUSPECT'
                                  ? 'bg-amber-50 text-amber-800'
                                  : 'bg-rose-50 text-rose-800'
                              }`}
                            >
                              {item.qualityStatus}
                            </span>
                          )}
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
                                aria-pressed={tagged}
                                disabled={Boolean(busyTagKey)}
                                onClick={() =>
                                  void handleToggleTag(item, theme)
                                }
                                className={`min-h-[34px] rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:opacity-50 ${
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
                    <nav
                      aria-label="Navigasi halaman masukan kualitatif"
                      className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <p className="text-xs tabular-nums text-slate-600">
                        Halaman <strong>{safeQualPage}</strong> dari{' '}
                        <strong>{qualTotalPages}</strong> (
                        {filteredQualItems.length} masukan)
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safeQualPage <= 1}
                          onClick={() => setQualPage((p) => Math.max(1, p - 1))}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-4 w-4" />
                          <span>Sebelumnya</span>
                        </button>
                        <button
                          type="button"
                          disabled={safeQualPage >= qualTotalPages}
                          onClick={() =>
                            setQualPage((p) => Math.min(qualTotalPages, p + 1))
                          }
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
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
          )}

          {/* TAB 7: TINJAUAN KUALITAS (QC REVIEW) */}
          {effectiveActiveTab === 'QC_REVIEW' && canReviewQc && (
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

              {qcItems.length > 0 && (
                <div className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap gap-1.5">
                    {(['ALL', 'SUSPECT', 'EXCLUDED'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        aria-pressed={qcStatusFilter === st}
                        onClick={() => {
                          setQcStatusFilter(st);
                          setQcPage(1);
                        }}
                        className={`min-h-[36px] rounded-xl px-3 py-1 text-xs font-semibold transition ${
                          qcStatusFilter === st
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {st === 'ALL' ? 'Semua' : st}
                      </button>
                    ))}
                  </div>
                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={qcSearch}
                      onChange={(e) => {
                        setQcSearch(e.target.value);
                        setQcPage(1);
                      }}
                      placeholder="Cari modul / flag / kelas..."
                      aria-label="Cari antrean tinjauan QC"
                      className="min-h-[38px] w-full rounded-xl border border-slate-300 bg-white pl-9 pr-9 py-1.5 text-base text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:text-xs"
                    />
                    {qcSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setQcSearch('');
                          setQcPage(1);
                        }}
                        aria-label="Hapus pencarian QC"
                        className="absolute right-1.5 top-1/2 flex min-h-[30px] min-w-[30px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {tabLoading ? (
                <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-12 text-sm text-slate-500">
                  <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-600" />
                  Memuat daftar tinjauan Quality Control...
                </div>
              ) : tabError ? (
                <ErrorState
                  compact
                  title="Gagal Memuat Tinjauan Quality Control"
                  message={tabError}
                  onRetry={() => void loadSecondaryTab()}
                  retrying={tabLoading}
                />
              ) : qcItems.length === 0 ? (
                <EmptyState
                  icon={<CheckCircle2 className="h-6 w-6" />}
                  title="Antrean Quality Control Bersih"
                  description="Tidak ada respons berstatus SUSPECT atau EXCLUDED pada periode ini."
                  compact
                />
              ) : filteredQcItems.length === 0 ? (
                <NoSearchResultState
                  query={qcSearch}
                  title="Tidak Ada Respons QC yang Cocok"
                  onReset={() => {
                    setQcStatusFilter('ALL');
                    setQcSearch('');
                    setQcPage(1);
                  }}
                  resetLabel="Reset Filter QC"
                  compact
                />
              ) : (
                <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                  {/* Mobile Cards (< md) */}
                  <div className="divide-y divide-slate-100 md:hidden">
                    {paginatedQcItems.map((item) => {
                      const roomLabel = formatClassroomLabel(
                        item.classroom_name_snapshot
                      );
                      return (
                        <div key={item.id} className="space-y-2.5 p-4 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900">
                                {item.module_code}
                              </p>
                              <p className="text-slate-500">
                                {item.respondent_group}
                                {item.gtk_category_snapshot
                                  ? ` (${item.gtk_category_snapshot})`
                                  : ''}
                                {roomLabel ? ` • ${roomLabel}` : ''}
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
                            {item.attention_check_passed === false && (
                              <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                                AC GAGAL
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-slate-600">
                            <span className="tabular-nums">
                              Durasi:{' '}
                              <strong>
                                {item.duration_seconds !== null
                                  ? `${item.duration_seconds} dtk`
                                  : '-'}
                              </strong>{' '}
                              • Avg:{' '}
                              <strong>
                                {item.numeric_avg !== null
                                  ? Number(item.numeric_avg).toFixed(2)
                                  : '-'}
                              </strong>{' '}
                              • Penalti: <strong>+{item.qc_penalty_score}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() => openOverrideModal(item)}
                              className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Override
                            </button>
                          </div>

                          {item.qc_override_reason && (
                            <p className="break-words text-[11px] text-slate-500">
                              Override
                              {item.qc_overridden_by_name_snapshot
                                ? ` (${item.qc_overridden_by_name_snapshot})`
                                : ''}
                              : {item.qc_override_reason}
                            </p>
                          )}
                        </div>
                      );
                    })}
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
                        {paginatedQcItems.map((item) => {
                          const roomLabel = formatClassroomLabel(
                            item.classroom_name_snapshot
                          );
                          return (
                            <tr key={item.id} className="hover:bg-slate-50/70">
                              <td className="px-4 py-3">
                                <p className="font-bold text-slate-900">
                                  {item.module_code}
                                </p>
                                <p className="text-slate-500">
                                  {item.respondent_group}
                                  {item.gtk_category_snapshot
                                    ? ` (${item.gtk_category_snapshot})`
                                    : ''}
                                  {roomLabel ? ` • ${roomLabel}` : ''}
                                  {' • '}
                                  {item.submitted_date}
                                </p>
                              </td>
                              <td className="px-4 py-3 tabular-nums text-slate-700">
                                <p>
                                  Durasi:{' '}
                                  <strong>
                                    {item.duration_seconds !== null
                                      ? `${item.duration_seconds} dtk`
                                      : '-'}
                                  </strong>{' '}
                                  • Avg:{' '}
                                  <strong>
                                    {item.numeric_avg !== null
                                      ? Number(item.numeric_avg).toFixed(2)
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
                                  {item.attention_check_passed === false && (
                                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                                      AC GAGAL
                                    </span>
                                  )}
                                </div>
                                <p className="mt-1 font-semibold tabular-nums text-slate-700">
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
                                    Override
                                    {item.qc_overridden_by_name_snapshot
                                      ? ` (${item.qc_overridden_by_name_snapshot})`
                                      : ''}
                                    : {item.qc_override_reason}
                                  </p>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-4 py-3">
                                <button
                                  type="button"
                                  onClick={() => openOverrideModal(item)}
                                  className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"
                                >
                                  Override
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {qcTotalPages > 1 && (
                    <nav
                      aria-label="Navigasi halaman tinjauan QC"
                      className="flex flex-col gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <p className="text-xs tabular-nums text-slate-600">
                        Halaman <strong>{safeQcPage}</strong> dari{' '}
                        <strong>{qcTotalPages}</strong> (
                        {filteredQcItems.length} item)
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={safeQcPage <= 1}
                          onClick={() => setQcPage((p) => Math.max(1, p - 1))}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-4 w-4" />
                          <span>Sebelumnya</span>
                        </button>
                        <button
                          type="button"
                          disabled={safeQcPage >= qcTotalPages}
                          onClick={() =>
                            setQcPage((p) => Math.min(qcTotalPages, p + 1))
                          }
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <span>Berikutnya</span>
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </nav>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Modal Override QC (Accessible + Focus Trap + Scrollable + Escape/Safe Backdrop) */}
      {overrideTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="qc-override-title"
          aria-describedby="qc-override-desc"
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.target === e.currentTarget;
          }}
          onClick={(e) => {
            if (
              backdropMouseDownRef.current &&
              e.target === e.currentTarget &&
              !overrideMutatingRef.current
            ) {
              closeOverrideModal();
            }
            backdropMouseDownRef.current = false;
          }}
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto overscroll-contain bg-slate-900/50 p-3 backdrop-blur-[1px] sm:p-4"
        >
          <form
            ref={overrideModalRef}
            onSubmit={handleSaveOverride}
            noValidate
            className="my-auto flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="min-w-0">
                <h3
                  id="qc-override-title"
                  className="text-base font-bold text-slate-900"
                >
                  Override Status Quality Control
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Status saat ini: <strong>{overrideTarget.quality_status}</strong>
                </p>
              </div>
              <button
                type="button"
                disabled={savingOverride}
                onClick={closeOverrideModal}
                aria-label="Tutup modal override"
                className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-3.5 overflow-y-auto overscroll-contain px-5 py-4">
              <p
                id="qc-override-desc"
                className="break-words text-xs text-slate-600"
              >
                Modul <strong>{overrideTarget.module_code}</strong> • Flags:{' '}
                {(overrideTarget.qc_flags ?? []).join(', ') || '-'} (Penalti +
                {overrideTarget.qc_penalty_score})
              </p>

              {overrideTarget.qc_overridden_by_name_snapshot && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <span>
                    Sebelumnya ditinjau oleh{' '}
                    <strong>
                      {overrideTarget.qc_overridden_by_name_snapshot}
                    </strong>
                    .
                  </span>
                </div>
              )}

              {overrideError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="break-words">{overrideError}</span>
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
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:text-sm"
                >
                  <option value="VALID">VALID (Hitung di Data Bersih)</option>
                  <option value="EXCLUDED">EXCLUDED (Kecualikan)</option>
                </select>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="qc-override-reason"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Alasan Peninjauan (Tercatat di Audit Log)
                  </label>
                  <span className="text-[11px] tabular-nums text-slate-400">
                    {overrideReason.trim().length}/300
                  </span>
                </div>
                <textarea
                  id="qc-override-reason"
                  rows={3}
                  value={overrideReason}
                  aria-invalid={Boolean(overrideError) || undefined}
                  onChange={(e) => {
                    setOverrideError(null);
                    setOverrideReason(e.target.value);
                  }}
                  required
                  minLength={5}
                  maxLength={300}
                  placeholder="Contoh: Jawaban teks bermakna dan durasi masih wajar."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 sm:text-sm"
                />
              </div>
            </div>

            <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-slate-100 px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={savingOverride}
                onClick={closeOverrideModal}
                className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                aria-busy={savingOverride || undefined}
                disabled={savingOverride}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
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
