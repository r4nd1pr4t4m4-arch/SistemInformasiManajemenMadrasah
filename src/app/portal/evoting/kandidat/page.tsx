'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Expand,
  Loader2,
  LogIn,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  EvotingCandidatePhoto,
  resolveEvotingImageSrc,
  resolveEvotingLightboxImageSrc,
} from '@/components/evoting/evoting-media';
import {
  EvotingPhotoLightbox,
  type EvotingLightboxSlide,
} from '@/components/evoting/evoting-photo-lightbox';
import { LightboxTooltip } from '@/components/ui/lightbox-tooltip';
import { EvotingRichTextEditor } from '@/components/evoting/evoting-rich-text';
import { stripHtmlToPlainText } from '@/lib/security/rich-text';

interface ElectionOption {
  id: string;
  title: string;
  candidate_mode: 'pair' | 'single';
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

const ALLOWED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const INITIAL_FORM = {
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
};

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

function CandidateGridSkeleton() {
  return (
    <div
      className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 animate-pulse"
      role="status"
      aria-label="Memuat daftar kandidat"
    >
      {[0, 1, 2].map((idx) => (
        <div
          key={idx}
          className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs"
        >
          <div className="h-44 bg-slate-200" />
          <div className="p-4 space-y-2.5">
            <div className="h-5 w-44 bg-slate-200 rounded" />
            <div className="h-3.5 w-28 bg-slate-100 rounded" />
            <div className="h-8 w-full bg-slate-100 rounded" />
          </div>
        </div>
      ))}
      <span className="sr-only">Memuat daftar kandidat...</span>
    </div>
  );
}

export default function PortalEvotingCandidatesPage() {
  const [elections, setElections] = useState<ElectionOption[]>([]);
  const [selectedElectionId, setSelectedElectionId] = useState('');
  const [candidates, setCandidates] = useState<CandidateRow[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loadingElections, setLoadingElections] = useState(true);
  const [loadingCandidates, setLoadingCandidates] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pageError, setPageError] = useState('');
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Modal Tambah / Edit Kandidat
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CandidateRow | null>(null);
  const [uploadingField, setUploadingField] = useState<'main' | 'pair' | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [form, setForm] = useState(INITIAL_FORM);
  const [formLightboxOpen, setFormLightboxOpen] = useState(false);
  const [formLightboxIndex, setFormLightboxIndex] = useState(0);

  // Modal Konfirmasi Hapus Kandidat
  const [deleteTarget, setDeleteTarget] = useState<CandidateRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const electionsAbortRef = useRef<AbortController | null>(null);
  const candidatesAbortRef = useRef<AbortController | null>(null);
  const candidatesSeqRef = useRef(0);
  const saveLockRef = useRef(false);
  const deleteLockRef = useRef(false);

  const handleUnauthorized = useCallback(() => {
    setFormLightboxOpen(false);
    setModalOpen(false);
    setEditing(null);
    setDeleteTarget(null);
    setElections([]);
    setCandidates([]);
    setCanManage(false);
    setErrorStatus(401);
    setPageError('Sesi Anda telah berakhir. Silakan login kembali ke Portal SIMMS.');
  }, []);

  const closeFormModal = useCallback(() => {
    if (saving || uploadingField) return;
    setModalOpen(false);
    setEditing(null);
    setErrorMsg('');
  }, [saving, uploadingField]);

  const closeDeleteModal = useCallback(() => {
    if (deleting) return;
    setDeleteTarget(null);
    setDeleteError('');
  }, [deleting]);

  useModalLifecycle(modalOpen, saving || Boolean(uploadingField), closeFormModal);
  useModalLifecycle(Boolean(deleteTarget), deleting, closeDeleteModal);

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
                ? 'Anda tidak memiliki izin mengakses halaman Manajemen Kandidat.'
                : 'Gagal memuat daftar pemilihan.')
        );
        return;
      }
      const list = d.elections || [];
      setElections(list);
      setSelectedElectionId((prev) =>
        prev && list.some((e) => e.id === prev) ? prev : list[0]?.id || ''
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setPageError('Koneksi terganggu saat memuat daftar pemilihan.');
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
      candidatesAbortRef.current?.abort();
    };
  }, [loadElections]);

  const loadCandidates = useCallback(
    async (isRefresh = false) => {
      if (!selectedElectionId) {
        setCandidates([]);
        setCanManage(false);
        return;
      }
      candidatesAbortRef.current?.abort();
      const controller = new AbortController();
      candidatesAbortRef.current = controller;
      const seq = ++candidatesSeqRef.current;

      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoadingCandidates(true);
        setCanManage(false);
      }
      setPageError('');
      setErrorStatus(null);

      try {
        const res = await fetch(
          `/api/evoting/admin/candidates?electionId=${encodeURIComponent(selectedElectionId)}`,
          { cache: 'no-store', signal: controller.signal }
        );
        if (seq !== candidatesSeqRef.current) return;

        const d = await parseJsonSafe<{
          candidates?: CandidateRow[];
          canManage?: boolean;
          error?: string;
        }>(res);

        if (res.status === 401) {
          handleUnauthorized();
          return;
        }
        if (!res.ok || !d) {
          setErrorStatus(res.status);
          setPageError(d?.error || 'Gagal memuat daftar kandidat.');
          setCandidates([]);
          setCanManage(false);
          return;
        }

        setCandidates(d.candidates || []);
        setCanManage(Boolean(d.canManage));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== candidatesSeqRef.current) return;
        setPageError('Koneksi terganggu saat memuat daftar kandidat.');
      } finally {
        if (seq === candidatesSeqRef.current) {
          setLoadingCandidates(false);
          setRefreshing(false);
        }
      }
    },
    [selectedElectionId, handleUnauthorized]
  );

  useEffect(() => {
    if (!selectedElectionId) return;
    const timer = window.setTimeout(() => {
      void loadCandidates(false);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedElectionId, loadCandidates]);

  const currentElection = useMemo(
    () => elections.find((e) => e.id === selectedElectionId) || null,
    [elections, selectedElectionId]
  );
  const isPairMode = currentElection?.candidate_mode !== 'single';

  const visibleCandidates = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter((c) => {
      return (
        c.name.toLowerCase().includes(q) ||
        (c.pair_name || '').toLowerCase().includes(q) ||
        (c.class_name || '').toLowerCase().includes(q) ||
        (c.pair_class_name || '').toLowerCase().includes(q) ||
        String(c.order_number).includes(q)
      );
    });
  }, [candidates, searchQuery]);

  function openCreate() {
    if (!canManage || !selectedElectionId) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin menambah kandidat.' });
      return;
    }
    setFormLightboxOpen(false);
    setEditing(null);
    setErrorMsg('');
    setForm(INITIAL_FORM);
    setModalOpen(true);
  }

  function openEdit(c: CandidateRow) {
    if (!canManage) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin mengubah kandidat.' });
      return;
    }
    setFormLightboxOpen(false);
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

  async function handleUploadPhoto(
    target: 'main' | 'pair',
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    // Reset input value agar file yang sama dapat dipilih ulang bila retry
    e.target.value = '';
    if (!file || !selectedElectionId || !canManage || uploadingField) return;

    if (!ALLOWED_IMAGE_MIME.has(file.type)) {
      setErrorMsg('Format foto harus JPG, PNG, atau WebP.');
      return;
    }
    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      setErrorMsg('Ukuran foto maksimal 5 MB.');
      return;
    }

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
      const d = await parseJsonSafe<{ photoUrl?: string; photoR2Key?: string; error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok || !d?.photoUrl || !d?.photoR2Key) {
        setErrorMsg(d?.error || 'Upload foto gagal.');
        return;
      }
      if (target === 'main') {
        setForm((f) => ({ ...f, photoUrl: d.photoUrl!, photoR2Key: d.photoR2Key! }));
      } else {
        setForm((f) => ({ ...f, pairPhotoUrl: d.photoUrl!, pairPhotoR2Key: d.photoR2Key! }));
      }
    } catch {
      setErrorMsg('Koneksi terganggu saat mengunggah foto.');
    } finally {
      setUploadingField(null);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (uploadingField || saveLockRef.current) return;
    if (!canManage || !selectedElectionId) {
      setErrorMsg('Anda tidak memiliki izin menyimpan kandidat.');
      return;
    }

    const trimmedName = form.name.trim();
    if (trimmedName.length < 2) {
      setErrorMsg('Nama kandidat minimal 2 karakter.');
      return;
    }
    if (trimmedName.length > 120) {
      setErrorMsg('Nama kandidat maksimal 120 karakter.');
      return;
    }

    let parsedOrder: number | undefined;
    if (form.orderNumber.trim() !== '') {
      const num = Number.parseInt(form.orderNumber, 10);
      if (!Number.isFinite(num) || num < 1 || num > 99) {
        setErrorMsg('Nomor urut harus berupa angka antara 1 sampai 99.');
        return;
      }
      parsedOrder = num;
    }

    saveLockRef.current = true;
    setSaving(true);
    setErrorMsg('');
    try {
      const payload = {
        electionId: selectedElectionId,
        orderNumber: parsedOrder,
        isEmptyBox: form.isEmptyBox,
        name: trimmedName,
        className: form.isEmptyBox ? '' : form.className.trim(),
        photoUrl: form.isEmptyBox ? '' : form.photoUrl,
        photoR2Key: form.isEmptyBox ? '' : form.photoR2Key,
        pairName: !form.isEmptyBox && isPairMode ? form.pairName.trim() : '',
        pairClassName: !form.isEmptyBox && isPairMode ? form.pairClassName.trim() : '',
        pairPhotoUrl: !form.isEmptyBox && isPairMode ? form.pairPhotoUrl : '',
        pairPhotoR2Key: !form.isEmptyBox && isPairMode ? form.pairPhotoR2Key : '',
        vision: form.vision.trim(),
        mission: form.mission.trim(),
        programs: form.programs.trim(),
        additionalInfo: form.additionalInfo.trim(),
        isActive: form.isActive,
      };
      const url = editing
        ? `/api/evoting/admin/candidates/${encodeURIComponent(editing.id)}`
        : '/api/evoting/admin/candidates';
      const res = await fetch(url, {
        method: editing ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setErrorMsg(d?.error || 'Gagal menyimpan kandidat.');
        return;
      }
      const wasEditing = Boolean(editing);
      setModalOpen(false);
      setEditing(null);
      setNotice({
        type: 'success',
        text: wasEditing ? 'Perubahan kandidat berhasil disimpan.' : 'Kandidat baru berhasil ditambahkan.',
      });
      await loadCandidates(true);
    } catch {
      setErrorMsg('Koneksi terganggu saat menyimpan kandidat.');
    } finally {
      saveLockRef.current = false;
      setSaving(false);
    }
  }

  function requestDelete(c: CandidateRow) {
    if (!canManage) {
      setNotice({ type: 'error', text: 'Anda tidak memiliki izin menghapus kandidat.' });
      return;
    }
    setDeleteTarget(c);
    setDeleteError('');
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || !canManage || deleteLockRef.current) return;
    deleteLockRef.current = true;
    setDeleting(true);
    setDeleteError('');
    try {
      const res = await fetch(
        `/api/evoting/admin/candidates/${encodeURIComponent(deleteTarget.id)}`,
        { method: 'DELETE' }
      );
      const d = await parseJsonSafe<{ error?: string }>(res);
      if (res.status === 401) {
        handleUnauthorized();
        return;
      }
      if (!res.ok) {
        setDeleteError(d?.error || 'Gagal menghapus kandidat.');
        return;
      }
      const deletedName = deleteTarget.name;
      setDeleteTarget(null);
      setNotice({ type: 'success', text: `Kandidat "${deletedName}" berhasil dihapus.` });
      await loadCandidates(true);
    } catch {
      setDeleteError('Koneksi terganggu saat menghapus kandidat.');
    } finally {
      deleteLockRef.current = false;
      setDeleting(false);
    }
  }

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
                    : 'Gagal Memuat Manajemen Kandidat'}
              </h2>
              <p className="text-sm text-slate-600 break-words">{pageError}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {isUnauth ? (
              <Link
                href="/login?next=/portal/evoting/kandidat"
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

  const isLoadingList = loadingElections || loadingCandidates;

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-7xl w-full overflow-x-hidden mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Users className="w-6 h-6 text-blue-600 shrink-0" />
            <span className="truncate">Manajemen Kandidat</span>
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Kelola paslon, calon tunggal, atau opsi Kotak Kosong beserta foto R2 & visi misi.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {selectedElectionId && (
            <button
              type="button"
              onClick={() => void loadCandidates(true)}
              disabled={refreshing || isLoadingList}
              aria-busy={refreshing}
              className="min-h-[42px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Memperbarui...' : 'Refresh'}
            </button>
          )}
          {canManage && selectedElectionId && (
            <button
              type="button"
              onClick={openCreate}
              className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              <Plus className="w-4 h-4" />
              Tambah Kandidat
            </button>
          )}
        </div>
      </div>

      {/* Feedback Banner */}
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
            onClick={() => void loadCandidates(true)}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Coba Lagi
          </button>
        </div>
      )}

      {/* Selector Pemilihan + Pencarian Kandidat */}
      {elections.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col md:flex-row md:items-center gap-3 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-1 min-w-0">
            <label
              htmlFor="candidate-election-select"
              className="text-xs font-bold text-slate-600 uppercase shrink-0"
            >
              Pilih Pemilihan:
            </label>
            <select
              id="candidate-election-select"
              value={selectedElectionId}
              onChange={(e) => {
                setSelectedElectionId(e.target.value);
                setSearchQuery('');
                setNotice(null);
              }}
              className="w-full sm:flex-1 min-w-0 min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {elections.map((el) => (
                <option key={el.id} value={el.id}>
                  {el.title} ({el.candidate_mode === 'pair' ? 'Pasangan' : 'Tunggal'})
                </option>
              ))}
            </select>
          </div>

          <div className="relative w-full md:w-64 shrink-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari nama, kelas, no. urut..."
              aria-label="Cari kandidat"
              className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      )}

      {/* Daftar Kandidat */}
      {isLoadingList ? (
        <CandidateGridSkeleton />
      ) : elections.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2 shadow-xs">
          <p className="text-sm font-semibold text-slate-700">
            Belum ada jadwal pemilihan dalam wewenang Anda.
          </p>
          <p className="text-xs text-slate-500">
            Buat pemilihan terlebih dahulu pada halaman Manajemen Pemilihan.
          </p>
        </div>
      ) : visibleCandidates.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2 shadow-xs">
          <p className="text-sm font-semibold text-slate-700">
            {searchQuery.trim()
              ? 'Tidak ada kandidat yang sesuai kata kunci pencarian.'
              : 'Belum ada kandidat pada pemilihan ini.'}
          </p>
          {searchQuery.trim() && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="text-xs font-semibold text-blue-600 hover:underline"
            >
              Reset Pencarian
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {visibleCandidates.map((c) => (
            <div
              key={c.id}
              className={`bg-white rounded-2xl border overflow-hidden shadow-xs flex flex-col ${
                c.is_active ? 'border-slate-200' : 'border-slate-200 opacity-75'
              }`}
            >
              <div className="relative bg-slate-100">
                <span className="absolute top-3 left-3 z-10 bg-blue-600 text-white text-xs font-bold px-3 py-1 rounded-full shadow-xs">
                  No. {c.order_number}
                </span>
                {!c.is_active && (
                  <span className="absolute top-3 right-3 z-10 bg-slate-900/80 text-white text-[10px] font-bold uppercase px-2.5 py-1 rounded-full">
                    Nonaktif
                  </span>
                )}
                <EvotingCandidatePhoto
                  isEmptyBox={c.is_empty_box}
                  isPair={isPairMode && Boolean(c.pair_name)}
                  name={c.name}
                  photoUrl={c.photo_url}
                  pairName={c.pair_name}
                  pairPhotoUrl={c.pair_photo_url}
                  orderNumber={c.order_number}
                  heightClass="h-44"
                />
              </div>

              <div className="p-4 flex-1 flex flex-col min-w-0">
                <h3 className="font-bold text-slate-900 break-words">
                  {c.name}
                  {isPairMode && c.pair_name ? ` & ${c.pair_name}` : ''}
                </h3>
                {!c.is_empty_box && (c.class_name || (isPairMode && c.pair_class_name)) && (
                  <p className="text-xs text-slate-500 mt-0.5 break-words">
                    {c.class_name || '-'}
                    {isPairMode && c.pair_class_name ? ` / ${c.pair_class_name}` : ''}
                  </p>
                )}
                {(() => {
                  const visionPlain = stripHtmlToPlainText(c.vision);
                  return visionPlain ? (
                    <p className="text-xs text-slate-600 mt-2 line-clamp-2 break-words">
                      {visionPlain}
                    </p>
                  ) : null;
                })()}
                <div className="mt-auto pt-4 flex items-center justify-end gap-2">
                  {canManage ? (
                    <>
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => requestDelete(c)}
                        className="min-h-[38px] inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-xl border border-red-200 text-red-600 hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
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
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="candidate-form-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeFormModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-3xl w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <h3
                id="candidate-form-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 truncate"
              >
                {editing ? 'Edit Kandidat' : 'Tambah Kandidat'}
              </h3>
              <button
                type="button"
                onClick={closeFormModal}
                disabled={saving || Boolean(uploadingField)}
                aria-label="Tutup form kandidat"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="flex flex-col min-h-0 flex-1">
              <div className="p-4 sm:p-5 overflow-y-auto overflow-x-hidden space-y-4 text-sm min-w-0">
                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                  >
                    {errorMsg}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={form.isEmptyBox}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          isEmptyBox: e.target.checked,
                          name: e.target.checked && !form.name.trim() ? 'Kotak Kosong' : form.name,
                        })
                      }
                    />
                    Tandai sebagai Kotak Kosong (tanpa foto orang / kelas)
                  </label>
                  <div className="flex items-center gap-2">
                    <label htmlFor="cand-order" className="text-xs font-semibold text-slate-600">
                      No. Urut:
                    </label>
                    <input
                      id="cand-order"
                      type="number"
                      min={1}
                      max={99}
                      placeholder="Auto"
                      value={form.orderNumber}
                      onChange={(e) => setForm({ ...form, orderNumber: e.target.value })}
                      className="w-20 min-h-[36px] rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="cand-name" className="block font-semibold text-slate-700 mb-1">
                      {form.isEmptyBox
                        ? 'Label Kotak Kosong'
                        : isPairMode
                          ? 'Nama Calon Ketua'
                          : 'Nama Calon'}{' '}
                      <span className="text-red-500">*</span>
                    </label>
                    <input
                      id="cand-name"
                      required
                      minLength={2}
                      maxLength={120}
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  {!form.isEmptyBox && (
                    <div>
                      <label htmlFor="cand-class" className="block font-semibold text-slate-700 mb-1">
                        Kelas / Unit
                      </label>
                      <input
                        id="cand-class"
                        maxLength={60}
                        value={form.className}
                        onChange={(e) => setForm({ ...form, className: e.target.value })}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  )}
                </div>

                {!form.isEmptyBox && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1.5">
                      Foto Calon Utama (JPG/PNG/WebP, maks. 5 MB)
                    </label>
                    <div className="flex flex-wrap items-center gap-3">
                      {form.photoUrl && (
                        <LightboxTooltip label="Perbesar foto utama" side="top">
                          <button
                            type="button"
                            onClick={() => {
                              setFormLightboxIndex(0);
                              setFormLightboxOpen(true);
                            }}
                            onContextMenu={(e) => e.preventDefault()}
                            aria-label="Perbesar pratinjau foto calon utama"
                            className="group relative w-14 h-14 rounded-xl bg-slate-50 border border-slate-200 p-1 flex items-center justify-center overflow-hidden shrink-0 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={resolveEvotingImageSrc(form.photoUrl)}
                              alt="Pratinjau foto utama"
                              draggable={false}
                              onContextMenu={(e) => e.preventDefault()}
                              className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-105"
                            />
                            <span
                              aria-hidden="true"
                              className="pointer-events-none absolute right-1 bottom-1 inline-flex h-5 w-5 items-center justify-center rounded-md bg-slate-900/70 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"
                            >
                              <Expand className="h-3 w-3" />
                            </span>
                          </button>
                        </LightboxTooltip>
                      )}
                      <label
                        className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-semibold cursor-pointer ${
                          uploadingField ? 'opacity-60 pointer-events-none' : ''
                        }`}
                      >
                        {uploadingField === 'main' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        {uploadingField === 'main'
                          ? 'Mengunggah...'
                          : form.photoUrl
                            ? 'Ganti Foto'
                            : 'Pilih Foto'}
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          disabled={Boolean(uploadingField)}
                          className="hidden"
                          onChange={(e) => void handleUploadPhoto('main', e)}
                        />
                      </label>
                      {form.photoUrl && (
                        <button
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, photoUrl: '', photoR2Key: '' }))}
                          className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50"
                        >
                          Hapus Foto
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {!form.isEmptyBox && isPairMode && (
                  <div className="border-t border-slate-100 pt-3.5 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label
                          htmlFor="cand-pair-name"
                          className="block font-semibold text-slate-700 mb-1"
                        >
                          Nama Calon Wakil
                        </label>
                        <input
                          id="cand-pair-name"
                          maxLength={120}
                          value={form.pairName}
                          onChange={(e) => setForm({ ...form, pairName: e.target.value })}
                          className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="cand-pair-class"
                          className="block font-semibold text-slate-700 mb-1"
                        >
                          Kelas / Unit Wakil
                        </label>
                        <input
                          id="cand-pair-class"
                          maxLength={60}
                          value={form.pairClassName}
                          onChange={(e) => setForm({ ...form, pairClassName: e.target.value })}
                          className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1.5">
                        Foto Calon Wakil (JPG/PNG/WebP, maks. 5 MB)
                      </label>
                      <div className="flex flex-wrap items-center gap-3">
                        {form.pairPhotoUrl && (
                          <LightboxTooltip label="Perbesar foto wakil" side="top">
                            <button
                              type="button"
                              onClick={() => {
                                setFormLightboxIndex(form.photoUrl ? 1 : 0);
                                setFormLightboxOpen(true);
                              }}
                              onContextMenu={(e) => e.preventDefault()}
                              aria-label="Perbesar pratinjau foto calon wakil"
                              className="group relative w-14 h-14 rounded-xl bg-slate-50 border border-slate-200 p-1 flex items-center justify-center overflow-hidden shrink-0 cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={resolveEvotingImageSrc(form.pairPhotoUrl)}
                                alt="Pratinjau foto wakil"
                                draggable={false}
                                onContextMenu={(e) => e.preventDefault()}
                                className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-105"
                              />
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute right-1 bottom-1 inline-flex h-5 w-5 items-center justify-center rounded-md bg-slate-900/70 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity"
                              >
                                <Expand className="h-3 w-3" />
                              </span>
                            </button>
                          </LightboxTooltip>
                        )}
                        <label
                          className={`min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 hover:bg-slate-50 text-xs font-semibold cursor-pointer ${
                            uploadingField ? 'opacity-60 pointer-events-none' : ''
                          }`}
                        >
                          {uploadingField === 'pair' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          {uploadingField === 'pair'
                            ? 'Mengunggah...'
                            : form.pairPhotoUrl
                              ? 'Ganti Foto Wakil'
                              : 'Pilih Foto Wakil'}
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp"
                            disabled={Boolean(uploadingField)}
                            className="hidden"
                            onChange={(e) => void handleUploadPhoto('pair', e)}
                          />
                        </label>
                        {form.pairPhotoUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              setForm((f) => ({ ...f, pairPhotoUrl: '', pairPhotoR2Key: '' }))
                            }
                            className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-semibold text-red-600 hover:bg-red-50"
                          >
                            Hapus Foto
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div className="space-y-4 pt-1 border-t border-slate-100">
                  <div>
                    <label
                      htmlFor="cand-vision"
                      className="block font-semibold text-slate-700 mb-1.5"
                    >
                      Visi
                    </label>
                    <EvotingRichTextEditor
                      key={`vision-${editing?.id || 'new'}`}
                      id="cand-vision"
                      ariaLabel="Visi kandidat"
                      placeholder="Tulis visi kandidat atau pasangan calon..."
                      minHeightClass="min-h-[88px]"
                      disabled={saving}
                      value={form.vision}
                      onChange={(html) => setForm((prev) => ({ ...prev, vision: html }))}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cand-mission"
                      className="block font-semibold text-slate-700 mb-1.5"
                    >
                      Misi
                    </label>
                    <EvotingRichTextEditor
                      key={`mission-${editing?.id || 'new'}`}
                      id="cand-mission"
                      ariaLabel="Misi kandidat"
                      placeholder="Tulis poin-poin misi (gunakan Numbering / Bullet agar rapi)..."
                      minHeightClass="min-h-[116px]"
                      disabled={saving}
                      value={form.mission}
                      onChange={(html) => setForm((prev) => ({ ...prev, mission: html }))}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cand-programs"
                      className="block font-semibold text-slate-700 mb-1.5"
                    >
                      Program Kerja
                    </label>
                    <EvotingRichTextEditor
                      key={`programs-${editing?.id || 'new'}`}
                      id="cand-programs"
                      ariaLabel="Program kerja kandidat"
                      placeholder="Tulis program kerja unggulan kandidat..."
                      minHeightClass="min-h-[116px]"
                      disabled={saving}
                      value={form.programs}
                      onChange={(html) => setForm((prev) => ({ ...prev, programs: html }))}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cand-additional-info"
                      className="block font-semibold text-slate-700 mb-1.5"
                    >
                      Informasi Tambahan (Opsional)
                    </label>
                    <EvotingRichTextEditor
                      key={`additional-${editing?.id || 'new'}`}
                      id="cand-additional-info"
                      ariaLabel="Informasi tambahan kandidat"
                      placeholder="Prestasi, pengalaman organisasi, slogan, atau catatan tambahan..."
                      minHeightClass="min-h-[88px]"
                      disabled={saving}
                      value={form.additionalInfo}
                      onChange={(html) => setForm((prev) => ({ ...prev, additionalInfo: html }))}
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={form.isActive}
                    onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                  />
                  Kandidat aktif (tampil di bilik pemungutan suara)
                </label>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={closeFormModal}
                  disabled={saving || Boolean(uploadingField)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving || Boolean(uploadingField)}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {saving ? 'Menyimpan...' : 'Simpan Kandidat'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Hapus Kandidat */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-candidate-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDeleteModal();
          }}
        >
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-md w-full max-h-[90dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div
                id="delete-candidate-modal-title"
                className="flex items-center gap-2 text-red-600 font-bold text-sm sm:text-base min-w-0"
              >
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <span className="truncate">Hapus Kandidat?</span>
              </div>
              <button
                type="button"
                onClick={closeDeleteModal}
                disabled={deleting}
                aria-label="Tutup dialog hapus kandidat"
                className="p-2 rounded-xl text-slate-400 hover:text-slate-600 hover:bg-slate-100 disabled:opacity-50 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-3 text-sm text-slate-600">
              <p className="break-words">
                Kandidat{' '}
                <strong className="text-slate-900">
                  No. {deleteTarget.order_number} — {deleteTarget.name}
                  {isPairMode && deleteTarget.pair_name ? ` & ${deleteTarget.pair_name}` : ''}
                </strong>{' '}
                akan dihapus permanen beserta foto penyimpanannya.
              </p>
              {deleteError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 font-medium"
                >
                  {deleteError}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50/70 flex flex-col-reverse sm:flex-row sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={closeDeleteModal}
                disabled={deleting}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
              >
                {deleting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {deleting ? 'Menghapus...' : 'Ya, Hapus Kandidat'}
              </button>
            </div>
          </div>
        </div>
      )}

      {modalOpen && (() => {
        const previewSlides: EvotingLightboxSlide[] = [];
        if (form.photoUrl) {
          previewSlides.push({
            src: resolveEvotingLightboxImageSrc(form.photoUrl),
            fallbackSrc: resolveEvotingImageSrc(form.photoUrl),
            name: form.name.trim() || 'Calon Utama',
            roleLabel: isPairMode ? 'Calon Utama' : undefined,
            orderNumber: form.orderNumber.trim() || undefined,
          });
        }
        if (isPairMode && form.pairPhotoUrl) {
          previewSlides.push({
            src: resolveEvotingLightboxImageSrc(form.pairPhotoUrl),
            fallbackSrc: resolveEvotingImageSrc(form.pairPhotoUrl),
            name: form.pairName.trim() || 'Calon Wakil',
            roleLabel: 'Calon Wakil',
            orderNumber: form.orderNumber.trim() || undefined,
          });
        }
        return (
          <EvotingPhotoLightbox
            open={formLightboxOpen}
            slides={previewSlides}
            initialIndex={formLightboxIndex}
            onClose={() => setFormLightboxOpen(false)}
          />
        );
      })()}
    </div>
  );
}
