'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Info,
  Layers,
  Loader2,
  LogIn,
  Maximize2,
  RefreshCw,
  Scale,
  ShieldAlert,
  Trophy,
  X,
} from 'lucide-react';
import type { EvotingElectionResultSummary } from '@/lib/evoting/types';
import type { Chart as ChartInstance } from 'chart.js';
import { EvotingCandidatePhoto } from '@/components/evoting/evoting-media';

interface ElectionOption {
  id: string;
  title: string;
  status: string;
  is_active: boolean;
}

interface ClassGroup {
  id: string;
  name: string;
  members: string[];
}

const CHART_PALETTE = [
  '#2563eb',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ef4444',
  '#06b6d4',
  '#ec4899',
];

const STATUS_LABELS: Record<string, string> = {
  active: 'Berlangsung',
  upcoming: 'Terjadwal',
  draft: 'Draf',
  ended: 'Selesai',
};

function formatStatusLabel(status: string): string {
  return STATUS_LABELS[status] || status.toUpperCase();
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function useModalLifecycle(open: boolean, busy: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, busy, onClose]);
}

function PortalEvotingResultsContent() {
  const searchParams = useSearchParams();
  const initialElectionId = searchParams.get('electionId') || '';

  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [selectedElectionId, setSelectedElectionId] = useState(initialElectionId);
  const [summary, setSummary] = useState<EvotingElectionResultSummary | null>(null);
  const [canViewVotes, setCanViewVotes] = useState(false);
  const [canPrintBap, setCanPrintBap] = useState(false);
  const [institutionHeadmaster, setInstitutionHeadmaster] = useState({ name: '', nip: '' });
  const [loadingElections, setLoadingElections] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);

  // Adaptive auto-refresh (20s -> +10s up to 60s when unchanged)
  const [pollIntervalMs, setPollIntervalMs] = useState(20_000);
  const lastVotesRef = useRef<number>(-1);

  // Accordion & Chart state
  const [accordionOpen, setAccordionOpen] = useState(true);
  const [chartType, setChartType] = useState<'bar' | 'line'>('bar');
  const [groups, setGroups] = useState<ClassGroup[]>([]);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupMembers, setNewGroupMembers] = useState<string[]>([]);
  const [groupError, setGroupError] = useState('');

  // Lightbox HD Chart
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hdCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mainChartRef = useRef<ChartInstance | null>(null);
  const hdChartRef = useRef<ChartInstance | null>(null);

  // Modal Cetak Berita Acara PDF
  const [bapModalOpen, setBapModalOpen] = useState(false);
  const [bapForm, setBapForm] = useState({
    letterNumber: '',
    ketuaPanitiaName: '',
    pembinaName: '',
    headmasterName: '',
    headmasterNip: '',
  });
  const [printingBap, setPrintingBap] = useState(false);
  const [bapError, setBapError] = useState('');

  const electionsAbortRef = useRef<AbortController | null>(null);
  const resultsAbortRef = useRef<AbortController | null>(null);
  const resultsSeqRef = useRef(0);
  const bapLockRef = useRef(false);

  const handleUnauthorized = useCallback(() => {
    setSessionExpired(true);
    setGroupModalOpen(false);
    setLightboxOpen(false);
    setBapModalOpen(false);
    setSummary(null);
    setCanViewVotes(false);
    setCanPrintBap(false);
    setErrorStatus(401);
    setPageError('Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.');
  }, []);

  const closeGroupModal = useCallback(() => {
    setGroupModalOpen(false);
    setNewGroupName('');
    setNewGroupMembers([]);
    setGroupError('');
  }, []);

  const closeLightbox = useCallback(() => {
    setLightboxOpen(false);
  }, []);

  const closeBapModal = useCallback(() => {
    if (printingBap) return;
    setBapModalOpen(false);
    setBapError('');
  }, [printingBap]);

  useModalLifecycle(groupModalOpen, false, closeGroupModal);
  useModalLifecycle(lightboxOpen, false, closeLightbox);
  useModalLifecycle(bapModalOpen, printingBap, closeBapModal);

  const loadElections = useCallback(async () => {
    electionsAbortRef.current?.abort();
    const controller = new AbortController();
    electionsAbortRef.current = controller;

    setLoadingElections(true);
    setPageError('');
    setErrorStatus(null);
    setSessionExpired(false);

    try {
      const res = await fetch('/api/evoting/admin/elections', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const d = await parseJsonSafe<{ elections?: ElectionOption[]; error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        setLoading(false);
        return;
      }
      if (!res.ok || !d) {
        setErrorStatus(res.status);
        setPageError(
          d?.error ||
            (res.status === 403
              ? 'Anda tidak memiliki izin mengakses halaman Hasil Pemilihan.'
              : 'Gagal memuat daftar pemilihan.')
        );
        setLoading(false);
        return;
      }

      const list = d.elections || [];
      setElections(list);
      if (initialElectionId && list.some((e) => e.id === initialElectionId)) {
        setSelectedElectionId(initialElectionId);
      } else if (list.length > 0) {
        const pick =
          list.find((e) => e.status === 'active' && e.is_active) ||
          list.find((e) => e.status === 'active') ||
          list.find((e) => e.status === 'upcoming') ||
          list[0];
        setSelectedElectionId(pick.id);
      } else {
        setSelectedElectionId('');
        setLoading(false);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPageError('Koneksi terganggu saat memuat daftar pemilihan.');
      setLoading(false);
    } finally {
      if (!controller.signal.aborted) {
        setLoadingElections(false);
      }
    }
  }, [initialElectionId, handleUnauthorized]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadElections();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      electionsAbortRef.current?.abort();
      resultsAbortRef.current?.abort();
    };
  }, [loadElections]);

  const loadResults = useCallback(
    async (isBg = false) => {
      if (!selectedElectionId) return;
      resultsAbortRef.current?.abort();
      const controller = new AbortController();
      resultsAbortRef.current = controller;
      const seq = ++resultsSeqRef.current;

      if (isBg) {
        setRefreshing(true);
      } else {
        setLoading(true);
        setCanViewVotes(false);
        setCanPrintBap(false);
      }
      setPageError('');
      setErrorStatus(null);

      try {
        const res = await fetch(
          `/api/evoting/admin/results?electionId=${encodeURIComponent(selectedElectionId)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        if (seq !== resultsSeqRef.current) return;

        const d = await parseJsonSafe<{
          summary?: EvotingElectionResultSummary;
          permissions?: { canViewVotes?: boolean; canPrintBap?: boolean };
          institution?: { headmasterName?: string; headmasterNip?: string };
          error?: string;
        }>(res);

        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok || !d?.summary) {
          setErrorStatus(res.status);
          setPageError(d?.error || 'Gagal memuat hasil pemilihan.');
          if (!isBg) {
            setSummary(null);
            setCanViewVotes(false);
            setCanPrintBap(false);
          }
          return;
        }

        const nextSummary = d.summary;
        setSummary(nextSummary);
        setCanViewVotes(Boolean(d.permissions?.canViewVotes));
        setCanPrintBap(Boolean(d.permissions?.canPrintBap ?? d.permissions?.canViewVotes));
        if (d.institution) {
          setInstitutionHeadmaster({
            name: d.institution.headmasterName || '',
            nip: d.institution.headmasterNip || '',
          });
        }

        // Adaptive polling
        if (lastVotesRef.current !== -1) {
          if (nextSummary.stats.totalVotes !== lastVotesRef.current) {
            setPollIntervalMs(20_000);
          } else {
            setPollIntervalMs((prev) => Math.min(60_000, prev + 10_000));
          }
        }
        lastVotesRef.current = nextSummary.stats.totalVotes;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== resultsSeqRef.current) return;
        if (!isBg) {
          setPageError('Koneksi terganggu saat memuat hasil pemilihan.');
        }
      } finally {
        if (seq === resultsSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [selectedElectionId, handleUnauthorized]
  );

  useEffect(() => {
    if (!selectedElectionId) return;
    lastVotesRef.current = -1;
    const timer = window.setTimeout(() => {
      setPollIntervalMs(20_000);
      setGroups([]);
      void loadResults(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedElectionId, loadResults]);

  useEffect(() => {
    if (!selectedElectionId || sessionExpired) return;
    const t = window.setInterval(() => {
      if (!document.hidden) void loadResults(true);
    }, pollIntervalMs);
    return () => window.clearInterval(t);
  }, [selectedElectionId, pollIntervalMs, loadResults, sessionExpired]);

  // Hitung data grafik dengan dukungan Pengelompokan Kelas (Client-Side Grouping)
  const chartDataComputed = useMemo(() => {
    if (!summary || !canViewVotes) return null;
    if (summary.candidates.length === 0 || summary.classBreakdown.length === 0) return null;

    const groupedMembers = new Set(groups.flatMap((g) => g.members));
    const labels: string[] = [];
    const buckets: Array<{ label: string; rows: typeof summary.classBreakdown }> = [];

    for (const g of groups) {
      const rows = summary.classBreakdown.filter((r) => g.members.includes(r.className));
      if (rows.length > 0) {
        labels.push(g.name);
        buckets.push({ label: g.name, rows });
      }
    }
    for (const cls of summary.classBreakdown) {
      if (!groupedMembers.has(cls.className)) {
        labels.push(cls.className);
        buckets.push({ label: cls.className, rows: [cls] });
      }
    }

    const usePoints = summary.election.useClassPoints;
    const datasets = summary.candidates.map((c, idx) => ({
      label: `No. ${c.orderNumber} ${c.name}`,
      backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
      borderColor: CHART_PALETTE[idx % CHART_PALETTE.length],
      borderWidth: 2,
      tension: 0.25,
      data: buckets.map((b) =>
        b.rows.reduce(
          (acc, r) =>
            acc +
            (usePoints
              ? r.candidatePoints[c.candidateId] || 0
              : r.candidateVotes[c.candidateId] || 0),
          0
        )
      ),
    }));

    return { labels, datasets };
  }, [summary, canViewVotes, groups]);

  // Render Chart.js pada canvas utama
  useEffect(() => {
    if (!chartDataComputed || !mainCanvasRef.current) return;
    let cancelled = false;
    import('chart.js/auto').then(({ default: Chart }) => {
      if (cancelled || !mainCanvasRef.current) return;
      mainChartRef.current?.destroy();
      mainChartRef.current = new Chart(mainCanvasRef.current, {
        type: chartType,
        data: chartDataComputed,
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { position: 'bottom' },
          },
          scales: {
            y: { beginAtZero: true, ticks: { precision: 0 } },
          },
        },
      });
    });
    return () => {
      cancelled = true;
      mainChartRef.current?.destroy();
      mainChartRef.current = null;
    };
  }, [chartDataComputed, chartType]);

  // Render Chart.js HD 2x Retina pada Lightbox
  useEffect(() => {
    if (!lightboxOpen || !chartDataComputed || !hdCanvasRef.current) return;
    let cancelled = false;
    import('chart.js/auto').then(({ default: Chart }) => {
      if (cancelled || !hdCanvasRef.current) return;
      hdChartRef.current?.destroy();
      hdChartRef.current = new Chart(hdCanvasRef.current, {
        type: chartType,
        data: chartDataComputed,
        options: {
          responsive: true,
          maintainAspectRatio: false,
          devicePixelRatio: Math.max(2, window.devicePixelRatio || 2),
          plugins: {
            legend: { position: 'bottom' },
            title: {
              display: true,
              text: `${summary?.election.title || 'Hasil eVoting'} — Perolehan per Kelas/Unit`,
            },
          },
          scales: {
            y: { beginAtZero: true, ticks: { precision: 0 } },
          },
        },
      });
    });
    return () => {
      cancelled = true;
      hdChartRef.current?.destroy();
      hdChartRef.current = null;
    };
  }, [lightboxOpen, chartDataComputed, chartType, summary?.election.title]);

  function handleDownloadPng() {
    const canvas = hdCanvasRef.current || mainCanvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png', 1.0);
    const a = document.createElement('a');
    a.href = url;
    a.download = `grafik-evoting-${selectedElectionId.slice(0, 8) || 'hasil'}.png`;
    a.click();
  }

  function openBapModal() {
    if (!canPrintBap || !selectedElectionId) return;
    setBapError('');
    setBapForm((f) => ({
      ...f,
      headmasterName: f.headmasterName || institutionHeadmaster.name,
      headmasterNip: f.headmasterNip || institutionHeadmaster.nip,
    }));
    setBapModalOpen(true);
  }

  async function handlePrintBap(e: React.FormEvent) {
    e.preventDefault();
    if (!canPrintBap || !selectedElectionId || bapLockRef.current) return;
    bapLockRef.current = true;
    setPrintingBap(true);
    setBapError('');
    try {
      const res = await fetch('/api/evoting/admin/results/bap-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          electionId: selectedElectionId,
          letterNumber: bapForm.letterNumber.trim(),
          ketuaPanitiaName: bapForm.ketuaPanitiaName.trim(),
          pembinaName: bapForm.pembinaName.trim(),
          headmasterName: bapForm.headmasterName.trim(),
          headmasterNip: bapForm.headmasterNip.trim(),
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        const d = await parseJsonSafe<{ error?: string }>(res);
        setBapError(d?.error || 'Gagal mencetak Berita Acara PDF.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'berita-acara-evoting.pdf';
      a.click();
      URL.revokeObjectURL(url);
      setBapModalOpen(false);
    } catch {
      setBapError('Koneksi terganggu saat membuat Berita Acara PDF.');
    } finally {
      bapLockRef.current = false;
      setPrintingBap(false);
    }
  }

  function handleAddGroup() {
    const cleanName = newGroupName.trim();
    if (!cleanName) {
      setGroupError('Nama grup wajib diisi.');
      return;
    }
    if (newGroupMembers.length < 2) {
      setGroupError('Pilih minimal 2 kelas/unit untuk membuat grup.');
      return;
    }
    if (groups.some((g) => g.name.toLowerCase() === cleanName.toLowerCase())) {
      setGroupError('Nama grup sudah digunakan.');
      return;
    }
    setGroups((prev) => [
      ...prev,
      { id: String(Date.now()), name: cleanName, members: newGroupMembers },
    ]);
    setNewGroupName('');
    setNewGroupMembers([]);
    setGroupError('');
  }

  const usedInGroups = useMemo(() => new Set(groups.flatMap((g) => g.members)), [groups]);
  const usePoints = Boolean(summary?.election.useClassPoints);

  if (sessionExpired || (!loadingElections && !loading && pageError && !summary && elections.length === 0)) {
    const isUnauth = sessionExpired || errorStatus === 401;
    const isForbidden = errorStatus === 403;
    return (
      <div className="p-4 sm:p-6 max-w-2xl mx-auto">
        <div
          role="alert"
          className="bg-white border border-red-200 rounded-2xl p-6 shadow-xs space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-bold text-slate-900">
                {isUnauth
                  ? 'Sesi Login Berakhir'
                  : isForbidden
                    ? 'Akses Dibatasi'
                    : 'Gagal Memuat Hasil Pemilihan'}
              </h2>
              <p className="text-sm text-slate-600 break-words">
                {pageError || 'Terjadi kendala saat mengambil data hasil pemilihan.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isUnauth ? (
              <Link
                href="/login?next=/portal/evoting/hasil"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold"
              >
                <LogIn className="w-4 h-4" />
                Login Kembali
              </Link>
            ) : isForbidden ? (
              <Link
                href="/portal"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-sm font-semibold"
              >
                Kembali ke Portal
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => void loadElections()}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold"
              >
                <RefreshCw className="w-4 h-4" />
                Coba Lagi
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl w-full overflow-x-hidden mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-blue-600 shrink-0" />
            <span className="truncate">Hasil Pemilihan, Grafik & Berita Acara</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Live refresh adaptif ({Math.round(pollIntervalMs / 1000)} detik) · Partisipasi per
            kelas/unit & ekspor resmi.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {selectedElectionId && (
            <button
              type="button"
              onClick={() => void loadResults(true)}
              disabled={refreshing || loading}
              aria-busy={refreshing}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Memperbarui...' : 'Refresh'}
            </button>
          )}
          {canViewVotes && selectedElectionId && (
            <a
              href={`/api/evoting/admin/results/export-xlsx?electionId=${encodeURIComponent(selectedElectionId)}`}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              Export XLSX
            </a>
          )}
          {canPrintBap && selectedElectionId && (
            <button
              type="button"
              onClick={openBapModal}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-semibold"
            >
              <FileText className="w-3.5 h-3.5" />
              Cetak Berita Acara PDF
            </button>
          )}
        </div>
      </div>

      {/* Inline error */}
      {pageError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
        >
          <span className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span className="break-words">{pageError}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadResults(false)}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Selector Pemilihan */}
      {elections.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-3 shadow-xs">
          <label
            htmlFor="results-election-select"
            className="text-xs font-bold text-slate-600 uppercase shrink-0"
          >
            Pilih Pemilihan:
          </label>
          <select
            id="results-election-select"
            value={selectedElectionId}
            onChange={(e) => setSelectedElectionId(e.target.value)}
            className="w-full sm:flex-1 sm:min-w-[240px] min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {elections.map((el) => (
              <option key={el.id} value={el.id}>
                {el.title} ({formatStatusLabel(el.status)})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Main Content */}
      {loadingElections || loading ? (
        <div
          className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500"
          role="status"
        >
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          <span>Memuat hasil pemilihan...</span>
        </div>
      ) : elections.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-sm shadow-xs">
          Belum ada jadwal pemilihan dalam wewenang Anda.
        </div>
      ) : !summary ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-sm shadow-xs">
          Pilih jadwal pemilihan untuk melihat hasil.
        </div>
      ) : (
        <div className="space-y-6">
          {/* Statistik 4 atau 5 Kartu */}
          <div
            className={`grid grid-cols-2 ${usePoints && canViewVotes ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3`}
          >
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-xs text-slate-500">Total Pemilih</p>
              <p className="text-2xl font-bold text-slate-900 tabular-nums">
                {summary.stats.totalVoters.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-xs text-emerald-600">Sudah Memilih</p>
              <p className="text-2xl font-bold text-emerald-700 tabular-nums">
                {summary.stats.votedCount.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-xs text-amber-600">Belum Memilih</p>
              <p className="text-2xl font-bold text-amber-700 tabular-nums">
                {summary.stats.notVotedCount.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-xs text-blue-600">Partisipasi</p>
              <p className="text-2xl font-bold text-blue-700 tabular-nums">
                {summary.stats.participationRate}%
              </p>
            </div>
            {usePoints && canViewVotes && (
              <div className="col-span-2 lg:col-span-1 bg-violet-50 rounded-2xl border border-violet-200 p-4 shadow-xs">
                <p className="text-xs text-violet-700">Total Poin</p>
                <p className="text-2xl font-bold text-violet-900 tabular-nums">
                  {summary.stats.totalPoints.toLocaleString('id-ID')}
                </p>
              </div>
            )}
          </div>

          {/* Info transparansi untuk role Panitia */}
          {!canViewVotes && (
            <div className="bg-blue-50/70 border border-blue-200 rounded-2xl p-4 flex items-start gap-3 text-xs text-blue-900">
              <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <p>
                Perolehan suara per kandidat, grafik paslon, dan ekspor Berita Acara disembunyikan
                untuk peran <strong>Panitia</strong> demi menjaga netralitas. Anda tetap dapat
                memantau tingkat partisipasi pemilih per kelas di bawah ini.
              </p>
            </div>
          )}

          {/* Panel Perolehan Suara (disembunyikan untuk role panitia) */}
          {canViewVotes && (
            <>
              {summary.winner && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4 shadow-xs overflow-hidden">
                  <div className="w-full max-w-[140px] sm:w-32 shrink-0">
                    <EvotingCandidatePhoto
                      isEmptyBox={summary.winner.isEmptyBox}
                      isPair={!summary.winner.isEmptyBox && Boolean(summary.winner.pairName)}
                      name={summary.winner.name}
                      photoUrl={summary.winner.photoUrl}
                      pairName={summary.winner.pairName}
                      pairPhotoUrl={summary.winner.pairPhotoUrl}
                      orderNumber={summary.winner.orderNumber}
                      heightClass="h-24"
                      roundedClass="rounded-xl border border-amber-200"
                      compact
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold uppercase text-amber-700 inline-flex items-center gap-1.5">
                      <Trophy className="w-4 h-4 text-amber-500 shrink-0" />
                      Perolehan Tertinggi
                    </p>
                    <p className="text-base sm:text-lg font-bold text-slate-900 break-words mt-0.5">
                      No. {summary.winner.orderNumber} — {summary.winner.name}
                      {summary.winner.pairName ? ` & ${summary.winner.pairName}` : ''}
                    </p>
                    <p className="text-xs text-amber-900 tabular-nums">
                      {usePoints
                        ? `${summary.winner.pointTotal.toLocaleString('id-ID')} poin (${summary.winner.pointPercentage}%) · ${summary.winner.voteCount.toLocaleString('id-ID')} suara`
                        : `${summary.winner.voteCount.toLocaleString('id-ID')} suara (${summary.winner.votePercentage}%)`}
                    </p>
                  </div>
                </div>
              )}

              {summary.isTie && summary.tiedCandidates.length > 1 && (
                <div className="bg-indigo-50 border border-indigo-200 rounded-2xl p-5 flex items-start sm:items-center gap-4 shadow-xs">
                  <Scale className="w-8 h-8 text-indigo-600 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold uppercase text-indigo-700">
                      Perolehan Seri (Imbang)
                    </p>
                    <p className="text-sm sm:text-base font-bold text-slate-900 break-words">
                      {summary.tiedCandidates
                        .map((c) => `No. ${c.orderNumber} ${c.name}`)
                        .join(' vs ')}
                    </p>
                    <p className="text-xs text-indigo-900 tabular-nums">
                      {usePoints
                        ? `Sama-sama memperoleh ${summary.tiedCandidates[0].pointTotal.toLocaleString('id-ID')} poin`
                        : `Sama-sama memperoleh ${summary.tiedCandidates[0].voteCount.toLocaleString('id-ID')} suara`}
                    </p>
                  </div>
                </div>
              )}

              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
                <h2 className="text-sm font-bold text-slate-900">
                  Perolehan {usePoints ? 'Poin & Suara' : 'Suara'} Kandidat
                </h2>
                {summary.candidates.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    Belum ada kandidat aktif pada pemilihan ini.
                  </p>
                ) : (
                  summary.candidates.map((c, idx) => {
                    const pct = usePoints ? c.pointPercentage : c.votePercentage;
                    const safePct = Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0;
                    return (
                      <div key={c.candidateId} className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <div className="w-14 sm:w-20 shrink-0">
                          <EvotingCandidatePhoto
                            isEmptyBox={c.isEmptyBox}
                            isPair={!c.isEmptyBox && Boolean(c.pairName)}
                            name={c.name}
                            photoUrl={c.photoUrl}
                            pairName={c.pairName}
                            pairPhotoUrl={c.pairPhotoUrl}
                            orderNumber={c.orderNumber}
                            heightClass="h-14"
                            roundedClass="rounded-xl border border-slate-200"
                            compact
                          />
                        </div>
                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 text-sm">
                            <span className="font-semibold text-slate-900 break-words min-w-0">
                              #{c.rank} · No. {c.orderNumber} — {c.name}
                              {c.pairName ? ` & ${c.pairName}` : ''}
                              {c.isEmptyBox ? ' (Kotak Kosong)' : ''}
                            </span>
                            <span className="font-bold text-slate-800 tabular-nums shrink-0">
                              {usePoints
                                ? `${c.pointTotal.toLocaleString('id-ID')} poin (${c.pointPercentage}%) · ${c.voteCount.toLocaleString('id-ID')} suara`
                                : `${c.voteCount.toLocaleString('id-ID')} suara (${c.votePercentage}%)`}
                            </span>
                          </div>
                          <div className="h-3 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-500"
                              style={{
                                width: `${safePct}%`,
                                backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Grafik Suara per Kelas/Unit per Paslon */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900">
                    Grafik {usePoints ? 'Poin' : 'Suara'} per Kelas / Unit
                  </h2>
                  {chartDataComputed && (
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="flex rounded-xl border border-slate-200 overflow-hidden text-xs font-semibold">
                        <button
                          type="button"
                          onClick={() => setChartType('bar')}
                          className={`min-h-[36px] px-3 py-1.5 ${
                            chartType === 'bar'
                              ? 'bg-blue-600 text-white'
                              : 'bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          Bar
                        </button>
                        <button
                          type="button"
                          onClick={() => setChartType('line')}
                          className={`min-h-[36px] px-3 py-1.5 ${
                            chartType === 'line'
                              ? 'bg-blue-600 text-white'
                              : 'bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          Line
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setGroupError('');
                          setGroupModalOpen(true);
                        }}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        Kelola Grup ({groups.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setLightboxOpen(true)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        Zoom HD
                      </button>
                    </div>
                  )}
                </div>

                {chartDataComputed ? (
                  <div className="h-72 sm:h-80 relative">
                    <canvas ref={mainCanvasRef} />
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    Data kelas atau kandidat belum tersedia untuk menampilkan grafik.
                  </p>
                )}
              </div>
            </>
          )}

          {/* Akordeon Partisipasi per Kelas / Unit */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
            <button
              type="button"
              onClick={() => setAccordionOpen((v) => !v)}
              aria-expanded={accordionOpen}
              className="w-full min-h-[52px] px-5 py-4 flex items-center justify-between text-left font-bold text-sm text-slate-900 hover:bg-slate-50"
            >
              <span>Partisipasi per Kelas / Unit ({summary.classBreakdown.length})</span>
              {accordionOpen ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
            </button>

            {accordionOpen && (
              <div className="border-t border-slate-100">
                {summary.classBreakdown.length === 0 ? (
                  <p className="p-6 text-center text-xs text-slate-500">
                    Belum ada data kelas/unit pemilih pada pemilihan ini.
                  </p>
                ) : (
                  <>
                    {/* Mobile Cards */}
                    <div className="md:hidden divide-y divide-slate-100">
                      {summary.classBreakdown.map((cls) => (
                        <div key={cls.className} className="p-4 space-y-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-900 text-sm break-words">
                              {cls.className}
                            </span>
                            <span
                              className={`font-bold tabular-nums ${
                                cls.participationRate >= 80
                                  ? 'text-emerald-700'
                                  : cls.participationRate >= 50
                                    ? 'text-amber-700'
                                    : 'text-red-600'
                              }`}
                            >
                              {cls.participationRate}%
                            </span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 text-[11px] bg-slate-50 rounded-xl p-2.5 tabular-nums">
                            <div>
                              <span className="text-slate-500 block">Pemilih</span>
                              <b className="text-slate-800">{cls.totalVoters}</b>
                            </div>
                            <div>
                              <span className="text-emerald-600 block">Memilih</span>
                              <b className="text-emerald-700">{cls.votedCount}</b>
                            </div>
                            <div>
                              <span className="text-amber-600 block">Belum</span>
                              <b className="text-amber-700">{cls.notVotedCount}</b>
                            </div>
                          </div>
                          {usePoints && canViewVotes && (
                            <div className="flex items-center justify-between text-[11px] text-violet-700 pt-0.5 tabular-nums">
                              <span>Bobot: {cls.pointWeight} poin</span>
                              <span className="font-bold">
                                Total: {cls.totalPoints.toLocaleString('id-ID')} poin
                              </span>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Desktop Table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 text-slate-600 uppercase">
                          <tr>
                            <th className="px-4 py-2.5">Kelas / Unit</th>
                            <th className="px-4 py-2.5 text-right">Pemilih</th>
                            <th className="px-4 py-2.5 text-right">Memilih</th>
                            <th className="px-4 py-2.5 text-right">Belum</th>
                            <th className="px-4 py-2.5 text-right">Partisipasi</th>
                            {usePoints && canViewVotes && (
                              <th className="px-4 py-2.5 text-right">Bobot</th>
                            )}
                            {usePoints && canViewVotes && (
                              <th className="px-4 py-2.5 text-right">Total Poin</th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 tabular-nums">
                          {summary.classBreakdown.map((cls) => (
                            <tr key={cls.className} className="hover:bg-slate-50/70">
                              <td className="px-4 py-2.5 font-semibold text-slate-900">
                                {cls.className}
                              </td>
                              <td className="px-4 py-2.5 text-right">{cls.totalVoters}</td>
                              <td className="px-4 py-2.5 text-right text-emerald-700 font-semibold">
                                {cls.votedCount}
                              </td>
                              <td className="px-4 py-2.5 text-right text-amber-700">
                                {cls.notVotedCount}
                              </td>
                              <td className="px-4 py-2.5 text-right font-bold">
                                <span
                                  className={
                                    cls.participationRate >= 80
                                      ? 'text-emerald-700'
                                      : cls.participationRate >= 50
                                        ? 'text-amber-700'
                                        : 'text-red-600'
                                  }
                                >
                                  {cls.participationRate}%
                                </span>
                              </td>
                              {usePoints && canViewVotes && (
                                <td className="px-4 py-2.5 text-right">{cls.pointWeight} poin</td>
                              )}
                              {usePoints && canViewVotes && (
                                <td className="px-4 py-2.5 text-right font-bold text-violet-700">
                                  {cls.totalPoints.toLocaleString('id-ID')}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Kelola Grup Kelas */}
      {groupModalOpen && summary && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="group-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeGroupModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <h3 id="group-modal-title" className="font-bold text-slate-900 truncate">
                Kelola Grup Kelas pada Grafik
              </h3>
              <button
                type="button"
                onClick={closeGroupModal}
                aria-label="Tutup modal grup kelas"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {groupError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-700 font-medium"
                >
                  {groupError}
                </div>
              )}

              <div className="space-y-2.5">
                <input
                  placeholder="Nama Grup (mis. Kelas X, atau GTK)"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddGroup();
                    }
                  }}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto p-2.5 border border-slate-200 rounded-xl">
                  {summary.classBreakdown.map((c) => {
                    const locked = usedInGroups.has(c.className);
                    const picked = newGroupMembers.includes(c.className);
                    return (
                      <button
                        key={c.className}
                        type="button"
                        disabled={locked}
                        onClick={() =>
                          setNewGroupMembers((prev) =>
                            picked ? prev.filter((x) => x !== c.className) : [...prev, c.className]
                          )
                        }
                        className={`min-h-[32px] px-2.5 py-1 rounded-lg border font-semibold ${
                          locked
                            ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                            : picked
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                        }`}
                      >
                        {c.className}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={!newGroupName.trim() || newGroupMembers.length < 2}
                  onClick={handleAddGroup}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold"
                >
                  Buat Grup (Min. 2 Kelas)
                </button>
              </div>

              {groups.length > 0 && (
                <div className="border-t border-slate-200 pt-3 space-y-2">
                  {groups.map((g) => (
                    <div
                      key={g.id}
                      className="flex items-center justify-between gap-2 bg-slate-50 px-3 py-2.5 rounded-xl"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 break-words">{g.name}</p>
                        <p className="text-slate-500 break-words">{g.members.join(', ')}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setGroups((p) => p.filter((x) => x.id !== g.id))}
                        className="min-h-[32px] px-2 text-red-600 hover:underline font-semibold shrink-0"
                      >
                        Hapus
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end shrink-0">
              <button
                type="button"
                onClick={closeGroupModal}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                Selesai
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lightbox HD Chart + Unduh PNG */}
      {lightboxOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/80 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lightbox-chart-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeLightbox();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl w-full max-w-5xl max-h-[92dvh] flex flex-col overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <h3 id="lightbox-chart-title" className="font-bold text-slate-900">
                Grafik HD (2× Retina)
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadPng}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh PNG
                </button>
                <button
                  type="button"
                  onClick={closeLightbox}
                  aria-label="Tutup pratinjau grafik HD"
                  className="p-2 rounded-xl text-slate-500 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 overflow-y-auto flex-1">
              <div className="h-[60dvh] min-h-[260px] relative">
                <canvas ref={hdCanvasRef} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Cetak Berita Acara Hasil Pemilihan PDF */}
      {bapModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bap-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeBapModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <h3 id="bap-modal-title" className="font-bold text-slate-900 truncate">
                Cetak Berita Acara Hasil Pemilihan PDF
              </h3>
              <button
                type="button"
                onClick={closeBapModal}
                disabled={printingBap}
                aria-label="Tutup modal cetak Berita Acara"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handlePrintBap} className="flex flex-col min-h-0 flex-1">
              <div className="p-5 overflow-y-auto space-y-3 text-xs">
                <p className="text-slate-500">
                  Dokumen akan dilengkapi kop madrasah SIMMS, rincian bobot poin (bila aktif), dan
                  QR Code verifikasi keaslian.
                </p>

                {bapError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-700 font-medium"
                  >
                    {bapError}
                  </div>
                )}

                <div>
                  <label htmlFor="bap-letter" className="block font-semibold mb-1 text-slate-700">
                    Nomor Surat Berita Acara
                  </label>
                  <input
                    id="bap-letter"
                    maxLength={120}
                    placeholder="Contoh: 012/BA-EVOTING/OSIM/2026"
                    value={bapForm.letterNumber}
                    onChange={(e) => setBapForm({ ...bapForm, letterNumber: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="bap-ketua" className="block font-semibold mb-1 text-slate-700">
                    Nama Ketua Panitia
                  </label>
                  <input
                    id="bap-ketua"
                    maxLength={120}
                    value={bapForm.ketuaPanitiaName}
                    onChange={(e) => setBapForm({ ...bapForm, ketuaPanitiaName: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="bap-pembina" className="block font-semibold mb-1 text-slate-700">
                    Nama Pembina OSIM / Penanggung Jawab
                  </label>
                  <input
                    id="bap-pembina"
                    maxLength={120}
                    value={bapForm.pembinaName}
                    onChange={(e) => setBapForm({ ...bapForm, pembinaName: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="bap-hm" className="block font-semibold mb-1 text-slate-700">
                    Nama Kepala Madrasah
                  </label>
                  <input
                    id="bap-hm"
                    maxLength={120}
                    value={bapForm.headmasterName}
                    onChange={(e) => setBapForm({ ...bapForm, headmasterName: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label htmlFor="bap-nip" className="block font-semibold mb-1 text-slate-700">
                    NIP Kepala Madrasah (Opsional)
                  </label>
                  <input
                    id="bap-nip"
                    maxLength={60}
                    value={bapForm.headmasterNip}
                    onChange={(e) => setBapForm({ ...bapForm, headmasterNip: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={closeBapModal}
                  disabled={printingBap}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={printingBap}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {printingBap && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {printingBap ? 'Membuat PDF...' : 'Unduh Berita Acara PDF'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function PortalEvotingResultsPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 flex justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      }
    >
      <PortalEvotingResultsContent />
    </Suspense>
  );
}
