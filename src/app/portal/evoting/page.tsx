'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CalendarRange,
  Check,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  LogIn,
  RefreshCw,
  Settings,
  ShieldAlert,
  Users,
  Vote,
  X,
} from 'lucide-react';
import type {
  EvotingEffectiveRole,
  EvotingElectionResultSummary,
  EvotingElectionStatus,
} from '@/lib/evoting/types';

interface DashboardElection {
  id: string;
  title: string;
  status: EvotingElectionStatus;
  start_date: string;
  end_date: string;
  effectiveRole: EvotingEffectiveRole | string;
  canManage: boolean;
  canViewVotes: boolean;
}

interface DashboardResponse {
  access: {
    canManageGlobal: boolean;
  };
  config?: {
    MAINTENANCE_MODE?: boolean;
  };
  elections: DashboardElection[];
  featuredElection: DashboardElection | null;
  featuredSummary: EvotingElectionResultSummary | null;
}

interface PinApiResponse {
  pin?: string;
  expiresAt?: string;
  ttlSeconds?: number;
  error?: string;
}

const STATUS_META: Record<EvotingElectionStatus, { label: string; badge: string }> = {
  active: { label: 'Berlangsung', badge: 'bg-emerald-100 text-emerald-700' },
  upcoming: { label: 'Terjadwal', badge: 'bg-amber-100 text-amber-800' },
  draft: { label: 'Draf', badge: 'bg-slate-100 text-slate-700' },
  ended: { label: 'Selesai', badge: 'bg-blue-100 text-blue-700' },
};

const ROLE_LABELS: Record<string, string> = {
  superadmin: 'Superadmin',
  admin: 'Admin eVoting',
  ketua_panitia: 'Ketua Panitia',
  panitia: 'Panitia',
  viewer: 'Pemantau',
};

function formatRoleLabel(role: string): string {
  return ROLE_LABELS[role] || role;
}

function formatStatusMeta(status: string): { label: string; badge: string } {
  if (status in STATUS_META) {
    return STATUS_META[status as EvotingElectionStatus];
  }
  return { label: status, badge: 'bg-slate-100 text-slate-700' };
}

function formatDateRange(startIso: string, endIso: string): string {
  try {
    const start = new Date(startIso);
    const end = new Date(endIso);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
    const fmt = new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${fmt.format(start)} – ${fmt.format(end)}`;
  } catch {
    return '';
  }
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function RotatePinConfirmModal({
  open,
  electionTitle,
  submitting,
  error,
  onClose,
  onConfirm,
}: {
  open: boolean;
  electionTitle: string;
  submitting: boolean;
  error: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, submitting, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="rotate-pin-modal-title"
      aria-describedby="rotate-pin-modal-desc"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) {
          onClose();
        }
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <h3
              id="rotate-pin-modal-title"
              className="text-base font-bold text-slate-900 truncate"
            >
              Rotasi PIN Akses Panitia?
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Tutup dialog"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 overflow-y-auto space-y-3 text-sm text-slate-600">
          <p id="rotate-pin-modal-desc">
            PIN 6-digit saat ini untuk pemilihan{' '}
            <span className="font-semibold text-slate-900 break-words">{electionTitle}</span> akan
            langsung diganti dengan PIN baru.
          </p>
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
            Panitia yang belum sempat memverifikasi PIN lama harus menggunakan PIN baru. Aktivitas
            rotasi ini tercatat pada log audit eVoting.
          </p>
          {error && (
            <div
              role="alert"
              className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl p-3"
            >
              {error}
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 px-5 py-4 border-t border-slate-100 bg-slate-50/70 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-sm font-semibold text-slate-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={submitting}
            className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          >
            <RefreshCw className={`w-4 h-4 ${submitting ? 'animate-spin' : ''}`} />
            {submitting ? 'Merotasi...' : 'Ya, Rotasi PIN'}
          </button>
        </div>
      </div>
    </div>
  );
}

function PanitiaPinWidget({
  elections,
  onUnauthorized,
}: {
  elections: DashboardElection[];
  onUnauthorized: () => void;
}) {
  const manageable = useMemo(() => elections.filter((e) => e.canManage), [elections]);
  const firstManageableId = manageable[0]?.id || '';
  const [selectedId, setSelectedId] = useState(firstManageableId);
  const [pin, setPin] = useState('');
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [ttlSeconds, setTtlSeconds] = useState<number>(300);
  const [secsLeft, setSecsLeft] = useState(0);
  const [loading, setLoading] = useState(false);
  const [pinError, setPinError] = useState('');
  const [copied, setCopied] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [modalError, setModalError] = useState('');

  const requestSeqRef = useRef(0);
  const inFlightRotateRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const selectedElection = useMemo(
    () => manageable.find((e) => e.id === selectedId) || manageable[0] || null,
    [manageable, selectedId]
  );
  const effectiveSelectedId = selectedElection?.id || '';

  const fetchPin = useCallback(
    async (rotate = false): Promise<boolean> => {
      if (!effectiveSelectedId || !selectedElection?.canManage) return false;
      if (rotate && inFlightRotateRef.current) return false;

      if (rotate) {
        inFlightRotateRef.current = true;
        setModalError('');
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const reqSeq = ++requestSeqRef.current;

      setLoading(true);
      setPinError('');

      try {
        const res = await fetch(
          `/api/evoting/admin/elections/${encodeURIComponent(effectiveSelectedId)}/access-pin`,
          {
            method: rotate ? 'POST' : 'GET',
            cache: 'no-store',
            signal: controller.signal,
          }
        );

        if (reqSeq !== requestSeqRef.current) return false;

        const d = await parseJsonSafe<PinApiResponse>(res);
        if (res.status === 401) {
          onUnauthorized();
          return false;
        }
        if (!res.ok || !d?.pin || !d?.expiresAt) {
          const msg = d?.error || 'Gagal memuat PIN akses panitia.';
          if (rotate) {
            setModalError(msg);
          } else {
            setPinError(msg);
          }
          return false;
        }

        const expMs = new Date(d.expiresAt).getTime();
        const nextTtl =
          typeof d.ttlSeconds === 'number' && d.ttlSeconds > 0 ? d.ttlSeconds : 300;
        const initialRem = Number.isFinite(expMs)
          ? Math.max(0, Math.floor((expMs - Date.now()) / 1000))
          : 0;

        setPin(d.pin);
        setTtlSeconds(nextTtl);
        setExpiresAt(Number.isFinite(expMs) ? expMs : 0);
        setSecsLeft(initialRem);
        return true;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return false;
        }
        if (reqSeq !== requestSeqRef.current) return false;
        const msg = 'Koneksi terganggu saat memuat PIN akses.';
        if (rotate) {
          setModalError(msg);
        } else {
          setPinError(msg);
        }
        return false;
      } finally {
        if (rotate) {
          inFlightRotateRef.current = false;
        }
        if (reqSeq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [effectiveSelectedId, selectedElection, onUnauthorized]
  );

  useEffect(() => {
    if (!effectiveSelectedId) return;
    const timer = window.setTimeout(() => {
      void fetchPin(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [effectiveSelectedId, fetchPin]);

  useEffect(() => {
    if (!expiresAt) return;
    let retryTimer: number | null = null;
    const interval = window.setInterval(() => {
      const rem = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
      setSecsLeft(rem);
      if (rem === 0) {
        window.clearInterval(interval);
        retryTimer = window.setTimeout(() => {
          void fetchPin(false);
        }, 800);
      }
    }, 1000);

    return () => {
      window.clearInterval(interval);
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [expiresAt, fetchPin]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (manageable.length === 0 || !selectedElection) return null;

  const mins = Math.floor(secsLeft / 60);
  const secs = secsLeft % 60;
  const pct = ttlSeconds > 0 ? Math.min(100, Math.max(0, Math.round((secsLeft / ttlSeconds) * 100))) : 0;

  const handleCopyPin = async () => {
    if (!pin) return;
    try {
      await navigator.clipboard.writeText(pin);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setPinError('Gagal menyalin PIN ke clipboard.');
    }
  };

  const handleConfirmRotate = async () => {
    const ok = await fetchPin(true);
    if (ok) {
      setConfirmOpen(false);
      setModalError('');
    }
  };

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2 min-w-0">
            <KeyRound className="w-4 h-4 text-blue-600 shrink-0" />
            <span className="truncate">PIN Akses Panitia (6-Digit)</span>
          </h3>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopyPin}
              disabled={!pin || loading}
              aria-label="Salin PIN akses panitia"
              className="min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span className="text-emerald-700">Tersalin</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Salin
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setModalError('');
                setConfirmOpen(true);
              }}
              disabled={loading}
              aria-label="Rotasi PIN akses panitia"
              className="min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-blue-600 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Rotasi
            </button>
          </div>
        </div>

        {manageable.length > 1 && (
          <div>
            <label htmlFor="pin-election-select" className="sr-only">
              Pilih pemilihan untuk PIN akses panitia
            </label>
            <select
              id="pin-election-select"
              value={effectiveSelectedId}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setPin('');
                setExpiresAt(0);
                setSecsLeft(0);
                setPinError('');
              }}
              className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {manageable.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.title}
                </option>
              ))}
            </select>
          </div>
        )}

        {pinError ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700 space-y-2"
          >
            <p>{pinError}</p>
            <button
              type="button"
              onClick={() => void fetchPin(false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 font-semibold text-red-800 underline hover:no-underline"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Coba Muat Ulang PIN
            </button>
          </div>
        ) : (
          <div className="bg-slate-900 text-white rounded-xl p-4 text-center">
            <p className="text-[11px] text-slate-400 uppercase tracking-wider">
              Sesi Verifikasi Panitia Berlaku 2 Menit
            </p>
            <p
              className="text-2xl sm:text-3xl font-mono font-bold tracking-[0.25em] sm:tracking-[0.35em] mt-1.5 select-all"
              aria-live="polite"
            >
              {loading && !pin ? '······' : pin || '------'}
            </p>
            <div className="mt-3 h-1.5 bg-slate-700 rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-1000 ${secsLeft <= 60 ? 'bg-red-500' : 'bg-emerald-400'}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-300 mt-1.5 font-mono">
              Rotasi otomatis dalam {String(mins).padStart(2, '0')}:{String(secs).padStart(2, '0')}
            </p>
          </div>
        )}
      </div>

      <RotatePinConfirmModal
        open={confirmOpen}
        electionTitle={selectedElection.title}
        submitting={loading}
        error={modalError}
        onClose={() => {
          if (!loading) {
            setConfirmOpen(false);
            setModalError('');
          }
        }}
        onConfirm={() => void handleConfirmRotate()}
      />
    </>
  );
}

function DashboardSkeleton() {
  return (
    <div
      className="p-4 sm:p-6 space-y-6 max-w-7xl w-full mx-auto animate-pulse"
      role="status"
      aria-label="Memuat dashboard eVoting"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2">
          <div className="h-7 w-64 bg-slate-200 rounded-lg" />
          <div className="h-4 w-80 max-w-full bg-slate-100 rounded-lg" />
        </div>
        <div className="flex gap-2">
          <div className="h-10 w-24 bg-slate-200 rounded-xl" />
          <div className="h-10 w-40 bg-slate-200 rounded-xl" />
        </div>
      </div>
      <div className="h-28 w-full bg-slate-200 rounded-2xl" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((idx) => (
          <div key={idx} className="h-24 bg-white border border-slate-200 rounded-2xl p-4 space-y-2">
            <div className="h-3.5 w-20 bg-slate-200 rounded" />
            <div className="h-7 w-16 bg-slate-200 rounded" />
          </div>
        ))}
      </div>
      <span className="sr-only">Memuat dashboard eVoting...</span>
    </div>
  );
}

export default function PortalEvotingDashboardPage() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);

  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const hasDataRef = useRef(false);

  const load = useCallback(async (isManualRefresh = false) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqSeq = ++requestSeqRef.current;

    if (isManualRefresh && hasDataRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');
    setErrorStatus(null);

    try {
      const res = await fetch('/api/evoting/admin/dashboard', {
        cache: 'no-store',
        signal: controller.signal,
      });

      if (reqSeq !== requestSeqRef.current) return;

      const d = await parseJsonSafe<DashboardResponse & { error?: string }>(res);
      if (!res.ok || !d) {
        setErrorStatus(res.status);
        setError(
          d?.error ||
            (res.status === 401
              ? 'Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.'
              : res.status === 403
                ? 'Anda tidak memiliki izin untuk mengakses modul eVoting.'
                : 'Gagal memuat dashboard eVoting.')
        );
        if (res.status === 401 || res.status === 403) {
          setData(null);
          hasDataRef.current = false;
        }
        return;
      }

      setData(d);
      hasDataRef.current = true;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      if (reqSeq !== requestSeqRef.current) return;
      setError(e instanceof Error ? e.message : 'Koneksi terganggu saat memuat dashboard.');
    } finally {
      if (reqSeq === requestSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  const handleUnauthorized = useCallback(() => {
    setData(null);
    hasDataRef.current = false;
    setErrorStatus(401);
    setError('Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.');
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  if (loading && !data) {
    return <DashboardSkeleton />;
  }

  if (!data) {
    const isUnauth = errorStatus === 401;
    const isForbidden = errorStatus === 403;

    return (
      <div className="p-4 sm:p-6 max-w-2xl mx-auto">
        <div
          role="alert"
          className="bg-white border border-red-200 rounded-2xl p-6 shadow-xs space-y-4"
        >
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2 className="text-base font-bold text-slate-900">
                {isUnauth
                  ? 'Sesi Login Berakhir'
                  : isForbidden
                    ? 'Akses Dibatasi'
                    : 'Gagal Memuat Dashboard eVoting'}
              </h2>
              <p className="text-sm text-slate-600 break-words">
                {error || 'Terjadi kendala saat mengambil data dashboard.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isUnauth ? (
              <Link
                href="/login?next=/portal/evoting"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                <LogIn className="w-4 h-4" />
                Login Kembali
              </Link>
            ) : isForbidden ? (
              <Link
                href="/portal"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2"
              >
                Kembali ke Beranda Portal
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => void load(false)}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
              >
                <RefreshCw className="w-4 h-4" />
                Coba Lagi
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  const featured = data.featuredElection;
  const summary = data.featuredSummary;
  const featuredStatusMeta = featured ? formatStatusMeta(featured.status) : null;
  const featuredRange = featured ? formatDateRange(featured.start_date, featured.end_date) : '';
  const canViewLogs =
    data.access.canManageGlobal || data.elections.some((election) => election.canManage);
  const isMaintenance = Boolean(data.config?.MAINTENANCE_MODE);

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl w-full overflow-x-hidden mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Vote className="w-6 h-6 text-blue-600 shrink-0" />
            <span className="truncate">Dashboard eVoting Madrasah</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Ringkasan partisipasi, status pemilihan, dan kendali panitia.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing}
            aria-busy={refreshing}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memperbarui...' : 'Refresh'}
          </button>
          <Link
            href="/evoting"
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
          >
            Halaman Bilik Publik
            <ExternalLink className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>

      {/* Inline refresh error banner */}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load(true)}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Maintenance mode banner */}
      {isMaintenance && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Mode Pemeliharaan Aktif:</strong> Halaman bilik pemungutan suara publik
              sedang ditutup sementara untuk pemilih.
            </span>
          </div>
          {data.access.canManageGlobal && (
            <Link
              href="/portal/evoting/pengaturan"
              className="font-semibold text-amber-900 underline hover:no-underline shrink-0"
            >
              Kelola Pengaturan →
            </Link>
          )}
        </div>
      )}

      {/* Ringkasan Pemilihan Utama */}
      {featured && summary ? (
        <>
          <div className="bg-gradient-to-r from-blue-600 to-indigo-700 text-white rounded-2xl p-5 flex flex-wrap items-start sm:items-center justify-between gap-4 shadow-xs">
            <div className="min-w-0 space-y-1">
              <span className="inline-block text-xs font-semibold uppercase tracking-wider text-blue-100">
                Pemilihan Aktif / Terbaru · Peran Anda: {formatRoleLabel(featured.effectiveRole)}
              </span>
              <h2 className="text-lg sm:text-xl font-bold break-words">{featured.title}</h2>
              {featuredRange && (
                <p className="text-xs text-blue-100/90 flex items-center gap-1.5 pt-0.5">
                  <CalendarRange className="w-3.5 h-3.5 shrink-0" />
                  <span>{featuredRange}</span>
                </p>
              )}
            </div>
            {featuredStatusMeta && (
              <span className="text-xs font-bold uppercase px-3 py-1 rounded-full bg-white/20 shrink-0">
                {featuredStatusMeta.label}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-xs font-medium text-slate-500">Total Pemilih</p>
              <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
                {summary.stats.totalVoters.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-xs font-medium text-emerald-600">Sudah Memilih</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
                {summary.stats.votedCount.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-xs font-medium text-amber-600">Belum Memilih</p>
              <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">
                {summary.stats.notVotedCount.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs">
              <p className="text-xs font-medium text-blue-600">Partisipasi</p>
              <p className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
                {summary.stats.participationRate}%
              </p>
            </div>
          </div>
        </>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2 shadow-xs">
          <p className="text-sm font-semibold text-slate-700">
            Belum ada jadwal pemilihan dalam wewenang Anda.
          </p>
          <p className="text-xs text-slate-500">
            {data.access.canManageGlobal
              ? 'Buat jadwal pemilihan baru melalui halaman Manajemen Pemilihan.'
              : 'Hubungi Admin eVoting atau Pembina OSIM jika Anda seharusnya bertugas pada suatu pemilihan.'}
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Kiri: Perolehan Suara Ringkas + Daftar Pemilihan */}
        <div className="lg:col-span-2 space-y-6 min-w-0">
          {featured && !featured.canViewVotes && (
            <div className="bg-blue-50/70 border border-blue-200/80 rounded-2xl p-4 flex items-start gap-3 text-xs text-blue-900">
              <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <p>
                Rincian perolehan suara per kandidat disembunyikan untuk peran{' '}
                <strong>{formatRoleLabel(featured.effectiveRole)}</strong> demi menjaga netralitas
                selama proses pemungutan suara. Anda tetap dapat memantau tingkat partisipasi
                pemilih di atas.
              </p>
            </div>
          )}

          {featured?.canViewVotes && summary && summary.candidates.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3.5 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Perolehan {summary.election.useClassPoints ? 'Poin & Suara' : 'Suara'} Ringkas
                </h3>
                <Link
                  href={`/portal/evoting/hasil?electionId=${encodeURIComponent(featured.id)}`}
                  className="text-xs font-semibold text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                >
                  Lihat Detail & Grafik →
                </Link>
              </div>
              <div className="space-y-3">
                {summary.candidates.map((c) => {
                  const pct = summary.election.useClassPoints ? c.pointPercentage : c.votePercentage;
                  const safePct = Number.isFinite(pct) ? Math.min(100, Math.max(0, pct)) : 0;
                  return (
                    <div key={c.candidateId} className="space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs">
                        <span className="font-semibold text-slate-800 min-w-0 break-words">
                          No. {c.orderNumber} — {c.name}
                          {c.pairName ? ` & ${c.pairName}` : ''}
                        </span>
                        <span className="font-bold text-slate-900 tabular-nums shrink-0">
                          {summary.election.useClassPoints
                            ? `${c.pointTotal.toLocaleString('id-ID')} poin (${c.voteCount.toLocaleString('id-ID')} suara)`
                            : `${c.voteCount.toLocaleString('id-ID')} suara (${c.votePercentage}%)`}
                        </span>
                      </div>
                      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-600 rounded-full transition-all duration-500"
                          style={{ width: `${safePct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900">Daftar Pemilihan</h3>
              <Link
                href="/portal/evoting/pemilihan"
                className="text-xs font-semibold text-blue-600 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
              >
                Kelola Semua →
              </Link>
            </div>

            {data.elections.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Belum ada pemilihan yang tersedia.
              </p>
            ) : (
              <>
                <div className="divide-y divide-slate-100">
                  {data.elections.slice(0, 5).map((el) => {
                    const st = formatStatusMeta(el.status);
                    const dateRange = formatDateRange(el.start_date, el.end_date);
                    return (
                      <div
                        key={el.id}
                        className="py-3 flex items-start sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <Link
                            href={`/portal/evoting/hasil?electionId=${encodeURIComponent(el.id)}`}
                            className="text-sm font-semibold text-slate-900 hover:text-blue-600 break-words transition-colors"
                          >
                            {el.title}
                          </Link>
                          <p className="text-xs text-slate-500">
                            Peran Anda:{' '}
                            <span className="font-semibold text-slate-700">
                              {formatRoleLabel(el.effectiveRole)}
                            </span>
                            {dateRange ? <span className="text-slate-400"> · {dateRange}</span> : null}
                          </p>
                        </div>
                        <span
                          className={`text-[11px] font-bold uppercase px-2.5 py-1 rounded-full shrink-0 ${st.badge}`}
                        >
                          {st.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
                {data.elections.length > 5 && (
                  <p className="text-[11px] text-slate-500 pt-1">
                    Menampilkan 5 dari {data.elections.length} pemilihan.
                  </p>
                )}
              </>
            )}
          </div>
        </div>

        {/* Kanan: Widget PIN Panitia + Aksi Cepat */}
        <div className="space-y-6 min-w-0">
          <PanitiaPinWidget elections={data.elections} onUnauthorized={handleUnauthorized} />

          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-1.5 shadow-xs">
            <h3 className="text-sm font-bold text-slate-900 mb-2">Aksi Cepat</h3>
            <Link
              href="/portal/evoting/pemilihan"
              className="min-h-[42px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-50 active:bg-slate-100 text-sm font-medium text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <CalendarRange className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Manajemen Pemilihan & Panitia</span>
            </Link>
            <Link
              href="/portal/evoting/kandidat"
              className="min-h-[42px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-50 active:bg-slate-100 text-sm font-medium text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Users className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>Manajemen Kandidat</span>
            </Link>
            <Link
              href="/portal/evoting/pemilih"
              className="min-h-[42px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-50 active:bg-slate-100 text-sm font-medium text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <Vote className="w-4 h-4 text-violet-600 shrink-0" />
              <span>Manajemen Pemilih & Cetak Kartu</span>
            </Link>
            <Link
              href="/portal/evoting/hasil"
              className="min-h-[42px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-50 active:bg-slate-100 text-sm font-medium text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <BarChart3 className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Hasil, Grafik & Berita Acara PDF</span>
            </Link>
            {canViewLogs && (
              <Link
                href="/portal/evoting/log"
                className="min-h-[42px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-50 active:bg-slate-100 text-sm font-medium text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Activity className="w-4 h-4 text-slate-600 shrink-0" />
                <span>Log Aktivitas eVoting</span>
              </Link>
            )}
            {data.access.canManageGlobal && (
              <Link
                href="/portal/evoting/pengaturan"
                className="min-h-[42px] flex items-center gap-2.5 px-3 py-2.5 rounded-xl hover:bg-slate-50 active:bg-slate-100 text-sm font-medium text-slate-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
              >
                <Settings className="w-4 h-4 text-slate-600 shrink-0" />
                <span>Pengaturan Global eVoting</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
