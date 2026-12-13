'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  Loader2,
  Lock,
  RefreshCw,
  Trophy,
  Users,
} from 'lucide-react';
import type { EvotingElectionResultSummary } from '@/lib/evoting/types';
import {
  EvotingCandidatePhoto,
  EvotingInstitutionLogo,
} from '@/components/evoting/evoting-media';

interface PublicElectionOption {
  id: string;
  title: string;
  status: string;
}

const BAR_COLORS = [
  'bg-blue-600',
  'bg-emerald-600',
  'bg-violet-600',
  'bg-amber-500',
  'bg-rose-600',
  'bg-cyan-600',
];

function PublicResultsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionIdParam = searchParams.get('electionId') || '';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [available, setAvailable] = useState(false);
  const [reason, setReason] = useState('');
  const [elections, setElections] = useState<PublicElectionOption[]>([]);
  const [institution, setInstitution] = useState<{ name: string; logoUrl: string | null } | null>(
    null
  );
  const [summary, setSummary] = useState<EvotingElectionResultSummary | null>(null);

  const loadResults = useCallback(
    async (isBg = false) => {
      if (isBg) setRefreshing(true);
      else setLoading(true);
      try {
        const qs = electionIdParam ? `?electionId=${encodeURIComponent(electionIdParam)}` : '';
        const res = await fetch(`/api/evoting/public/results${qs}`, { cache: 'no-store' });
        const d = await res.json();
        setAvailable(Boolean(d.available));
        setReason(d.reason || d.error || '');
        setInstitution(d.institution || null);
        setElections(d.elections || []);
        setSummary(d.summary || null);
      } catch {
        if (!isBg) {
          setAvailable(false);
          setReason('Gagal memuat hasil pemilihan.');
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [electionIdParam]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadResults(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadResults]);

  // Auto-refresh tiap 60 detik saat tersedia
  useEffect(() => {
    if (!available) return;
    const t = setInterval(() => {
      if (!document.hidden) loadResults(true);
    }, 60_000);
    return () => clearInterval(t);
  }, [available, loadResults]);

  const usePoints = Boolean(summary?.election.useClassPoints);

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <Link
            href="/evoting"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-blue-600"
          >
            <ArrowLeft className="w-4 h-4" />
            Kembali
          </Link>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <EvotingInstitutionLogo
              logoUrl={institution?.logoUrl}
              institutionName={institution?.name || 'Madrasah'}
              sizeClass="w-7 h-7"
              roundedClass="rounded-lg"
            />
            <span>Hasil Pemilihan Resmi</span>
          </h1>
          <button
            onClick={() => loadResults(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-800"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Perbarui
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        {elections.length > 1 && (
          <div className="mb-6 flex flex-wrap gap-2">
            {elections.map((el) => (
              <button
                key={el.id}
                onClick={() => router.push(`/evoting/hasil?electionId=${encodeURIComponent(el.id)}`)}
                className={`px-4 py-2 rounded-xl text-sm font-semibold border transition ${
                  summary?.election.id === el.id
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                }`}
              >
                {el.title}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-20">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          </div>
        ) : !available || !summary ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center max-w-lg mx-auto">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">Hasil Belum Dipublikasikan</h2>
            <p className="text-sm text-slate-500 mt-1">
              {reason || 'Hasil pemilihan akan tampil secara publik setelah dibuka oleh panitia.'}
            </p>
            <Link
              href="/evoting/kandidat"
              className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-blue-600 hover:underline"
            >
              <Users className="w-4 h-4" />
              Lihat Daftar Kandidat
            </Link>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wide text-blue-600">
                    {summary.election.status === 'ended' ? 'Hasil Akhir' : 'Hasil Sementara (Live)'}
                  </span>
                  <h2 className="text-2xl font-bold text-slate-900 mt-1">
                    {summary.election.title}
                  </h2>
                </div>
                <span className="text-xs text-slate-500">
                  Diperbarui: {new Date(summary.updatedAt).toLocaleTimeString('id-ID')} WIB
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                  <p className="text-xs text-slate-500">Total Pemilih</p>
                  <p className="text-xl font-bold text-slate-900 mt-0.5">{summary.stats.totalVoters}</p>
                </div>
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200">
                  <p className="text-xs text-emerald-700">Sudah Memilih</p>
                  <p className="text-xl font-bold text-emerald-800 mt-0.5">{summary.stats.votedCount}</p>
                </div>
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-200">
                  <p className="text-xs text-amber-700">Belum Memilih</p>
                  <p className="text-xl font-bold text-amber-800 mt-0.5">{summary.stats.notVotedCount}</p>
                </div>
                <div className="p-4 rounded-xl bg-blue-50 border border-blue-200">
                  <p className="text-xs text-blue-700">Partisipasi</p>
                  <p className="text-xl font-bold text-blue-800 mt-0.5">{summary.stats.participationRate}%</p>
                </div>
              </div>
            </div>

            {/* Banner Pemenang / Seri */}
            {summary.winner && (
              <div className="bg-gradient-to-r from-amber-50 to-yellow-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4 overflow-hidden">
                <div className="w-full max-w-[140px] sm:w-32 shrink-0">
                  <EvotingCandidatePhoto
                    isEmptyBox={summary.winner.isEmptyBox}
                    isPair={!summary.winner.isEmptyBox && Boolean(summary.winner.pairName)}
                    name={summary.winner.name}
                    photoUrl={summary.winner.photoUrl}
                    pairName={summary.winner.pairName}
                    pairPhotoUrl={summary.winner.pairPhotoUrl}
                    heightClass="h-24"
                    roundedClass="rounded-xl border border-amber-200"
                    compact
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-700 inline-flex items-center gap-1.5">
                    <Trophy className="w-4 h-4 text-amber-500" />
                    Perolehan Tertinggi
                  </p>
                  <p className="text-lg font-bold text-slate-900 mt-0.5 break-words">
                    No. Urut {summary.winner.orderNumber} — {summary.winner.name}
                    {summary.winner.pairName ? ` & ${summary.winner.pairName}` : ''}
                  </p>
                  <p className="text-sm text-amber-900">
                    {usePoints
                      ? `${summary.winner.pointTotal} poin (${summary.winner.pointPercentage}%) · ${summary.winner.voteCount} suara`
                      : `${summary.winner.voteCount} suara (${summary.winner.votePercentage}%)`}
                  </p>
                </div>
              </div>
            )}

            {summary.isTie && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 text-sm text-amber-900 font-semibold">
                Hasil perolehan sementara/akhir SERI antara:{' '}
                {summary.tiedCandidates.map((c) => `No. ${c.orderNumber} ${c.name}`).join(', ')}.
              </div>
            )}

            {/* Rincian Kandidat */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
              <h3 className="text-base font-bold text-slate-900">
                Perolehan {usePoints ? 'Poin & Suara' : 'Suara'}
              </h3>
              {summary.candidates.map((c, idx) => {
                const pct = usePoints ? c.pointPercentage : c.votePercentage;
                const barColor = BAR_COLORS[idx % BAR_COLORS.length];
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
                        heightClass="h-14"
                        roundedClass="rounded-xl border border-slate-200"
                        compact
                      />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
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
                          className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default function PublicResultsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        </div>
      }
    >
      <PublicResultsContent />
    </Suspense>
  );
}
