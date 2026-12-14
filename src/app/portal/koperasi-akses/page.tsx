'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  History,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import type {
  KoperasiAccessOverride,
  KoperasiGlobalRolePolicies,
  KoperasiPermission,
  KoperasiStaffRole,
} from '@/lib/koperasi/types';

interface PortalKoperasiUserRow {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  primaryRole: string;
  isActive: boolean;
  accountStatus: string;
  memberCode: string | null;
  koperasiStatus: string | null;
  accessOverride: KoperasiAccessOverride;
  staffRole: KoperasiStaffRole | null;
  customPermissions: KoperasiPermission[];
  effectiveAllowed: boolean;
  effectiveReason?: string | null;
}

interface PermissionCatalogItem {
  key: KoperasiPermission;
  label: string;
  group: string;
}

interface AccessLogRow {
  id: string;
  actor_name: string;
  action: string;
  target_id: string;
  payload: Record<string, unknown>;
  created_at: string;
}

const POLICY_GROUPS: { key: keyof KoperasiGlobalRolePolicies; label: string; desc: string }[] = [
  { key: 'SISWA', label: 'Siswa', desc: 'Seluruh akun siswa aktif otomatis dapat login sebagai Anggota Koperasi.' },
  {
    key: 'GTK',
    label: 'Guru, Tendik & Staff Madrasah',
    desc: 'Guru, Wali Kelas, TU, Bendahara, Kepala Lembaga, dll. otomatis dapat login sebagai Anggota.',
  },
  { key: 'ORANG_TUA', label: 'Orang Tua / Wali', desc: 'Akun Orang Tua/Wali aktif otomatis dapat login sebagai Anggota.' },
  { key: 'ALUMNI', label: 'Alumni', desc: 'Izinkan akun Alumni aktif masuk ke Modul Koperasi.' },
  {
    key: 'UMUM',
    label: 'Masyarakat Umum (UMUM)',
    desc: 'Akun UMUM yang telah disetujui/diaktifkan Admin Koperasi dapat login sebagai Anggota.',
  },
];

export default function PortalKoperasiAksesPage() {
  const [activeTab, setActiveTab] = useState<'users' | 'policies' | 'logs'>('users');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [db5Configured, setDb5Configured] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [policies, setPolicies] = useState<KoperasiGlobalRolePolicies>({
    SISWA: true,
    GTK: true,
    ORANG_TUA: true,
    ALUMNI: false,
    UMUM: true,
  });
  const [users, setUsers] = useState<PortalKoperasiUserRow[]>([]);
  const [logs, setLogs] = useState<AccessLogRow[]>([]);
  const [permCatalog, setPermCatalog] = useState<PermissionCatalogItem[]>([]);
  const [staffRoles, setStaffRoles] = useState<KoperasiStaffRole[]>([]);

  // Modal edit per akun
  const [editingUser, setEditingUser] = useState<PortalKoperasiUserRow | null>(null);
  const [formOverride, setFormOverride] = useState<KoperasiAccessOverride>('DEFAULT');
  const [formStaffRole, setFormStaffRole] = useState<string>('');
  const [formCustomPerms, setFormCustomPerms] = useState<KoperasiPermission[]>([]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('q', search.trim());
      if (roleFilter !== 'ALL') qs.set('role', roleFilter);

      const res = await fetch(`/api/portal/koperasi-akses?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal memuat data kontrol akses Koperasi.');
        return;
      }
      setDb5Configured(Boolean(data.db5Configured));
      if (data.globalPolicies) setPolicies(data.globalPolicies);
      setUsers(Array.isArray(data.users) ? data.users : []);
      setLogs(Array.isArray(data.logs) ? data.logs : []);
      setPermCatalog(Array.isArray(data.permissionCatalog) ? data.permissionCatalog : []);
      setStaffRoles(Array.isArray(data.staffRoles) ? data.staffRoles : []);
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }, [search, roleFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadData();
    }, 250);
    return () => clearTimeout(timer);
  }, [loadData]);

  const openEditModal = (u: PortalKoperasiUserRow) => {
    setEditingUser(u);
    setFormOverride(u.accessOverride || 'DEFAULT');
    setFormStaffRole(u.staffRole || '');
    setFormCustomPerms(u.customPermissions || []);
  };

  const toggleCustomPerm = (key: KoperasiPermission) => {
    setFormCustomPerms((prev) =>
      prev.includes(key) ? prev.filter((p) => p !== key) : [...prev, key]
    );
  };

  const saveGlobalPolicies = async () => {
    setSaving(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/portal/koperasi-akses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_GLOBAL_POLICIES', policies }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal menyimpan kebijakan global.');
        return;
      }
      setToast(data.message || 'Kebijakan global berhasil disimpan.');
      loadData();
    } finally {
      setSaving(false);
    }
  };

  const saveUserAccess = async () => {
    if (!editingUser) return;
    setSaving(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/portal/koperasi-akses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_USER_ACCESS',
          userId: editingUser.userId,
          accessOverride: formOverride,
          staffRole: formStaffRole ? (formStaffRole as KoperasiStaffRole) : null,
          customPermissions: formCustomPerms,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Gagal menyimpan hak akses akun.');
        return;
      }
      setToast(data.message || 'Hak akses akun berhasil diperbarui.');
      setEditingUser(null);
      loadData();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Kontrol Akses Modul Koperasi</h1>
          <p className="text-sm text-slate-600 mt-1">
            Atur siapa saja akun SIMMS yang dapat login ke Modul Koperasi, tetapkan peran Staff Koperasi, serta izin granular.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href="/api/koperasi/auth/portal-sso"
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700"
          >
            <ExternalLink className="w-4 h-4" />
            Buka Dashboard Koperasi
          </a>
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
      </div>

      {!db5Configured && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Database Koperasi (DB-5) Belum Dikonfigurasi</p>
            <p className="mt-1">
              Tambahkan <code>KOPERASI_SUPABASE_URL</code> dan{' '}
              <code>KOPERASI_SUPABASE_SERVICE_ROLE_KEY</code> pada <code>.env.local</code>, lalu jalankan{' '}
              <code>supabase/koperasi/001_init_koperasi.sql</code> di SQL Editor Supabase DB-5.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}
      {toast && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" />
          {toast}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
            activeTab === 'users'
              ? 'bg-emerald-600 text-white'
              : 'bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <Users className="w-4 h-4" />
          Staff & Override Per Akun
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('policies')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
            activeTab === 'policies'
              ? 'bg-emerald-600 text-white'
              : 'bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          Kebijakan Akses Global (Opsi B)
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('logs')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition ${
            activeTab === 'logs'
              ? 'bg-emerald-600 text-white'
              : 'bg-white text-slate-700 hover:bg-slate-100'
          }`}
        >
          <History className="w-4 h-4" />
          Log Perubahan ({logs.length})
        </button>
      </div>

      {/* Tab 1: Per Akun */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cari nama atau email akun SIMMS..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">Semua Role SIMMS</option>
              <option value="SUPERADMIN">SUPERADMIN</option>
              <option value="OPERATOR">OPERATOR</option>
              <option value="GURU">GURU</option>
              <option value="BENDAHARA">BENDAHARA</option>
              <option value="STAF_TU">STAF_TU</option>
              <option value="SISWA">SISWA</option>
              <option value="ORANG_TUA">ORANG_TUA</option>
              <option value="ALUMNI">ALUMNI</option>
              <option value="UMUM">UMUM</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-600">
                <tr>
                  <th className="px-4 py-3">Akun SIMMS</th>
                  <th className="px-4 py-3">Role SIMMS</th>
                  <th className="px-4 py-3">Peran Koperasi</th>
                  <th className="px-4 py-3">Override</th>
                  <th className="px-4 py-3">Status Login Koperasi</th>
                  <th className="px-4 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                      {loading ? 'Memuat daftar akun...' : 'Tidak ada akun ditemukan.'}
                    </td>
                  </tr>
                ) : (
                  users.map((u) => (
                    <tr key={u.userId} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">{u.fullName}</div>
                        <div className="text-xs text-slate-500">{u.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                          {u.primaryRole}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {u.staffRole ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                            <Shield className="w-3 h-3" />
                            {u.staffRole}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500">Anggota Biasa</span>
                        )}
                        {u.customPermissions.length > 0 && (
                          <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">
                            +{u.customPermissions.length} izin
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {u.accessOverride === 'ALLOW' && (
                          <span className="rounded bg-emerald-100 px-2 py-0.5 font-medium text-emerald-700">
                            Whitelist
                          </span>
                        )}
                        {u.accessOverride === 'DENY' && (
                          <span className="rounded bg-rose-100 px-2 py-0.5 font-medium text-rose-700">
                            Diblokir
                          </span>
                        )}
                        {u.accessOverride === 'DEFAULT' && (
                          <span className="text-slate-500">Ikuti Global</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {u.effectiveAllowed ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                            <ShieldCheck className="w-4 h-4" /> Diizinkan
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600">
                            <ShieldAlert className="w-4 h-4" /> Tidak Diizinkan
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={!db5Configured}
                          onClick={() => openEditModal(u)}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Atur Akses
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Kebijakan Global */}
      {activeTab === 'policies' && (
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Kebijakan Akses Global Per Kelompok Role</h2>
            <p className="text-sm text-slate-600 mt-1">
              Berlaku bagi akun yang berstatus <b>Ikuti Kebijakan Global</b>. Anda tetap dapat memblokir atau menugaskan Staff per akun pada tab pertama.
            </p>
          </div>
          <div className="divide-y divide-slate-100">
            {POLICY_GROUPS.map((g) => (
              <label
                key={g.key}
                className="flex items-center justify-between gap-4 py-4 cursor-pointer"
              >
                <div>
                  <p className="font-medium text-slate-900">{g.label}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{g.desc}</p>
                </div>
                <input
                  type="checkbox"
                  checked={policies[g.key]}
                  onChange={(e) =>
                    setPolicies((prev) => ({ ...prev, [g.key]: e.target.checked }))
                  }
                  className="h-5 w-5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                />
              </label>
            ))}
          </div>
          <div className="pt-2">
            <button
              type="button"
              disabled={saving || !db5Configured}
              onClick={saveGlobalPolicies}
              className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Kebijakan Global'}
            </button>
          </div>
        </div>
      )}

      {/* Tab 3: Logs */}
      {activeTab === 'logs' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="divide-y divide-slate-100">
            {logs.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-500">Belum ada riwayat perubahan akses.</p>
            ) : (
              logs.map((log) => (
                <div key={log.id} className="p-4 text-sm flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <span className="font-semibold text-slate-900">{log.actor_name || 'Sistem'}</span>{' '}
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-mono text-slate-700">
                      {log.action}
                    </span>
                    <p className="text-xs text-slate-500 mt-1 break-all">
                      {JSON.stringify(log.payload)}
                    </p>
                  </div>
                  <span className="text-xs text-slate-400 shrink-0">
                    {new Date(log.created_at).toLocaleString('id-ID')}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Modal Edit Akses Per Akun */}
      {editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-bold text-slate-900">Atur Akses Koperasi</h3>
                <p className="text-sm text-slate-600">
                  {editingUser.fullName} ({editingUser.email}) — Role SIMMS: <b>{editingUser.primaryRole}</b>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 mb-1.5">
                  Override Izin Login
                </label>
                <select
                  value={formOverride}
                  onChange={(e) => setFormOverride(e.target.value as KoperasiAccessOverride)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="DEFAULT">Ikuti Kebijakan Global</option>
                  <option value="ALLOW">Izinkan Masuk (Whitelist)</option>
                  <option value="DENY">Blokir Akses Koperasi (Blacklist)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase text-slate-600 mb-1.5">
                  Peran Staff Koperasi
                </label>
                <select
                  value={formStaffRole}
                  onChange={(e) => setFormStaffRole(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Bukan Staff (Anggota Biasa)</option>
                  {staffRoles.map((r) => (
                    <option key={r} value={r}>
                      {r.replace('_', ' ')}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase text-slate-600 mb-2">
                Izin Granular Tambahan (Opsional)
              </label>
              <div className="grid gap-2 sm:grid-cols-2 max-h-60 overflow-y-auto rounded-xl border border-slate-200 p-3 bg-slate-50">
                {permCatalog.map((item) => (
                  <label key={item.key} className="flex items-start gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formCustomPerms.includes(item.key)}
                      onChange={() => toggleCustomPerm(item.key)}
                      className="mt-0.5 rounded border-slate-300 text-emerald-600"
                    />
                    <span>
                      <span className="font-medium text-slate-800">{item.label}</span>
                      <span className="block text-[11px] text-slate-500">{item.group}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveUserAccess}
                className="rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
