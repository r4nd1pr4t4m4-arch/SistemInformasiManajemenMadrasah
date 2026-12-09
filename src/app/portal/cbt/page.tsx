'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Award,
  BarChart3,
  BookOpenCheck,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  IdCard,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  LogIn,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import {
  CBT_EXAM_CATEGORY_LABELS,
  type CbtAdminLogRow,
  type CbtExamCategory,
} from '@/lib/cbt/types';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { NoSearchResultState, PermissionDeniedState } from '@/components/ui/state-views';
import {
  getCbtExamStatusMeta,
  getCbtInputPeriodStatus,
} from '@/lib/cbt/dashboard-helpers';

interface TodayExamItem {
  id: string;
  title: string;
  category: string;
  subject_name: string;
  start_at: string;
  end_at: string;
  duration_minutes: number;
  status: string;
  require_pin: boolean;
  exam_pin: string | null;
  can_manage?: boolean;
}

interface DashboardResponse {
  ok: boolean;
  configured: boolean;
  message?: string;
  crypto?: { sessionSecretOk: boolean; encryptionKeyOk: boolean };
  roleContext?: {
    isAdmin: boolean;
    isSupervisor: boolean;
    isCommittee: boolean;
    primaryRole: string;
    fullName?: string;
  };
  permissions?: {
    canManageParticipants: boolean;
    canManageTeacherModules: boolean;
    canMonitor: boolean;
    canManageConfig: boolean;
  };
  statsScope?: 'ALL' | 'TEACHER_SCOPED';
  institutionName?: string | null;
  stats: {
    totalExams: number;
    activeExams: number;
    examsToday: number;
    totalParticipants: number;
    blockedParticipants: number;
    inProgressAttempts: number;
    pendingEssayAttempts: number;
    mediaAssetsCount: number;
  };
  todayExams?: TodayExamItem[];
  todayExamsTotal?: number;
  config: {
    app_title: string;
    app_subtitle: string;
    question_input_start_at: string | null;
    question_input_end_at: string | null;
    show_exam_result: boolean;
    max_violations: number;
  } | null;
  recentLogs: Array<Omit<CbtAdminLogRow, 'metadata_json'> & { metadata_json?: Record<string, unknown> }>;
  partialWarning?: string;
  serverTime?: string;
}

type ExamStatusFilter = 'ALL' | 'ACTIVE' | 'DRAFT' | 'CLOSED';

const EXAMS_PER_PAGE = 6;

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });
}

function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  });
}

function getCategoryLabel(cat: string): string {
  return CBT_EXAM_CATEGORY_LABELS[cat as CbtExamCategory] || cat;
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const text = await res.text();
    if (!text) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Lanjut ke fallback textarea di bawah
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function CbtDashboardPage() {
  const {
    user: sessionUser,
    roles,
    loading: sessionLoading,
    hasPermission,
  } = usePortalSession();

  const canViewDashboard =
    !sessionLoading && Boolean(sessionUser) && hasPermission(PERMISSIONS.CBT_DASHBOARD_VIEW);

  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<'ok' | 'unauthenticated' | 'forbidden'>('ok');
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPinId, setCopiedPinId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  // Filter & pagination state for Today Exams
  const [examStatusFilter, setExamStatusFilter] = useState<ExamStatusFilter>('ALL');
  const [examSearch, setExamSearch] = useState('');
  const [examPage, setExamPage] = useState(1);

  // Modals
  const [selectedExam, setSelectedExam] = useState<TodayExamItem | null>(null);
  const [modalPinCopied, setModalPinCopied] = useState(false);
  const [copyLinkModalOpen, setCopyLinkModalOpen] = useState(false);
  const [modalLinkCopied, setModalLinkCopied] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);
  const refreshingRef = useRef(false);
  const copyLinkTimerRef = useRef<number | null>(null);
  const copyPinTimerRef = useRef<number | null>(null);
  const modalPinTimerRef = useRef<number | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  const examModalRef = useRef<HTMLDivElement>(null);
  const copyLinkModalRef = useRef<HTMLDivElement>(null);
  useFocusTrap(examModalRef, Boolean(selectedExam));
  useFocusTrap(copyLinkModalRef, copyLinkModalOpen);

  const closeAllModals = useCallback(() => {
    setSelectedExam(null);
    setModalPinCopied(false);
    setCopyLinkModalOpen(false);
    setModalLinkCopied(false);
  }, []);

  const showTransientFeedback = useCallback((type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setFeedback(null);
      feedbackTimerRef.current = null;
    }, 3200);
  }, []);

  const loadDashboard = useCallback(
    async (isManualRefresh = false) => {
      if (isManualRefresh && refreshingRef.current) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqId = ++requestIdRef.current;

      if (isManualRefresh || hasLoadedOnceRef.current) {
        refreshingRef.current = true;
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);

      try {
        const res = await fetch('/api/cbt/dashboard', {
          cache: 'no-store',
          signal: controller.signal,
        });

        const parsed = await parseJsonSafe(res);
        if (reqId !== requestIdRef.current) return;

        if (res.status === 401) {
          clearPortalSessionCache();
          setData(null);
          closeAllModals();
          setAuthStatus('unauthenticated');
          setError(
            typeof parsed?.error === 'string'
              ? parsed.error
              : 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
          );
          return;
        }

        if (res.status === 403) {
          setData(null);
          closeAllModals();
          setAuthStatus('forbidden');
          setError(
            typeof parsed?.error === 'string'
              ? parsed.error
              : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk membuka Dashboard CBT.'
          );
          return;
        }

        if (!parsed) {
          setError(`Server mengembalikan respons tidak terduga (HTTP ${res.status}).`);
          return;
        }

        const json = parsed as unknown as DashboardResponse & { error?: string };
        if (!res.ok) {
          setError(json.error || `Gagal memuat dashboard CBT (HTTP ${res.status}).`);
          return;
        }

        hasLoadedOnceRef.current = true;
        setAuthStatus('ok');
        setData(json);
        setLastUpdated(
          new Date().toLocaleTimeString('id-ID', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            timeZone: 'Asia/Jakarta',
          })
        );
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqId !== requestIdRef.current) return;
        setError('Tidak dapat terhubung ke server. Periksa koneksi jaringan Anda.');
      } finally {
        if (reqId === requestIdRef.current) {
          refreshingRef.current = false;
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [closeAllModals]
  );

  useEffect(() => {
    if (sessionLoading) return;
    if (!canViewDashboard) {
      const id = window.setTimeout(() => {
        setLoading(false);
      }, 0);
      return () => window.clearTimeout(id);
    }

    const id = window.setTimeout(() => {
      void loadDashboard(false);
    }, 0);
    return () => {
      window.clearTimeout(id);
      abortRef.current?.abort();
    };
  }, [sessionLoading, canViewDashboard, loadDashboard]);

  // Clear all timers on unmount
  useEffect(() => {
    return () => {
      if (copyLinkTimerRef.current !== null) window.clearTimeout(copyLinkTimerRef.current);
      if (copyPinTimerRef.current !== null) window.clearTimeout(copyPinTimerRef.current);
      if (modalPinTimerRef.current !== null) window.clearTimeout(modalPinTimerRef.current);
      if (feedbackTimerRef.current !== null) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  // Close active page modal on Escape
  useEffect(() => {
    if (!selectedExam && !copyLinkModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (copyLinkModalOpen) {
          setCopyLinkModalOpen(false);
          setModalLinkCopied(false);
        } else if (selectedExam) {
          setSelectedExam(null);
          setModalPinCopied(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedExam, copyLinkModalOpen]);

  const stats = data?.stats;
  const perms = data?.permissions;
  const initialLoading = sessionLoading || (canViewDashboard && loading && !data);

  const roleContext = data?.roleContext;
  const roleBadges = useMemo(() => {
    const badges: string[] = [];
    if (roleContext?.isAdmin) badges.push('Admin CBT');
    if (roleContext?.isCommittee) badges.push('Panitia Ujian');
    if (roleContext?.isSupervisor) badges.push('Pengawas Ruang');
    if (badges.length === 0 && roleContext?.primaryRole) {
      badges.push(roleContext.primaryRole.replace(/_/g, ' '));
    }
    return badges;
  }, [roleContext]);

  const serverTimeStr = data?.serverTime;
  const serverNowMs = useMemo(() => {
    if (!serverTimeStr) return undefined;
    const ms = new Date(serverTimeStr).getTime();
    return Number.isFinite(ms) ? ms : undefined;
  }, [serverTimeStr]);

  const inputStartAt = data?.config?.question_input_start_at;
  const inputEndAt = data?.config?.question_input_end_at;
  const inputPeriodStatus = useMemo(
    () => getCbtInputPeriodStatus(inputStartAt, inputEndAt, serverNowMs),
    [inputStartAt, inputEndAt, serverNowMs]
  );

  const quickActions = useMemo(() => {
    const items: Array<{
      href: string;
      title: string;
      desc: string;
      icon: typeof IdCard;
      iconBg: string;
      visible: boolean;
    }> = [
      {
        href: '/portal/cbt/peserta',
        title: 'Peserta & Kartu Ujian',
        desc: 'Generate akun & cetak PDF ber-QR',
        icon: IdCard,
        iconBg: 'bg-emerald-50 text-emerald-700',
        visible: Boolean(perms?.canManageParticipants),
      },
      {
        href: '/portal/cbt/ujian',
        title: 'Jadwal Ujian & Kuis',
        desc: 'Atur jadwal, PIN & anti-curang',
        icon: CalendarRange,
        iconBg: 'bg-sky-50 text-sky-700',
        visible: Boolean(perms?.canManageTeacherModules),
      },
      {
        href: '/portal/cbt/bank-soal',
        title: 'Bank Soal & Progress',
        desc: '6 tipe soal, Batch & Import Excel',
        icon: BookOpenCheck,
        iconBg: 'bg-indigo-50 text-indigo-700',
        visible: Boolean(perms?.canManageTeacherModules),
      },
      {
        href: '/portal/cbt/media',
        title: 'Galeri Gambar & Audio',
        desc: 'Media soal Cloudflare R2',
        icon: ImageIcon,
        iconBg: 'bg-rose-50 text-rose-700',
        visible: Boolean(perms?.canManageTeacherModules),
      },
      {
        href: '/portal/cbt/monitoring',
        title: 'Live Monitoring',
        desc: 'Unlock, reset, ruang & pesan siaran',
        icon: Activity,
        iconBg: 'bg-amber-50 text-amber-700',
        visible: Boolean(perms?.canMonitor),
      },
      {
        href: '/portal/cbt/nilai',
        title: 'Hasil & Koreksi Esai',
        desc: 'Koreksi esai & sinkron ke Penilaian',
        icon: Award,
        iconBg: 'bg-violet-50 text-violet-700',
        visible: Boolean(perms?.canManageTeacherModules),
      },
      {
        href: '/portal/cbt/analisis',
        title: 'Analisis Butir Soal',
        desc: 'Indeks P, D, pengecoh & rapor siswa',
        icon: BarChart3,
        iconBg: 'bg-teal-50 text-teal-700',
        visible: Boolean(perms?.canManageTeacherModules),
      },
      {
        href: '/portal/cbt/pengaturan',
        title: 'Konfigurasi & Log',
        desc: perms?.canManageConfig
          ? 'Perilaku ujian, AI & audit trail'
          : 'Lihat konfigurasi & audit trail',
        icon: Settings,
        iconBg: 'bg-slate-100 text-slate-700',
        visible: true,
      },
    ];
    return items.filter((item) => item.visible);
  }, [perms]);

  const todayExamsList = useMemo(() => data?.todayExams ?? [], [data?.todayExams]);

  const examStatusCounts = useMemo(() => {
    const counts = { ALL: todayExamsList.length, ACTIVE: 0, DRAFT: 0, CLOSED: 0 };
    for (const ex of todayExamsList) {
      if (ex.status === 'ACTIVE') counts.ACTIVE += 1;
      else if (ex.status === 'DRAFT') counts.DRAFT += 1;
      else if (ex.status === 'CLOSED') counts.CLOSED += 1;
    }
    return counts;
  }, [todayExamsList]);

  const filteredTodayExams = useMemo(() => {
    const q = examSearch.trim().toLowerCase();
    return todayExamsList.filter((ex) => {
      if (examStatusFilter !== 'ALL' && ex.status !== examStatusFilter) return false;
      if (!q) return true;
      const catLabel = getCategoryLabel(ex.category).toLowerCase();
      return (
        ex.title.toLowerCase().includes(q) ||
        ex.subject_name.toLowerCase().includes(q) ||
        catLabel.includes(q)
      );
    });
  }, [todayExamsList, examStatusFilter, examSearch]);

  const totalExamPages = Math.max(1, Math.ceil(filteredTodayExams.length / EXAMS_PER_PAGE));
  const safeExamPage = Math.min(examPage, totalExamPages);
  const paginatedTodayExams = useMemo(() => {
    const start = (safeExamPage - 1) * EXAMS_PER_PAGE;
    return filteredTodayExams.slice(start, start + EXAMS_PER_PAGE);
  }, [filteredTodayExams, safeExamPage]);

  const studentLoginUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/cbt/login` : '/cbt/login';

  async function handleCopyStudentLink() {
    const ok = await copyTextSafe(studentLoginUrl);
    if (ok) {
      setCopiedLink(true);
      if (copyLinkTimerRef.current !== null) window.clearTimeout(copyLinkTimerRef.current);
      copyLinkTimerRef.current = window.setTimeout(() => {
        setCopiedLink(false);
        copyLinkTimerRef.current = null;
      }, 2000);
      showTransientFeedback('ok', 'Tautan Portal Siswa CBT berhasil disalin ke clipboard.');
    } else {
      setModalLinkCopied(false);
      setCopyLinkModalOpen(true);
    }
  }

  async function handleCopyPin(exam: TodayExamItem) {
    if (!exam.exam_pin) return;
    const ok = await copyTextSafe(exam.exam_pin);
    if (ok) {
      setCopiedPinId(exam.id);
      if (copyPinTimerRef.current !== null) window.clearTimeout(copyPinTimerRef.current);
      copyPinTimerRef.current = window.setTimeout(() => {
        setCopiedPinId(null);
        copyPinTimerRef.current = null;
      }, 1800);
      showTransientFeedback('ok', `PIN ujian "${exam.title}" berhasil disalin.`);
    } else {
      setSelectedExam(exam);
      setModalPinCopied(false);
      showTransientFeedback(
        'err',
        'Izin clipboard diblokir browser. Anda dapat menyalin PIN secara manual di detail ujian.'
      );
    }
  }

  async function handleCopyPinInModal(pin: string) {
    const ok = await copyTextSafe(pin);
    if (ok) {
      setModalPinCopied(true);
      if (modalPinTimerRef.current !== null) window.clearTimeout(modalPinTimerRef.current);
      modalPinTimerRef.current = window.setTimeout(() => {
        setModalPinCopied(false);
        modalPinTimerRef.current = null;
      }, 2000);
    } else {
      showTransientFeedback('err', 'Silakan sorot kode PIN lalu salin manual (Ctrl+C).');
    }
  }

  function handleOpenExamDetail(exam: TodayExamItem) {
    setModalPinCopied(false);
    setSelectedExam(exam);
  }

  function handleResetExamFilters() {
    setExamStatusFilter('ALL');
    setExamSearch('');
    setExamPage(1);
  }

  // Gate unauthenticated / forbidden early without mounting dashboard content
  if ((!sessionLoading && !sessionUser) || authStatus === 'unauthenticated') {
    return (
      <div className="max-w-lg mx-auto my-8 bg-white rounded-3xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-xs">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
          <Clock className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h1 className="text-base sm:text-lg font-extrabold text-slate-900">
            Sesi Autentikasi Diperlukan
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {error || 'Sesi login Anda telah berakhir atau belum terautentikasi. Silakan masuk kembali untuk mengakses Dashboard CBT.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Link
            href="/login?next=/portal/cbt"
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition"
          >
            <LogIn className="w-4 h-4" />
            <span>Masuk Kembali</span>
          </Link>
        </div>
      </div>
    );
  }

  if ((!sessionLoading && sessionUser && !hasPermission(PERMISSIONS.CBT_DASHBOARD_VIEW)) || authStatus === 'forbidden') {
    return (
      <div className="mt-4">
        <PermissionDeniedState
          description={
            error ||
            'Peran akun Anda tidak memiliki hak akses untuk membuka Dashboard Ujian & CBT.'
          }
          currentRoles={roles}
        />
      </div>
    );
  }

  const totalExamsHref = perms?.canManageTeacherModules
    ? '/portal/cbt/ujian'
    : perms?.canMonitor
      ? '/portal/cbt/monitoring'
      : null;

  const participantsHref = perms?.canManageParticipants
    ? '/portal/cbt/peserta'
    : perms?.canMonitor
      ? '/portal/cbt/monitoring'
      : null;

  const monitoringHref = perms?.canMonitor ? '/portal/cbt/monitoring' : null;

  const essayHref = perms?.canManageTeacherModules
    ? '/portal/cbt/nilai'
    : perms?.canMonitor
      ? '/portal/cbt/monitoring'
      : null;

  return (
    <div className="min-w-0 w-full max-w-full space-y-5">
      {/* Header Card */}
      <section className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs p-4 sm:p-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-50 to-teal-100 border border-emerald-200/70 text-emerald-700 flex items-center justify-center shrink-0">
            <Laptop className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight break-words">
                {data?.config?.app_title || 'Ujian & CBT SiM-M'}
              </h1>
              {data?.configured && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold shrink-0">
                  <CheckCircle2 className="w-3 h-3" /> DB-3 Aktif
                </span>
              )}
              {roleBadges.map((badge) => (
                <span
                  key={badge}
                  className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold shrink-0"
                >
                  {badge}
                </span>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-1 leading-relaxed break-words">
              {data?.institutionName ? `${data.institutionName} · ` : ''}
              {data?.config?.app_subtitle ||
                'Pusat administrasi Ujian Resmi (STS/SAS/PAS/Tryout) & Kuis Harian terintegrasi.'}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
              {roleContext?.fullName && (
                <span>
                  Operator aktif: <strong className="text-slate-700">{roleContext.fullName}</strong>
                </span>
              )}
              {data?.configured && data.config && (
                <>
                  <span>
                    Batas pelanggaran:{' '}
                    <strong className="text-slate-700">{data.config.max_violations}×</strong>
                  </span>
                  <span>
                    Hasil ke siswa:{' '}
                    <strong className="text-slate-700">
                      {data.config.show_exam_result ? 'Tampil' : 'Disembunyikan'}
                    </strong>
                  </span>
                </>
              )}
              {lastUpdated && (
                <span className="text-slate-400">Diperbarui pukul {lastUpdated} WIB</span>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/cbt/login"
            target="_blank"
            rel="noopener noreferrer"
            className="col-span-2 sm:col-span-1 min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-2xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span>Portal Siswa CBT</span>
          </Link>
          <button
            type="button"
            onClick={() => void handleCopyStudentLink()}
            className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
          >
            {copiedLink ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="text-emerald-700">Tersalin</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span>Salin Link</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => void loadDashboard(true)}
            disabled={loading || refreshing}
            aria-busy={refreshing || undefined}
            aria-label="Segarkan data dashboard CBT"
            className="min-h-[44px] sm:min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 shrink-0 ${loading || refreshing ? 'animate-spin' : ''}`}
            />
            <span>{refreshing ? 'Menyegarkan...' : 'Segarkan'}</span>
          </button>
        </div>
      </section>

      {/* Transient Feedback Banner */}
      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          aria-live="polite"
          className={`rounded-2xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-rose-200 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            )}
            <span className="font-medium break-words">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Tutup notifikasi"
            className="p-1 rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Banner Status Koneksi DB-3 */}
      {!initialLoading && data && !data.configured && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-1.5 break-words">
            <p className="font-bold">Database CBT (DB-3) Belum Siap</p>
            <p className="leading-relaxed">
              {perms?.canManageConfig
                ? data.message ||
                  'Tambahkan CBT_SUPABASE_URL, CBT_SUPABASE_SERVICE_ROLE_KEY, CBT_SESSION_SECRET, dan CBT_CREDENTIAL_ENCRYPTION_KEY di .env.local lalu jalankan migrasi SQL DB-3.'
                : data.message ||
                  'Layanan database CBT sedang dalam penyiapan oleh Administrator/Operator. Silakan hubungi Admin bila modul ini diperlukan.'}
            </p>
            {perms?.canManageConfig && (
              <p className="text-[11px] text-amber-800">
                Jalankan{' '}
                <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono break-all">
                  npm run cbt:secrets
                </code>{' '}
                untuk membuat secret kriptografi otomatis.
              </p>
            )}
          </div>
        </div>
      )}

      {!initialLoading &&
        data?.configured &&
        perms?.canManageConfig &&
        data.crypto &&
        (!data.crypto.sessionSecretOk || !data.crypto.encryptionKeyOk) && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3 text-xs text-rose-900"
          >
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="min-w-0 break-words">
              <p className="font-bold">Kunci Kriptografi CBT Belum Lengkap</p>
              <p className="mt-0.5 leading-relaxed">
                Pastikan <code className="font-mono break-all">CBT_SESSION_SECRET</code> dan{' '}
                <code className="font-mono break-all">CBT_CREDENTIAL_ENCRYPTION_KEY</code> sudah
                diisi di <code className="font-mono">.env.local</code> agar login siswa dan cetak
                Kartu Ujian berfungsi.
              </p>
            </div>
          </div>
        )}

      {/* Banner Error / Partial Warning */}
      {error && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span className="break-words leading-relaxed">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard(true)}
            disabled={refreshing}
            className="min-h-[40px] sm:min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shrink-0 self-start sm:self-auto transition"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {!error && data?.partialWarning && (
        <div
          role="status"
          className="rounded-2xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 flex items-center gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
          <span className="break-words">{data.partialWarning}</span>
        </div>
      )}

      {/* Banner Periode Input Soal Guru */}
      {data?.config?.question_input_start_at && data?.config?.question_input_end_at && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-sky-900">
          <div className="flex items-start sm:items-center gap-2 min-w-0">
            <Clock className="w-4 h-4 text-sky-600 shrink-0 mt-0.5 sm:mt-0" />
            <div className="min-w-0 flex flex-wrap items-center gap-1.5">
              <span className="break-words">
                <strong>Periode Input Soal:</strong>{' '}
                {formatDateTime(data.config.question_input_start_at)} s.d.{' '}
                {formatDateTime(data.config.question_input_end_at)} WIB
              </span>
              {inputPeriodStatus && (
                <span
                  className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${inputPeriodStatus.badgeClass}`}
                >
                  {inputPeriodStatus.label}
                </span>
              )}
            </div>
          </div>
          {perms?.canManageTeacherModules && (
            <Link
              href="/portal/cbt/bank-soal"
              className="text-sky-700 hover:text-sky-900 font-semibold underline underline-offset-2 shrink-0 self-start sm:self-auto"
            >
              Buka Bank Soal →
            </Link>
          )}
        </div>
      )}

      {/* 4 Kartu KPI (Interaktif, Scoped, & Responsif) */}
      {initialLoading ? (
        <div role="status" aria-live="polite" aria-label="Memuat dashboard CBT" className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-28 rounded-2xl bg-white border border-slate-200/80 animate-pulse"
              />
            ))}
          </div>
          <div className="h-44 rounded-2xl bg-white border border-slate-200/80 animate-pulse" />
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-2.5 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
              ))}
            </div>
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-12 rounded-xl bg-slate-100 animate-pulse" />
              ))}
            </div>
          </div>
        </div>
      ) : (
        <section aria-label="Ringkasan statistik CBT" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {totalExamsHref ? (
            <Link
              href={totalExamsHref}
              className="group bg-white rounded-2xl border border-slate-200/80 hover:border-emerald-300 hover:shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 min-w-0"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                  {data?.statsScope === 'TEACHER_SCOPED'
                    ? 'Jadwal Ujian Mapel Anda'
                    : 'Total Jadwal Ujian'}
                </span>
                <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 group-hover:bg-emerald-100 transition">
                  <CalendarRange className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                  {stats?.totalExams ?? 0}
                </p>
                <p className="text-[11px] text-emerald-700 font-medium mt-1.5 leading-snug break-words">
                  {stats?.activeExams ?? 0} aktif · {stats?.examsToday ?? 0} hari ini
                </p>
              </div>
            </Link>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4 flex flex-col justify-between gap-2 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                  Total Jadwal Ujian
                </span>
                <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                  <CalendarRange className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                  {stats?.totalExams ?? 0}
                </p>
                <p className="text-[11px] text-emerald-700 font-medium mt-1.5 leading-snug break-words">
                  {stats?.activeExams ?? 0} aktif · {stats?.examsToday ?? 0} hari ini
                </p>
              </div>
            </div>
          )}

          {participantsHref ? (
            <Link
              href={participantsHref}
              className="group bg-white rounded-2xl border border-slate-200/80 hover:border-sky-300 hover:shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 min-w-0"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                  Peserta Terdaftar
                </span>
                <div className="w-7 h-7 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0 group-hover:bg-sky-100 transition">
                  <Users className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                  {stats?.totalParticipants ?? 0}
                </p>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-snug break-words">
                  {stats?.blockedParticipants ?? 0} akun diblokir
                </p>
              </div>
            </Link>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4 flex flex-col justify-between gap-2 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                  Peserta Terdaftar
                </span>
                <div className="w-7 h-7 rounded-lg bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
                  <Users className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                  {stats?.totalParticipants ?? 0}
                </p>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-snug break-words">
                  {stats?.blockedParticipants ?? 0} akun diblokir
                </p>
              </div>
            </div>
          )}

          {monitoringHref ? (
            <Link
              href={monitoringHref}
              className="group bg-white rounded-2xl border border-slate-200/80 hover:border-amber-300 hover:shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 min-w-0"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                  Sedang Mengerjakan
                </span>
                <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0 group-hover:bg-amber-100 transition">
                  <Activity className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                  {stats?.inProgressAttempts ?? 0}
                </p>
                <p className="text-[11px] text-amber-700 font-medium mt-1.5 leading-snug break-words">
                  Pantau di Live Monitoring
                </p>
              </div>
            </Link>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4 flex flex-col justify-between gap-2 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                  Sedang Mengerjakan
                </span>
                <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                  <Activity className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                  {stats?.inProgressAttempts ?? 0}
                </p>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-snug break-words">
                  Sesi aktif berlangsung
                </p>
              </div>
            </div>
          )}

          {essayHref ? (
            <Link
              href={essayHref}
              className="group bg-white rounded-2xl border border-slate-200/80 hover:border-violet-300 hover:shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40 min-w-0"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                  Esai Belum Dikoreksi
                </span>
                <div className="w-7 h-7 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center shrink-0 group-hover:bg-violet-100 transition">
                  <Award className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                  {stats?.pendingEssayAttempts ?? 0}
                </p>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-snug break-words">
                  {stats?.mediaAssetsCount ?? 0} media R2 tersimpan
                </p>
              </div>
            </Link>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4 flex flex-col justify-between gap-2 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                  Esai Belum Dikoreksi
                </span>
                <div className="w-7 h-7 rounded-lg bg-violet-50 text-violet-600 flex items-center justify-center shrink-0">
                  <Award className="w-3.5 h-3.5" />
                </div>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                  {stats?.pendingEssayAttempts ?? 0}
                </p>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-snug break-words">
                  {stats?.mediaAssetsCount ?? 0} media R2 tersimpan
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Ujian Aktif & Jadwal Hari Ini */}
      {!initialLoading && data?.configured && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Ujian Aktif &amp; Jadwal Hari Ini
              </h2>
              <p className="text-[11px] text-slate-500">
                Pintasan cepat ke ruang monitoring, detail jadwal, dan bank soal untuk ujian yang
                sedang berlangsung.
              </p>
            </div>
            {perms?.canManageTeacherModules && (
              <Link
                href="/portal/cbt/ujian"
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline shrink-0"
              >
                Kelola Semua Jadwal →
              </Link>
            )}
          </div>

          {todayExamsList.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 py-8 px-4 text-center space-y-2">
              <p className="text-xs font-semibold text-slate-600">
                Belum ada ujian CBT yang aktif atau dijadwalkan hari ini.
              </p>
              {perms?.canManageTeacherModules && (
                <Link
                  href="/portal/cbt/ujian"
                  className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700 hover:underline"
                >
                  Buat Jadwal Ujian / Kuis Baru →
                </Link>
              )}
            </div>
          ) : (
            <>
              {/* Filter Tabs & Search */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div
                  role="tablist"
                  aria-label="Filter status ujian hari ini"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {(
                    [
                      { id: 'ALL', label: 'Semua', count: examStatusCounts.ALL },
                      { id: 'ACTIVE', label: 'Aktif', count: examStatusCounts.ACTIVE },
                      { id: 'DRAFT', label: 'Draf', count: examStatusCounts.DRAFT },
                      { id: 'CLOSED', label: 'Selesai', count: examStatusCounts.CLOSED },
                    ] as const
                  )
                    .filter((tab) => tab.id === 'ALL' || tab.count > 0)
                    .map((tab) => {
                      const active = examStatusFilter === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => {
                            setExamStatusFilter(tab.id);
                            setExamPage(1);
                          }}
                          className={`min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1.5 px-3 py-1 rounded-xl text-[11px] font-semibold border transition ${
                            active
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                              : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <span>{tab.label}</span>
                          <span
                            className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold tabular-nums ${
                              active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {tab.count}
                          </span>
                        </button>
                      );
                    })}
                </div>

                {todayExamsList.length >= 4 && (
                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={examSearch}
                      onChange={(e) => {
                        setExamSearch(e.target.value);
                        setExamPage(1);
                      }}
                      placeholder="Cari judul atau mapel..."
                      aria-label="Cari jadwal ujian hari ini"
                      className="w-full min-h-[38px] sm:min-h-[34px] pl-8 pr-8 py-1.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-400"
                    />
                    {examSearch && (
                      <button
                        type="button"
                        onClick={() => {
                          setExamSearch('');
                          setExamPage(1);
                        }}
                        aria-label="Hapus pencarian jadwal"
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {filteredTodayExams.length === 0 ? (
                <NoSearchResultState
                  compact
                  query={examSearch}
                  title="Jadwal ujian tidak ditemukan"
                  description="Tidak ada ujian hari ini yang cocok dengan filter status atau kata kunci pencarian."
                  onReset={handleResetExamFilters}
                  resetLabel="Reset Filter Ujian"
                />
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {paginatedTodayExams.map((ex) => {
                      const statusMeta = getCbtExamStatusMeta(ex.status);
                      const showManageButton = Boolean(
                        ex.can_manage ?? perms?.canManageTeacherModules
                      );
                      return (
                        <div
                          key={ex.id}
                          className="rounded-xl border border-slate-200/90 hover:border-emerald-300 bg-slate-50/40 p-3.5 flex flex-col justify-between gap-3 transition min-w-0"
                        >
                          <div className="space-y-1.5 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 truncate">
                                {getCategoryLabel(ex.category)} · {ex.subject_name}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full border text-[10px] font-bold shrink-0 ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                            </div>
                            <p className="text-xs sm:text-sm font-bold text-slate-900 break-words leading-snug">
                              {ex.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3 shrink-0" />
                                {formatTimeOnly(ex.start_at)}–{formatTimeOnly(ex.end_at)} WIB (
                                {ex.duration_minutes}m)
                              </span>
                              {ex.require_pin && ex.exam_pin && (
                                <button
                                  type="button"
                                  onClick={() => void handleCopyPin(ex)}
                                  className="min-h-[28px] inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-mono font-bold hover:bg-amber-100 transition"
                                  title="Klik untuk menyalin PIN"
                                >
                                  <KeyRound className="w-3 h-3 shrink-0" />
                                  <span>{ex.exam_pin}</span>
                                  {copiedPinId === ex.id ? (
                                    <Check className="w-3 h-3 text-emerald-600 shrink-0" />
                                  ) : (
                                    <Copy className="w-3 h-3 opacity-60 shrink-0" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                            <button
                              type="button"
                              onClick={() => handleOpenExamDetail(ex)}
                              className="min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition"
                            >
                              <Eye className="w-3.5 h-3.5 shrink-0" /> Detail
                            </button>
                            {perms?.canMonitor && (
                              <Link
                                href={`/portal/cbt/monitoring?exam_id=${encodeURIComponent(ex.id)}`}
                                className="flex-1 min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold transition"
                              >
                                <Activity className="w-3.5 h-3.5 shrink-0" /> Monitor Live
                              </Link>
                            )}
                            {showManageButton && (
                              <Link
                                href={`/portal/cbt/bank-soal?exam_id=${encodeURIComponent(ex.id)}`}
                                className="flex-1 min-h-[40px] sm:min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition"
                              >
                                <BookOpenCheck className="w-3.5 h-3.5 shrink-0" /> Bank Soal
                              </Link>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {totalExamPages > 1 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-slate-600">
                      <span>
                        Menampilkan {(safeExamPage - 1) * EXAMS_PER_PAGE + 1}–
                        {Math.min(safeExamPage * EXAMS_PER_PAGE, filteredTodayExams.length)} dari{' '}
                        {filteredTodayExams.length} jadwal
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={safeExamPage <= 1}
                          onClick={() => setExamPage((p) => Math.max(1, p - 1))}
                          aria-label="Halaman jadwal sebelumnya"
                          className="min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-45 transition"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Sebelumnya</span>
                        </button>
                        <span className="px-2 text-[11px] font-bold tabular-nums">
                          {safeExamPage}/{totalExamPages}
                        </span>
                        <button
                          type="button"
                          disabled={safeExamPage >= totalExamPages}
                          onClick={() => setExamPage((p) => Math.min(totalExamPages, p + 1))}
                          aria-label="Halaman jadwal berikutnya"
                          className="min-h-[36px] sm:min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold disabled:opacity-45 transition"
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
        </section>
      )}

      {/* Aksi Cepat + Timeline Aktivitas */}
      {!initialLoading && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3.5 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">Menu &amp; Aksi Cepat CBT</h2>
              <span className="text-[11px] text-slate-400 font-medium">
                {quickActions.length} modul tersedia
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {quickActions.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="group min-h-[56px] flex items-center gap-3 p-3 rounded-xl border border-slate-200/90 hover:border-emerald-300 hover:bg-emerald-50/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40 min-w-0"
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${item.iconBg}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-slate-900 truncate">{item.title}</p>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{item.desc}</p>
                    </div>
                    <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-emerald-600 shrink-0 transition" />
                  </Link>
                );
              })}
            </div>
          </section>

          {/* Timeline Aktivitas */}
          <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3.5 flex flex-col min-w-0">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5 min-w-0">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                <span className="truncate">Aktivitas CBT Terkini</span>
              </h2>
              <Link
                href="/portal/cbt/pengaturan?tab=logs"
                className="text-[11px] font-semibold text-emerald-700 hover:underline shrink-0"
              >
                Lihat Semua →
              </Link>
            </div>
            {!data?.recentLogs?.length ? (
              <div className="py-10 text-center text-xs text-slate-400 flex-1 flex items-center justify-center">
                Belum ada aktivitas CBT tercatat.
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {data.recentLogs.map((log) => (
                  <li key={log.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-800 truncate">
                        {log.actor_name}
                      </span>
                      <span className="text-[10px] text-slate-400 shrink-0 tabular-nums">
                        {formatDateTime(log.created_at)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-0.5 leading-snug break-words">
                      {log.summary}
                    </p>
                    <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-mono">
                      {log.action}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* Modal Detail Jadwal Ujian */}
      {selectedExam && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cbt-exam-detail-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedExam(null);
              setModalPinCopied(false);
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            ref={examModalRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            {/* Sticky Modal Header */}
            <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3 shrink-0 bg-white">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                    {getCategoryLabel(selectedExam.category)}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${
                      getCbtExamStatusMeta(selectedExam.status).badgeClass
                    }`}
                  >
                    {getCbtExamStatusMeta(selectedExam.status).label}
                  </span>
                </div>
                <h2
                  id="cbt-exam-detail-title"
                  className="text-base font-extrabold text-slate-900 break-words leading-snug"
                >
                  {selectedExam.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedExam(null);
                  setModalPinCopied(false);
                }}
                aria-label="Tutup modal detail ujian"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Modal Body */}
            <div className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-0.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Mata Pelajaran
                  </p>
                  <p className="font-bold text-slate-800 break-words">{selectedExam.subject_name}</p>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-0.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Durasi Pengerjaan
                  </p>
                  <p className="font-bold text-slate-800 tabular-nums">
                    {selectedExam.duration_minutes} menit
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-0.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Waktu Mulai
                  </p>
                  <p className="font-semibold text-slate-800 tabular-nums">
                    {formatDateTime(selectedExam.start_at)} WIB
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-0.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    Waktu Selesai
                  </p>
                  <p className="font-semibold text-slate-800 tabular-nums">
                    {formatDateTime(selectedExam.end_at)} WIB
                  </p>
                </div>
              </div>

              {selectedExam.require_pin && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-amber-900">
                      <KeyRound className="w-3.5 h-3.5 text-amber-600" />
                      PIN Akses Ujian
                    </span>
                    <span className="text-[10px] font-medium text-amber-700">
                      {selectedExam.exam_pin ? 'Wajib dimasukkan siswa' : 'Belum dipublikasikan'}
                    </span>
                  </div>
                  {selectedExam.exam_pin ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={selectedExam.exam_pin}
                        onFocus={(e) => e.currentTarget.select()}
                        aria-label="Kode PIN ujian"
                        className="flex-1 min-w-0 min-h-[40px] px-3 py-2 rounded-xl border border-amber-200 bg-white font-mono text-sm font-extrabold tracking-widest text-amber-950 focus:outline-none focus:ring-2 focus:ring-amber-400/50"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyPinInModal(selectedExam.exam_pin!)}
                        className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shrink-0 transition"
                      >
                        {modalPinCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>Tersalin</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Salin PIN</span>
                          </>
                        )}
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-amber-800 leading-relaxed">
                      PIN ujian hanya ditampilkan untuk ujian berstatus Aktif atau bagi pengelola
                      mapel terkait.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Sticky Modal Footer */}
            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSelectedExam(null);
                  setModalPinCopied(false);
                }}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
              >
                Tutup
              </button>
              {(selectedExam.can_manage ?? perms?.canManageTeacherModules) && (
                <Link
                  href={`/portal/cbt/bank-soal?exam_id=${encodeURIComponent(selectedExam.id)}`}
                  onClick={() => setSelectedExam(null)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition"
                >
                  <BookOpenCheck className="w-3.5 h-3.5" />
                  <span>Bank Soal</span>
                </Link>
              )}
              {perms?.canMonitor && (
                <Link
                  href={`/portal/cbt/monitoring?exam_id=${encodeURIComponent(selectedExam.id)}`}
                  onClick={() => setSelectedExam(null)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold transition"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>Monitor Live</span>
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Salin Tautan Login Siswa CBT (Fallback Non-Blocking) */}
      {copyLinkModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="cbt-copy-link-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setCopyLinkModalOpen(false);
              setModalLinkCopied(false);
            }
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div
            ref={copyLinkModalRef}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <h2 id="cbt-copy-link-title" className="text-sm sm:text-base font-extrabold text-slate-900">
                Tautan Portal Siswa CBT
              </h2>
              <button
                type="button"
                onClick={() => {
                  setCopyLinkModalOpen(false);
                  setModalLinkCopied(false);
                }}
                aria-label="Tutup modal salin tautan"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 overflow-y-auto text-xs">
              <p className="text-slate-600 leading-relaxed">
                Akses clipboard otomatis diblokir oleh browser Anda. Silakan salin tautan login
                siswa CBT berikut untuk dibagikan kepada peserta ujian:
              </p>
              <input
                type="text"
                readOnly
                value={studentLoginUrl}
                onFocus={(e) => e.currentTarget.select()}
                onClick={(e) => e.currentTarget.select()}
                aria-label="URL login portal siswa CBT"
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
              />
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCopyLinkModalOpen(false);
                  setModalLinkCopied(false);
                }}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextSafe(studentLoginUrl);
                  if (ok) {
                    setModalLinkCopied(true);
                    setCopiedLink(true);
                    showTransientFeedback('ok', 'Tautan Portal Siswa CBT berhasil disalin.');
                  }
                }}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
              >
                {modalLinkCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{modalLinkCopied ? 'Tersalin' : 'Coba Salin Lagi'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
