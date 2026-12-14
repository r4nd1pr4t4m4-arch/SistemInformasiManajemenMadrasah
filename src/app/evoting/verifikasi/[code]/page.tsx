'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  FileCheck2,
  Loader2,
  RefreshCw,
  Scale,
  Trophy,
} from 'lucide-react';
import { EvotingInstitutionLogo } from '@/components/evoting/evoting-media';

interface VerificationPayload {
  valid: boolean;
  error?: string;
  canOpenPublicResults?: boolean;
  publicResultUrl?: string;
  institution?: { name: string; logoUrl: string | null };
  verification?: {
    verificationCode: string;
    electionId: string;
    letterNumber: string;
    printedByName: string;
    printedAt: string;
    snapshot: {
      electionTitle: string;
      status: string;
      useClassPoints: boolean;
      stats: {
        totalVoters: number;
        participationRate: number;
        totalVotes: number;
        totalPoints: number;
      };
      winner: {
        orderNumber: number;
        name: string;
        pairName?: string;
        voteCount: number;
        pointTotal: number;
      } | null;
      isTie: boolean;
      candidates: Array<{
        orderNumber: number;
        name: string;
        pairName?: string;
        isEmptyBox?: boolean;
        voteCount: number;
        votePercentage: number;
        pointTotal: number;
        pointPercentage: number;
        rank: number;
      }>;
    };
  };
}

function formatNumberId(value: number | undefined | null): string {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n.toLocaleString('id-ID') : '0';
}

function formatPrintedAtWib(iso: string): string {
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

export default function EvotingBapVerificationPage() {
  const params = useParams<{ code: string }>();
  const code = params?.code || '';
  const [resolvedCode, setResolvedCode] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [isTransientError, setIsTransientError] = useState(false);
  const [data, setData] = useState<VerificationPayload | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!code) return;

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    fetch(`/api/evoting/public/verify/${encodeURIComponent(code)}`, {
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (r) => {
        const body = (await r
          .json()
          .catch(() => ({ valid: false, error: 'Gagal membaca respons verifikasi.' }))) as VerificationPayload;
        if (!controller.signal.aborted) {
          setIsTransientError(r.status >= 500);
          setData(body);
          setResolvedCode(code);
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (!controller.signal.aborted) {
          setIsTransientError(true);
          setData({ valid: false, error: 'Gagal memverifikasi dokumen. Periksa koneksi Anda.' });
          setResolvedCode(code);
        }
      });

    return () => {
      controller.abort();
    };
  }, [code, retryCount]);

  const handleRetry = useCallback(() => {
    setResolvedCode(null);
    setRetryCount((c) => c + 1);
  }, []);

  const loading = Boolean(code) && resolvedCode !== code;
  const effectiveData: VerificationPayload | null = !code
    ? { valid: false, error: 'Kode verifikasi tidak ditemukan pada tautan.' }
    : data;

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center gap-2.5 p-4">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        <p className="text-sm text-slate-500">Memverifikasi keaslian dokumen...</p>
      </div>
    );
  }

  if (!effectiveData?.valid || !effectiveData.verification) {
    return (
      <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 flex items-center justify-center p-4">
        <div
          role="alert"
          className="max-w-md w-full bg-white rounded-2xl border border-red-200 p-6 sm:p-8 text-center space-y-4 shadow-xs"
        >
          <AlertTriangle className="w-12 h-12 text-red-500 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900">
            {isTransientError ? 'Gagal Memverifikasi Dokumen' : 'Dokumen Tidak Ditemukan'}
          </h1>
          <p className="text-sm text-slate-600 break-words">
            {effectiveData?.error ||
              'Kode verifikasi Berita Acara eVoting tidak valid atau tidak terdaftar.'}
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
            {isTransientError && code && (
              <button
                type="button"
                onClick={handleRetry}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 min-h-[44px] text-sm font-semibold transition"
              >
                <RefreshCw className="w-4 h-4" />
                Coba Lagi
              </button>
            )}
            <Link
              href="/evoting"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 text-sm font-semibold text-blue-600 hover:underline py-2.5 px-3 min-h-[44px]"
            >
              <ArrowLeft className="w-4 h-4" />
              Kembali ke Halaman eVoting
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const v = effectiveData.verification;
  const s = v.snapshot;
  const candidates = Array.isArray(s?.candidates) ? s.candidates : [];
  const usePoints = Boolean(s?.useClassPoints);

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 py-6 sm:py-8 px-4">
      <div className="max-w-2xl mx-auto bg-white rounded-3xl border border-emerald-200 shadow-sm overflow-hidden">
        <div className="bg-emerald-600 text-white px-5 sm:px-6 py-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <EvotingInstitutionLogo
              logoUrl={effectiveData.institution?.logoUrl}
              institutionName={effectiveData.institution?.name || 'SIMMS Madrasah'}
              sizeClass="w-10 h-10"
              roundedClass="rounded-xl"
              className="bg-white/95 border-white/20 shrink-0"
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-100">
                Dokumen Berita Acara Terverifikasi
              </p>
              <h1 className="text-base sm:text-lg font-bold truncate">
                {effectiveData.institution?.name || 'SIMMS Madrasah'}
              </h1>
            </div>
          </div>
          <FileCheck2 className="w-7 h-7 shrink-0 text-emerald-100" />
        </div>

        <div className="p-5 sm:p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-sm min-w-0">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-800 min-w-0 break-all">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Kode: <span className="font-mono break-all">{v.verificationCode}</span>
            </span>
            <span className="text-xs text-emerald-700">
              Dicetak: {formatPrintedAtWib(v.printedAt)} WIB
            </span>
          </div>

          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs text-slate-500">Pemilihan</p>
              {s?.status && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                  {s.status === 'ended' ? 'Hasil Akhir' : 'Snapshot Berlangsung'}
                </span>
              )}
            </div>
            <h2 className="text-xl font-bold text-slate-900 break-words">
              {s?.electionTitle || 'Pemilihan eVoting'}
            </h2>
            {v.letterNumber && (
              <p className="text-xs text-slate-600 break-words">Nomor Surat: {v.letterNumber}</p>
            )}
            {v.printedByName && (
              <p className="text-xs text-slate-500 break-words">Dicetak oleh: {v.printedByName}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3 text-center">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Pemilih</p>
              <p className="text-lg font-bold text-slate-900">
                {formatNumberId(s?.stats?.totalVoters)}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Suara Masuk</p>
              <p className="text-lg font-bold text-slate-900">
                {formatNumberId(s?.stats?.totalVotes)}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Partisipasi</p>
              <p className="text-lg font-bold text-blue-700">
                {Number(s?.stats?.participationRate ?? 0)}%
              </p>
            </div>
          </div>

          {s?.winner && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-3">
              <Trophy className="w-6 h-6 text-amber-600 shrink-0" />
              <div className="text-sm min-w-0">
                <p className="text-xs font-bold uppercase text-amber-700">Perolehan Tertinggi</p>
                <p className="font-bold text-slate-900 break-words">
                  No. {s.winner.orderNumber} — {s.winner.name}
                  {s.winner.pairName ? ` & ${s.winner.pairName}` : ''}
                </p>
                <p className="text-xs text-amber-900">
                  {usePoints
                    ? `${formatNumberId(s.winner.pointTotal)} poin (${formatNumberId(s.winner.voteCount)} suara)`
                    : `${formatNumberId(s.winner.voteCount)} suara`}
                </p>
              </div>
            </div>
          )}

          {s?.isTie && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-3 text-sm text-amber-900 font-semibold">
              <Scale className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Perolehan tertinggi pada snapshot Berita Acara ini berstatus SERI antar kandidat
                peringkat pertama.
              </span>
            </div>
          )}

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <p className="text-xs font-bold uppercase text-slate-500">
                Ringkasan Perolehan (Snapshot Cetak)
              </p>
              {usePoints && (
                <span className="text-xs text-slate-500">
                  Total poin: <b>{formatNumberId(s?.stats?.totalPoints)}</b>
                </span>
              )}
            </div>
            {candidates.length === 0 ? (
              <div className="border border-slate-200 rounded-xl p-4 text-center text-sm text-slate-500">
                Tidak ada rincian kandidat pada snapshot dokumen ini.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-sm">
                {candidates.map((c, idx) => (
                  <div
                    key={`${c.orderNumber}-${idx}`}
                    className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-1.5"
                  >
                    <span className="font-medium text-slate-800 break-words min-w-0">
                      #{c.rank} · No. {c.orderNumber} — {c.name}
                      {c.pairName ? ` & ${c.pairName}` : ''}
                      {c.isEmptyBox ? ' (Kotak Kosong)' : ''}
                    </span>
                    <span className="font-bold text-slate-900 shrink-0">
                      {usePoints
                        ? `${formatNumberId(c.pointTotal)} poin (${formatNumberId(c.voteCount)} suara)`
                        : `${formatNumberId(c.voteCount)} suara (${c.votePercentage}%)`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* CTA untuk membuka halaman hasil pemilihan */}
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3">
            {effectiveData.canOpenPublicResults ? (
              <Link
                href={
                  effectiveData.publicResultUrl ||
                  `/evoting/hasil?electionId=${encodeURIComponent(v.electionId)}`
                }
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm transition shadow-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
              >
                <BarChart3 className="w-4 h-4" />
                Lihat Halaman Hasil Pemilihan
              </Link>
            ) : (
              <p className="text-xs text-slate-500">
                Publikasi hasil langsung belum dibuka untuk umum oleh panitia.
              </p>
            )}
            <Link
              href="/evoting"
              className="text-xs font-semibold text-slate-500 hover:text-blue-600 py-2.5 px-2 min-h-[40px] inline-flex items-center"
            >
              Ke Beranda eVoting
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
