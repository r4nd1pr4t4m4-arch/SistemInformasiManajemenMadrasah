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
  Clock,
  Copy,
  ExternalLink,
  IdCard,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  RefreshCw,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import {
  CBT_EXAM_CATEGORY_LABELS,
  type CbtAdminLogRow,
  type CbtExamCategory,
} from '@/lib/cbt/types';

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
  config: {
    app_title: string;
    app_subtitle: string;
    question_input_start_at: string | null;
    question_input_end_at: string | null;
    show_exam_result: boolean;
    max_violations: number;
  } | null;
  recentLogs: CbtAdminLogRow[];
  serverTime?: string;
}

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
  });
}

function formatTimeOnly(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function getInputPeriodStatus(
  startIso: string | null | undefined,
  endIso: string | null | undefined
): { label: string; badgeClass: string } | null {
  if (!startIso || !endIso) return null;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (Number.isNaN(start) || Number.isNaN(end)) return null;
  const now = Date.now();
  if (now < start) {
    return { label: 'Akan Datang', badgeClass: 'bg-sky-100 text-sky-800 border-sky-200' };
  }
  if (now > end) {
    return { label: 'Berakhir', badgeClass: 'bg-slate-200 text-slate-700 border-slate-300' };
  }
  return { label: 'Sedang Dibuka', badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-200' };
}

function getCategoryLabel(cat: string): string {
  return CBT_EXAM_CATEGORY_LABELS[cat as CbtExamCategory] || cat;
}

export default function CbtDashboardPage() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPinId, setCopiedPinId] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const loadDashboard = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/cbt/dashboard', {
        cache: 'no-store',
        signal: controller.signal,
      });

      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setError(`Server mengembalikan respons tidak terduga (HTTP ${res.status}).`);
        return;
      }

      const json = (await res.json()) as DashboardResponse & { error?: string };
      if (!res.ok) {
        setError(json.error || `Gagal memuat dashboard CBT (HTTP ${res.status}).`);
      } else {
        setData(json);
        setLastUpdated(new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setError('Tidak dapat terhubung ke server. Periksa koneksi jaringan Anda.');
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadDashboard();
    }, 0);
    return () => {
      window.clearTimeout(id);
      abortRef.current?.abort();
    };
  }, [loadDashboard]);

  const stats = data?.stats;
  const perms = data?.permissions;
  const initialLoading = loading && !data;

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

  const inputPeriodStatus = useMemo(
    () =>
      getInputPeriodStatus(
        data?.config?.question_input_start_at,
        data?.config?.question_input_end_at
      ),
    [data?.config?.question_input_start_at, data?.config?.question_input_end_at]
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
        desc: 'Perilaku ujian, AI & audit trail',
        icon: Settings,
        iconBg: 'bg-slate-100 text-slate-700',
        visible: true,
      },
    ];
    return items.filter((item) => item.visible);
  }, [perms]);

  async function handleCopyStudentLink() {
    const url = `${window.location.origin}/cbt/login`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      window.prompt('Salin tautan login siswa CBT:', url);
    }
  }

  async function handleCopyPin(examId: string, pin: string) {
    try {
      await navigator.clipboard.writeText(pin);
      setCopiedPinId(examId);
      window.setTimeout(() => setCopiedPinId(null), 1800);
    } catch {
      // ignore clipboard fallback
    }
  }

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-5">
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
            {lastUpdated && (
              <p className="text-[10px] text-slate-400 mt-1">
                Diperbarui pukul {lastUpdated} WIB
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/cbt/login"
            target="_blank"
            rel="noopener noreferrer"
            className="col-span-2 sm:col-span-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white text-xs font-semibold shadow-2xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span>Portal Siswa CBT</span>
          </Link>
          <button
            type="button"
            onClick={() => void handleCopyStudentLink()}
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-700 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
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
            onClick={() => void loadDashboard()}
            disabled={loading}
            aria-label="Segarkan data dashboard CBT"
            className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-700 text-xs font-semibold transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/30"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
        </div>
      </section>

      {/* Banner Status Koneksi DB-3 */}
      {!initialLoading && data && !data.configured && (
        <div
          role="alert"
          className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900"
        >
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="min-w-0 space-y-1.5 break-words">
            <p className="font-bold">Database CBT (DB-3) Belum Dikonfigurasi</p>
            <p className="leading-relaxed">
              {data.message ||
                'Tambahkan CBT_SUPABASE_URL, CBT_SUPABASE_SERVICE_ROLE_KEY, CBT_SESSION_SECRET, dan CBT_CREDENTIAL_ENCRYPTION_KEY di .env.local lalu jalankan migrasi SQL DB-3.'}
            </p>
            <p className="text-[11px] text-amber-800">
              Jalankan{' '}
              <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono break-all">
                npm run cbt:secrets
              </code>{' '}
              untuk membuat secret kriptografi otomatis.
            </p>
          </div>
        </div>
      )}

      {!initialLoading &&
        data?.configured &&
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

      {/* Banner Error */}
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
            onClick={() => void loadDashboard()}
            className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shrink-0 self-start sm:self-auto transition"
          >
            Coba Lagi
          </button>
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
                {formatDateTime(data.config.question_input_end_at)}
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

      {/* 4 Kartu KPI (Interaktif & Responsif) */}
      {initialLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-28 rounded-2xl bg-white border border-slate-200/80 animate-pulse"
            />
          ))}
        </div>
      ) : (
        <section aria-label="Ringkasan statistik CBT" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Link
            href={perms?.canManageTeacherModules ? '/portal/cbt/ujian' : '/portal/cbt/monitoring'}
            className="group bg-white rounded-2xl border border-slate-200/80 hover:border-emerald-300 hover:shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
          >
            <div className="flex items-start justify-between gap-2">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-500 leading-snug">
                Total Jadwal Ujian
              </span>
              <div className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 group-hover:bg-emerald-100 transition">
                <CalendarRange className="w-3.5 h-3.5" />
              </div>
            </div>
            <div>
              <p className="text-2xl font-extrabold text-slate-900 tabular-nums leading-none">
                {stats?.totalExams ?? 0}
              </p>
              <p className="text-[11px] text-emerald-700 font-medium mt-1.5 truncate">
                {stats?.activeExams ?? 0} aktif · {stats?.examsToday ?? 0} hari ini
              </p>
            </div>
          </Link>

          <Link
            href={perms?.canManageParticipants ? '/portal/cbt/peserta' : '/portal/cbt/monitoring'}
            className="group bg-white rounded-2xl border border-slate-200/80 hover:border-sky-300 hover:shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40"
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
              <p className="text-[11px] text-slate-500 mt-1.5 truncate">
                {stats?.blockedParticipants ?? 0} akun diblokir
              </p>
            </div>
          </Link>

          <Link
            href="/portal/cbt/monitoring"
            className="group bg-white rounded-2xl border border-slate-200/80 hover:border-amber-300 hover:shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40"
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
              <p className="text-[11px] text-amber-700 font-medium mt-1.5 truncate">
                Pantau di Live Monitoring
              </p>
            </div>
          </Link>

          <Link
            href={perms?.canManageTeacherModules ? '/portal/cbt/nilai' : '/portal/cbt/monitoring'}
            className="group bg-white rounded-2xl border border-slate-200/80 hover:border-violet-300 hover:shadow-xs p-3.5 sm:p-4 flex flex-col justify-between gap-2 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40"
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
              <p className="text-[11px] text-slate-500 mt-1.5 truncate">
                {stats?.mediaAssetsCount ?? 0} media R2 tersimpan
              </p>
            </div>
          </Link>
        </section>
      )}

      {/* Ujian Aktif & Jadwal Hari Ini */}
      {!initialLoading && data?.configured && (
        <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900">Ujian Aktif &amp; Jadwal Hari Ini</h2>
              <p className="text-[11px] text-slate-500">
                Pintasan cepat ke ruang monitoring dan bank soal untuk ujian yang sedang berlangsung.
              </p>
            </div>
            {perms?.canManageTeacherModules && (
              <Link
                href="/portal/cbt/ujian"
                className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
              >
                Kelola Semua Jadwal →
              </Link>
            )}
          </div>

          {!data.todayExams?.length ? (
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
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.todayExams.map((ex) => (
                <div
                  key={ex.id}
                  className="rounded-xl border border-slate-200/90 hover:border-emerald-300 bg-slate-50/40 p-3.5 flex flex-col justify-between gap-3 transition"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700 truncate">
                        {getCategoryLabel(ex.category)} · {ex.subject_name}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                          ex.status === 'ACTIVE'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {ex.status}
                      </span>
                    </div>
                    <p className="text-xs sm:text-sm font-bold text-slate-900 break-words leading-snug">
                      {ex.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatTimeOnly(ex.start_at)}–{formatTimeOnly(ex.end_at)} WIB ({ex.duration_minutes}m)
                      </span>
                      {ex.require_pin && ex.exam_pin && (
                        <button
                          type="button"
                          onClick={() => void handleCopyPin(ex.id, ex.exam_pin!)}
                          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-900 font-mono font-bold hover:bg-amber-100 transition"
                          title="Klik untuk menyalin PIN"
                        >
                          <KeyRound className="w-3 h-3" />
                          <span>{ex.exam_pin}</span>
                          {copiedPinId === ex.id ? (
                            <Check className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Copy className="w-3 h-3 opacity-60" />
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70">
                    {perms?.canMonitor && (
                      <Link
                        href={`/portal/cbt/monitoring?exam_id=${ex.id}`}
                        className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-bold transition"
                      >
                        <Activity className="w-3.5 h-3.5" /> Monitor Live
                      </Link>
                    )}
                    {perms?.canManageTeacherModules && (
                      <Link
                        href={`/portal/cbt/bank-soal?exam_id=${ex.id}`}
                        className="flex-1 min-h-[34px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition"
                      >
                        <BookOpenCheck className="w-3.5 h-3.5" /> Bank Soal
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Aksi Cepat + Timeline Aktivitas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3.5">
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
                  className="group flex items-center gap-3 p-3 rounded-xl border border-slate-200/90 hover:border-emerald-300 hover:bg-emerald-50/30 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/40"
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
        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 space-y-3.5 flex flex-col">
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
          {initialLoading ? (
            <div className="space-y-3 py-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-12 rounded-xl bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : !data?.recentLogs?.length ? (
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
    </div>
  );
}
