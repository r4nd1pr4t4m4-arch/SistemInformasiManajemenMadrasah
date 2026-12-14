'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Clock,
  Info,
  Loader2,
  RefreshCw,
  Search,
  Users,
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

interface ElectionItem {
  id: string;
  title: string;
  description: string;
  start_date: string;
  end_date: string;
  status: 'active' | 'upcoming';
  candidate_mode: 'pair' | 'single';
}

type DetailTab = 'bio' | 'visi' | 'program';
const DETAIL_TABS: readonly DetailTab[] = ['bio', 'visi', 'program'];

function formatScheduleWib(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '-';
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
    return '-';
  }
}

function CountdownBadge({
  targetIso,
  onReachZero,
}: {
  targetIso: string;
  onReachZero?: () => void;
}) {
  const targetMs = new Date(targetIso).getTime();
  const isValidTarget = Number.isFinite(targetMs);
  const [text, setText] = useState('');
  const reachedZeroRef = useRef(false);

  useEffect(() => {
    if (!isValidTarget) return;
    reachedZeroRef.current = false;
    let intervalId: number | null = null;

    const tick = () => {
      const diff = targetMs - Date.now();
      if (diff <= 0) {
        setText('Segera dimulai...');
        if (intervalId !== null) {
          window.clearInterval(intervalId);
          intervalId = null;
        }
        if (!reachedZeroRef.current) {
          reachedZeroRef.current = true;
          onReachZero?.();
        }
        return;
      }
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setText(`${d}h ${h}j ${m}m ${s}d`);
    };

    const initTimer = window.setTimeout(tick, 0);
    intervalId = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(initTimer);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [isValidTarget, targetMs, onReachZero]);

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold bg-amber-100 text-amber-800 px-3 py-1 rounded-full">
      <CalendarClock className="w-3.5 h-3.5 shrink-0" />
      Mulai dalam: {isValidTarget ? text || '...' : 'Jadwal segera diumumkan'}
    </span>
  );
}

function PublicCandidatesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionIdParam = searchParams.get('electionId') || '';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isMaintenance, setIsMaintenance] = useState(false);
  const [elections, setElections] = useState<ElectionItem[]>([]);
  const [institution, setInstitution] = useState<{ name: string; logoUrl: string | null } | null>(
    null
  );
  const [selected, setSelected] = useState<ElectionItem | null>(null);
  const [candidates, setCandidates] = useState<CandidateItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [detailCandidate, setDetailCandidate] = useState<CandidateItem | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('bio');

  const abortRef = useRef<AbortController | null>(null);
  const modalCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const modalContentRef = useRef<HTMLDivElement | null>(null);
  const lastTriggerElRef = useRef<HTMLElement | null>(null);

  const openDetailModal = useCallback((candidate: CandidateItem, triggerEl?: HTMLElement | null) => {
    lastTriggerElRef.current = triggerEl || (document.activeElement as HTMLElement | null);
    setDetailCandidate(candidate);
    setDetailTab('bio');
  }, []);

  const closeDetailModal = useCallback(() => {
    setDetailCandidate(null);
    setDetailTab('bio');
    const prevEl = lastTriggerElRef.current;
    lastTriggerElRef.current = null;
    if (prevEl && typeof prevEl.focus === 'function') {
      window.setTimeout(() => prevEl.focus(), 0);
    }
  }, []);

  const fetchCandidates = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const qs = electionIdParam ? `?electionId=${encodeURIComponent(electionIdParam)}` : '';
    setLoading(true);
    setError('');
    setIsMaintenance(false);
    setDetailCandidate(null);
    setDetailTab('bio');
    setSearchQuery('');

    try {
      const res = await fetch(`/api/evoting/public/candidates${qs}`, {
        cache: 'no-store',
        signal: controller.signal,
      });
      const d = await res.json().catch(() => ({}));
      if (d.institution) {
        setInstitution(d.institution);
      }
      if (res.status === 503 && d.maintenance) {
        setIsMaintenance(true);
        setElections([]);
        setSelected(null);
        setCandidates([]);
        return;
      }
      if (!res.ok) throw new Error(d.error || 'Gagal memuat daftar kandidat.');
      setInstitution(d.institution || null);
      setElections(d.elections || []);
      setSelected(d.selectedElection || null);
      setCandidates(d.candidates || []);
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof Error ? e.message : 'Gagal memuat data.');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [electionIdParam]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchCandidates();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [fetchCandidates]);

  // Body scroll lock, initial focus & Escape handler untuk Modal Profil Kandidat
  useEffect(() => {
    if (!detailCandidate) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      modalCloseBtnRef.current?.focus();
    }, 0);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeDetailModal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [detailCandidate, closeDetailModal]);

  // Reset posisi scroll area konten modal saat tab atau kandidat berubah
  useEffect(() => {
    if (modalContentRef.current) {
      modalContentRef.current.scrollTop = 0;
    }
  }, [detailTab, detailCandidate]);

  const handleCountdownReachZero = useCallback(() => {
    window.setTimeout(() => {
      void fetchCandidates();
    }, 1500);
  }, [fetchCandidates]);

  const filteredCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) => {
      const hay = [
        String(c.order_number),
        `no ${c.order_number}`,
        c.name,
        c.class_name,
        c.pair_name,
        c.pair_class_name,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [candidates, searchQuery]);

  const detailIsPair = Boolean(
    detailCandidate &&
      selected?.candidate_mode === 'pair' &&
      !detailCandidate.is_empty_box &&
      detailCandidate.pair_name
  );

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'ArrowRight'
        ? (currentIdx + 1) % DETAIL_TABS.length
        : (currentIdx - 1 + DETAIL_TABS.length) % DETAIL_TABS.length;
    const nextTab = DETAIL_TABS[nextIdx];
    setDetailTab(nextTab);
    const nextBtn = document.getElementById(`candidate-tab-${nextTab}`);
    nextBtn?.focus();
  };

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-2">
          <Link
            href="/evoting"
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-slate-600 hover:text-blue-600 py-2 px-2 -ml-2 rounded-lg min-h-[40px] shrink-0 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="hidden sm:inline">Kembali ke Login</span>
            <span className="sm:hidden">Login</span>
          </Link>
          <h1 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2 min-w-0">
            <EvotingInstitutionLogo
              logoUrl={institution?.logoUrl}
              institutionName={institution?.name || 'Madrasah'}
              sizeClass="w-7 h-7"
              roundedClass="rounded-lg"
              className="shrink-0"
            />
            <span className="truncate">Daftar Kandidat</span>
          </h1>
          <Link
            href="/evoting/hasil"
            className="inline-flex items-center text-xs font-semibold text-blue-600 hover:text-blue-800 py-2 px-2 -mr-2 rounded-lg min-h-[40px] shrink-0 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            Lihat Hasil
          </Link>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {elections.length > 1 && (
          <div className="mb-6 flex flex-wrap gap-2" role="navigation" aria-label="Pilih pemilihan">
            {elections.map((el) => (
              <button
                key={el.id}
                type="button"
                aria-current={selected?.id === el.id ? 'page' : undefined}
                onClick={() => router.push(`/evoting/kandidat?electionId=${encodeURIComponent(el.id)}`)}
                className={`px-4 py-2.5 min-h-[42px] rounded-xl text-sm font-semibold border transition text-left break-words focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                  selected?.id === el.id
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                }`}
              >
                {el.title}
              </button>
            ))}
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2.5 py-20">
            <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
            <p className="text-sm text-slate-500">Memuat daftar kandidat...</p>
          </div>
        ) : isMaintenance ? (
          <div className="bg-amber-50 border border-amber-200 text-amber-900 p-6 sm:p-8 rounded-2xl text-center space-y-3 max-w-lg mx-auto">
            <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto" />
            <h2 className="text-lg font-bold text-amber-950">Mode Pemeliharaan Aktif</h2>
            <p className="text-sm text-amber-800">
              Halaman daftar kandidat sementara tidak tersedia karena sistem eVoting sedang dalam
              pemeliharaan panitia.
            </p>
            <button
              type="button"
              onClick={() => void fetchCandidates()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 px-4 py-2.5 min-h-[42px] text-xs font-semibold transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Periksa Kembali
            </button>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="bg-red-50 border border-red-200 text-red-700 p-6 rounded-2xl text-center space-y-3 max-w-lg mx-auto"
          >
            <AlertTriangle className="w-8 h-8 text-red-500 mx-auto" />
            <p className="text-sm font-medium break-words">{error}</p>
            <button
              type="button"
              onClick={() => void fetchCandidates()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white border border-red-200 hover:bg-red-100 text-red-700 px-4 py-2.5 min-h-[42px] text-xs font-semibold transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Coba Lagi
            </button>
          </div>
        ) : !selected ? (
          <div className="bg-white border border-slate-200 p-8 sm:p-10 rounded-2xl text-center space-y-2 max-w-lg mx-auto">
            <Users className="w-9 h-9 text-slate-300 mx-auto" />
            <p className="text-sm font-semibold text-slate-700">Belum Ada Daftar Kandidat</p>
            <p className="text-sm text-slate-500">
              Belum ada pemilihan aktif atau mendatang (H-7) yang menampilkan daftar kandidat.
            </p>
          </div>
        ) : (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                      selected.status === 'active'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {selected.status === 'active' ? 'Sedang Berlangsung' : 'Akan Datang (H-7)'}
                  </span>
                  {selected.status === 'upcoming' && (
                    <CountdownBadge
                      targetIso={selected.start_date}
                      onReachZero={handleCountdownReachZero}
                    />
                  )}
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-slate-900 break-words">
                  {selected.title}
                </h2>
                {selected.description && (
                  <p className="text-sm text-slate-600 break-words">{selected.description}</p>
                )}
                <p className="inline-flex flex-wrap items-center gap-1.5 text-xs text-slate-500 pt-0.5">
                  <Clock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  <span>
                    Jadwal: {formatScheduleWib(selected.start_date)} –{' '}
                    {formatScheduleWib(selected.end_date)} WIB
                  </span>
                </p>
              </div>
              {selected.status === 'active' && (
                <Link
                  href="/evoting"
                  className="w-full sm:w-auto inline-flex items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm transition shrink-0 shadow-xs focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
                >
                  Masuk Bilik Suara
                </Link>
              )}
            </div>

            {candidates.length > 3 && (
              <div className="mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="relative w-full sm:max-w-xs">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari nama, nomor urut, atau kelas..."
                    aria-label="Cari kandidat"
                    className="w-full rounded-xl border border-slate-200 bg-white pl-10 pr-9 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Bersihkan pencarian"
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  Menampilkan <b>{filteredCandidates.length}</b> dari <b>{candidates.length}</b>{' '}
                  kandidat
                </p>
              </div>
            )}

            {candidates.length === 0 ? (
              <div className="bg-white border border-slate-200 p-8 sm:p-10 rounded-2xl text-center text-slate-500 text-sm">
                Belum ada kandidat terdaftar pada pemilihan ini.
              </div>
            ) : filteredCandidates.length === 0 ? (
              <div className="bg-white border border-slate-200 p-8 rounded-2xl text-center space-y-2.5">
                <p className="text-sm text-slate-600">
                  Tidak ada kandidat yang cocok dengan kata kunci <b>&ldquo;{searchQuery}&rdquo;</b>.
                </p>
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 px-4 py-2 min-h-[40px] text-xs font-semibold transition"
                >
                  Tampilkan Semua Kandidat
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                {filteredCandidates.map((c) => {
                  const isPair =
                    selected.candidate_mode === 'pair' && !c.is_empty_box && Boolean(c.pair_name);
                  const visionPlain = stripHtmlToPlainText(c.vision);
                  return (
                    <article
                      key={c.id}
                      className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs hover:shadow-md transition flex flex-col"
                    >
                      <div className="relative bg-slate-100">
                        <span className="absolute top-3 left-3 z-10 bg-blue-600 text-white text-xs font-bold px-3 py-1 rounded-full shadow">
                          No. Urut {c.order_number}
                        </span>
                        <EvotingCandidatePhoto
                          isEmptyBox={c.is_empty_box}
                          isPair={isPair}
                          name={c.name}
                          photoUrl={c.photo_url}
                          pairName={c.pair_name}
                          pairPhotoUrl={c.pair_photo_url}
                          orderNumber={c.order_number}
                          heightClass="h-56"
                        />
                      </div>

                      <div className="p-5 flex-1 flex flex-col">
                        <h3 className="text-lg font-bold text-slate-900 break-words">
                          {c.name}
                          {isPair ? ` & ${c.pair_name}` : ''}
                        </h3>
                        {!c.is_empty_box && (c.class_name || (isPair && c.pair_class_name)) && (
                          <p className="text-xs text-slate-500 mt-0.5 break-words">
                            {c.class_name}
                            {isPair && c.pair_class_name ? ` / ${c.pair_class_name}` : ''}
                          </p>
                        )}
                        {visionPlain && (
                          <p className="text-sm text-slate-600 mt-3 line-clamp-3">{visionPlain}</p>
                        )}
                        <div className="mt-auto pt-4">
                          <button
                            type="button"
                            onClick={(e) => openDetailModal(c, e.currentTarget)}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 hover:border-blue-500 hover:text-blue-600 hover:bg-blue-50/40 active:bg-blue-50 py-2.5 min-h-[44px] text-sm font-semibold text-slate-700 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
                          >
                            <Info className="w-4 h-4" />
                            Lihat Profil Lengkap
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}
      </main>

      {/* Modal Profil Kandidat 3 Tab */}
      {detailCandidate && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-2.5 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="candidate-profile-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetailModal();
          }}
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[92dvh] sm:max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <span className="text-xs font-bold text-blue-600 uppercase">
                  No. Urut {detailCandidate.order_number}
                </span>
                <h3
                  id="candidate-profile-modal-title"
                  className="text-base sm:text-lg font-bold text-slate-900 break-words"
                >
                  {detailCandidate.name}
                  {detailIsPair ? ` & ${detailCandidate.pair_name}` : ''}
                </h3>
              </div>
              <button
                ref={modalCloseBtnRef}
                type="button"
                onClick={closeDetailModal}
                aria-label="Tutup profil kandidat"
                className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              role="tablist"
              aria-label="Bagian profil kandidat"
              className="flex border-b border-slate-200 px-4 sm:px-6 gap-4 text-sm font-semibold overflow-x-auto whitespace-nowrap shrink-0"
            >
              {DETAIL_TABS.map((t, idx) => (
                <button
                  key={t}
                  id={`candidate-tab-${t}`}
                  type="button"
                  role="tab"
                  aria-selected={detailTab === t}
                  aria-controls={`candidate-panel-${t}`}
                  tabIndex={detailTab === t ? 0 : -1}
                  onClick={() => setDetailTab(t)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`py-2.5 sm:py-3 min-h-[42px] border-b-2 transition shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    detailTab === t
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {t === 'bio' ? 'Biodata' : t === 'visi' ? 'Visi & Misi' : 'Program Kerja'}
                </button>
              ))}
            </div>

            <div
              ref={modalContentRef}
              id={`candidate-panel-${detailTab}`}
              role="tabpanel"
              aria-labelledby={`candidate-tab-${detailTab}`}
              className="p-4 sm:p-6 overflow-y-auto overflow-x-hidden text-sm text-slate-700 space-y-4 min-w-0 flex-1"
            >
              <EvotingCandidatePhoto
                isEmptyBox={detailCandidate.is_empty_box}
                isPair={detailIsPair}
                name={detailCandidate.name}
                photoUrl={detailCandidate.photo_url}
                pairName={detailCandidate.pair_name}
                pairPhotoUrl={detailCandidate.pair_photo_url}
                orderNumber={detailCandidate.order_number}
                heightClass="h-44 sm:h-52"
                roundedClass="rounded-xl border border-slate-200"
              />
              {detailTab === 'bio' && (
                <div className="space-y-3">
                  {detailCandidate.is_empty_box ? (
                    <p className="text-slate-600">
                      Pilihan Kotak Kosong disediakan sebagai opsi tidak memilih kandidat yang
                      tersedia.
                    </p>
                  ) : (
                    <>
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                        <p className="text-xs text-slate-500">Calon Utama / Ketua</p>
                        <p className="font-bold text-slate-900 break-words">
                          {detailCandidate.name}
                        </p>
                        {detailCandidate.class_name && (
                          <p className="text-xs text-slate-600">
                            Kelas/Unit: {detailCandidate.class_name}
                          </p>
                        )}
                      </div>
                      {detailIsPair && (
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <p className="text-xs text-slate-500">Calon Wakil</p>
                          <p className="font-bold text-slate-900 break-words">
                            {detailCandidate.pair_name}
                          </p>
                          {detailCandidate.pair_class_name && (
                            <p className="text-xs text-slate-600">
                              Kelas/Unit: {detailCandidate.pair_class_name}
                            </p>
                          )}
                        </div>
                      )}
                    </>
                  )}
                  {stripHtmlToPlainText(detailCandidate.additional_info) && (
                    <div>
                      <p className="font-semibold text-slate-900 mb-1.5">Informasi Tambahan</p>
                      <EvotingRichTextContent html={detailCandidate.additional_info} />
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'visi' && (
                <div className="space-y-4">
                  <div>
                    <p className="font-semibold text-slate-900 mb-1.5">Visi</p>
                    <EvotingRichTextContent
                      html={detailCandidate.vision}
                      emptyText={
                        detailCandidate.is_empty_box
                          ? 'Tidak berlaku untuk opsi Kotak Kosong.'
                          : 'Belum diisi.'
                      }
                    />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900 mb-1.5">Misi</p>
                    <EvotingRichTextContent
                      html={detailCandidate.mission}
                      emptyText={
                        detailCandidate.is_empty_box
                          ? 'Tidak berlaku untuk opsi Kotak Kosong.'
                          : 'Belum diisi.'
                      }
                    />
                  </div>
                </div>
              )}

              {detailTab === 'program' && (
                <div>
                  <p className="font-semibold text-slate-900 mb-1.5">Program Kerja Unggulan</p>
                  <EvotingRichTextContent
                    html={detailCandidate.programs}
                    emptyText={
                      detailCandidate.is_empty_box
                        ? 'Tidak berlaku untuk opsi Kotak Kosong.'
                        : 'Belum diisi.'
                    }
                  />
                </div>
              )}
            </div>

            <div className="px-4 sm:px-6 py-2.5 sm:py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end shrink-0">
              <button
                type="button"
                onClick={closeDetailModal}
                className="w-full sm:w-auto px-5 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 transition focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function PublicCandidatesPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-slate-50">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
        </div>
      }
    >
      <PublicCandidatesContent />
    </Suspense>
  );
}
