'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Loader2,
  Maximize2,
  RefreshCw,
  Trophy,
  X,
} from 'lucide-react';
import type { EvotingElectionResultSummary } from '@/lib/evoting/types';
import type { Chart as ChartInstance } from 'chart.js';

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

function PortalEvotingResultsContent() {
  const searchParams = useSearchParams();
  const initialElectionId = searchParams.get('electionId') || '';

  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [selectedElectionId, setSelectedElectionId] = useState(initialElectionId);
  const [summary, setSummary] = useState<EvotingElectionResultSummary | null>(null);
  const [canViewVotes, setCanViewVotes] = useState(true);
  const [institutionHeadmaster, setInstitutionHeadmaster] = useState({ name: '', nip: '' });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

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

  useEffect(() => {
    fetch('/api/evoting/admin/elections', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        const list = (d.elections || []) as ElectionOption[];
        setElections(list);
        if (!initialElectionId && list.length > 0) {
          const pick =
            list.find((e) => e.status === 'active' && e.is_active) ||
            list.find((e) => e.status === 'active') ||
            list.find((e) => e.status === 'upcoming') ||
            list[0];
          setSelectedElectionId(pick.id);
        } else if (list.length === 0) {
          setLoading(false);
        }
      });
  }, [initialElectionId]);

  const loadResults = useCallback(
    async (isBg = false) => {
      if (!selectedElectionId) return;
      if (isBg) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await fetch(`/api/evoting/admin/results?electionId=${selectedElectionId}`, {
          cache: 'no-store',
        });
        const d = await res.json();
        if (!res.ok) return;
        const nextSummary = d.summary as EvotingElectionResultSummary;
        setSummary(nextSummary);
        setCanViewVotes(Boolean(d.permissions?.canViewVotes));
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
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedElectionId]
  );

  useEffect(() => {
    lastVotesRef.current = -1;
    const timer = window.setTimeout(() => {
      setPollIntervalMs(20_000);
      setGroups([]);
      void loadResults(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadResults]);

  useEffect(() => {
    if (!selectedElectionId) return;
    const t = setInterval(() => {
      if (!document.hidden) loadResults(true);
    }, pollIntervalMs);
    return () => clearInterval(t);
  }, [selectedElectionId, pollIntervalMs, loadResults]);

  // Hitung data grafik dengan dukungan Pengelompokan Kelas (Client-Side Grouping)
  const chartDataComputed = useMemo(() => {
    if (!summary || !canViewVotes) return null;
    const groupedMembers = new Set(groups.flatMap((g) => g.members));
    const labels: string[] = [];
    const buckets: Array<{ label: string; rows: typeof summary.classBreakdown }> = [];

    for (const g of groups) {
      const rows = summary.classBreakdown.filter((r) => g.members.includes(r.className));
      labels.push(g.name);
      buckets.push({ label: g.name, rows });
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
            acc + (usePoints ? r.candidatePoints[c.candidateId] || 0 : r.candidateVotes[c.candidateId] || 0),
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
    a.download = `grafik-evoting-${selectedElectionId.slice(0, 8)}.png`;
    a.click();
  }

  async function handlePrintBap(e: React.FormEvent) {
    e.preventDefault();
    setPrintingBap(true);
    try {
      const res = await fetch('/api/evoting/admin/results/bap-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          electionId: selectedElectionId,
          ...bapForm,
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        alert(d.error || 'Gagal mencetak Berita Acara PDF.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `berita-acara-evoting.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      setBapModalOpen(false);
    } finally {
      setPrintingBap(false);
    }
  }

  const usedInGroups = new Set(groups.flatMap((g) => g.members));
  const usePoints = Boolean(summary?.election.useClassPoints);

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl w-full overflow-x-hidden mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 className="w-6 h-6 text-blue-600" />
            Hasil Pemilihan, Grafik & Berita Acara
          </h1>
          <p className="text-sm text-slate-500">
            Live refresh adaptif ({Math.round(pollIntervalMs / 1000)} detik) · Partisipasi per kelas/unit & ekspor resmi.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => loadResults(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {canViewVotes && selectedElectionId && (
            <>
              <a
                href={`/api/evoting/admin/results/export-xlsx?electionId=${encodeURIComponent(selectedElectionId)}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Export XLSX
              </a>
              <button
                onClick={() => {
                  setBapForm((f) => ({
                    ...f,
                    headmasterName: f.headmasterName || institutionHeadmaster.name,
                    headmasterNip: f.headmasterNip || institutionHeadmaster.nip,
                  }));
                  setBapModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-xs font-semibold"
              >
                <FileText className="w-3.5 h-3.5" />
                Cetak Berita Acara PDF
              </button>
            </>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-3">
        <label className="text-xs font-bold text-slate-600 uppercase">Pilih Pemilihan:</label>
        <select
          value={selectedElectionId}
          onChange={(e) => setSelectedElectionId(e.target.value)}
          className="w-full sm:flex-1 sm:min-w-[240px] min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium"
        >
          {elections.map((el) => (
            <option key={el.id} value={el.id}>
              {el.title} ({el.status.toUpperCase()})
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : !summary ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-sm">
          Pilih jadwal pemilihan untuk melihat hasil.
        </div>
      ) : (
        <div className="space-y-6">
          {/* Statistik 4 atau 5 Kartu */}
          <div className={`grid grid-cols-2 ${usePoints ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3`}>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Total Pemilih</p>
              <p className="text-2xl font-bold text-slate-900">{summary.stats.totalVoters}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs text-emerald-600">Sudah Memilih</p>
              <p className="text-2xl font-bold text-emerald-700">{summary.stats.votedCount}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs text-amber-600">Belum Memilih</p>
              <p className="text-2xl font-bold text-amber-700">{summary.stats.notVotedCount}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs text-blue-600">Partisipasi</p>
              <p className="text-2xl font-bold text-blue-700">{summary.stats.participationRate}%</p>
            </div>
            {usePoints && (
              <div className="bg-violet-50 rounded-2xl border border-violet-200 p-4">
                <p className="text-xs text-violet-700">Total Poin</p>
                <p className="text-2xl font-bold text-violet-900">{summary.stats.totalPoints}</p>
              </div>
            )}
          </div>

          {/* Panel Perolehan Suara (disembunyikan untuk role panitia) */}
          {canViewVotes && (
            <>
              {summary.winner && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 flex items-center gap-4">
                  <Trophy className="w-8 h-8 text-amber-500 shrink-0" />
                  <div>
                    <p className="text-xs font-bold uppercase text-amber-700">Perolehan Tertinggi</p>
                    <p className="text-lg font-bold text-slate-900">
                      No. {summary.winner.orderNumber} — {summary.winner.name}
                      {summary.winner.pairName ? ` & ${summary.winner.pairName}` : ''}
                    </p>
                    <p className="text-xs text-amber-900">
                      {usePoints
                        ? `${summary.winner.pointTotal} poin (${summary.winner.pointPercentage}%) · ${summary.winner.voteCount} suara`
                        : `${summary.winner.voteCount} suara (${summary.winner.votePercentage}%)`}
                    </p>
                  </div>
                </div>
              )}

              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <h2 className="text-sm font-bold text-slate-900">
                  Perolehan {usePoints ? 'Poin & Suara' : 'Suara'} Kandidat
                </h2>
                {summary.candidates.map((c, idx) => {
                  const pct = usePoints ? c.pointPercentage : c.votePercentage;
                  return (
                    <div key={c.candidateId} className="space-y-1.5">
                      <div className="flex flex-wrap justify-between gap-1 text-sm">
                        <span className="font-semibold text-slate-900 break-words">
                          #{c.rank} · No. {c.orderNumber} — {c.name}
                          {c.pairName ? ` & ${c.pairName}` : ''}
                          {c.isEmptyBox ? ' (Kotak Kosong)' : ''}
                        </span>
                        <span className="font-bold text-slate-800">
                          {usePoints
                            ? `${c.pointTotal} poin (${c.pointPercentage}%) · ${c.voteCount} suara`
                            : `${c.voteCount} suara (${c.votePercentage}%)`}
                        </span>
                      </div>
                      <div className="h-3 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${Math.min(100, pct)}%`,
                            backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Grafik Suara per Kelas/Unit per Paslon */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-sm font-bold text-slate-900">
                    Grafik {usePoints ? 'Poin' : 'Suara'} per Kelas / Unit
                  </h2>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="flex rounded-lg border border-slate-200 overflow-hidden text-xs font-semibold">
                      <button
                        onClick={() => setChartType('bar')}
                        className={`px-3 py-1.5 ${chartType === 'bar' ? 'bg-blue-600 text-white' : 'bg-white text-slate-700'}`}
                      >
                        Bar
                      </button>
                      <button
                        onClick={() => setChartType('line')}
                        className={`px-3 py-1.5 ${chartType === 'line' ? 'bg-blue-600 text-white' : 'bg-white text-slate-700'}`}
                      >
                        Line
                      </button>
                    </div>
                    <button
                      onClick={() => setGroupModalOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Kelola Grup ({groups.length})
                    </button>
                    <button
                      onClick={() => setLightboxOpen(true)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                      Zoom HD
                    </button>
                  </div>
                </div>
                <div className="h-80 relative">
                  <canvas ref={mainCanvasRef} />
                </div>
              </div>
            </>
          )}

          {/* Akordeon Partisipasi per Kelas / Unit */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <button
              onClick={() => setAccordionOpen((v) => !v)}
              className="w-full px-5 py-4 flex items-center justify-between text-left font-bold text-sm text-slate-900 hover:bg-slate-50"
            >
              <span>Partisipasi per Kelas / Unit ({summary.classBreakdown.length})</span>
              {accordionOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {accordionOpen && (
              <div className="overflow-x-auto border-t border-slate-100">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase">
                    <tr>
                      <th className="px-4 py-2.5">Kelas / Unit</th>
                      <th className="px-4 py-2.5 text-right">Pemilih</th>
                      <th className="px-4 py-2.5 text-right">Memilih</th>
                      <th className="px-4 py-2.5 text-right">Belum</th>
                      <th className="px-4 py-2.5 text-right">Partisipasi</th>
                      {usePoints && <th className="px-4 py-2.5 text-right">Bobot</th>}
                      {usePoints && <th className="px-4 py-2.5 text-right">Total Poin</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.classBreakdown.map((cls) => (
                      <tr key={cls.className}>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{cls.className}</td>
                        <td className="px-4 py-2.5 text-right">{cls.totalVoters}</td>
                        <td className="px-4 py-2.5 text-right text-emerald-700 font-semibold">{cls.votedCount}</td>
                        <td className="px-4 py-2.5 text-right text-amber-700">{cls.notVotedCount}</td>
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
                        {usePoints && <td className="px-4 py-2.5 text-right">{cls.pointWeight} poin</td>}
                        {usePoints && <td className="px-4 py-2.5 text-right font-bold text-violet-700">{cls.totalPoints}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Kelola Grup Kelas */}
      {groupModalOpen && summary && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Kelola Grup Kelas pada Grafik</h3>
              <button onClick={() => setGroupModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <input
                placeholder="Nama Grup (mis. Kelas X, atau GTK)"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2"
              />
              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto p-2 border rounded-xl">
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
                      className={`px-2.5 py-1 rounded-lg border font-semibold ${
                        locked
                          ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                          : picked
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-slate-700'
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
                onClick={() => {
                  setGroups((prev) => [
                    ...prev,
                    { id: String(Date.now()), name: newGroupName.trim(), members: newGroupMembers },
                  ]);
                  setNewGroupName('');
                  setNewGroupMembers([]);
                }}
                className="px-4 py-1.5 rounded-lg bg-blue-600 disabled:bg-slate-300 text-white font-semibold"
              >
                Buat Grup (Min. 2 Kelas)
              </button>
            </div>

            {groups.length > 0 && (
              <div className="border-t pt-3 space-y-2 text-xs">
                {groups.map((g) => (
                  <div key={g.id} className="flex items-center justify-between bg-slate-50 px-3 py-2 rounded-lg">
                    <div>
                      <p className="font-bold text-slate-900">{g.name}</p>
                      <p className="text-slate-500">{g.members.join(', ')}</p>
                    </div>
                    <button
                      onClick={() => setGroups((p) => p.filter((x) => x.id !== g.id))}
                      className="text-red-600 font-semibold"
                    >
                      Hapus
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lightbox HD Chart + Unduh PNG */}
      {lightboxOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/80 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl w-full max-w-5xl max-h-[92dvh] overflow-y-auto p-4 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Grafik HD (2× Retina)</h3>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleDownloadPng}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 text-white px-4 py-2 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" />
                  Unduh PNG
                </button>
                <button onClick={() => setLightboxOpen(false)} className="p-1.5 text-slate-500">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="h-[65vh] relative">
              <canvas ref={hdCanvasRef} />
            </div>
          </div>
        </div>
      )}

      {/* Modal Cetak Berita Acara Hasil Pemilihan PDF */}
      {bapModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Cetak Berita Acara Hasil Pemilihan PDF</h3>
              <button onClick={() => setBapModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Dokumen akan dilengkapi kop madrasah SIMMS, rincian bobot poin (bila aktif), dan QR Code verifikasi keaslian.
            </p>
            <form onSubmit={handlePrintBap} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Nomor Surat Berita Acara</label>
                <input
                  placeholder="Contoh: 012/BA-EVOTING/OSIM/2026"
                  value={bapForm.letterNumber}
                  onChange={(e) => setBapForm({ ...bapForm, letterNumber: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Nama Ketua Panitia</label>
                <input
                  value={bapForm.ketuaPanitiaName}
                  onChange={(e) => setBapForm({ ...bapForm, ketuaPanitiaName: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Nama Pembina OSIM / Penanggung Jawab</label>
                <input
                  value={bapForm.pembinaName}
                  onChange={(e) => setBapForm({ ...bapForm, pembinaName: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Nama Kepala Madrasah</label>
                <input
                  value={bapForm.headmasterName}
                  onChange={(e) => setBapForm({ ...bapForm, headmasterName: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">NIP Kepala Madrasah (Opsional)</label>
                <input
                  value={bapForm.headmasterNip}
                  onChange={(e) => setBapForm({ ...bapForm, headmasterNip: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBapModalOpen(false)}
                  className="px-4 py-2 rounded-xl border text-xs"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={printingBap}
                  className="px-5 py-2 rounded-xl bg-blue-600 text-white font-bold"
                >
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
