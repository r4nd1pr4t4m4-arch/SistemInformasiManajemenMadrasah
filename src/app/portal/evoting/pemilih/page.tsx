'use client';

import { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Database,
  Download,
  FileSpreadsheet,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';

interface ElectionOption {
  id: string;
  title: string;
  status: string;
  canManage: boolean;
}

interface VoterItem {
  id: string;
  identifier: string;
  identifierType: 'nisn' | 'nip_nuptk' | 'custom';
  name: string;
  className: string;
  birthPlace: string;
  birthDate: string;
  pin?: string;
  hasVoted: boolean;
  votedAt: string | null;
  isActive: boolean;
}

interface SimmsMeta {
  activeYear: { id: string; name: string; semester: string } | null;
  classrooms: Array<{ id: string; name: string; grade_level: string }>;
  gtkCount: number;
}

export default function PortalEvotingVotersPage() {
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [selectedElectionId, setSelectedElectionId] = useState('');

  const [loading, setLoading] = useState(true);
  const [requiresPinGate, setRequiresPinGate] = useState(false);
  const [gatePinInput, setGatePinInput] = useState('');
  const [gateError, setGateError] = useState('');
  const [gateExpiresAt, setGateExpiresAt] = useState<number | null>(null);
  const [gateSecsLeft, setGateSecsLeft] = useState(0);

  const [voters, setVoters] = useState<VoterItem[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [duplicateIds, setDuplicateIds] = useState<string[]>([]);
  const [stats, setStats] = useState({ totalVoters: 0, votedCount: 0, notVotedCount: 0, participationRate: 0 });
  const [pagination, setPagination] = useState({ page: 1, pageSize: 25, totalItems: 0, totalPages: 1 });
  const [perms, setPerms] = useState({ canManage: false, canSuperManage: false, canSeePin: false, effectiveRole: '' });

  // Filters
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'voted' | 'not_voted'>('all');
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editingVoter, setEditingVoter] = useState<VoterItem | null>(null);
  const [voterForm, setVoterForm] = useState({
    identifier: '',
    identifierType: 'nisn' as 'nisn' | 'nip_nuptk' | 'custom',
    name: '',
    className: '',
    birthPlace: '',
    birthDate: '',
    pin: '',
    isActive: true,
  });

  // Import SIMMS modal
  const [simmsModalOpen, setSimmsModalOpen] = useState(false);
  const [simmsMeta, setSimmsMeta] = useState<SimmsMeta | null>(null);
  const [simmsSource, setSimmsSource] = useState<'students' | 'gtk'>('students');
  const [simmsClassIds, setSimmsClassIds] = useState<string[]>([]);
  const [gtkLabelMode, setGtkLabelMode] = useState<'combined' | 'by_staff_type'>('combined');
  const [updateExistingInfo, setUpdateExistingInfo] = useState(false);
  const [importingSimms, setImportingSimms] = useState(false);

  // Import Excel modal
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [excelRows, setExcelRows] = useState<Array<Record<string, string>>>([]);
  const [importingExcel, setImportingExcel] = useState(false);

  // Assign modal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignLookupId, setAssignLookupId] = useState('');
  const [assignData, setAssignData] = useState<{
    voter: { identifier: string; name: string; className: string; sourceElectionId: string };
    elections: Array<{ id: string; title: string; status: string; alreadyAssigned: boolean }>;
  } | null>(null);
  const [assignTargets, setAssignTargets] = useState<string[]>([]);

  // Feedback
  const [toast, setToast] = useState('');

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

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

  const loadVoters = useCallback(async () => {
    if (!selectedElectionId) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        electionId: selectedElectionId,
        page: String(page),
        pageSize: '25',
        status: statusFilter,
      });
      if (debouncedSearch) params.set('search', debouncedSearch);
      if (selectedClasses.length > 0) params.set('classes', selectedClasses.join(','));

      const res = await fetch(`/api/evoting/admin/voters?${params.toString()}`, {
        cache: 'no-store',
      });
      const d = await res.json();
      if (res.status === 423 && d.requiresPinGate) {
        setRequiresPinGate(true);
        setGateExpiresAt(null);
        return;
      }
      if (!res.ok) {
        setToast(d.error || 'Gagal memuat pemilih.');
        return;
      }
      setRequiresPinGate(false);
      setVoters(d.voters || []);
      setClasses(d.classes || []);
      setDuplicateIds(d.duplicateIdentifiers || []);
      setStats(d.stats || { totalVoters: 0, votedCount: 0, notVotedCount: 0, participationRate: 0 });
      setPagination(d.pagination || { page: 1, pageSize: 25, totalItems: 0, totalPages: 1 });
      setPerms(d.permissions || { canManage: false, canSuperManage: false, canSeePin: false, effectiveRole: '' });
      setGateExpiresAt(d.permissions?.gateExpiresAt || null);
      setSelectedIds(new Set());
    } finally {
      setLoading(false);
    }
  }, [selectedElectionId, page, statusFilter, debouncedSearch, selectedClasses]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadVoters();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadVoters]);

  // Countdown akses Panitia 2 menit
  useEffect(() => {
    if (!gateExpiresAt) return;
    const t = setInterval(() => {
      const rem = Math.max(0, Math.floor((gateExpiresAt - Date.now()) / 1000));
      setGateSecsLeft(rem);
      if (rem === 0) {
        clearInterval(t);
        setRequiresPinGate(true);
        setGateExpiresAt(null);
      }
    }, 1000);
    return () => clearInterval(t);
  }, [gateExpiresAt]);

  async function handleVerifyGatePin(e: React.FormEvent) {
    e.preventDefault();
    setGateError('');
    const res = await fetch(`/api/evoting/admin/elections/${selectedElectionId}/access-pin/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: gatePinInput }),
    });
    const d = await res.json();
    if (!res.ok) {
      setGateError(d.error || 'PIN akses tidak valid.');
      return;
    }
    setGatePinInput('');
    setRequiresPinGate(false);
    setGateExpiresAt(d.expiresAt);
    await loadVoters();
  }

  async function handleSaveVoter(e: React.FormEvent) {
    e.preventDefault();
    const url = editingVoter
      ? `/api/evoting/admin/voters/${editingVoter.id}`
      : '/api/evoting/admin/voters';
    const res = await fetch(url, {
      method: editingVoter ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        electionId: selectedElectionId,
        identifier: voterForm.identifier,
        identifierType: voterForm.identifierType,
        name: voterForm.name,
        className: voterForm.className,
        birthPlace: voterForm.birthPlace,
        birthDate: voterForm.birthDate || null,
        pin: voterForm.pin || undefined,
        isActive: voterForm.isActive,
      }),
    });
    const d = await res.json();
    if (!res.ok) {
      alert(d.error || 'Gagal menyimpan pemilih.');
      return;
    }
    setAddModalOpen(false);
    setToast(editingVoter ? 'Data pemilih diperbarui.' : 'Pemilih baru ditambahkan.');
    await loadVoters();
  }

  async function handleBatchDelete() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    if (!window.confirm(`Hapus ${ids.length} pemilih terpilih? (Pemilih yang sudah memilih akan otomatis dilewati)`)) {
      return;
    }
    const res = await fetch('/api/evoting/admin/voters/batch-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ electionId: selectedElectionId, voterIds: ids }),
    });
    const d = await res.json();
    if (res.ok) {
      setToast(`Hapus batch selesai: ${d.deletedCount} dihapus, ${d.skippedVotedCount} dilewati (sudah memilih).`);
      await loadVoters();
    }
  }

  async function openSimmsImport() {
    setSimmsModalOpen(true);
    const res = await fetch(`/api/evoting/admin/voters/import-simms?electionId=${selectedElectionId}`);
    if (res.ok) {
      setSimmsMeta(await res.json());
    }
  }

  async function handleRunSimmsImport() {
    setImportingSimms(true);
    try {
      const res = await fetch('/api/evoting/admin/voters/import-simms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          electionId: selectedElectionId,
          source: simmsSource,
          classroomIds: simmsSource === 'students' && simmsClassIds.length > 0 ? simmsClassIds : undefined,
          gtkLabelMode,
          updateExistingInfo,
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        alert(d.error || 'Impor dari SIMMS gagal.');
        return;
      }
      setSimmsModalOpen(false);
      setToast(
        `Impor SIMMS selesai: ${d.insertedCount} ditambahkan, ${d.updatedExisting} diperbarui, ${d.skippedExisting} dilewati.`
      );
      await loadVoters();
    } finally {
      setImportingSimms(false);
    }
  }

  function handleParseExcelFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const wb = XLSX.read(ev.target?.result, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
      const mapped = json.slice(0, 500).map((r) => ({
        identifier: String(r.identifier || r.nisn || r.NISN || r.id || '').trim(),
        name: String(r.name || r.nama || r.Nama || '').trim(),
        className: String(r.className || r.kelas || r.Kelas || 'Umum').trim(),
        birthPlace: String(r.birthPlace || r.tempat_lahir || '').trim(),
        birthDate: String(r.birthDate || r.tanggal_lahir || '').trim(),
        pin: String(r.pin || r.PIN || '').trim(),
        identifierType: String(r.identifierType || 'nisn').trim(),
      }));
      setExcelRows(mapped.filter((m) => m.identifier && m.name));
    };
    reader.readAsArrayBuffer(file);
  }

  async function handleRunExcelImport() {
    if (excelRows.length === 0) return;
    setImportingExcel(true);
    try {
      const res = await fetch('/api/evoting/admin/voters/import-excel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          electionId: selectedElectionId,
          skipDuplicates: true,
          rows: excelRows.map((r) => ({
            ...r,
            identifierType:
              r.identifierType === 'nip_nuptk' || r.identifierType === 'custom'
                ? r.identifierType
                : 'nisn',
          })),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        alert(d.error || 'Import Excel gagal.');
        return;
      }
      setExcelModalOpen(false);
      setExcelRows([]);
      setToast(`Import Excel selesai: ${d.inserted} ditambahkan, ${d.skipped} dilewati, ${d.failed} gagal.`);
      await loadVoters();
    } finally {
      setImportingExcel(false);
    }
  }

  async function handleSyncPins() {
    if (!window.confirm('Sinkronkan PIN dari pemilihan ini ke jadwal pemilihan lain dalam wewenang Anda?')) return;
    const res = await fetch('/api/evoting/admin/voters/sync-pins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceElectionId: selectedElectionId }),
    });
    const d = await res.json();
    if (res.ok) {
      setToast(`Sinkronisasi PIN selesai: ${d.updatedEntries} entri diperbarui pada ${d.targetElectionsCount} jadwal.`);
    } else {
      alert(d.error || 'Gagal menyinkronkan PIN.');
    }
  }

  async function handleDownloadCardsPdf(mode: 'cards' | 'pin_list') {
    const res = await fetch('/api/evoting/admin/voters/cards-pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        electionId: selectedElectionId,
        mode,
        classes: selectedClasses,
      }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      alert(d.error || 'Gagal membuat PDF pemilih.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = mode === 'cards' ? 'kartu-pemilih-evoting.pdf' : 'daftar-pin-pemilih-evoting.pdf';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleResetPin(v: VoterItem) {
    if (!window.confirm(`Reset PIN 5-digit untuk ${v.name}?`)) return;
    const res = await fetch(`/api/evoting/admin/voters/${v.id}/reset-pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const d = await res.json();
    if (res.ok) {
      setToast(`PIN baru untuk ${v.name}: ${d.pin}`);
      await loadVoters();
    } else {
      alert(d.error || 'Gagal reset PIN.');
    }
  }

  async function handleResetVote(v: VoterItem) {
    if (
      !window.confirm(
        `Reset status voting untuk ${v.name}? Suara lama pemilih ini akan dihapus secara atomik sehingga ia dapat memilih ulang.`
      )
    ) {
      return;
    }
    const res = await fetch(`/api/evoting/admin/voters/${v.id}/reset-vote`, { method: 'POST' });
    const d = await res.json();
    if (res.ok) {
      setToast(`Status voting ${v.name} berhasil direset (${d.deletedVotes} suara dihapus).`);
      await loadVoters();
    } else {
      alert(d.error || 'Gagal reset status voting.');
    }
  }

  const exportXlsxUrl = `/api/evoting/admin/voters/export-xlsx?electionId=${encodeURIComponent(
    selectedElectionId
  )}&status=${statusFilter}${
    selectedClasses.length > 0 ? `&classes=${encodeURIComponent(selectedClasses.join(','))}` : ''
  }`;

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-7xl w-full overflow-x-hidden mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-6 h-6 text-blue-600" />
            Manajemen Pemilih & PIN
          </h1>
          <p className="text-sm text-slate-500">
            Impor dari SIMMS/Excel, cetak Kartu Pemilih + QR, dan pantau status partisipasi.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {perms.canManage && (
            <>
              <button
                onClick={openSimmsImport}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 text-xs font-semibold"
              >
                <Database className="w-3.5 h-3.5" />
                Impor dari SIMMS
              </button>
              <button
                onClick={() => setExcelModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Excel
              </button>
              <button
                onClick={() => {
                  setAssignData(null);
                  setAssignLookupId('');
                  setAssignTargets([]);
                  setAssignModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <Link2 className="w-3.5 h-3.5" />
                Assign
              </button>
              <button
                onClick={handleSyncPins}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Sinkron PIN
              </button>
              <button
                onClick={() => {
                  setEditingVoter(null);
                  setVoterForm({
                    identifier: '',
                    identifierType: 'nisn',
                    name: '',
                    className: '',
                    birthPlace: '',
                    birthDate: '',
                    pin: '',
                    isActive: true,
                  });
                  setAddModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah
              </button>
            </>
          )}
          {selectedElectionId && !requiresPinGate && (
            <>
              <a
                href={exportXlsxUrl}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Export XLSX
              </a>
              {(perms.canManage || perms.effectiveRole === 'panitia') && (
                <>
                  <button
                    onClick={() => handleDownloadCardsPdf('cards')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
                  >
                    <Printer className="w-3.5 h-3.5 text-blue-600" />
                    Kartu PDF
                  </button>
                  <button
                    onClick={() => handleDownloadCardsPdf('pin_list')}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
                  >
                    <Download className="w-3.5 h-3.5 text-violet-600" />
                    Daftar PIN PDF
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {toast && (
        <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 text-xs font-semibold flex items-center justify-between">
          <span>{toast}</span>
          <button onClick={() => setToast('')} className="text-blue-600">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {gateExpiresAt && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center justify-between">
          <span>Mode Baca Panitia Aktif — Akses data pemilih akan terkunci otomatis dalam:</span>
          <span className="font-mono text-sm">
            {String(Math.floor(gateSecsLeft / 60)).padStart(2, '0')}:
            {String(gateSecsLeft % 60).padStart(2, '0')}
          </span>
        </div>
      )}

      {/* Selector Pemilihan + Filter */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
        <div className="flex flex-wrap gap-3">
          <select
            value={selectedElectionId}
            onChange={(e) => {
              setSelectedElectionId(e.target.value);
              setSelectedClasses([]);
              setPage(1);
            }}
            className="w-full sm:flex-1 sm:min-w-[220px] min-w-0 rounded-xl border border-slate-300 px-3 py-2 text-sm font-medium"
          >
            {elections.map((el) => (
              <option key={el.id} value={el.id}>
                {el.title}
              </option>
            ))}
          </select>

          <div className="relative w-full sm:flex-1 sm:min-w-[200px] min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              placeholder="Cari nama, NISN/NIP/ID, atau kelas..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm"
            />
          </div>

          <div className="flex gap-1.5">
            {(['all', 'not_voted', 'voted'] as const).map((st) => (
              <button
                key={st}
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`px-3 py-2 rounded-xl text-xs font-semibold border ${
                  statusFilter === st
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {st === 'all' ? 'Semua' : st === 'voted' ? 'Sudah' : 'Belum'}
              </button>
            ))}
          </div>
        </div>

        {/* Multi-select Kelas/Unit chips */}
        {classes.length > 0 && !requiresPinGate && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] font-bold text-slate-500 uppercase mr-1">Kelas/Unit:</span>
            {classes.map((cls) => {
              const active = selectedClasses.includes(cls);
              return (
                <button
                  key={cls}
                  onClick={() => {
                    setSelectedClasses((prev) =>
                      active ? prev.filter((c) => c !== cls) : [...prev, cls]
                    );
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-blue-300'
                  }`}
                >
                  {cls}
                </button>
              );
            })}
            {selectedClasses.length > 0 && (
              <button
                onClick={() => setSelectedClasses([])}
                className="text-xs font-semibold text-red-600 ml-1 hover:underline"
              >
                Reset
              </button>
            )}
          </div>
        )}
      </div>

      {/* Panitia PIN Gate Overlay */}
      {requiresPinGate ? (
        <div className="bg-white rounded-2xl border border-amber-200 p-8 max-w-md mx-auto text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Verifikasi PIN Akses Panitia</h2>
          <p className="text-xs text-slate-600">
            Masukkan PIN 6-digit dari Dashboard Ketua Panitia / Admin untuk membuka data pemilih (berlaku 2 menit).
          </p>
          {gateError && <p className="text-xs font-semibold text-red-600">{gateError}</p>}
          <form onSubmit={handleVerifyGatePin} className="space-y-3">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={gatePinInput}
              onChange={(e) => setGatePinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              className="w-full text-center font-mono text-2xl tracking-[0.35em] rounded-xl border border-slate-300 py-2.5"
              required
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 text-sm"
            >
              Buka Data Pemilih
            </button>
          </form>
        </div>
      ) : (
        <>
          {/* Statistik 4 Kartu */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-xs text-slate-500">Total Pemilih</p>
              <p className="text-xl font-bold text-slate-900">{stats.totalVoters}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-xs text-emerald-600">Sudah Memilih</p>
              <p className="text-xl font-bold text-emerald-700">{stats.votedCount}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-xs text-amber-600">Belum Memilih</p>
              <p className="text-xl font-bold text-amber-700">{stats.notVotedCount}</p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5">
              <p className="text-xs text-blue-600">Partisipasi</p>
              <p className="text-xl font-bold text-blue-700">{stats.participationRate}%</p>
            </div>
          </div>

          {duplicateIds.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Terdeteksi duplikat ID: {duplicateIds.join(', ')}</span>
            </div>
          )}

          {perms.canManage && selectedIds.size > 0 && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-center justify-between text-xs">
              <span className="font-semibold text-red-800">{selectedIds.size} pemilih dipilih</span>
              <button
                onClick={handleBatchDelete}
                className="inline-flex items-center gap-1 rounded-lg bg-red-600 text-white px-3 py-1.5 font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus Terpilih
              </button>
            </div>
          )}

          {/* Tabel Pemilih */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            {loading ? (
              <div className="py-16 flex justify-center">
                <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                  <tr>
                    {perms.canManage && (
                      <th className="px-3 py-3 w-8">
                        <input
                          type="checkbox"
                          checked={voters.length > 0 && voters.every((v) => selectedIds.has(v.id))}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedIds(new Set(voters.map((v) => v.id)));
                            else setSelectedIds(new Set());
                          }}
                        />
                      </th>
                    )}
                    <th className="px-3 py-3">ID Pemilih</th>
                    <th className="px-3 py-3">Nama Lengkap</th>
                    <th className="px-3 py-3">Kelas / Unit</th>
                    {perms.canSeePin && <th className="px-3 py-3">PIN</th>}
                    <th className="px-3 py-3">Status</th>
                    {(perms.canManage || perms.canSuperManage) && <th className="px-3 py-3 text-right">Aksi</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {voters.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-500">
                        Belum ada data pemilih. Gunakan tombol <b>Impor dari SIMMS</b> atau <b>Import Excel</b>.
                      </td>
                    </tr>
                  ) : (
                    voters.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70">
                        {perms.canManage && (
                          <td className="px-3 py-2.5">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(v.id)}
                              onChange={(e) => {
                                const next = new Set(selectedIds);
                                if (e.target.checked) next.add(v.id);
                                else next.delete(v.id);
                                setSelectedIds(next);
                              }}
                            />
                          </td>
                        )}
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-800">{v.identifier}</td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900">{v.name}</td>
                        <td className="px-3 py-2.5 text-slate-600">{v.className}</td>
                        {perms.canSeePin && (
                          <td className="px-3 py-2.5 font-mono font-bold text-blue-700">{v.pin}</td>
                        )}
                        <td className="px-3 py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                              v.hasVoted
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {v.hasVoted ? 'Sudah Memilih' : 'Belum'}
                          </span>
                        </td>
                        {(perms.canManage || perms.canSuperManage) && (
                          <td className="px-3 py-2.5 text-right whitespace-nowrap space-x-2">
                            {perms.canManage && (
                              <button
                                onClick={() => {
                                  setEditingVoter(v);
                                  setVoterForm({
                                    identifier: v.identifier,
                                    identifierType: v.identifierType,
                                    name: v.name,
                                    className: v.className,
                                    birthPlace: v.birthPlace || '',
                                    birthDate: v.birthDate ? v.birthDate.slice(0, 10) : '',
                                    pin: '',
                                    isActive: v.isActive,
                                  });
                                  setAddModalOpen(true);
                                }}
                                className="text-slate-700 hover:text-blue-600 hover:underline font-semibold"
                              >
                                Edit
                              </button>
                            )}
                            {perms.canSuperManage && (
                              <button
                                onClick={() => handleResetPin(v)}
                                title="Reset PIN"
                                className="inline-flex items-center gap-0.5 text-blue-600 hover:underline font-semibold"
                              >
                                <KeyRound className="w-3 h-3" />
                                PIN
                              </button>
                            )}
                            {perms.canSuperManage && v.hasVoted && (
                              <button
                                onClick={() => handleResetVote(v)}
                                title="Reset Status Voting"
                                className="inline-flex items-center gap-0.5 text-amber-700 hover:underline font-semibold"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Reset Vote
                              </button>
                            )}
                            {perms.canManage && !v.hasVoted && (
                              <button
                                onClick={async () => {
                                  if (!window.confirm(`Hapus pemilih ${v.name}?`)) return;
                                  await fetch(`/api/evoting/admin/voters/${v.id}`, { method: 'DELETE' });
                                  await loadVoters();
                                }}
                                className="text-red-600 hover:underline font-semibold"
                              >
                                Hapus
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>

          {/* Pagination */}
          {pagination.totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span>
                Halaman {pagination.page} dari {pagination.totalPages} ({pagination.totalItems} pemilih)
              </span>
              <div className="flex gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <button
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40"
                >
                  Berikutnya
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Modal Tambah / Edit Pemilih */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">
                {editingVoter ? 'Edit Data Pemilih' : 'Tambah Pemilih Manual'}
              </h3>
              <button onClick={() => setAddModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveVoter} className="space-y-3 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Jenis Identitas</label>
                  <select
                    value={voterForm.identifierType}
                    onChange={(e) =>
                      setVoterForm({
                        ...voterForm,
                        identifierType: e.target.value as 'nisn' | 'nip_nuptk' | 'custom',
                      })
                    }
                    className="w-full rounded-xl border border-slate-300 px-2.5 py-2 text-xs"
                  >
                    <option value="nisn">NISN (Siswa)</option>
                    <option value="nip_nuptk">NIP / NUPTK / PegID (GTK)</option>
                    <option value="custom">ID Kustom (Komite/Lainnya)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Nomor Identitas</label>
                  <input
                    required
                    disabled={Boolean(editingVoter)}
                    value={voterForm.identifier}
                    onChange={(e) => setVoterForm({ ...voterForm, identifier: e.target.value.toUpperCase() })}
                    placeholder="NISN / NIP / KMT-001"
                    className="w-full rounded-xl border border-slate-300 disabled:bg-slate-100 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Nama Lengkap</label>
                <input
                  required
                  value={voterForm.name}
                  onChange={(e) => setVoterForm({ ...voterForm, name: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Kelas / Unit</label>
                  <input
                    required
                    value={voterForm.className}
                    onChange={(e) => setVoterForm({ ...voterForm, className: e.target.value })}
                    placeholder="X-A / GTK / Komite"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                {!editingVoter && (
                  <div>
                    <label className="block text-xs font-semibold mb-1">PIN 5-Digit (Opsional/Auto)</label>
                    <input
                      maxLength={5}
                      value={voterForm.pin}
                      onChange={(e) => setVoterForm({ ...voterForm, pin: e.target.value.replace(/\D/g, '').slice(0, 5) })}
                      placeholder="Kosongkan = Auto"
                      className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                )}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Tempat Lahir</label>
                  <input
                    value={voterForm.birthPlace}
                    onChange={(e) => setVoterForm({ ...voterForm, birthPlace: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Tanggal Lahir</label>
                  <input
                    type="date"
                    value={voterForm.birthDate}
                    onChange={(e) => setVoterForm({ ...voterForm, birthDate: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-1">
                <input
                  type="checkbox"
                  checked={voterForm.isActive}
                  onChange={(e) => setVoterForm({ ...voterForm, isActive: e.target.checked })}
                />
                Akun Pemilih Aktif
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setAddModalOpen(false)} className="px-4 py-2 rounded-xl border text-xs">
                  Batal
                </button>
                <button type="submit" className="px-5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold">
                  Simpan
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Impor Langsung dari SIMMS */}
      {simmsModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Impor Pemilih Langsung dari Database SIMMS</h3>
              <button onClick={() => setSimmsModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => setSimmsSource('students')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold border ${
                  simmsSource === 'students' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700'
                }`}
              >
                Siswa Aktif ({simmsMeta?.classrooms.length || 0} Kelas)
              </button>
              <button
                onClick={() => setSimmsSource('gtk')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold border ${
                  simmsSource === 'gtk' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700'
                }`}
              >
                GTK / Guru Aktif ({simmsMeta?.gtkCount || 0})
              </button>
            </div>

            {simmsSource === 'students' ? (
              <div className="space-y-2">
                <p className="text-xs text-slate-600">
                  Pilih kelas (kosongkan untuk menarik seluruh siswa aktif tahun ajaran{' '}
                  <b>{simmsMeta?.activeYear?.name || 'aktif'}</b>):
                </p>
                <div className="max-h-44 overflow-y-auto flex flex-wrap gap-1.5 border border-slate-200 rounded-xl p-2.5">
                  {(simmsMeta?.classrooms || []).map((c) => {
                    const active = simmsClassIds.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setSimmsClassIds((prev) =>
                            active ? prev.filter((id) => id !== c.id) : [...prev, c.id]
                          )
                        }
                        className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                          active ? 'bg-blue-600 text-white border-blue-600' : 'bg-slate-50 text-slate-700'
                        }`}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                <label className="block font-semibold text-slate-700">Label Kelas/Unit untuk GTK:</label>
                <select
                  value={gtkLabelMode}
                  onChange={(e) => setGtkLabelMode(e.target.value as 'combined' | 'by_staff_type')}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                >
                  <option value="combined">Gabung semua sebagai &quot;GTK&quot;</option>
                  <option value="by_staff_type">Pisahkan sesuai jenis PTK (Guru / Tendik)</option>
                </select>
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={updateExistingInfo}
                onChange={(e) => setUpdateExistingInfo(e.target.checked)}
              />
              Perbarui nama & kelas pemilih yang sudah terdaftar (tanpa mengubah PIN & status voting)
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => setSimmsModalOpen(false)} className="px-4 py-2 rounded-xl border text-xs">
                Batal
              </button>
              <button
                onClick={handleRunSimmsImport}
                disabled={importingSimms}
                className="px-5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                {importingSimms ? 'Mengimpor...' : 'Mulai Impor'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Import Excel */}
      {excelModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Import Pemilih dari Excel (.xlsx/.xls)</h3>
              <button onClick={() => setExcelModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex items-center justify-between bg-slate-50 p-3 rounded-xl border text-xs">
              <span>Unduh format kolom resmi (maks 500 baris/upload):</span>
              <button
                type="button"
                onClick={async () => {
                  const res = await fetch('/api/evoting/admin/voters/template-xlsx');
                  if (!res.ok) return;
                  const blob = await res.blob();
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = 'template-import-pemilih-evoting.xlsx';
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="font-bold text-blue-600 hover:underline"
              >
                Download Template XLSX
              </button>
            </div>
            <input
              type="file"
              accept=".xlsx,.xls"
              onChange={(e) => handleParseExcelFile(e.target.files?.[0])}
              className="w-full text-xs"
            />
            {excelRows.length > 0 && (
              <p className="text-xs text-emerald-700 font-semibold">
                {excelRows.length} baris siap diimpor (duplikat otomatis dilewati).
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button onClick={() => setExcelModalOpen(false)} className="px-4 py-2 rounded-xl border text-xs">
                Batal
              </button>
              <button
                onClick={handleRunExcelImport}
                disabled={importingExcel || excelRows.length === 0}
                className="px-5 py-2 rounded-xl bg-blue-600 disabled:bg-slate-300 text-white text-xs font-bold"
              >
                {importingExcel ? 'Mengimpor...' : 'Import Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Assign Lintas Jadwal */}
      {assignModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900">Assign Pemilih ke Jadwal Lain</h3>
              <button onClick={() => setAssignModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                placeholder="Masukkan NISN / NIP / ID Pemilih..."
                value={assignLookupId}
                onChange={(e) => setAssignLookupId(e.target.value.toUpperCase())}
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
              />
              <button
                onClick={async () => {
                  const res = await fetch(
                    `/api/evoting/admin/voters/assign?identifier=${encodeURIComponent(assignLookupId)}`
                  );
                  const d = await res.json();
                  if (!res.ok) alert(d.error || 'Pemilih tidak ditemukan.');
                  else {
                    setAssignData(d);
                    setAssignTargets([]);
                  }
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold"
              >
                Cari
              </button>
            </div>

            {assignData && (
              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                  <p className="font-bold text-slate-900">{assignData.voter.name}</p>
                  <p className="text-slate-600">
                    {assignData.voter.identifier} · {assignData.voter.className}
                  </p>
                </div>
                <div className="space-y-1.5">
                  {assignData.elections.map((el) => (
                    <label key={el.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={el.alreadyAssigned}
                        checked={el.alreadyAssigned || assignTargets.includes(el.id)}
                        onChange={(e) => {
                          if (e.target.checked) setAssignTargets((p) => [...p, el.id]);
                          else setAssignTargets((p) => p.filter((x) => x !== el.id));
                        }}
                      />
                      <span>
                        {el.title} {el.alreadyAssigned && <b className="text-emerald-600">(Sudah terdaftar)</b>}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    disabled={assignTargets.length === 0}
                    onClick={async () => {
                      const res = await fetch('/api/evoting/admin/voters/assign', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          identifier: assignData.voter.identifier,
                          sourceElectionId: assignData.voter.sourceElectionId,
                          targetElectionIds: assignTargets,
                        }),
                      });
                      const d = await res.json();
                      if (res.ok) {
                        setAssignModalOpen(false);
                        setToast(`Berhasil assign ke ${d.assigned.length} pemilihan.`);
                        await loadVoters();
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-blue-600 disabled:bg-slate-300 text-white font-bold"
                  >
                    Assign Sekarang
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
