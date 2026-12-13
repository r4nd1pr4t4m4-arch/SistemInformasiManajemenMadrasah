'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogIn,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';

interface ElectionOption {
  id: string;
  title: string;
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

interface ConfirmDialogState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'danger' | 'warning' | 'primary';
  onConfirm: () => Promise<void>;
}

const INITIAL_VOTER_FORM = {
  identifier: '',
  identifierType: 'nisn' as 'nisn' | 'nip_nuptk' | 'custom',
  name: '',
  className: '',
  birthPlace: '',
  birthDate: '',
  pin: '',
  isActive: true,
};

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function formatShortDateTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function useModalLifecycle(open: boolean, busy: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, busy, onClose]);
}

export default function PortalEvotingVotersPage() {
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [selectedElectionId, setSelectedElectionId] = useState('');

  const [loadingElections, setLoadingElections] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);

  // Panitia PIN Gate
  const [requiresPinGate, setRequiresPinGate] = useState(false);
  const [gatePinInput, setGatePinInput] = useState('');
  const [gateError, setGateError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [gateExpiresAt, setGateExpiresAt] = useState<number | null>(null);
  const [gateSecsLeft, setGateSecsLeft] = useState(0);

  // Data
  const [voters, setVoters] = useState<VoterItem[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [duplicateIds, setDuplicateIds] = useState<string[]>([]);
  const [stats, setStats] = useState({
    totalVoters: 0,
    votedCount: 0,
    notVotedCount: 0,
    participationRate: 0,
  });
  const [pagination, setPagination] = useState({
    page: 1,
    pageSize: 25,
    totalItems: 0,
    totalPages: 1,
  });
  const [perms, setPerms] = useState({
    canManage: false,
    canSuperManage: false,
    canSeePin: false,
    effectiveRole: '',
  });

  // Filters
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'voted' | 'not_voted'>('all');
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Export PDF busy
  const [downloadingPdf, setDownloadingPdf] = useState<'cards' | 'pin_list' | null>(null);

  // Modal Tambah / Edit Pemilih
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editingVoter, setEditingVoter] = useState<VoterItem | null>(null);
  const [voterForm, setVoterForm] = useState(INITIAL_VOTER_FORM);
  const [savingVoter, setSavingVoter] = useState(false);
  const [voterFormError, setVoterFormError] = useState('');

  // Modal Import SIMMS
  const [simmsModalOpen, setSimmsModalOpen] = useState(false);
  const [simmsMeta, setSimmsMeta] = useState<SimmsMeta | null>(null);
  const [loadingSimmsMeta, setLoadingSimmsMeta] = useState(false);
  const [simmsSource, setSimmsSource] = useState<'students' | 'gtk'>('students');
  const [simmsClassIds, setSimmsClassIds] = useState<string[]>([]);
  const [gtkLabelMode, setGtkLabelMode] = useState<'combined' | 'by_staff_type'>('combined');
  const [updateExistingInfo, setUpdateExistingInfo] = useState(false);
  const [importingSimms, setImportingSimms] = useState(false);
  const [simmsError, setSimmsError] = useState('');

  // Modal Import Excel
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [excelRows, setExcelRows] = useState<Array<Record<string, string>>>([]);
  const [excelFileName, setExcelFileName] = useState('');
  const [importingExcel, setImportingExcel] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [excelError, setExcelError] = useState('');

  // Modal Assign Lintas Jadwal
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignLookupId, setAssignLookupId] = useState('');
  const [searchingAssign, setSearchingAssign] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [assignError, setAssignError] = useState('');
  const [assignData, setAssignData] = useState<{
    voter: { identifier: string; name: string; className: string; sourceElectionId: string };
    elections: Array<{ id: string; title: string; status: string; alreadyAssigned: boolean }>;
  } | null>(null);
  const [assignTargets, setAssignTargets] = useState<string[]>([]);

  // Modal Konfirmasi Aksi (Hapus Tunggal / Batch / Reset PIN / Reset Vote / Sinkron PIN)
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  // Feedback banner
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const electionsAbortRef = useRef<AbortController | null>(null);
  const votersAbortRef = useRef<AbortController | null>(null);
  const votersSeqRef = useRef(0);
  const simmsAbortRef = useRef<AbortController | null>(null);
  const saveVoterLockRef = useRef(false);
  const simmsImportLockRef = useRef(false);
  const excelImportLockRef = useRef(false);
  const assignLockRef = useRef(false);
  const confirmLockRef = useRef(false);
  const verifyPinLockRef = useRef(false);

  const handleUnauthorized = useCallback(() => {
    setAddModalOpen(false);
    setSimmsModalOpen(false);
    setExcelModalOpen(false);
    setAssignModalOpen(false);
    setConfirmDialog(null);
    setElections([]);
    setVoters([]);
    setRequiresPinGate(false);
    setGateExpiresAt(null);
    setErrorStatus(401);
    setPageError('Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.');
  }, []);

  const closeAddModal = useCallback(() => {
    if (savingVoter) return;
    setAddModalOpen(false);
    setEditingVoter(null);
    setVoterForm(INITIAL_VOTER_FORM);
    setVoterFormError('');
  }, [savingVoter]);

  const closeSimmsModal = useCallback(() => {
    if (importingSimms) return;
    simmsAbortRef.current?.abort();
    setSimmsModalOpen(false);
    setSimmsError('');
    setSimmsClassIds([]);
    setSimmsSource('students');
    setGtkLabelMode('combined');
    setUpdateExistingInfo(false);
    setLoadingSimmsMeta(false);
  }, [importingSimms]);

  const closeExcelModal = useCallback(() => {
    if (importingExcel) return;
    setExcelModalOpen(false);
    setExcelRows([]);
    setExcelFileName('');
    setExcelError('');
  }, [importingExcel]);

  const closeAssignModal = useCallback(() => {
    if (assigning || searchingAssign) return;
    setAssignModalOpen(false);
    setAssignLookupId('');
    setAssignData(null);
    setAssignTargets([]);
    setAssignError('');
  }, [assigning, searchingAssign]);

  const closeConfirmDialog = useCallback(() => {
    if (confirmBusy) return;
    setConfirmDialog(null);
    setConfirmError('');
  }, [confirmBusy]);

  useModalLifecycle(addModalOpen, savingVoter, closeAddModal);
  useModalLifecycle(simmsModalOpen, importingSimms, closeSimmsModal);
  useModalLifecycle(excelModalOpen, importingExcel, closeExcelModal);
  useModalLifecycle(assignModalOpen, assigning || searchingAssign, closeAssignModal);
  useModalLifecycle(Boolean(confirmDialog), confirmBusy, closeConfirmDialog);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 350);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadElections = useCallback(async () => {
    electionsAbortRef.current?.abort();
    const controller = new AbortController();
    electionsAbortRef.current = controller;

    setLoadingElections(true);
    setPageError('');
    setErrorStatus(null);
    try {
      const res = await fetch('/api/evoting/admin/elections', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const d = await parseJsonSafe<{ elections?: ElectionOption[]; error?: string }>(res);
      if (!res.ok || !d) {
        setErrorStatus(res.status);
        setPageError(
          d?.error ||
            (res.status === 401
              ? 'Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.'
              : res.status === 403
                ? 'Anda tidak memiliki izin mengakses halaman Manajemen Pemilih.'
                : 'Gagal memuat daftar pemilihan.')
        );
        setLoading(false);
        return;
      }
      const list = d.elections || [];
      setElections(list);
      if (list[0]?.id) {
        setSelectedElectionId((prev) =>
          prev && list.some((e) => e.id === prev) ? prev : list[0].id
        );
      } else {
        setLoading(false);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPageError('Koneksi terganggu saat memuat daftar pemilihan.');
      setLoading(false);
    } finally {
      if (!controller.signal.aborted) {
        setLoadingElections(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadElections();
    }, 0);
    return () => {
      window.clearTimeout(timer);
      electionsAbortRef.current?.abort();
      votersAbortRef.current?.abort();
      simmsAbortRef.current?.abort();
    };
  }, [loadElections]);

  const loadVoters = useCallback(
    async (isRefresh = false) => {
      if (!selectedElectionId) return;
      votersAbortRef.current?.abort();
      const controller = new AbortController();
      votersAbortRef.current = controller;
      const seq = ++votersSeqRef.current;

      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setPageError('');
      setErrorStatus(null);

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
          signal: controller.signal,
        });
        if (seq !== votersSeqRef.current) return;

        const d = await parseJsonSafe<{
          requiresPinGate?: boolean;
          voters?: VoterItem[];
          classes?: string[];
          duplicateIdentifiers?: string[];
          stats?: {
            totalVoters: number;
            votedCount: number;
            notVotedCount: number;
            participationRate: number;
          };
          pagination?: { page: number; pageSize: number; totalItems: number; totalPages: number };
          permissions?: {
            canManage: boolean;
            canSuperManage: boolean;
            canSeePin: boolean;
            effectiveRole: string;
            gateExpiresAt?: number | null;
          };
          error?: string;
        }>(res);

        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (res.status === 423 && d?.requiresPinGate) {
          setRequiresPinGate(true);
          setGateExpiresAt(null);
          setGateSecsLeft(0);
          setPerms({ canManage: false, canSuperManage: false, canSeePin: false, effectiveRole: 'panitia' });
          return;
        }
        if (!res.ok || !d) {
          setErrorStatus(res.status);
          setNotice({ type: 'error', text: d?.error || 'Gagal memuat daftar pemilih.' });
          return;
        }

        setRequiresPinGate(false);
        setVoters(d.voters || []);
        setClasses(d.classes || []);
        setDuplicateIds(d.duplicateIdentifiers || []);
        setStats(
          d.stats || { totalVoters: 0, votedCount: 0, notVotedCount: 0, participationRate: 0 }
        );
        setPagination(d.pagination || { page: 1, pageSize: 25, totalItems: 0, totalPages: 1 });
        setPerms(
          d.permissions || {
            canManage: false,
            canSuperManage: false,
            canSeePin: false,
            effectiveRole: '',
          }
        );

        const exp = d.permissions?.gateExpiresAt ?? null;
        setGateExpiresAt(exp);
        if (exp) {
          setGateSecsLeft(Math.max(0, Math.floor((exp - Date.now()) / 1000)));
        } else {
          setGateSecsLeft(0);
        }
        setSelectedIds(new Set());
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== votersSeqRef.current) return;
        setNotice({ type: 'error', text: 'Koneksi terganggu saat memuat daftar pemilih.' });
      } finally {
        if (seq === votersSeqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [selectedElectionId, page, statusFilter, debouncedSearch, selectedClasses, handleUnauthorized]
  );

  useEffect(() => {
    if (!selectedElectionId) return;
    const timer = window.setTimeout(() => {
      void loadVoters(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedElectionId, loadVoters]);

  // Countdown akses Panitia 2 menit
  useEffect(() => {
    if (!gateExpiresAt) return;
    const t = window.setInterval(() => {
      const rem = Math.max(0, Math.floor((gateExpiresAt - Date.now()) / 1000));
      setGateSecsLeft(rem);
      if (rem === 0) {
        window.clearInterval(t);
        setRequiresPinGate(true);
        setGateExpiresAt(null);
      }
    }, 1000);
    return () => window.clearInterval(t);
  }, [gateExpiresAt]);

  async function handleVerifyGatePin(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedElectionId || verifyPinLockRef.current) return;
    if (!/^\d{6}$/.test(gatePinInput)) {
      setGateError('PIN akses harus terdiri dari 6 digit angka.');
      return;
    }

    verifyPinLockRef.current = true;
    setVerifyingPin(true);
    setGateError('');
    try {
      const res = await fetch(
        `/api/evoting/admin/elections/${encodeURIComponent(selectedElectionId)}/access-pin/verify`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: gatePinInput }),
        }
      );
      const d = await parseJsonSafe<{ expiresAt?: number; error?: string }>(res);
      if (res.status === 401 && d?.error?.toLowerCase().includes('login')) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !d?.expiresAt) {
        setGateError(d?.error || 'PIN akses tidak valid atau kedaluwarsa.');
        return;
      }
      setGatePinInput('');
      setRequiresPinGate(false);
      setGateExpiresAt(d.expiresAt);
      setGateSecsLeft(Math.max(0, Math.floor((d.expiresAt - Date.now()) / 1000)));
      await loadVoters(false);
    } catch {
      setGateError('Koneksi terganggu saat memverifikasi PIN.');
    } finally {
      verifyPinLockRef.current = false;
      setVerifyingPin(false);
    }
  }

  function openAddVoterModal() {
    if (!perms.canManage || !selectedElectionId) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin menambah pemilih.' });
      return;
    }
    setEditingVoter(null);
    setVoterForm(INITIAL_VOTER_FORM);
    setVoterFormError('');
    setAddModalOpen(true);
  }

  function openEditVoterModal(v: VoterItem) {
    if (!perms.canManage) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin mengubah data pemilih.' });
      return;
    }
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
    setVoterFormError('');
    setAddModalOpen(true);
  }

  async function handleSaveVoter(e: React.FormEvent) {
    e.preventDefault();
    if (saveVoterLockRef.current) return;
    if (!perms.canManage || !selectedElectionId) {
      setVoterFormError('Anda tidak memiliki izin menyimpan data pemilih.');
      return;
    }

    const cleanId = voterForm.identifier.trim().toUpperCase();
    const cleanName = voterForm.name.trim();
    const cleanClass = voterForm.className.trim();
    if (!editingVoter && (cleanId.length < 4 || cleanId.length > 30)) {
      setVoterFormError('Nomor identitas minimal 4 dan maksimal 30 karakter.');
      return;
    }
    if (cleanName.length < 2) {
      setVoterFormError('Nama lengkap minimal 2 karakter.');
      return;
    }
    if (!cleanClass) {
      setVoterFormError('Kelas / Unit wajib diisi.');
      return;
    }
    if (!editingVoter && voterForm.pin && !/^\d{5}$/.test(voterForm.pin)) {
      setVoterFormError('PIN kustom harus berupa 5 digit angka atau dikosongkan untuk auto-generate.');
      return;
    }

    saveVoterLockRef.current = true;
    setSavingVoter(true);
    setVoterFormError('');
    try {
      const url = editingVoter
        ? `/api/evoting/admin/voters/${encodeURIComponent(editingVoter.id)}`
        : '/api/evoting/admin/voters';
      const res = await fetch(url, {
        method: editingVoter ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          electionId: selectedElectionId,
          identifier: cleanId,
          identifierType: voterForm.identifierType,
          name: cleanName,
          className: cleanClass,
          birthPlace: voterForm.birthPlace.trim(),
          birthDate: voterForm.birthDate || null,
          pin: voterForm.pin || undefined,
          isActive: voterForm.isActive,
        }),
      });
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setVoterFormError(d?.error || 'Gagal menyimpan data pemilih.');
        return;
      }
      const wasEditing = Boolean(editingVoter);
      setAddModalOpen(false);
      setEditingVoter(null);
      setVoterForm(INITIAL_VOTER_FORM);
      setNotice({
        type: 'success',
        text: wasEditing ? 'Data pemilih berhasil diperbarui.' : 'Pemilih baru berhasil ditambahkan.',
      });
      await loadVoters(true);
    } catch {
      setVoterFormError('Koneksi terganggu saat menyimpan pemilih.');
    } finally {
      saveVoterLockRef.current = false;
      setSavingVoter(false);
    }
  }

  function requestBatchDelete() {
    if (!perms.canManage || !selectedElectionId) return;
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;

    setConfirmError('');
    setConfirmDialog({
      title: `Hapus ${ids.length} Pemilih Terpilih?`,
      description:
        'Pemilih yang belum menggunakan hak suara akan dihapus permanen. Pemilih yang sudah memilih akan otomatis dilewati demi menjaga integritas suara.',
      confirmLabel: 'Ya, Hapus Terpilih',
      tone: 'danger',
      onConfirm: async () => {
        const res = await fetch('/api/evoting/admin/voters/batch-delete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ electionId: selectedElectionId, voterIds: ids }),
        });
        const d = await parseJsonSafe<{
          deletedCount?: number;
          skippedVotedCount?: number;
          error?: string;
        }>(res);
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok || !d) {
          throw new Error(d?.error || 'Gagal menghapus pemilih terpilih.');
        }
        setNotice({
          type: 'success',
          text: `Hapus batch selesai: ${d.deletedCount ?? 0} dihapus, ${d.skippedVotedCount ?? 0} dilewati (sudah memilih).`,
        });
        await loadVoters(true);
      },
    });
  }

  function requestSingleDelete(v: VoterItem) {
    if (!perms.canManage || v.hasVoted) return;
    setConfirmError('');
    setConfirmDialog({
      title: 'Hapus Pemilih?',
      description: `Data pemilih "${v.name}" (${v.identifier}) akan dihapus permanen dari pemilihan ini.`,
      confirmLabel: 'Ya, Hapus Pemilih',
      tone: 'danger',
      onConfirm: async () => {
        const res = await fetch(`/api/evoting/admin/voters/${encodeURIComponent(v.id)}`, {
          method: 'DELETE',
        });
        const d = await parseJsonSafe<{ error?: string }>(res);
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok) {
          throw new Error(d?.error || 'Gagal menghapus pemilih.');
        }
        setNotice({ type: 'success', text: `Pemilih "${v.name}" berhasil dihapus.` });
        await loadVoters(true);
      },
    });
  }

  async function openSimmsImport() {
    if (!perms.canManage || !selectedElectionId) return;
    simmsAbortRef.current?.abort();
    const controller = new AbortController();
    simmsAbortRef.current = controller;

    setSimmsModalOpen(true);
    setSimmsError('');
    setSimmsClassIds([]);
    setSimmsSource('students');
    setGtkLabelMode('combined');
    setUpdateExistingInfo(false);
    setLoadingSimmsMeta(true);

    try {
      const res = await fetch(
        `/api/evoting/admin/voters/import-simms?electionId=${encodeURIComponent(selectedElectionId)}`,
        { cache: 'no-store', signal: controller.signal }
      );
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const d = await parseJsonSafe<SimmsMeta & { error?: string }>(res);
      if (!res.ok || !d) {
        setSimmsError(d?.error || 'Gagal memuat metadata siswa & GTK SIMMS.');
        return;
      }
      setSimmsMeta(d);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setSimmsError('Koneksi terganggu saat memuat data SIMMS.');
    } finally {
      if (!controller.signal.aborted) {
        setLoadingSimmsMeta(false);
      }
    }
  }

  async function handleRunSimmsImport() {
    if (!perms.canManage || !selectedElectionId || simmsImportLockRef.current) return;
    simmsImportLockRef.current = true;
    setImportingSimms(true);
    setSimmsError('');
    try {
      const res = await fetch('/api/evoting/admin/voters/import-simms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          electionId: selectedElectionId,
          source: simmsSource,
          classroomIds:
            simmsSource === 'students' && simmsClassIds.length > 0 ? simmsClassIds : undefined,
          gtkLabelMode,
          updateExistingInfo,
        }),
      });
      const d = await parseJsonSafe<{
        insertedCount?: number;
        updatedExisting?: number;
        skippedExisting?: number;
        error?: string;
      }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !d) {
        setSimmsError(d?.error || 'Impor dari SIMMS gagal.');
        return;
      }
      setSimmsModalOpen(false);
      setNotice({
        type: 'success',
        text: `Impor SIMMS selesai: ${d.insertedCount ?? 0} ditambahkan, ${d.updatedExisting ?? 0} diperbarui, ${d.skippedExisting ?? 0} dilewati.`,
      });
      await loadVoters(true);
    } catch {
      setSimmsError('Koneksi terganggu saat mengimpor data SIMMS.');
    } finally {
      simmsImportLockRef.current = false;
      setImportingSimms(false);
    }
  }

  function handleParseExcelFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setExcelError('');
    setExcelFileName(file.name);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target?.result, { type: 'array' });
        const firstSheetName = wb.SheetNames[0];
        if (!firstSheetName) {
          setExcelRows([]);
          setExcelError('File Excel tidak memiliki sheet yang valid.');
          return;
        }
        const ws = wb.Sheets[firstSheetName];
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
        const valid = mapped.filter((m) => m.identifier && m.name);
        setExcelRows(valid);
        if (valid.length === 0) {
          setExcelError('Tidak ditemukan baris valid (pastikan kolom identifier/NISN dan nama terisi).');
        }
      } catch {
        setExcelRows([]);
        setExcelError('File Excel tidak dapat dibaca. Pastikan format .xlsx atau .xls valid.');
      }
    };
    reader.onerror = () => {
      setExcelRows([]);
      setExcelError('Gagal membaca file Excel dari perangkat.');
    };
    reader.readAsArrayBuffer(file);
  }

  async function handleDownloadTemplate() {
    if (downloadingTemplate) return;
    setDownloadingTemplate(true);
    setExcelError('');
    try {
      const res = await fetch('/api/evoting/admin/voters/template-xlsx');
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setExcelError('Gagal mengunduh template Excel.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'template-import-pemilih-evoting.xlsx';
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setExcelError('Koneksi terganggu saat mengunduh template.');
    } finally {
      setDownloadingTemplate(false);
    }
  }

  async function handleRunExcelImport() {
    if (!perms.canManage || !selectedElectionId || excelRows.length === 0 || excelImportLockRef.current) {
      return;
    }
    excelImportLockRef.current = true;
    setImportingExcel(true);
    setExcelError('');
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
      const d = await parseJsonSafe<{
        inserted?: number;
        skipped?: number;
        failed?: number;
        error?: string;
      }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !d) {
        setExcelError(d?.error || 'Import Excel gagal.');
        return;
      }
      setExcelModalOpen(false);
      setExcelRows([]);
      setExcelFileName('');
      setNotice({
        type: 'success',
        text: `Import Excel selesai: ${d.inserted ?? 0} ditambahkan, ${d.skipped ?? 0} dilewati, ${d.failed ?? 0} gagal.`,
      });
      await loadVoters(true);
    } catch {
      setExcelError('Koneksi terganggu saat mengimpor Excel.');
    } finally {
      excelImportLockRef.current = false;
      setImportingExcel(false);
    }
  }

  async function handleAssignLookup() {
    if (!perms.canManage || searchingAssign) return;
    const clean = assignLookupId.trim();
    if (clean.length < 3) {
      setAssignError('Masukkan minimal 3 karakter ID pemilih (NISN / NIP / ID kustom).');
      return;
    }
    setSearchingAssign(true);
    setAssignError('');
    try {
      const res = await fetch(
        `/api/evoting/admin/voters/assign?identifier=${encodeURIComponent(clean)}`,
        { cache: 'no-store' }
      );
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const d = await parseJsonSafe<{
        voter?: { identifier: string; name: string; className: string; sourceElectionId: string };
        elections?: Array<{ id: string; title: string; status: string; alreadyAssigned: boolean }>;
        error?: string;
      }>(res);
      if (!res.ok || !d?.voter || !d?.elections) {
        setAssignData(null);
        setAssignTargets([]);
        setAssignError(d?.error || 'Pemilih tidak ditemukan.');
        return;
      }
      setAssignData({ voter: d.voter, elections: d.elections });
      setAssignTargets([]);
    } catch {
      setAssignError('Koneksi terganggu saat mencari pemilih.');
    } finally {
      setSearchingAssign(false);
    }
  }

  async function handleAssignSubmit() {
    if (!perms.canManage || !assignData || assignTargets.length === 0 || assignLockRef.current) {
      return;
    }
    assignLockRef.current = true;
    setAssigning(true);
    setAssignError('');
    try {
      const res = await fetch('/api/evoting/admin/voters/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: assignData.voter.identifier,
          sourceElectionId: assignData.voter.sourceElectionId,
          targetElectionIds: assignTargets,
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const d = await parseJsonSafe<{ assigned?: string[]; error?: string }>(res);
      if (!res.ok || !d) {
        setAssignError(d?.error || 'Gagal melakukan assign pemilih.');
        return;
      }
      setAssignModalOpen(false);
      setAssignLookupId('');
      setAssignData(null);
      setAssignTargets([]);
      setNotice({
        type: 'success',
        text: `Berhasil assign pemilih ke ${d.assigned?.length ?? 0} pemilihan.`,
      });
      await loadVoters(true);
    } catch {
      setAssignError('Koneksi terganggu saat assign pemilih.');
    } finally {
      assignLockRef.current = false;
      setAssigning(false);
    }
  }

  function requestSyncPins() {
    if (!perms.canManage || !selectedElectionId) return;
    setConfirmError('');
    setConfirmDialog({
      title: 'Sinkronkan PIN Lintas Jadwal?',
      description:
        'PIN 5-digit dari pemilihan ini akan disinkronkan ke jadwal pemilihan lain dalam wewenang Anda bagi pemilih dengan ID yang sama.',
      confirmLabel: 'Ya, Sinkronkan PIN',
      tone: 'primary',
      onConfirm: async () => {
        const res = await fetch('/api/evoting/admin/voters/sync-pins', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sourceElectionId: selectedElectionId }),
        });
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        const d = await parseJsonSafe<{
          updatedEntries?: number;
          targetElectionsCount?: number;
          error?: string;
        }>(res);
        if (!res.ok || !d) {
          throw new Error(d?.error || 'Gagal menyinkronkan PIN.');
        }
        setNotice({
          type: 'success',
          text: `Sinkronisasi PIN selesai: ${d.updatedEntries ?? 0} entri diperbarui pada ${d.targetElectionsCount ?? 0} jadwal.`,
        });
      },
    });
  }

  async function handleDownloadCardsPdf(mode: 'cards' | 'pin_list') {
    if (!selectedElectionId || downloadingPdf) return;
    if (!(perms.canManage || perms.effectiveRole === 'panitia')) return;
    setDownloadingPdf(mode);
    setNotice(null);
    try {
      const res = await fetch('/api/evoting/admin/voters/cards-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          electionId: selectedElectionId,
          mode,
          classes: selectedClasses,
          statusFilter,
          search: debouncedSearch.trim(),
        }),
      });
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (res.status === 423) {
        setRequiresPinGate(true);
        setGateExpiresAt(null);
        setNotice({ type: 'error', text: 'Sesi PIN Panitia berakhir. Verifikasi ulang PIN 6-digit.' });
        return;
      }
      if (!res.ok) {
        const d = await parseJsonSafe<{ error?: string }>(res);
        setNotice({ type: 'error', text: d?.error || 'Gagal membuat PDF pemilih.' });
        return;
      }
      const disposition = res.headers.get('Content-Disposition') || '';
      const fnMatch = /filename="([^"]+)"/i.exec(disposition);
      const fallbackName =
        mode === 'cards' ? 'kartu-pemilih-evoting.pdf' : 'daftar-pin-pemilih-evoting.pdf';
      const downloadName = fnMatch?.[1]?.trim() || fallbackName;

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = downloadName;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setNotice({ type: 'error', text: 'Koneksi terganggu saat membuat PDF pemilih.' });
    } finally {
      setDownloadingPdf(null);
    }
  }

  function requestResetPin(v: VoterItem) {
    if (!perms.canSuperManage) return;
    setConfirmError('');
    setConfirmDialog({
      title: 'Reset PIN 5-Digit Pemilih?',
      description: `PIN baru akan dibuat secara acak untuk "${v.name}" (${v.identifier}). PIN lama tidak lagi berlaku.`,
      confirmLabel: 'Ya, Reset PIN',
      tone: 'warning',
      onConfirm: async () => {
        const res = await fetch(`/api/evoting/admin/voters/${encodeURIComponent(v.id)}/reset-pin`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        const d = await parseJsonSafe<{ pin?: string; error?: string }>(res);
        if (!res.ok || !d) {
          throw new Error(d?.error || 'Gagal mereset PIN pemilih.');
        }
        setNotice({ type: 'success', text: `PIN baru untuk ${v.name}: ${d.pin || '-'}` });
        await loadVoters(true);
      },
    });
  }

  function requestResetVote(v: VoterItem) {
    if (!perms.canSuperManage || !v.hasVoted) return;
    setConfirmError('');
    setConfirmDialog({
      title: 'Reset Status Voting?',
      description: `Suara lama milik "${v.name}" (${v.identifier}) akan dihapus secara atomik sehingga pemilih dapat menggunakan hak suaranya kembali.`,
      confirmLabel: 'Ya, Reset Status Voting',
      tone: 'danger',
      onConfirm: async () => {
        const res = await fetch(`/api/evoting/admin/voters/${encodeURIComponent(v.id)}/reset-vote`, {
          method: 'POST',
        });
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        const d = await parseJsonSafe<{ deletedVotes?: number; error?: string }>(res);
        if (!res.ok || !d) {
          throw new Error(d?.error || 'Gagal mereset status voting.');
        }
        setNotice({
          type: 'success',
          text: `Status voting ${v.name} berhasil direset (${d.deletedVotes ?? 0} suara dihapus).`,
        });
        await loadVoters(true);
      },
    });
  }

  async function handleConfirmSubmit() {
    if (!confirmDialog || confirmLockRef.current) return;
    confirmLockRef.current = true;
    setConfirmBusy(true);
    setConfirmError('');
    try {
      await confirmDialog.onConfirm();
      setConfirmDialog(null);
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : 'Gagal menjalankan aksi.');
    } finally {
      confirmLockRef.current = false;
      setConfirmBusy(false);
    }
  }

  const exportXlsxUrl = `/api/evoting/admin/voters/export-xlsx?electionId=${encodeURIComponent(
    selectedElectionId
  )}&status=${statusFilter}${
    selectedClasses.length > 0 ? `&classes=${encodeURIComponent(selectedClasses.join(','))}` : ''
  }`;

  if (!loadingElections && pageError && elections.length === 0) {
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
                    : 'Gagal Memuat Manajemen Pemilih'}
              </h2>
              <p className="text-sm text-slate-600 break-words">{pageError}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isUnauth ? (
              <Link
                href="/login?next=/portal/evoting/pemilih"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold"
              >
                <LogIn className="w-4 h-4" />
                Login Kembali
              </Link>
            ) : isForbidden ? (
              <Link
                href="/portal"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 text-sm font-semibold"
              >
                Kembali ke Portal
              </Link>
            ) : (
              <button
                type="button"
                onClick={() => void loadElections()}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold"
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

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-7xl w-full overflow-x-hidden mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-6 h-6 text-blue-600 shrink-0" />
            <span className="truncate">Manajemen Pemilih & PIN</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Impor dari SIMMS/Excel, cetak Kartu Pemilih + QR, dan pantau status partisipasi.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {selectedElectionId && !requiresPinGate && (
            <button
              type="button"
              onClick={() => void loadVoters(true)}
              disabled={refreshing || loading}
              aria-busy={refreshing}
              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          )}
          {perms.canManage && selectedElectionId && (
            <>
              <button
                type="button"
                onClick={() => void openSimmsImport()}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-2 text-xs font-semibold"
              >
                <Database className="w-3.5 h-3.5" />
                Impor SIMMS
              </button>
              <button
                type="button"
                onClick={() => {
                  setExcelRows([]);
                  setExcelFileName('');
                  setExcelError('');
                  setExcelModalOpen(true);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Excel
              </button>
              <button
                type="button"
                onClick={() => {
                  setAssignData(null);
                  setAssignLookupId('');
                  setAssignTargets([]);
                  setAssignError('');
                  setAssignModalOpen(true);
                }}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <Link2 className="w-3.5 h-3.5" />
                Assign
              </button>
              <button
                type="button"
                onClick={requestSyncPins}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Sinkron PIN
              </button>
              <button
                type="button"
                onClick={openAddVoterModal}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3.5 py-2 text-xs font-semibold"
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
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Export XLSX
              </a>
              {(perms.canManage || perms.effectiveRole === 'panitia') && (
                <>
                  <button
                    type="button"
                    disabled={Boolean(downloadingPdf)}
                    onClick={() => void handleDownloadCardsPdf('cards')}
                    title={
                      selectedClasses.length > 0 || statusFilter !== 'all' || Boolean(debouncedSearch.trim())
                        ? 'Mencetak Kartu Pemilih PDF mengikuti filter aktif (Kelas, Status, Pencarian)'
                        : 'Mencetak seluruh Kartu Pemilih PDF (urut Nama A-Z)'
                    }
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
                  >
                    {downloadingPdf === 'cards' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                    ) : (
                      <Printer className="w-3.5 h-3.5 text-blue-600" />
                    )}
                    Kartu PDF
                    {(selectedClasses.length > 0 ||
                      statusFilter !== 'all' ||
                      Boolean(debouncedSearch.trim())) && (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                        Filter
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(downloadingPdf)}
                    onClick={() => void handleDownloadCardsPdf('pin_list')}
                    title={
                      selectedClasses.length > 0 || statusFilter !== 'all' || Boolean(debouncedSearch.trim())
                        ? 'Mencetak Daftar PIN PDF mengikuti filter aktif (Kelas, Status, Pencarian)'
                        : 'Mencetak seluruh Daftar PIN PDF (urut Nama A-Z)'
                    }
                    className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
                  >
                    {downloadingPdf === 'pin_list' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600" />
                    ) : (
                      <Download className="w-3.5 h-3.5 text-violet-600" />
                    )}
                    Daftar PIN PDF
                    {(selectedClasses.length > 0 ||
                      statusFilter !== 'all' ||
                      Boolean(debouncedSearch.trim())) && (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                        Filter
                      </span>
                    )}
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            notice.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-700'
              : 'bg-blue-50 border-blue-200 text-blue-800'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {notice.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span className="break-words">{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Tutup notifikasi"
            className="p-1 rounded-lg hover:bg-black/5 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {gateExpiresAt && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
          <span>Mode Baca Panitia Aktif — Akses data pemilih akan terkunci otomatis dalam:</span>
          <span className="font-mono text-sm tabular-nums">
            {String(Math.floor(gateSecsLeft / 60)).padStart(2, '0')}:
            {String(gateSecsLeft % 60).padStart(2, '0')}
          </span>
        </div>
      )}

      {/* Selector Pemilihan + Filter */}
      {elections.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 shadow-xs">
          <div className="flex flex-wrap gap-3">
            <select
              aria-label="Pilih pemilihan"
              value={selectedElectionId}
              onChange={(e) => {
                setSelectedElectionId(e.target.value);
                setSelectedClasses([]);
                setSelectedIds(new Set());
                setPage(1);
                setRequiresPinGate(false);
                setGateExpiresAt(null);
                setPerms({ canManage: false, canSuperManage: false, canSeePin: false, effectiveRole: '' });
              }}
              className="w-full sm:flex-1 sm:min-w-[220px] min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {elections.map((el) => (
                <option key={el.id} value={el.id}>
                  {el.title}
                </option>
              ))}
            </select>

            <div className="relative w-full sm:flex-1 sm:min-w-[200px] min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                placeholder="Cari nama, NISN/NIP/ID, atau kelas..."
                aria-label="Cari pemilih"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full min-h-[42px] rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['all', 'not_voted', 'voted'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => {
                    setStatusFilter(st);
                    setPage(1);
                  }}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl text-xs font-semibold border transition ${
                    statusFilter === st
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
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
              <span className="text-[11px] font-bold text-slate-500 uppercase mr-1">
                Kelas/Unit:
              </span>
              {classes.map((cls) => {
                const active = selectedClasses.includes(cls);
                return (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => {
                      setSelectedClasses((prev) =>
                        active ? prev.filter((c) => c !== cls) : [...prev, cls]
                      );
                      setPage(1);
                    }}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold border transition ${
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
                  type="button"
                  onClick={() => {
                    setSelectedClasses([]);
                    setPage(1);
                  }}
                  className="text-xs font-semibold text-red-600 ml-1 hover:underline"
                >
                  Reset
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Empty Elections */}
      {!loadingElections && elections.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2 shadow-xs">
          <p className="text-sm font-semibold text-slate-700">
            Belum ada jadwal pemilihan dalam wewenang Anda.
          </p>
          <p className="text-xs text-slate-500">
            Buat pemilihan terlebih dahulu pada halaman Manajemen Pemilihan.
          </p>
        </div>
      ) : requiresPinGate ? (
        /* Panitia PIN Gate Overlay */
        <div className="bg-white rounded-2xl border border-amber-200 p-6 sm:p-8 max-w-md mx-auto text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-slate-900">Verifikasi PIN Akses Panitia</h2>
          <p className="text-xs text-slate-600">
            Masukkan PIN 6-digit dari Dashboard Ketua Panitia / Admin untuk membuka data pemilih
            (berlaku 2 menit).
          </p>
          {gateError && (
            <p role="alert" className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl p-2.5">
              {gateError}
            </p>
          )}
          <form onSubmit={handleVerifyGatePin} className="space-y-3">
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={gatePinInput}
              onChange={(e) => setGatePinInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000"
              aria-label="Masukkan 6 digit PIN akses panitia"
              className="w-full text-center font-mono text-2xl tracking-[0.35em] rounded-xl border border-slate-300 py-2.5 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
            />
            <button
              type="submit"
              disabled={verifyingPin || gatePinInput.length !== 6}
              className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white font-semibold py-2.5 text-sm inline-flex items-center justify-center gap-2"
            >
              {verifyingPin && <Loader2 className="w-4 h-4 animate-spin" />}
              {verifyingPin ? 'Memverifikasi...' : 'Buka Data Pemilih'}
            </button>
          </form>
        </div>
      ) : (
        <>
          {/* Statistik 4 Kartu */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs">
              <p className="text-xs text-slate-500">Total Pemilih</p>
              <p className="text-xl font-bold text-slate-900 tabular-nums">
                {stats.totalVoters.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs">
              <p className="text-xs text-emerald-600">Sudah Memilih</p>
              <p className="text-xl font-bold text-emerald-700 tabular-nums">
                {stats.votedCount.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs">
              <p className="text-xs text-amber-600">Belum Memilih</p>
              <p className="text-xl font-bold text-amber-700 tabular-nums">
                {stats.notVotedCount.toLocaleString('id-ID')}
              </p>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-xs">
              <p className="text-xs text-blue-600">Partisipasi</p>
              <p className="text-xl font-bold text-blue-700 tabular-nums">
                {stats.participationRate}%
              </p>
            </div>
          </div>

          {duplicateIds.length > 0 && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span className="break-words">
                Terdeteksi duplikat ID: {duplicateIds.join(', ')}
              </span>
            </div>
          )}

          {perms.canManage && selectedIds.size > 0 && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-red-800">{selectedIds.size} pemilih dipilih</span>
              <button
                type="button"
                onClick={requestBatchDelete}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 font-semibold"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Hapus Terpilih
              </button>
            </div>
          )}

          {/* Data Pemilih: Mobile Cards + Desktop Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            {loading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
                <span>Memuat daftar pemilih...</span>
              </div>
            ) : voters.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {search.trim() || statusFilter !== 'all' || selectedClasses.length > 0 ? (
                  <span>Tidak ada pemilih yang sesuai dengan filter atau pencarian saat ini.</span>
                ) : (
                  <span>
                    Belum ada data pemilih. Gunakan tombol <b>Impor SIMMS</b> atau{' '}
                    <b>Import Excel</b>.
                  </span>
                )}
              </div>
            ) : (
              <>
                {/* Mobile Card View */}
                <div className="md:hidden divide-y divide-slate-100">
                  {voters.map((v) => (
                    <div key={v.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          {perms.canManage && (
                            <input
                              type="checkbox"
                              aria-label={`Pilih ${v.name}`}
                              checked={selectedIds.has(v.id)}
                              onChange={(e) => {
                                const next = new Set(selectedIds);
                                if (e.target.checked) next.add(v.id);
                                else next.delete(v.id);
                                setSelectedIds(next);
                              }}
                              className="mt-1 shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900 break-words">{v.name}</p>
                            <p className="text-xs font-mono text-slate-600 break-all">
                              {v.identifier} · <span className="font-sans">{v.className}</span>
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-full font-bold text-[10px] ${
                              v.hasVoted
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {v.hasVoted ? 'Sudah Memilih' : 'Belum'}
                          </span>
                          {!v.isActive && (
                            <span className="px-2 py-0.5 rounded-full font-bold text-[10px] bg-slate-200 text-slate-700">
                              Nonaktif
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        {perms.canSeePin && (
                          <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md">
                            PIN: {v.pin}
                          </span>
                        )}
                        {v.hasVoted && v.votedAt && (
                          <span className="text-[11px] text-slate-400">
                            Memilih: {formatShortDateTime(v.votedAt)}
                          </span>
                        )}
                      </div>

                      {(perms.canManage || perms.canSuperManage) && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {perms.canManage && (
                            <button
                              type="button"
                              onClick={() => openEditVoterModal(v)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                            >
                              Edit
                            </button>
                          )}
                          {perms.canSuperManage && (
                            <button
                              type="button"
                              onClick={() => requestResetPin(v)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-blue-200 text-xs font-semibold text-blue-600 hover:bg-blue-50"
                            >
                              <KeyRound className="w-3 h-3" />
                              Reset PIN
                            </button>
                          )}
                          {perms.canSuperManage && v.hasVoted && (
                            <button
                              type="button"
                              onClick={() => requestResetVote(v)}
                              className="min-h-[34px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-200 text-xs font-semibold text-amber-700 hover:bg-amber-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              Reset Vote
                            </button>
                          )}
                          {perms.canManage && !v.hasVoted && (
                            <button
                              type="button"
                              onClick={() => requestSingleDelete(v)}
                              className="min-h-[34px] px-2.5 py-1 rounded-lg border border-red-200 text-xs font-semibold text-red-600 hover:bg-red-50"
                            >
                              Hapus
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Desktop Table View */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
                      <tr>
                        {perms.canManage && (
                          <th className="px-3 py-3 w-8">
                            <input
                              type="checkbox"
                              aria-label="Pilih semua pemilih di halaman ini"
                              checked={
                                voters.length > 0 && voters.every((v) => selectedIds.has(v.id))
                              }
                              onChange={(e) => {
                                if (e.target.checked)
                                  setSelectedIds(new Set(voters.map((v) => v.id)));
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
                        {(perms.canManage || perms.canSuperManage) && (
                          <th className="px-3 py-3 text-right">Aksi</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {voters.map((v) => (
                        <tr key={v.id} className="hover:bg-slate-50/70">
                          {perms.canManage && (
                            <td className="px-3 py-2.5">
                              <input
                                type="checkbox"
                                aria-label={`Pilih ${v.name}`}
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
                          <td className="px-3 py-2.5 font-mono font-semibold text-slate-800">
                            {v.identifier}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-900">
                            <span>{v.name}</span>
                            {!v.isActive && (
                              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 text-[10px] font-bold">
                                Nonaktif
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-slate-600">{v.className}</td>
                          {perms.canSeePin && (
                            <td className="px-3 py-2.5 font-mono font-bold text-blue-700">
                              {v.pin}
                            </td>
                          )}
                          <td className="px-3 py-2.5">
                            <span
                              title={v.votedAt ? `Memilih: ${formatShortDateTime(v.votedAt)}` : undefined}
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
                                  type="button"
                                  onClick={() => openEditVoterModal(v)}
                                  className="text-slate-700 hover:text-blue-600 hover:underline font-semibold"
                                >
                                  Edit
                                </button>
                              )}
                              {perms.canSuperManage && (
                                <button
                                  type="button"
                                  onClick={() => requestResetPin(v)}
                                  title="Reset PIN"
                                  className="inline-flex items-center gap-0.5 text-blue-600 hover:underline font-semibold"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  PIN
                                </button>
                              )}
                              {perms.canSuperManage && v.hasVoted && (
                                <button
                                  type="button"
                                  onClick={() => requestResetVote(v)}
                                  title="Reset Status Voting"
                                  className="inline-flex items-center gap-0.5 text-amber-700 hover:underline font-semibold"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Reset Vote
                                </button>
                              )}
                              {perms.canManage && !v.hasVoted && (
                                <button
                                  type="button"
                                  onClick={() => requestSingleDelete(v)}
                                  className="text-red-600 hover:underline font-semibold"
                                >
                                  Hapus
                                </button>
                              )}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          {/* Pagination */}
          {pagination.totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Halaman {pagination.page} dari {pagination.totalPages} (
                {pagination.totalItems.toLocaleString('id-ID')} pemilih)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-semibold disabled:opacity-40"
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  disabled={page >= pagination.totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 font-semibold disabled:opacity-40"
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
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="voter-form-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAddModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <h3 id="voter-form-modal-title" className="font-bold text-slate-900 truncate">
                {editingVoter ? 'Edit Data Pemilih' : 'Tambah Pemilih Manual'}
              </h3>
              <button
                type="button"
                onClick={closeAddModal}
                disabled={savingVoter}
                aria-label="Tutup form pemilih"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveVoter} className="flex flex-col min-h-0 flex-1">
              <div className="p-5 overflow-y-auto space-y-3 text-sm">
                {voterFormError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                  >
                    {voterFormError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="vf-idtype" className="block text-xs font-semibold mb-1">
                      Jenis Identitas
                    </label>
                    <select
                      id="vf-idtype"
                      value={voterForm.identifierType}
                      onChange={(e) =>
                        setVoterForm({
                          ...voterForm,
                          identifierType: e.target.value as 'nisn' | 'nip_nuptk' | 'custom',
                        })
                      }
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs"
                    >
                      <option value="nisn">NISN (Siswa)</option>
                      <option value="nip_nuptk">NIP / NUPTK / PegID (GTK)</option>
                      <option value="custom">ID Kustom (Komite/Lainnya)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="vf-id" className="block text-xs font-semibold mb-1">
                      Nomor Identitas <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="vf-id"
                      required
                      disabled={Boolean(editingVoter)}
                      value={voterForm.identifier}
                      onChange={(e) =>
                        setVoterForm({ ...voterForm, identifier: e.target.value.toUpperCase() })
                      }
                      placeholder="NISN / NIP / KMT-001"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 disabled:bg-slate-100 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="vf-name" className="block text-xs font-semibold mb-1">
                    Nama Lengkap <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="vf-name"
                    required
                    minLength={2}
                    maxLength={120}
                    value={voterForm.name}
                    onChange={(e) => setVoterForm({ ...voterForm, name: e.target.value })}
                    className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="vf-class" className="block text-xs font-semibold mb-1">
                      Kelas / Unit <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="vf-class"
                      required
                      maxLength={60}
                      value={voterForm.className}
                      onChange={(e) => setVoterForm({ ...voterForm, className: e.target.value })}
                      placeholder="X-A / GTK / Komite"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  {!editingVoter && (
                    <div>
                      <label htmlFor="vf-pin" className="block text-xs font-semibold mb-1">
                        PIN 5-Digit (Opsional/Auto)
                      </label>
                      <input
                        id="vf-pin"
                        maxLength={5}
                        inputMode="numeric"
                        value={voterForm.pin}
                        onChange={(e) =>
                          setVoterForm({
                            ...voterForm,
                            pin: e.target.value.replace(/\D/g, '').slice(0, 5),
                          })
                        }
                        placeholder="Kosongkan = Auto"
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="vf-bp" className="block text-xs font-semibold mb-1">
                      Tempat Lahir
                    </label>
                    <input
                      id="vf-bp"
                      maxLength={80}
                      value={voterForm.birthPlace}
                      onChange={(e) => setVoterForm({ ...voterForm, birthPlace: e.target.value })}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label htmlFor="vf-bd" className="block text-xs font-semibold mb-1">
                      Tanggal Lahir
                    </label>
                    <input
                      id="vf-bd"
                      type="date"
                      value={voterForm.birthDate}
                      onChange={(e) => setVoterForm({ ...voterForm, birthDate: e.target.value })}
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voterForm.isActive}
                    onChange={(e) => setVoterForm({ ...voterForm, isActive: e.target.checked })}
                  />
                  Akun Pemilih Aktif
                </label>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={closeAddModal}
                  disabled={savingVoter}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingVoter}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {savingVoter && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {savingVoter ? 'Menyimpan...' : 'Simpan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Impor Langsung dari SIMMS */}
      {simmsModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="simms-import-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeSimmsModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <h3 id="simms-import-modal-title" className="font-bold text-slate-900 truncate">
                Impor Pemilih dari Database SIMMS
              </h3>
              <button
                type="button"
                onClick={closeSimmsModal}
                disabled={importingSimms}
                aria-label="Tutup modal impor SIMMS"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-sm">
              {simmsError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                >
                  {simmsError}
                </div>
              )}

              {loadingSimmsMeta ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  Memuat daftar kelas & GTK aktif SIMMS...
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setSimmsSource('students')}
                      className={`min-h-[42px] py-2 px-3 rounded-xl text-xs font-bold border ${
                        simmsSource === 'students'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      Siswa Aktif ({simmsMeta?.classrooms.length || 0} Kelas)
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimmsSource('gtk')}
                      className={`min-h-[42px] py-2 px-3 rounded-xl text-xs font-bold border ${
                        simmsSource === 'gtk'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-700 border-slate-200'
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
                        {(simmsMeta?.classrooms || []).length === 0 ? (
                          <span className="text-xs text-slate-400">Tidak ada kelas aktif ditemukan.</span>
                        ) : (
                          (simmsMeta?.classrooms || []).map((c) => {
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
                                className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                                  active
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-slate-50 text-slate-700 border-slate-200'
                                }`}
                              >
                                {c.name}
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 text-xs">
                      <label htmlFor="gtk-label-mode" className="block font-semibold text-slate-700">
                        Label Kelas/Unit untuk GTK:
                      </label>
                      <select
                        id="gtk-label-mode"
                        value={gtkLabelMode}
                        onChange={(e) =>
                          setGtkLabelMode(e.target.value as 'combined' | 'by_staff_type')
                        }
                        className="w-full min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 py-2"
                      >
                        <option value="combined">Gabung semua sebagai &quot;GTK&quot;</option>
                        <option value="by_staff_type">
                          Pisahkan sesuai jenis PTK (Guru / Tendik)
                        </option>
                      </select>
                    </div>
                  )}

                  <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={updateExistingInfo}
                      onChange={(e) => setUpdateExistingInfo(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      Perbarui nama & kelas pemilih yang sudah terdaftar (tanpa mengubah PIN &
                      status voting)
                    </span>
                  </label>
                </>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={closeSimmsModal}
                disabled={importingSimms}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleRunSimmsImport()}
                disabled={importingSimms || loadingSimmsMeta}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-60 inline-flex items-center justify-center gap-2"
              >
                {importingSimms && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {importingSimms ? 'Mengimpor...' : 'Mulai Impor'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Import Excel */}
      {excelModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="excel-import-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeExcelModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <h3 id="excel-import-modal-title" className="font-bold text-slate-900 truncate">
                Import Pemilih dari Excel (.xlsx/.xls)
              </h3>
              <button
                type="button"
                onClick={closeExcelModal}
                disabled={importingExcel}
                aria-label="Tutup modal import Excel"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-sm">
              {excelError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                >
                  {excelError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
                <span>Unduh format kolom resmi (maks 500 baris/upload):</span>
                <button
                  type="button"
                  disabled={downloadingTemplate}
                  onClick={() => void handleDownloadTemplate()}
                  className="font-bold text-blue-600 hover:underline disabled:opacity-50 shrink-0"
                >
                  {downloadingTemplate ? 'Mengunduh...' : 'Download Template XLSX'}
                </button>
              </div>

              <div className="space-y-1.5">
                <input
                  type="file"
                  accept=".xlsx,.xls"
                  disabled={importingExcel}
                  onChange={handleParseExcelFile}
                  className="w-full text-xs file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
                />
                {excelFileName && (
                  <p className="text-[11px] text-slate-500 truncate">File: {excelFileName}</p>
                )}
              </div>

              {excelRows.length > 0 && (
                <p className="text-xs text-emerald-700 font-semibold bg-emerald-50 border border-emerald-200 rounded-xl p-3">
                  {excelRows.length} baris siap diimpor (duplikat otomatis dilewati).
                </p>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={closeExcelModal}
                disabled={importingExcel}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleRunExcelImport()}
                disabled={importingExcel || excelRows.length === 0}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                {importingExcel && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {importingExcel ? 'Mengimpor...' : 'Import Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Assign Lintas Jadwal */}
      {assignModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeAssignModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <h3 id="assign-modal-title" className="font-bold text-slate-900 truncate">
                Assign Pemilih ke Jadwal Lain
              </h3>
              <button
                type="button"
                onClick={closeAssignModal}
                disabled={assigning || searchingAssign}
                aria-label="Tutup modal assign"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-sm">
              {assignError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                >
                  {assignError}
                </div>
              )}

              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <input
                  placeholder="Masukkan NISN / NIP / ID Pemilih..."
                  value={assignLookupId}
                  onChange={(e) => setAssignLookupId(e.target.value.toUpperCase())}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAssignLookup();
                    }
                  }}
                  className="flex-1 min-w-[160px] min-h-[40px] rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  disabled={searchingAssign || assigning}
                  onClick={() => void handleAssignLookup()}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-60 inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  {searchingAssign && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Cari
                </button>
              </div>

              {assignData && (
                <div className="space-y-3 text-xs">
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                    <p className="font-bold text-slate-900 break-words">{assignData.voter.name}</p>
                    <p className="text-slate-600 break-all">
                      {assignData.voter.identifier} · {assignData.voter.className}
                    </p>
                  </div>
                  <div className="space-y-2">
                    {assignData.elections.map((el) => (
                      <label key={el.id} className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={el.alreadyAssigned || assigning}
                          checked={el.alreadyAssigned || assignTargets.includes(el.id)}
                          onChange={(e) => {
                            if (e.target.checked) setAssignTargets((p) => [...p, el.id]);
                            else setAssignTargets((p) => p.filter((x) => x !== el.id));
                          }}
                          className="mt-0.5"
                        />
                        <span className="break-words">
                          {el.title}{' '}
                          {el.alreadyAssigned && (
                            <b className="text-emerald-600">(Sudah terdaftar)</b>
                          )}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={closeAssignModal}
                disabled={assigning}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Tutup
              </button>
              {assignData && (
                <button
                  type="button"
                  disabled={assigning || assignTargets.length === 0}
                  onClick={() => void handleAssignSubmit()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                >
                  {assigning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {assigning ? 'Memproses...' : 'Assign Sekarang'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Aksi */}
      {confirmDialog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="voter-confirm-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmDialog();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div
                id="voter-confirm-modal-title"
                className={`flex items-center gap-2 font-bold text-sm sm:text-base min-w-0 ${
                  confirmDialog.tone === 'danger'
                    ? 'text-red-600'
                    : confirmDialog.tone === 'warning'
                      ? 'text-amber-700'
                      : 'text-blue-700'
                }`}
              >
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <span className="truncate">{confirmDialog.title}</span>
              </div>
              <button
                type="button"
                onClick={closeConfirmDialog}
                disabled={confirmBusy}
                aria-label="Tutup dialog konfirmasi"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-sm text-slate-600">
              <p className="break-words">{confirmDialog.description}</p>
              {confirmError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                >
                  {confirmError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={closeConfirmDialog}
                disabled={confirmBusy}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmSubmit()}
                disabled={confirmBusy}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 ${
                  confirmDialog.tone === 'danger'
                    ? 'bg-red-600 hover:bg-red-700'
                    : confirmDialog.tone === 'warning'
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {confirmBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {confirmBusy ? 'Memproses...' : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
