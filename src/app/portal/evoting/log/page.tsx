'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  Check,
  Copy,
  Eye,
  Loader2,
  LogIn,
  RefreshCw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';

interface LogRow {
  id: string;
  election_id: string | null;
  level: 'INFO' | 'WARN' | 'ERROR';
  action: string;
  actor_type: string;
  actor_name: string;
  detail: Record<string, unknown> | null;
  created_at: string;
}

const PAGE_SIZE = 25;

function formatLogTimeWib(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
}

function safeDetailString(detail: Record<string, unknown> | null | undefined, pretty = false): string {
  try {
    return JSON.stringify(detail ?? {}, null, pretty ? 2 : undefined);
  } catch {
    return '{}';
  }
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function getLevelBadgeClass(level: string): string {
  if (level === 'ERROR') return 'bg-red-100 text-red-700';
  if (level === 'WARN') return 'bg-amber-100 text-amber-800';
  return 'bg-blue-50 text-blue-700';
}

function LogDetailModal({
  log,
  onClose,
}: {
  log: LogRow | null;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!log) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [log, onClose]);

  if (!log) return null;

  const prettyJson = safeDetailString(log.detail, true);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(prettyJson);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="log-detail-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-xl w-full max-h-[90dvh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`px-2 py-0.5 rounded-full font-bold text-[10px] shrink-0 ${getLevelBadgeClass(
                log.level
              )}`}
            >
              {log.level}
            </span>
            <h3
              id="log-detail-modal-title"
              className="font-mono font-bold text-sm text-slate-900 truncate"
            >
              {log.action}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup detail log"
            className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 rounded-xl p-3.5 border border-slate-200">
            <div>
              <dt className="text-slate-500 font-medium">Waktu (WIB)</dt>
              <dd className="font-semibold text-slate-900 mt-0.5">
                {formatLogTimeWib(log.created_at)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 font-medium">Pelaku</dt>
              <dd className="font-semibold text-slate-900 mt-0.5 break-words">
                {log.actor_name || log.actor_type}{' '}
                {log.actor_name && (
                  <span className="text-slate-500 font-normal">({log.actor_type})</span>
                )}
              </dd>
            </div>
            {log.election_id && (
              <div className="sm:col-span-2">
                <dt className="text-slate-500 font-medium">ID Pemilihan</dt>
                <dd className="font-mono text-slate-800 mt-0.5 break-all">{log.election_id}</dd>
              </div>
            )}
          </dl>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-700 uppercase">Payload Detail (JSON)</span>
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700">Tersalin</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Salin JSON
                  </>
                )}
              </button>
            </div>
            <pre className="bg-slate-900 text-slate-100 rounded-xl p-3.5 text-[11px] font-mono overflow-x-auto max-h-72">
              {prettyJson}
            </pre>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PortalEvotingLogsPage() {
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [level, setLevel] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [selectedLog, setSelectedLog] = useState<LogRow | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const hasLoadedRef = useRef(false);

  const load = useCallback(
    async (isRefresh = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++seqRef.current;

      if (isRefresh && hasLoadedRef.current) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');
      setErrorStatus(null);

      try {
        const params = new URLSearchParams({ limit: '200' });
        if (level) params.set('level', level);

        const res = await fetch(`/api/evoting/admin/logs?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (seq !== seqRef.current) return;

        const d = await parseJsonSafe<{ logs?: LogRow[]; error?: string }>(res);
        if (!res.ok || !d) {
          setErrorStatus(res.status);
          setError(
            d?.error ||
              (res.status === 401
                ? 'Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.'
                : res.status === 403
                  ? 'Anda tidak memiliki izin untuk melihat Log Aktivitas eVoting.'
                  : 'Gagal memuat log aktivitas eVoting.')
          );
          if (res.status === 401 || res.status === 403) {
            setLogs([]);
            setSelectedLog(null);
            hasLoadedRef.current = false;
          }
          return;
        }

        setLogs(d.logs || []);
        hasLoadedRef.current = true;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return;
        if (seq !== seqRef.current) return;
        setError('Koneksi terganggu saat memuat log aktivitas.');
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [level]
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPage(1);
      void load(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter((l) => {
      const detailStr = safeDetailString(l.detail).toLowerCase();
      return (
        l.action.toLowerCase().includes(q) ||
        (l.actor_name || '').toLowerCase().includes(q) ||
        (l.actor_type || '').toLowerCase().includes(q) ||
        detailStr.includes(q)
      );
    });
  }, [logs, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedLogs = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredLogs.slice(start, start + PAGE_SIZE);
  }, [filteredLogs, safePage]);

  if (!loading && error && logs.length === 0 && (errorStatus === 401 || errorStatus === 403)) {
    const isUnauth = errorStatus === 401;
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
                {isUnauth ? 'Sesi Login Berakhir' : 'Akses Log Aktivitas Dibatasi'}
              </h2>
              <p className="text-sm text-slate-600 break-words">{error}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isUnauth ? (
              <Link
                href="/login?next=/portal/evoting/log"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold"
              >
                <LogIn className="w-4 h-4" />
                Login Kembali
              </Link>
            ) : (
              <Link
                href="/portal/evoting"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-sm font-semibold"
              >
                Kembali ke Dashboard eVoting
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-7xl w-full overflow-x-hidden mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Activity className="w-6 h-6 text-blue-600 shrink-0" />
            <span className="truncate">Log Aktivitas eVoting</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Audit trail seluruh tindakan penting panitia & sistem (maks. 200 log terbaru).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing || loading}
            aria-busy={refreshing}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memperbarui...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center gap-3 shadow-xs">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Cari aksi, nama pelaku, atau isi detail..."
            aria-label="Cari log aktivitas"
            className="w-full min-h-[40px] rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <select
          aria-label="Filter level log"
          value={level}
          onChange={(e) => setLevel(e.target.value)}
          className="w-full sm:w-44 min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="">Semua Level</option>
          <option value="INFO">INFO</option>
          <option value="WARN">WARN</option>
          <option value="ERROR">ERROR</option>
        </select>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-xs font-medium"
        >
          <span className="break-words">{error}</span>
          <button
            type="button"
            onClick={() => void load(false)}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {loading ? (
        <div
          className="flex flex-col items-center justify-center py-16 gap-2 text-xs text-slate-500"
          role="status"
        >
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
          <span>Memuat catatan aktivitas...</span>
        </div>
      ) : (
        <>
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            {pagedLogs.length === 0 ? (
              <div className="p-10 text-center text-xs text-slate-500 space-y-2">
                <p>
                  {searchQuery.trim() || level
                    ? 'Tidak ada log aktivitas yang sesuai filter atau pencarian.'
                    : 'Belum ada catatan aktivitas.'}
                </p>
                {(searchQuery.trim() || level) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      setLevel('');
                      setPage(1);
                    }}
                    className="font-semibold text-blue-600 hover:underline"
                  >
                    Reset Filter
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Mobile Card View */}
                <div className="md:hidden divide-y divide-slate-100">
                  {pagedLogs.map((l) => (
                    <div key={l.id} className="p-4 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-mono font-bold text-slate-900 break-all">
                          {l.action}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-bold text-[10px] shrink-0 ${getLevelBadgeClass(
                            l.level
                          )}`}
                        >
                          {l.level}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {formatLogTimeWib(l.created_at)} WIB ·{' '}
                        <span className="font-semibold text-slate-700">
                          {l.actor_name || l.actor_type}
                        </span>
                      </p>
                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <p className="font-mono text-[11px] text-slate-500 truncate min-w-0 flex-1">
                          {safeDetailString(l.detail)}
                        </p>
                        <button
                          type="button"
                          onClick={() => setSelectedLog(l)}
                          className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-semibold text-blue-600 hover:bg-blue-50 shrink-0"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          Detail
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table View */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                      <tr>
                        <th className="px-4 py-3">Waktu (WIB)</th>
                        <th className="px-4 py-3">Level</th>
                        <th className="px-4 py-3">Aksi</th>
                        <th className="px-4 py-3">Pelaku</th>
                        <th className="px-4 py-3">Detail</th>
                        <th className="px-4 py-3 text-right">Pratinjau</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pagedLogs.map((l) => (
                        <tr key={l.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 whitespace-nowrap text-slate-600 tabular-nums">
                            {formatLogTimeWib(l.created_at)}
                          </td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${getLevelBadgeClass(
                                l.level
                              )}`}
                            >
                              {l.level}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                            {l.action}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">
                            {l.actor_name || l.actor_type}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 max-w-md truncate">
                            {safeDetailString(l.detail)}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedLog(l)}
                              className="inline-flex items-center gap-1 text-blue-600 hover:underline font-semibold"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Detail
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Halaman {safePage} dari {totalPages} ({filteredLogs.length} catatan)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-semibold disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-semibold disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <LogDetailModal log={selectedLog} onClose={() => setSelectedLog(null)} />
    </div>
  );
}
