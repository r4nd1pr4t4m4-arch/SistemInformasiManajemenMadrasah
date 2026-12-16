'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  BookOpen,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileSignature,
  Loader2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
  UserX,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type { AppRole } from '@/types/database';
import { ASSIGNABLE_APP_ROLES, PERMISSIONS } from '@/lib/auth/rbac';
import {
  clearPortalSessionCache,
  usePortalSession,
} from '@/lib/hooks/use-portal-session';
import { useApiQuery } from '@/lib/hooks/use-api-query';
import { useToast } from '@/components/providers/toast-provider';
import { Modal } from '@/components/ui/primitives';
import {
  AvatarChangeApprovalsTab,
  NameChangeApprovalsTab,
  type AccountStatus,
  type AvatarChangeRequest,
  type ManagedUser,
  type NameChangeRequest,
  type UserSummary,
} from '@/components/portal/akun/user-management-tabs';

const USER_PAGE_SIZE = 25;
const REJECT_NOTE_MAX_LEN = 500;

interface UsersApiResponse {
  users: ManagedUser[];
  summary: UserSummary;
  pagination?: {
    page: number;
    pageSize: number;
    totalCount: number;
    totalPages: number;
  };
  smtpConfigured: boolean;
}

interface BulkConfirmState {
  action: 'APPROVE' | 'DEACTIVATE' | 'UPDATE_ROLE';
  primaryRole?: AppRole;
}

export default function ManajemenPenggunaPage() {
  const router = useRouter();
  const { user: sessionUser, hasPermission } = usePortalSession();
  const canManage = hasPermission(PERMISSIONS.USER_MANAGEMENT_MANAGE);
  const isSuperadmin = hasPermission(['SUPERADMIN']);
  const currentUserId = sessionUser?.userId || null;
  const toast = useToast();

  const assignableRoles = useMemo(
    () =>
      isSuperadmin
        ? ASSIGNABLE_APP_ROLES
        : ASSIGNABLE_APP_ROLES.filter((r) => r.value !== 'SUPERADMIN'),
    [isSuperadmin]
  );

  const [activeTab, setActiveTab] = useState<'users' | 'name_changes' | 'avatar_changes'>('users');
  const [filterStatus, setFilterStatus] = useState<'ALL' | AccountStatus>('ALL');
  const [filterNameStatus, setFilterNameStatus] = useState<
    'ALL' | 'MENUNGGU' | 'DISETUJUI' | 'DITOLAK'
  >('ALL');
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [bulkRole, setBulkRole] = useState<AppRole>('GURU');
  const [bulkBusy, setBulkBusy] = useState(false);

  // Modals state
  const [rejectModalUser, setRejectModalUser] = useState<ManagedUser | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [confirmDeactivateUser, setConfirmDeactivateUser] = useState<ManagedUser | null>(null);
  const [confirmBulkAction, setConfirmBulkAction] = useState<BulkConfirmState | null>(null);
  const [rejectNameModalReq, setRejectNameModalReq] = useState<NameChangeRequest | null>(null);
  const [nameRejectNotes, setNameRejectNotes] = useState('');
  const [rejectAvatarModalReq, setRejectAvatarModalReq] = useState<AvatarChangeRequest | null>(
    null
  );
  const [avatarRejectNotes, setAvatarRejectNotes] = useState('');

  const isMountedRef = useRef(true);
  const redirectingRef = useRef(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const handleSessionExpired = useCallback(() => {
    if (redirectingRef.current) return;
    redirectingRef.current = true;
    clearPortalSessionCache();
    toast.error('Sesi login Anda telah berakhir. Mengalihkan ke halaman login...', {
      persistOnNavigate: true,
    });
    router.replace('/login?next=/portal/akun/manajemen-pengguna');
  }, [router, toast]);

  const usersUrl = useMemo(() => {
    const qs = new URLSearchParams({
      page: String(currentPage),
      pageSize: String(USER_PAGE_SIZE),
      status: filterStatus,
    });
    if (debouncedSearch) qs.set('q', debouncedSearch);
    return `/api/akun/manajemen-pengguna?${qs.toString()}`;
  }, [currentPage, filterStatus, debouncedSearch]);

  const {
    data: usersData,
    loading,
    error: usersError,
    refetch: loadUsers,
  } = useApiQuery<UsersApiResponse>(usersUrl, {
    staleTimeMs: 10_000,
    onError: (msg) => toast.error(msg),
  });

  const {
    data: nameReqData,
    loading: loadingRequests,
    error: nameReqError,
    refetch: loadNameRequests,
  } = useApiQuery<{ requests: NameChangeRequest[] }>('/api/akun/nama/persetujuan', {
    staleTimeMs: 15_000,
  });

  const {
    data: avatarReqData,
    loading: loadingAvatarRequests,
    error: avatarReqError,
    refetch: loadAvatarRequests,
  } = useApiQuery<{
    requests: AvatarChangeRequest[];
  }>('/api/akun/avatar/persetujuan', {
    staleTimeMs: 15_000,
  });

  const users = useMemo(() => usersData?.users || [], [usersData]);
  const summary: UserSummary = usersData?.summary || {
    total: 0,
    pending: 0,
    active: 0,
    inactive: 0,
    rejected: 0,
  };
  const totalPages = Math.max(1, Number(usersData?.pagination?.totalPages || 1));
  const totalFilteredUsers = Number(usersData?.pagination?.totalCount ?? users.length);
  const smtpConfigured = usersData?.smtpConfigured ?? true;
  const nameRequests = useMemo(() => nameReqData?.requests || [], [nameReqData]);
  const avatarRequests = useMemo(() => avatarReqData?.requests || [], [avatarReqData]);

  const canModifyTargetUser = useCallback(
    (u: ManagedUser) => {
      if (!canManage) return false;
      if (currentUserId && u.id === currentUserId) return false;
      if (!isSuperadmin && u.primary_role === 'SUPERADMIN') return false;
      return true;
    },
    [canManage, currentUserId, isSuperadmin]
  );

  const selectablePageUserIds = useMemo(
    () => users.filter(canModifyTargetUser).map((u) => u.id),
    [users, canModifyTargetUser]
  );

  const handleRefreshAll = useCallback(() => {
    void loadUsers(false);
    void loadNameRequests(true);
    void loadAvatarRequests(true);
  }, [loadUsers, loadNameRequests, loadAvatarRequests]);

  async function handleReviewAvatarChange(
    id: string,
    action: 'APPROVE' | 'REJECT',
    notes?: string
  ) {
    if (!canManage || busyId || bulkBusy) return;
    setBusyId(id);
    try {
      const res = await fetch('/api/akun/avatar/persetujuan', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, review_notes: notes?.trim() || null }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        setRejectAvatarModalReq(null);
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (res.ok) {
        toast.success(
          action === 'APPROVE'
            ? 'Foto profil disetujui dan langsung diterapkan ke profil serta kartu pengguna.'
            : 'Pengajuan foto profil ditolak.'
        );
        setRejectAvatarModalReq(null);
        setAvatarRejectNotes('');
        await Promise.all([loadAvatarRequests(true), loadUsers(true)]);
      } else {
        toast.error(data.error || 'Gagal memproses persetujuan foto profil.');
        if (res.status === 409) {
          setRejectAvatarModalReq(null);
          await loadAvatarRequests(true);
        }
      }
    } catch {
      if (isMountedRef.current) {
        toast.error('Gagal memproses persetujuan foto profil.');
      }
    } finally {
      if (isMountedRef.current) {
        setBusyId(null);
      }
    }
  }

  async function handleReviewNameChange(
    id: string,
    action: 'APPROVE' | 'REJECT',
    notes?: string
  ) {
    if (!canManage || busyId || bulkBusy) return;
    setBusyId(id);
    try {
      const res = await fetch('/api/akun/nama/persetujuan', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, action, review_notes: notes?.trim() || null }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        setRejectNameModalReq(null);
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (res.ok) {
        toast.success(
          action === 'APPROVE'
            ? 'Perubahan nama lengkap telah disetujui dan disinkronkan ke seluruh biodata pengguna.'
            : 'Pengajuan perubahan nama ditolak.'
        );
        setRejectNameModalReq(null);
        setNameRejectNotes('');
        await Promise.all([loadNameRequests(true), loadUsers(true)]);
      } else {
        toast.error(data.error || 'Gagal memproses persetujuan perubahan nama.');
        if (res.status === 409) {
          setRejectNameModalReq(null);
          await loadNameRequests(true);
        }
      }
    } catch {
      if (isMountedRef.current) {
        toast.error('Gagal memproses persetujuan perubahan nama.');
      }
    } finally {
      if (isMountedRef.current) {
        setBusyId(null);
      }
    }
  }

  async function handleAction(params: {
    userId: string;
    action: 'APPROVE' | 'REJECT' | 'REJECT_PERMANENT' | 'DEACTIVATE' | 'UPDATE_ROLE';
    primaryRole?: AppRole;
    rejectionReason?: string;
  }) {
    if (!canManage || busyId || bulkBusy) return;
    setBusyId(params.userId);
    try {
      const res = await fetch('/api/akun/manajemen-pengguna', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: params.userId,
          action: params.action,
          primaryRole: params.primaryRole,
          rejectionReason: params.rejectionReason?.trim() || undefined,
          sendEmail: params.action !== 'UPDATE_ROLE',
        }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        setRejectModalUser(null);
        setConfirmDeactivateUser(null);
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (!res.ok) {
        toast.error(data.error || 'Gagal memperbarui akun.');
        return;
      }

      if (data.emailWarning) {
        toast.warning(data.emailWarning);
      } else if (data.emailSent) {
        toast.success(
          params.action === 'APPROVE'
            ? 'Akun diaktifkan & email notifikasi persetujuan telah dikirim.'
            : params.action === 'REJECT'
              ? 'Pendaftaran akun ditolak (pengguna masih dapat mendaftar ulang) & email notifikasi telah dikirim.'
              : params.action === 'REJECT_PERMANENT'
                ? 'Pendaftaran akun ditolak secara permanen (email tidak dapat digunakan mendaftar lagi) & email notifikasi telah dikirim.'
                : 'Akun dinonaktifkan & email pemberitahuan telah dikirim.'
        );
      } else {
        toast.success('Data pengguna berhasil diperbarui.');
      }

      setRejectModalUser(null);
      setRejectionReason('');
      setConfirmDeactivateUser(null);
      await loadUsers(true);
    } catch {
      if (isMountedRef.current) {
        toast.error('Terjadi kesalahan jaringan.');
      }
    } finally {
      if (isMountedRef.current) {
        setBusyId(null);
      }
    }
  }

  function toggleSelectUser(userId: string) {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  }

  function toggleSelectAllCurrentPage() {
    const allSelected =
      selectablePageUserIds.length > 0 &&
      selectablePageUserIds.every((id) => selectedUserIds.includes(id));
    if (allSelected) {
      setSelectedUserIds((prev) => prev.filter((id) => !selectablePageUserIds.includes(id)));
    } else {
      setSelectedUserIds((prev) => Array.from(new Set([...prev, ...selectablePageUserIds])));
    }
  }

  async function executeBulkAction(
    action: 'APPROVE' | 'DEACTIVATE' | 'UPDATE_ROLE',
    primaryRole?: AppRole
  ) {
    if (!canManage || selectedUserIds.length === 0 || bulkBusy || busyId) return;
    setBulkBusy(true);
    try {
      const res = await fetch('/api/akun/manajemen-pengguna', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userIds: selectedUserIds,
          action,
          primaryRole,
          sendEmail: false,
        }),
      });
      if (!isMountedRef.current) return;
      if (res.status === 401) {
        setConfirmBulkAction(null);
        handleSessionExpired();
        return;
      }
      const data = await res.json().catch(() => ({}));
      if (!isMountedRef.current) return;
      if (!res.ok) {
        toast.error(data.error || 'Gagal menjalankan aksi massal.');
        return;
      }

      const count = Number(data.updatedCount ?? selectedUserIds.length);
      toast.success(
        action === 'APPROVE'
          ? `${count} akun berhasil disetujui & diaktifkan secara massal.`
          : action === 'DEACTIVATE'
            ? `${count} akun berhasil dinonaktifkan secara massal.`
            : `Peran ${count} akun berhasil diubah menjadi ${primaryRole} secara massal.`
      );
      setConfirmBulkAction(null);
      setSelectedUserIds([]);
      await loadUsers(true);
    } catch {
      if (isMountedRef.current) {
        toast.error('Terjadi kesalahan jaringan saat memproses aksi massal.');
      }
    } finally {
      if (isMountedRef.current) {
        setBulkBusy(false);
      }
    }
  }

  const filteredNameRequests = useMemo(() => {
    return nameRequests.filter((r) => {
      if (filterNameStatus !== 'ALL' && r.status !== filterNameStatus) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const matches =
          r.old_full_name.toLowerCase().includes(q) ||
          r.new_full_name.toLowerCase().includes(q) ||
          (r.profile?.email || '').toLowerCase().includes(q) ||
          (r.reason || '').toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [nameRequests, filterNameStatus, search]);

  function renderStatusBadge(status: AccountStatus) {
    if (status === 'PENDING') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
          <Clock className="w-3 h-3" /> Menunggu Persetujuan
        </span>
      );
    }
    if (status === 'AKTIF') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
          <CheckCircle2 className="w-3 h-3" /> Aktif
        </span>
      );
    }
    if (status === 'DITOLAK_PERMANEN') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-900 text-white border border-rose-950">
          <XCircle className="w-3 h-3" /> Ditolak Permanen
        </span>
      );
    }
    if (status === 'DITOLAK') {
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200">
          <XCircle className="w-3 h-3" /> Ditolak (Bisa Daftar Ulang)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
        <UserX className="w-3 h-3" /> Nonaktif
      </span>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {!smtpConfigured && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div className="min-w-0 break-words leading-relaxed">
            <strong>Layanan SMTP Email belum aktif:</strong>{' '}
            {isSuperadmin ? (
              <>
                Atur variabel <code>GMAIL_SMTP_USER</code> dan <code>GMAIL_SMTP_APP_PASSWORD</code>{' '}
                pada environment variables server agar notifikasi persetujuan/penolakan akun
                otomatis terkirim ke email pendaftar.
              </>
            ) : (
              'Notifikasi email persetujuan/penolakan akun belum terkirim otomatis. Hubungi Superadmin untuk mengaktifkan konfigurasi SMTP.'
            )}
          </div>
        </div>
      )}

      {/* Header & Link ke Buku Induk */}
      <div className="glass-card rounded-3xl p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0" />
            <span>Manajemen Pengguna &amp; Persetujuan Akun</span>
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            Kelola pendaftaran akun baru, aktifkan/nonaktifkan/tolak akun (otomatis kirim email
            notifikasi), dan atur peran pengguna sebelum ditempatkan ke Buku Induk.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loading}
            aria-busy={loading}
            onClick={handleRefreshAll}
            className="min-h-[42px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan
          </button>
          <Link
            href="/portal/akademik/buku-induk"
            className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition shrink-0"
          >
            <BookOpen className="w-4 h-4 shrink-0" /> Buka Buku Induk Digital
          </Link>
        </div>
      </div>

      {/* Tab Switcher */}
      <div
        role="tablist"
        aria-label="Navigasi Manajemen Pengguna"
        className="flex items-center gap-2 overflow-x-auto pb-2 sm:pb-3 sm:flex-wrap sm:overflow-visible border-b border-slate-200/80 -mx-1 px-1"
      >
        <button
          id="user-mgmt-tab-users"
          type="button"
          role="tab"
          aria-selected={activeTab === 'users'}
          aria-controls="user-mgmt-panel-users"
          onClick={() => setActiveTab('users')}
          className={`min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
            activeTab === 'users'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          Manajemen Akun Pengguna
          <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-700 text-slate-200 tabular-nums">
            {summary.total}
          </span>
        </button>
        <button
          id="user-mgmt-tab-name"
          type="button"
          role="tab"
          aria-selected={activeTab === 'name_changes'}
          aria-controls="user-mgmt-panel-name"
          onClick={() => setActiveTab('name_changes')}
          className={`min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
            activeTab === 'name_changes'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
          }`}
        >
          <FileSignature className="w-4 h-4 shrink-0" />
          Persetujuan Perubahan Nama
          {nameRequests.filter((r) => r.status === 'MENUNGGU').length > 0 ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white animate-pulse tabular-nums">
              {nameRequests.filter((r) => r.status === 'MENUNGGU').length} Menunggu
            </span>
          ) : (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-600 border border-slate-200 tabular-nums">
              {nameRequests.length}
            </span>
          )}
        </button>
        <button
          id="user-mgmt-tab-avatar"
          type="button"
          role="tab"
          aria-selected={activeTab === 'avatar_changes'}
          aria-controls="user-mgmt-panel-avatar"
          onClick={() => setActiveTab('avatar_changes')}
          className={`min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-2xl text-xs font-bold transition shrink-0 whitespace-nowrap ${
            activeTab === 'avatar_changes'
              ? 'bg-slate-900 text-white shadow-xs'
              : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
          }`}
        >
          <Camera className="w-4 h-4 shrink-0" />
          Persetujuan Foto Profil
          {avatarRequests.filter((r) => r.status === 'MENUNGGU').length > 0 ? (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white animate-pulse tabular-nums">
              {avatarRequests.filter((r) => r.status === 'MENUNGGU').length} Menunggu
            </span>
          ) : (
            <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-slate-100 text-slate-600 border border-slate-200 tabular-nums">
              {avatarRequests.length}
            </span>
          )}
        </button>
      </div>

      {activeTab === 'users' && (
        <div
          id="user-mgmt-panel-users"
          role="tabpanel"
          aria-labelledby="user-mgmt-tab-users"
          className="space-y-6"
        >
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-medium text-slate-500">Total Akun</p>
              <p className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">{summary.total}</p>
            </div>
            <div className="glass-card rounded-2xl p-4 border border-amber-200/70 bg-amber-50/40">
              <p className="text-[11px] font-medium text-amber-700">Menunggu Persetujuan</p>
              <p className="text-2xl font-bold text-amber-700 mt-1 tabular-nums">{summary.pending}</p>
            </div>
            <div className="glass-card rounded-2xl p-4 border border-emerald-200/70 bg-emerald-50/40">
              <p className="text-[11px] font-medium text-emerald-700">Akun Aktif</p>
              <p className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">{summary.active}</p>
            </div>
            <div className="glass-card rounded-2xl p-4">
              <p className="text-[11px] font-medium text-slate-500">Nonaktif</p>
              <p className="text-2xl font-bold text-slate-700 mt-1 tabular-nums">{summary.inactive}</p>
            </div>
            <div className="glass-card rounded-2xl p-4 border border-rose-200/70 bg-rose-50/40 col-span-2 md:col-span-1">
              <p className="text-[11px] font-medium text-rose-700">Ditolak</p>
              <p className="text-2xl font-bold text-rose-700 mt-1 tabular-nums">{summary.rejected}</p>
            </div>
          </div>

          <div className="glass-card rounded-3xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap sm:overflow-visible -mx-1 px-1">
                {(
                  [
                    { key: 'ALL', label: `Semua (${summary.total})` },
                    { key: 'PENDING', label: `Menunggu (${summary.pending})` },
                    { key: 'AKTIF', label: `Aktif (${summary.active})` },
                    { key: 'NONAKTIF', label: `Nonaktif (${summary.inactive})` },
                    { key: 'DITOLAK', label: `Ditolak (${summary.rejected})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    aria-pressed={filterStatus === tab.key}
                    onClick={() => {
                      setFilterStatus(tab.key);
                      setCurrentPage(1);
                      setSelectedUserIds([]);
                    }}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold transition shrink-0 whitespace-nowrap ${
                      filterStatus === tab.key
                        ? 'bg-emerald-700 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative w-full md:w-72 shrink-0">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Cari pengguna"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setCurrentPage(1);
                    setSelectedUserIds([]);
                  }}
                  placeholder="Cari nama, email, telepon, atau role..."
                  className="w-full min-h-[42px] pl-9 pr-10 py-2 rounded-xl border border-slate-200 bg-white text-sm sm:text-xs focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setDebouncedSearch('');
                      setCurrentPage(1);
                      setSelectedUserIds([]);
                    }}
                    aria-label="Hapus pencarian"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {usersError ? (
              <div className="py-12 px-4 text-center space-y-3">
                <AlertTriangle className="w-9 h-9 text-amber-500 mx-auto" />
                <div>
                  <p className="text-sm font-bold text-slate-900">Gagal Memuat Daftar Pengguna</p>
                  <p className="text-xs text-slate-500 mt-0.5 break-words">{usersError}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadUsers(false)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Coba Lagi
                </button>
              </div>
            ) : loading ? (
              <div className="space-y-3 animate-pulse" aria-busy="true" aria-label="Memuat daftar pengguna">
                {[1, 2, 3, 4].map((row) => (
                  <div key={row} className="p-4 rounded-2xl bg-white border border-slate-200/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="h-4 w-48 rounded-md bg-slate-200" />
                      <div className="h-3 w-64 max-w-full rounded-md bg-slate-200/70" />
                    </div>
                    <div className="flex gap-2">
                      <div className="h-9 w-28 rounded-xl bg-slate-200/80" />
                      <div className="h-9 w-24 rounded-xl bg-slate-200/80" />
                    </div>
                  </div>
                ))}
              </div>
            ) : users.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                <Users className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                Tidak ada data pengguna yang sesuai filter.
              </div>
            ) : (
              <div className="space-y-3">
                {canManage && selectablePageUserIds.length > 0 && (
                  <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="min-h-[36px] inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={
                            selectablePageUserIds.length > 0 &&
                            selectablePageUserIds.every((id) => selectedUserIds.includes(id))
                          }
                          onChange={toggleSelectAllCurrentPage}
                          className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>Pilih Semua di Halaman Ini ({selectablePageUserIds.length})</span>
                      </label>
                      {selectedUserIds.length > 0 && (
                        <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold tabular-nums">
                          {selectedUserIds.length} akun dipilih
                        </span>
                      )}
                    </div>

                    {selectedUserIds.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => setConfirmBulkAction({ action: 'APPROVE' })}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition disabled:opacity-50"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          Setujui &amp; Aktifkan ({selectedUserIds.length})
                        </button>

                        <div className="flex flex-wrap sm:inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl p-1 w-full sm:w-auto max-w-full">
                          <select
                            aria-label="Pilih role untuk ubah peran massal"
                            value={bulkRole}
                            disabled={bulkBusy}
                            onChange={(e) => setBulkRole(e.target.value as AppRole)}
                            className="min-h-[34px] min-w-0 flex-1 sm:flex-none px-2 py-1 rounded-lg bg-slate-50 text-xs font-medium text-slate-700 focus:outline-none max-w-full"
                          >
                            {assignableRoles.map((r) => (
                              <option key={r.value} value={r.value}>
                                {r.label}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={bulkBusy}
                            onClick={() =>
                              setConfirmBulkAction({ action: 'UPDATE_ROLE', primaryRole: bulkRole })
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition disabled:opacity-50 shrink-0"
                          >
                            Terapkan Role
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => setConfirmBulkAction({ action: 'DEACTIVATE' })}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold transition disabled:opacity-50"
                        >
                          <UserX className="w-3.5 h-3.5" /> Nonaktifkan
                        </button>

                        <button
                          type="button"
                          disabled={bulkBusy}
                          onClick={() => setSelectedUserIds([])}
                          className="min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition"
                        >
                          Reset Pilihan
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {users.map((u) => {
                  const isBusy = busyId === u.id || bulkBusy;
                  const isSelf = Boolean(currentUserId && u.id === currentUserId);
                  const isProtectedSuperadmin = !isSuperadmin && u.primary_role === 'SUPERADMIN';
                  const isEditable = canModifyTargetUser(u);
                  const isSelected = selectedUserIds.includes(u.id);
                  return (
                    <div
                      key={u.id}
                      className={`p-4 rounded-2xl bg-white border flex flex-col lg:flex-row lg:items-center justify-between gap-4 min-w-0 transition ${
                        isSelected
                          ? 'border-emerald-500 ring-2 ring-emerald-500/15 bg-emerald-50/15'
                          : 'border-slate-200/80'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        {canManage && (
                          <input
                            type="checkbox"
                            aria-label={`Pilih akun ${u.full_name}`}
                            disabled={!isEditable || isBusy}
                            checked={isSelected}
                            onChange={() => toggleSelectUser(u.id)}
                            className="mt-1 w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          />
                        )}
                        <div className="space-y-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-slate-900 break-words">
                              {u.full_name}
                            </span>
                            {isSelf && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800">
                                Akun Anda
                              </span>
                            )}
                            {renderStatusBadge(u.account_status)}
                          </div>
                          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <span className="break-all">{u.email || 'Tanpa email'}</span>
                            <span>•</span>
                            <span className="tabular-nums">
                              Daftar:{' '}
                              {!Number.isNaN(new Date(u.created_at).getTime())
                                ? new Date(u.created_at).toLocaleDateString('id-ID', {
                                    day: '2-digit',
                                    month: 'short',
                                    year: 'numeric',
                                  })
                                : '-'}
                            </span>
                          </div>
                          {u.rejection_reason &&
                            (u.account_status === 'DITOLAK' ||
                              u.account_status === 'DITOLAK_PERMANEN') && (
                              <p className="text-[11px] text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg inline-block break-words max-w-full">
                                Alasan ditolak: {u.rejection_reason}
                              </p>
                            )}
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {u.linked_student && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-sky-50 text-sky-700 border border-sky-200">
                                Buku Induk: Siswa
                              </span>
                            )}
                            {u.linked_teacher && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200">
                                Buku Induk: {u.linked_teacher.staff_type}
                              </span>
                            )}
                            {u.linked_library && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-teal-50 text-teal-700 border border-teal-200">
                                E-Library: {u.linked_library.member_code} (
                                {u.linked_library.member_type})
                              </span>
                            )}
                            {!u.linked_student &&
                              !u.linked_teacher &&
                              !u.linked_library &&
                              u.is_active && (
                                <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                                  Belum ditempatkan di Buku Induk / E-Library
                                </span>
                              )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isEditable ? (
                          <>
                            <select
                              aria-label={`Role ${u.full_name}`}
                              value={u.primary_role}
                              disabled={isBusy}
                              onChange={(e) =>
                                void handleAction({
                                  userId: u.id,
                                  action: 'UPDATE_ROLE',
                                  primaryRole: e.target.value as AppRole,
                                })
                              }
                              className="w-full sm:w-auto min-h-[40px] px-2.5 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm sm:text-xs font-medium text-slate-700"
                            >
                              {assignableRoles.map((r) => (
                                <option key={r.value} value={r.value}>
                                  {r.label}
                                </option>
                              ))}
                            </select>

                            {u.account_status === 'PENDING' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  aria-busy={isBusy || undefined}
                                  onClick={() =>
                                    void handleAction({
                                      userId: u.id,
                                      action: 'APPROVE',
                                    })
                                  }
                                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition disabled:opacity-50"
                                >
                                  {isBusy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <UserCheck className="w-3.5 h-3.5" />
                                  )}
                                  Setujui &amp; Aktifkan
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => {
                                    setRejectModalUser(u);
                                    setRejectionReason('');
                                  }}
                                  className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition disabled:opacity-50"
                                >
                                  <XCircle className="w-3.5 h-3.5" /> Tolak
                                </button>
                              </>
                            )}

                            {u.account_status === 'AKTIF' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeactivateUser(u)}
                                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold transition disabled:opacity-50"
                              >
                                <UserX className="w-3.5 h-3.5" /> Nonaktifkan
                              </button>
                            )}

                            {(u.account_status === 'NONAKTIF' ||
                              u.account_status === 'DITOLAK' ||
                              u.account_status === 'DITOLAK_PERMANEN') && (
                              <button
                                type="button"
                                aria-busy={isBusy || undefined}
                                disabled={isBusy}
                                onClick={() =>
                                  void handleAction({
                                    userId: u.id,
                                    action: 'APPROVE',
                                  })
                                }
                                className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition disabled:opacity-50"
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <UserCheck className="w-3.5 h-3.5" />
                                )}{' '}
                                Aktifkan Kembali
                              </button>
                            )}
                          </>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700">
                            {isProtectedSuperadmin && (
                              <Lock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            )}
                            <span>Role: {u.primary_role}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}

                <div className="pt-3 border-t border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-slate-600">
                  <span>
                    Menampilkan{' '}
                    <strong className="text-slate-900 tabular-nums">
                      {users.length > 0 ? (currentPage - 1) * USER_PAGE_SIZE + 1 : 0}
                    </strong>
                    –
                    <strong className="text-slate-900 tabular-nums">
                      {(currentPage - 1) * USER_PAGE_SIZE + users.length}
                    </strong>{' '}
                    dari <strong className="text-slate-900 tabular-nums">{totalFilteredUsers}</strong>{' '}
                    akun
                  </span>
                  {totalPages > 1 && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={currentPage <= 1 || loading}
                        onClick={() => {
                          setCurrentPage((p) => Math.max(1, p - 1));
                          setSelectedUserIds([]);
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Sebelumnya
                      </button>
                      <span className="px-2.5 py-1 font-semibold text-slate-700 tabular-nums">
                        Hal. {currentPage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={currentPage >= totalPages || loading}
                        onClick={() => {
                          setCurrentPage((p) => Math.min(totalPages, p + 1));
                          setSelectedUserIds([]);
                        }}
                        className="min-h-[38px] inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 disabled:opacity-50"
                      >
                        Berikutnya
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'name_changes' && (
        <NameChangeApprovalsTab
          nameRequests={nameRequests}
          filteredNameRequests={filteredNameRequests}
          filterNameStatus={filterNameStatus}
          setFilterNameStatus={setFilterNameStatus}
          search={search}
          setSearch={setSearch}
          loadingRequests={loadingRequests}
          error={nameReqError}
          onReload={() => void loadNameRequests(false)}
          canManage={canManage}
          busyId={busyId}
          onApprove={(id) => void handleReviewNameChange(id, 'APPROVE')}
          onOpenRejectModal={(req) => {
            setRejectNameModalReq(req);
            setNameRejectNotes('');
          }}
        />
      )}

      {activeTab === 'avatar_changes' && (
        <AvatarChangeApprovalsTab
          avatarRequests={avatarRequests}
          loadingRequests={loadingAvatarRequests}
          error={avatarReqError}
          onReload={() => void loadAvatarRequests(false)}
          canManage={canManage}
          busyId={busyId}
          onApprove={(id) => void handleReviewAvatarChange(id, 'APPROVE')}
          onOpenRejectModal={(req) => {
            setRejectAvatarModalReq(req);
            setAvatarRejectNotes('');
          }}
        />
      )}

      {/* Modal Konfirmasi Nonaktifkan Akun */}
      <Modal
        open={Boolean(canManage && confirmDeactivateUser)}
        onClose={() => setConfirmDeactivateUser(null)}
        disableClose={Boolean(confirmDeactivateUser && busyId === confirmDeactivateUser.id)}
        title="Nonaktifkan Akun Pengguna?"
        description={confirmDeactivateUser?.email || undefined}
        maxWidthClass="max-w-md"
      >
        {confirmDeactivateUser && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed break-words">
              Akun <strong>{confirmDeactivateUser.full_name}</strong> akan dinonaktifkan sehingga
              tidak dapat masuk ke portal. Email pemberitahuan akan dikirim secara otomatis.
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={busyId === confirmDeactivateUser.id}
                onClick={() => setConfirmDeactivateUser(null)}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={busyId === confirmDeactivateUser.id}
                aria-busy={busyId === confirmDeactivateUser.id || undefined}
                onClick={() =>
                  void handleAction({
                    userId: confirmDeactivateUser.id,
                    action: 'DEACTIVATE',
                  })
                }
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busyId === confirmDeactivateUser.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <UserX className="w-3.5 h-3.5" />
                )}
                <span>
                  {busyId === confirmDeactivateUser.id ? 'Memproses...' : 'Ya, Nonaktifkan'}
                </span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Konfirmasi Aksi Massal */}
      <Modal
        open={Boolean(canManage && confirmBulkAction)}
        onClose={() => setConfirmBulkAction(null)}
        disableClose={bulkBusy}
        title="Konfirmasi Aksi Massal"
        description={`Aksi ini akan diterapkan ke ${selectedUserIds.length} akun terpilih.`}
        maxWidthClass="max-w-md"
      >
        {confirmBulkAction && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed break-words">
              {confirmBulkAction.action === 'APPROVE' ? (
                <>
                  Anda akan menyetujui dan mengaktifkan{' '}
                  <strong>{selectedUserIds.length} akun</strong> sekaligus.
                </>
              ) : confirmBulkAction.action === 'DEACTIVATE' ? (
                <>
                  Anda akan menonaktifkan <strong>{selectedUserIds.length} akun</strong> sekaligus
                  sehingga akun-akun tersebut tidak dapat masuk ke portal.
                </>
              ) : (
                <>
                  Anda akan mengubah peran utama <strong>{selectedUserIds.length} akun</strong>{' '}
                  menjadi <strong>{confirmBulkAction.primaryRole}</strong>.
                </>
              )}
            </p>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => setConfirmBulkAction(null)}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={bulkBusy}
                aria-busy={bulkBusy || undefined}
                onClick={() =>
                  void executeBulkAction(confirmBulkAction.action, confirmBulkAction.primaryRole)
                }
                className={`w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-white text-xs font-semibold disabled:opacity-50 ${
                  confirmBulkAction.action === 'DEACTIVATE'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-emerald-700 hover:bg-emerald-800'
                }`}
              >
                {bulkBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{bulkBusy ? 'Memproses...' : 'Ya, Jalankan Aksi'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Tolak Perubahan Nama */}
      <Modal
        open={Boolean(canManage && rejectNameModalReq)}
        onClose={() => {
          setRejectNameModalReq(null);
          setNameRejectNotes('');
        }}
        disableClose={Boolean(rejectNameModalReq && busyId === rejectNameModalReq.id)}
        title="Tolak Pengajuan Perubahan Nama"
        maxWidthClass="max-w-lg"
      >
        {rejectNameModalReq && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed break-words">
              Anda akan menolak pengajuan perubahan nama dari{' '}
              <strong>{rejectNameModalReq.old_full_name}</strong> menjadi{' '}
              <strong>{rejectNameModalReq.new_full_name}</strong> (
              {rejectNameModalReq.profile?.email || '-'}).
            </p>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="name-reject-notes" className="text-xs font-semibold text-slate-700">
                  Catatan / Alasan Penolakan (opsional)
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {nameRejectNotes.length}/{REJECT_NOTE_MAX_LEN}
                </span>
              </div>
              <textarea
                id="name-reject-notes"
                rows={3}
                maxLength={REJECT_NOTE_MAX_LEN}
                value={nameRejectNotes}
                onChange={(e) => setNameRejectNotes(e.target.value)}
                placeholder="Misal: Nama tidak sesuai dengan dokumen identitas / Silakan unggah bukti pendukung..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm sm:text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busyId === rejectNameModalReq.id}
                onClick={() => {
                  setRejectNameModalReq(null);
                  setNameRejectNotes('');
                }}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                aria-busy={busyId === rejectNameModalReq.id || undefined}
                disabled={busyId === rejectNameModalReq.id}
                onClick={() =>
                  void handleReviewNameChange(rejectNameModalReq.id, 'REJECT', nameRejectNotes)
                }
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busyId === rejectNameModalReq.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>
                  {busyId === rejectNameModalReq.id ? 'Memproses...' : 'Konfirmasi Tolak'}
                </span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Tolak Pendaftaran */}
      <Modal
        open={Boolean(canManage && rejectModalUser)}
        onClose={() => {
          setRejectModalUser(null);
          setRejectionReason('');
        }}
        disableClose={Boolean(rejectModalUser && busyId === rejectModalUser.id)}
        title="Tolak Pendaftaran Akun"
        maxWidthClass="max-w-lg"
      >
        {rejectModalUser && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed break-words">
              Anda akan menolak pendaftaran akun <strong>{rejectModalUser.full_name}</strong> (
              {rejectModalUser.email || '-'}). Email notifikasi penolakan akan dikirim secara
              otomatis.
            </p>
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-[11px] text-slate-600 space-y-1">
              <p>
                • <strong>Tolak &amp; Kirim Email:</strong> Pengguna masih diizinkan mendaftar ulang
                menggunakan alamat email yang sama (status kembali ke <em>Menunggu Persetujuan</em>
                ).
              </p>
              <p>
                • <strong>Tolak Permanen:</strong> Alamat email ini diblokir dari pendaftaran ulang
                sehingga pengguna tidak dapat mendaftar lagi dengan email yang sama.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="user-reject-reason" className="text-xs font-semibold text-slate-700">
                  Alasan Penolakan (opsional)
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {rejectionReason.length}/{REJECT_NOTE_MAX_LEN}
                </span>
              </div>
              <textarea
                id="user-reject-reason"
                rows={3}
                maxLength={REJECT_NOTE_MAX_LEN}
                value={rejectionReason}
                onChange={(e) => setRejectionReason(e.target.value)}
                placeholder="Misal: Nama lengkap belum sesuai identitas resmi / Email bukan warga lembaga..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm sm:text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>
            <div className="flex flex-col-reverse sm:flex-row flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busyId === rejectModalUser.id}
                onClick={() => {
                  setRejectModalUser(null);
                  setRejectionReason('');
                }}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                aria-busy={busyId === rejectModalUser.id || undefined}
                disabled={busyId === rejectModalUser.id}
                onClick={() =>
                  void handleAction({
                    userId: rejectModalUser.id,
                    action: 'REJECT',
                    rejectionReason,
                  })
                }
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busyId === rejectModalUser.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {busyId === rejectModalUser.id ? 'Memproses...' : 'Tolak & Kirim Email'}
                </span>
              </button>
              <button
                type="button"
                aria-busy={busyId === rejectModalUser.id || undefined}
                disabled={busyId === rejectModalUser.id}
                onClick={() =>
                  void handleAction({
                    userId: rejectModalUser.id,
                    action: 'REJECT_PERMANENT',
                    rejectionReason,
                  })
                }
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-950 hover:bg-rose-900 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busyId === rejectModalUser.id && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{busyId === rejectModalUser.id ? 'Memproses...' : 'Tolak Permanen'}</span>
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Modal Tolak Foto Profil */}
      <Modal
        open={Boolean(canManage && rejectAvatarModalReq)}
        onClose={() => {
          setRejectAvatarModalReq(null);
          setAvatarRejectNotes('');
        }}
        disableClose={Boolean(rejectAvatarModalReq && busyId === rejectAvatarModalReq.id)}
        title="Tolak Pengajuan Foto Profil"
        maxWidthClass="max-w-md"
      >
        {rejectAvatarModalReq && (
          <div className="space-y-4">
            <p className="text-xs text-slate-600 break-words">
              Tolak pengajuan foto profil dari{' '}
              <strong>{rejectAvatarModalReq.profile?.full_name || 'Pengguna'}</strong>?
            </p>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="avatar-reject-notes"
                  className="text-xs font-semibold text-slate-700"
                >
                  Alasan Penolakan (opsional)
                </label>
                <span className="text-[11px] text-slate-400 tabular-nums">
                  {avatarRejectNotes.length}/{REJECT_NOTE_MAX_LEN}
                </span>
              </div>
              <textarea
                id="avatar-reject-notes"
                rows={3}
                maxLength={REJECT_NOTE_MAX_LEN}
                value={avatarRejectNotes}
                onChange={(e) => setAvatarRejectNotes(e.target.value)}
                placeholder="Alasan penolakan (mis. foto buram, bukan pas foto, dll)..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm sm:text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
              />
            </div>
            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2">
              <button
                type="button"
                disabled={busyId === rejectAvatarModalReq.id}
                onClick={() => {
                  setRejectAvatarModalReq(null);
                  setAvatarRejectNotes('');
                }}
                className="w-full sm:w-auto min-h-[42px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition"
              >
                Batal
              </button>
              <button
                type="button"
                aria-busy={busyId === rejectAvatarModalReq.id || undefined}
                disabled={busyId === rejectAvatarModalReq.id}
                onClick={() =>
                  void handleReviewAvatarChange(
                    rejectAvatarModalReq.id,
                    'REJECT',
                    avatarRejectNotes
                  )
                }
                className="w-full sm:w-auto min-h-[42px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busyId === rejectAvatarModalReq.id && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>
                  {busyId === rejectAvatarModalReq.id ? 'Memproses...' : 'Tolak Foto'}
                </span>
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
