'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Edit3,
  Loader2,
  LogIn,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  EvotingCandidateMode,
  EvotingCommitteeRole,
  EvotingElectionStatus,
} from '@/lib/evoting/types';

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
  role: EvotingCommitteeRole;
}

interface SimmsUserResult {
  userId: string;
  fullName: string;
  email: string;
  primaryRole: string;
}

interface ConfirmDialogState {
  title: string;
  description: string;
  confirmLabel: string;
  tone: 'danger' | 'warning';
  onConfirm: () => Promise<void>;
}

const STEPS: EvotingElectionStatus[] = ['draft', 'upcoming', 'active', 'ended'];

const STATUS_META: Record<EvotingElectionStatus, { label: string; badge: string }> = {
  active: { label: 'Berlangsung', badge: 'bg-emerald-100 text-emerald-700' },
  upcoming: { label: 'Terjadwal', badge: 'bg-amber-100 text-amber-800' },
  draft: { label: 'Draf', badge: 'bg-slate-100 text-slate-700' },
  ended: { label: 'Selesai', badge: 'bg-blue-100 text-blue-700' },
};

const ROLE_LABELS: Record<string, string> = {
  superadmin: 'Superadmin',
  admin: 'Admin eVoting',
  ketua_panitia: 'Ketua Panitia',
  panitia: 'Panitia',
  viewer: 'Pemantau',
};

function formatRoleLabel(role: string): string {
  return ROLE_LABELS[role] || role;
}

function formatDateTimeId(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function toDatetimeLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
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

function PageSkeleton() {
  return (
    <div
      className="space-y-4 animate-pulse"
      role="status"
      aria-label="Memuat daftar pemilihan"
    >
      {[0, 1, 2].map((idx) => (
        <div key={idx} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="h-5 w-56 max-w-full bg-slate-200 rounded" />
            <div className="h-7 w-28 bg-slate-100 rounded-lg" />
          </div>
          <div className="h-4 w-72 max-w-full bg-slate-100 rounded" />
          <div className="h-8 w-full bg-slate-50 rounded-xl" />
        </div>
      ))}
      <span className="sr-only">Memuat daftar pemilihan...</span>
    </div>
  );
}

export default function PortalEvotingElectionsPage() {
  const [elections, setElections] = useState<ElectionRow[]>([]);
  const [canCreate, setCanCreate] = useState(false);
  const [canSuperManage, setCanSuperManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  // Modal Form Pemilihan
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ElectionRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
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
  const [loadingPoints, setLoadingPoints] = useState(false);
  const [savingPoints, setSavingPoints] = useState(false);
  const [pointsError, setPointsError] = useState('');

  // Modal Panitia per Pemilihan
  const [committeeTarget, setCommitteeTarget] = useState<ElectionRow | null>(null);
  const [assignments, setAssignments] = useState<CommitteeAssignment[]>([]);
  const [loadingCommittee, setLoadingCommittee] = useState(false);
  const [userSearch, setUserSearch] = useState('');
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [hasSearchedUsers, setHasSearchedUsers] = useState(false);
  const [userResults, setUserResults] = useState<SimmsUserResult[]>([]);
  const [assignRole, setAssignRole] = useState<EvotingCommitteeRole>('panitia');
  const [committeeBusyKey, setCommitteeBusyKey] = useState<string | null>(null);
  const [committeeError, setCommitteeError] = useState('');

  // Modal Force Delete Superadmin
  const [forceDeleteTarget, setForceDeleteTarget] = useState<ElectionRow | null>(null);
  const [forceDeleteConfirm, setForceDeleteConfirm] = useState('');
  const [forceDeleting, setForceDeleting] = useState(false);
  const [forceDeleteError, setForceDeleteError] = useState('');

  // Modal Konfirmasi Aksi (Delete normal / Akhiri pemilihan)
  const [confirmDialog, setConfirmDialog] = useState<ConfirmDialogState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState('');

  const loadSeqRef = useRef(0);
  const loadAbortRef = useRef<AbortController | null>(null);
  const hasLoadedRef = useRef(false);
  const pointsAbortRef = useRef<AbortController | null>(null);
  const committeeAbortRef = useRef<AbortController | null>(null);
  const userSearchAbortRef = useRef<AbortController | null>(null);
  const saveLockRef = useRef(false);
  const pointsLockRef = useRef(false);
  const forceDeleteLockRef = useRef(false);
  const confirmLockRef = useRef(false);

  const handleUnauthorized = useCallback(() => {
    setModalOpen(false);
    setPointsTarget(null);
    setCommitteeTarget(null);
    setForceDeleteTarget(null);
    setConfirmDialog(null);
    setElections([]);
    hasLoadedRef.current = false;
    setErrorStatus(401);
    setPageError('Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.');
  }, []);

  const closeFormModal = useCallback(() => {
    if (saving) return;
    setModalOpen(false);
    setEditing(null);
    setFormError('');
  }, [saving]);

  const closePointsModal = useCallback(() => {
    if (savingPoints) return;
    pointsAbortRef.current?.abort();
    setPointsTarget(null);
    setPointsMap({});
    setNewClassKey('');
    setNewClassVal('1');
    setPointsError('');
    setLoadingPoints(false);
  }, [savingPoints]);

  const closeCommitteeModal = useCallback(() => {
    if (committeeBusyKey) return;
    committeeAbortRef.current?.abort();
    userSearchAbortRef.current?.abort();
    setCommitteeTarget(null);
    setAssignments([]);
    setUserSearch('');
    setUserResults([]);
    setHasSearchedUsers(false);
    setAssignRole('panitia');
    setCommitteeError('');
    setLoadingCommittee(false);
    setSearchingUsers(false);
  }, [committeeBusyKey]);

  const closeForceDeleteModal = useCallback(() => {
    if (forceDeleting) return;
    setForceDeleteTarget(null);
    setForceDeleteConfirm('');
    setForceDeleteError('');
  }, [forceDeleting]);

  const closeConfirmDialog = useCallback(() => {
    if (confirmBusy) return;
    setConfirmDialog(null);
    setConfirmError('');
  }, [confirmBusy]);

  useModalLifecycle(modalOpen, saving, closeFormModal);
  useModalLifecycle(Boolean(pointsTarget), savingPoints, closePointsModal);
  useModalLifecycle(Boolean(committeeTarget), Boolean(committeeBusyKey), closeCommitteeModal);
  useModalLifecycle(Boolean(forceDeleteTarget), forceDeleting, closeForceDeleteModal);
  useModalLifecycle(Boolean(confirmDialog), confirmBusy, closeConfirmDialog);

  const load = useCallback(async (isRefresh = false) => {
    loadAbortRef.current?.abort();
    const controller = new AbortController();
    loadAbortRef.current = controller;
    const seq = ++loadSeqRef.current;

    if (isRefresh && hasLoadedRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setPageError('');
    setErrorStatus(null);

    try {
      const res = await fetch('/api/evoting/admin/elections', {
        cache: 'no-store',
        signal: controller.signal,
      });
      if (seq !== loadSeqRef.current) return;

      const d = await parseJsonSafe<{
        elections?: ElectionRow[];
        canCreate?: boolean;
        canSuperManage?: boolean;
        error?: string;
      }>(res);

      if (!res.ok || !d) {
        setErrorStatus(res.status);
        setPageError(
          d?.error ||
            (res.status === 401
              ? 'Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.'
              : res.status === 403
                ? 'Anda tidak memiliki izin mengakses halaman Manajemen Pemilihan.'
                : 'Gagal memuat daftar pemilihan.')
        );
        if (res.status === 401 || res.status === 403) {
          setElections([]);
          hasLoadedRef.current = false;
        }
        return;
      }

      setElections(d.elections || []);
      setCanCreate(Boolean(d.canCreate));
      setCanSuperManage(Boolean(d.canSuperManage));
      hasLoadedRef.current = true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (seq !== loadSeqRef.current) return;
      setPageError('Koneksi terganggu saat memuat daftar pemilihan.');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load(false);
    }, 0);
    return () => {
      window.clearTimeout(timer);
      loadAbortRef.current?.abort();
      pointsAbortRef.current?.abort();
      committeeAbortRef.current?.abort();
      userSearchAbortRef.current?.abort();
    };
  }, [load]);

  function openCreate() {
    if (!canCreate) {
      setNotice({
        type: 'error',
        text: 'Anda tidak memiliki izin membuat pemilihan baru.',
      });
      return;
    }
    setEditing(null);
    setFormError('');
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
    if (!el.canManage) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin mengubah pemilihan ini.' });
      return;
    }
    setEditing(el);
    setFormError('');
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
    if (saveLockRef.current) return;

    if (editing && !editing.canManage) {
      setFormError('Anda tidak memiliki izin mengubah pemilihan ini.');
      return;
    }
    if (!editing && !canCreate) {
      setFormError('Anda tidak memiliki izin membuat pemilihan baru.');
      return;
    }

    const trimmedTitle = form.title.trim();
    if (trimmedTitle.length < 5) {
      setFormError('Judul pemilihan minimal 5 karakter.');
      return;
    }
    if (trimmedTitle.length > 120) {
      setFormError('Judul pemilihan maksimal 120 karakter.');
      return;
    }

    const startObj = new Date(form.startDate);
    const endObj = new Date(form.endDate);
    if (Number.isNaN(startObj.getTime()) || Number.isNaN(endObj.getTime())) {
      setFormError('Format tanggal mulai atau selesai tidak valid.');
      return;
    }
    if (endObj <= startObj) {
      setFormError('Tanggal selesai harus lebih besar dari tanggal mulai.');
      return;
    }

    saveLockRef.current = true;
    setSaving(true);
    setFormError('');
    try {
      const url = editing
        ? `/api/evoting/admin/elections/${encodeURIComponent(editing.id)}`
        : '/api/evoting/admin/elections';
      const res = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: trimmedTitle,
          description: form.description.trim(),
          startDate: startObj.toISOString(),
          endDate: endObj.toISOString(),
          status: form.status,
          isActive: form.isActive,
          showResultPublic: form.showResultPublic,
          candidateMode: form.candidateMode,
          useClassPoints: form.useClassPoints,
        }),
      });
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setFormError(d?.error || 'Gagal menyimpan pemilihan.');
        return;
      }
      setModalOpen(false);
      setEditing(null);
      setNotice({
        type: 'success',
        text: editing ? 'Perubahan pemilihan berhasil disimpan.' : 'Pemilihan baru berhasil dibuat.',
      });
      await load(true);
    } catch {
      setFormError('Koneksi terganggu saat menyimpan pemilihan.');
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }

  async function executeQuickStatus(el: ElectionRow, status: EvotingElectionStatus) {
    if (!el.canManage) return;
    setStatusBusyId(el.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/evoting/admin/elections/${encodeURIComponent(el.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setNotice({ type: 'error', text: d?.error || 'Gagal memperbarui status pemilihan.' });
        return;
      }
      setNotice({
        type: 'success',
        text: `Status "${el.title}" diperbarui menjadi ${STATUS_META[status].label}.`,
      });
      await load(true);
    } catch {
      setNotice({ type: 'error', text: 'Koneksi terganggu saat mengubah status pemilihan.' });
    } finally {
      setStatusBusyId(null);
    }
  }

  function handleQuickStatus(el: ElectionRow, status: EvotingElectionStatus) {
    if (!el.canManage || el.status === status || statusBusyId === el.id) return;
    if (status === 'ended') {
      setConfirmError('');
      setConfirmDialog({
        title: 'Akhiri Pemilihan Sekarang?',
        description: `Pemilihan "${el.title}" akan ditutup dan pemilih tidak lagi dapat memberikan suara.`,
        confirmLabel: 'Ya, Akhiri Pemilihan',
        tone: 'warning',
        onConfirm: async () => {
          await executeQuickStatus(el, status);
        },
      });
      return;
    }
    void executeQuickStatus(el, status);
  }

  function requestDelete(el: ElectionRow) {
    if (!el.canManage) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin menghapus pemilihan ini.' });
      return;
    }
    if (el.voteCount > 0) {
      if (!canSuperManage) {
        setNotice({
          type: 'error',
          text: 'Pemilihan yang sudah memiliki suara hanya dapat dihapus oleh Superadmin melalui Force Delete.',
        });
        return;
      }
      setForceDeleteTarget(el);
      setForceDeleteConfirm('');
      setForceDeleteError('');
      return;
    }

    setConfirmError('');
    setConfirmDialog({
      title: 'Hapus Pemilihan?',
      description: `Pemilihan "${el.title}" beserta kandidat dan daftar pemilihnya akan dihapus permanen.`,
      confirmLabel: 'Ya, Hapus Pemilihan',
      tone: 'danger',
      onConfirm: async () => {
        const res = await fetch(`/api/evoting/admin/elections/${encodeURIComponent(el.id)}`, {
          method: 'DELETE',
        });
        const d = await parseJsonSafe<{ error?: string; requiresForceDelete?: boolean }>(res);
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok) {
          throw new Error(d?.error || 'Gagal menghapus pemilihan.');
        }
        setNotice({ type: 'success', text: `Pemilihan "${el.title}" berhasil dihapus.` });
        await load(true);
      },
    });
  }

  async function handleConfirmDialogSubmit() {
    if (!confirmDialog || confirmLockRef.current) return;
    confirmLockRef.current = true;
    setConfirmBusy(true);
    setConfirmError('');
    try {
      await confirmDialog.onConfirm();
      setConfirmDialog(null);
    } catch (err) {
      setConfirmError(err instanceof Error ? err.message : 'Terjadi kendala saat memproses aksi.');
    } finally {
      confirmLockRef.current = false;
      setConfirmBusy(false);
    }
  }

  async function handleForceDelete() {
    if (!forceDeleteTarget || !canSuperManage || forceDeleteLockRef.current) return;
    if (forceDeleteConfirm.trim() !== forceDeleteTarget.title.trim()) {
      setForceDeleteError('Judul konfirmasi belum sama persis dengan judul pemilihan.');
      return;
    }

    forceDeleteLockRef.current = true;
    setForceDeleting(true);
    setForceDeleteError('');
    try {
      const res = await fetch(
        `/api/evoting/admin/elections/${encodeURIComponent(forceDeleteTarget.id)}`,
        {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            forceDelete: true,
            confirmTitle: forceDeleteConfirm.trim(),
          }),
        }
      );
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setForceDeleteError(d?.error || 'Force delete gagal dijalankan.');
        return;
      }
      const deletedTitle = forceDeleteTarget.title;
      setForceDeleteTarget(null);
      setForceDeleteConfirm('');
      setNotice({ type: 'success', text: `Pemilihan "${deletedTitle}" berhasil dihapus permanen.` });
      await load(true);
    } catch {
      setForceDeleteError('Koneksi terganggu saat menghapus pemilihan.');
    } finally {
      forceDeleteLockRef.current = false;
      setForceDeleting(false);
    }
  }

  async function openPointsModal(el: ElectionRow) {
    if (!el.canManage) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin mengatur bobot poin pemilihan ini.' });
      return;
    }
    pointsAbortRef.current?.abort();
    const controller = new AbortController();
    pointsAbortRef.current = controller;

    setPointsTarget(el);
    setPointsMap({ ...(el.class_points || {}) });
    setNewClassKey('');
    setNewClassVal('1');
    setPointsError('');
    setLoadingPoints(true);

    try {
      const res = await fetch(
        `/api/evoting/admin/voters?electionId=${encodeURIComponent(el.id)}&pageSize=10`,
        { cache: 'no-store', signal: controller.signal }
      );
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const d = await parseJsonSafe<{ classes?: string[] }>(res);
      if (res.ok && d?.classes) {
        setPointsMap((prev) => {
          const merged: Record<string, number> = { ...prev };
          for (const cls of d.classes || []) {
            if (cls && !(cls in merged)) merged[cls] = 1;
          }
          return merged;
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      // Non-fatal: user masih bisa input manual
    } finally {
      if (!controller.signal.aborted) {
        setLoadingPoints(false);
      }
    }
  }

  function handleAddClassPoint() {
    const k = newClassKey.trim();
    if (!k) {
      setPointsError('Masukkan nama kelas atau unit terlebih dahulu.');
      return;
    }
    const parsedNum = Number.parseInt(newClassVal, 10);
    const v = Number.isFinite(parsedNum) ? Math.max(1, Math.min(9999, parsedNum)) : 1;
    setPointsMap((p) => ({ ...p, [k]: v }));
    setNewClassKey('');
    setNewClassVal('1');
    setPointsError('');
  }

  async function handleSavePoints() {
    if (!pointsTarget || !pointsTarget.canManage || pointsLockRef.current) return;
    pointsLockRef.current = true;
    setSavingPoints(true);
    setPointsError('');
    try {
      const sanitizedPoints: Record<string, number> = {};
      for (const [cls, val] of Object.entries(pointsMap)) {
        const cleanKey = cls.trim();
        if (!cleanKey) continue;
        const n = Math.max(1, Math.min(9999, Math.round(Number(val) || 1)));
        sanitizedPoints[cleanKey] = n;
      }

      const res = await fetch(
        `/api/evoting/admin/elections/${encodeURIComponent(pointsTarget.id)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            useClassPoints: true,
            classPoints: sanitizedPoints,
          }),
        }
      );
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setPointsError(d?.error || 'Gagal menyimpan bobot poin per kelas.');
        return;
      }
      const title = pointsTarget.title;
      setPointsTarget(null);
      setNewClassKey('');
      setNewClassVal('1');
      setNotice({ type: 'success', text: `Bobot poin untuk "${title}" berhasil disimpan.` });
      await load(true);
    } catch {
      setPointsError('Koneksi terganggu saat menyimpan bobot poin.');
    } finally {
      pointsLockRef.current = false;
      setSavingPoints(false);
    }
  }

  const fetchCommitteeAssignments = useCallback(
    async (electionId: string) => {
      committeeAbortRef.current?.abort();
      const controller = new AbortController();
      committeeAbortRef.current = controller;

      setLoadingCommittee(true);
      setCommitteeError('');
      try {
        const res = await fetch(
          `/api/evoting/admin/elections/${encodeURIComponent(electionId)}/committee`,
          { cache: 'no-store', signal: controller.signal }
        );
        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        const d = await parseJsonSafe<{ assignments?: CommitteeAssignment[]; error?: string }>(res);
        if (!res.ok || !d) {
          setCommitteeError(d?.error || 'Gagal memuat daftar panitia.');
          return;
        }
        setAssignments(d.assignments || []);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setCommitteeError('Koneksi terganggu saat memuat daftar panitia.');
      } finally {
        if (!controller.signal.aborted) {
          setLoadingCommittee(false);
        }
      }
    },
    [handleUnauthorized]
  );

  function openCommitteeModal(el: ElectionRow) {
    if (!el.canManage) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin mengelola panitia pemilihan ini.' });
      return;
    }
    setCommitteeTarget(el);
    setAssignments([]);
    setUserSearch('');
    setUserResults([]);
    setHasSearchedUsers(false);
    setAssignRole('panitia');
    setCommitteeError('');
    void fetchCommitteeAssignments(el.id);
  }

  async function searchSimmsUsers() {
    if (!committeeTarget || !committeeTarget.canManage) return;
    const q = userSearch.trim();
    if (q.length < 2) {
      setCommitteeError('Ketik minimal 2 karakter nama atau email untuk mencari akun SIMMS.');
      return;
    }

    userSearchAbortRef.current?.abort();
    const controller = new AbortController();
    userSearchAbortRef.current = controller;

    setSearchingUsers(true);
    setCommitteeError('');
    try {
      const res = await fetch(
        `/api/evoting/admin/elections/${encodeURIComponent(committeeTarget.id)}/committee?searchUser=${encodeURIComponent(q)}`,
        { cache: 'no-store', signal: controller.signal }
      );
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      const d = await parseJsonSafe<{ users?: SimmsUserResult[]; error?: string }>(res);
      if (!res.ok || !d) {
        setCommitteeError(d?.error || 'Gagal mencari akun SIMMS.');
        return;
      }
      setUserResults(d.users || []);
      setHasSearchedUsers(true);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setCommitteeError('Koneksi terganggu saat mencari akun.');
    } finally {
      if (!controller.signal.aborted) {
        setSearchingUsers(false);
      }
    }
  }

  async function assignCommitteeUser(userId: string) {
    if (!committeeTarget || !committeeTarget.canManage || committeeBusyKey) return;
    setCommitteeBusyKey(`assign:${userId}`);
    setCommitteeError('');
    try {
      const res = await fetch(
        `/api/evoting/admin/elections/${encodeURIComponent(committeeTarget.id)}/committee`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId, role: assignRole }),
        }
      );
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setCommitteeError(d?.error || 'Gagal menugaskan panitia.');
        return;
      }
      setUserSearch('');
      setUserResults([]);
      setHasSearchedUsers(false);
      await fetchCommitteeAssignments(committeeTarget.id);
    } catch {
      setCommitteeError('Koneksi terganggu saat menugaskan panitia.');
    } finally {
      setCommitteeBusyKey(null);
    }
  }

  async function removeCommittee(assignmentId: string) {
    if (!committeeTarget || !committeeTarget.canManage || committeeBusyKey) return;
    setCommitteeBusyKey(`remove:${assignmentId}`);
    setCommitteeError('');
    try {
      const res = await fetch(
        `/api/evoting/admin/elections/${encodeURIComponent(committeeTarget.id)}/committee?assignmentId=${encodeURIComponent(assignmentId)}`,
        { method: 'DELETE' }
      );
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setCommitteeError(d?.error || 'Gagal mencabut penugasan panitia.');
        return;
      }
      await fetchCommitteeAssignments(committeeTarget.id);
    } catch {
      setCommitteeError('Koneksi terganggu saat mencabut penugasan panitia.');
    } finally {
      setCommitteeBusyKey(null);
    }
  }

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: elections.length,
      active: 0,
      upcoming: 0,
      draft: 0,
      ended: 0,
    };
    for (const el of elections) {
      if (el.status in counts) counts[el.status] += 1;
    }
    return counts;
  }, [elections]);

  const visible = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return elections.filter((e) => {
      if (filterStatus !== 'all' && e.status !== filterStatus) return false;
      if (q && !e.title.toLowerCase().includes(q) && !(e.description || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [elections, filterStatus, searchQuery]);

  if (!loading && pageError && elections.length === 0) {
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
                    : 'Gagal Memuat Manajemen Pemilihan'}
              </h2>
              <p className="text-sm text-slate-600 break-words">{pageError}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isUnauth ? (
              <Link
                href="/login?next=/portal/evoting/pemilihan"
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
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
                onClick={() => void load(false)}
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
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl w-full overflow-x-hidden mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <CalendarRange className="w-6 h-6 text-blue-600 shrink-0" />
            <span className="truncate">Manajemen Pemilihan</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Kelola jadwal pemilihan, mode kandidat, bobot poin per kelas/unit, dan penugasan panitia.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={refreshing || loading}
            aria-busy={refreshing}
            className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Memperbarui...' : 'Refresh'}
          </button>
          {canCreate && (
            <button
              type="button"
              onClick={openCreate}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              <Plus className="w-4 h-4" />
              Buat Pemilihan Baru
            </button>
          )}
        </div>
      </div>

      {/* Feedback Notice / Refresh Error */}
      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.type === 'error'
              ? 'border-red-200 bg-red-50 text-red-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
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
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {pageError && elections.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={() => void load(true)}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Filter Chip + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(['all', 'active', 'upcoming', 'draft', 'ended'] as const).map((st) => {
            const label = st === 'all' ? 'Semua' : STATUS_META[st].label;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setFilterStatus(st)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  filterStatus === st
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300'
                }`}
              >
                {label} ({statusCounts[st] ?? 0})
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari judul pemilihan..."
            aria-label="Cari judul pemilihan"
            className="w-full min-h-[40px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <PageSkeleton />
      ) : visible.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2 shadow-xs">
          <p className="text-sm font-semibold text-slate-700">
            {searchQuery.trim() || filterStatus !== 'all'
              ? 'Tidak ada pemilihan yang sesuai filter atau pencarian.'
              : 'Belum ada jadwal pemilihan dalam wewenang Anda.'}
          </p>
          {(searchQuery.trim() || filterStatus !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setFilterStatus('all');
                setSearchQuery('');
              }}
              className="text-xs font-semibold text-blue-600 hover:underline"
            >
              Reset Filter
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {visible.map((el) => {
            const stMeta = STATUS_META[el.status] || {
              label: el.status,
              badge: 'bg-slate-100 text-slate-700',
            };
            const isStatusBusy = statusBusyId === el.id;

            return (
              <div
                key={el.id}
                className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 space-y-4 shadow-xs"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base sm:text-lg font-bold text-slate-900 break-words">
                        {el.title}
                      </h2>
                      <span
                        className={`text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full shrink-0 ${stMeta.badge}`}
                      >
                        {stMeta.label}
                      </span>
                      <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 shrink-0">
                        Peran: {formatRoleLabel(el.effectiveRole)}
                      </span>
                      <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 shrink-0">
                        {el.candidate_mode === 'pair' ? 'Mode Pasangan' : 'Mode Tunggal'}
                      </span>
                      {el.use_class_points && (
                        <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-violet-50 text-violet-700 shrink-0">
                          Bobot Poin Aktif
                        </span>
                      )}
                      {el.show_result_public && (
                        <span className="text-[11px] font-bold uppercase px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 shrink-0">
                          Hasil Publik
                        </span>
                      )}
                    </div>
                    {el.description && (
                      <p className="text-sm text-slate-500 break-words">{el.description}</p>
                    )}
                    <p className="text-xs text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5">
                      <span>
                        Jadwal: {formatDateTimeId(el.start_date)} — {formatDateTimeId(el.end_date)}
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="tabular-nums">
                        Kandidat: <b className="text-slate-700">{el.candidateCount}</b>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="tabular-nums">
                        Pemilih: <b className="text-slate-700">{el.voterCount}</b>
                      </span>
                      <span className="text-slate-300">·</span>
                      <span className="tabular-nums">
                        Suara: <b className="text-slate-700">{el.voteCount}</b>
                      </span>
                    </p>
                  </div>

                  {el.canManage && (
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openCommitteeModal(el)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <Users className="w-3.5 h-3.5 text-blue-600" />
                        Panitia
                      </button>
                      <button
                        type="button"
                        onClick={() => void openPointsModal(el)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <Scale className="w-3.5 h-3.5 text-violet-600" />
                        Bobot Poin
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(el)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => requestDelete(el)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-red-200 hover:bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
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
                        type="button"
                        disabled={isStatusBusy}
                        onClick={() => handleQuickStatus(el, st)}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold transition disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                          el.status === st
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {idx + 1}. {STATUS_META[st].label}
                      </button>
                    ))}
                    {isStatusBusy && (
                      <Loader2 className="w-4 h-4 animate-spin text-blue-600 ml-1" />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Tambah / Edit Pemilihan */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="election-form-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeFormModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-xl w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <h3 id="election-form-modal-title" className="text-base sm:text-lg font-bold text-slate-900 truncate">
                {editing ? 'Edit Pemilihan' : 'Buat Pemilihan Baru'}
              </h3>
              <button
                type="button"
                onClick={closeFormModal}
                disabled={saving}
                aria-label="Tutup form pemilihan"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveElection} className="flex flex-col min-h-0 flex-1">
              <div className="p-5 overflow-y-auto space-y-4 text-sm">
                {formError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                  >
                    {formError}
                  </div>
                )}

                <div>
                  <label htmlFor="el-title" className="block font-semibold text-slate-700 mb-1">
                    Judul Pemilihan <span className="text-red-500">*</span>
                  </label>
                  <input
                    id="el-title"
                    required
                    minLength={5}
                    maxLength={120}
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="Contoh: Pemilihan Ketua OSIM Periode 2026/2027"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label htmlFor="el-desc" className="block font-semibold text-slate-700 mb-1">
                    Deskripsi
                  </label>
                  <textarea
                    id="el-desc"
                    rows={2}
                    maxLength={500}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="el-start" className="block font-semibold text-slate-700 mb-1">
                      Mulai <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="el-start"
                      type="datetime-local"
                      required
                      value={form.startDate}
                      onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label htmlFor="el-end" className="block font-semibold text-slate-700 mb-1">
                      Selesai <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="el-end"
                      type="datetime-local"
                      required
                      value={form.endDate}
                      onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="el-mode" className="block font-semibold text-slate-700 mb-1">
                      Mode Kandidat
                    </label>
                    <select
                      id="el-mode"
                      value={form.candidateMode}
                      onChange={(e) =>
                        setForm({ ...form, candidateMode: e.target.value as EvotingCandidateMode })
                      }
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="pair">Pasangan (Ketua & Wakil)</option>
                      <option value="single">Tunggal (1 Calon per No. Urut)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="el-status" className="block font-semibold text-slate-700 mb-1">
                      Status
                    </label>
                    <select
                      id="el-status"
                      value={form.status}
                      onChange={(e) =>
                        setForm({ ...form, status: e.target.value as EvotingElectionStatus })
                      }
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="draft">Draf</option>
                      <option value="upcoming">Terjadwal</option>
                      <option value="active">Berlangsung</option>
                      <option value="ended">Selesai</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-2.5 pt-1">
                  <label className="flex items-start gap-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isActive}
                      onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span>Jadwal Aktif (diizinkan tampil & auto-activate sesuai waktu)</span>
                  </label>
                  <label className="flex items-start gap-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.showResultPublic}
                      onChange={(e) => setForm({ ...form, showResultPublic: e.target.checked })}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span>
                      Publikasikan Hasil Pemilihan ini (bersama toggle global ALLOW_PUBLIC_RESULT)
                    </span>
                  </label>
                  <label className="flex items-start gap-2.5 text-xs font-medium text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.useClassPoints}
                      onChange={(e) => setForm({ ...form, useClassPoints: e.target.checked })}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <span>Aktifkan Sistem Bobot Poin per Kelas / Unit</span>
                  </label>
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={closeFormModal}
                  disabled={saving}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {saving ? 'Menyimpan...' : 'Simpan Pemilihan'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Bobot Poin per Kelas */}
      {pointsTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="points-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closePointsModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-lg w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <h3 id="points-modal-title" className="font-bold text-slate-900 truncate">
                Bobot Poin — {pointsTarget.title}
              </h3>
              <button
                type="button"
                onClick={closePointsModal}
                disabled={savingPoints}
                aria-label="Tutup modal bobot poin"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3.5 text-sm">
              {pointsError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                >
                  {pointsError}
                </div>
              )}

              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <input
                  placeholder="Nama Kelas/Unit (mis. GTK, X-A)"
                  value={newClassKey}
                  onChange={(e) => setNewClassKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddClassPoint();
                    }
                  }}
                  className="flex-1 min-w-[160px] min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <input
                  type="number"
                  min={1}
                  max={9999}
                  value={newClassVal}
                  onChange={(e) => setNewClassVal(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddClassPoint();
                    }
                  }}
                  aria-label="Nilai bobot poin"
                  className="w-24 min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs text-right font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={handleAddClassPoint}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold shrink-0"
                >
                  Tambah
                </button>
              </div>

              {loadingPoints ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                  Memuat daftar kelas pemilih...
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {Object.entries(pointsMap).length === 0 ? (
                    <p className="p-4 text-xs text-slate-500 text-center">
                      Belum ada kelas/unit. Tambahkan pemilih terlebih dahulu atau input manual di
                      atas.
                    </p>
                  ) : (
                    Object.entries(pointsMap).map(([cls, val]) => (
                      <div
                        key={cls}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                      >
                        <span className="font-medium text-slate-800 text-xs sm:text-sm min-w-0 break-words">
                          {cls}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <input
                            type="number"
                            min={1}
                            max={9999}
                            value={val}
                            aria-label={`Bobot poin ${cls}`}
                            onChange={(e) =>
                              setPointsMap((p) => ({
                                ...p,
                                [cls]: Math.max(1, Math.min(9999, Number(e.target.value) || 1)),
                              }))
                            }
                            className="w-24 min-h-[36px] rounded-lg border border-slate-300 px-2.5 py-1 text-right text-xs font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setPointsMap((prev) => {
                                const next = { ...prev };
                                delete next[cls];
                                return next;
                              })
                            }
                            aria-label={`Hapus bobot kelas ${cls}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={closePointsModal}
                disabled={savingPoints}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Tutup
              </button>
              <button
                type="button"
                onClick={() => void handleSavePoints()}
                disabled={savingPoints}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold disabled:opacity-60 inline-flex items-center justify-center gap-2"
              >
                {savingPoints && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {savingPoints ? 'Menyimpan...' : 'Simpan & Aktifkan Bobot Poin'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Manajemen Panitia Per Pemilihan */}
      {committeeTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="committee-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCommitteeModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-xl w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <h3 id="committee-modal-title" className="font-bold text-slate-900 truncate">
                Panitia — {committeeTarget.title}
              </h3>
              <button
                type="button"
                onClick={closeCommitteeModal}
                disabled={Boolean(committeeBusyKey)}
                aria-label="Tutup modal panitia"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-sm">
              {committeeError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                >
                  {committeeError}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <input
                  placeholder="Cari nama/email akun SIMMS (GTK atau Siswa OSIM)..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void searchSimmsUsers();
                    }
                  }}
                  className="w-full sm:flex-1 sm:min-w-[200px] min-w-0 min-h-[40px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <select
                  value={assignRole}
                  onChange={(e) => setAssignRole(e.target.value as EvotingCommitteeRole)}
                  aria-label="Peran panitia yang ditugaskan"
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="ketua_panitia">Ketua Panitia</option>
                  <option value="panitia">Panitia (PIN Gate)</option>
                  <option value="viewer">Pemantau</option>
                </select>
                <button
                  type="button"
                  onClick={() => void searchSimmsUsers()}
                  disabled={searchingUsers}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-60"
                >
                  {searchingUsers ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  Cari
                </button>
              </div>

              {hasSearchedUsers && userResults.length === 0 && !searchingUsers && (
                <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-3 text-center">
                  Tidak ada akun SIMMS aktif yang cocok dengan pencarian tersebut.
                </p>
              )}

              {userResults.length > 0 && (
                <div className="border border-blue-200 bg-blue-50/40 rounded-xl divide-y divide-blue-100">
                  {userResults.map((u) => {
                    const isAssigning = committeeBusyKey === `assign:${u.userId}`;
                    return (
                      <div
                        key={u.userId}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900 text-xs truncate">
                            {u.fullName}
                          </p>
                          <p className="text-[11px] text-slate-500 break-all">
                            {u.email} · Role SIMMS: {u.primaryRole}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(committeeBusyKey)}
                          onClick={() => void assignCommitteeUser(u.userId)}
                          className="min-h-[36px] inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                        >
                          {isAssigning ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <UserPlus className="w-3.5 h-3.5" />
                          )}
                          Tugaskan
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div>
                <p className="text-xs font-bold uppercase text-slate-500 mb-2">
                  Panitia Ditugaskan ({assignments.length})
                </p>
                {loadingCommittee ? (
                  <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500 border border-slate-200 rounded-xl">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                    Memuat daftar panitia...
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                    {assignments.length === 0 ? (
                      <p className="p-4 text-xs text-slate-500 text-center">
                        Belum ada panitia khusus ditugaskan.
                      </p>
                    ) : (
                      assignments.map((a) => {
                        const isRemoving = committeeBusyKey === `remove:${a.id}`;
                        return (
                          <div
                            key={a.id}
                            className="px-3.5 py-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 text-xs truncate">
                                {a.user_name_snapshot}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Peran eVoting:{' '}
                                <b className="text-blue-700">{formatRoleLabel(a.role)}</b> · Akun:{' '}
                                {a.user_role_snapshot}
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={Boolean(committeeBusyKey)}
                              onClick={() => void removeCommittee(a.id)}
                              className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50 shrink-0"
                            >
                              {isRemoving ? 'Mencabut...' : 'Cabut'}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50/70 flex justify-end shrink-0">
              <button
                type="button"
                onClick={closeCommitteeModal}
                disabled={Boolean(committeeBusyKey)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Force Delete Superadmin */}
      {forceDeleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="force-delete-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeForceDeleteModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div
                id="force-delete-modal-title"
                className="flex items-center gap-2 text-red-600 font-bold text-sm sm:text-base min-w-0"
              >
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <span className="truncate">Force Delete Pemilihan (Superadmin)</span>
              </div>
              <button
                type="button"
                onClick={closeForceDeleteModal}
                disabled={forceDeleting}
                aria-label="Tutup dialog force delete"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3.5 text-sm">
              <p className="text-slate-600">
                Pemilihan ini sudah memiliki <b>{forceDeleteTarget.voteCount}</b> suara. Ketik ulang
                judul persisnya untuk menghapus permanen:
              </p>
              <p className="text-xs font-mono bg-slate-100 p-2.5 rounded-lg text-slate-800 break-words select-all">
                {forceDeleteTarget.title}
              </p>
              <input
                value={forceDeleteConfirm}
                onChange={(e) => setForceDeleteConfirm(e.target.value)}
                placeholder="Ketik judul pemilihan di sini..."
                aria-label="Ketik judul pemilihan untuk konfirmasi force delete"
                className="w-full min-h-[42px] rounded-xl border border-red-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
              />
              {forceDeleteError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                >
                  {forceDeleteError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={closeForceDeleteModal}
                disabled={forceDeleting}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleForceDelete()}
                disabled={
                  forceDeleting ||
                  forceDeleteConfirm.trim() !== forceDeleteTarget.title.trim()
                }
                className="min-h-[42px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-slate-300 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                {forceDeleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {forceDeleting ? 'Menghapus...' : 'Hapus Permanen'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Aksi (Hapus Pemilihan / Akhiri Pemilihan) */}
      {confirmDialog && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-action-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeConfirmDialog();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div
                id="confirm-action-modal-title"
                className={`flex items-center gap-2 font-bold text-sm sm:text-base min-w-0 ${
                  confirmDialog.tone === 'danger' ? 'text-red-600' : 'text-amber-700'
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
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 shrink-0"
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
                onClick={() => void handleConfirmDialogSubmit()}
                disabled={confirmBusy}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-white text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60 ${
                  confirmDialog.tone === 'danger'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-amber-600 hover:bg-amber-700'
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
