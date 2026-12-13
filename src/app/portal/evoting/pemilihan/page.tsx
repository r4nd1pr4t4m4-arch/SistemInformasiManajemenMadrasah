'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarRange,
  Edit3,
  Loader2,
  Plus,
  Scale,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type { EvotingCandidateMode, EvotingElectionStatus } from '@/lib/evoting/types';

interface ElectionRow {
  id: string;
  title: string;
  description: string;
  start_date: string;
  end_date: string;
  status: EvotingElectionStatus;
  is_active: boolean;
  show_result_public: boolean;
  candidate_mode: EvotingCandidateMode;
  use_class_points: boolean;
  class_points: Record<string, number>;
  effectiveRole: string;
  canManage: boolean;
  candidateCount: number;
  voterCount: number;
  voteCount: number;
}

interface CommitteeAssignment {
  id: string;
  user_id: string;
  user_name_snapshot: string;
  user_role_snapshot: string;
  role: 'ketua_panitia' | 'panitia' | 'viewer';
}

interface SimmsUserResult {
  userId: string;
  fullName: string;
  email: string;
  primaryRole: string;
}

function toDatetimeLocal(iso: string): string {
  try {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '';
  }
}

const STEPS: EvotingElectionStatus[] = ['draft', 'upcoming', 'active', 'ended'];

export default function PortalEvotingElectionsPage() {
  const [elections, setElections] = useState<ElectionRow[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [canSuperManage, setCanSuperManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [message, setMessage] = useState('');

  // Modal Form Pemilihan
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ElectionRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: '',
    description: '',
    startDate: '',
    endDate: '',
    status: 'draft' as EvotingElectionStatus,
    isActive: true,
    showResultPublic: false,
    candidateMode: 'pair' as EvotingCandidateMode,
    useClassPoints: false,
  });

  // Modal Bobot Poin per Kelas
  const [pointsTarget, setPointsTarget] = useState<ElectionRow | null>(null);
  const [pointsMap, setPointsMap] = useState<Record<string, number>>({});
  const [newClassKey, setNewClassKey] = useState('');
  const [newClassVal, setNewClassVal] = useState('1');
  const [savingPoints, setSavingPoints] = useState(false);

  // Modal Panitia per Pemilihan
  const [committeeTarget, setCommitteeTarget] = useState<ElectionRow | null>(null);
  const [assignments, setAssignments] = useState<CommitteeAssignment[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userResults, setUserResults] = useState<SimmsUserResult[]>([]);
  const [assignRole, setAssignRole] = useState<'ketua_panitia' | 'panitia' | 'viewer'>('panitia');

  // Modal Force Delete Superadmin
  const [forceDeleteTarget, setForceDeleteTarget] = useState<ElectionRow | null>(null);
  const [forceDeleteConfirm, setForceDeleteConfirm] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/evoting/admin/elections', { cache: 'no-store' });
      const d = await res.json();
      if (res.ok) {
        setElections(d.elections || []);
        setCanCreate(Boolean(d.canCreate));
        setCanSuperManage(Boolean(d.canSuperManage));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  function openCreate() {
    setEditing(null);
    const now = new Date();
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    setForm({
      title: '',
      description: '',
      startDate: toDatetimeLocal(now.toISOString()),
      endDate: toDatetimeLocal(tomorrow.toISOString()),
      status: 'draft',
      isActive: true,
      showResultPublic: false,
      candidateMode: 'pair',
      useClassPoints: false,
    });
    setModalOpen(true);
  }

  function openEdit(el: ElectionRow) {
    setEditing(el);
    setForm({
      title: el.title,
      description: el.description || '',
      startDate: toDatetimeLocal(el.start_date),
      endDate: toDatetimeLocal(el.end_date),
      status: el.status,
      isActive: el.is_active,
      showResultPublic: el.show_result_public,
      candidateMode: el.candidate_mode,
      useClassPoints: el.use_class_points,
    });
    setModalOpen(true);
  }

  async function handleSaveElection(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage('');
    try {
      const url = editing
        ? `/api/evoting/admin/elections/${editing.id}`
        : '/api/evoting/admin/elections';
      const res = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: form.title,
          description: form.description,
          startDate: new Date(form.startDate).toISOString(),
          endDate: new Date(form.endDate).toISOString(),
          status: form.status,
          isActive: form.isActive,
          showResultPublic: form.showResultPublic,
          candidateMode: form.candidateMode,
          useClassPoints: form.useClassPoints,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        setMessage(d.error || 'Gagal menyimpan pemilihan.');
        return;
      }
      setModalOpen(false);
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function handleQuickStatus(el: ElectionRow, status: EvotingElectionStatus) {
    if (el.status === status) return;
    if (status === 'ended' && !window.confirm(`Akhiri pemilihan "${el.title}" sekarang?`)) return;
    await fetch(`/api/evoting/admin/elections/${el.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    await load();
  }

  async function handleDelete(el: ElectionRow) {
    if (el.voteCount > 0) {
      if (!canSuperManage) {
        alert('Pemilihan yang sudah memiliki suara tidak dapat dihapus.');
        return;
      }
      setForceDeleteTarget(el);
      setForceDeleteConfirm('');
      return;
    }
    if (!window.confirm(`Hapus pemilihan "${el.title}"?`)) return;
    const res = await fetch(`/api/evoting/admin/elections/${el.id}`, { method: 'DELETE' });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      alert(d.error || 'Gagal menghapus pemilihan.');
      return;
    }
    await load();
  }

  async function handleForceDelete() {
    if (!forceDeleteTarget) return;
    const res = await fetch(`/api/evoting/admin/elections/${forceDeleteTarget.id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        forceDelete: true,
        confirmTitle: forceDeleteConfirm,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(d.error || 'Force delete gagal.');
      return;
    }
    setForceDeleteTarget(null);
    await load();
  }

  async function openPointsModal(el: ElectionRow) {
    setPointsTarget(el);
    setPointsMap({ ...(el.class_points || {}) });
    // Muat kelas unik yang sudah ada di pemilihan ini
    const res = await fetch(`/api/evoting/admin/voters?electionId=${el.id}&pageSize=10`, {
      cache: 'no-store',
    });
    if (res.ok) {
      const d = await res.json();
      const merged: Record<string, number> = { ...(el.class_points || {}) };
      for (const cls of d.classes || []) {
        if (!(cls in merged)) merged[cls] = 1;
      }
      setPointsMap(merged);
    }
  }

  async function handleSavePoints() {
    if (!pointsTarget) return;
    setSavingPoints(true);
    try {
      await fetch(`/api/evoting/admin/elections/${pointsTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          useClassPoints: true,
          classPoints: pointsMap,
        }),
      });
      setPointsTarget(null);
      await load();
    } finally {
      setSavingPoints(false);
    }
  }

  async function openCommitteeModal(el: ElectionRow) {
    setCommitteeTarget(el);
    setUserSearch('');
    setUserResults([]);
    const res = await fetch(`/api/evoting/admin/elections/${el.id}/committee`, { cache: 'no-store' });
    const d = await res.json();
    setAssignments(d.assignments || []);
  }

  async function searchSimmsUsers() {
    if (!committeeTarget || !userSearch.trim()) return;
    const res = await fetch(
      `/api/evoting/admin/elections/${committeeTarget.id}/committee?searchUser=${encodeURIComponent(userSearch.trim())}`
    );
    const d = await res.json();
    setUserResults(d.users || []);
  }

  async function assignCommitteeUser(userId: string) {
    if (!committeeTarget) return;
    const res = await fetch(`/api/evoting/admin/elections/${committeeTarget.id}/committee`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, role: assignRole }),
    });
    if (res.ok) {
      await openCommitteeModal(committeeTarget);
    }
  }

  async function removeCommittee(assignmentId: string) {
    if (!committeeTarget) return;
    await fetch(
      `/api/evoting/admin/elections/${committeeTarget.id}/committee?assignmentId=${encodeURIComponent(assignmentId)}`,
      { method: 'DELETE' }
    );
    await openCommitteeModal(committeeTarget);
  }

  const visible = elections.filter((e) => filterStatus === 'all' || e.status === filterStatus);

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl w-full overflow-x-hidden mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <CalendarRange className="w-6 h-6 text-blue-600" />
            Manajemen Pemilihan
          </h1>
          <p className="text-sm text-slate-500">
            Kelola jadwal pemilihan, mode kandidat, bobot poin per kelas/unit, dan penugasan panitia.
          </p>
        </div>
        {canCreate && (
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 text-sm font-semibold"
          >
            <Plus className="w-4 h-4" />
            Buat Pemilihan Baru
          </button>
        )}
      </div>

      {/* Filter Chip */}
      <div className="flex flex-wrap gap-2">
        {['all', 'active', 'upcoming', 'draft', 'ended'].map((st) => (
          <button
            key={st}
            onClick={() => setFilterStatus(st)}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition ${
              filterStatus === st
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
            }`}
          >
            {st === 'all' ? 'Semua' : st.toUpperCase()}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : visible.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-sm">
          Belum ada jadwal pemilihan untuk filter ini.
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((el) => (
            <div key={el.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900">{el.title}</h2>
                    <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700">
                      {el.candidate_mode === 'pair' ? 'Mode Pasangan' : 'Mode Tunggal'}
                    </span>
                    {el.use_class_points && (
                      <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-violet-50 text-violet-700">
                        Bobot Poin Aktif
                      </span>
                    )}
                    {el.show_result_public && (
                      <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                        Hasil Publik
                      </span>
                    )}
                  </div>
                  {el.description && <p className="text-sm text-slate-500 mt-1">{el.description}</p>}
                  <p className="text-xs text-slate-500 mt-2">
                    Jadwal: {new Date(el.start_date).toLocaleString('id-ID')} —{' '}
                    {new Date(el.end_date).toLocaleString('id-ID')} · Kandidat: <b>{el.candidateCount}</b> ·
                    Pemilih: <b>{el.voterCount}</b> · Suara: <b>{el.voteCount}</b>
                  </p>
                </div>

                {el.canManage && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => openCommitteeModal(el)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      <Users className="w-3.5 h-3.5 text-blue-600" />
                      Panitia
                    </button>
                    <button
                      onClick={() => openPointsModal(el)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      <Scale className="w-3.5 h-3.5 text-violet-600" />
                      Bobot Poin
                    </button>
                    <button
                      onClick={() => openEdit(el)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      onClick={() => handleDelete(el)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 hover:bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Hapus
                    </button>
                  </div>
                )}
              </div>

              {/* Workflow Stepper 4 Tahap */}
              {el.canManage && (
                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-500 mr-1">Tahap:</span>
                  {STEPS.map((st, idx) => (
                    <button
                      key={st}
                      onClick={() => handleQuickStatus(el, st)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold uppercase transition ${
                        el.status === st
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      {idx + 1}. {st}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Modal Tambah / Edit Pemilihan */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editing ? 'Edit Pemilihan' : 'Buat Pemilihan Baru'}
              </h3>
              <button onClick={() => setModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            {message && <p className="text-xs text-red-600 font-semibold">{message}</p>}
            <form onSubmit={handleSaveElection} className="space-y-4 text-sm">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Judul Pemilihan</label>
                <input
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Deskripsi</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mulai</label>
                  <input
                    type="datetime-local"
                    required
                    value={form.startDate}
                    onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Selesai</label>
                  <input
                    type="datetime-local"
                    required
                    value={form.endDate}
                    onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mode Kandidat</label>
                  <select
                    value={form.candidateMode}
                    onChange={(e) =>
                      setForm({ ...form, candidateMode: e.target.value as EvotingCandidateMode })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="pair">Pasangan (Ketua & Wakil)</option>
                    <option value="single">Tunggal (1 Calon per No. Urut)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status Awal</label>
                  <select
                    value={form.status}
                    onChange={(e) =>
                      setForm({ ...form, status: e.target.value as EvotingElectionStatus })
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  >
                    <option value="draft">Draft</option>
                    <option value="upcoming">Upcoming</option>
                    <option value="active">Active</option>
                    <option value="ended">Ended</option>
                  </select>
                </div>
              </div>
              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  />
                  Jadwal Aktif (diizinkan tampil & auto-activate)
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.showResultPublic}
                    onChange={(e) => setForm({ ...form, showResultPublic: e.target.checked })}
                  />
                  Publikasikan Hasil Pemilihan ini (bersama toggle global ALLOW_PUBLIC_RESULT)
                </label>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={form.useClassPoints}
                    onChange={(e) => setForm({ ...form, useClassPoints: e.target.checked })}
                  />
                  Aktifkan Sistem Bobot Poin per Kelas / Unit
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Pemilihan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Bobot Poin per Kelas */}
      {pointsTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Bobot Poin — {pointsTarget.title}</h3>
              <button onClick={() => setPointsTarget(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-3 text-sm">
              <div className="flex gap-2">
                <input
                  placeholder="Nama Kelas/Unit (mis. GTK, X-A)"
                  value={newClassKey}
                  onChange={(e) => setNewClassKey(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
                <input
                  type="number"
                  min={1}
                  max={9999}
                  value={newClassVal}
                  onChange={(e) => setNewClassVal(e.target.value)}
                  className="w-20 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const k = newClassKey.trim();
                    const v = Math.max(1, Math.min(9999, Number(newClassVal) || 1));
                    if (!k) return;
                    setPointsMap((p) => ({ ...p, [k]: v }));
                    setNewClassKey('');
                    setNewClassVal('1');
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold"
                >
                  Tambah
                </button>
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                {Object.entries(pointsMap).length === 0 ? (
                  <p className="p-4 text-xs text-slate-500 text-center">
                    Belum ada kelas/unit. Tambahkan pemilih terlebih dahulu atau input manual di atas.
                  </p>
                ) : (
                  Object.entries(pointsMap).map(([cls, val]) => (
                    <div key={cls} className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-800">{cls}</span>
                      <input
                        type="number"
                        min={1}
                        max={9999}
                        value={val}
                        onChange={(e) =>
                          setPointsMap((p) => ({
                            ...p,
                            [cls]: Math.max(1, Math.min(9999, Number(e.target.value) || 1)),
                          }))
                        }
                        className="w-24 rounded-lg border border-slate-300 px-2.5 py-1 text-right text-xs font-bold"
                      />
                    </div>
                  ))
                )}
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button
                onClick={() => setPointsTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
              >
                Tutup
              </button>
              <button
                onClick={handleSavePoints}
                disabled={savingPoints}
                className="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold"
              >
                {savingPoints ? 'Menyimpan...' : 'Simpan & Aktifkan Bobot Poin'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Manajemen Panitia Per Pemilihan */}
      {committeeTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Panitia — {committeeTarget.title}</h3>
              <button onClick={() => setCommitteeTarget(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto space-y-4 text-sm">
              <div className="flex flex-wrap gap-2">
                <input
                  placeholder="Cari nama/email akun SIMMS (GTK atau Siswa OSIM)..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && searchSimmsUsers()}
                  className="w-full sm:flex-1 sm:min-w-[200px] min-w-0 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
                <select
                  value={assignRole}
                  onChange={(e) =>
                    setAssignRole(e.target.value as 'ketua_panitia' | 'panitia' | 'viewer')
                  }
                  className="rounded-xl border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
                >
                  <option value="ketua_panitia">Ketua Panitia</option>
                  <option value="panitia">Panitia (PIN Gate)</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button
                  type="button"
                  onClick={searchSimmsUsers}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-semibold"
                >
                  <Search className="w-3.5 h-3.5" />
                  Cari
                </button>
              </div>

              {userResults.length > 0 && (
                <div className="border border-blue-200 bg-blue-50/40 rounded-xl divide-y divide-blue-100">
                  {userResults.map((u) => (
                    <div key={u.userId} className="px-3.5 py-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900 text-xs">{u.fullName}</p>
                        <p className="text-[11px] text-slate-500">
                          {u.email} · Role SIMMS: {u.primaryRole}
                        </p>
                      </div>
                      <button
                        onClick={() => assignCommitteeUser(u.userId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Tugaskan
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <p className="text-xs font-bold uppercase text-slate-500 mb-2">
                  Panitia Ditugaskan ({assignments.length})
                </p>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {assignments.length === 0 ? (
                    <p className="p-4 text-xs text-slate-500 text-center">Belum ada panitia khusus ditugaskan.</p>
                  ) : (
                    assignments.map((a) => (
                      <div key={a.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900 text-xs">{a.user_name_snapshot}</p>
                          <p className="text-[11px] text-slate-500">
                            Peran eVoting: <b className="text-blue-700">{a.role}</b> · Akun: {a.user_role_snapshot}
                          </p>
                        </div>
                        <button
                          onClick={() => removeCommittee(a.id)}
                          className="text-xs font-semibold text-red-600 hover:underline"
                        >
                          Cabut
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Force Delete Superadmin */}
      {forceDeleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center gap-2 text-red-600 font-bold">
              <AlertTriangle className="w-5 h-5" />
              Force Delete Pemilihan (Superadmin)
            </div>
            <p className="text-sm text-slate-600">
              Pemilihan ini sudah memiliki <b>{forceDeleteTarget.voteCount}</b> suara. Ketik ulang judul persisnya untuk menghapus permanen:
            </p>
            <p className="text-xs font-mono bg-slate-100 p-2 rounded-lg text-slate-800">
              {forceDeleteTarget.title}
            </p>
            <input
              value={forceDeleteConfirm}
              onChange={(e) => setForceDeleteConfirm(e.target.value)}
              placeholder="Ketik judul pemilihan di sini..."
              className="w-full rounded-xl border border-red-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setForceDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                onClick={handleForceDelete}
                disabled={forceDeleteConfirm.trim() !== forceDeleteTarget.title.trim()}
                className="px-4 py-2 rounded-xl bg-red-600 disabled:bg-slate-300 text-white text-xs font-bold"
              >
                Hapus Permanen
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
