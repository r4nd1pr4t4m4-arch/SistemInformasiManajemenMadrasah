'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Check,
  ExternalLink,
  History,
  RefreshCw,
  Search,
  Shield,
  X,
} from 'lucide-react';
import type { KoperasiPermission, KoperasiStaffRole } from '@/lib/koperasi/types';

interface RolesData {
  staff: {
    id: string;
    member_code: string;
    full_name: string;
    email: string;
    staff_role: KoperasiStaffRole;
    custom_permissions: KoperasiPermission[];
    status: string;
  }[];
  logs: {
    id: string;
    actor_name: string;
    action: string;
    payload: Record<string, unknown>;
    created_at: string;
  }[];
  permissionCatalog: { key: KoperasiPermission; label: string; group: string }[];
  permissionMatrix: Record<KoperasiPermission, KoperasiStaffRole[]>;
  staffRoles: KoperasiStaffRole[];
}

function formatDateTimeSafe(val?: string | null): string {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return val;
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function AdminRolesSection() {
  const router = useRouter();
  const [data, setData] = useState<RolesData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [staffSearch, setStaffSearch] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++loadSeqRef.current;

    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch('/api/koperasi/settings?view=roles', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) return;

      if (res.status === 401) {
        router.replace('/koperasi/login?expired=1');
        return;
      }

      const d = await parseJsonSafe<RolesData & { error?: string }>(res);
      if (
        !res.ok ||
        !d ||
        !Array.isArray(d.staffRoles) ||
        !Array.isArray(d.permissionCatalog) ||
        !Array.isArray(d.staff)
      ) {
        setLoadError(d?.error || 'Gagal memuat matriks role & staff Koperasi.');
        return;
      }

      setData(d);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      if (seq === loadSeqRef.current) {
        setLoadError('Koneksi terputus saat memuat matriks role & staff.');
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [router]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [load]);

  if (loading && !data) {
    return (
      <div className="space-y-4" aria-busy="true">
        <div className="h-24 animate-pulse rounded-2xl bg-slate-200/80" />
        <div className="h-64 animate-pulse rounded-2xl bg-slate-200/80" />
        <div className="h-44 animate-pulse rounded-2xl bg-slate-200/80" />
      </div>
    );
  }

  if (loadError && !data) {
    return (
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-5 text-xs text-rose-800 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
          <p className="font-medium leading-relaxed">{loadError}</p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-rose-700 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Coba Lagi
        </button>
      </div>
    );
  }

  if (!data) return null;

  const q = staffSearch.trim().toLowerCase();
  const filteredStaff = q
    ? data.staff.filter((s) =>
        `${s.full_name} ${s.email} ${s.member_code} ${s.staff_role}`.toLowerCase().includes(q)
      )
    : data.staff;

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Shield className="mt-0.5 h-5 w-5 shrink-0 text-indigo-700" />
          <div className="text-sm text-indigo-950">
            <p className="font-bold">Pengelolaan Role &amp; Hak Akses Terpusat di Portal Utama SIMMS</p>
            <p className="mt-0.5 text-xs text-indigo-800">
              Halaman ini bersifat <b>read-only</b>. Penambahan Staff Koperasi, perubahan role, dan
              override izin akun dilakukan melalui menu <b>Akses Modul Koperasi</b> di Portal Utama
              SIMMS oleh Superadmin/Operator.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-indigo-200 bg-white px-3.5 py-2 text-xs font-semibold text-indigo-800 transition hover:bg-indigo-100/50 disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <Link
            href="/portal/koperasi-akses"
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white transition hover:bg-indigo-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Kelola di Portal Utama
          </Link>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
        >
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-600" />
            {loadError}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-lg bg-rose-600 px-3 py-1 font-bold text-white"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Matriks Izin (100% sinkron dengan Backend) */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h3 className="text-sm font-bold text-slate-900">Matriks Izin Akses Staff Koperasi</h3>
        </div>
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2.5 text-left">Permission</th>
              {data.staffRoles.map((r) => (
                <th key={r} className="whitespace-nowrap px-3 py-2.5 text-center">
                  {r.replace(/_/g, ' ')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.permissionCatalog.map((item) => (
              <tr key={item.key} className="hover:bg-slate-50/70">
                <td className="px-4 py-2">
                  <span className="font-semibold text-slate-800">{item.label}</span>
                  <span className="ml-2 text-[11px] text-slate-400">({item.key})</span>
                </td>
                {data.staffRoles.map((r) => {
                  const allowed = (data.permissionMatrix[item.key] || []).includes(r);
                  return (
                    <td key={r} className="px-3 py-2 text-center">
                      {allowed ? (
                        <Check className="mx-auto h-4 w-4 text-emerald-600" aria-label="Diizinkan" />
                      ) : (
                        <X className="mx-auto h-4 w-4 text-slate-300" aria-label="Tidak diizinkan" />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Daftar Staff Aktif */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-2 border-b border-slate-100 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-sm font-bold text-slate-900">
            Daftar Staff Koperasi ({filteredStaff.length})
          </h3>
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              placeholder="Cari nama, email, atau role..."
              aria-label="Cari staff koperasi"
              className="min-h-[38px] w-full rounded-xl border border-slate-300 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          {filteredStaff.length === 0 ? (
            <p className="p-6 text-center text-xs text-slate-500">
              {q ? 'Tidak ada staff yang cocok dengan pencarian.' : 'Belum ada staff yang ditugaskan.'}
            </p>
          ) : (
            filteredStaff.map((s) => (
              <div
                key={s.id}
                className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="break-words font-semibold text-slate-900">{s.full_name}</p>
                  <p className="break-all text-xs text-slate-500">
                    {s.email} • {s.member_code}
                  </p>
                  {Array.isArray(s.custom_permissions) && s.custom_permissions.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {s.custom_permissions.map((perm) => (
                        <span
                          key={perm}
                          className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                        >
                          +{perm}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
                    {s.staff_role.replace(/_/g, ' ')}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Log Perubahan Akses & Role */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
          <History className="h-4 w-4 text-slate-500" />
          <h3 className="text-sm font-bold text-slate-900">
            Riwayat Perubahan Akses &amp; Role (15 Terakhir)
          </h3>
        </div>
        <div className="divide-y divide-slate-100 text-xs">
          {!data.logs || data.logs.length === 0 ? (
            <p className="p-5 text-center text-slate-500">Belum ada catatan perubahan akses/role.</p>
          ) : (
            data.logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <span className="font-bold text-slate-900">{log.actor_name || 'Admin'}</span>{' '}
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                    {log.action}
                  </span>
                </div>
                <span className="shrink-0 text-[11px] text-slate-400">
                  {formatDateTimeSafe(log.created_at)}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
