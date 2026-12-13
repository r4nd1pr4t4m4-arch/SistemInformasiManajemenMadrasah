'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  Loader2,
  LogOut,
  ShieldCheck,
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
    candidate_mode: 'pair' | 'single';
  };
  voterId: string | null;
  hasVoted: boolean;
  votedAt: string | null;
  candidates: CandidateItem[];
}

interface StatusPayload {
  authenticated: boolean;
  voter: { identifier: string; name: string; className: string };
  institution: { name: string; logoUrl: string | null };
  config: { APP_TITLE: string };
  isMultiElection: boolean;
  allVoted: boolean;
  elections: VoterElectionBlock[];
}

export default function EvotingBoothPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [data, setData] = useState<StatusPayload | null>(null);
  const [selectedByElection, setSelectedByElection] = useState<Record<string, string>>({});
  const [confirmTarget, setConfirmTarget] = useState<{
    electionId: string;
    electionTitle: string;
    candidate: CandidateItem;
  } | null>(null);
  const [detailTarget, setDetailTarget] = useState<{
    electionId: string;
    hasVoted: boolean;
    candidate: CandidateItem;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [countdownText, setCountdownText] = useState('');

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/evoting/voter/status', { cache: 'no-store' });
      if (res.status === 401) {
        router.replace('/evoting');
        return;
      }
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Gagal memuat bilik suara.');
      if (d.allVoted) {
        router.replace('/evoting/sukses');
        return;
      }
      setData(d);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat bilik suara.');
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadStatus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadStatus]);

  // Countdown pemilihan terdekat berakhir
  useEffect(() => {
    const pending = data?.elections.filter((e) => !e.hasVoted) || [];
    if (pending.length === 0) return;
    const earliestEnd = Math.min(...pending.map((e) => new Date(e.election.end_date).getTime()));
    const tick = () => {
      const diff = earliestEnd - Date.now();
      if (diff <= 0) {
        setCountdownText('Waktu habis');
        return;
      }
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setCountdownText(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [data]);

  async function handleLogout() {
    await fetch('/api/evoting/auth/logout', { method: 'POST' });
    router.replace('/evoting');
  }

  async function handleConfirmVote() {
    if (!confirmTarget || submitting) return;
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
      if (!res.ok) {
        setSubmitError(d.error || 'Gagal mengirim suara.');
        return;
      }

      // Simpan struk sementara di sessionStorage untuk halaman sukses
      try {
        const prev = JSON.parse(sessionStorage.getItem('evoting_receipts') || '[]');
        const next = Array.isArray(prev) ? [...prev, d.receipt] : [d.receipt];
        sessionStorage.setItem('evoting_receipts', JSON.stringify(next));
      } catch {
        // ignore
      }

      setConfirmTarget(null);
      if (d.allVoted) {
        router.replace('/evoting/sukses');
      } else {
        await loadStatus();
      }
    } catch {
      setSubmitError('Gagal terhubung ke server. Silakan coba lagi.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        <p className="text-sm text-slate-600">Menyiapkan bilik suara...</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-8 max-w-md w-full text-center space-y-4">
          <AlertTriangle className="w-10 h-10 text-red-500 mx-auto" />
          <p className="text-sm text-slate-700">{error || 'Sesi tidak tersedia.'}</p>
          <button
            onClick={() => router.replace('/evoting')}
            className="rounded-xl bg-blue-600 text-white px-5 py-2.5 text-sm font-semibold"
          >
            Kembali ke Login
          </button>
        </div>
      </div>
    );
  }

  const votedCount = data.elections.filter((e) => e.hasVoted).length;

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 flex flex-col">
      {/* Kiosk Topbar Fokus Penuh */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 shadow-xs">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <EvotingInstitutionLogo
              logoUrl={data.institution.logoUrl}
              institutionName={data.institution.name}
              sizeClass="w-9 h-9"
              roundedClass="rounded-xl"
            />
            <div>
              <p className="text-sm font-bold text-slate-900 leading-tight">{data.config.APP_TITLE}</p>
              <p className="text-xs text-slate-500">{data.institution.name}</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {countdownText && (
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold bg-blue-50 text-blue-700 px-3 py-1.5 rounded-full">
                <Clock className="w-3.5 h-3.5" />
                Sisa: {countdownText}
              </span>
            )}
            <div className="text-right hidden md:block">
              <p className="text-xs font-bold text-slate-900">{data.voter.name}</p>
              <p className="text-[11px] text-slate-500">{data.voter.className}</p>
            </div>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 px-3 py-2 rounded-lg transition"
            >
              <LogOut className="w-4 h-4" />
              Keluar
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8 flex-1">
        {data.isMultiElection && (
          <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm text-blue-900">
              <span className="font-bold">Mode Multi-Pemilihan:</span> Anda terdaftar pada{' '}
              <b>{data.elections.length}</b> pemilihan aktif. Selesai:{' '}
              <b>
                {votedCount}/{data.elections.length}
              </b>
            </div>
            <div className="flex gap-2">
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
          const selectedCid = selectedByElection[el.id] || '';
          const selectedCandidate = block.candidates.find((c) => c.id === selectedCid) || null;

          return (
            <section
              key={el.id}
              className="bg-white rounded-2xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-4">
                <div>
                  <h2 className="text-xl font-bold text-slate-900">{el.title}</h2>
                  {el.description && <p className="text-sm text-slate-500 mt-0.5">{el.description}</p>}
                </div>
                {block.hasVoted ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold bg-emerald-100 text-emerald-700 px-3 py-1.5 rounded-full">
                    <CheckCircle2 className="w-4 h-4" />
                    Suara Sudah Masuk
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-blue-700 bg-blue-50 px-3 py-1.5 rounded-full">
                    Pilih 1 Kandidat
                  </span>
                )}
              </div>

              {block.hasVoted ? (
                <div className="p-6 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm text-center">
                  Terima kasih, suara Anda untuk pemilihan ini telah tercatat dengan aman.
                </div>
              ) : (
                <>
                  <div
                    role="radiogroup"
                    aria-label={el.title}
                    className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
                  >
                    {block.candidates.map((c) => {
                      const isSelected = selectedCid === c.id;
                      const isPair =
                        el.candidate_mode === 'pair' && !c.is_empty_box && Boolean(c.pair_name);
                      return (
                        <div
                          key={c.id}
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
                            }
                          }}
                          className={`cursor-pointer rounded-2xl border-2 overflow-hidden transition flex flex-col ${
                            isSelected
                              ? 'border-blue-600 ring-4 ring-blue-100 shadow-md'
                              : 'border-slate-200 hover:border-blue-300'
                          }`}
                        >
                          <div className="relative bg-slate-100">
                            <span className="absolute top-3 left-3 z-10 bg-blue-600 text-white text-xs font-bold px-3 py-1 rounded-full">
                              No. {c.order_number}
                            </span>
                            {isSelected && (
                              <span className="absolute top-3 right-3 z-10 bg-emerald-600 text-white text-xs font-bold px-2.5 py-1 rounded-full flex items-center gap-1">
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
                              heightClass="h-48"
                            />
                          </div>

                          <div className="p-4 flex-1 flex flex-col">
                            <h3 className="text-base font-bold text-slate-900">
                              {c.name}
                              {isPair ? ` & ${c.pair_name}` : ''}
                            </h3>
                            {!c.is_empty_box && c.class_name && (
                              <p className="text-xs text-slate-500 mt-0.5">
                                {c.class_name}
                                {isPair && c.pair_class_name ? ` / ${c.pair_class_name}` : ''}
                              </p>
                            )}
                            <div className="mt-auto pt-3 flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDetailTarget({
                                    electionId: el.id,
                                    hasVoted: block.hasVoted,
                                    candidate: c,
                                  });
                                }}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 hover:text-blue-600"
                              >
                                <Info className="w-3.5 h-3.5" />
                                Detail Visi/Misi
                              </button>
                              <span
                                className={`text-xs font-bold ${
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
                    <p className="text-sm text-slate-600">
                      {selectedCandidate ? (
                        <>
                          Pilihan Anda:{' '}
                          <b className="text-slate-900">
                            No. {selectedCandidate.order_number} — {selectedCandidate.name}
                            {selectedCandidate.pair_name ? ` & ${selectedCandidate.pair_name}` : ''}
                          </b>
                        </>
                      ) : (
                        'Silakan klik salah satu kartu kandidat di atas.'
                      )}
                    </p>
                    <button
                      type="button"
                      disabled={!selectedCandidate}
                      onClick={() => {
                        if (!selectedCandidate) return;
                        setSubmitError('');
                        setConfirmTarget({
                          electionId: el.id,
                          electionTitle: el.title,
                          candidate: selectedCandidate,
                        });
                      }}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-bold px-6 py-3 text-sm transition shadow-sm"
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
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailTarget(null);
          }}
        >
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 sm:px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <h3 className="font-bold text-slate-900 min-w-0 break-words">
                No. {detailTarget.candidate.order_number} — {detailTarget.candidate.name}
                {detailTarget.candidate.pair_name ? ` & ${detailTarget.candidate.pair_name}` : ''}
              </h3>
              <button
                type="button"
                onClick={() => setDetailTarget(null)}
                aria-label="Tutup detail kandidat"
                className="p-1 text-slate-400 hover:text-slate-700 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 sm:p-5 overflow-y-auto overflow-x-hidden text-sm text-slate-700 space-y-3 min-w-0">
              <EvotingCandidatePhoto
                isEmptyBox={detailTarget.candidate.is_empty_box}
                isPair={
                  !detailTarget.candidate.is_empty_box &&
                  Boolean(detailTarget.candidate.pair_name)
                }
                name={detailTarget.candidate.name}
                photoUrl={detailTarget.candidate.photo_url}
                pairName={detailTarget.candidate.pair_name}
                pairPhotoUrl={detailTarget.candidate.pair_photo_url}
                heightClass="h-44"
                roundedClass="rounded-xl border border-slate-200"
              />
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
              {stripHtmlToPlainText(detailTarget.candidate.additional_info) && (
                <div>
                  <p className="font-semibold text-slate-900 mb-1">Informasi Tambahan</p>
                  <EvotingRichTextContent html={detailTarget.candidate.additional_info} emptyText="-" />
                </div>
              )}
            </div>
            {!detailTarget.hasVoted && (
              <div className="px-5 py-3 border-t border-slate-200 flex justify-end">
                <button
                  onClick={() => {
                    setSelectedByElection((prev) => ({
                      ...prev,
                      [detailTarget.electionId]: detailTarget.candidate.id,
                    }));
                    setDetailTarget(null);
                  }}
                  className="rounded-xl bg-blue-600 text-white px-4 py-2 text-sm font-semibold"
                >
                  Pilih No. Urut {detailTarget.candidate.order_number}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Pilihan */}
      {confirmTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto overflow-x-hidden p-5 sm:p-6 space-y-4 shadow-xl">
            <h3 className="text-lg font-bold text-slate-900">Konfirmasi Pilihan Anda</h3>
            <p className="text-sm text-slate-600">
              Anda akan memberikan suara pada <b>{confirmTarget.electionTitle}</b> untuk:
            </p>
            <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 space-y-3">
              <EvotingCandidatePhoto
                isEmptyBox={confirmTarget.candidate.is_empty_box}
                isPair={
                  !confirmTarget.candidate.is_empty_box &&
                  Boolean(confirmTarget.candidate.pair_name)
                }
                name={confirmTarget.candidate.name}
                photoUrl={confirmTarget.candidate.photo_url}
                pairName={confirmTarget.candidate.pair_name}
                pairPhotoUrl={confirmTarget.candidate.pair_photo_url}
                heightClass="h-36"
                roundedClass="rounded-lg border border-blue-100"
              />
              <div>
                <p className="text-xs font-bold text-blue-700 uppercase">
                  No. Urut {confirmTarget.candidate.order_number}
                </p>
                <p className="text-base font-bold text-slate-900 mt-0.5">
                  {confirmTarget.candidate.name}
                  {confirmTarget.candidate.pair_name ? ` & ${confirmTarget.candidate.pair_name}` : ''}
                </p>
              </div>
            </div>
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2.5">
              Perhatian: Pilihan suara yang sudah dikirim bersifat final dan tidak dapat diubah kembali.
            </p>
            {submitError && (
              <p className="text-xs text-red-600 font-semibold">{submitError}</p>
            )}
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmVote}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                Ya, Kirim Suara
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
