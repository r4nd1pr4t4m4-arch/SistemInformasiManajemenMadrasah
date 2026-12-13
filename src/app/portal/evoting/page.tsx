'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  BarChart3,
  CalendarRange,
  ExternalLink,
  KeyRound,
  Loader2,
  RefreshCw,
  Settings,
  Users,
  Vote,
} from 'lucide-react';
import type { EvotingElectionResultSummary } from '@/lib/evoting/types';

interface DashboardElection {
  id: string;
  title: string;
  status: 'draft' | 'upcoming' | 'active' | 'ended';
  is_active: boolean;
  start_date: string;
  end_date: string;
  effectiveRole: string;
  canManage: boolean;
  canViewVotes: boolean;
}

interface DashboardResponse {
  access: {
    isSuperAdmin: boolean;
    isGlobalAdmin: boolean;
    canManageGlobal: boolean;
    canSuperManage: boolean;
  };
  elections: DashboardElection[];
  featuredElection: DashboardElection | null;
  featuredSummary: EvotingElectionResultSummary | null;
}

function PanitiaPinWidget({
  elections,
}: {
  elections: DashboardElection[];
}) {
  const manageable = elections.filter((e) => e.canManage);
  const firstManageableId = manageable[0]?.id || '';
  const [selectedId, setSelectedId] = useState(firstManageableId);
  const [pin, setPin] = useState('');
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [secsLeft, setSecsLeft] = useState(0);
  const [loading, setLoading] = useState(false);

  const effectiveSelectedId = selectedId || firstManageableId;

  const fetchPin = useCallback(
    async (rotate = false) => {
      if (!effectiveSelectedId) return;
      setLoading(true);
      try {
        const res = await fetch(`/api/evoting/admin/elections/${effectiveSelectedId}/access-pin`, {
          method: rotate ? 'POST' : 'GET',
          cache: 'no-store',
        });
        const d = await res.json();
        if (res.ok && d.pin) {
          setPin(d.pin);
          setExpiresAt(new Date(d.expiresAt).getTime());
        }
      } finally {
        setLoading(false);
      }
    },
    [effectiveSelectedId]
  );

  useEffect(() => {
    if (!effectiveSelectedId) return;
    const timer = window.setTimeout(() => {
      void fetchPin(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [effectiveSelectedId, fetchPin]);

  useEffect(() => {
    if (!expiresAt) return;
    const t = setInterval(() => {
      const rem = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      setSecsLeft(rem);
      if (rem === 0) {
        clearInterval(t);
        setTimeout(() => void fetchPin(false), 800);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [expiresAt, fetchPin]);

  if (manageable.length === 0) return null;

  const mins = Math.floor(secsLeft / 60);
  const secs = secsLeft % 60;
  const pct = Math.min(100, Math.round((secsLeft / 300) * 100));

  return (
    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-blue-600" />
          PIN Akses Panitia (6-Digit)
        </h3>
        <button
          onClick={() => fetchPin(true)}
          disabled={loading}
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-800"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Rotasi
        </button>
      </div>

      {manageable.length > 1 && (
        <select
          value={effectiveSelectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-800"
        >
          {manageable.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
      )}

      <div className="bg-slate-900 text-white rounded-xl p-4 text-center">
        <p className="text-[11px] text-slate-400 uppercase tracking-wider">
          Berlaku untuk Panitia (akses 2 menit)
        </p>
        <p className="text-2xl sm:text-3xl font-mono font-bold tracking-[0.25em] sm:tracking-[0.35em] mt-1">
          {pin || '------'}
        </p>
        <div className="mt-3 h-1.5 bg-slate-700 rounded-full overflow-hidden">
          <div
            className={`h-full transition-all duration-1000 ${secsLeft <= 60 ? 'bg-red-500' : 'bg-emerald-400'}`}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="text-[11px] text-slate-300 mt-1.5 font-mono">
          Rotasi otomatis dalam {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
        </p>
      </div>
    </div>
  );
}

const STATUS_BADGE: Record<string, string> = {
  active: 'bg-emerald-100 text-emerald-700',
  upcoming: 'bg-amber-100 text-amber-800',
  draft: 'bg-slate-100 text-slate-700',
  ended: 'bg-blue-100 text-blue-700',
};

export default function PortalEvotingDashboardPage() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/evoting/admin/dashboard', { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Gagal memuat dashboard eVoting.');
      setData(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  if (loading) {
    return (
      <div className="p-8 flex justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-6">
        <div className="bg-red-50 border border-red-200 text-red-700 p-5 rounded-2xl text-sm">
          {error || 'Gagal memuat data.'}
        </div>
      </div>
    );
  }

  const featured = data.featuredElection;
  const summary = data.featuredSummary;

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl w-full overflow-x-hidden mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Vote className="w-6 h-6 text-blue-600" />
            Dashboard eVoting Madrasah
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Ringkasan partisipasi, status pemilihan, dan kendali panitia.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <Link
            href="/evoting"
            target="_blank"
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-semibold"
          >
            Halaman Bilik Publik
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Ringkasan Pemilihan Utama */}
      {featured && summary ? (
        <>
          <div className="bg-gradient-to-r from-blue-600 to-indigo-700 text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-blue-100">
                Pemilihan Aktif / Terbaru · Peran Anda: {featured.effectiveRole}
              </span>
              <h2 className="text-xl font-bold mt-1">{featured.title}</h2>
            </div>
            <span className="text-xs font-bold uppercase px-3 py-1 rounded-full bg-white/20">
              {featured.status}
            </span>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs text-slate-500">Total Pemilih</p>
              <p className="text-2xl font-bold text-slate-900 mt-1">{summary.stats.totalVoters}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs text-emerald-600">Sudah Memilih</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1">{summary.stats.votedCount}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs text-amber-600">Belum Memilih</p>
              <p className="text-2xl font-bold text-amber-700 mt-1">{summary.stats.notVotedCount}</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4">
              <p className="text-xs text-blue-600">Partisipasi</p>
              <p className="text-2xl font-bold text-blue-700 mt-1">{summary.stats.participationRate}%</p>
            </div>
          </div>
        </>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-slate-500 text-sm">
          Belum ada jadwal pemilihan dalam wewenang Anda.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Kiri: Perolehan Suara Ringkas + Daftar Pemilihan */}
        <div className="lg:col-span-2 space-y-6">
          {featured?.canViewVotes && summary && summary.candidates.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  Perolehan {summary.election.useClassPoints ? 'Poin & Suara' : 'Suara'} Ringkas
                </h3>
                <Link
                  href={`/portal/evoting/hasil?electionId=${featured.id}`}
                  className="text-xs font-semibold text-blue-600 hover:underline"
                >
                  Lihat Detail & Grafik →
                </Link>
              </div>
              {summary.candidates.map((c) => {
                const pct = summary.election.useClassPoints ? c.pointPercentage : c.votePercentage;
                return (
                  <div key={c.candidateId} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="font-semibold text-slate-800">
                        No. {c.orderNumber} — {c.name}
                        {c.pairName ? ` & ${c.pairName}` : ''}
                      </span>
                      <span className="font-bold text-slate-900">
                        {summary.election.useClassPoints
                          ? `${c.pointTotal} poin (${c.voteCount} suara)`
                          : `${c.voteCount} suara (${c.votePercentage}%)`}
                      </span>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-blue-600 rounded-full"
                        style={{ width: `${Math.min(100, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Daftar Pemilihan</h3>
              <Link
                href="/portal/evoting/pemilihan"
                className="text-xs font-semibold text-blue-600 hover:underline"
              >
                Kelola Semua →
              </Link>
            </div>
            <div className="divide-y divide-slate-100">
              {data.elections.slice(0, 5).map((el) => (
                <div key={el.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">{el.title}</p>
                    <p className="text-xs text-slate-500">
                      Peran Anda: <span className="font-semibold">{el.effectiveRole}</span>
                    </p>
                  </div>
                  <span
                    className={`text-[11px] font-bold uppercase px-2.5 py-1 rounded-full ${
                      STATUS_BADGE[el.status] || 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {el.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Kanan: Widget PIN Panitia + Aksi Cepat */}
        <div className="space-y-6">
          <PanitiaPinWidget elections={data.elections} />

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2.5">
            <h3 className="text-sm font-bold text-slate-900 mb-2">Aksi Cepat</h3>
            <Link
              href="/portal/evoting/pemilihan"
              className="flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-sm font-medium text-slate-700"
            >
              <CalendarRange className="w-4 h-4 text-blue-600" />
              Manajemen Pemilihan & Panitia
            </Link>
            <Link
              href="/portal/evoting/kandidat"
              className="flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-sm font-medium text-slate-700"
            >
              <Users className="w-4 h-4 text-emerald-600" />
              Manajemen Kandidat
            </Link>
            <Link
              href="/portal/evoting/pemilih"
              className="flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-sm font-medium text-slate-700"
            >
              <Vote className="w-4 h-4 text-violet-600" />
              Manajemen Pemilih & Cetak Kartu
            </Link>
            <Link
              href="/portal/evoting/hasil"
              className="flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-sm font-medium text-slate-700"
            >
              <BarChart3 className="w-4 h-4 text-amber-600" />
              Hasil, Grafik & Berita Acara PDF
            </Link>
            <Link
              href="/portal/evoting/log"
              className="flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-sm font-medium text-slate-700"
            >
              <Activity className="w-4 h-4 text-slate-600" />
              Log Aktivitas eVoting
            </Link>
            {data.access.canManageGlobal && (
              <Link
                href="/portal/evoting/pengaturan"
                className="flex items-center gap-2.5 p-2.5 rounded-xl hover:bg-slate-50 text-sm font-medium text-slate-700"
              >
                <Settings className="w-4 h-4 text-slate-600" />
                Pengaturan Global eVoting
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
