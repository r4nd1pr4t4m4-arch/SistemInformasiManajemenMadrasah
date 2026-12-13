'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ArrowLeft,
  CalendarClock,
  Info,
  Loader2,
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

function CountdownBadge({ targetIso }: { targetIso: string }) {
  const [text, setText] = useState('');
  useEffect(() => {
    const tick = () => {
      const diff = new Date(targetIso).getTime() - Date.now();
      if (diff <= 0) {
        setText('Segera dimulai...');
        return;
      }
      const d = Math.floor(diff / 86400000);
      const h = Math.floor((diff % 86400000) / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setText(`${d}h ${h}j ${m}m ${s}d`);
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [targetIso]);

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold bg-amber-100 text-amber-800 px-3 py-1 rounded-full">
      <CalendarClock className="w-3.5 h-3.5" />
      Mulai dalam: {text}
    </span>
  );
}

function PublicCandidatesContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const electionIdParam = searchParams.get('electionId') || '';

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [elections, setElections] = useState<ElectionItem[]>([]);
  const [institution, setInstitution] = useState<{ name: string; logoUrl: string | null } | null>(
    null
  );
  const [selected, setSelected] = useState<ElectionItem | null>(null);
  const [candidates, setCandidates] = useState<CandidateItem[]>([]);
  const [detailCandidate, setDetailCandidate] = useState<CandidateItem | null>(null);
  const [detailTab, setDetailTab] = useState<'bio' | 'visi' | 'program'>('bio');

  useEffect(() => {
    let active = true;
    const qs = electionIdParam ? `?electionId=${encodeURIComponent(electionIdParam)}` : '';
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError('');
      fetch(`/api/evoting/public/candidates${qs}`, { cache: 'no-store' })
        .then(async (r) => {
          const d = await r.json();
          if (!r.ok) throw new Error(d.error || 'Gagal memuat daftar kandidat.');
          return d;
        })
        .then((d) => {
          if (!active) return;
          setInstitution(d.institution || null);
          setElections(d.elections || []);
          setSelected(d.selectedElection || null);
          setCandidates(d.candidates || []);
        })
        .catch((e) => {
          if (active) setError(e instanceof Error ? e.message : 'Gagal memuat data.');
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [electionIdParam]);

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50">
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5">
        <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <Link
              href="/evoting"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-blue-600"
            >
              <ArrowLeft className="w-4 h-4" />
              Kembali ke Login
            </Link>
          </div>
          <h1 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <EvotingInstitutionLogo
              logoUrl={institution?.logoUrl}
              institutionName={institution?.name || 'Madrasah'}
              sizeClass="w-7 h-7"
              roundedClass="rounded-lg"
            />
            <span>Daftar Kandidat</span>
          </h1>
          <Link
            href="/evoting/hasil"
            className="text-xs font-semibold text-blue-600 hover:text-blue-800"
          >
            Lihat Hasil
          </Link>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        {elections.length > 1 && (
          <div className="mb-6 flex flex-wrap gap-2">
            {elections.map((el) => (
              <button
                key={el.id}
                onClick={() => router.push(`/evoting/kandidat?electionId=${encodeURIComponent(el.id)}`)}
                className={`px-4 py-2 rounded-xl text-sm font-semibold border transition ${
                  selected?.id === el.id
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
        ) : error ? (
          <div className="bg-red-50 border border-red-200 text-red-700 p-6 rounded-2xl text-center">
            {error}
          </div>
        ) : !selected ? (
          <div className="bg-white border border-slate-200 p-10 rounded-2xl text-center text-slate-500">
            Belum ada pemilihan aktif atau mendatang (H-7) yang menampilkan daftar kandidat.
          </div>
        ) : (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 p-6 mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-2">
                  <span
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${
                      selected.status === 'active'
                        ? 'bg-emerald-100 text-emerald-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {selected.status === 'active' ? 'Sedang Berlangsung' : 'Akan Datang (H-7)'}
                  </span>
                  {selected.status === 'upcoming' && <CountdownBadge targetIso={selected.start_date} />}
                </div>
                <h2 className="text-2xl font-bold text-slate-900">{selected.title}</h2>
                {selected.description && (
                  <p className="text-sm text-slate-600 mt-1">{selected.description}</p>
                )}
              </div>
              {selected.status === 'active' && (
                <Link
                  href="/evoting"
                  className="inline-flex items-center justify-center rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2.5 text-sm transition shrink-0"
                >
                  Masuk Bilik Suara
                </Link>
              )}
            </div>

            {candidates.length === 0 ? (
              <div className="bg-white border border-slate-200 p-10 rounded-2xl text-center text-slate-500">
                Belum ada kandidat terdaftar pada pemilihan ini.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {candidates.map((c) => {
                  const isPair = selected.candidate_mode === 'pair' && !c.is_empty_box && Boolean(c.pair_name);
                  return (
                    <div
                      key={c.id}
                      className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm hover:shadow-md transition flex flex-col"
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
                          heightClass="h-56"
                        />
                      </div>

                      <div className="p-5 flex-1 flex flex-col">
                        <h3 className="text-lg font-bold text-slate-900">
                          {c.name}
                          {isPair ? ` & ${c.pair_name}` : ''}
                        </h3>
                        {!c.is_empty_box && (c.class_name || c.pair_class_name) && (
                          <p className="text-xs text-slate-500 mt-0.5">
                            {c.class_name}
                            {isPair && c.pair_class_name ? ` / ${c.pair_class_name}` : ''}
                          </p>
                        )}
                        {(() => {
                          const visionPlain = stripHtmlToPlainText(c.vision);
                          return visionPlain ? (
                            <p className="text-sm text-slate-600 mt-3 line-clamp-3">{visionPlain}</p>
                          ) : null;
                        })()}
                        <div className="mt-auto pt-4">
                          <button
                            onClick={() => {
                              setDetailCandidate(c);
                              setDetailTab('bio');
                            }}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 hover:border-blue-500 hover:text-blue-600 py-2 text-sm font-semibold text-slate-700 transition"
                          >
                            <Info className="w-4 h-4" />
                            Lihat Profil Lengkap
                          </button>
                        </div>
                      </div>
                    </div>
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
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDetailCandidate(null);
          }}
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90dvh] flex flex-col overflow-hidden shadow-xl">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <span className="text-xs font-bold text-blue-600 uppercase">
                  No. Urut {detailCandidate.order_number}
                </span>
                <h3 className="text-base sm:text-lg font-bold text-slate-900 break-words">
                  {detailCandidate.name}
                  {detailCandidate.pair_name ? ` & ${detailCandidate.pair_name}` : ''}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDetailCandidate(null)}
                aria-label="Tutup profil kandidat"
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex border-b border-slate-200 px-4 sm:px-6 gap-4 text-sm font-semibold overflow-x-auto whitespace-nowrap shrink-0">
              {(['bio', 'visi', 'program'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setDetailTab(t)}
                  className={`py-3 border-b-2 transition shrink-0 ${
                    detailTab === t
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {t === 'bio' ? 'Biodata' : t === 'visi' ? 'Visi & Misi' : 'Program Kerja'}
                </button>
              ))}
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto overflow-x-hidden text-sm text-slate-700 space-y-4 min-w-0">
              <EvotingCandidatePhoto
                isEmptyBox={detailCandidate.is_empty_box}
                isPair={
                  selected?.candidate_mode === 'pair' &&
                  !detailCandidate.is_empty_box &&
                  Boolean(detailCandidate.pair_name)
                }
                name={detailCandidate.name}
                photoUrl={detailCandidate.photo_url}
                pairName={detailCandidate.pair_name}
                pairPhotoUrl={detailCandidate.pair_photo_url}
                heightClass="h-44 sm:h-52"
                roundedClass="rounded-xl border border-slate-200"
              />
              {detailTab === 'bio' && (
                <div className="space-y-3">
                  {detailCandidate.is_empty_box ? (
                    <p className="text-slate-600">
                      Pilihan Kotak Kosong disediakan sebagai opsi tidak memilih kandidat yang tersedia.
                    </p>
                  ) : (
                    <>
                      <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                        <p className="text-xs text-slate-500">Calon Utama / Ketua</p>
                        <p className="font-bold text-slate-900">{detailCandidate.name}</p>
                        {detailCandidate.class_name && (
                          <p className="text-xs text-slate-600">Kelas/Unit: {detailCandidate.class_name}</p>
                        )}
                      </div>
                      {detailCandidate.pair_name && (
                        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                          <p className="text-xs text-slate-500">Calon Wakil</p>
                          <p className="font-bold text-slate-900">{detailCandidate.pair_name}</p>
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
                    <EvotingRichTextContent html={detailCandidate.vision} emptyText="Belum diisi." />
                  </div>
                  <div>
                    <p className="font-semibold text-slate-900 mb-1.5">Misi</p>
                    <EvotingRichTextContent html={detailCandidate.mission} emptyText="Belum diisi." />
                  </div>
                </div>
              )}

              {detailTab === 'program' && (
                <div>
                  <p className="font-semibold text-slate-900 mb-1.5">Program Kerja Unggulan</p>
                  <EvotingRichTextContent html={detailCandidate.programs} emptyText="Belum diisi." />
                </div>
              )}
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
