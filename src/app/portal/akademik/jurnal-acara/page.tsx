'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  Award,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Eye,
  FileText,
  Loader2,
  Lock,
  LogIn,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import {
  calculateLateJtm,
  getWibTodayDateString,
  isSundayDate,
} from '@/lib/domain/jtm-late-penalty';
import { clearPortalSessionCache } from '@/lib/hooks/use-portal-session';
import {
  AkademikEmptyState,
  AkademikErrorBanner,
  AkademikLoading,
  AkademikModal,
  AkademikToast,
  useAkademikToast,
} from '@/components/portal/akademik/akademik-ui';

interface ConfirmationOpt {
  id: string;
  event_id: string;
  teacher_id: string;
  event_date: string;
  confirmed_by_role: 'ADMIN' | 'GURU_PIKET';
  event?: {
    id: string;
    title: string;
    event_type: 'RUTIN_MINGGUAN' | 'INSIDENTAL';
    location: string | null;
    jtm_allocated: number;
  } | null;
  teacher?: {
    id: string;
    full_name: string;
  } | null;
}

interface EventJournalRow {
  id: string;
  confirmation_id: string;
  teacher_id: string;
  journal_date: string;
  summary: string;
  outcomes: string | null;
  jtm_credited: number;
  delay_days?: number | null;
  jtm_percentage?: number | null;
  created_at?: string | null;
  event?: { title: string; event_type: string } | null;
  teacher?: { full_name: string } | null;
}

const PAGE_SIZE = 6;

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function formatTimestampWib(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(d);
}

export default function JurnalAcaraPage() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<'ok' | 'unauthenticated' | 'forbidden'>('ok');
  const [submitting, setSubmitting] = useState(false);
  const { toast, showToast, dismissToast } = useAkademikToast();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [confirmations, setConfirmations] = useState<ConfirmationOpt[]>([]);
  const [journals, setJournals] = useState<EventJournalRow[]>([]);
  const [currentTeacher, setCurrentTeacher] = useState<{ id: string; full_name: string } | null>(
    null
  );
  const [canManageEvents, setCanManageEvents] = useState(false);
  const [canSubmit, setCanSubmit] = useState(false);
  const [detailJournal, setDetailJournal] = useState<EventJournalRow | null>(null);

  const [form, setForm] = useState({
    confirmation_id: '',
    summary: '',
    outcomes: '',
  });

  const submittingRef = useRef(false);
  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const reqId = ++requestIdRef.current;

    try {
      const res = await fetch('/api/akademik/acara', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await parseJsonSafe(res);
      if (reqId !== requestIdRef.current) return;

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        setLoadError(
          typeof data.error === 'string'
            ? data.error
            : 'Sesi login Anda telah berakhir. Silakan masuk kembali.'
        );
        return;
      }

      if (res.status === 403) {
        setAuthStatus('forbidden');
        setLoadError(
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran akun Anda tidak memiliki izin untuk halaman Jurnal Acara.'
        );
        return;
      }

      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal memuat Jurnal Acara.'
        );
      }

      setAuthStatus('ok');
      setLoadError(null);
      setConfirmations(
        Array.isArray(data.confirmations) ? (data.confirmations as ConfirmationOpt[]) : []
      );
      setJournals(Array.isArray(data.journals) ? (data.journals as EventJournalRow[]) : []);
      setCurrentTeacher(
        data.currentTeacher && typeof data.currentTeacher === 'object'
          ? (data.currentTeacher as { id: string; full_name: string })
          : null
      );
      setCanManageEvents(Boolean(data.canManageEvents));
      setCanSubmit(Boolean(data.canSubmitEventJournal));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (reqId !== requestIdRef.current) return;
      setLoadError(err instanceof Error ? err.message : 'Gagal terhubung ke server.');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => {
      clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadData]);

  const journaledConfirmationIds = useMemo(
    () => new Set(journals.map((j) => j.confirmation_id)),
    [journals]
  );

  const pendingConfirmations = useMemo(() => {
    if (!canManageEvents && !currentTeacher) return [];
    return confirmations.filter((c) => {
      if (journaledConfirmationIds.has(c.id)) return false;
      if (!canManageEvents && currentTeacher) {
        return c.teacher_id === currentTeacher.id;
      }
      return true;
    });
  }, [confirmations, journaledConfirmationIds, canManageEvents, currentTeacher]);

  const visibleJournals = useMemo(() => {
    if (!canManageEvents && !currentTeacher) return [];
    if (!canManageEvents && currentTeacher) {
      return journals.filter((j) => j.teacher_id === currentTeacher.id);
    }
    return journals;
  }, [journals, canManageEvents, currentTeacher]);

  const isSundayToday = useMemo(() => isSundayDate(getWibTodayDateString()), []);

  const selectedConfirmation = useMemo(
    () => pendingConfirmations.find((c) => c.id === form.confirmation_id),
    [pendingConfirmations, form.confirmation_id]
  );

  const selectedLatePreview = useMemo(
    () =>
      selectedConfirmation
        ? calculateLateJtm(
            selectedConfirmation.event?.jtm_allocated ?? 0,
            selectedConfirmation.event_date
          )
        : null,
    [selectedConfirmation]
  );

  const totalJtmCredited = useMemo(
    () => visibleJournals.reduce((sum, j) => sum + (Number(j.jtm_credited) || 0), 0),
    [visibleJournals]
  );

  const filteredJournals = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return visibleJournals;
    return visibleJournals.filter((j) => {
      const haystack = [
        j.event?.title,
        j.teacher?.full_name,
        j.journal_date,
        j.summary,
        j.outcomes,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [visibleJournals, search]);

  const totalPages = Math.max(1, Math.ceil(filteredJournals.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedJournals = useMemo(
    () => filteredJournals.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredJournals, safePage]
  );

  const trimmedSummaryLen = form.summary.trim().length;
  const isFormDirty =
    form.confirmation_id !== '' || form.summary.trim() !== '' || form.outcomes.trim() !== '';

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submittingRef.current) return;
    if (!canSubmit) {
      showToast('error', 'Peran akun Anda tidak memiliki izin untuk mengirim Jurnal Acara.');
      return;
    }
    if (isSundayToday) {
      showToast('error', 'Hari Minggu tidak ada pengisian Jurnal Acara.');
      return;
    }
    if (!form.confirmation_id) {
      showToast('error', 'Pilih jadwal acara terkonfirmasi terlebih dahulu.');
      return;
    }
    if (selectedLatePreview && !selectedLatePreview.allowed) {
      showToast('error', selectedLatePreview.reason || 'Batas waktu pengisian jurnal telah lewat.');
      return;
    }
    const trimmedSummary = form.summary.trim();
    if (trimmedSummary.length < 5) {
      showToast('error', 'Ringkasan kegiatan acara minimal 5 karakter.');
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await fetch('/api/akademik/acara', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'SUBMIT_EVENT_JOURNAL',
          confirmation_id: form.confirmation_id,
          summary: trimmedSummary,
          outcomes: form.outcomes.trim() || null,
        }),
      });
      const data = await parseJsonSafe(res);

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        showToast(
          'error',
          typeof data.error === 'string'
            ? data.error
            : 'Sesi Anda telah berakhir. Silakan login kembali.'
        );
        return;
      }

      if (!res.ok) {
        showToast(
          'error',
          typeof data.error === 'string' ? data.error : 'Gagal menyimpan Jurnal Acara.'
        );
        return;
      }

      const pct = typeof data.percentage === 'number' ? data.percentage : 100;
      const credited = typeof data.jtmCredited === 'number' ? data.jtmCredited : 0;
      showToast(
        'success',
        `Jurnal Acara berhasil disimpan (${pct}%)! +${credited} JTM telah dihitung.`
      );
      setForm({ confirmation_id: '', summary: '', outcomes: '' });
      setPage(1);
      await loadData();
    } catch {
      showToast('error', 'Terjadi kesalahan jaringan. Silakan coba lagi.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (loading) {
    return <AkademikLoading label="Memuat Jurnal Acara..." />;
  }

  if (authStatus === 'unauthenticated') {
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">Sesi Login Berakhir</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Silakan login kembali untuk melanjutkan akses ke Jurnal Acara.'}
            </p>
          </div>
          <div className="flex justify-center pt-1">
            <Link
              href={`/login?next=${encodeURIComponent('/portal/akademik/jurnal-acara')}`}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
            >
              <LogIn className="w-4 h-4" /> Masuk Kembali
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (authStatus === 'forbidden') {
    return (
      <div className="max-w-xl mx-auto py-10 px-2">
        <div className="glass-card rounded-3xl p-6 sm:p-8 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base sm:text-lg font-bold text-slate-900">Akses Ditolak</h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {loadError || 'Peran akun Anda tidak memiliki izin untuk mengakses Jurnal Acara.'}
            </p>
          </div>
          <div className="flex justify-center pt-1">
            <Link
              href="/portal"
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition"
            >
              Kembali ke Beranda Portal
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-6xl mx-auto space-y-5 sm:space-y-6 min-w-0">
      <AkademikToast toast={toast} onDismiss={dismissToast} />
      <AkademikErrorBanner error={loadError} onRetry={loadData} />

      <div className="glass-card rounded-3xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
              <ClipboardList className="w-5 h-5 text-emerald-700 shrink-0" />
              <span>Input Jurnal Acara / Kegiatan</span>
            </h1>
            {!canSubmit && (
              <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 leading-relaxed">
            Pilih jadwal acara/kegiatan yang kehadiran Anda telah dikonfirmasi oleh Guru Piket hari
            itu atau Admin, lalu isi Jurnal Acara agar JTM dihitung ke honorarium.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={refreshing || submitting}
            onClick={async () => {
              if (refreshing || submitting) return;
              setRefreshing(true);
              try {
                await loadData();
              } finally {
                setRefreshing(false);
              }
            }}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white/85 hover:bg-white text-xs font-semibold text-slate-700 transition-colors disabled:opacity-60 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memuat...' : 'Muat Ulang'}
          </button>
          {canManageEvents && (
            <Link
              href="/portal/akademik/acara"
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-emerald-700 text-white text-xs font-semibold transition"
            >
              <CalendarDays className="w-4 h-4 shrink-0" /> Kelola Acara &amp; Konfirmasi
            </Link>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Menunggu Jurnal</p>
            <Clock className="w-4 h-4 text-amber-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-amber-700 mt-1 tabular-nums">
            {pendingConfirmations.length}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Total Jurnal Terkirim</p>
            <CheckCircle2 className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {visibleJournals.length}
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Total JTM Diperoleh</p>
            <Award className="w-4 h-4 text-emerald-500 shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {totalJtmCredited} <span className="text-xs font-semibold">JTM</span>
          </p>
        </div>
        <div className="rounded-2xl bg-white/80 border border-slate-200/80 p-3.5 sm:p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-medium text-slate-500">Status Hari</p>
            <CalendarDays className="w-4 h-4 text-sky-500 shrink-0" />
          </div>
          <p className="text-sm font-bold text-slate-900 mt-1.5">
            {isSundayToday ? 'Minggu (Libur Input)' : 'Hari Aktif'}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-6 items-start">
        {canSubmit && (
          <div className="lg:col-span-5 min-w-0 glass-card rounded-3xl p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Form Input Jurnal Acara
              </h2>
              {isFormDirty && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setForm({ confirmation_id: '', summary: '', outcomes: '' })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 disabled:opacity-40 transition cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Reset
                </button>
              )}
            </div>

            {isSundayToday && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span className="leading-relaxed">
                  Hari Minggu tidak ada pengisian Jurnal Acara. Silakan input pada hari Senin atau
                  hari aktif berikutnya.
                </span>
              </div>
            )}

            {!canManageEvents && !currentTeacher ? (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs leading-relaxed">
                Akun Anda belum terhubung dengan data GTK di <strong>Buku Induk</strong>, sehingga
                Anda belum dapat mengisi Jurnal Acara. Silakan hubungi Admin/Operator untuk
                menautkan akun Anda.
              </div>
            ) : pendingConfirmations.length === 0 ? (
              <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs leading-relaxed">
                Belum ada jadwal acara yang dikonfirmasi kehadirannya untuk diisi jurnalnya.
                Pastikan kehadiran Anda pada acara telah dikonfirmasi oleh{' '}
                <strong>Guru Piket hari itu</strong> atau <strong>Admin</strong> di menu Manajemen
                Acara.
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="space-y-3.5">
                <div className="space-y-1">
                  <label
                    htmlFor="jurnal-acara-confirm-select"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Jadwal Acara Terkonfirmasi <span className="text-rose-500">*</span>
                  </label>
                  <select
                    id="jurnal-acara-confirm-select"
                    required
                    value={form.confirmation_id}
                    onChange={(e) => setForm({ ...form, confirmation_id: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
                  >
                    <option value="">
                      -- Pilih Acara Terkonfirmasi ({pendingConfirmations.length} tersedia) --
                    </option>
                    {pendingConfirmations.map((c) => {
                      const base = c.event?.jtm_allocated ?? 0;
                      const preview = calculateLateJtm(base, c.event_date);
                      return (
                        <option key={c.id} value={c.id}>
                          {c.event_date} • {c.event?.title} ({c.teacher?.full_name}) •{' '}
                          {preview.creditedJtm}/{base} JTM [
                          {preview.delayDays === 0
                            ? 'Hari Ini 100%'
                            : `H+${preview.delayDays}: ${preview.percentage}%`}
                          ]
                        </option>
                      );
                    })}
                  </select>
                </div>

                {selectedLatePreview &&
                  (!selectedLatePreview.allowed ? (
                    <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">{selectedLatePreview.reason}</span>
                    </div>
                  ) : (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">
                        Estimasi JTM: <strong>{selectedLatePreview.creditedJtm}</strong> dari{' '}
                        {selectedConfirmation?.event?.jtm_allocated ?? 0} JTM (
                        {selectedLatePreview.delayDays === 0
                          ? 'Tepat waktu 100%'
                          : `Terlambat H+${selectedLatePreview.delayDays} → ${selectedLatePreview.percentage}%`}
                        )
                      </span>
                    </div>
                  ))}

                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="jurnal-acara-summary"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Ringkasan / Laporan Pelaksanaan Acara <span className="text-rose-500">*</span>
                    </label>
                    <span
                      className={`text-[10px] tabular-nums ${
                        trimmedSummaryLen > 0 && trimmedSummaryLen < 5
                          ? 'text-rose-600 font-semibold'
                          : 'text-slate-400'
                      }`}
                    >
                      {trimmedSummaryLen}/2000
                    </span>
                  </div>
                  <textarea
                    id="jurnal-acara-summary"
                    required
                    minLength={5}
                    maxLength={2000}
                    rows={4}
                    placeholder="Tuliskan peran Anda dan ringkasan kegiatan acara yang telah dilaksanakan (minimal 5 karakter)..."
                    value={form.summary}
                    onChange={(e) => setForm({ ...form, summary: e.target.value })}
                    className={`w-full min-w-0 max-w-full rounded-xl border bg-white px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 transition resize-y ${
                      trimmedSummaryLen > 0 && trimmedSummaryLen < 5
                        ? 'border-rose-400 focus:ring-rose-500/30 focus:border-rose-500'
                        : 'border-slate-300 focus:ring-emerald-500/30 focus:border-emerald-500'
                    }`}
                  />
                  {trimmedSummaryLen > 0 && trimmedSummaryLen < 5 && (
                    <p className="text-[11px] text-rose-600">
                      Ringkasan minimal 5 karakter ({5 - trimmedSummaryLen} karakter lagi).
                    </p>
                  )}
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="jurnal-acara-outcomes"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Hasil / Catatan Tindak Lanjut (Opsional)
                  </label>
                  <textarea
                    id="jurnal-acara-outcomes"
                    maxLength={1000}
                    rows={2}
                    placeholder="Catatan tambahan atau tindak lanjut kegiatan..."
                    value={form.outcomes}
                    onChange={(e) => setForm({ ...form, outcomes: e.target.value })}
                    className="w-full min-w-0 max-w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition resize-y"
                  />
                </div>

                <button
                  type="submit"
                  disabled={
                    submitting ||
                    isSundayToday ||
                    !form.confirmation_id ||
                    trimmedSummaryLen < 5 ||
                    (selectedLatePreview !== null && !selectedLatePreview.allowed)
                  }
                  className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 disabled:opacity-50 text-white font-semibold py-2.5 rounded-xl text-xs transition cursor-pointer"
                >
                  {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {submitting ? 'Menyimpan...' : 'Simpan Jurnal Acara & Hitung JTM'}
                </button>
              </form>
            )}
          </div>
        )}

        <div
          className={`${
            canSubmit ? 'lg:col-span-7' : 'lg:col-span-12'
          } glass-card rounded-3xl p-4 sm:p-6 space-y-4 min-w-0 transition-opacity ${
            refreshing ? 'opacity-70' : 'opacity-100'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Riwayat Jurnal Acara &amp; Perolehan JTM ({filteredJournals.length})
            </h2>
            <div className="relative w-full sm:w-64 shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                aria-label="Cari acara, guru, atau tanggal jurnal"
                placeholder="Cari acara, guru, tanggal..."
                className="w-full min-w-0 min-h-[36px] pl-8 pr-9 py-1.5 rounded-xl border border-slate-200 bg-white/95 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-500 transition"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setPage(1);
                  }}
                  aria-label="Hapus pencarian jurnal acara"
                  className="absolute right-1 top-1/2 -translate-y-1/2 min-w-[30px] min-h-[30px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {filteredJournals.length === 0 ? (
            <div className="space-y-3">
              <AkademikEmptyState
                icon={<ClipboardList className="w-6 h-6" />}
                message={
                  visibleJournals.length === 0
                    ? 'Belum ada Jurnal Acara yang dikirimkan.'
                    : 'Tidak ada Jurnal Acara yang cocok dengan kata kunci pencarian Anda.'
                }
              />
              {search.trim() !== '' && visibleJournals.length > 0 && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setPage(1);
                    }}
                    className="min-h-[36px] px-4 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 transition cursor-pointer"
                  >
                    Tampilkan Semua Jurnal
                  </button>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-2.5">
                {paginatedJournals.map((j) => (
                  <div
                    key={j.id}
                    className="modular-card rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => setDetailJournal(j)}
                        className="font-bold text-slate-900 hover:text-emerald-700 text-left break-words transition cursor-pointer"
                      >
                        {j.event?.title || 'Acara Lembaga'}
                      </button>
                      <p className="text-[11px] text-slate-500">
                        {j.journal_date} • {j.teacher?.full_name || 'Guru'}
                        {typeof j.jtm_percentage === 'number' && j.jtm_percentage < 100
                          ? ` • ${j.jtm_percentage}%`
                          : ''}
                      </p>
                      <p className="text-slate-700 leading-relaxed line-clamp-2 break-words">
                        {j.summary}
                      </p>
                      {j.outcomes && (
                        <p className="text-[11px] text-slate-500 italic line-clamp-1 break-words">
                          Catatan: {j.outcomes}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-slate-100">
                      <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold text-[11px] tabular-nums">
                        +{j.jtm_credited} JTM
                      </span>
                      <button
                        type="button"
                        onClick={() => setDetailJournal(j)}
                        aria-label={`Lihat detail jurnal ${j.event?.title || 'Acara'}`}
                        className="min-h-[36px] inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Detail
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              {totalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/60 text-xs text-slate-600">
                  <span>
                    Halaman <strong>{safePage}</strong> dari <strong>{totalPages}</strong> (
                    {filteredJournals.length} jurnal)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold transition cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      Sebelumnya
                    </button>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 font-semibold transition cursor-pointer"
                    >
                      Berikutnya
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Modal Detail Jurnal Acara */}
      <AkademikModal
        open={Boolean(detailJournal)}
        onClose={() => setDetailJournal(null)}
        title="Detail Jurnal Acara"
      >
        {detailJournal && (
          <div className="space-y-4 text-xs">
            <div className="space-y-2">
              <h4 className="text-sm font-bold text-slate-900 break-words">
                {detailJournal.event?.title || 'Acara Lembaga'}
              </h4>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold tabular-nums">
                  +{detailJournal.jtm_credited} JTM
                </span>
                {typeof detailJournal.jtm_percentage === 'number' && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                      detailJournal.jtm_percentage >= 100
                        ? 'bg-sky-50 text-sky-700 border-sky-200'
                        : 'bg-amber-50 text-amber-800 border-amber-200'
                    }`}
                  >
                    {detailJournal.delay_days && detailJournal.delay_days > 0
                      ? `H+${detailJournal.delay_days} (${detailJournal.jtm_percentage}%)`
                      : `Tepat Waktu (${detailJournal.jtm_percentage}%)`}
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2">
                <FileText className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500">Guru Pengisi</p>
                  <p className="text-slate-900 font-medium break-words">
                    {detailJournal.teacher?.full_name || 'Guru'}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <CalendarDays className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-[11px] font-semibold text-slate-500">Tanggal Acara</p>
                  <p className="text-slate-900 font-medium">{detailJournal.journal_date}</p>
                </div>
              </div>
              {detailJournal.created_at && (
                <div className="flex items-start gap-2">
                  <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-[11px] font-semibold text-slate-500">Waktu Pengiriman</p>
                    <p className="text-slate-900 font-medium">
                      {formatTimestampWib(detailJournal.created_at)} WIB
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-500">
                Ringkasan / Laporan Pelaksanaan
              </p>
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                {detailJournal.summary}
              </p>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-semibold text-slate-500">
                Hasil / Catatan Tindak Lanjut
              </p>
              <p className="text-slate-700 leading-relaxed whitespace-pre-wrap break-words">
                {detailJournal.outcomes || 'Tidak ada catatan tindak lanjut.'}
              </p>
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDetailJournal(null)}
                className="min-h-[38px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold transition cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}
      </AkademikModal>
    </div>
  );
}
