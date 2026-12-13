'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  FileCheck2,
  Loader2,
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
        votedCount: number;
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

export default function EvotingBapVerificationPage() {
  const params = useParams<{ code: string }>();
  const code = params?.code || '';
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<VerificationPayload | null>(null);

  useEffect(() => {
    if (!code) return;
    let active = true;
    fetch(`/api/evoting/public/verify/${encodeURIComponent(code)}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d: VerificationPayload) => {
        if (active) setData(d);
      })
      .catch(() => {
        if (active) setData({ valid: false, error: 'Gagal memverifikasi dokumen.' });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [code]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!data?.valid || !data.verification) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-red-200 p-8 text-center space-y-4">
          <AlertTriangle className="w-12 h-12 text-red-500 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900">Dokumen Tidak Ditemukan</h1>
          <p className="text-sm text-slate-600">
            {data?.error || 'Kode verifikasi Berita Acara eVoting tidak valid atau tidak terdaftar.'}
          </p>
          <Link
            href="/evoting"
            className="inline-flex items-center gap-2 text-sm font-semibold text-blue-600 hover:underline"
          >
            <ArrowLeft className="w-4 h-4" />
            Kembali ke Halaman eVoting
          </Link>
        </div>
      </div>
    );
  }

  const v = data.verification;
  const s = v.snapshot;
  const usePoints = Boolean(s.useClassPoints);

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-slate-50 py-8 px-4">
      <div className="max-w-2xl mx-auto bg-white rounded-3xl border border-emerald-200 shadow-sm overflow-hidden">
        <div className="bg-emerald-600 text-white px-6 py-5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <EvotingInstitutionLogo
              logoUrl={data.institution?.logoUrl}
              institutionName={data.institution?.name || 'SIMMS Madrasah'}
              sizeClass="w-10 h-10"
              roundedClass="rounded-xl"
              className="bg-white/95 border-white/20"
            />
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-emerald-100">
                Dokumen Berita Acara Terverifikasi
              </p>
              <h1 className="text-lg font-bold truncate">
                {data.institution?.name || 'SIMMS Madrasah'}
              </h1>
            </div>
          </div>
          <FileCheck2 className="w-7 h-7 shrink-0 text-emerald-100" />
        </div>

        <div className="p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 rounded-xl p-3.5 text-sm min-w-0">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-800 min-w-0 break-all">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              Kode: <span className="font-mono break-all">{v.verificationCode}</span>
            </span>
            <span className="text-xs text-emerald-700">
              Dicetak: {new Date(v.printedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB
            </span>
          </div>

          <div className="space-y-1">
            <p className="text-xs text-slate-500">Pemilihan</p>
            <h2 className="text-xl font-bold text-slate-900">{s.electionTitle}</h2>
            {v.letterNumber && (
              <p className="text-xs text-slate-600">Nomor Surat: {v.letterNumber}</p>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Pemilih</p>
              <p className="text-lg font-bold text-slate-900">{s.stats.totalVoters}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Suara Masuk</p>
              <p className="text-lg font-bold text-slate-900">{s.stats.totalVotes}</p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-xs text-slate-500">Partisipasi</p>
              <p className="text-lg font-bold text-blue-700">{s.stats.participationRate}%</p>
            </div>
          </div>

          {s.winner && (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-3">
              <Trophy className="w-6 h-6 text-amber-600 shrink-0" />
              <div className="text-sm">
                <p className="text-xs font-bold uppercase text-amber-700">Perolehan Tertinggi</p>
                <p className="font-bold text-slate-900">
                  No. {s.winner.orderNumber} — {s.winner.name}
                  {s.winner.pairName ? ` & ${s.winner.pairName}` : ''}
                </p>
                <p className="text-xs text-amber-900">
                  {usePoints
                    ? `${s.winner.pointTotal} poin (${s.winner.voteCount} suara)`
                    : `${s.winner.voteCount} suara`}
                </p>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <p className="text-xs font-bold uppercase text-slate-500">Ringkasan Perolehan (Snapshot Cetak)</p>
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden text-sm">
              {s.candidates.map((c) => (
                <div key={c.orderNumber} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-1.5">
                  <span className="font-medium text-slate-800 break-words min-w-0">
                    #{c.rank} · No. {c.orderNumber} — {c.name}
                    {c.pairName ? ` & ${c.pairName}` : ''}
                    {c.isEmptyBox ? ' (Kotak Kosong)' : ''}
                  </span>
                  <span className="font-bold text-slate-900 shrink-0">
                    {usePoints
                      ? `${c.pointTotal} poin (${c.voteCount} suara)`
                      : `${c.voteCount} suara (${c.votePercentage}%)`}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* CTA untuk membuka halaman hasil pemilihan */}
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3">
            <Link
              href={data.publicResultUrl || `/evoting/hasil?electionId=${encodeURIComponent(v.electionId)}`}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold px-5 py-2.5 text-sm transition shadow-sm"
            >
              <BarChart3 className="w-4 h-4" />
              Lihat Halaman Hasil Pemilihan
            </Link>
            <Link
              href="/evoting"
              className="text-xs font-semibold text-slate-500 hover:text-blue-600"
            >
              Ke Beranda eVoting
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
