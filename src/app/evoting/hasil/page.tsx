'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  Loader2,
  Lock,
  RefreshCw,
  Scale,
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

function formatNumberId(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString('id-ID') : '0';
}

function formatTimeWib(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
  try {
    return date.toLocaleTimeString('id-ID', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '-';
  }
}

function PublicResultsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionIdParam = searchParams.get('electionId') || '';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [available, setAvailable] = useState(false);
  const [isMaintenance, setIsMaintenance] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [bgErrorMsg, setBgErrorMsg] = useState('');
  const [reason, setReason] = useState('');
  const [elections, setElections] = useState<PublicElectionOption[]>([]);
  const [institution, setInstitution] = useState<{ name: string; logoUrl: string | null } | null>(
    null
  );
  const [summary, setSummary] = useState<EvotingElectionResultSummary | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const loadResults = useCallback(
    async (isBg = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      if (isBg) {
        setRefreshing(true);
        setBgErrorMsg('');
      } else {
        setLoading(true);
        setErrorMsg('');
        setBgErrorMsg('');
        setIsMaintenance(false);
      }

      try {
        const qs = electionIdParam ? `?electionId=${encodeURIComponent(electionIdParam)}` : '';
        const res = await fetch(`/api/evoting/public/results${qs}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const d = await res.json().catch(() => ({}));

        if (d.institution) {
          setInstitution(d.institution);
        }

        if (res.status === 503 && d.maintenance) {
          setIsMaintenance(true);
          setAvailable(false);
          setSummary(null);
          setElections([]);
          setReason(d.error || 'Sistem eVoting sedang dalam mode pemeliharaan.');
          return;
        }

        if (!res.ok) {
          const msg = d.error || 'Gagal memuat hasil pemilihan.';
          if (isBg) {
            setBgErrorMsg(msg);
          } else {
            setAvailable(false);
            setSummary(null);
            setErrorMsg(msg);
          }
          return;
        }

        setIsMaintenance(false);
        setErrorMsg('');
        setBgErrorMsg('');
        setAvailable(Boolean(d.available));
        setReason(d.reason || d.error || '');
        setInstitution(d.institution || null);
        setElections(d.elections || []);
        setSummary(d.summary || null);
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        const msg = 'Gagal memuat hasil pemilihan. Periksa koneksi Anda.';
        if (isBg) {
          setBgErrorMsg(msg);
        } else {
          setAvailable(false);
          setSummary(null);
          setErrorMsg(msg);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [electionIdParam]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadResults(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadResults]);

  // Auto-refresh tiap 60 detik HANYA saat hasil tersedia dan pemilihan masih berlangsung (live)
  const isLiveElection = available && summary?.election.status === 'active';
  useEffect(() => {
    if (!isLiveElection) return;
    const t = window.setInterval(() => {
      if (!document.hidden) void loadResults(true);
    }, 60_000);
    return () => window.clearInterval(t);
  }, [isLiveElection, loadResults]);

  const usePoints = Boolean(summary?.election.useClassPoints);
  const isPairMode = summary?.election.candidateMode === 'pair';

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2">
          <Link
            href="/evoting"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 hover:text-blue-600 py-2 px-2 -ml-2 rounded-lg min-h-[40px] shrink-0 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span>Kembali</span>
          </Link>
          <h1 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2 min-w-0">
            <EvotingInstitutionLogo
              logoUrl={institution?.logoUrl}
              institutionName={institution?.name || 'Madrasah'}
              sizeClass="w-7 h-7"
              roundedClass="rounded-lg"
              className="shrink-0"
            />
            <span className="truncate">Hasil Pemilihan Resmi</span>
          </h1>
          <button
            type="button"
            onClick={() => void loadResults(available)}
            disabled={refreshing || loading}
            aria-label="Perbarui hasil pemilihan"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-800 disabled:opacity-50 py-2 px-2 -mr-2 rounded-lg min-h-[40px] shrink-0 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Perbarui</span>
          </button>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {elections.length > 1 && (
          <div className="mb-6 flex flex-wrap gap-2" role="navigation" aria-label="Pilih pemilihan">
            {elections.map((el) => {
              const isSelected = summary?.election.id === el.id;
              return (
                <button
                  key={el.id}
                  type="button"
                  aria-current={isSelected ? 'page' : undefined}
                  onClick={() =>
                    router.push(`/evoting/hasil?electionId=${encodeURIComponent(el.id)}`)
                  }
                  className={`inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl text-sm font-semibold border transition text-left break-words focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <span className="break-words">{el.title}</span>
                  <span
                    className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded-full shrink-0 ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : el.status === 'active'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {el.status === 'active' ? 'Live' : 'Akhir'}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-20">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
            <p className="text-sm text-slate-500">Memuat hasil pemilihan...</p>
          </div>
        ) : isMaintenance ? (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 sm:p-8 text-center space-y-3 max-w-lg mx-auto">
            <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
            <h2 className="text-lg font-bold text-amber-950">Mode Pemeliharaan Aktif</h2>
            <p className="text-sm text-amber-800 break-words">
              {reason || 'Halaman hasil sementara ditutup selama pemeliharaan sistem eVoting.'}
            </p>
            <button
              type="button"
              onClick={() => void loadResults(false)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 px-4 py-2.5 min-h-[42px] text-xs font-semibold transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Periksa Kembali
            </button>
          </div>
        ) : errorMsg ? (
          <div
            role="alert"
            className="bg-red-50 border border-red-200 text-red-700 rounded-2xl p-6 sm:p-8 text-center space-y-3 max-w-lg mx-auto"
          >
            <AlertTriangle className="w-9 h-9 text-red-500 mx-auto" />
            <h2 className="text-base font-bold text-red-900">Gagal Memuat Hasil</h2>
            <p className="text-sm text-red-700 break-words">{errorMsg}</p>
            <button
              type="button"
              onClick={() => void loadResults(false)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-red-200 hover:bg-red-100 text-red-700 px-4 py-2.5 min-h-[42px] text-xs font-semibold transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Coba Lagi
            </button>
          </div>
        ) : !available || !summary ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-10 text-center max-w-lg mx-auto shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
              <Lock className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">Hasil Belum Dipublikasikan</h2>
            <p className="text-sm text-slate-500 mt-1 break-words">
              {reason || 'Hasil pemilihan akan tampil secara publik setelah dibuka oleh panitia.'}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void loadResults(false)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 px-4 py-2.5 min-h-[42px] text-xs font-semibold transition"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Muat Ulang
              </button>
              <Link
                href="/evoting/kandidat"
                className="inline-flex items-center gap-2 text-sm font-semibold text-blue-600 hover:underline px-3 py-2 min-h-[42px]"
              >
                <Users className="w-4 h-4" />
                Lihat Daftar Kandidat
              </Link>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {bgErrorMsg && (
              <div
                role="status"
                className="bg-amber-50 border border-amber-200 text-amber-800 rounded-xl px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2"
              >
                <span className="break-words">
                  Gagal memperbarui otomatis: {bgErrorMsg} Menampilkan data terakhir.
                </span>
                <button
                  type="button"
                  onClick={() => void loadResults(true)}
                  className="font-bold text-amber-900 underline shrink-0"
                >
                  Coba lagi
                </button>
              </div>
            )}

            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide ${
                      summary.election.status === 'ended' ? 'text-slate-600' : 'text-emerald-600'
                    }`}
                  >
                    {summary.election.status === 'active' && (
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                    )}
                    {summary.election.status === 'ended' ? 'Hasil Akhir' : 'Hasil Sementara (Live)'}
                  </span>
                  <h2 className="text-xl sm:text-2xl font-bold text-slate-900 mt-1 break-words">
                    {summary.election.title}
                  </h2>
                </div>
                <span className="text-xs text-slate-500 shrink-0">
                  Diperbarui: {formatTimeWib(summary.updatedAt)} WIB
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-5">
                <div className="p-3.5 sm:p-4 rounded-xl bg-slate-50 border border-slate-200 min-w-0">
                  <p className="text-xs text-slate-500">Total Pemilih</p>
                  <p className="text-xl font-bold text-slate-900 mt-0.5">
                    {formatNumberId(summary.stats.totalVoters)}
                  </p>
                </div>
                <div className="p-3.5 sm:p-4 rounded-xl bg-emerald-50 border border-emerald-200 min-w-0">
                  <p className="text-xs text-emerald-700">Sudah Memilih</p>
                  <p className="text-xl font-bold text-emerald-800 mt-0.5">
                    {formatNumberId(summary.stats.votedCount)}
                  </p>
                </div>
                <div className="p-3.5 sm:p-4 rounded-xl bg-amber-50 border border-amber-200 min-w-0">
                  <p className="text-xs text-amber-700">Belum Memilih</p>
                  <p className="text-xl font-bold text-amber-800 mt-0.5">
                    {formatNumberId(summary.stats.notVotedCount)}
                  </p>
                </div>
                <div className="p-3.5 sm:p-4 rounded-xl bg-blue-50 border border-blue-200 min-w-0">
                  <p className="text-xs text-blue-700">Partisipasi</p>
                  <p className="text-xl font-bold text-blue-800 mt-0.5">
                    {summary.stats.participationRate}%
                  </p>
                </div>
              </div>
            </div>

            {/* Banner Pemenang / Seri */}
            {summary.winner && (
              <div className="bg-gradient-to-r from-amber-50 to-yellow-50 border border-amber-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-4 overflow-hidden">
                <div className="w-full max-w-[140px] sm:w-32 shrink-0">
                  <EvotingCandidatePhoto
                    isEmptyBox={summary.winner.isEmptyBox}
                    isPair={
                      isPairMode && !summary.winner.isEmptyBox && Boolean(summary.winner.pairName)
                    }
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
                  <p className="text-xs font-bold uppercase tracking-wider text-amber-700 inline-flex items-center gap-1.5">
                    <Trophy className="w-4 h-4 text-amber-500 shrink-0" />
                    Perolehan Tertinggi
                  </p>
                  <p className="text-lg font-bold text-slate-900 mt-0.5 break-words">
                    No. Urut {summary.winner.orderNumber} — {summary.winner.name}
                    {isPairMode && !summary.winner.isEmptyBox && summary.winner.pairName
                      ? ` & ${summary.winner.pairName}`
                      : ''}
                  </p>
                  <p className="text-sm text-amber-900">
                    {usePoints
                      ? `${formatNumberId(summary.winner.pointTotal)} poin (${summary.winner.pointPercentage}%) · ${formatNumberId(summary.winner.voteCount)} suara`
                      : `${formatNumberId(summary.winner.voteCount)} suara (${summary.winner.votePercentage}%)`}
                  </p>
                </div>
              </div>
            )}

            {summary.isTie && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 sm:p-5 text-sm text-amber-900 font-semibold flex items-start gap-3">
                <Scale className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <span className="break-words">
                  Hasil perolehan {summary.election.status === 'ended' ? 'akhir' : 'sementara'} SERI
                  antara:{' '}
                  {summary.tiedCandidates
                    .map(
                      (c) =>
                        `No. ${c.orderNumber} ${c.name}${
                          isPairMode && !c.isEmptyBox && c.pairName ? ` & ${c.pairName}` : ''
                        }`
                    )
                    .join(', ')}
                  .
                </span>
              </div>
            )}

            {/* Rincian Kandidat */}
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  Perolehan {usePoints ? 'Poin & Suara' : 'Suara'}
                </h3>
                <span className="text-xs text-slate-500">
                  Total suara masuk: <b>{formatNumberId(summary.stats.totalVotes)}</b>
                  {usePoints ? (
                    <>
                      {' '}
                      · Total poin: <b>{formatNumberId(summary.stats.totalPoints)}</b>
                    </>
                  ) : null}
                </span>
              </div>

              {summary.candidates.length === 0 ? (
                <p className="text-sm text-slate-500 py-4 text-center">
                  Belum ada data kandidat pada pemilihan ini.
                </p>
              ) : (
                <div className="space-y-4">
                  {summary.candidates.map((c, idx) => {
                    const isPair = isPairMode && !c.isEmptyBox && Boolean(c.pairName);
                    const pct = Math.min(
                      100,
                      Math.max(0, usePoints ? c.pointPercentage : c.votePercentage)
                    );
                    const barColor = BAR_COLORS[idx % BAR_COLORS.length];
                    return (
                      <div key={c.candidateId} className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                        <div className="w-14 sm:w-20 shrink-0">
                          <EvotingCandidatePhoto
                            isEmptyBox={c.isEmptyBox}
                            isPair={isPair}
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
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-0.5 sm:gap-2 text-sm">
                            <span className="font-semibold text-slate-900 break-words min-w-0">
                              #{c.rank} · No. {c.orderNumber} — {c.name}
                              {isPair ? ` & ${c.pairName}` : ''}
                              {c.isEmptyBox ? ' (Kotak Kosong)' : ''}
                            </span>
                            <span className="text-xs sm:text-sm font-bold text-slate-800 shrink-0">
                              {usePoints
                                ? `${formatNumberId(c.pointTotal)} poin (${c.pointPercentage}%) · ${formatNumberId(c.voteCount)} suara`
                                : `${formatNumberId(c.voteCount)} suara (${c.votePercentage}%)`}
                            </span>
                          </div>
                          <div
                            role="progressbar"
                            aria-label={`Perolehan ${c.name}`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={Math.round(pct)}
                            className="h-3 rounded-full bg-slate-100 overflow-hidden"
                          >
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${barColor}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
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
