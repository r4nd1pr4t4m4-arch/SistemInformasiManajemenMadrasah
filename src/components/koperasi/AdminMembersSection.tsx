'use client';

import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Edit3, RefreshCw, Search, Trash2, X } from 'lucide-react';

interface MemberRow {
  id: string;
  member_code: string;
  simms_primary_role: string;
  member_category: 'Siswa' | 'Guru' | 'Ortu_Wali' | 'Masyarakat';
  staff_role: string | null;
  status: 'Aktif' | 'Pending' | 'Nonaktif';
  full_name: string;
  email: string;
  phone: string;
  class_or_position: string;
  poin_balance: number;
  simpanan_sukarela: number;
}

export function AdminMembersSection({
  canDelete,
  onToast,
}: {
  canDelete: boolean;
  onToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [editing, setEditing] = useState<MemberRow | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set('q', q.trim());
      if (category !== 'ALL') qs.set('category', category);
      if (status !== 'ALL') qs.set('status', status);
      const res = await fetch(`/api/koperasi/members?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (res.ok) setMembers(data.members || []);
    } finally {
      setLoading(false);
    }
  }, [q, category, status]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const activateMember = async (m: MemberRow) => {
    if (!confirm(`Aktifkan keanggotaan ${m.full_name}? Akun di DB Utama juga akan otomatis diaktifkan.`)) return;
    const res = await fetch('/api/koperasi/members', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: m.id, action: 'ACTIVATE' }),
    });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal mengaktifkan anggota.', 'error');
    onToast(data.message || 'Anggota diaktifkan.', 'success');
    load();
  };

  const saveEdit = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      const res = await fetch('/api/koperasi/members', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editing.id,
          action: 'UPDATE',
          full_name: editing.full_name,
          phone: editing.phone,
          class_or_position: editing.class_or_position,
          member_category: editing.member_category,
          status: editing.status,
        }),
      });
      const data = await res.json();
      if (!res.ok) return onToast(data.error || 'Gagal menyimpan perubahan.', 'error');
      onToast(data.message || 'Perubahan disimpan.', 'success');
      setEditing(null);
      load();
    } finally {
      setSaving(false);
    }
  };

  const deleteMember = async (m: MemberRow) => {
    if (!confirm(`Cabut keanggotaan Koperasi ${m.full_name}? (Akun utama SIMMS tetap aman dan tidak dihapus.)`)) return;
    const res = await fetch(`/api/koperasi/members?id=${encodeURIComponent(m.id)}`, { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) return onToast(data.error || 'Gagal mencabut keanggotaan.', 'error');
    onToast(data.message || 'Keanggotaan dicabut.', 'success');
    load();
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap gap-2">
          <div className="relative w-full sm:flex-1 sm:min-w-[200px]">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Cari nama, email, atau kode anggota..."
              className="w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="ALL">Semua Kategori</option>
            <option value="Siswa">Siswa</option>
            <option value="Guru">Guru / GTK</option>
            <option value="Ortu_Wali">Ortu / Wali</option>
            <option value="Masyarakat">Masyarakat</option>
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="ALL">Semua Status</option>
            <option value="Aktif">Aktif</option>
            <option value="Pending">Pending</option>
            <option value="Nonaktif">Nonaktif</option>
          </select>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase text-slate-600">
            <tr>
              <th className="px-4 py-3">Anggota</th>
              <th className="px-4 py-3">Kategori / Kelas</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Poin & Sukarela</th>
              <th className="px-4 py-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {members.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  {loading ? 'Memuat data anggota...' : 'Belum ada data anggota.'}
                </td>
              </tr>
            ) : (
              members.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">{m.full_name}</p>
                    <p className="text-xs text-slate-500">
                      {m.member_code} • {m.email}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="font-medium text-slate-800">{m.member_category}</span>
                    {m.staff_role && (
                      <span className="ml-1.5 rounded bg-indigo-50 px-1.5 py-0.5 font-semibold text-indigo-700">
                        {m.staff_role}
                      </span>
                    )}
                    <p className="text-slate-500">{m.class_or_position}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        m.status === 'Aktif'
                          ? 'bg-emerald-100 text-emerald-800'
                          : m.status === 'Pending'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {m.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <p className="font-semibold text-amber-700">{m.poin_balance} poin</p>
                    <p className="text-slate-500">
                      Rp {Number(m.simpanan_sukarela || 0).toLocaleString('id-ID')}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                    {m.status === 'Pending' && (
                      <button
                        type="button"
                        onClick={() => activateMember(m)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Aktivasi
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditing(m)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => deleteMember(m)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Edit Anggota Koperasi</h3>
              <button type="button" onClick={() => setEditing(null)}>
                <X className="h-5 w-5 text-slate-400" />
              </button>
            </div>
            <div className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Nama</label>
                <input
                  value={editing.full_name}
                  onChange={(e) => setEditing({ ...editing, full_name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">No. HP</label>
                <input
                  value={editing.phone}
                  onChange={(e) => setEditing({ ...editing, phone: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Kategori</label>
                  <select
                    value={editing.member_category}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        member_category: e.target.value as MemberRow['member_category'],
                      })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="Siswa">Siswa</option>
                    <option value="Guru">Guru</option>
                    <option value="Ortu_Wali">Ortu_Wali</option>
                    <option value="Masyarakat">Masyarakat</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Status</label>
                  <select
                    value={editing.status}
                    onChange={(e) =>
                      setEditing({ ...editing, status: e.target.value as MemberRow['status'] })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="Aktif">Aktif</option>
                    <option value="Pending">Pending</option>
                    <option value="Nonaktif">Nonaktif</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={saveEdit}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {saving ? 'Menyimpan...' : 'Simpan'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
