'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Lock, LogIn, Plus, RefreshCw, ShieldAlert } from 'lucide-react';
import { clearPortalSessionCache, usePortalSession } from '@/lib/hooks/use-portal-session';
import { PERMISSIONS } from '@/lib/auth/rbac';
import {
  AkademikErrorBanner,
  AkademikToast,
  useAkademikToast,
} from '@/components/portal/akademik/akademik-ui';
import { OrangTuaListSection } from '@/components/portal/sdm/orang-tua/orang-tua-list-section';
import {
  OrangTuaDeleteModal,
  OrangTuaFormModal,
} from '@/components/portal/sdm/orang-tua/orang-tua-form-modal';
import {
  ActiveAccount,
  EMPTY_FORM,
  GuardianFormState,
  GuardianItem,
  guardianToFormState,
  PAGE_SIZE,
  StudentRef,
} from '@/components/portal/sdm/orang-tua/types';

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export default function ManajemenOrangTuaPage() {
  const { hasPermission } = usePortalSession();
  const sessionCanManage = hasPermission(PERMISSIONS.SDM_MANAGE);
  const [serverCanManage, setServerCanManage] = useState<boolean | null>(null);
  const canManage = serverCanManage ?? sessionCanManage;

  const { toast, showToast, dismissToast } = useAkademikToast();

  const [items, setItems] = useState<GuardianItem[]>([]);
  const [students, setStudents] = useState<StudentRef[]>([]);
  const [accounts, setAccounts] = useState<ActiveAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<null | 'unauthenticated' | 'forbidden'>(null);

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GuardianItem | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [filterRel, setFilterRel] = useState('ALL');
  const [page, setPage] = useState(1);

  const [modalError, setModalError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<GuardianFormState>(EMPTY_FORM);

  const requestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const savingRef = useRef(false);
  const deletingRef = useRef(false);

  const loadData = useCallback(async (isManualRefresh = false) => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    const reqId = ++requestIdRef.current;
    if (isManualRefresh || hasLoadedOnceRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const res = await fetch('/api/sdm?scope=orang-tua', {
        cache: 'no-store',
        signal: controller.signal,
      });
      const data = await parseJsonSafe(res);
      if (reqId !== requestIdRef.current || controller.signal.aborted) return;

      if (res.status === 401) {
        clearPortalSessionCache();
        setAuthStatus('unauthenticated');
        return;
      }
      if (res.status === 403) {
        setAuthStatus('forbidden');
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal memuat data orang tua/wali.'
        );
      }

      hasLoadedOnceRef.current = true;
      setAuthStatus(null);
      setItems(Array.isArray(data.items) ? (data.items as GuardianItem[]) : []);
      setStudents(Array.isArray(data.students) ? (data.students as StudentRef[]) : []);
      setAccounts(
        Array.isArray(data.activeAccounts) ? (data.activeAccounts as ActiveAccount[]) : []
      );
      if (typeof data.canManage === 'boolean') {
        setServerCanManage(data.canManage);
      }
    } catch (e) {
      if (controller.signal.aborted || reqId !== requestIdRef.current) return;
      setLoadError(e instanceof Error ? e.message : 'Gagal memuat data orang tua/wali.');
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => {
      clearTimeout(timer);
      abortControllerRef.current?.abort();
    };
  }, [loadData]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filterRel !== 'ALL' && item.relationship !== filterRel) return false;
      if (!q) return true;
      return (
        item.full_name.toLowerCase().includes(q) ||
        (item.phone || '').toLowerCase().includes(q) ||
        (item.student?.full_name || '').toLowerCase().includes(q) ||
        (item.student?.nis || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, filterRel]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pagedItems = useMemo(
    () => filtered.slice(pageStart, pageStart + PAGE_SIZE),
    [filtered, pageStart]
  );

  const stats = useMemo(
    () => ({
      total: items.length,
      linked: items.filter((i) => !!i.profile_id).length,
      primary: items.filter((i) => i.is_primary).length,
      active: items.filter((i) => i.is_active).length,
    }),
    [items]
  );

  const hasCustomFilter = Boolean(search.trim()) || filterRel !== 'ALL';

  function handleSearchChange(value: string) {
    setSearch(value);
    setPage(1);
  }

  function handleFilterRelChange(value: string) {
    setFilterRel(value);
    setPage(1);
  }

  function resetFilters() {
    setSearch('');
    setFilterRel('ALL');
    setPage(1);
  }

  function openCreate() {
    if (!canManage) {
      showToast('error', 'Anda hanya memiliki akses lihat untuk data orang tua/wali.');
      return;
    }
    setEditingId(null);
    setModalError(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  }

  function openEdit(item: GuardianItem) {
    if (!canManage) {
      showToast('error', 'Anda hanya memiliki akses lihat untuk data orang tua/wali.');
      return;
    }
    setEditingId(item.id);
    setModalError(null);
    setForm(guardianToFormState(item));
    setModalOpen(true);
  }

  function requestDelete(item: GuardianItem) {
    if (!canManage) {
      showToast('error', 'Anda hanya memiliki akses lihat untuk data orang tua/wali.');
      return;
    }
    setDeleteError(null);
    setDeleteTarget(item);
  }

  const closeModal = useCallback(() => {
    if (!savingRef.current) setModalOpen(false);
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canManage) {
      setModalError('Akses ditolak. Peran Anda tidak memiliki izin mengelola data orang tua/wali.');
      return;
    }
    if (savingRef.current) return;

    if (!form.student_id) {
      setModalError('Siswa terkait wajib dipilih.');
      return;
    }
    const trimmedName = form.full_name.trim();
    if (trimmedName.length < 2) {
      setModalError('Nama lengkap orang tua/wali minimal 2 karakter.');
      return;
    }

    savingRef.current = true;
    setSaving(true);
    setModalError(null);

    try {
      const res = await fetch('/api/sdm', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          scope: 'orang-tua',
          ...(editingId ? { id: editingId } : {}),
          ...form,
          full_name: trimmedName,
          nik: form.nik.trim(),
          phone: form.phone.trim(),
          email: form.email.trim(),
          occupation: form.occupation.trim(),
          address: form.address.trim(),
        }),
      });
      const data = await parseJsonSafe(res);

      if (res.status === 401) {
        clearPortalSessionCache();
        setModalOpen(false);
        setAuthStatus('unauthenticated');
        return;
      }
      if (res.status === 403) {
        setServerCanManage(false);
        setModalError(
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran Anda tidak memiliki izin mengelola data orang tua/wali.'
        );
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menyimpan data orang tua/wali.'
        );
      }

      setModalOpen(false);
      showToast(
        'success',
        editingId
          ? 'Data orang tua/wali berhasil diperbarui.'
          : 'Data orang tua/wali baru berhasil ditambahkan.'
      );
      await loadData(true);
    } catch (e) {
      setModalError(e instanceof Error ? e.message : 'Gagal menyimpan data orang tua/wali.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    if (!canManage) {
      setDeleteError('Akses ditolak. Peran Anda tidak memiliki izin menghapus data orang tua/wali.');
      return;
    }
    if (deletingRef.current) return;

    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);

    const target = deleteTarget;
    try {
      const res = await fetch(
        `/api/sdm?scope=orang-tua&id=${encodeURIComponent(target.id)}`,
        { method: 'DELETE' }
      );
      const data = await parseJsonSafe(res);

      if (res.status === 401) {
        clearPortalSessionCache();
        setDeleteTarget(null);
        setAuthStatus('unauthenticated');
        return;
      }
      if (res.status === 403) {
        setServerCanManage(false);
        setDeleteError(
          typeof data.error === 'string'
            ? data.error
            : 'Akses ditolak. Peran Anda tidak memiliki izin menghapus data orang tua/wali.'
        );
        return;
      }
      if (!res.ok) {
        throw new Error(
          typeof data.error === 'string' ? data.error : 'Gagal menghapus data orang tua/wali.'
        );
      }

      setDeleteTarget(null);
      showToast('success', `Data ${target.full_name} berhasil dihapus.`);
      await loadData(true);
    } catch (e) {
      setDeleteError(e instanceof Error ? e.message : 'Gagal menghapus data orang tua/wali.');
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  if (authStatus === 'unauthenticated') {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
          <LogIn className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Sesi Berakhir</h1>
          <p className="text-sm text-slate-500">
            Sesi login Anda telah habis. Silakan masuk kembali untuk mengakses data orang tua/wali.
          </p>
        </div>
        <Link
          href="/login?next=/portal/sdm/orang-tua"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 transition"
        >
          <LogIn className="w-4 h-4" />
          Masuk Kembali
        </Link>
      </div>
    );
  }

  if (authStatus === 'forbidden') {
    return (
      <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-rose-200 p-6 sm:p-8 text-center space-y-4 shadow-sm">
        <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-slate-900">Akses Ditolak</h1>
          <p className="text-sm text-slate-500">
            Peran akun Anda tidak memiliki izin untuk melihat halaman Manajemen Orang Tua / Wali.
          </p>
        </div>
        <Link
          href="/portal"
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 transition"
        >
          Kembali ke Beranda Portal
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 max-w-7xl mx-auto space-y-5 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Manajemen Orang Tua / Wali Siswa
            </h1>
            {!canManage && !loading && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                <Lock className="w-3 h-3" />
                Mode Lihat Saja
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-relaxed">
            Kelola data orang tua/wali siswa beserta relasi ke peserta didik dan akun portal orang
            tua.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData(true)}
            disabled={loading || refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 min-h-[40px] rounded-xl border border-slate-200 bg-white text-slate-700 text-xs sm:text-sm font-semibold hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[40px] rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-semibold hover:bg-emerald-700 transition-colors shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Tambah Orang Tua/Wali
            </button>
          )}
        </div>
      </div>

      <AkademikToast toast={toast} onDismiss={dismissToast} />

      <AkademikErrorBanner error={loadError} onRetry={() => void loadData(true)} />

      <OrangTuaListSection
        stats={stats}
        search={search}
        onSearchChange={handleSearchChange}
        filterRel={filterRel}
        onFilterRelChange={handleFilterRelChange}
        hasCustomFilter={hasCustomFilter}
        onResetFilters={resetFilters}
        loading={loading}
        refreshing={refreshing}
        totalItemsCount={items.length}
        filteredCount={filtered.length}
        pagedItems={pagedItems}
        currentPage={currentPage}
        totalPages={totalPages}
        pageStart={pageStart}
        onPageChange={setPage}
        canManage={canManage}
        onOpenEdit={openEdit}
        onRequestDelete={requestDelete}
      />

      {canManage && (
        <>
          <OrangTuaFormModal
            open={modalOpen}
            editingId={editingId}
            form={form}
            onFormChange={setForm}
            students={students}
            accounts={accounts}
            saving={saving}
            modalError={modalError}
            onClose={closeModal}
            onSubmit={handleSubmit}
          />

          <OrangTuaDeleteModal
            target={deleteTarget}
            deleting={deleting}
            error={deleteError}
            onClose={() => {
              if (!deleting) {
                setDeleteTarget(null);
                setDeleteError(null);
              }
            }}
            onConfirm={() => void handleConfirmDelete()}
          />
        </>
      )}
    </div>
  );
}
