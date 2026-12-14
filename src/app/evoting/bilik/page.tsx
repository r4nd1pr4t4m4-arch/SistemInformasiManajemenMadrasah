'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import {
  EvotingCandidatePhoto,
  EvotingInstitutionLogo,
} from '@/components/evoting/evoting-media';
import { EvotingRichTextContent } from '@/components/evoting/evoting-rich-text';
import { stripHtmlToPlainText } from '@/lib/security/rich-text';

interface CandidateItem {
  id: string;
  order_number: number;
  is_empty_box: boolean;
  name: string;
  photo_url: string;
  class_name: string;
  pair_name: string;
  pair_photo_url: string;
  pair_class_name: string;
  vision: string;
  mission: string;
  programs: string;
  additional_info: string;
}

interface VoterElectionBlock {
  election: {
    id: string;
    title: string;
    description: string;
    end_date: string;
    status: string;
    candidate_mode: 'pair' | 'single';
  };
  hasVoted: boolean;
  votedAt: string | null;
  candidates: CandidateItem[];
}

interface StatusPayload {
  voter: { identifier: string; name: string; className: string };
  institution: { name: string; logoUrl: string | null };
  config: { APP_TITLE: string };
  isMultiElection: boolean;
  allVoted: boolean;
  elections: VoterElectionBlock[];
}

function isCandidatePair(candidate: CandidateItem, mode: 'pair' | 'single'): boolean {
  return mode === 'pair' && !candidate.is_empty_box && Boolean(candidate.pair_name);
}

function formatVotedAtWib(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return date.toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatRemainingTime(diffMs: number): string {
  if (diffMs <= 0) return 'Waktu habis';
  const h = Math.floor(diffMs / 3600000);
  const m = Math.floor((diffMs % 3600000) / 60000);
  const s = Math.floor((diffMs % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function EvotingBoothPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [isMaintenance, setIsMaintenance] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<StatusPayload | null>(null);
  const [selectedByElection, setSelectedByElection] = useState<Record<string, string>>({});
  const [confirmTarget, setConfirmTarget] = useState<{
    electionId: string;
    electionTitle: string;
    candidateMode: 'pair' | 'single';
    candidate: CandidateItem;
  } | null>(null);
  const [detailTarget, setDetailTarget] = useState<{
    electionId: string;
    candidateMode: 'pair' | 'single';
    canSelect: boolean;
    candidate: CandidateItem;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [sessionExpiredBanner, setSessionExpiredBanner] = useState('');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const submittingRef = useRef(false);
  const loggingOutRef = useRef(false);
  const loadAbortRef = useRef<AbortController | null>(null);
  const expiredRedirectTimerRef = useRef<number | null>(null);
  const detailCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const detailContentRef = useRef<HTMLDivElement | null>(null);
  const confirmCancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastTriggerElRef = useRef<HTMLElement | null>(null);

  const restoreFocus = useCallback(() => {
    const prevEl = lastTriggerElRef.current;
    lastTriggerElRef.current = null;
    if (prevEl && typeof prevEl.focus === 'function') {
      window.setTimeout(() => prevEl.focus(), 0);
    }
  }, []);

  const closeConfirmModal = useCallback(() => {
    if (submittingRef.current) return;
    setConfirmTarget(null);
    setSubmitError('');
    restoreFocus();
  }, [restoreFocus]);

  const closeDetailModal = useCallback(() => {
    setDetailTarget(null);
    restoreFocus();
  }, [restoreFocus]);

  const loadStatus = useCallback(async () => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;

    setLoading(true);
    setError('');
    setIsMaintenance(false);
    try {
      const res = await fetch('/api/evoting/voter/status', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (res.status === 401) {
        router.replace('/evoting');
        return;
      }
      const d = await res.json().catch(() => ({}));
      if (res.status === 503 && d.maintenance) {
        setIsMaintenance(true);
        setData(null);
        setError(d.error || 'Sistem eVoting sedang dalam mode pemeliharaan.');
        return;
      }
      if (!res.ok) throw new Error(d.error || 'Gagal memuat bilik suara.');
      if (d.allVoted) {
        router.replace('/evoting/sukses');
        return;
      }
      setData(d as StatusPayload);
      setNowMs(Date.now());
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : 'Gagal memuat bilik suara.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadStatus();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      loadAbortRef.current?.abort();
      if (expiredRedirectTimerRef.current !== null) {
        window.clearTimeout(expiredRedirectTimerRef.current);
        expiredRedirectTimerRef.current = null;
      }
    };
  }, [loadStatus]);

  // Body scroll lock, initial focus & Escape handler untuk kedua modal di bilik suara
  const hasOpenModal = Boolean(detailTarget || confirmTarget);
  useEffect(() => {
    if (!hasOpenModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      if (confirmTarget) {
        confirmCancelBtnRef.current?.focus();
      } else if (detailTarget) {
        detailCloseBtnRef.current?.focus();
      }
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmTarget) {
        if (!submittingRef.current) {
          closeConfirmModal();
        }
      } else if (detailTarget) {
        closeDetailModal();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [hasOpenModal, confirmTarget, detailTarget, closeConfirmModal, closeDetailModal]);

  // Reset scroll posisi modal detail saat kandidat berubah
  useEffect(() => {
    if (detailContentRef.current) {
      detailContentRef.current.scrollTop = 0;
    }
  }, [detailTarget]);

  // Ticker 1 detik untuk countdown per-pemilihan yang akurat (mendukung multi-election dengan jam tutup berbeda)
  const pendingActiveEnds = (data?.elections || [])
    .filter((e) => !e.hasVoted && e.election.status === 'active')
    .map((e) => new Date(e.election.end_date).getTime())
    .filter((ms) => Number.isFinite(ms));
  const latestPendingEnd = pendingActiveEnds.length > 0 ? Math.max(...pendingActiveEnds) : null;
  const shouldTick = latestPendingEnd !== null && latestPendingEnd > nowMs;

  useEffect(() => {
    if (!shouldTick) return;
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [shouldTick]);

  // Countdown topbar: ambil pemilihan aktif terdekat yang belum berakhir (atau tampilkan "Waktu habis" bila semua sudah lewat)
  const upcomingEnds = pendingActiveEnds.filter((ms) => ms > nowMs);
  const topbarDiffMs =
    upcomingEnds.length > 0
      ? Math.min(...upcomingEnds) - nowMs
      : pendingActiveEnds.length > 0
        ? 0
        : null;
  const activeCountdownText = topbarDiffMs !== null ? formatRemainingTime(topbarDiffMs) : '';
  const allPendingExpired = topbarDiffMs !== null && topbarDiffMs <= 0;

  async function handleLogout() {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    setLoggingOut(true);
    try {
      sessionStorage.removeItem('evoting_receipts');
    } catch {
      // ignore
    }
    try {
      await fetch('/api/evoting/auth/logout', { method: 'POST', keepalive: true });
    } catch {
      // tetap arahkan ke halaman login walau jaringan terputus
    } finally {
      router.replace('/evoting');
    }
  }

  async function handleConfirmVote() {
    if (!confirmTarget || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError('');
    try {
      const res = await fetch('/api/evoting/voter/vote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          electionId: confirmTarget.electionId,
          candidateId: confirmTarget.candidate.id,
        }),
      });
      const d = await res.json().catch(() => ({}));

      if (res.status === 401) {
        setConfirmTarget(null);
        setSessionExpiredBanner(
          d.error || 'Sesi bilik suara Anda telah berakhir atau digunakan di perangkat lain.'
        );
        expiredRedirectTimerRef.current = window.setTimeout(() => {
          router.replace('/evoting');
        }, 1200);
        return;
      }

      if (res.status === 503 && d.maintenance) {
        setConfirmTarget(null);
        setIsMaintenance(true);
        setData(null);
        setError(d.error || 'Sistem eVoting sedang dalam mode pemeliharaan.');
        return;
      }

      if (res.status === 409 || res.status === 403) {
        setConfirmTarget(null);
        setSubmitError('');
        await loadStatus();
        return;
      }

      if (!res.ok) {
        setSubmitError(d.error || 'Gagal mengirim suara. Silakan coba lagi.');
        return;
      }

      // Simpan HANYA metadata bukti non-rahasia (tanpa nama kandidat) untuk menjaga kerahasiaan bilik suara bersama
      try {
        const safeReceipt = {
          voteId: String(d.receipt?.voteId || ''),
          votedAt: String(d.receipt?.votedAt || new Date().toISOString()),
          electionTitle: String(d.receipt?.electionTitle || confirmTarget.electionTitle),
        };
        const prev = JSON.parse(sessionStorage.getItem('evoting_receipts') || '[]');
        const next = Array.isArray(prev) ? [...prev, safeReceipt] : [safeReceipt];
        sessionStorage.setItem('evoting_receipts', JSON.stringify(next));
      } catch {
        // ignore
      }

      setConfirmTarget(null);
      setSubmitError('');
      if (d.allVoted) {
        router.replace('/evoting/sukses');
      } else {
        await loadStatus();
      }
    } catch {
      setSubmitError('Gagal terhubung ke server. Periksa koneksi Anda lalu coba lagi.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3 p-4">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        <p className="text-sm text-slate-600">Menyiapkan bilik suara...</p>
      </div>
    );
  }

  if (isMaintenance) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-amber-50 rounded-2xl border border-amber-200 p-6 sm:p-8 max-w-md w-full text-center space-y-4 shadow-xs">
          <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
          <h1 className="text-lg font-bold text-amber-950">Mode Pemeliharaan Aktif</h1>
          <p className="text-sm text-amber-800 break-words">
            {error || 'Bilik suara sementara ditutup oleh panitia untuk pemeliharaan sistem.'}
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadStatus()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 px-4 py-2.5 min-h-[44px] text-sm font-semibold transition"
            >
              <RefreshCw className="w-4 h-4" />
              Periksa Kembali
            </button>
            <button
              type="button"
              onClick={() => router.replace('/evoting')}
              className="w-full sm:w-auto rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-5 py-2.5 min-h-[44px] text-sm font-semibold transition"
            >
              Kembali ke Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 max-w-md w-full text-center space-y-4 shadow-xs">
          <AlertTriangle className="w-10 h-10 text-red-500 mx-auto" />
          <p className="text-sm text-slate-700 break-words">{error || 'Sesi tidak tersedia.'}</p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => void loadStatus()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 px-4 py-2.5 min-h-[44px] text-sm font-semibold transition"
            >
              <RefreshCw className="w-4 h-4" />
              Coba Lagi
            </button>
            <button
              type="button"
              onClick={() => router.replace('/evoting')}
              className="w-full sm:w-auto rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 min-h-[44px] text-sm font-semibold transition"
            >
              Kembali ke Login
            </button>
          </div>
        </div>
      </div>
    );
  }

  const votedCount = data.elections.filter((e) => e.hasVoted).length;

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 flex flex-col">
      {/* Kiosk Topbar Fokus Penuh */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 shadow-xs">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <EvotingInstitutionLogo
              logoUrl={data.institution.logoUrl}
              institutionName={data.institution.name}
              sizeClass="w-9 h-9"
              roundedClass="rounded-xl"
              className="shrink-0"
            />
            <div className="min-w-0">
              <p className="text-sm font-bold text-slate-900 leading-tight truncate">
                {data.config.APP_TITLE}
              </p>
              <p className="text-xs text-slate-500 truncate">{data.institution.name}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {activeCountdownText && (
              <span
                className={`hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-full ${
                  allPendingExpired
                    ? 'bg-red-50 text-red-700 border border-red-200'
                    : 'bg-blue-50 text-blue-700'
                }`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                {allPendingExpired ? activeCountdownText : `Sisa: ${activeCountdownText}`}
              </span>
            )}
            <div className="text-right hidden md:block min-w-0 max-w-[200px]">
              <p className="text-xs font-bold text-slate-900 truncate">{data.voter.name}</p>
              <p className="text-[11px] text-slate-500 truncate">
                {data.voter.className || data.voter.identifier}
              </p>
            </div>
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 active:bg-red-100 disabled:opacity-60 px-3 py-2 min-h-[40px] rounded-xl transition focus:outline-none focus:ring-2 focus:ring-red-500"
            >
              {loggingOut ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LogOut className="w-4 h-4" />
              )}
              <span>{loggingOut ? 'Keluar...' : 'Keluar'}</span>
            </button>
          </div>
        </div>

        {/* Strip Info Pemilih & Sisa Waktu untuk Mobile/Tablet (< md) */}
        <div className="max-w-6xl mx-auto mt-2.5 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 md:hidden">
          <div className="flex items-center gap-1.5 text-xs text-slate-700 min-w-0">
            <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="font-bold text-slate-900 truncate">{data.voter.name}</span>
            {data.voter.className && (
              <span className="text-slate-500 shrink-0">· {data.voter.className}</span>
            )}
          </div>
          {activeCountdownText && (
            <span
              className={`sm:hidden inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${
                allPendingExpired
                  ? 'bg-red-50 text-red-700 border border-red-200'
                  : 'bg-blue-50 text-blue-700'
              }`}
            >
              <Clock className="w-3 h-3 shrink-0" />
              {allPendingExpired ? activeCountdownText : `Sisa: ${activeCountdownText}`}
            </span>
          )}
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6 sm:space-y-8 flex-1">
        {sessionExpiredBanner && (
          <div
            role="alert"
            className="bg-red-50 border border-red-200 text-red-800 rounded-2xl p-4 flex items-start gap-3 text-sm"
          >
            <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Sesi Bilik Suara Berakhir</p>
              <p className="mt-0.5">{sessionExpiredBanner} Mengarahkan ke halaman login...</p>
            </div>
          </div>
        )}

        {data.elections.length === 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
            <AlertTriangle className="w-9 h-9 text-amber-500 mx-auto" />
            <h2 className="text-lg font-bold text-slate-900">Tidak Ada Pemilihan Aktif</h2>
            <p className="text-sm text-slate-600">
              Pemilihan pada sesi ini sudah tidak aktif atau telah ditutup oleh panitia.
            </p>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 min-h-[44px] text-sm font-semibold transition"
            >
              Kembali ke Halaman Login
            </button>
          </div>
        )}

        {data.isMultiElection && (
          <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-blue-900">
              <span className="font-bold">Mode Multi-Pemilihan:</span> Anda terdaftar pada{' '}
              <b>{data.elections.length}</b> pemilihan aktif. Selesai:{' '}
              <b>
                {votedCount}/{data.elections.length}
              </b>
            </div>
            <div className="flex flex-wrap gap-2">
              {data.elections.map((b, idx) => (
                <span
                  key={b.election.id}
                  className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                    b.hasVoted
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-white text-blue-700 border border-blue-200'
                  }`}
                >
                  {idx + 1}. {b.hasVoted ? 'Selesai' : 'Menunggu'}
                </span>
              ))}
            </div>
          </div>
        )}

        {data.elections.map((block) => {
          const el = block.election;
          const elEndMs = new Date(el.end_date).getTime();
          const elExpired = Number.isFinite(elEndMs) && elEndMs <= nowMs;
          const isOpen = el.status === 'active' && !elExpired;
          const elRemainingText =
            data.isMultiElection && !block.hasVoted && isOpen && Number.isFinite(elEndMs)
              ? formatRemainingTime(elEndMs - nowMs)
              : '';
          const selectedCid = selectedByElection[el.id] || '';
          const selectedCandidate = block.candidates.find((c) => c.id === selectedCid) || null;
          const selectedIsPair = selectedCandidate
            ? isCandidatePair(selectedCandidate, el.candidate_mode)
            : false;
          const votedAtText = formatVotedAtWib(block.votedAt);

          return (
            <section
              key={el.id}
              className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-xs space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-4">
                <div className="min-w-0">
                  <h2 className="text-lg sm:text-xl font-bold text-slate-900 break-words">
                    {el.title}
                  </h2>
                  {el.description && (
                    <p className="text-sm text-slate-500 mt-0.5 break-words">{el.description}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {elRemainingText && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold bg-slate-100 text-slate-700 px-2.5 py-1.5 rounded-full">
                      <Clock className="w-3.5 h-3.5 text-slate-500" />
                      {elRemainingText}
                    </span>
                  )}
                  {block.hasVoted ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold bg-emerald-100 text-emerald-700 px-3 py-1.5 rounded-full">
                      <CheckCircle2 className="w-4 h-4" />
                      Suara Sudah Masuk
                    </span>
                  ) : !isOpen ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold bg-red-100 text-red-700 px-3 py-1.5 rounded-full">
                      <Clock className="w-4 h-4" />
                      Pemilihan Ditutup
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-blue-700 bg-blue-50 px-3 py-1.5 rounded-full">
                      Pilih 1 Kandidat
                    </span>
                  )}
                </div>
              </div>

              {block.hasVoted ? (
                <div className="p-5 sm:p-6 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm text-center space-y-1">
                  <p className="font-medium">
                    Terima kasih, suara Anda untuk pemilihan ini telah tercatat dengan aman.
                  </p>
                  {votedAtText && (
                    <p className="text-xs text-emerald-700">Waktu tercatat: {votedAtText} WIB</p>
                  )}
                </div>
              ) : !isOpen ? (
                <div className="p-5 sm:p-6 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-sm text-center">
                  Waktu pemungutan suara untuk pemilihan ini telah berakhir atau ditutup oleh panitia.
                </div>
              ) : block.candidates.length === 0 ? (
                <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-sm text-center">
                  Belum ada kandidat yang tersedia pada pemilihan ini. Silakan hubungi panitia.
                </div>
              ) : (
                <>
                  <div
                    role="radiogroup"
                    aria-label={el.title}
                    className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5"
                  >
                    {block.candidates.map((c, cIdx) => {
                      const isSelected = selectedCid === c.id;
                      const isPair = isCandidatePair(c, el.candidate_mode);
                      return (
                        <div
                          key={c.id}
                          id={`booth-cand-${el.id}-${c.id}`}
                          role="radio"
                          aria-checked={isSelected}
                          tabIndex={0}
                          onClick={() =>
                            setSelectedByElection((prev) => ({ ...prev, [el.id]: c.id }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSelectedByElection((prev) => ({ ...prev, [el.id]: c.id }));
                            } else if (
                              e.key === 'ArrowRight' ||
                              e.key === 'ArrowDown' ||
                              e.key === 'ArrowLeft' ||
                              e.key === 'ArrowUp'
                            ) {
                              e.preventDefault();
                              const delta = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
                              const nextCand =
                                block.candidates[
                                  (cIdx + delta + block.candidates.length) % block.candidates.length
                                ];
                              if (nextCand) {
                                setSelectedByElection((prev) => ({ ...prev, [el.id]: nextCand.id }));
                                document
                                  .getElementById(`booth-cand-${el.id}-${nextCand.id}`)
                                  ?.focus();
                              }
                            }
                          }}
                          className={`cursor-pointer rounded-2xl border-2 overflow-hidden transition flex flex-col focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                            isSelected
                              ? 'border-blue-600 ring-4 ring-blue-100 shadow-md'
                              : 'border-slate-200 hover:border-blue-300'
                          }`}
                        >
                          <div className="relative bg-slate-100">
                            <span className="absolute top-3 left-3 z-10 bg-blue-600 text-white text-xs font-bold px-3 py-1 rounded-full shadow-xs">
                              No. {c.order_number}
                            </span>
                            {isSelected && (
                              <span className="absolute top-3 right-3 z-10 bg-emerald-600 text-white text-xs font-bold px-2.5 py-1 rounded-full flex items-center gap-1 shadow-xs">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Dipilih
                              </span>
                            )}
                            <EvotingCandidatePhoto
                              isEmptyBox={c.is_empty_box}
                              isPair={isPair}
                              name={c.name}
                              photoUrl={c.photo_url}
                              pairName={c.pair_name}
                              pairPhotoUrl={c.pair_photo_url}
                              orderNumber={c.order_number}
                              heightClass="h-48"
                            />
                          </div>

                          <div className="p-4 flex-1 flex flex-col">
                            <h3 className="text-base font-bold text-slate-900 break-words">
                              {c.name}
                              {isPair ? ` & ${c.pair_name}` : ''}
                            </h3>
                            {!c.is_empty_box && c.class_name && (
                              <p className="text-xs text-slate-500 mt-0.5 break-words">
                                {c.class_name}
                                {isPair && c.pair_class_name ? ` / ${c.pair_class_name}` : ''}
                              </p>
                            )}
                            <div className="mt-auto pt-3 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  lastTriggerElRef.current = e.currentTarget;
                                  setConfirmTarget(null);
                                  setSubmitError('');
                                  setDetailTarget({
                                    electionId: el.id,
                                    candidateMode: el.candidate_mode,
                                    canSelect: !block.hasVoted && isOpen,
                                    candidate: c,
                                  });
                                }}
                                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-blue-600 hover:bg-blue-50 px-2.5 py-2 -ml-2 rounded-lg min-h-[38px] transition focus:outline-none focus:ring-2 focus:ring-blue-500"
                              >
                                <Info className="w-3.5 h-3.5 shrink-0" />
                                Detail Visi/Misi
                              </button>
                              <span
                                className={`text-xs font-bold shrink-0 ${
                                  isSelected ? 'text-blue-600' : 'text-slate-400'
                                }`}
                              >
                                {isSelected ? 'Terpilih' : 'Klik untuk pilih'}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Tombol Kirim Suara */}
                  <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-sm text-slate-600 break-words">
                      {selectedCandidate ? (
                        <>
                          Pilihan Anda:{' '}
                          <b className="text-slate-900">
                            No. {selectedCandidate.order_number} — {selectedCandidate.name}
                            {selectedIsPair ? ` & ${selectedCandidate.pair_name}` : ''}
                          </b>
                        </>
                      ) : (
                        'Silakan klik salah satu kartu kandidat di atas.'
                      )}
                    </p>
                    <button
                      type="button"
                      disabled={!selectedCandidate || !isOpen}
                      onClick={(e) => {
                        if (!selectedCandidate || !isOpen) return;
                        lastTriggerElRef.current = e.currentTarget;
                        setDetailTarget(null);
                        setSubmitError('');
                        setConfirmTarget({
                          electionId: el.id,
                          electionTitle: el.title,
                          candidateMode: el.candidate_mode,
                          candidate: selectedCandidate,
                        });
                      }}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white font-bold px-6 py-3 min-h-[46px] text-sm transition shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      Kirim Suara
                    </button>
                  </div>
                </>
              )}
            </section>
          );
        })}
      </main>

      {/* Modal Detail Kandidat */}
      {detailTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="booth-detail-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetailModal();
          }}
        >
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <h3
                id="booth-detail-modal-title"
                className="font-bold text-slate-900 min-w-0 break-words"
              >
                No. {detailTarget.candidate.order_number} — {detailTarget.candidate.name}
                {isCandidatePair(detailTarget.candidate, detailTarget.candidateMode)
                  ? ` & ${detailTarget.candidate.pair_name}`
                  : ''}
              </h3>
              <button
                ref={detailCloseBtnRef}
                type="button"
                onClick={closeDetailModal}
                aria-label="Tutup detail kandidat"
                className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div
              ref={detailContentRef}
              className="p-4 sm:p-5 overflow-y-auto overflow-x-hidden text-sm text-slate-700 space-y-3 min-w-0 flex-1"
            >
              <EvotingCandidatePhoto
                isEmptyBox={detailTarget.candidate.is_empty_box}
                isPair={isCandidatePair(detailTarget.candidate, detailTarget.candidateMode)}
                name={detailTarget.candidate.name}
                photoUrl={detailTarget.candidate.photo_url}
                pairName={detailTarget.candidate.pair_name}
                pairPhotoUrl={detailTarget.candidate.pair_photo_url}
                orderNumber={detailTarget.candidate.order_number}
                heightClass="h-44"
                roundedClass="rounded-xl border border-slate-200"
              />
              {detailTarget.candidate.is_empty_box ? (
                <p className="text-slate-600">
                  Pilihan Kotak Kosong disediakan sebagai opsi tidak memilih kandidat yang tersedia.
                </p>
              ) : (
                <>
                  <div>
                    <p className="font-semibold text-slate-900 mb-1">Visi</p>
                    <EvotingRichTextContent html={detailTarget.candidate.vision} emptyText="-" />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900 mb-1">Misi</p>
                    <EvotingRichTextContent html={detailTarget.candidate.mission} emptyText="-" />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900 mb-1">Program Kerja</p>
                    <EvotingRichTextContent html={detailTarget.candidate.programs} emptyText="-" />
                  </div>
                </>
              )}
              {stripHtmlToPlainText(detailTarget.candidate.additional_info) && (
                <div>
                  <p className="font-semibold text-slate-900 mb-1">Informasi Tambahan</p>
                  <EvotingRichTextContent
                    html={detailTarget.candidate.additional_info}
                    emptyText="-"
                  />
                </div>
              )}
            </div>
            <div className="px-4 sm:px-5 py-2.5 sm:py-3 border-t border-slate-200 flex flex-col-reverse sm:flex-row justify-end gap-2 shrink-0 bg-slate-50/70">
              <button
                type="button"
                onClick={closeDetailModal}
                className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                Tutup
              </button>
              {detailTarget.canSelect && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedByElection((prev) => ({
                      ...prev,
                      [detailTarget.electionId]: detailTarget.candidate.id,
                    }));
                    closeDetailModal();
                  }}
                  className="w-full sm:w-auto rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 min-h-[44px] text-sm font-semibold transition focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  Pilih No. Urut {detailTarget.candidate.order_number}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Pilihan */}
      {confirmTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="booth-confirm-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) {
              closeConfirmModal();
            }
          }}
        >
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <h3 id="booth-confirm-modal-title" className="text-lg font-bold text-slate-900">
                Konfirmasi Pilihan Anda
              </h3>
              <button
                type="button"
                disabled={submitting}
                onClick={closeConfirmModal}
                aria-label="Tutup konfirmasi pilihan"
                className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition shrink-0 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-5 overflow-y-auto overflow-x-hidden space-y-4 flex-1">
              <p className="text-sm text-slate-600 break-words">
                Anda akan memberikan suara pada <b>{confirmTarget.electionTitle}</b> untuk:
              </p>
              <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 space-y-3">
                <EvotingCandidatePhoto
                  isEmptyBox={confirmTarget.candidate.is_empty_box}
                  isPair={isCandidatePair(confirmTarget.candidate, confirmTarget.candidateMode)}
                  name={confirmTarget.candidate.name}
                  photoUrl={confirmTarget.candidate.photo_url}
                  pairName={confirmTarget.candidate.pair_name}
                  pairPhotoUrl={confirmTarget.candidate.pair_photo_url}
                  orderNumber={confirmTarget.candidate.order_number}
                  heightClass="h-36"
                  roundedClass="rounded-lg border border-blue-100"
                />
                <div>
                  <p className="text-xs font-bold text-blue-700 uppercase">
                    No. Urut {confirmTarget.candidate.order_number}
                  </p>
                  <p className="text-base font-bold text-slate-900 mt-0.5 break-words">
                    {confirmTarget.candidate.name}
                    {isCandidatePair(confirmTarget.candidate, confirmTarget.candidateMode)
                      ? ` & ${confirmTarget.candidate.pair_name}`
                      : ''}
                  </p>
                </div>
              </div>
              <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
                Perhatian: Pilihan suara yang sudah dikirim bersifat final dan tidak dapat diubah
                kembali.
              </p>
              {submitError && (
                <div
                  role="alert"
                  className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5 font-semibold"
                >
                  {submitError}
                </div>
              )}
            </div>
            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row justify-end gap-2.5 shrink-0">
              <button
                ref={confirmCancelBtnRef}
                type="button"
                disabled={submitting}
                onClick={closeConfirmModal}
                className="w-full sm:w-auto px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-sm font-semibold text-slate-700 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmVote()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 disabled:bg-blue-400 text-white text-sm font-bold transition focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                {submitting ? 'Mengirim Suara...' : 'Ya, Kirim Suara'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
