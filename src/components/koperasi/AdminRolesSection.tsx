'use client';

import { useEffect, useState } from 'react';
import { Check, ExternalLink, Shield, X } from 'lucide-react';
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
  logs: { id: string; actor_name: string; action: string; payload: Record<string, unknown>; created_at: string }[];
  permissionCatalog: { key: KoperasiPermission; label: string; group: string }[];
  permissionMatrix: Record<KoperasiPermission, KoperasiStaffRole[]>;
  staffRoles: KoperasiStaffRole[];
}

export function AdminRolesSection() {
  const [data, setData] = useState<RolesData | null>(null);

  useEffect(() => {
    fetch('/api/koperasi/settings?view=roles', { cache: 'no-store' })
      .then((r) => r.json())
      .then((res) => setData(res))
      .catch(() => {});
  }, []);

  if (!data) {
    return <p className="text-sm text-slate-500">Memuat matriks role & staff Koperasi...</p>;
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-indigo-200 bg-indigo-50 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Shield className="h-5 w-5 text-indigo-700 shrink-0 mt-0.5" />
          <div className="text-sm text-indigo-950">
            <p className="font-bold">Pengelolaan Role & Hak Akses Terpusat di Portal Utama SIMMS</p>
            <p className="text-xs text-indigo-800 mt-0.5">
              Halaman ini bersifat <b>read-only</b>. Penambahan Staff Koperasi, perubahan role, dan override izin akun dilakukan melalui menu <b>Akses Modul Koperasi</b> di Portal Utama SIMMS oleh Superadmin/Operator.
            </p>
          </div>
        </div>
        <a
          href="/portal/koperasi-akses"
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 shrink-0"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Kelola di Portal Utama
        </a>
      </div>

      {/* Matriks Izin (100% sinkron dengan Backend) */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        <div className="px-4 py-3 border-b border-slate-100">
          <h3 className="font-bold text-slate-900 text-sm">Matriks Izin Akses Staff Koperasi</h3>
        </div>
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-4 py-2.5 text-left">Permission</th>
              {data.staffRoles.map((r) => (
                <th key={r} className="px-3 py-2.5 text-center">
                  {r.replace('_', ' ')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.permissionCatalog.map((item) => (
              <tr key={item.key}>
                <td className="px-4 py-2">
                  <span className="font-semibold text-slate-800">{item.label}</span>
                  <span className="ml-2 text-[11px] text-slate-400">({item.key})</span>
                </td>
                {data.staffRoles.map((r) => {
                  const allowed = (data.permissionMatrix[item.key] || []).includes(r);
                  return (
                    <td key={r} className="px-3 py-2 text-center">
                      {allowed ? (
                        <Check className="h-4 w-4 text-emerald-600 mx-auto" />
                      ) : (
                        <X className="h-4 w-4 text-slate-300 mx-auto" />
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
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100">
          <h3 className="font-bold text-slate-900 text-sm">Daftar Staff Koperasi ({data.staff.length})</h3>
        </div>
        <div className="divide-y divide-slate-100 text-sm">
          {data.staff.length === 0 ? (
            <p className="p-5 text-center text-xs text-slate-500">Belum ada staff yang ditugaskan.</p>
          ) : (
            data.staff.map((s) => (
              <div key={s.id} className="px-4 py-3 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-900">{s.full_name}</p>
                  <p className="text-xs text-slate-500">{s.email} • {s.member_code}</p>
                </div>
                <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-bold text-indigo-700">
                  {s.staff_role}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
