'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BarChart3, Check, CheckCircle2, Copy, Loader2, LogOut } from 'lucide-react';
import { EvotingInstitutionLogo } from '@/components/evoting/evoting-media';

interface VoteReceipt {
  voteId: string;
  votedAt: string;
  electionTitle: string;
}

const AUTO_LOGOUT_SECONDS = 120; // 2 menit untuk privasi bilik suara bersama

function formatReceiptTimeWib(iso: string): string {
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
      second: '2-digit',
    });
  } catch {
    return '-';
  }
}

function parseSafeReceipts(raw: string | null): VoteReceipt[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const clean: VoteReceipt[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const voteId = typeof item.voteId === 'string' ? item.voteId.trim() : '';
      const votedAt = typeof item.votedAt === 'string' ? item.votedAt : '';
      const electionTitle =
        typeof item.electionTitle === 'string' && item.electionTitle.trim()
          ? item.electionTitle.trim()
          : 'Pemilihan eVoting';
      if (!voteId || seen.has(voteId)) continue;
      seen.add(voteId);
      clean.push({ voteId, votedAt, electionTitle });
    }
    return clean;
  } catch {
    return [];
  }
}

export default function EvotingSuccessPage() {
  const router = useRouter();
  const [secondsLeft, setSecondsLeft] = useState(AUTO_LOGOUT_SECONDS);
  const [receipts, setReceipts] = useState<VoteReceipt[]>([]);
  const [allowPublicResult, setAllowPublicResult] = useState(false);
  const [institution, setInstitution] = useState<{ name: string; logoUrl: string | null } | null>(
    null
  );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const loggingOutRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  const performExit = useCallback(
    async (redirectTo = '/evoting') => {
      if (loggingOutRef.current) return;
      loggingOutRef.current = true;
      setLoggingOut(true);
      try {
        sessionStorage.removeItem('evoting_receipts');
      } catch {
        // ignore
      }
      await fetch('/api/evoting/auth/logout', { method: 'POST', keepalive: true }).catch(() => null);
      router.replace(redirectTo);
    },
    [router]
  );

  // 1. Baca bukti suara secara hydration-safe lalu segera hapus dari sessionStorage
  //    (menjaga privasi perangkat bilik bersama) & pastikan sesi pemilih dicabut di server.
  useEffect(() => {
    const initTimer = window.setTimeout(() => {
      try {
        const parsed = parseSafeReceipts(sessionStorage.getItem('evoting_receipts'));
        setReceipts(parsed);
        sessionStorage.removeItem('evoting_receipts');
      } catch {
        // ignore
      }
    }, 0);

    // Pastikan sesi pemilih langsung dicabut jika masuk via redirect allVoted
    void fetch('/api/evoting/auth/logout', { method: 'POST', keepalive: true }).catch(() => null);

    const controller = new AbortController();
    fetch('/api/evoting/public/bootstrap', { cache: 'no-store', signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        const hasPublicResults =
          Boolean(d?.config?.ALLOW_PUBLIC_RESULT) &&
          Array.isArray(d?.publicResultElections) &&
          d.publicResultElections.length > 0;
        setAllowPublicResult(hasPublicResults);
        if (d.institution) {
          setInstitution(d.institution);
        }
      })
      .catch(() => null);

    return () => {
      window.clearTimeout(initTimer);
      controller.abort();
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  // 2. Countdown berbasis wall-clock deadline agar tetap akurat walau tab di-background
  useEffect(() => {
    const deadlineMs = Date.now() + AUTO_LOGOUT_SECONDS * 1000;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadlineMs - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        window.clearInterval(timer);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (secondsLeft <= 0) {
      void performExit('/evoting');
    }
  }, [secondsLeft, performExit]);

  const handleCopyCode = async (voteId: string) => {
    const shortCode = voteId.slice(0, 12).toUpperCase();
    try {
      await navigator.clipboard.writeText(shortCode);
      setCopiedId(voteId);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(null);
      }, 2000);
    } catch {
      // ignore if clipboard unavailable
    }
  };

  const mins = Math.floor(secondsLeft / 60);
  const secs = secondsLeft % 60;

  return (
    <div className="min-h-screen w-full overflow-x-hidden bg-gradient-to-b from-emerald-50 via-white to-slate-50 flex items-center justify-center p-4">
      <div className="max-w-lg w-full bg-white rounded-3xl border border-emerald-200 shadow-lg p-5 sm:p-8 text-center space-y-6">
        {institution && (
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-50 border border-slate-200 max-w-full">
            <EvotingInstitutionLogo
              logoUrl={institution.logoUrl}
              institutionName={institution.name}
              sizeClass="w-5 h-5"
              roundedClass="rounded-md"
              className="shrink-0"
            />
            <span className="text-xs font-semibold text-slate-600 truncate">
              {institution.name}
            </span>
          </div>
        )}

        <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-10 h-10" />
        </div>

        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Suara Anda Berhasil Dicatat!
          </h1>
          <p className="text-sm text-slate-600 mt-1.5">
            Terima kasih telah menggunakan hak pilih Anda dengan jujur dan bertanggung jawab.
          </p>
        </div>

        {receipts.length > 0 && (
          <div className="text-left space-y-2.5 bg-slate-50 rounded-2xl p-4 border border-slate-200">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Bukti Pemungutan Suara
            </p>
            {receipts.map((r) => {
              const shortCode = r.voteId.slice(0, 12).toUpperCase();
              const isCopied = copiedId === r.voteId;
              return (
                <div
                  key={r.voteId}
                  className="bg-white rounded-xl p-3 border border-slate-200 text-xs space-y-1.5 min-w-0"
                >
                  <p className="font-bold text-slate-900 break-words">{r.electionTitle}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-slate-600 min-w-0">
                      ID Bukti: <span className="font-mono font-semibold break-all">{shortCode}</span>
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyCode(r.voteId)}
                      aria-label={`Salin ID bukti ${shortCode}`}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800 hover:bg-blue-50 px-2 py-1 rounded-lg min-h-[32px] transition shrink-0 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-emerald-700">Tersalin</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Salin</span>
                        </>
                      )}
                    </button>
                  </div>
                  <p className="text-slate-500">Waktu: {formatReceiptTimeWib(r.votedAt)} WIB</p>
                </div>
              );
            })}
          </div>
        )}

        <div
          role="status"
          aria-live="polite"
          className={`rounded-2xl p-4 border text-sm ${
            secondsLeft <= 15
              ? 'bg-red-50 border-red-200 text-red-700'
              : secondsLeft <= 30
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          Demi menjaga privasi bilik suara bersama, halaman akan otomatis kembali ke login dalam{' '}
          <span className="font-mono font-bold">
            {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          {allowPublicResult && (
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void performExit('/evoting/hasil')}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 disabled:opacity-60 text-blue-700 font-semibold px-5 py-2.5 min-h-[44px] text-sm transition focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <BarChart3 className="w-4 h-4" />
              Lihat Hasil Publik
            </button>
          )}
          <button
            type="button"
            disabled={loggingOut}
            onClick={() => void performExit('/evoting')}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold px-5 py-2.5 min-h-[44px] text-sm transition focus:outline-none focus:ring-2 focus:ring-slate-500 focus:ring-offset-2"
          >
            {loggingOut ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LogOut className="w-4 h-4" />
            )}
            {loggingOut ? 'Mengeluarkan...' : 'Selesai & Keluar Sekarang'}
          </button>
        </div>
      </div>
    </div>
  );
}
