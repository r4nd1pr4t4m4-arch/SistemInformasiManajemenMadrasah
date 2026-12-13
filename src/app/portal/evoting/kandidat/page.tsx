'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Box,
  Edit3,
  Loader2,
  Plus,
  Trash2,
  Upload,
  User,
  Users,
  X,
} from 'lucide-react';

interface ElectionOption {
  id: string;
  title: string;
  candidate_mode: 'pair' | 'single';
  canManage: boolean;
}

interface CandidateRow {
  id: string;
  election_id: string;
  order_number: number;
  is_empty_box: boolean;
  name: string;
  photo_url: string;
  photo_r2_key: string;
  class_name: string;
  pair_name: string;
  pair_photo_url: string;
  pair_photo_r2_key: string;
  pair_class_name: string;
  vision: string;
  mission: string;
  programs: string;
  additional_info: string;
  is_active: boolean;
}

export default function PortalEvotingCandidatesPage() {
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [selectedElectionId, setSelectedElectionId] = useState('');
  const [candidates, setCandidates] = useState<CandidateRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CandidateRow | null>(null);
  const [uploadingField, setUploadingField] = useState<'main' | 'pair' | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [form, setForm] = useState({
    orderNumber: '',
    isEmptyBox: false,
    name: '',
    className: '',
    photoUrl: '',
    photoR2Key: '',
    pairName: '',
    pairClassName: '',
    pairPhotoUrl: '',
    pairPhotoR2Key: '',
    vision: '',
    mission: '',
    programs: '',
    additionalInfo: '',
    isActive: true,
  });

  useEffect(() => {
    fetch('/api/evoting/admin/elections', { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        const list = (d.elections || []) as ElectionOption[];
        setElections(list);
        if (list[0]?.id) setSelectedElectionId(list[0].id);
        else setLoading(false);
      });
  }, []);

  const loadCandidates = useCallback(async () => {
    if (!selectedElectionId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/evoting/admin/candidates?electionId=${selectedElectionId}`, {
        cache: 'no-store',
      });
      const d = await res.json();
      if (res.ok) {
        setCandidates(d.candidates || []);
        setCanManage(Boolean(d.canManage));
      }
    } finally {
      setLoading(false);
    }
  }, [selectedElectionId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadCandidates();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadCandidates]);

  const currentElection = elections.find((e) => e.id === selectedElectionId);
  const isPairMode = currentElection?.candidate_mode !== 'single';

  function openCreate() {
    setEditing(null);
    setErrorMsg('');
    setForm({
      orderNumber: '',
      isEmptyBox: false,
      name: '',
      className: '',
      photoUrl: '',
      photoR2Key: '',
      pairName: '',
      pairClassName: '',
      pairPhotoUrl: '',
      pairPhotoR2Key: '',
      vision: '',
      mission: '',
      programs: '',
      additionalInfo: '',
      isActive: true,
    });
    setModalOpen(true);
  }

  function openEdit(c: CandidateRow) {
    setEditing(c);
    setErrorMsg('');
    setForm({
      orderNumber: String(c.order_number),
      isEmptyBox: Boolean(c.is_empty_box),
      name: c.name,
      className: c.class_name || '',
      photoUrl: c.photo_url || '',
      photoR2Key: c.photo_r2_key || '',
      pairName: c.pair_name || '',
      pairClassName: c.pair_class_name || '',
      pairPhotoUrl: c.pair_photo_url || '',
      pairPhotoR2Key: c.pair_photo_r2_key || '',
      vision: c.vision || '',
      mission: c.mission || '',
      programs: c.programs || '',
      additionalInfo: c.additional_info || '',
      isActive: c.is_active,
    });
    setModalOpen(true);
  }

  async function handleUploadPhoto(target: 'main' | 'pair', file: File | undefined) {
    if (!file || !selectedElectionId) return;
    setUploadingField(target);
    setErrorMsg('');
    try {
      const fd = new FormData();
      fd.append('electionId', selectedElectionId);
      fd.append('file', file);
      const res = await fetch('/api/evoting/admin/candidates/upload-photo', {
        method: 'POST',
        body: fd,
      });
      const d = await res.json();
      if (!res.ok) {
        setErrorMsg(d.error || 'Upload foto gagal.');
        return;
      }
      if (target === 'main') {
        setForm((f) => ({ ...f, photoUrl: d.photoUrl, photoR2Key: d.photoR2Key }));
      } else {
        setForm((f) => ({ ...f, pairPhotoUrl: d.photoUrl, pairPhotoR2Key: d.photoR2Key }));
      }
    } finally {
      setUploadingField(null);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (uploadingField) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const payload = {
        electionId: selectedElectionId,
        orderNumber: form.orderNumber ? Number(form.orderNumber) : undefined,
        isEmptyBox: form.isEmptyBox,
        name: form.name,
        className: form.className,
        photoUrl: form.photoUrl,
        photoR2Key: form.photoR2Key,
        pairName: isPairMode ? form.pairName : '',
        pairClassName: isPairMode ? form.pairClassName : '',
        pairPhotoUrl: isPairMode ? form.pairPhotoUrl : '',
        pairPhotoR2Key: isPairMode ? form.pairPhotoR2Key : '',
        vision: form.vision,
        mission: form.mission,
        programs: form.programs,
        additionalInfo: form.additionalInfo,
        isActive: form.isActive,
      };
      const url = editing
        ? `/api/evoting/admin/candidates/${editing.id}`
        : '/api/evoting/admin/candidates';
      const res = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json();
      if (!res.ok) {
        setErrorMsg(d.error || 'Gagal menyimpan kandidat.');
        return;
      }
      setModalOpen(false);
      await loadCandidates();
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(c: CandidateRow) {
    if (!window.confirm(`Hapus kandidat "${c.name}"?`)) return;
    const res = await fetch(`/api/evoting/admin/candidates/${c.id}`, { method: 'DELETE' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert(d.error || 'Gagal menghapus kandidat.');
      return;
    }
    await loadCandidates();
  }

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl w-full overflow-x-hidden mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-6 h-6 text-blue-600" />
            Manajemen Kandidat
          </h1>
          <p className="text-sm text-slate-500">
            Kelola paslon, calon tunggal, atau opsi Kotak Kosong beserta foto R2 & visi misi.
          </p>
        </div>
        {canManage && selectedElectionId && (
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 text-sm font-semibold"
          >
            <Plus className="w-4 h-4" />
            Tambah Kandidat
          </button>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-3">
        <label className="text-xs font-bold text-slate-600 uppercase">Pilih Pemilihan:</label>
        <select
          value={selectedElectionId}
          onChange={(e) => setSelectedElectionId(e.target.value)}
          className="w-full sm:flex-1 sm:min-w-[240px] min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium"
        >
          {elections.map((el) => (
            <option key={el.id} value={el.id}>
              {el.title} ({el.candidate_mode === 'pair' ? 'Pasangan' : 'Tunggal'})
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        </div>
      ) : candidates.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-sm">
          Belum ada kandidat pada pemilihan ini.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {candidates.map((c) => (
            <div key={c.id} className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs flex flex-col">
              <div className="relative bg-slate-100">
                <span className="absolute top-3 left-3 z-10 bg-blue-600 text-white text-xs font-bold px-3 py-1 rounded-full">
                  No. {c.order_number}
                </span>
                {c.is_empty_box ? (
                  <div className="h-44 flex flex-col items-center justify-center text-slate-500">
                    <Box className="w-12 h-12" />
                    <span className="text-xs font-bold uppercase mt-1">Kotak Kosong</span>
                  </div>
                ) : isPairMode && c.pair_name ? (
                  <div className="grid grid-cols-2 gap-0.5 bg-slate-200 h-44">
                    {c.photo_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.photo_url} alt={c.name} className="w-full h-full object-cover" />
                    ) : (
                      <div className="bg-slate-100 flex items-center justify-center text-slate-400">
                        <User className="w-10 h-10" />
                      </div>
                    )}
                    {c.pair_photo_url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.pair_photo_url} alt={c.pair_name} className="w-full h-full object-cover" />
                    ) : (
                      <div className="bg-slate-100 flex items-center justify-center text-slate-400">
                        <User className="w-10 h-10" />
                      </div>
                    )}
                  </div>
                ) : c.photo_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.photo_url} alt={c.name} className="w-full h-44 object-cover" />
                ) : (
                  <div className="h-44 flex items-center justify-center text-slate-400">
                    <User className="w-12 h-12" />
                  </div>
                )}
              </div>

              <div className="p-4 flex-1 flex flex-col">
                <h3 className="font-bold text-slate-900">
                  {c.name}
                  {isPairMode && c.pair_name ? ` & ${c.pair_name}` : ''}
                </h3>
                {!c.is_empty_box && c.class_name && (
                  <p className="text-xs text-slate-500 mt-0.5">
                    {c.class_name}
                    {isPairMode && c.pair_class_name ? ` / ${c.pair_class_name}` : ''}
                  </p>
                )}
                {c.vision && <p className="text-xs text-slate-600 mt-2 line-clamp-2">{c.vision}</p>}
                <div className="mt-auto pt-4 flex items-center justify-end gap-2">
                  {canManage ? (
                    <>
                      <button
                        onClick={() => openEdit(c)}
                        className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        onClick={() => handleDelete(c)}
                        className="inline-flex items-center gap-1 text-xs font-semibold px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Hapus
                      </button>
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">Hanya lihat</span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal Tambah / Edit Kandidat */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editing ? 'Edit Kandidat' : 'Tambah Kandidat'}
              </h3>
              <button onClick={() => setModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            {errorMsg && <p className="text-xs text-red-600 font-semibold">{errorMsg}</p>}
            <form onSubmit={handleSave} className="space-y-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={form.isEmptyBox}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        isEmptyBox: e.target.checked,
                        name: e.target.checked && !form.name ? 'Kotak Kosong' : form.name,
                      })
                    }
                  />
                  Tandai sebagai Kotak Kosong (tanpa foto orang / kelas)
                </label>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-slate-600">No. Urut:</label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    placeholder="Auto"
                    value={form.orderNumber}
                    onChange={(e) => setForm({ ...form, orderNumber: e.target.value })}
                    className="w-20 rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {form.isEmptyBox ? 'Label Kotak Kosong' : isPairMode ? 'Nama Calon Ketua' : 'Nama Calon'}
                  </label>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2"
                  />
                </div>
                {!form.isEmptyBox && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Kelas / Unit</label>
                    <input
                      value={form.className}
                      onChange={(e) => setForm({ ...form, className: e.target.value })}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                )}
              </div>

              {!form.isEmptyBox && (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Foto Calon Utama (R2)</label>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-semibold cursor-pointer">
                      <Upload className="w-3.5 h-3.5" />
                      {uploadingField === 'main' ? 'Mengunggah...' : 'Pilih Foto'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="hidden"
                        onChange={(e) => handleUploadPhoto('main', e.target.files?.[0])}
                      />
                    </label>
                    {form.photoUrl && (
                      <span className="text-xs text-emerald-700 truncate max-w-xs">Foto siap tersimpan</span>
                    )}
                  </div>
                </div>
              )}

              {!form.isEmptyBox && isPairMode && (
                <div className="border-t border-slate-100 pt-3 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Nama Calon Wakil</label>
                      <input
                        value={form.pairName}
                        onChange={(e) => setForm({ ...form, pairName: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Kelas / Unit Wakil</label>
                      <input
                        value={form.pairClassName}
                        onChange={(e) => setForm({ ...form, pairClassName: e.target.value })}
                        className="w-full rounded-xl border border-slate-300 px-3 py-2"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Foto Calon Wakil (R2)</label>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-semibold cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingField === 'pair' ? 'Mengunggah...' : 'Pilih Foto Wakil'}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => handleUploadPhoto('pair', e.target.files?.[0])}
                        />
                      </label>
                      {form.pairPhotoUrl && (
                        <span className="text-xs text-emerald-700">Foto wakil siap tersimpan</span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Visi</label>
                <textarea
                  rows={2}
                  value={form.vision}
                  onChange={(e) => setForm({ ...form, vision: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Misi</label>
                <textarea
                  rows={3}
                  value={form.mission}
                  onChange={(e) => setForm({ ...form, mission: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Program Kerja</label>
                <textarea
                  rows={2}
                  value={form.programs}
                  onChange={(e) => setForm({ ...form, programs: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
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
                  disabled={saving || Boolean(uploadingField)}
                  className="px-5 py-2 rounded-xl bg-blue-600 disabled:bg-slate-300 text-white text-xs font-bold"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Kandidat'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
