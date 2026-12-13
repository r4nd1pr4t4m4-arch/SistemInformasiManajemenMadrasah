'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, Loader2, RefreshCw } from 'lucide-react';

interface LogRow {
  id: string;
  election_id: string | null;
  level: 'INFO' | 'WARN' | 'ERROR';
  action: string;
  actor_type: string;
  actor_name: string;
  detail: Record<string, unknown>;
  created_at: string;
}

export default function PortalEvotingLogsPage() {
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [level, setLevel] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = level ? `?level=${encodeURIComponent(level)}` : '';
      const res = await fetch(`/api/evoting/admin/logs${qs}`, { cache: 'no-store' });
      const d = await res.json();
      if (!res.ok) throw new Error(d.error || 'Gagal memuat log.');
      setLogs(d.logs || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Gagal memuat log.');
    } finally {
      setLoading(false);
    }
  }, [level]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-7xl w-full overflow-x-hidden mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Activity className="w-6 h-6 text-blue-600" />
            Log Aktivitas eVoting
          </h1>
          <p className="text-sm text-slate-500">
            Audit trail seluruh tindakan penting panitia & sistem.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold"
          >
            <option value="">Semua Level</option>
            <option value="INFO">INFO</option>
            <option value="WARN">WARN</option>
            <option value="ERROR">ERROR</option>
          </select>
          <button
            onClick={load}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded-xl text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
              <tr>
                <th className="px-4 py-3">Waktu (WIB)</th>
                <th className="px-4 py-3">Level</th>
                <th className="px-4 py-3">Aksi</th>
                <th className="px-4 py-3">Pelaku</th>
                <th className="px-4 py-3">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="p-8 text-center text-slate-500">
                    Belum ada catatan aktivitas.
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">
                      {new Date(l.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                          l.level === 'ERROR'
                            ? 'bg-red-100 text-red-700'
                            : l.level === 'WARN'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-blue-50 text-blue-700'
                        }`}
                      >
                        {l.level}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{l.action}</td>
                    <td className="px-4 py-2.5 text-slate-700">
                      {l.actor_name || l.actor_type}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 max-w-[200px] sm:max-w-md truncate">
                      {JSON.stringify(l.detail)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
