'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BarChart3, CheckCircle2, LogOut } from 'lucide-react';

interface VoteReceipt {
  voteId: string;
  votedAt: string;
  electionTitle: string;
  candidateOrder: number;
  candidateName: string;
  candidatePairName?: string;
}

const AUTO_LOGOUT_SECONDS = 120; // 2 menit untuk privasi bilik suara bersama

export default function EvotingSuccessPage() {
  const router = useRouter();
  const [secondsLeft, setSecondsLeft] = useState(AUTO_LOGOUT_SECONDS);
  const [receipts] = useState<VoteReceipt[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const saved = JSON.parse(sessionStorage.getItem('evoting_receipts') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const [allowPublicResult, setAllowPublicResult] = useState(false);
  const loggingOutRef = useRef(false);

  const performLogout = async () => {
    if (loggingOutRef.current) return;
    loggingOutRef.current = true;
    try {
      sessionStorage.removeItem('evoting_receipts');
    } catch {
      // ignore
    }
    await fetch('/api/evoting/auth/logout', { method: 'POST' }).catch(() => null);
    router.replace('/evoting');
  };

  useEffect(() => {
    fetch('/api/evoting/public/bootstrap', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => setAllowPublicResult(Boolean(d?.config?.ALLOW_PUBLIC_RESULT)))
      .catch(() => null);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          void performLogout();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;

  return (
    <div className="min-h-screen bg-gradient-to-b from-emerald-50 via-white to-slate-50 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-white rounded-3xl border border-emerald-200 shadow-lg p-6 sm:p-8 text-center space-y-6">
        <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-10 h-10" />
        </div>

        <div>
          <h1 className="text-2xl font-bold text-slate-900">Suara Anda Berhasil Dicatat!</h1>
          <p className="text-sm text-slate-600 mt-1.5">
            Terima kasih telah menggunakan hak pilih Anda dengan jujur dan bertanggung jawab.
          </p>
        </div>

        {receipts.length > 0 && (
          <div className="text-left space-y-2.5 bg-slate-50 rounded-2xl p-4 border border-slate-200">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Bukti Pemungutan Suara
            </p>
            {receipts.map((r) => (
              <div key={r.voteId} className="bg-white rounded-xl p-3 border border-slate-200 text-xs space-y-1">
                <p className="font-bold text-slate-900">{r.electionTitle}</p>
                <p className="text-slate-600">
                  ID Bukti: <span className="font-mono">{r.voteId.slice(0, 12).toUpperCase()}</span>
                </p>
                <p className="text-slate-500">
                  Waktu: {new Date(r.votedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB
                </p>
              </div>
            ))}
          </div>
        )}

        <div
          className={`rounded-2xl p-4 border text-sm ${
            secondsLeft <= 15
              ? 'bg-red-50 border-red-200 text-red-700'
              : secondsLeft <= 30
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          Demi menjaga privasi bilik suara, sesi Anda akan otomatis keluar dalam{' '}
          <span className="font-mono font-bold">
            {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          {allowPublicResult && (
            <Link
              href="/evoting/hasil"
              onClick={() => {
                void fetch('/api/evoting/auth/logout', { method: 'POST' });
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 font-semibold px-5 py-2.5 text-sm transition"
            >
              <BarChart3 className="w-4 h-4" />
              Lihat Hasil Publik
            </Link>
          )}
          <button
            onClick={performLogout}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold px-5 py-2.5 text-sm transition"
          >
            <LogOut className="w-4 h-4" />
            Selesai & Keluar Sekarang
          </button>
        </div>
      </div>
    </div>
  );
}
