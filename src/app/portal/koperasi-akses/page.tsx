'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  History,
  Lock,
  LogIn,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { PERMISSIONS } from '@/lib/auth/rbac';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { EmptyState, LoadingState, PermissionDeniedState } from '@/components/ui/state-views';
import { KOPERASI_PERMISSION_MATRIX } from '@/lib/koperasi/rbac';
import type {
  KoperasiAccessOverride,
  KoperasiGlobalRolePolicies,
  KoperasiPermission,
  KoperasiStaffRole,
} from '@/lib/koperasi/types';
import type { AppRole } from '@/types/database';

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
  target_type?: string | null;
  target_id: string;
  payload: Record<string, unknown> | null;
  created_at: string;
}

interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

type StatusFilter = 'ALL' | 'ALLOWED' | 'DENIED' | 'STAFF';
type AuthBlockState = null | 'UNAUTHENTICATED' | 'FORBIDDEN';

const DEFAULT_POLICIES: KoperasiGlobalRolePolicies = {
  SISWA: true,
  GTK: true,
  ORANG_TUA: true,
  ALUMNI: false,
  UMUM: true,
};

const POLICY_GROUPS: { key: keyof KoperasiGlobalRolePolicies; label: string; desc: string }[] = [
  {
    key: 'SISWA',
    label: 'Siswa',
    desc: 'Seluruh akun siswa aktif otomatis dapat login sebagai Anggota Koperasi.',
  },
  {
    key: 'GTK',
    label: 'Guru, Tendik & Staff Madrasah',
    desc: 'Guru, Wali Kelas, TU, Bendahara, Kepala Lembaga, dll. otomatis dapat login sebagai Anggota.',
  },
  {
    key: 'ORANG_TUA',
    label: 'Orang Tua / Wali',
    desc: 'Akun Orang Tua/Wali aktif otomatis dapat login sebagai Anggota.',
  },
  {
    key: 'ALUMNI',
    label: 'Alumni',
    desc: 'Izinkan akun Alumni aktif masuk ke Modul Koperasi.',
  },
  {
    key: 'UMUM',
    label: 'Masyarakat Umum (UMUM)',
    desc: 'Akun UMUM yang telah disetujui/diaktifkan Admin Koperasi dapat login sebagai Anggota.',
  },
];

const ROLE_FILTER_OPTIONS: { value: 'ALL' | AppRole; label: string }[] = [
  { value: 'ALL', label: 'Semua Role SiM-M' },
  { value: 'SUPERADMIN', label: 'SUPERADMIN' },
  { value: 'OPERATOR', label: 'OPERATOR' },
  { value: 'KEPALA_LEMBAGA', label: 'KEPALA_LEMBAGA' },
  { value: 'WAKA_KURIKULUM', label: 'WAKA_KURIKULUM' },
  { value: 'WAKA_KESISWAAN', label: 'WAKA_KESISWAAN' },
  { value: 'WAKA_HUMAS', label: 'WAKA_HUMAS' },
  { value: 'WAKA_SARPRAS', label: 'WAKA_SARPRAS' },
  { value: 'KEPALA_TU', label: 'KEPALA_TU' },
  { value: 'STAF_TU', label: 'STAF_TU' },
  { value: 'GURU', label: 'GURU' },
  { value: 'WALI_KELAS', label: 'WALI_KELAS' },
  { value: 'GURU_WALI', label: 'GURU_WALI' },
  { value: 'GURU_BK', label: 'GURU_BK' },
  { value: 'BENDAHARA', label: 'BENDAHARA' },
  { value: 'BENDAHARA_KOMITE', label: 'BENDAHARA_KOMITE' },
  { value: 'PENGELOLA_TABUNGAN', label: 'PENGELOLA_TABUNGAN' },
  { value: 'PEMBINA_OSIM', label: 'PEMBINA_OSIM' },
  { value: 'PEMBINA_EKSTRAKURIKULER', label: 'PEMBINA_EKSTRAKURIKULER' },
  { value: 'PUSTAKAWAN', label: 'PUSTAKAWAN' },
  { value: 'SISWA', label: 'SISWA' },
  { value: 'ORANG_TUA', label: 'ORANG_TUA' },
  { value: 'ALUMNI', label: 'ALUMNI' },
  { value: 'UMUM', label: 'UMUM' },
];

const PAGE_SIZE = 50;

async function parseJsonSafe<T = Record<string, unknown>>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function formatDateTimeSafe(raw: string): string {
  if (!raw) return '-';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return '-';
  return date.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatOverrideLabel(override: unknown): string {
  if (override === 'ALLOW') return 'Whitelist';
  if (override === 'DENY') return 'Diblokir';
  return 'Ikuti Global';
}

function formatLogActionLabel(action: string): string {
  switch (action) {
    case 'UBAH_AKSES_KOPERASI':
      return 'Ubah Akses Akun';
    case 'UBAH_KEBIJAKAN_GLOBAL_KOPERASI':
      return 'Ubah Kebijakan Global';
    case 'UBAH_ROLE':
      return 'Ubah Role';
    default:
      return action;
  }
}

function formatLogSummary(log: AccessLogRow): string {
  const payload = log.payload;
  if (!payload || typeof payload !== 'object') {
    return log.target_id ? `Target: ${log.target_id}` : 'Perubahan pengaturan akses.';
  }

  if (log.action === 'UBAH_KEBIJAKAN_GLOBAL_KOPERASI') {
    const enabled = POLICY_GROUPS.filter((g) => payload[g.key] === true).map((g) => g.key);
    const disabled = POLICY_GROUPS.filter((g) => payload[g.key] === false).map((g) => g.key);
    return `Aktif: ${enabled.length > 0 ? enabled.join(', ') : '-'} • Nonaktif: ${
      disabled.length > 0 ? disabled.join(', ') : '-'
    }`;
  }

  const fullName = typeof payload.fullName === 'string' ? payload.fullName : '';
  const email = typeof payload.email === 'string' ? payload.email : '';
  const overrideText = formatOverrideLabel(payload.accessOverride);
  const staffRole =
    typeof payload.staffRole === 'string' && payload.staffRole
      ? payload.staffRole.replace('_', ' ')
      : 'Anggota Biasa';
  const extraPermCount = Array.isArray(payload.customPermissions)
    ? payload.customPermissions.length
    : 0;

  const targetIdentity = fullName
    ? `${fullName}${email ? ` (${email})` : ''}`
    : log.target_id || 'Akun';
  return `${targetIdentity} → Override: ${overrideText} • Peran: ${staffRole}${
    extraPermCount > 0 ? ` (+${extraPermCount} izin tambahan)` : ''
  }`;
}

export default function PortalKoperasiAksesPage() {
  const { user: sessionUser, roles: sessionRoles, loading: sessionLoading, hasPermission } =
    usePortalSession();
  const canManageAccess = useMemo(
    () => !sessionLoading && Boolean(sessionUser) && hasPermission(PERMISSIONS.KOPERASI_PORTAL_ACCESS_MANAGE),
    [sessionLoading, sessionUser, hasPermission]
  );

  const [authBlock, setAuthBlock] = useState<AuthBlockState>(null);
  const [activeTab, setActiveTab] = useState<'users' | 'policies' | 'logs'>('users');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [db5Configured, setDb5Configured] = useState(true);
  const [canAssignSuperAdmin, setCanAssignSuperAdmin] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | AppRole>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState<PaginationMeta>({
    page: 1,
    pageSize: PAGE_SIZE,
    total: 0,
    totalPages: 1,
  });

  const [savedPolicies, setSavedPolicies] = useState<KoperasiGlobalRolePolicies>(DEFAULT_POLICIES);
  const [policies, setPolicies] = useState<KoperasiGlobalRolePolicies>(DEFAULT_POLICIES);
  const [users, setUsers] = useState<PortalKoperasiUserRow[]>([]);
  const [logs, setLogs] = useState<AccessLogRow[]>([]);
  const [permCatalog, setPermCatalog] = useState<PermissionCatalogItem[]>([]);
  const [permMatrix, setPermMatrix] = useState<
    Record<KoperasiPermission, readonly KoperasiStaffRole[]>
  >(KOPERASI_PERMISSION_MATRIX);
  const [staffRoles, setStaffRoles] = useState<KoperasiStaffRole[]>([]);

  // Modal edit per akun
  const [editingUser, setEditingUser] = useState<PortalKoperasiUserRow | null>(null);
  const [formOverride, setFormOverride] = useState<KoperasiAccessOverride>('DEFAULT');
  const [formStaffRole, setFormStaffRole] = useState<string>('');
  const [formCustomPerms, setFormCustomPerms] = useState<KoperasiPermission[]>([]);
  const [modalError, setModalError] = useState<string | null>(null);

  const modalDialogRef = useRef<HTMLDivElement>(null);
  const requestSeqRef = useRef(0);
  const activeAbortRef = useRef<AbortController | null>(null);
  const savingRef = useRef(false);

  useFocusTrap(modalDialogRef, Boolean(editingUser));

  const policiesDirty = useMemo(
    () => POLICY_GROUPS.some((g) => policies[g.key] !== savedPolicies[g.key]),
    [policies, savedPolicies]
  );

  // Auto-dismiss toast setelah 5 detik
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const closeEditModal = useCallback((force = false) => {
    if (!force && savingRef.current) return;
    setEditingUser(null);
    setFormOverride('DEFAULT');
    setFormStaffRole('');
    setFormCustomPerms([]);
    setModalError(null);
  }, []);

  // Body scroll lock & dukungan tombol Escape untuk modal
  useEffect(() => {
    if (!editingUser) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeEditModal();
      }
    };
    document.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [editingUser, closeEditModal]);

  // Penanganan 401/403 terpusat agar UI tidak hang dan tidak menyisakan data sensitif
  const handleAuthStatusFailure = useCallback(
    (status: number): boolean => {
      if (status === 401) {
        clearPortalSessionCache();
        closeEditModal(true);
        setUsers([]);
        setLogs([]);
        setAuthBlock('UNAUTHENTICATED');
        return true;
      }
      if (status === 403) {
        closeEditModal(true);
        setUsers([]);
        setLogs([]);
        setAuthBlock('FORBIDDEN');
        return true;
      }
      return false;
    },
    [closeEditModal]
  );

  const loadData = useCallback(
    async (overridePage?: number) => {
      if (!canManageAccess) return;

      activeAbortRef.current?.abort();
      const controller = new AbortController();
      activeAbortRef.current = controller;
      const reqId = ++requestSeqRef.current;

      const targetPage = overridePage ?? page;
      setLoading(true);
      setError(null);

      try {
        const qs = new URLSearchParams();
        if (search.trim()) qs.set('q', search.trim());
        if (roleFilter !== 'ALL') qs.set('role', roleFilter);
        qs.set('page', String(targetPage));
        qs.set('pageSize', String(PAGE_SIZE));

        const res = await fetch(`/api/portal/koperasi-akses?${qs.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });

        if (reqId !== requestSeqRef.current) return;

        if (handleAuthStatusFailure(res.status)) return;

        const data = await parseJsonSafe<{
          error?: string;
          db5Configured?: boolean;
          canAssignSuperAdmin?: boolean;
          currentUserId?: string;
          globalPolicies?: KoperasiGlobalRolePolicies;
          pagination?: PaginationMeta;
          users?: PortalKoperasiUserRow[];
          logs?: AccessLogRow[];
          permissionCatalog?: PermissionCatalogItem[];
          permissionMatrix?: Record<KoperasiPermission, readonly KoperasiStaffRole[]>;
          staffRoles?: KoperasiStaffRole[];
        }>(res);

        if (reqId !== requestSeqRef.current) return;

        if (!res.ok || !data) {
          setError(data?.error || 'Gagal memuat data kontrol akses Koperasi.');
          return;
        }

        setAuthBlock(null);
        setDb5Configured(Boolean(data.db5Configured));
        setCanAssignSuperAdmin(Boolean(data.canAssignSuperAdmin));
        if (data.currentUserId) setCurrentUserId(data.currentUserId);
        if (data.globalPolicies) {
          setSavedPolicies(data.globalPolicies);
          setPolicies(data.globalPolicies);
        }
        if (data.pagination) {
          setPagination(data.pagination);
        }
        setUsers(Array.isArray(data.users) ? data.users : []);
        setLogs(Array.isArray(data.logs) ? data.logs : []);
        setPermCatalog(Array.isArray(data.permissionCatalog) ? data.permissionCatalog : []);
        if (data.permissionMatrix) setPermMatrix(data.permissionMatrix);
        setStaffRoles(Array.isArray(data.staffRoles) ? data.staffRoles : []);
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        if (reqId !== requestSeqRef.current) return;
        setError('Gagal terhubung ke server. Periksa koneksi internet Anda lalu coba lagi.');
      } finally {
        if (reqId === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [canManageAccess, search, roleFilter, page, handleAuthStatusFailure]
  );

  const effectiveAuthBlock: AuthBlockState =
    authBlock ??
    (!sessionLoading
      ? !sessionUser
        ? 'UNAUTHENTICATED'
        : !canManageAccess
          ? 'FORBIDDEN'
          : null
      : null);

  useEffect(() => {
    if (!canManageAccess || effectiveAuthBlock) return;
    const timer = window.setTimeout(() => {
      void loadData();
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [canManageAccess, effectiveAuthBlock, loadData]);

  useEffect(() => {
    return () => {
      activeAbortRef.current?.abort();
    };
  }, []);

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  const handleRoleFilterChange = (value: 'ALL' | AppRole) => {
    setRoleFilter(value);
    setPage(1);
  };

  const resetFilters = () => {
    setSearch('');
    setRoleFilter('ALL');
    setStatusFilter('ALL');
    setPage(1);
  };

  const openEditModal = (u: PortalKoperasiUserRow) => {
    if (!canManageAccess || !db5Configured) return;
    if (!canAssignSuperAdmin && (u.primaryRole === 'SUPERADMIN' || u.staffRole === 'Super_Admin')) {
      setError('Hanya SUPERADMIN yang dapat mengubah hak akses akun SUPERADMIN atau Super Admin Koperasi.');
      return;
    }
    setModalError(null);
    setEditingUser(u);
    setFormOverride(u.accessOverride || 'DEFAULT');
    setFormStaffRole(u.staffRole || '');
    setFormCustomPerms(Array.isArray(u.customPermissions) ? [...u.customPermissions] : []);
  };

  const toggleCustomPerm = (key: KoperasiPermission) => {
    setFormCustomPerms((prev) =>
      prev.includes(key) ? prev.filter((p) => p !== key) : [...prev, key]
    );
  };

  const saveGlobalPolicies = async () => {
    if (!canManageAccess || !db5Configured || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch('/api/portal/koperasi-akses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_GLOBAL_POLICIES', policies }),
      });

      if (handleAuthStatusFailure(res.status)) return;

      const data = await parseJsonSafe<{ error?: string; message?: string }>(res);
      if (!res.ok) {
        setError(data?.error || 'Gagal menyimpan kebijakan global.');
        return;
      }
      setSavedPolicies(policies);
      setToast(data?.message || 'Kebijakan global berhasil disimpan.');
      void loadData();
    } catch {
      setError('Gagal terhubung ke server saat menyimpan kebijakan global.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const saveUserAccess = async () => {
    if (!canManageAccess || !db5Configured || !editingUser || savingRef.current) return;

    const isSelf = Boolean(currentUserId && editingUser.userId === currentUserId);
    if (isSelf && formOverride === 'DENY') {
      setModalError('Anda tidak dapat memblokir akses Koperasi untuk akun Anda sendiri.');
      return;
    }
    if (!canAssignSuperAdmin && formStaffRole === 'Super_Admin') {
      setModalError('Hanya SUPERADMIN yang dapat menetapkan peran Super Admin Koperasi.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setModalError(null);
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

      if (res.status === 401) {
        handleAuthStatusFailure(401);
        return;
      }

      const data = await parseJsonSafe<{ error?: string; message?: string }>(res);
      if (res.status === 403) {
        // Bisa jadi 403 karena privilege escalation (bukan pencabutan role halaman)
        setModalError(data?.error || 'Anda tidak memiliki izin untuk melakukan perubahan ini.');
        return;
      }

      if (!res.ok) {
        setModalError(data?.error || 'Gagal menyimpan hak akses akun.');
        return;
      }

      setToast(data?.message || 'Hak akses akun berhasil diperbarui.');
      closeEditModal(true);
      void loadData();
    } catch {
      setModalError('Gagal terhubung ke server. Periksa koneksi Anda lalu coba simpan ulang.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const visibleUsers = useMemo(() => {
    if (statusFilter === 'ALL') return users;
    if (statusFilter === 'ALLOWED') return users.filter((u) => u.effectiveAllowed);
    if (statusFilter === 'DENIED') return users.filter((u) => !u.effectiveAllowed);
    return users.filter((u) => Boolean(u.staffRole));
  }, [users, statusFilter]);

  const summary = useMemo(() => {
    let allowed = 0;
    let denied = 0;
    let staff = 0;
    for (const u of users) {
      if (u.effectiveAllowed) allowed += 1;
      else denied += 1;
      if (u.staffRole) staff += 1;
    }
    return { allowed, denied, staff, pageCount: users.length };
  }, [users]);

  const builtInRolePerms = useMemo(() => {
    const set = new Set<KoperasiPermission>();
    if (!formStaffRole) return set;
    for (const [perm, allowedRoles] of Object.entries(permMatrix) as [
      KoperasiPermission,
      readonly KoperasiStaffRole[],
    ][]) {
      if (allowedRoles.includes(formStaffRole as KoperasiStaffRole)) {
        set.add(perm);
      }
    }
    return set;
  }, [formStaffRole, permMatrix]);

  const hasActiveFilter = Boolean(search.trim()) || roleFilter !== 'ALL' || statusFilter !== 'ALL';
  const editingIsSelf = Boolean(editingUser && currentUserId && editingUser.userId === currentUserId);

  // State Auth Loading
  if (sessionLoading) {
    return (
      <LoadingState
        variant="page"
        title="Memverifikasi Sesi & Hak Akses..."
        description="Memeriksa otorisasi pengelola Kontrol Akses Modul Koperasi."
      />
    );
  }

  // State 401 Session Expired / Unauthenticated
  if (effectiveAuthBlock === 'UNAUTHENTICATED') {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-amber-200 bg-white p-6 text-center shadow-xs space-y-4">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
          <Lock className="h-6 w-6" />
        </div>
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900">Sesi Login Berakhir</h2>
          <p className="text-sm text-slate-600">
            Sesi autentikasi Anda telah kedaluwarsa atau belum aktif. Silakan masuk kembali untuk melanjutkan pengelolaan akses Modul Koperasi.
          </p>
        </div>
        <div className="pt-1">
          <Link
            href="/login?next=/portal/koperasi-akses"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
          >
            <LogIn className="h-4 w-4" />
            Masuk Kembali
          </Link>
        </div>
      </div>
    );
  }

  // State 403 Forbidden
  if (effectiveAuthBlock === 'FORBIDDEN' || !canManageAccess) {
    return <PermissionDeniedState currentRoles={sessionRoles} />;
  }

  return (
    <div className="min-w-0 space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
            Kontrol Akses Modul Koperasi
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Atur akun SiM-M yang dapat login ke Modul Koperasi, tetapkan peran Staff Koperasi, serta kelola izin granular.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/koperasi/auth/portal-sso"
            className="inline-flex min-h-[44px] flex-1 sm:flex-initial items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
          >
            <ExternalLink className="w-4 h-4 shrink-0" />
            <span>Buka Dashboard Koperasi</span>
          </a>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData()}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${loading ? 'animate-spin' : ''}`} />
            <span>Muat Ulang</span>
          </button>
        </div>
      </div>

      {/* Warning DB-5 */}
      {!db5Configured && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="font-semibold">Database Koperasi (DB-5) Belum Dikonfigurasi</p>
            <p className="mt-1 break-words leading-relaxed">
              Tambahkan <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">KOPERASI_SUPABASE_URL</code> dan{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">KOPERASI_SUPABASE_SERVICE_ROLE_KEY</code> pada{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">.env.local</code>, lalu jalankan{' '}
              <code className="rounded bg-amber-100 px-1 py-0.5 text-xs">supabase/koperasi/001_init_koperasi.sql</code> di SQL Editor Supabase DB-5.
            </p>
          </div>
        </div>
      )}

      {/* Alert Error */}
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span className="break-words">{error}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              className="rounded-lg bg-rose-100 px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-200 transition"
            >
              Coba Lagi
            </button>
            <button
              type="button"
              onClick={() => setError(null)}
              aria-label="Tutup pesan error"
              className="rounded-lg p-1 text-rose-500 hover:bg-rose-100 hover:text-rose-700 transition"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Alert Toast Success */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="break-words">{toast}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Tutup notifikasi"
            className="rounded-lg p-1 text-emerald-600 hover:bg-emerald-100 transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Total Akun Cocok</span>
            <Users className="w-4 h-4 text-slate-400 shrink-0" />
          </div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{pagination.total}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Menampilkan {summary.pageCount} akun di halaman ini
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200/80 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Diizinkan (Halaman Ini)</span>
            <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          </div>
          <p className="mt-2 text-2xl font-bold text-emerald-700">{summary.allowed}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Dapat login ke Koperasi</p>
        </div>
        <div className="rounded-2xl border border-rose-200/80 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Tidak Diizinkan</span>
            <UserX className="w-4 h-4 text-rose-600 shrink-0" />
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700">{summary.denied}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Diblokir / Pending / Nonaktif</p>
        </div>
        <div className="rounded-2xl border border-indigo-200/80 bg-white p-4 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Staff Koperasi</span>
            <Shield className="w-4 h-4 text-indigo-600 shrink-0" />
          </div>
          <p className="mt-2 text-2xl font-bold text-indigo-700">{summary.staff}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Memiliki peran pengelola</p>
        </div>
      </div>

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Navigasi kontrol akses koperasi"
        className="flex flex-wrap gap-2 border-b border-slate-200 pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'users'}
          onClick={() => setActiveTab('users')}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
            activeTab === 'users'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span>Staff & Override Per Akun</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'policies'}
          onClick={() => setActiveTab('policies')}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
            activeTab === 'policies'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4 shrink-0" />
          <span>Kebijakan Akses Global</span>
          {policiesDirty && (
            <span className="rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-slate-900">
              Belum disimpan
            </span>
          )}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'logs'}
          onClick={() => setActiveTab('logs')}
          className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
            activeTab === 'logs'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
          }`}
        >
          <History className="w-4 h-4 shrink-0" />
          <span>Log Perubahan ({logs.length})</span>
        </button>
      </div>

      {/* Tab 1: Per Akun */}
      {activeTab === 'users' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
            <div className="relative lg:col-span-6">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => handleSearchChange(e.target.value)}
                placeholder="Cari nama atau email akun SiM-M..."
                aria-label="Cari nama atau email akun SiM-M"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white pl-10 pr-10 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => handleSearchChange('')}
                  aria-label="Bersihkan pencarian"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <select
              value={roleFilter}
              onChange={(e) => handleRoleFilterChange(e.target.value as 'ALL' | AppRole)}
              aria-label="Filter role SiM-M"
              className="lg:col-span-3 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              {ROLE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              aria-label="Filter status akses Koperasi"
              className="lg:col-span-3 min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            >
              <option value="ALL">Semua Status Akses</option>
              <option value="ALLOWED">Diizinkan Masuk</option>
              <option value="DENIED">Tidak Diizinkan</option>
              <option value="STAFF">Khusus Staff Koperasi</option>
            </select>
          </div>

          {hasActiveFilter && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                Menampilkan <b>{visibleUsers.length}</b> dari {users.length} akun pada halaman {pagination.page}.
              </span>
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-800"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset Filter
              </button>
            </div>
          )}

          {/* Loading State */}
          {loading && users.length === 0 ? (
            <LoadingState
              variant="skeleton"
              rows={5}
              title="Memuat daftar akun SiM-M..."
              description="Menyelaraskan data pengguna utama dengan status akses Koperasi."
            />
          ) : visibleUsers.length === 0 ? (
            <EmptyState
              title="Tidak ada akun yang cocok"
              description={
                hasActiveFilter
                  ? 'Coba ubah kata kunci pencarian atau reset filter role/status akses.'
                  : 'Belum ada data akun pengguna yang ditemukan pada database utama.'
              }
              action={
                hasActiveFilter ? (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Filter
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Mobile Card List (< md) — nol horizontal overflow */}
              <div className="space-y-3 md:hidden">
                {visibleUsers.map((u) => {
                  const lockedForActor =
                    !canAssignSuperAdmin &&
                    (u.primaryRole === 'SUPERADMIN' || u.staffRole === 'Super_Admin');
                  return (
                    <div
                      key={u.userId}
                      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-semibold text-slate-900 break-words">{u.fullName}</p>
                            {!u.isActive && (
                              <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                {u.accountStatus}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 break-all">{u.email}</p>
                          {(u.memberCode || u.phone) && (
                            <p className="text-[11px] text-slate-400 mt-0.5">
                              {[u.memberCode, u.phone].filter(Boolean).join(' • ')}
                            </p>
                          )}
                        </div>
                        <span className="inline-flex shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                          {u.primaryRole}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs">
                        <div>
                          <span className="block text-[10px] font-semibold uppercase text-slate-400">
                            Peran Koperasi
                          </span>
                          <div className="mt-1 flex flex-wrap items-center gap-1">
                            {u.staffRole ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">
                                <Shield className="w-3 h-3" />
                                {u.staffRole.replace('_', ' ')}
                              </span>
                            ) : (
                              <span className="text-slate-600">Anggota Biasa</span>
                            )}
                            {u.customPermissions.length > 0 && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                +{u.customPermissions.length} izin
                              </span>
                            )}
                          </div>
                        </div>

                        <div>
                          <span className="block text-[10px] font-semibold uppercase text-slate-400">
                            Override
                          </span>
                          <div className="mt-1">
                            {u.accessOverride === 'ALLOW' && (
                              <span className="rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-700">
                                Whitelist
                              </span>
                            )}
                            {u.accessOverride === 'DENY' && (
                              <span className="rounded bg-rose-100 px-2 py-0.5 font-semibold text-rose-700">
                                Diblokir
                              </span>
                            )}
                            {u.accessOverride === 'DEFAULT' && (
                              <span className="text-slate-600">Ikuti Global</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 pt-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {u.effectiveAllowed ? (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                              <ShieldCheck className="w-4 h-4 shrink-0" />
                              Diizinkan Masuk
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600">
                              <ShieldAlert className="w-4 h-4 shrink-0" />
                              Tidak Diizinkan
                            </span>
                          )}
                          {u.koperasiStatus && (
                            <span className="text-[11px] text-slate-500">
                              Status DB-5: <b>{u.koperasiStatus}</b>
                            </span>
                          )}
                        </div>
                        {!u.effectiveAllowed && u.effectiveReason && (
                          <p className="text-[11px] text-rose-600/90 leading-relaxed">
                            {u.effectiveReason}
                          </p>
                        )}
                        <button
                          type="button"
                          disabled={!db5Configured || lockedForActor}
                          onClick={() => openEditModal(u)}
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 transition"
                        >
                          {lockedForActor ? 'Khusus SUPERADMIN' : 'Atur Akses'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop & Tablet Table (md+) */}
              <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-2xs">
                <table className="min-w-full divide-y divide-slate-200 text-sm">
                  <thead className="bg-slate-50/90 text-left text-xs font-semibold uppercase tracking-wide text-slate-600">
                    <tr>
                      <th className="px-4 py-3.5">Akun SiM-M</th>
                      <th className="px-4 py-3.5">Role SiM-M</th>
                      <th className="px-4 py-3.5">Peran Koperasi</th>
                      <th className="px-4 py-3.5">Override</th>
                      <th className="px-4 py-3.5">Status Login Koperasi</th>
                      <th className="px-4 py-3.5 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleUsers.map((u) => {
                      const lockedForActor =
                        !canAssignSuperAdmin &&
                        (u.primaryRole === 'SUPERADMIN' || u.staffRole === 'Super_Admin');
                      return (
                        <tr key={u.userId} className="hover:bg-slate-50/80 transition-colors">
                          <td className="px-4 py-3.5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-slate-900">{u.fullName}</span>
                              {!u.isActive && (
                                <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                  {u.accountStatus}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500">{u.email}</div>
                            {(u.memberCode || u.koperasiStatus) && (
                              <div className="text-[11px] text-slate-400 mt-0.5">
                                {[u.memberCode, u.koperasiStatus ? `Status: ${u.koperasiStatus}` : '']
                                  .filter(Boolean)
                                  .join(' • ')}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">
                              {u.primaryRole}
                            </span>
                          </td>
                          <td className="px-4 py-3.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {u.staffRole ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                                  <Shield className="w-3 h-3" />
                                  {u.staffRole.replace('_', ' ')}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-500">Anggota Biasa</span>
                              )}
                              {u.customPermissions.length > 0 && (
                                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800">
                                  +{u.customPermissions.length} izin
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-xs">
                            {u.accessOverride === 'ALLOW' && (
                              <span className="rounded bg-emerald-100 px-2 py-0.5 font-semibold text-emerald-700">
                                Whitelist
                              </span>
                            )}
                            {u.accessOverride === 'DENY' && (
                              <span className="rounded bg-rose-100 px-2 py-0.5 font-semibold text-rose-700">
                                Diblokir
                              </span>
                            )}
                            {u.accessOverride === 'DEFAULT' && (
                              <span className="text-slate-500">Ikuti Global</span>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            {u.effectiveAllowed ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                                <ShieldCheck className="w-4 h-4 shrink-0" />
                                Diizinkan
                              </span>
                            ) : (
                              <div>
                                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600">
                                  <ShieldAlert className="w-4 h-4 shrink-0" />
                                  Tidak Diizinkan
                                </span>
                                {u.effectiveReason && (
                                  <p className="text-[11px] text-slate-500 mt-0.5 max-w-[220px] leading-snug">
                                    {u.effectiveReason}
                                  </p>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right">
                            <button
                              type="button"
                              disabled={!db5Configured || lockedForActor}
                              title={
                                lockedForActor
                                  ? 'Hanya SUPERADMIN yang dapat mengubah akun ini'
                                  : 'Atur hak akses Koperasi'
                              }
                              onClick={() => openEditModal(u)}
                              className="inline-flex min-h-[36px] items-center justify-center rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-400 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 transition"
                            >
                              {lockedForActor ? 'Terkunci' : 'Atur Akses'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Pagination Controls */}
              {pagination.totalPages > 1 && (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600">
                  <span>
                    Halaman <b>{pagination.page}</b> dari <b>{pagination.totalPages}</b> (Total{' '}
                    <b>{pagination.total}</b> akun)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={loading || pagination.page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      Sebelumnya
                    </button>
                    <button
                      type="button"
                      disabled={loading || pagination.page >= pagination.totalPages}
                      onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
                    >
                      Berikutnya
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Tab 2: Kebijakan Global */}
      {activeTab === 'policies' && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-2xs space-y-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Kebijakan Akses Global Per Kelompok Role
            </h2>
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
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{g.label}</p>
                  <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">{g.desc}</p>
                </div>
                <input
                  type="checkbox"
                  checked={policies[g.key]}
                  disabled={!db5Configured || saving}
                  onChange={(e) =>
                    setPolicies((prev) => ({ ...prev, [g.key]: e.target.checked }))
                  }
                  className="h-5 w-5 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-50"
                />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              disabled={saving || !db5Configured || !policiesDirty}
              onClick={() => void saveGlobalPolicies()}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
            >
              {saving ? 'Menyimpan...' : 'Simpan Kebijakan Global'}
            </button>
            {policiesDirty && (
              <button
                type="button"
                disabled={saving}
                onClick={() => setPolicies(savedPolicies)}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                <RotateCcw className="w-4 h-4" />
                Batalkan Perubahan
              </button>
            )}
          </div>
        </div>
      )}

      {/* Tab 3: Logs */}
      {activeTab === 'logs' && (
        <div className="rounded-2xl border border-slate-200 bg-white shadow-2xs overflow-hidden">
          {logs.length === 0 ? (
            <div className="p-6">
              <EmptyState
                compact
                title="Belum ada riwayat perubahan akses"
                description="Setiap perubahan kebijakan global, override akun, atau peran staff Koperasi akan tercatat otomatis di sini."
              />
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {logs.map((log) => (
                <div
                  key={log.id}
                  className="p-4 text-sm flex flex-col gap-1.5 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">
                        {log.actor_name || 'Sistem'}
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {formatLogActionLabel(log.action)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 break-words leading-relaxed">
                      {formatLogSummary(log)}
                    </p>
                  </div>
                  <span className="text-xs text-slate-400 shrink-0 sm:text-right">
                    {formatDateTimeSafe(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Modal Edit Akses Per Akun */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="koperasi-access-modal-title"
          onClick={() => closeEditModal()}
        >
          <div
            ref={modalDialogRef}
            onClick={(e) => e.stopPropagation()}
            className="flex flex-col w-full max-w-2xl max-h-[90dvh] overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200"
          >
            {/* Header Modal (Tetap di atas) */}
            <div className="flex items-start justify-between gap-3 px-5 py-4 sm:px-6 border-b border-slate-100 shrink-0">
              <div className="min-w-0">
                <h3
                  id="koperasi-access-modal-title"
                  className="text-base sm:text-lg font-bold text-slate-900"
                >
                  Atur Akses Koperasi
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-0.5 break-words">
                  {editingUser.fullName} ({editingUser.email}) — Role SiM-M:{' '}
                  <b>{editingUser.primaryRole}</b>
                </p>
              </div>
              <button
                type="button"
                disabled={saving}
                onClick={() => closeEditModal()}
                aria-label="Tutup modal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:opacity-40 shrink-0 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body Modal (Scrollable) */}
            <div className="flex-1 overflow-y-auto px-5 py-4 sm:px-6 space-y-5">
              {modalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm text-rose-800 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="koperasi-override-select"
                    className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1.5"
                  >
                    Override Izin Login
                  </label>
                  <select
                    id="koperasi-override-select"
                    data-autofocus="true"
                    value={formOverride}
                    disabled={saving}
                    onChange={(e) => setFormOverride(e.target.value as KoperasiAccessOverride)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                  >
                    <option value="DEFAULT">Ikuti Kebijakan Global</option>
                    <option value="ALLOW">Izinkan Masuk (Whitelist)</option>
                    <option value="DENY" disabled={editingIsSelf}>
                      Blokir Akses Koperasi (Blacklist){editingIsSelf ? ' — Tidak tersedia untuk akun sendiri' : ''}
                    </option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="koperasi-staff-role-select"
                    className="block text-xs font-semibold uppercase tracking-wide text-slate-600 mb-1.5"
                  >
                    Peran Staff Koperasi
                  </label>
                  <select
                    id="koperasi-staff-role-select"
                    value={formStaffRole}
                    disabled={saving}
                    onChange={(e) => setFormStaffRole(e.target.value)}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 disabled:opacity-60"
                  >
                    <option value="">Bukan Staff (Anggota Biasa)</option>
                    {staffRoles.map((r) => {
                      const restricted = r === 'Super_Admin' && !canAssignSuperAdmin;
                      return (
                        <option key={r} value={r} disabled={restricted}>
                          {r.replace('_', ' ')}
                          {restricted ? ' (Khusus SUPERADMIN)' : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    Izin Granular Tambahan (Opsional)
                  </label>
                  {formCustomPerms.length > 0 && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setFormCustomPerms([])}
                      className="text-xs font-semibold text-rose-600 hover:text-rose-700 disabled:opacity-50"
                    >
                      Bersihkan ({formCustomPerms.length})
                    </button>
                  )}
                </div>
                <div className="grid gap-2 sm:grid-cols-2 rounded-xl border border-slate-200 p-3 bg-slate-50/80">
                  {permCatalog.map((item) => {
                    const isBuiltIn = builtInRolePerms.has(item.key);
                    const isChecked = isBuiltIn || formCustomPerms.includes(item.key);
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start gap-2.5 rounded-lg p-2 text-xs transition ${
                          isBuiltIn
                            ? 'bg-indigo-50/70 text-slate-700 cursor-default'
                            : 'hover:bg-white cursor-pointer'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          disabled={saving || isBuiltIn}
                          onChange={() => toggleCustomPerm(item.key)}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-70"
                        />
                        <span className="min-w-0">
                          <span className="font-medium text-slate-800 block leading-snug">
                            {item.label}
                          </span>
                          <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 mt-0.5">
                            <span>{item.group}</span>
                            {isBuiltIn && (
                              <span className="rounded bg-indigo-100 px-1.5 py-0.2 text-[10px] font-semibold text-indigo-700">
                                Bawaan Role
                              </span>
                            )}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Footer Modal (Tetap di bawah) */}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end px-5 py-3.5 sm:px-6 border-t border-slate-100 bg-slate-50/60 shrink-0">
              <button
                type="button"
                disabled={saving}
                onClick={() => closeEditModal()}
                className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveUserAccess()}
                className="min-h-[44px] rounded-xl bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 transition"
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
